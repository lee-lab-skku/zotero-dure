import { test } from "node:test";
import assert from "node:assert/strict";
import { config } from "../../package.json";
import {
  changesNothing,
  compareWithProfile,
  type SnapshotContent,
} from "../../src/modules/restorationPreview";
import {
  addonNotShared,
  decideAddon,
  decidePreference,
  emptyPolicy,
  isEmptyPolicy,
  selectsContent,
  isPublished,
  overlaps,
  parseStoredPolicy,
  protectionsWithin,
  selectsAddon,
  serializePolicy,
  validatePolicy,
  type Policy,
} from "../../src/modules/publicationPolicy";
import {
  diffPublications,
  isUnchanged,
  previewAddons,
  previewBetterBibtexFiles,
  previewPreferences,
  previewResources,
  type PublicationContent,
} from "../../src/modules/preview";
import { withoutOwnPin } from "../../src/modules/addons";

const policy: Policy = {
  format: 1,
  preferences: [
    {
      branch: "extensions.zotero",
      mode: "include",
      keys: [
        { key: "automaticSnapshots", reason: "Lab-wide web snapshots" },
        { key: "translators.better-bibtex.citekeyFormat" },
        { key: "dataDir" },
      ],
    },
    {
      branch: "extensions.zotero.translators.better-bibtex",
      mode: "exclude",
      keys: [{ key: "citekeyFormat", reason: "Members choose their own" }],
      reason: "Shared export settings",
    },
    { branch: "extensions", mode: "include", keys: [] },
  ],
  addons: {
    mode: "include",
    ids: [{ id: "better-bibtex@iris-advies.com", reason: "Citation keys" }],
  },
  styles: [{ id: "http://www.zotero.org/styles/nature" }],
  translators: [],
  betterBibtexFiles: [
    { name: "lab-citekey-exceptions.csv", reason: "Formula exceptions" },
  ],
  actions: [{ id: "copyNoteLink", reason: "Links in notes" }],
};

test("accepts a valid policy and keeps it unchanged", () => {
  assert.deepEqual(validatePolicy(policy), policy);
  assert.deepEqual(validatePolicy(emptyPolicy()), emptyPolicy());
  const stored = parseStoredPolicy(serializePolicy(policy));
  assert.equal(stored.state, "valid");
  assert.deepEqual(stored.state === "valid" && stored.policy, policy);
  // A policy stored before data files existed selects none of them.
  const { betterBibtexFiles, actions, ...earlier } = policy;
  assert.deepEqual(validatePolicy(earlier), {
    ...policy,
    betterBibtexFiles: [],
    actions: [],
  });
  assert.equal(betterBibtexFiles.length, 1);
  assert.equal(actions.length, 1);
});

test("data files are selected by safe .csv names, unique regardless of case", () => {
  const withFiles = (names: unknown[]) => ({
    ...policy,
    betterBibtexFiles: names.map((name) => ({ name })),
  });
  for (const name of [
    "acronyms.csv",
    "lab-citekey-exceptions.csv",
    "Journal_Abbrev.2.csv",
  ])
    assert.equal(
      validatePolicy(withFiles([name])).betterBibtexFiles[0].name,
      name,
    );
  for (const name of [
    "../acronyms.csv",
    "sub/acronyms.csv",
    "sub\\acronyms.csv",
    "acronyms",
    "acronyms.CSV",
    "acronyms.csv.tmp",
    "read-only.json",
    ".csv",
    ".hidden.csv",
    "-dash.csv",
    "with space.csv",
    "약어.csv",
    "con.csv",
    "a".repeat(97) + ".csv",
    "",
    3,
  ])
    assert.throws(
      () => validatePolicy(withFiles([name])),
      /betterBibtexFiles\[0\]\.name: must be a file name/,
      String(name),
    );
  assert.throws(
    () => validatePolicy(withFiles(["lab.csv", "Lab.csv"])),
    /betterBibtexFiles\[1\]\.name: duplicate file "Lab.csv"/,
  );
  assert.throws(
    () => validatePolicy({ ...policy, betterBibtexFiles: [{ id: "a.csv" }] }),
    /betterBibtexFiles\[0\]: missing field "name"/,
  );
  assert.throws(
    () => validatePolicy({ ...policy, betterBibtexFiles: {} }),
    /betterBibtexFiles: must be an array/,
  );
});

