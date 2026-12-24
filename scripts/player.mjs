import { Mixer } from "./mixer.mjs";
import { Editor } from "./editor.mjs";
import { organize, emptyLibrary, libraryStore, catalogCopy } from "./library.mjs";
import {el, icon, button, cover, label} from "./ui.mjs";
import { Navigation } from "./navigation.mjs";
import { Queue, modes } from "./queue.mjs";
import { Air, Preview, Monitor, requireGM, route } from "./air.mjs";
import { arrays, parseCatalog, extendCatalog, rootPath } from "./catalog.mjs";

const PAGE = 40;
let app;
export async function openPlayer() {
  requireGM();
  app ??= new Player();
  if (app.rendered) { app.bringToFront(); await app.maximize(); return; }
  await app.render({force: true});
}
const time = t => Number.isFinite(t) && t >= 0 ?
  Math.floor(t/60) + ":" + String(Math.floor(t%60)).padStart(2,"0") : "–:––";
const error = message => ui.notifications.error("Music Atlas · " + message);
const count = n => n.toLocaleString("ru");
const libraryKey = (key,cfg) => JSON.stringify(cfg.standalone ? [key,"personal"] : [key,cfg.root,cfg.file]);
async function decodeCatalog(blob) {
  const text=await blob.text();
  try { return JSON.parse(text); }
  catch { throw Error("Не удалось разобрать JSON. Проверьте содержимое файла каталога."); }
}
const meter = (kind, name) => `
  <div class="ma-meter"><small class="ma-at">0:00</small>
    <input type="range" class="ma-${kind}-seek" aria-label="Позиция · ${name}" min="0" max="1" step="0.1" value="0" disabled>
    <small class="ma-total">–:––</small>
  </div>`;
const volume = (cls, name) => `
  <label class="ma-level"><span>${name}</span><output></output>
    <input type="range" class="${cls}" min="0" max="1" step="0.01" aria-label="Громкость · ${name}">
  </label>`;
function fill(input, value) {
  input.value = value;
  input.style.setProperty("--fill", 100 * input.valueAsNumber / Number(input.max) + "%");
}

