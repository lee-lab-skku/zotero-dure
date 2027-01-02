import { config } from "../../package.json";
import { getString } from "../utils/locale";
import type { FluentMessageId } from "../../typings/i10n";
import {
  isAdministrator,
  isPublisher,
  savePolicy,
  storedPolicy,
} from "./configuration";
import { getAddonManager, type AddonRecord } from "./addons";
import { listBetterBibtexFiles } from "./betterBibtex";
import { actionTitle, readActions } from "./actions";
import {
  PROTECTIONS,
  protectionFor,
  type PreferenceValue,
  type Protection,
} from "./policy";
import {
  addonNotShared,
  checkBranch,
  checkFileName,
  checkID,
  checkKey,
  decidePreference,
  emptyPolicy,
  isEmptyPolicy,
  overlaps,
  protectionsWithin,
  selectsAddon,
  validatePolicy,
  type BranchRule,
  type FileEntry,
  type IDEntry,
  type Mode,
  type Policy,
  type PreferenceDecision,
  PolicyError,
} from "./publicationPolicy";
import { isUnchanged } from "./preview";
import {
  describeVersions,
  requestRestoration,
  runAction,
  setPublication,
} from "./ui";
import type { ZoteroVersions } from "./zoteroVersions";
import { runsOutside, type DestinationComparison } from "./snapshot";

/*
 * The administrator's policy editor and publication preview in the settings
 * pane. It exists only while the selected group's isAdmin is true. Decisions
 * and comparisons come from publicationPolicy.ts and preview.ts; this module
 * only renders them and turns edits into validated, saved policies.
 */

const HTML = "http://www.w3.org/1999/xhtml";
const ROOT_ID = config.addonRef + "-admin";

interface Installed {
  addons: { id: string; name: string }[];
  styles: { id: string; title: string }[];
  translators: { id: string; title: string }[];
  /** Data files in this profile's `better-bibtex` folder, by name. */
  betterBibtexFiles: string[];
  /** Actions of the Actions & Tags plugin. */
  actions: { id: string; title: string }[];
}

interface Editor {
  doc: Document;
  root: HTMLElement;
  policy: Policy;
  invalid?: string;
  installed?: Installed;
}
let editor: Editor | undefined;

// Element helpers -------------------------------------------------------

type Child = Node | string | undefined | false;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = editor!.doc.createElementNS(
    HTML,
    tag,
  ) as HTMLElementTagNameMap[K];
  for (const [name, value] of Object.entries(attributes))
    node.setAttribute(name, value);
  for (const child of children) if (child) node.append(child);
  return node;
}

function text(id: FluentMessageId, args?: Record<string, string | number>) {
  return getString(id, args);
}

function code(value: string) {
  return element("code", {}, value);
}

function note(content: Child, ...rest: Child[]) {
  return element(
    "div",
    { class: "note", style: "color: GrayText" },
    content,
    ...rest,
  );
}

function button(label: string, onClick: () => void, attributes = {}) {
  const node = element("button", attributes, label);
  node.addEventListener("click", onClick);
  return node;
}

function textInput(
  value: string,
  placeholder: string,
  onChange: (value: string) => void,
  attributes: Record<string, string> = {},
) {
  const node = element("input", {
    type: "text",
    placeholder,
    "aria-label": placeholder,
    ...attributes,
  });
  node.value = value;
  node.addEventListener("change", () => onChange(node.value));
  return node;
}

function menu(
  options: [string, string][],
  value: string,
  label: string,
  onCommand: (value: string) => void,
) {
  const doc = editor!.doc;
  const list = doc.createXULElement("menulist") as XULElement & {
    value: string;
  };
  list.setAttribute("native", "true");
  list.setAttribute("aria-label", label);
  const popup = doc.createXULElement("menupopup");
  for (const [optionValue, optionLabel] of options) {
    const item = doc.createXULElement("menuitem");
    item.setAttribute("value", optionValue);
    item.setAttribute("label", optionLabel);
    if (optionValue === value) item.setAttribute("selected", "true");
    popup.append(item);
  }
  list.append(popup);
  list.addEventListener("command", () => onCommand(list.value));
  return list;
}

function errorSlot() {
  return element("div", { role: "alert", class: "error", style: "color: red" });
}

function reasonOf(entry: { reason?: string }) {
  return entry.reason || "";
}

// Saving ----------------------------------------------------------------

/**
 * Saves a policy and, when that changes whether this profile publishes or
 * restores, updates the rest of the pane.
 */
function store(policy: Policy) {
  const before = isPublisher();
  savePolicy(policy);
  if (isPublisher() === before) return;
  // A restoration that is still running belongs to the role just left.
  addon.data.settingsRevision++;
  // The settings may have changed while the profile published, so a snapshot
  // applied before that does not count as applied.
  addon.data.lastApplied = undefined;
  addon.data.deliveryListener?.();
  addon.data.restorationListener?.();
  void requestRestoration();
}

