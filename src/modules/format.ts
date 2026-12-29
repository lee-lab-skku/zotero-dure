import { isRecord, safeFilename } from "./policy";
import { isBetterBibtexFileName } from "./betterBibtex";

// Snapshot contract. These literals are part of the format, so they do not
// follow the display name: renaming them makes earlier snapshots unreadable.
export const SNAPSHOT_TITLE = "Zotero Dure snapshot";
/**
 * The group library's format: one item whose single attachment is the
 * bundle. Version 0.1.0 used format 2, whose add-on records always carried
 * an exact version, and 0.2.0 used format 3, which had no actions.
 */
export const GROUP_FORMAT = 4;
/** A Git release's manifest format, which was 1 in 0.1.0 and 2 in 0.2.0. */
export const RELEASE_FORMAT = 3;
export const MARKER_PREFIX = "Zotero Dure snapshot format: ";
const HASH_PREFIX = "Zotero Dure snapshot sha256: ";
export const BUNDLE_NAME = "snapshot.json";
export const MANIFEST_NAME = "manifest.json";
export const ACTIONS_NAME = "actions.json";

/** Lowercase hexadecimal SHA-256 of some bytes. */
export type Hasher = (data: Uint8Array) => string;

const SHA256 = /^[a-f0-9]{64}$/;

/**
 * The snapshot fields of an item's Extra field. `marked` says whether any
 * line starts with the marker, which makes the item count as a snapshot item
 * even when the rest is invalid. `format` and `sha256` are set only when
 * their lines are present, well formed, and do not disagree.
 */
export interface SnapshotExtra {
  marked: boolean;
  format?: number;
  sha256?: string;
}

export function parseExtra(extra: string): SnapshotExtra {
  const formats = new Set<string>();
  const hashes = new Set<string>();
  for (const line of extra.split("\n")) {
    const value = line.trim();
    if (value.startsWith(MARKER_PREFIX))
      formats.add(value.slice(MARKER_PREFIX.length));
    else if (value.startsWith(HASH_PREFIX))
      hashes.add(value.slice(HASH_PREFIX.length));
  }
  const [format] = formats;
  const [sha256] = hashes;
  return {
    marked: formats.size > 0,
    format:
      formats.size === 1 && /^\d+$/.test(format) ? Number(format) : undefined,
    sha256: hashes.size === 1 && SHA256.test(sha256) ? sha256 : undefined,
  };
}

/** The Extra field of the group's snapshot item for a bundle's digest. */
export function snapshotExtra(sha256: string) {
  return MARKER_PREFIX + GROUP_FORMAT + "\n" + HASH_PREFIX + sha256;
}

/**
 * Whether a file belongs to the format: the two required JSON files, the
 * optional file of Actions & Tags actions, styles, translators, and Better BibTeX data files, which keep the name they have in
 * the `better-bibtex` folder.
 */
export function isPayloadName(name: string) {
  return (
    name === "preferences.json" ||
    name === "addons.json" ||
    name === ACTIONS_NAME ||
    name.endsWith(".csl") ||
    name.endsWith(".js") ||
    isBetterBibtexFileName(name)
  );
}

/**
 * Checks the names that a manifest or a bundle lists: each is a safe payload
 * name, unique regardless of case, and both required files are present.
 */
function checkPayloadNames(names: unknown[]) {
  const seen = new Set<string>();
  for (const name of names) {
    if (
      typeof name !== "string" ||
      !safeFilename(name) ||
      !isPayloadName(name) ||
      seen.has(name.toLowerCase())
    )
      throw new Error("Invalid or duplicate snapshot filename");
    seen.add(name.toLowerCase());
  }
  if (!seen.has("preferences.json") || !seen.has("addons.json"))
    throw new Error("Snapshot must contain preferences.json and addons.json");
}

export interface SnapshotFile {
  name: string;
  sha256: string;
}
export interface Manifest {
  format: typeof RELEASE_FORMAT;
  createdAt: string;
  files: SnapshotFile[];
}

