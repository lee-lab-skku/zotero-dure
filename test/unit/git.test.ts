import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  compareCalVer,
  highestTag,
  nextTag,
  parseCalVer,
} from "../../src/modules/calver";
import {
  PROBE_MARKER,
  classifyFailure,
  formatTree,
  gitCandidates,
  gitConfigArguments,
  gitEnvironment,
  isAccountName,
  parseAccounts,
  parseDefaultBranch,
  parseGitVersion,
  parseHelpers,
  parseLoginShellLookup,
  parseRefs,
  parseRepositoryURL,
  parseTree,
  storedCredentialAccount,
  usesCredentialManager,
  usesHelperSelector,
} from "../../src/modules/gitSupport";

test("release tags are YEAR.MONTH.PATCH without zero padding", () => {
  assert.deepEqual(parseCalVer("2026.12.0"), {
    year: 2026,
    month: 12,
    patch: 0,
  });
  assert.deepEqual(parseCalVer("2027.1.15"), {
    year: 2027,
    month: 1,
    patch: 15,
  });
  for (const tag of [
    "2026.01.0",
    "2026.12.01",
    "v2026.12.0",
    "2026.13.0",
    "2026.0.1",
    "0999.1.0",
    "2026.12",
    "2026.12.0-rc1",
    " 2026.12.0",
    "2026.12.0\n",
    "2026.12.1234567890",
  ])
    assert.equal(parseCalVer(tag), undefined, tag);
});

test("the highest tag is chosen numerically and other tags are ignored", () => {
  assert.equal(
    highestTag(["2026.9.10", "2026.10.0", "2026.9.9", "latest", "2026.11.00"]),
    "2026.10.0",
  );
  assert.equal(highestTag(["2026.12.2", "2026.12.10", "2026.12.9"]), "2026.12.10");
  assert.equal(highestTag(["2026.12.0", "2027.1.0"]), "2027.1.0");
  assert.equal(highestTag(["v1.0.0", "main"]), undefined);
  assert.ok(
    compareCalVer(parseCalVer("2026.12.10")!, parseCalVer("2026.12.9")!) > 0,
  );
});

test("the next tag continues the month and rolls over months and years", () => {
  const december = new Date("2026-12-21T12:00:00Z");
  assert.equal(nextTag([], december), "2026.12.0");
  assert.equal(nextTag(["2026.12.0"], december), "2026.12.1");
  assert.equal(nextTag(["2026.12.0", "2026.12.9"], december), "2026.12.10");
  assert.equal(nextTag(["2026.11.3"], december), "2026.12.0");
  assert.equal(
    nextTag(["2026.12.4"], new Date("2027-01-02T00:00:00Z")),
    "2027.1.0",
  );
  // Non-matching tags neither count nor block.
  assert.equal(
    nextTag(["2026.12.01", "2027.01.5", "release"], december),
    "2026.12.0",
  );
  // A tag from a later month, through a clock difference, keeps increasing.
  assert.equal(nextTag(["2027.2.0"], new Date("2027-01-15T00:00:00Z")), "2027.2.1");
  // The month is taken in UTC.
  assert.equal(
    nextTag([], new Date("2026-12-31T23:30:00-09:00")),
    "2027.1.0",
  );
});

test("Git is looked for on PATH first, then in the platform's usual places", () => {
  assert.deepEqual(
    gitCandidates({
      platform: "linux",
      environment: { PATH: "/opt/tools/bin::relative:/usr/bin" },
    }),
    [
      "/opt/tools/bin/git",
      "/usr/bin/git",
      "/usr/local/bin/git",
      "/bin/git",
      "/home/linuxbrew/.linuxbrew/bin/git",
    ],
  );
  const mac = gitCandidates({
    platform: "macosx",
    environment: { PATH: "/usr/bin:/bin" },
  });
  assert.deepEqual(mac, [
    "/usr/bin/git",
    "/bin/git",
    "/opt/homebrew/bin/git",
    "/usr/local/bin/git",
  ]);
  assert.deepEqual(
    gitCandidates({
      platform: "win",
      environment: {
        Path: '"C:\\Tools\\Git\\cmd";C:\\Windows\\system32\\;relative',
        ProgramFiles: "C:\\Program Files",
        "ProgramFiles(x86)": "C:\\Program Files (x86)",
        LOCALAPPDATA: "C:\\Users\\member\\AppData\\Local",
      },
    }),
    [
      "C:\\Tools\\Git\\cmd\\git.exe",
      "C:\\Windows\\system32\\git.exe",
      "C:\\Program Files\\Git\\cmd\\git.exe",
      "C:\\Program Files (x86)\\Git\\cmd\\git.exe",
      "C:\\Users\\member\\AppData\\Local\\Programs\\Git\\cmd\\git.exe",
    ],
  );
  assert.equal(
    parseLoginShellLookup("Welcome!\n/opt/homebrew/bin/git\n"),
    "/opt/homebrew/bin/git",
  );
  assert.equal(parseLoginShellLookup("git: not found\n"), undefined);
  assert.equal(parseGitVersion("git version 2.43.0\n"), "2.43.0");
  assert.equal(
    parseGitVersion("git version 2.47.1.windows.1\n"),
    "2.47.1.windows.1",
  );
  assert.equal(parseGitVersion("not git"), undefined);
});