/**
 * Applies an edit to a copy of the policy, validates it, and saves it. On a
 * validation error nothing is saved and the error appears in `slot`.
 */
function edit(
  mutate: (draft: Policy) => void,
  slot?: Element,
  rerender = true,
) {
  if (!editor) return false;
  const draft = JSON.parse(JSON.stringify(editor.policy)) as Policy;
  try {
    mutate(draft);
    const valid = validatePolicy(draft);
    store(valid);
    editor.policy = valid;
  } catch (error) {
    const message =
      error instanceof PolicyError ? error.message : String(error);
    if (slot) slot.textContent = message;
    return false;
  }
  if (slot) slot.textContent = "";
  // A saved policy makes an earlier preview stale.
  if (addon.data.publication.prepared)
    setPublication({ prepared: undefined, message: text("preview-stale") });
  if (rerender) render();
  else renderPolicyStatus();
  return true;
}

function setReason<T extends { reason?: string }>(entry: T, value: string) {
  if (value.trim()) entry.reason = value.trim();
  else delete entry.reason;
}

// Decisions in words ----------------------------------------------------

function withReason(message: string, reason?: string) {
  return reason ? text("with-reason", { message, reason }) : message;
}

export function describeProtection(protection: Protection) {
  switch (protection.kind) {
    case "key":
      return protection.match;
    case "branch":
      return protection.match + ".*";
    case "pattern":
      return text("protection-pattern", { pattern: protection.match });
    case "outside":
      return text("protection-outside", { branch: protection.match });
  }
}

export function describeDecision(decision: PreferenceDecision) {
  switch (decision.kind) {
    case "protected":
      return text("decision-protected", { reason: decision.protection.reason });
    case "not-covered":
      return text("decision-not-covered");
    case "listed":
      return withReason(
        text("decision-listed", { branch: decision.rule.branch }),
        decision.entry.reason || decision.rule.reason,
      );
    // The rule's reason explains what it publishes, not what it leaves out.
    case "not-listed":
      return text("decision-not-listed", { branch: decision.rule.branch });
    case "excluded":
      return withReason(
        text("decision-excluded", { branch: decision.rule.branch }),
        decision.entry.reason || decision.rule.reason,
      );
    case "not-excluded":
      return withReason(
        text("decision-not-excluded", { branch: decision.rule.branch }),
        decision.rule.reason,
      );
  }
}

function modeLabels(kind: "keys" | "addons"): [Mode, string][] {
  return [
    [
      "include",
      text(kind === "keys" ? "mode-include-keys" : "mode-include-addons"),
    ],
    [
      "exclude",
      text(kind === "keys" ? "mode-exclude-keys" : "mode-exclude-addons"),
    ],
  ];
}

/** A value in a table cell, kept wide enough that short values stay whole. */
function valueCell(value: PreferenceValue) {
  return element(
    "code",
    { style: "display: inline-block; min-width: 6ch" },
    formatValue(value),
  );
}

export function formatValue(value: PreferenceValue) {
  const shown = JSON.stringify(value);
  return shown.length > 120 ? shown.slice(0, 117) + "…" : shown;
}

/** What members get for an add-on record. */
function describeAddon(record: AddonRecord) {
  return record.autoUpdate === "off"
    ? text("addon-exact", { version: record.version })
    : text(record.autoUpdate === "on" ? "addon-follow-on" : "addon-follow");
}

// Preferences -----------------------------------------------------------

