import { config } from "../../package.json";
import { getPref, setPref } from "../utils/prefs";
import { getString } from "../utils/locale";
import type { FluentMessageId } from "../../typings/i10n";
import {
  deliveryPath,
  gitDelivery,
  isAdministrator,
  resolveGroup,
} from "./configuration";
import { detect, forgetGit, GitMissing, GitSetupError, GitError } from "./git";
import { isAccountName, parseRepositoryURL } from "./gitSupport";
import { discardPending, readPending } from "./gitDelivery";
import { gitMessage, requestRestoration, runAction, setPublication } from "./ui";

/*
 * The delivery section of the settings pane. In a build without the Git
 * path, it shows only the group path's caution. Otherwise members choose
 * where they receive snapshots from, and administrators choose where they
 * publish. Both then set up the Git repository here: its URL, the account
 * that Git's credential helpers should use, and a detection that shows what
 * works on this computer. Settings save as they change.
 */

const HTML = "http://www.w3.org/1999/xhtml";
const ROOT_ID = config.addonRef + "-delivery";

let pane: { doc: Document; root: HTMLElement; admin: boolean } | undefined;
let detectionRun = 0;

type Child = Node | string | undefined | false;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = pane!.doc.createElementNS(HTML, tag) as HTMLElementTagNameMap[K];
  for (const [name, value] of Object.entries(attributes))
    node.setAttribute(name, value);
  for (const child of children) if (child) node.append(child);
  return node;
}

function text(id: FluentMessageId, args?: Record<string, string | number>) {
  return getString(id, args);
}

function id(name: string) {
  return config.addonRef + "-" + name;
}

function button(label: string, onClick: () => void, name: string) {
  const node = element("button", { id: id(name) }, label);
  node.addEventListener("click", onClick);
  return node;
}

function menu(
  name: string,
  options: [string, string][],
  value: string,
  label: string,
  onCommand: (value: string) => void,
) {
  const doc = pane!.doc;
  const list = doc.createXULElement("menulist") as XULElement & {
    value: string;
  };
  list.id = id(name);
  list.setAttribute("native", "true");
  list.setAttribute("aria-label", label);
  const popup = doc.createXULElement("menupopup");
  for (const [optionValue, optionLabel] of options) {
    const item = doc.createXULElement("menuitem");
    item.setAttribute("value", optionValue);
    item.setAttribute("label", optionLabel);
    popup.append(item);
  }
  list.append(popup);
  list.value = value;
  list.addEventListener("command", () => onCommand(list.value));
  return list;
}

function checkbox(
  name: string,
  label: string,
  checked: boolean,
  onChange: (checked: boolean) => void,
) {
  const input = element("input", { type: "checkbox", id: id(name) });
  input.checked = checked;
  input.addEventListener("change", () => onChange(input.checked));
  return element("label", { style: "display: block" }, input, " " + label);
}

function field(
  name: string,
  label: string,
  value: string,
  placeholder: string,
  onChange: (value: string) => void,
) {
  const input = element("input", {
    type: "text",
    id: id(name),
    placeholder,
    style: "width: 100%; box-sizing: border-box",
  });
  input.value = value;
  input.addEventListener("change", () => onChange(input.value.trim()));
  return element(
    "label",
    { style: "display: block; margin-block: 0.4em" },
    label,
    element("br"),
    input,
  );
}

// Settings changes -------------------------------------------------------

/**
 * A setting that changes what members restore: stop a running operation at
 * its next guarded step, forget the applied snapshot, and restore again.
 * A prepared publication no longer matches either.
 */
function changed() {
  addon.data.settingsRevision++;
  addon.data.lastApplied = undefined;
  addon.data.git = {};
  if (addon.data.publication.prepared)
    setPublication({
      prepared: undefined,
      message: text("preview-stale-settings"),
    });
  if (resolveGroup(false)) void requestRestoration();
}

function gitRelevant(admin: boolean) {
  if (!gitDelivery) return false;
  return admin ? !!getPref("publishToGit") : true;
}

