import { build } from "esbuild";
import { setTimeout, clearTimeout } from "node:timers";
import { Test, Config } from "zotero-plugin-scaffold";
import { mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { resolve } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import pkg from "../package.json" with { type: "json" };

// Scaffold prepares Mocha, the reporting server, and disposable test data.
// Load the plugins using Zotero's development proxy files, avoiding the
// scaffold debugger transport's version-dependent remote-install protocol.
await mkdir(".scaffold/cache", { recursive: true });
await build({
  stdin: {
    contents: 'import * as chai from "chai"; window.chai = chai;',
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "browser",
  outfile: ".scaffold/cache/chai.js",
});
// The suite covers the Git delivery path, so the plugin under test is built
// with it, whatever the environment says. Released builds leave it out.
process.env.ZOTERO_DURE_GIT_DELIVERY = "1";
const runner = new Test(await Config.loadConfig({ test: { watch: false } }));
runner.startZotero = async () => {
  const binary = process.env.ZOTERO_PLUGIN_ZOTERO_BIN_PATH;
  if (!binary)
    throw new Error(
      "Set ZOTERO_PLUGIN_ZOTERO_BIN_PATH to a Zotero executable.",
    );
  const profile = resolve(".scaffold/test/profile");
  const data = resolve(".scaffold/test/data");
  await mkdir(profile + "/extensions", { recursive: true });
  const prefs = {
    ...runner.prefs,
    "extensions.enabledScopes": 15,
    "extensions.update.enabled": false,
    // Zotero's application updater would otherwise check, download, and
    // stage an update during a run, and install it into the runtime under
    // test at its next start. A fresh profile has never checked, so record a
    // check now, and never download or stage automatically.
    "app.update.auto": false,
    "app.update.staging.enabled": false,
    "app.update.lastUpdateTime.background-update-timer": Math.floor(
      Date.now() / 1000,
    ),
    "media.gmp-manager.updateEnabled": false,
    "extensions.autoDisableScopes": 0,
    "extensions.startupScanScopes": 15,
    "extensions.zotero.useDataDir": true,
    "extensions.zotero.dataDir": data,
    "devtools.debugger.remote-enabled": false,
    // Zotero 11 sets this to let plugins load their scripts the way they did
    // before its platform began to refuse it, and says it will stop. Turn it
    // off so that the suite fails if the plugin comes to rely on it. Earlier
    // versions have no such preference.
    "security.allow_unsafe_subscript_loads": false,
  };
  await writeFile(
    profile + "/prefs.js",
    Object.entries(prefs)
      .map(
        ([key, value]) =>
          "user_pref(" +
          JSON.stringify(key) +
          ", " +
          JSON.stringify(value) +
          ");",
      )
      .join("\n") + "\n",
  );
  const testManifest = JSON.parse(
    await readFile(".scaffold/test/resource/manifest.json", "utf8"),
  );
  for (const [id, source] of [
    [pkg.config.addonID, ".scaffold/build/addon"],
    [testManifest.applications.zotero.id, ".scaffold/test/resource"],
  ])
    await writeFile(profile + "/extensions/" + id, resolve(source));

  const htmlPath = resolve(".scaffold/test/resource/content/index.xhtml");
  const html = await readFile(htmlPath, "utf8");
  await writeFile(
    htmlPath,
    html.replace(
      "duration: test.duration, error, indents",
      "duration: test.duration, error: { message: error.message, stack: error.stack }, indents",
    ),
  );
  // The plugin runs Git as a subprocess of Zotero. Give Zotero, and so Git,
  // a disposable home and global configuration, and no system configuration,
  // so that the developer's credential helpers and settings are never used.
  const home = resolve(".scaffold/test/home");
  await rm(home, { recursive: true, force: true });
  await mkdir(home + "/.config", { recursive: true });
  await writeFile(home + "/gitconfig", "");
  const log = createWriteStream(".scaffold/test/zotero.log");
  // Zotero 11 renamed -ZoteroDebugText to -debug-text. It still accepts the
  // old name and logs a deprecation notice, while Zotero 9 and 10 know only
  // the old one, so the old name serves every supported version.
  const child = spawn(
    binary,
    ["-no-remote", "-profile", profile, "-datadir", data, "-ZoteroDebugText"],
    {
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        HOME: home,
        XDG_CONFIG_HOME: home + "/.config",
        GIT_CONFIG_GLOBAL: home + "/gitconfig",
        GIT_CONFIG_NOSYSTEM: "1",
      },
    },
  );
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  const timeout = setTimeout(() => {
    console.error(
      "Zotero integration tests timed out. See .scaffold/test/zotero.log.",
    );
    if (process.platform === "win32")
      execFileSync("taskkill", ["/pid", String(child.pid), "/t", "/f"]);
    else process.kill(-child.pid, "SIGTERM");
  }, 120000);
  await new Promise((accept, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      clearTimeout(timeout);
      log.end();
      runner.reporter.stop();
      if (code || runner.reporter.failed || !runner.reporter.passed)
        reject(
          new Error(
            "Integration tests failed or did not run. See .scaffold/test/zotero.log.",
          ),
        );
      else accept();
    });
  });
};
try {
  await runner.run();
} catch (error) {
  console.error(error);
  runner.reporter.stop();
  process.exitCode = 1;
}

process.exit(process.exitCode || 0);
