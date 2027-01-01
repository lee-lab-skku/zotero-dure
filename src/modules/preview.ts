import type { PreferenceValue } from "./policy";
import { actionText, type ActionRecord } from "./actions";
import type { AddonRecord, InstalledAddon, ResolvedAddon } from "./addons";
import {
  betterBibtexFileProblem,
  type BetterBibtexFileState,
} from "./betterBibtex";
import {
  decideAddon,
  decidePreference,
  isPublished,
  type AddonDecision,
  type FileEntry,
  type IDEntry,
  type Policy,
  type PreferenceDecision,
} from "./publicationPolicy";
import { sameVersions, type ZoteroVersions } from "./zoteroVersions";

/*
 * Pure computations behind the administrator's publication preview and the
 * comparison with the last publication. Callers gather the profile's state;
 * these functions only decide and compare, so they are unit-tested in Node.
 */

export interface PreferenceState {
  key: string;
  value: PreferenceValue;
  /** At its default, and considered because a current snapshot carries it. */
  atDefault?: true;
}
export interface PreferenceOutcome extends PreferenceState {
  decision: PreferenceDecision;
}
export interface PreferencePreview {
  /** Preferences that the snapshot will carry. */
  published: PreferenceOutcome[];
  /** Changed preferences that a protection or a rule keeps out. */
  withheld: PreferenceOutcome[];
  /** Changed preferences in branches that no rule covers. */
  uncovered: PreferenceState[];
}

/**
 * Sorts a profile's preferences by what publishing does with them. Pass
 * those changed from their defaults and, marked `atDefault`, those that a
 * current snapshot carries. Members who received an earlier value need the
 * default too, and each snapshot that carries it is the reason to carry it
 * again. One that the policy no longer selects just drops out.
 */
export function previewPreferences(
  policy: Policy,
  states: PreferenceState[],
): PreferencePreview {
  const preview: PreferencePreview = {
    published: [],
    withheld: [],
    uncovered: [],
  };
  for (const state of [...states].sort((a, b) => a.key.localeCompare(b.key))) {
    const decision = decidePreference(policy, state.key);
    if (isPublished(decision)) preview.published.push({ ...state, decision });
    else if (state.atDefault) continue;
    else if (decision.kind === "not-covered") preview.uncovered.push(state);
    else preview.withheld.push({ ...state, decision });
  }
  return preview;
}

export interface AddonPreview {
  published: (ResolvedAddon & {
    record: AddonRecord;
    decision: AddonDecision;
  })[];
  /**
   * Selected add-ons that cannot be published, with the problem found. One
   * whose automatic updates are off blocks publishing, because its version
   * matters; the others are left out.
   */
  unavailable: (ResolvedAddon & { problem: string; decision: AddonDecision })[];
  /** Installed add-ons that the policy does not select. */
  unselected: (InstalledAddon & { decision: AddonDecision })[];
  /** IDs that an include-mode policy lists but that are not installed. */
  missing: IDEntry[];
}

/**
 * `self` is this plugin's own ID. Members held at one version of it could
 * not read a later snapshot format, nor get the version that reads it from
 * such a snapshot, so it is published only while its updates are on.
 */
export function previewAddons(
  policy: Policy,
  installed: ResolvedAddon[],
  self?: string,
): AddonPreview {
  const preview: AddonPreview = {
    published: [],
    unavailable: [],
    unselected: [],
    missing:
      policy.addons.mode === "include"
        ? policy.addons.ids.filter(
            (entry) => !installed.some((addon) => addon.id === entry.id),
          )
        : [],
  };
  for (const addon of [...installed].sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const decision = decideAddon(policy, addon.id);
    if (decision.kind === "not-listed" || decision.kind === "excluded")
      preview.unselected.push({ ...addon, decision });
    else if (addon.id === self && addon.autoUpdate === "off")
      preview.unavailable.push({
        ...addon,
        problem:
          "Members held at this version could not read a later snapshot format or get the version that reads it",
        decision,
      });
    else if (addon.record)
      preview.published.push({ ...addon, record: addon.record, decision });
    else
      preview.unavailable.push({
        ...addon,
        problem: addon.problem || "No download was found",
        decision,
      });
  }
  return preview;
}

