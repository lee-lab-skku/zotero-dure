import { assert } from "chai";
import { config } from "../../package.json";
import type Addon from "../../src/addon";
import { git, text } from "../../src/modules/git";
import { snapshotExtra } from "../../src/modules/format";

/*
 * Better BibTeX data files on both delivery paths. The harness's disposable
 * data directory stands in for the administrator's and the member's; the
 * test switches the group role between publishing and restoring, as the
 * other snapshot tests do. Better BibTeX itself is not installed: the test
 * reads files the way it does, with Zotero.File.getContents.
 */

function plugin(): Addon {
  return (Zotero as unknown as Record<string, Addon>)[config.addonInstance];
}

async function waitFor(check: () => boolean, description: string) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await Zotero.Promise.delay(50);
  }
  throw new Error("Timed out: " + description);
}

function byID<T extends Element = HTMLElement>(win: Window, id: string) {
  return win.document.getElementById(config.addonRef + "-" + id) as T | null;
}

function setPref(key: string, value: string | number | boolean) {
  Zotero.Prefs.set(config.prefsPrefix + "." + key, value, true);
}

const USER_ID = 12345;
const BBT = "extensions.zotero.translators.better-bibtex";
const FORMULA = BBT + ".citekeyFormat";
const LAB_FORMULA =
  'auth.lower + shortyear + journal("full").acronym("lab-citekey-exceptions")';
const TABLE =
  "full,acronym\nJournal of Testing,JTest\nKorean Society of Testing,한국시험\n";
const POLICY = JSON.stringify({
  format: 1,
  preferences: [
    {
      branch: BBT,
      mode: "include",
      keys: [{ key: "citekeyFormat" }, { key: "citekeyFormatEditing" }],
    },
  ],
  addons: { mode: "include", ids: [] },
  styles: [],
  translators: [],
  betterBibtexFiles: [
    { name: "lab-citekey-exceptions.csv", reason: "Formula exceptions" },
  ],
});
const IDENTITY = [
  "-c",
  "user.name=Test",
  "-c",
  "user.email=test@example.invalid",
];

