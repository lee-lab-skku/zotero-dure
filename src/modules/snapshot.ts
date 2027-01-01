import { config } from "../../package.json";
import {
  PREFERENCE_ROOT,
  isPreferenceValue,
  isRecord,
  parsePreferences,
  safeFilename,
  type PreferenceValue,
} from "./policy";
import {
  applyAddons,
  installedAddons,
  parseAddons,
  resolveAddons,
  withoutOwnPin,
  type AddonFailure,
  type AddonRecord,
} from "./addons";
import {
  requireAdministrator,
  resolveGroup,
  isConfirmed,
  isPublisher,
  readPolicyText,
  ConfigurationChanged,
  deliveryPath,
  gitDelivery,
  publishingDestinations,
  type Destination,
} from "./configuration";
import {
  actionTitle,
  parseActions,
  readActions,
  readStoredActions,
  requireActionList,
  withoutShortcut,
  writeActions,
  type ActionRecord,
} from "./actions";
import {
  ACTIONS_NAME,
  BUNDLE_NAME,
  GROUP_FORMAT,
  MANIFEST_NAME,
  NewerFormat,
  PREVIOUS_GROUP_FORMAT,
  MultipleSnapshots,
  PendingSnapshot,
  RELEASE_FORMAT,
  SNAPSHOT_TITLE,
  MARKER_PREFIX,
  decodeBundle,
  encodeBundle,
  parseExtra,
  parseManifest,
  payloadText,
  snapshotExtra,
  type Manifest,
  type PayloadFile,
  type VerifiedFile,
} from "./format";
import {
  isEmptyPolicy,
  parseStoredPolicy,
  selectsContent,
  type Policy,
} from "./publicationPolicy";
import {
  diffPublications,
  previewAddons,
  previewBetterBibtexFiles,
  previewPreferences,
  previewResources,
  type AddonPreview,
  type BetterBibtexFilePreview,
  type PreferencePreview,
  type PreferenceState,
  type PublicationContent,
  type PublicationDiff,
  type ResourcePreview,
} from "./preview";
import {
  betterBibtexFileProblem,
  betterBibtexSizeProblem,
  readBetterBibtexFiles,
  writeBetterBibtexFiles,
} from "./betterBibtex";
import {
  compareWithProfile,
  type RestorationChanges,
} from "./restorationPreview";
import { isOutside, type ZoteroVersions } from "./zoteroVersions";
import { GitError, repositorySettings } from "./git";
import {
  discardPending,
  extractRelease,
  fetchRepository,
  newestRelease,
  pushPending,
  readPending,
  recordStage,
  releases,
  stageRelease,
  type GitPending,
  type GitRelease,
  type GitStage,
} from "./gitDelivery";

let activeSettingsRevision = 0;

function ensureAlive() {
  if (!addon.data.alive) throw new Error("Plugin stopped");
  if (addon.data.settingsRevision !== activeSettingsRevision)
    throw new ConfigurationChanged("Settings changed during the operation");
}

/** The stored policy could not be validated, so publishing is blocked. */
export class InvalidPolicy extends Error {}

/**
 * A prepared publication no longer matches the selected group, the stored
 * policy, or a destination's current snapshot, so it must be prepared again.
 */
export class StalePublication extends Error {}

/**
 * Publishing would empty the snapshot, because the policy is empty or
 * because nothing that it selects can be published from this profile.
 */
export class EmptyPublication extends Error {
  constructor(readonly reason: "policy" | "content") {
    super(
      reason === "policy"
        ? "The publication policy is empty"
        : "The publication policy selects nothing to publish",
    );
  }
}

/**
 * A prepared publication lacks an exact download that a selected add-on
 * needs, so the administrator has to decide how to go on.
 */
export class BlockedPublication extends Error {}

/**
 * A group snapshot item that publishing cannot update and members cannot
 * restore, such as one with another format or more than one attachment.
 */
export class InvalidSnapshotItem extends Error {}

/** Lowercase hexadecimal SHA-256 of some bytes. */
function sha256Hex(data: Uint8Array) {
  const hash = (
    Components.classes as unknown as nsXPCComponents_Classes
  )["@mozilla.org/security/hash;1"].createInstance(
    Components.interfaces.nsICryptoHash,
  );
  hash.init(Components.interfaces.nsICryptoHash.SHA256!);
  hash.update(data as unknown as number[], data.length);
  const binary = hash.finish(false);
  let hex = "";
  for (let index = 0; index < binary.length; index++)
    hex += binary.charCodeAt(index).toString(16).padStart(2, "0");
  return hex;
}

/**
 * Items with all their data. After startup, Zotero holds no items of a group
 * library until something opens or syncs it, and Zotero.Items.get() throws
 * for them, so restoration at startup has to load what it reads.
 */
async function loadItems(ids: number[]): Promise<Zotero.Item[]> {
  const items = await Zotero.Items.getAsync(ids);
  await Zotero.Items.loadDataTypes(items);
  return items;
}

/**
 * The snapshot items of a library outside the trash, oldest first: regular
 * items with the snapshot title or a marker line in Extra. A group holds at
 * most one, so every such item counts, whatever else it holds.
 */
export async function findSnapshots(libraryID: number) {
  const ids = new Set<number>();
  for (const [field, operator, value] of [
    ["title", "is", SNAPSHOT_TITLE],
    ["extra", "contains", MARKER_PREFIX.trim()],
  ] as const) {
    const search = new Zotero.Search();
    search.addCondition("libraryID", "is", String(libraryID));
    search.addCondition(field, operator, value);
    for (const id of await search.search()) ids.add(id);
  }
  return (await loadItems([...ids]))
    .filter(
      (item) =>
        !item.deleted &&
        item.libraryID === libraryID &&
        item.isRegularItem() &&
        (item.getField("title") === SNAPSHOT_TITLE ||
          parseExtra(String(item.getField("extra"))).marked),
    )
    .sort((a, b) => a.id - b.id);
}

