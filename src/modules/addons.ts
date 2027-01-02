import { isRecord } from "./policy";
import { selectsAddon, type Policy } from "./publicationPolicy";

/** An add-on's automatic update setting in Zotero's add-on manager. */
export type AutoUpdate = "off" | "default" | "on";

// AddonManager's AUTOUPDATE_DISABLE, AUTOUPDATE_DEFAULT and AUTOUPDATE_ENABLE.
const AUTO_UPDATE_VALUES: Record<AutoUpdate, number> = {
  off: 0,
  default: 1,
  on: 2,
};

export function autoUpdateOf(value: unknown): AutoUpdate {
  if (value === AUTO_UPDATE_VALUES.off) return "off";
  return value === AUTO_UPDATE_VALUES.on ? "on" : "default";
}

/** One version of an add-on and the download that provides it. */
export interface AddonDownload {
  id: string;
  version: string;
  spec: string;
}
/** The add-on's name in the publisher's profile, only to show it. */
interface Named {
  name?: string;
}
/** Members install exactly this version, even over a newer one. */
export interface PinnedAddon extends AddonDownload, Named {
  autoUpdate: "off";
}
/** Members keep any version they have, and Zotero keeps it up to date. */
export interface FollowingAddon extends Named {
  id: string;
  autoUpdate: "default" | "on";
  updateURL: string;
}
export type AddonRecord = PinnedAddon | FollowingAddon;

export interface InstalledAddon {
  id: string;
  name: string;
  version: string;
  autoUpdate: AutoUpdate;
}
/** An installed add-on, with the record to publish when one could be made. */
export interface ResolvedAddon extends InstalledAddon {
  record?: AddonRecord;
  /** The version that members without a following add-on would install now. */
  newest?: string;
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

/**
 * A name that a snapshot carries, unless it is unfit to show on one line.
 * Nothing depends on it, so an unfit one is dropped instead of rejecting
 * the snapshot.
 */
function displayName({ name }: Record<string, unknown>): Named {
  return typeof name === "string" &&
    name.trim() &&
    name.length <= 100 &&
    !/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/.test(name)
    ? { name }
    : {};
}

function parseAddon(entry: unknown): AddonRecord | undefined {
  if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id) return;
  const { id, autoUpdate, version, spec, updateURL } = entry;
  const named = displayName(entry);
  if (autoUpdate === "off") {
    if (typeof version === "string" && version && secureURL(spec))
      return { id, ...named, autoUpdate, version, spec };
  } else if (autoUpdate === "default" || autoUpdate === "on") {
    if (secureURL(updateURL)) return { id, ...named, autoUpdate, updateURL };
  }
}

/**
 * How to show an add-on that is not installed. The name comes from the
 * snapshot, where anyone who can edit the group could have written it, so
 * the ID always goes with it.
 */
export function describeMissing({ id, name }: AddonRecord) {
  return name && name !== id ? `${name} (${id})` : id;
}

/**
 * Leaves out a record that would hold this plugin itself at one version.
 * Publishing refuses to write one, but an earlier version could, and anyone
 * who can edit the group can. Members held there could not read a later
 * snapshot format, nor get the version that reads it.
 */
export function withoutOwnPin(records: AddonRecord[], self: string) {
  return records.filter(
    (record) => !(record.id === self && record.autoUpdate === "off"),
  );
}

