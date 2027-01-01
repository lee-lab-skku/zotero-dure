import {
  preparePublication,
  publishSnapshot,
  restoreSnapshot,
  previewRestoration,
  findSnapshots,
  retryPendingPush,
  discardPendingRelease,
  type PreparedPublication,
  type RestorationPreview,
} from "./modules/snapshot";
import type { Detection, GitError } from "./modules/git";
import type { ZoteroVersions } from "./modules/zoteroVersions";
import { config } from "../package.json";
import hooks from "./hooks";
import { createZToolkit } from "./utils/ztoolkit";

export default class Addon {
  data = {
    alive: true,
    config,
    env: __env__,
    initialized: false,
    ztoolkit: createZToolkit(),
    locale: undefined as { current: Localization } | undefined,
    windows: new Map<Window, Element[]>(),
    prefsWindow: undefined as Window | undefined,
    prefsPane: undefined as string | undefined,
    observer: undefined as string | undefined,
    operation: undefined as Promise<unknown> | undefined,
    lastApplied: undefined as string | undefined,
    // The IDs of that snapshot's add-ons that failed.
    incomplete: undefined as string[] | undefined,
    // Whether a restored data file or action waits for Zotero to restart.
    restartNeeded: false,
    // The Zotero versions that the snapshot read last asks for, and the
    // warning about them that this session has already shown.
    zoteroVersions: undefined as ZoteroVersions | undefined,
    versionWarningShown: undefined as string | undefined,
    status: "",
    // The administrator's latest preview, awaiting confirmation, and the
    // last publishing message.
    publication: {} as { prepared?: PreparedPublication; message?: string },
    publicationListener: undefined as (() => void) | undefined,
    deliveryListener: undefined as (() => void) | undefined,
    previewOnOpen: false,
    // What restoring would change for a member, as last previewed.
    restorationPreview: undefined as RestorationPreview | undefined,
    restorationListener: undefined as (() => void) | undefined,
    // The Git path's last fetch and restored tag, and the last detection.
    git: {} as { tag?: string; fetchError?: GitError },
    detection: undefined as
      | { running: boolean; result?: Detection; error?: string }
      | undefined,
    settingsRevision: 0,
    starting: undefined as Promise<void> | undefined,
  };
  hooks = hooks;
  api = {
    preparePublication,
    publishSnapshot,
    restoreSnapshot,
    previewRestoration,
    findSnapshots,
    retryPendingPush,
    discardPendingRelease,
  };
}
