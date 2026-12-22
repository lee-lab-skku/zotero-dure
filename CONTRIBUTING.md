# Contributing to Zotero Dure

This guide is for people changing Zotero Dure.
It covers the development setup and the commands and verification that each change needs.
It then covers the design constraints that changes must preserve and the snapshot and publication policy formats.
It ends with the Git delivery path, which builds leave out unless a switch includes it, and the state of the build tooling and releases.
The [README](README.md) describes what the plugin does for its users.

## Development setup

A development checkout needs Node.js 24 or newer, pnpm, and a Zotero 9 or 10 executable:

1. Install pnpm 9.12.0, the version that the `packageManager` field in `package.json` pins, for example through Corepack.
   - Put `pnpm` itself on `PATH`, because `pnpm check` calls it.
1. Run `pnpm install --frozen-lockfile`, which also applies the [scaffold patch](#scaffold-patch).
1. Copy `.env.example` to `.env` and set the Zotero executable, a profile directory, and a separate data directory.
   - Use a disposable profile and data directory, never your own, because the plugin changes preferences and installs add-ons in the profile it runs in.
   - On Windows, use native Windows paths; in WSL, use a Linux Zotero executable and Linux paths.
1. Run `pnpm start` to build the plugin in development mode, start Zotero with that profile and data directory, and reload the plugin when its sources change.

## Commands and verification

The package scripts build and test the plugin, and the verification requirements say which of them a change needs.
The integration suite runs inside a real Zotero, started by its own harness.

### Commands

These commands cover building, checking, and testing:

| Command | Effect |
| --- | --- |
| `pnpm build` | Production build that packs `.scaffold/build/zotero-dure.xpi`, then type-checks the sources |
| `pnpm typecheck` | Type-checks the sources, using the localization and preference types that a build generates in `typings/` |
| `pnpm test` | Bundles and runs the Node tests in `test/unit` |
| `pnpm exec tsc --noEmit -p test/tsconfig.json` | Type-checks the integration tests |
| `pnpm test:integration` | Runs the tests in `test/integration` inside Zotero |
| `pnpm check` | Runs `pnpm build`, then `pnpm test` |
| `python3 scripts/verify-release.py` | Check the production XPI and its update manifest after a build |

Development and integration builds replace `.scaffold/build` without packing an XPI, so run `pnpm build` afterwards when you need one.

### Verification requirements

Each change is verified as follows:

- **Every change**: Run `pnpm check` and the integration-test typecheck.
- **Runtime behavior**: Changes to lifecycle, the interface, settings, group items and attachments, or Git delivery need the integration suite.
  So do changes to how preferences, styles, translators, Better BibTeX data files, or add-ons are captured or applied.
  Run `pnpm test:integration` on Linux runtimes of both Zotero 9 and Zotero 10.
  - `ZOTERO_PLUGIN_ZOTERO_BIN_PATH` selects the executable, and setting it in the environment overrides `.env`.
  - `MOZ_HEADLESS=1` runs Zotero without a window.
  - The `lastVersion` setting in `.scaffold/test/zotero.log` shows which Zotero version ran.
  - The suite's plugin has the [Git delivery path](#git-delivery).
    Check a change to the [build switch](#build-switch), or to what it hides, by hand in a build without the path.
- **Behavior outside the suite**: Check live sync between accounts and Windows or macOS behavior by hand when a change affects them.
  Before builds include the Git path, check it against GitHub with Git Credential Manager by hand in the same way.
- **New Zotero versions**: Before raising `strict_max_version` in `addon/manifest.json`, review Zotero's developer notes for that version and run the suite on it.
- **Test data**: Use disposable fixtures, never personal profile data.

### Integration harness

`scripts/integration.mjs` uses the scaffold's test runner to build the plugin and bundle the tests, but starts Zotero itself:

- **Profile and data**: It empties `.scaffold/test/profile`, `.scaffold/test/data`, and `.scaffold/test/resource` and starts Zotero with them, so it never uses the directories in `.env`.
- **Loading**: It loads the plugin and the test runner through extension proxy files rather than the scaffold's remote-debugging installation.
- **Reporting**: Results reach the harness over a local HTTP port, and the harness stops Zotero if a run takes longer than 120 seconds.
- **Log**: Zotero's debug output goes to `.scaffold/test/zotero.log`.
- **Fixtures**: Tests create local groups and need no Zotero account or sync.
  They set group roles through `Zotero.Group.fromJSON` with group JSON, as group sync does, so that Zotero derives `isAdmin` itself.
- **Build**: It sets `ZOTERO_DURE_GIT_DELIVERY=1` before building, so the plugin under test has the [Git delivery path](#git-delivery) and the suite covers it.
  Tests that import plugin modules directly run their own copies with the path off, because the scaffold bundles tests without the build's definitions.
- **Git**: It starts Zotero with a disposable `HOME`, an empty global Git configuration in `GIT_CONFIG_GLOBAL`, and `GIT_CONFIG_NOSYSTEM`, so Git never reads a developer's credential helpers or settings.
  Git tests use local bare repositories and stand-in credential helpers, and they never contact GitHub or another network service.

## Design constraints

These constraints keep publishing and restoration safe for members' profiles.
The module responsibilities say where each behavior lives, and the other parts state what changes must preserve.

### Module responsibilities

The sources under `src` divide the work as follows, in order of file name:

- **`addons.ts`**: Add-on capture, exact-version download lookup, and verified installation.
- **`betterBibtex.ts`**: The name and content rules of Better BibTeX data files, reading them from the data directory's `better-bibtex` folder, and writing them there on restoration.
- **`calver.ts`**: Release tag parsing, comparison, and the next tag, as pure functions.
- **`configuration.ts`**: The administrator check, group resolution, storage of the publication policy, the delivery settings, and the [build switch](#build-switch) of the Git path.
- **`format.ts`**: The snapshot title, the snapshot item's Extra field, the group bundle, and the release manifest, as pure functions.
- **`git.ts`, `gitSupport.ts`, and `gitDelivery.ts`**: [Git delivery](#git-delivery): finding and running Git and detecting credentials, the pure parts of both in `gitSupport.ts`, and the plugin's repository in `gitDelivery.ts`.
- **`index.ts`, `addon.ts`, and `hooks.ts`**: The plugin instance and its lifecycle.
- **`policy.ts`**: The fixed preference protections with their reasons, preference value validation, and filename safety.
- **`publicationPolicy.ts` and `preview.ts`**: The publication policy format, its validation and decisions, and the preview and comparison of a publication, all as pure functions.
- **`snapshot.ts`**: Preparing and publishing snapshots to each destination, and reading and restoring them from either path.
  It also finds the group's snapshot item and holds the gate that allows one operation at a time.
- **`ui.ts`, `preferenceScript.ts`, `deliveryPane.ts`, and `policyEditor.ts`**: Status, the publishing command, the settings pane with its delivery section, and the administrator's policy editor and preview.

### Administrator gating

The publishing command, the policy editor, administrator status, and the restoration skip depend on Zotero's `isAdmin` record:

- **Source**: Read `isAdmin` from the selected group's library at every check, because group sync can change it.
- **Repeated checks**: Publishing checks again after building the release and before writing to the group.
- **No substitutes**: Do not use group edit permissions instead, because a group can let every member edit items and files.
- **Refresh**: Re-evaluate the publishing command and the policy editor after each sync and whenever the selected group changes.

### Preference protections

The fixed protections in `policy.ts` keep members' accounts and local paths out of snapshots.
They are the only filter that members apply, so they also bound what an altered snapshot can change:

- **Shared check**: Publishing's decisions and restoration's `parsePreferences` both apply them through `protectionFor`.
  No policy can select them, and no snapshot can deliver them.
- **Reasons**: Each protection carries its reason as data, which the policy editor shows.
- **Own settings**: The plugin's own branch derives from `prefsPrefix` in `package.json`, so the rule follows a rename, and it covers the stored policy.
- **Namespace**: Names outside `extensions.` are protected, because publishing reads nothing else.
- **New entries**: A preference that holds an account, a secret, or a local path belongs in the protections.
  Leaving it outside the policy is not enough, because a later policy change could select it.

### Publishing

Publishing writes the snapshot that the administrator confirmed to each chosen destination, without leaving a partial one:

- **Policy**: Read the stored policy at each preparation.
  When it is invalid, block publishing with its validation error rather than falling back to another policy.
- **Confirmation**: Capture preference values, add-on records, and style, translator, and Better BibTeX data files in memory when preparing.
  Publish exactly that content once the administrator confirms, as the same payload files to every destination.
  Compare it with the current snapshot of each destination: the group's snapshot item, and the repository's highest release tag, including a pending one.
  Reject a preparation whose group, stored policy, destinations, or a destination's current snapshot has changed since.
- **Text**: Stop the preparation when a payload file is not UTF-8 text, because the group's bundle carries each file as text.
- **Order**: Check every destination against the preview and build the Git commit before the group changes, then commit to the group, and push last.
- **Failure**: Undo only this publication's changes in the group, as [the group library's rules](#group-library) describe, so the earlier snapshot stays in place.
  A failed push keeps the release committed and tagged locally as pending; a retry or the next publication pushes it first.
- **Unavailable selections**: Report selected add-ons without an exact-version HTTPS download, and selected data files that fail the [payload checks](#payload-files), as warnings rather than failing.

### Group library

Publishing keeps the group to one snapshot item and changes it only in place, and restoration accepts nothing else:

- **One item**: The group holds one snapshot item with one attachment.
  Never create a second one, and never trash or delete one, so that nothing accumulates in the group, its trash, or its file storage.
- **Writing**: The first publication creates the item with its Extra field, then imports the bundle as its attachment.
  Later publications write the bundle over the attachment's file through a temporary file and a rename.
  They then save the item's Extra field and mark the attachment for upload in one transaction.
- **Refusals**: Refuse to publish to the group while it holds more than one snapshot item.
  Also refuse while its item lacks the Document type, the title, or the current marker, or has any attachment other than one stored `snapshot.json`.
  Refuse as well while this computer's copy of the file awaits a download or is in conflict.
  Writing over it then would conflict with the server's newer file.
  The administrator moves such items to the trash, never the plugin.
- **Rollback**: When publishing fails, erase a new item or attachment, or write back the previous file.
  Reload the item and the attachment from the database, because Zotero rolls back the database but not the objects in memory.
- **Sync**: After the group commit, request a background sync of the group's library with `Zotero.Sync.Runner.sync`, without awaiting it.
  Report when Zotero sync is not set up or file syncing for group libraries is off.
- **Reading**: With more than one snapshot item outside the trash, restore nothing and report it rather than choosing one.
  Apply the bundle only when its SHA-256 equals the digest in the item's Extra field.
- **Waiting**: When the attachment or its file is missing or differs, request the file with `Zotero.Sync.Runner.downloadFile` and read it again.
  That download replaces a local file whose modification time differs from the server's.
  If it is still missing or differs, restore nothing and wait for the next sync; the item may have synced before its file, or someone changed one of them.

### Restoration

Restoration validates a whole snapshot before applying any of it:

- **Triggers**: Restore at startup without blocking it, after each finished sync, when the selected group or a delivery setting changes, and on **Check now**.
- **Sync notifier**: Do not await restoration inside the sync notifier, because it may download attachments.
- **Validation**: Read and validate the whole snapshot before changing anything, with the same checks of the payload for both paths.
  A group file that has not synced or does not match its item waits, as [the group library's rules](#group-library) describe.
  Invalid data and payload checksums that do not match are errors.
  A release is committed whole, so any problem in one is an error.
- **Releases**: Fetch, then restore the highest release tag; when the fetch fails, restore the highest tag fetched before and report the failure.
  When the highest release is invalid, report it rather than fall back to an older one.
- **Downloads**: Download a group file only on demand, and never start a full sync.
- **Order**: Write Better BibTeX data files, then apply preferences, then styles, then translators followed by a translator cache reload, then add-ons.
  The data files come first, so that a citation-key formula among the preferences finds its lookup tables in place.
- **Data files**: Write each carried file into the member's `better-bibtex` folder, creating the folder when it is missing.
  Check every target before the first write, then write each changed file to a temporary file and rename it over its target.
  Never delete or change other files in the folder.
  When a file changed, return `restored-restart`, whose status asks the member to restart Zotero.
  Better BibTeX keeps a lookup table that it has read until Zotero restarts or its `citekeyFormat` preference changes, and it reads `charmap.csv` only at startup.
- **Repeats**: Skip a snapshot whose fingerprint matches the one already applied in this session.
  A restart applies it again on either path, which keeps enforcing the carried settings over a member's own changes.
- **Scope**: Apply everything a snapshot carries except the fixed protections, and never filter it through a policy.

### Add-on installation

Members receive exactly the add-on versions the publisher had:

- **Capture**: Record the download that the add-on's HTTPS update manifest lists for the installed version, and skip update URLs on `.invalid` hosts.
- **Same version**: Skip an add-on whose installed version matches the record.
- **Verification**: Check the downloaded add-on's ID and version before installation continues, and cancel it on a mismatch.
- **Self-update**: Install Zotero Dure itself last, because updating it can shut down the running plugin.

### Settings and lifecycle

The settings pane and the plugin's lifecycle follow these rules:

- **Saving**: Save settings as they change, with no Save button, and use a native XUL menu for the group.
- **Policy editor**: Show it only while the selected group's `isAdmin` is true.
  Save an edit only when the whole policy validates, and otherwise show the error at the control.
  Keep decisions and comparisons in the pure functions of `publicationPolicy.ts` and `preview.ts`, with unit tests, and keep the editor to rendering them.
- **Stale operations**: Changing the group or a delivery setting stops a running operation at its next guarded step.
  It then queues a restoration with the new settings.
- **Delivery section**: Show the group path's caution wherever that path is chosen or published to, which is always in a build without the Git path.
  Detect Git and the repository's access when the section first shows the repository settings, when they change, and on **Detect again**.
- **One operation**: Preparing, publishing, and restoration share one gate, for the interface and the `api` object alike.
  The administrator's preview and publishing wait for a running operation instead of being dropped.
- **Cleanup**: Remove the plugin's menu items, notifier observer, and settings pane on window unload and shutdown.

## Snapshot format

A snapshot is a set of payload files.
In builds with the [Git delivery path](#git-delivery), a Git repository carries them as a tagged commit with a manifest.
The group library carries them in one bundle file attached to one item.
Both carry the same files from one capture, and members validate the payload with the same checks.

Members' plugins may be older or newer than the publisher's.
A change that existing plugins cannot read therefore needs a new format number.
A release keeps its number in the manifest, and the group keeps it in the item's marker and the bundle.
A change to the payload files needs both.
Plugins reject any number but their own rather than misreading a snapshot or falling back to an older one.

The two layouts have separate numbers: releases use format 1, and the group library uses format 2.
The group's format 1 gave each payload file its own attachment, was never released, and is no longer read; changing its number makes builds that read it reject the bundle rather than wait for a manifest.
Until the plugin's first release, the payload may still gain files without a new number.
Development builds from before such an addition reject a snapshot that uses it, because they check every file name.

### Group snapshot item

Members find the group's snapshot by its item metadata:

- **Item**: A regular item of type Document titled `Zotero Dure snapshot`, outside the trash.
- **Count**: Every regular item outside the trash with that title or a marker line counts as a snapshot item, and a group holds exactly one.
  With more, members restore nothing and publishing refuses.
- **Extra field**: A marker line `Zotero Dure snapshot format: 2` and a line `Zotero Dure snapshot sha256: ` followed by the bundle's lowercase hexadecimal SHA-256.
  An item whose marker has another number is rejected, and one without a valid digest line is invalid.
- **Attachment**: One stored file named `snapshot.json`, which publishing replaces in place; trashed attachments are ignored.
  Before the attachment has synced, members wait.
- **Literals**: The title, the marker, and the file name are defined in `format.ts` and do not follow the plugin's display name.
  Changing them would make existing snapshots unreadable.

### Group bundle

The bundle `snapshot.json` is a JSON object with each payload file as text, as in this example:

```json
{
  "format": 2,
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

The fields mean the following:

- **`format`**: The number `2`; members reject any other value.
- **`createdAt`**: A date string that parses.
- **`files`**: An array of `{ name, sha256, content }` entries, one for each payload file, where `content` is the file's text and `sha256` is the lowercase hexadecimal SHA-256 of its UTF-8 bytes.
  Names follow the [payload name rules](#payload-files), and the array must list `preferences.json` and `addons.json`.

Members write and install each file as the UTF-8 encoding of its `content`, which gives the bytes that a release would carry.

### Git release

A release is a commit on the repository's default branch with an annotated tag:

- **Directory**: The files are regular files in a `snapshot` directory at the root of the commit, under the [payload name rules](#payload-files).
  Another kind of entry there, such as a directory or a link, makes the release invalid.
  Publishing replaces only this directory and keeps the rest of the branch.
- **Tag name**: `YEAR.MONTH.PATCH` without zero padding, matching `^[1-9][0-9]{3}\.([1-9]|1[0-2])\.(0|[1-9][0-9]{0,8})$`, such as `2026.12.0`.
  Members restore the tag that is highest by numeric comparison and ignore every tag name that does not match.
- **Next tag**: The year and month are taken in UTC, and the patch counts from 0 within the month.
  When the highest tag is from the current month or a later one, the next tag continues its month, so tags always increase.
- **Push**: The commit's parent is the tip of the remote's default branch, which falls back to `main` in an empty repository.
  The branch and the tag are pushed together with `--atomic`, never forced, and a published tag is never moved.
- **Format number**: A release has no marker; the manifest's `format` and the tag name format are its contract.

### Manifest

Every release has a `manifest.json` file that describes the other files with these fields:

- **`format`**: The number `1`; members reject any other value.
- **`createdAt`**: A date string that parses.
- **`files`**: An array of `{ name, sha256 }` entries, one for each other file, with lowercase hexadecimal SHA-256 digests.
  It must list `preferences.json` and `addons.json`.

Restoration requires the release's files to match the list exactly and each digest to match its file.

### Payload files

A snapshot carries these files, each UTF-8 text with a name that is safe on Windows and Linux and unique regardless of case:

- **`preferences.json`**: An object mapping full preference names to strings, booleans, or signed 32-bit integers.
  Members drop names that the fixed protections reject, after checking every value's type.
- **`addons.json`**: An array of `{ id, version, spec }` records with unique IDs, where `spec` is an HTTPS URL without credentials.
- **`.csl` files**: Styles, each installed.
- **`.js` files**: Translators that start with a JSON metadata block containing `translatorID`, each installed.
  A translator replaces the installed file with the same ID, keeping that file's name.
- **`.csv` files**: Better BibTeX data files, each written to the member's `better-bibtex` folder under its own name.
  A name has at most 100 characters: ASCII letters, digits, dots, hyphens, and underscores, starting with a letter or digit and ending in a lowercase `.csv`.
  The content is UTF-8 text of at most 1 MiB, because Better BibTeX reads a table whole while it generates a key.
  A listed file that breaks these rules makes the snapshot invalid.

## Publication policy format

The publication policy is the administrator's choice of what a snapshot captures.
This format is the contract between the stored value, the policy editor, and publishing; members never read it.
The parts cover where the policy is stored, its fields, how it is validated, and how publishing applies it.

### Storage

The policy lives in the administrator's profile:

- **Location**: The preference `extensions.zotero.zotero-dure.policy` holds the policy as compact JSON.
  It sits under the plugin's preference prefix, so the fixed protections keep it out of every snapshot.
- **No policy**: An empty string, the default, means that no policy is configured, which selects nothing.
- **Invalid value**: Any other value must be a valid policy; otherwise publishing stops with the validation error.
- **Format number**: A change that existing plugins cannot read needs a new `format` number, and plugins reject any number but their own.
  Until the plugin's first release, format 1 may still gain optional fields, which development builds from before the addition reject as unknown.

### Structure

A policy is an object with the fields in this example:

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
  ]
}
```

The fields mean the following:

- **`format`**: The number `1`.
- **`preferences`**: An array of branch rules, each with `branch`, `mode`, `keys`, and an optional `reason`.
  - `branch` is `extensions` or a dotted name below it, and no two rules share one.
  - `mode` is `include` to publish only the listed keys, or `exclude` to publish everything in the branch except them.
  - `keys` is an array of `{ key, reason? }` entries with names relative to the branch, unique within the rule; a key can contain dots.
- **`addons`**: An object with `mode`, `ids`, and an optional `reason`, where `ids` is an array of `{ id, reason? }` entries with unique add-on IDs and `mode` works as for preferences.
- **`styles` and `translators`**: Arrays of `{ id, reason? }` entries with unique CSL style IDs or translator IDs; only listed ones are published.
- **`betterBibtexFiles`**: An array of `{ name, reason? }` entries naming files in the `better-bibtex` folder of the administrator's Zotero data directory; only listed ones are published.
  Names follow the rules for [payload files](#payload-files) and are unique regardless of case.
  The field is optional, and a policy without it selects no data file; the editor saves it in every policy.
- **`reason`**: An optional string that the editor and the preview show; it does not affect any decision.

### Validation

Validation in `validatePolicy` is strict, because a policy that does not mean what it says must not reach publishing:

- **Rejected**: Unknown fields, missing fields other than `betterBibtexFiles`, modes other than `include` and `exclude`, wrong types, and duplicate branches, keys, IDs, or file names.
- **Names**: Branches and keys are dotted names with non-empty segments and no whitespace or control characters; IDs are non-empty and have no surrounding spaces.
- **Errors**: Each error names the path of the problem, such as `preferences[0].mode`, so the editor and the publishing status can show it.

### Decisions

Publishing considers only preferences changed from their defaults, and decides for each name in this order:

1. A fixed protection that matches the name keeps it out.
1. Otherwise, the rule whose branch, followed by a dot, is the longest prefix of the name decides; without one, the name is not published.
1. An `include` rule publishes the name when its keys list the rest of the name, and an `exclude` rule publishes it when they do not.

Add-ons follow the same include or exclude choice by ID, and a selected add-on is published only with an exact-version HTTPS download.
A listed data file is published only when it is a regular file whose content passes the [payload checks](#payload-files).

## Git delivery

Builds leave the Git delivery path out unless a build switch includes it.
A build with the path runs Git as a subprocess, with the computer's own Git setup and credentials.
The contracts in this guide that concern the repository, the Git destination, or the Git settings apply only to builds with the switch on.
These parts cover the switch, finding Git, running it without prompts, credentials and accounts, and the plugin's repository.

### Build switch

The constant `gitDelivery` in `configuration.ts` decides whether a build has the Git path.
It is true only when the build defines `__gitDelivery__` as true, which `zotero-plugin.config.ts` does when the build runs with `ZOTERO_DURE_GIT_DELIVERY=1`.
`pnpm build` therefore leaves the path out, and it stays out until it has been tested against GitHub with Git Credential Manager.
A build without the path behaves as follows:

- **Interface**: The settings pane's delivery section shows only the group path's caution, with no path choice, destinations, or Git settings.
- **Delivery**: Members restore and administrators publish only through the group library, and the preview compares only with the group's snapshot.
- **No Git**: No Git command runs, whether to detect Git, fetch, or push.
  The `api` object's pending-release actions do nothing.
- **Stored settings**: The path choice, the destinations, and the Git settings that a profile already holds stay there unused.
- **No preference**: The build fixes the value, so no preference can turn the path on.

To work on the path, run `pnpm start` or `pnpm build` with `ZOTERO_DURE_GIT_DELIVERY=1` in the environment.
`pnpm test:integration` sets the variable itself, as the [integration harness](#integration-harness) describes.

### Finding Git

`findGit` in `git.ts` looks for the executable in this order:

1. The `gitExecutable` setting, when set; when it does not work, report it rather than look elsewhere.
1. Each directory on `PATH`, with `git.exe` on Windows.
1. The usual installation directories that `gitCandidates` in `gitSupport.ts` lists, because Zotero started from a desktop launcher often lacks the shell's `PATH`.
1. On macOS and Linux, what a login shell's `command -v git` prints.

A candidate counts only when `git --version` succeeds.

### Running without prompts

Background fetches and pushes run while no one watches, so no Git command may wait for a person:

- **Environment**: `gitEnvironment` sets `GIT_TERMINAL_PROMPT=0`, empties `GIT_ASKPASS` and `SSH_ASKPASS`, and sets Git Credential Manager's `GCM_INTERACTIVE`, `GCM_GUI_PROMPT`, `GCM_MODAL_PROMPT`, and `GCM_VALIDATE` to `false`.
  It also removes variables such as `GIT_DIR` that would point Git at another repository.
- **Configuration**: Pass settings with `-c` on each command, including `credential.interactive=false`.
  Never change the user's Git configuration.
- **Stop helper**: Network commands append a credential helper that answers `quit=true`, so Git fails instead of prompting when no configured helper has a credential.
- **Time limit**: Kill a command that has not finished after its time limit, 60 seconds for network commands.
- **URLs**: Accept HTTPS URLs without credentials, `file:` URLs, and absolute paths, and refuse other transports, which could prompt outside Git's credential system or run commands.

### Credentials and accounts

The plugin holds no token and stores no credential:

- **Detection**: Run `git credential fill` with an appended probe helper, as the R package gitcreds does; when the probe's own answer returns, no configured helper had a credential.
  Read only the account from the answer and discard the secret.
- **Accounts**: When a configured helper is Git Credential Manager, list its accounts with `git credential-manager github list`.
- **Choice**: Pass the chosen account as `credential.username` on each command.
- **Messages**: Turn failures into messages that tell the person to sign in once outside Zotero and press **Detect again**.

### Plugin repository

The plugin keeps one bare repository at `zotero-dure/repository.git` in the profile directory:

- **Location**: The profile holds the settings that name the repository and the account.
  The data directory is avoided, because it can be shared between profiles or kept in a synced folder.
- **No working tree**: Read releases with `ls-tree` and `cat-file`, and build commits with `hash-object`, `mktree`, and `commit-tree`.
- **No remote configuration**: Each network command names the configured URL.
- **Refs**: Fetches mirror the remote's branches and tags under `refs/zotero-dure/remote/`, pruning what the remote deleted.
  A pending release is kept under `refs/zotero-dure/pending` and described by the `gitPending` setting; changing the URL discards it after confirmation.

## Build tooling and releases

The build uses a patched scaffold.
GitHub Actions checks the production build and runs the integration suite separately before preparing release assets.

### Scaffold patch

`zotero-plugin-scaffold` is pinned to 0.8.8, and pnpm applies `patches/zotero-plugin-scaffold@0.8.8.patch` on install.
The patch fixes the development server that `pnpm start` runs:

- **Remote flag**: It passes `-no-remote` where the scaffold passes `no-remote`, which is not a flag.
- **Profile**: It creates a missing profile at the configured path rather than the scaffold's default path.
- **Debugger connection**: It stops waiting for the remote debugging greeting after three seconds and retries reset and timed-out connections as well as refused ones.

The integration harness launches Zotero itself and does not depend on the patch.
It does rewrite the scaffold's generated test page so that failures report their message and stack.
That text replacement silently does nothing if the generated page changes.

When upgrading the scaffold, check whether `pnpm start` starts Zotero with the configured profile and installs and reloads the plugin without the patch.
Drop the patch only if it does, and otherwise port it to the new version.
Also confirm that integration failures still report their message and stack.

### Identity and releases

The `config` object in `package.json` defines the plugin's identity: its name, ID, namespace, runtime instance, and preference prefix.
The build substitutes these values into the manifest, bootstrap code, element IDs, localization, and preferences, so change them there.

The scaffold reads the owner and repository from the GitHub URL in `package.json`.
Each XPI points to `update.json` on the latest release, and the manifest links to the XPI under its version tag.
Zotero must be able to download both assets without signing in.

The [workflow](.github/workflows/ci.yml) checks pull requests, pushes to `main` and version tags.
To prepare a release, follow these steps.

1. Set the version in `package.json` and commit the change.
1. Run `pnpm check` with Git delivery off and type-check the integration tests.
   Run `python3 scripts/verify-release.py` to verify the packed plugin, its update URL, compatibility range, versioned download and SHA-512 digest.
1. Run the integration suite on both supported Linux runtimes in separate jobs.
   Only the integration harness enables Git delivery.
1. Push a tag matching `v` followed by the package version.
   CI repeats the checks and stages the checked XPI and `update.json` in a draft GitHub release.
   The release job requires a public repository and successful checks.
1. Review the draft and its assets, then publish it as the latest release.
   Verify that both downloads work without authentication.