function renderRule(rule: BranchRule, children: Map<string, BranchRule[]>) {
  const policy = editor!.policy;
  const find = (draft: Policy) =>
    draft.preferences.find((item) => item.branch === rule.branch)!;
  const { narrower, shadowed } = overlaps(policy, rule);
  const keyError = errorSlot();
  const keyInput = textInput("", text("key-placeholder"), () => {}, {
    class: "add-key",
  });
  const addKey = () =>
    edit((draft) => {
      const key = keyInput.value.trim();
      checkKey(key, "key");
      find(draft).keys.push({ key });
    }, keyError);
  keyInput.addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key === "Enter") addKey();
  });

  const item = element(
    "li",
    { class: "rule", "data-branch": rule.branch },
    element(
      "div",
      {
        style:
          "display: flex; gap: 0.5em; align-items: center; flex-wrap: wrap",
      },
      element("strong", {}, code(rule.branch)),
      menu(modeLabels("keys"), rule.mode, text("mode-label"), (value) =>
        edit((draft) => {
          find(draft).mode = value as Mode;
        }),
      ),
      button(text("remove-rule"), () =>
        edit((draft) => {
          draft.preferences = draft.preferences.filter(
            (entry) => entry.branch !== rule.branch,
          );
        }),
      ),
    ),
    textInput(
      reasonOf(rule),
      text("rule-reason-placeholder"),
      (value) =>
        edit((draft) => setReason(find(draft), value), undefined, false),
      { class: "rule-reason", style: "width: 100%; box-sizing: border-box" },
    ),
  );
  // A broad branch can contain many protections, so they stay collapsed.
  const locks = protectionsWithin(rule.branch);
  const containing = locks.find(
    (protection) => !protection.match.startsWith(rule.branch + "."),
  );
  if (containing)
    item.append(note(text("locked-branch", { reason: containing.reason })));
  else if (locks.length)
    item.append(
      element(
        "details",
        { class: "locks" },
        element("summary", {}, text("locked-summary", { count: locks.length })),
        element(
          "ul",
          {},
          ...locks.map((protection) =>
            element(
              "li",
              {},
              code(describeProtection(protection)),
              " — ",
              protection.reason,
            ),
          ),
        ),
      ),
    );
  if (narrower.length)
    item.append(
      note(
        text("narrower-rules", {
          branches: narrower.map((entry) => entry.branch).join(", "),
        }),
      ),
    );
  const keys = element("ul", { class: "keys" });
  for (const entry of rule.keys) {
    const full = rule.branch + "." + entry.key;
    const winner = shadowed.find((item) => item.entry === entry)?.winner;
    const protection = protectionFor(full);
    keys.append(
      element(
        "li",
        { "data-key": entry.key },
        element(
          "div",
          { style: "display: flex; gap: 0.5em; align-items: center" },
          code(entry.key),
          textInput(
            reasonOf(entry),
            text("key-reason-placeholder"),
            (value) =>
              edit(
                (draft) =>
                  setReason(
                    find(draft).keys.find((item) => item.key === entry.key)!,
                    value,
                  ),
                undefined,
                false,
              ),
            { style: "flex: 1" },
          ),
          button(text("remove-key"), () =>
            edit((draft) => {
              const target = find(draft);
              target.keys = target.keys.filter(
                (item) => item.key !== entry.key,
              );
            }),
          ),
        ),
        winner && note(text("key-shadowed", { branch: winner.branch })),
        protection && note(text("locked-key", { reason: protection.reason })),
      ),
    );
  }
  if (!rule.keys.length)
    keys.append(
      element(
        "li",
        {},
        note(
          text(rule.mode === "include" ? "no-keys-include" : "no-keys-exclude"),
        ),
      ),
    );
  item.append(
    keys,
    element(
      "div",
      { style: "display: flex; gap: 0.5em; align-items: center" },
      keyInput,
      button(text("add-key"), addKey),
    ),
    keyError,
  );
  const nested = children.get(rule.branch);
  if (nested?.length) item.append(renderRuleList(nested, children));
  return item;
}

function renderRuleList(
  rules: BranchRule[],
  children: Map<string, BranchRule[]>,
) {
  const list = element("ul", { class: "rules" });
  for (const rule of rules) list.append(renderRule(rule, children));
  return list;
}

function addRule(branch: string, slot?: Element) {
  return edit((draft) => {
    checkBranch(branch, "branch");
    if (draft.preferences.some((rule) => rule.branch === branch))
      throw new PolicyError("branch", `a rule for "${branch}" already exists`);
    draft.preferences.push({ branch, mode: "include", keys: [] });
  }, slot);
}

function renderPreferences() {
  const policy = editor!.policy;
  // Nest each rule under the nearest rule whose branch contains it.
  const sorted = [...policy.preferences].sort((a, b) =>
    a.branch.localeCompare(b.branch),
  );
  const children = new Map<string, BranchRule[]>();
  for (const rule of sorted) {
    const parent = sorted
      .filter((other) => rule.branch.startsWith(other.branch + "."))
      .sort((a, b) => b.branch.length - a.branch.length)[0];
    const key = parent ? parent.branch : "";
    children.set(key, [...(children.get(key) || []), rule]);
  }
  const section = element(
    "section",
    { id: config.addonRef + "-policy-preferences" },
    element("h3", {}, text("preferences-heading")),
    element("p", {}, text("preferences-description")),
  );
  if (sorted.length)
    section.append(renderRuleList(children.get("") || [], children));
  else section.append(note(text("no-rules")));

  const branchError = errorSlot();
  const branchInput = textInput("", text("branch-placeholder"), () => {}, {
    id: config.addonRef + "-new-branch",
    style: "flex: 1",
  });
  const add = () => {
    if (addRule(branchInput.value.trim(), branchError)) branchInput.value = "";
  };
  branchInput.addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key === "Enter") add();
  });
  const checkOutput = element("div", { role: "status" });
  const checkInput = textInput(
    "",
    text("check-placeholder"),
    (value) => {
      const key = value.trim();
      checkOutput.textContent = key
        ? describeDecision(decidePreference(editor!.policy, key))
        : "";
    },
    { style: "flex: 1" },
  );
  section.append(
    element(
      "div",
      { style: "display: flex; gap: 0.5em; align-items: center" },
      branchInput,
      button(text("add-rule"), add, { id: config.addonRef + "-add-rule" }),
    ),
    branchError,
    element(
      "div",
      {
        style:
          "display: flex; gap: 0.5em; align-items: center; margin-top: 0.5em",
      },
      checkInput,
    ),
    checkOutput,
    element(
      "details",
      {},
      element("summary", {}, text("protections-heading")),
      element(
        "ul",
        {},
        ...PROTECTIONS.map((protection) =>
          element(
            "li",
            {},
            code(describeProtection(protection)),
            " — ",
            protection.reason,
          ),
        ),
      ),
    ),
  );
  return section;
}