export function parseAddons(value: unknown): AddonRecord[] {
  if (!Array.isArray(value)) throw new Error("Invalid addons.json");
  const seen = new Set<string>();
  return value.map((entry: unknown) => {
    const record = parseAddon(entry);
    if (!record || seen.has(record.id))
      throw new Error("Invalid or duplicate add-on record");
    seen.add(record.id);
    return record;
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

// Zotero 7 uses JSM; Zotero 8 and later use ES modules.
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
 * The newest version in an update manifest that this Zotero can install. The
 * choice is left to the update checker of Zotero's add-on manager, so members
 * get the version that Zotero itself would update them to.
 */
export async function findNewestDownload(
  id: string,
  updateURL: string,
): Promise<AddonDownload> {
  const { AddonUpdateChecker } = ChromeUtils.importESModule(
    "resource://gre/modules/addons/AddonUpdateChecker.sys.mjs",
  );
  const updates = await new Promise<unknown[]>((resolve, reject) => {
    AddonUpdateChecker.checkForUpdates(id, updateURL, {
      onUpdateCheckComplete: resolve,
      onUpdateCheckError: (status: number) =>
        reject(new Error("The update manifest could not be read: " + status)),
    });
  });
  // Every version is newer than 0, so this considers all listed versions.
  const newest = await AddonUpdateChecker.getNewestCompatibleUpdate(updates, {
    id,
    version: "0",
  });
  if (!newest || !secureURL(newest.updateURL))
    throw new Error(
      "The update manifest lists no compatible version with an HTTPS download",
    );
  return { id, version: newest.version, spec: newest.updateURL };
}

/** An add-on as the add-on manager returns it, as far as publishing reads it. */
interface ManagedAddon {
  id: string;
  name?: string;
  version: string;
  updateURL?: string | null;
  getResourceURI?: () => { spec: string };
}

async function findExactDownload(installed: ManagedAddon) {
  if (!hasUpdateManifest(installed.updateURL)) return;
  const response = await Zotero.HTTP.request("GET", installed.updateURL, {
    responseType: "json",
    timeout: 30000,
  });
  return findVersionURL(response.response, installed.id, installed.version);
}

/** Whether a URL serves the same bytes as the installed add-on's package. */
export async function servesInstalledPackage(
  spec: string,
  installed: ManagedAddon,
) {
  // A packed add-on's root is jar:file:///…/ID.xpi!/ in the profile.
  const root = installed.getResourceURI?.().spec || "";
  const packed = root.match(/^jar:(file:.+)!\/$/);
  if (!packed) return false;
  const file = Services.io
    .newURI(packed[1])
    .QueryInterface!(Ci.nsIFileURL).file;
  const response = await Zotero.HTTP.request("GET", spec, {
    responseType: "arraybuffer",
    timeout: 60000,
  });
  const served = new Uint8Array(response.response as ArrayBuffer);
  const own = await IOUtils.read(file.path);
  return (
    served.length === own.length &&
    served.every((byte, index) => byte === own[index])
  );
}

function hasUpdateManifest(value: unknown): value is string {
  return secureURL(value) && !new URL(value).hostname.endsWith(".invalid");
}

/** Lookups that need the network, replaced in tests. */
const LOOKUPS = { findNewestDownload, findExactDownload, servesInstalledPackage };

/**
 * The record for an add-on whose automatic updates are off. Update manifests
 * often list only the newest version, so a download that an earlier snapshot
 * carried for the same version is the fallback. Anyone who can edit the group
 * could have changed it, so it has to serve the installed package.
 */
async function pin(
  installed: ManagedAddon,
  earlier: AddonRecord[],
  lookups: typeof LOOKUPS,
): Promise<PinnedAddon> {
  const { id, version } = installed;
  const pinned = (spec: string): PinnedAddon => ({
    id,
    autoUpdate: "off",
    version,
    spec,
  });
  let failure = "";
  try {
    const spec = await lookups.findExactDownload(installed);
    if (spec) return pinned(spec);
  } catch (error) {
    failure = ` (${String(error)})`;
  }
  for (const record of earlier) {
    if (
      record.id !== id ||
      record.autoUpdate !== "off" ||
      record.version !== version
    )
      continue;
    try {
      if (await lookups.servesInstalledPackage(record.spec, installed))
        return pinned(record.spec);
    } catch (error) {
      failure = ` (${String(error)})`;
    }
  }
  throw new Error(
    `No download was found for the installed version ${version}${failure}`,
  );
}

async function managedExtensions() {
  return (await getAddonManager().getAllAddons()).filter(
    (addon: { type: string; isSystem: boolean; isBuiltin: boolean }) =>
      addon.type === "extension" && !addon.isSystem && !addon.isBuiltin,
  );
}

function describeInstalled(addon: {
  id: string;
  name?: string;
  version: string;
  applyBackgroundUpdates?: number;
}): InstalledAddon {
  return {
    id: addon.id,
    name: addon.name || addon.id,
    version: addon.version,
    autoUpdate: autoUpdateOf(addon.applyBackgroundUpdates),
  };
}

export async function installedAddons(): Promise<InstalledAddon[]> {
  return (await managedExtensions()).map(describeInstalled);
}

/**
 * Installed extensions that publishing can consider. Each one that the policy
 * selects gets the record to publish, which follows its automatic update
 * setting, or the problem that prevents one. `earlier` holds the add-on
 * records of the destinations' current snapshots.
 */
export async function resolveAddons(
  policy: Policy,
  earlier: AddonRecord[] = [],
  lookups = LOOKUPS,
): Promise<ResolvedAddon[]> {
  const result: ResolvedAddon[] = [];
  for (const installed of await managedExtensions()) {
    const addon: ResolvedAddon = describeInstalled(installed);
    result.push(addon);
    if (!selectsAddon(policy, installed.id)) continue;
    try {
      if (addon.autoUpdate === "off")
        addon.record = await pin(installed, earlier, lookups);
      else {
        if (!hasUpdateManifest(installed.updateURL))
          throw new Error("No HTTPS update manifest");
        const { id, updateURL } = installed;
        addon.newest = (
          await lookups.findNewestDownload(id, updateURL)
        ).version;
        addon.record = { id, autoUpdate: addon.autoUpdate, updateURL };
      }
      Object.assign(addon.record, displayName(installed));
    } catch (error) {
      addon.problem = error instanceof Error ? error.message : String(error);
    }
  }
  return result;
}

type InstallManager = Pick<
  ReturnType<typeof getAddonManager>,
  "getAddonByID" | "getInstallForURL"
>;

/**
 * Brings a member's add-on in line with its record: the automatic update
 * setting, and the exact version or, for a following add-on, any version.
 */
export async function applyAddon(
  record: AddonRecord,
  alive: () => boolean,
  manager: InstallManager = getAddonManager(),
  findNewest = findNewestDownload,
) {
  const setting = AUTO_UPDATE_VALUES[record.autoUpdate];
  const current = await manager.getAddonByID(record.id);
  // Zotero keeps the setting when it installs another version. Setting it
  // first also covers this plugin, which its own update can stop.
  if (current) current.applyBackgroundUpdates = setting;
  if (record.autoUpdate === "off") await installAddon(record, alive, manager);
  else if (!current)
    await installAddon(
      await findNewest(record.id, record.updateURL),
      alive,
      manager,
    );
  if (current) return;
  const installed = await manager.getAddonByID(record.id);
  if (installed) installed.applyBackgroundUpdates = setting;
}

/** An add-on that restoration could not bring to its published state. */
export interface AddonFailure {
  id: string;
  /** The installed add-on's name, or that of a missing one with its ID. */
  name: string;
  error: Error;
}

/**
 * Applies every record in order. A failure does not keep the add-ons after
 * it from being installed; all failures are returned instead. Stops early
 * once `alive` is false, which the caller has to check.
 */
export async function applyAddons(
  records: AddonRecord[],
  alive: () => boolean,
  manager: InstallManager = getAddonManager(),
  findNewest = findNewestDownload,
): Promise<AddonFailure[]> {
  const failures: AddonFailure[] = [];
  for (const record of records) {
    if (!alive()) break;
    try {
      await applyAddon(record, alive, manager, findNewest);
    } catch (error) {
      if (!alive()) break;
      const current = await manager.getAddonByID(record.id);
      failures.push({
        id: record.id,
        name: current?.name || describeMissing(record),
        error: error instanceof Error ? error : new Error(String(error)),
      });
    }
  }
  return failures;
}

export async function installAddon(
  record: AddonDownload,
  alive: () => boolean,
  manager: InstallManager = getAddonManager(),
) {
  const current = await manager.getAddonByID(record.id);
  if (current?.version === record.version) {
    // Zotero turns an installed version off when it stops being able to run
    // it, for instance after Zotero itself was updated.
    if (current.appDisabled)
      throw new Error(
        `Zotero ${Zotero.version} has turned version ${record.version} off`,
      );
    return;
  }
  if (!alive()) throw new Error("Plugin stopped");
  const install = await manager.getInstallForURL(record.spec);
  // Download metadata is available only after the download finishes.
  // Returning false from onDownloadEnded prevents the install from continuing.
  await new Promise<void>((resolve, reject) => {
    const fail = (message: string) => {
      install.removeListener(listener);
      reject(new Error(message));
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
        // Zotero's installer goes on with a package that this Zotero will
        // not run, such as one whose manifest stops at an earlier Zotero
        // version. It notes the reason in install.error and leaves the
        // add-on turned off, in place of an installed version that worked.
        if (install.addon.appDisabled) {
          fail(
            `Zotero ${Zotero.version} would turn version ${record.version} off (${install.error})`,
          );
          // For such a package Zotero also prepares an update to the newest
          // version that it can run, which would stay listed as available.
          const update = install.addon.updateInstall;
          install.cancel();
          try {
            update?.cancel();
          } catch {
            // It is no longer waiting to be downloaded.
          }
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