export interface InstalledResource {
  id: string;
  title: string;
}
export interface ResourcePreview {
  published: (InstalledResource & { entry: IDEntry })[];
  /** Selected IDs that are not installed in this profile. */
  missing: IDEntry[];
}

/** Styles, translators or actions: the policy selects installed ones by ID. */
export function previewResources(
  selected: IDEntry[],
  installed: InstalledResource[],
): ResourcePreview {
  const preview: ResourcePreview = { published: [], missing: [] };
  for (const entry of selected) {
    const resource = installed.find((item) => item.id === entry.id);
    if (resource) preview.published.push({ ...resource, entry });
    else preview.missing.push(entry);
  }
  preview.published.sort((a, b) => a.title.localeCompare(b.title));
  return preview;
}

export interface BetterBibtexFilePreview {
  published: { name: string; data: Uint8Array; entry: FileEntry }[];
  /** Selected files that cannot be carried, with the problem found. */
  unavailable: { name: string; problem: string; entry: FileEntry }[];
  /** Selected names that the profile's folder does not hold. */
  missing: FileEntry[];
}

/**
 * Better BibTeX data files: the policy selects files of the profile's
 * `better-bibtex` folder by name, and a file is carried only when its
 * content passes the checks that members apply.
 */
export function previewBetterBibtexFiles(
  selected: FileEntry[],
  found: BetterBibtexFileState[],
): BetterBibtexFilePreview {
  const preview: BetterBibtexFilePreview = {
    published: [],
    unavailable: [],
    missing: [],
  };
  for (const entry of selected) {
    const file = found.find((item) => item.name === entry.name);
    const problem =
      file &&
      (file.problem || (file.data && betterBibtexFileProblem(file.data)));
    if (!file) preview.missing.push(entry);
    else if (problem || !file.data)
      preview.unavailable.push({
        name: entry.name,
        problem: problem || "not readable",
        entry,
      });
    else preview.published.push({ name: entry.name, data: file.data, entry });
  }
  const byName = (a: { name: string }, b: { name: string }) =>
    a.name.localeCompare(b.name);
  preview.published.sort(byName);
  preview.unavailable.sort(byName);
  return preview;
}

/** Whether members would get the same. A name changes only what they see. */
function sameAddon(a: AddonRecord, b: AddonRecord) {
  if (a.autoUpdate === "off")
    return (
      b.autoUpdate === "off" && a.version === b.version && a.spec === b.spec
    );
  return a.autoUpdate === b.autoUpdate && a.updateURL === b.updateURL;
}

/** What a snapshot carries, in the form both sides of a comparison share. */
export interface PublicationContent {
  preferences: Record<string, PreferenceValue>;
  addons: AddonRecord[];
  styles: { id: string; data: Uint8Array }[];
  translators: { id: string; data: Uint8Array }[];
  betterBibtexFiles: { name: string; data: Uint8Array }[];
  actions: ActionRecord[];
  zoteroVersions?: ZoteroVersions;
}

export interface ResourceDiff {
  added: string[];
  removed: string[];
  changed: string[];
}
export interface PublicationDiff {
  preferences: {
    added: PreferenceState[];
    removed: PreferenceState[];
    changed: { key: string; before: PreferenceValue; after: PreferenceValue }[];
  };
  addons: {
    added: AddonRecord[];
    removed: AddonRecord[];
    changed: { id: string; before: AddonRecord; after: AddonRecord }[];
  };
  styles: ResourceDiff;
  translators: ResourceDiff;
  /** Better BibTeX data files by name. */
  betterBibtexFiles: ResourceDiff;
  /** Actions & Tags actions by ID. */
  actions: ResourceDiff;
  /** The Zotero versions on both sides, when they differ. */
  zoteroVersions?: { before?: ZoteroVersions; after?: ZoteroVersions };
}

