import { config } from "../../package.json";

export type PreferenceValue = string | number | boolean;

/**
 * The only preference namespace that publishing reads. A snapshot written by
 * this plugin therefore never carries a name outside it.
 */
export const PREFERENCE_ROOT = "extensions";

/**
 * A fixed protection: preferences that neither publishing nor restoration
 * accepts, whatever the administrator's publication policy selects.
 *
 * - `key`: exactly this preference name.
 * - `branch`: every preference whose name starts with `match` + ".".
 * - `pattern`: every name that the regular expression `match` matches,
 *   case-insensitively.
 * - `outside`: every name that is not in the branch `match`.
 */
export interface Protection {
  kind: "key" | "branch" | "pattern" | "outside";
  match: string;
  reason: string;
}

// Zotero preferences that name a library, collection, saved search or item by
// its ID in the profile's own database, with what each one holds. In another
// profile such an ID names something else or nothing. My Library has the
// same ID in every profile, so a preference that can name only it, such as
// `publications`, is not listed.
const LOCAL_IDS: readonly (readonly [key: string, holds: string])[] = [
  ["lastViewedFolder", "The library, collection or search that was open last"],
  [
    "newLibraryTabTarget",
    "The library or collection that new library tabs open",
  ],
  [
    "sourceList.persist",
    "The libraries and collections that are expanded in the collection tree",
  ],
  ["duplicateLibraries", "The libraries that hide Duplicate Items"],
  ["unfiledLibraries", "The libraries that hide Unfiled Items"],
  ["recentlyReadLibraries", "The libraries that hide Recently Read"],
  ["retractedLibraries", "The libraries that hide Retracted Items"],
  [
    "retractions.recentItems",
    "The retracted items that Zotero has yet to announce",
  ],
  [
    "recentSaveTargets",
    "The libraries and collections that the Zotero Connector saved to last",
  ],
  [
    "feeds.lastTranslationTarget",
    "The library or collection that feed items were last added to",
  ],
  [
    "documentCitations.lastAddToTarget",
    "The library or collection that a document's cited items were last added to",
  ],
  [
    "integration.citationDialogCollectionLastSelected",
    "The library, collection or search selected last in the citation dialog",
  ],
  [
    "sync.storage.watcher.scannedLibraries",
    "The libraries whose attachment files Zotero has scanned on this computer",
  ],
];