test("rejects unknown fields, modes, types, formats, and duplicates with a path", () => {
  const variants: [unknown, RegExp][] = [
    [null, /policy: must be an object/],
    [{ ...policy, format: 2 }, /policy\.format: unsupported format 2/],
    [{ ...policy, extra: true }, /unknown field "extra"/],
    [{ ...policy, styles: undefined }, /styles: must be an array/],
    [
      (({ translators, ...rest }) => rest)(policy),
      /missing field "translators"/,
    ],
    [
      {
        ...policy,
        preferences: [{ branch: "extensions.a", mode: "white", keys: [] }],
      },
      /preferences\[0\]\.mode: must be "include" or "exclude"/,
    ],
    [
      {
        ...policy,
        preferences: [{ branch: "extensions.a", keysMode: "white", keys: [] }],
      },
      /missing field "mode"/,
    ],
    [
      {
        ...policy,
        preferences: [{ branch: "extensions.a", mode: "include", keys: ["x"] }],
      },
      /preferences\[0\]\.keys\[0\]: must be an object/,
    ],
    [
      {
        ...policy,
        preferences: [
          {
            branch: "extensions.a",
            mode: "include",
            keys: [{ key: "x" }, { key: "x" }],
          },
        ],
      },
      /duplicate key "x"/,
    ],
    [
      {
        ...policy,
        preferences: [
          { branch: "extensions.a", mode: "include", keys: [] },
          { branch: "extensions.a", mode: "exclude", keys: [] },
        ],
      },
      /duplicate branch "extensions.a"/,
    ],
    [
      {
        ...policy,
        preferences: [{ branch: "network.proxy", mode: "include", keys: [] }],
      },
      /must be "extensions" or start with "extensions\."/,
    ],
    [
      {
        ...policy,
        preferences: [{ branch: "extensions..a", mode: "include", keys: [] }],
      },
      /dotted preference branch/,
    ],
    [
      {
        ...policy,
        preferences: [{ branch: "extensions.a.", mode: "include", keys: [] }],
      },
      /dotted preference branch/,
    ],
    [
      {
        ...policy,
        preferences: [
          { branch: "extensions.a", mode: "include", keys: [], reason: 3 },
        ],
      },
      /preferences\[0\]\.reason: must be a string/,
    ],
    [{ ...policy, addons: { mode: "black", ids: [] } }, /addons\.mode/],
    [
      { ...policy, addons: { mode: "include", ids: [{ id: "" }] } },
      /addons\.ids\[0\]\.id/,
    ],
    [
      { ...policy, styles: [{ id: "a" }, { id: "a" }] },
      /styles\[1\]\.id: duplicate ID "a"/,
    ],
    [
      { ...policy, translators: [{ id: "a", note: "x" }] },
      /unknown field "note"/,
    ],
  ];
  for (const [value, message] of variants)
    assert.throws(() => validatePolicy(value), message);
});

test("stored text: empty means unset, anything else must be valid", () => {
  const unset = parseStoredPolicy("");
  assert.equal(unset.state, "unset");
  assert.ok(unset.state === "unset" && isEmptyPolicy(unset.policy));
  const broken = parseStoredPolicy("{");
  assert.equal(broken.state, "invalid");
  assert.match(broken.state === "invalid" ? broken.error : "", /not JSON/);
  // The old bundled format is not guessed at.
  const old = parseStoredPolicy(
    JSON.stringify({
      preferences: { branchesMode: "white", branches: [] },
      addons: { keysMode: "black", keys: [] },
    }),
  );
  assert.equal(old.state, "invalid");
  assert.equal(isEmptyPolicy(policy), false);
  assert.equal(
    isEmptyPolicy({ ...emptyPolicy(), addons: { mode: "exclude", ids: [] } }),
    false,
  );
  assert.equal(
    isEmptyPolicy({ ...emptyPolicy(), betterBibtexFiles: [{ name: "a.csv" }] }),
    false,
  );
  assert.equal(
    isEmptyPolicy({ ...emptyPolicy(), actions: [{ id: "a" }] }),
    false,
  );
});

