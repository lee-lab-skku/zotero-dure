"""Check the public release assets without contacting GitHub.

A stable version has two, the XPI and update.json. A pre-release has only the
XPI: installed copies read update.json from the latest stable release, so one
in a pre-release would have no reader.
"""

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
number = r"(0|[1-9]\d*)"
parts = re.fullmatch(rf"{number}(\.{number}){{2}}(-[a-z]+\.{number})?", version)
require(parts, "Expected a version such as 1.2.3 or 1.2.3-beta.1")
prerelease = "-" in version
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

if prerelease:
    require(not (build / "update.json").exists(), "A pre-release must not have update.json")
    print(f"Verified {xpi.name} for the pre-release {tag}")
    raise SystemExit

update = json.loads((build / "update.json").read_bytes())
expected = {
    "version": version,
    "update_link": f"{releases}/download/{tag}/{xpi.name}",
    "update_hash": "sha512:" + hashlib.sha512(xpi.read_bytes()).hexdigest(),
    "applications": {"zotero": compatibility},
}
require(update == {"addons": {addon_id: {"updates": [expected]}}}, "Update does not match the XPI")
print(f"Verified {xpi.name} and update.json for {tag}")