// Add-ons, styles, translators, and data files ------------------------

/**
 * A list of selected entries, each with its reason and a remove button.
 * `keyOf` gives an entry's ID, or a data file's name.
 */
function renderIDList<T extends { reason?: string }>(
  entries: T[],
  keyOf: (entry: T) => string,
  label: (id: string) => string,
  update: (mutate: (entries: T[]) => T[] | void) => void,
  saveReason: (id: string, value: string) => void,
) {
  const list = element("ul", {});
  for (const entry of entries) {
    const id = keyOf(entry);
    list.append(
      element(
        "li",
        { "data-id": id },
        element(
          "div",
          { style: "display: flex; gap: 0.5em; align-items: center" },
          element("span", {}, label(id)),
          textInput(
            reasonOf(entry),
            text("key-reason-placeholder"),
            (value) => saveReason(id, value),
            { style: "flex: 1" },
          ),
          button(text("remove-entry"), () =>
            update((items) => items.filter((item) => keyOf(item) !== id)),
          ),
        ),
      ),
    );
  }
  if (!entries.length) list.append(element("li", {}, note(text("no-entries"))));
  return list;
}

const idOf = (entry: IDEntry) => entry.id;
const nameOf = (entry: FileEntry) => entry.name;

function renderAdder(
  available: { id: string; label: string }[],
  listed: string[],
  add: (id: string, slot: Element) => void,
) {
  const choices = available.filter((item) => !listed.includes(item.id));
  const slot = errorSlot();
  let chosen = choices[0]?.id || "";
  const list = menu(
    choices.map((item) => [item.id, item.label]),
    chosen,
    text("add-installed"),
    (value) => {
      chosen = value;
    },
  );
  if (!choices.length) list.setAttribute("disabled", "true");
  return element(
    "div",
    {},
    element(
      "div",
      { style: "display: flex; gap: 0.5em; align-items: center" },
      list,
      button(text("add-installed"), () => chosen && add(chosen, slot)),
    ),
    slot,
  );
}

function labelFor(items: { id: string; name?: string; title?: string }[]) {
  return (id: string) => {
    const item = items.find((entry) => entry.id === id);
    const name = item?.name || item?.title;
    return name ? `${name} (${id})` : id;
  };
}

function renderAddons() {
  const policy = editor!.policy;
  const installed = editor!.installed?.addons || [];
  const update = (mutate: (entries: IDEntry[]) => IDEntry[] | void) =>
    edit((draft) => {
      draft.addons.ids = mutate(draft.addons.ids) || draft.addons.ids;
    });
  return element(
    "section",
    { id: config.addonRef + "-policy-addons" },
    element("h3", {}, text("addons-heading")),
    element(
      "div",
      { style: "display: flex; gap: 0.5em; align-items: center" },
      menu(
        modeLabels("addons"),
        policy.addons.mode,
        text("mode-label"),
        (value) =>
          edit((draft) => {
            draft.addons.mode = value as Mode;
          }),
      ),
    ),
    textInput(
      reasonOf(policy.addons),
      text("rule-reason-placeholder"),
      (value) =>
        edit((draft) => setReason(draft.addons, value), undefined, false),
      { style: "width: 100%; box-sizing: border-box" },
    ),
    note(text("addons-description")),
    renderIDList(
      policy.addons.ids,
      idOf,
      labelFor(installed),
      update,
      (id, value) =>
        edit(
          (draft) =>
            setReason(
              draft.addons.ids.find((item) => item.id === id)!,
              value,
            ),
          undefined,
          false,
        ),
    ),
    renderAdder(
      installed.map((item) => ({
        id: item.id,
        label: labelFor(installed)(item.id),
      })),
      policy.addons.ids.map(idOf),
      (id, slot) =>
        edit((draft) => {
          checkID(id);
          draft.addons.ids.push({ id });
        }, slot),
    ),
  );
}

