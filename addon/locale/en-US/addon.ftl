prefs-title = Zotero Dure
publish-menu = Publish Zotero Dure snapshot…
choose-group = Choose your lab's Zotero group
administrator-required = Only an administrator of the selected Zotero group can publish a snapshot.
working = Working…
published = Snapshot published to the group.
published-sync-requested = Zotero is syncing the group to share it with members.
published-sync-unavailable = Zotero sync is not set up in this profile, so members cannot receive it until this profile syncs the group.
published-file-sync-disabled = File syncing for group libraries is off in Zotero's sync settings, so members cannot receive the snapshot file until it is turned on.
published-release = Release { $tag } pushed to the repository.
release-not-pushed = Release { $tag } is committed and tagged on this computer, but the push failed. Retry the push in the delivery settings.
nothing-pending = No release is waiting to be pushed.
pending-discarded = The unpushed release was discarded.
operation-failed = The snapshot operation failed.
waiting-missing = Waiting for the snapshot file to sync. Restoration tries again after the next sync.
waiting-mismatch = The snapshot file does not match the snapshot item yet, so nothing was applied. Restoration tries again after the next sync; if this persists, ask an administrator to check the snapshot.
multiple-snapshots-member = The group holds { $count } Zotero Dure snapshot items, so nothing was restored. Ask an administrator to keep one and move the others to the trash.
multiple-snapshots-admin = The group holds { $count } Zotero Dure snapshot items outside the trash, so publishing to the group is blocked. Keep the one that an administrator published, as its Added By and Modified By columns show, move the others to the trash, sync, and preview again.
invalid-snapshot-member = The group's snapshot item cannot be read, so nothing was restored: { $error }
invalid-snapshot-admin = The group's snapshot item cannot be updated: { $error }. Move it to the trash, sync, and preview again; publishing then creates a new snapshot item.
status-publisher = This profile publishes: it has a publication policy, so snapshots are not restored here. Change what a snapshot carries in the policy below, then preview and publish it.
status-unconfigured = Choose your lab's group in these settings.
status-unconfirmed = Nothing from this group has been applied. Review the changes in these settings, then select Apply.
status-previewed = Nothing was applied by this preview.
status-missing = No Zotero Dure snapshot was found in the selected group. Sync Zotero or ask an administrator to publish one.
status-unchanged = This snapshot has already been applied.
status-restored = Snapshot restored. Restart Zotero if an add-on requires it.
status-restored-restart = Snapshot restored. Restart Zotero so that Better BibTeX reads the updated data files.
status-missing-release = No release tag was found in the repository. Ask an administrator to publish one.
status-release = Release { $tag } from the repository.
status-fetch-failed = The repository could not be fetched, so the release fetched earlier was used.
unavailable-group = Group not available locally
settings-changed = Settings changed. The previous operation was stopped.

## Changes from a snapshot

restoration-heading = Changes from the snapshot in { $group }
restoration-confirm = Nothing changes until you select Apply. After that, Zotero Dure applies this group's snapshots automatically at startup and after each sync.
apply-button = Apply
preview-changes-button = Preview changes
restoration-none = Restoring now would change nothing.
restoration-missing = There is no snapshot to compare with yet.
restore-preference = { $name }: { $before } → { $after }
restore-preference-unset = { $name }: not set → { $after }
restore-file-added = Add { $name }
restore-file-changed = Replace { $name }
restore-addon-install = Install { $name } { $version }
restore-addon-install-newest = Install the newest version of { $name }
restore-addon-upgrade = Update { $name }: { $before } → { $after }
restore-addon-downgrade = Go back to an older version of { $name }: { $before } → { $after }
restore-addon-setting = Set Automatic Updates of { $name } to { $value }
auto-update-off = Off
auto-update-default = Default
auto-update-on = On

## Publication policy editor

