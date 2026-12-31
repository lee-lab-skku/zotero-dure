import type { PreferenceValue } from "./policy";
import { actionTitle, changedActions, type ActionRecord } from "./actions";
import {
  describeMissing,
  type AutoUpdate,
  type InstalledAddon,
} from "./addons";
import { sameBytes, type PublicationContent } from "./preview";

/*
 * What restoring a snapshot would change in a member's profile. The caller
 * gathers the profile's state; these functions only compare, so they are
 * unit-tested in Node. Anything that already matches is left out.
 */

interface NamedFile {
  name: string;
  data: Uint8Array;
}
/** A validated snapshot, whose styles and translators keep their file names. */
export interface SnapshotContent extends PublicationContent {
  styles: (NamedFile & { id: string })[];
  translators: (NamedFile & { id: string })[];
}

/** The parts of a member's profile that the snapshot could change. */
export interface ProfileState {
  preferences: Record<string, PreferenceValue | undefined>;
  addons: InstalledAddon[];
  styles: { id: string; data: Uint8Array }[];
  translators: { id: string; data: Uint8Array }[];
  betterBibtexFiles: { name: string; data?: Uint8Array }[];
  actions: ActionRecord[];
}

export interface FileChanges {
  added: string[];
  replaced: string[];
}
export interface AddonChange {
  id: string;
  name: string;
  action?: "install" | "upgrade" | "downgrade";
  before?: string;
  /** The version to install, or undefined for the newest one. */
  after?: string;
  /** The automatic update setting, when it changes. */
  autoUpdate?: AutoUpdate;
}
export interface RestorationChanges {
  preferences: {
    key: string;
    before?: PreferenceValue;
    after: PreferenceValue;
  }[];
  addons: AddonChange[];
  styles: FileChanges;
  translators: FileChanges;
  betterBibtexFiles: FileChanges;
  /** Actions & Tags actions, by the names it shows. */
  actions: FileChanges;
}

function compareFiles<T extends NamedFile>(
  files: T[],
  current: (file: T) => { data?: Uint8Array } | undefined,
): FileChanges {
  const changes: FileChanges = { added: [], replaced: [] };
  for (const file of files) {
    const found = current(file);
    if (!found) changes.added.push(file.name);
    else if (!found.data || !sameBytes(found.data, file.data))
      changes.replaced.push(file.name);
  }
  return changes;
}

/** `compareVersions` orders versions as Zotero does, like `Services.vc`. */
export function compareWithProfile(
  snapshot: SnapshotContent,
  profile: ProfileState,
  compareVersions: (a: string, b: string) => number,
): RestorationChanges {
  const addons: AddonChange[] = [];
  for (const record of snapshot.addons) {
    const current = profile.addons.find((addon) => addon.id === record.id);
    const change: AddonChange = {
      id: record.id,
      name: current?.name || describeMissing(record),
      before: current?.version,
    };
    const exact = record.autoUpdate === "off" ? record.version : undefined;
    if (!current) {
      change.action = "install";
      change.after = exact;
    } else if (exact !== undefined && exact !== current.version) {
      change.action =
        compareVersions(exact, current.version) < 0 ? "downgrade" : "upgrade";
      change.after = exact;
    }
    if ((current?.autoUpdate ?? "default") !== record.autoUpdate)
      change.autoUpdate = record.autoUpdate;
    if (change.action || change.autoUpdate) addons.push(change);
  }
  const actions = changedActions(snapshot.actions, profile.actions);
  return {
    preferences: Object.entries(snapshot.preferences)
      .filter(([key, value]) => profile.preferences[key] !== value)
      .map(([key, after]) => ({
        key,
        before: profile.preferences[key],
        after,
      }))
      .sort((a, b) => a.key.localeCompare(b.key)),
    addons: addons.sort((a, b) => a.name.localeCompare(b.name)),
    styles: compareFiles(snapshot.styles, (file) =>
      profile.styles.find((style) => style.id === file.id),
    ),
    translators: compareFiles(snapshot.translators, (file) =>
      profile.translators.find((translator) => translator.id === file.id),
    ),
    betterBibtexFiles: compareFiles(snapshot.betterBibtexFiles, (file) =>
      profile.betterBibtexFiles.find((found) => found.name === file.name),
    ),
    actions: {
      added: actions.added.map(actionTitle),
      replaced: actions.replaced.map(actionTitle),
    },
  };
}

export function changesNothing(changes: RestorationChanges) {
  return (
    !changes.preferences.length &&
    !changes.addons.length &&
    [
      changes.styles,
      changes.translators,
      changes.betterBibtexFiles,
      changes.actions,
    ].every((files) => !files.added.length && !files.replaced.length)
  );
}
