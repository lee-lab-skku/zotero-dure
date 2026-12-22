"""Check the two public release assets without contacting GitHub."""

import hashlib
import json
import os
from pathlib import Path
import re
from zipfile import ZipFile


def require(condition, message):
    if not condition:
        raise SystemExit(message)


package = json.loads(Path("package.json").read_bytes())
version = package["version"]
require(re.fullmatch(r"(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}", version), "Expected a stable package version")
tag = f"v{version}"
if os.environ.get("GITHUB_REF_TYPE") == "tag":
    require(os.environ["GITHUB_REF_NAME"] == tag, f"Expected release tag {tag}")

build = Path(".scaffold/build")
xpi = build / "zotero-dure.xpi"
releases = "https://github.com/lee-lab-skku/zotero-dure/releases"
addon_id = package["config"]["addonID"]
compatibility = {"strict_min_version": "9.0", "strict_max_version": "10.0.*"}
with ZipFile(xpi) as archive:
    require(archive.testzip() is None, "Damaged XPI")
    manifest = json.loads(archive.read("manifest.json"))
    script = archive.read("content/scripts/zotero-dure.js")
    require(b"gitDelivery = false" in script, "Expected a build with Git delivery off")
    require(manifest["version"] == version, "Wrong XPI version")
    require(manifest["applications"]["zotero"] == {
        "id": addon_id,
        "update_url": f"{releases}/latest/download/update.json",
        **compatibility,
    }, "Wrong XPI identity, update URL or Zotero versions")

update = json.loads((build / "update.json").read_bytes())
expected = {
    "version": version,
    "update_link": f"{releases}/download/{tag}/{xpi.name}",
    "update_hash": "sha512:" + hashlib.sha512(xpi.read_bytes()).hexdigest(),
    "applications": {"zotero": compatibility},
}
require(update == {"addons": {addon_id: {"updates": [expected]}}}, "Update does not match the XPI")
print(f"Verified {xpi.name} and update.json for {tag}")