editor-heading = Publication policy
editor-description = The policy chooses what a snapshot captures from this profile. It is kept in this profile and is not part of any snapshot. Preferences in branches without a rule are never published, and protected preferences are never published whatever the rules say. Changes save automatically.
policy-saved = The policy is saved in this profile, so it publishes and does not restore snapshots.
policy-empty = The policy is empty, so this profile cannot publish. It restores the group's snapshots like a member's.
publish-needs-policy = Add something to the publication policy before publishing. An empty snapshot would replace the settings that the group shares.
policy-invalid = The stored policy is invalid, so publishing is blocked: { $error }
policy-reset = Replace with an empty policy
policy-reset-confirm = Discard the stored policy and start with an empty one?
preview-stale = The policy changed. Preview the publication again.
preview-stale-settings = The delivery settings changed. Preview the publication again.
preferences-heading = Preferences
preferences-description = Each rule covers a preference branch. For a preference, the rule with the longest matching branch decides.
no-rules = No rules: no preference is published.
branch-placeholder = Branch, such as extensions.zotero.translators.better-bibtex
add-rule = Add branch rule
add-rule-for = Add rule for { $branch }
mode-label = Mode
mode-include-keys = Publish only these keys
mode-exclude-keys = Publish everything except these keys
mode-include-addons = Publish only these add-ons
mode-exclude-addons = Publish every add-on except these
rule-reason-placeholder = Reason for this rule (optional)
key-reason-placeholder = Reason (optional)
key-placeholder = Key relative to the branch
add-key = Add key
remove-rule = Remove rule
remove-key = Remove
remove-entry = Remove
no-keys-include = No keys listed: nothing in this branch is published.
no-keys-exclude = No keys listed: everything in this branch is published.
narrower-rules = More specific rules decide these branches instead: { $branches }
key-shadowed = Not decided here: the rule for { $branch } decides this key.
locked-key = Protected, never published: { $reason }
locked-branch = Protected branch, never published: { $reason }
locked-summary = Protected in this branch, never published ({ $count })
check-placeholder = Check a preference name, such as extensions.zotero.automaticSnapshots
protections-heading = Protected preferences (never published)
protection-pattern = Names matching { $pattern }
protection-outside = Names outside { $branch }
addons-heading = Add-ons
addons-description = Each add-on's Automatic Updates setting in Zotero's plugin manager is shared too. With Default or On, members keep their version or install the newest one. With Off, members get exactly the version installed here.
styles-heading = Citation styles
styles-description = Only the styles listed here are published.
translators-heading = Translators
translators-description = Only the translators listed here are published.
better-bibtex-files-heading = Better BibTeX data files
better-bibtex-files-description = Only the files listed here are published, from the better-bibtex folder of this profile's Zotero data directory. Members' copies of these files are replaced, and their other files are kept. List the exception tables that the citation-key formula looks up, such as a file read by .acronym("name"), so that the formula and its tables are published together.
no-entries = None listed.
add-installed = Add

## Decisions

decision-protected = Protected: { $reason }
decision-not-covered = Not covered: no rule covers this branch.
decision-listed = Published: listed by the rule for { $branch }.
decision-not-listed = Not published: the rule for { $branch } publishes only its listed keys.
decision-excluded = Not published: excluded by the rule for { $branch }.
decision-not-excluded = Published: the rule for { $branch } publishes everything except its listed keys.
decision-at-default = { $decision } It is at its default, and stays published because the current snapshot carries it.
with-reason = { $message } Reason: { $reason }

## Preview and comparison

publication-heading = Publication
publication-description = Preview what a snapshot would carry from this profile and what changes since the current snapshot of each destination. Publishing sends exactly the previewed snapshot.
preview-button = Preview publication
publish-button = Publish this snapshot
previewing = Preparing the preview…
publishing = Publishing…
preview-ready = Review the preview and the changes, then publish.
preview-blocked = Publishing is blocked, because members could not get these versions. Update the add-on, set its Automatic Updates to Default or On, or remove it from the policy, then preview again.
preview-required = Preview the publication before publishing it.
none = None.
preview-preferences = Preferences to publish ({ $count })
preview-withheld = Changed preferences left out ({ $count })
preview-uncovered = Changed preferences that no rule covers ({ $count })
column-preference = Preference
column-value = Value
column-decision = Decision
preview-addons = Add-ons
addon-exact = exactly version { $version }, automatic updates off
addon-follow = any version, newest if missing, automatic updates default
addon-follow-on = any version, newest if missing, automatic updates on
addon-published = { $name }: { $rule }
addon-published-newest = { $name }: { $rule } (newest: { $newest }, installed here: { $version })
addon-unavailable = { $name }: selected but left out: { $problem }
addon-blocked = { $name }: blocks publishing: { $problem }
addon-excluded = { $name }: excluded by the policy
addon-not-listed = { $name }: not listed in the policy
preview-styles = Citation styles
preview-translators = Translators
resource-missing = { $id }: selected but not installed
preview-better-bibtex-files = Better BibTeX data files
file-published = { $name } ({ $size } bytes): published
file-unavailable = { $name }: selected but left out: { $problem }
file-missing = { $name }: selected but not found in the better-bibtex folder
comparison-heading = Changes since the snapshot in { $group }
comparison-heading-git = Changes since the repository's newest release
comparison-release = Newest release: { $tag }
comparison-release-pending = Newest release: { $tag }, committed here but not pushed yet
comparison-first = This destination has no snapshot yet, so everything is new.
comparison-unreadable = The current snapshot could not be read, so everything counts as new, and preferences that it carries are left out if they are at their defaults here: { $error }
comparison-unchanged = Nothing changes.
change-added = Added { $name } = { $value }
change-removed = Removed { $name } (was { $value })
change-changed = Changed { $name }: { $before } → { $after }
change-addon-added = Added add-on { $id }: { $rule }
change-addon-removed = Removed add-on { $id }
change-addon-changed = Changed add-on { $id }: { $before } → { $after }
change-resource-added = Added { $id }
change-resource-removed = Removed { $id }
change-resource-changed = Changed { $id }

