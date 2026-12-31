import { getPref, setPref } from "../utils/prefs";
import { getString } from "../utils/locale";
import { positiveID } from "./policy";
import {
  isEmptyPolicy,
  parseStoredPolicy,
  serializePolicy,
  type Policy,
} from "./publicationPolicy";

/**
 * Whether the signed-in user administers the selected group.
 *
 * Zotero 9.0+ records this per group library as `isAdmin`, set during group
 * sync when the user is the group's owner or listed among its admins. Group
 * edit permissions cannot replace it: a group may let every member edit items
 * and files. Read the library on every call, because a sync can change it.
 */
export function isAdministrator(group = resolveGroup(false)): boolean {
  if (!group) return false;
  const library = Zotero.Libraries.get(group.libraryID);
  return !!library && library.isAdmin === true;
}

/**
 * Whether this profile supplies the group's settings, so that restoring a
 * snapshot would overwrite them. An administrator's publication policy is
 * the record of that role. One that fails validation counts too, so an
 * error never starts restoration.
 */
export function isPublisher(group = resolveGroup(false)): boolean {
  if (!isAdministrator(group)) return false;
  return hasPolicy();
}

/** Whether a policy is stored, counting one that fails validation. */
function hasPolicy() {
  const stored = storedPolicy();
  return stored.state === "invalid" || !isEmptyPolicy(stored.policy);
}

export function requireAdministrator(group = resolveGroup(false)) {
  if (!isAdministrator(group))
    throw new Error(getString("administrator-required"));
}

export function resolveGroup(prompt = false) {
  const groups = Zotero.Groups.getAll();
  const configured = positiveID(getPref("groupID"));
  if (configured) return groups.find((group) => group.id === configured);
  if (!prompt || !groups.length) return;
  const selected = { value: 0 };
  if (
    !Services.prompt.select(
      Zotero.getMainWindow() as unknown as mozIDOMWindowProxy,
      getString("prefs-title"),
      getString("choose-group"),
      groups.map((entry) => entry.name),
      selected,
    )
  )
    return;
  const chosen = groups[selected.value];
  if (chosen) saveGroup(chosen.id);
  return chosen;
}

/**
 * Selects a group. Nothing is restored from it until the member confirms it,
 * so they can first see what its snapshot would change.
 */
export function saveGroup(id: number) {
  setPref("groupID", id);
  setPref("unconfirmedGroupID", id);
}

/**
 * Whether the selected group's snapshots may be restored. A profile that
 * chose its group in 0.1.0, before confirmation existed, has the default,
 * -1. So does one that confirmed it in 0.2.0, where 0 was the default.
 * Its member keeps restoring, but administrators never restored then, so
 * they confirm first.
 */
export function isConfirmed(group: Zotero.Group) {
  const unconfirmed = getPref("unconfirmedGroupID");
  return unconfirmed === -1
    ? !isAdministrator(group)
    : unconfirmed !== group.id;
}

export function confirmGroup() {
  setPref("unconfirmedGroupID", 0);
}

export class ConfigurationChanged extends Error {}

/**
 * The publication policy as stored in this profile. It is a preference under
 * the plugin's own prefix, which the fixed protections keep out of snapshots,
 * so it stays with the administrator's profile.
 */
export function readPolicyText(): string {
  const value = getPref("policy");
  return typeof value === "string" ? value : "";
}

export function storedPolicy() {
  return parseStoredPolicy(readPolicyText());
}

/**
 * Saves the policy. A profile that publishes has settings of its own to
 * keep, so if it stops, it confirms the group before restoring. Removing a
 * policy marks the group as well: the profile may have confirmed it while
 * its user was a member, with the policy left from another group.
 */
export function savePolicy(policy: Policy) {
  const replaced = hasPolicy();
  setPref("policy", serializePolicy(policy));
  const group = positiveID(getPref("groupID"));
  if (group && (replaced || !isEmptyPolicy(policy)))
    setPref("unconfirmedGroupID", group);
}

/**
 * Whether this build offers the Git delivery path. It stays off until the
 * path has been tested against GitHub and Git Credential Manager, so builds
 * leave it out unless they define `__gitDelivery__` as true, which
 * `zotero-plugin.config.ts` does only on request. The build fixes the value,
 * so no preference can turn the path on.
 *
 * While it is off, the group library is the only path: members restore and
 * administrators publish only there, the settings pane shows no Git
 * settings, and no Git command runs. Git settings stored in the profile stay
 * there unused. Bundles built without the definition, such as the scaffold's
 * bundle of integration tests that import plugin modules directly, treat the
 * path as off.
 */
export const gitDelivery =
  typeof __gitDelivery__ === "boolean" && __gitDelivery__;

/** Where a member receives snapshots from. */
export type DeliveryPath = "group" | "git";

export function deliveryPath(): DeliveryPath {
  return gitDelivery && getPref("deliveryPath") === "git" ? "git" : "group";
}

/** Where an administrator publishes: the group, the repository, or both. */
export type Destination = "group" | "git";

export function publishingDestinations(): Destination[] {
  // Without the Git path, the choice of destinations does not apply.
  if (!gitDelivery) return ["group"];
  const destinations: Destination[] = [];
  if (getPref("publishToGroup")) destinations.push("group");
  if (getPref("publishToGit")) destinations.push("git");
  return destinations;
}
