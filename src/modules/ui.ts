import { config } from "../../package.json";
import { getString } from "../utils/locale";
import {
  isAdministrator,
  ConfigurationChanged,
  deliveryPath,
} from "./configuration";
import {
  discardPendingRelease,
  preparePublication,
  previewRestoration,
  publishSnapshot,
  restoreSnapshot,
  retryPendingPush,
  runsOutside,
  EmptyPublication,
  IncompleteRestoration,
  InvalidSnapshotItem,
  type PublicationResult,
  type RestorationPreview,
  type RestoreStatus,
} from "./snapshot";
import type { ZoteroVersions } from "./zoteroVersions";
import { MultipleSnapshots, NewerFormat, PendingSnapshot } from "./format";
import { GitError, GitMissing, GitSetupError, NETWORK_TIMEOUT } from "./git";

export function setStatus(message: string) {
  addon.data.status = message;
  const win = addon.data.prefsWindow;
  if (win && !win.closed) {
    const status = win.document.getElementById(config.addonRef + "-status");
    if (status) status.textContent = message;
  }
}

/**
 * Updates the publication state and lets the open policy editor and delivery
 * settings show it.
 */
export function setPublication(update: Partial<typeof addon.data.publication>) {
  addon.data.publication = { ...addon.data.publication, ...update };
  addon.data.publicationListener?.();
  addon.data.deliveryListener?.();
}

/** Updates the member's preview and lets the open settings pane show it. */
export function setRestorationPreview(preview?: RestorationPreview) {
  addon.data.restorationPreview = preview;
  addon.data.restorationListener?.();
}

/**
 * Explains a Git problem in words that say what to do next. Credentials are
 * never requested inside Zotero, so a sign-in problem points to signing in
 * once outside it.
 */
export function gitMessage(error: GitError | GitMissing | GitSetupError) {
  if (error instanceof GitMissing)
    return error.override
      ? getString("git-missing-override", { path: error.override })
      : getString("git-missing");
  if (error instanceof GitSetupError)
    return getString(`git-url-${error.problem}`);
  const url = String(Zotero.Prefs.get(config.prefsPrefix + ".gitURL", true));
  const message = getString(`git-failure-${error.failure}`, {
    url,
    seconds: NETWORK_TIMEOUT,
  });
  // The error's own message adds context, such as an earlier unpushed
  // release, to Git's output when it differs from it.
  const detail = error.message !== error.detail ? error.message : error.detail;
  return detail ? message + "\n" + detail : message;
}

/**
 * Explains a failed operation. Problems with the group's snapshot items read
 * differently for members, who restore, and administrators, who publish.
 */
function errorMessage(error: unknown, publishing = false) {
  if (error instanceof ConfigurationChanged)
    return getString("settings-changed");
  if (error instanceof EmptyPublication)
    return getString(`publish-needs-${error.reason}`);
  if (error instanceof IncompleteRestoration) {
    Zotero.logError(error);
    return [
      getString("restored-incomplete"),
      ...error.failures.map(({ name, error: { message } }) =>
        getString("addon-failed", { name, problem: message }),
      ),
      getString("addon-retry"),
      ...(addon.data.restartNeeded ? [getString("restart-needed")] : []),
    ].join("\n");
  }
  if (error instanceof PendingSnapshot)
    return getString(`waiting-${error.reason}`);
  if (error instanceof MultipleSnapshots)
    return getString(
      publishing ? "multiple-snapshots-admin" : "multiple-snapshots-member",
      { count: error.count },
    );
  if (error instanceof NewerFormat)
    return getString(
      publishing ? "newer-snapshot-admin" : "newer-snapshot-member",
    );
  if (error instanceof InvalidSnapshotItem)
    return getString(
      publishing ? "invalid-snapshot-admin" : "invalid-snapshot-member",
      { error: error.message },
    );
  if (
    error instanceof GitError ||
    error instanceof GitMissing ||
    error instanceof GitSetupError
  )
    return gitMessage(error);
  Zotero.logError(error instanceof Error ? error : new Error(String(error)));
  return getString("operation-failed") + "\n" + String(error);
}

/**
 * The release that the Git path read, and the fetch that failed before it.
 * They belong to every status that rests on a release, because a member
 * cannot otherwise tell a current release from one fetched earlier.
 */
function releaseLines() {
  const lines: string[] = [];
  if (deliveryPath() !== "git") return lines;
  const git = addon.data.git;
  if (git.tag) lines.push(getString("status-release", { tag: git.tag }));
  if (git.fetchError)
    lines.push(getString("status-fetch-failed"), gitMessage(git.fetchError));
  return lines;
}

function restoreMessage(status: Exclude<RestoreStatus, "outside-versions">) {
  const lines = [getString(`status-${status}`)];
  if (status === "unchanged" && addon.data.restartNeeded)
    lines.push(getString("restart-needed"));
  if (
    status === "restored" ||
    status === "restored-restart" ||
    status === "unchanged"
  )
    lines.push(...releaseLines());
  return lines.join("\n");
}

export function describeVersions({ min, max }: ZoteroVersions) {
  if (min === undefined) return getString("versions-max", { max: max! });
  if (max === undefined) return getString("versions-min", { min });
  return getString("versions-range", { min, max });
}

/** The warning about this Zotero's version that the last snapshot calls for. */
function versionWarning() {
  const versions = addon.data.zoteroVersions;
  return versions && runsOutside(versions)
    ? getString("version-warning", {
        version: Zotero.version,
        versions: describeVersions(versions),
      })
    : undefined;
}

/**
 * Shows the version warning in a passing notification, because members
 * rarely open the settings. Once in a session is enough, since the status
 * keeps it.
 */
