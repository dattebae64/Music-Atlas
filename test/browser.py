"""Two Chromium tabs with native audio and a deliberately small Foundry mock."""
import io, json, math, os, struct, wave, re
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
URL = "http://localhost:31987"
# Keep the normal run just large enough to scroll past the virtual list buffer.
STRESS = os.environ.get("MUSIC_ATLAS_STRESS") == "1"
SIZE = 21338 if STRESS else 32
ROOTS = range(1,31) if STRESS else [19,20,21]
print("Testing with", SIZE, "synthetic catalog entries")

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
                                             ("absent.wav","Ошибка пути")]+[("x"+str(i)+".wav","Этюд "+str(i)) for i in range(SIZE-4)])]}
native={"version":1,"base":"..","tracks":[
    {"path":r["sound"],"folder":r["sound"].rsplit("/",1)[0],"title":r["name"],
     "artist":r["band"],"album":"Вечерние истории","category":"Город",
     "cover":"MusicAtlas/"+r["art"] if r["art"] else None}
    for r in data["entries"]]}
sections={"version":1,"tracks":[]}
for n in ROOTS:
    root="20 Norse" if n==20 else f"{n:02d} Section"
    for j in range(1,21) if n==20 else [0]:
        branch={3:"03 Tavern",4:"04 Rest/Deep"}.get(j,f"{j:02d} Theme")
        folder=f"{root}/{branch}" if j else root
        for sound in ("abc" if j==3 else "a"):
            sections["tracks"].append(dict(folder=folder,title=branch+" "+sound,path=f"{folder}/{sound}.wav"))