test("Zotero versions are optional, validated, and enough for a policy", () => {
  const withVersions = (zoteroVersions: unknown) => ({
    ...emptyPolicy(),
    zoteroVersions,
  });
  const range = { min: "10.0", max: "10.*" };
  const policy = validatePolicy(withVersions(range));
  assert.deepEqual(policy.zoteroVersions, range);
  assert.equal("zoteroVersions" in validatePolicy(emptyPolicy()), false);
  assert.equal(isEmptyPolicy(policy), false);
  assert.equal(selectsContent(policy), false);
  for (const [value, error] of [
    ["10.*", /zoteroVersions: must be an object/],
    [{}, /zoteroVersions: must set min, max, or both/],
    [{ min: "10.*" }, /zoteroVersions\.min: must be a version/],
    [{ max: "ten" }, /zoteroVersions\.max: must be a version/],
    [{ min: "11.0", max: "10.*" }, /zoteroVersions: min must not be later/],
    [{ ...range, reason: "x" }, /zoteroVersions: unknown field "reason"/],
  ] as const)
    assert.throws(() => validatePolicy(withVersions(value)), error);
});

test("the longest matching branch decides, by include or exclude", () => {
  const decide = (key: string) => decidePreference(policy, key);
  assert.equal(decide("extensions.zotero.automaticSnapshots").kind, "listed");
  assert.equal(
    decide("extensions.zotero.recursiveCollections").kind,
    "not-listed",
  );
  // The better-bibtex rule decides its branch, even for a key that the
  // broader rule lists.
  const citekey = decide(
    "extensions.zotero.translators.better-bibtex.citekeyFormat",
  );
  assert.equal(citekey.kind, "excluded");
  assert.equal(
    citekey.kind === "excluded" && citekey.entry.reason,
    "Members choose their own",
  );
  const notes = decide(
    "extensions.zotero.translators.better-bibtex.exportNotes",
  );
  assert.equal(notes.kind, "not-excluded");
  assert.equal(
    notes.kind === "not-excluded" && notes.rule.branch,
    "extensions.zotero.translators.better-bibtex",
  );
  assert.equal(decide("extensions.other.key").kind, "not-listed");
  // A branch matches whole segments only.
  assert.equal(
    decidePreference(
      {
        ...emptyPolicy(),
        preferences: [
          { branch: "extensions.actionsTags", mode: "exclude", keys: [] },
        ],
      },
      "extensions.actionsTagsOther.rules",
    ).kind,
    "not-covered",
  );
  assert.equal(
    decidePreference(emptyPolicy(), "extensions.zotero.automaticSnapshots")
      .kind,
    "not-covered",
  );
});

test("fixed protections win over any rule", () => {
  const everything: Policy = {
    ...emptyPolicy(),
    preferences: [
      { branch: "extensions", mode: "exclude", keys: [] },
      {
        branch: "extensions.zotero",
        mode: "include",
        keys: [{ key: "dataDir" }],
      },
    ],
  };
  for (const key of [
    "extensions.zotero.dataDir",
    config.prefsPrefix + ".policy",
    "extensions.zotero.translators.better-bibtex.autoExport.%2Fa",
    "extensions.someplugin.apiKey",
  ]) {
    const decision = decidePreference(everything, key);
    assert.equal(decision.kind, "protected", key);
    assert.equal(isPublished(decision), false, key);
  }
  assert.equal(
    isPublished(decidePreference(everything, "extensions.someplugin.mode")),
    true,
  );
});

test("overlaps report narrower rules and the keys they take over", () => {
  const broad = policy.preferences[0];
  const { narrower, shadowed } = overlaps(policy, broad);
  assert.deepEqual(
    narrower.map((rule) => rule.branch),
    ["extensions.zotero.translators.better-bibtex"],
  );
  assert.deepEqual(
    shadowed.map((item) => [item.entry.key, item.winner.branch]),
    [
      [
        "translators.better-bibtex.citekeyFormat",
        "extensions.zotero.translators.better-bibtex",
      ],
    ],
  );
  assert.deepEqual(
    protectionsWithin("extensions.zotero.translators.better-bibtex").map(
      (item) => item.match,
    ),
    [
      "extensions.zotero.translators.better-bibtex.baseAttachmentPath",
      "extensions.zotero.translators.better-bibtex.path",
      "extensions.zotero.translators.better-bibtex.platform",
      "extensions.zotero.translators.better-bibtex.autoExport",
    ],
  );
  assert.deepEqual(
    protectionsWithin(config.prefsPrefix + ".sub").map((item) => item.kind),
    ["branch"],
  );
});

