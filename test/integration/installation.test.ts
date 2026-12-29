import { assert } from "chai";
import { config } from "../../package.json";
import type Addon from "../../src/addon";
import {
  applyAddon,
  findNewestDownload,
  getAddonManager,
  installAddon,
  servesInstalledPackage,
} from "../../src/modules/addons";

const ID = "zotero-dure-integration-fixture@example.invalid";

/** Builds a plugin package that both supported Zotero versions can install. */
async function buildFixture(directory: string, version: string) {
  const source = PathUtils.join(directory, version);
  await IOUtils.makeDirectory(source);
  await IOUtils.writeJSON(PathUtils.join(source, "manifest.json"), {
    manifest_version: 2,
    name: "Disposable installation fixture",
    version,
    applications: {
      zotero: {
        id: ID,
        update_url: "https://example.invalid/update.json",
        strict_min_version: "9.0",
        strict_max_version: "10.0.*",
      },
    },
  });
  await IOUtils.writeUTF8(
    PathUtils.join(source, "bootstrap.js"),
    "function install() {} function startup() {} function shutdown() {} function uninstall() {} function onMainWindowLoad() {} function onMainWindowUnload() {}",
  );
  const path = PathUtils.join(directory, `fixture-${version}.xpi`);
  const writer = Cc["@mozilla.org/zipwriter;1"].createInstance(
    Ci.nsIZipWriter,
  );
  writer.open(Zotero.File.pathToFile(path), 4 | 8 | 32);
  try {
    for (const name of ["manifest.json", "bootstrap.js"])
      writer.addEntryFile(
        name,
        0,
        Zotero.File.pathToFile(PathUtils.join(source, name)),
        false,
      );
  } finally {
    writer.close();
  }
  return path;
}

