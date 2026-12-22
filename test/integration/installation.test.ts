import { assert } from "chai";
import { getAddonManager, installAddon } from "../../src/modules/addons";

describe("native add-on installation", function () {
  it("installs the verified package, skips a matching version, and rejects a mismatch", async function () {
    const manager = getAddonManager();
    const id = "zotero-dure-integration-fixture@example.invalid";
    const directory = await IOUtils.createUniqueDirectory(
      Zotero.getTempDirectory().path,
      "zotero-dure-xpi-test-",
    );
    try {
      await IOUtils.writeJSON(PathUtils.join(directory, "manifest.json"), {
        manifest_version: 2,
        name: "Disposable installation fixture",
        version: "2.0",
        applications: {
          zotero: {
            id,
            update_url: "https://example.invalid/update.json",
            strict_min_version: "9.0",
            strict_max_version: "10.0.*",
          },
        },
      });
      await IOUtils.writeUTF8(
        PathUtils.join(directory, "bootstrap.js"),
        "function install() {} function startup() {} function shutdown() {} function uninstall() {} function onMainWindowLoad() {} function onMainWindowUnload() {}",
      );
      const path = PathUtils.join(directory, "fixture.xpi");
      const writer = Cc["@mozilla.org/zipwriter;1"].createInstance(
        Ci.nsIZipWriter,
      );
      writer.open(Zotero.File.pathToFile(path), 4 | 8 | 32);
      try {
        for (const name of ["manifest.json", "bootstrap.js"]) {
          writer.addEntryFile(
            name,
            0,
            Zotero.File.pathToFile(PathUtils.join(directory, name)),
            false,
          );
        }
      } finally {
        writer.close();
      }
      let downloads = 0;
      // Use the real native installer with a local XPI, so this test needs no
      // external server, signing credential, or certificate exception.
      const localManager = {
        getAddonByID: (id: string) => manager.getAddonByID(id),
        getInstallForURL: async () => {
          downloads++;
          const install = await manager.getInstallForFile(
            Zotero.File.pathToFile(path),
          );
          if (!install) throw new Error("Fixture could not be opened");
          return install;
        },
      };
      const record = {
        id,
        version: "2.0",
        spec: "https://example.invalid/fixture.xpi",
      };
      await installAddon(record, () => true, localManager);
      assert.equal((await manager.getAddonByID(id))?.version, "2.0");
      await installAddon(record, () => true, localManager);
      assert.equal(downloads, 1);
      await (await manager.getAddonByID(id))!.uninstall();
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
      assert.isNull(await manager.getAddonByID(id));
    } finally {
      const remaining = await manager.getAddonByID(id);
      if (remaining) await remaining.uninstall();
      await IOUtils.remove(directory, { recursive: true });
    }
  });
});