function renderResources(kind: "styles" | "translators" | "actions") {
  const policy = editor!.policy;
  const installed = editor!.installed?.[kind] || [];
  const label = labelFor(installed);
  return element(
    "section",
    { id: config.addonRef + "-policy-" + kind },
    element(
      "h3",
      {},
      text(`${kind}-heading`),
    ),
    note(
      text(`${kind}-description`),
    ),
    ...(kind === "actions" ? sectionAddonNote(kind) : []),
    renderIDList(
      policy[kind],
      idOf,
      label,
      (mutate) =>
        edit((draft) => {
          draft[kind] = mutate(draft[kind]) || draft[kind];
        }),
      (id, value) =>
        edit(
          (draft) =>
            setReason(
              draft[kind].find((item) => item.id === id)!,
              value,
            ),
          undefined,
          false,
        ),
    ),
    renderAdder(
      [...installed]
        .sort((a, b) => a.title.localeCompare(b.title))
        .map((item) => ({ id: item.id, label: label(item.id) })),
      policy[kind].map(idOf),
      (id, slot) =>
        edit((draft) => {
          checkID(id);
          draft[kind].push({ id });
        }, slot),
    ),
  );
}

/**
 * A note that members may lack the add-on for the selected files or actions.
 * `published` are the add-ons that the policy or a preview publishes.
 */
function addonNote(
  kind: "betterBibtexFiles" | "actions",
  selected: unknown[],
  published: { id: string }[],
) {
  const name = addonNotShared(kind, selected, published);
  return name
    ? [element("p", { class: "addon-not-shared" }, text("addon-not-shared", { name }))]
    : [];
}

/** The same for a section of the editor, once the add-ons are known. */
function sectionAddonNote(kind: "betterBibtexFiles" | "actions") {
  const { policy, installed } = editor!;
  return installed
    ? addonNote(
        kind,
        policy[kind],
        installed.addons.filter(({ id }) => selectsAddon(policy, id)),
      )
    : [];
}

function renderBetterBibtexFiles() {
  const policy = editor!.policy;
  const found = editor!.installed?.betterBibtexFiles || [];
  return element(
    "section",
    { id: config.addonRef + "-policy-better-bibtex-files" },
    element("h3", {}, text("better-bibtex-files-heading")),
    note(text("better-bibtex-files-description")),
    ...sectionAddonNote("betterBibtexFiles"),
    renderIDList(
      policy.betterBibtexFiles,
      nameOf,
      (name) => name,
      (mutate) =>
        edit((draft) => {
          draft.betterBibtexFiles =
            mutate(draft.betterBibtexFiles) || draft.betterBibtexFiles;
        }),
      (name, value) =>
        edit(
          (draft) =>
            setReason(
              draft.betterBibtexFiles.find((item) => item.name === name)!,
              value,
            ),
          undefined,
          false,
        ),
    ),
    renderAdder(
      found.map((name) => ({ id: name, label: name })),
      policy.betterBibtexFiles.map(nameOf),
      (name, slot) =>
        edit((draft) => {
          checkFileName(name);
          draft.betterBibtexFiles.push({ name });
        }, slot),
    ),
  );
}

// Zotero versions -------------------------------------------------------

/** A note when this profile's own Zotero is outside the chosen versions. */
function ownVersionNote(versions?: ZoteroVersions) {
  return versions && runsOutside(versions)
    ? [
        element(
          "p",
          { class: "own-version-outside" },
          text("own-version-outside", { version: Zotero.version }),
        ),
      ]
    : [];
}

function renderZoteroVersions() {
  const versions = editor!.policy.zoteroVersions;
  const slot = errorSlot();
  const own = element("div", {}, ...ownVersionNote(versions));
  // Both bounds are saved together, so that moving the range never has to
  // pass through one whose bounds are out of order. Only the note is drawn
  // again: a change is saved when its field loses the focus, and rebuilding
  // the editor then would remove the other bound just as a Tab or a click
  // moves the focus to it.
  const save = () => {
    const [min, max] = [minimum.value.trim(), maximum.value.trim()];
    const saved = edit(
      (draft) => {
        if (min || max)
          draft.zoteroVersions = {
            ...(min ? { min } : {}),
            ...(max ? { max } : {}),
          };
        else delete draft.zoteroVersions;
      },
      slot,
      false,
    );
    if (!saved || !editor) return;
    [minimum.value, maximum.value] = [min, max];
    own.replaceChildren(...ownVersionNote(editor.policy.zoteroVersions));
  };
  const minimum = textInput(
    versions?.min ?? "",
    text("versions-min-placeholder"),
    save,
    { id: config.addonRef + "-min-version" },
  );
  const maximum = textInput(
    versions?.max ?? "",
    text("versions-max-placeholder"),
    save,
    { id: config.addonRef + "-max-version" },
  );
  return element(
    "section",
    { id: config.addonRef + "-policy-zotero-versions" },
    element("h3", {}, text("versions-heading")),
    note(text("versions-description")),
    element(
      "div",
      { style: "display: flex; gap: 0.5em; align-items: center" },
      minimum,
      "–",
      maximum,
    ),
    slot,
    own,
  );
}

