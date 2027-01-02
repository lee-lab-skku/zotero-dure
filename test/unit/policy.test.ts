import { test } from "node:test";
import assert from "node:assert/strict";
import { config } from "../../package.json";
import {
  PROTECTIONS,
  isProtectedPreference,
  parsePreferences,
  positiveID,
  protectionFor,
  safeFilename,
} from "../../src/modules/policy";
import {
  isPayloadName,
  NewerFormat,
  parseManifest,
  PREVIOUS_RELEASE_FORMAT,
  RELEASE_FORMAT,
} from "../../src/modules/format";
import {
  betterBibtexFileProblem,
  isBetterBibtexFileName,
} from "../../src/modules/betterBibtex";
import {
  applyAddon,
  applyAddons,
  findVersionURL,
  parseAddons,
  resolveAddons,
  secureURL,
  installAddon,
} from "../../src/modules/addons";
import { emptyPolicy, type Policy } from "../../src/modules/publicationPolicy";

const PROTECTED = [
  "extensions.zotero.sync.server.username",
  "extensions.zotero.sync.storage.username",
  "extensions.zotero.sync.storage.url",
  "extensions.zotero.sync.storage.scheme",
  "extensions.zotero.dataDir",
  "extensions.zotero.useDataDir",
  "extensions.zotero.lastDataDir",
  "extensions.zotero.baseAttachmentPath",
  "extensions.zotero.rtfScan.lastInputFile",
  "extensions.zotero.rtfScan.lastOutputFile",
  "extensions.zotero.scaffold.translatorsDir",
  "extensions.zotero.sync.storage.watcher.fsEventsStoragePath",
  "extensions.zotero.lastViewedFolder",
  "extensions.zotero.newLibraryTabTarget",
  "extensions.zotero.sourceList.persist",
  "extensions.zotero.duplicateLibraries",
  "extensions.zotero.unfiledLibraries",
  "extensions.zotero.recentlyReadLibraries",
  "extensions.zotero.retractedLibraries",
  "extensions.zotero.retractions.recentItems",
  "extensions.zotero.recentSaveTargets",
  "extensions.zotero.feeds.lastTranslationTarget",
  "extensions.zotero.documentCitations.lastAddToTarget",
  "extensions.zotero.integration.citationDialogCollectionLastSelected",
  "extensions.zotero.sync.storage.watcher.scannedLibraries",
  "extensions.zotero.translators.better-bibtex.baseAttachmentPath",
  "extensions.zotero.translators.better-bibtex.autoExport.%2Fhome%2Fa%2Fref%2Ebib",
  "extensions.zotero.translators.better-bibtex.path.git",
  "extensions.zotero.translators.better-bibtex.path.git.show",
  "extensions.zotero.translators.better-bibtex.platform",
  "extensions.zotero.actionsTags.actions.linkBridgeToken",
  config.prefsPrefix + ".groupID",
  config.prefsPrefix + ".policy",
  config.prefsPrefix + ".anyFutureSetting",
  "extensions.someplugin.apiKey",
  "extensions.someplugin.api_key",
  "extensions.someplugin.accessToken",
  "extensions.someplugin.secret",
  "extensions.someplugin.Password",
  "extensions.update.enabled",
  "extensions.update.autoUpdateDefault",
  "extensions.update.interval",
  "network.proxy.type",
  "xpinstall.signatures.required",
  "extensions",
];

test("fixed protections cover accounts, paths, local IDs, own settings, credentials, and names outside extensions", () => {
  for (const key of PROTECTED)
    assert.equal(isProtectedPreference(key), true, key);
  for (const key of [
    "extensions.zotero.automaticSnapshots",
    "extensions.zotero.sync.storage.groups.enabled",
    "extensions.zotero.saveRelativeAttachmentPath",
    // My Publications belongs to My Library, whose ID every profile shares.
    "extensions.zotero.publications",
    // Zotero's server assigns the group IDs in this list.
    "extensions.zotero.sync.librariesToSkip",
    // Settings beside protected names, which hold no IDs.
    "extensions.zotero.feeds.defaultTTL",
    "extensions.zotero.integration.citationDialogMode",
    "extensions.zotero.retractions.enabled",
    "extensions.zotero.actionsTags.actions.reviewCollectionKey",
    "extensions.zotero.translators.better-bibtex.autoExport",
    "extensions.zotero.translators.better-bibtex.autoExportDelay",
    "extensions.zotero.translators.better-bibtex.autoExportPathReplaceSpace",
    "extensions.zotero.translators.better-bibtex.citekeyFormat",
    "extensions.actionsTags.rulesInit",
    // Only Zotero's own switches for plugin updates, not names that resemble them.
    "extensions.updates.enabled",
    "extensions.someplugin.update.enabled",
  ])
    assert.equal(isProtectedPreference(key), false, key);
});