class Player extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {id:"music-atlas", window:{title:"Music Atlas", resizable:true},
    position:{width:1190, height:795}};
  key = ["music-atlas", game.world.id, game.user.id].join(":");
  q = new Queue();
  air = new Air(doc => this.finished(doc), message => { error(message); this.levels(); });
  preview = new Preview(() => this.drawPreview(), error);
  monitor = new Monitor();
  duck = 0.15;
  nav = null;
  qpage = 0;
  busy = false;
  recursive = false;
  query = "";
  pane = null;
  $ = selector => this.panel.querySelector(selector);

  read(key) {
    try { return localStorage.getItem(this.key + ":" + key); } catch { return null; }
  }
  write(key, data) {
    try { localStorage.setItem(this.key + ":" + key, data); }
    catch { ui.notifications.warn("Music Atlas · Браузер не сохранил настройки или очередь"); }
  }
  async _renderHTML() {
    requireGM();
    const panel = el("div",null,"ma-panel");
    panel.innerHTML = `
      <div class="ma-toolbar">
        <div class="ma-folders-toggle"></div>
        <div class="ma-history"></div>
        <div class="ma-crumbs"></div>
        <div class="ma-find"><input type="search" class="ma-search" aria-label="Поиск по библиотеке" placeholder="Трек, папка, исполнитель"></div>
        <div class="ma-tools"></div>
      </div>
      <div class="ma-work">
        <nav class="ma-folders ma-side">
          <div class="ma-tree ma-scroll"></div>
        </nav>
        <div class="ma-separator" role="separator" aria-label="Ширина разделов" aria-orientation="vertical" tabindex="0"></div>
        <nav class="ma-branches" aria-label="Подпапки" hidden>
          <div class="ma-branch-head"></div>
          <div class="ma-branch-list ma-scroll"></div>
        </nav>
        <div class="ma-separator" role="separator" aria-label="Ширина подпапок" aria-orientation="vertical" tabindex="0"></div>
        <div class="ma-main">
          <div class="ma-scope"></div>
          <div class="ma-results ma-scroll"></div>
        </div>
        <div class="ma-shade" hidden></div>
        <div class="ma-upcoming ma-side">
          <div class="ma-heading ma-queue-head"></div>
          <div class="ma-program"></div><div class="ma-queue ma-scroll"></div><div class="ma-qpages"></div>
        </div>
        <div class="ma-config ma-scroll" hidden>
          <p class="ma-config-lock" hidden>Чтобы сменить библиотеку, сохраните или отмените правки.</p>
          <fieldset class="ma-library-fields">
          <h2>Каталог музыки</h2>
          <p class="ma-source"></p>
          <div class="ma-path"><label>Папка в Data<input class="ma-root" placeholder="RPG_Music"></label>
            <label>JSON внутри папки<input class="ma-index" placeholder="MusicAtlas/catalog.json"></label>
          </div>
          <div class="ma-config-actions"><button type="button" class="ma-fetch ma-primary">Прочитать каталог</button>
          <button type="button" class="ma-remap">Другой формат JSON</button>
          <button type="button" class="ma-only"><span>Папка без JSON</span></button></div>
          <div class="ma-status" role="status"></div>
          <div class="ma-import">
            <button type="button" class="ma-open-file"><span>Открыть JSON с диска</span></button>
            <input type="file" accept=".json,application/json" class="ma-local-file" hidden>
            <p>Копия сохранится в этом браузере. Оставьте исходные пути выше, чтобы сохранить привязку к музыке и правкам.</p>
          </div>
          <div class="ma-mapping"></div>
          </fieldset>
          <label>Эфир у ГМа при предпрослушивании
            <select class="ma-duck">
              <option value="0">Тишина</option><option value="0.15">15% обычной громкости</option>
              <option value="0.4">40% обычной громкости</option><option value="1">Без приглушения</option>
            </select>
          </label>
        </div>
      </div>
      <div class="ma-shortcuts" hidden></div>
      <div class="ma-outputs" id="ma-channels" role="group" aria-label="Каналы Foundry" hidden></div>
      <div class="ma-preview" hidden>
        <div class="ma-audition"></div><div class="ma-cue">${meter("preview","ГМ")}<div class="ma-samples"></div></div>${volume("ma-private","Только ГМ")}
      </div>
      <div class="ma-deck">
        <div class="ma-current"></div>
        <div class="ma-center"><div class="ma-transport"></div>${meter("air","Эфир")}</div>
        <div class="ma-right"><div class="ma-mute"></div>${volume("ma-volume","Эфир")}<div class="ma-dj"></div><div class="ma-queue-toggle"></div><div class="ma-expand"></div></div>
      </div>`;
    const toast=el("div",null,"ma-toast");
    toast.setAttribute("role","status");
    panel.querySelector(".ma-work").append(toast);
    return panel;
  }
  _replaceHTML(panel, content) {
    this.panel = panel;
    content.replaceChildren(panel);
  }
  _onRender(context, options) {
    super._onRender(context, options);
    const $ = this.$;
    let cfg;
    try { cfg = JSON.parse(this.read("config")); } catch { /* allow reconfiguration */ }
    if (this.catalog) cfg=this.config;
    else this.config=cfg;
    const saved=this.read("duck");
    if (["0","0.15","0.4","1"].includes(saved)) this.duck=Number(saved);
    $(".ma-duck").value=String(this.duck);
    $(".ma-duck").onchange=e=>{
      this.duck=Number(e.target.value);
      this.write("duck",String(this.duck));
      this.syncMonitor();
    };
    for (const n of [25,50,75]) $(".ma-samples").append(button("Перейти к "+n+"%",()=>{
      try { this.preview.seek(this.preview.audio.duration*n/100); this.tick(); }
      catch(e) { error(e.message); }
    },null,n+"%"));
    this.splitters();
    $(".ma-root").value = cfg?.root ?? "RPG_Music";
    $(".ma-index").value = cfg?.file ?? "MusicAtlas/catalog.json";
    $(".ma-fetch").onclick = () => this.load();
    $(".ma-open-file").prepend(icon("folder"));
    $(".ma-open-file").onclick = () => $(".ma-local-file").click();
    $(".ma-local-file").onchange = e => {
      const upload=e.target.files[0];
      e.target.value="";
      if (upload) this.load({upload});
    };
    $(".ma-only").onclick = () => this.personalOnly(true);
    $(".ma-remap").onclick = () => this.load({manual:true});
    $(".ma-find").prepend(icon("search"));
    $(".ma-search").value = this.query;
    $(".ma-find").append(button("Очистить поиск",()=>this.nav?.clear(),"close",null,"ma-search-clear"));
    $(".ma-search-clear").hidden=!this.query;
    $(".ma-folders-toggle").append(button("Разделы",()=>this.toggle("folders"),"menu"));
    $(".ma-history").append(button("Назад",null,"left",null,"ma-back",true),button("Вперёд",null,"right",null,"ma-forward",true));
    $(".ma-queue-toggle").append(button("Очередь",()=>this.toggle("queue"),"queue","0"));
    $(".ma-shade").onclick=()=>this.closePanes();
    $(".ma-mute").append(button("Выключить звук эфира",()=>{
      const value=this.air.volume;
      if(value) this.oldVolume=value;
      try {
        this.air.setVolume(value ? 0 : this.oldVolume || 0.5,true);
        this.write("volume",String(this.air.volume));
        this.levels();
      } catch(e) { error(e.message); }
    },"speaker"));
    $(".ma-tools").append(button("Управление",()=>this.manage(),"settings","Управление","ma-manage"),
      button("Компактный режим",()=>this.compact(true),"small"));
    $(".ma-expand").append(button("Развернуть плеер",()=>this.compact(false),"large"));
    this.panel.onkeydown = e => {
      if(this.editor) return;
      if(e.key==="/" && !this.fullSize && !e.target.matches("input,select,textarea")) {
        e.preventDefault(); e.stopPropagation();
        $(".ma-search").focus(); return;
      }
      if(!this.fullSize && e.altKey && ["ArrowLeft","ArrowRight"].includes(e.key) && !e.target.matches("input,select,textarea")) {
        e.preventDefault(); e.stopPropagation();
        $(e.key==="ArrowLeft" ? ".ma-back" : ".ma-forward").click(); return;
      }
      if (e.key !== "Escape") return;
      if (this.pane) { this.pane = null; this.layout(); }
      else if (this.mixer.expanded) this.mixer.collapse();
      else if(this.query) this.nav.clear();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    this.mixer ??= new Mixer(this,error);
    this.mixer.attach();
    this.bindAudio();
    this.resize?.disconnect();
    this.resize = new ResizeObserver(()=>this.layout());
    this.resize.observe(this.panel);
    this.layout();
    this.showSource();
    if (this.catalog) this.nav.attach();
    else {
      this.restoreLevels();
      this.air.recover();
      if (cfg?.standalone) this.personalOnly();
      else this.load({local:cfg?.local});
    }
    this.drawDeck();
    this.drawPreview();
    this.drawQueue();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 250);
  }
  async close(options) {
    if (this.editor?.saving) return;
    if (this.editor?.undo.length && !confirm("Закрыть плеер без сохранения правок медиатеки?")) return;
    return super.close(options);
  }
  _onClose(options) {
    if(this.nav) this.nav.offset=this.$(".ma-results").scrollTop;
    this.editor?.close(true);
    clearInterval(this.timer);
    this.resize?.disconnect();
    this.request?.abort();
    this.mixer.clearDrag();
    this.panel = null;
    this.preview.stop();
    this.monitor.release();
    super._onClose(options);
  }
  splitters() {
    this.panel.querySelectorAll(".ma-separator").forEach((bar,i)=>{
      const key=i ? "branchWidth" : "sectionWidth";
      const apply=value=>{
        const width=Math.min(i ? 360 : 300, Math.max(130,value));
        this.panel.style.setProperty(i ? "--branch" : "--section",width+"px");
        bar.setAttribute("aria-valuenow",width);
      };
      if (+this.read(key)) apply(+this.read(key));
      bar.onpointerdown=e=>{
        const start=e.clientX, width=bar.previousElementSibling.offsetWidth;
        bar.setPointerCapture(e.pointerId);
        bar.onpointermove=event=>apply(width+event.clientX-start);
        bar.onlostpointercapture=()=>{
          bar.onpointermove=null;
          this.write(key,String(bar.previousElementSibling.offsetWidth));
        };
      };
      bar.onkeydown=e=>{
        if (!["ArrowLeft","ArrowRight"].includes(e.key)) return;
        e.preventDefault();
        apply(bar.previousElementSibling.offsetWidth+(e.key==="ArrowLeft" ? -10 : 10));
        this.write(key,String(bar.previousElementSibling.offsetWidth));
      };
      bar.ondblclick=()=>{
        this.panel.style.removeProperty(i ? "--branch" : "--section");
        this.write(key,"");
      };
    });
  }
  layout() {
    if (!this.panel) return;
    const wide=this.panel.clientWidth>=700;
    this.panel.classList.toggle("ma-short",this.panel.clientHeight<520);
    const crumbs=this.$(".ma-crumbs");
    if (this.lastWidth!==this.panel.clientWidth) {
      this.lastWidth=this.panel.clientWidth;
      crumbs.scrollLeft=crumbs.scrollWidth;
    }
    const folders=wide || this.pane==="folders";
    const queue=this.pane==="queue";
    this.$(".ma-folders").hidden=!folders;
    this.$(".ma-upcoming").hidden=!queue;
    this.$(".ma-shade").hidden=!queue && (wide || !folders);
    this.$(".ma-folders-toggle button").setAttribute("aria-expanded",String(folders));
    this.$(".ma-queue-toggle button").setAttribute("aria-expanded",String(queue));
    this.element.classList.toggle("ma-compact",!!this.fullSize);
    this.panel.classList.toggle("ma-mini",!!this.fullSize);
    if (!this.fullSize) this.nav?.window();
  }
  toggle(name) {
    if (this.editor) return;
    this.pane=this.pane===name ? null : name;
    this.$(".ma-toast").classList.remove("shown");
    this.drawQueue();
    this.layout();
  }
  closePanes() {
    this.pane=null;
    this.layout();
  }
  manage(tab="Настройки") {
    if (this.editor) return;
    requireGM();
    this.closePanes();
    const editor=this.editor=new Editor(this,tab);
    if (!this.catalog) return;
    // Refresh edits from other windows without blocking access to connection settings.
    libraryStore(this.editKey).then(latest=>{
      if (this.editor!==editor || editor.saving || editor.undo.length || latest.revision===this.edits.revision) return;
      this.applyEdits(latest);
      editor.state=structuredClone(latest);
      editor.view=this.catalog;
      editor.selected.clear();
      editor.render();
    }).catch(e=>error(e.message));
  }
  compact(enable) {
    if (enable && this.mixer.expanded) this.mixer.collapse();
    this.closePanes();
    const original = this.fullSize;
    if(enable) this.expandedScroll=this.$(".ma-results").scrollTop;
    this.fullSize = enable ? {width:this.element.offsetWidth, height:this.element.offsetHeight} : null;
    this.layout();
    const size = enable ? {width:680, height: this.preview.audio ? 218 : 143} : original;
    this.setPosition({...size,
      left:Math.max(0,Math.min(this.position.left,window.innerWidth-size.width)),
      top:Math.max(0,Math.min(this.position.top,window.innerHeight-size.height))});
    if(!enable) this.nav?.window(this.expandedScroll);
  }
  restoreLevels() {
    for (const [name, channel] of [["volume",this.air],["private",this.preview]]) {
      const stored = this.read(name);
      if (stored !== null && +stored >= 0 && +stored <= 1) channel.volume = +stored;
    }
  }
  levels() {
    if (!this.panel) return;
    const mute=this.$(".ma-mute button");
    mute.replaceChildren(icon(this.air.volume ? "speaker" : "muted"));
    mute.title=this.air.volume ? "Выключить звук эфира" : "Включить звук эфира";
    mute.setAttribute("aria-label",mute.title);
    for (const [name, channel] of [["volume",this.air],["private",this.preview]]) {
      const input = this.$(".ma-"+name);
      fill(input,channel.volume);
      input.previousElementSibling.value = Math.round(channel.volume*100)+"%";
    }
  }
  bindAudio() {
    for (const [name, channel] of [["volume",this.air],["private",this.preview]]) {
      const input = this.$(".ma-"+name);
      const change = event => {
        const value = input.valueAsNumber;
        try {
          channel.setVolume(value,event.type === "change");
          if (event.type === "change") this.write(name,String(value));
        } catch (e) { error(e.message); }
        this.levels();
      };
      input.oninput = input.onchange = change;
    }
    for (const [name,channel] of [["air",this.air],["preview",this.preview]]) {
      const input = this.$(".ma-"+name+"-seek");
      const source = () => channel === this.air ? channel.doc : channel.audio;
      input.oninput = () => {
        input.scrubbing ??= source();
        fill(input,input.valueAsNumber);
        input.previousElementSibling.textContent = time(input.valueAsNumber);
      };
      input.onpointercancel = input.onblur = () => { input.scrubbing = null; this.tick(); };
      input.onchange = () => {
        const seconds = input.valueAsNumber;
        const valid = !input.scrubbing || input.scrubbing === source();
        input.scrubbing = null;
        if (!valid) return this.tick();
        if (channel === this.air) this.run(()=>channel.seek(seconds));
        else {
          try { channel.seek(seconds); } catch (e) { error(e.message); }
          this.tick();
        }
      };
    }
  }
  async personalOnly(open=false) {
    if (this.busy || this.air.active && this.catalog) return error("Сначала остановите эфир");
    this.request?.abort();
    this.request=new AbortController();
    try {
      requireGM();
      const cfg={standalone:true,root:this.$(".ma-root").value.trim(),file:this.$(".ma-index").value.trim()};
      await this.accept({tree:{all:[]},skipped:0},cfg);
      if (open && this.panel) {
        this.manage("Каталог");
      }
    } catch(e) { error(e.message); }
  }
  showSource() {
    this.$(".ma-source").textContent=this.config?.standalone
      ? "Работа без JSON. Для сканирования папки откройте «Каталог». Для перехода на JSON укажите пути ниже."
      : this.catalog && this.config.local
      ? "Открыта копия из браузера. Чтобы вернуться к файлу на сервере, нажмите «Прочитать каталог»."
      : "Укажите папку относительно Foundry Data и путь к JSON внутри неё.";
  }
  async readCatalog({root,file},signal) {
    requireGM();
    const url = route(rootPath(root) + "/" + rootPath(file));
    const response = await fetch(url,{signal,cache:"no-cache",redirect:"error"});
    if (response.status===404) {
      const message="HTTP 404 · Foundry не нашёл Data/"+root+"/"+file+
        ". Проверьте папку и точное имя файла или откройте скачанный JSON с диска.";
      throw Object.assign(Error(message),{status:404});
    }
    if (!response.ok) throw Error("HTTP "+response.status+" · "+root+"/"+file);
    return response.blob();
  }
  async downloadCatalog(view) {
    const cfg=this.config;
    let blob=this.catalogBlob;
    if (!cfg.local) {
      try { blob=await this.readCatalog(cfg); }
      catch(e) {
        if (e.status!==404 || !blob) throw e;
        if (this.editor?.view!==view || !confirm("Файл на сервере не найден. Скачать копию на основе открытого каталога?")) return;
      }
    }
    const data=await decodeCatalog(blob);
    if (this.editor?.view!==view) return;
    requireGM();
    const catalog=extendCatalog(data,cfg,view.root,view.additions);
    const link=document.createElement("a");
    link.download=/\.json$/i.test(cfg.file) ? cfg.file.split("/").pop() : "catalog.json";
    link.href=URL.createObjectURL(new Blob([JSON.stringify(catalog)],{type:"application/json"}));
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
  async load({manual=false,upload,local=!!upload}={}) {
    if (this.busy) return;
    if (this.air.active && this.catalog) return error("Остановите эфир перед сменой библиотеки");
    const $ = this.$;
    const root = $(".ma-root").value.trim().replace(/\/+$/,"");
    const file = $(".ma-index").value.trim();
    const saved = this.config;
    const map = saved?.root === root && saved?.file === file ? saved.map : null;
    const cfg = {root,file,map,manual:!!(map && saved.manual),local};
    this.request?.abort();
    const controller = this.request = new AbortController();
    $(".ma-status").textContent = "Читаю каталог…";
    if (!this.catalog) $(".ma-results").textContent = "Читаю каталог…";
    $(".ma-mapping").replaceChildren();
    try {
      requireGM();
      let blob;
      if (local) {
        rootPath(root);
        rootPath(file);
        blob=upload ? new Blob([await upload.arrayBuffer()]) : await catalogCopy(libraryKey(this.key,cfg));
        if (!blob) throw Error("Копия в браузере недоступна. Откройте JSON с диска ещё раз.");
      } else blob=await this.readCatalog(cfg,controller.signal);
      const data=await decodeCatalog(blob);
      if (controller.signal.aborted) return;
      const catalog = manual ? null : parseCatalog(data,cfg);
      if (catalog) await this.accept(catalog,cfg,blob,!!upload);
      else this.mapFields(data,cfg,blob,!!upload);
    } catch (e) {
      if (controller.signal.aborted) return;
      this.manage();
      $(".ma-status").textContent = e.message;
      if (!this.catalog) this.empty();
    }
  }
  empty() {
    this.$(".ma-results").replaceChildren(button("Настроить каталог",()=>this.manage(),"settings","Настроить каталог"));
  }
  mapFields(data,cfg,blob,remember) {
    const lists = arrays(data);
    if (!lists.size) throw Error("Требуется JSON со списком записей на верхнем уровне");
    const box = this.$(".ma-mapping");
    this.manage();
    if (!this.catalog) this.empty();
    this.$(".ma-status").textContent = "Выберите поля. Пути аудио и WebP считаются от папки в Data.";
    const select = (name,keys,value) => {
      const field = el("label",name), input = el("select");
      for (const k of keys) input.add(new Option(k || "—",k,false,k===value));
      field.append(input);
      box.append(field);
      return input;
    };
    const list = select("Список",lists.keys(),cfg.map?.list);
    const render = () => {
      box.replaceChildren(list.parentElement);
      const keys = ["", ...new Set(lists.get(list.value).slice(0,200).flatMap(r => Object.keys(r ?? {})))];
      const fields = Object.entries({file:"Аудио *",title:"Название",artist:"Исполнитель",album:"Альбом",
        folder:"Папка",category:"Категория",cover:"WebP"}).map(([k,name])=>[k,select(name,keys,cfg.map?.[k])]);
      box.append(button("Применить", async () => {
        const map = Object.fromEntries(fields.map(([k,input]) => [k,input.value]));
        const next = {...cfg,manual:true,map:{...map,list:list.value}};
        try {
          const catalog = parseCatalog(data,next);
          if (!catalog) throw Error("Выберите поле аудиофайла");
          await this.accept(catalog,next,blob,remember);
        } catch (e) { error(e.message); }
      },null,"Применить","ma-primary"));
    };
    list.onchange = render;
    render();
  }
  applyEdits(state) {
    this.edits=state;
    const catalog=this.catalog=organize(this.source,state);
    this.mixer.reconnect();
    const byPath=new Map(catalog.all.map(t=>[t.path,t]));
    const update=t=>byPath.get(t?.path) ?? t;
    this.q.current=update(this.q.current);
    this.q.history=this.q.history.map(update);
    this.q.upcoming=this.q.upcoming.map(update);
    if (this.q.source) this.q.source.tracks=this.q.source.tracks.map(update);
    this.node=catalog.folders.get(this.node?.path) ?? catalog.tree;
    if (!this.node.direct.length) this.recursive=true;
    if (!this.panel) return;
    this.$(".ma-status").textContent=count(catalog.tree.all.length)+" треков · без обложки "+catalog.missing+" · пропущено "+catalog.skipped;
    if(!this.node.path && this.nav.mode==="folder") this.nav.mode="home";
    this.nav.render(this.$(".ma-results").scrollTop);
    this.drawQueue();
    this.drawDeck();
  }
  async accept(source,cfg,blob=null,remember=false) {
    const request=this.request;
    const editKey=libraryKey(this.key,cfg);
    let edits;
    try { edits=await libraryStore(editKey); }
    catch {
      edits=emptyLibrary();
      ui.notifications.warn("Music Atlas · Локальные правки недоступны, открыт исходный каталог");
    }
    if (request?.signal.aborted || !this.panel) return;
    if (this.editor && !this.editor.canSwitch) throw Error("Сначала сохраните или отмените правки медиатеки");
    const catalog=organize(source,edits);
    if (this.busy || this.air.active && this.catalog) throw Error("Сначала остановите эфир");
    requireGM();
    if (remember) {
      try { await catalogCopy(editKey,blob); }
      catch { throw Error("Браузер не смог сохранить копию. Проверьте доступ к хранилищу и свободное место."); }
      if (request?.signal.aborted || !this.panel) return;
      if (this.editor && !this.editor.canSwitch || this.busy || this.air.active && this.catalog) throw Error("Закройте медиатеку и остановите эфир");
    }
    this.editor?.close(true);
    this.preview.stop();
    this.catalogBlob=blob;
    this.source=source;
    this.edits=edits;
    this.editKey=editKey;
    this.catalog = catalog;
    this.mixer.reconnect();
    this.node = catalog.tree;
    this.recursive = true;
    this.qpage = 0;
    this.query = this.$(".ma-search").value = "";
    this.queueKey = cfg.standalone ? "queue:personal" : "queue:" + cfg.root + "/" + cfg.file;
    this.q = new Queue();
    this.previousMode=null;
    try { this.q.restore(this.read(this.queueKey),catalog.all,catalog.folders); }
    catch { ui.notifications.warn("Music Atlas · Не удалось восстановить очередь"); }
    const current = this.air.recover();
    if (this.air.doc?.repeat && this.q.mode!=="repeat") {
      this.previousMode=this.q.mode;
      this.q.mode="repeat";
    }
    this.q.current = catalog.all.find(t => t.path === current) ?? null;
    if (!this.q.current || this.q.source?.live!==this.q.current.id) this.q.source=null;
    this.config = cfg;
    this.write("config",JSON.stringify(cfg));
    this.showSource();
    this.closePanes();
    this.$(".ma-mapping").replaceChildren();
    this.$(".ma-status").textContent = count(catalog.tree.all.length)+" треков · без обложки "+
      catalog.missing+" · пропущено "+catalog.skipped;
    this.nav=new Navigation(this);
    this.drawQueue();
    this.drawDeck();
  }
  paginate(list,field,target,render) {
    const total = Math.max(1,Math.ceil(list.length/PAGE));
    const page = this[field] = Math.min(this[field],total-1);
    const change = d => { this[field]+=d; render(); };
    const bar = this.$(target);
    bar.hidden = total===1;
    bar.replaceChildren(button("Назад",()=>change(-1),"left",null,"",!page),
      el("small",(page+1)+" / "+total),button("Дальше",()=>change(1),"right",null,"",page+1>=total));
    return list.slice(page*PAGE,(page+1)*PAGE);
  }
  markRows() {
    const preview=this.$(".ma-audition .ma-air");
    if (preview && this.preview.track) this.mixer.mark(preview,this.preview.track);
    for (const row of this.panel.querySelectorAll(".ma-row")) {
      this.mixer.mark(row.querySelector(".ma-air"),row.track);
      row.classList.toggle("ma-playing",this.q.current === row.track);
      const listening = this.preview.track === row.track;
      const action = row.querySelector(".ma-listen");
      action.setAttribute("aria-pressed",String(listening));
      action.title = listening ? "Остановить предпрослушивание" : "Предпрослушать только ГМу";
      action.setAttribute("aria-label",action.title);
      action.setAttribute("aria-description",row.track.title);
    }
  }
  enqueue(items,first=false) {
    if (this.busy) return;
    this.q.upcoming = first ? items.concat(this.q.upcoming) : this.q.upcoming.concat(items);
    if(first) this.qpage=0;
    const toast=this.$(".ma-toast");
    toast.textContent=(first ? "Следующим · " : "В очереди · ")+(items.length===1 ? items[0].title : count(items.length)+" тр.");
    toast.classList.add("shown");
    clearTimeout(this.toastTimer);
    this.toastTimer=setTimeout(()=>toast.classList.remove("shown"),1800);
    this.changed();
  }
  changed() {
    if (this.queueKey) this.write(this.queueKey,this.q.save());
    this.drawDeck();
    this.drawQueue();
    if(this.panel && this.nav?.mode==="history" && !this.query) this.nav.render();
  }
  drawQueue() {
    if (!this.panel) return;
    const items = this.q.upcoming;
    this.$(".ma-queue-toggle span").textContent = count(items.length);
    this.$(".ma-queue-head").replaceChildren(el("h3","Вручную · "+count(items.length)),
      button("Очистить",()=>{
        if (this.busy || !confirm("Убрать все треки из очереди? Эфир продолжится.")) return;
        this.q.upcoming = [];
        this.changed();
      },null,"Очистить","ma-clear",!items.length),
      button("Скрыть очередь",()=>this.toggle("queue"),"close"));
    const list = this.$(".ma-queue");
    if (this.pane!=="queue") {list.replaceChildren(); return;}
    const source=this.q.source;
    const program=this.$(".ma-program");
    program.replaceChildren();
    if(source) {
      program.append(el("strong",source.title+" · "+(source.index+1)+" / "+count(source.tracks.length)));
      const next=this.q.continuation();
      program.append(el("small",next ? "Далее · "+next.title : "Остановка после трека"));
      program.append(el("small",source.shuffle ? "В случайном порядке" : "По порядку"));
    }
    const scroll = list.scrollTop;
    list.replaceChildren();
    if (!items.length) {
      const empty = el("div",null,"ma-empty");
      empty.append(icon("queue"),el("strong",source ? "Вставок нет" : "Очередь пуста"),el("p",source ? "Добавьте трек через +. После вставки продолжится папка." : "Нажмите + у трека или добавьте всю папку."));
      list.append(empty);
    }
    this.paginate(items,"qpage",".ma-qpages",()=>{ list.scrollTop=0; this.drawQueue(); }).forEach((track,n)=>{
      const i = this.qpage*PAGE+n;
      const move = (dest,from=i) => {
        if (this.busy) return;
        this.q.edit(from,dest);
        if (dest !== null) this.qpage = Math.floor(dest/PAGE);
        this.changed();
      };
      const row = el("div",null,"ma-queued");
      this.mixer.draggable(row,track);
      row.ondragstart = e => {
        this.drag = {items,i};
        e.dataTransfer.effectAllowed = "copyMove";
        e.dataTransfer.setData("text/plain", String(i));
      };
      row.ondragover = e => {
        if (this.drag?.items !== items) return;
        e.preventDefault();
        row.classList.add("ma-drop");
      };
      row.ondragleave = () => row.classList.remove("ma-drop");
      row.ondragend = () => { this.drag = null; };
      row.ondrop = e => {
        e.preventDefault();
        if (this.drag?.items === items) move(i,this.drag.i);
        this.drag = null;
      };
      const actions = el("div",null,"ma-buttons");
      actions.append(button("Сделать следующим",()=>move(0),"top",null,"",!i),
        button("Выше",()=>move(i-1),"up",null,"",!i),
        button("Ниже",()=>move(i+1),"down",null,"",i===items.length-1),
        button("Убрать",()=>move(null),"close"));
      const listen=button("Прослушать · "+track.title,()=>this.preview.play(track),null,null,"ma-qpreview");
      listen.append(cover(track),label(track));
      row.append(icon("grip"),listen,actions);
      list.append(row);
    });
    list.scrollTop = scroll;
  }
  syncMonitor() {
    if (!this.preview.audio || this.duck===1) this.monitor.release(true);
    else this.monitor.sync(this.air.doc?.playing ? this.air.doc.sound : null,this.duck);
  }
  drawPreview() {
    this.syncMonitor();
    if (!this.panel) return;
    const track = this.preview.track;
    this.$(".ma-preview").hidden = !track;
    if (track) this.$(".ma-toast").classList.remove("shown");
    this.$(".ma-preview-seek").scrubbing = null;
    this.$(".ma-audition").replaceChildren();
    if (track) {
      const info=label(track);
      this.mixer.draggable(info,track,()=>this.preview.selection);
      this.$(".ma-audition").append(icon("headphones"),info,
        button("Остановить предпрослушивание",()=>this.preview.stop(),"close"));
    }
    if (track && !this.editor) this.$(".ma-audition").append(button("Вывести прослушиваемый трек в эфир",()=>this.mixer.send(track,this.preview.selection),"radio","В эфир","ma-air"));
    this.markRows();
    this.tick();
    if (this.fullSize) this.setPosition({height:track ? 218 : 143});
  }
  tick() {
    if (!this.panel) return;
    const update = (name,elapsed,duration,blocked) => {
      const input = this.$(".ma-"+name+"-seek");
      if (input.scrubbing) return;
      const valid = Number.isFinite(duration) && duration > 0;
      input.disabled = !valid || blocked;
      input.max = valid ? duration : 1;
      fill(input,valid ? elapsed : 0);
      input.previousElementSibling.textContent = time(elapsed);
      input.nextElementSibling.textContent = valid ? time(duration) : "–:––";
      input.setAttribute("aria-valuetext",time(elapsed)+" / "+time(duration));
    };
    update("air",this.air.elapsed,this.air.duration,this.busy);
    const audio = this.preview.audio;
    if (audio) {
      update("preview",audio.currentTime,audio.duration,!this.preview.seekable);
      for(const b of this.panel.querySelectorAll(".ma-samples button")) b.disabled=!this.preview.seekable;
      if (this.duck!==1) this.syncMonitor();
    }
  }
  drawDeck() {
    if (!this.panel) return;
    const {air,q} = this;
    const info = el("div",null,"ma-label");
    const status = el("small",this.busy ? "Подождите…" : !air.active ? "Эфир выключен" :
      air.paused ? "Пауза" : "В эфире","ma-live");
    info.append(status,el("strong",q.current?.title || (air.active ? "Music Atlas" : "Выберите трек")));
    const next = q.continuation()?.title;
    info.append(el("small",next ? "Далее · "+next : q.current?.artist || ""));
    const art=cover(q.current);
    const jump=()=>{ if(q.current?.group && !this.editor) {
      if(this.fullSize) this.compact(false);
      this.nav.go("folder",q.current.group);
    }};
    const current=this.$(".ma-current");
    current.replaceChildren(art,info);
    current.onclick=jump;
    current.tabIndex=q.current?.group ? 0 : -1;
    current.onkeydown=e=>{if(e.key==="Enter") jump();};
    current.title=q.current?.group ? "Открыть "+q.current.group : "";
    this.$(".ma-deck").classList.toggle("ma-active",air.active && !air.paused);
    this.levels();
    const mode=el("select",null,"ma-mode");
    mode.setAttribute("aria-label","После трека");
    mode.title="Когда закончится трек";
    for (const [k,v] of modes) mode.add(new Option(v,k,false,q.mode===k));
    mode.onchange=()=>this.changeMode(mode.value);
    mode.disabled=this.busy;
    const repeat=button("Повторять · Музыка",()=>{
      this.changeMode(q.mode==="repeat" ? this.previousMode ?? "loop" : "repeat");
    },"repeat",null,"",this.busy);
    repeat.setAttribute("aria-pressed",String(q.mode==="repeat"));
    this.$(".ma-transport").replaceChildren(mode,
      button("Предыдущий",()=>this.transition("previous"),"previous",null,"",!q.history.length || this.busy),
      button(!air.active ? "Начать очередь" : air.paused ? "Продолжить" : "Пауза",
        ()=>air.active ? this.run(()=>air.pause()) : this.transition("next"),
        !air.active || air.paused ? "play" : "pause",null,"ma-primary",this.busy || !air.active && !q.upcoming.length),
      button("Следующий",()=>this.transition("next"),"next",null,"",!q.continuation(false) || this.busy),
      button("Стоп",()=>this.stop(),"stop",null,"",!air.active && !this.busy),repeat);
    this.mixer.update();
    this.nav?.markAir();
    this.tick();
  }
  changeMode(value) {
    return this.run(async()=>{
      if (this.q.mode!=="repeat") this.previousMode=this.q.mode;
      if (this.air.active && (value==="repeat" || this.q.mode==="repeat")) await this.air.setRepeat(value==="repeat");
      this.q.mode=value;
      this.changed();
    });
  }
  async run(fn) {
    if (this.busy) return;
    const {history,upcoming} = this.q;
    this.busy = true;
    this.drawDeck();
    try { await fn(); }
    catch (e) {
      if (!this.air.active && this.q.current) this.q.stop();
      if (!this.stopRequested) error(e.message);
    } finally {
      this.busy = false;
      if (history !== this.q.history || upcoming !== this.q.upcoming) this.changed();
      else this.drawDeck();
      if (this.stopRequested) {
        this.stopRequested = false;
        this.pendingEnd = null;
        this.stop();
      } else if (this.pendingEnd) {
        const doc = this.pendingEnd;
        this.pendingEnd = null;
        this.finished(doc);
      }
    }
  }
  finished(doc) {
    if (doc !== this.air.doc) return;
    if (this.busy) { this.pendingEnd = doc; return; }
    if (this.q.continuation()) this.transition("end");
    else this.stop();
  }
  startSelection({tracks,...origin}) {
    return this.transition("start",tracks,origin);
  }
  transition(action,tracks,origin) {
    const plan = this.q.plan(action,tracks,origin);
    if (!plan) return;
    return this.run(async()=>{
      if (!this.editor && action!=="end") this.preview.stop();
      try { await this.air.start(plan.current,this.q.mode==="repeat"); }
      catch(e) {
        if (action==="end") { await this.air.stop(); this.q.stop(); }
        throw e;
      }
      Object.assign(this.q,plan);
      this.qpage = 0;
    });
  }
  stop() {
    if (this.busy) { this.stopRequested = true; this.air.cancel(); return; }
    return this.run(async()=>{ await this.air.stop(); this.q.stop(); });
  }
}
