import { config } from "../../package.json";
import { getPref, setPref } from "../utils/prefs";
import { isRecord, safeFilename } from "./policy";
import { MANIFEST_NAME, isPayloadName } from "./format";
import { highestTag, nextTag, parseCalVer } from "./calver";
import {
  formatTree,
  parseDefaultBranch,
  parseRefs,
  parseTree,
  type TreeEntry,
} from "./gitSupport";
import {
  git,
  text,
  GitError,
  NETWORK_TIMEOUT,
  type RepositorySettings,
} from "./git";

/*
 * The Git destination and source of snapshots. The plugin keeps one bare
 * repository in the profile directory and reads and writes it only with
 * explicit object and ref names, so there is no working tree to leave dirty
 * and no remote configuration to drift from the settings: every network
 * command names the configured URL.
 *
 * Refs in that repository:
 * - refs/zotero-dure/remote/heads/* and .../tags/*: the remote's branches and
 *   tags as of the last fetch, replaced and pruned by each fetch.
 * - refs/zotero-dure/pending: the annotated tag of a publication whose push
 *   has not succeeded yet; the gitPending preference describes it.
 */

/** The directory in each release commit that holds the snapshot files. */
export const SNAPSHOT_DIRECTORY = "snapshot";
const MIRROR = "refs/zotero-dure/remote/";
const PENDING_REF = "refs/zotero-dure/pending";
const DEFAULT_BRANCH = "main";

/**
 * The plugin's repository. It belongs to the profile, like the settings that
 * name its URL and account. The data directory is avoided because it can be
 * shared between profiles or kept in a synced folder, where a repository's
 * lock files and frequent writes do not belong.
 */
export function repositoryPath() {
  return PathUtils.join(PathUtils.profileDir, config.addonRef, "repository.git");
}

async function repository() {
  const path = repositoryPath();
  if (!(await IOUtils.exists(PathUtils.join(path, "HEAD")))) {
    await IOUtils.makeDirectory(path, { createAncestors: true });
    await git(["init", "--bare", "--quiet", path]);
  }
  return path;
}

function inRepository(path: string, args: string[]) {
  return ["--git-dir=" + path, ...args];
}

/** Fetches the remote's branches and tags into the mirror refs. */
export async function fetchRepository(settings: RepositorySettings) {
  const path = await repository();
  await git(
    inRepository(path, [
      "fetch",
      "--quiet",
      "--prune",
      "--no-tags",
      settings.url.url,
      "+refs/heads/*:" + MIRROR + "heads/*",
      "+refs/tags/*:" + MIRROR + "tags/*",
    ]),
    {
      username: settings.username,
      helper: "quit",
      timeout: NETWORK_TIMEOUT,
    },
  );
  return path;
}

// Pending publication ------------------------------------------------------

/** A committed and tagged publication whose push has not succeeded yet. */
export interface GitPending {
  url: string;
  branch: string;
  tag: string;
  commit: string;
  tagObject: string;
}

export function readPending(): GitPending | undefined {
  const value = String(getPref("gitPending") || "");
  if (!value) return;
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      isRecord(parsed) &&
      ["url", "branch", "tag", "commit", "tagObject"].every(
        (key) => typeof parsed[key] === "string",
      ) &&
      parseCalVer(parsed.tag as string)
    )
      return parsed as unknown as GitPending;
  } catch {
    // An unreadable record cannot be pushed; it is dropped below.
  }
  setPref("gitPending", "");
}

export async function discardPending() {
  setPref("gitPending", "");
  const path = repositoryPath();
  if (await IOUtils.exists(PathUtils.join(path, "HEAD")))
    await git(inRepository(path, ["update-ref", "-d", PENDING_REF]), {
      allowFailure: true,
    });
}

/**
 * Pushes the pending publication's commit to its branch and its tag
 * together. On success the mirror refs record them and the pending record
 * is cleared; on failure both stay for another attempt.
 */
export async function pushPending(settings: RepositorySettings) {
  const pending = readPending();
  if (!pending) return;
  if (pending.url !== settings.url.url)
    throw new Error(
      `The unpushed publication ${pending.tag} belongs to another repository. Discard it.`,
    );
  const path = await repository();
  await git(
    inRepository(path, [
      "push",
      "--atomic",
      "--quiet",
      settings.url.url,
      pending.commit + ":refs/heads/" + pending.branch,
      pending.tagObject + ":refs/tags/" + pending.tag,
    ]),
    {
      username: settings.username,
      helper: "quit",
      timeout: NETWORK_TIMEOUT,
    },
  );
  await git(
    inRepository(path, [
      "update-ref",
      MIRROR + "heads/" + pending.branch,
      pending.commit,
    ]),
  );
  await git(
    inRepository(path, [
      "update-ref",
      MIRROR + "tags/" + pending.tag,
      pending.tagObject,
    ]),
  );
  await discardPending();
  return pending;
}