def handler(route):
    path = route.request.url.split("?")[0][len(URL):]
    if path == "/RPG_Music/MusicAtlas/catalog.json":
        return route.fulfill(json=native)
    if path == "/RPG_Music/sections.json":
        return route.fulfill(json=sections)
    if path == "/RPG_Music/other.json":
        return route.fulfill(json=data)
    if path.startswith(("/RPG_Music/","/My%20Music/")):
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
        tab.set_default_timeout(15000)
    def click(name,root=gm): root.get_by_role("button",name=name,exact=True).first.click()
    def row(i): return gm.locator(".ma-row").nth(i)
    player_open(p)
    gm.bring_to_front()
    gm.goto(URL+"/test/harness.html?gm")
    gm.wait_for_function("window.ready")
    assert not any("catalog" in url for url in logs+player)
    assert gm.locator(".music-atlas-launch").count()==1
    assert gm.locator(".directory-header .header-actions button.icon[aria-label='Music Atlas'] svg").count()==1
    gm.locator(".music-atlas-launch").click()
    gm.wait_for_selector(".ma-row")
    dj=gm.get_by_role("button",name="DJ",exact=True)
    outputs=gm.locator(".ma-outputs")
    assert dj.get_attribute("aria-expanded")=="false" and outputs.is_hidden()
    assert gm.evaluate("app.mixer.target==='music'")
    assert 4 <= gm.locator(".ma-row").count() <= 40
    click("Все треки")
    row(0).locator(".ma-listen").focus()
    for _ in range(25): gm.keyboard.press("ArrowDown")
    assert gm.evaluate("document.activeElement.closest('.ma-row').track.title==='Этюд 21'")
    assert not gm.evaluate("app.air.active || app.preview.audio")
    view=gm.locator(".ma-results")
    view.evaluate("v=>v.scrollTop=v.scrollHeight")
    last_title=data["entries"][-1]["name"]
    gm.wait_for_function("name=>document.querySelector('.ma-virtual').textContent.includes(name)",arg=last_title)
    assert gm.locator(".ma-row").count()<40
    last=view.evaluate("v=>v.scrollTop")
    click("В избранное",gm.locator(".ma-row").last)
    click("Избранное")
    assert gm.locator(".ma-row").count()==1
    click("Назад",gm.locator(".ma-history"))
    assert view.evaluate("v=>v.scrollTop")==last
    click("Вперёд")
    assert row(0).locator("strong").inner_text()==last_title
    click("Обзор",gm.locator(".ma-tree"))
    click("Закрепить Город")
    click("Город",gm.locator(".ma-tree"))
    click("Добавить папку в избранное")
    click("Избранное")
    assert gm.evaluate("app.nav.tracks.length") == SIZE
    click("Город",gm.locator(".ma-grid"))
    assert gm.evaluate("app.recursive")
    click("Ночь",gm.locator(".ma-branch-list"))
    click("Добавить папку в избранное")
    click("Избранное")
    assert gm.evaluate("app.nav.tracks.length") == SIZE
    click("Убрать папку из избранного",gm.locator(".ma-card").first)
    assert gm.evaluate("app.nav.tracks.length===2 && app.nav.stars.size===1")
    click("Ночь",gm.locator(".ma-grid"))
    click("Убрать папку из избранного")
    assert gm.locator(".ma-row").count()==1
    search=gm.locator(".ma-search")
    search.fill("На площади")
    assert row(0).locator("strong").inner_text()=="На площади"
    click("Искать в текущей папке")
    assert not gm.locator(".ma-row").count()
    click("Очистить поиск")
    click("Город",gm.locator(".ma-crumbs"))
    search.fill("ночь")
    click("Ночь",gm.locator(".ma-branch-list"))
    click("Назад",gm.locator(".ma-history"))
    assert search.input_value()=="ночь"
    click("Очистить поиск")
    assert gm.evaluate("app.air.active===false && !app.preview.audio")
    assert str(SIZE-1) in re.sub(r"\s","",gm.locator(".ma-scope select").inner_text())
    assert gm.locator(".ma-scope select").input_value()=="direct"
    gm.locator(".ma-scope select").select_option("all")
    gm.locator(".ma-row img").first.evaluate("img=>img.decode()")
    assert gm.locator(".ma-row img").first.get_attribute("src").startswith("/RPG_Music/MusicAtlas/covers/")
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
    assert gm.evaluate("app.preview.audio.volume>0.05 && app.preview.audio.volume<0.4")
    slide(".ma-private",0.11)
    slide(".ma-preview-seek",15)
    assert gm.evaluate("app.preview.audio.volume===0.11 && app.preview.audio.currentTime>=15")
    assert not any(".wav" in s for s in player)
    click("Воспроизвести следующим",row(2))
    click("В конец очереди",row(1))
    click("Очередь")
    queued=gm.locator(".ma-queued")
    queued.nth(1).drag_to(queued.first)
    assert queued.first.locator("strong").inner_text()=="Часы"
    click("Ниже",queued.first)
    assert queued.first.locator("strong").inner_text()=="Полночь"
    click("Сделать следующим",queued.nth(1))
    assert gm.locator(".ma-queued strong").first.inner_text()=="Часы"
    click("Скрыть очередь")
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
    p.wait_for_function("live.volume>0.05 && live.volume<0.4")
    slide(".ma-volume",0.32)
    slide(".ma-volume",0.17)
    p.wait_for_function("live.volume===0.17")
    assert gm.evaluate("app.air.doc.el.volume===0.17 && document.querySelector('.ma-volume').value==='0.17'")
    click("Выключить звук эфира")
    p.wait_for_function("live.volume===0")
    click("Включить звук эфира")
    p.wait_for_function("live.volume===0.17")
    gm.evaluate("""window.peak = () => {
      const meter=app.air.doc.sound.meter, samples=new Float32Array(meter.fftSize);
      meter.getFloatTimeDomainData(samples);
      return Math.max(...samples);
    }""")
    gm.wait_for_function("peak()>0.001")
    gm.evaluate("window.beforePreview=peak()")
    click("Предпрослушать только ГМу",row(2))
    gm.wait_for_function("app.preview.audio?.currentTime>0")
    gm.wait_for_function("app.air.doc.sound.effects[0]?.gain.value<0.17")
    gm.wait_for_function("peak()<beforePreview*0.18 && peak()>beforePreview*0.12")
    click("Управление")
    gm.locator(".ma-duck").select_option("0")
    gm.wait_for_function("peak()<beforePreview*0.001")
    assert p.evaluate("!live.paused && live.volume===0.17")
    gm.locator(".ma-duck").select_option("1")
    gm.wait_for_function("peak()>beforePreview*0.95")
    gm.locator(".ma-duck").select_option("0.15")
    click("Закрыть")
    click("Перейти к 50%")
    gm.wait_for_function("app.preview.audio.currentTime>=15")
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
    assert gm.evaluate("app.preview.audio.currentTime>=15")
    dj.click()
    assert outputs.is_visible() and dj.get_attribute("aria-expanded")=="true"
    for width in [550,640,690,700,760,860,1080]:
        gm.evaluate("w=>app.setPosition({width:w,height:500})",width)
        gm.wait_for_function("w=>document.querySelector('.ma-folders').hidden===(w<700)",arg=width)
        assert gm.evaluate("""() => ['.ma-toolbar','.ma-outputs','.ma-preview','.ma-deck','.ma-right','.ma-level','.ma-scope','.ma-row'].every(sel=>{
            const el=document.querySelector(sel);
            return el.scrollWidth<=el.clientWidth+1;
        })"""),width
        assert gm.evaluate("""() => {
            const center=s=>{const r=document.querySelector(s).getBoundingClientRect();return r.x+r.width/2;};
            return ['.ma-preview-seek','.ma-air-seek','.ma-transport .ma-primary','.ma-samples']
              .every(s=>Math.abs(center(s)-center('.ma-panel'))<1);
        }"""),width
    click("Выбрать канал · Интерфейс")
    gm.keyboard.press("Escape")
    assert outputs.is_hidden() and gm.evaluate("app.mixer.target==='music' && !!app.preview.audio")
    gm.evaluate("app.setPosition({width:1080,height:705})")
    click("Остановить предпрослушивание")
    gm.wait_for_function("!app.air.doc.sound.effects.length")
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
    assert not gm.locator(".ma-queue").is_visible()
    gm.evaluate("app.setPosition({width:760,height:470})")
    gm.wait_for_function("!document.querySelector('.ma-folders').hidden")
    assert not gm.locator(".ma-queue").is_visible()
    visible=gm.evaluate("""() => {
      const v=document.querySelector('.ma-results').getBoundingClientRect();
      return [...document.querySelectorAll('.ma-row')].filter(row=>{
        const r=row.getBoundingClientRect();return r.top>=v.top && r.bottom<=v.bottom;
      }).length;
    }""")
    print("Visible rows",visible)
    assert visible>=5
    gm.locator("#music-atlas").screenshot(path=str(ROOT/"test/small.png"))
    click("Очередь")
    assert gm.locator(".ma-queue").is_visible()
    click("Скрыть очередь")
    assert not gm.locator(".ma-queue").is_visible()
    gm.evaluate("app.setPosition({width:600,height:470})")
    click("Разделы")
    assert gm.locator(".ma-folders").is_visible()
    click("Разделы")
    assert not gm.locator(".ma-folders").is_visible()
    gm.evaluate("app.setPosition({width:760,height:470})")
    dj.click()
    click("Выбрать канал · Окружение")
    click("Компактный режим")
    assert dj.is_hidden() and gm.evaluate("app.mixer.target==='music'")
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
    click("Управление")
    gm.locator(".ma-index").fill("missing.json")
    click("Прочитать каталог")
    gm.wait_for_function("document.querySelector('.ma-status').textContent.includes('404')")
    assert gm.evaluate("app.catalog.tree.all.length")==SIZE
    gm.locator(".ma-index").fill("other.json")
    click("Прочитать каталог")
    for label,key in [("Аудио *","sound"),("Название","name"),("Исполнитель","band"),("WebP","art")]:
        gm.locator(".ma-mapping").get_by_label(label).select_option(key)
    click("Применить")
    for path in ["other.json","MusicAtlas/catalog.json"]:
        click("Управление")
        gm.locator(".ma-index").fill(path)
        click("Прочитать каталог")
        gm.locator(".ma-config").wait_for(state="hidden")
        assert row(0).locator("strong").inner_text()=="На площади"
    assert gm.evaluate("app.config.manual===false && app.catalog.tree.all.length")==SIZE
    gm.reload()
    gm.wait_for_function("window.ready")
    before=len([url for url in logs if url.endswith("catalog.json")])
    gm.locator(".music-atlas-launch").click()
    gm.wait_for_selector(".ma-row")
    assert len([url for url in logs if url.endswith("catalog.json")])==before+1
    assert gm.evaluate("app.air.volume===1 && app.preview.volume===0")
    assert gm.evaluate("app.nav.stars.size===1 && app.nav.pins.has('Город')")
    assert not gm.locator(".ma-config").is_visible()
    assert gm.evaluate("scans.length===0")
    click("Включить игрокам",row(0))
    p.wait_for_function("!live.paused && live.src.endsWith('a.wav')")
    gm.evaluate("app.setPosition({width:760,height:470})")
    click("Управление")
    editor=gm.locator(".ma-editor")
    def edit(name): click(name,editor)
    def select_folder(title,path):
        editor.get_by_role("button",name=title,exact=True).click()
        editor.locator(".ma-picker").get_by_label("Найти папку").fill(path)
        click(path,editor.locator(".ma-picker"))
    edit("Папки")
    edit("+ Папка")
    editor.get_by_label("Путь папки").fill("Сцена")
    edit("Создать")
    select_folder("Исходная папка","Город")
    editor.get_by_label("Найти трек").press_sequentially("Полночь")
    assert editor.locator(".ma-edrow").count()==1
    editor.get_by_role("checkbox").first.check()
    select_folder("Куда перенести","Сцена")
    assert gm.evaluate("app.editor.view.folders.get('Сцена').all.length===1")
    edit("Отменить")
    edit("Каталог")
    edit("Дополнительная папка")
    editor.get_by_label("Папка в Data").last.fill("My Music")
    assert gm.evaluate("scans.length===0")
    edit("Обновить папку")
    edit("Применить")
    assert gm.evaluate("app.editor.state.personal.length===2 && scans.length===2")
    gm.evaluate("window.partial=true")
    edit("Обновить папку")
    editor.get_by_text("Недоступная папка",exact=False).wait_for()
    assert gm.evaluate("app.editor.state.personal.length===2")
    edit("Разбор")
    select_folder("Папка для разбора","My Music/Неожиданное")
    editor.locator(".ma-auto input").uncheck()
    select_folder("Перенести в папку","Сцена")
    assert gm.evaluate("app.editor.current.title==='c' && !app.preview.audio && !app.editor.state.pins.length")
    edit("Отменить")
    assert gm.evaluate("app.editor.current.title==='a'")
    edit("Создать папку и перенести")
    editor.get_by_label("Путь папки").fill("My Music/Неожиданное/Новая")
    edit("Создать и перенести")
    assert gm.evaluate("app.editor.current.title==='c' && app.editor.view.folders.get('My Music/Неожиданное/Новая').direct.length===1")
    edit("Отменить")
    editor.locator(".ma-auto input").check()
    select_folder("Закрепить категорию","Сцена")
    edit("С середины")
    gm.wait_for_function("app.preview.audio?.currentTime>=25")
    gm.locator("#music-atlas").screenshot(path=str(ROOT/"test/sort.png"))
    gm.keyboard.press("1")
    gm.wait_for_function("app.preview.track?.title==='c' && app.preview.audio.currentTime>=15")
    assert p.evaluate("!live.paused && live.src.endsWith('a.wav')")
    assert gm.evaluate("app.editor.view.folders.get('Сцена').all.length===1")
    edit("Пропустить")
    assert gm.evaluate("!app.preview.audio")
    edit("Назад")
    gm.wait_for_function("app.preview.track?.title==='c'")
    edit("Сохранить")
    editor.wait_for(state="hidden")
    assert gm.evaluate("app.air.active && !app.preview.audio && app.edits.revision===1")
    click("Стоп",gm.locator(".ma-deck"))
    gm.wait_for_function("!app.busy")
    gm.reload()
    gm.wait_for_function("window.ready")
    gm.locator(".music-atlas-launch").click()
    gm.wait_for_selector(".ma-row")
    assert gm.evaluate("scans.length===0 && app.catalog.folders.get('Сцена').direct[0].title==='a'")
    click("Управление")
    edit("Папки")
    select_folder("Исходная папка","Сцена")
    editor.get_by_role("checkbox").first.check()
    edit("Скрыть")
    edit("Скрытые")
    editor.get_by_role("checkbox").first.check()
    edit("Вернуть")
    edit("Сохранить")
    editor.wait_for(state="hidden")
    assert gm.evaluate("app.edits.revision===2")
    assert gm.evaluate("""async()=>{
      const {libraryStore}=await import('/scripts/library.mjs');
      const old=await libraryStore(app.editKey,null,true);
      if(old.revision!==1) return false;
      try { await libraryStore(app.editKey,old); } catch {return true;}
      return false;
    }""")
    # Add to the primary catalog without changing the existing JSON or My Music.
    click("Управление")
    edit("Каталог")
    folder=editor.locator(".ma-edbody").get_by_label("Папка в Data")
    assert folder.input_value()=="RPG_Music"
    folder.fill("RPG_Music_other")
    edit("Обновить каталог")
    editor.get_by_text("Выберите папку внутри",exact=False).wait_for()
    assert gm.evaluate("scans.length===0")
    folder.fill("RPG_Music/Город/Ночь")
    edit("Обновить каталог")
    editor.locator("summary").click()
    editor.get_by_text("RPG_Music/Город/Ночь/Туман #1.ogg",exact=True).wait_for()
    assert gm.evaluate("scans.length===1 && !app.edits.additions.length")
    edit("Применить")
    assert gm.evaluate("app.editor.view.additions.length===1 && app.catalog.additions.length===0")
    edit("Отменить")
    assert gm.evaluate("app.editor.view.additions.length===0")
    edit("Обновить каталог")
    edit("Применить")
    edit("Обновить каталог")
    editor.get_by_text("Новых треков нет",exact=False).wait_for()
    assert not editor.get_by_role("button",name="Применить").count()
    with gm.expect_download() as downloaded:
        edit("Скачать JSON")
    assert downloaded.value.suggested_filename=="catalog.json"
    merged=json.loads(downloaded.value.path().read_bytes())
    assert merged["tracks"].pop()==dict(path="Город/Ночь/Туман #1.ogg",title="Туман #1",folder="Город/Ночь")
    assert merged==native
    edit("Сохранить")
    editor.wait_for(state="hidden")
    gm.reload()
    gm.wait_for_function("window.ready")
    gm.locator(".music-atlas-launch").click()
    gm.wait_for_selector(".ma-row")
    assert gm.evaluate("scans.length===0 && app.catalog.folders.get('Сцена').direct[0].title==='a'")
    assert gm.evaluate("app.catalog.tree.all.length")==SIZE+3
    gm.locator(".ma-search").fill("Туман")
    assert gm.locator(".ma-row").count()==1 and row(0).locator("strong").inner_text()=="Туман #1"
    click("Управление")
    click("Папка без JSON")
    editor.get_by_text("Обновить папку",exact=True).wait_for()
    assert editor.get_by_role("button",name="Каталог",exact=True).count()
    editor.get_by_label("Папка в Data").last.fill("My Music")
    edit("Обновить папку")
    edit("Применить")
    edit("Сохранить")
    editor.wait_for(state="hidden")
    assert gm.locator(".ma-row").count()==2
    before=len(logs)
    gm.reload()
    gm.wait_for_function("window.ready")
    gm.locator(".music-atlas-launch").click()
    gm.wait_for_selector(".ma-row")
    assert gm.locator(".ma-row").count()==2
    assert gm.evaluate("scans.length===0")
    assert not any("catalog.json" in url for url in logs[before:])
    gm.evaluate("app.setPosition({width:1080,height:740})")
    click("Управление")
    gm.locator(".ma-root").fill("RPG_Music")
    gm.locator(".ma-index").fill("sections.json")
    click("Прочитать каталог")
    gm.locator(".ma-config").wait_for(state="hidden")
    tree,branches=gm.locator(".ma-tree"),gm.locator(".ma-branch-list")
    roots=tree.locator(".ma-link span").all_text_contents()
    assert len(roots)==len(ROOTS) and roots[ROOTS.index(20)]=="20 Norse",roots
    click("20 Norse",tree)
    click("03 Tavern",branches)
    assert branches.locator(".ma-branch").count()==20
    assert branches.evaluate("e=>e.clientHeight>0 && e.scrollHeight<=e.clientHeight+1")
    assert gm.locator(".ma-row").count()==3
    click("Плитки папок")
    assert gm.locator(".ma-branch-list.ma-tiles").count()==1
    click("Список папок")
    assert gm.locator(".ma-branch-list.ma-tiles").count()==0
    click("04 Rest",branches)
    click("Deep",branches)
    assert branches.locator(".ma-branch").count()==21
    click("03 Tavern",branches)
    click("Закрепить папку")
    assert tree.locator(".ma-link span").all_text_contents()==roots
    click("Включить игрокам",row(1))
    p.wait_for_function("!live.paused && live.src.endsWith('b.wav')")
    click("04 Rest",branches)
    p.wait_for_function("!live.paused && live.src.endsWith('c.wav')")
    gm.wait_for_function("!app.busy && app.q.current.title==='03 Tavern c' && app.node.name==='04 Rest'")
    assert branches.locator(".ma-sounding").inner_text().startswith("03 Tavern")
    assert branches.locator("[aria-current]").inner_text().startswith("04 Rest")
    assert tree.locator(".ma-link span").all_text_contents()==roots
    click("Следующий")
    p.wait_for_function("!live.paused && live.src.endsWith('/a.wav')")
    gm.wait_for_function("!app.busy && app.q.current.title==='03 Tavern a' && !app.q.upcoming.length")
    click("В конец очереди",row(0))
    click("Следующий")
    gm.wait_for_function("app.q.current.title==='04 Rest/Deep a' && !app.busy")
    click("Следующий")
    gm.wait_for_function("app.q.current.title==='03 Tavern b' && !app.busy")
    click("Стоп",gm.locator(".ma-deck"))
    gm.wait_for_function("!app.busy")
    click("Запустить 20 Norse/03 Tavern")
    gm.wait_for_function("app.q.current?.title==='03 Tavern a' && !app.busy")
    assert gm.evaluate("app.node.name==='04 Rest'")
    click("Стоп",gm.locator(".ma-deck"))
    gm.wait_for_function("!app.busy")
    # Cold start with a missing server file. A local copy uses the same keys for edits.
    gm.evaluate("localStorage.removeItem(app.key+':config')")
    gm.route("**/MusicAtlas/catalog.json",lambda route: route.fulfill(status=404))
    gm.reload()
    click("Music Atlas")
    gm.get_by_text("Foundry не нашёл Data/RPG_Music/MusicAtlas/catalog.json",exact=False).wait_for()
    assert gm.evaluate("!app.catalog && !scans.length")
    local={"base":"..","version":1,"tracks":[native["tracks"][0]]}
    with gm.expect_file_chooser() as picker:
        click("Открыть JSON с диска")
    picker.value.set_files(dict(name="catalog (1).json",mimeType="application/json",buffer=json.dumps(local).encode()))
    gm.locator(".ma-config").wait_for(state="hidden")
    assert gm.evaluate("app.config.local && app.source.root==='RPG_Music' && app.catalog.additions.length===1 && app.nav.stars.size===1")
    click("Управление")
    click("Прочитать каталог")
    gm.get_by_text("HTTP 404",exact=False).wait_for()
    gm.locator(".ma-local-file").set_input_files(dict(name="bad.json",mimeType="application/json",buffer=b"{"))
    gm.get_by_text("Не удалось разобрать JSON",exact=False).wait_for()
    assert gm.evaluate("app.config.local && app.source.tree.all.length===1")
    before=len(logs)
    gm.reload()
    click("Music Atlas")
    gm.wait_for_selector(".ma-row")
    assert gm.evaluate("app.config.local && !scans.length && app.catalog.folders.get('Сцена').direct[0].title==='a'")
    click("Управление")
    edit("Каталог")
    with gm.expect_download() as downloaded:
        edit("Скачать JSON")
    restored=json.loads(downloaded.value.path().read_bytes())
    assert restored["tracks"].pop()["path"]=="Город/Ночь/Туман #1.ogg"
    assert restored==local
    edit("Закрыть")
    assert not any("catalog.json" in url for url in logs[before:])
    gm.unroute("**/MusicAtlas/catalog.json")
    click("Управление")
    click("Прочитать каталог")
    gm.locator(".ma-config").wait_for(state="hidden")
    assert gm.evaluate("!app.config.local && app.source.tree.all.length")==SIZE
    # An open server catalog remains exportable even if its JSON vanishes.
    gm.route("**/MusicAtlas/catalog.json",lambda route: route.fulfill(status=404))
    click("Управление")
    edit("Каталог")
    gm.once("dialog",lambda dialog: dialog.accept())
    with gm.expect_download() as downloaded:
        edit("Скачать JSON")
    assert len(json.loads(downloaded.value.path().read_bytes())["tracks"])==SIZE+1
    # Duplicate search uses metadata until the GM requests a file comparison.
    edit("Настройки")
    gm.locator(".ma-index").fill("duplicates.json")
    duplicates={"tracks":[
        {"path":"One/a.wav","title":"01 Ночь","artist":"DJ"},
        {"path":"Two/a.wav","title":"Ночь (1)","artist":"dj"},
        {"path":"Three/b.wav","title":"НОЧЬ","artist":"Other"},
        {"path":"Same/c.wav","title":"Лес"},{"path":"Same/c.wav","title":"Лес"}
    ]}
    gm.route("**/duplicates.json",lambda route: route.fulfill(json=duplicates))
    edit("Прочитать каталог")
    editor.wait_for(state="hidden")
    gm.evaluate("app.setPosition({width:550,height:470})")
    click("Управление")
    start=len(logs)
    edit("Дубликаты")
    cards=editor.locator(".ma-dup-card")
    assert cards.count()==2 and cards.first.locator(".ma-dup-row").count()==3
    assert not any(url.endswith(".wav") for url in logs[start:])
    assert editor.locator(".ma-tabs").evaluate("t=>t.scrollWidth<=t.clientWidth")
    mode=editor.get_by_label("Критерий совпадения")
    mode.select_option("path")
    assert cards.count()==1 and not cards.get_by_role("button",name="Скрыть").count()
    edit("Открыть папку")
    assert gm.evaluate("revealed")==dict(type="audio",activeSource="data",current="RPG_Music/Same/c.wav",dir="RPG_Music/Same")
    context.grant_permissions(["clipboard-read","clipboard-write"],origin=URL)
    edit("Скопировать путь")
    assert gm.evaluate("navigator.clipboard.readText()")=="RPG_Music/Same/c.wav"
    mode.select_option("artist")
    assert cards.count()==1 and cards.locator(".ma-dup-row").count()==2
    editor.get_by_label("Поиск по совпадениям").fill("Two")
    assert cards.locator(".ma-dup-row").count()==2
    edit("Сверить файлы")
    editor.get_by_text("Файлы идентичны").wait_for()
    edit("Прослушать")
    gm.wait_for_function("app.preview.audio?.currentTime>0")
    edit("Скрыть")
    assert gm.evaluate("!app.preview.audio && app.editor.state.hidden.size===1 && !app.edits.hidden.size")
    assert not cards.count()
    edit("Настройки")
    assert editor.locator(".ma-fetch").is_disabled()
    edit("Отменить")
    assert editor.locator(".ma-fetch").is_enabled()
    edit("Дубликаты")
    mode.select_option("title")
    edit("Сверить файлы")
    editor.get_by_text("Есть точные копии").wait_for()
    assert cards.first.get_by_text("Копия · 1").count()==2
    edit("Скрыть")
    edit("Сохранить")
    editor.wait_for(state="hidden")
    assert gm.evaluate("app.edits.hidden.size===1 && app.catalog.tree.all.length===4")
    click("Управление")
    edit("Скрытые")
    editor.get_by_role("checkbox").first.check()
    edit("Вернуть")
    edit("Сохранить")
    editor.wait_for(state="hidden")
    assert gm.evaluate("!app.edits.hidden.size && app.catalog.tree.all.length===5")
    # Native PlaylistSound routing with three independent channels.
    gm.evaluate("""async()=>{
      app.setPosition({width:1060,height:725});
      const ambient=await foundry.documents.Playlist.create({name:'Other',flags:{},channel:'environment'});
      ambient.sounds.push({playing:true,getFlag:()=>false});
    }""")
    click("Все треки")
    def channel(key): return gm.locator(f'.ma-output[data-channel="{key}"]')
    assert outputs.is_hidden()
    height=gm.locator(".ma-results").evaluate("el=>el.clientHeight")
    dj.click()
    assert gm.locator(".ma-results").evaluate("el=>el.clientHeight")<height
    assert channel("music").locator(".ma-target").get_attribute("aria-pressed")=="true"
    row(0).locator(".ma-listen").drag_to(channel("music"))
    p.wait_for_function("!streams.music?.paused && streams.music?.src.endsWith('One/a.wav')")
    row(3).locator(".ma-listen").drag_to(channel("environment"))
    p.wait_for_function("streams.environment?.loop && !streams.environment.paused")
    row(1).locator(".ma-listen").drag_to(channel("interface"))
    p.wait_for_function("streams.interface && Object.values(streams).every(audio=>!audio.paused)")
    assert gm.evaluate("""() => ['music','environment','interface'].every(c=>
      game.playlists.some(l=>l.channel===c && l.sounds.length===1 && l.sounds[0].channel===c &&
        l.sounds[0].playing && l.sounds[0].repeat===(c==='environment')))""")
    click("Выбрать канал · Окружение")
    dj.click()
    assert outputs.is_hidden() and dj.get_attribute("aria-expanded")=="false"
    assert gm.locator(".ma-results").evaluate("el=>el.clientHeight")==height
    assert gm.locator(".ma-dj .ma-on").count()==1
    assert p.evaluate("Object.values(streams).every(audio=>!audio.paused)")
    click("Включить игрокам",row(1))
    p.wait_for_function("live.src.endsWith('Two/a.wav') && !live.paused")
    assert p.evaluate("streams.environment.src.endsWith('Same/c.wav') && !streams.environment.paused && !streams.interface.paused")
    dj.click()
    assert channel("music").locator(".ma-target").get_attribute("aria-pressed")=="true"
    click("Повторять · Музыка")
    p.wait_for_function("live.loop")
    click("Повторять · Музыка")
    p.wait_for_function("!live.loop")
    slide('.ma-output[data-channel="environment"] input',0.24)
    p.wait_for_function("streams.environment.volume===0.24 && streams.interface.volume!==0.24")
    click("Пауза · Окружение")
    p.wait_for_function("streams.environment.paused && !streams.interface.paused && !live.paused")
    click("Продолжить · Окружение")
    p.wait_for_function("!streams.environment.paused")
    gm.wait_for_function("!app.mixer.layers.environment.busy")
    gm.evaluate("app.mixer.layers.environment.air.doc.update({repeat:false,volume:0.31})")
    assert gm.evaluate("!app.mixer.layers.environment.repeat && app.mixer.layers.environment.air.volume===0.31")
    click("Повторять · Окружение")
    gm.wait_for_function("!app.mixer.layers.environment.busy")
    gm.evaluate("window.natural=app.mixer.layers.environment.air.doc")
    gm.evaluate("natural.update({playing:false,pausedTime:2})")
    gm.get_by_role("button",name="Продолжить · Окружение").wait_for()
    gm.evaluate("natural.parent.playSound(natural)")
    gm.get_by_role("button",name="Пауза · Окружение").wait_for()
    gm.evaluate("natural.parent.stopSound(natural)")
    gm.wait_for_function("!app.mixer.layers.environment.air.active")
    gm.evaluate("natural.parent.playSound(natural)")
    gm.wait_for_function("app.mixer.layers.environment.air.active")
    click("Выбрать канал · Интерфейс")
    click("Предпрослушать только ГМу",row(2))
    gm.wait_for_function("app.preview.audio?.currentTime>0")
    click("Включить игрокам · Интерфейс",gm.locator(".ma-preview"))
    p.wait_for_function("streams.interface.src.endsWith('b.wav') && !streams.interface.paused")
    gm.wait_for_function("!app.preview.audio && !app.mixer.layers.interface.busy && !app.mixer.layers.interface.air.active")
    assert p.evaluate("!streams.environment.paused && !live.paused && streams.interface.paused")
    click("Запустить снова · Интерфейс")
    p.wait_for_function("!streams.interface.paused")
    click("Стоп · Интерфейс")
    p.wait_for_function("streams.interface.paused")
    click("Стоп · Окружение")
    p.wait_for_function("streams.environment.paused && !live.paused")
    click("Стоп",gm.locator(".ma-deck"))
    gm.wait_for_function("game.playlists.every(list=>list.name==='Other'? list.sounds[0].playing : !list.sounds.length)")
    assert gm.locator(".ma-dj .ma-on").count()==0
    gm.evaluate("app.close()")
    click("Music Atlas")
    dj.wait_for()
    assert outputs.is_hidden() and gm.evaluate("app.mixer.target==='music'")
    assert p.evaluate("scans.length===0")
    assert not any(re.search("catalog|webp|player.mjs|mixer.mjs|air.mjs|queue.mjs|library.mjs|editor.mjs|ui.mjs|navigation.mjs|absent|My%20Music",url) for url in player)
    assert not errors,errors
    print("PASS",len(logs),"GM requests,",len(player),"player requests, no catalog, covers or private preview")
    browser.close()
