# Git delivery

Git delivery is disabled by default.
When enabled, the plugin runs Git as a subprocess using the computer's Git setup and credentials.
The repository, destination and Git settings described here apply only to builds with the switch on.
The [Git release format](snapshot.md#git-release) defines the tags and files exchanged with the configuration repository.

## Build switch

The constant `gitDelivery` in `configuration.ts` decides whether a build has the Git path.
It is true only when the build defines `__gitDelivery__` as true, which `zotero-plugin.config.ts` does when the build runs with `ZOTERO_DURE_GIT_DELIVERY=1`.
`pnpm build` therefore leaves the path out, and it stays out until it has been tested against GitHub with Git Credential Manager.
A build without the path behaves as follows.

- **Interface** &mdash; The settings pane's delivery section shows only the group path's caution, with no path choice, destinations, or Git settings.
- **Delivery** &mdash; Members restore and administrators publish only through the group library, and the preview compares only with the group's snapshot.
- **No Git** &mdash; No Git command runs, whether to detect Git, fetch, or push.
  The `api` object's pending-release actions do nothing.
- **Stored settings** &mdash; The path choice, the destinations, and the Git settings that a profile already holds stay there unused.
- **No preference** &mdash; The build fixes the value, so no preference can turn the path on.

To work on the path, run `pnpm start` or `pnpm build` with `ZOTERO_DURE_GIT_DELIVERY=1` in the environment.
`pnpm test:integration` sets the variable itself, as the [integration harness](testing.md#integration-harness) describes.

## Finding Git

`findGit` in `git.ts` looks for the executable in this order.

1. If `gitExecutable` is set, use it and report any failure without searching elsewhere.
1. Search each directory on `PATH`, looking for `git.exe` on Windows.
1. Check the usual installation directories listed by `gitCandidates` in `gitSupport.ts`.
   Zotero started from a desktop launcher often lacks the shell's `PATH`.
1. On macOS and Linux, try the path printed by `command -v git` in a login shell.

A candidate counts only when `git --version` succeeds.

## Running without prompts

Background fetches and pushes run while no one watches, so no Git command may wait for a person.

- **Environment** &mdash; `gitEnvironment` sets `GIT_TERMINAL_PROMPT=0`, empties `GIT_ASKPASS` and `SSH_ASKPASS`, and sets Git Credential Manager's `GCM_INTERACTIVE`, `GCM_GUI_PROMPT`, `GCM_MODAL_PROMPT`, and `GCM_VALIDATE` to `false`.
  It also removes variables such as `GIT_DIR` that would point Git at another repository.
- **Configuration** &mdash; Pass settings with `-c` on each command, including `credential.interactive=false`.
  Never change the user's Git configuration.
- **Stop helper** &mdash; Network commands append a credential helper that answers `quit=true`, so Git fails instead of prompting when no configured helper has a credential.
- **Time limit** &mdash; Kill a command that has not finished after its time limit, 60 seconds for network commands.
- **URLs** &mdash; Accept HTTPS URLs without credentials, `file:` URLs, and absolute paths, and refuse other transports, which could prompt outside Git's credential system or run commands.

## Credentials and accounts

The plugin holds no token and stores no credential.

- **Detection** &mdash; Run `git credential fill` with an appended probe helper, as the R package gitcreds does.
  If the probe itself answers, no configured helper had a credential.
  Read only the account from the answer and discard the secret.
- **Accounts** &mdash; When a configured helper is Git Credential Manager, list its accounts with `git credential-manager github list`.
- **Choice** &mdash; Pass the chosen account as `credential.username` on each command.
- **Messages** &mdash; Turn failures into messages that tell the person to sign in once outside Zotero and press **Detect again**.

## Plugin repository

The plugin keeps one bare repository at `zotero-dure/repository.git` in the profile directory.

- **Location** &mdash; The profile holds the settings that name the repository and the account.
  The data directory is avoided, because it can be shared between profiles or kept in a synced folder.
- **No working tree** &mdash; Read releases with `ls-tree` and `cat-file`, and build commits with `hash-object`, `mktree`, and `commit-tree`.
- **No remote configuration** &mdash; Each network command names the configured URL.
- **Refs** &mdash; Fetches mirror the remote's branches and tags under `refs/zotero-dure/remote/`, pruning what the remote deleted.
  A pending release is kept under `refs/zotero-dure/pending` and described by the `gitPending` setting.
  Changing the URL discards it after confirmation.