## Delivery settings

delivery-heading = Delivery
path-label = Receive snapshots from
path-group = The group library
path-git = A private Git repository
destinations-label = Publish snapshots to:
destination-group = The group library
destination-git = A private Git repository
group-caution = Caution: Zotero Dure cannot verify who wrote a snapshot in the group library. Any member who can edit the group's items can change the snapshot or add another item that blocks restoration. Check the snapshot's Added By and Modified By columns, as the README's section "Operating in an editable group" describes.
git-ruleset = Only accounts that can push to the repository can publish there. Restrict pushes of tags and of the default branch to administrators with a GitHub ruleset.
git-heading = Git repository
git-description-member = Zotero Dure runs Git on this computer to fetch the lab's releases. It uses the credentials that Git already has, such as a sign-in kept by Git Credential Manager, and never asks for a password itself.
git-description-admin = Zotero Dure runs Git on this computer to push each release. It uses the credentials that Git already has, such as a sign-in kept by Git Credential Manager, and never asks for a password itself.
url-label = Repository URL
url-placeholder = https://github.com/OWNER/REPOSITORY.git
account-label = Account
account-default = The account Git chooses
account-other = Another account…
account-prompt = The account name that Git should use for this repository:
account-no-credential = { $name } (not signed in)
detect-button = Detect again
detecting = Detecting Git and access to the repository…
detected-git = Git { $version } at { $path }
detected-helpers = Credential helpers: { $helpers }
detected-no-helper = No credential helper is configured, so Git cannot keep a sign-in. Install Git Credential Manager.
detected-helper-selector = Git is configured with helper-selector, which opens a window for every request. Choose Git Credential Manager as the helper instead.
detected-accounts = Accounts: { $accounts }
detected-credential = A stored sign-in was found for { $account }.
detected-no-credential = No stored sign-in was found for this repository. Sign in once outside Zotero: in a terminal, run git ls-remote { $url } and complete the sign-in, then press Detect again.
detected-access = The repository can be read: { $count ->
        [one] one release tag
       *[other] { $count } release tags
    }, the newest is { $tag }.
detected-access-empty = The repository can be read, but it has no release tags yet.
pending-release = Release { $tag } is committed and tagged on this computer but not pushed to { $url }.
retry-push = Retry push
discard-push = Discard
discard-push-confirm = Discard release { $tag }? It will never be pushed, and the next publication gets a new tag.
pending-discard-on-url = Release { $tag } has not been pushed to the previous repository. Changing the URL discards it. Continue?
executable-heading = Git executable
executable-label = Path to the Git executable
executable-placeholder = Found automatically

## Git problems

git-missing = Git was not found. Install Git (on Windows, Git for Windows, which includes Git Credential Manager), or enter its path under Git executable, then press Detect again.
git-missing-override = The Git executable entered in these settings does not work: { $path }
git-url-empty = Enter the repository URL in the delivery settings.
git-url-credentials = Remove the account name or token from the repository URL, and choose the account in the delivery settings instead.
git-url-unsupported = Enter an HTTPS URL of the repository, such as https://github.com/OWNER/REPOSITORY.git.
git-failure-auth = Git could not sign in to the repository without asking. Sign in once outside Zotero: in a terminal, run git ls-remote { $url } and complete the sign-in, or with several GitHub accounts, run git credential-manager github login. Then press Detect again.
git-failure-denied = The account has no permission for this. Check that it can push to the repository, or choose another account.
git-failure-not-found = The repository was not found, or the account cannot read it. Check the URL and the account, then press Detect again.
git-failure-rejected = The repository refused the push. Another administrator may have published, or a repository rule forbids it.
git-failure-network = The repository could not be reached. Check the network connection.
git-failure-timeout = Git did not finish within { $seconds } seconds and was stopped.
git-failure-other = Git failed.
