import { assert } from "chai";
import { config } from "../../package.json";
import {
  preparePublication,
  publishSnapshot,
  previewRestoration,
  restoreSnapshot,
} from "../../src/modules/snapshot";
import type Addon from "../../src/addon";

describe("policy-selected styles and translators", function () {
  it("captures selected resources, restores everything a snapshot carries, and reloads the translator cache", async function () {
    const instance = (Zotero as unknown as Record<string, Addon>)[
      config.addonInstance
    ];
    // These direct-module tests use the same host globals as the plugin sandbox.
    (globalThis as unknown as { addon: Addon }).addon = instance;
    await Zotero.Users.setCurrentUserID(12345);
    const group = new Zotero.Group({
      groupID: 98766,
      name: "Resource test lab",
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
    const styleID =
      "http://www.zotero.org/styles/zotero-dure-integration-fixture";
    const translatorID = "403ed813-8c3c-4458-b6f2-1e70c96a349a";
    const translatorName = "Zotero Dure integration fixture.js";
    const translatorPath = PathUtils.join(
      Zotero.getTranslatorsDirectory().path,
      translatorName,
    );
    const style =
      '<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0" class="in-text"><info><title>Zotero Dure integration fixture</title><id>' +
      styleID +
      '</id><updated>2026-09-05T00:00:00Z</updated></info><citation><layout><text value="fixture"/></layout></citation></style>';
    const metadata = {
      translatorID,
      translatorType: 4,
      label: "Zotero Dure integration fixture",
      creator: "Integration fixture",
      target: "^https://example.invalid/",
      minVersion: "3.0",
      maxVersion: "",
      priority: 100,
      inRepository: false,
      lastUpdated: "2026-09-05 00:00:00",
    };
    const translator =
      JSON.stringify(metadata, null, 2) +
      "\n\nfunction detectWeb() { return 'webpage'; }\nfunction doWeb() {}\n";
    await Zotero.Styles.install(style, undefined, true);
    await IOUtils.writeUTF8(translatorPath, translator);
    await Zotero.Translators.reinit();
    const policyKey = config.prefsPrefix + ".policy";
    Zotero.Prefs.set(
      policyKey,
      JSON.stringify({
        format: 1,
        preferences: [],
        addons: { mode: "include", ids: [] },
        styles: [{ id: styleID }],
        translators: [{ id: translatorID, reason: "Fixture" }],
      }),
      true,
    );
    try {
      const prepared = await preparePublication();
      assert.deepEqual(
        prepared.preview.styles.published.map((entry) => entry.id),
        [styleID],
      );
      assert.deepEqual(prepared.destinations[0].diff.translators.added, [translatorID]);
      const result = await publishSnapshot(prepared);
      // Members restore what the snapshot carries, whatever this profile's
      // policy says.
      Zotero.Prefs.set(policyKey, "", true);
      const parent = Zotero.Items.get(result.itemID!) as Zotero.Item;
      const [attachment] = Zotero.Items.get(parent.getAttachments());
      const bundle = (await IOUtils.readJSON(
        (await attachment.getFilePathAsync()) as string,
      )) as { files: { name: string; content: string }[] };
      const names = bundle.files.map((file) => file.name);
      assert.equal(
        bundle.files.find((file) => file.name === translatorName)!.content,
        translator,
      );
      assert.include(names, translatorName);
      assert.include(names, "zotero-dure-integration-fixture.csl");
      const installedStyle = Zotero.Styles.get(styleID) as { path: string };
      await IOUtils.remove(installedStyle.path);
      await IOUtils.remove(translatorPath);
      await Zotero.Styles.reinit();
      await Zotero.Translators.reinit();
      await setOwner(67890);
      const none = { added: [], replaced: [] };
      const before = (await previewRestoration())!.changes!;
      assert.deepEqual(before.translators, {
        added: [translatorName],
        replaced: [],
      });
      assert.lengthOf(before.styles.added, 1);
      assert.equal(await restoreSnapshot(), "restored");
      const after = (await previewRestoration())!.changes!;
      assert.deepEqual([after.styles, after.translators], [none, none]);
      assert.isOk(Zotero.Styles.get(styleID));
      assert.equal(await IOUtils.readUTF8(translatorPath), translator);
      assert.isOk(await Zotero.Translators.get(translatorID));

      const renamedPath = PathUtils.join(
        Zotero.getTranslatorsDirectory().path,
        "Renamed member fixture.js",
      );
      await IOUtils.remove(translatorPath);
      await IOUtils.writeUTF8(
        renamedPath,
        translator.replace("2026-09-05 00:00:00", "2026-09-06 00:00:00"),
      );
      await Zotero.Translators.reinit();
      instance.data.lastApplied = undefined;
      assert.equal(await restoreSnapshot(), "restored");
      assert.equal(await IOUtils.readUTF8(renamedPath), translator);
      assert.isFalse(await IOUtils.exists(translatorPath));
      assert.equal(
        (await Zotero.Translators.get(translatorID)).lastUpdated,
        metadata.lastUpdated,
      );
    } finally {
      Zotero.Prefs.set(policyKey, "", true);
    }
  });

  it("merges selected actions into a member's own list", async function () {
    const list = "extensions.actionsTags.rules";
    const policyKey = config.prefsPrefix + ".policy";
    const groupKey = config.prefsPrefix + ".groupID";
    const names = ["own", "shared", "added", "private"];
    const action = (name: string, rest = {}) => ({
      event: 0,
      operation: 4,
      data: "return 1;",
      shortcut: "",
      enabled: true,
      menu: name,
      name,
      ...rest,
    });
    const store = (actions: Record<string, object>) => {
      for (const id of names) Zotero.Prefs.clear(`${list}.${id}`, true);
      Zotero.Prefs.set(list, JSON.stringify(Object.keys(actions)), true);
      for (const [id, value] of Object.entries(actions))
        Zotero.Prefs.set(`${list}.${id}`, JSON.stringify(value), true);
    };
    const group = new Zotero.Group({
      groupID: 98791,
      name: "Action lab",
      description: "Fixture",
      version: 1,
    });
    const setOwner = async (owner: number) => {
      group.fromJSON(
        {
          owner,
          admins: [],
          members: owner === 12345 ? [] : [12345],
          libraryEditing: "members",
          fileEditing: "members",
        },
        12345,
      );
      await group.saveTx();
    };
    const savedGroup = Zotero.Prefs.get(groupKey, true);
    try {
      await setOwner(12345);
      Zotero.Prefs.set(groupKey, group.id, true);
      Zotero.Prefs.set(
        policyKey,
        JSON.stringify({
          format: 1,
          // A rule that covers the list cannot carry it.
          preferences: [
            { branch: "extensions.actionsTags", mode: "exclude", keys: [] },
          ],
          addons: { mode: "include", ids: [] },
          styles: [],
          translators: [],
          actions: [{ id: "shared" }, { id: "added" }, { id: "absent" }],
        }),
        true,
      );
      store({
        shared: action("Shared", { data: "return 2;", shortcut: "Ctrl+J" }),
        added: action("Added", { shortcut: "Ctrl+L" }),
        private: action("Private"),
      });
      const prepared = await preparePublication();
      assert.deepEqual(
        prepared.content.actions.map(({ id }) => id),
        ["shared", "added"],
      );
      // Shortcuts stay out of a snapshot.
      for (const { action: shared } of prepared.content.actions)
        assert.notProperty(shared, "shortcut");
      assert.deepEqual(prepared.preview.actions.missing, [{ id: "absent" }]);
      assert.notProperty(prepared.content.preferences, list);
      const published = await publishSnapshot(prepared);
      // Nor do they reach the file that members read.
      const [written] = Zotero.Items.get(
        (Zotero.Items.get(published.itemID!) as Zotero.Item).getAttachments(),
      );
      const file = (await IOUtils.readJSON(
        (await written.getFilePathAsync()) as string,
      )) as { files: { name: string; content: string }[] };
      const shared = JSON.parse(
        file.files.find((entry) => entry.name === "actions.json")!.content,
      ) as { id: string; action: object }[];
      assert.deepEqual(
        shared.map(({ id }) => id),
        ["shared", "added"],
      );
      for (const record of shared) assert.notProperty(record.action, "shortcut");

      await setOwner(67890);
      Zotero.Prefs.set(config.prefsPrefix + ".unconfirmedGroupID", 0, true);
      const own = action("Own");
      store({
        own,
        shared: action("Shared", { enabled: false, shortcut: "Ctrl+K" }),
      });
      assert.deepEqual((await previewRestoration())!.changes!.actions, {
        added: ["Added"],
        replaced: ["Shared"],
      });
      assert.equal(await restoreSnapshot(), "restored-restart");
      const read = (id: string) =>
        JSON.parse(String(Zotero.Prefs.get(`${list}.${id}`, true)));
      assert.deepEqual(JSON.parse(String(Zotero.Prefs.get(list, true))), [
        "own",
        "shared",
        "added",
      ]);
      assert.deepEqual(read("own"), own);
      assert.deepEqual(
        read("shared"),
        action("Shared", { data: "return 2;", shortcut: "Ctrl+K" }),
      );
      assert.deepEqual(read("added"), action("Added"));
      assert.deepEqual((await previewRestoration())!.changes!.actions, {
        added: [],
        replaced: [],
      });
    } finally {
      for (const id of names) Zotero.Prefs.clear(`${list}.${id}`, true);
      Zotero.Prefs.clear(list, true);
      Zotero.Prefs.set(policyKey, "", true);
      if (savedGroup === undefined) Zotero.Prefs.clear(groupKey, true);
      else Zotero.Prefs.set(groupKey, savedGroup as number, true);
      await group.eraseTx();
    }
  });
});
