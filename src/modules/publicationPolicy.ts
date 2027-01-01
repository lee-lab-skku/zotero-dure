import {
  PREFERENCE_ROOT,
  PROTECTIONS,
  isRecord,
  protectionFor,
  type Protection,
} from "./policy";
import { isBetterBibtexFileName } from "./betterBibtex";
import {
  inOrder,
  isMaxVersion,
  isMinVersion,
  type ZoteroVersions,
} from "./zoteroVersions";

/*
 * The administrator's publication policy: which preferences, add-ons, styles,
 * translators, Better BibTeX data files, and Actions & Tags actions a snapshot
 * captures, and the Zotero versions that members should run. It is stored
 * in the administrator's profile and is not part of any snapshot; members
 * apply what a snapshot carries, minus the fixed protections in policy.ts.
 */

export const POLICY_FORMAT = 1;
export type Mode = "include" | "exclude";

export interface KeyEntry {
  key: string;
  reason?: string;
}
export interface BranchRule {
  branch: string;
  mode: Mode;
  keys: KeyEntry[];
  reason?: string;
}
export interface IDEntry {
  id: string;
  reason?: string;
}
/** A Better BibTeX data file, by its name in the `better-bibtex` folder. */
export interface FileEntry {
  name: string;
  reason?: string;
}
export interface AddonSelection {
  mode: Mode;
  ids: IDEntry[];
  reason?: string;
}
export interface Policy {
  format: typeof POLICY_FORMAT;
  preferences: BranchRule[];
  addons: AddonSelection;
  styles: IDEntry[];
  translators: IDEntry[];
  betterBibtexFiles: FileEntry[];
  /** Actions & Tags actions by ID. */
  actions: IDEntry[];
  /** The Zotero versions outside which members get only a warning. */
  zoteroVersions?: ZoteroVersions;
}

export function emptyPolicy(): Policy {
  return {
    format: POLICY_FORMAT,
    preferences: [],
    addons: { mode: "include", ids: [] },
    styles: [],
    translators: [],
    betterBibtexFiles: [],
    actions: [],
  };
}

/** Whether a policy selects settings or files in any category. */
export function selectsContent(policy: Policy) {
  return (
    policy.preferences.length > 0 ||
    policy.addons.mode === "exclude" ||
    policy.addons.ids.length > 0 ||
    policy.styles.length > 0 ||
    policy.translators.length > 0 ||
    policy.betterBibtexFiles.length > 0 ||
    policy.actions.length > 0
  );
}

/** Whether a policy leaves nothing at all for a snapshot to carry. */
export function isEmptyPolicy(policy: Policy) {
  return !selectsContent(policy) && !policy.zoteroVersions;
}

export class PolicyError extends Error {
  constructor(
    readonly path: string,
    readonly problem: string,
  ) {
    super((path ? path + ": " : "") + problem);
  }
}

function fields(
  value: unknown,
  path: string,
  required: string[],
  optional: string[] = [],
): Record<string, unknown> {
  if (!isRecord(value)) throw new PolicyError(path, "must be an object");
  for (const name of required)
    if (!(name in value))
      throw new PolicyError(path, `missing field "${name}"`);
  for (const name of Object.keys(value))
    if (!required.includes(name) && !optional.includes(name))
      throw new PolicyError(path, `unknown field "${name}"`);
  return value;
}

function reason(value: Record<string, unknown>, path: string) {
  if (!("reason" in value)) return {};
  if (typeof value.reason !== "string")
    throw new PolicyError(path + ".reason", "must be a string");
  return { reason: value.reason };
}

function mode(value: unknown, path: string): Mode {
  if (value !== "include" && value !== "exclude")
    throw new PolicyError(path, 'must be "include" or "exclude"');
  return value;
}

function array(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) throw new PolicyError(path, "must be an array");
  return value;
}

/** A dotted name: non-empty segments without spaces or control characters. */
export function isDottedName(value: string) {
  return (
    value !== "" &&
    value.split(".").every((segment) => segment !== "") &&
    !/[\s\u0000-\u001f]/.test(value)
  );
}

export function checkBranch(value: unknown, path = "branch"): string {
  if (typeof value !== "string" || !isDottedName(value))
    throw new PolicyError(path, "must be a dotted preference branch");
  if (value !== PREFERENCE_ROOT && !value.startsWith(PREFERENCE_ROOT + "."))
    throw new PolicyError(
      path,
      `must be "${PREFERENCE_ROOT}" or start with "${PREFERENCE_ROOT}."`,
    );
  return value;
}

export function checkKey(value: unknown, path = "key"): string {
  if (typeof value !== "string" || !isDottedName(value))
    throw new PolicyError(
      path,
      "must be a preference name relative to its branch",
    );
  return value;
}

export function checkID(value: unknown, path = "id"): string {
  if (typeof value !== "string" || !value.trim() || value.trim() !== value)
    throw new PolicyError(
      path,
      "must be a non-empty ID without surrounding spaces",
    );
  return value;
}