// Preview and comparison -----------------------------------------------

function table(headers: string[], rows: Child[][]) {
  return element(
    "table",
    { style: "border-collapse: collapse; width: 100%" },
    element(
      "thead",
      {},
      element(
        "tr",
        {},
        ...headers.map((header) =>
          element(
            "th",
            { style: "text-align: start; padding-inline-end: 1em" },
            header,
          ),
        ),
      ),
    ),
    element(
      "tbody",
      {},
      ...rows.map((row) =>
        element(
          "tr",
          {},
          ...row.map((cell) =>
            element(
              "td",
              {
                style:
                  "vertical-align: top; padding-inline-end: 1em; overflow-wrap: anywhere",
              },
              cell,
            ),
          ),
        ),
      ),
    ),
  );
}

function bulletList(items: Child[]) {
  return items.length
    ? element("ul", {}, ...items.map((item) => element("li", {}, item)))
    : note(text("none"));
}

function renderPreview() {
  const prepared = addon.data.publication.prepared;
  const container = element("div", { id: config.addonRef + "-preview" });
  if (!prepared) return container;
  const {
    preferences,
    addons,
    styles,
    translators,
    betterBibtexFiles,
    actions,
  } = prepared.preview;
  const versions = prepared.content.zoteroVersions;
  if (prepared.empty)
    container.append(
      element(
        "p",
        { class: "empty-policy" },
        text(prepared.empty === "policy" ? "policy-empty" : "content-empty"),
      ),
    );
  container.append(
    element(
      "h3",
      {},
      text("preview-preferences", { count: preferences.published.length }),
    ),
    preferences.published.length
      ? table(
          [
            text("column-preference"),
            text("column-value"),
            text("column-decision"),
          ],
          preferences.published.map((entry) => [
            code(entry.key),
            valueCell(entry.value),
            entry.atDefault
              ? text("decision-at-default", {
                  decision: describeDecision(entry.decision),
                })
              : describeDecision(entry.decision),
          ]),
        )
      : note(text("none")),
    element(
      "h3",
      {},
      text("preview-withheld", { count: preferences.withheld.length }),
    ),
    preferences.withheld.length
      ? table(
          [text("column-preference"), text("column-decision")],
          preferences.withheld.map((entry) => [
            code(entry.key),
            describeDecision(entry.decision),
          ]),
        )
      : note(text("none")),
    element(
      "details",
      {},
      element(
        "summary",
        {},
        text("preview-uncovered", { count: preferences.uncovered.length }),
      ),
      preferences.uncovered.length
        ? table(
            [text("column-preference"), text("column-value"), ""],
            preferences.uncovered.map((entry) => {
              const branch = entry.key.slice(0, entry.key.lastIndexOf("."));
              return [
                code(entry.key),
                valueCell(entry.value),
                editor!.policy.preferences.some(
                  (rule) => rule.branch === branch,
                )
                  ? ""
                  : button(text("add-rule-for", { branch }), () =>
                      addRule(branch),
                    ),
              ];
            }),
          )
        : note(text("none")),
    ),
    element("h3", {}, text("preview-addons")),
    bulletList([
      ...addons.published.map((entry) =>
        entry.newest
          ? text("addon-published-newest", {
              name: entry.name,
              rule: describeAddon(entry.record),
              version: entry.version,
              newest: entry.newest,
            })
          : text("addon-published", {
              name: entry.name,
              rule: describeAddon(entry.record),
            }),
      ),
      ...addons.unavailable.map((entry) =>
        text(
          entry.autoUpdate === "off" ? "addon-blocked" : "addon-unavailable",
          { name: entry.name, problem: entry.problem },
        ),
      ),
      ...addons.missing.map((entry) =>
        text("resource-missing", { id: entry.id }),
      ),
      ...addons.unselected.map((entry) =>
        text(
          entry.decision.kind === "excluded"
            ? "addon-excluded"
            : "addon-not-listed",
          {
            name: entry.name,
          },
        ),
      ),
    ]),
    element("h3", {}, text("preview-styles")),
    bulletList([
      ...styles.published.map((entry) => `${entry.title} (${entry.id})`),
      ...styles.missing.map((entry) =>
        text("resource-missing", { id: entry.id }),
      ),
    ]),
    element("h3", {}, text("preview-translators")),
    bulletList([
      ...translators.published.map((entry) => `${entry.title} (${entry.id})`),
      ...translators.missing.map((entry) =>
        text("resource-missing", { id: entry.id }),
      ),
    ]),
    element("h3", {}, text("preview-better-bibtex-files")),
    ...addonNote(
      "betterBibtexFiles",
      betterBibtexFiles.published,
      addons.published,
    ),
    bulletList([
      ...betterBibtexFiles.published.map((entry) =>
        text("file-published", {
          name: entry.name,
          size: entry.data.byteLength,
        }),
      ),
      ...betterBibtexFiles.unavailable.map((entry) =>
        text("file-unavailable", { name: entry.name, problem: entry.problem }),
      ),
      ...betterBibtexFiles.missing.map((entry) =>
        text("file-missing", { name: entry.name }),
      ),
    ]),
    element("h3", {}, text("actions-heading")),
    ...addonNote("actions", actions.published, addons.published),
    bulletList([
      ...actions.published.map((entry) => `${entry.title} (${entry.id})`),
      ...actions.missing.map((entry) =>
        text("resource-missing", { id: entry.id }),
      ),
    ]),
    element("h3", {}, text("versions-heading")),
    versions
      ? element("p", {}, describeVersions(versions))
      : note(text("none")),
    ...ownVersionNote(versions),
  );

  const comparisons = element("div", { id: config.addonRef + "-comparison" });
  for (const entry of prepared.destinations)
    comparisons.append(renderComparison(prepared, entry));
  container.append(comparisons);
  return container;
}

