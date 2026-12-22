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
import { isPayloadName, parseManifest } from "../../src/modules/format";
import {
  betterBibtexFileProblem,
  isBetterBibtexFileName,
} from "../../src/modules/betterBibtex";
import {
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
  "extensions.zotero.translators.better-bibtex.baseAttachmentPath",
  "extensions.zotero.translators.better-bibtex.autoExport.%2Fhome%2Fa%2Fref%2Ebib",
  "extensions.zotero.actionsTags.actions.linkBridgeToken",
  config.prefsPrefix + ".groupID",
  config.prefsPrefix + ".policy",
  config.prefsPrefix + ".anyFutureSetting",
  "extensions.someplugin.apiKey",
  "extensions.someplugin.api_key",
  "extensions.someplugin.accessToken",
  "extensions.someplugin.secret",
  "extensions.someplugin.Password",
  "network.proxy.type",
  "xpinstall.signatures.required",
  "extensions",
];

test("fixed protections cover accounts, paths, own settings, credentials, and names outside extensions", () => {
  for (const key of PROTECTED)
    assert.equal(isProtectedPreference(key), true, key);
  for (const key of [
    "extensions.zotero.automaticSnapshots",
    "extensions.zotero.sync.storage.groups.enabled",
    "extensions.zotero.saveRelativeAttachmentPath",
    "extensions.zotero.actionsTags.actions.reviewCollectionKey",
    "extensions.zotero.translators.better-bibtex.autoExport",
    "extensions.zotero.translators.better-bibtex.autoExportDelay",
    "extensions.zotero.translators.better-bibtex.citekeyFormat",
    "extensions.actionsTags.rules",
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
    format: 1,
    createdAt: "2026-09-05T00:00:00Z",
    files: [
      { name: "preferences.json", sha256: "a".repeat(64) },
      { name: "addons.json", sha256: "b".repeat(64) },
    ],
  };
  assert.deepEqual(parseManifest(base), base);
  assert.throws(() => parseManifest({ ...base, format: 2 }));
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
  const record = {
    id: "zotero-dure@lee-lab-skku.github.io",
    version: "2.0.5",
    spec: "https://example.org/zotero-dure.xpi",
  };
  // Members apply every valid record; no policy filters them.
  assert.deepEqual(
    parseAddons([record, { ...record, id: "other@example.org" }]),
    [record, { ...record, id: "other@example.org" }],
  );
  assert.throws(() => parseAddons([record, record]));
  assert.throws(() =>
    parseAddons([{ ...record, spec: "http://example.org/a" }]),
  );
});

test("add-on installation skips matching versions and verifies downloaded identity", async () => {
  const record = {
    id: "a@example.org",
    version: "2",
    spec: "https://example.org/a.xpi",
  };
  let requested = 0;
  let installed = 0;
  let current = "2";
  let downloadedID = record.id;
  const manager = {
    getAddonByID: async () => ({ version: current }),
    getInstallForURL: async () => {
      requested++;
      let listener: any;
      const install = {
        addon: { id: downloadedID, version: "2" },
        addListener: (value: any) => {
          listener = value;
        },
        removeListener: () => {},
        cancel: () => {},
        install: async () => {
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
  await assert.rejects(
    installAddon(record, () => false),
    /stopped/,
  );
});

test("capture resolves downloads only for selected add-ons and reports unavailable versions", async () => {
  const installed = [
    {
      id: "zotero-dure@lee-lab-skku.github.io",
      type: "extension",
      name: "Zotero Dure",
      version: "2",
      updateURL: "https://example.org/update.json",
    },
    { id: "system", type: "extension", isSystem: true },
    { id: "builtin", type: "extension", isBuiltin: true },
    { id: "missing", type: "extension", name: "Missing URL", version: "1" },
    {
      id: "unpublished",
      type: "extension",
      name: "Unpublished version",
      version: "9",
      updateURL: "https://example.org/update.json",
    },
    {
      id: "unselected",
      type: "extension",
      name: "Unselected",
      version: "1",
      updateURL: "https://example.org/update.json",
    },
  ];
  (globalThis as any).ChromeUtils = {
    importESModule: () => {
      throw new Error("Zotero 7");
    },
    import: () => ({ AddonManager: { getAllAddons: async () => installed } }),
  };
  let requests = 0;
  (globalThis as any).Zotero = {
    HTTP: {
      request: async () => {
        requests++;
        return {
          response: {
            addons: {
              "zotero-dure@lee-lab-skku.github.io": {
                updates: [
                  {
                    version: "2",
                    update_link: "https://example.org/zotero-dure.xpi",
                  },
                ],
              },
            },
          },
        };
      },
    },
  };
  const policy: Policy = {
    ...emptyPolicy(),
    addons: { mode: "exclude", ids: [{ id: "unselected" }] },
  };
  const resolved = await resolveAddons(policy);
  assert.deepEqual(
    resolved.map((entry) => entry.id),
    [
      "zotero-dure@lee-lab-skku.github.io",
      "missing",
      "unpublished",
      "unselected",
    ],
  );
  assert.equal(resolved[0].spec, "https://example.org/zotero-dure.xpi");
  assert.match(resolved[1].problem!, /No HTTPS update manifest/);
  assert.match(resolved[2].problem!, /no published download/);
  assert.equal(resolved[3].spec, undefined);
  assert.equal(resolved[3].problem, undefined);
  assert.equal(requests, 2);
  // An empty policy selects no add-on, so nothing is looked up.
  requests = 0;
  await resolveAddons(emptyPolicy());
  assert.equal(requests, 0);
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