// Preferences that are personal to each profile: copying them from the
// publisher would expose or overwrite a member's account or data. They are
// data rather than comments so that the policy editor can show each reason.
// Publishing and restoration both apply them through protectionFor.
export const PROTECTIONS: readonly Protection[] = [
  {
    kind: "key",
    match: "extensions.zotero.sync.server.username",
    reason:
      "Zotero sync account name; the API key itself is kept in the login store.",
  },
  // Zotero clears the WebDAV settings when the account changes.
  {
    kind: "key",
    match: "extensions.zotero.sync.storage.username",
    reason: "WebDAV account name; the password is kept in the login store.",
  },
  {
    kind: "key",
    match: "extensions.zotero.sync.storage.url",
    reason: "WebDAV server address of this profile's file sync account.",
  },
  {
    kind: "key",
    match: "extensions.zotero.sync.storage.scheme",
    reason: "WebDAV server scheme of this profile's file sync account.",
  },
  {
    kind: "key",
    match: "extensions.zotero.dataDir",
    reason: "Zotero data directory, a local filesystem path.",
  },
  {
    kind: "key",
    match: "extensions.zotero.useDataDir",
    reason: "Whether Zotero uses a custom data directory.",
  },
  {
    kind: "key",
    match: "extensions.zotero.lastDataDir",
    reason: "Previous Zotero data directory, a local filesystem path.",
  },
  {
    kind: "key",
    match: "extensions.zotero.baseAttachmentPath",
    reason: "Linked attachment base directory, a local filesystem path.",
  },
  {
    kind: "key",
    match: "extensions.zotero.rtfScan.lastInputFile",
    reason: "File that RTF Scan last read, a local filesystem path.",
  },
  {
    kind: "key",
    match: "extensions.zotero.rtfScan.lastOutputFile",
    reason: "File that RTF Scan last wrote, a local filesystem path.",
  },
  {
    kind: "key",
    match: "extensions.zotero.scaffold.translatorsDir",
    reason:
      "Translators folder of Zotero's Translator Editor, a local filesystem path.",
  },
  // Written on macOS, where Zotero compares it with the folder in use.
  {
    kind: "key",
    match: "extensions.zotero.sync.storage.watcher.fsEventsStoragePath",
    reason:
      "Attachment storage folder that Zotero watches for changed files, a local filesystem path.",
  },
  ...LOCAL_IDS.map(
    ([key, holds]): Protection => ({
      kind: "key",
      match: "extensions.zotero." + key,
      reason: holds + ", named by ID in this profile's database.",
    }),
  ),
  {
    kind: "key",
    match: "extensions.zotero.translators.better-bibtex.baseAttachmentPath",
    reason:
      "Better BibTeX base directory for attachment paths in exports, a local filesystem path.",
  },
  // Better BibTeX stores where it found a program, such as Git, and runs the
  // stored file if it exists.
  {
    kind: "branch",
    match: "extensions.zotero.translators.better-bibtex.path",
    reason:
      "Programs that Better BibTeX runs, such as Git, each a local filesystem path.",
  },
  {
    kind: "key",
    match: "extensions.zotero.translators.better-bibtex.platform",
    reason: "Operating system that Better BibTeX detected on this computer.",
  },
  {
    kind: "key",
    match: "extensions.zotero.actionsTags.actions.linkBridgeToken",
    reason:
      "Token that authorizes local requests to the Actions & Tags link bridge.",
  },
  // Restoring the list as a preference would drop the member's own actions.
  {
    kind: "key",
    match: "extensions.actionsTags.rules",
    reason:
      "The list of Actions & Tags actions. Select single actions under Actions & Tags actions instead.",
  },
  {
    kind: "branch",
    match: "extensions.actionsTags.rules",
    reason:
      "An Actions & Tags action. Select it under Actions & Tags actions instead.",
  },
  // Turned off or slowed down, these would stop this plugin's own updates
  // as well, and members held at one version could not read a later snapshot
  // format. An add-on's own Automatic Updates setting holds a version instead.
  {
    kind: "branch",
    match: "extensions.update",
    reason:
      "Zotero's settings for updating plugins, which also keep Zotero Dure itself up to date. To hold a plugin at one version, set its Automatic Updates to Off.",
  },
  // Derived from the package identity so that the rule follows a rename. The
  // stored publication policy lives here, so no snapshot carries it.
  {
    kind: "branch",
    match: config.prefsPrefix,
    reason:
      "Zotero Dure's own settings, such as the selected group and the publication policy.",
  },
  // The sibling `autoExport` mode preference is not a job and stays selectable.
  {
    kind: "branch",
    match: "extensions.zotero.translators.better-bibtex.autoExport",
    reason:
      "Better BibTeX auto-export jobs, each stored under its output file path.",
  },
  // For plugins not reviewed here.
  {
    kind: "pattern",
    match: "password|passwd|secret|token|api[-_.]?key|credential",
    reason: "The name suggests a credential.",
  },
  // Publishing never reads other preferences, so a snapshot that carries one
  // was not written by publishing. This keeps Firefox's own settings, such as
  // network and security preferences, out of reach of an altered snapshot.
  {
    kind: "outside",
    match: PREFERENCE_ROOT,
    reason:
      "Outside the extensions branch, the only one that publishing reads.",
  },
];

const PATTERNS = new Map(
  PROTECTIONS.filter((entry) => entry.kind === "pattern").map((entry) => [
    entry,
    new RegExp(entry.match, "i"),
  ]),
);

/** The first protection that covers a preference name, if any. */
export function protectionFor(key: string): Protection | undefined {
  return PROTECTIONS.find((entry) => {
    switch (entry.kind) {
      case "key":
        return key === entry.match;
      case "branch":
        return key.startsWith(entry.match + ".");
      case "pattern":
        return PATTERNS.get(entry)!.test(key);
      case "outside":
        return !key.startsWith(entry.match + ".");
    }
  });
}

export function isProtectedPreference(key: string): boolean {
  return !!protectionFor(key);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isPreferenceValue(value: unknown): value is PreferenceValue {
  return (
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" &&
      Number.isInteger(value) &&
      value >= -2147483648 &&
      value <= 2147483647)
  );
}

/**
 * Validates a snapshot's preferences.json and drops protected names. Every
 * value must have a preference type, including those of dropped names, so a
 * malformed file is rejected as a whole.
 */
export function parsePreferences(
  value: unknown,
): Record<string, PreferenceValue> {
  if (!isRecord(value)) throw new Error("Invalid preferences.json");
  const result: Record<string, PreferenceValue> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!isPreferenceValue(entry))
      throw new Error("Invalid preference value: " + key);
    if (!isProtectedPreference(key)) result[key] = entry;
  }
  return result;
}

export function positiveID(value: unknown): number | undefined {
  if (typeof value !== "number" && typeof value !== "string") return;
  if (typeof value === "string" && !/^\d+$/.test(value)) return;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

export function safeFilename(name: string): boolean {
  return (
    !!name &&
    name !== "." &&
    name !== ".." &&
    !/[\\/:*?"<>|]/.test(name) &&
    ![...name].some((character) => character.charCodeAt(0) < 32) &&
    !/[. ]$/.test(name) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)
  );
}
