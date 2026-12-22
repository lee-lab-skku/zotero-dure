import { getPref } from "../utils/prefs";
import {
  classifyFailure,
  gitCandidates,
  gitConfigArguments,
  gitEnvironment,
  isAccountName,
  parseAccounts,
  parseGitVersion,
  parseHelpers,
  parseLoginShellLookup,
  parseRepositoryURL,
  storedCredentialAccount,
  usesCredentialManager,
  usesHelperSelector,
  usesLoginShell,
  type GitFailure,
  type RepositoryURL,
  type RepositoryURLProblem,
} from "./gitSupport";
import { parseCalVer, highestTag } from "./calver";

/*
 * Runs Git as a subprocess. Every command gets the environment and
 * configuration from gitSupport.ts that keep it from prompting, and a time
 * limit after which it is killed, because background fetches and pushes run
 * while no one watches.
 */

/** Seconds before a command that may use the network is stopped. */
export const NETWORK_TIMEOUT = 60;
const LOCAL_TIMEOUT = 30;

/** Git is not installed where the plugin looks, or the override is wrong. */
export class GitMissing extends Error {
  constructor(readonly override?: string) {
    super(
      override
        ? "The configured Git executable was not found: " + override
        : "Git was not found",
    );
  }
}

/** A Git command failed; `failure` says why, as far as Git's output shows. */
export class GitError extends Error {
  constructor(
    message: string,
    readonly failure: GitFailure,
    readonly detail: string,
  ) {
    super(message);
  }
}

/** The repository settings are missing or invalid. */
export class GitSetupError extends Error {
  constructor(readonly problem: RepositoryURLProblem) {
    super("Repository URL: " + problem);
  }
}

interface SubprocessPipe {
  read(): Promise<ArrayBuffer>;
  write(data: string | Uint8Array): Promise<unknown>;
  close(): Promise<unknown>;
}
interface SubprocessProcess {
  stdin: SubprocessPipe;
  stdout: SubprocessPipe;
  stderr: SubprocessPipe;
  wait(): Promise<{ exitCode: number }>;
  kill(timeout?: number): Promise<unknown>;
}
interface SubprocessModule {
  call(options: {
    command: string;
    arguments: string[];
    environment: Record<string, string | null>;
    environmentAppend: boolean;
    stderr: "pipe";
    workdir?: string;
  }): Promise<SubprocessProcess>;
  getEnvironment(): Record<string, string>;
}

let subprocess: SubprocessModule | undefined;
function Subprocess() {
  return (subprocess ||= ChromeUtils.importESModule(
    "resource://gre/modules/Subprocess.sys.mjs",
  ).Subprocess as SubprocessModule);
}

