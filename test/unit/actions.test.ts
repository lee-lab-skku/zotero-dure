import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTIONS_PREFERENCE,
  actionTitle,
  changedActions,
  mergeAction,
  parseActions,
  readActions,
  readStoredActions,
  requireActionList,
  withoutShortcut,
  writeActions,
  type Action,
} from "../../src/modules/actions";
import {
  isProtectedPreference,
  parsePreferences,
} from "../../src/modules/policy";

const action = (name: string, rest: Action = {}): Action => ({
  event: 0,
  operation: 4,
  data: `return "${name}";`,
  shortcut: "",
  enabled: true,
  menu: name,
  name,
  showInMenu: { item: true, reader: false },
  ...rest,
});

/** Preferences as Actions & Tags stores its actions. */
function storeOf(actions: Record<string, Action>, writes: string[] = []) {
  const values = new Map<string, unknown>([
    [ACTIONS_PREFERENCE, JSON.stringify(Object.keys(actions))],
    ...Object.entries(actions).map(
      ([id, value]) =>
        [`${ACTIONS_PREFERENCE}.${id}`, JSON.stringify(value)] as const,
    ),
  ]);
  return {
    values,
    get: (key: string) => values.get(key),
    set: (key: string, value: string) => {
      writes.push(key);
      values.set(key, value);
    },
  };
}

test("validates action records", () => {
  const record = { id: "copyNoteLink", action: action("Copy") };
  // A shortcut in a snapshot is checked and then left out.
  assert.deepEqual(parseActions([record]), [
    { id: "copyNoteLink", action: withoutShortcut(action("Copy")) },
  ]);
  assert.equal("shortcut" in action("Copy"), true);
  // Numeric shortcuts, missing code, and similar never reach a profile.
  for (const invalid of [
    [record, record],
    [{ ...record, id: "" }],
    [{ ...record, id: " a" }],
    [{ id: "a" }],
    [{ id: "a", action: action("a", { data: undefined }) }],
    [{ id: "a", action: action("a", { enabled: "yes" }) }],
    [{ id: "a", action: action("a", { event: "0" }) }],
    [{ id: "a", action: action("a", { shortcut: 1 }) }],
    {},
  ])
    assert.throws(() => parseActions(invalid), JSON.stringify(invalid));
});

test("the actions' preferences are protected and their neighbors are not", () => {
  for (const key of [ACTIONS_PREFERENCE, ACTIONS_PREFERENCE + ".copyNoteLink"])
    assert.equal(isProtectedPreference(key), true, key);
  assert.equal(isProtectedPreference("extensions.actionsTags.rulesInit"), false);
  assert.deepEqual(
    parsePreferences({
      [ACTIONS_PREFERENCE]: "[]",
      "extensions.actionsTags.menuSortBy": "name",
    }),
    { "extensions.actionsTags.menuSortBy": "name" },
  );
});

test("merging keeps a member's other actions and shortcuts, and sets the on/off state", () => {
  const writes: string[] = [];
  const own = action("Own");
  const store = storeOf(
    {
      own,
      shared: action("Shared", {
        data: "old",
        enabled: false,
        shortcut: "Ctrl+K",
      }),
      builtIn: action("Built in"),
    },
    writes,
  );
  const published = [
    { id: "shared", action: action("Shared", { shortcut: "Ctrl+J" }) },
    { id: "added", action: action("Added", { shortcut: "Ctrl+L" }) },
    // Turned off in the administrator's profile, so off for everyone.
    { id: "builtIn", action: action("Built in", { enabled: false }) },
  ];
  assert.equal(writeActions(published, () => {}, store), true);
  assert.deepEqual(readActions(store), [
    { id: "own", action: own },
    { id: "shared", action: action("Shared", { shortcut: "Ctrl+K" }) },
    { id: "builtIn", action: action("Built in", { enabled: false }) },
    // A new action arrives without the administrator's shortcut.
    { id: "added", action: action("Added") },
  ]);
  // The list names a new action only once its value is there.
  assert.equal(writes.at(-1), ACTIONS_PREFERENCE);
  writes.length = 0;
  assert.equal(writeActions(published, () => {}, store), false);
  assert.deepEqual(writes, []);
});

