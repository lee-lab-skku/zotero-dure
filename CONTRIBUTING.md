# Contributing to Zotero Dure

This guide covers setup, the checks required for each change and how to release the plugin.
See the [README](README.md) for usage and the [developer reference](docs/README.md) for the implementation and file formats.

## Development setup

A development checkout needs Node.js 24 or newer, pnpm, and a Zotero 9, 10 or 11 executable.

1. Install pnpm 9.12.0, the version that the `packageManager` field in `package.json` pins, for example through Corepack.
   - Put `pnpm` itself on `PATH`, because `pnpm check` calls it.
1. Run `pnpm install --frozen-lockfile`, which also applies the [scaffold patch](docs/testing.md#scaffold-patch).
1. Copy `.env.example` to `.env` and set the Zotero executable, a profile directory, and a separate data directory.
   - Use a disposable profile and data directory, never your own, because the plugin changes preferences and installs add-ons in the profile it runs in.
   - On Windows, use native Windows paths.
   - In WSL, use a Linux Zotero executable and Linux paths.
1. Run `pnpm start` to build in development mode and launch Zotero with that profile and data directory.
   The server reloads the plugin when its sources change.

## Verification requirements

Use disposable fixtures for all tests and keep personal profile data out of them.
Run both commands for every change.

```sh
pnpm check
pnpm exec tsc --noEmit -p test/tsconfig.json
```

Apply every additional check that fits your change.

| Change | Additional checks |
| --- | --- |
| Lifecycle, interface, settings, group items or attachments, Git delivery | [Integration tests](#integration-tests) |
| Capturing or applying preferences, styles, translators, Better BibTeX data files or add-ons | [Integration tests](#integration-tests) |
| [Git build switch](docs/git-delivery.md#build-switch) or anything it hides | Also test by hand in a build with Git delivery off |
| Live sync between accounts or behavior on Windows or macOS | Manually check the affected behavior |
| Enabling Git delivery in distributed builds | First check GitHub with Git Credential Manager by hand |
| Raising `strict_max_version` in `addon/manifest.json` | First review Zotero's developer notes for that version and run the integration suite on it |

## Integration tests

Run `pnpm test:integration` on Linux with each of Zotero 9, 10 and 11.
The [integration harness](docs/testing.md#integration-harness) runs the plugin inside Zotero with Git delivery enabled.

1. Set `ZOTERO_PLUGIN_ZOTERO_BIN_PATH` to the executable for each run.
   An environment setting overrides `.env`.
1. Set `MOZ_HEADLESS=1` if you want to run without a window.
1. Run the suite and check `lastVersion` in `.scaffold/test/zotero.log` to see which version ran.

## Technical reference

The [developer reference](docs/README.md) maps modules to their responsibilities.
For changes to publishing or restoration, start with the [design constraints](docs/architecture.md).
The [publication policy](docs/policy.md) defines what administrators select, while the [snapshot format](docs/snapshot.md) defines what members receive.
Consult [Git delivery](docs/git-delivery.md) for the optional path or [development tools](docs/testing.md) for the integration harness and scaffold patch.

## Commands

These commands cover building, checking, and testing.

| Command | Effect |
| --- | --- |
| `pnpm build` | Production build that packs `.scaffold/build/zotero-dure.xpi`, then type-checks the sources |
| `pnpm typecheck` | Type-checks the sources, using the localization and preference types that a build generates in `typings/` |
| `pnpm test` | Bundles and runs the Node tests in `test/unit` |
| `pnpm exec tsc --noEmit -p test/tsconfig.json` | Type-checks the integration tests |
| `pnpm test:integration` | Runs the tests in `test/integration` inside Zotero |
| `pnpm check` | Runs `pnpm build`, then `pnpm test` |
| `python3 scripts/verify-release.py` | Checks the production XPI and its update manifest after a build |

Development and integration builds replace `.scaffold/build` without packing an XPI, so run `pnpm build` afterwards when you need one.

## Identity and releases

Set the plugin's name, ID, namespace, runtime instance and preference prefix in the `config` object in `package.json`.
The build substitutes these values into the manifest, bootstrap code, element IDs, localization, and preferences.

The scaffold reads the owner and repository from the GitHub URL in `package.json`.
Each XPI points to `update.json` on the latest release, and the manifest links to the XPI under its version tag.
Zotero must be able to download both assets without signing in.

The [workflow](.github/workflows/ci.yml) checks pull requests, pushes to `main` and version tags.
GitHub Actions builds the production plugin separately from the integration tests.
Follow these steps to prepare a release.

1. Set the version in `package.json` and commit the change.
1. Run `pnpm check` with Git delivery off and type-check the integration tests.
   Run `python3 scripts/verify-release.py` to verify the packed plugin, its update URL, compatibility range, versioned download and SHA-512 digest.
1. Run the integration suite on every supported Linux runtime in separate jobs.
   Only the integration harness enables Git delivery.
1. Push a tag matching `v` followed by the package version.
   CI repeats the checks and stages the checked XPI and `update.json` in a draft GitHub release.
   For a [pre-release](#pre-releases-and-development-builds) it stages only the XPI.
   The release job requires a public repository and successful checks.
1. Review the draft and its assets, then publish it as the latest release, or as a pre-release if CI marked it as one.
   Verify that the downloads work without authentication.
1. Set `package.json` to the next [development version](#pre-releases-and-development-builds) and commit it.

## Pre-releases and development builds

A version with a suffix, such as `1.2.0-beta.1`, sorts before `1.2.0`, and Zotero replaces it once a later full release is out.

- **Pre-releases** &mdash; Tag them like any version.
  Zotero offers nobody a pre-release, because installed copies read `update.json` from the latest full release.
  Testers install its XPI by hand, also from one pre-release to the next.
  Never mark one as the latest release, because Zotero would then find no `update.json`.
- **Development builds** &mdash; Between releases, `main` carries a version such as `1.2.0-dev.0`.
  A build from it can then be told apart from the last release, whose snapshots it may not match.
