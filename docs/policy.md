# Publication policy format

The publication policy records which settings and files an administrator wants to publish and which Zotero versions the group should run.
The editor and publisher share this JSON format.
Members restore the [snapshot](snapshot.md) without reading the policy.

## Storage

The preference `extensions.zotero.zotero-dure.policy` stores compact JSON in the administrator's profile.
The [fixed protections](architecture.md#preference-protections) cover the plugin's preference prefix and keep the policy out of every snapshot.
The value determines how the publisher proceeds.
It also decides whether an administrator's profile [publishes or restores](architecture.md#publishing-profiles).

| Value | Result |
| --- | --- |
| Empty string (default) | No policy configured, publishing blocked |
| Valid policy | Apply the [selection rules](#selection-rules) |
| Any other value | Block publishing and show the validation error |

An incompatible change requires a new `format` number because plugins reject any number other than their own.
Format 1 may gain optional fields.
An earlier version rejects a policy with a field that it does not know, which blocks publishing after a downgrade.

## Example policy

This example illustrates the stored fields, including optional reasons for individual choices.
The rule excludes `citekeyFormat` but still allows `citekeyFormatEditing`.
To preserve a member's own formula, exclude [both preferences](../guide/settings.md#better-bibtex-citation-keys) because opening Better BibTeX settings activates the editing value.

```json
{
  "format": 1,
  "preferences": [
    {
      "branch": "extensions.zotero.translators.better-bibtex",
      "mode": "exclude",
      "keys": [{ "key": "citekeyFormat", "reason": "Members choose their own" }],
      "reason": "Shared export settings"
    }
  ],
  "addons": {
    "mode": "include",
    "ids": [{ "id": "better-bibtex@iris-advies.com" }]
  },
  "styles": [{ "id": "http://www.zotero.org/styles/nature" }],
  "translators": [],
  "betterBibtexFiles": [
    { "name": "lab-citekey-exceptions.csv", "reason": "Exceptions that the citation-key formula looks up" }
  ],
  "actions": [{ "id": "copyNoteLink" }],
  "zoteroVersions": { "min": "10.0", "max": "10.*" }
}
```

## Fields

A policy is an object with the following fields.

| Field | Value |
| --- | --- |
| `format` | The number `1` |
| `preferences` | Array of [branch rules](#branch-rules) |
| `addons` | Object with `mode`, optional `reason` and `ids` (an array of `{ id, reason? }` entries with unique add-on IDs) |
| `styles` | Array of `{ id, reason? }` entries with unique CSL style IDs |
| `translators` | Array of `{ id, reason? }` entries with unique translator IDs |
| `betterBibtexFiles` | Optional array of `{ name, reason? }` entries for files in `better-bibtex` under the administrator's Zotero data directory |
| `actions` | Optional array of `{ id, reason? }` entries with unique IDs of Actions & Tags actions |
| `zoteroVersions` | Optional object with `min`, `max` or both, the [Zotero versions](architecture.md#zotero-versions) that the group's members should run |

Where allowed, `reason` is an optional string shown in the editor and preview.
It has no effect on selection.
The editor always saves `betterBibtexFiles` and `actions`, and omitting either selects nothing of its kind.
It saves `zoteroVersions` only when a version is entered.
File names must follow the [payload rules](snapshot.md#payload-files) and be unique regardless of case.

## Branch rules

Each preference rule has three required fields and an optional `reason`.

| Field | Value |
| --- | --- |
| `branch` | `extensions` or a dotted name below it, unique among rules |
| `mode` | `include` selects only listed keys and `exclude` selects all other keys in the branch |
| `keys` | Array of `{ key, reason? }` entries with possibly dotted keys relative to the branch and unique within the rule |

## Validation

`validatePolicy` rejects invalid policies before publishing.
Each error includes the field path, such as `preferences[0].mode`, for display in the editor and publishing status.

- **Structure** &mdash; Reject unknown fields, missing required fields and incorrect types.
- **Modes** &mdash; Accept only `include` and `exclude`.
- **Uniqueness** &mdash; Reject duplicate branches, keys, IDs and file names within their respective scopes.
- **Branches and keys** &mdash; Require dotted names with non-empty segments and no whitespace or control characters.
- **IDs** &mdash; Require non-empty strings without surrounding spaces.
- **Zotero versions** &mdash; Require up to four numbers separated by dots, after which `max` may end in `.*`, and a `min` no later than `max`.

## Selection rules

Only preferences changed from their defaults, or [carried by a current snapshot](architecture.md#preferences-at-their-defaults), can be published.
For each unprotected name, consider only rules where the branch followed by a dot is a prefix of that name.
Choose the longest such branch if one exists.
The rest of the name is the key relative to that branch.

| Protected | Matching rule | Key listed | Publish |
| --- | --- | --- | --- |
| Yes | &mdash; | &mdash; | No |
| No | None | &mdash; | No |
| No | `include` | Yes | Yes |
| No | `include` | No | No |
| No | `exclude` | Yes | No |
| No | `exclude` | No | Yes |

Other selections use IDs or file names.

- **Add-ons** &mdash; Apply the same include or exclude choice by ID.
  Zotero's automatic update setting for the add-on decides [what the snapshot carries](architecture.md#add-on-installation).
- **Styles, translators and actions** &mdash; Publish only listed IDs.
- **Better BibTeX data** &mdash; Publish only listed regular files whose content passes the [payload checks](snapshot.md#payload-files).
