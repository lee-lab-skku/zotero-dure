import { isRecord } from "./policy";

/*
 * The Zotero versions that an administrator chose for the group. A snapshot
 * carries them beside its files. In any other version the plugin applies
 * nothing and only warns, because it cannot change which Zotero is installed.
 */

/** Inclusive bounds, of which at least one is set. */
export interface ZoteroVersions {
  min?: string;
  /** May end in `.*`, as in `10.*`, which covers every 10.x version. */
  max?: string;
}

// Up to four numbers, as Zotero numbers its releases and test builds.
const MIN = /^\d{1,9}(\.\d{1,9}){0,3}$/;
const MAX = /^\d{1,9}(\.\d{1,9}){0,3}(\.\*)?$/;

export function isMinVersion(value: unknown): value is string {
  return typeof value === "string" && MIN.test(value);
}

export function isMaxVersion(value: unknown): value is string {
  return typeof value === "string" && MAX.test(value);
}

/** Whether any version can satisfy both bounds. */
export function inOrder(min: string, max: string) {
  const parts = (version: string) =>
    version
      .split(".")
      .map((part) => (part === "*" ? Number.POSITIVE_INFINITY : Number(part)));
  const [low, high] = [parts(min), parts(max)];
  for (let index = 0; index < Math.max(low.length, high.length); index++) {
    const [a, b] = [low[index] ?? 0, high[index] ?? 0];
    if (a !== b) return a < b;
  }
  return true;
}

/**
 * Reads the versions that a snapshot carries, or returns undefined if it has
 * none. An unfit value is an error, because ignoring it would apply the
 * snapshot in versions that it may have excluded.
 */
export function readZoteroVersions(value: unknown): ZoteroVersions | undefined {
  if (value === undefined) return;
  const { min, max } = isRecord(value) ? value : {};
  if (
    (min === undefined && max === undefined) ||
    (min !== undefined && !isMinVersion(min)) ||
    (max !== undefined && !isMaxVersion(max)) ||
    (min !== undefined && max !== undefined && !inOrder(min, max))
  )
    throw new Error("Invalid Zotero versions in the snapshot");
  return {
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
  };
}

export function sameVersions(a?: ZoteroVersions, b?: ZoteroVersions) {
  return a?.min === b?.min && a?.max === b?.max;
}

/** `compareVersions` orders versions as Zotero does, like `Services.vc`. */
export function isOutside(
  versions: ZoteroVersions,
  version: string,
  compareVersions: (a: string, b: string) => number,
) {
  return (
    (versions.min !== undefined &&
      compareVersions(version, versions.min) < 0) ||
    (versions.max !== undefined && compareVersions(version, versions.max) > 0)
  );
}
