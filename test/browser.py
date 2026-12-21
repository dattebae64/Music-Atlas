"""Two Chromium tabs with native audio and a deliberately small Foundry mock."""
import io, json, math, struct, wave, re
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
URL = "http://localhost:31987"
def audio(seconds, hz):
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setparams((1, 2, 22050, 0, "NONE", "NONE"))
        w.writeframes(b"".join(struct.pack("<h", int(1200*math.sin(2*math.pi*i*hz/22050)))
                               for i in range(int(seconds*22050))))
    return out.getvalue()
sounds = {"a.wav":audio(8,330), "b.wav":audio(1.4,440), "c.wav":audio(8,550)}
img=io.BytesIO()
Image.new("RGB",(80,80),"#24756b").save(img,format="WEBP")
data = {"entries":[dict(sound="Город/"+p, name=t, band="Ensemble", art="covers/"+str(i)+".webp" if i!=1 else None)
                   for i,(p,t) in enumerate([("a.wav","На площади"),("b.wav","Часы"),("Ночь/c.wav","Полночь"),
                                             ("absent.wav","Ошибка пути")]+[("x"+str(i)+".wav","Этюд "+str(i)) for i in range(21334)])]}
def handler(route):
    path = route.request.url.split("?")[0][len(URL):]
    if path == "/_RPG_Sorted/MusicAtlas/catalog.json":
        return route.fulfill(json=data)
    if path.startswith("/_RPG_Sorted/"):
        name = path.split("/")[-1]
        if name.endswith(".webp"): return route.fulfill(body=img.getvalue(),content_type="image/webp")
        if name in sounds: return route.fulfill(body=sounds[name],content_type="audio/wav")
        return route.fulfill(status=404)
    if re.fullmatch(r"/(scripts/[a-z]+\.mjs|styles/player\.css|test/harness\.html)",path):
        return route.fulfill(path=ROOT/path[1:])
    route.abort()

def player_open(p):
    p.goto(URL+"/test/harness.html?p")
    p.wait_for_function("window.ready")
    assert not p.locator(".music-atlas-launch, .ma-panel").count()

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path="/usr/bin/chromium", args=["--autoplay-policy=user-gesture-required"])
    context=browser.new_context(viewport={"width":1100,"height":760})
    context.route("**/*",handler)
    gm,p=context.new_page(),context.new_page()
    logs,player,errors=[],[],[]
    for tab,log in [(gm,logs),(p,player)]:
        tab.on("pageerror",lambda e: errors.append(str(e)))
        tab.on("request",lambda r,log=log:log.append(r.url))
        tab.set_default_timeout(5000)
    def click(name,root=gm): root.get_by_role("button",name=name,exact=True).first.click()
    def row(i): return gm.locator(".ma-row").nth(i)
    player_open(p)
    gm.goto(URL+"/test/harness.html?gm")
    gm.wait_for_function("window.ready")
    assert not any("catalog" in url for url in logs+player)
    gm.locator(".music-atlas-launch").click()
    for field,key in [("Аудио *","sound"),("Название","name"),("Исполнитель","band"),("WebP","art")]:
        gm.get_by_label(field,exact=False).first.select_option(key)
    click("Применить")
    gm.wait_for_selector(".ma-row")
    assert gm.locator(".ma-row").count()==40
    click("Город")
    assert "21337" in gm.locator(".ma-scope select").inner_text()
    assert gm.locator(".ma-scope select").input_value()=="direct"
    gm.locator(".ma-scope select").select_option("all")
    click("Предпрослушать только ГМу",row(0))
    gm.wait_for_function("app.preview.audio?.currentTime>0")
    assert not any(".wav" in s for s in player)
    click("В конец очереди",row(2))
    click("В конец очереди",row(1))
    click("Сделать следующим",gm.locator(".ma-queued").nth(1))
    assert gm.locator(".ma-queued strong").first.inner_text()=="Часы"
    click("Включить игрокам",row(0))
    gm.wait_for_function("app.air.active && !app.busy")
    p.wait_for_function("window.blocked || window.live?.currentTime>0")
    print("Autoplay blocked",p.evaluate("!!window.blocked"))
    p.locator("#gesture").click()
    p.wait_for_function("window.live?.currentTime>0")
    assert gm.evaluate("app.preview.audio===null")
    click("Пауза")
    p.wait_for_function("live.paused")
    click("Продолжить")
    p.wait_for_function("!live.paused")
    player_open(p)
    p.locator("#gesture").click()
    p.wait_for_function("window.live?.currentTime>0")
    click("Включить игрокам",row(3))
    gm.wait_for_function("errors.length===1 && !app.busy")
    assert gm.evaluate("app.q.current.title")=="На площади"
    gm.screenshot(path=str(ROOT/"test/ui.png"))
    click("Следующий")
    p.wait_for_function("live.src.endsWith('b.wav') && !live.paused")
    gm.evaluate("app.close()")
    p.wait_for_function("live.src.endsWith('c.wav') && !live.paused")
    gm.locator(".music-atlas-launch").click()
    gm.wait_for_function("app.q.current.title==='Полночь' && !app.busy")
    assert gm.evaluate("game.playlists.length===1 && game.playlists[0].sounds.length===1")
    click("Предыдущий")
    p.wait_for_function("live.src.endsWith('b.wav')")
    click("Стоп")
    p.wait_for_function("live.paused")
    gm.wait_for_function("game.playlists[0].sounds.length===0")
    assert not any(re.search("catalog|webp|player.mjs|air.mjs|queue.mjs|absent",url) for url in player)
    assert not errors,errors
    print("PASS",len(logs),"GM requests,",len(player),"player requests, no catalog, covers or private preview")
    browser.close()
