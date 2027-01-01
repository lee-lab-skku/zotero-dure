import { test } from "node:test";
import assert from "node:assert/strict";
import {
  inOrder,
  isMaxVersion,
  isMinVersion,
  isOutside,
  readZoteroVersions,
} from "../../src/modules/zoteroVersions";

test("bounds are plain versions, and only the last one may end in .*", () => {
  for (const version of ["9", "10.0", "10.0.12", "11.0.1.2"]) {
    assert.equal(isMinVersion(version), true, version);
    assert.equal(isMaxVersion(version), true, version);
  }
  for (const version of ["10.*", "10.0.*"]) {
    assert.equal(isMinVersion(version), false, version);
    assert.equal(isMaxVersion(version), true, version);
  }
  for (const version of ["", " 10", "10.", "*", "10.*.1", "10.x", "10*", 10])
    assert.equal(isMaxVersion(version), false, String(version));
});

test("bounds out of order are told apart", () => {
  for (const [min, max] of [
    ["10.0", "10.*"],
    ["10.0", "10"],
    ["10.0.9", "10.0.10"],
    ["9.0", "10.*"],
    ["10.0.5", "10.0.5"],
  ])
    assert.equal(inOrder(min, max), true, `${min} to ${max}`);
  for (const [min, max] of [
    ["11.0", "10.*"],
    ["10.0.10", "10.0.9"],
    ["10.1", "10.0.*"],
    ["10.0.1", "10"],
  ])
    assert.equal(inOrder(min, max), false, `${min} to ${max}`);
});

test("a snapshot's versions are read, and unfit ones are an error", () => {
  assert.deepEqual(readZoteroVersions({ min: "10.0", max: "10.*" }), {
    min: "10.0",
    max: "10.*",
  });
  assert.deepEqual(readZoteroVersions({ max: "10.*", later: true }), {
    max: "10.*",
  });
  assert.equal(readZoteroVersions(undefined), undefined);
  for (const value of [
    null,
    "10.*",
    {},
    { min: 10 },
    { min: "10.0", max: "latest" },
    { min: "11.0", max: "10.*" },
  ])
    assert.throws(
      () => readZoteroVersions(value),
      /Invalid Zotero versions/,
      JSON.stringify(value),
    );
});

test("both bounds are inclusive, and either may be missing", () => {
  // Zotero's own comparison is covered by the integration tests.
  const compare = (a: string, b: string) =>
    a.localeCompare(b, "en", { numeric: true });
  const outside = (versions: object, version: string) =>
    isOutside(versions, version, compare);
  const range = { min: "10.0.5", max: "10.0.12" };
  assert.deepEqual(
    ["10.0.4", "10.0.5", "10.0.12", "10.0.13"].map((version) =>
      outside(range, version),
    ),
    [true, false, false, true],
  );
  assert.equal(outside({ min: "10.0.5" }, "11.0.1"), false);
  assert.equal(outside({ max: "10.0.12" }, "9.0.6"), false);
});