export function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++)
    if (a[index] !== b[index]) return false;
  return true;
}

function diffResources(
  before: PublicationContent["styles"],
  after: PublicationContent["styles"],
): ResourceDiff {
  const old = new Map(before.map((item) => [item.id, item.data]));
  const next = new Map(after.map((item) => [item.id, item.data]));
  const sorted = (ids: string[]) => ids.sort((a, b) => a.localeCompare(b));
  return {
    added: sorted([...next.keys()].filter((id) => !old.has(id))),
    removed: sorted([...old.keys()].filter((id) => !next.has(id))),
    changed: sorted(
      [...next].flatMap(([id, data]) =>
        old.has(id) && !sameBytes(old.get(id)!, data) ? [id] : [],
      ),
    ),
  };
}

/**
 * Compares a new publication with the previous snapshot. Without a previous
 * snapshot, everything in the new publication counts as added.
 */
export function diffPublications(
  previous: PublicationContent | undefined,
  next: PublicationContent,
): PublicationDiff {
  const before: PublicationContent = previous || {
    preferences: {},
    addons: [],
    styles: [],
    translators: [],
    betterBibtexFiles: [],
    actions: [],
  };
  const keys = (record: Record<string, PreferenceValue>) =>
    Object.keys(record).sort((a, b) => a.localeCompare(b));
  const oldAddons = new Map(before.addons.map((item) => [item.id, item]));
  const newAddons = new Map(next.addons.map((item) => [item.id, item]));
  const byID = (a: AddonRecord, b: AddonRecord) => a.id.localeCompare(b.id);
  return {
    preferences: {
      added: keys(next.preferences)
        .filter((key) => !(key in before.preferences))
        .map((key) => ({ key, value: next.preferences[key] })),
      removed: keys(before.preferences)
        .filter((key) => !(key in next.preferences))
        .map((key) => ({ key, value: before.preferences[key] })),
      changed: keys(next.preferences)
        .filter(
          (key) =>
            key in before.preferences &&
            before.preferences[key] !== next.preferences[key],
        )
        .map((key) => ({
          key,
          before: before.preferences[key],
          after: next.preferences[key],
        })),
    },
    addons: {
      added: next.addons.filter((item) => !oldAddons.has(item.id)).sort(byID),
      removed: before.addons
        .filter((item) => !newAddons.has(item.id))
        .sort(byID),
      changed: next.addons
        .filter((item) => {
          const old = oldAddons.get(item.id);
          return old && !sameAddon(old, item);
        })
        .sort(byID)
        .map((item) => ({
          id: item.id,
          before: oldAddons.get(item.id)!,
          after: item,
        })),
    },
    styles: diffResources(before.styles, next.styles),
    translators: diffResources(before.translators, next.translators),
    betterBibtexFiles: diffResources(
      before.betterBibtexFiles.map(asResource),
      next.betterBibtexFiles.map(asResource),
    ),
    actions: diffResources(
      before.actions.map(actionResource),
      next.actions.map(actionResource),
    ),
    ...(sameVersions(before.zoteroVersions, next.zoteroVersions)
      ? {}
      : {
          zoteroVersions: {
            before: before.zoteroVersions,
            after: next.zoteroVersions,
          },
        }),
  };
}

function asResource(file: { name: string; data: Uint8Array }) {
  return { id: file.name, data: file.data };
}

function actionResource({ id, action }: ActionRecord) {
  return { id, data: new TextEncoder().encode(actionText(action)) };
}

export function isUnchanged(diff: PublicationDiff) {
  if (diff.zoteroVersions) return false;
  return [
    diff.preferences,
    diff.addons,
    diff.styles,
    diff.translators,
    diff.betterBibtexFiles,
    diff.actions,
  ].every(
    (part) => Object.values(part).every((list) => !list.length),
  );
}
