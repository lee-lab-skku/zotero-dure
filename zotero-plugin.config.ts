import { defineConfig } from "zotero-plugin-scaffold";
import pkg from "./package.json";

const updateURL = "https://github.com/{{owner}}/{{repo}}/releases/latest/download/update.json";

export default defineConfig({
  source: ["src", "addon"],
  dist: ".scaffold/build",
  name: pkg.config.addonName,
  id: pkg.config.addonID,
  namespace: pkg.config.addonRef,
  updateURL,
  xpiDownloadLink:
    "https://github.com/{{owner}}/{{repo}}/releases/download/v{{version}}/{{xpiName}}.xpi",

  build: {
    assets: ["addon/**/*.*", "LICENSE", "NOTICE.md"],
    makeManifest: { enable: false },
    define: {
      ...pkg.config,
      updateURL,
      description: pkg.description,
      buildVersion: pkg.version,
      buildTime: "{{buildTime}}",
    },
    prefs: {
      prefix: pkg.config.prefsPrefix,
    },
    esbuildOptions: [
      {
        entryPoints: ["src/index.ts"],
        define: {
          __env__: `"${process.env.NODE_ENV}"`,
          // The Git delivery path stays out of builds unless the build is
          // started with ZOTERO_DURE_GIT_DELIVERY=1, as the integration
          // harness does. See gitDelivery in src/modules/configuration.ts.
          __gitDelivery__: String(process.env.ZOTERO_DURE_GIT_DELIVERY === "1"),
        },
        bundle: true,
        target: "firefox115",
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}.js`,
      },
    ],
  },

  server: {
    devtools: false,
    prefs: { "devtools.debugger.remote-websocket": false },
  },
  test: {
    prefs: { "devtools.debugger.remote-websocket": false },
    entries: ["test/integration"],
    watch: false,
    mocha: { timeout: 30000 },
    waitForPlugin: `() => Zotero.${pkg.config.addonInstance}.data.initialized`,
  },

  // If you need to see a more detailed log, uncomment the following line:
  // logLevel: "trace",
});