test("add-ons are selected by ID with include or exclude", () => {
  assert.equal(
    decideAddon(policy, "better-bibtex@iris-advies.com").kind,
    "listed",
  );
  assert.equal(selectsAddon(policy, "other@example.org"), false);
  const exclude: Policy = {
    ...emptyPolicy(),
    addons: { mode: "exclude", ids: [{ id: "noisy@example.org" }] },
  };
  assert.equal(decideAddon(exclude, "noisy@example.org").kind, "excluded");
  assert.equal(selectsAddon(exclude, "other@example.org"), true);
  assert.equal(selectsAddon(emptyPolicy(), "other@example.org"), false);
});

test("preview sorts changed preferences into published, withheld with reasons, and uncovered", () => {
  const preview = previewPreferences(policy, [
    { key: "extensions.zotero.automaticSnapshots", value: false },
    { key: "extensions.zotero.dataDir", value: "/home/a/Zotero" },
    { key: "extensions.zotero.recursiveCollections", value: true },
    {
      key: "extensions.zotero.translators.better-bibtex.citekeyFormat",
      value: "auth",
    },
    {
      key: "extensions.zotero.translators.better-bibtex.exportNotes",
      value: true,
    },
    { key: "extensions.other.key", value: 1 },
  ]);
  assert.deepEqual(
    preview.published.map((entry) => entry.key),
    [
      "extensions.zotero.automaticSnapshots",
      "extensions.zotero.translators.better-bibtex.exportNotes",
    ],
  );
  assert.deepEqual(
    preview.withheld.map((entry) => [entry.key, entry.decision.kind]),
    [
      ["extensions.other.key", "not-listed"],
      ["extensions.zotero.dataDir", "protected"],
      ["extensions.zotero.recursiveCollections", "not-listed"],
      ["extensions.zotero.translators.better-bibtex.citekeyFormat", "excluded"],
    ],
  );
  assert.deepEqual(preview.uncovered, []);
  const empty = previewPreferences(emptyPolicy(), [
    { key: "extensions.zotero.automaticSnapshots", value: false },
    { key: "extensions.zotero.dataDir", value: "/home/a/Zotero" },
  ]);
  assert.deepEqual(empty.published, []);
  assert.deepEqual(
    empty.uncovered.map((entry) => entry.key),
    ["extensions.zotero.automaticSnapshots"],
  );
  assert.equal(empty.withheld[0].decision.kind, "protected");
});

test("a carried preference stays published at its default while the policy selects it", () => {
  const key = "extensions.zotero.automaticSnapshots";
  const state = { key, value: true, atDefault: true as const };
  const selecting: Policy = {
    ...emptyPolicy(),
    preferences: [
      {
        branch: "extensions.zotero",
        mode: "include",
        keys: [{ key: "automaticSnapshots" }],
      },
    ],
  };
  const preview = previewPreferences(selecting, [state]);
  assert.deepEqual(
    preview.published.map(({ key, value, atDefault }) => [
      key,
      value,
      atDefault,
    ]),
    [[key, true, true]],
  );
  // Neither list of changed preferences shows one that is at its default.
  for (const other of [
    previewPreferences(emptyPolicy(), [state]),
    previewPreferences(selecting, [
      { ...state, key: "extensions.zotero.dataDir", value: "" },
    ]),
  ])
    assert.deepEqual(other, { published: [], withheld: [], uncovered: [] });
});

