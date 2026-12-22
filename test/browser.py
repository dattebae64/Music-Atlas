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
sounds = {"a.wav":audio(50,330), "b.wav":audio(1.4,440), "c.wav":audio(30,550)}
img=io.BytesIO()
Image.new("RGB",(80,80),"#24756b").save(img,format="WEBP")
data = {"entries":[dict(sound="Город/"+p, name=t, band="Ensemble", art="covers/"+str(i)+".webp" if i!=1 else None)
                   for i,(p,t) in enumerate([("a.wav","На площади"),("b.wav","Часы"),("Ночь/c.wav","Полночь"),
                                             ("absent.wav","Ошибка пути")]+[("x"+str(i)+".wav","Этюд "+str(i)) for i in range(21334)])]}
native={"version":1,"base":"..","tracks":[
    {"path":r["sound"],"folder":r["sound"].rsplit("/",1)[0],"title":r["name"],
     "artist":r["band"],"album":"Вечерние истории","category":"Город",
     "cover":"MusicAtlas/"+r["art"] if r["art"] else None}
    for r in data["entries"]]}
def handler(route):
    path = route.request.url.split("?")[0][len(URL):]
    if path == "/_RPG_Sorted/MusicAtlas/catalog.json":
        return route.fulfill(json=native)
    if path == "/_RPG_Sorted/other.json":
        return route.fulfill(json=data)
    if path.startswith("/_RPG_Sorted/"):
        name = path.split("/")[-1]
        if name.endswith(".webp"): return route.fulfill(body=img.getvalue(),content_type="image/webp")
        if name in sounds:
            body=sounds[name]
            headers={"Accept-Ranges":"bytes","Cache-Control":"no-store"}
            span=re.fullmatch(r"bytes=(\d+)-(\d*)",route.request.headers.get("range",""))
            if span:
                start=int(span[1])
                stop=min(int(span[2] or len(body)-1),len(body)-1)
                headers["Content-Range"]=f"bytes {start}-{stop}/{len(body)}"
                return route.fulfill(status=206,body=body[start:stop+1],headers=headers,content_type="audio/wav")
            return route.fulfill(body=body,headers=headers,content_type="audio/wav")
        return route.fulfill(status=404)
    if re.fullmatch(r"/(scripts/[a-z]+\.mjs|styles/player\.css|test/harness\.html)",path):
        return route.fulfill(path=ROOT/path[1:])
    route.abort()

