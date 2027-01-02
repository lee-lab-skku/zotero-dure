import { assert } from "chai";
import { config } from "../../package.json";
import type Addon from "../../src/addon";
import { detect, git, text } from "../../src/modules/git";
import { nextTag } from "../../src/modules/calver";

/*
 * The Git delivery path against local bare repositories. The harness gives
 * Zotero a disposable home and global Git configuration, so neither the
 * plugin nor these tests reach the developer's credential helpers, and no
 * test contacts a network service.
 */

function plugin(): Addon {
  return (Zotero as unknown as Record<string, Addon>)[config.addonInstance];
}

function setPref(key: string, value: string | number | boolean) {
  Zotero.Prefs.set(config.prefsPrefix + "." + key, value, true);
}

function getPref(key: string) {
  return Zotero.Prefs.get(config.prefsPrefix + "." + key, true);
}

async function waitFor(check: () => boolean, description: string) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await Zotero.Promise.delay(50);
  }
  throw new Error("Timed out: " + description);
}

/** Text without the isolation marks that Fluent may put around arguments. */
function plain(value: string | null | undefined) {
  return (value || "").replace(/[\u2068\u2069]/g, "");
}

function byID<T extends Element = HTMLElement>(win: Window, id: string) {
  return win.document.getElementById(config.addonRef + "-" + id) as T | null;
}

async function openSettings() {
  const win = Zotero.Utilities.Internal.openPreferences(
    plugin().data.prefsPane!,
  ) as Window;
  await waitFor(
    () => plugin().data.prefsWindow === win && !!byID(win, "delivery"),
    "settings pane loaded",
  );
  return win;
}

async function closeSettings(win: Window) {
  win.close();
  await waitFor(
    () => plugin().data.prefsWindow !== win,
    "settings pane unloaded",
  );
}

const USER_ID = 12345;
const PREF = "extensions.zotero.automaticSnapshots";
const POLICY = JSON.stringify({
  format: 1,
  preferences: [
    {
      branch: "extensions.zotero",
      mode: "include",
      keys: [{ key: "automaticSnapshots" }],
    },
  ],
  addons: { mode: "include", ids: [] },
  styles: [],
  translators: [],
});
const VERSIONS = { min: "1.0", max: "2.*" };
const IDENTITY = [
  "-c",
  "user.name=Test",
  "-c",
  "user.email=test@example.invalid",
];

