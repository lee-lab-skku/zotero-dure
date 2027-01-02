import { assert } from "chai";
import { config } from "../../package.json";
import type Addon from "../../src/addon";
import { getAddonManager } from "../../src/modules/addons";
import {
  BUNDLE_NAME,
  SNAPSHOT_TITLE,
  parseExtra,
  snapshotExtra,
} from "../../src/modules/format";

function plugin(): Addon {
  return (Zotero as unknown as Record<string, Addon>)[config.addonInstance];
}

type GroupMenu = XULElement & { value: string; open: boolean };

async function waitFor(check: () => boolean, description: string) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await Zotero.Promise.delay(50);
  }
  throw new Error("Timed out: " + description);
}

async function openSettings() {
  const win = Zotero.Utilities.Internal.openPreferences(
    plugin().data.prefsPane!,
  ) as Window;
  await waitFor(
    () =>
      plugin().data.prefsWindow === win &&
      !!win.document.getElementById(config.addonRef + "-group"),
    "settings pane loaded",
  );
  return win;
}

function selectGroup(win: Window, id: number) {
  const menu = win.document.getElementById(
    config.addonRef + "-group",
  ) as GroupMenu;
  menu.value = String(id);
  menu.dispatchEvent(new Event("command", { bubbles: true }));
  return menu;
}

/**
 * Presses or releases the primary mouse button at a point in a window,
 * through the platform's input handling instead of a dispatched DOM event.
 * Zotero 11's platform replaced `nsIDOMWindowUtils.sendMouseEvent` with
 * `Window.synthesizeMouseEvent`, and each runtime has only its own.
 */
function sendMouse(
  win: Window,
  type: "mousedown" | "mouseup",
  x: number,
  y: number,
) {
  const target = win as Window & {
    windowUtils: nsIDOMWindowUtils;
    synthesizeMouseEvent?: (
      type: string,
      x: number,
      y: number,
      data: { identifier?: number; button: number; clickCount: number },
    ) => boolean;
  };
  if (target.synthesizeMouseEvent)
    target.synthesizeMouseEvent(type, x, y, {
      identifier: target.windowUtils.DEFAULT_MOUSE_POINTER_ID,
      button: 0,
      clickCount: 1,
    });
  else target.windowUtils.sendMouseEvent(type, x, y, 0, 1, 0);
}

function publishMenus() {
  return Zotero.getMainWindow().document.querySelectorAll(
    "#zotero-dure-publish",
  );
}

