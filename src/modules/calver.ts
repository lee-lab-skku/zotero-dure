/*
 * Release tags of the Git delivery path. A tag names one published snapshot
 * as YEAR.MONTH.PATCH without zero padding, such as 2026.12.0, where PATCH
 * counts publications within the month from 0. Members restore the highest
 * tag by numeric comparison and ignore every tag that does not match.
 */

export interface CalVer {
  year: number;
  month: number;
  patch: number;
}

// No zero padding: "2026.01.0" or "2026.12.01" would sort ambiguously against
// the canonical spelling, so they are not release tags.
const TAG = /^([1-9]\d{3})\.([1-9]|1[0-2])\.(0|[1-9]\d{0,8})$/;

export function parseCalVer(tag: string): CalVer | undefined {
  const match = TAG.exec(tag);
  if (!match) return;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    patch: Number(match[3]),
  };
}

export function formatCalVer(version: CalVer) {
  return `${version.year}.${version.month}.${version.patch}`;
}

export function compareCalVer(a: CalVer, b: CalVer) {
  return a.year - b.year || a.month - b.month || a.patch - b.patch;
}

/** The highest release tag among `tags`, ignoring names that do not match. */
export function highestTag(tags: Iterable<string>): string | undefined {
  let best: { tag: string; version: CalVer } | undefined;
  for (const tag of tags) {
    const version = parseCalVer(tag);
    if (version && (!best || compareCalVer(version, best.version) > 0))
      best = { tag, version };
  }
  return best?.tag;
}

/**
 * The tag for the next publication at `now`, taking the year and month in UTC
 * so that the result does not depend on the administrator's time zone.
 *
 * Patch numbers continue within the month of the highest existing tag. When
 * that tag is from the current month or, through a clock difference, from a
 * later one, the next tag continues its month, so tags always increase.
 */
export function nextTag(tags: Iterable<string>, now: Date): string {
  const current: CalVer = {
    year: now.getUTCFullYear(),
    month: now.getUTCMonth() + 1,
    patch: 0,
  };
  const highest = highestTag(tags);
  const version = highest && parseCalVer(highest);
  if (version && compareCalVer(version, current) >= 0)
    return formatCalVer({ ...version, patch: version.patch + 1 });
  return formatCalVer(current);
}
