// Starts the settings pane. Zotero runs this file in the settings window
// before it inserts the pane. It then sends each top-level element of the
// pane a "load" event, which does not bubble, so the listener catches it on
// the way down.
//
// An onload attribute on the pane would be shorter, but Zotero 11's platform
// blocks inline event handlers in Zotero's windows. Zotero 11 suspends that
// block for now and plans to stop once its own windows no longer need it.
function onPaneLoad(event) {
  if (event.target.id !== "__addonRef__-pane") return;
  document.removeEventListener("load", onPaneLoad, true);
  Zotero.__addonInstance__?.hooks.onPrefsEvent("load", { window });
}
document.addEventListener("load", onPaneLoad, true);