test("every protection carries a reason that the editor can show", () => {
  for (const protection of PROTECTIONS)
    assert.ok(protection.reason.trim().length > 10, protection.match);
  assert.equal(protectionFor(config.prefsPrefix + ".policy")?.kind, "branch");
  assert.equal(protectionFor("network.proxy.type")?.kind, "outside");
  assert.match(
    protectionFor("extensions.zotero.dataDir")!.reason,
    /data directory/,
  );
  assert.equal(
    protectionFor("extensions.zotero.newLibraryTabTarget")!.reason,
    "The library or collection that new library tabs open, named by ID in this profile's database.",
  );
});

test("restoration applies carried preferences without a policy but drops protected ones", () => {
  assert.deepEqual(
    parsePreferences({
      "extensions.zotero.automaticSnapshots": false,
      // No policy on the member side knows this key; it is applied.
      "extensions.unreviewed-plugin.mode": "lab",
      "extensions.zotero.dataDir": "/must/not/restore",
      [config.prefsPrefix + ".groupID"]: 1,
      "network.proxy.type": 2,
    }),
    {
      "extensions.zotero.automaticSnapshots": false,
      "extensions.unreviewed-plugin.mode": "lab",
    },
  );
});

test("validates restored preference values, including those of protected names", () => {
  for (const value of [[], null, 1])
    assert.throws(() => parsePreferences(value));
  for (const value of [{}, [], null, 1.5, 2147483648]) {
    assert.throws(() =>
      parsePreferences({ "extensions.actionsTags.rules": value }),
    );
    assert.throws(() =>
      parsePreferences({ "extensions.zotero.dataDir": value }),
    );
  }
});

test("IDs accept only positive whole numbers", () => {
  for (const value of [
    undefined,
    null,
    false,
    true,
    "",
    " ",
    "1.2",
    0,
    -1,
    Infinity,
  ]) {
    assert.equal(positiveID(value), undefined);
  }
  assert.equal(positiveID("123"), 123);
  assert.equal(positiveID(123), 123);
});

test("filenames remain safe on Windows and Linux", () => {
  for (const name of [
    "../prefs.js",
    "a\\b.js",
    "/tmp/a",
    "x:y",
    "CON.js",
    "bad.",
    "bad ",
    "..",
  ]) {
    assert.equal(safeFilename(name), false, name);
  }
  assert.equal(safeFilename("preferences.json"), true);
});