/** Validates a Git release's `manifest.json`. */
export function parseManifest(value: unknown): Manifest {
  if (
    !isRecord(value) ||
    value.format !== RELEASE_FORMAT ||
    typeof value.createdAt !== "string" ||
    !Number.isFinite(Date.parse(value.createdAt)) ||
    !Array.isArray(value.files)
  )
    throw new Error("Unsupported or invalid snapshot manifest");
  const files: unknown[] = value.files;
  checkPayloadNames(files.map((entry) => isRecord(entry) && entry.name));
  return {
    format: RELEASE_FORMAT,
    createdAt: value.createdAt,
    files: files.map((entry) => {
      const { name, sha256 } = entry as Record<string, unknown>;
      if (typeof sha256 !== "string" || !SHA256.test(sha256))
        throw new Error("Invalid snapshot file digest: " + String(name));
      return { name: name as string, sha256 };
    }),
  };
}

/** A payload file's name and bytes. */
export interface PayloadFile {
  name: string;
  data: Uint8Array;
}
/** A payload file with its digest, as members validate it. */
export interface VerifiedFile extends PayloadFile {
  sha256: string;
}

/**
 * Decodes a payload file as UTF-8 text. Every payload file is text, and a
 * byte order mark is kept, so encoding the text again gives the same bytes on
 * both delivery paths.
 */
export function payloadText(file: PayloadFile) {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      file.data,
    );
  } catch {
    throw new Error("Snapshot file is not UTF-8 text: " + file.name);
  }
}

/**
 * The group library's bundle: every payload file as text in one JSON file,
 * so that one attachment, replaced as a whole, carries the snapshot.
 */
export function encodeBundle(
  files: PayloadFile[],
  createdAt: string,
  sha256: Hasher,
): Uint8Array {
  checkPayloadNames(files.map((file) => file.name));
  const bundle = {
    format: GROUP_FORMAT,
    createdAt,
    files: files.map((file) => ({
      name: file.name,
      sha256: sha256(file.data),
      content: payloadText(file),
    })),
  };
  return new TextEncoder().encode(JSON.stringify(bundle, null, 2) + "\n");
}

/**
 * Reads a bundle and checks its envelope, its names, and each file's digest.
 * The payload's contents are validated afterwards, as for a release.
 */
export function decodeBundle(
  data: Uint8Array,
  sha256: Hasher,
): { createdAt: string; files: VerifiedFile[] } {
  let value: unknown;
  try {
    value = JSON.parse(payloadText({ name: BUNDLE_NAME, data }));
  } catch (error) {
    throw new Error("Invalid snapshot bundle: " + String(error));
  }
  if (
    !isRecord(value) ||
    value.format !== GROUP_FORMAT ||
    typeof value.createdAt !== "string" ||
    !Number.isFinite(Date.parse(value.createdAt)) ||
    !Array.isArray(value.files)
  )
    throw new Error("Unsupported or invalid snapshot bundle");
  const entries: unknown[] = value.files;
  checkPayloadNames(entries.map((entry) => isRecord(entry) && entry.name));
  const files = entries.map((entry) => {
    const { name, sha256: digest, content } = entry as Record<string, unknown>;
    if (typeof digest !== "string" || !SHA256.test(digest))
      throw new Error("Invalid snapshot file digest: " + String(name));
    if (typeof content !== "string")
      throw new Error("Invalid snapshot file content: " + String(name));
    const bytes = new TextEncoder().encode(content);
    if (sha256(bytes) !== digest)
      throw new Error("Snapshot checksum mismatch: " + String(name));
    return { name: name as string, sha256: digest, data: bytes };
  });
  return { createdAt: value.createdAt, files };
}

/**
 * A group snapshot that members cannot apply yet: its attachment or file has
 * not synced, or the file does not match the digest in the item's Extra
 * field. Restoration retries after the next sync and applies nothing.
 */
export class PendingSnapshot extends Error {
  constructor(
    readonly reason: "missing" | "mismatch",
    message: string,
  ) {
    super(message);
  }
}

/**
 * The group holds more than one snapshot item outside the trash. Members
 * restore none of them, and publishing refuses, because any member who can
 * edit the group could have added the others.
 */
export class MultipleSnapshots extends Error {
  constructor(readonly count: number) {
    super(`The group holds ${count} Zotero Dure snapshot items`);
  }
}
