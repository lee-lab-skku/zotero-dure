import { BasicTool, unregister } from "zotero-plugin-toolkit";
import { config } from "../../package.json";

class Toolkit extends BasicTool {
  unregisterAll() {
    unregister(this);
  }
}

export function createZToolkit() {
  const toolkit = new Toolkit();
  toolkit.basicOptions.log.prefix = "[" + config.addonName + "]";
  toolkit.basicOptions.log.disableConsole = __env__ === "production";
  toolkit.basicOptions.api.pluginID = config.addonID;
  return toolkit;
}