describe("Better BibTeX data files", function () {
  let group: Zotero.Group;
  let root: string;
  let remote: string;
  let work: string;
  let folder: string;
  let lab: string;
  let tag: string;

  const inWork = (...args: string[]) =>
    git([...IDENTITY, "-C", work, ...args]);
  const remoteText = async (...args: string[]) =>
    text(await git(["--git-dir=" + remote, ...args])).trim();

  async function setRole(role: "owner" | "member") {
    group.fromJSON(
      {
        owner: role === "owner" ? USER_ID : 11111,
        admins: [],
        members: role === "member" ? [USER_ID] : [],
        libraryEditing: "members",
        fileEditing: "members",
      },
      USER_ID,
    );
    await group.saveTx();
  }

  async function restoreError() {
    try {
      await plugin().api.restoreSnapshot();
    } catch (error) {
      return String(error);
    }
    return "";
  }

  interface Bundle {
    files: { name: string; sha256: string; content: string }[];
  }

  async function bundlePath(item: Zotero.Item) {
    const [attachment] = Zotero.Items.get(item.getAttachments());
    return (await attachment.getFilePathAsync()) as string;
  }

  async function groupBundle(item: Zotero.Item) {
    return (await IOUtils.readJSON(await bundlePath(item))) as Bundle;
  }

  async function digest(content: string) {
    const path = PathUtils.join(root, "digest.tmp");
    await IOUtils.writeUTF8(path, content);
    return IOUtils.computeHexDigest(path, "sha256");
  }

  /** The member's state before a restoration that must change nothing. */
  async function memberState() {
    return {
      formula: Zotero.Prefs.get(FORMULA, true),
      lab: await IOUtils.readUTF8(lab),
      own: await IOUtils.readUTF8(PathUtils.join(folder, "member-own.csv")),
    };
  }

  before(async function () {
    // Capturing waits for Zotero's first translator and style loading.
    this.timeout(90000);
    await Zotero.Translators.getAll();
    await Zotero.Styles.init();
    await plugin().data.operation;
    assert.match(
      Services.env.get("GIT_CONFIG_GLOBAL"),
      /\.scaffold[\\/]test[\\/]home[\\/]gitconfig$/,
    );
    root = await IOUtils.createUniqueDirectory(
      Zotero.getTempDirectory().path,
      "zotero-dure-bbt-test-",
    );
    remote = PathUtils.join(root, "remote.git");
    work = PathUtils.join(root, "work");
    await git(["init", "--bare", "--quiet", "--initial-branch=main", remote]);
    folder = PathUtils.join(Zotero.DataDirectory.dir, "better-bibtex");
    lab = PathUtils.join(folder, "lab-citekey-exceptions.csv");
    await IOUtils.makeDirectory(folder, { ignoreExisting: true });
    await IOUtils.writeUTF8(lab, TABLE);
    // Not selected by the policy, so never published.
    await IOUtils.writeUTF8(
      PathUtils.join(folder, "unselected.csv"),
      "full,acronym\nAdministrator only,AO\n",
    );

    await Zotero.Users.setCurrentUserID(USER_ID);
    group = new Zotero.Group({
      groupID: 98772,
      name: "Better BibTeX test lab",
      description: "Disposable integration fixture",
      version: 1,
    });
    await setRole("owner");
    setPref("groupID", group.id);
    setPref("policy", POLICY);
    setPref("publishToGroup", true);
    setPref("publishToGit", true);
    setPref("gitURL", remote);
    setPref("deliveryPath", "group");
    Zotero.Prefs.set(FORMULA, LAB_FORMULA, true);
    Zotero.Prefs.set(BBT + ".citekeyFormatEditing", LAB_FORMULA, true);
  });

  after(async function () {
    // The other suites share this Zotero session.
    plugin().data.restartNeeded = false;
    for (const key of [
      "policy",
      "publishToGroup",
      "publishToGit",
      "gitURL",
      "gitPending",
      "deliveryPath",
    ])
      Zotero.Prefs.clear(config.prefsPrefix + "." + key, true);
    Zotero.Prefs.clear(FORMULA, true);
    Zotero.Prefs.clear(BBT + ".citekeyFormatEditing", true);
    plugin().data.lastApplied = undefined;
    if (folder) await IOUtils.remove(folder, { recursive: true });
    if (root) await IOUtils.remove(root, { recursive: true });
  });

  it("offers the files of the administrator's folder in the policy editor", async function () {
    const win = Zotero.Utilities.Internal.openPreferences(
      plugin().data.prefsPane!,
    ) as Window;
    try {
      const options = () =>
        [
          ...(byID(win, "policy-better-bibtex-files")?.querySelectorAll(
            "menuitem",
          ) || []),
        ].map((item) => item.getAttribute("value"));
      await waitFor(
        () => options().includes("unselected.csv"),
        "folder listed in the editor",
      );
      const section = byID(win, "policy-better-bibtex-files")!;
      assert.include(section.textContent, "lab-citekey-exceptions.csv");
      // The policy shares the file without the add-on that reads it.
      assert.include(
        section.querySelector(".addon-not-shared")!.textContent,
        "Better BibTeX is not among the published add-ons",
      );
      assert.isNull(
        byID(win, "policy-actions")!.querySelector(".addon-not-shared"),
      );
      assert.equal(
        (
          section.querySelector(
            'li[data-id="lab-citekey-exceptions.csv"] input',
          ) as HTMLInputElement
        ).value,
        "Formula exceptions",
      );
      // The listed file is not offered again.
      assert.deepEqual(options(), ["unselected.csv"]);
      const buttons = byID(win, "policy-better-bibtex-files")!.querySelectorAll(
        "button",
      );
      [...buttons].find((button) => button.textContent === "Add")!.click();
      const stored = () =>
        JSON.parse(
          String(Zotero.Prefs.get(config.prefsPrefix + ".policy", true)),
        ).betterBibtexFiles as { name: string }[];
      assert.deepEqual(
        stored().map((entry) => entry.name),
        ["lab-citekey-exceptions.csv", "unselected.csv"],
      );
      const entry = byID(win, "policy-better-bibtex-files")!.querySelector(
        'li[data-id="unselected.csv"] button',
      ) as HTMLButtonElement;
      entry.click();
      assert.deepEqual(
        stored().map((item) => item.name),
        ["lab-citekey-exceptions.csv"],
      );
    } finally {
      win.close();
      await waitFor(
        () => plugin().data.prefsWindow !== win,
        "settings pane unloaded",
      );
      setPref("policy", POLICY);
    }
  });

  it("publishes only the selected files with the formula to both destinations", async function () {
    const prepared = await plugin().api.preparePublication();
    const files = prepared.preview.betterBibtexFiles;
    assert.deepEqual(
      files.published.map((entry) => [entry.name, entry.entry.reason]),
      [["lab-citekey-exceptions.csv", "Formula exceptions"]],
    );
    assert.deepEqual(files.unavailable, []);
    assert.deepEqual(files.missing, []);
    for (const comparison of prepared.destinations)
      assert.deepEqual(comparison.diff.betterBibtexFiles.added, [
        "lab-citekey-exceptions.csv",
      ]);
    const result = await plugin().api.publishSnapshot(prepared);
    assert.isTrue(result.git?.pushed);
    tag = result.git!.tag;

    const item = Zotero.Items.get(result.itemID!) as Zotero.Item;
    const bundle = await groupBundle(item);
    const names = bundle.files.map((file) => file.name);
    assert.deepEqual(names, [
      "addons.json",
      "lab-citekey-exceptions.csv",
      "preferences.json",
    ]);
    assert.equal(
      bundle.files.find((file) => file.name === "lab-citekey-exceptions.csv")!
        .content,
      TABLE,
    );
    // The repository carries the same files beside its manifest.
    assert.deepEqual(
      (await remoteText("ls-tree", "--name-only", "main:snapshot")).split("\n"),
      [...names, "manifest.json"].sort(),
    );
    assert.equal(
      await remoteText("show", "main:snapshot/lab-citekey-exceptions.csv"),
      TABLE.trim(),
    );

    // A preview reports a selected file that cannot be carried, and the
    // comparison with the newest snapshot shows the change.
    await IOUtils.write(lab, new Uint8Array([0x66, 0xff, 0x0a]));
    try {
      const invalid = await plugin().api.preparePublication();
      assert.deepEqual(
        invalid.preview.betterBibtexFiles.unavailable.map((entry) => [
          entry.name,
          entry.problem,
        ]),
        [["lab-citekey-exceptions.csv", "not UTF-8 text"]],
      );
      assert.include(
        invalid.warnings,
        "lab-citekey-exceptions.csv: not UTF-8 text",
      );
      assert.deepEqual(invalid.destinations[0].diff.betterBibtexFiles.removed, [
        "lab-citekey-exceptions.csv",
      ]);
    } finally {
      await IOUtils.writeUTF8(lab, TABLE);
    }
  });

  it("writes the tables before the formula and keeps the member's other files", async function () {
    await setRole("member");
    // The editor saved a policy here, so a member confirms the group first.
    assert.equal(await plugin().api.restoreSnapshot(), "unconfirmed");
    Zotero.Prefs.set(config.prefsPrefix + ".unconfirmedGroupID", 0, true);
    // The member's own state: an older table, another file, another formula.
    await IOUtils.writeUTF8(lab, "full,acronym\nJournal of Testing,Old\n");
    await IOUtils.remove(PathUtils.join(folder, "unselected.csv"));
    const own = PathUtils.join(folder, "member-own.csv");
    await IOUtils.writeUTF8(own, "full,acronym\nMine,M\n");
    Zotero.Prefs.set(FORMULA, "auth.lower + year", true);
    // Read the table the way Better BibTeX does when the formula changes.
    let seen: string | undefined;
    const observer = {
      observe() {
        seen = Zotero.File.getContents(lab) as string;
      },
    };
    Services.prefs.addObserver(FORMULA, observer);
    try {
      plugin().data.lastApplied = undefined;
      assert.equal(await plugin().api.restoreSnapshot(), "restored-restart");
    } finally {
      Services.prefs.removeObserver(FORMULA, observer);
    }
    assert.equal(seen, TABLE);
    assert.equal(Zotero.Prefs.get(FORMULA, true), LAB_FORMULA);
    assert.equal(await IOUtils.readUTF8(lab), TABLE);
    assert.equal(await IOUtils.readUTF8(own), "full,acronym\nMine,M\n");
    assert.isFalse(
      await IOUtils.exists(PathUtils.join(folder, "unselected.csv")),
    );
    assert.isFalse(await IOUtils.exists(lab + ".zotero-dure.tmp"));

    // Applied again, as by Check now, the table is in place but not yet read.
    assert.equal(await plugin().api.restoreSnapshot(), "unchanged");
    plugin().data.lastApplied = undefined;
    assert.equal(await plugin().api.restoreSnapshot(), "restored-restart");
    // After a restart, unchanged tables need no other one.
    plugin().data.restartNeeded = false;
    plugin().data.lastApplied = undefined;
    assert.equal(await plugin().api.restoreSnapshot(), "restored");

    // The status that a sync's restoration shows asks for the restart.
    await IOUtils.writeUTF8(lab, "full,acronym\nJournal of Testing,Old\n");
    plugin().data.lastApplied = undefined;
    plugin().data.status = "";
    await Zotero.Notifier.trigger(
      "finish" as _ZoteroTypes.Notifier.Event,
      "sync",
      [],
    );
    for (let i = 0; i < 200 && !plugin().data.status.startsWith("Snapshot"); i++)
      await Zotero.Promise.delay(50);
    await plugin().data.operation;
    assert.equal(
      plugin().data.status,
      "Snapshot restored. Restart Zotero to load updated Better BibTeX data files or Actions & Tags actions.",
    );
    assert.equal(await IOUtils.readUTF8(lab), TABLE);

    // A missing folder is created.
    await IOUtils.remove(folder, { recursive: true });
    plugin().data.lastApplied = undefined;
    assert.equal(await plugin().api.restoreSnapshot(), "restored-restart");
    assert.equal(await IOUtils.readUTF8(lab), TABLE);
    await IOUtils.writeUTF8(own, "full,acronym\nMine,M\n");
  });

  it("rejects a group snapshot with an invalid data file before changing anything", async function () {
    const [item] = await plugin().api.findSnapshots(group.libraryID);
    const path = await bundlePath(item);
    const original = {
      bundle: await IOUtils.readUTF8(path),
      extra: String(item.getField("extra")),
    };
    // Rewrites the bundle with matching digests, as any editor could.
    const rewrite = async (edit: (files: Bundle["files"]) => void) => {
      const bundle = JSON.parse(original.bundle) as Bundle;
      edit(bundle.files);
      for (const file of bundle.files) file.sha256 = await digest(file.content);
      await IOUtils.writeUTF8(path, JSON.stringify(bundle));
      item.setField(
        "extra",
        snapshotExtra(await IOUtils.computeHexDigest(path, "sha256")),
      );
      await item.saveTx();
    };
    const setTable = (content: string) => (files: Bundle["files"]) => {
      files.find((file) => file.name === "lab-citekey-exceptions.csv")!.content =
        content;
    };
    Zotero.Prefs.set(FORMULA, "member's own", true);
    await IOUtils.writeUTF8(lab, "full,acronym\nMember,Table\n");
    const before = await memberState();
    try {
      // Larger than the limit.
      await rewrite(setTable("A".repeat(1024 * 1024 + 1)));
      plugin().data.lastApplied = undefined;
      assert.match(
        await restoreError(),
        /Invalid Better BibTeX data file lab-citekey-exceptions\.csv: larger than 1 MiB/,
      );
      assert.deepEqual(await memberState(), before);

      // Not text.
      await rewrite(setTable("full\u0000acronym\n"));
      assert.match(await restoreError(), /not text/);
      assert.deepEqual(await memberState(), before);

      // A data file name outside the rules.
      await rewrite((files) =>
        files.push({ name: "../outside.csv", sha256: "", content: "full\n" }),
      );
      assert.match(
        await restoreError(),
        /Invalid or duplicate snapshot filename/,
      );
      assert.deepEqual(await memberState(), before);
    } finally {
      await IOUtils.writeUTF8(path, original.bundle);
      item.setField("extra", original.extra);
      await item.saveTx();
    }
    plugin().data.lastApplied = undefined;
    assert.equal(await plugin().api.restoreSnapshot(), "restored-restart");
    assert.equal(await IOUtils.readUTF8(lab), TABLE);
    assert.equal(Zotero.Prefs.get(FORMULA, true), LAB_FORMULA);
  });

  it("restores the tables from a release and rejects an invalid one", async function () {
    setPref("deliveryPath", "git");
    Zotero.Prefs.set(FORMULA, "member's own", true);
    await IOUtils.writeUTF8(lab, "full,acronym\nMember,Table\n");
    plugin().data.lastApplied = undefined;
    assert.equal(await plugin().api.restoreSnapshot(), "restored-restart");
    assert.equal(plugin().data.git.tag, tag);
    assert.equal(await IOUtils.readUTF8(lab), TABLE);
    assert.equal(Zotero.Prefs.get(FORMULA, true), LAB_FORMULA);

    // A higher release whose table has a name outside the rules.
    await git(["clone", "--quiet", remote, work]);
    await IOUtils.writeUTF8(
      PathUtils.join(work, "snapshot", "with space.csv"),
      "full,acronym\n",
    );
    const manifestPath = PathUtils.join(work, "snapshot", "manifest.json");
    const manifest = (await IOUtils.readJSON(manifestPath)) as {
      files: { name: string; sha256: string }[];
    };
    manifest.files.push({
      name: "with space.csv",
      sha256: await IOUtils.computeHexDigest(
        PathUtils.join(work, "snapshot", "with space.csv"),
        "sha256",
      ),
    });
    await IOUtils.writeJSON(manifestPath, manifest);
    await inWork("add", "--all");
    await inWork("commit", "--quiet", "-m", "Invalid table name");
    await inWork("tag", "-a", "-m", "2099.1.0", "2099.1.0");
    await inWork("push", "--quiet", "origin", "refs/tags/2099.1.0");
    Zotero.Prefs.set(FORMULA, "member's own", true);
    await IOUtils.writeUTF8(lab, "full,acronym\nMember,Table\n");
    const before = await memberState();
    plugin().data.lastApplied = undefined;
    assert.match(await restoreError(), /Invalid or duplicate snapshot filename/);
    assert.deepEqual(await memberState(), before);
  });
});
