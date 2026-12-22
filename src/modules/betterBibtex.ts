import { safeFilename } from "./policy";

/*
 * Better BibTeX data files: tables in the `better-bibtex` folder of the Zotero
 * data directory that Better BibTeX reads as configuration. The citation-key
 * formula's `.acronym("name")` lookup reads `name.csv` there, so a formula
 * that uses it produces other keys without the same table. Better BibTeX keeps
 * its databases and caches elsewhere or under other extensions, and only
 * `.csv` files are accepted, so they are never carried.
 *
 * Better BibTeX reads a lookup table on its first use after startup and keeps
 * it until Zotero restarts or its citekeyFormat preference changes, so a
 * member restarts Zotero after a table changes.
 */

/** The folder name, as Better BibTeX derives it from the data directory. */
export const BETTER_BIBTEX_FOLDER = "better-bibtex";

/**
 * The largest file carried. Better BibTeX reads a lookup table whole and
 * synchronously while it generates a key, and every member downloads it; an
 * exception table with one name per row stays far below this size.
 */
export const BETTER_BIBTEX_FILE_LIMIT = 1024 * 1024;

/** The size problem of a data file of `size` bytes, if any. */
export function betterBibtexSizeProblem(size: number) {
  return size > BETTER_BIBTEX_FILE_LIMIT ? "larger than 1 MiB" : undefined;
}

/**
 * A data file name: ASCII letters, digits, dots, hyphens, and underscores,
 * starting with a letter or digit and ending in a lowercase `.csv`, which is
 * the extension Better BibTeX appends to a lookup name. The ASCII restriction
 * keeps the name identical in a formula, a group attachment, a Git tree, and
 * the file systems of Windows, macOS, and Linux, which normalize other
 * characters differently.
 */
export function isBetterBibtexFileName(name: string) {
  return (
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\.csv$/.test(name) && safeFilename(name)
  );
}

/**
 * Why a data file's content cannot be carried, or undefined when it can: it
 * must be UTF-8 text, which is how Better BibTeX reads it, within the size
 * limit.
 */
export function betterBibtexFileProblem(data: Uint8Array): string | undefined {
  const size = betterBibtexSizeProblem(data.byteLength);
  if (size) return size;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return "not UTF-8 text";
  }
  if (text.includes("\u0000")) return "not text";
}

export function betterBibtexDirectory() {
  return PathUtils.join(Zotero.DataDirectory.dir, BETTER_BIBTEX_FOLDER);
}

/** The data files that the profile's folder holds, by name. */
export async function listBetterBibtexFiles(): Promise<string[]> {
  const directory = betterBibtexDirectory();
  if (!(await IOUtils.exists(directory))) return [];
  const names: string[] = [];
  for (const path of await IOUtils.getChildren(directory)) {
    const name = PathUtils.filename(path);
    if (!isBetterBibtexFileName(name)) continue;
    if ((await IOUtils.stat(path)).type === "regular") names.push(name);
  }
  return names.sort((a, b) => a.localeCompare(b));
}

/** A selected file as found in the profile's folder. */
export interface BetterBibtexFileState {
  name: string;
  data?: Uint8Array;
  problem?: string;
}

/**
 * Reads the named files from the profile's folder. Names that are not found
 * are left out; a file that cannot be read whole carries its problem.
 */
export async function readBetterBibtexFiles(
  names: string[],
): Promise<BetterBibtexFileState[]> {
  const directory = betterBibtexDirectory();
  const found: BetterBibtexFileState[] = [];
  for (const name of names) {
    const path = PathUtils.join(directory, name);
    if (!(await IOUtils.exists(path))) continue;
    const info = await IOUtils.stat(path);
    if (info.type !== "regular")
      found.push({ name, problem: "not a regular file" });
    else {
      // The size is checked first, so an oversized file is never loaded.
      const problem = betterBibtexSizeProblem(info.size ?? 0);
      found.push(
        problem ? { name, problem } : { name, data: await IOUtils.read(path) },
      );
    }
  }
  return found;
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++)
    if (a[index] !== b[index]) return false;
  return true;
}

/**
 * Writes validated data files into the profile's folder, creating it when
 * missing, and returns the names whose content changed. Every target is
 * checked before the first write, and each file is written to a temporary
 * file and renamed over its target, so Better BibTeX never reads a partial
 * table. Files of other names are left as they are.
 */
export async function writeBetterBibtexFiles(
  files: { name: string; data: Uint8Array }[],
  beforeEach: () => void = () => {},
): Promise<string[]> {
  if (!files.length) return [];
  const directory = betterBibtexDirectory();
  await IOUtils.makeDirectory(directory, {
    createAncestors: true,
    ignoreExisting: true,
  });
  const changed: typeof files = [];
  for (const file of files) {
    if (!isBetterBibtexFileName(file.name))
      throw new Error("Invalid Better BibTeX data file name: " + file.name);
    const path = PathUtils.join(directory, file.name);
    if (!(await IOUtils.exists(path))) {
      changed.push(file);
      continue;
    }
    const info = await IOUtils.stat(path);
    if (info.type !== "regular")
      throw new Error(
        "Not a regular file in the Better BibTeX folder: " + file.name,
      );
    if (
      info.size !== file.data.byteLength ||
      !sameBytes(await IOUtils.read(path), file.data)
    )
      changed.push(file);
  }
  for (const file of changed) {
    beforeEach();
    const path = PathUtils.join(directory, file.name);
    const temporary = path + ".zotero-dure.tmp";
    await IOUtils.remove(temporary, { ignoreAbsent: true });
    await IOUtils.write(path, file.data, { tmpPath: temporary, flush: true });
  }
  return changed.map((file) => file.name);
}