function renderComparison(
  prepared: NonNullable<typeof addon.data.publication.prepared>,
  entry: DestinationComparison,
) {
  const diff = entry.diff;
  const comparison = element(
    "section",
    {
      id: config.addonRef + "-comparison-" + entry.destination,
      class: "comparison",
    },
    element(
      "h3",
      {},
      entry.destination === "group"
        ? text("comparison-heading", { group: prepared.groupName })
        : text("comparison-heading-git"),
    ),
  );
  if (entry.previousTag)
    comparison.append(
      element(
        "p",
        {},
        text(
          entry.previousPending
            ? "comparison-release-pending"
            : "comparison-release",
          { tag: entry.previousTag },
        ),
      ),
    );
  if (entry.previousError)
    comparison.append(
      element(
        "p",
        {},
        text("comparison-unreadable", { error: entry.previousError }),
      ),
    );
  else if (!entry.previous)
    comparison.append(element("p", {}, text("comparison-first")));
  if (entry.upgradesFormat)
    comparison.append(element("p", {}, text("comparison-upgrades-format")));
  if (isUnchanged(diff))
    comparison.append(element("p", {}, text("comparison-unchanged")));
  else {
    const changes: Child[] = [
      ...diff.preferences.added.map((entry) =>
        text("change-added", {
          name: entry.key,
          value: formatValue(entry.value),
        }),
      ),
      ...diff.preferences.removed.map((entry) =>
        text("change-removed", {
          name: entry.key,
          value: formatValue(entry.value),
        }),
      ),
      ...diff.preferences.changed.map((entry) =>
        text("change-changed", {
          name: entry.key,
          before: formatValue(entry.before),
          after: formatValue(entry.after),
        }),
      ),
      ...diff.addons.added.map((entry) =>
        text("change-addon-added", {
          id: entry.id,
          rule: describeAddon(entry),
        }),
      ),
      ...diff.addons.removed.map((entry) =>
        text("change-addon-removed", { id: entry.id }),
      ),
      ...diff.addons.changed.map((entry) =>
        text("change-addon-changed", {
          id: entry.id,
          before: describeAddon(entry.before),
          after: describeAddon(entry.after),
        }),
      ),
      ...(
        ["styles", "translators", "betterBibtexFiles", "actions"] as const
      ).flatMap(
        (kind) => [
          ...diff[kind].added.map((id) =>
            text("change-resource-added", { id }),
          ),
          ...diff[kind].removed.map((id) =>
            text("change-resource-removed", { id }),
          ),
          ...diff[kind].changed.map((id) =>
            text("change-resource-changed", { id }),
          ),
        ],
      ),
      diff.zoteroVersions && describeVersionChange(diff.zoteroVersions),
    ].filter(Boolean);
    comparison.append(bulletList(changes));
  }
  return comparison;
}

function describeVersionChange({
  before,
  after,
}: NonNullable<DestinationComparison["diff"]["zoteroVersions"]>) {
  if (!after)
    return text("change-versions-removed", {
      before: describeVersions(before!),
    });
  return before
    ? text("change-versions-changed", {
        before: describeVersions(before),
        after: describeVersions(after),
      })
    : text("change-versions-added", { after: describeVersions(after) });
}

function renderPublication() {
  if (!editor) return;
  const { root } = editor;
  const status = root.querySelector(
    "#" + config.addonRef + "-publication-status",
  );
  if (status) status.textContent = addon.data.publication.message || "";
  root
    .querySelector("#" + config.addonRef + "-preview")
    ?.replaceWith(renderPreview());
  const publish = root.querySelector(
    "#" + config.addonRef + "-confirm-publish",
  ) as HTMLButtonElement | null;
  const { prepared } = addon.data.publication;
  if (publish)
    publish.disabled =
      !prepared || !!prepared.empty || !!prepared.blocked.length;
}

// Whole editor ----------------------------------------------------------