// Reading releases -----------------------------------------------------------

export interface GitRelease {
  tag: string;
  /** The tag object, which identifies the release for stale checks. */
  object: string;
  ref: string;
  pending: boolean;
}

/**
 * The release tags known locally: the remote's as of the last fetch, and the
 * pending publication of this repository. Tags that are not release tags
 * are ignored.
 */
export async function releases(settings: RepositorySettings) {
  const path = await repository();
  const refs = parseRefs(
    text(
      await git(
        inRepository(path, [
          "for-each-ref",
          "--format=%(objectname) %(refname)",
          MIRROR + "tags/",
        ]),
      ),
    ),
    MIRROR + "tags/",
  );
  const found = new Map<string, GitRelease>();
  for (const [tag, object] of refs)
    if (parseCalVer(tag))
      found.set(tag, {
        tag,
        object,
        ref: MIRROR + "tags/" + tag,
        pending: false,
      });
  const pending = readPending();
  if (pending && pending.url === settings.url.url && !found.has(pending.tag))
    found.set(pending.tag, {
      tag: pending.tag,
      object: pending.tagObject,
      ref: PENDING_REF,
      pending: true,
    });
  return found;
}

export function newestRelease(found: Map<string, GitRelease>) {
  const tag = highestTag(found.keys());
  return tag ? found.get(tag) : undefined;
}

/**
 * Copies the snapshot files of a release into a new temporary directory, so
 * that the shared validation reads them like synced attachments. Entries
 * other than regular files, unsafe names, and names that collide regardless
 * of case are rejected; other names are ignored, as for attachments.
 */
export async function extractRelease(release: GitRelease) {
  const path = await repository();
  const listing = await git(
    inRepository(path, [
      "ls-tree",
      "-z",
      release.ref + "^{commit}:" + SNAPSHOT_DIRECTORY,
    ]),
    { allowFailure: true },
  );
  if (listing.exitCode !== 0)
    throw new Error(
      `Release ${release.tag} has no ${SNAPSHOT_DIRECTORY} directory`,
    );
  const directory = await IOUtils.createUniqueDirectory(
    Zotero.getTempDirectory().path,
    config.addonRef + "-release-",
  );
  try {
    const paths = new Map<string, string>();
    const seen = new Set<string>();
    for (const entry of parseTree(text(listing))) {
      if (!safeFilename(entry.name))
        throw new Error("Invalid snapshot filename in release " + release.tag);
      if (entry.type !== "blob" || !/^100(644|755)$/.test(entry.mode))
        throw new Error(
          `Unsupported entry in release ${release.tag}: ${entry.name}`,
        );
      if (seen.has(entry.name.toLowerCase()))
        throw new Error("Duplicate snapshot file: " + entry.name);
      seen.add(entry.name.toLowerCase());
      if (!isPayloadName(entry.name) && entry.name !== MANIFEST_NAME) continue;
      const blob = await git(
        inRepository(path, ["cat-file", "blob", entry.object]),
      );
      const file = PathUtils.join(directory, entry.name);
      await IOUtils.write(file, blob.stdout);
      paths.set(entry.name, file);
    }
    return { directory, paths };
  } catch (error) {
    await IOUtils.remove(directory, { recursive: true });
    throw error;
  }
}

// Publishing -------------------------------------------------------------

/** A commit built from the confirmed files, not yet tagged or pushed. */
export interface GitStage {
  url: string;
  branch: string;
  commit: string;
  tag: string;
  /** The newest release that the new one follows. */
  previous?: GitRelease;
}

async function identity(path: string) {
  const configured = async (key: string) =>
    (
      await git(inRepository(path, ["config", "--get", key]), {
        allowFailure: true,
      })
    ).exitCode === 0;
  // Fall back to a fixed identity rather than fail on a computer where Git
  // was installed only to publish; the push itself is authorized by the
  // account, not by this name.
  return {
    name: (await configured("user.name")) ? undefined : config.addonName,
    email: (await configured("user.email"))
      ? undefined
      : config.addonRef + "@localhost",
  };
}

