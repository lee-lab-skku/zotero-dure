# Snapshot format

A snapshot consists of UTF-8 files captured once and validated the same way for both delivery paths.
The group library stores one bundle attached to one item.
Builds with [Git delivery](git-delivery.md) can also store the same files in a tagged commit with a manifest.

## Compatibility

Members and publishers may run different versions of the plugin, and Zotero updates each member's copy on its own schedule.
A plugin writes only the current format and reads that format and the one before it.
Members whose plugin updated first therefore keep restoring the earlier snapshot, and the administrator's next publication replaces it in place.
A plugin rejects every other format number without falling back to older snapshots, and says for a later one that the plugin needs an update.

| Layout | Current | Previous | Where to record it |
| --- | --- | --- | --- |
| Group library | `4` | `3` | Marker in Extra and `format` in the bundle |
| Git release | `3` | `2` | `format` in `manifest.json` |

These rules keep a path open from one version to the next.

- **When to change** &mdash; If a change makes a snapshot unreadable by existing plugins, change the affected format number.
  A change to the common payload requires both numbers to change.
- **One step** &mdash; A release raises a format by one at most and keeps reading the format that it replaces.
  Dropping that earlier format is a later release's change.
- **Earlier rules** &mdash; Read an earlier format's files by its own rules.
  The previous formats had no `actions.json`, so that file makes such a snapshot invalid.
  The current [protections](architecture.md#preference-protections) apply to every format.
- **Older plugins** &mdash; Members restore nothing from a later format until Zotero updates their plugin.
  Versions up to 0.2.1 report it as an unsupported format.
- **The plugin itself** &mdash; A snapshot never holds Zotero Dure at an [exact version](architecture.md#add-on-installation).
  Members held there could not read a later format, nor get the version that reads it.
  Publishing refuses to write such a record, and restoration ignores one that an earlier version or an edit left.
  Zotero's own settings for updating plugins are [protected](architecture.md#preference-protections) for the same reason.
- **Publishing profiles** &mdash; Update every profile that publishes to a group before the first publication in a new format.
  Versions up to 0.2.1 take a later format for an item to move to the trash, which would remove the newer snapshot.

These versions wrote the earlier formats.

| Group library | Git release | Written by | Difference from the next format |
| --- | --- | --- | --- |
| `2` | `1` | 0.1.0 | Add-on records always carry an exact version |
| `3` | `2` | 0.2.0 and 0.2.1 | No actions |

An item older than the previous format cannot be replaced.
Move it to the trash before publishing, as [recovery](../guide/groups.md#what-administrators-can-check) describes.

## Payload files

File names must be safe on Windows and Linux and unique regardless of case.
Every file contains UTF-8 text.
`preferences.json` and `addons.json` are required.

| File | Contents | Restoration |
| --- | --- | --- |
| `preferences.json` | Object mapping full preference names to strings, booleans or signed 32-bit integers | Check every value's type before dropping [protected preferences](architecture.md#preference-protections) |
| `addons.json` | Array of [add-on records](#add-on-records) with unique IDs | [Install missing add-ons and exact versions](architecture.md#add-on-installation) |
| `actions.json` | Array of [action records](#action-records) with unique IDs, present only when the policy selects actions | [Merge into the member's actions](architecture.md#actions--tags-actions) |
| `.csl` | CSL style | Install each style |
| `.js` | Translator beginning with a JSON metadata block containing `translatorID` | Install each translator, keeping the existing file name when replacing the same ID |
| `.csv` | Better BibTeX data | Write under its own name in the member's `better-bibtex` folder |

A listed CSV file that breaks any of these rules invalidates the entire snapshot.

- **Characters** &mdash; Use at most 100 characters drawn from ASCII letters, digits, dots, hyphens and underscores.
- **Name** &mdash; Start with a letter or digit and end in lowercase `.csv`.
- **Size** &mdash; Limit content to 1 MiB because Better BibTeX reads a whole table when generating a key.

## Add-on records

Each record in `addons.json` has an `id` and an `autoUpdate` value, which decides its other fields.
URLs must use HTTPS without credentials.

| `autoUpdate` | Other fields | Meaning |
| --- | --- | --- |
| `default` or `on` | `updateURL` | Members keep any installed version, or install the newest compatible one in this update manifest |
| `off` | `version` and `spec` | Members install exactly this version from the download at `spec` |

Members set Zotero's automatic update setting for the add-on to the same value.

A record can also carry the add-on's `name` in the publisher's profile, of at most 100 characters without control characters.
Members see it, together with the ID, for an add-on that they do not have.
Nothing else depends on it, so restoration ignores a missing or unfit name.
Versions that do not know the field ignore it too, which is why it needed no new format number.

## Action records

Each record in `actions.json` has the `id` under which Actions & Tags stores the action and the `action` object itself.
The object needs integers in `event` and `operation`, a string in `data` and a boolean in `enabled`.
Publishing leaves out `shortcut`, and restoration [ignores](architecture.md#actions--tags-actions) one that is present after checking that it is a string.
Other fields, such as `name` and `showInMenu`, pass through unchanged.

## Zotero versions

The group bundle and the Git manifest can carry `zoteroVersions`, the Zotero versions that the group's policy asks members to run.
It is an object with `min`, `max` or both, in the form that the [policy](policy.md#validation) requires.
Members whose Zotero is outside these inclusive bounds get a [warning](architecture.md#zotero-versions) instead of the snapshot.

The field is not a payload file, so the payload and its checks stay the same.
Restoration rejects a snapshot with an unfit value, because ignoring it could apply the snapshot in a version that it excludes.

Plugins up to 1.0.0-beta.1 do not know the field and apply the snapshot in any Zotero version that they run in.
They still read everything else, so the field needed no new format number.

## Group snapshot item

Members count every regular item outside the trash with the snapshot title or a marker line.
A group holds exactly one such item.
With more, members restore nothing and the plugin refuses to publish.

| Property | Required value |
| --- | --- |
| Item type | Document |
| Title | `Zotero Dure snapshot` |
| Marker line in Extra | `Zotero Dure snapshot format: 4`, or `3` in a snapshot of the previous format |
| Digest line in Extra | `Zotero Dure snapshot sha256: ` followed by the bundle's lowercase hexadecimal SHA-256 |
| Attachment | One stored file named `snapshot.json`, ignoring trashed attachments |

Reject another format number or an invalid or missing digest line.
The bundle's `format` has to match the marker.
Publishing replaces the file in place and members [wait for sync](architecture.md#reading-the-snapshot) when the attachment has yet to arrive.
`format.ts` defines the title, marker and file name independently of the plugin's display name.
Changing them would make existing snapshots unreadable.

## Group bundle

`snapshot.json` is a JSON object containing the text of each file.

```json
{
  "format": 4,
  "createdAt": "2026-12-22T01:00:00.000Z",
  "files": [
    {
      "name": "addons.json",
      "sha256": "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
      "content": "[]"
    },
    {
      "name": "preferences.json",
      "sha256": "db61c58d0f9226d4a86abb543e0d96fbf8236c7c0e97c39111917fcb253fff09",
      "content": "{\"extensions.zotero.automaticSnapshots\":false}"
    }
  ]
}
```

The bundle has these fields.

| Field | Value |
| --- | --- |
| `format` | The number `4`, or `3` in a snapshot of the previous format |
| `createdAt` | A date string that parses |
| `files` | Array with one `{ name, sha256, content }` entry per [payload file](#payload-files), including `preferences.json` and `addons.json` |
| `zoteroVersions` | Optional [Zotero versions](#zotero-versions) |

Each `content` holds the file's text.
Its `sha256` is the lowercase hexadecimal SHA-256 of the UTF-8 bytes.
Members write and install those bytes, identical to the bytes a Git release would carry.

## Git release

A Git snapshot release is a commit on the configuration repository's default branch with an annotated tag.
The tag name and [manifest](#manifest) format define this layout.
There is no marker.

- **Directory** &mdash; The files are regular files in a `snapshot` directory at the root of the commit, under the [payload name rules](#payload-files).
  Another kind of entry there, such as a directory or a link, makes the release invalid.
  Publishing replaces only this directory and keeps the rest of the branch.
- **Tag name** &mdash; `YEAR.MONTH.PATCH` without zero padding, matching `^[1-9][0-9]{3}\.([1-9]|1[0-2])\.(0|[1-9][0-9]{0,8})$`, such as `2026.12.0`.
  Members restore the tag that is highest by numeric comparison and ignore every tag name that does not match.
- **Next tag** &mdash; The year and month are taken in UTC, and the patch counts from 0 within the month.
  When the highest tag is from the current month or a later one, the next tag continues its month, so tags always increase.
- **Push** &mdash; The commit's parent is the tip of the remote's default branch, which falls back to `main` in an empty repository.
  The branch and the tag are pushed together with `--atomic`, never forced, and a published tag is never moved.

## Manifest

Each Git release includes `manifest.json` alongside the payload files.

| Field | Value |
| --- | --- |
| `format` | The number `3`, or `2` in a release of the previous format |
| `createdAt` | A date string that parses |
| `files` | Array with one `{ name, sha256 }` entry per other file, including `preferences.json` and `addons.json` |
| `zoteroVersions` | Optional [Zotero versions](#zotero-versions) |

Each `sha256` is the lowercase hexadecimal SHA-256 of the corresponding file.
Restoration requires an exact match between the files and the list and checks every digest.