function setURL(value: string, input?: HTMLInputElement) {
  if (value === getPref("gitURL")) return;
  const pending = readPending();
  if (pending && pending.url !== value) {
    if (
      !Services.prompt.confirm(
        pane!.doc.defaultView as unknown as mozIDOMWindowProxy,
        config.addonName,
        text("pending-discard-on-url", { tag: pending.tag }),
      )
    ) {
      if (input) input.value = String(getPref("gitURL"));
      return;
    }
    void discardPending();
  }
  setPref("gitURL", value);
  changed();
  startDetection();
}

// Detection --------------------------------------------------------------

function startDetection() {
  const run = ++detectionRun;
  addon.data.detection = { running: true };
  renderDetection();
  void detect().then(
    (result) => {
      if (run !== detectionRun) return;
      addon.data.detection = { running: false, result };
      render();
    },
    (error) => {
      if (run !== detectionRun) return;
      Zotero.logError(
        error instanceof Error ? error : new Error(String(error)),
      );
      addon.data.detection = { running: false, error: String(error) };
      render();
    },
  );
}

function detectionLines(): string[] {
  const state = addon.data.detection;
  if (!state) return [];
  if (state.running) return [text("detecting")];
  if (state.error) return [text("operation-failed"), state.error];
  const result = state.result!;
  const lines: string[] = [];
  if (!result.git) {
    const override = String(getPref("gitExecutable") || "").trim();
    return [gitMessage(new GitMissing(override || undefined))];
  }
  lines.push(
    text("detected-git", {
      version: result.git.version,
      path: result.git.path,
    }),
  );
  if (result.urlProblem)
    return [...lines, gitMessage(new GitSetupError(result.urlProblem))];
  const url = parseRepositoryURL(String(getPref("gitURL")));
  if (!("problem" in url) && url.kind === "https") {
    lines.push(
      result.helpers.length
        ? text("detected-helpers", { helpers: result.helpers.join(", ") })
        : text("detected-no-helper"),
    );
    if (result.helperSelector) lines.push(text("detected-helper-selector"));
    if (result.accounts.length)
      lines.push(
        text("detected-accounts", {
          accounts: result.accounts
            .map((account) =>
              account.stored
                ? account.name
                : text("account-no-credential", { name: account.name }),
            )
            .join(", "),
        }),
      );
    lines.push(
      result.credential
        ? text("detected-credential", {
            account: result.credential.account || "?",
          })
        : text("detected-no-credential", { url: url.url }),
    );
  }
  if (result.access?.ok)
    lines.push(
      result.access.newest
        ? text("detected-access", {
            count: result.access.tags,
            tag: result.access.newest,
          })
        : text("detected-access-empty"),
    );
  else if (result.access)
    lines.push(
      gitMessage(
        new GitError(
          result.access.detail,
          result.access.failure,
          result.access.detail,
        ),
      ),
    );
  return lines;
}

function renderDetection() {
  const output = pane?.root.querySelector("#" + id("git-detection"));
  if (output) output.textContent = detectionLines().join("\n");
}

// Sections ---------------------------------------------------------------

function renderAccount() {
  const username = String(getPref("gitUsername") || "");
  const accounts = (addon.data.detection?.result?.accounts || []).map(
    (account) => account.name,
  );
  if (username && !accounts.includes(username)) accounts.push(username);
  const options: [string, string][] = [
    ["", text("account-default")],
    ...accounts.map((name): [string, string] => [name, name]),
    ["*other*", text("account-other")],
  ];
  const list = menu(
    "git-account",
    options,
    username,
    text("account-label"),
    (value) => {
      let next = value;
      if (value === "*other*") {
        const entered = { value: username };
        if (
          !Services.prompt.prompt(
            pane!.doc.defaultView as unknown as mozIDOMWindowProxy,
            config.addonName,
            text("account-prompt"),
            entered,
            null as unknown as string,
            { value: false },
          )
        ) {
          list.value = username;
          return;
        }
        next = entered.value.trim();
        if (next && !isAccountName(next)) {
          list.value = username;
          return;
        }
      }
      if (next === getPref("gitUsername")) {
        list.value = next;
        return;
      }
      setPref("gitUsername", next);
      changed();
      startDetection();
    },
  );
  return element(
    "div",
    { style: "margin-block: 0.4em" },
    element("label", { for: id("git-account") }, text("account-label")),
    element("br"),
    list,
    " ",
    button(text("detect-button"), startDetection, "git-detect"),
  );
}