test("every command runs without prompts and with per-command configuration", () => {
  const environment = gitEnvironment();
  assert.equal(environment.GIT_TERMINAL_PROMPT, "0");
  assert.equal(environment.GIT_ASKPASS, "");
  assert.equal(environment.SSH_ASKPASS, "");
  assert.equal(environment.GCM_INTERACTIVE, "false");
  assert.equal(environment.GCM_GUI_PROMPT, "false");
  assert.equal(environment.GCM_MODAL_PROMPT, "false");
  assert.equal(environment.GCM_VALIDATE, "false");
  assert.equal(environment.GIT_DIR, null);
  assert.deepEqual(gitConfigArguments({}), [
    "-c",
    "credential.interactive=false",
  ]);
  const args = gitConfigArguments({ username: "lab-admin", helper: "quit" });
  assert.deepEqual(args.slice(0, 4), [
    "-c",
    "credential.interactive=false",
    "-c",
    "credential.username=lab-admin",
  ]);
  assert.match(args[5], /^credential\.helper=!f\(\).*quit=true/);
});

test("repository URLs are HTTPS without credentials, or local", () => {
  assert.deepEqual(parseRepositoryURL(" https://github.com/Lab/values.git "), {
    kind: "https",
    url: "https://github.com/Lab/values.git",
    host: "github.com",
  });
  assert.deepEqual(parseRepositoryURL("/srv/values.git"), {
    kind: "local",
    url: "/srv/values.git",
  });
  assert.equal(parseRepositoryURL("file:///srv/values.git").kind, "local");
  assert.equal(parseRepositoryURL("C:\\repos\\values.git").kind, "local");
  assert.deepEqual(parseRepositoryURL(""), { problem: "empty" });
  for (const url of [
    "https://token@github.com/lab/values.git",
    "https://user:secret@github.com/lab/values.git",
  ])
    assert.deepEqual(parseRepositoryURL(url), { problem: "credentials" });
  for (const url of [
    "git@github.com:lab/values.git",
    "ssh://git@github.com/lab/values.git",
    "http://github.com/lab/values.git",
    "ext::sh -c touch% /tmp/x",
    "--upload-pack=touch",
    "relative/path",
    "https://github.com/lab/values.git\nusername=other",
  ])
    assert.deepEqual(parseRepositoryURL(url), { problem: "unsupported" }, url);
});

test("credential detection reads only the account and recognizes the probe", () => {
  assert.equal(
    storedCredentialAccount(
      "protocol=https\nhost=github.com\nusername=lab-admin\npassword=gho_secret\n",
    ),
    "lab-admin",
  );
  assert.equal(
    storedCredentialAccount(
      `protocol=https\nhost=github.com\nusername=${PROBE_MARKER}\npassword=${PROBE_MARKER}\n`,
    ),
    undefined,
  );
  assert.equal(storedCredentialAccount("protocol=https\n"), undefined);
  assert.deepEqual(parseAccounts("alice\n\nbob-lab\nnot an account\nalice\n"), [
    "alice",
    "bob-lab",
  ]);
  const helpers = parseHelpers(
    "credential.helper \ncredential.helper manager\ncredential.https://dev.azure.com.usehttppath true\n",
  );
  assert.deepEqual(helpers, ["manager", "true"]);
  assert.ok(usesCredentialManager(["/usr/local/bin/git-credential-manager"]));
  assert.ok(!usesCredentialManager(["store"]));
  assert.ok(usesHelperSelector(["helper-selector"]));
  assert.ok(isAccountName("lab-admin"));
  assert.ok(isAccountName("first.last@example.org"));
  assert.ok(!isAccountName("two words"));
  assert.ok(!isAccountName("line\nbreak"));
});