function notifyVersionWarning() {
  const warning = versionWarning();
  if (!warning || addon.data.versionWarningShown === warning) return;
  addon.data.versionWarningShown = warning;
  const notification = new Zotero.ProgressWindow();
  notification.changeHeadline(config.addonName);
  notification.addDescription(warning);
  notification.show();
  notification.startCloseTimer(15000);
}

function publicationMessage(result: PublicationResult) {
  const lines: string[] = [];
  if (result.itemID !== undefined) {
    lines.push(getString("published"));
    lines.push(
      getString(
        result.sync === "requested"
          ? "published-sync-requested"
          : "published-sync-unavailable",
      ),
    );
    if (result.fileSyncDisabled)
      lines.push(getString("published-file-sync-disabled"));
  }
  if (result.git)
    lines.push(
      result.git.pushed
        ? getString("published-release", { tag: result.git.tag })
        : getString("release-not-pushed", { tag: result.git.tag }) +
            "\n" +
            gitMessage(result.git.error!),
    );
  return [...lines, ...result.warnings].join("\n");
}

type Action =
  | "restore"
  | "preview-changes"
  | "preview"
  | "publish"
  | "retry-push"
  | "discard-push";

export async function runAction(action: Action) {
  // An administrator's request waits for a running operation, such as the
  // restoration check that a group change starts, instead of being dropped.
  if (action !== "restore")
    while (addon.data.operation) await addon.data.operation;
  if (!addon.data.alive || addon.data.operation) return;
  const operation = (async () => {
    if (action === "restore" || action === "preview-changes") {
      setStatus(getString("working"));
      setRestorationPreview();
      try {
        const status =
          action === "restore" ? await restoreSnapshot() : undefined;
        // Until the group is confirmed, an open pane shows the preview.
        if (
          !status ||
          (status === "unconfirmed" && addon.data.restorationListener)
        )
          setRestorationPreview(await previewRestoration());
        const lines =
          status === "outside-versions"
            ? []
            : [status ? restoreMessage(status) : getString("status-previewed")];
        // A preview warns as well that its changes would not be applied.
        const warning = versionWarning();
        if (warning) lines.push(warning);
        // The warning is only as current as the release that it was read from.
        if (status === "outside-versions") lines.push(...releaseLines());
        setStatus(lines.join("\n"));
        if (status === "outside-versions") notifyVersionWarning();
      } catch (error) {
        setStatus(errorMessage(error));
      }
      return;
    }
    const prepared = addon.data.publication.prepared;
    setPublication({
      message: getString(action === "preview" ? "previewing" : "publishing"),
      ...(action === "preview" ? { prepared: undefined } : {}),
    });
    try {
      if (action === "preview") {
        const next = await preparePublication();
        setPublication({
          prepared: next,
          message: next.blocked.length
            ? getString("preview-blocked") + "\n" + next.blocked.join("\n")
            : next.empty
              ? getString(`publish-needs-${next.empty}`)
              : getString("preview-ready"),
        });
      } else if (action === "retry-push") {
        const tag = await retryPendingPush();
        setPublication({
          message: tag
            ? getString("published-release", { tag })
            : getString("nothing-pending"),
        });
      } else if (action === "discard-push") {
        await discardPendingRelease();
        setPublication({ message: getString("pending-discarded") });
      } else {
        if (!prepared) throw new Error(getString("preview-required"));
        const result = await publishSnapshot(prepared);
        setPublication({
          prepared: undefined,
          message: publicationMessage(result),
        });
      }
    } catch (error) {
      setPublication({ message: errorMessage(error, true) });
    }
  })();
  addon.data.operation = operation;
  try {
    await operation;
  } finally {
    addon.data.operation = undefined;
  }
}

let restoreRequested = false;
let restoration: Promise<void> | undefined;

/**
 * Queues a restoration with the current settings. Edits are saved at once;
 * the latest settings are applied after any running operation has settled,
 * including edits made while it was busy.
 */
export function requestRestoration() {
  restoreRequested = true;
  return (restoration ||= (async () => {
    do {
      await addon.data.operation;
      while (addon.data.operation) await addon.data.operation;
      restoreRequested = false;
      if (addon.data.alive) await runAction("restore");
    } while (restoreRequested && addon.data.alive);
  })().finally(() => {
    restoration = undefined;
  }));
}

/**
 * Opens the settings pane, where the administrator previews the publication,
 * compares it with the last one, and confirms it.
 */
function openPublication() {
  addon.data.previewOnOpen = true;
  Zotero.Utilities.Internal.openPreferences(addon.data.prefsPane!);
  const win = addon.data.prefsWindow;
  // An already loaded pane does not load again, so start the preview here.
  if (win && !win.closed && addon.data.publicationListener) {
    addon.data.previewOnOpen = false;
    void runAction("preview");
  }
}

export function unregisterWindow(win: Window) {
  for (const element of addon.data.windows.get(win) || []) element.remove();
  addon.data.windows.delete(win);
}

export function registerWindow(win: _ZoteroTypes.MainWindow) {
  unregisterWindow(win);
  if (!addon.data.alive || !isAdministrator()) return;
  const doc = win.document;
  const tools = doc.getElementById("menu_ToolsPopup");
  if (!tools) return;
  const separator = doc.createXULElement("menuseparator");
  separator.id = config.addonRef + "-separator";
  const menu = doc.createXULElement("menuitem");
  menu.id = config.addonRef + "-publish";
  menu.setAttribute("label", getString("publish-menu"));
  menu.addEventListener("command", openPublication);
  tools.append(separator, menu);
  addon.data.windows.set(win, [separator, menu]);
}