const USER_ID = 12345;
const POLICY_PREF = config.prefsPrefix + ".policy";
const FIXTURE_POLICY = JSON.stringify({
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

async function publish() {
  const prepared = await plugin().api.preparePublication();
  return plugin().api.publishSnapshot(prepared);
}

interface Bundle {
  format: number;
  createdAt: string;
  files: { name: string; sha256: string; content: string }[];
}

/** The snapshot item's one attachment and its file. */
async function bundleOf(item: Zotero.Item) {
  const attachments = Zotero.Items.get(item.getAttachments());
  assert.lengthOf(attachments, 1);
  const [attachment] = attachments;
  assert.equal(attachment.attachmentFilename, BUNDLE_NAME);
  const path = (await attachment.getFilePathAsync()) as string;
  return {
    attachment,
    path,
    bundle: (await IOUtils.readJSON(path)) as Bundle,
  };
}

/** A payload file that the snapshot item's bundle carries, parsed as JSON. */
async function readPayload(item: Zotero.Item, name: string) {
  const { bundle } = await bundleOf(item);
  return JSON.parse(bundle.files.find((file) => file.name === name)!.content);
}

async function sha256(path: string) {
  return IOUtils.computeHexDigest(path, "sha256");
}

/** Rewrites a bundle file, as an editor or an unfinished sync could leave it. */
async function writeBundle(path: string, bundle: Bundle) {
  await IOUtils.writeUTF8(path, JSON.stringify(bundle));
}

/** Every item in the library, including the trash, by ID. */
async function allItemIDs(libraryID: number) {
  return (await Zotero.Items.getAll(libraryID, false, true, true)).sort(
    (a, b) => a - b,
  );
}

/**
 * Stands in for a configured Zotero sync: publishing sees sync as set up and
 * its sync requests are recorded instead of run, so nothing reaches the
 * network.
 */
function observeSync() {
  const runner = Zotero.Sync.Runner;
  const enabled = Object.getOwnPropertyDescriptor(runner, "enabled")!;
  const sync = runner.sync;
  const requests: { background?: boolean; libraries?: number[] }[] = [];
  Object.defineProperty(runner, "enabled", {
    configurable: true,
    enumerable: true,
    get: () => true,
  });
  runner.sync = async (options: (typeof requests)[number]) => {
    requests.push(options);
    return true;
  };
  return {
    requests,
    restore() {
      runner.sync = sync;
      Object.defineProperty(runner, "enabled", enabled);
    },
  };
}

function byID<T extends Element = HTMLElement>(win: Window, id: string) {
  return win.document.getElementById(config.addonRef + "-" + id) as T | null;
}

// Apply group JSON as group sync receives it from the Web API, so Zotero's own
// getPermissionsFromJSON sets isAdmin. Every member may edit items and files,
// as in the lab's groups, so only isAdmin distinguishes an administrator.
async function setRole(
  group: Zotero.Group,
  role: "owner" | "admin" | "member",
) {
  group.fromJSON(
    {
      owner: role === "owner" ? USER_ID : 11111,
      admins: role === "admin" ? [USER_ID] : [],
      members: role === "member" ? [USER_ID] : [],
      libraryEditing: "members",
      fileEditing: "members",
    },
    USER_ID,
  );
  await group.saveTx();
}

async function closeSettings(win: Window) {
  win.close();
  await waitFor(
    () => plugin().data.prefsWindow !== win,
    "settings pane unloaded",
  );
}

describe("plugin lifecycle and snapshots", function () {
  let group: Zotero.Group;
  let other: Zotero.Group;
  const pref = "extensions.zotero.automaticSnapshots";

  before(async function () {
    await plugin().data.operation;
    // Earlier suites in this Zotero session changed actions and data files.
    plugin().data.restartNeeded = false;
    const request = Zotero.HTTP.request;
    Zotero.HTTP.request = ((method: string, url: string, options: object) => {
      if (url === "https://example.com")
        return Promise.resolve({ response: {} });
      return request.call(Zotero.HTTP, method, url, options);
    }) as typeof Zotero.HTTP.request;

    await Zotero.Users.setCurrentUserID(USER_ID);
    group = new Zotero.Group({
      groupID: 98765,
      name: "Disposable test lab",
      description: "Disposable integration fixture",
      version: 1,
    });
    await setRole(group, "owner");
    assert.isTrue(group.isAdmin);
    Zotero.Prefs.set(config.prefsPrefix + ".groupID", group.id, true);
    Zotero.Prefs.set(POLICY_PREF, FIXTURE_POLICY, true);
  });

  after(function () {
    Zotero.Prefs.set(POLICY_PREF, "", true);
  });

  it("initializes the plugin instance and registers a working preferences fragment", async function () {
    assert.isTrue(plugin().data.initialized);
    assert.isString(plugin().data.prefsPane);
    const pane = Zotero.PreferencePanes.pluginPanes.find(
      (pane) => pane.id === plugin().data.prefsPane,
    );
    assert.isDefined(pane);
    const source = await Zotero.HTTP.request("GET", pane!.src);
    assert.include(source.responseText, "zotero-dure-group");
    assert.include(source.responseText, "zotero-dure-status");
    // Zotero 11's platform blocks inline event handlers unless Zotero
    // suspends the block, so the pane's script starts the pane instead.
    assert.notMatch(source.responseText, /\son[a-z]+\s*=/);
    assert.lengthOf(pane!.scripts ?? [], 1);
  });

  it("registers each main window once and removes its controls on unload", async function () {
    const win = Zotero.getMainWindow();
    await plugin().hooks.onMainWindowLoad(win);
    await plugin().hooks.onMainWindowLoad(win);
    assert.lengthOf(win.document.querySelectorAll("#zotero-dure-publish"), 1);
    await plugin().hooks.onMainWindowUnload(win);
    assert.lengthOf(win.document.querySelectorAll("#zotero-dure-publish"), 0);
    await plugin().hooks.onMainWindowLoad(win);
  });

  it("saves the group selection without a button and preserves it when the pane reopens", async function () {
    let win = await openSettings();
    other = new Zotero.Group({
      groupID: 98768,
      name: "Another test lab",
      description: "Fixture",
      version: 1,
    });
    await setRole(other, "member");
    assert.isTrue(other.editable && other.filesEditable);
    // Reopening the menu refreshes groups that appeared after pane initialization.
    let menu = win.document.getElementById(
      config.addonRef + "-group",
    ) as GroupMenu;
    menu.querySelector("menupopup")!.dispatchEvent(new Event("popupshowing"));
    selectGroup(win, other.id);
    assert.equal(
      Zotero.Prefs.get(config.prefsPrefix + ".groupID", true),
      other.id,
    );
    assert.isNull(win.document.getElementById(config.addonRef + "-save"));
    assert.isNull(win.document.getElementById(config.addonRef + "-admin"));
    // Edit permissions alone do not grant administrator controls.
    assert.lengthOf(publishMenus(), 0);
    await closeSettings(win);
    win = await openSettings();
    menu = win.document.getElementById(config.addonRef + "-group") as GroupMenu;
    assert.equal(menu.value, String(other.id));
    selectGroup(win, group.id);
    assert.lengthOf(publishMenus(), 1);
    await waitFor(
      () => plugin().data.status.includes("This profile publishes"),
      "saved administrator settings applied",
    );
    await closeSettings(win);
  });

  it("opens and closes the native group popup repeatedly with mouse input", async function () {
    const win = await openSettings();
    const menu = win.document.getElementById(
      config.addonRef + "-group",
    ) as GroupMenu;
    const popup = menu.querySelector("menupopup") as XULPopupElement;
    assert.equal(
      menu.namespaceURI,
      "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul",
    );
    assert.equal(menu.getAttribute("native"), "true");
    try {
      for (let i = 0; i < 3; i++) {
        menu.scrollIntoView();
        menu.focus();
        const rect = menu.getBoundingClientRect();
        assert.isAbove(rect.width, 0);
        const x = rect.x + rect.width / 2;
        const y = rect.y + rect.height / 2;
        sendMouse(win, "mousedown", x, y);
        sendMouse(win, "mouseup", x, y);
        await waitFor(
          () => popup.state === "open",
          "native group popup opened",
        );
        assert.isOk(popup.querySelector('menuitem[value="' + group.id + '"]'));
        popup.hidePopup();
        await waitFor(
          () => popup.state === "closed",
          "native group popup closed",
        );
      }
    } finally {
      popup.hidePopup();
      await closeSettings(win);
    }
  });

  it("saves edits while busy and applies the latest settings even after the pane closes", async function () {
    let win = await openSettings();
    await plugin().data.operation;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    plugin().data.operation = pending;
    try {
      for (const id of [other.id, group.id, other.id]) selectGroup(win, id);
      assert.equal(
        Zotero.Prefs.get(config.prefsPrefix + ".groupID", true),
        other.id,
      );
      await closeSettings(win);
    } finally {
      plugin().data.operation = undefined;
      release();
    }
    // The queued restoration stops at the newly selected, unconfirmed group.
    await waitFor(
      () => plugin().data.status.includes("Nothing from this group"),
      "queued restoration of latest settings",
    );
    win = await openSettings();
    const menu = win.document.getElementById(
      config.addonRef + "-group",
    ) as GroupMenu;
    assert.equal(menu.value, String(other.id));
    selectGroup(win, group.id);
    await waitFor(
      () => plugin().data.status.includes("This profile publishes"),
      "administrator restored",
    );
    await closeSettings(win);
  });

  it("previews an empty policy but refuses to publish it", async function () {
    Zotero.Prefs.set(POLICY_PREF, "", true);
    Zotero.Prefs.set(pref, false, true);
    try {
      const prepared = await plugin().api.preparePublication();
      assert.equal(prepared.empty, "policy");
      assert.deepEqual(prepared.content.preferences, {});
      assert.deepEqual(
        prepared.destinations.map((entry) => entry.destination),
        ["group"],
      );
      assert.isUndefined(prepared.destinations[0].previous);
      assert.include(
        prepared.preview.preferences.uncovered.map((entry) => entry.key),
        pref,
      );
      let message = "";
      try {
        await plugin().api.publishSnapshot(prepared);
      } catch (error) {
        message = String(error);
      }
      assert.include(message, "policy is empty");
      assert.isEmpty(await plugin().api.findSnapshots(group.libraryID));
    } finally {
      Zotero.Prefs.set(POLICY_PREF, FIXTURE_POLICY, true);
    }
  });

  it("refuses to publish when a policy selects nothing", async function () {
    // The editor adds a rule like this one, before it has any keys.
    const policy = JSON.parse(FIXTURE_POLICY);
    policy.preferences[0].keys = [];
    Zotero.Prefs.set(POLICY_PREF, JSON.stringify(policy), true);
    try {
      let message = "";
      try {
        await publish();
      } catch (error) {
        message = String(error);
      }
      assert.include(message, "selects nothing");
      assert.isEmpty(await plugin().api.findSnapshots(group.libraryID));
    } finally {
      Zotero.Prefs.set(POLICY_PREF, FIXTURE_POLICY, true);
    }
  });

  it("publishes what the stored policy selects and compares it with the last snapshot", async function () {
    Zotero.Prefs.set(pref, false, true);
    const prepared = await plugin().api.preparePublication();
    assert.isUndefined(prepared.empty);
    assert.deepEqual(prepared.content.preferences, { [pref]: false });
    assert.deepEqual(prepared.destinations[0].diff.preferences.added, [
      { key: pref, value: false },
    ]);
    // Protected preferences that the profile changed are listed with a reason.
    assert.include(
      prepared.preview.preferences.withheld
        .filter((entry) => entry.decision.kind === "protected")
        .map((entry) => entry.key),
      "extensions.zotero.dataDir",
    );
    const result = await plugin().api.publishSnapshot(prepared);
    const item = Zotero.Items.get(result.itemID!) as Zotero.Item;
    assert.deepEqual(await readPayload(item, "preferences.json"), {
      [pref]: false,
    });
    const again = await plugin().api.preparePublication();
    assert.match(
      String(again.destinations[0].previous),
      new RegExp("^" + item.key + ":"),
    );
    assert.isTrue(
      Object.values(again.destinations[0].diff).every((part) =>
        Object.values(part).every((list) => !(list as unknown[]).length),
      ),
    );
  });

  it("keeps publishing a carried preference after it returns to its default", async function () {
    const publishDefault = async () => {
      const prepared = await plugin().api.preparePublication();
      const result = await plugin().api.publishSnapshot(prepared);
      return {
        diff: prepared.destinations[0].diff.preferences,
        carried: await readPayload(
          Zotero.Items.get(result.itemID!) as Zotero.Item,
          "preferences.json",
        ),
      };
    };
    // Another shared preference, since a snapshot must not become empty.
    const branch = "extensions.zotero-dure-fixture";
    const kept = { [branch + ".kept"]: 1 };
    const policy = JSON.parse(FIXTURE_POLICY);
    policy.preferences.push({ branch, mode: "include", keys: [{ key: "kept" }] });
    try {
      Zotero.Prefs.set(branch + ".kept", 1, true);
      Zotero.Prefs.set(POLICY_PREF, JSON.stringify(policy), true);
      Zotero.Prefs.clear(pref, true);
      assert.isTrue(Zotero.Prefs.get(pref, true));
      const first = await publishDefault();
      assert.deepEqual(first.carried, { [pref]: true, ...kept });
      assert.deepEqual(first.diff.changed, [
        { key: pref, before: false, after: true },
      ]);
      // The snapshot now matches the profile and still carries the default,
      // so members who missed the first one receive it from the second.
      assert.deepEqual((await publishDefault()).carried, {
        [pref]: true,
        ...kept,
      });

      // A policy that no longer lists the preference.
      const without = JSON.parse(JSON.stringify(policy));
      without.preferences[0].keys = [];
      Zotero.Prefs.set(POLICY_PREF, JSON.stringify(without), true);
      const removed = await publishDefault();
      assert.deepEqual(removed.carried, kept);
      // Selecting it again does not bring back a default nobody carries.
      Zotero.Prefs.set(POLICY_PREF, JSON.stringify(policy), true);
      assert.deepEqual((await publishDefault()).carried, kept);
    } finally {
      Zotero.Prefs.clear(branch + ".kept", true);
      Zotero.Prefs.set(POLICY_PREF, FIXTURE_POLICY, true);
      Zotero.Prefs.set(pref, false, true);
      await publishDefault();
    }
  });

  it("rejects a prepared publication after the policy or the newest snapshot changes", async function () {
    const stale = await plugin().api.preparePublication();
    Zotero.Prefs.set(
      POLICY_PREF,
      FIXTURE_POLICY.replace("include", "exclude"),
      true,
    );
    try {
      let message = "";
      try {
        await plugin().api.publishSnapshot(stale);
      } catch (error) {
        message = String(error);
      }
      assert.include(message, "policy changed");
    } finally {
      Zotero.Prefs.set(POLICY_PREF, FIXTURE_POLICY, true);
    }
    const first = await plugin().api.preparePublication();
    const second = await plugin().api.preparePublication();
    await plugin().api.publishSnapshot(first);
    let message = "";
    try {
      await plugin().api.publishSnapshot(second);
    } catch (error) {
      message = String(error);
    }
    assert.include(message, "group's snapshot changed");
  });

  it("blocks publishing while the stored policy is invalid and says why", async function () {
    Zotero.Prefs.set(
      POLICY_PREF,
      JSON.stringify({
        preferences: { branchesMode: "white", branches: [] },
      }),
      true,
    );
    const before = await plugin().api.findSnapshots(group.libraryID);
    const win = await openSettings();
    try {
      let message = "";
      try {
        await plugin().api.preparePublication();
      } catch (error) {
        message = String(error);
      }
      assert.include(message, "stored publication policy is invalid");
      assert.include(message, 'missing field "format"');
      const status = byID(win, "policy-status")!;
      assert.include(status.textContent, "invalid");
      assert.include(status.textContent, "publishing is blocked");
      assert.isNull(byID(win, "preview-button"));
      // The Tools command reaches the same check and reports it.
      await plugin().hooks.onMainWindowLoad(Zotero.getMainWindow());
      (publishMenus()[0] as XULElement).dispatchEvent(new Event("command"));
      await waitFor(
        () =>
          !!plugin().data.publication.message?.includes(
            "stored publication policy is invalid",
          ),
        "invalid policy reported",
      );
      assert.deepEqual(
        (await plugin().api.findSnapshots(group.libraryID)).map(
          (item) => item.id,
        ),
        before.map((item) => item.id),
      );
    } finally {
      Zotero.Prefs.set(POLICY_PREF, FIXTURE_POLICY, true);
      await closeSettings(win);
    }
  });

  it("shows the policy editor only to administrators and publishes after preview and confirmation", async function () {
    Zotero.Prefs.set(POLICY_PREF, "", true);
    Zotero.Prefs.set(pref, false, true);
    const win = await openSettings();
    try {
      selectGroup(win, other.id);
      assert.isNull(byID(win, "admin"));
      selectGroup(win, group.id);
      await waitFor(() => !!byID(win, "admin"), "editor shown");
      assert.include(byID(win, "policy-status")!.textContent, "empty");

      const branch = byID<HTMLInputElement>(win, "new-branch")!;
      branch.value = "network.proxy";
      byID(win, "add-rule")!.click();
      assert.include(
        byID(win, "policy-preferences")!.textContent,
        'must be "extensions" or start with "extensions."',
      );
      assert.equal(Zotero.Prefs.get(POLICY_PREF, true), "");

      byID<HTMLInputElement>(win, "new-branch")!.value = "extensions.zotero";
      byID(win, "add-rule")!.click();
      const rule = win.document.querySelector(
        'li.rule[data-branch="extensions.zotero"]',
      )!;
      assert.isOk(rule);
      assert.include(rule.textContent, "Protected in this branch");
      const key = rule.querySelector("input.add-key") as HTMLInputElement;
      key.value = "automaticSnapshots";
      key.dispatchEvent(
        new (win as unknown as typeof globalThis).KeyboardEvent("keydown", {
          key: "Enter",
        }),
      );
      const reason = win.document.querySelector(
        'li.rule[data-branch="extensions.zotero"] input.rule-reason',
      ) as HTMLInputElement;
      reason.value = "Lab-wide web snapshots";
      reason.dispatchEvent(new Event("change"));
      assert.deepEqual(
        JSON.parse(String(Zotero.Prefs.get(POLICY_PREF, true))),
        {
          format: 1,
          preferences: [
            {
              branch: "extensions.zotero",
              mode: "include",
              keys: [{ key: "automaticSnapshots" }],
              reason: "Lab-wide web snapshots",
            },
          ],
          addons: { mode: "include", ids: [] },
          styles: [],
          translators: [],
          betterBibtexFiles: [],
          actions: [],
        },
      );

      const confirm = byID<HTMLButtonElement>(win, "confirm-publish")!;
      assert.isTrue(confirm.disabled);
      const before = await plugin().api.findSnapshots(group.libraryID);
      byID(win, "preview-button")!.click();
      await waitFor(
        () => !!plugin().data.publication.prepared,
        "preview ready",
      );
      await plugin().data.operation;
      const preview = byID(win, "preview")!;
      assert.include(preview.textContent, pref);
      assert.include(preview.textContent, "Lab-wide web snapshots");
      assert.include(byID(win, "comparison")!.textContent, "Changes since");
      assert.isFalse(byID<HTMLButtonElement>(win, "confirm-publish")!.disabled);
      byID(win, "confirm-publish")!.click();
      await waitFor(
        () =>
          !!plugin().data.publication.message?.includes("Snapshot published"),
        "published after confirmation",
      );
      await plugin().data.operation;
      const after = await plugin().api.findSnapshots(group.libraryID);
      assert.deepEqual(
        after.map((item) => item.id),
        before.map((item) => item.id),
      );
      assert.deepEqual(await readPayload(after[0], "preferences.json"), {
        [pref]: false,
      });
      assert.isTrue(byID<HTMLButtonElement>(win, "confirm-publish")!.disabled);
    } finally {
      Zotero.Prefs.set(POLICY_PREF, FIXTURE_POLICY, true);
      await closeSettings(win);
    }
  });

  it("keeps one snapshot item and replaces its file in place", async function () {
    Zotero.Prefs.set(pref, false, true);
    const first = await publish();
    const item = Zotero.Items.get(first.itemID!) as Zotero.Item;
    assert.equal(item.libraryID, group.libraryID);
    assert.equal(item.itemType, "document");
    assert.equal(item.getField("title"), SNAPSHOT_TITLE);
    const before = await bundleOf(item);
    assert.equal(before.bundle.format, 4);
    assert.deepEqual(
      before.bundle.files.map((file) => file.name),
      ["addons.json", "preferences.json"],
    );
    const oldDigest = await sha256(before.path);
    assert.equal(item.getField("extra"), snapshotExtra(oldDigest));
    const items = await allItemIDs(group.libraryID);
    // As after a finished file sync, so that marking for upload shows.
    before.attachment.attachmentSyncState = "in_sync";
    await before.attachment.saveTx({ skipDateModifiedUpdate: true });

    // Its default value, which the next snapshot carries on.
    Zotero.Prefs.set(pref, true, true);
    const sync = observeSync();
    let second;
    try {
      second = await publish();
    } finally {
      sync.restore();
    }
    // The same item and attachment, nothing new, nothing trashed.
    assert.equal(second.itemID, item.id);
    assert.deepEqual(await allItemIDs(group.libraryID), items);
    assert.isFalse(item.deleted);
    const after = await bundleOf(item);
    assert.equal(after.attachment.key, before.attachment.key);
    assert.equal(after.path, before.path);
    assert.deepEqual(await readPayload(item, "preferences.json"), {
      [pref]: true,
    });
    const digest = await sha256(after.path);
    assert.notEqual(digest, oldDigest);
    assert.equal(item.getField("extra"), snapshotExtra(digest));
    assert.equal(
      after.attachment.attachmentSyncState,
      Zotero.Sync.Storage.Local.SYNC_STATE_TO_UPLOAD,
    );
    assert.isFalse(await IOUtils.exists(after.path + ".zotero-dure.tmp"));
    assert.equal(second.sync, "requested");
    assert.deepEqual(sync.requests, [
      { background: true, libraries: [group.libraryID] },
    ]);
    // Without sync set up, publishing says so and requests nothing.
    assert.isNotOk(Zotero.Sync.Runner.enabled);
    Zotero.Prefs.set(pref, false, true);
    assert.equal((await publish()).sync, "unavailable");
    assert.deepEqual(await allItemIDs(group.libraryID), items);
  });

  it("restores members who do not administer the group and skips a repeated snapshot", async function () {
    Zotero.Prefs.set(pref, true, true);
    await setRole(group, "member");
    assert.isFalse(group.isAdmin);
    // An administrator who becomes a member confirms the group first.
    assert.equal(await plugin().api.restoreSnapshot(), "unconfirmed");
    assert.isTrue(Zotero.Prefs.get(pref, true));
    // Profiles that chose the group before confirmation existed have no unconfirmed group.
    Zotero.Prefs.clear(config.prefsPrefix + ".unconfirmedGroupID", true);
    assert.equal(await plugin().api.restoreSnapshot(), "restored");
    assert.isFalse(Zotero.Prefs.get(pref, true));
    assert.equal(await plugin().api.restoreSnapshot(), "unchanged");
    await plugin().hooks.onMainWindowLoad(Zotero.getMainWindow());
    assert.lengthOf(publishMenus(), 0);
  });

  it("stops a stale restoration when settings change during file loading", async function () {
    const win = await openSettings();
    const [parent] = await plugin().api.findSnapshots(group.libraryID);
    const attachment = Zotero.Items.get(
      parent.getAttachments()[0],
    ) as Zotero.Item;
    const original = attachment.getFilePathAsync;
    let entered!: () => void;
    let release!: () => void;
    const reading = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    attachment.getFilePathAsync = async () => {
      entered();
      await blocked;
      return original.call(attachment);
    };
    Zotero.Prefs.set(pref, true, true);
    plugin().data.lastApplied = undefined;
    const result = plugin()
      .api.restoreSnapshot()
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    // The pane queues its own restoration behind the running operation.
    plugin().data.operation = result;
    try {
      await reading;
      selectGroup(win, other.id);
      release();
      const error = await result;
      plugin().data.operation = undefined;
      assert.match(String(error), /Settings changed/);
      assert.isTrue(Zotero.Prefs.get(pref, true));
      await waitFor(
        () => plugin().data.status.includes("Nothing from this group"),
        "queued restoration of the newly selected group",
      );
    } finally {
      release();
      await result;
      plugin().data.operation = undefined;
      attachment.getFilePathAsync = original;
      selectGroup(win, group.id);
      byID<HTMLButtonElement>(win, "apply")!.click();
      await waitFor(
        () => plugin().data.status.includes("Snapshot restored"),
        "restoration of the original group",
      );
      await closeSettings(win);
    }
  });

  it("rejects publishing through the API when the user does not administer the selected group", async function () {
    assert.isTrue(group.editable && group.filesEditable);
    let message = "";
    try {
      await publish();
    } catch (error) {
      message = String(error);
    }
    assert.include(message, "administrator");
  });

  it("re-evaluates administrator controls after sync changes isAdmin", async function () {
    const sync = async () => {
      await Zotero.Notifier.trigger(
        "finish" as _ZoteroTypes.Notifier.Event,
        "sync",
        [],
      );
      await plugin().data.operation;
    };
    // A member that the group lists among its admins, not its owner.
    await setRole(group, "admin");
    await sync();
    assert.lengthOf(publishMenus(), 1);
    assert.include(plugin().data.status, "This profile publishes");
    await setRole(group, "member");
    await sync();
    assert.lengthOf(publishMenus(), 0);
  });

  it("leaves the snapshot as it was when saving a publication fails", async function () {
    await setRole(group, "owner");
    const [item] = await plugin().api.findSnapshots(group.libraryID);
    const { path } = await bundleOf(item);
    const original = await IOUtils.read(path);
    const extra = item.getField("extra");
    const items = await allItemIDs(group.libraryID);
    Zotero.Prefs.set(pref, true, true);
    // The file is written before the item is saved, so the save fails after it.
    item.save = async () => {
      throw new Error("Simulated database failure");
    };
    let message = "";
    try {
      await publish();
    } catch (error) {
      message = String(error);
    } finally {
      delete (item as Partial<Zotero.Item>).save;
    }
    assert.include(message, "Simulated database failure");
    assert.deepEqual(await IOUtils.read(path), original);
    assert.equal(item.getField("extra"), extra);
    assert.deepEqual(await allItemIDs(group.libraryID), items);
    assert.isFalse(await IOUtils.exists(path + ".zotero-dure.tmp"));
    Zotero.Prefs.set(pref, false, true);
  });

  it("never applies a bundle that does not match its digests", async function () {
    const [item] = await plugin().api.findSnapshots(group.libraryID);
    const { path, bundle } = await bundleOf(item);
    const original = await IOUtils.readUTF8(path);
    const extra = item.getField("extra");
    await setRole(group, "member");
    Zotero.Prefs.set(pref, false, true);
    const download = Zotero.Sync.Runner.downloadFile;
    let downloads = 0;
    Zotero.Sync.Runner.downloadFile = async () => {
      downloads++;
      return false;
    };
    const restoreError = async () => {
      plugin().data.lastApplied = undefined;
      try {
        return String(await plugin().api.restoreSnapshot());
      } catch (error) {
        return String(error);
      }
    };
    try {
      // Content changed without the digest in the item: the file is
      // requested again, and nothing is applied while it differs.
      bundle.files.find((file) => file.name === "preferences.json")!.content =
        JSON.stringify({ [pref]: true });
      await writeBundle(path, bundle);
      assert.include(await restoreError(), "does not match the digest");
      assert.equal(downloads, 1);
      assert.isFalse(Zotero.Prefs.get(pref, true));
      // The restoration status says why.
      await Zotero.Notifier.trigger(
        "finish" as _ZoteroTypes.Notifier.Event,
        "sync",
        [],
      );
      await waitFor(
        () => plugin().data.status.includes("nothing was applied"),
        "mismatch status",
      );
      await plugin().data.operation;
      // With the item's digest updated too, the bundle's own digest for the
      // changed file still fails.
      item.setField("extra", snapshotExtra(await sha256(path)));
      await item.saveTx();
      assert.include(
        await restoreError(),
        "Snapshot checksum mismatch: preferences.json",
      );
      assert.isFalse(Zotero.Prefs.get(pref, true));
    } finally {
      Zotero.Sync.Runner.downloadFile = download;
      await IOUtils.writeUTF8(path, original);
      item.setField("extra", extra);
      await item.saveTx();
    }
  });

  it("waits while the item and its file differ, then applies the file once it matches", async function () {
    const [item] = await plugin().api.findSnapshots(group.libraryID);
    const { attachment, path } = await bundleOf(item);
    const older = await IOUtils.read(path);
    const olderExtra = item.getField("extra");
    // A newer publication whose item has synced before its file. It carries
    // one more preference, which shows which file members applied.
    const marker = "extensions.zotero.zoteroDureTestMarker";
    const policy = JSON.parse(FIXTURE_POLICY);
    policy.preferences[0].keys.push({ key: "zoteroDureTestMarker" });
    await setRole(group, "owner");
    Zotero.Prefs.set(POLICY_PREF, JSON.stringify(policy), true);
    Zotero.Prefs.set(marker, "newer", true);
    Zotero.Prefs.set(pref, false, true);
    await publish();
    Zotero.Prefs.set(POLICY_PREF, FIXTURE_POLICY, true);
    const newer = await IOUtils.read(path);
    await IOUtils.write(path, older);
    await setRole(group, "member");
    Zotero.Prefs.clear(marker, true);
    const download = Zotero.Sync.Runner.downloadFile;
    let available = false;
    let downloads = 0;
    // Zotero's download replaces a local file that differs from the server's.
    Zotero.Sync.Runner.downloadFile = async (requested: Zotero.Item) => {
      assert.equal(requested.id, attachment.id);
      downloads++;
      if (available) await IOUtils.write(path, newer);
      return available;
    };
    try {
      plugin().data.lastApplied = undefined;
      let message = "";
      try {
        await plugin().api.restoreSnapshot();
      } catch (error) {
        message = String(error);
      }
      assert.include(message, "does not match the digest");
      assert.isUndefined(Zotero.Prefs.get(marker, true));
      available = true;
      assert.equal(await plugin().api.restoreSnapshot(), "restored");
      assert.equal(downloads, 2);
      assert.equal(Zotero.Prefs.get(marker, true), "newer");

      // An item whose attachment has not synced yet waits as well.
      await Zotero.Items.trashTx([attachment.id]);
      plugin().data.lastApplied = undefined;
      Zotero.Prefs.set(pref, false, true);
      message = "";
      try {
        await plugin().api.restoreSnapshot();
      } catch (error) {
        message = String(error);
      }
      assert.include(message, "has not finished syncing");
      assert.isFalse(Zotero.Prefs.get(pref, true));
    } finally {
      Zotero.Sync.Runner.downloadFile = download;
      Zotero.Prefs.set(POLICY_PREF, FIXTURE_POLICY, true);
      Zotero.Prefs.clear(marker, true);
      attachment.deleted = false;
      await attachment.saveTx();
      await IOUtils.write(path, older);
      item.setField("extra", olderExtra);
      await item.saveTx();
    }
  });

  it("downloads a missing file before applying the snapshot", async function () {
    const [item] = await plugin().api.findSnapshots(group.libraryID);
    const { attachment, path } = await bundleOf(item);
    const copy = path + ".test-copy";
    await IOUtils.move(path, copy);
    const original = Zotero.Sync.Runner.downloadFile;
    let downloads = 0;
    Zotero.Sync.Runner.downloadFile = async (requested: Zotero.Item) => {
      assert.equal(requested.id, attachment.id);
      downloads++;
      await IOUtils.copy(copy, path);
      return true;
    };
    Zotero.Prefs.set(pref, true, true);
    try {
      plugin().data.lastApplied = undefined;
      assert.equal(await plugin().api.restoreSnapshot(), "restored");
      assert.equal(downloads, 1);
      assert.isFalse(Zotero.Prefs.get(pref, true));
    } finally {
      Zotero.Sync.Runner.downloadFile = original;
      if (!(await IOUtils.exists(path))) await IOUtils.copy(copy, path);
      await IOUtils.remove(copy);
    }
  });

  it("shows a newly selected group's changes and applies them only after confirmation", async function () {
    const unconfirmed = config.prefsPrefix + ".unconfirmedGroupID";
    const status = () => plugin().data.status;
    // Start from another group, so selecting this one is a new choice.
    Zotero.Prefs.set(config.prefsPrefix + ".groupID", other.id, true);
    Zotero.Prefs.set(pref, true, true);
    plugin().data.lastApplied = undefined;
    let win = await openSettings();
    try {
      selectGroup(win, group.id);
      await waitFor(
        () => status().includes("Nothing from this group") && !!byID(win, "apply"),
        "preview of a new group",
      );
      const section = byID(win, "restoration")!;
      assert.include(section.textContent!, group.name);
      assert.include(section.textContent!, `${pref}: true → false`);
      assert.isTrue(Zotero.Prefs.get(pref, true));

      // Neither a sync, Check now, nor reopening the pane applies anything.
      await Zotero.Notifier.trigger(
        "finish" as _ZoteroTypes.Notifier.Event,
        "sync",
        [],
      );
      await plugin().data.operation;
      byID<HTMLButtonElement>(win, "retry")!.click();
      await waitFor(() => !plugin().data.operation, "check");
      await closeSettings(win);
      assert.equal(await plugin().api.restoreSnapshot(), "unconfirmed");
      win = await openSettings();
      await waitFor(
        () => !!byID(win, "restoration")!.textContent!.includes(pref),
        "preview after reopening",
      );
      assert.isTrue(Zotero.Prefs.get(pref, true));

      byID<HTMLButtonElement>(win, "apply")!.click();
      await waitFor(
        () => status().includes("Snapshot restored"),
        "snapshot applied",
      );
      assert.isFalse(Zotero.Prefs.get(pref, true));
      assert.equal(Zotero.Prefs.get(unconfirmed, true), 0);
      assert.isNull(byID(win, "apply"));

      byID<HTMLButtonElement>(win, "preview-changes")!.click();
      await waitFor(
        () =>
          byID(win, "restoration")!.textContent!.includes("change nothing"),
        "preview without changes",
      );
      // A later preview shows a local change without undoing it.
      Zotero.Prefs.set(pref, true, true);
      const preview = await plugin().api.previewRestoration();
      assert.deepEqual(preview!.changes!.preferences, [
        { key: pref, before: true, after: false },
      ]);
      assert.isTrue(Zotero.Prefs.get(pref, true));
    } finally {
      Zotero.Prefs.set(unconfirmed, 0, true);
      await closeSettings(win);
    }
  });

  it("applies nothing outside the policy's Zotero versions and warns instead", async function () {
    const status = () => plugin().data.status;
    const [major] = Zotero.version.split(".");
    const inside = { min: major + ".0", max: major + ".*" };
    const outside = { min: "1.0", max: "2.*" };
    const change = (input: HTMLInputElement, value: string) => {
      input.value = value;
      input.dispatchEvent(new Event("change"));
    };
    const stored = () =>
      JSON.parse(String(Zotero.Prefs.get(POLICY_PREF, true))).zoteroVersions;
    const syncFinished = async () => {
      await Zotero.Notifier.trigger(
        "finish" as _ZoteroTypes.Notifier.Event,
        "sync",
        [],
      );
      await plugin().data.operation;
    };
    const shown = plugin().data.versionWarningShown;
    const unconfirmed = config.prefsPrefix + ".unconfirmedGroupID";
    const role = group.isAdmin ? "owner" : "member";
    await setRole(group, "owner");
    Zotero.Prefs.set(pref, false, true);
    const win = await openSettings();
    try {
      const input = (id: string) => byID<HTMLInputElement>(win, id)!;
      await waitFor(() => !!input("min-version"), "editor shown");
      // Saving one bound leaves the other in place, so that it keeps the focus
      // that a Tab or a click has just given it.
      const maximum = input("max-version");
      change(input("min-version"), inside.min);
      assert.strictEqual(input("max-version"), maximum);
      change(maximum, inside.max);
      assert.deepEqual(stored(), inside);
      const section = () => byID(win, "policy-zotero-versions")!;
      assert.isNull(section().querySelector(".own-version-outside"));

      // Out of order, nothing is saved, and the entry stays for the other bound.
      change(input("min-version"), String(Number(major) + 1));
      assert.include(section().textContent!, "must not be later than max");
      assert.deepEqual(stored(), inside);
      change(input("min-version"), outside.min);
      change(input("max-version"), outside.max);
      assert.deepEqual(stored(), outside);
      assert.include(section().textContent!, "outside these versions");

      // The administrator's own version is worth a note, not a refusal.
      byID(win, "preview-button")!.click();
      await waitFor(
        () => !!plugin().data.publication.prepared,
        "preview ready",
      );
      await plugin().data.operation;
      assert.include(byID(win, "preview")!.textContent!, "1.0 to 2.*");
      assert.include(
        byID(win, "comparison")!.textContent!,
        "Added Zotero versions",
      );
      byID(win, "confirm-publish")!.click();
      await waitFor(
        () =>
          !!plugin().data.publication.message?.includes("Snapshot published"),
        "published",
      );
      await plugin().data.operation;
      const [item] = await plugin().api.findSnapshots(group.libraryID);
      const { bundle } = await bundleOf(item);
      assert.deepEqual(
        (bundle as Bundle & { zoteroVersions: unknown }).zoteroVersions,
        outside,
      );

      // A member gets the warning instead of the settings.
      await setRole(group, "member");
      Zotero.Prefs.set(unconfirmed, 0, true);
      plugin().data.lastApplied = undefined;
      plugin().data.versionWarningShown = undefined;
      Zotero.Prefs.set(pref, true, true);
      byID<HTMLButtonElement>(win, "retry")!.click();
      await waitFor(
        () => status().includes(`This computer runs Zotero ${Zotero.version}`),
        "warning",
      );
      assert.include(status(), "1.0 to 2.*");
      assert.include(plugin().data.versionWarningShown!, "1.0 to 2.*");
      await syncFinished();
      assert.isTrue(Zotero.Prefs.get(pref, true));
      assert.isUndefined(plugin().data.lastApplied);
      // A preview still shows the changes, and that they would not apply.
      byID<HTMLButtonElement>(win, "preview-changes")!.click();
      await waitFor(
        () => byID(win, "restoration")!.textContent!.includes(pref),
        "previewed",
      );
      await plugin().data.operation;
      assert.include(status(), "Nothing was applied by this preview");
      assert.include(status(), "This computer runs Zotero");

      // Inside the versions, the same settings apply.
      await setRole(group, "owner");
      Zotero.Prefs.set(pref, false, true);
      const policy = JSON.parse(FIXTURE_POLICY);
      Zotero.Prefs.set(
        POLICY_PREF,
        JSON.stringify({ ...policy, zoteroVersions: inside }),
        true,
      );
      await publish();
      await setRole(group, "member");
      Zotero.Prefs.set(unconfirmed, 0, true);
      Zotero.Prefs.set(pref, true, true);
      await syncFinished();
      await waitFor(() => status().includes("Snapshot restored"), "restored");
      assert.isFalse(Zotero.Prefs.get(pref, true));
      assert.notInclude(status(), "This computer runs");
    } finally {
      plugin().data.versionWarningShown = shown;
      await setRole(group, "owner");
      Zotero.Prefs.set(POLICY_PREF, FIXTURE_POLICY, true);
      Zotero.Prefs.set(unconfirmed, 0, true);
      await publish();
      await setRole(group, role);
      await closeSettings(win);
    }
  });

  it("restores in an administrator's profile only while it has no policy", async function () {
    const unconfirmed = config.prefsPrefix + ".unconfirmedGroupID";
    const restore = () => plugin().api.restoreSnapshot();
    await setRole(group, "admin");
    Zotero.Prefs.set(pref, true, true);
    plugin().data.lastApplied = undefined;
    assert.equal(await restore(), "publisher");
    Zotero.Prefs.set(POLICY_PREF, "{", true);
    assert.equal(await restore(), "publisher");
    // As after an update from 0.1.0, whose administrators never restored.
    Zotero.Prefs.set(POLICY_PREF, "", true);
    Zotero.Prefs.clear(unconfirmed, true);
    assert.equal(await restore(), "unconfirmed");
    let win = await openSettings();
    const removeRule = () => {
      const rule = win.document.querySelector(
        'li.rule[data-branch="extensions.zotero"]',
      )!;
      [...rule.querySelectorAll("button")]
        .find((entry) => entry.textContent === "Remove rule")!
        .click();
    };
    try {
      await waitFor(
        () => byID(win, "restoration")!.textContent!.includes(pref),
        "preview for an administrator",
      );
      assert.isOk(byID(win, "admin"));
      byID<HTMLButtonElement>(win, "apply")!.click();
      await waitFor(
        () => plugin().data.status.includes("Snapshot restored"),
        "snapshot applied for an administrator",
      );
      assert.isFalse(Zotero.Prefs.get(pref, true));

      // Adding to the policy turns the profile into the publishing one.
      byID<HTMLInputElement>(win, "new-branch")!.value = "extensions.zotero";
      byID(win, "add-rule")!.click();
      await waitFor(
        () => plugin().data.status.includes("This profile publishes"),
        "publishing profile",
      );
      assert.equal(byID(win, "restoration")!.childElementCount, 0);
      assert.include(byID(win, "policy-status")!.textContent, "publishes");
      Zotero.Prefs.set(pref, true, true);

      // Emptying it asks for confirmation again before anything changes.
      removeRule();
      await waitFor(
        () =>
          plugin().data.status.includes("Nothing from this group") &&
          !!byID(win, "apply"),
        "confirmation after emptying the policy",
      );
      assert.equal(await restore(), "unconfirmed");
      assert.isTrue(Zotero.Prefs.get(pref, true));

      // Apply restores although this session applied the snapshot before.
      byID<HTMLButtonElement>(win, "apply")!.click();
      await waitFor(
        () => Zotero.Prefs.get(pref, true) === false,
        "snapshot applied again after publishing",
      );
      await plugin().data.operation;
      assert.include(plugin().data.status, "Snapshot restored");

      // The group can be confirmed while a policy is stored, when the user
      // was a member until a sync. Removing the policy still asks first.
      await closeSettings(win);
      Zotero.Prefs.set(POLICY_PREF, FIXTURE_POLICY, true);
      assert.equal(Zotero.Prefs.get(unconfirmed, true), 0);
      Zotero.Prefs.set(pref, true, true);
      win = await openSettings();
      removeRule();
      await waitFor(
        () => !plugin().data.status.includes("This profile publishes"),
        "end of the publishing role",
      );
      await waitFor(() => !plugin().data.operation, "restoration check");
      assert.include(plugin().data.status, "Nothing from this group");
      assert.isTrue(Zotero.Prefs.get(pref, true));
    } finally {
      Zotero.Prefs.set(POLICY_PREF, FIXTURE_POLICY, true);
      Zotero.Prefs.set(unconfirmed, 0, true);
      await plugin().data.operation;
      await closeSettings(win);
      await setRole(group, "member");
    }
  });

  it("confirms a group before its first snapshot arrives", async function () {
    const win = await openSettings();
    try {
      selectGroup(win, other.id);
      await waitFor(() => !!byID(win, "apply"), "confirmation button");
      await waitFor(
        () =>
          byID(win, "restoration")!.textContent!.includes("no snapshot"),
        "preview without a snapshot",
      );
      byID<HTMLButtonElement>(win, "apply")!.click();
      await waitFor(
        () => plugin().data.status.includes("No Zotero Dure snapshot"),
        "missing snapshot reported",
      );
      assert.isNull(byID(win, "apply"));
    } finally {
      await closeSettings(win);
      Zotero.Prefs.set(config.prefsPrefix + ".groupID", group.id, true);
      plugin().data.settingsRevision++;
    }
  });

  it("restores while the group library's items are not loaded, as after a restart", async function () {
    const [item] = await plugin().api.findSnapshots(group.libraryID);
    // After startup, Zotero knows the items of a library that nothing has
    // opened but holds none of them, and Zotero.Items.get() throws.
    const { _objectCache: cache } = Zotero.Items as unknown as {
      _objectCache: Record<number, Zotero.Item>;
    };
    for (const id of [item.id, ...item.getAttachments()]) delete cache[id];
    assert.throws(() => Zotero.Items.get(item.id), /not yet loaded/);
    Zotero.Prefs.set(pref, true, true);
    plugin().data.lastApplied = undefined;
    assert.equal(await plugin().api.restoreSnapshot(), "restored");
    assert.isFalse(Zotero.Prefs.get(pref, true));
  });

  it("restores automatically after sync", async function () {
    Zotero.Prefs.set(pref, true, true);
    plugin().data.lastApplied = undefined;
    // The existing notifier must trigger the production restoration path.
    await Zotero.Notifier.trigger(
      "finish" as _ZoteroTypes.Notifier.Event,
      "sync",
      [],
    );
    await plugin().data.operation;
    assert.isFalse(Zotero.Prefs.get(pref, true));
  });

  it("restores nothing and publishes nothing while the group holds a second snapshot item", async function () {
    const [snapshot] = await plugin().api.findSnapshots(group.libraryID);
    const { path } = await bundleOf(snapshot);
    const file = await IOUtils.read(path);
    const restoreError = async () => {
      plugin().data.lastApplied = undefined;
      try {
        return String(await plugin().api.restoreSnapshot());
      } catch (error) {
        return String(error);
      }
    };
    const add = async (title: string, extra = "") => {
      const item = new Zotero.Item("document");
      item.libraryID = group.libraryID;
      item.setField("title", title);
      item.setField("extra", extra);
      await item.saveTx();
      return item;
    };
    // The title alone counts, and so does the marker alone.
    for (const [title, extra] of [
      [SNAPSHOT_TITLE, ""],
      ["Unrelated title", "Zotero Dure snapshot format: 4"],
    ]) {
      const other = await add(title, extra);
      try {
        assert.deepEqual(
          (await plugin().api.findSnapshots(group.libraryID)).map(
            (item) => item.id,
          ),
          [snapshot.id, other.id],
        );
        Zotero.Prefs.set(pref, true, true);
        assert.include(
          await restoreError(),
          "The group holds 2 Zotero Dure snapshot items",
        );
        assert.isTrue(Zotero.Prefs.get(pref, true));
      } finally {
        await Zotero.Items.erase(other.id);
      }
    }
    // The member's status says so.
    const other = await add(SNAPSHOT_TITLE);
    try {
      await Zotero.Notifier.trigger(
        "finish" as _ZoteroTypes.Notifier.Event,
        "sync",
        [],
      );
      await waitFor(
        () => plugin().data.status.includes("so nothing was restored"),
        "multiple snapshots status",
      );
      await plugin().data.operation;
      assert.isTrue(Zotero.Prefs.get(pref, true));
      // A second item in the trash is ignored.
      await Zotero.Items.trashTx([other.id]);
      assert.equal(await restoreError(), "restored");
      assert.isFalse(Zotero.Prefs.get(pref, true));

      // Publishing refuses, including a publication previewed before.
      await setRole(group, "owner");
      const prepared = await plugin().api.preparePublication();
      other.deleted = false;
      await other.saveTx();
      const items = await allItemIDs(group.libraryID);
      let message = "";
      try {
        await plugin().api.publishSnapshot(prepared);
      } catch (error) {
        message = String(error);
      }
      assert.include(message, "The group holds 2 Zotero Dure snapshot items");
      assert.deepEqual(await allItemIDs(group.libraryID), items);
      assert.deepEqual(await IOUtils.read(path), file);
      // The administrator's preview says what to do.
      const win = await openSettings();
      try {
        byID(win, "preview-button")!.click();
        await waitFor(
          () =>
            !!plugin().data.publication.message?.includes(
              "publishing to the group is blocked",
            ),
          "multiple snapshots reported to the administrator",
        );
        await plugin().data.operation;
      } finally {
        await closeSettings(win);
      }
    } finally {
      await Zotero.Items.erase(other.id);
      await setRole(group, "member");
    }
  });

  it("reads the previous group format, replaces it in place, and tells other formats apart", async function () {
    // A snapshot that carries a value, published in the current format.
    await setRole(group, "owner");
    Zotero.Prefs.set(pref, false, true);
    await publish();
    await setRole(group, "member");
    const [snapshot] = await plugin().api.findSnapshots(group.libraryID);
    const { path, bundle } = await bundleOf(snapshot);
    assert.equal(bundle.format, 4);
    const extra = String(snapshot.getField("extra"));
    const original = await IOUtils.readUTF8(path);
    const mark = async (format: number, digest?: string) => {
      snapshot.setField(
        "extra",
        digest
          ? `Zotero Dure snapshot format: ${format}\nZotero Dure snapshot sha256: ${digest}`
          : extra.replace("snapshot format: 4", "snapshot format: " + format),
      );
      await snapshot.saveTx();
      assert.equal(parseExtra(String(snapshot.getField("extra"))).format, format);
    };
    const restoreError = async () => {
      plugin().data.lastApplied = undefined;
      try {
        return String(await plugin().api.restoreSnapshot());
      } catch (error) {
        return String(error);
      }
    };
    try {
      // Neither an older format nor a later one changes anything, and the
      // later one says that the plugin is what needs updating.
      Zotero.Prefs.set(pref, true, true);
      await mark(2);
      assert.include(await restoreError(), "Unsupported snapshot format: 2");
      await mark(5);
      assert.include(await restoreError(), "needs a newer Zotero Dure");
      assert.isTrue(Zotero.Prefs.get(pref, true));
      // An administrator on this version does not publish over it either.
      await setRole(group, "owner");
      let refusal = "";
      try {
        await plugin().api.preparePublication();
      } catch (error) {
        refusal = String(error);
      }
      assert.include(refusal, "needs a newer Zotero Dure");
      await setRole(group, "member");

      // The marker and the bundle have to name the same format.
      await mark(3);
      assert.include(await restoreError(), "format differs");
      assert.isTrue(Zotero.Prefs.get(pref, true));

      // A snapshot of the previous format still restores.
      await writeBundle(path, { ...bundle, format: 3 });
      await mark(3, await sha256(path));
      assert.equal(await restoreError(), "restored");
      assert.isFalse(Zotero.Prefs.get(pref, true));

      // Publishing announces the change of format and replaces the same item.
      await setRole(group, "owner");
      const items = await allItemIDs(group.libraryID);
      const prepared = await plugin().api.preparePublication();
      assert.isTrue(prepared.destinations[0].upgradesFormat);
      assert.isUndefined(prepared.destinations[0].previousError);
      const result = await plugin().api.publishSnapshot(prepared);
      assert.equal(result.itemID, snapshot.id);
      assert.deepEqual(await allItemIDs(group.libraryID), items);
      assert.equal((await bundleOf(snapshot)).bundle.format, 4);
      assert.equal(parseExtra(String(snapshot.getField("extra"))).format, 4);
      const next = await plugin().api.preparePublication();
      assert.isFalse(next.destinations[0].upgradesFormat);
    } catch (error) {
      // Leave the fixture readable for the tests that follow.
      await IOUtils.writeUTF8(path, original);
      snapshot.setField("extra", extra);
      await snapshot.saveTx();
      throw error;
    } finally {
      await setRole(group, "member");
    }
  });

  it("neither publishes nor restores Zotero Dure itself held at one version", async function () {
    const request = Zotero.HTTP.request;
    const own = (await getAddonManager().getAddonByID(config.addonID))!;
    const setting = own.applyBackgroundUpdates;
    const policy = String(Zotero.Prefs.get(POLICY_PREF, true));
    const [snapshot] = await plugin().api.findSnapshots(group.libraryID);
    const { path, bundle } = await bundleOf(snapshot);
    const extra = String(snapshot.getField("extra"));
    const original = await IOUtils.readUTF8(path);
    // Nothing here may reach the network.
    Zotero.HTTP.request = (() =>
      Promise.reject(new Error("offline"))) as typeof Zotero.HTTP.request;
    try {
      // Publishing: selecting the plugin with its updates off blocks it.
      await setRole(group, "owner");
      own.applyBackgroundUpdates = 0;
      Zotero.Prefs.set(
        POLICY_PREF,
        JSON.stringify({
          ...JSON.parse(FIXTURE_POLICY),
          addons: { mode: "include", ids: [{ id: config.addonID }] },
        }),
        true,
      );
      const prepared = await plugin().api.preparePublication();
      assert.lengthOf(prepared.blocked, 1);
      assert.match(prepared.blocked[0], /later snapshot format/);
      own.applyBackgroundUpdates = setting;
      Zotero.Prefs.set(POLICY_PREF, policy, true);

      // Restoring: a snapshot that carries such a record leaves the plugin
      // and its update setting alone, and applies the rest.
      await setRole(group, "member");
      const content = JSON.stringify([
        {
          id: config.addonID,
          autoUpdate: "off",
          version: "0.0.1",
          spec: "https://example.invalid/zotero-dure.xpi",
        },
      ]);
      const scratch = PathUtils.join(PathUtils.tempDir, "zotero-dure-own-pin.json");
      await IOUtils.writeUTF8(scratch, content);
      const entry = bundle.files.find((file) => file.name === "addons.json")!;
      entry.content = content;
      entry.sha256 = await sha256(scratch);
      await IOUtils.remove(scratch);
      await writeBundle(path, bundle);
      snapshot.setField("extra", snapshotExtra(await sha256(path)));
      await snapshot.saveTx();
      const carried = JSON.parse(
        bundle.files.find((file) => file.name === "preferences.json")!.content,
      )[pref] as boolean;
      Zotero.Prefs.set(pref, !carried, true);
      plugin().data.lastApplied = undefined;
      assert.equal(await plugin().api.restoreSnapshot(), "restored");
      assert.equal(Zotero.Prefs.get(pref, true), carried);
      const after = (await getAddonManager().getAddonByID(config.addonID))!;
      assert.equal(after.applyBackgroundUpdates, setting);
      assert.notEqual(after.version, "0.0.1");
    } finally {
      Zotero.HTTP.request = request;
      own.applyBackgroundUpdates = setting;
      Zotero.Prefs.set(POLICY_PREF, policy, true);
      await IOUtils.writeUTF8(path, original);
      snapshot.setField("extra", extra);
      await snapshot.saveTx();
      await setRole(group, "member");
    }
  });

  it("returns a useful status for an absent group or snapshot", async function () {
    Zotero.Prefs.set(config.prefsPrefix + ".groupID", 999999, true);
    assert.equal(await plugin().api.restoreSnapshot(), "unconfigured");
    Zotero.Prefs.set(config.prefsPrefix + ".groupID", group.id, true);
    for (const item of await plugin().api.findSnapshots(group.libraryID))
      await Zotero.Items.trashTx([item.id]);
    assert.equal(await plugin().api.restoreSnapshot(), "missing");
  });

  it("removes a new snapshot item when importing its file fails", async function () {
    await setRole(group, "owner");
    const original = Zotero.Attachments.importFromFile;
    Zotero.Attachments.importFromFile = async () => {
      throw new Error("Simulated disk failure");
    };
    let message = "";
    try {
      await publish();
    } catch (error) {
      message = String(error);
    } finally {
      Zotero.Attachments.importFromFile = original;
    }
    assert.include(message, "Simulated disk failure");
    assert.lengthOf(await plugin().api.findSnapshots(group.libraryID), 0);
    // Snapshots in the trash are ignored, so publishing creates a new one.
    const result = await publish();
    assert.deepEqual(
      (await plugin().api.findSnapshots(group.libraryID)).map((item) => item.id),
      [result.itemID],
    );
    await setRole(group, "member");
  });
});
