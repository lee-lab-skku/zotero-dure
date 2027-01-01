import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  GROUP_FORMAT,
  NewerFormat,
  PREVIOUS_GROUP_FORMAT,
  decodeBundle,
  encodeBundle,
  parseExtra,
  snapshotExtra,
  type PayloadFile,
} from "../../src/modules/format";

const sha256 = (data: Uint8Array) =>
  createHash("sha256").update(data).digest("hex");
const bytes = (text: string) => new TextEncoder().encode(text);
const DIGEST = "d".repeat(64);
const CREATED = "2026-12-22T00:00:00.000Z";

const PAYLOAD: PayloadFile[] = [
  { name: "addons.json", data: bytes("[]") },
  {
    name: "lab-citekey-exceptions.csv",
    data: bytes("\ufefffull,acronym\n한국시험,KT\n"),
  },
  { name: "preferences.json", data: bytes('{"extensions.zotero.a":true}') },
];

function bundleOf(files: unknown[], extra: Record<string, unknown> = {}) {
  return bytes(
    JSON.stringify({
      format: GROUP_FORMAT,
      createdAt: CREATED,
      files,
      ...extra,
    }),
  );
}

test("the Extra field carries the marker and the bundle digest", () => {
  assert.deepEqual(parseExtra(snapshotExtra(DIGEST)), {
    marked: true,
    format: GROUP_FORMAT,
    sha256: DIGEST,
  });
  assert.equal(
    snapshotExtra(DIGEST),
    "Zotero Dure snapshot format: 4\nZotero Dure snapshot sha256: " + DIGEST,
  );
  // Surrounding lines and whitespace are allowed.
  assert.deepEqual(
    parseExtra(
      "note\n Zotero Dure snapshot format: 4 \nZotero Dure snapshot sha256: " +
        DIGEST +
        "\n",
    ),
    { marked: true, format: 4, sha256: DIGEST },
  );
  for (const extra of [
    "",
    "Lab configuration snapshot format: 4",
    "See Zotero Dure snapshot format: 4 for details",
  ])
    assert.deepEqual(
      parseExtra(extra),
      { marked: false, format: undefined, sha256: undefined },
      extra,
    );
});

test("a marker line counts even when its number or digest is invalid", () => {
  for (const extra of [
    "Zotero Dure snapshot format: two",
    "Zotero Dure snapshot format: 4\nZotero Dure snapshot format: 1",
  ]) {
    const parsed = parseExtra(extra);
    assert.equal(parsed.marked, true, extra);
    assert.equal(parsed.format, undefined, extra);
  }
  for (const hash of [
    "Zotero Dure snapshot sha256: " + DIGEST.toUpperCase(),
    "Zotero Dure snapshot sha256: abc",
    "Zotero Dure snapshot sha256: " +
      DIGEST +
      "\nZotero Dure snapshot sha256: " +
      "e".repeat(64),
  ])
    assert.equal(
      parseExtra("Zotero Dure snapshot format: 4\n" + hash).sha256,
      undefined,
      hash,
    );
  // A repeated identical line does not disagree.
  assert.equal(
    parseExtra(snapshotExtra(DIGEST) + "\n" + snapshotExtra(DIGEST)).sha256,
    DIGEST,
  );
});

test("a bundle carries each payload file as text with its digest", () => {
  const encoded = encodeBundle(PAYLOAD, CREATED, sha256);
  const parsed = JSON.parse(new TextDecoder().decode(encoded));
  assert.equal(parsed.format, GROUP_FORMAT);
  assert.equal(parsed.createdAt, CREATED);
  assert.deepEqual(
    parsed.files.map((file: { name: string }) => file.name),
    PAYLOAD.map((file) => file.name),
  );
  const decoded = decodeBundle(encoded, sha256);
  assert.equal(decoded.createdAt, CREATED);
  // The bytes, including a byte order mark, survive the round trip.
  assert.deepEqual(
    decoded.files.map(({ name, data, sha256: digest }) => [name, data, digest]),
    PAYLOAD.map(({ name, data }) => [name, data, sha256(data)]),
  );
});

