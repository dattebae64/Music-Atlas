import { Editor } from "./editor.mjs";
import { organize, emptyLibrary, libraryStore } from "./library.mjs";
import { Queue, shuffled } from "./queue.mjs";
import { Air, Preview, requireGM, route } from "./air.mjs";
import { arrays, parseCatalog, rootPath, search } from "./catalog.mjs";

const PAGE = 40;
let app;
export async function openPlayer() {
  requireGM();
  app ??= new Player();
  if (app.rendered) { app.bringToFront(); await app.maximize(); return; }
  await app.render({force: true});
}
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
const paths = {
  play:"M6 4v16l13-8z", pause:"M8 5v14M16 5v14", stop:"M5 5h14v14H5z",
  previous:"M5 5v14M19 5v14L8 12z", next:"M19 5v14M5 5v14l11-7z",
  headphones:"M3 16v-4a9 9 0 0118 0v4M3 13h4v7H5a2 2 0 01-2-2zM21 13h-4v7h2a2 2 0 002-2z",
  plus:"M5 12h14M12 5v14", close:"M6 6l12 12M6 18L18 6",
  folder:"M3 6a1 1 0 011-1h6l2 2h8a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1z",
  queue:"M3 5h18M3 11h10M3 17h8M16 11v9l6-4.5z",
  settings:"M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7zM13 14h4v6h-4z",
  small:"M3 9h6V3m12 12h-6v6M9 9L3 3m12 12l6 6",
  large:"M3 9V3h6m12 12v6h-6M3 3l6 6m6 6l6 6",
  shuffle:"M3 6h2c6 0 8 12 14 12h2m-3-3 3 3-3 3M3 18h2c2 0 3-1 5-3m4-6c2-2 3-3 5-3h2m-3-3 3 3-3 3",
  search:"M17 10a7 7 0 11-14 0 7 7 0 0114 0zm-2 5 6 6",
  right:"M9 6l6 6-6 6", left:"M15 6l-6 6 6 6", down:"M6 9l6 6 6-6", up:"M6 15l6-6 6 6",
  top:"M5 4h14M6 14l6-6 6 6M12 8v13", note:"M9 17V6l11-3v11M9 17a3 3 0 11-6 0 3 3 0 016 0zm11-3a3 3 0 11-6 0 3 3 0 016 0z"
};
function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 24 24");
  svg.setAttribute("aria-hidden","true");
  svg.classList.add("ma-i", "ma-i-"+name);
  const path = document.createElementNS(svg.namespaceURI,"path");
  path.setAttribute("d",paths[name]);
  svg.append(path);
  return svg;
}
function button(title, fn, symbol, text, cls = "", disabled = false) {
  const node = el("button", null, cls);
  node.type = "button";
  node.title = title;
  node.setAttribute("aria-label",title);
  node.disabled = disabled;
  node.onclick = fn;
  if (symbol) node.append(icon(symbol));
  if (text) node.append(el("span",text));
  return node;
}
function cover(track) {
  const box = el("span", null, "ma-art");
  box.append(icon("note"));
  if (track?.cover) {
    const img = el("img");
    img.loading = "lazy";
    img.alt = "";
    img.onerror = () => img.remove();
    img.src = route(track.cover);
    box.append(img);
  }
  return box;
}
function label(track) {
  const box = el("div", null, "ma-label");
  const extra = [track.artist, track.album].filter(Boolean).join(" · ") || track.group || track.category;
  box.append(el("strong",track.title));
  if (extra) box.append(el("small",extra));
  box.title = [...new Set([track.title,extra,track.group].filter(Boolean))].join("\n");
  return box;
}
const time = t => Number.isFinite(t) && t >= 0 ?
  Math.floor(t/60) + ":" + String(Math.floor(t%60)).padStart(2,"0") : "–:––";