test("manifest rejects missing JSON files, unsupported formats, collisions and traversal", () => {
  const base = {
    format: RELEASE_FORMAT,
    createdAt: "2026-09-05T00:00:00Z",
    files: [
      { name: "preferences.json", sha256: "a".repeat(64) },
      { name: "addons.json", sha256: "b".repeat(64) },
    ],
  };
  assert.deepEqual(parseManifest(base), base);
  // Zotero versions are kept, and unfit ones reject the release.
  const limited = { ...base, zoteroVersions: { max: "10.*" } };
  assert.deepEqual(parseManifest(limited), limited);
  assert.throws(
    () => parseManifest({ ...base, zoteroVersions: { max: "latest" } }),
    /Invalid Zotero versions/,
  );
  // The previous format is read as well, without the file it never had.
  const previous = { ...base, format: PREVIOUS_RELEASE_FORMAT };
  assert.deepEqual(parseManifest(previous), previous);
  const actions = { name: "actions.json", sha256: "d".repeat(64) };
  assert.equal(
    parseManifest({ ...base, files: [...base.files, actions] }).files.length,
    3,
  );
  assert.throws(() =>
    parseManifest({ ...previous, files: [...base.files, actions] }),
  );
  assert.throws(() =>
    parseManifest({ ...base, format: PREVIOUS_RELEASE_FORMAT - 1 }),
  );
  assert.throws(
    () => parseManifest({ ...base, format: RELEASE_FORMAT + 1 }),
    NewerFormat,
  );
  assert.throws(() => parseManifest({ ...base, files: base.files.slice(1) }));
  for (const name of [
    "../bad.js",
    "Preferences.json",
    "prefs.js",
    "addons.json",
  ]) {
    assert.throws(() =>
      parseManifest({ ...base, files: [...base.files, { name, sha256: "x" }] }),
    );
  }
  // Data files are listed under their own names, which must be valid ones.
  const csv = { name: "lab-citekey-exceptions.csv", sha256: "c".repeat(64) };
  assert.deepEqual(
    parseManifest({ ...base, files: [...base.files, csv] }).files[2],
    csv,
  );
  for (const name of [
    "../lab.csv",
    "with space.csv",
    "Lab.CSV",
    "lab.csv.tmp",
  ])
    assert.throws(
      () =>
        parseManifest({
          ...base,
          files: [...base.files, { name, sha256: "c".repeat(64) }],
        }),
      /Invalid or duplicate snapshot filename/,
      name,
    );
  assert.throws(() =>
    parseManifest({
      ...base,
      files: [
        ...base.files,
        csv,
        { ...csv, name: "Lab-Citekey-Exceptions.csv" },
      ],
    }),
  );
});

test("Better BibTeX data files are plain .csv names with UTF-8 text content", () => {
  assert.equal(isBetterBibtexFileName("acronyms.csv"), true);
  assert.equal(isPayloadName("acronyms.csv"), true);
  for (const name of [
    "acronyms.txt",
    "a/b.csv",
    "nul.csv",
    ".x.csv",
    "x.Csv",
  ]) {
    assert.equal(isBetterBibtexFileName(name), false, name);
    assert.equal(isPayloadName(name), false, name);
  }
  const bytes = (text: string) => new TextEncoder().encode(text);
  // A byte order mark is valid UTF-8 and passes.
  for (const text of ["full,acronym\n한국,KR\n", "\ufefffull,acronym\n"])
    assert.equal(betterBibtexFileProblem(bytes(text)), undefined);
  assert.equal(
    betterBibtexFileProblem(new Uint8Array([0xc3, 0x28])),
    "not UTF-8 text",
  );
  assert.equal(betterBibtexFileProblem(bytes("a\u0000b")), "not text");
  assert.equal(
    betterBibtexFileProblem(new Uint8Array(1024 * 1024 + 1)),
    "larger than 1 MiB",
  );
});

test("add-on manifests select the installed version rather than the first update", () => {
  const data = {
    addons: {
      example: {
        updates: [
          { version: "3", update_link: "https://example.org/3.xpi" },
          { version: "2", update_link: "https://example.org/2.xpi" },
        ],
      },
    },
  };
  assert.equal(
    findVersionURL(data, "example", "2"),
    "https://example.org/2.xpi",
  );
  assert.equal(findVersionURL(data, "example", "1"), undefined);
  assert.equal(findVersionURL({}, "example", "2"), undefined);
  for (const url of [
    "http://example.org/a.xpi",
    "file:///a.xpi",
    "javascript:alert(1)",
    "https://user:pass@example.org/a.xpi",
  ]) {
    assert.equal(secureURL(url), false);
  }
});

