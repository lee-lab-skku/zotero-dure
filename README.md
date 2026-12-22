# Zotero Dure

Zotero Dure is a Zotero plugin that distributes a lab's Zotero preferences and add-ons from administrators to members.
An administrator publishes a snapshot of selected settings to the lab's group library.
The members' Zotero then restores it automatically.
It supports Zotero 9 and 10.

This document covers installation, use, and delivery through the group library.
It then covers the publication policy, what is and is not distributed, operation in an editable group, and the development status.

## Installation

Install Zotero Dure on each computer that will publish or restore snapshots.

1. Download `zotero-dure.xpi` from the [latest release](https://github.com/lee-lab-skku/zotero-dure/releases/latest).
1. Open **Tools &rightarrow; Plugins** in Zotero, choose **Install Plugin From File** from the gear menu and select the XPI.

Zotero checks the latest release for updates.
To build from source, follow the [development setup](CONTRIBUTING.md#development-setup) and run `pnpm build`.
The installer is `.scaffold/build/zotero-dure.xpi`.

## Usage

Administrators and members choose the same group, after which administrators publish and members restore:

1. Open Zotero's settings, go to the **Zotero Dure** pane, and choose the lab's group.
   - The choice saves automatically.
   - The list shows the groups that Zotero has already synced.
   - Until a group is chosen, the plugin restores nothing, and the pane's status asks for one.
1. As an administrator, choose what snapshots carry in the [publication policy](#publication-policy), then publish a snapshot.
   - The policy editor and the publishing controls appear only when Zotero records you as the selected group's owner or one of its admins.
   - **Preview publication** in the pane shows what a snapshot would carry and what changes since the group's current snapshot.
     **Tools &rightarrow; Publish Zotero Dure snapshot&hellip;** opens the pane and starts this preview.
   - **Publish this snapshot** publishes exactly what the preview shows to the group library.
     The pane reports the result, including selected add-ons and data files that could not be included.
     If the policy, the group, or the group's current snapshot changes after the preview, publishing asks for a new preview.
   - After publishing, the plugin asks Zotero to sync the group, so members need not wait for its next automatic sync.
     The result says when Zotero sync, or file syncing for group libraries, is not set up in your profile.
1. As a member, sync Zotero or restart it.
   - Restoration runs at startup, after each sync, and when the selected group changes, and the settings pane shows its status and a **Check now** button.
   - Restart Zotero when an installed add-on requires it, or when the status says that Better BibTeX data files changed.

Restoration skips anyone whom Zotero records as an administrator of the group, so administrators' own profiles are never restored.
If an add-on fails to install, the settings applied before it stay applied; resolve the reported problem and retry.

## Delivery

Snapshots reach members through the group library, so each computer needs Zotero sync, including file syncing for group libraries.
The group keeps exactly one item titled **Zotero Dure snapshot**, with one attached file `snapshot.json`.
The first publication creates the item, and later ones replace its file in place and update the checksum that the item records.
Nothing therefore accumulates in the group, its trash, or its file storage.

Members restore the file once it matches the item's checksum, downloading it when it has not synced yet.
They wait without applying anything while the file and the checksum differ, as they do when the item has synced before its file.
[CONTRIBUTING.md](CONTRIBUTING.md#snapshot-format) specifies the group item and its bundle.

Publishing to the group library needs the group to let you edit items and files.
The same permission lets any member who can edit the group's items change what members receive.
The plugin cannot verify who wrote a snapshot there, and the pane's **Delivery** section says so.
[Operating in an editable group](#operating-in-an-editable-group) describes the checks that keep such snapshots under administrators' control, including the **Added By** and **Modified By** columns.

## Publication policy

The publication policy decides what a snapshot captures from the administrator's profile.
It is kept in that profile and edited in the **Zotero Dure** settings pane, and it is never part of a snapshot.
With no policy, publishing selects nothing, and the pane says that the policy is empty.
The policy holds these selections:

- **Preference rules**: Each rule covers a preference branch, such as `extensions.zotero.translators.better-bibtex`, and publishes either only the keys it lists or everything except them.
  For a preference, the rule with the longest matching branch decides, and branches without a rule are never published.
  The editor nests each rule under the broader rules that contain it and marks listed keys that a narrower rule decides.
  It also shows the protected preferences in each branch with their reasons.
- **Add-ons**: Chosen by ID from the installed add-ons; the policy publishes either only those or every add-on except those.
- **Styles and translators**: Chosen from the installed ones; only those listed are published.
- **Better BibTeX data files**: Chosen by name from the `.csv` files in the `better-bibtex` folder of the Zotero data directory; only those listed are published.
- **Reasons**: Each rule, listed key, listed ID, and listed file can carry a reason, which the editor and the preview show.

A field in the editor states, for any preference name, whether it would be published and which rule or protection decides.
Edits save automatically, and an edit that would make the policy invalid is not saved; its error appears next to the control.

A stored policy can become invalid, for example after a change in Zotero's Config Editor.
Publishing is then blocked until the policy is corrected there or replaced with an empty one in the pane.
[CONTRIBUTING.md](CONTRIBUTING.md#publication-policy-format) specifies the stored format.

## Distributed settings

A snapshot carries what the publisher's Zotero holds in the following categories, as the [publication policy](#publication-policy) selects:

- **Preferences**: Settings that the publisher changed from their defaults and that the policy's rules select.
  Publishing reads only preferences whose names start with `extensions.`, where Zotero and plugins usually keep their settings.
- **Add-ons**: Each selected extension whose HTTPS update manifest lists a download for the installed version.
  Members receive that exact version, and the downloaded add-on's ID and version are checked before installation.
  Selected add-ons without such a download are left out and listed in the preview and the publishing result.
- **Styles and translators**: The CSL styles and translators that the policy lists by ID.
- **Better BibTeX data files**: The listed files from the `better-bibtex` folder of the publisher's Zotero data directory, such as formula lookup tables.
  Each must be UTF-8 text of at most 1 MiB with a plain ASCII name ending in `.csv`, which [CONTRIBUTING.md](CONTRIBUTING.md#payload-files) specifies.
  Members' files of the same names are replaced, and their other files in the folder are kept.
  Better BibTeX can keep using a table it has already read until Zotero restarts.
  The restoration status therefore asks for a restart when a file changed.

The citation-key formula and its exception tables travel together only when the policy selects all of them:

- **Formula**: The `citekeyFormat` and `citekeyFormatEditing` keys of the `extensions.zotero.translators.better-bibtex` branch.
  Better BibTeX's settings pane makes the formula in `citekeyFormatEditing` active whenever it opens, so without that key a member's previous formula returns.
- **Tables**: Each file that the formula names, such as `lab-citekey-exceptions.csv` for `.acronym("lab-citekey-exceptions")`.

A new formula applies to new citation keys; Better BibTeX keeps existing keys until a member refreshes them.

Members apply everything that a snapshot carries except the protected preferences, whatever policy their own profile holds.
Preferences are never reset: settings that a snapshot does not carry keep their current values.

## Never distributed

Fixed protections in [policy.ts](src/modules/policy.ts) keep the following preferences out of both publishing and restoration, whatever the policy selects.
The policy editor shows each with its reason:

- **Accounts**: Zotero sync and WebDAV account names and the WebDAV server address.
  Passwords and API keys are kept in Zotero's login store, which the plugin does not read.
- **Paths**: Zotero's data directory settings, the linked attachment base directory, and Better BibTeX's export attachment base directory.
- **Better BibTeX auto-exports**: Each job is stored under its output file path.
- **Actions & Tags link bridge token**: It authorizes local requests to that plugin.
- **Zotero Dure's own settings**: These include the selected group and the publication policy.
- **Credential-like names**: Any preference whose name contains password, passwd, secret, token, API key, or credential.
- **Names outside `extensions.`**: Firefox's own settings, such as network and security preferences, which publishing never reads.

## Operating in an editable group

Zotero Dure runs in a group library where members can edit items and files, as lab groups usually allow.
Zotero records whether you are the owner or an admin of a group, as `isAdmin`, when it syncs the group.
That record decides only who can publish through this plugin, who sees its policy editor and administrator status, and whose profile restoration skips.
It does not decide who can write snapshots.

Any member with edit permission can change what members restore, or stop restoration:

- **Alter**: Change the snapshot's file or the checksum in its item.
  Members apply other content once the two match, and wait while they differ.
- **Block**: Add another item with the snapshot title or marker, or restore one from the trash.
  Members then restore nothing and report that the group holds more than one snapshot item, and publishing to the group refuses until only one remains.
- **Remove**: Trash the snapshot item or its attachment, after which members find no snapshot or wait for its file.

Neither the plugin nor released Zotero checks that a snapshot's author is an administrator, and its checksums detect only incomplete syncing.
Members apply a snapshot without a policy of their own.
A snapshot can therefore change any preference that the protections leave out and install add-ons from any HTTPS address it names.
It can also replace styles, translators, and Better BibTeX data files.

These practices keep snapshots under the administrators' control while the library stays editable:

- **Leave snapshots to administrators**: Ask members not to edit, copy, trash, or restore the snapshot item and its attachment.
- **Check after publishing**: After syncing, confirm that the group has exactly one Zotero Dure snapshot item outside the trash, with one attachment.
  In a group library, Zotero's item list can show **Added By** and **Modified By** columns.
  Each publication edits the item, so its **Modified By** should name the administrator who published last, and its **Added By** an administrator.
- **Check on reports**: Repeat that check when a member reports unexpected settings, add-ons, or restoration status.
- **Republish to recover**: Publishing again replaces the file and its checksum.
  When the group holds other snapshot items, or one that publishing cannot update, the preview says so; move those to the trash yourself, since the plugin never deletes or trashes items.
- **Do not rely on your own profile**: Administrators' profiles are never restored, so a changed snapshot does not show up in their own settings.

## Development status

Snapshots can include Zotero Dure itself when the latest release lists the administrator's installed version.
Members still need to install Zotero Dure once before they can restore snapshots.
The interface is in English only.

A delivery path through a private Git repository exists in the source, but builds leave it out until it has been tested against GitHub.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers the development setup, commands and verification requirements, and the constraints that changes must preserve.
It also specifies the snapshot and publication policy formats, the disabled Git delivery path, and the release status.

## License

Zotero Dure is licensed under [AGPL-3.0-or-later](LICENSE).
[NOTICE.md](NOTICE.md) records the projects its code derives from.

## AI disclosure

The initial implementation and tests were developed with substantial assistance from OpenAI Codex.
Further development and documentation used Claude (Anthropic) and OpenAI Codex.