test("preview of add-ons, styles, and translators", () => {
  const addons = previewAddons(policy, [
    {
      id: "better-bibtex@iris-advies.com",
      name: "Better BibTeX",
      version: "7",
      autoUpdate: "default",
      record: {
        id: "better-bibtex@iris-advies.com",
        autoUpdate: "default",
        updateURL: "https://example.org/bbt.json",
      },
    },
    {
      id: "other@example.org",
      name: "Other",
      version: "1",
      autoUpdate: "default",
    },
  ]);
  assert.deepEqual(
    addons.published.map((entry) => entry.id),
    ["better-bibtex@iris-advies.com"],
  );
  assert.deepEqual(
    addons.unselected.map((entry) => entry.decision.kind),
    ["not-listed"],
  );
  assert.deepEqual(addons.missing, []);
  assert.deepEqual(previewAddons(policy, []).missing, policy.addons.ids);
  const unavailable = previewAddons(policy, [
    {
      id: "better-bibtex@iris-advies.com",
      name: "Better BibTeX",
      version: "7",
      autoUpdate: "off",
      problem: "No HTTPS update manifest",
    },
  ]);
  assert.equal(unavailable.unavailable[0].problem, "No HTTPS update manifest");
  // The plugin itself is shared only while its own updates are on.
  const own = (autoUpdate: "off" | "default") =>
    previewAddons(
      policy,
      [
        {
          id: "better-bibtex@iris-advies.com",
          name: "Own",
          version: "7",
          autoUpdate,
          record:
            autoUpdate === "off"
              ? {
                  id: "better-bibtex@iris-advies.com",
                  autoUpdate,
                  version: "7",
                  spec: "https://example.org/own.xpi",
                }
              : {
                  id: "better-bibtex@iris-advies.com",
                  autoUpdate,
                  updateURL: "https://example.org/own.json",
                },
        },
      ],
      "better-bibtex@iris-advies.com",
    );
  assert.equal(own("default").published.length, 1);
  assert.equal(own("off").published.length, 0);
  assert.match(own("off").unavailable[0].problem, /later snapshot format/);
  assert.equal(own("off").unavailable[0].autoUpdate, "off");
  // Restoration leaves out such a record, and only that one.
  const records = [
    ...own("off").unavailable.map((entry) => entry.record!),
    ...own("default").published.map((entry) => entry.record),
    {
      id: "other@example.org",
      autoUpdate: "off" as const,
      version: "1",
      spec: "https://example.org/other.xpi",
    },
  ];
  assert.deepEqual(
    withoutOwnPin(records, "better-bibtex@iris-advies.com").map(
      (record) => [record.id, record.autoUpdate],
    ),
    [
      ["better-bibtex@iris-advies.com", "default"],
      ["other@example.org", "off"],
    ],
  );
  const styles = previewResources(
    [{ id: "a" }, { id: "missing" }],
    [
      { id: "a", title: "A style" },
      { id: "b", title: "B style" },
    ],
  );
  assert.deepEqual(
    styles.published.map((entry) => entry.id),
    ["a"],
  );
  assert.deepEqual(styles.missing, [{ id: "missing" }]);
});

test("preview of data files carries only readable UTF-8 text within the limit", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const table = bytes("full,acronym\nJournal of Testing,JTest\n");
  const preview = previewBetterBibtexFiles(
    [
      { name: "lab.csv", reason: "Exceptions" },
      { name: "large.csv" },
      { name: "binary.csv" },
      { name: "folder.csv" },
      { name: "absent.csv" },
    ],
    [
      { name: "lab.csv", data: table },
      { name: "large.csv", data: new Uint8Array(1024 * 1024 + 1) },
      { name: "binary.csv", data: new Uint8Array([0xff, 0xfe, 0x00]) },
      { name: "folder.csv", problem: "not a regular file" },
      { name: "unselected.csv", data: table },
    ],
  );
  assert.deepEqual(
    preview.published.map((entry) => [entry.name, entry.entry.reason]),
    [["lab.csv", "Exceptions"]],
  );
  assert.deepEqual(
    preview.unavailable.map((entry) => [entry.name, entry.problem]),
    [
      ["binary.csv", "not UTF-8 text"],
      ["folder.csv", "not a regular file"],
      ["large.csv", "larger than 1 MiB"],
    ],
  );
  assert.deepEqual(preview.missing, [{ name: "absent.csv" }]);
  // The limit itself is still carried.
  const limit = new Uint8Array(1024 * 1024).fill(0x41);
  assert.equal(
    previewBetterBibtexFiles(
      [{ name: "a.csv" }],
      [{ name: "a.csv", data: limit }],
    ).published.length,
    1,
  );
});

const sharedAction = (data: string) => ({
  event: 0,
  operation: 4,
  data,
  enabled: true,
});

