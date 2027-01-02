# Integration harness and scaffold patch

This guide explains how tests isolate Zotero and Git, what the development server patch fixes and how to check a scaffold upgrade.
For commands and the choice of tests, see [Verification requirements](../CONTRIBUTING.md#verification-requirements).

## Integration harness

`scripts/integration.mjs` uses the scaffold's test runner to build the plugin and bundle the tests, but starts Zotero itself.

- **Profile and data** &mdash; It empties `.scaffold/test/profile`, `.scaffold/test/data`, and `.scaffold/test/resource` and starts Zotero with them, so it never uses the directories in `.env`.
- **Loading** &mdash; Extension proxy files load the plugin and the test runner without the scaffold's remote-debugging installation.
  The profile turns off `security.allow_unsafe_subscript_loads`, which Zotero 11 sets so that plugins can still load scripts without `allowUnsafeURL`.
  A script load that depends on it therefore fails the suite on Zotero 11.
- **Reporting** &mdash; Results reach the harness over a local HTTP port, and the harness stops Zotero if a run takes longer than 120 seconds.
- **Log** &mdash; Zotero's debug output goes to `.scaffold/test/zotero.log`.
- **Fixtures** &mdash; Tests create local groups and need no Zotero account or sync.
  They set group roles through `Zotero.Group.fromJSON` with group JSON, as group sync does, so that Zotero derives `isAdmin` itself.
- **Build** &mdash; It sets `ZOTERO_DURE_GIT_DELIVERY=1` before building, so the plugin under test has the [Git delivery path](git-delivery.md) and the suite covers it.
  Tests that import plugin modules directly run their own copies with the path off, because the scaffold bundles tests without the build's definitions.
- **Git** &mdash; It starts Zotero with a disposable `HOME`, an empty global Git configuration in `GIT_CONFIG_GLOBAL`, and `GIT_CONFIG_NOSYSTEM`.
  Git therefore never reads a developer's credential helpers or settings.
  Git tests use local bare repositories and stand-in credential helpers, and they never contact GitHub or another network service.

## Scaffold patch

`zotero-plugin-scaffold` is pinned to 0.8.8, and pnpm applies `patches/zotero-plugin-scaffold@0.8.8.patch` on install.
The patch fixes the development server that `pnpm start` runs.

- **Remote flag** &mdash; It passes `-no-remote` where the scaffold passes `no-remote`, which is not a flag.
- **Profile** &mdash; It creates a missing profile at the configured path even if it differs from the scaffold's default path.
- **Debugger connection** &mdash; It stops waiting for the remote debugging greeting after three seconds and retries reset and timed-out connections as well as refused ones.

The integration harness launches Zotero itself and does not depend on the patch.
It does rewrite the scaffold's generated test page so that failures report their message and stack.
That text replacement silently does nothing if the generated page changes.

## Scaffold upgrades

Check both development startup and integration reporting after an upgrade.

1. Try `pnpm start` without the patch.
   Verify that Zotero starts with the configured profile and the plugin installs and reloads.
1. Drop the patch only if all three checks pass.
   Otherwise port it to the new version.
1. Confirm that integration failures still report their message and stack.
