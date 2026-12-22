/*
 * Pure parts of the Git delivery path: where to look for Git, how to run it
 * without prompts, and how to read its output. git.ts runs the commands.
 */

// Repository URLs ----------------------------------------------------------

export type RepositoryURL =
  | { kind: "https"; url: string; host: string }
  | { kind: "local"; url: string };

export type RepositoryURLProblem = "empty" | "credentials" | "unsupported";

/**
 * Accepts an HTTPS URL, whose credentials come from the machine's Git setup,
 * or a local repository as a `file:` URL or an absolute path. Other
 * transports, such as SSH or `ext::`, are refused: they could prompt outside
 * Git's credential system or run commands.
 */
export function parseRepositoryURL(
  value: string,
): RepositoryURL | { problem: RepositoryURLProblem } {
  const text = value.trim();
  if (!text) return { problem: "empty" };
  // The URL parser drops line breaks silently, but Git's credential protocol
  // is line-based, so no control character may pass through.
  if (/[\u0000-\u001f\u007f]/.test(text)) return { problem: "unsupported" };
  if (/^[A-Za-z]:[\\/]/.test(text) || /^\\\\[^\\]/.test(text))
    return { kind: "local", url: text };
  if (text.startsWith("/")) return { kind: "local", url: text };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { problem: "unsupported" };
  }
  if (url.protocol === "file:") return { kind: "local", url: text };
  if (url.protocol !== "https:" || !url.hostname)
    return { problem: "unsupported" };
  // The account is chosen separately, and a token never belongs here.
  if (url.username || url.password) return { problem: "credentials" };
  return { kind: "https", url: text, host: url.host.toLowerCase() };
}

// Finding Git ------------------------------------------------------------

export interface DiscoveryInput {
  /** Gecko's platform name: "win", "macosx", "linux", or another Unix. */
  platform: string;
  environment: Record<string, string | undefined>;
}

function join(platform: string, directory: string, name: string) {
  const separator = platform === "win" ? "\\" : "/";
  return directory.endsWith(separator) || directory.endsWith("/")
    ? directory + name
    : directory + separator + name;
}

function isAbsolute(platform: string, path: string) {
  return platform === "win"
    ? /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\")
    : path.startsWith("/");
}

/**
 * Candidate Git executables after the preference override: each directory on
 * PATH, then the usual installation directories of the platform. Zotero
 * started from a desktop launcher often lacks the shell's PATH, so the fixed
 * list matters; a login-shell lookup on macOS and Linux comes after it.
 */
export function gitCandidates({ platform, environment }: DiscoveryInput) {
  const windows = platform === "win";
  const name = windows ? "git.exe" : "git";
  const candidates: string[] = [];
  const add = (path: string | undefined) => {
    if (path && isAbsolute(platform, path) && !candidates.includes(path))
      candidates.push(path);
  };
  const path = environment.PATH ?? environment.Path ?? "";
  for (const entry of path.split(windows ? ";" : ":")) {
    const directory = entry.trim().replace(/^"(.*)"$/, "$1");
    if (directory) add(join(platform, directory, name));
  }
  if (windows) {
    for (const root of [
      environment.ProgramFiles,
      environment.ProgramW6432,
      environment["ProgramFiles(x86)"],
    ])
      if (root) add(join(platform, root, "Git\\cmd\\git.exe"));
    if (environment.LOCALAPPDATA)
      add(
        join(platform, environment.LOCALAPPDATA, "Programs\\Git\\cmd\\git.exe"),
      );
  } else if (platform === "macosx") {
    // /usr/bin/git is last: without the command line tools it is a stub that
    // offers to install them.
    for (const directory of ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"])
      add(join(platform, directory, name));
  } else {
    for (const directory of [
      "/usr/bin",
      "/usr/local/bin",
      "/bin",
      "/home/linuxbrew/.linuxbrew/bin",
    ])
      add(join(platform, directory, name));
  }
  return candidates;
}

/** Whether a login shell should be asked for Git after the fixed list. */
export function usesLoginShell(platform: string) {
  return platform !== "win";
}

/** The path that `command -v git` printed, if it is an absolute path. */
export function parseLoginShellLookup(output: string) {
  const line = output
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .pop();
  return line && line.startsWith("/") ? line : undefined;
}

/** The version from `git --version`, such as "2.43.0". */
export function parseGitVersion(output: string) {
  return /^git version (\d+\.\d+[^\s]*)/m.exec(output)?.[1];
}

// Running Git without prompts ----------------------------------------------

/**
 * Environment changes for every Git command. Nothing may wait for a person:
 * background fetches and pushes run while no one watches, so a missing or
 * expired credential must fail instead of prompting.
 *
 * Values of null remove a variable that would point Git at another
 * repository than the one each command names.
 */
export function gitEnvironment(): Record<string, string | null> {
  return {
    GIT_TERMINAL_PROMPT: "0",
    // Empty, not unset: Git then skips both askpass programs and SSH_ASKPASS.
    GIT_ASKPASS: "",
    SSH_ASKPASS: "",
    // Git Credential Manager: fail instead of showing any prompt or window,
    // and do not contact the server to validate a stored credential.
    GCM_INTERACTIVE: "false",
    GCM_GUI_PROMPT: "false",
    GCM_MODAL_PROMPT: "false",
    GCM_VALIDATE: "false",
    GIT_DIR: null,
    GIT_WORK_TREE: null,
    GIT_INDEX_FILE: null,
    GIT_OBJECT_DIRECTORY: null,
    GIT_ALTERNATE_OBJECT_DIRECTORIES: null,
    GIT_NAMESPACE: null,
  };
}

/** A marker that the probe helper answers with when nothing else did. */
export const PROBE_MARKER = "zotero-dure-no-credential";

/**
 * Appended after the configured helpers for network commands. When no helper
 * supplied a credential, it stops Git before any prompt (`quit=true`).
 */
export const QUIT_HELPER =
  "!f() { if test \"$1\" = get; then echo quit=true; fi; }; f";

/**
 * Appended after the configured helpers to detect a stored credential, as
 * the gitcreds package does: if the probe's own answer comes back, no
 * configured helper had one, and nothing prompted.
 */
export const PROBE_HELPER =
  "!f() { if test \"$1\" = get; then echo username=" +
  PROBE_MARKER +
  "; echo password=" +
  PROBE_MARKER +
  "; fi; }; f";

/**
 * Configuration for one command. It is passed with `-c`, so it applies to
 * that command alone and never changes the user's Git configuration.
 */
export function gitConfigArguments(options: {
  username?: string;
  helper?: "quit" | "probe";
}) {
  const args = ["-c", "credential.interactive=false"];
  if (options.username)
    args.push("-c", "credential.username=" + options.username);
  if (options.helper)
    args.push(
      "-c",
      "credential.helper=" +
        (options.helper === "quit" ? QUIT_HELPER : PROBE_HELPER),
    );
  return args;
}

// Reading Git's answers -------------------------------------------------

/** Parses `key=value` lines of Git's credential protocol. */
export function parseCredential(output: string) {
  const fields: Record<string, string> = {};
  for (const line of output.split(/\r?\n/)) {
    const index = line.indexOf("=");
    if (index > 0) fields[line.slice(0, index)] = line.slice(index + 1);
  }
  return fields;
}

/**
 * The account of a stored credential from `git credential fill` run with the
 * probe helper, or undefined when only the probe answered. The secret itself
 * is never returned.
 */
export function storedCredentialAccount(output: string) {
  const fields = parseCredential(output);
  if (!fields.password || fields.password === PROBE_MARKER) return;
  return fields.username || "";
}

const ACCOUNT = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

/**
 * Whether an account name entered by hand can be passed to Git: any name
 * without spaces or control characters, since hosts other than GitHub
 * allow more than GitHub's account names.
 */
export function isAccountName(name: string) {
  return /^[^\s\u0000-\u001f\u007f]{1,100}$/.test(name);
}

/** Account names from `git credential-manager github list`, one per line. */
export function parseAccounts(output: string) {
  const accounts: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    const name = line.trim();
    if (ACCOUNT.test(name) && !accounts.includes(name)) accounts.push(name);
  }
  return accounts;
}

