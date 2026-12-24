"""One-time migration of the published 0.1–0.4 releases. No media or secrets."""
import json, os, re, subprocess, tempfile, urllib.request, zipfile
from pathlib import Path
from io import BytesIO

SOURCE = "dattebae64/Music-Atlas-Updates"
DEST = "dattebae64/Music-Atlas"
OLD = f"https://github.com/{SOURCE}/releases/"
NEW = f"https://github.com/{DEST}/releases/"
VERSIONS = ("0.1.0", "0.2.0", "0.3.0", "0.4.0")
def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent":"music-atlas-release-migration"}), timeout=30) as r:
        return r.read(5_000_001)
def gh(*args, check=True):
    return subprocess.run(["gh", *args], check=check, capture_output=True, text=True)
def git(*args):
    return subprocess.check_output(["git",*args])
assert os.environ["GITHUB_REPOSITORY"] == DEST
with tempfile.TemporaryDirectory() as td:
    for version in VERSIONS:
        tag = "v"+version
        meta = json.loads(get(f"https://api.github.com/repos/{SOURCE}/releases/tags/{tag}"))
        assert meta["tag_name"] == tag and not meta["draft"]
        assert {a["name"] for a in meta["assets"]} == {"module.json","music-atlas.zip"}
        raw = get(OLD+"download/"+tag+"/module.json")
        data = get(OLD+"download/"+tag+"/music-atlas.zip")
        m = json.loads(raw)
        assert m["id"]=="music-atlas" and m["version"]==version
        assert m["manifest"]==OLD+"latest/download/module.json"
        assert m["download"]==OLD+"download/"+tag+"/music-atlas.zip"
        m["manifest"]=NEW+"latest/download/module.json"
        m["download"]=NEW+"download/"+tag+"/music-atlas.zip"
        out = Path(td)/tag
        out.mkdir()
        target = (json.dumps(m,ensure_ascii=False,indent=2)+"\n").encode()
        (out/"module.json").write_bytes(target)
        with zipfile.ZipFile(BytesIO(data)) as original, zipfile.ZipFile(out/"music-atlas.zip","w",compression=zipfile.ZIP_DEFLATED) as z:
            names=original.namelist()
            assert original.testzip() is None and len(set(names))==len(names)
            assert original.read("module.json")==raw
            assert git("show",tag+":module.json")==raw
            assert all(p=="module.json" or p=="styles/player.css" or re.fullmatch(r"scripts/[a-z]+\.mjs",p) for p in names),names
            for p in names:
                b=original.read(p)
                assert b==git("show",tag+":"+p),p
                z.writestr(p,target if p=="module.json" else b)
        notes = (meta.get("body") or "").replace(OLD,NEW)+"\n\nArchived release migrated from the former release-only repository. Only manifest URLs were changed."
        (out/"notes.md").write_text(notes,encoding="utf-8")
        args=["release","view",tag,"-R",DEST]
        if gh(*args,check=False).returncode:
            gh("release","create",tag,str(out/"module.json"),str(out/"music-atlas.zip"),"-R",DEST,"--verify-tag","--title",meta["name"],"--notes-file",str(out/"notes.md"),"--latest=false")
        verify=out/"verify";verify.mkdir()
        gh("release","download",tag,"-R",DEST,"-D",str(verify))
        for p in ("module.json","music-atlas.zip"):
            assert (verify/p).read_bytes()==(out/p).read_bytes(),p
        print("Verified",tag,flush=True)