const error = message => ui.notifications.error("Music Atlas · " + message);
const count = n => n.toLocaleString("ru");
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
    position:{width:1120, height:710}};
  key = ["music-atlas", game.world.id, game.user.id].join(":");
  q = new Queue();
  air = new Air(doc => this.finished(doc), message => { error(message); this.levels(); });
  preview = new Preview(() => this.drawPreview(), error);
  expanded = new Set([""]);
  page = 0;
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
        <label class="ma-find"><input type="search" class="ma-search" placeholder="Поиск в папке" aria-label="Поиск в папке"></label>
        <button type="button" class="ma-manage" disabled><span>Медиатека</span></button>
        <div class="ma-queue-toggle"></div><div class="ma-tools"></div>
      </div>
      <div class="ma-work">
        <div class="ma-folders ma-side">
          <div class="ma-heading"><h3>Библиотека</h3><div class="ma-folder-close"></div></div>
          <div class="ma-tree ma-scroll"></div>
        </div>
        <div class="ma-main">
          <div class="ma-scope"></div><div class="ma-actions"></div>
          <div class="ma-results ma-scroll"></div><div class="ma-pages"></div>
        </div>
        <div class="ma-upcoming ma-side">
          <div class="ma-heading ma-queue-head"></div>
          <div class="ma-queue ma-scroll"></div><div class="ma-qpages"></div>
        </div>
        <div class="ma-config ma-scroll" hidden>
          <div class="ma-heading"><h3>Настройки библиотеки</h3><div class="ma-config-close"></div></div>
          <p>Укажите папку относительно Foundry Data. Музыка и обложки остаются в ней.</p>
          <div class="ma-path"><label>Папка в Data<input class="ma-root" placeholder="_RPG_Sorted"></label>
            <label>JSON внутри папки<input class="ma-index" placeholder="MusicAtlas/catalog.json"></label>
          </div>
          <div class="ma-config-actions"><button type="button" class="ma-fetch ma-primary">Прочитать каталог</button>
          <button type="button" class="ma-remap">Настроить поля вручную</button>
          <button type="button" class="ma-only"><span>Только My Music</span></button></div>
          <div class="ma-status" role="status"></div><div class="ma-mapping"></div>
        </div>
      </div>
      <div class="ma-preview" hidden>
        <div class="ma-audition"></div>${meter("preview","ГМ")}${volume("ma-private","Только ГМ")}
      </div>
      <div class="ma-deck">
        <div class="ma-current"></div>
        <div class="ma-center"><div class="ma-transport"></div>${meter("air","Эфир")}</div>
        <div class="ma-right">${volume("ma-volume","Эфир")}<div class="ma-expand"></div></div>
      </div>`;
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
    this.config = cfg;
    $(".ma-root").value = cfg?.root ?? "_RPG_Sorted";
    $(".ma-index").value = cfg?.file ?? "MusicAtlas/catalog.json";
    $(".ma-manage").onclick = async () => {
      if (!this.catalog || this.editor || this.openingEditor) return;
      this.openingEditor=true;
      try {
        requireGM();
        const latest=await libraryStore(this.editKey);
        if (!this.panel) return;
        if (latest.revision!==this.edits.revision) this.applyEdits(latest);
        this.settings(false);
        this.editor=new Editor(this);
      } catch(e) { error(e.message); }
      finally { this.openingEditor=false; }
    };
    $(".ma-manage").disabled=!this.catalog;
    $(".ma-fetch").onclick = () => this.load();
    $(".ma-only").onclick = () => this.personalOnly(true);
    $(".ma-remap").onclick = () => this.load(true);
    $(".ma-find").prepend(icon("search"));
    $(".ma-search").value = this.query;
    $(".ma-search").oninput = e => {
      this.query = e.target.value;
      this.page = 0;
      this.drawResults();
    };
    $(".ma-folders-toggle").append(button("Папки",()=>this.toggle("folders"),"folder","Папки"));
    $(".ma-queue-toggle").append(button("Очередь",()=>this.toggle("queue"),"queue","Очередь"));
    $(".ma-folder-close").append(button("Скрыть папки",()=>this.toggle("folders"),"close"));
    $(".ma-tools").append(button("Настройки библиотеки",()=>this.settings(true),"settings"),
      button("Компактный режим",()=>this.compact(true),"small"));
    $(".ma-config-close").append(button("Закрыть настройки",()=>this.settings(false),"close"));
    $(".ma-expand").append(button("Развернуть плеер",()=>this.compact(false),"large"));
    this.panel.onkeydown = e => {
      if (e.key !== "Escape") return;
      if (!$(".ma-config").hidden) this.settings(false);
      else if (this.pane) { this.pane = null; this.layout(); }
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    this.bindAudio();
    this.resize?.disconnect();
    this.resize = new ResizeObserver(()=>this.layout());
    this.resize.observe(this.panel);
    this.layout();
    if (this.catalog) this.drawLibrary();
    else {
      this.restoreLevels();
      if (cfg?.standalone) this.personalOnly();
      else this.load();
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
    this.editor?.close(true);
    clearInterval(this.timer);
    this.resize?.disconnect();
    this.request?.abort();
    this.panel = null;
    this.preview.stop();
    super._onClose(options);
  }
  layout() {
    if (!this.panel) return;
    const width = this.panel.clientWidth;
    const small = width < 820;
    const overlayQueue = width < 980;
    const folders = small ? this.pane === "folders" : this.read("folders") !== "hide";
    const queue = overlayQueue ? this.pane === "queue" : this.read("queue") !== "hide";
    this.$(".ma-folders").hidden = !folders;
    this.$(".ma-upcoming").hidden = !queue;
    this.$(".ma-folders-toggle button").setAttribute("aria-expanded",String(folders));
    this.$(".ma-queue-toggle button").setAttribute("aria-expanded",String(queue));
    this.element.classList.toggle("ma-compact",!!this.fullSize);
    this.panel.classList.toggle("ma-mini",!!this.fullSize);
  }
  toggle(name) {
    this.$(".ma-config").hidden = true;
    if (this.panel.clientWidth < (name === "folders" ? 820 : 980)) {
      this.pane = this.pane === name ? null : name;
    } else {
      this.pane = null;
      this.write(name,this.read(name) === "hide" ? "show" : "hide");
    }
    this.layout();
  }
  settings(open) {
    this.pane = null;
    this.$(".ma-config").hidden = !open;
    this.layout();
  }
  compact(enable) {
    const original = this.fullSize;
    this.fullSize = enable ? {width:this.element.offsetWidth, height:this.element.offsetHeight} : null;
    this.layout();
    const size = enable ? {width:680, height: this.preview.audio ? 200 : 143} : original;
    this.setPosition({...size,
      left:Math.max(0,Math.min(this.position.left,window.innerWidth-size.width)),
      top:Math.max(0,Math.min(this.position.top,window.innerHeight-size.height))});
  }
  restoreLevels() {
    for (const [name, channel] of [["volume",this.air],["private",this.preview]]) {
      const stored = this.read(name);
      if (stored !== null && +stored >= 0 && +stored <= 1) channel.volume = +stored;
    }
  }
  levels() {
    if (!this.panel) return;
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
        this.$(".ma-manage").click();
      }
    } catch(e) { error(e.message); }
  }
  async load(manual = false) {
    if (this.busy) return;
    if (this.air.active && this.catalog) return error("Остановите эфир перед сменой библиотеки");
    const $ = this.$;
    const root = $(".ma-root").value.trim().replace(/\/+$/,"");
    const file = $(".ma-index").value.trim();
    const saved = this.config;
    const map = saved?.root === root && saved?.file === file ? saved.map : null;
    this.request?.abort();
    const controller = this.request = new AbortController();
    $(".ma-status").textContent = "Читаю каталог…";
    if (!this.catalog) $(".ma-results").textContent = "Читаю каталог…";
    $(".ma-mapping").replaceChildren();
    try {
      requireGM();
      const url = route(rootPath(root) + "/" + rootPath(file));
      const response = await fetch(url,{signal:controller.signal,cache:"no-cache",redirect:"error"});
      if (!response.ok) throw Error("HTTP "+response.status+" · "+root+"/"+file);
      const data = await response.json();
      if (controller.signal.aborted) return;
      const cfg = {root,file,map,manual:!!(map && saved.manual)};
      const catalog = manual ? null : parseCatalog(data,cfg);
      if (catalog) await this.accept(catalog,cfg);
      else this.mapFields(data,cfg);
    } catch (e) {
      if (controller.signal.aborted) return;
      this.settings(true);
      $(".ma-status").textContent = e.message+" · Проверьте путь к файлу относительно Data.";
      if (!this.catalog) this.empty();
    }
  }
  empty() {
    this.$(".ma-results").replaceChildren(button("Настроить каталог",()=>this.settings(true),"settings","Настроить каталог"));
  }
  mapFields(data,cfg) {
    const lists = arrays(data);
    if (!lists.size) throw Error("Требуется JSON со списком записей на верхнем уровне");
    const box = this.$(".ma-mapping");
    this.settings(true);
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
          await this.accept(catalog,next);
        } catch (e) { error(e.message); }
      },null,"Применить","ma-primary"));
    };
    list.onchange = render;
    render();
  }
  applyEdits(state) {
    this.edits=state;
    const catalog=this.catalog=organize(this.source,state);
    const byPath=new Map(catalog.all.map(t=>[t.path,t]));
    const update=t=>byPath.get(t?.path) ?? t;
    this.q.current=update(this.q.current);
    this.q.history=this.q.history.map(update);
    this.q.upcoming=this.q.upcoming.map(update);
    this.node=catalog.folders.get(this.node?.path) ?? catalog.tree;
    if (!this.node.direct.length) this.recursive=true;
    this.page=0;
    if (!this.panel) return;
    this.$(".ma-status").textContent=count(catalog.tree.all.length)+" треков · без обложки "+catalog.missing+" · пропущено "+catalog.skipped;
    this.drawLibrary();
    this.drawQueue();
    this.drawDeck();
  }
  async accept(source,cfg) {
    const request=this.request;
    const editKey=JSON.stringify(cfg.standalone ? [this.key,"personal"] : [this.key,cfg.root,cfg.file]);
    let edits;
    try { edits=await libraryStore(editKey); }
    catch {
      edits=emptyLibrary();
      ui.notifications.warn("Music Atlas · Локальные правки недоступны, открыт исходный каталог");
    }
    if (request?.signal.aborted || !this.panel) return;
    if (this.editor) throw Error("Сначала закройте медиатеку");
    const catalog=organize(source,edits);
    if (this.busy || this.air.active && this.catalog) throw Error("Сначала остановите эфир");
    this.preview.stop();
    this.source=source;
    this.edits=edits;
    this.editKey=editKey;
    this.$(".ma-manage").disabled=false;
    this.catalog = catalog;
    this.node = catalog.tree;
    this.recursive = true;
    this.page = this.qpage = 0;
    this.query = this.$(".ma-search").value = "";
    this.queueKey = cfg.standalone ? "queue:personal" : "queue:" + cfg.root + "/" + cfg.file;
    this.q = new Queue();
    try { this.q.restore(this.read(this.queueKey),catalog.all); }
    catch { ui.notifications.warn("Music Atlas · Не удалось восстановить очередь"); }
    const current = this.air.recover();
    this.q.current = catalog.all.find(t => t.path === current) ?? null;
    this.config = cfg;
    this.write("config",JSON.stringify(cfg));
    this.settings(false);
    this.$(".ma-mapping").replaceChildren();
    this.$(".ma-status").textContent = count(catalog.tree.all.length)+" треков · без обложки "+
      catalog.missing+" · пропущено "+catalog.skipped;
    this.drawLibrary();
    this.drawQueue();
    this.drawDeck();
  }
  drawLibrary() {
    const view = this.$(".ma-tree");
    const before = view.scrollTop;
    view.replaceChildren();
    const add = (node,depth) => {
      const row = el("div",null,"ma-folder");
      row.style.paddingInlineStart = Math.min(depth,6)*11+"px";
      const expanded = this.expanded.has(node.path);
      const toggle = button((expanded ? "Свернуть " : "Раскрыть ")+node.name, () => {
        if (expanded) this.expanded.delete(node.path); else this.expanded.add(node.path);
        this.drawLibrary();
      },expanded ? "down" : "right",null,"",!node.children.size);
      toggle.setAttribute("aria-expanded",String(expanded));
      const choose = button(node.path || node.name, () => {
        this.node = node;
        this.expanded.add(node.path);
        this.recursive = !node.direct.length;
        this.query = this.$(".ma-search").value = "";
        this.page = 0;
        this.pane = null;
        this.layout();
        this.drawLibrary();
      },null,node.name.replaceAll("_"," "));
      row.append(toggle,choose,el("small",count(node.all.length)));
      row.classList.toggle("selected",node===this.node);
      view.append(row);
      if (expanded) for (const child of node.children.values()) add(child,depth+1);
    };
    add(this.catalog.tree,0);
    view.scrollTop = before;
    this.drawResults();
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
  drawResults() {
    const node = this.node;
    if (!node) return;
    const select = el("select");
    select.setAttribute("aria-label","Охват папки");
    select.add(new Option("Только эта папка ("+count(node.direct.length)+")","direct"));
    select.add(new Option("Включая подпапки ("+count(node.all.length)+")","all"));
    select.value = this.recursive ? "all" : "direct";
    select.onchange = () => { this.recursive = select.value === "all"; this.page=0; this.drawResults(); };
    const title = el("h2", node.name.replaceAll("_"," "));
    title.title = node.path || node.name;
    this.$(".ma-scope").replaceChildren(title,select);
    const tracks = search(this.recursive ? node.all : node.direct,this.query);
    const replace = items => {
      if (this.q.upcoming.length && !confirm("Заменить оставшуюся очередь и начать воспроизведение?")) return;
      this.transition("folder",items);
    };
    this.$(".ma-actions").replaceChildren(
      button("По порядку",()=>replace(tracks),"play","По порядку","ma-primary",!tracks.length),
      button("Случайно",()=>replace(shuffled(tracks)),"shuffle","Случайно","",!tracks.length),
      button("Добавить в очередь",()=>this.enqueue(tracks),"plus","В очередь","",!tracks.length),
      el("small",count(tracks.length)+" тр."));
    const view = this.$(".ma-results");
    view.replaceChildren();
    if (!tracks.length) view.append(el("p",this.config.standalone && !this.catalog.all.length ?
      "Откройте «Медиатека → My Music» и выберите папку с музыкой." :
      "Нет треков. Проверьте охват папки или поиск."));
    for (const track of this.paginate(tracks,"page",".ma-pages",()=>this.drawResults())) {
      const row = el("div",null,"ma-row");
      row.track = track;
      row.append(cover(track),label(track),
        button("Предпрослушать только ГМу",()=>this.preview.play(track),"headphones",null,"ma-listen"),
        button("В конец очереди",()=>this.enqueue([track]),"plus"),
        button("Включить игрокам",()=>this.transition("play",[track]),"play",null,"ma-play"));
      view.append(row);
    }
    this.markRows();
    view.scrollTop = 0;
  }
  markRows() {
    for (const row of this.panel.querySelectorAll(".ma-row")) {
      row.classList.toggle("ma-playing",this.q.current === row.track);
      const listening = this.preview.track === row.track;
      const action = row.querySelector(".ma-listen");
      action.setAttribute("aria-pressed",String(listening));
      action.title = listening ? "Остановить предпрослушивание" : "Предпрослушать только ГМу";
    }
  }
  enqueue(items) {
    if (this.busy) return;
    this.q.upcoming = this.q.upcoming.concat(items);
    this.changed();
  }
  changed() {
    if (this.queueKey) this.write(this.queueKey,this.q.save());
    this.drawDeck();
    this.drawQueue();
  }
  drawQueue() {
    if (!this.panel) return;
    const items = this.q.upcoming;
    this.$(".ma-queue-toggle span").textContent = "Очередь · "+count(items.length);
    this.$(".ma-queue-head").replaceChildren(el("h3","Очередь"),
      button("Очистить",()=>{
        if (this.busy || !confirm("Убрать все треки из очереди? Эфир продолжится.")) return;
        this.q.upcoming = [];
        this.changed();
      },null,"Очистить","ma-clear",!items.length),
      button("Скрыть очередь",()=>this.toggle("queue"),"close"));
    const list = this.$(".ma-queue");
    const scroll = list.scrollTop;
    list.replaceChildren();
    if (!items.length) {
      const empty = el("div",null,"ma-empty");
      empty.append(icon("queue"),el("strong","Очередь пуста"),el("p","Нажмите + у трека или добавьте всю папку."));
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
      row.draggable = true;
      row.ondragstart = e => {
        this.drag = {items,i};
        e.dataTransfer.effectAllowed = "move";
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
      actions.append(button("Сделать следующим",()=>move(0),"top","Следующим","",!i),
        button("Выше",()=>move(i-1),"up",null,"",!i),
        button("Ниже",()=>move(i+1),"down",null,"",i===items.length-1),
        button("Убрать",()=>move(null),"close"));
      row.append(cover(track),label(track),actions);
      list.append(row);
    });
    list.scrollTop = scroll;
  }
  drawPreview() {
    if (!this.panel) return;
    const track = this.preview.track;
    this.$(".ma-preview").hidden = !track;
    this.$(".ma-preview-seek").scrubbing = null;
    this.$(".ma-audition").replaceChildren();
    if (track) this.$(".ma-audition").append(icon("headphones"),label(track),
      button("Остановить предпрослушивание",()=>this.preview.stop(),"close"));
    this.markRows();
    this.tick();
    if (this.fullSize) this.setPosition({height:track ? 200 : 143});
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
    if (audio) update("preview",audio.currentTime,audio.duration,!this.preview.seekable);
  }
  drawDeck() {
    if (!this.panel) return;
    const {air,q} = this;
    const info = el("div",null,"ma-label");
    const status = el("small",this.busy ? "Подождите…" : !air.active ? "Эфир выключен" :
      air.paused ? "Пауза" : "В эфире","ma-live");
    info.append(status,el("strong",q.current?.title || (air.active ? "Music Atlas" : "Выберите трек")));
    const next = q.upcoming[0]?.title;
    info.append(el("small",next ? "Далее · "+next : q.current?.artist || ""));
    this.$(".ma-current").replaceChildren(cover(q.current),info);
    this.$(".ma-deck").classList.toggle("ma-active",air.active && !air.paused);
    this.levels();
    this.$(".ma-transport").replaceChildren(
      button("Предыдущий",()=>this.transition("previous"),"previous",null,"",!q.history.length || this.busy),
      button(!air.active ? "Начать очередь" : air.paused ? "Продолжить" : "Пауза",
        ()=>air.active ? this.run(()=>air.pause()) : this.transition("next"),
        !air.active || air.paused ? "play" : "pause",null,"ma-primary",this.busy || !air.active && !q.upcoming.length),
      button("Следующий",()=>this.transition("next"),"next",null,"",!q.upcoming.length || this.busy),
      button("Стоп",()=>this.stop(),"stop",null,"",!air.active && !this.busy));
    this.markRows();
    this.tick();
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
    if (this.q.upcoming.length) this.transition("next");
    else this.stop();
  }
  transition(action,tracks) {
    const plan = this.q.plan(action,tracks);
    if (!plan) return;
    return this.run(async()=>{
      if (!this.editor) this.preview.stop();
      await this.air.start(plan.current);
      Object.assign(this.q,plan);
      this.qpage = 0;
    });
  }
  stop() {
    if (this.busy) { this.stopRequested = true; this.air.cancel(); return; }
    return this.run(async()=>{ await this.air.stop(); this.q.stop(); });
  }
}