def player_open(p,locked=False):
    p.goto(URL+"/test/harness.html?p"+("#locked" if locked else ""))
    p.wait_for_function("window.ready")
    assert not p.locator(".music-atlas-launch, .ma-panel").count()

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path="/usr/bin/chromium", args=["--autoplay-policy=document-user-activation-required","--disable-background-timer-throttling","--disable-renderer-backgrounding","--disable-backgrounding-occluded-windows"])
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
    gm.bring_to_front()
    gm.goto(URL+"/test/harness.html?gm")
    gm.wait_for_function("window.ready")
    assert not any("catalog" in url for url in logs+player)
    gm.locator(".music-atlas-launch").click()
    gm.wait_for_selector(".ma-row")
    assert gm.locator(".ma-row").count()==40
    click("Город")
    assert "21337" in re.sub(r"\s","",gm.locator(".ma-scope select").inner_text())
    assert gm.locator(".ma-scope select").input_value()=="direct"
    gm.locator(".ma-scope select").select_option("all")
    gm.locator(".ma-row img").first.evaluate("img=>img.decode()")
    assert gm.locator(".ma-row img").first.get_attribute("src").startswith("/_RPG_Sorted/MusicAtlas/covers/")
    assert row(1).locator("img").count()==0
    assert not gm.locator(".ma-config").is_visible()
    click("Предпрослушать только ГМу",row(0))
    gm.wait_for_function("app.preview.audio?.currentTime>0")
    def slide(selector,value):
        gm.locator(selector).evaluate("""(s,value)=>{
            if(s.disabled) throw Error("Slider disabled");
            s.value=value;
            for (const type of ["input","change"]) s.dispatchEvent(new Event(type,{bubbles:true}));
        }""",value)
    gm.wait_for_function("!document.querySelector('.ma-preview-seek').disabled")
    gm.locator(".ma-private").click(position={"x":35,"y":10})
    assert gm.evaluate("app.preview.audio.volume>0.05 && app.preview.audio.volume<0.3")
    slide(".ma-private",0.11)
    slide(".ma-preview-seek",15)
    assert gm.evaluate("app.preview.audio.volume===0.11 && app.preview.audio.currentTime>=15")
    assert not any(".wav" in s for s in player)
    click("В конец очереди",row(2))
    click("В конец очереди",row(1))
    queued=gm.locator(".ma-queued")
    queued.nth(1).drag_to(queued.first)
    assert queued.first.locator("strong").inner_text()=="Часы"
    click("Ниже",queued.first)
    assert queued.first.locator("strong").inner_text()=="Полночь"
    click("Сделать следующим",queued.nth(1))
    assert gm.locator(".ma-queued strong").first.inner_text()=="Часы"
    click("Включить игрокам",row(0))
    gm.wait_for_function("app.air.active && !app.busy")
    p.wait_for_function("window.blocked || window.live?.currentTime>0")
    print("Autoplay blocked",p.evaluate("!!window.blocked"))
    p.locator("#gesture").click()
    gm.bring_to_front()
    p.wait_for_function("window.live?.currentTime>0")
    assert gm.evaluate("app.preview.audio===null")
    gm.evaluate("window.volumeDelay=110")
    gm.locator(".ma-volume").click(position={"x":35,"y":10})
    p.wait_for_function("live.volume>0.05 && live.volume<0.3")
    slide(".ma-volume",0.32)
    slide(".ma-volume",0.17)
    p.wait_for_function("live.volume===0.17")
    assert gm.evaluate("app.air.doc.el.volume===0.17 && document.querySelector('.ma-volume').value==='0.17'")
    click("Предпрослушать только ГМу",row(2))
    gm.wait_for_function("app.preview.audio?.currentTime>0")
    slide(".ma-private",0)
    assert gm.evaluate("app.preview.audio.volume===0 && app.air.doc.el.volume===0.17")
    assert p.evaluate("live.src.endsWith('a.wav') && live.volume===0.17")
    slide(".ma-volume",0)
    p.wait_for_function("live.volume===0")
    slide(".ma-volume",1)
    p.wait_for_function("live.volume===1")
    assert not any("c.wav" in url for url in player)
    gm.locator(".ma-air-seek").click(position={"x":150,"y":10})
    p.wait_for_function("live.currentTime>20 && !live.paused")
    gm.wait_for_function("!app.busy && app.air.elapsed>20")
    slide(".ma-air-seek",12.5)
    p.wait_for_function("live.currentTime>=12.5 && !live.paused")
    gm.wait_for_function("!app.busy && app.air.elapsed>=12.5")
    diff=abs(gm.evaluate("app.air.elapsed")-p.evaluate("live.currentTime"))
    print("Playing seek difference",round(diff,3),"sec")
    assert diff<0.5
    assert gm.evaluate("app.preview.audio.currentTime<10")
    click("Остановить предпрослушивание")
    click("Пауза")
    p.wait_for_function("live.paused")
    slide(".ma-air-seek",27)
    gm.wait_for_function("!app.busy && app.air.elapsed===27")
    assert p.evaluate("live.paused")
    click("Продолжить")
    p.wait_for_function("!live.paused && live.currentTime>=27")
    p.goto("about:blank")
    player_open(p,locked=True)
    p.wait_for_function("window.blocked && live.paused")
    p.locator("#gesture").click()
    gm.bring_to_front()
    p.wait_for_function("window.live?.currentTime>=27")
    click("Включить игрокам",row(3))
    gm.wait_for_function("errors.length===1 && !app.busy")
    assert gm.evaluate("app.q.current.title")=="На площади"
    gm.locator("#music-atlas").screenshot(path=str(ROOT/"test/ui.png"))
    click("Очередь")
    assert not gm.locator(".ma-queue").is_visible()
    click("Очередь")
    gm.evaluate("app.setPosition({width:760,height:470})")
    gm.wait_for_function("document.querySelector('.ma-folders').hidden")
    assert not gm.locator(".ma-queue").is_visible()
    visible=gm.evaluate("document.querySelector('.ma-results').clientHeight/document.querySelector('.ma-row').offsetHeight")
    print("Visible rows",visible)
    assert visible>=5
    gm.locator("#music-atlas").screenshot(path=str(ROOT/"test/small.png"))
    click("Очередь")
    assert gm.locator(".ma-queue").is_visible()
    click("Скрыть очередь")
    assert not gm.locator(".ma-queue").is_visible()
    click("Папки")
    assert gm.locator(".ma-folders").is_visible()
    click("Папки")
    assert not gm.locator(".ma-folders").is_visible()
    click("Компактный режим")
    assert not gm.locator(".ma-work").is_visible()
    assert gm.locator(".ma-transport").is_visible()
    gm.locator("#music-atlas").screenshot(path=str(ROOT/"test/compact.png"))
    click("Развернуть плеер")
    assert gm.locator(".ma-work").is_visible()
    click("Следующий")
    p.wait_for_function("live.src.endsWith('b.wav') && !live.paused")
    gm.evaluate("app.close()")
    p.wait_for_function("live.src.endsWith('c.wav') && !live.paused")
    gm.locator(".music-atlas-launch").click()
    gm.wait_for_function("app.q.current.title==='Полночь' && !app.busy")
    assert gm.evaluate("game.playlists.length===1 && game.playlists[0].sounds.length===1")
    click("Предыдущий")
    p.wait_for_function("live.src.endsWith('b.wav')")
    gm.wait_for_function("!app.busy")
    click("Стоп",gm.locator(".ma-deck"))
    p.wait_for_function("live.paused")
    gm.wait_for_function("game.playlists[0].sounds.length===0")
    gm.wait_for_function("!app.busy")
    click("Настройки библиотеки")
    gm.locator(".ma-index").fill("missing.json")
    click("Прочитать каталог")
    gm.wait_for_function("document.querySelector('.ma-status').textContent.includes('404')")
    assert gm.evaluate("app.catalog.tree.all.length===21338")
    gm.locator(".ma-index").fill("other.json")
    click("Прочитать каталог")
    for label,key in [("Аудио *","sound"),("Название","name"),("Исполнитель","band"),("WebP","art")]:
        gm.locator(".ma-mapping").get_by_label(label).select_option(key)
    click("Применить")
    for path in ["other.json","MusicAtlas/catalog.json"]:
        click("Настройки библиотеки")
        gm.locator(".ma-index").fill(path)
        click("Прочитать каталог")
        gm.locator(".ma-config").wait_for(state="hidden")
        assert row(0).locator("strong").inner_text()=="На площади"
    assert gm.evaluate("app.config.manual===false && app.catalog.tree.all.length===21338")
    gm.reload()
    gm.wait_for_function("window.ready")
    before=len([url for url in logs if url.endswith("catalog.json")])
    gm.locator(".music-atlas-launch").click()
    gm.wait_for_selector(".ma-row")
    assert len([url for url in logs if url.endswith("catalog.json")])==before+1
    assert gm.evaluate("app.air.volume===1 && app.preview.volume===0")
    assert not gm.locator(".ma-config").is_visible()
    assert not any(re.search("catalog|webp|player.mjs|air.mjs|queue.mjs|absent",url) for url in player)
    assert not errors,errors
    print("PASS",len(logs),"GM requests,",len(player),"player requests, no catalog, covers or private preview")
    browser.close()