describe("Git delivery path", function () {
  let group: Zotero.Group;
  let root: string;
  let remote: string;
  let work: string;
  let latest: string;

  const inRemote = (...args: string[]) =>
    git(["--git-dir=" + remote, ...args]);
  const inWork = (...args: string[]) =>
    git([...IDENTITY, "-C", work, ...args]);
  const remoteText = async (...args: string[]) =>
    text(await inRemote(...args)).trim();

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

  async function publish() {
    const prepared = await plugin().api.preparePublication();
    return plugin().api.publishSnapshot(prepared);
  }

  /**
   * Commits the work clone's snapshot directory as it is after `edit` and
   * tags that commit with each of `tags`, pushing only the tags.
   */
  async function tagCommit(
    tags: string[],
    edit: (directory: string) => Promise<void>,
  ) {
    await inWork("fetch", "--quiet", "origin");
    await inWork("checkout", "--quiet", "--detach", "origin/main");
    await edit(PathUtils.join(work, "snapshot"));
    await inWork("add", "--all");
    await inWork("commit", "--quiet", "-m", "Test release");
    for (const tag of tags) await inWork("tag", "-a", "-m", tag, tag);
    await inWork(
      "push",
      "--quiet",
      "origin",
      ...tags.map((tag) => "refs/tags/" + tag),
    );
  }

  async function writePreferences(directory: string, value: boolean) {
    await IOUtils.writeJSON(PathUtils.join(directory, "preferences.json"), {
      [PREF]: value,
    });
  }

  async function updateManifest(directory: string) {
    const path = PathUtils.join(directory, "manifest.json");
    const manifest = (await IOUtils.readJSON(path)) as {
      files: { name: string; sha256: string }[];
    };
    for (const file of manifest.files)
      file.sha256 = await IOUtils.computeHexDigest(
        PathUtils.join(directory, file.name),
        "sha256",
      );
    await IOUtils.writeJSON(path, manifest);
  }

  before(async function () {
    // Capturing waits for Zotero's first translator and style loading, which
    // can take most of the default test timeout on a fresh profile.
    this.timeout(90000);
    await Zotero.Translators.getAll();
    await Zotero.Styles.init();
    await plugin().data.operation;
    const globalConfig = Services.env.get("GIT_CONFIG_GLOBAL");
    // Refuse to run where Git could read a developer's configuration.
    assert.match(globalConfig, /\.scaffold[\\/]test[\\/]home[\\/]gitconfig$/);
    assert.equal(Services.env.get("GIT_CONFIG_NOSYSTEM"), "1");
    root = await IOUtils.createUniqueDirectory(
      Zotero.getTempDirectory().path,
      "zotero-dure-git-test-",
    );
    remote = PathUtils.join(root, "remote.git");
    work = PathUtils.join(root, "work");
    await git(["init", "--bare", "--quiet", "--initial-branch=main", remote]);

    await Zotero.Users.setCurrentUserID(USER_ID);
    group = new Zotero.Group({
      groupID: 98771,
      name: "Git test lab",
      description: "Disposable integration fixture",
      version: 1,
    });
    await setRole("owner");
    setPref("groupID", group.id);
    setPref("policy", POLICY);
    setPref("publishToGroup", false);
    setPref("publishToGit", true);
    setPref("gitURL", remote);
    setPref("deliveryPath", "group");
  });

  after(async function () {
    for (const key of [
      "policy",
      "publishToGroup",
      "publishToGit",
      "gitURL",
      "gitUsername",
      "gitExecutable",
      "gitPending",
      "deliveryPath",
    ])
      Zotero.Prefs.clear(config.prefsPrefix + "." + key, true);
    plugin().data.lastApplied = undefined;
    if (root) await IOUtils.remove(root, { recursive: true });
  });

  it("publishes releases as annotated CalVer tags on the default branch", async function () {
    Zotero.Prefs.set(PREF, false, true);
    const prepared = await plugin().api.preparePublication();
    assert.deepEqual(
      prepared.destinations.map((entry) => entry.destination),
      ["git"],
    );
    assert.isUndefined(prepared.destinations[0].previous);
    const first = await plugin().api.publishSnapshot(prepared);
    const tag0 = nextTag([], new Date());
    assert.isUndefined(first.itemID);
    assert.equal(first.git?.tag, tag0);
    assert.isTrue(first.git?.pushed);
    assert.equal(await remoteText("cat-file", "-t", "refs/tags/" + tag0), "tag");
    assert.equal(
      await remoteText("rev-parse", "refs/tags/" + tag0 + "^{commit}"),
      await remoteText("rev-parse", "refs/heads/main"),
    );
    assert.deepEqual(
      (await remoteText("ls-tree", "--name-only", "main:snapshot")).split("\n"),
      ["addons.json", "manifest.json", "preferences.json"],
    );
    assert.deepEqual(
      JSON.parse(await remoteText("show", "main:snapshot/preferences.json")),
      { [PREF]: false },
    );

    // Paths outside snapshot/ belong to the repository's maintainers.
    await git(["clone", "--quiet", remote, work]);
    await IOUtils.writeUTF8(PathUtils.join(work, "README.md"), "Lab values\n");
    await inWork("add", "README.md");
    await inWork("commit", "--quiet", "-m", "Add README");
    await inWork("push", "--quiet", "origin", "HEAD:main");
    const head = await remoteText("rev-parse", "refs/heads/main");

    const again = await plugin().api.preparePublication();
    assert.equal(again.destinations[0].previousTag, tag0);
    assert.isTrue(
      Object.values(again.destinations[0].diff).every((part) =>
        Object.values(part).every((list) => !(list as unknown[]).length),
      ),
    );
    const second = await plugin().api.publishSnapshot(again);
    const tag1 = nextTag([tag0], new Date());
    assert.equal(second.git?.tag, tag1);
    assert.equal(
      await remoteText("rev-parse", "refs/tags/" + tag1 + "^{commit}^"),
      head,
    );
    assert.equal(await remoteText("show", "main:README.md"), "Lab values");
    latest = tag1;
  });

  it("keeps a release whose push failed and pushes it on retry or with the next publication", async function () {
    const flag = PathUtils.join(root, "reject");
    const hook = PathUtils.join(remote, "hooks", "pre-receive");
    await IOUtils.writeUTF8(
      hook,
      `#!/bin/sh\nif test -e '${flag}'; then echo 'rejected by test' >&2; exit 1; fi\nexit 0\n`,
    );
    await IOUtils.setPermissions(hook, 0o755);
    await IOUtils.writeUTF8(flag, "");
    const failed = await publish();
    const tag2 = nextTag([latest], new Date());
    assert.equal(failed.git?.tag, tag2);
    assert.isFalse(failed.git?.pushed);
    assert.equal(failed.git?.error?.failure, "rejected");
    assert.equal(JSON.parse(String(getPref("gitPending"))).tag, tag2);
    assert.equal(
      await remoteText("for-each-ref", "refs/tags/" + tag2),
      "",
      "the rejected tag is not in the repository",
    );
    // The next preview compares with the pending release.
    const pendingPreview = await plugin().api.preparePublication();
    assert.equal(pendingPreview.destinations[0].previousTag, tag2);
    assert.isTrue(pendingPreview.destinations[0].previousPending);

    // The settings pane offers the retry.
    const win = await openSettings();
    try {
      await waitFor(() => !!byID(win, "git-pending"), "pending release shown");
      assert.include(plain(byID(win, "git-pending")!.textContent), tag2);
      await IOUtils.remove(flag);
      byID(win, "git-retry-push")!.click();
      await waitFor(
        () =>
          plain(plugin().data.publication.message).includes(tag2 + " pushed"),
        "retried push",
      );
      await waitFor(() => !byID(win, "git-pending"), "pending release cleared");
    } finally {
      await closeSettings(win);
    }
    assert.equal(getPref("gitPending"), "");
    assert.equal(await remoteText("cat-file", "-t", "refs/tags/" + tag2), "tag");

    // A pending release is pushed before the next publication.
    await IOUtils.writeUTF8(flag, "");
    const tag3 = (await publish()).git!.tag;
    await IOUtils.remove(flag);
    const next = await publish();
    const tag4 = nextTag([tag3], new Date());
    assert.equal(next.git?.tag, tag4);
    assert.isTrue(next.git?.pushed);
    assert.equal(
      await remoteText("rev-parse", "refs/tags/" + tag4 + "^{commit}^"),
      await remoteText("rev-parse", "refs/tags/" + tag3 + "^{commit}"),
    );
    assert.equal(getPref("gitPending"), "");
    latest = tag4;
  });

  it("carries the policy's Zotero versions in the manifest and restores nothing outside them", async function () {
    setPref(
      "policy",
      JSON.stringify({ ...JSON.parse(POLICY), zoteroVersions: VERSIONS }),
    );
    const shown = plugin().data.versionWarningShown;
    try {
      const prepared = await plugin().api.preparePublication();
      assert.deepEqual(prepared.destinations[0].diff.zoteroVersions, {
        before: undefined,
        after: VERSIONS,
      });
      latest = (await plugin().api.publishSnapshot(prepared)).git!.tag;
      assert.deepEqual(
        JSON.parse(await remoteText("show", "main:snapshot/manifest.json"))
          .zoteroVersions,
        VERSIONS,
      );
      // The published release now has them, so nothing is left to publish.
      const again = await plugin().api.preparePublication();
      assert.isUndefined(again.destinations[0].diff.zoteroVersions);

      await setRole("member");
      setPref("deliveryPath", "git");
      Zotero.Prefs.set(PREF, true, true);
      plugin().data.lastApplied = undefined;
      assert.equal(await plugin().api.restoreSnapshot(), "outside-versions");
      assert.isTrue(Zotero.Prefs.get(PREF, true));
      // The warning rests on the release that was read, so the status names it.
      await Zotero.Notifier.trigger(
        "finish" as _ZoteroTypes.Notifier.Event,
        "sync",
        [],
      );
      await waitFor(
        () => plain(plugin().data.status).includes("This computer runs Zotero"),
        "warning",
      );
      await plugin().data.operation;
      assert.include(plain(plugin().data.status), "Release " + latest);
    } finally {
      plugin().data.versionWarningShown = shown;
      await setRole("owner");
      setPref("deliveryPath", "group");
      setPref("policy", POLICY);
      Zotero.Prefs.set(PREF, false, true);
    }
    // Without the versions, the next release applies again.
    latest = (await publish()).git!.tag;
  });

  it("restores the highest release for members and ignores other tags", async function () {
    await setRole("member");
    setPref("deliveryPath", "git");
    Zotero.Prefs.set(PREF, true, true);
    plugin().data.lastApplied = undefined;
    // Tags that are not release tags carry other content and must not win.
    await tagCommit(["2099.01.0", "v2099.1.0", "2099.1.0-rc"], async (dir) => {
      await writePreferences(dir, true);
      await updateManifest(dir);
    });
    assert.equal(await plugin().api.restoreSnapshot(), "restored");
    assert.isFalse(Zotero.Prefs.get(PREF, true));
    assert.equal(plugin().data.git.tag, latest);
    assert.equal(await plugin().api.restoreSnapshot(), "unchanged");
  });

  it("rejects a release that fails validation without changing anything", async function () {
    Zotero.Prefs.set(PREF, true, true);
    plugin().data.lastApplied = undefined;
    const reject = async (tag: string, expected: RegExp) => {
      let message = "";
      try {
        await plugin().api.restoreSnapshot();
      } catch (error) {
        message = String(error);
      }
      assert.match(message, expected);
      assert.isTrue(Zotero.Prefs.get(PREF, true));
      await inRemote("tag", "-d", tag);
    };
    // A changed file that the manifest does not describe.
    await tagCommit(["2099.1.0"], (dir) => writePreferences(dir, true));
    await reject("2099.1.0", /checksum mismatch/);
    // A release without the snapshot directory.
    await tagCommit(["2099.2.0"], (dir) =>
      IOUtils.remove(dir, { recursive: true }),
    );
    await reject("2099.2.0", /no snapshot directory/);
    // Once the bad tags are gone, the highest valid release applies again.
    assert.equal(await plugin().api.restoreSnapshot(), "restored");
    assert.equal(plugin().data.git.tag, latest);
    assert.isFalse(Zotero.Prefs.get(PREF, true));
  });

  it("keeps the member's path choice and shows the group caution only for the group path", async function () {
    let win = await openSettings();
    try {
      let menu = byID<XULElement & { value: string }>(win, "delivery-path")!;
      assert.equal(menu.value, "git");
      assert.isNull(byID(win, "group-caution"));
      menu.value = "group";
      menu.dispatchEvent(new Event("command", { bubbles: true }));
      assert.equal(getPref("deliveryPath"), "group");
      await waitFor(() => !!byID(win, "group-caution"), "caution shown");
      assert.include(byID(win, "group-caution")!.textContent, "Added By");
      await closeSettings(win);
      win = await openSettings();
      menu = byID<XULElement & { value: string }>(win, "delivery-path")!;
      assert.equal(menu.value, "group");
      Zotero.Prefs.set(PREF, true, true);
      menu.value = "git";
      menu.dispatchEvent(new Event("command", { bubbles: true }));
      assert.equal(getPref("deliveryPath"), "git");
      await waitFor(
        () => plain(plugin().data.status).includes("Release " + latest),
        "restored from the repository after the change",
      );
      assert.isFalse(Zotero.Prefs.get(PREF, true));
    } finally {
      await closeSettings(win);
    }
  });

  it("detects accounts through credential helpers without prompting", async function () {
    const bin = PathUtils.join(root, "bin");
    await IOUtils.makeDirectory(bin);
    const helper = PathUtils.join(bin, "git-credential-manager");
    // A stand-in for Git Credential Manager that holds two accounts and, like
    // GCM without interaction, answers nothing when no account is named.
    await IOUtils.writeUTF8(
      helper,
      [
        "#!/bin/sh",
        'if test "$1" = github && test "$2" = list; then printf "alice\\nbob\\n"; exit 0; fi',
        'test "$1" = get || exit 0',
        'while read line; do test -z "$line" && break; case "$line" in username=*) user="${line#username=}";; esac; done',
        'case "$user" in alice|bob) echo "username=$user"; echo "password=fake-$user";; esac',
        "exit 0",
        "",
      ].join("\n"),
    );
    await IOUtils.setPermissions(helper, 0o755);
    const globalConfig = Services.env.get("GIT_CONFIG_GLOBAL");
    const path = Services.env.get("PATH");
    await IOUtils.writeUTF8(globalConfig, `[credential]\n\thelper = ${helper}\n`);
    Services.env.set("PATH", bin + ":" + path);
    // Nothing listens on this port, so the access check fails locally.
    setPref("gitURL", "https://127.0.0.1:9/lab/values.git");
    let win: Window | undefined;
    try {
      setPref("gitUsername", "");
      let detection = await detect();
      assert.match(detection.git!.version, /^\d+\.\d+/);
      assert.deepEqual(detection.helpers, [helper]);
      assert.deepEqual(detection.accounts, [
        { name: "alice", stored: true },
        { name: "bob", stored: true },
      ]);
      assert.isFalse(detection.credential);
      assert.deepEqual(
        detection.access && !detection.access.ok && detection.access.failure,
        "network",
      );
      setPref("gitUsername", "alice");
      detection = await detect();
      assert.deepEqual(detection.credential, { account: "alice" });
      setPref("gitUsername", "carol");
      detection = await detect();
      assert.isFalse(detection.credential);
      assert.deepInclude(detection.accounts, { name: "carol", stored: false });

      win = await openSettings();
      await waitFor(
        () =>
          plain(byID(win!, "git-detection")?.textContent).includes(
            "carol (not signed in)",
          ),
        "detection shown",
      );
      const account = byID<XULElement & { value: string }>(win, "git-account")!;
      account.value = "bob";
      account.dispatchEvent(new Event("command", { bubbles: true }));
      assert.equal(getPref("gitUsername"), "bob");
      await waitFor(
        () =>
          plain(byID(win!, "git-detection")?.textContent).includes(
            "A stored sign-in was found for bob",
          ),
        "detection repeated for the chosen account",
      );
    } finally {
      if (win) await closeSettings(win);
      Services.env.set("PATH", path);
      await IOUtils.writeUTF8(globalConfig, "");
      setPref("gitUsername", "");
      setPref("gitURL", remote);
    }
  });

  it("reports a missing Git executable", async function () {
    setPref("gitExecutable", PathUtils.join(root, "missing", "git"));
    try {
      plugin().data.lastApplied = undefined;
      await Zotero.Notifier.trigger(
        "finish" as _ZoteroTypes.Notifier.Event,
        "sync",
        [],
      );
      await waitFor(
        () => plugin().data.status.includes("does not work"),
        "missing Git reported",
      );
    } finally {
      setPref("gitExecutable", "");
    }
    await plugin().data.operation;
    plugin().data.lastApplied = undefined;
    assert.equal(await plugin().api.restoreSnapshot(), "restored");
  });
});