test("validates add-on records and rejects duplicate IDs", () => {
  const pinned = {
    id: "zotero-dure@lee-lab-skku.github.io",
    autoUpdate: "off",
    version: "2.0.5",
    spec: "https://example.org/zotero-dure.xpi",
  };
  const following = {
    id: "other@example.org",
    autoUpdate: "default",
    updateURL: "https://example.org/update.json",
  };
  // Members apply every valid record; no policy filters them.
  assert.deepEqual(
    parseAddons([pinned, following, { ...following, id: "c", autoUpdate: "on" }]),
    [pinned, following, { ...following, id: "c", autoUpdate: "on" }],
  );
  // A name is carried for display, and one unfit to show is dropped.
  assert.deepEqual(parseAddons([{ ...following, name: "Add-on" }]), [
    { ...following, name: "Add-on" },
  ]);
  for (const name of ["", "  ", 1, null, "a\nb", "a\u202eb", "x".repeat(101)])
    assert.deepEqual(parseAddons([{ ...following, name }]), [following]);
  assert.throws(() => parseAddons([pinned, pinned]));
  assert.throws(() => parseAddons([pinned, { ...following, id: pinned.id }]));
  for (const invalid of [
    { ...pinned, spec: "http://example.org/a" },
    { ...pinned, version: "" },
    { ...pinned, autoUpdate: "never" },
    // Format 1 and 2 records of version 0.1.0 had no update setting.
    { id: pinned.id, version: pinned.version, spec: pinned.spec },
    { ...pinned, autoUpdate: "default" },
    { ...following, autoUpdate: "off" },
    { ...following, updateURL: "http://example.org/update.json" },
  ])
    assert.throws(() => parseAddons([invalid]), JSON.stringify(invalid));
});

test("add-on installation skips matching versions, verifies downloaded identity, and refuses a version that Zotero turns off", async () => {
  const record = {
    id: "a@example.org",
    version: "2",
    spec: "https://example.org/a.xpi",
  };
  let requested = 0;
  let installed = 0;
  let current = "2";
  let downloadedID = record.id;
  let turnedOff = false;
  let installedOff = false;
  let updatesCancelled = 0;
  const manager = {
    getAddonByID: async () => ({ version: current, appDisabled: installedOff }),
    getInstallForURL: async () => {
      requested++;
      let listener: any;
      const install = {
        // As for a download, whose package is known only once it has arrived.
        addon: undefined as any,
        // AddonManager.ERROR_INCOMPATIBLE
        error: turnedOff ? -11 : 0,
        addListener: (value: any) => {
          listener = value;
        },
        removeListener: () => {},
        cancel: () => {},
        install: async () => {
          install.addon = {
            id: downloadedID,
            version: "2",
            appDisabled: turnedOff,
            updateInstall: turnedOff
              ? { cancel: () => updatesCancelled++ }
              : null,
          };
          if (listener.onDownloadEnded()) {
            installed++;
            listener.onInstallEnded();
          }
        },
      };
      return install;
    },
  };
  (globalThis as any).ChromeUtils = {
    importESModule: () => ({ AddonManager: manager }),
  };
  await installAddon(record, () => true);
  assert.equal(requested, 0);
  current = "1";
  downloadedID = "wrong@example.org";
  await assert.rejects(
    installAddon(record, () => true),
    /identity/,
  );
  assert.equal(installed, 0);
  downloadedID = record.id;
  await installAddon(record, () => true);
  assert.equal(installed, 1);
  (globalThis as any).Zotero = { version: "11.0.1" };
  try {
    turnedOff = true;
    await assert.rejects(
      installAddon(record, () => true),
      /Zotero 11\.0\.1 would turn version 2 off \(-11\)/,
    );
    assert.equal(installed, 1);
    assert.equal(updatesCancelled, 1);
    turnedOff = false;
    // The version is installed already, and Zotero has turned it off.
    current = "2";
    installedOff = true;
    const before = requested;
    await assert.rejects(
      installAddon(record, () => true),
      /Zotero 11\.0\.1 has turned version 2 off/,
    );
    assert.equal(requested, before);
    current = "1";
    installedOff = false;
  } finally {
    delete (globalThis as any).Zotero;
  }
  await assert.rejects(
    installAddon(record, () => false),
    /stopped/,
  );
});

