import { config } from "../../package.json";
import { getString } from "../utils/locale";
import type { FluentMessageId } from "../../typings/i10n";
import {
  confirmGroup,
  isConfirmed,
  isPublisher,
  resolveGroup,
} from "./configuration";
import {
  changesNothing,
  type AddonChange,
  type FileChanges,
} from "./restorationPreview";
import { formatValue } from "./policyEditor";
import { requestRestoration, runAction } from "./ui";

/*
 * What a profile that restores sees below the status: the changes that restoring would
 * make, and the button that confirms a newly selected group. The comparison
 * comes from restorationPreview.ts; this module only renders it.
 */

const HTML = "http://www.w3.org/1999/xhtml";
const ROOT_ID = config.addonRef + "-restoration";

let pane: { doc: Document; root: HTMLElement } | undefined;

function element(
  tag: string,
  attributes: Record<string, string>,
  ...children: (Node | string)[]
) {
  const node = pane!.doc.createElementNS(HTML, tag) as HTMLElement;
  for (const [name, value] of Object.entries(attributes))
    node.setAttribute(name, value);
  node.append(...children);
  return node;
}

function button(id: string, label: FluentMessageId, onClick: () => void) {
  const node = element(
    "button",
    { id: config.addonRef + "-" + id },
    getString(label),
  );
  node.addEventListener("click", onClick);
  return node;
}

function list(heading: FluentMessageId, items: string[]) {
  if (!items.length) return [];
  return [
    element("h4", {}, getString(heading)),
    element(
      "ul",
      { style: "overflow-wrap: anywhere" },
      ...items.map((item) => element("li", {}, item)),
    ),
  ];
}

function describeFiles({ added, replaced }: FileChanges) {
  return [
    ...added.map((name) => getString("restore-file-added", { name })),
    ...replaced.map((name) => getString("restore-file-changed", { name })),
  ];
}

function describeAddon(change: AddonChange) {
  const { name, action, before, after, autoUpdate } = change;
  const lines: string[] = [];
  if (action === "install")
    lines.push(
      after === undefined
        ? getString("restore-addon-install-newest", { name })
        : getString("restore-addon-install", { name, version: after }),
    );
  else if (action)
    lines.push(
      getString(`restore-addon-${action}`, {
        name,
        before: before!,
        after: after!,
      }),
    );
  if (autoUpdate)
    lines.push(
      getString("restore-addon-setting", {
        name,
        value: getString(`auto-update-${autoUpdate}`),
      }),
    );
  return lines;
}

function renderChanges() {
  const preview = addon.data.restorationPreview;
  if (!preview) return [];
  const heading = element(
    "h3",
    {},
    getString("restoration-heading", { group: preview.groupName }),
  );
  const { changes } = preview;
  if (!changes)
    return [heading, element("p", {}, getString("restoration-missing"))];
  if (changesNothing(changes))
    return [heading, element("p", {}, getString("restoration-none"))];
  return [
    heading,
    ...list(
      "preferences-heading",
      changes.preferences.map(({ key, before, after }) =>
        before === undefined
          ? getString("restore-preference-unset", {
              name: key,
              after: formatValue(after),
            })
          : getString("restore-preference", {
              name: key,
              before: formatValue(before),
              after: formatValue(after),
            }),
      ),
    ),
    ...list("addons-heading", changes.addons.flatMap(describeAddon)),
    ...list("styles-heading", describeFiles(changes.styles)),
    ...list("translators-heading", describeFiles(changes.translators)),
    ...list(
      "better-bibtex-files-heading",
      describeFiles(changes.betterBibtexFiles),
    ),
    ...list("actions-heading", describeFiles(changes.actions)),
  ];
}

function render() {
  if (!pane) return;
  const group = resolveGroup(false);
  if (!group || isPublisher(group)) {
    pane.root.replaceChildren();
    return;
  }
  pane.root.replaceChildren(
    ...(isConfirmed(group)
      ? [
          button(
            "preview-changes",
            "preview-changes-button",
            () => void runAction("preview-changes"),
          ),
          ...renderChanges(),
        ]
      : [
          ...renderChanges(),
          element("p", {}, getString("restoration-confirm")),
          button("apply", "apply-button", () => {
            confirmGroup();
            render();
            void requestRestoration();
          }),
        ]),
  );
}

/**
 * Shows the section in profiles that restore and empties it in one that
 * publishes. Call it when the pane loads, the group changes, or a sync ends.
 */
export function refreshRestorationSection() {
  const win = addon.data.prefsWindow;
  if (!win || win.closed) return;
  const root = win.document.getElementById(ROOT_ID) as HTMLElement | null;
  if (!root) return;
  const opened = pane?.root !== root;
  pane = { doc: win.document, root };
  addon.data.restorationListener = render;
  render();
  if (!opened) return;
  // A group left unconfirmed earlier needs its preview again.
  const group = resolveGroup(false);
  if (group && !isPublisher(group) && !isConfirmed(group))
    void requestRestoration();
}

export function detachRestoration() {
  pane = undefined;
  addon.data.restorationListener = undefined;
}
