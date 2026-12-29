import { config } from "../../package.json";
import { getPref } from "../utils/prefs";
import { getString } from "../utils/locale";
import { positiveID } from "./policy";
import { saveGroup } from "./configuration";
import {
  registerWindow,
  requestRestoration,
  setPublication,
  setRestorationPreview,
  setStatus,
} from "./ui";
import { detachEditor, refreshAdminSection } from "./policyEditor";
import { detachDelivery, refreshDeliverySection } from "./deliveryPane";
import {
  detachRestoration,
  refreshRestorationSection,
} from "./restorationPane";

type GroupMenu = XULElement & { value: string };

/**
 * Rebuilds the parts of the pane that depend on the selected group's
 * isAdmin. Call it when the pane loads, the group changes, or a sync ends.
 */
export function refreshPane() {
  refreshDeliverySection();
  refreshAdminSection();
  refreshRestorationSection();
}

export function registerPrefsScripts(win: Window) {
  addon.data.prefsWindow = win;
  const doc = win.document;
  const groupMenu = doc.getElementById(config.addonRef + "-group") as GroupMenu;
  const popup = groupMenu.querySelector("menupopup")!;

  const validID = (value: string) => {
    const id = positiveID(value);
    return id && id <= 2147483647 ? id : undefined;
  };
  const refreshGroups = () => {
    const selected = positiveID(getPref("groupID"));
    const groups = Zotero.Groups.getAll();
    popup.replaceChildren();
    const append = (value: string, label: string, disabled = false) => {
      const item = doc.createXULElement("menuitem");
      item.setAttribute("value", value);
      item.setAttribute("label", label);
      if (disabled) item.setAttribute("disabled", "true");
      popup.append(item);
    };
    append("", getString("choose-group"), true);
    for (const group of groups)
      append(String(group.id), group.name + " (" + group.id + ")");
    if (selected && !groups.some((group) => group.id === selected))
      append(
        String(selected),
        getString("unavailable-group") + " (" + selected + ")",
        true,
      );
    groupMenu.value = selected ? String(selected) : "";
  };
  const persistGroup = (value: number) => {
    if (getPref("groupID") === value) return;
    saveGroup(value);
    addon.data.settingsRevision++;
    addon.data.lastApplied = undefined;
    // Administrator controls follow the selected group's isAdmin, and a
    // preview prepared for another group no longer applies.
    for (const main of Zotero.getMainWindows()) registerWindow(main);
    addon.data.git = {};
    setPublication({ prepared: undefined, message: undefined });
    setRestorationPreview();
    refreshPane();
  };
  const restoreIfConfigured = () => {
    if (validID(groupMenu.value)) void requestRestoration();
  };
  const onGroupCommand = () => {
    const group = validID(groupMenu.value);
    if (!group || !Zotero.Groups.getAll().some((entry) => entry.id === group))
      return;
    persistGroup(group);
    restoreIfConfigured();
  };
  refreshGroups();
  groupMenu.addEventListener("command", onGroupCommand);
  popup.addEventListener("popupshowing", refreshGroups);

  const retry = doc.getElementById(
    config.addonRef + "-retry",
  ) as HTMLButtonElement;
  retry.onclick = () => {
    addon.data.lastApplied = undefined;
    restoreIfConfigured();
  };
  setStatus(addon.data.status || getString("status-unconfigured"));
  refreshPane();
  const pane = groupMenu.closest("vbox")!;
  const cleanup = () => {
    groupMenu.removeEventListener("command", onGroupCommand);
    popup.removeEventListener("popupshowing", refreshGroups);
    retry.onclick = null;
    pane.removeEventListener("unload", cleanup);
    win.removeEventListener("unload", cleanup);
    if (addon.data.prefsWindow === win) {
      addon.data.prefsWindow = undefined;
      detachEditor();
      detachDelivery();
      detachRestoration();
    }
  };
  pane.addEventListener("unload", cleanup, { once: true });
  win.addEventListener("unload", cleanup, { once: true });
}
