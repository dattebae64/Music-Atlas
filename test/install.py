"""Test manifest and ZIP retrieval via a local HTTP release fixture."""
import json, tempfile, threading, sys
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import urlopen
from zipfile import ZipFile
from io import BytesIO

ROOT=Path(__file__).resolve().parents[1]
DIST=Path(sys.argv[1]) if len(sys.argv)>1 else ROOT/"dist"
sys.path.insert(0,str(ROOT/"tools"))
from release import BASE, FILES, check

files={}
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path not in files: return self.send_error(404)
        self.send_response(200)
        self.end_headers()
        self.wfile.write(files[self.path])

def fixture(version):
    m=json.loads((ROOT/"module.json").read_bytes())
    m["version"]=version
    m["download"]=BASE+"download/v"+version+"/music-atlas.zip"
    raw = json.dumps(m).encode()
    archive=BytesIO()
    with ZipFile(archive,"w") as z:
        for f in FILES: z.writestr(f, raw if f=="module.json" else (ROOT/f).read_bytes())
    files["/latest/download/module.json"]=raw
    files["/download/v"+version+"/music-atlas.zip"]=archive.getvalue()

def fetch(url):
    assert url.startswith(BASE)
    with urlopen("http://127.0.0.1:"+str(server.server_port)+"/"+url[len(BASE):]) as r:
        return r.read()

with ThreadingHTTPServer(("127.0.0.1",0),Handler) as server, tempfile.TemporaryDirectory(dir=ROOT) as data:
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        lib=Path(data)/"Library"
        lib.mkdir()
        (lib/"untouched").write_text("test")
        fixture("0.0.1")
        for version in ["0.0.1",json.loads((ROOT/"module.json").read_bytes())["version"]]:
            m=check(fetch)
            assert m["version"]==version
            target=Path(data)/"modules"/m["id"]
            with ZipFile(BytesIO(fetch(m["download"]))) as z: z.extractall(target)
            assert json.loads((target/"module.json").read_bytes())==m
            assert (lib/"untouched").read_text()=="test"
            files["/latest/download/module.json"]=(DIST/"module.json").read_bytes()
            files["/"+json.loads(files["/latest/download/module.json"])["download"][len(BASE):]]=(DIST/"music-atlas.zip").read_bytes()
        print("PASS local HTTP install and update fixture")
    finally: server.shutdown()
