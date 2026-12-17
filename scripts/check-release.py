"""Verify version metadata and signed artifacts. Only promote a complete main draft."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tomllib
import xml.etree.ElementTree as ET

def require(ok, message):
    if not ok:
        raise SystemExit(message)

def read(file):
    return json.loads(Path(file).read_text(encoding="utf8"))

version = read("package.json")["version"]
require(re.fullmatch(r"\d+\.\d+\.\d+", version), "Invalid version")
android = ET.parse("android/AndroidManifest.xml").getroot()
ns = "{http://schemas.android.com/apk/res/android}"
code = int(android.attrib[ns+"versionCode"])
lock = read("package-lock.json")
versions = [lock["version"], lock["packages"][""]["version"],
            read("src-tauri/tauri.conf.json")["version"],
            tomllib.loads(Path("src-tauri/Cargo.toml").read_text(encoding="utf8"))["package"]["version"],
            android.attrib[ns+"versionName"]]
versions.extend(p["version"] for p in tomllib.loads(Path("src-tauri/Cargo.lock").read_text(encoding="utf8"))["package"] if p["name"]=="capyswitch")
require(set(versions)=={version} and len(versions)==6, f"Version mismatch {versions}")
print("Windows + Android", version, "versionCode", code)

if "--local" in sys.argv:
    import zipfile
    def scan(data):
        lowered=data.lower().replace(b"\0",b"")
        require(not re.search(rb"users[/\\]+[^/\\]+[/\\]|begin (?:rsa |ec )?private key|capy_digest=[a-f0-9]{64}",lowered),"Private build path or signing data detected")
    target=Path("src-tauri/target/release")
    scan((target/"CapySwitch.exe").read_bytes())
    with zipfile.ZipFile(Path("release")/f"custom-{version}"/f"CapySwitch-Android-{version}.apk") as package:
        for name in package.namelist():
            require(not name.lower().endswith((".pem",".jks",".key",".dpapi",".env",".p12")), "Private file in APK")
            scan(package.read(name))

if "--publish" in sys.argv:
    repo = os.environ["GITHUB_REPOSITORY"]
    draft = os.environ["DRAFT"]
    require(repo=="xioahuihui-1024/CodexAuth" and draft.isdecimal(), "Invalid release")
    def api(endpoint, *args):
        return json.loads(subprocess.check_output(["gh","api",f"repos/{repo}/{endpoint}",*args]))
    path = "releases/"+draft
    release = api(path)
    tag = "capyswitch-v"+version
    require(release["draft"] and not release["prerelease"] and release["tag_name"]==tag,"Wrong draft")
    require(release["target_commitish"]==os.environ["GITHUB_SHA"]==api("commits/main")["sha"],"Main changed")
    previous = api("releases/latest")["tag_name"]
    require(re.fullmatch(r"capyswitch-v\d+\.\d+\.\d+",previous) and
            tuple(map(int,version.split(".")))>tuple(map(int,previous.removeprefix("capyswitch-v").split("."))),"Version must increase")
    exe = f"CapySwitch-Setup-{version}.exe"
    apk = f"CapySwitch-Android-{version}.apk"
    names = {exe,apk,"SHA256SUMS.txt"}
    require({a["name"] for a in release["assets"]}==names and len(release["assets"])==3,"Unexpected files")
    for a in release["assets"]:
        require(a["state"]=="uploaded" and 0<a["size"]<64*1024*1024,"Bad upload")
        data = subprocess.check_output(["gh","api",f"repos/{repo}/releases/assets/{a['id']}","-H","Accept: application/octet-stream"])
        require("sha256:"+hashlib.sha256(data).hexdigest()==a["digest"],"Digest mismatch")
        Path(a["name"]).write_bytes(data)
    # Verify the same signed filename and digest enforced by the Windows client.
    import base64
    sig = re.search(r"<!-- capyswitch-rsa:([A-Za-z0-9+/=]+) -->",release["body"])
    require(sig, "Missing installer signature")
    Path("installer.sig").write_bytes(base64.b64decode(sig[1],validate=True))
    Path("public.der").write_bytes(base64.b64decode(Path("src-tauri/src/update-public.txt").read_text().strip(),validate=True))
    subprocess.run(["openssl","dgst","-sha256","-keyform","DER","-verify","public.der","-signature","installer.sig"],
                   input=(exe+" "+hashlib.sha256(Path(exe).read_bytes()).hexdigest()).encode(),check=True)
    expected=[hashlib.sha256(Path(n).read_bytes()).hexdigest()+"  "+n for n in (exe,apk)]
    require(Path("SHA256SUMS.txt").read_text().splitlines()==expected,"Checksum mismatch")
    tools=Path(os.environ["ANDROID_HOME"])/"build-tools"
    bt=sorted(p for p in tools.iterdir() if (p/"apksigner").exists())[-1]
    cert=subprocess.check_output([bt/"apksigner","verify","--print-certs",apk],text=True)
    require("certificate SHA-256 digest: c945486f820e35dfce4d172fc655e5beda60461ddc79ee618ccf782ad3f1f6d5" in cert,"Wrong signer")
    package=subprocess.check_output([bt/"aapt","dump","badging",apk],text=True).splitlines()[0]
    require(f"package: name='app.capyswitch.pocket' versionCode='{code}' versionName='{version}'" in package,"Wrong APK")
    require({a["name"]:a["digest"] for a in api(path)["assets"]}=={a["name"]:a["digest"] for a in release["assets"]} and api("commits/main")["sha"]==os.environ["GITHUB_SHA"], "Draft changed")
    print(api(path,"--method","PATCH","-F","draft=false","-f","make_latest=true")["html_url"])
