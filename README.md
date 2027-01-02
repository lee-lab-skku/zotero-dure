# Zotero Dure

Zotero Dure is a plugin for sharing settings and add-ons through a Zotero group library.
An administrator publishes a snapshot from their profile.
Everyone else selects that group, reviews the changes and applies them once.
Zotero Dure then applies the group's later snapshots automatically.
The plugin supports Zotero 9, 10 and 11 and its interface is available only in English.

**Before choosing a group, consider whether you trust everyone who can edit its items or files.**
Zotero Dure cannot verify who wrote a snapshot.
A snapshot can change unprotected preferences and replace styles, translators and Better BibTeX data files.
It can also add Actions & Tags scripts and install add-ons from any HTTPS address it specifies.

## Installation

Set up Zotero sync and file syncing for group libraries on each computer.
Administrators and members must each install Zotero Dure once on every computer they use for publishing or restoring snapshots.

1. Download `zotero-dure.xpi` from the [latest release](https://github.com/lee-lab-skku/zotero-dure/releases/latest).
1. In Zotero, open **Tools &rightarrow; Plugins**.
1. Open the gear menu, choose **Install Plugin From File&hellip;** and select the XPI.

Zotero checks the latest release for updates.
Pre-releases must be installed by hand, and Zotero updates them once a later full release is out.
Snapshots can also include Zotero Dure when the administrator uses a released version and leaves its automatic updates on.
To build from source, follow the [development setup](CONTRIBUTING.md#development-setup) and run `pnpm build`.
The installer is `.scaffold/build/zotero-dure.xpi`.

## Usage

Administrators and members must choose the same group.
In Zotero settings, open **Zotero Dure** and select your lab's group under **Zotero group**.
The list shows groups Zotero has already synced.
Until you choose one, the pane asks for a group and nothing is restored.
The choice saves automatically.

### Administrators

Only the group owner and other administrators see the policy editor and publishing controls.
A profile with a publication policy publishes and skips restoration.
Without one, an administrator receives snapshots [like a member](#members).
Publishing requires permission to edit group items and files.

1. Choose what to share in **Publication policy**.
   [Settings and files](guide/settings.md) explains the rules, fixed protections and how to include Better BibTeX tables.
1. Select **Preview publication** to compare the proposed snapshot with the group's current one.
   **Tools &rightarrow; Publish Zotero Dure snapshot&hellip;** also opens the pane and starts the preview.
1. Select **Publish this snapshot** to send exactly what you previewed.
   If the group, policy or current snapshot changed, the plugin asks for a new preview.
1. Check the result for omitted add-ons or data files and for sync warnings.
   When Zotero sync is enabled, the plugin requests a group sync immediately.
   After sync, [check the snapshot item](#operating-in-an-editable-group).

### Members

After you select a group, the **Zotero Dure** pane lists what its snapshot would change.
Nothing changes until you select **Apply**.
From then on, Zotero Dure applies the group's snapshots at startup and after each sync without asking again.
It skips an unchanged snapshot in the same session but reapplies it when you restart Zotero.

Your own publication policy does not filter the snapshot.
[Protected preferences](guide/settings.md#never-distributed) and preferences omitted from the snapshot keep their values.

1. Sync Zotero if you have yet to receive the snapshot.
1. Review the changes in the **Zotero Dure** pane and select **Apply**.
   Select **Preview changes** later to see what restoring would change at that moment.
1. Check the status in the pane or select **Check now**.
1. Restart Zotero if an add-on requires it or the status asks for it.

If an add-on cannot be installed, everything else in the snapshot still applies.
The status names the add-on and the problem, and Zotero Dure tries it again after the next sync.

## Operating in an editable group

Administrators should manage the snapshot item and its attachment.
Ask members to avoid editing, copying, trashing or restoring either one.
As the **Delivery** warning explains, edit permissions let members change or block a snapshot even without access to the publishing controls.

### Check after publishing

After publishing and syncing, check the item in the group library.
Repeat these checks whenever a member reports unexpected settings, add-ons or restoration status.

1. Find exactly one **Zotero Dure snapshot** item outside the trash, with one attachment named `snapshot.json`.
1. Show **Added By** and **Modified By** in the group item list.
1. Confirm that **Added By** names an administrator and **Modified By** names the administrator who last published.

### Resolve problems

[Group delivery and recovery](guide/groups.md) explains when members wait for a file, how to handle extra items and when to republish.
The publishing profile's own settings cannot confirm that members received the expected snapshot, because that profile skips restoration.

## Contributing

[Contributing to Zotero Dure](CONTRIBUTING.md) covers setup, commands, verification and plugin releases.
The [developer reference](docs/README.md) maps modules and covers design constraints, file formats and development tools.
[Git delivery](docs/git-delivery.md) is disabled in release builds.

## License

Zotero Dure is licensed under [AGPL-3.0-or-later](LICENSE).
[NOTICE.md](NOTICE.md) records the projects its code derives from.

## AI disclosure

The initial implementation and tests were developed with substantial assistance from OpenAI Codex.
Further development and documentation used Claude (Anthropic) and OpenAI Codex.