test("failures are classified from Git's and GitHub's messages", () => {
  const cases: [string, ReturnType<typeof classifyFailure>][] = [
    [
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
      "auth",
    ],
    ["fatal: credential helper '!f' told us to quit", "auth"],
    [
      "remote: Repository not found.\nfatal: repository 'https://github.com/lab/values.git/' not found",
      "not-found",
    ],
    [
      "remote: Permission to lab/values.git denied to member.\nfatal: unable to access 'https://github.com/lab/values.git/': The requested URL returned error: 403",
      "denied",
    ],
    [
      " ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs",
      "rejected",
    ],
    [
      "fatal: unable to access 'https://github.com/lab/values.git/': Could not resolve host: github.com",
      "network",
    ],
    ["fatal: something unexpected", "other"],
  ];
  for (const [stderr, kind] of cases)
    assert.equal(classifyFailure(stderr), kind, stderr);
  assert.equal(classifyFailure("anything", true), "timeout");
});

test("tree, ref, and remote HEAD output is parsed", () => {
  const entries = [
    { mode: "100644", type: "blob", object: "a".repeat(40), name: "addons.json" },
    { mode: "040000", type: "tree", object: "b".repeat(40), name: "snapshot" },
  ];
  assert.deepEqual(parseTree(formatTree(entries)), entries);
  const refs = parseRefs(
    `${"c".repeat(40)} refs/zotero-dure/remote/tags/2026.12.0\n${"d".repeat(40)} refs/zotero-dure/remote/heads/main\n`,
    "refs/zotero-dure/remote/tags/",
  );
  assert.deepEqual([...refs], [["2026.12.0", "c".repeat(40)]]);
  assert.equal(
    parseDefaultBranch(`ref: refs/heads/trunk\tHEAD\n${"e".repeat(40)}\tHEAD\n`),
    "trunk",
  );
  assert.equal(parseDefaultBranch(""), undefined);
});

// The helper strings are shell snippets that Git runs; check them against the
// installed Git, with a configuration that never reaches the user's own.
const hasGit = spawnSync("git", ["--version"]).status === 0;
test(
  "the probe and quit helpers behave as intended with the installed Git",
  { skip: !hasGit && "git is not installed" },
  () => {
    const home = mkdtempSync(join(tmpdir(), "zotero-dure-unit-"));
    try {
      const helper = join(home, "fake-helper");
      writeFileSync(
        helper,
        '#!/bin/sh\ntest "$1" = get || exit 0\nwhile read line; do test -z "$line" && break; case "$line" in username=*) user="${line#username=}";; esac; done\ntest "$user" = other && exit 0\necho username=${user:-lab-admin}\necho password=fake-token\n',
      );
      chmodSync(helper, 0o755);
      const config = join(home, "gitconfig");
      const env = {
        PATH: process.env.PATH,
        HOME: home,
        GIT_CONFIG_GLOBAL: config,
        GIT_CONFIG_NOSYSTEM: "1",
        ...Object.fromEntries(
          Object.entries(gitEnvironment()).filter(([, value]) => value !== null),
        ),
      };
      const fill = (options: Parameters<typeof gitConfigArguments>[0]) =>
        spawnSync("git", [...gitConfigArguments(options), "credential", "fill"], {
          env,
          input: "url=https://github.com/lab/values.git\n\n",
          encoding: "utf8",
          timeout: 10000,
        });

      writeFileSync(config, "");
      // No helper: the probe answers, nothing prompts.
      let result = fill({ helper: "probe" });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(storedCredentialAccount(result.stdout), undefined);
      // No helper: the quit helper stops Git before any prompt.
      result = fill({ helper: "quit" });
      assert.notEqual(result.status, 0);
      assert.equal(classifyFailure(result.stderr), "auth");

      writeFileSync(config, `[credential]\n\thelper = ${helper}\n`);
      result = fill({ helper: "probe" });
      assert.equal(storedCredentialAccount(result.stdout), "lab-admin");
      result = fill({ helper: "probe", username: "second" });
      assert.equal(storedCredentialAccount(result.stdout), "second");
      // An account without a stored credential falls through to the probe.
      result = fill({ helper: "probe", username: "other" });
      assert.equal(storedCredentialAccount(result.stdout), undefined);
      result = fill({ helper: "quit" });
      assert.equal(result.status, 0, result.stderr);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  },
);
