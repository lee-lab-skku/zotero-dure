import { assert } from "chai";
import { config } from "../../package.json";
import {
  findSnapshots,
  preparePublication,
  publishSnapshot,
  restoreSnapshot,
} from "../../src/modules/snapshot";
import { BUNDLE_NAME, GROUP_FORMAT, snapshotExtra } from "../../src/modules/format";
import type Addon from "../../src/addon";

describe("fixed preference protections", function () {
  it("neither captures nor restores protected preferences, and members apply other carried preferences without a policy", async function () {
    const instance = (Zotero as unknown as Record<string, Addon>)[
      config.addonInstance
    ];
    // These direct-module tests use the same host globals as the plugin sandbox.
    (globalThis as unknown as { addon: Addon }).addon = instance;
    await Zotero.Users.setCurrentUserID(12345);
    const group = new Zotero.Group({
      groupID: 98767,
      name: "Protection test lab",
      description: "Disposable fixture",
      version: 1,
    });
    // Group JSON as sync receives it; Zotero derives isAdmin from owner/admins.
    const setOwner = async (owner: number) => {
      group.fromJSON(
        {
          owner,
          admins: [],
          members: [12345],
          libraryEditing: "members",
          fileEditing: "members",
        },
        12345,
      );
      await group.saveTx();
    };
    await setOwner(12345);
    Zotero.Prefs.set(config.prefsPrefix + ".groupID", group.id, true);

    const control = "extensions.zotero.automaticSnapshots";
    const dataDirKey = "extensions.zotero.dataDir";
    const groupKey = config.prefsPrefix + ".groupID";
    // Values held by the publisher; the harness already sets the data directory.
    const held: Record<string, string> = {
      "extensions.zotero.sync.server.username": "publisher-account",
      "extensions.zotero.sync.storage.url": "dav.example.invalid/zotero",
      "extensions.zotero.actionsTags.actions.linkBridgeToken":
        "publisher-token",
      "extensions.zotero.translators.better-bibtex.autoExport.%2Fpublisher%2Fref%2Ebib":
        '{"path":"/publisher/ref.bib"}',
      "extensions.zotero.translators.better-bibtex.path.git": "/publisher/git",
      "extensions.zotero-dure-fixture.apiKey": "publisher-key",
      "extensions.zotero.rtfScan.lastInputFile": "/publisher/draft.rtf",
      // Collections of the publisher's database, by its own IDs.
      "extensions.zotero.newLibraryTabTarget": "C99999",
      "extensions.zotero.feeds.lastTranslationTarget": "C99999",
    };
    const protectedKeys = [...Object.keys(held), dataDirKey, groupKey];
    const dataDir = Zotero.Prefs.get(dataDirKey, true) as string;
    assert.isString(dataDir);
    const policyKey = config.prefsPrefix + ".policy";
    // Select every extensions.* preference.
    Zotero.Prefs.set(
      policyKey,
      JSON.stringify({
        format: 1,
        preferences: [{ branch: "extensions", mode: "exclude", keys: [] }],
        addons: { mode: "include", ids: [] },
        styles: [],
        translators: [],
      }),
      true,
    );
    // Keys that only a snapshot carries: no member-side policy knows the
    // first, and the second is outside the branch that publishing reads.
    const unknownKey = "extensions.zotero-dure-fixture.unreviewed";
    const outsideKey = "zotero-dure-fixture.outside";
    const directory = await IOUtils.createUniqueDirectory(
      Zotero.getTempDirectory().path,
      "zotero-dure-protection-test-",
    );
    try {
      for (const [key, value] of Object.entries(held))
        Zotero.Prefs.set(key, value, true);
      Zotero.Prefs.set(control, false, true);
      const result = await publishSnapshot(await preparePublication());
      const parent = Zotero.Items.get(result.itemID!) as Zotero.Item;
      const [attachment] = Zotero.Items.get(parent.getAttachments());
      assert.equal(attachment.attachmentFilename, BUNDLE_NAME);
      const bundlePath = (await attachment.getFilePathAsync()) as string;
      const bundle = (await IOUtils.readJSON(bundlePath)) as {
        files: { name: string; sha256: string; content: string }[];
      };
      const captured = JSON.parse(
        bundle.files.find((file) => file.name === "preferences.json")!.content,
      ) as Record<string, unknown>;
      assert.strictEqual(captured[control], false);
      for (const key of [...protectedKeys, policyKey])
        assert.isFalse(key in captured, "captured " + key);
      // The policy stays in the publisher's profile.
      assert.notInclude(JSON.stringify(captured), '"mode":"exclude"');

      // Members no longer filter through a policy: clearing the publisher's
      // policy here must not change what restoration applies.
      Zotero.Prefs.set(policyKey, "", true);

      // A member restores the snapshot after another member rewrote it with
      // other values and matching digests, as anyone with edit permission
      // could.
      await setOwner(67890);
      const contents: Record<string, string> = {
        "addons.json": "[]",
        "preferences.json": JSON.stringify({
          [control]: true,
          [unknownKey]: "from-snapshot",
          [outsideKey]: "from-snapshot",
          ...Object.fromEntries(
            protectedKeys.map((key) => [key, "from-snapshot"]),
          ),
        }),
      };
      const files = [];
      for (const [name, content] of Object.entries(contents)) {
        const path = PathUtils.join(directory, name);
        await IOUtils.writeUTF8(path, content);
        files.push({
          name,
          sha256: await IOUtils.computeHexDigest(path, "sha256"),
          content,
        });
      }
      await IOUtils.writeJSON(bundlePath, {
        format: GROUP_FORMAT,
        createdAt: new Date().toISOString(),
        files,
      });
      parent.setField(
        "extra",
        snapshotExtra(await IOUtils.computeHexDigest(bundlePath, "sha256")),
      );
      await parent.saveTx();
      assert.equal((await findSnapshots(group.libraryID))[0].id, parent.id);
      instance.data.lastApplied = undefined;
      assert.equal(await restoreSnapshot(), "restored");
      assert.isTrue(Zotero.Prefs.get(control, true));
      assert.equal(Zotero.Prefs.get(unknownKey, true), "from-snapshot");
      assert.isUndefined(Zotero.Prefs.get(outsideKey, true));
      for (const [key, value] of Object.entries(held))
        assert.equal(Zotero.Prefs.get(key, true), value, "restored " + key);
      assert.equal(Zotero.Prefs.get(dataDirKey, true), dataDir);
      assert.equal(Zotero.Prefs.get(groupKey, true), group.id);
    } finally {
      Zotero.Prefs.set(policyKey, "", true);
      for (const key of [unknownKey, outsideKey]) Zotero.Prefs.clear(key, true);
      for (const key of Object.keys(held)) Zotero.Prefs.clear(key, true);
      if (Zotero.Prefs.get(dataDirKey, true) !== dataDir)
        Zotero.Prefs.set(dataDirKey, dataDir, true);
      for (const snapshot of await findSnapshots(group.libraryID))
        await Zotero.Items.trashTx([snapshot.id]);
      await IOUtils.remove(directory, { recursive: true });
    }
  });
});