describe("native add-on installation", function () {
  const manager = getAddonManager();
  let directory: string;
  let downloads: string[];
  // Use the real native installer with local packages, so these tests need no
  // external server, signing credential, or certificate exception.
  const localManager = {
    getAddonByID: (id: string) => manager.getAddonByID(id),
    getInstallForURL: async (spec: string) => {
      downloads.push(spec);
      const install = await manager.getInstallForFile(
        Zotero.File.pathToFile(
          PathUtils.join(directory, spec.slice(spec.lastIndexOf("/") + 1)),
        ),
      );
      if (!install) throw new Error("Fixture could not be opened");
      return install;
    },
  };
  const spec = (version: string) =>
    `https://example.invalid/fixture-${version}.xpi`;
  const uninstall = async () => {
    await (await manager.getAddonByID(ID))?.uninstall();
  };

  before(async function () {
    directory = await IOUtils.createUniqueDirectory(
      Zotero.getTempDirectory().path,
      "zotero-dure-xpi-test-",
    );
    for (const version of ["1.0", "2.0"])
      await buildFixture(directory, version);
  });

  beforeEach(function () {
    downloads = [];
  });

  afterEach(uninstall);

  after(async function () {
    await IOUtils.remove(directory, { recursive: true });
  });

  it("installs the verified package, skips a matching version, and rejects a mismatch", async function () {
    const record = { id: ID, version: "2.0", spec: spec("2.0") };
    await installAddon(record, () => true, localManager);
    assert.equal((await manager.getAddonByID(ID))?.version, "2.0");
    await installAddon(record, () => true, localManager);
    assert.lengthOf(downloads, 1);
    await uninstall();
    let error = "";
    try {
      await installAddon(
        { ...record, id: "wrong@example.invalid" },
        () => true,
        localManager,
      );
    } catch (failure) {
      error = String(failure);
    }
    assert.include(error, "identity");
    assert.isNull(await manager.getAddonByID(ID));
  });

  it("pins, downgrades, and releases an add-on with its automatic update setting", async function () {
    const state = async () => {
      const addon = await manager.getAddonByID(ID);
      return [addon?.version, addon?.applyBackgroundUpdates];
    };
    const following = {
      id: ID,
      autoUpdate: "on" as const,
      updateURL: "https://example.invalid/update.json",
    };
    const newest = async () => ({ id: ID, version: "2.0", spec: spec("2.0") });
    await applyAddon(following, () => true, localManager, newest);
    assert.deepEqual(await state(), ["2.0", manager.AUTOUPDATE_ENABLE]);
    await applyAddon(
      { id: ID, autoUpdate: "off", version: "1.0", spec: spec("1.0") },
      () => true,
      localManager,
    );
    assert.deepEqual(await state(), ["1.0", manager.AUTOUPDATE_DISABLE]);
    // A following record keeps the installed version, although it is older.
    await applyAddon(
      { ...following, autoUpdate: "default" },
      () => true,
      localManager,
      newest,
    );
    assert.deepEqual(await state(), ["1.0", manager.AUTOUPDATE_DEFAULT]);
    assert.deepEqual(downloads, [spec("2.0"), spec("1.0")]);
  });

  it("chooses the newest compatible HTTPS download with Zotero's update checker", async function () {
    const manifest = (updates: object[]) =>
      "data:application/json," +
      encodeURIComponent(JSON.stringify({ addons: { [ID]: { updates } } }));
    const update = (version: string, limits = {}) => ({
      version,
      update_link: spec(version),
      applications: { zotero: { strict_min_version: "9.0", ...limits } },
    });
    const found = await findNewestDownload(
      ID,
      manifest([
        update("1.9"),
        update("1.10"),
        update("3.0", { strict_min_version: "999.0" }),
      ]),
    );
    assert.deepEqual(found, { id: ID, version: "1.10", spec: spec("1.10") });
    let error = "";
    try {
      await findNewestDownload(
        ID,
        manifest([update("3.0", { strict_min_version: "999.0" })]),
      );
    } catch (failure) {
      error = String(failure);
    }
    assert.include(error, "no compatible version");
  });

  it("accepts an earlier download only when it serves the installed package", async function () {
    await installAddon(
      { id: ID, version: "1.0", spec: spec("1.0") },
      () => true,
      localManager,
    );
    const installed = await manager.getAddonByID(ID);
    const request = Zotero.HTTP.request;
    Zotero.HTTP.request = (async (_method: string, url: string) => ({
      response: (
        await IOUtils.read(
          PathUtils.join(directory, url.slice(url.lastIndexOf("/") + 1)),
        )
      ).buffer,
    })) as unknown as typeof Zotero.HTTP.request;
    try {
      assert.isTrue(await servesInstalledPackage(spec("1.0"), installed));
      assert.isFalse(await servesInstalledPackage(spec("2.0"), installed));
    } finally {
      Zotero.HTTP.request = request;
    }
  });

  it("blocks publishing for an exact version without a download and omits others", async function () {
    const plugin = (Zotero as unknown as Record<string, Addon>)[
      config.addonInstance
    ];
    const groupKey = config.prefsPrefix + ".groupID";
    const policyKey = config.prefsPrefix + ".policy";
    const saved = [groupKey, policyKey].map(
      (key) => [key, Zotero.Prefs.get(key, true)] as const,
    );
    const group = new Zotero.Group({
      groupID: 98790,
      name: "Add-on publication lab",
      description: "Fixture",
      version: 1,
    });
    await Zotero.Users.setCurrentUserID(12345);
    group.fromJSON(
      {
        owner: 12345,
        admins: [],
        members: [],
        libraryEditing: "members",
        fileEditing: "members",
      },
      12345,
    );
    await group.saveTx();
    await installAddon(
      { id: ID, version: "1.0", spec: spec("1.0") },
      () => true,
      localManager,
    );
    const installed = (await manager.getAddonByID(ID))!;
    try {
      Zotero.Prefs.set(groupKey, group.id, true);
      Zotero.Prefs.set(
        policyKey,
        JSON.stringify({
          format: 1,
          preferences: [],
          addons: { mode: "include", ids: [{ id: ID }] },
          styles: [],
          translators: [],
        }),
        true,
      );
      await plugin.data.operation;
      installed.applyBackgroundUpdates = manager.AUTOUPDATE_DISABLE;
      const blocked = await plugin.api.preparePublication();
      assert.lengthOf(blocked.blocked, 1);
      assert.include(blocked.blocked[0], "version 1.0");
      let error = "";
      try {
        await plugin.api.publishSnapshot(blocked);
      } catch (failure) {
        error = String(failure);
      }
      assert.include(error, "version 1.0");
      assert.isEmpty(await plugin.api.findSnapshots(group.libraryID));

      installed.applyBackgroundUpdates = manager.AUTOUPDATE_DEFAULT;
      const omitted = await plugin.api.preparePublication();
      assert.isEmpty(omitted.blocked);
      assert.lengthOf(omitted.warnings, 1);
      assert.isEmpty(omitted.content.addons);
    } finally {
      for (const [key, value] of saved)
        if (value === undefined) Zotero.Prefs.clear(key, true);
        else Zotero.Prefs.set(key, value as string | number, true);
      await group.eraseTx();
    }
  });
});
