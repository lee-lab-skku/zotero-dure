# Group delivery and recovery

Use this guide when a group snapshot is missing, will not sync or produces unexpected changes.
Members can check delivery in their own profiles.
Administrators can inspect the shared item and republish it.

## How the group receives a snapshot

Every computer needs Zotero sync and file syncing for group libraries.
Publishing requires permission to edit both items and files.
When Zotero sync is enabled, publishing requests a group sync so members need not wait for the next automatic sync.
The publication result reports missing sync setup or disabled file syncing for group libraries in the publisher's profile.

The first publication creates one **Zotero Dure snapshot** item with the attachment `snapshot.json`.
Later publications replace the file in place and update the checksum in the item.
This avoids accumulating items and files in the group, its trash and its file storage.
[Snapshot format](../docs/snapshot.md) describes the item and bundle.

Zotero records whether you own or administer the group in `isAdmin` when it syncs the group.
Zotero Dure uses this flag to show the policy editor and publishing controls.
An administrator's profile skips restoration only while it has a [publication policy](settings.md#publication-policy).
It does not restrict edits in the group library.
As the **Delivery** section warns, members with edit permission can change what other members receive or stop restoration.

## What members can check

Open Zotero settings and check the status in the **Zotero Dure** pane.
Use the status to decide what to do next.

| What you see | What happens and what to do |
| --- | --- |
| Changes to review | Nothing applies until you review them and select **Apply** |
| No snapshot | Sync Zotero or ask an administrator to publish if the item is missing or in the trash |
| Waiting for the file | Check group file syncing and wait for the next sync |
| The file does not match the item | Wait for the next sync and ask an administrator to check if the mismatch persists |
| More than one snapshot | Ask an administrator to resolve the extra items before restoration can continue |
| The snapshot needs a newer Zotero Dure | Update the plugin in Zotero's plugin list, or wait for Zotero to update it; nothing is restored until then |
| The snapshot item cannot be read | Restoration stops until the item can be read, so report the error to an administrator |
| This computer runs a Zotero version outside the group's policy | Install one of the versions that the warning names; nothing new is applied until then |
| Restored except for some add-ons | Everything else is in place, and the add-ons listed are tried again after the next sync; report a problem that persists to an administrator |

The item can sync before its attachment.
Once the attachment arrives, Zotero Dure requests the file if it is missing or differs from the item's checksum.
While the file is missing or the checksum differs, members wait without applying anything.

The checksum helps detect incomplete syncing.
Members restore a valid snapshot once the file matches the item's checksum.
Changing either the file or checksum can leave members waiting.
Changing both to match can make members apply altered content.
Neither Zotero Dure nor released versions of Zotero verify that an administrator wrote the snapshot.

## What administrators can check

[Check the item and its editors](../README.md#operating-in-an-editable-group) after syncing and whenever a member reports unexpected changes.
Each publication edits the item.
A profile that publishes skips restoration, so its settings will not reveal an altered snapshot.

Start by syncing Zotero and selecting **Preview publication**.
If the file has not finished syncing, wait for sync to finish and preview again.
Zotero Dure never trashes or deletes existing snapshot items.

- **Extra items** &mdash; Adding a regular item with the snapshot title or marker, or restoring one from the trash, blocks publishing and restoration.
  Use **Added By** and **Modified By** to identify the administrator's item.
  Keep that item and move only the extras to the trash.
  Publishing remains blocked until only one remains.
- **Earlier format** &mdash; After Zotero Dure updates, the preview may say that the current snapshot has the previous format.
  Members whose plugin has updated keep restoring it, and publishing replaces it in place.
  Members on older versions then restore nothing until Zotero updates their plugin.
- **Later format** &mdash; If the preview says that a newer version published the snapshot, update Zotero Dure in this profile.
  Version 0.2.1 or earlier reports such an item as one that cannot be updated.
  Update the plugin there too, and leave the item out of the trash.
- **Item cannot be updated** &mdash; If the preview explicitly reports that an item cannot be updated, move that item to the trash.
  Publishing can then create a new item.
- **Missing item** &mdash; Trashing the item leaves members without a snapshot.
  If the item is still missing after sync, preview and publish again to create a new item.
- **Missing attachment** &mdash; Trashing just the attachment leaves members waiting for its file.
  If the attachment is still missing after sync, preview and publish again to attach a new `snapshot.json` to the same item.
- **Unexpected contents** &mdash; Republish the intended snapshot to replace the file and its checksum.

After moving items to the trash, sync and preview again.
[Publish](../README.md#administrators) if you need to create or replace the snapshot.