/** The group's snapshot item, its attachment once present, and its digest. */
interface GroupSnapshot {
  item: Zotero.Item;
  /** The current format or the previous one, from the item's Extra field. */
  format: number;
  attachment?: Zotero.Item;
  /** The bundle's SHA-256 from the item's Extra field. */
  sha256?: string;
}

/**
 * Finds the group's one snapshot item and checks its structure. A second
 * item stops both restoration and publishing rather than choosing one,
 * because any member who can edit the group could have added it.
 */
async function locateGroupSnapshot(
  libraryID: number,
): Promise<GroupSnapshot | undefined> {
  const items = await findSnapshots(libraryID);
  if (!items.length) return;
  if (items.length > 1) throw new MultipleSnapshots(items.length);
  const [item] = items;
  const extra = parseExtra(String(item.getField("extra")));
  if (
    item.itemType !== "document" ||
    item.getField("title") !== SNAPSHOT_TITLE ||
    !extra.marked
  )
    throw new InvalidSnapshotItem(
      `Item ${item.key} is not a snapshot: it needs to be a Document titled "${SNAPSHOT_TITLE}" with a format line in Extra`,
    );
  // A later format is another version's snapshot, not a broken item.
  if (extra.format !== undefined && extra.format > GROUP_FORMAT)
    throw new NewerFormat(extra.format);
  if (extra.format !== GROUP_FORMAT && extra.format !== PREVIOUS_GROUP_FORMAT)
    throw new InvalidSnapshotItem(
      "Unsupported snapshot format: " + (extra.format ?? "invalid marker"),
    );
  const format = extra.format;
  // Trashed attachments are left out, as Zotero's item list leaves them out.
  const attachments = await loadItems(item.getAttachments());
  if (attachments.length > 1)
    throw new InvalidSnapshotItem(
      "The snapshot item has more than one attachment",
    );
  const [attachment] = attachments;
  if (
    attachment &&
    (attachment.attachmentLinkMode !==
      Zotero.Attachments.LINK_MODE_IMPORTED_FILE ||
      attachment.attachmentFilename !== BUNDLE_NAME)
  )
    throw new InvalidSnapshotItem(
      `The snapshot item's attachment is not a stored file named ${BUNDLE_NAME}`,
    );
  return { item, format, attachment, sha256: extra.sha256 };
}

/**
 * Identifies what the preview compared with, so publishing can detect a
 * change. The digest changes with every publication, and the modification
 * date with any edit of the item.
 */
function groupKey(snapshot: GroupSnapshot) {
  return [
    snapshot.item.key,
    String(snapshot.item.getField("dateModified")),
    snapshot.sha256 ?? "",
    snapshot.attachment?.key ?? "",
  ].join(":");
}

/**
 * Throws when this computer has not yet received the group's current
 * snapshot file. Writing over it then would upload a file based on an older
 * one, which Zotero's file sync treats as a conflict.
 */
function requireSyncedFile(snapshot: GroupSnapshot | undefined) {
  const local = Zotero.Sync.Storage.Local;
  if (
    snapshot?.attachment &&
    [
      local.SYNC_STATE_TO_DOWNLOAD,
      local.SYNC_STATE_FORCE_DOWNLOAD,
      local.SYNC_STATE_IN_CONFLICT,
    ].includes(snapshot.attachment.attachmentSyncState)
  )
    throw new StalePublication(
      "The group's snapshot file has not finished syncing to this computer. Sync Zotero, then preview the publication again.",
    );
}

/**
 * Reads the attachment's file when its digest matches the item's Extra
 * field. Otherwise it requests the file from Zotero's file sync, which
 * replaces a local file whose modification time differs from the server's,
 * and reads it again. A file that is still missing or different is pending:
 * the item has synced before the file, or someone changed one of them.
 */