async function readAll(pipe: SubprocessPipe) {
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const buffer = await pipe.read();
    if (!buffer.byteLength) break;
    chunks.push(new Uint8Array(buffer));
    length += buffer.byteLength;
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

export interface RunResult {
  exitCode: number;
  stdout: Uint8Array;
  stderr: string;
  timedOut: boolean;
}

/**
 * Runs a program with the non-interactive environment and kills it when the
 * time limit passes. Standard input is closed after `input`, so nothing can
 * wait on it.
 */
async function run(
  command: string,
  args: string[],
  options: { input?: string; timeout: number },
): Promise<RunResult> {
  const process = await Subprocess().call({
    command,
    arguments: args,
    environment: gitEnvironment(),
    environmentAppend: true,
    stderr: "pipe",
  });
  let finished = false;
  let timedOut = false;
  void Zotero.Promise.delay(options.timeout * 1000).then(() => {
    if (finished) return;
    timedOut = true;
    void process.kill();
  });
  try {
    const writing = (async () => {
      if (options.input) await process.stdin.write(options.input);
      await process.stdin.close();
    })().catch(() => undefined);
    const [stdout, stderr] = await Promise.all([
      readAll(process.stdout),
      readAll(process.stderr),
    ]);
    await writing;
    const { exitCode } = await process.wait();
    return {
      exitCode,
      stdout,
      stderr: new TextDecoder().decode(stderr),
      timedOut,
    };
  } finally {
    finished = true;
  }
}

export function text(result: RunResult) {
  return new TextDecoder().decode(result.stdout);
}

// Finding Git ------------------------------------------------------------

export interface GitExecutable {
  path: string;
  version: string;
}
// The executable found last and the override it was found for, so that a
// changed override is looked up again.
let found: { override: string; executable: GitExecutable } | undefined;

function platform() {
  return Zotero.isWin ? "win" : Zotero.isMac ? "macosx" : "linux";
}

async function verify(path: string): Promise<GitExecutable | undefined> {
  try {
    if (!(await IOUtils.exists(path))) return;
    const result = await run(path, ["--version"], { timeout: 10 });
    const version = parseGitVersion(text(result));
    return result.exitCode === 0 && version ? { path, version } : undefined;
  } catch {
    return;
  }
}

/** Forgets the executable found earlier, so the next command looks again. */
export function forgetGit() {
  found = undefined;
}

/**
 * The Git executable: the preference override when one is set, otherwise
 * the first working candidate on PATH and in the usual installation
 * directories, and on macOS and Linux finally what a login shell finds.
 * An override that does not work is reported rather than passed over.
 */
export async function findGit(): Promise<GitExecutable> {
  const override = String(getPref("gitExecutable") || "").trim();
  if (found?.override === override) return found.executable;
  const executable = await locate(override);
  found = { override, executable };
  return executable;
}

async function locate(override: string): Promise<GitExecutable> {
  if (override) {
    const result = await verify(override);
    if (!result) throw new GitMissing(override);
    return result;
  }
  const environment = Subprocess().getEnvironment();
  for (const candidate of gitCandidates({
    platform: platform(),
    environment,
  })) {
    const result = await verify(candidate);
    if (result) return result;
  }
  if (usesLoginShell(platform())) {
    const shell = environment.SHELL || "/bin/sh";
    try {
      const lookup = await run(shell, ["-l", "-c", "command -v git"], {
        timeout: 10,
      });
      const path = parseLoginShellLookup(text(lookup));
      const result = path && (await verify(path));
      if (result) return result;
    } catch {
      // A missing or failing shell means only that this lookup found nothing.
    }
  }
  throw new GitMissing();
}

// Running Git ------------------------------------------------------------

export interface GitOptions {
  /** Account for credential helpers, passed as credential.username. */
  username?: string;
  /** "quit" for network commands, "probe" to detect a stored credential. */
  helper?: "quit" | "probe";
  input?: string;
  timeout?: number;
  /** Return failures instead of throwing them. */
  allowFailure?: boolean;
}

/**
 * Runs `git` with the configuration that keeps it from prompting. A failure
 * becomes a GitError whose message is the end of Git's error output; callers
 * pass `allowFailure` to inspect the exit code themselves.
 */
export async function git(
  args: string[],
  options: GitOptions = {},
): Promise<RunResult> {
  const executable = await findGit();
  const result = await run(
    executable.path,
    [
      ...gitConfigArguments({
        username: options.username,
        helper: options.helper,
      }),
      ...args,
    ],
    {
      input: options.input,
      timeout: options.timeout ?? LOCAL_TIMEOUT,
    },
  );
  if (!options.allowFailure && (result.exitCode !== 0 || result.timedOut)) {
    const detail = result.stderr.trim().split(/\r?\n/).slice(-4).join("\n");
    throw new GitError(
      detail || `git ${subcommand(args)} exited with ${result.exitCode}`,
      classifyFailure(result.stderr, result.timedOut),
      detail,
    );
  }
  return result;
}

/** The subcommand in `args`, skipping options and their values. */
function subcommand(args: string[]) {
  for (let index = 0; index < args.length; index++) {
    if (args[index] === "-c" || args[index] === "-C") index++;
    else if (!args[index].startsWith("-")) return args[index];
  }
  return "";
}

export function repositorySettings() {
  const url = parseRepositoryURL(String(getPref("gitURL") || ""));
  if ("problem" in url) throw new GitSetupError(url.problem);
  const username = String(getPref("gitUsername") || "").trim();
  return {
    url,
    username: username && isAccountName(username) ? username : undefined,
  };
}

export type RepositorySettings = ReturnType<typeof repositorySettings>;

// Detection --------------------------------------------------------------

export interface Detection {
  git?: GitExecutable;
  gitError?: string;
  urlProblem?: RepositoryURLProblem;
  /** Credential helpers configured for Git, in order. */
  helpers: string[];
  helperSelector: boolean;
  /** Accounts that the credential manager knows, or that a probe found. */
  accounts: { name: string; stored: boolean }[];
  /** Whether a credential is stored for the chosen account, or any. */
  credential?: { account: string } | false;
  access?:
    | { ok: true; tags: number; newest?: string }
    | { ok: false; failure: GitFailure; detail: string };
}

async function probeCredential(url: RepositoryURL, username?: string) {
  const result = await git(["credential", "fill"], {
    username,
    helper: "probe",
    input: "url=" + url.url + "\n\n",
    allowFailure: true,
  });
  if (result.exitCode !== 0) return;
  return storedCredentialAccount(text(result));
}

async function listAccounts(url: RepositoryURL & { kind: "https" }) {
  const args = ["credential-manager", "github", "list", "--no-ui"];
  if (url.host !== "github.com") args.push("--url", "https://" + url.host);
  const result = await git(args, { allowFailure: true, timeout: 20 });
  return result.exitCode === 0 ? parseAccounts(text(result)) : [];
}

/**
 * Detects what the Git path needs on this computer without prompting: Git
 * itself, the credential helpers and the accounts they hold for the
 * repository's host, and whether the chosen account can read the
 * repository. A credential's secret is read only to tell it from the probe's
 * answer and is not kept.
 */
export async function detect(): Promise<Detection> {
  const detection: Detection = {
    helpers: [],
    helperSelector: false,
    accounts: [],
  };
  forgetGit();
  try {
    detection.git = await findGit();
  } catch (error) {
    detection.gitError = String(error instanceof Error ? error.message : error);
    return detection;
  }
  let settings: RepositorySettings;
  try {
    settings = repositorySettings();
  } catch (error) {
    if (error instanceof GitSetupError) {
      detection.urlProblem = error.problem;
      return detection;
    }
    throw error;
  }
  const { url, username } = settings;
  if (url.kind === "https") {
    const helpers = await git(
      ["config", "--get-regexp", "^credential\\..*helper$"],
      { allowFailure: true },
    );
    detection.helpers = parseHelpers(text(helpers));
    detection.helperSelector = usesHelperSelector(detection.helpers);
    const names = usesCredentialManager(detection.helpers)
      ? await listAccounts(url)
      : [];
    const unnamed = await probeCredential(url);
    if (unnamed && !names.includes(unnamed)) names.push(unnamed);
    if (username && !names.includes(username)) names.push(username);
    for (const name of names.slice(0, 10))
      detection.accounts.push({
        name,
        stored: (await probeCredential(url, name)) !== undefined,
      });
    const chosen = username ? await probeCredential(url, username) : unnamed;
    detection.credential =
      chosen === undefined ? false : { account: chosen || username || "" };
  }
  const access = await git(["ls-remote", "--tags", "--refs", url.url], {
    username,
    helper: "quit",
    timeout: NETWORK_TIMEOUT,
    allowFailure: true,
  });
  if (access.exitCode === 0 && !access.timedOut) {
    const tags = text(access)
      .split(/\r?\n/)
      .map((line) => line.split("\trefs/tags/")[1])
      .filter((tag): tag is string => !!tag && !!parseCalVer(tag));
    detection.access = { ok: true, tags: tags.length, newest: highestTag(tags) };
  } else {
    const detail = access.stderr.trim().split(/\r?\n/).slice(-4).join("\n");
    detection.access = {
      ok: false,
      failure: classifyFailure(access.stderr, access.timedOut),
      detail,
    };
  }
  return detection;
}