test("a bundle carries the Zotero versions beside its files", () => {
  const versions = { min: "10.0", max: "10.*" };
  const encoded = encodeBundle(PAYLOAD, CREATED, sha256, versions);
  const parsed = JSON.parse(new TextDecoder().decode(encoded));
  assert.deepEqual(parsed.zoteroVersions, versions);
  // Plugins that do not know the field read the same format and files.
  assert.equal(parsed.format, GROUP_FORMAT);
  assert.equal(parsed.files.length, PAYLOAD.length);
  assert.deepEqual(decodeBundle(encoded, sha256).zoteroVersions, versions);
  const without = encodeBundle(PAYLOAD, CREATED, sha256);
  assert.equal("zoteroVersions" in JSON.parse(new TextDecoder().decode(without)), false);
  // Ignoring an unfit value could apply the snapshot where it must not be.
  parsed.zoteroVersions = { min: "latest" };
  assert.throws(
    () => decodeBundle(bytes(JSON.stringify(parsed)), sha256),
    /Invalid Zotero versions/,
  );
});

test("publishing refuses payload files that are not UTF-8 text", () => {
  assert.throws(
    () =>
      encodeBundle(
        [...PAYLOAD, { name: "style.csl", data: new Uint8Array([0xc3, 0x28]) }],
        CREATED,
        sha256,
      ),
    /not UTF-8 text: style\.csl/,
  );
});

test("a bundle with another format, a bad digest, or invalid names is rejected", () => {
  const entry = (name: string, content: string) => ({
    name,
    sha256: sha256(bytes(content)),
    content,
  });
  const valid = [entry("preferences.json", "{}"), entry("addons.json", "[]")];
  assert.equal(decodeBundle(bundleOf(valid), sha256).files.length, 2);
  const cases: [Uint8Array, RegExp][] = [
    [
      bundleOf(valid, { format: PREVIOUS_GROUP_FORMAT - 1 }),
      /Unsupported or invalid snapshot bundle/,
    ],
    [bundleOf(valid, { format: "4" }), /Unsupported or invalid/],
    [bundleOf(valid, { createdAt: "never" }), /Unsupported or invalid/],
    [bytes("{"), /Invalid snapshot bundle/],
    [new Uint8Array([0xff]), /not UTF-8 text/],
    [
      bundleOf([valid[0], { ...valid[1], content: "[1]" }]),
      /checksum mismatch: addons\.json/,
    ],
    [
      bundleOf([valid[0], { ...valid[1], sha256: "x" }]),
      /Invalid snapshot file digest/,
    ],
    [
      bundleOf([valid[0], { ...valid[1], content: 1 }]),
      /Invalid snapshot file content/,
    ],
    [bundleOf([valid[0]]), /must contain preferences\.json and addons\.json/],
    [
      bundleOf([...valid, entry("../outside.csv", "a")]),
      /Invalid or duplicate snapshot filename/,
    ],
    [
      bundleOf([...valid, entry("Preferences.json", "{}")]),
      /Invalid or duplicate snapshot filename/,
    ],
    [
      bundleOf([...valid, entry("notes.txt", "")]),
      /Invalid or duplicate snapshot filename/,
    ],
  ];
  for (const [data, error] of cases)
    assert.throws(() => decodeBundle(data, sha256), error);
});

test("a bundle of the previous format is read, and a later one asks for an update", () => {
  const entry = (name: string, content: string) => ({
    name,
    sha256: sha256(bytes(content)),
    content,
  });
  const valid = [entry("preferences.json", "{}"), entry("addons.json", "[]")];
  const actions = entry("actions.json", "[]");
  const previous = decodeBundle(
    bundleOf(valid, { format: PREVIOUS_GROUP_FORMAT }),
    sha256,
  );
  assert.equal(previous.format, PREVIOUS_GROUP_FORMAT);
  assert.equal(previous.files.length, 2);
  assert.equal(decodeBundle(bundleOf(valid), sha256).format, GROUP_FORMAT);
  // Actions came with the current format, so the previous one has no such file.
  assert.equal(decodeBundle(bundleOf([...valid, actions]), sha256).files.length, 3);
  assert.throws(
    () =>
      decodeBundle(
        bundleOf([...valid, actions], { format: PREVIOUS_GROUP_FORMAT }),
        sha256,
      ),
    /Invalid or duplicate snapshot filename/,
  );
  assert.throws(
    () => decodeBundle(bundleOf(valid, { format: GROUP_FORMAT + 1 }), sha256),
    (error: unknown) =>
      error instanceof NewerFormat && error.format === GROUP_FORMAT + 1,
  );
});
