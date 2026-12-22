"""Generate and exercise a single offline design demo without Foundry or private data."""
from pathlib import Path
import re
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
output = root / "dist"
output.mkdir(exist_ok=True)
target = output / "Music-Atlas-demo.html"
mock = (root / "test/harness.html").read_text().split('<script type="module">')[1].split('await import("/scripts/main.mjs")')[0]
mock = mock.replace('location.search === "?gm"', 'true').replace('new Audio("/" + data.path)','new Audio(clipFor(data.path))')
mock = mock.replace('document.body.append(this.element)','document.querySelector("main").append(this.element)')
mock = mock.replace('innerHeight-55,710','innerHeight-100,780')
mock = mock.replace('id:"test"', 'id:"offline-demo"')
mock = mock.replace("  static async browse",'''  constructor(opts) {this.pick=()=>opts.callback("My Music");}
  render(){this.pick();}
  static async browse''')
modules = []
for name in ["catalog","queue","air","ui","library","editor","navigation","player"]:
    code = (root / "scripts" / (name+".mjs")).read_text()
    exports = re.findall(r'export (?:async )?(?:class|function|const) (\w+)',code)
    code = re.sub(r'import (\{[^}]+\}) from "\./(\w+)\.mjs";',r'const \1 = atlas.\2;',code)
    code = code.replace("export ", "")
    modules.append('atlas.'+name+'=(()=>{\n'+code+'\nreturn {'+','.join(exports)+'};})();')