export function checkFileName(value: unknown, path = "name"): string {
  if (typeof value !== "string" || !isBetterBibtexFileName(value))
    throw new PolicyError(
      path,
      "must be a file name of ASCII letters, digits, dots, hyphens, and underscores ending in .csv",
    );
  return value;
}

function ids(value: unknown, path: string): IDEntry[] {
  const seen = new Set<string>();
  return array(value, path).map((entry, index) => {
    const at = `${path}[${index}]`;
    const record = fields(entry, at, ["id"], ["reason"]);
    const id = checkID(record.id, at + ".id");
    if (seen.has(id)) throw new PolicyError(at + ".id", `duplicate ID "${id}"`);
    seen.add(id);
    return { id, ...reason(record, at) };
  });
}

/**
 * Validates a policy strictly and returns a normalized copy. Unknown fields,
 * modes, and types are rejected rather than ignored, so that a policy that
 * does not mean what it says never reaches publishing. Only
 * `betterBibtexFiles`, `actions` and `zoteroVersions` may be absent, because
 * policies were stored before they existed. The copy always has the first
 * two, whose absence means that nothing of their kind is selected.
 */
export function validatePolicy(value: unknown): Policy {
  const top = fields(
    value,
    "policy",
    ["format", "preferences", "addons", "styles", "translators"],
    ["betterBibtexFiles", "actions", "zoteroVersions"],
  );
  if (top.format !== POLICY_FORMAT)
    throw new PolicyError(
      "policy.format",
      `unsupported format ${JSON.stringify(top.format)}; this version reads ${POLICY_FORMAT}`,
    );
  const branches = new Set<string>();
  const preferences = array(top.preferences, "preferences").map(
    (entry, index) => {
      const at = `preferences[${index}]`;
      const rule = fields(entry, at, ["branch", "mode", "keys"], ["reason"]);
      const branch = checkBranch(rule.branch, at + ".branch");
      if (branches.has(branch))
        throw new PolicyError(at + ".branch", `duplicate branch "${branch}"`);
      branches.add(branch);
      const keys = new Set<string>();
      return {
        branch,
        mode: mode(rule.mode, at + ".mode"),
        keys: array(rule.keys, at + ".keys").map((item, position) => {
          const where = `${at}.keys[${position}]`;
          const record = fields(item, where, ["key"], ["reason"]);
          const key = checkKey(record.key, where + ".key");
          if (keys.has(key))
            throw new PolicyError(where + ".key", `duplicate key "${key}"`);
          keys.add(key);
          return { key, ...reason(record, where) };
        }),
        ...reason(rule, at),
      };
    },
  );
  const addons = fields(top.addons, "addons", ["mode", "ids"], ["reason"]);
  return {
    format: POLICY_FORMAT,
    preferences,
    addons: {
      mode: mode(addons.mode, "addons.mode"),
      ids: ids(addons.ids, "addons.ids"),
      ...reason(addons, "addons"),
    },
    styles: ids(top.styles, "styles"),
    translators: ids(top.translators, "translators"),
    betterBibtexFiles: files(top.betterBibtexFiles ?? [], "betterBibtexFiles"),
    actions: ids(top.actions ?? [], "actions"),
    ...("zoteroVersions" in top
      ? { zoteroVersions: zoteroVersions(top.zoteroVersions) }
      : {}),
  };
}

function zoteroVersions(value: unknown): ZoteroVersions {
  const at = "zoteroVersions";
  const { min, max } = fields(value, at, [], ["min", "max"]);
  if (min === undefined && max === undefined)
    throw new PolicyError(at, "must set min, max, or both");
  if (min !== undefined && !isMinVersion(min))
    throw new PolicyError(at + ".min", 'must be a version such as "10.0"');
  if (max !== undefined && !isMaxVersion(max))
    throw new PolicyError(
      at + ".max",
      'must be a version such as "10.0.12" or "10.*"',
    );
  if (min !== undefined && max !== undefined && !inOrder(min, max))
    throw new PolicyError(at, "min must not be later than max");
  return {
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
  };
}

// Names are compared regardless of case, because Windows and macOS file
// systems treat names that differ only in case as the same file.
function files(value: unknown, path: string): FileEntry[] {
  const seen = new Set<string>();
  return array(value, path).map((entry, index) => {
    const at = `${path}[${index}]`;
    const record = fields(entry, at, ["name"], ["reason"]);
    const name = checkFileName(record.name, at + ".name");
    if (seen.has(name.toLowerCase()))
      throw new PolicyError(at + ".name", `duplicate file "${name}"`);
    seen.add(name.toLowerCase());
    return { name, ...reason(record, at) };
  });
}

export type StoredPolicy =
  | { state: "unset"; policy: Policy }
  | { state: "valid"; policy: Policy }
  | { state: "invalid"; error: string };

