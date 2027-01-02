# Settings and files

Administrators use the publication policy to choose what to share from their Zotero profile and which Zotero versions their group should run.
Members can use this guide to check which settings and files a snapshot can replace and which preferences always stay local.

## Publication policy

In the **Zotero Dure** settings pane for a group you administer, find **Publication policy**.
The policy stays in your profile and never travels in the snapshot.
A profile with a policy publishes and does not restore the group's snapshots.
While the policy is empty, your profile cannot publish and restores them like a member's.

1. Choose [what to distribute](#distributed-settings) from the preferences, add-ons and files in your profile.
1. Add optional reasons to rules, listed keys, IDs or files.
   The editor and preview show those reasons.
1. Check any preference name in the editor to see whether it would be published and which rule or protection decides.
1. [Preview and publish](../README.md#administrators) the snapshot.

Valid edits save automatically.
If an edit would make the policy invalid, the editor shows an error next to the control and leaves the edit unsaved.
A change in Zotero's Config Editor can also invalidate the [stored policy](../docs/policy.md).
Publishing then stops until you correct it there or select **Replace with an empty policy** in the pane.

## Never distributed

Fixed protections in [policy.ts](../src/modules/policy.ts) keep the following preferences out of both publishing and restoration, whatever the policy selects.
The policy editor shows each with its reason.

- **Accounts** &mdash; Zotero sync and WebDAV account names and the WebDAV server address.
  Passwords and API keys are kept in Zotero's login store, which the plugin does not read.
- **Paths** &mdash; Zotero's data directory settings, the linked attachment base directory, and Better BibTeX's export attachment base directory.
  The files that RTF Scan last used, the Translator Editor's folder, and the storage folder that Zotero watches for changed files stay local as well.
  Where Better BibTeX found programs such as Git, and the operating system it detected, stay local too.
- **Local IDs** &mdash; Preferences in which Zotero names a library, collection, search or item by its ID in your own database.
  They include the collection that was open last, where new library tabs open, and which libraries hide Duplicate Items.
  In another profile such an ID names something else or nothing.
- **Better BibTeX auto-exports** &mdash; Each job is stored under its output file path.
- **Actions & Tags actions** &mdash; Their preferences hold your whole list, so select single [actions](#actions--tags-actions) instead.
- **Actions & Tags link bridge token** &mdash; It authorizes local requests to that plugin.
- **Zotero Dure's own settings** &mdash; These include the selected group and the publication policy.
- **Plugin update settings** &mdash; Zotero's own settings for updating plugins, under `extensions.update`, also keep Zotero Dure up to date.
  To hold a plugin at one version, set its [Automatic Updates](#add-ons-styles-and-translators) to **Off**.
- **Credential-like names** &mdash; Any preference whose name contains password, passwd, secret, token, API key, or credential.
- **Names outside `extensions.`** &mdash; Firefox's own settings, such as network and security preferences, which publishing never reads.

Versions up to 1.0.0-beta.2 could publish the local IDs and the RTF Scan, Translator Editor and watched-folder paths through a preference rule.
The preview does not list them as removed, so publish once more to take them out of the snapshot for members on those versions.

## Distributed settings

Members apply everything carried by the snapshot except [protected preferences](#never-distributed), regardless of their own policy.
The plugin never resets preferences omitted from a snapshot.

### Preferences

Publishing reads only names starting with `extensions.`, where Zotero and plugins usually keep their settings.
Only preferences you changed from their defaults can be published.
If you later return one to its default, publishing keeps sharing that default for as long as the policy selects it.

1. Enter a branch such as `extensions.zotero.translators.better-bibtex`, then select **Add branch rule**.
1. Select **Publish only these keys** or **Publish everything except these keys**.
1. Enter each key relative to the branch, then select **Add key**.

The longest matching branch decides for each preference.
Without a matching rule, a preference stays local.
The editor nests narrower rules under broader ones and marks keys that a narrower rule decides.
It shows protected preferences in each branch with their reasons.

### Add-ons, styles and translators

Choose from the add-ons, styles and translators installed in your profile and select **Add** for each entry.

| Selection | How the policy uses the list |
| --- | --- |
| Add-ons | Select by ID and publish either only the listed add-ons or every add-on except those listed |
| CSL citation styles | Publish only listed style IDs |
| Translators | Publish only listed translator IDs |

For each selected add-on, **Automatic Updates** in the administrator's plugin manager decides which version members get.
Members receive that setting too.

| Automatic Updates | Members |
| --- | --- |
| **Default** or **On** | Keep the version they have, or install the newest one, and leave updates to Zotero |
| **Off** | Get exactly the administrator's version, even if theirs is newer |

With **Default** or **On**, members may get a newer version than you tested, so use **Off** when the version matters.
An add-on without an HTTPS update manifest that offers a compatible version is left out, and the preview reports it.

With **Off**, a member whose Zotero cannot run your version does not get it and keeps any other version they have.
Automatic updates of that version are turned off as well.
Their status names the add-on, also when they already have your version and Zotero has turned it off.
To have such members change their Zotero instead, set a range of [Zotero versions](#zotero-versions), outside which members get nothing new from the snapshot.

Publishing stops in two cases, until you resolve the case and preview again.

- **No download** &mdash; The preview finds no download for an **Off** version.
  Update the add-on, change its setting or remove it from the policy.
- **Zotero Dure itself** &mdash; You selected Zotero Dure while its setting is **Off**.
  Members held at one version could not follow a later change to the snapshot format, so change the setting or remove it from the policy.

### Better BibTeX data files

Select CSV files by name from the `better-bibtex` folder in the administrator's Zotero data directory.
Only listed files are published.
Each must contain UTF-8 text of at most 1 MiB and have a plain ASCII name ending in `.csv`.
See [Payload files](../docs/snapshot.md#payload-files) for the full naming rules.

Restoration replaces members' files of the same names and keeps other files in the folder.
Better BibTeX can keep using a table it has already read until Zotero restarts.
When a file changes, the restoration status asks members to restart Zotero.

### Actions & Tags actions

Choose from the actions in your profile's Actions & Tags settings and select **Add** for each one.
A snapshot shares the whole action, including its script, so check the code for anything private first.

Members get the actions they lack and keep all their others.
These rules apply to an action that the policy shares.

- **Content and on/off state** &mdash; Both follow the snapshot, also for a member who already has the action.
  To turn an action off for everyone, such as one that Actions & Tags creates itself, turn it off in your profile and share it.
- **Shortcuts** &mdash; They are never shared: members keep their own, and an action that a member gets for the first time has none.
  An action that only a shortcut starts therefore needs one from each member.
- **Removal** &mdash; Removing an action from the policy leaves members' copies in place.

Members need the Actions & Tags add-on, which you can [share as well](#add-ons-styles-and-translators), and a restart to load changed actions.
Sharing the actions does not depend on sharing the add-on, because members may install it themselves.
The editor and the preview say so when you share actions without it, and the same goes for data files and Better BibTeX.
Versions up to 0.2.1 could publish the actions' preferences through a preference rule.
Such a rule no longer shares them, and the preview does not list them as removed, so add each action here.

### Zotero versions

Set the Zotero versions that everyone in your group should run.
Much of what your group works with, such as its add-ons, can depend on the version, so choose a range that suits all of it.
Enter the first and last version, or only one of them.
End the last version in `.*` to cover every version that starts that way, such as `10.*` for all of Zotero 10.
A plain `10` would leave out 10.0.1 and everything after it.

Members outside these versions get nothing new from the snapshot and keep what they already have.
They see a warning in the **Zotero Dure** pane, and a notification once each time they start Zotero.
Zotero Dure cannot install another Zotero version or stop Zotero from updating.
The snapshot applies once they start a version inside the range.

Members need a Zotero Dure later than 1.0.0-beta.1 for this, because earlier ones apply the snapshot whatever the range.
In Zotero versions that Zotero Dure itself does not support, which follow from the [README](../README.md), Zotero turns the plugin off.
Nothing is applied there either, but the member sees no warning.

### Better BibTeX citation keys

To share a citation-key formula with its exception tables, include all of the following.

1. Configure the `extensions.zotero.translators.better-bibtex` rule to publish both `citekeyFormat` and `citekeyFormatEditing`.
   - With **Publish only these keys**, list both keys.
   - With **Publish everything except these keys**, leave both keys off the list.
1. In **Better BibTeX data files**, select each file the formula names, such as `lab-citekey-exceptions.csv` for `.acronym("lab-citekey-exceptions")`.
   Select **Add** for each file.
1. Check that the preview includes both preferences and all the tables.

Opening Better BibTeX settings activates the formula in `citekeyFormatEditing`.
Without that key, opening the pane can bring back a member's previous formula.