function renderPolicyStatus() {
  const status = editor?.root.querySelector(
    "#" + config.addonRef + "-policy-status",
  );
  if (!status || !editor) return;
  status.textContent = editor.invalid
    ? text("policy-invalid", { error: editor.invalid })
    : isEmptyPolicy(editor.policy)
      ? text("policy-empty")
      : text("policy-saved");
}

function render() {
  if (!editor) return;
  const { root } = editor;
  root.replaceChildren(
    element("h2", {}, text("editor-heading")),
    element("p", {}, text("editor-description")),
    element("p", {
      id: config.addonRef + "-policy-status",
      role: "status",
      style: "white-space: pre-wrap",
    }),
  );
  renderPolicyStatus();
  if (editor.invalid) {
    root.append(
      button(text("policy-reset"), () => {
        if (
          !Services.prompt.confirm(
            editor!.doc.defaultView as unknown as mozIDOMWindowProxy,
            config.addonName,
            text("policy-reset-confirm"),
          )
        )
          return;
        store(emptyPolicy());
        load();
      }),
    );
    return;
  }
  root.append(
    renderPreferences(),
    renderAddons(),
    renderResources("styles"),
    renderResources("translators"),
    renderBetterBibtexFiles(),
    renderResources("actions"),
    renderZoteroVersions(),
    element(
      "section",
      {},
      element("h2", {}, text("publication-heading")),
      element("p", {}, text("publication-description")),
      button(text("preview-button"), () => void runAction("preview"), {
        id: config.addonRef + "-preview-button",
      }),
      element("p", {
        id: config.addonRef + "-publication-status",
        role: "status",
        style: "white-space: pre-wrap",
      }),
      renderPreview(),
      button(text("publish-button"), () => void runAction("publish"), {
        id: config.addonRef + "-confirm-publish",
      }),
    ),
  );
  renderPublication();
}

function load() {
  if (!editor) return;
  const stored = storedPolicy();
  editor.invalid = stored.state === "invalid" ? stored.error : undefined;
  editor.policy = stored.state === "invalid" ? emptyPolicy() : stored.policy;
  render();
}

async function loadInstalled(): Promise<Installed> {
  const addons = (await getAddonManager().getAllAddons())
    .filter(
      (entry: { type: string; isSystem: boolean; isBuiltin: boolean }) =>
        entry.type === "extension" && !entry.isSystem && !entry.isBuiltin,
    )
    .map((entry: { id: string; name: string }) => ({
      id: entry.id,
      name: entry.name || entry.id,
    }));
  await Zotero.Styles.init();
  const styles = (
    Object.values(Zotero.Styles.getAll()) as {
      styleID: string;
      title: string;
    }[]
  ).map((style) => ({ id: style.styleID, title: style.title }));
  const translators = (
    (await Zotero.Translators.getAll()) as {
      translatorID: string;
      label: string;
    }[]
  ).map((translator) => ({
    id: translator.translatorID,
    title: translator.label,
  }));
  const betterBibtexFiles = await listBetterBibtexFiles();
  // A list of actions that cannot be read leaves the other pickers usable.
  let actions: { id: string; title: string }[] = [];
  try {
    actions = readActions().map((entry) => ({
      id: entry.id,
      title: actionTitle(entry),
    }));
  } catch (error) {
    Zotero.logError(error instanceof Error ? error : new Error(String(error)));
  }
  return { addons, styles, translators, betterBibtexFiles, actions };
}

/**
 * Shows the editor when the selected group's isAdmin is true and removes it
 * otherwise. Call it when the pane loads, the group changes, or a sync ends.
 */
export function refreshAdminSection() {
  const win = addon.data.prefsWindow;
  if (!win || win.closed) return;
  const doc = win.document;
  const existing = doc.getElementById(ROOT_ID);
  if (!addon.data.alive || !isAdministrator()) {
    existing?.remove();
    detachEditor();
    return;
  }
  const anchor = doc.getElementById(config.addonRef + "-admin-anchor");
  if (!anchor) return;
  // The policy belongs to the profile, not the group, so an editor that is
  // already shown stays as it is.
  if (existing && editor?.root === existing) return;
  let root = existing as HTMLElement | null;
  if (!root) {
    root = doc.createElementNS(HTML, "div") as HTMLElement;
    root.id = ROOT_ID;
    anchor.after(root);
  }
  editor = { doc, root, policy: emptyPolicy() };
  addon.data.publicationListener = renderPublication;
  load();
  const current = editor;
  void loadInstalled().then(
    (installed) => {
      if (editor !== current) return;
      current.installed = installed;
      if (!current.invalid) render();
    },
    (error) => Zotero.logError(error),
  );
  if (addon.data.previewOnOpen) {
    addon.data.previewOnOpen = false;
    void runAction("preview");
  }
}

export function detachEditor() {
  editor = undefined;
  addon.data.publicationListener = undefined;
}
