import { isRecord } from "./policy";

/*
 * Actions of the Actions & Tags plugin. It keeps each action as JSON in a
 * preference of its own and the list of their IDs in another. Sharing these
 * as plain preferences would replace a member's list, so their own actions
 * would disappear. A snapshot therefore carries chosen actions one by one,
 * and restoration merges them into the member's list.
 */

/** The preference that lists the IDs, and the prefix of each action's own. */
export const ACTIONS_PREFERENCE = "extensions.actionsTags.rules";

export type Action = Record<string, unknown>;
export interface ActionRecord {
  id: string;
  action: Action;
}

/** Reads and writes preferences by full name, so that tests can replace it. */
export interface PreferenceStore {
  get(key: string): unknown;
  set(key: string, value: string): void;
}

const zoteroPreferences: PreferenceStore = {
  get: (key) => Zotero.Prefs.get(key, true),
  set: (key, value) => {
    Zotero.Prefs.set(key, value, true);
  },
};

function isActionID(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value !== "" &&
    value.trim() === value &&
    !/[\u0000-\u001f]/.test(value)
  );
}

function isAction(value: unknown): value is Action {
  return (
    isRecord(value) &&
    Number.isInteger(value.event) &&
    Number.isInteger(value.operation) &&
    typeof value.data === "string" &&
    typeof value.enabled === "boolean" &&
    (value.shortcut === undefined || typeof value.shortcut === "string")
  );
}

/**
 * An action as a snapshot carries it, without its shortcut. A key
 * combination depends on a member's computer and other add-ons, as an
 * account or a path does, so it is never published and never restored.
 */
export function withoutShortcut(action: Action): Action {
  const shared = { ...action };
  delete shared.shortcut;
  return shared;
}

export function parseActions(value: unknown): ActionRecord[] {
  if (!Array.isArray(value)) throw new Error("Invalid actions.json");
  const seen = new Set<string>();
  return value.map((entry: unknown) => {
    if (
      !isRecord(entry) ||
      !isActionID(entry.id) ||
      !isAction(entry.action) ||
      seen.has(entry.id)
    )
      throw new Error("Invalid or duplicate action record");
    seen.add(entry.id);
    // A snapshot that still names a shortcut does not get to set it.
    return { id: entry.id, action: withoutShortcut(entry.action) };
  });
}

/** The name that Actions & Tags shows for an action. */
export function actionTitle({ id, action }: ActionRecord) {
  return typeof action.name === "string" && action.name ? action.name : id;
}

function parse(text: unknown): unknown {
  if (typeof text !== "string" || !text) return;
  try {
    return JSON.parse(text);
  } catch {
    return;
  }
}

/** The list as it is stored, with entries that this plugin would not write. */
function storedList(store: PreferenceStore): unknown[] {
  const text = store.get(ACTIONS_PREFERENCE);
  if (text === undefined || text === "") return [];
  const ids = parse(text);
  // Writing over a list that cannot be read would lose the member's actions.
  if (!Array.isArray(ids))
    throw new Error("The list of Actions & Tags actions cannot be read");
  return ids;
}

/** The valid IDs in the list, each once: a snapshot may not repeat one. */
function listedIDs(store: PreferenceStore): string[] {
  return [...new Set(storedList(store).filter(isActionID))];
}

/**
 * Throws when the profile's list of actions cannot be read, so that
 * restoration can stop before it changes anything.
 */
export function requireActionList(store = zoteroPreferences) {
  storedList(store);
}

/** The profile's actions, without any whose stored value is not an action. */
export function readActions(store = zoteroPreferences): ActionRecord[] {
  return listedIDs(store).flatMap((id) => {
    const action = parse(store.get(ACTIONS_PREFERENCE + "." + id));
    return isAction(action) ? [{ id, action }] : [];
  });
}

/**
 * What a member's profile holds under each listed ID, including an object
 * that is not a valid action. Restoration replaces such an object, and it
 * still says which shortcut the member chose.
 */
export function readStoredActions(store = zoteroPreferences): ActionRecord[] {
  return listedIDs(store).flatMap((id) => {
    const action = parse(store.get(ACTIONS_PREFERENCE + "." + id));
    return isRecord(action) ? [{ id, action }] : [];
  });
}

/** JSON with sorted keys, so that equal actions have equal text. */
export function actionText(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    isRecord(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : entry,
  );
}

/**
 * A published action as a member gets it. What a snapshot carries is the
 * group's policy, so whether the action is on follows it like the code does:
 * an administrator can turn an action off for everyone. The shortcut is the
 * member's own: an action they already have keeps it, and a new one starts
 * without any, as an action made in Actions & Tags does.
 */
export function mergeAction(published: Action, current?: Action): Action {
  const merged = withoutShortcut(published);
  if (typeof current?.shortcut === "string") merged.shortcut = current.shortcut;
  // A stored value that is no string is not a choice to keep.
  else if (!current || current.shortcut !== undefined) merged.shortcut = "";
  return merged;
}

/** The published actions that differ from what the profile holds. */
export function changedActions(
  published: ActionRecord[],
  current: ActionRecord[],
): { added: ActionRecord[]; replaced: ActionRecord[] } {
  const own = new Map(current.map(({ id, action }) => [id, action]));
  const added: ActionRecord[] = [];
  const replaced: ActionRecord[] = [];
  for (const { id, action } of published) {
    const existing = own.get(id);
    const merged = mergeAction(action, existing);
    if (!existing) added.push({ id, action: merged });
    else if (actionText(existing) !== actionText(merged))
      replaced.push({ id, action: merged });
  }
  return { added, replaced };
}

/**
 * Adds or updates the published actions and returns whether any changed.
 * Other actions stay as they are. Each value is written before the list
 * names it, so the list never names an action without a value.
 */
export function writeActions(
  published: ActionRecord[],
  beforeEach: () => void = () => {},
  store = zoteroPreferences,
): boolean {
  if (!published.length) return false;
  // The stored list is extended as it is: an entry that this plugin would
  // not write may still name one of the member's own actions.
  const listed = storedList(store);
  const { added, replaced } = changedActions(
    published,
    readStoredActions(store),
  );
  for (const { id, action } of [...added, ...replaced]) {
    beforeEach();
    store.set(ACTIONS_PREFERENCE + "." + id, JSON.stringify(action));
  }
  const missing = added.map(({ id }) => id).filter((id) => !listed.includes(id));
  if (missing.length)
    store.set(ACTIONS_PREFERENCE, JSON.stringify([...listed, ...missing]));
  return added.length + replaced.length > 0;
}