function renderPending() {
  const pending = readPending();
  if (!pending) return undefined;
  return element(
    "div",
    { id: id("git-pending") },
    element(
      "p",
      {},
      text("pending-release", { tag: pending.tag, url: pending.url }),
    ),
    button(
      text("retry-push"),
      () => void runAction("retry-push"),
      "git-retry-push",
    ),
    " ",
    button(
      text("discard-push"),
      () => {
        if (
          Services.prompt.confirm(
            pane!.doc.defaultView as unknown as mozIDOMWindowProxy,
            config.addonName,
            text("discard-push-confirm", { tag: pending.tag }),
          )
        )
          void runAction("discard-push");
      },
      "git-discard",
    ),
  );
}

function renderGit(admin: boolean) {
  const executable = String(getPref("gitExecutable") || "");
  const details = element(
    "details",
    {},
    element("summary", {}, text("executable-heading")),
    field(
      "git-executable",
      text("executable-label"),
      executable,
      text("executable-placeholder"),
      (value) => {
        if (value === getPref("gitExecutable")) return;
        setPref("gitExecutable", value);
        forgetGit();
        changed();
        startDetection();
      },
    ),
  );
  if (executable) details.setAttribute("open", "true");
  const urlField = field(
    "git-url",
    text("url-label"),
    String(getPref("gitURL") || ""),
    text("url-placeholder"),
    (value) => setURL(value, urlField.querySelector("input")!),
  );
  return element(
    "section",
    { id: id("git") },
    element("h3", {}, text("git-heading")),
    element(
      "p",
      {},
      text(admin ? "git-description-admin" : "git-description-member"),
    ),
    urlField,
    renderAccount(),
    element("p", {
      id: id("git-detection"),
      role: "status",
      style: "white-space: pre-wrap",
    }),
    admin && renderPending(),
    details,
  );
}

function render() {
  if (!pane) return;
  const { root } = pane;
  const admin = isAdministrator();
  pane.admin = admin;
  const caution = element(
    "p",
    { id: id("group-caution") },
    text("group-caution"),
  );
  const parts: Child[] = [element("h2", {}, text("delivery-heading"))];
  if (!gitDelivery) parts.push(caution);
  else if (admin) {
    parts.push(
      element("p", {}, text("destinations-label")),
      checkbox(
        "publish-to-group",
        text("destination-group"),
        !!getPref("publishToGroup"),
        (checked) => {
          setPref("publishToGroup", checked);
          changed();
          render();
        },
      ),
      checkbox(
        "publish-to-git",
        text("destination-git"),
        !!getPref("publishToGit"),
        (checked) => {
          setPref("publishToGit", checked);
          changed();
          render();
          if (checked && !addon.data.detection) startDetection();
        },
      ),
    );
    if (getPref("publishToGroup")) parts.push(caution);
    if (getPref("publishToGit"))
      parts.push(element("p", {}, text("git-ruleset")));
  } else {
    parts.push(
      element("label", { for: id("delivery-path") }, text("path-label")),
      element("br"),
      menu(
        "delivery-path",
        [
          ["group", text("path-group")],
          ["git", text("path-git")],
        ],
        deliveryPath(),
        text("path-label"),
        (value) => {
          if (value === deliveryPath()) return;
          setPref("deliveryPath", value === "git" ? "git" : "group");
          changed();
          render();
        },
      ),
    );
    if (deliveryPath() === "group") parts.push(caution);
  }
  if (gitRelevant(admin)) parts.push(renderGit(admin));
  root.replaceChildren(...parts.filter((part): part is Node | string => !!part));
  renderDetection();
}

/**
 * Builds the section when the pane loads and rebuilds it when the selected
 * group or its isAdmin changes. Detection runs when the section first shows
 * the repository settings.
 */
export function refreshDeliverySection() {
  const win = addon.data.prefsWindow;
  if (!win || win.closed) return;
  const root = win.document.getElementById(ROOT_ID) as HTMLElement | null;
  if (!root) return;
  const fresh = !pane || pane.root !== root;
  pane = { doc: win.document, root, admin: false };
  addon.data.deliveryListener = render;
  render();
  if (fresh && gitRelevant(pane.admin)) startDetection();
}

export function detachDelivery() {
  pane = undefined;
  detectionRun++;
  addon.data.deliveryListener = undefined;
}
