import { config } from "../package.json";
import { initLocale, getString } from "./utils/locale";
import { registerPrefsScripts, refreshPane } from "./modules/preferenceScript";
import { registerWindow, unregisterWindow, runAction } from "./modules/ui";

function onStartup() {
  return (addon.data.starting ||= startup());
}

async function startup() {
  await Promise.all([
    Zotero.initializationPromise,
    Zotero.unlockPromise,
    Zotero.uiReadyPromise,
  ]);
  if (!addon.data.alive) return;
  initLocale();
  addon.data.prefsPane = await Zotero.PreferencePanes.register({
    pluginID: config.addonID,
    src: rootURI + "content/preferences.xhtml",
    // Calls onPrefsEvent when the pane has loaded.
    scripts: [rootURI + "content/preferences.js"],
    label: getString("prefs-title"),
  });
  if (!addon.data.alive) {
    Zotero.PreferencePanes.unregister(addon.data.prefsPane);
    return;
  }
  addon.data.observer = Zotero.Notifier.registerObserver(
    {
      notify: (event: string, type: string) => {
        if (type === "sync" && event === "finish" && addon.data.alive) {
          // Do not hold the notifier while downloading on-demand attachments.
          void runAction("restore");
          for (const win of Zotero.getMainWindows()) registerWindow(win);
          refreshPane();
        }
      },
    },
    ["sync"],
    config.addonRef,
  );
  for (const win of Zotero.getMainWindows()) registerWindow(win);
  addon.data.initialized = true;
  // Network availability must not block plugin startup or preference access.
  void runAction("restore");
}

async function onMainWindowLoad(win: _ZoteroTypes.MainWindow) {
  if (addon.data.initialized) registerWindow(win);
}

async function onMainWindowUnload(win: Window) {
  unregisterWindow(win);
}

function onShutdown() {
  addon.data.alive = false;
  if (addon.data.observer)
    Zotero.Notifier.unregisterObserver(addon.data.observer);
  if (addon.data.prefsPane)
    Zotero.PreferencePanes.unregister(addon.data.prefsPane);
  for (const win of [...addon.data.windows.keys()]) unregisterWindow(win);
  addon.data.ztoolkit.unregisterAll();
  // @ts-expect-error - Plugin instance is attached by index.ts.
  delete Zotero[config.addonInstance];
}

function onPrefsEvent(type: string, data: { window: Window }) {
  if (type === "load") registerPrefsScripts(data.window);
}

export default {
  onStartup,
  onShutdown,
  onMainWindowLoad,
  onMainWindowUnload,
  onPrefsEvent,
};
