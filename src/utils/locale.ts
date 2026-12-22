import { config } from "../../package.json";
import type { FluentMessageId } from "../../typings/i10n";

export function initLocale() {
  const Constructor =
    typeof Localization === "undefined"
      ? ztoolkit.getGlobal("Localization")
      : Localization;
  addon.data.locale = {
    current: new Constructor([config.addonRef + "-addon.ftl"], true),
  };
}

export function getString(
  id: FluentMessageId,
  args?: Record<string, string | number>,
): string {
  const key = config.addonRef + "-" + id;
  return (
    addon.data.locale?.current.formatMessagesSync([{ id: key, args }])?.[0]
      ?.value || key
  );
}
