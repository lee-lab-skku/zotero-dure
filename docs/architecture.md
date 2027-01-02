# Publishing and restoration

This guide describes the checks, ordering and failure handling that changes to Zotero Dure must preserve.
The group library is the default delivery path.
Only builds with [Git delivery](git-delivery.md) enabled also support snapshots in a Git repository.

## Administrator checks

The selected group's `isAdmin` flag decides who may publish and controls the publishing command and policy editor.
Whether a profile restores snapshots is a separate question, which its [publication policy](#publishing-profiles) answers.

- **Source** &mdash; Read `isAdmin` from the selected group's library at every check, because group sync can change it.
- **Repeated checks** &mdash; Publishing checks again after building the release and before writing to the group.
- **No substitutes** &mdash; Do not use group edit permissions instead, because a group can let every member edit items and files.
- **Refresh** &mdash; Re-evaluate the publishing command and the policy editor after each sync and whenever the selected group changes.

## Publishing profiles

A group can have several administrators, while its settings usually come from one profile.
Restoring a snapshot there would overwrite the settings being prepared for the next one.
Other administrators use the shared settings like any member, so their right to publish is no reason to leave them out.

- **Record** &mdash; An administrator's profile with a publication policy is a publishing profile, and restoration skips it.
  The policy is the only record of that role.
  A stored policy that fails validation counts too, so an error never starts restoration.
- **Other administrators** &mdash; A profile whose policy is empty restores like a member's.
  It cannot publish, because an empty snapshot would replace the group's settings.
- **Return to restoring** &mdash; Saving a policy, or removing one, marks the group as [unconfirmed](#confirming-a-group).
  The profile may have confirmed the group while its user was still a member.
  If the policy is emptied later, nothing is restored until the administrator reviews the changes and selects **Apply**.

## Preference protections

The fixed protections in `policy.ts` keep members' accounts, local paths and local database IDs out of snapshots.
They are the only filter that members apply, so they also bound what an altered snapshot can change.

- **Shared check** &mdash; Publishing's decisions and restoration's `parsePreferences` both apply them through `protectionFor`.
  No policy can select them, and no snapshot can deliver them.
- **Reasons** &mdash; Each protection carries its reason as data, which the policy editor shows.
- **Own settings** &mdash; The plugin's own branch derives from `prefsPrefix` in `package.json`, so the rule follows a rename, and it covers the stored policy.
- **Namespace** &mdash; Names outside `extensions.` are protected, because publishing reads nothing else.
- **Own updates** &mdash; Zotero's settings for updating plugins, the branch `extensions.update`, are protected.
  Turned off, they would hold the plugin itself at one version, like an [exact version](#add-on-installation) of it in a snapshot.
- **Local IDs** &mdash; Some of Zotero's preferences name a library, collection, search or item by its ID in the profile's own database.
  In another profile that ID names something else or nothing, so these preferences are protected.
  My Library has the same ID in every profile, so a preference that can name only it, such as `publications`, stays selectable.
- **New entries** &mdash; A preference that holds an account, a secret, a local path, or an ID from the profile's database belongs in the protections.
  Leaving it outside the policy is not enough, because a later policy change could select it.

## Settings and lifecycle

The settings pane and the plugin's lifecycle follow these rules.

- **Saving** &mdash; Save settings as they change, with no Save button, and use a native XUL menu for the group.
- **Policy editor** &mdash; Show it only while the selected group's `isAdmin` is true.
  Save an edit only when the whole policy validates, and otherwise show the error at the control.
  Keep decisions and comparisons in the pure functions of `publicationPolicy.ts` and `preview.ts`, with unit tests, and keep the editor to rendering them.
- **Stale operations** &mdash; Changing the group or a delivery setting stops a running operation at its next guarded step.
  So does a policy change that switches the profile between publishing and restoring.
  The plugin queues a restoration with the new settings.
- **Delivery section** &mdash; Show the group path's caution wherever that path is chosen or published to, which is always in a build without the Git path.
  Detect Git and the repository's access when the section first shows the repository settings, when they change, and on **Detect again**.
- **One operation** &mdash; Preparing, publishing, and restoration share one gate, for the interface and the `api` object alike.
  The administrator's preview and publishing wait for a running operation instead of being dropped.
- **Cleanup** &mdash; Remove the plugin's menu items, notifier observer, and settings pane on window unload and shutdown.
- **Platform restrictions** &mdash; Load the plugin's own scripts with `allowUnsafeURL`, and put no event handlers in the pane's markup.
  Zotero 11's platform refuses to load a plugin's script files without that option, and it blocks inline handlers.
  Zotero 11 suspends both restrictions for now and plans to end the suspension.
  The pane's script, `addon/content/preferences.js`, therefore starts the pane when Zotero sends the pane its `load` event.

## Publishing

Each selected destination must receive the same complete set of files that the administrator confirmed.
The Git steps apply only to builds with [Git delivery](git-delivery.md) and a selected Git destination.

1. Read the stored [publication policy](policy.md) each time you prepare a snapshot.
   If validation fails, block publishing and show the error without substituting another policy.
1. Read each destination's current snapshot.
   Use the group's snapshot item and the repository's highest release tag, including a pending release.
1. Capture preference values, add-on records, styles, translators and Better BibTeX data files in memory.
   Warn and omit selected Better BibTeX files that fail the [payload checks](snapshot.md#payload-files) and selected add-ons that members could not install.
   Block publishing if an add-on needs an [exact download](#add-on-installation) and has none.
   Stop preparation if a payload file is not UTF-8 text, because the group bundle carries each file as text.
   Block publishing if nothing was captured, even with a policy, because an empty snapshot would replace the group's settings.
   A policy that holds only [Zotero versions](#zotero-versions) is the exception, because nothing it selects is missing.
1. Compare the capture with the current snapshots for the preview.
   Say so when a current snapshot has the [previous format](snapshot.md#compatibility), because publishing then changes what members on older versions can read.
1. After confirmation, check every destination against the preview.
   Reject the preparation if the group, policy, destinations or any destination's current snapshot changed.
1. Publish exactly the confirmed files.
   Build the Git commit before changing the group, commit to the group, then push to Git.

If the group write fails, [roll back](#group-library) only that publication's changes so the previous snapshot stays in place.
If the push fails, keep the committed and tagged release locally as pending.
A retry or the next publication pushes it first.

## Preferences at their defaults

Publishing leaves out preferences that the administrator never changed, because a snapshot of every default would freeze settings nobody chose.
A selected preference that a destination's current snapshot carries is published even at its default.
Otherwise a member who received the earlier value would keep it after the administrator returned to the default.

- **No separate record** &mdash; Each snapshot carries such a preference again, so its presence is the only record needed.
  Members who missed a snapshot still receive the default from a later one.
- **Value** &mdash; Take only the name from the current snapshot and the value from the administrator's profile.
  A snapshot that a member altered therefore cannot pass its values on.
- **End** &mdash; Removing the preference from the policy stops publishing it.
  A missing or unreadable current snapshot also ends it, so the preview warns when it cannot read one.

## Group library

A group has one [snapshot item and attachment](snapshot.md#group-snapshot-item).
Update them in place to avoid accumulating items and files in the group, trash and file storage.
The plugin must never create a second item or trash or delete an existing one.
An administrator handles moving conflicting items to the trash.

### Writing the snapshot

Refuse to publish to the group if any of these conditions holds.

- **Count** &mdash; More than one snapshot item exists outside the trash.
- **Item** &mdash; The existing item lacks the Document type, the required title or a marker for the current or previous format.
- **Later format** &mdash; A newer version of the plugin published the item or its bundle, so this one asks for an update instead of replacing it.
  The same holds for a later Git release.
- **Attachment** &mdash; Excluding trashed attachments, the item has multiple attachments or an attachment other than a stored `snapshot.json`.
- **Sync** &mdash; The local file awaits download or is in conflict.
  Writing over it would conflict with the server's newer file.

How the group write proceeds depends on the state of the snapshot.

- **First publication** &mdash; Create the item with its Extra field and import the bundle as its attachment.
- **Missing attachment** &mdash; If the item already exists without an attachment, import the bundle on that same item.
- **Replacement** &mdash; Write the bundle to a temporary file and rename it over the attachment's file.
  Save the item's Extra field and mark the attachment for upload in one transaction.
  An item of the previous format becomes one of the current format this way, without a second item.
- **Failure** &mdash; Erase a newly created item or attachment, or write the previous file back.
  Reload the item and attachment from the database.
  Zotero rolls back the database without reverting the objects in memory.
- **Success** &mdash; Request a background sync of the group's library with `Zotero.Sync.Runner.sync` without awaiting it.
  Report when Zotero sync is unconfigured or file syncing for group libraries is off.

### Reading the snapshot

If more than one snapshot item exists outside the trash, report the conflict and restore nothing.
For one item, reject a missing or invalid digest line in Extra.
Apply the bundle only when its SHA-256 matches that digest.
Read the current format and the [previous one](snapshot.md#compatibility), and require the bundle to name the same format as the item.
Report a later format as a plugin that needs an update, not as a broken item.

If the attachment itself has yet to sync, wait without applying anything.
If the attachment exists but the file is missing or its digest differs, request the file with `Zotero.Sync.Runner.downloadFile` and read it again.
The download replaces a local file whose modification time differs from the server's.
If the file is still missing or differs, restore nothing and wait for the next sync.
The item may have synced before the file, or someone may have changed one of them.

## Restoration

Restore at startup without blocking it, after each completed sync, when the selected group or a delivery setting changes, and on **Check now**.
Restoration may download attachments, so the sync notifier must never await it.
Load the snapshot item and its attachment before reading them, because Zotero holds no items of a group library after startup until something opens it.

### Confirming a group

Anyone who [restores](#publishing-profiles) sees what a snapshot would change before the group's first snapshot applies.

- **Selection** &mdash; Selecting another group stores it with its ID in `unconfirmedGroupID`.
  While the two IDs match, restoration changes nothing and shows the preview in an open settings pane.
- **Confirmation** &mdash; **Apply** clears `unconfirmedGroupID` and restores.
  It confirms the group and not one snapshot, so later snapshots apply automatically.
  Published settings therefore stay enforced.
  A member can confirm a group before its first snapshot arrives.
- **Existing selections** &mdash; A profile that chose its group in version 0.1.0 or confirmed it in 0.2.0 has the default `unconfirmedGroupID`, -1.
  Members' selected group keeps restoring after an update.
  Administrators never restored in those versions, so they confirm the group first.
- **Preview** &mdash; Read and validate the snapshot as restoration does, then compare it with the profile without changing anything.
  Leave out what already matches.
  The preview names the newest version of a missing add-on only as such, because finding it needs another request.
  Show a missing add-on's ID beside the name that the snapshot carries, because anyone who can edit the group could have written that name.

### Selecting and validating a snapshot

Both paths validate the entire [payload](snapshot.md#payload-files) before making changes.
Invalid data and mismatched payload checksums are errors.

- **Group** &mdash; Download the file only on demand and never start a full sync.
  If the file has not synced or does not match the item's digest, follow the [waiting rules](#reading-the-snapshot).
- **Git** &mdash; Fetch and restore the highest [release tag](snapshot.md#git-release).
  If fetching fails, report the failure and restore the highest previously fetched tag.
  Git commits the entire release at once, so any problem in a release is an error.
  Report an invalid highest release without falling back to an older one.
- **Repeats** &mdash; Skip a snapshot whose fingerprint matches the one already applied in this session.
  On either path, a restart applies it again and enforces the carried settings over the member's changes.
  If [add-ons failed](#add-on-installation), only those are tried again in the same session.
  A profile that stops publishing forgets what it applied, because its settings may have changed since.

### Applying the payload

Apply everything in the snapshot except [protected preferences](#preference-protections).
Never filter it through a publication policy.
The sequence matters because a citation-key formula may need its lookup tables as soon as its preference changes.

1. Write the [Better BibTeX data files](#better-bibtex-data-files).
1. Apply preferences.
1. Merge [Actions & Tags actions](#actions--tags-actions).
1. Install styles.
1. Install translators and reload the translator cache.
1. Install [add-ons](#add-on-installation).

### Better BibTeX data files

Create the member's `better-bibtex` folder if missing and check all targets before the first write.
Write each changed file to a temporary file and rename it over its target in that folder.
Never delete or change other files there.

When any file changes, ask the member to [restart Zotero](#restart-notice).
Better BibTeX caches a lookup table until Zotero restarts or `citekeyFormat` changes.
It reads `charmap.csv` only at startup.

### Actions & Tags actions

Actions & Tags keeps each action, with its code, shortcut and on/off state, in one preference and the list of actions in another.
Shared as plain preferences, the list would replace a member's own and drop the actions they made.
A snapshot therefore carries selected actions as [records of their own](snapshot.md#action-records), and the [fixed protections](#preference-protections) refuse those preferences.

- **Merge** &mdash; Add a missing action to the member's list and update one they already have.
  Leave every other action as it is, including one that an earlier snapshot carried.
- **On/off state** &mdash; Set it from the snapshot like the rest of the action, because what a snapshot carries is the group's policy.
  An administrator can therefore turn an action off for everyone, such as one that Actions & Tags creates at its first start.
- **Shortcut** &mdash; Never publish or restore it, because a key combination depends on a member's computer and other add-ons, as an account or a path does.
  Publishing leaves it out, and restoration ignores one that a snapshot carries.
  A member keeps the shortcut of an action they already have, and a new action arrives without one.
- **Unreadable list** &mdash; Stop instead of writing a new list over one that cannot be read, and check this before the first write of a restoration.
  Extend the stored list as it is, since an entry that the plugin would not write may still name a member's action.
- **Order** &mdash; Write each action before the list names it, and before [add-ons](#add-on-installation), so that a newly installed Actions & Tags finds them.
- **Restart** &mdash; Ask for a [restart](#restart-notice) when an action changed.
  Actions & Tags lists new actions and runs startup actions only after one.

### Zotero versions

Which Zotero versions members run is a policy of the group.
Much of what a group works with depends on the version, such as the add-ons it uses and the citation keys it generates.
Rather than settle each difference on its own, a group can require one range of versions of everyone.
An administrator sets the range in the policy, and the snapshot [carries it](snapshot.md#zotero-versions) to members.

- **No enforcement** &mdash; The range says what members should run, but a plugin cannot change which Zotero is installed.
  The warning therefore asks the member to do it.
- **Outside the range** &mdash; Show the warning and apply nothing from the snapshot until Zotero starts in a version inside the range.
  Leave what was applied earlier, because the plugin does not know what was there before.
- **Notification** &mdash; Show the warning once in a session in a passing notification too, because members rarely open the settings.
  Before the group is [confirmed](#confirming-a-group), show it only in the status, beside the preview of the changes.
- **Comparison** &mdash; Compare with `Services.vc`, as Zotero does for add-ons, so that `10.*` covers every 10.x version.
- **Publishing** &mdash; Note in the editor and the preview when the administrator's own Zotero is outside the range, without blocking.
- **Own limit** &mdash; Zotero turns the plugin off in versions outside the plugin's own range in `addon/manifest.json`.
  Nothing is applied there either, but the member sees no warning.

### Restart notice

Remember in `restartNeeded` that a data file or an action changed, and show the notice with every later status of a restoration until Zotero restarts.
A later pass finds those files and actions in place, so its own changes do not tell whether Zotero has loaded them.
While the notice holds, a complete restoration returns `restored-restart`.

### Add-on installation

The administrator's automatic update setting for an add-on in Zotero decides whether members get an exact version.
Update manifests often list only the newest version.
Requiring the administrator's version for every add-on would therefore drop one from the snapshot as soon as a newer version appeared.
It would also undo the updates that members' Zotero installs.

| Administrator's setting | Snapshot carries | Members |
| --- | --- | --- |
| **Default** or **On** | The HTTPS update manifest's URL | Keep any installed version, or install the newest compatible one |
| **Off** | The administrator's version and its HTTPS download | Install exactly that version, even over a newer one |

These rules apply to add-ons.

- **Update setting** &mdash; Members receive the setting itself too.
  Without it, Zotero could update an add-on that is **Off**, and the next restoration would undo the update.
  Set it on an installed add-on before installing another version, because Zotero keeps it across versions.
- **Newest version** &mdash; Let Zotero's own update checker choose it, so members get the version that Zotero would update them to.
  The administrator may not have tested that version.
- **Exact download** &mdash; Look for the installed version in the update manifest first.
  Otherwise reuse the download that a destination's current snapshot carries for the same version.
  Any member who can edit the group could have changed that URL, so use it only if its file is identical to the administrator's installed package.
- **Missing exact download** &mdash; Block publishing instead of omitting the add-on, because **Off** says that the version matters.
- **Verification** &mdash; Check the downloaded add-on's ID and version before installation continues, and cancel it on a mismatch.
  Cancel it as well when Zotero would turn the downloaded version off, as it does when the add-on's manifest excludes the running Zotero version.
  Zotero's installer goes on in that case and leaves the add-on turned off, in place of an installed version that worked.
  An exact version that is already installed but turned off counts as a failure too, so that the status names the add-on.
- **Failure** &mdash; Go on with the other add-ons and then report every failure with the add-on's name or ID.
  One add-on without a compatible version or a working download must not keep members from getting the rest.
  Count the snapshot as applied, so that the next sync tries only the failed add-ons and leaves the settings alone.
  Include the [restart notice](#restart-notice), because the files and actions that need it are already in place.
- **Self-update** &mdash; Install Zotero Dure itself last, because updating it can shut down the running plugin.
- **Own version** &mdash; Block publishing while the policy selects Zotero Dure itself with automatic updates **Off**.
  Members held at that version could not read a later [snapshot format](snapshot.md#compatibility), nor get the version that reads it from such a snapshot.
  Ignore such a record when restoring, because an earlier version could publish one and an edit can add one.