test("comparison reports added, removed, and changed entries", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const pinned = (id: string, version: string) => ({
    id,
    autoUpdate: "off" as const,
    version,
    spec: `https://example.org/${id}-${version}.xpi`,
  });
  const following = (id: string, autoUpdate: "default" | "on") => ({
    id,
    autoUpdate,
    updateURL: `https://example.org/${id}.json`,
  });
  const before: PublicationContent = {
    preferences: {
      "extensions.a": 1,
      "extensions.b": true,
      "extensions.c": "x",
    },
    addons: [
      pinned("kept", "1"),
      pinned("gone", "1"),
      following("same", "default"),
      following("switched", "default"),
      pinned("released", "1"),
    ],
    styles: [
      { id: "s1", data: bytes("one") },
      { id: "s2", data: bytes("two") },
    ],
    translators: [{ id: "t1", data: bytes("t") }],
    betterBibtexFiles: [
      { name: "lab.csv", data: bytes("full,acronym\n") },
      { name: "old.csv", data: bytes("x") },
    ],
    actions: [
      { id: "kept", action: sharedAction("1") },
      { id: "gone", action: sharedAction("1") },
    ],
  };
  const after: PublicationContent = {
    preferences: {
      "extensions.a": 2,
      "extensions.c": "x",
      "extensions.d": false,
    },
    addons: [
      pinned("kept", "2"),
      pinned("new", "1"),
      following("same", "default"),
      following("switched", "on"),
      following("released", "default"),
    ],
    styles: [
      { id: "s1", data: bytes("one!") },
      { id: "s3", data: bytes("three") },
    ],
    translators: [{ id: "t1", data: bytes("t") }],
    betterBibtexFiles: [
      { name: "lab.csv", data: bytes("full,acronym\nA,B\n") },
      { name: "new.csv", data: bytes("y") },
    ],
    actions: [
      { id: "kept", action: sharedAction("2") },
      { id: "new", action: sharedAction("1") },
    ],
  };
  const diff = diffPublications(before, after);
  assert.deepEqual(diff.preferences, {
    added: [{ key: "extensions.d", value: false }],
    removed: [{ key: "extensions.b", value: true }],
    changed: [{ key: "extensions.a", before: 1, after: 2 }],
  });
  assert.deepEqual(
    diff.addons.added.map((entry) => entry.id),
    ["new"],
  );
  assert.deepEqual(
    diff.addons.removed.map((entry) => entry.id),
    ["gone"],
  );
  assert.deepEqual(
    diff.addons.changed.map((entry) => entry.id),
    ["kept", "released", "switched"],
  );
  assert.deepEqual(diff.styles, {
    added: ["s3"],
    removed: ["s2"],
    changed: ["s1"],
  });
  assert.deepEqual(diff.translators, { added: [], removed: [], changed: [] });
  assert.deepEqual(diff.betterBibtexFiles, {
    added: ["new.csv"],
    removed: ["old.csv"],
    changed: ["lab.csv"],
  });
  assert.deepEqual(diff.actions, {
    added: ["new"],
    removed: ["gone"],
    changed: ["kept"],
  });
  assert.equal(isUnchanged(diff), false);
  assert.equal(isUnchanged(diffPublications(after, after)), true);
  // A change of the Zotero versions alone is a change to publish.
  const limited = { ...after, zoteroVersions: { max: "10.*" } };
  const versions = diffPublications(after, limited);
  assert.deepEqual(versions.zoteroVersions, {
    before: undefined,
    after: { max: "10.*" },
  });
  assert.equal(isUnchanged(versions), false);
  assert.equal(isUnchanged(diffPublications(limited, { ...limited })), true);
  const first = diffPublications(undefined, after);
  assert.equal(first.preferences.added.length, 3);
  assert.deepEqual(first.styles.added, ["s1", "s3"]);
  assert.deepEqual(first.betterBibtexFiles.added, ["lab.csv", "new.csv"]);
});