test("an ID that the list repeats is read once, so a snapshot can carry the action", () => {
  const store = storeOf({ a: action("A"), b: action("B") });
  store.values.set(ACTIONS_PREFERENCE, JSON.stringify(["a", "a", "b"]));
  const read = readActions(store);
  assert.deepEqual(
    read.map(({ id }) => id),
    ["a", "b"],
  );
  assert.equal(parseActions(read).length, 2);
});

test("actions reach a profile without any, and never overwrite a broken list", () => {
  const empty = storeOf({});
  empty.values.clear();
  const published = [{ id: "a", action: action("A", { shortcut: "Ctrl+J" }) }];
  const restored = [{ id: "a", action: action("A") }];
  assert.equal(writeActions(published, () => {}, empty), true);
  assert.deepEqual(readActions(empty), restored);

  for (const broken of ["{", '{"a":1}', 5]) {
    const store = storeOf({});
    store.values.set(ACTIONS_PREFERENCE, broken);
    assert.throws(
      () => writeActions(published, () => {}, store),
      /cannot be read/,
    );
    assert.equal(store.values.get(ACTIONS_PREFERENCE), broken);
  }
  // A listed action whose own value is broken is replaced.
  const store = storeOf({ a: action("A") });
  store.values.set(ACTIONS_PREFERENCE + ".a", "{");
  assert.deepEqual(readActions(store), []);
  assert.equal(writeActions(published, () => {}, store), true);
  assert.deepEqual(readActions(store), restored);
  assert.equal(store.values.get(ACTIONS_PREFERENCE), '["a"]');
});

test("a member's list and shortcut survive entries that are not valid actions", () => {
  // A list can name actions under IDs that this plugin would not write.
  const store = storeOf({ own: action("Own") });
  store.values.set(ACTIONS_PREFERENCE, JSON.stringify(["own", 5, " spaced"]));
  store.values.set(
    ACTIONS_PREFERENCE + ". spaced",
    JSON.stringify(action("Spaced")),
  );
  // An object that is no valid action still holds the member's shortcut.
  store.values.set(
    ACTIONS_PREFERENCE,
    JSON.stringify(["own", 5, " spaced", "loose"]),
  );
  store.values.set(
    ACTIONS_PREFERENCE + ".loose",
    JSON.stringify({ name: "Loose", shortcut: "Ctrl+K" }),
  );
  assert.deepEqual(
    readActions(store).map(({ id }) => id),
    ["own"],
  );
  assert.deepEqual(
    readStoredActions(store).map(({ id }) => id),
    ["own", "loose"],
  );
  const published = [
    { id: "loose", action: action("Loose") },
    { id: "new", action: action("New") },
  ];
  assert.equal(writeActions(published, () => {}, store), true);
  assert.deepEqual(JSON.parse(String(store.values.get(ACTIONS_PREFERENCE))), [
    "own",
    5,
    " spaced",
    "loose",
    "new",
  ]);
  assert.deepEqual(
    JSON.parse(String(store.values.get(ACTIONS_PREFERENCE + ".loose"))),
    action("Loose", { shortcut: "Ctrl+K" }),
  );
  assert.equal(writeActions(published, () => {}, store), false);
  // A shortcut that is no string is not a choice to keep.
  assert.equal(mergeAction(action("A"), { shortcut: 1 }).shortcut, "");

  assert.doesNotThrow(() => requireActionList(store));
  store.values.set(ACTIONS_PREFERENCE, "{");
  assert.throws(() => requireActionList(store), /cannot be read/);
});

test("comparison ignores field order and the shortcut", () => {
  const { name, ...rest } = action("A");
  const current = [{ id: "a", action: { name, ...rest, shortcut: "Ctrl+K" } }];
  assert.deepEqual(changedActions([{ id: "a", action: action("A") }], current), {
    added: [],
    replaced: [],
  });
  // A member who turned the action off gets it back as published.
  assert.deepEqual(
    changedActions(
      [{ id: "a", action: action("A") }],
      [{ id: "a", action: action("A", { enabled: false }) }],
    ).replaced,
    [{ id: "a", action: action("A") }],
  );
  assert.equal(
    changedActions([{ id: "a", action: action("B") }], current).replaced.length,
    1,
  );
  const without = withoutShortcut(action("A"));
  assert.equal("shortcut" in mergeAction(action("A"), without), false);
  assert.equal(mergeAction(action("A", { shortcut: "Ctrl+J" })).shortcut, "");
  assert.equal(actionTitle({ id: "a", action: action("") }), "a");
});
