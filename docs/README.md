# Zotero Dure developer reference

Use this index to find the code responsible for a behavior and the constraints that changes must preserve.
For setup, verification and plugin releases, see [Contributing to Zotero Dure](../CONTRIBUTING.md).

## Guides

Choose a guide according to the change you plan to make.

- [Publishing and restoration](architecture.md) covers administrator checks, fixed protections, lifecycle, preview, group sync, recovery and installation order.
- [Publication policy format](policy.md) describes the administrator's stored JSON, validation and selection rules.
- [Snapshot format](snapshot.md) specifies the shared payload, group item, bundle, Git tags and manifest.
- [Git delivery](git-delivery.md) covers the build switch, Git subprocesses, credential helpers and local repository.
- [Integration harness and scaffold patch](testing.md) explains test isolation, development startup and scaffold upgrades.

## Module responsibilities

These files are under [`src`](../src/).
The plugin entry point and lifecycle files are at its root.
The other files listed here are in [`src/modules`](../src/modules/).

| Source | Responsibility |
| --- | --- |
| [`index.ts`](../src/index.ts), [`addon.ts`](../src/addon.ts), [`hooks.ts`](../src/hooks.ts) | Plugin instance and lifecycle |
| [`configuration.ts`](../src/modules/configuration.ts) | Administrator check, group resolution, policy storage, delivery settings and Git build switch |
| [`ui.ts`](../src/modules/ui.ts), [`preferenceScript.ts`](../src/modules/preferenceScript.ts), [`deliveryPane.ts`](../src/modules/deliveryPane.ts), [`policyEditor.ts`](../src/modules/policyEditor.ts) | Status, publishing command, settings pane, delivery controls, policy editor and preview |
| [`policy.ts`](../src/modules/policy.ts) | Fixed preference protections and reasons, value validation and file name safety |
| [`publicationPolicy.ts`](../src/modules/publicationPolicy.ts), [`preview.ts`](../src/modules/preview.ts) | Pure functions for the policy format, validation, selection, publication preview and comparison |
| [`restorationPreview.ts`](../src/modules/restorationPreview.ts), [`restorationPane.ts`](../src/modules/restorationPane.ts) | Compare a snapshot with a member's profile, and show the changes and **Apply** in the settings pane |
| [`snapshot.ts`](../src/modules/snapshot.ts) | Prepare, publish, read and restore snapshots on both paths, find the group item and allow only one operation at a time |
| [`format.ts`](../src/modules/format.ts) | Pure functions for the snapshot title, Extra field, group bundle and release manifest |
| [`addons.ts`](../src/modules/addons.ts) | Capture add-ons with their update settings, look up downloads and install or update add-ons |
| [`betterBibtex.ts`](../src/modules/betterBibtex.ts) | Validate names and content, read files from the data directory's `better-bibtex` folder and restore them there |
| [`actions.ts`](../src/modules/actions.ts) | Read, validate, compare and merge Actions & Tags actions |
| [`zoteroVersions.ts`](../src/modules/zoteroVersions.ts) | Pure functions to validate, read and compare the policy's Zotero versions |
| [`calver.ts`](../src/modules/calver.ts) | Pure functions to parse and compare release tags and choose the next one |
| [`git.ts`](../src/modules/git.ts), [`gitSupport.ts`](../src/modules/gitSupport.ts), [`gitDelivery.ts`](../src/modules/gitDelivery.ts) | Find and run Git and detect credentials, with pure functions in `gitSupport.ts` and repository operations in `gitDelivery.ts` |