function identityArgs(fallback: { name?: string; email?: string }) {
  const args: string[] = [];
  if (fallback.name) args.push("-c", "user.name=" + fallback.name);
  if (fallback.email) args.push("-c", "user.email=" + fallback.email);
  return args;
}

/**
 * Pushes an earlier pending publication of this repository, fetches, and
 * builds a commit whose `snapshot` directory holds exactly the files in
 * `directory`, keeping every other path of the branch. Nothing is tagged or
 * pushed yet, so a later failure leaves only unreferenced objects.
 */
export async function stageRelease(
  settings: RepositorySettings,
  directory: string,
  names: string[],
): Promise<GitStage> {
  const pending = readPending();
  if (pending && pending.url === settings.url.url) {
    try {
      await pushPending(settings);
    } catch (error) {
      if (!(error instanceof GitError)) throw error;
      throw new GitError(
        `The earlier publication ${pending.tag} has not been pushed: ${error.message}`,
        error.failure,
        error.detail,
      );
    }
  }
  const path = await fetchRepository(settings);
  const found = await releases(settings);
  const remoteHead = await git(
    ["ls-remote", "--symref", settings.url.url, "HEAD"],
    {
      username: settings.username,
      helper: "quit",
      timeout: NETWORK_TIMEOUT,
    },
  );
  const branch = parseDefaultBranch(text(remoteHead)) || DEFAULT_BRANCH;
  const heads = parseRefs(
    text(
      await git(
        inRepository(path, [
          "for-each-ref",
          "--format=%(objectname) %(refname)",
          MIRROR + "heads/",
        ]),
      ),
    ),
    MIRROR + "heads/",
  );
  const parent = heads.get(branch);

  const hashes = text(
    await git(
      inRepository(path, [
        "hash-object",
        "-w",
        "--no-filters",
        "--",
        ...names.map((name) => PathUtils.join(directory, name)),
      ]),
    ),
  )
    .trim()
    .split(/\r?\n/);
  const snapshotTree = text(
    await git(inRepository(path, ["mktree", "-z"]), {
      input: formatTree(
        names.map((name, index) => ({
          mode: "100644",
          type: "blob",
          object: hashes[index],
          name,
        })),
      ),
    }),
  ).trim();
  const kept: TreeEntry[] = parent
    ? parseTree(
        text(await git(inRepository(path, ["ls-tree", "-z", parent]))),
      ).filter((entry) => entry.name !== SNAPSHOT_DIRECTORY)
    : [];
  const root = text(
    await git(inRepository(path, ["mktree", "-z"]), {
      input: formatTree([
        ...kept,
        {
          mode: "040000",
          type: "tree",
          object: snapshotTree,
          name: SNAPSHOT_DIRECTORY,
        },
      ]),
    }),
  ).trim();
  const tag = nextTag(found.keys(), new Date());
  const fallback = await identity(path);
  const commit = text(
    await git(
      [
        ...identityArgs(fallback),
        ...inRepository(path, [
          "commit-tree",
          root,
          ...(parent ? ["-p", parent] : []),
          "-m",
          `Publish ${config.addonName} snapshot ${tag}`,
        ]),
      ],
    ),
  ).trim();
  return {
    url: settings.url.url,
    branch,
    commit,
    tag,
    previous: newestRelease(found),
  };
}

/**
 * Tags a staged commit and records it as pending, so that a failed push can
 * be retried with exactly this commit and tag.
 */
export async function recordStage(stage: GitStage) {
  const path = await repository();
  const fallback = await identity(path);
  const local = "refs/tags/" + stage.tag;
  await git(
    [
      ...identityArgs(fallback),
      ...inRepository(path, [
        "tag",
        "--force",
        "--annotate",
        "--message",
        `${config.addonName} snapshot ${stage.tag}`,
        stage.tag,
        stage.commit,
      ]),
    ],
  );
  const tagObject = text(
    await git(inRepository(path, ["rev-parse", "--verify", local])),
  ).trim();
  await git(inRepository(path, ["update-ref", PENDING_REF, tagObject]));
  await git(inRepository(path, ["update-ref", "-d", local]));
  const pending: GitPending = {
    url: stage.url,
    branch: stage.branch,
    tag: stage.tag,
    commit: stage.commit,
    tagObject,
  };
  setPref("gitPending", JSON.stringify(pending));
  return pending;
}