/** Helper values from `git config --get-regexp` output. */
export function parseHelpers(output: string) {
  return output
    .split(/\r?\n/)
    .map((line) => {
      const index = line.indexOf(" ");
      return index > 0 ? line.slice(index + 1).trim() : "";
    })
    .filter(Boolean);
}

export function usesCredentialManager(helpers: string[]) {
  return helpers.some((helper) => /manager/i.test(helper));
}

/**
 * Git for Windows can be configured with helper-selector, which opens a
 * window for every request whatever the environment says.
 */
export function usesHelperSelector(helpers: string[]) {
  return helpers.some((helper) => /helper-selector/i.test(helper));
}

export type GitFailure =
  | "timeout"
  | "denied"
  | "auth"
  | "not-found"
  | "rejected"
  | "network"
  | "other";

/** Classifies a failed command by Git's and the server's messages. */
export function classifyFailure(stderr: string, timedOut = false): GitFailure {
  if (timedOut) return "timeout";
  if (
    /Permission to .* denied|Write access to repository not granted|returned error: 403/i.test(
      stderr,
    )
  )
    return "denied";
  if (
    /Authentication failed|could not read (Username|Password)|terminal prompts disabled|told us to quit|Invalid username or (password|token)|returned error: 401|Cannot prompt because/i.test(
      stderr,
    )
  )
    return "auth";
  if (
    /Repository not found|repository '.*' not found|does not appear to be a git repository|returned error: 404|not a git repository/i.test(
      stderr,
    )
  )
    return "not-found";
  if (
    /\[rejected\]|\[remote rejected\]|non-fast-forward|already exists|failed to push some refs|protected branch|GH013/i.test(
      stderr,
    )
  )
    return "rejected";
  if (
    /Could not resolve host|Failed to connect|Connection (timed out|refused|reset)|Operation timed out|SSL|unable to access/i.test(
      stderr,
    )
  )
    return "network";
  return "other";
}

export interface TreeEntry {
  mode: string;
  type: string;
  object: string;
  name: string;
}

/** Parses `git ls-tree -z` output. */
export function parseTree(output: string): TreeEntry[] {
  return output
    .split("\0")
    .filter(Boolean)
    .map((record) => {
      const tab = record.indexOf("\t");
      const [mode, type, object] = record.slice(0, tab).split(" ");
      return { mode, type, object, name: record.slice(tab + 1) };
    });
}

/** Input for `git mktree -z`. */
export function formatTree(entries: TreeEntry[]) {
  return entries
    .map(
      (entry) => `${entry.mode} ${entry.type} ${entry.object}\t${entry.name}\0`,
    )
    .join("");
}

/** Parses `git for-each-ref --format='%(objectname) %(refname)'` output. */
export function parseRefs(output: string, prefix: string) {
  const refs = new Map<string, string>();
  for (const line of output.split(/\r?\n/)) {
    const index = line.indexOf(" ");
    if (index < 0) continue;
    const name = line.slice(index + 1);
    if (name.startsWith(prefix))
      refs.set(name.slice(prefix.length), line.slice(0, index));
  }
  return refs;
}

/** The default branch from `git ls-remote --symref <url> HEAD`. */
export function parseDefaultBranch(output: string) {
  return /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(output)?.[1];
}