/**
 * Reads the policy as stored in the profile. An empty string means that no
 * policy was configured, which selects nothing. Anything else must be valid;
 * an invalid policy is reported, never guessed at.
 */
export function parseStoredPolicy(text: string): StoredPolicy {
  if (text.trim() === "") return { state: "unset", policy: emptyPolicy() };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { state: "invalid", error: "not JSON: " + String(error) };
  }
  try {
    return { state: "valid", policy: validatePolicy(value) };
  } catch (error) {
    return { state: "invalid", error: String((error as Error).message) };
  }
}

/** The compact form stored in the profile. */
export function serializePolicy(policy: Policy) {
  return JSON.stringify(validatePolicy(policy));
}

/** The most specific rule whose branch contains a preference. */
export function ruleFor(policy: Policy, key: string): BranchRule | undefined {
  let best: BranchRule | undefined;
  for (const rule of policy.preferences)
    if (
      key.startsWith(rule.branch + ".") &&
      (!best || rule.branch.length > best.branch.length)
    )
      best = rule;
  return best;
}

export type PreferenceDecision =
  | { kind: "protected"; protection: Protection }
  | { kind: "not-covered" }
  | { kind: "listed"; rule: BranchRule; entry: KeyEntry }
  | { kind: "not-listed"; rule: BranchRule }
  | { kind: "excluded"; rule: BranchRule; entry: KeyEntry }
  | { kind: "not-excluded"; rule: BranchRule };

/**
 * Decides whether a preference is published and why. The fixed protections
 * come first; otherwise the rule with the longest matching branch decides,
 * by whether its key list names the rest of the preference name.
 */
export function decidePreference(
  policy: Policy,
  key: string,
): PreferenceDecision {
  const protection = protectionFor(key);
  if (protection) return { kind: "protected", protection };
  const rule = ruleFor(policy, key);
  if (!rule) return { kind: "not-covered" };
  const relative = key.slice(rule.branch.length + 1);
  const entry = rule.keys.find((item) => item.key === relative);
  if (rule.mode === "include")
    return entry
      ? { kind: "listed", rule, entry }
      : { kind: "not-listed", rule };
  return entry
    ? { kind: "excluded", rule, entry }
    : { kind: "not-excluded", rule };
}

export function isPublished(decision: PreferenceDecision) {
  return decision.kind === "listed" || decision.kind === "not-excluded";
}

export type AddonDecision =
  | { kind: "listed"; entry: IDEntry }
  | { kind: "not-listed" }
  | { kind: "excluded"; entry: IDEntry }
  | { kind: "not-excluded" };

export function decideAddon(policy: Policy, id: string): AddonDecision {
  const entry = policy.addons.ids.find((item) => item.id === id);
  if (policy.addons.mode === "include")
    return entry ? { kind: "listed", entry } : { kind: "not-listed" };
  return entry ? { kind: "excluded", entry } : { kind: "not-excluded" };
}

export function selectsAddon(policy: Policy, id: string) {
  const decision = decideAddon(policy, id).kind;
  return decision === "listed" || decision === "not-excluded";
}

/** The add-ons that use the data files and the actions a policy shares. */
const USED_BY = {
  betterBibtexFiles: {
    id: "better-bibtex@iris-advies.com",
    name: "Better BibTeX",
  },
  actions: { id: "zoterotag@euclpts.com", name: "Actions & Tags" },
};

/**
 * The name of the add-on that uses the selected files or actions, when it is
 * not among the published add-ons. Members can install it themselves, so
 * this is worth a note but no reason to refuse or hide the selection.
 */
export function addonNotShared(
  kind: keyof typeof USED_BY,
  selected: unknown[],
  published: { id: string }[],
): string | undefined {
  const { id, name } = USED_BY[kind];
  return selected.length && !published.some((addon) => addon.id === id)
    ? name
    : undefined;
}

/**
 * The more specific rules that take over part of a rule's branch, and the
 * listed keys that one of them decides instead, so the editor can show which
 * rule wins where rules overlap.
 */
export function overlaps(policy: Policy, rule: BranchRule) {
  const narrower = policy.preferences.filter((other) =>
    other.branch.startsWith(rule.branch + "."),
  );
  const shadowed = rule.keys.flatMap((entry) => {
    const winner = ruleFor(policy, rule.branch + "." + entry.key);
    return winner && winner !== rule ? [{ entry, winner }] : [];
  });
  return { narrower, shadowed };
}

/**
 * The key and branch protections that lock part or all of a branch: keys and
 * branches inside it, and a protected branch that contains it.
 */
export function protectionsWithin(branch: string): Protection[] {
  return PROTECTIONS.filter(
    (entry) =>
      (entry.kind === "key" || entry.kind === "branch") &&
      (entry.match.startsWith(branch + ".") ||
        (entry.kind === "branch" &&
          (branch === entry.match || branch.startsWith(entry.match + ".")))),
  );
}
