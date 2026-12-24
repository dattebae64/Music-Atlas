"""Build from a single Git revision. No network or publication during build."""
from pathlib import Path
from io import BytesIO
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import argparse, json, re, subprocess, urllib.request, urllib.parse

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://github.com/dattebae64/Music-Atlas/releases/"
MANIFEST = BASE+"latest/download/module.json"
FILES = ["module.json","scripts/main.mjs","scripts/catalog.mjs","scripts/queue.mjs",
         "scripts/player.mjs","scripts/mixer.mjs","scripts/air.mjs","scripts/library.mjs","scripts/editor.mjs","scripts/ui.mjs","scripts/navigation.mjs","styles/player.css"]

def validate(raw, blob):
    m=json.loads(raw)
    if m["id"]!="music-atlas" or m["manifest"]!=MANIFEST or not re.fullmatch(r"\d+\.\d+\.\d+",m["version"]):
        raise ValueError("Invalid manifest identity, version or URL")
    if m["download"] != BASE+"download/v"+m["version"]+"/music-atlas.zip":
        raise ValueError("ZIP must be pinned to the same version")
    with ZipFile(BytesIO(blob)) as z:
        if sorted(z.namelist()) != sorted(FILES) or z.testzip() or z.read("module.json")!=raw:
            raise ValueError("Unexpected release content")
        for path in m["esmodules"] + m["styles"]:
            if path not in z.namelist(): raise ValueError("Missing entrypoint")
    return m

def git(*args):
    return subprocess.check_output(["git",*args],cwd=ROOT)

def build(rev, output):
    commit = git("rev-parse","--verify","--end-of-options",rev+"^{commit}").decode().strip()
    files={p:git("show",commit+":"+p) for p in FILES}
    buf=BytesIO()
    with ZipFile(buf,"w") as archive:
        for path,body in files.items():
            entry = ZipInfo(path)
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry,body,compress_type=ZIP_DEFLATED)
    m=validate(files["module.json"],buf.getvalue())
    if rev != "HEAD" and rev != "v"+m["version"]: raise ValueError("Wrong release tag")
    if rev != "HEAD" and not git("tag","--points-at",commit,"--list",rev).strip():
        raise ValueError("Tag missing")
    output.mkdir(parents=True,exist_ok=True)
    (output/"module.json").write_bytes(files["module.json"])
    (output/"music-atlas.zip").write_bytes(buf.getvalue())
    print("Built",m["version"],"from",commit)

def check(fetch):
    raw=fetch(MANIFEST)
    link=json.loads(raw)["download"]
    if not link.startswith(BASE+"download/"): raise ValueError("Untrusted URL")
    blob=fetch(link)
    return validate(raw,blob)

def anonymous(url):
    with urllib.request.urlopen(url,timeout=25) as r:
        if urllib.parse.urlsplit(r.url).scheme!="https": raise ValueError("HTTPS required")
        return r.read(5_000_000)

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("revision",help="vX.Y.Z, HEAD for local preview, or verify for public links")
    parser.add_argument("--out",type=Path,default=ROOT/"dist")
    args=parser.parse_args()
    if args.revision=="verify": print("Verified",check(anonymous)["version"])
    else: build(args.revision,args.out)