test("a member's preview lists only what restoring would change", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const file = (id: string, content: string) => ({
    id,
    name: id + ".file",
    data: bytes(content),
  });
  const pinned = (id: string, version: string) => ({
    id,
    autoUpdate: "off" as const,
    version,
    spec: `https://example.org/${id}.xpi`,
  });
  const following = (id: string, autoUpdate: "default" | "on" = "default") => ({
    id,
    autoUpdate,
    updateURL: `https://example.org/${id}.json`,
  });
  const snapshot: SnapshotContent = {
    preferences: {
      "extensions.same": 1,
      "extensions.new": "x",
      "extensions.changed": false,
    },
    addons: [
      pinned("absent", "2"),
      pinned("older", "2"),
      pinned("newer", "2"),
      pinned("same", "2"),
      { ...following("follow-absent"), name: "Shared add-on" },
      following("follow-present"),
      following("follow-setting", "on"),
    ],
    styles: [file("style-same", "a"), file("style-changed", "b")],
    translators: [file("translator-new", "c")],
    betterBibtexFiles: [
      { name: "same.csv", data: bytes("1") },
      { name: "unreadable.csv", data: bytes("2") },
    ],
    actions: [
      { id: "a", action: { ...sharedAction("1"), name: "Added" } },
      { id: "b", action: { ...sharedAction("2"), name: "Changed" } },
      { id: "c", action: sharedAction("1") },
      { id: "d", action: { ...sharedAction("1"), name: "Off", enabled: false } },
    ],
  };
  const installed = (
    id: string,
    version: string,
    autoUpdate: "off" | "default" | "on",
  ) => ({ id, name: id, version, autoUpdate });
  const changes = compareWithProfile(
    snapshot,
    {
      preferences: { "extensions.same": 1, "extensions.changed": true },
      addons: [
        installed("older", "1", "default"),
        installed("newer", "10", "off"),
        installed("same", "2", "off"),
        installed("follow-present", "1", "default"),
        installed("follow-setting", "1", "default"),
      ],
      styles: [file("style-same", "a"), file("style-changed", "old")],
      translators: [],
      betterBibtexFiles: [
        { name: "same.csv", data: bytes("1") },
        { name: "unreadable.csv" },
      ],
      actions: [
        { id: "b", action: { ...sharedAction("1"), name: "Changed" } },
        // A member's own shortcut is no change, and their on/off state is.
        { id: "c", action: { ...sharedAction("1"), shortcut: "Ctrl+K" } },
        { id: "d", action: { ...sharedAction("1"), name: "Off" } },
      ],
    },
    (a, b) => Number(a) - Number(b),
  );
  assert.deepEqual(changes.preferences, [
    { key: "extensions.changed", before: true, after: false },
    { key: "extensions.new", before: undefined, after: "x" },
  ]);
  assert.deepEqual(
    changes.addons.map(({ id, action, after, autoUpdate }) => [
      id,
      action,
      after,
      autoUpdate,
    ]),
    [
      ["absent", "install", "2", "off"],
      ["follow-setting", undefined, undefined, "on"],
      ["newer", "downgrade", "2", undefined],
      ["older", "upgrade", "2", "off"],
      ["follow-absent", "install", undefined, undefined],
    ],
  );
  assert.deepEqual(
    changes.addons.filter(({ action }) => action === "install").map(({ name }) => name),
    ["absent", "Shared add-on (follow-absent)"],
  );
  assert.deepEqual(changes.styles, {
    added: [],
    replaced: ["style-changed.file"],
  });
  assert.deepEqual(changes.translators, {
    added: ["translator-new.file"],
    replaced: [],
  });
  assert.deepEqual(changes.betterBibtexFiles, {
    added: [],
    replaced: ["unreadable.csv"],
  });
  assert.deepEqual(changes.actions, {
    added: ["Added"],
    replaced: ["Changed", "Off"],
  });
  assert.equal(changesNothing(changes), false);
  const none = { added: [], replaced: [] };
  assert.equal(
    changesNothing({
      preferences: [],
      addons: [],
      styles: none,
      translators: none,
      betterBibtexFiles: none,
      actions: none,
    }),
    true,
  );
});

test("sharing files or actions without the add-on that uses them is noted", () => {
  const bbt = { id: "better-bibtex@iris-advies.com" };
  const tags = { id: "zoterotag@euclpts.com" };
  assert.equal(addonNotShared("actions", [{ id: "a" }], [bbt]), "Actions & Tags");
  assert.equal(addonNotShared("actions", [{ id: "a" }], [bbt, tags]), undefined);
  assert.equal(
    addonNotShared("betterBibtexFiles", [{ name: "a.csv" }], [tags]),
    "Better BibTeX",
  );
  assert.equal(addonNotShared("betterBibtexFiles", [], []), undefined);
});