test("restoring an add-on keeps or installs a version by its update setting", async () => {
  const id = "a@example.org";
  const setup = (version?: string) => {
    const installed: string[] = [];
    let addon = version
      ? { version, applyBackgroundUpdates: 1 }
      : (null as { version: string; applyBackgroundUpdates: number } | null);
    const manager = {
      getAddonByID: async () => addon,
      getInstallForURL: async (spec: string) => {
        const next = spec.match(/(\d+)\.xpi$/)![1];
        let listener: any;
        return {
          addon: { id, version: next },
          addListener: (value: any) => {
            listener = value;
          },
          removeListener: () => {},
          cancel: () => {},
          install: async () => {
            // The setting is in place before another version is installed.
            installed.push(next + ":" + (addon?.applyBackgroundUpdates ?? "-"));
            addon = {
              version: next,
              applyBackgroundUpdates: addon?.applyBackgroundUpdates ?? 1,
            };
            listener.onInstallEnded();
          },
        };
      },
    };
    let lookups = 0;
    const apply = (record: any) =>
      applyAddon(record, () => true, manager as any, async () => {
        lookups++;
        return { id, version: "5", spec: "https://example.org/5.xpi" };
      });
    return {
      apply,
      installed,
      state: () => [addon?.version, addon?.applyBackgroundUpdates],
      lookups: () => lookups,
    };
  };
  const off = {
    id,
    autoUpdate: "off",
    version: "3",
    spec: "https://example.org/3.xpi",
  };
  const follow = {
    id,
    autoUpdate: "default",
    updateURL: "https://example.org/update.json",
  };

  // Off: exactly the published version, over an older or a newer one.
  for (const version of [undefined, "2", "4"]) {
    const member = setup(version);
    await member.apply(off);
    assert.deepEqual(member.state(), ["3", 0]);
    assert.deepEqual(member.installed, [version ? "3:0" : "3:-"]);
  }
  const same = setup("3");
  await same.apply(off);
  assert.deepEqual([same.state(), same.installed], [["3", 0], []]);

  // Default and On: any installed version stays, without a manifest lookup.
  for (const [autoUpdate, value] of [
    ["default", 1],
    ["on", 2],
  ] as const) {
    for (const version of ["2", "9"]) {
      const member = setup(version);
      await member.apply({ ...follow, autoUpdate });
      assert.deepEqual(member.state(), [version, value]);
      assert.deepEqual([member.installed, member.lookups()], [[], 0]);
    }
    const missing = setup();
    await missing.apply({ ...follow, autoUpdate });
    assert.deepEqual(missing.state(), ["5", value]);
  }

  // A member that an earlier snapshot pinned follows updates again.
  const released = setup("3");
  await released.apply(off);
  await released.apply(follow);
  assert.deepEqual(released.state(), ["3", 1]);
});

test("a failed add-on is reported by name and does not keep the others from being applied", async () => {
  const updateURL = "https://example.org/update.json";
  const record = (id: string) =>
    ({ id, autoUpdate: "default", updateURL }) as const;
  const addons: Record<string, any> = {
    present: { name: "Present", version: "1" },
    pinned: { name: "Pinned add-on", version: "1" },
  };
  const manager = {
    getAddonByID: async (id: string) => addons[id] ?? null,
    getInstallForURL: async () => {
      throw new Error("no download");
    },
  } as any;
  const findNewest = async (id: string) => {
    throw new Error("nothing for " + id);
  };
  const records = [
    record("missing"),
    { id: "pinned", autoUpdate: "off", version: "2", spec: "https://e.org/2" },
    record("present"),
  ] as any;
  const failures = await applyAddons(records, () => true, manager, findNewest);
  assert.deepEqual(
    failures.map(({ id, name, error }) => [id, name, error.message]),
    [
      ["missing", "missing", "nothing for missing"],
      ["pinned", "Pinned add-on", "no download"],
    ],
  );
  const [named] = await applyAddons(
    [{ ...record("missing"), name: "Shared add-on" }],
    () => true,
    manager,
    findNewest,
  );
  assert.equal(named.name, "Shared add-on (missing)");
  assert.equal(addons.present.applyBackgroundUpdates, 1);

  // A stop during an add-on is no failure of it, and nothing follows.
  delete addons.present.applyBackgroundUpdates;
  let alive = true;
  const stopped = await applyAddons(records, () => alive, manager, async (id) => {
    alive = false;
    return findNewest(id);
  });
  assert.deepEqual(stopped, []);
  assert.equal(addons.present.applyBackgroundUpdates, undefined);
});