async function bundleData(attachment: Zotero.Item, expected: string) {
  const read = async () => {
    const path = await attachment.getFilePathAsync();
    return path && (await IOUtils.exists(path))
      ? await IOUtils.read(path)
      : undefined;
  };
  let data = await read();
  if (!data || sha256Hex(data) !== expected) {
    ensureAlive();
    try {
      // On-demand download; it never starts a full sync.
      await Zotero.Sync.Runner.downloadFile(attachment);
    } catch (error) {
      Zotero.logError(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
    ensureAlive();
    data = await read();
  }
  if (!data)
    throw new PendingSnapshot(
      "missing",
      "The snapshot file has not finished syncing.",
    );
  if (sha256Hex(data) !== expected)
    throw new PendingSnapshot(
      "mismatch",
      "The snapshot file does not match the digest in the snapshot item.",
    );
  return data;
}

/** Reads and validates the group's snapshot as a whole. */
async function readGroupSnapshot({
  item,
  format,
  attachment,
  sha256,
}: GroupSnapshot) {
  if (!sha256)
    throw new InvalidSnapshotItem(
      "The snapshot item's Extra field has no valid sha256 line",
    );
  // Publishing saves the item first, so its attachment can sync later.
  if (!attachment)
    throw new PendingSnapshot(
      "missing",
      "The snapshot file has not finished syncing.",
    );
  ensureAlive();
  const bundle = decodeBundle(await bundleData(attachment, sha256), sha256Hex);
  if (bundle.format !== format)
    throw new InvalidSnapshotItem(
      "The snapshot file's format differs from the one in the item's Extra field",
    );
  return {
    ...validatePayload(bundle.files, item.libraryID + ":" + item.key),
    zoteroVersions: bundle.zoteroVersions,
  };
}

interface ResourceFile {
  id: string;
  title: string;
  fileName: string;
  data: Uint8Array;
}
/** What publishing captured, held in memory until it is confirmed. */
export interface Publication extends PublicationContent {
  styles: ResourceFile[];
  translators: ResourceFile[];
}

export interface PreparedPublication {
  groupID: number;
  groupName: string;
  settingsRevision: number;
  /** The stored policy text that the capture used. */
  policyText: string;
  /** Why the publication would carry nothing, if it would. */
  empty?: "policy" | "content";
  createdAt: string;
  content: Publication;
  preview: {
    preferences: PreferencePreview;
    addons: AddonPreview;
    styles: ResourcePreview;
    translators: ResourcePreview;
    betterBibtexFiles: BetterBibtexFilePreview;
    actions: ResourcePreview;
  };
  /** One comparison for each destination, in publishing order. */
  destinations: DestinationComparison[];
  /** Selected add-ons and data files that publishing leaves out. */
  warnings: string[];
  /** Selected add-ons without the exact download that they need. */
  blocked: string[];
}

/**
 * A publication compared with the current snapshot of one destination: the
 * group's snapshot item, or the repository's highest release tag, including
 * a publication whose push is still pending.
 */
export interface DestinationComparison {
  destination: Destination;
  /** Identifies the current snapshot, so publishing can detect a change. */
  previous?: string;
  /** The newest release's tag, for the Git destination. */
  previousTag?: string;
  previousPending?: boolean;
  /** Why the current snapshot could not be read for the comparison. */
  previousError?: string;
  /**
   * The current snapshot has the previous format. Publishing replaces it
   * with the current one, which earlier versions of the plugin cannot read.
   */
  upgradesFormat?: boolean;
  diff: PublicationDiff;
}

/** A destination's current snapshot, read before the profile is captured. */
interface CurrentSnapshot {
  comparison: Omit<DestinationComparison, "diff">;
  content?: PublicationContent;
}

function releaseKey(release: GitRelease) {
  return release.tag + ":" + release.object;
}

/**
 * Reads the profile's state and decides what a snapshot would carry. Values
 * and file contents are captured now, so the confirmed publication is the
 * one previewed even if the profile changes before publishing. `current`
 * holds the destinations' current snapshots, as far as they can be read.
 */
async function capture(policy: Policy, current: PublicationContent[]) {
  const carried = new Set(
    current.flatMap((content) => Object.keys(content.preferences)),
  );
  const states: PreferenceState[] = [];
  for (const key of Services.prefs.getChildList(PREFERENCE_ROOT + ".")) {
    const changed = Services.prefs.prefHasUserValue(key);
    if (!changed && !carried.has(key)) continue;
    const value: unknown = Zotero.Prefs.get(key, true);
    if (isPreferenceValue(value))
      states.push(changed ? { key, value } : { key, value, atDefault: true });
  }
  const preferences = previewPreferences(policy, states);

  const addons = previewAddons(
    policy,
    await resolveAddons(
      policy,
      current.flatMap((content) => content.addons),
    ),
    config.addonID,
  );

  await Zotero.Styles.init();
  const installedStyles = (
    Object.values(Zotero.Styles.getAll()) as {
      styleID: string;
      title: string;
      path: string;
      fileName: string;
    }[]
  ).map((style) => ({ ...style, id: style.styleID }));
  const styles = previewResources(policy.styles, installedStyles);

  const installedTranslators = (
    (await Zotero.Translators.getAll()) as {
      translatorID: string;
      label: string;
      fileName: string;
    }[]
  ).map((translator) => ({
    ...translator,
    id: translator.translatorID,
    title: translator.label,
    path: PathUtils.join(
      Zotero.getTranslatorsDirectory().path,
      translator.fileName,
    ),
  }));
  const translators = previewResources(
    policy.translators,
    installedTranslators,
  );

  const betterBibtexFiles = previewBetterBibtexFiles(
    policy.betterBibtexFiles,
    await readBetterBibtexFiles(
      policy.betterBibtexFiles.map((entry) => entry.name),
    ),
  );

  // Read only when asked for, so that a list that cannot be read stops no
  // publication that leaves actions out.
  const installedActions = policy.actions.length ? readActions() : [];
  const actions = previewResources(
    policy.actions,
    installedActions.map((entry) => ({
      id: entry.id,
      title: actionTitle(entry),
    })),
  );

  const read = async (
    selected: ResourcePreview,
    installed: { id: string; title: string; path: string; fileName: string }[],
  ) => {
    const files: ResourceFile[] = [];
    for (const { id } of selected.published) {
      const resource = installed.find((item) => item.id === id)!;
      files.push({
        id,
        title: resource.title,
        fileName: resource.fileName,
        data: await IOUtils.read(resource.path),
      });
    }
    return files;
  };
  const content: Publication = {
    // The protections already decided these names; validation still checks
    // the values, exactly as members will.
    preferences: parsePreferences(
      Object.fromEntries(
        preferences.published.map((entry) => [entry.key, entry.value]),
      ),
    ),
    addons: addons.published.map(({ record }) => record),
    styles: await read(styles, installedStyles),
    translators: await read(translators, installedTranslators),
    betterBibtexFiles: betterBibtexFiles.published.map(({ name, data }) => ({
      name,
      data,
    })),
    actions: installedActions
      .filter(({ id }) => actions.published.some((entry) => entry.id === id))
      .map(({ id, action }) => ({ id, action: withoutShortcut(action) })),
    zoteroVersions: policy.zoteroVersions,
  };
  const describe = (entry: AddonPreview["unavailable"][number]) =>
    entry.name + ": " + entry.problem;
  return {
    content,
    preview: {
      preferences,
      addons,
      styles,
      translators,
      betterBibtexFiles,
      actions,
    },
    blocked: addons.unavailable
      .filter((entry) => entry.autoUpdate === "off")
      .map(describe),
    warnings: [
      ...addons.unavailable
        .filter((entry) => entry.autoUpdate !== "off")
        .map(describe),
      ...betterBibtexFiles.unavailable.map(
        (entry) => entry.name + ": " + entry.problem,
      ),
    ],
  };
}

function requirePublishingGroup(
  prompt: boolean,
  destinations: Destination[],
) {
  if (!destinations.length)
    throw new Error(
      "Choose at least one destination to publish to in the plugin settings.",
    );
  const group = resolveGroup(prompt);
  if (!group)
    throw new Error("Choose an available group in the plugin settings.");
  requireAdministrator(group);
  if (
    destinations.includes("group") &&
    (!group.editable || !group.filesEditable)
  )
    throw new Error("This group does not allow editing items and files.");
  return group;
}

/**
 * The payload files of a publication, in name order. Both destinations
 * publish these same files: the repository as files beside a manifest, the
 * group as one bundle. Every file must be UTF-8 text, so that the bundle can
 * carry it as text.
 */
function payloadFiles(content: Publication): PayloadFile[] {
  const encoder = new TextEncoder();
  const files: PayloadFile[] = [
    {
      name: "preferences.json",
      data: encoder.encode(JSON.stringify(content.preferences)),
    },
    {
      name: "addons.json",
      data: encoder.encode(JSON.stringify(content.addons)),
    },
    ...[...content.styles, ...content.translators].map((file) => ({
      name: file.fileName,
      data: file.data,
    })),
    ...content.betterBibtexFiles.map(({ name, data }) => ({ name, data })),
  ];
  if (content.actions.length)
    files.push({
      name: ACTIONS_NAME,
      data: encoder.encode(JSON.stringify(content.actions)),
    });
  const names = new Set<string>();
  for (const file of files) {
    if (!safeFilename(file.name) || names.has(file.name.toLowerCase()))
      throw new Error("Unsafe or colliding filename: " + file.name);
    names.add(file.name.toLowerCase());
    payloadText(file);
  }
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Writes the payload files and the manifest of a release into a directory
 * and returns the names to commit.
 */
async function writeRelease(
  files: PayloadFile[],
  directory: string,
  createdAt: string,
  zoteroVersions?: ZoteroVersions,
) {
  for (const file of files)
    await IOUtils.write(PathUtils.join(directory, file.name), file.data);
  const manifest: Manifest = {
    format: RELEASE_FORMAT,
    createdAt,
    zoteroVersions,
    files: files.map((file) => ({
      name: file.name,
      sha256: sha256Hex(file.data),
    })),
  };
  await IOUtils.writeJSON(PathUtils.join(directory, MANIFEST_NAME), manifest);
  return [...files.map((file) => file.name), MANIFEST_NAME];
}

/**
 * Validates a release's files. A release is committed whole, so any problem,
 * including a missing file, is an error rather than a sync delay.
 */
async function readRelease(release: GitRelease, url: string) {
  const extracted = await extractRelease(release);
  try {
    const paths = extracted.paths;
    const incomplete = (problem: string) =>
      new Error(`Release ${release.tag} is incomplete: ${problem}`);
    const manifestPath = paths.get(MANIFEST_NAME);
    if (!manifestPath) throw incomplete("it has no " + MANIFEST_NAME);
    const manifest = parseManifest(await IOUtils.readJSON(manifestPath));
    if (paths.size !== manifest.files.length + 1)
      throw incomplete("its files do not match the manifest");
    const files: VerifiedFile[] = [];
    for (const entry of manifest.files) {
      const path = paths.get(entry.name);
      if (!path) throw incomplete("missing " + entry.name);
      // An oversized data file is rejected before it is loaded.
      const tooLarge =
        entry.name.endsWith(".csv") &&
        betterBibtexSizeProblem((await IOUtils.stat(path)).size ?? 0);
      if (tooLarge)
        throw new Error(
          `Invalid Better BibTeX data file ${entry.name}: ${tooLarge}`,
        );
      const data = await IOUtils.read(path);
      if (sha256Hex(data) !== entry.sha256)
        throw new Error("Snapshot checksum mismatch: " + entry.name);
      files.push({ ...entry, data });
    }
    return {
      ...validatePayload(files, "git:" + url + "#" + release.tag),
      format: manifest.format,
      zoteroVersions: manifest.zoteroVersions,
    };
  } finally {
    await IOUtils.remove(extracted.directory, { recursive: true });
  }
}

async function readCurrent(
  destination: Destination,
  group: Zotero.Group,
): Promise<CurrentSnapshot> {
  let content: PublicationContent | undefined;
  let previousError: string | undefined;
  const read = async (reader: () => Promise<PublicationContent>) => {
    try {
      content = await reader();
    } catch (error) {
      // A later format is no unreadable snapshot to publish over: a newer
      // version wrote it, and this one would replace it with less.
      if (error instanceof ConfigurationChanged || error instanceof NewerFormat)
        throw error;
      previousError = String(error);
    }
  };
  if (destination === "group") {
    // A second snapshot item or one that publishing cannot update stops the
    // preview, since publishing would refuse it.
    const snapshot = await locateGroupSnapshot(group.libraryID);
    if (snapshot) await read(() => readGroupSnapshot(snapshot));
    requireSyncedFile(snapshot);
    return {
      comparison: {
        destination,
        previous: snapshot && groupKey(snapshot),
        previousError,
        upgradesFormat: snapshot?.format === PREVIOUS_GROUP_FORMAT,
      },
      content,
    };
  }
  const settings = repositorySettings();
  await fetchRepository(settings);
  const release = newestRelease(await releases(settings));
  let upgradesFormat = false;
  if (release)
    await read(async () => {
      const current = await readRelease(release, settings.url.url);
      upgradesFormat = current.format !== RELEASE_FORMAT;
      return current;
    });
  return {
    comparison: {
      destination,
      previous: release && releaseKey(release),
      previousTag: release?.tag,
      previousPending: release?.pending,
      previousError,
      upgradesFormat,
    },
    content,
  };
}

/** Whether nothing was captured. The Zotero versions come from the policy. */
function isEmptyContent({
  preferences,
  zoteroVersions: _,
  ...lists
}: Publication) {
  return (
    !Object.keys(preferences).length &&
    Object.values(lists).every((list) => !list.length)
  );
}

async function prepare(): Promise<PreparedPublication> {
  const destinations = publishingDestinations();
  const group = requirePublishingGroup(true, destinations);
  const policyText = readPolicyText();
  const stored = parseStoredPolicy(policyText);
  if (stored.state === "invalid")
    throw new InvalidPolicy(
      "The stored publication policy is invalid, so publishing is blocked: " +
        stored.error,
    );
  const current: CurrentSnapshot[] = [];
  for (const destination of destinations) {
    current.push(await readCurrent(destination, group));
    ensureAlive();
  }
  const captured = await capture(
    stored.policy,
    current.flatMap((entry) => entry.content ?? []),
  );
  // A file that cannot be carried stops the preview rather than publishing.
  payloadFiles(captured.content);
  ensureAlive();
  return {
    groupID: group.id,
    groupName: group.name,
    settingsRevision: activeSettingsRevision,
    policyText,
    // A policy of Zotero versions alone is a choice, but selected settings
    // that all turn out missing are not.
    empty: isEmptyPolicy(stored.policy)
      ? "policy"
      : selectsContent(stored.policy) && isEmptyContent(captured.content)
        ? "content"
        : undefined,
    createdAt: new Date().toISOString(),
    ...captured,
    destinations: current.map(({ comparison, content }) => ({
      ...comparison,
      diff: diffPublications(content, captured.content),
    })),
  };
}

/** Writes a file through a temporary file renamed over it. */
async function replaceFile(path: string, data: Uint8Array) {
  await IOUtils.makeDirectory(PathUtils.parent(path)!, {
    createAncestors: true,
    ignoreExisting: true,
  });
  const temporary = path + ".zotero-dure.tmp";
  await IOUtils.remove(temporary, { ignoreAbsent: true });
  await IOUtils.write(path, data, { tmpPath: temporary, flush: true });
}

/**
 * The group-library destination. The group keeps one snapshot item with one
 * attachment, created by the first publication. Later publications replace
 * the attachment's file in place, then save the bundle's digest in the
 * item's Extra field and mark the file for upload in one transaction, so
 * nothing accumulates in the group or its trash.
 */
async function commitToGroup(
  group: Zotero.Group,
  target: GroupSnapshot | undefined,
  bundle: Uint8Array,
  directory: string,
) {
  const sha256 = sha256Hex(bundle);
  const attachment = target?.attachment;
  let item = target?.item;
  let created: Zotero.Item | undefined;
  let imported: Zotero.Item | undefined;
  let replaced: { path: string; previous?: Uint8Array } | undefined;
  let committed = false;
  try {
    if (!item) {
      created = item = new Zotero.Item("document");
      item.libraryID = group.libraryID;
      item.setField("title", SNAPSHOT_TITLE);
      item.setField("extra", snapshotExtra(sha256));
      await item.saveTx();
    }
    ensureAlive();
    requireAdministrator(group);
    if (attachment) {
      const path = attachment.getFilePath();
      if (!path) throw new Error("The snapshot attachment has no file path");
      replaced = {
        path,
        previous: (await IOUtils.exists(path))
          ? await IOUtils.read(path)
          : undefined,
      };
      await replaceFile(path, bundle);
    } else {
      // A new stored file starts out marked for upload.
      const file = PathUtils.join(directory, BUNDLE_NAME);
      await IOUtils.write(file, bundle);
      imported = await Zotero.Attachments.importFromFile({
        file,
        title: BUNDLE_NAME,
        parentItemID: item.id,
      });
    }
    const parent = item;
    await Zotero.DB.executeTransaction(async () => {
      parent.setField("extra", snapshotExtra(sha256));
      await parent.save();
      if (attachment) {
        // Zotero's own scan finds changed files only by modification time
        // and not on every sync, so the replaced file is marked directly.
        attachment.attachmentSyncState =
          Zotero.Sync.Storage.Local.SYNC_STATE_TO_UPLOAD;
        // As Zotero itself saves a sync state: a local change that is
        // neither item data to sync nor a user edit.
        await attachment.save({
          skipDateModifiedUpdate: true,
          skipClientDateModifiedUpdate: true,
          skipSyncedUpdate: true,
          skipNotifier: true,
          skipSelect: true,
        });
      }
    });
    committed = true;
    return item.id;
  } finally {
    // Undo only this publication's changes, so the earlier snapshot stays.
    // Zotero rolls back the database but not objects in memory, so existing
    // ones are reloaded from it.
    if (!committed) {
      try {
        if (created?.id) await Zotero.Items.erase(created.id);
        else if (imported?.id) await Zotero.Items.erase(imported.id);
        if (!created) await item?.reload(["primaryData", "itemData"], true);
        await attachment?.reload(["primaryData"], true);
        if (replaced) {
          if (replaced.previous)
            await replaceFile(replaced.path, replaced.previous);
          else await IOUtils.remove(replaced.path, { ignoreAbsent: true });
        }
      } catch (error) {
        Zotero.logError(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    }
  }
}

/**
 * Asks Zotero to sync the group now, so the snapshot reaches members without
 * waiting for the next automatic sync. Zotero runs one sync at a time, so a
 * request during a running sync starts after it. The sync is not awaited.
 */
function requestSync(libraryID: number) {
  if (!Zotero.Sync.Runner.enabled) return "unavailable";
  Promise.resolve(
    Zotero.Sync.Runner.sync({ background: true, libraries: [libraryID] }),
  ).catch((error: unknown) =>
    Zotero.logError(error instanceof Error ? error : new Error(String(error))),
  );
  return "requested";
}

/** What publishing did at each destination. */
export interface PublicationResult {
  /** The group's snapshot item. */
  itemID?: number;
  /** Whether a sync of the group was requested, or sync is not set up. */
  sync?: "requested" | "unavailable";
  /** File syncing is off for group libraries, so members miss the file. */
  fileSyncDisabled?: boolean;
  /** The new release; when its push failed, it stays pending for a retry. */
  git?: { tag: string; pushed: boolean; error?: GitError };
  warnings: string[];
}

async function pushRecorded(
  settings: ReturnType<typeof repositorySettings>,
  pending: GitPending,
): Promise<NonNullable<PublicationResult["git"]>> {
  try {
    await pushPending(settings);
    return { tag: pending.tag, pushed: true };
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    return { tag: pending.tag, pushed: false, error };
  }
}

/**
 * Publishes the confirmed capture to every destination. Both destinations
 * are checked against the preview and the Git commit is built before the
 * group changes, so a failure up to then changes neither. The push comes
 * last; when it fails, the release stays committed and tagged locally as
 * pending, and the result says so.
 */
async function publish(
  prepared: PreparedPublication,
): Promise<PublicationResult> {
  if (prepared.blocked.length)
    throw new BlockedPublication(prepared.blocked.join("\n"));
  if (prepared.empty) throw new EmptyPublication(prepared.empty);
  const destinations = publishingDestinations();
  const group = requirePublishingGroup(false, destinations);
  if (
    group.id !== prepared.groupID ||
    prepared.settingsRevision !== activeSettingsRevision
  )
    throw new StalePublication(
      "The selected group changed after the preview. Preview the publication again.",
    );
  if (
    destinations.join() !==
    prepared.destinations.map((entry) => entry.destination).join()
  )
    throw new StalePublication(
      "The publishing destinations changed after the preview. Preview the publication again.",
    );
  if (readPolicyText() !== prepared.policyText)
    throw new StalePublication(
      "The publication policy changed after the preview. Preview the publication again.",
    );
  const expected = (destination: Destination) =>
    prepared.destinations.find((entry) => entry.destination === destination)
      ?.previous;
  let target: GroupSnapshot | undefined;
  if (destinations.includes("group")) {
    target = await locateGroupSnapshot(group.libraryID);
    if ((target && groupKey(target)) !== expected("group"))
      throw new StalePublication(
        "The group's snapshot changed after the comparison. Preview the publication again.",
      );
    requireSyncedFile(target);
  }
  // One capture, one creation time, and the same files for every destination.
  const files = payloadFiles(prepared.content);
  const directory = await IOUtils.createUniqueDirectory(
    Zotero.getTempDirectory().path,
    config.addonRef + "-",
  );
  try {
    let stage: GitStage | undefined;
    const settings = destinations.includes("git")
      ? repositorySettings()
      : undefined;
    if (settings) {
      const names = await writeRelease(
        files,
        directory,
        prepared.createdAt,
        prepared.content.zoteroVersions,
      );
      ensureAlive();
      stage = await stageRelease(settings, directory, names);
      if ((stage.previous && releaseKey(stage.previous)) !== expected("git"))
        throw new StalePublication(
          "The repository's newest snapshot changed after the comparison. Preview the publication again.",
        );
      ensureAlive();
    }
    requireAdministrator(group);
    const result: PublicationResult = { warnings: prepared.warnings };
    if (destinations.includes("group")) {
      result.itemID = await commitToGroup(
        group,
        target,
        encodeBundle(
          files,
          prepared.createdAt,
          sha256Hex,
          prepared.content.zoteroVersions,
        ),
        directory,
      );
      result.sync = requestSync(group.libraryID);
      result.fileSyncDisabled =
        !Zotero.Sync.Storage.Local.getEnabledForLibrary(group.libraryID);
    }
    if (stage && settings)
      result.git = await pushRecorded(settings, await recordStage(stage));
    return result;
  } finally {
    await IOUtils.remove(directory, { recursive: true });
  }
}

async function retryPush() {
  // A build without the Git path ignores a release left pending by one with it.
  if (!gitDelivery) return;
  const pending = readPending();
  if (!pending) return;
  requirePublishingGroup(false, ["git"]);
  await pushPending(repositorySettings());
  return pending.tag;
}

interface SnapshotResource {
  name: string;
  id: string;
  data: Uint8Array;
}

/**
 * Validates a whole snapshot from its verified files, whichever destination
 * they came from. Members apply everything it carries except protected
 * preferences, which parsePreferences drops.
 */
function validatePayload(files: VerifiedFile[], origin: string) {
  const json = (name: string) => {
    const file = files.find((entry) => entry.name === name)!;
    try {
      return JSON.parse(payloadText(file)) as unknown;
    } catch (error) {
      throw new Error(`Invalid ${name}: ${String(error)}`);
    }
  };
  const preferences: Record<string, PreferenceValue> = parsePreferences(
    json("preferences.json"),
  );
  const addons: AddonRecord[] = withoutOwnPin(
    parseAddons(json("addons.json")),
    config.addonID,
  );
  const actions: ActionRecord[] = files.some(({ name }) => name === ACTIONS_NAME)
    ? parseActions(json(ACTIONS_NAME))
    : [];
  const styles: SnapshotResource[] = [];
  const translators: SnapshotResource[] = [];
  const betterBibtexFiles: { name: string; data: Uint8Array }[] = [];
  for (const { name, data } of files) {
    if (name.endsWith(".csv")) {
      // isPayloadName admitted only valid data file names.
      const problem = betterBibtexFileProblem(data);
      if (problem)
        throw new Error(`Invalid Better BibTeX data file ${name}: ${problem}`);
      betterBibtexFiles.push({ name, data });
    } else if (name.endsWith(".csl")) {
      const style = new Zotero.Style(payloadText({ name, data }));
      styles.push({ name, id: style.styleID, data });
    } else if (name.endsWith(".js")) {
      const metadata = payloadText({ name, data }).match(
        /^\s*(\{[\s\S]*?\n\})/,
      );
      if (!metadata) throw new Error("Invalid translator metadata: " + name);
      const parsed: unknown = JSON.parse(metadata[1]);
      if (!isRecord(parsed) || typeof parsed.translatorID !== "string")
        throw new Error("Invalid translator ID: " + name);
      translators.push({ name, id: parsed.translatorID, data });
    }
  }
  const digests = files
    .map((file) => file.name + ":" + file.sha256)
    .sort((a, b) => a.localeCompare(b));
  return {
    preferences,
    addons,
    styles,
    translators,
    betterBibtexFiles,
    actions,
    fingerprint: origin + ":" + digests.join("|"),
  };
}

function snapshotTranslatorTargets(
  translators: SnapshotResource[],
  installed: { translatorID: string; fileName: string }[],
) {
  const ids = new Set<string>();
  const names = new Set<string>();
  return translators.map((translator) => {
    if (ids.has(translator.id))
      throw new Error("Duplicate translator ID: " + translator.id);
    ids.add(translator.id);
    const existing = installed.find(
      (entry) => entry.translatorID === translator.id,
    );
    const name = existing?.fileName || translator.name;
    if (
      !safeFilename(name) ||
      names.has(name.toLowerCase()) ||
      installed.some(
        (entry) =>
          entry.fileName.toLowerCase() === name.toLowerCase() &&
          entry.translatorID !== translator.id,
      )
    )
      throw new Error("Colliding translator filename: " + name);
    names.add(name.toLowerCase());
    return { ...translator, name };
  });
}

export type RestoreStatus =
  | "unconfigured"
  /** This profile supplies the settings, so it restores nothing. */
  | "publisher"
  /** The selected group has not yet been confirmed in this profile. */
  | "unconfirmed"
  | "missing"
  | "missing-release"
  /** This Zotero is outside the snapshot's versions, so nothing was applied. */
  | "outside-versions"
  | "unchanged"
  | "restored"
  /** Restored, and a data file or an action changed since Zotero started. */
  | "restored-restart";

async function restore(): Promise<RestoreStatus> {
  addon.data.zoteroVersions = undefined;
  const group = resolveGroup(false);
  if (!group) return "unconfigured";
  if (isPublisher(group)) return "publisher";
  if (!isConfirmed(group)) return "unconfirmed";
  const snapshot = await loadSnapshot(group);
  if (typeof snapshot === "string") return snapshot;
  const { zoteroVersions } = snapshot;
  if (zoteroVersions && runsOutside(zoteroVersions)) return "outside-versions";
  return apply(snapshot);
}

/** Whether this Zotero is outside some versions, by Zotero's own ordering. */
export function runsOutside(versions: ZoteroVersions) {
  return isOutside(versions, Zotero.version, (a, b) =>
    Services.vc.compare(a, b),
  );
}

type Snapshot = ReturnType<typeof validatePayload> & {
  zoteroVersions?: ZoteroVersions;
};

/**
 * The validated snapshot on the member's delivery path, or why there is
 * none. Its Zotero versions are kept for the warning.
 */
async function loadSnapshot(
  group: Zotero.Group,
): Promise<Snapshot | "missing" | "missing-release"> {
  addon.data.zoteroVersions = undefined;
  const snapshot = await readSelectedPath(group);
  if (typeof snapshot !== "string")
    addon.data.zoteroVersions = snapshot.zoteroVersions;
  return snapshot;
}

async function readSelectedPath(
  group: Zotero.Group,
): Promise<Snapshot | "missing" | "missing-release"> {
  if (deliveryPath() === "git") return loadRelease();
  const snapshot = await locateGroupSnapshot(group.libraryID);
  return snapshot ? readGroupSnapshot(snapshot) : "missing";
}

/** What restoring the selected group's snapshot would change now. */
export interface RestorationPreview {
  groupName: string;
  status: "ready" | "missing" | "missing-release";
  changes?: RestorationChanges;
}

/**
 * Compares the snapshot with this profile without changing it. Returns
 * nothing where restoration does not apply.
 */
async function inspect(): Promise<RestorationPreview | undefined> {
  const group = resolveGroup(false);
  if (!group || isPublisher(group)) return;
  const groupName = group.name;
  const snapshot = await loadSnapshot(group);
  if (typeof snapshot === "string") return { groupName, status: snapshot };
  const installed = snapshot.translators.length
    ? ((await Zotero.Translators.getAll()) as {
        translatorID: string;
        fileName: string;
      }[])
    : [];
  // Restoration would refuse colliding translators, so the preview does too.
  snapshotTranslatorTargets(snapshot.translators, installed);
  const translators = [];
  for (const { id } of snapshot.translators) {
    const found = installed.find((entry) => entry.translatorID === id);
    if (found)
      translators.push({
        id,
        data: await IOUtils.read(
          PathUtils.join(
            Zotero.getTranslatorsDirectory().path,
            found.fileName,
          ),
        ),
      });
  }
  const styles = [];
  if (snapshot.styles.length) await Zotero.Styles.init();
  for (const { id } of snapshot.styles) {
    const found = Zotero.Styles.get(id) as { path: string } | false;
    if (found) styles.push({ id, data: await IOUtils.read(found.path) });
  }
  const changes = compareWithProfile(
    snapshot,
    {
      preferences: Object.fromEntries(
        Object.keys(snapshot.preferences).map((key) => [
          key,
          Zotero.Prefs.get(key, true) as PreferenceValue | undefined,
        ]),
      ),
      addons: snapshot.addons.length ? await installedAddons() : [],
      styles,
      translators,
      betterBibtexFiles: await readBetterBibtexFiles(
        snapshot.betterBibtexFiles.map((file) => file.name),
      ),
      actions: snapshot.actions.length ? readStoredActions() : [],
    },
    (a, b) => Services.vc.compare(a, b),
  );
  ensureAlive();
  return { groupName, status: "ready", changes };
}

/**
 * Reads the repository's highest release tag. When the fetch fails, the
 * release fetched last is used instead and the failure is reported with
 * it, so a member offline keeps the lab's settings.
 */
async function loadRelease(): Promise<Snapshot | "missing-release"> {
  const settings = repositorySettings();
  addon.data.git = {};
  try {
    await fetchRepository(settings);
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    addon.data.git.fetchError = error;
  }
  ensureAlive();
  const found = await releases(settings);
  for (const [tag, release] of found) if (release.pending) found.delete(tag);
  const release = newestRelease(found);
  if (!release) {
    if (addon.data.git.fetchError) throw addon.data.git.fetchError;
    return "missing-release";
  }
  addon.data.git.tag = release.tag;
  return readRelease(release, settings.url.url);
}

/** Everything in the snapshot was applied except some add-ons. */
export class IncompleteRestoration extends Error {
  constructor(readonly failures: AddonFailure[]) {
    super(
      "Some add-ons could not be installed: " +
        failures
          .map(({ name, error }) => `${name} (${error.message})`)
          .join(", "),
    );
  }
}

async function apply(snapshot: Snapshot): Promise<RestoreStatus> {
  // In the same session, a snapshot is not applied again, so that a member's
  // later changes last until the next start. Only its failed add-ons are.
  const repeated = addon.data.lastApplied === snapshot.fingerprint;
  const incomplete = repeated ? addon.data.incomplete : undefined;
  if (repeated && !incomplete) return "unchanged";
  if (!incomplete) await applySettings(snapshot);
  // Self-update must be last: it can shut down this plugin's sandbox.
  const records = snapshot.addons
    .filter(({ id }) => !incomplete || incomplete.includes(id))
    .sort(
      (a, b) =>
        Number(a.id === config.addonID) - Number(b.id === config.addonID),
    );
  ensureAlive();
  const failures = await applyAddons(
    records,
    () =>
      addon.data.alive &&
      addon.data.settingsRevision === activeSettingsRevision,
  );
  ensureAlive();
  addon.data.lastApplied = snapshot.fingerprint;
  addon.data.incomplete = failures.length
    ? failures.map(({ id }) => id)
    : undefined;
  if (failures.length) throw new IncompleteRestoration(failures);
  return addon.data.restartNeeded ? "restored-restart" : "restored";
}

/** Applies everything but the add-ons. */
async function applySettings(snapshot: Snapshot) {
  // Match translators by ID so a renamed, newer local copy cannot win
  // Zotero's duplicate-file resolution after restoring the carried version.
  const translators = snapshotTranslatorTargets(
    snapshot.translators,
    snapshot.translators.length ? await Zotero.Translators.getAll() : [],
  );
  ensureAlive();
  // Checked before the first write, like the data files' targets.
  if (snapshot.actions.length) requireActionList();
  // Data files come first, so that a citation-key formula among the
  // preferences meets its lookup tables in place.
  // Better BibTeX keeps a table it has read until Zotero restarts, and reads
  // charmap.csv only at startup. Actions & Tags lists new actions in its
  // menus and runs those for its startup event only after a restart. That
  // stays true for the session, also when a later step or pass fails or finds
  // nothing left to change.
  const changedFiles = await writeBetterBibtexFiles(
    snapshot.betterBibtexFiles,
    ensureAlive,
  );
  if (changedFiles.length) addon.data.restartNeeded = true;
  for (const [key, value] of Object.entries(snapshot.preferences)) {
    ensureAlive();
    if (Zotero.Prefs.get(key, true) !== value)
      Zotero.Prefs.set(key, value, true);
  }
  if (writeActions(snapshot.actions, ensureAlive))
    addon.data.restartNeeded = true;
  for (const style of snapshot.styles) {
    ensureAlive();
    await Zotero.Styles.install(
      { string: payloadText(style) },
      style.name,
      true,
    );
  }
  for (const translator of translators) {
    ensureAlive();
    await IOUtils.write(
      PathUtils.join(Zotero.getTranslatorsDirectory().path, translator.name),
      translator.data,
    );
  }
  if (translators.length) await Zotero.Translators.reinit();
}

// The UI and public API share the same operation gate.
let busy = false;
async function exclusive<T>(operation: () => Promise<T>): Promise<T> {
  if (busy) throw new Error("A snapshot operation is already running.");
  busy = true;
  activeSettingsRevision = addon.data.settingsRevision;
  try {
    return await operation();
  } finally {
    busy = false;
  }
}

/**
 * Captures what publishing would carry and compares it with the group's
 * newest snapshot, without changing the group.
 */
export function preparePublication() {
  return exclusive(prepare);
}

/**
 * Publishes a prepared publication once the administrator has confirmed it.
 * It is rejected as stale if the group, the stored policy, or the group's
 * newest snapshot changed after it was prepared.
 */
export function publishSnapshot(prepared: PreparedPublication) {
  return exclusive(() => publish(prepared));
}

export function restoreSnapshot() {
  return exclusive(restore);
}

/** Shows what restoring would change in this profile, without changing it. */
export function previewRestoration() {
  return exclusive(inspect);
}

/**
 * Pushes the pending release again and returns its tag, or undefined when
 * nothing is pending or the build has no Git path.
 */
export function retryPendingPush() {
  return exclusive(retryPush);
}

/**
 * Forgets the pending release; its commit and tag are never pushed. A build
 * without the Git path leaves it as it is.
 */
export function discardPendingRelease() {
  return exclusive(async () => {
    if (gitDelivery) await discardPending();
  });
}
