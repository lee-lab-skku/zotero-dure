import { isRecord } from "./policy";
import { selectsAddon, type Policy } from "./publicationPolicy";

export interface AddonRecord {
  id: string;
  version: string;
  spec: string;
}
export interface InstalledAddon {
  id: string;
  name: string;
  version: string;
}
/** An installed add-on, with its exact-version download when one was found. */
export interface ResolvedAddon extends InstalledAddon {
  spec?: string;
  problem?: string;
}

export function secureURL(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function parseAddons(value: unknown): AddonRecord[] {
  if (!Array.isArray(value)) throw new Error("Invalid addons.json");
  const seen = new Set<string>();
  return value.map((entry: unknown) => {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "string" ||
      !entry.id ||
      typeof entry.version !== "string" ||
      !entry.version ||
      !secureURL(entry.spec) ||
      seen.has(entry.id)
    )
      throw new Error("Invalid or duplicate add-on record");
    seen.add(entry.id);
    return { id: entry.id, version: entry.version, spec: entry.spec };
  });
}

export function findVersionURL(
  value: unknown,
  id: string,
  version: string,
): string | undefined {
  if (!isRecord(value) || !isRecord(value.addons)) return;
  const entry = value.addons[id];
  if (!isRecord(entry) || !Array.isArray(entry.updates)) return;
  for (const update of entry.updates) {
    if (
      isRecord(update) &&
      update.version === version &&
      secureURL(update.update_link)
    )
      return update.update_link;
  }
}

// Zotero 7 uses JSM; Zotero 8 and 9 use ES modules.
export function getAddonManager() {
  try {
    return ChromeUtils.importESModule(
      "resource://gre/modules/AddonManager.sys.mjs",
    ).AddonManager;
  } catch {
    return ChromeUtils.import("resource://gre/modules/AddonManager.jsm")
      .AddonManager;
  }
}

/**
 * Installed extensions that publishing can consider, each with the download
 * that its HTTPS update manifest lists for the installed version. Downloads
 * are looked up only for add-ons that the policy selects; a selected add-on
 * without one carries the problem instead.
 */
export async function resolveAddons(policy: Policy): Promise<ResolvedAddon[]> {
  const result: ResolvedAddon[] = [];
  for (const installed of await getAddonManager().getAllAddons()) {
    if (
      installed.type !== "extension" ||
      installed.isSystem ||
      installed.isBuiltin
    )
      continue;
    const addon: ResolvedAddon = {
      id: installed.id,
      name: installed.name || installed.id,
      version: installed.version,
    };
    result.push(addon);
    if (!selectsAddon(policy, installed.id)) continue;
    try {
      if (
        !secureURL(installed.updateURL) ||
        new URL(installed.updateURL).hostname.endsWith(".invalid")
      )
        throw new Error("No HTTPS update manifest");
      const response = await Zotero.HTTP.request("GET", installed.updateURL, {
        responseType: "json",
        timeout: 30000,
      });
      const spec = findVersionURL(
        response.response,
        installed.id,
        installed.version,
      );
      if (!spec)
        throw new Error(
          "Installed version has no published download: " + installed.version,
        );
      addon.spec = spec;
    } catch (error) {
      addon.problem = String(error);
    }
  }
  return result;
}

export async function installAddon(
  record: AddonRecord,
  alive: () => boolean,
  manager: Pick<
    ReturnType<typeof getAddonManager>,
    "getAddonByID" | "getInstallForURL"
  > = getAddonManager(),
) {
  const current = await manager.getAddonByID(record.id);
  if (current?.version === record.version) return;
  if (!alive()) throw new Error("Plugin stopped");
  const install = await manager.getInstallForURL(record.spec);
  // Download metadata is available only after the download finishes.
  // Returning false from onDownloadEnded prevents the install from continuing.
  await new Promise<void>((resolve, reject) => {
    const fail = (message: string) => {
      install.removeListener(listener);
      reject(new Error(record.id + ": " + message));
    };
    const listener = {
      onDownloadEnded() {
        if (
          !alive() ||
          install.addon?.id !== record.id ||
          install.addon.version !== record.version
        ) {
          fail(
            "Downloaded package identity or version does not match, or plugin stopped",
          );
          install.cancel();
          return false;
        }
        return true;
      },
      onInstallEnded() {
        install.removeListener(listener);
        resolve();
      },
      onDownloadFailed() {
        fail("Download failed (" + install.error + ")");
      },
      onInstallFailed() {
        fail("Installation failed (" + install.error + ")");
      },
      onDownloadCancelled() {
        fail("Download cancelled");
      },
      onInstallCancelled() {
        fail("Installation cancelled");
      },
    };
    install.addListener(listener);
    // Local or cached installers can already have download metadata.
    if (install.addon && !listener.onDownloadEnded()) return;
    install.install().catch((error: unknown) => fail(String(error)));
  });
}