test("capture makes records by update setting and looks up only selected add-ons", async () => {
  const updateURL = "https://example.org/update.json";
  const extension = (id: string, applyBackgroundUpdates: number, rest = {}) => ({
    id,
    type: "extension",
    name: id,
    version: "3",
    updateURL,
    applyBackgroundUpdates,
    ...rest,
  });
  const installed = [
    { id: "system", type: "extension", isSystem: true },
    { id: "builtin", type: "extension", isBuiltin: true },
    extension("default", 1),
    extension("on", 2),
    extension("listed", 0),
    extension("earlier", 0),
    extension("tampered", 0),
    extension("other-version", 0),
    extension("no-url", 1, { updateURL: null }),
    extension("development", 1, {
      updateURL: "https://example.invalid/update.json",
    }),
    extension("unselected", 1),
  ];
  (globalThis as any).ChromeUtils = {
    importESModule: () => ({
      AddonManager: { getAllAddons: async () => installed },
    }),
  };
  const looked: string[] = [];
  const lookups = {
    findNewestDownload: async (id: string) => {
      looked.push(id);
      return { id, version: "4", spec: "https://example.org/4.xpi" };
    },
    findExactDownload: async ({ id }: { id: string }) => {
      looked.push(id);
      return id === "listed" ? "https://example.org/listed-3.xpi" : undefined;
    },
    servesInstalledPackage: async (spec: string) => !spec.includes("tampered"),
  };
  const earlier = (id: string, version = "3") => ({
    id,
    autoUpdate: "off" as const,
    version,
    spec: `https://example.org/${id}-${version}.xpi`,
  });
  const policy: Policy = {
    ...emptyPolicy(),
    addons: { mode: "exclude", ids: [{ id: "unselected" }] },
  };
  const resolved = await resolveAddons(
    policy,
    [earlier("earlier"), earlier("tampered"), earlier("other-version", "2")],
    lookups,
  );
  const records = Object.fromEntries(
    resolved.map((entry) => [entry.id, entry.record]),
  );
  // A newer version in the manifest does not drop a following add-on.
  assert.deepEqual(records.default, {
    id: "default",
    name: "default",
    autoUpdate: "default",
    updateURL,
  });
  assert.deepEqual(records.on, {
    id: "on",
    name: "on",
    autoUpdate: "on",
    updateURL,
  });
  assert.equal(resolved.find((entry) => entry.id === "on")!.newest, "4");
  assert.deepEqual(records.listed, {
    ...earlier("listed"),
    name: "listed",
    spec: "https://example.org/listed-3.xpi",
  });
  assert.deepEqual(records.earlier, { ...earlier("earlier"), name: "earlier" });
  const problems = Object.fromEntries(
    resolved.map((entry) => [entry.id, entry.problem]),
  );
  for (const id of ["tampered", "other-version"]) {
    assert.equal(records[id], undefined);
    assert.match(problems[id]!, /No download was found .* version 3/);
  }
  for (const id of ["no-url", "development"])
    assert.match(problems[id]!, /No HTTPS update manifest/);
  assert.equal(records.unselected, undefined);
  assert.equal(problems.unselected, undefined);
  assert.deepEqual(looked, [
    "default",
    "on",
    "listed",
    "earlier",
    "tampered",
    "other-version",
  ]);
  // An empty policy selects no add-on, so nothing is looked up.
  looked.length = 0;
  await resolveAddons(emptyPolicy(), [], lookups);
  assert.deepEqual(looked, []);
});

test("installation failures and cancellation reject instead of silently succeeding", async () => {
  const record = {
    id: "a@example.org",
    version: "2",
    spec: "https://example.org/a.xpi",
  };
  for (const event of [
    "onDownloadFailed",
    "onInstallFailed",
    "onDownloadCancelled",
    "onInstallCancelled",
  ]) {
    (globalThis as any).ChromeUtils = {
      importESModule: () => ({
        AddonManager: {
          getAddonByID: async () => null,
          getInstallForURL: async () => {
            let listener: any;
            return {
              error: -1,
              addListener: (value: any) => {
                listener = value;
              },
              removeListener: () => {},
              install: async () => listener[event](),
            };
          },
        },
      }),
    };
    await assert.rejects(
      installAddon(record, () => true),
      /failed|cancelled/,
    );
  }
});