shell = """<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Music Atlas · Демо</title>
<style>
body{background:radial-gradient(ellipse at 50% 20%,#263140,#080e15);color:#e8edf5;font:14px system-ui;margin:0;min-height:100vh;display:grid;align-content:center}
main{width:min(1122px,98vw);margin:auto}header{display:flex;align-items:center;gap:12px;padding:12px 0}
header b{font-size:17px}header span{flex:1;color:#a6b6c8;font-size:13px}
#music-atlas{display:flex;flex-direction:column;margin:auto;box-shadow:0 20px 70px #0005}
.window-content{display:flex}
header button{background:#283444;border:none;color:white;cursor:pointer;padding:7px 10px;border-radius:6px}
aside{text-align:center;color:#e3c18d;padding:8px;font-size:12px}
</style><style>""" + (root / "styles/player.css").read_text() + """</style>
<main><header><b>Music Atlas</b><span>Демо · Синтетическая музыка, эфир слышен только здесь</span>
<button id="resize">Маленькое окно</button><button onclick="location.reload()">Перезагрузить</button></header></main>
<aside aria-live="polite"></aside>
<script type="module">
const atlas={};
"""
demo = """
const clips=new Map();
function clipFor(path) {
  const idx=atlas.ui.hash(path)%12;
  if(clips.has(idx)) return clips.get(idx);
  const rate=16000, frames=rate*32;
  const bytes=new ArrayBuffer(frames*2+44);
  const view=new DataView(bytes);
  const string=(pos,s)=>[...s].forEach((ch,j)=>view.setUint8(pos+j,ch.charCodeAt(0)));
  const u32=(p,n)=>view.setUint32(p,n,true);
  const u16=(p,n)=>view.setUint16(p,n,true);
  string(0,"RIFF"); u32(4,frames*2+36); string(8,"WAVEfmt "); u32(16,16); u16(20,1);u16(22,1);
  u32(24,rate);u32(28,rate*2);u16(32,2);u16(34,16);string(36,"data");u32(40,frames*2);
  const pcm=new Int16Array(bytes,44);
  const chords=[[0,3,7,10],[-5,0,3,7],[-2,2,5,10],[-9,-5,0,7]];
  for(let n=0;n<64;n++) {
    const chord=chords[(Math.floor(n/8)+idx)%4];
    const tone=chord[[0,2,3,1,2,1,3,2][(n+idx)%8]]+(n%4===0 ? -12 : 0);
    const f=2*Math.PI*196*2**((idx+tone)/12);
    for(let i=0;i<rate*3 && n*rate/2+i<frames;i++) {
      const t=i/rate;
      pcm[n*rate/2+i]+=Math.min(1,t*28)*Math.exp(-2*t)*Math.min(1,3-t,32-n/2-t)*3800*
        (Math.sin(t*f)+.28*Math.sin(t*f*2.002)+.11*Math.sin(t*f*3));
    }
  }
  clips.set(idx,URL.createObjectURL(new Blob([bytes],{type:"audio/wav"})));
  return clips.get(idx);
}
const groups=[
  ["Город",["Рынок","Таверна","Улицы/Вечер"],["На площади","Праздник фонарей","Стеклянный мост"]],
  ["Дикие земли",["Равнины","Дорога","Привал"],["По высокой траве","Угли костра","До рассвета"]],
  ["Сражения",["Погоня","Дуэль","Осада"],["Пепел и сталь","Барабаны осады","Третий легион"]],
  ["Магия",["Храмы","Порталы","Мистика"],["Отголоски","Зеркальная башня","Северное сияние"]],
  ["Лес",["Утро","Ветер","Дождь"],["Следы на мху","Шёпот крон","После дождя"]],
  ["Море",["Порт","Шторм","Штиль"],["Южный ветер","Линия прилива","Дом маячника"]],
  ["Подземелья",["Глубины","Руины","Засада"],["Соляные копи","Под сводами","Колокол"]],
  ["Путешествие",["Караван","Горы","Возвращение"],["Лунный тракт","За перевалом","Домой"]],
  ["Неожиданное",[],["Полночь","Лавина","Огни на горизонте"]]
];
const tracks=[];
for(let i=0;i<12;i++) for(const [j,[name,children,titles]] of groups.entries()) {
  const folder=i===0 || !children.length ? name : name+"/"+children[(i-1)%3];
  tracks.push({title:titles[i%3]+(i>2 ? " · "+(1+Math.floor(i/3)) : ""),folder,path:folder+"/"+i+".wav",
    artist:["Арка","Острова","Странник","Лунная гавань"][j%4],album:children[(i+2)%3]||"Эскизы",
    cover:"covers/"+j+".webp"});
}
const images=new Map();
foundry.utils.getRoute=path=>{
  if(path.endsWith(".wav"))return clipFor(path);
  if(path.endsWith(".webp")){
    if(!images.has(path)){
      const i=Number(path.split("/").pop().split(".")[0]);
      const svg=atlas.ui.landscape(groups[i][0],i).firstChild;
      svg.setAttribute("xmlns","http://www.w3.org/2000/svg");
      svg.setAttribute("viewBox","130 0 120 120");
      images.set(path,"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg.outerHTML));
    }
    return images.get(path);
  }
  return path;
};
window.fetch=async()=>new Response(JSON.stringify({version:1,base:"..",tracks}));
ui.notifications.error=ui.notifications.warn=text=>document.querySelector("aside").textContent=text;
await atlas.player.openPlayer();
let small=false;
document.querySelector("#resize").onclick=e=>{
  if(app.fullSize)app.compact(false);
  small=!small;
  app.setPosition(small?{width:760,height:470}:{width:Math.min(innerWidth,1120),height:Math.min(innerHeight-100,780)});
  e.target.textContent=small ? "Большое окно" : "Маленькое окно";
};
</script></html>"""
target.write_text(shell+mock+"\n"+"\n".join(modules)+"\n"+demo)
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path="/usr/bin/chromium")
    page=browser.new_page(viewport={"width":1280,"height":920})
    page.set_default_timeout(4500)
    errors=[]
    page.on("pageerror",lambda e: errors.append(str(e)))
    page.on("request",lambda req:errors.append("external request") if req.url.startswith("http") and req.url != "http://localhost:31987/demo" else None)
    page.route("http://localhost:31987/demo", lambda route: route.fulfill(body=target.read_text(),content_type="text/html"))
    page.goto("http://localhost:31987/demo")
    assert not errors,errors
    page.wait_for_selector(".ma-card")
    def click(name,root=page):
        root.get_by_role("button",name=name,exact=True).first.click()
    def snap(name):
        page.locator("#music-atlas").screenshot(path=str(output/(name+".png")))
    snap("home")
    page.locator("#resize").click()
    snap("small")
    page.locator("#resize").click()
    click("Закрепить Город")
    click("Закрепить Сражения")
    click("Включить игрокам",page.locator(".ma-row").first)
    page.wait_for_function("app.air.active && !app.busy")
    click("Город",page.locator(".ma-grid"))
    click("Улицы")
    click("Вечер",page.locator(".ma-grid"))
    click("В конец очереди",page.locator(".ma-row").first)
    click("Предпрослушать только ГМу",page.locator(".ma-row").nth(1))
    page.wait_for_function("app.preview.audio.currentTime>0.1")
    snap("folder")
    for w in [560,690,760,860,1080]:
        page.evaluate("w=>app.setPosition({width:w,height:500})",w)
        assert page.evaluate("""() => [".ma-toolbar",".ma-preview",".ma-deck",".ma-scope",".ma-row"].every(sel=>{const el=document.querySelector(sel);return el.scrollWidth<=el.clientWidth+1})"""),w
        if w==560: snap("narrow")
    page.evaluate("app.setPosition({width:1120,height:780})")
    click("Очередь")
    snap("queue")
    click("Скрыть очередь")
    click("Остановить предпрослушивание")
    click("Управление")
    click("Разбор")
    click("Закрепить категорию")
    click("Город",page.locator(".ma-picker"))
    click("С середины")
    page.wait_for_function("app.preview.audio.currentTime>15")
    snap("sort")
    assert not errors,errors
    browser.close()
    print("PASS offline demo",target)
