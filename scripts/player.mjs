import { Queue, shuffled } from "./queue.mjs";
import { Air, Preview, requireGM, route } from "./air.mjs";
import { arrays, importRows, index, rootPath, search } from "./catalog.mjs";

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
const icons = {
  "▶": "M6 4v16l13-8z", "Ⅱ": "M5 4h5v16H5z M14 4h5v16h-5z",
  "■": "M5 5h14v14H5z", "⏮": "M4 4h3v16H4z M20 4v16L8 12z",
  "⏭": "M17 4h3v16h-3z M4 4v16l12-8z",
  "🎧": "M2 12a10 10 0 0120 0v6a3 3 0 01-3 3h-3v-9h4a8 8 0 00-16 0h4v9H5a3 3 0 01-3-3z"
};
function button(label, fn, title = label, disabled = false, cls) {
  const node = el("button", label, cls);
  if (Object.hasOwn(icons,label)) {
    node.innerHTML = '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="' + icons[label] + '"/></svg>';
  }
  node.type = "button";
  node.title = title;
  node.setAttribute("aria-label", title);
  node.disabled = disabled;
  node.onclick = fn;
  return node;
}
function cover(track) {
  const box = el("span", "♫", "ma-art");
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
  const extra = [track.artist, track.album, track.group].filter(Boolean).join(" · ");
  box.append(el("strong", track.title), el("small", extra));
  box.title = track.title + "\n" + extra;
  return box;
}
const time = t => Number.isFinite(t) && t >= 0 ?
  Math.floor(t/60) + ":" + String(Math.floor(t%60)).padStart(2, "0") : "–:––";
const error = message => ui.notifications.error("Music Atlas · " + message);

class Player extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {id:"music-atlas", window:{ title:"Music Atlas", resizable:true },
    position:{width:1120, height:710}};
  key = ["music-atlas", game.world.id, game.user.id].join(":");
  q = new Queue();
  air = new Air(doc => this.finished(doc), error);
  preview = new Preview(() => this.drawPreview(), error);
  expanded = new Set([""]);
  page = 0;
  qpage = 0;
  busy = false;
  recursive = false;
  query = "";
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
    const panel = el("div", null, "ma-panel");
    panel.innerHTML = `
      <div class="ma-mixer">
        <div class="ma-current"></div>
        <div><div class="ma-transport"></div><div class="ma-meter">
          <small class="ma-at"></small><progress max="1" value="0"></progress><small class="ma-total"></small>
        </div></div>
        <div class="ma-levels">
          <label>Эфир <input class="ma-volume" type="range" min="0" max="1" step=".01"></label>
          <label>ГМ <input class="ma-private" type="range" min="0" max="1" step=".01"></label>
          <div class="ma-preview"></div>
        </div>
      </div>
      <details class="ma-config"><summary>Библиотека · путь и поля</summary>
        <div class="ma-path"><label>Папка в Data <input class="ma-root"></label>
          <label>Индекс внутри папки <input class="ma-index"></label>
          <button type="button" class="ma-fetch">Прочитать JSON</button></div>
        <div class="ma-mapping"></div>
      </details>
      <div class="ma-status" role="status"></div>
      <div class="ma-columns">
        <section><h3>Папки</h3><div class="ma-tree ma-scroll"></div></section>
        <section>
          <input type="search" class="ma-search" placeholder="Поиск в папке · название, исполнитель, альбом…" aria-label="Поиск в папке">
          <div class="ma-scope"></div><div class="ma-actions"></div>
          <div class="ma-results ma-scroll"></div><div class="ma-pages"></div>
        </section>
        <section><div class="ma-queue-head"></div><div class="ma-queue ma-scroll"></div><div class="ma-qpages"></div></section>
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
    const cfg = JSON.parse(this.read("config") || "null");
    $(".ma-root").value = cfg?.root ?? "_RPG_Sorted";
    $(".ma-index").value = cfg?.file ?? "MusicAtlas/catalog.json";
    $(".ma-fetch").onclick = () => this.load();
    $(".ma-search").value = this.query;
    $(".ma-search").oninput = e => {
      this.query = e.target.value;
      this.page = 0;
      this.drawResults();
    };
    $(".ma-private").value = this.preview.volume;
    $(".ma-private").oninput = e => {
      this.preview.volume = +e.target.value;
      if (this.preview.audio) this.preview.audio.volume = this.preview.volume;
    };
    $(".ma-volume").onchange = e => this.run(() => this.air.setVolume(+e.target.value));
    if (this.catalog) this.drawLibrary();
    else this.load(cfg);
    this.drawDeck();
    this.drawPreview();
    this.drawQueue();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 400);
  }
  _onClose(options) {
    clearInterval(this.timer);
    this.request?.abort();
    this.preview.stop();
    this.panel = null;
    super._onClose(options);
  }
  async load(cfg) {
    if (this.busy) return;
    if (this.air.active && this.catalog) return error("Остановите эфир перед сменой библиотеки");
    const $ = this.$;
    const root = $(".ma-root").value.trim();
    const file = $(".ma-index").value.trim();
    this.request?.abort();
    const controller = this.request = new AbortController();
    $(".ma-status").textContent = "Читаю каталог…";
    $(".ma-mapping").replaceChildren();
    try {
      requireGM();
      const url = route(rootPath(root) + "/" + rootPath(file));
      const response = await fetch(url,{signal:controller.signal, cache:"no-cache", redirect:"error"});
      if (!response.ok) throw Error("Нет доступа к каталогу · HTTP " + response.status);
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (cfg?.map) this.accept(data, cfg);
      else this.mapFields(data, {root, file});
    } catch (e) {
      if (controller.signal.aborted) return;
      $(".ma-config").open = true;
      $(".ma-status").textContent = e.message + " · Проверьте путь к JSON.";
    }
  }
  mapFields(data, cfg) {
    const lists = arrays(data);
    if (!lists.size) throw Error("Требуется JSON со списком записей на верхнем уровне");
    const box = this.$(".ma-mapping");
    this.$(".ma-config").open = true;
    this.$(".ma-status").textContent = "Выберите поля. Пути аудио и WebP должны идти от указанной папки в Data.";
    const select = (name, keys) => {
      const field = el("label",name), input = el("select");
      for (const k of keys) input.add(new Option(k || "—",k));
      field.append(input);
      box.append(field);
      return input;
    };
    const list = select("Список",lists.keys());
    const render = () => {
      box.replaceChildren(list.parentElement);
      const keys = ["", ...new Set(lists.get(list.value).slice(0,200).flatMap(r => Object.keys(r ?? {})))];
      const fields = Object.entries({file:"Аудио *",title:"Название",artist:"Исполнитель",album:"Альбом",
        folder:"Папка",category:"Категория",cover:"WebP"}).map(([k,name])=>[k,select(name,keys)]);
      box.append(button("Применить", () => {
        const map = Object.fromEntries(fields.map(([k,input]) => [k,input.value]));
        try { this.accept(data, {...cfg,map:{...map,list:list.value}}); } catch (e) { error(e.message); }
      }));
    };
    list.onchange = render;
    render();
  }
  accept(data, cfg) {
    if (this.busy || this.air.active && this.catalog) throw Error("Сначала остановите эфир");
    const catalog = index(importRows(data,cfg.map),cfg.root);
    this.preview.stop();
    this.catalog = catalog;
    this.node = catalog.tree;
    this.recursive = true;
    this.page = this.qpage = 0;
    this.queueKey = "queue:" + cfg.root + "/" + cfg.file;
    this.q = new Queue();
    try { this.q.restore(this.read(this.queueKey),catalog.tree.all); }
    catch { ui.notifications.warn("Music Atlas · Не удалось восстановить очередь"); }
    const current = this.air.recover();
    this.q.current = catalog.tree.all.find(t => t.path === current) ?? null;
    this.write("config", JSON.stringify(cfg));
    this.$(".ma-config").open = false;
    this.$(".ma-mapping").replaceChildren();
    this.drawLibrary();
    this.drawQueue();
    this.drawDeck();
  }
  drawLibrary() {
    const {tree,skipped,missing} = this.catalog;
    this.$(".ma-status").textContent = tree.all.length.toLocaleString("ru") + " треков · без обложки " +
      missing + " · пропущено " + skipped;
    const view = this.$(".ma-tree");
    const before = view.scrollTop;
    view.replaceChildren();
    const add = (node,depth) => {
      const row = el("div",null,"ma-folder");
      row.style.paddingInlineStart = (depth * 12) + "px";
      const expanded = this.expanded.has(node.path);
      const toggle = button(expanded ? "▾" : "▸", () => {
        if (expanded) this.expanded.delete(node.path); else this.expanded.add(node.path);
        this.drawLibrary();
      }, (expanded ? "Свернуть " : "Раскрыть ") + node.name, !node.children.size);
      toggle.setAttribute("aria-expanded",String(expanded));
      const choose = button(node.name, () => {
        this.node = node;
        this.expanded.add(node.path);
        this.recursive = !node.direct.length;
        this.query = this.$(".ma-search").value = "";
        this.page = 0;
        this.drawLibrary();
      },node.path || node.name);
      row.append(toggle,choose,el("small",node.all.length));
      row.classList.toggle("selected",node===this.node);
      view.append(row);
      if (expanded) for (const child of node.children.values()) add(child,depth+1);
    };
    add(tree,0);
    view.scrollTop = before;
    this.drawResults();
  }
  paginate(list, field, target, render) {
    const total = Math.max(1,Math.ceil(list.length/PAGE));
    const page = this[field] = Math.min(this[field],total-1);
    const change = d => { this[field]+=d; render(); };
    this.$(target).replaceChildren(button("‹",()=>change(-1),"Назад",!page),
      el("small",(page+1)+" / "+total+" · "+list.length), button("›",()=>change(1),"Дальше",page+1>=total));
    return list.slice(page*PAGE,(page+1)*PAGE);
  }
  drawResults() {
    const node = this.node;
    if (!node) return;
    const scope = this.$(".ma-scope");
    const select = el("select");
    select.setAttribute("aria-label","Охват папки");
    select.add(new Option("Только эта папка ("+node.direct.length+")","direct"));
    select.add(new Option("Включая подпапки ("+node.all.length+")","all"));
    select.value = this.recursive ? "all" : "direct";
    select.onchange = () => { this.recursive = select.value === "all"; this.page=0; this.drawResults(); };
    scope.replaceChildren(el("strong",node.path || node.name),select);
    const tracks = search(this.recursive ? node.all : node.direct,this.query);
    const replace = items => {
      if (this.q.upcoming.length && !confirm("Заменить оставшуюся очередь и начать воспроизведение?")) return;
      this.transition("folder",items);
    };
    this.$(".ma-actions").replaceChildren(
      button("По порядку",()=>replace(tracks),"По порядку",!tracks.length,"ma-primary"),
      button("Случайно",()=>replace(shuffled(tracks)),"Случайно",!tracks.length),
      button("+ В очередь",()=>this.enqueue(tracks),"Добавить в очередь",!tracks.length),
      el("small",tracks.length+" тр."));
    const view = this.$(".ma-results");
    view.replaceChildren();
    if (!tracks.length) view.append(el("p","Нет треков. Проверьте охват папки или поиск."));
    for (const track of this.paginate(tracks,"page",".ma-pages",()=>this.drawResults())) {
      const row = el("div",null,"ma-row");
      row.append(cover(track),label(track),
        button("🎧",()=>this.preview.play(track),"Предпрослушать только ГМу"),
        button("+",()=>this.enqueue([track]),"В конец очереди"),
        button("▶",()=>this.transition("play",[track]),"Включить игрокам",false,"ma-primary"));
      view.append(row);
    }
    view.scrollTop = 0;
  }
  enqueue(items) {
    if (this.busy) return;
    this.q.upcoming = this.q.upcoming.concat(items);
    this.changed();
  }
  changed() {
    if (this.queueKey) this.write(this.queueKey, this.q.save());
    this.drawDeck();
    this.drawQueue();
  }
  drawQueue() {
    if (!this.panel) return;
    const items = this.q.upcoming;
    this.$(".ma-queue-head").replaceChildren(el("h3","Очередь · "+items.length),
      button("Очистить",()=>{
        if (this.busy || !confirm("Убрать все треки из очереди? Эфир продолжится.")) return;
        this.q.upcoming = [];
        this.changed();
      },"Очистить",!items.length));
    const list = this.$(".ma-queue");
    const scroll = list.scrollTop;
    list.replaceChildren();
    if (!items.length) list.append(el("p","Добавьте треки кнопкой +. Эфир продолжится без изменений."));
    this.paginate(items,"qpage",".ma-qpages",()=>{ list.scrollTop=0; this.drawQueue(); }).forEach((track,n)=>{
      const i = this.qpage*PAGE+n;
      const move = dest => {
        if (this.busy) return;
        this.q.edit(i,dest);
        if (dest !== null) this.qpage = Math.floor(dest/PAGE);
        this.changed();
      };
      const row = el("div",null,"ma-queued");
      const actions = el("div",null,"ma-buttons");
      actions.append(button(i ? "Следующим" : "Далее",()=>move(0),"Сделать следующим",!i),
        button("↑",()=>move(i-1),"Выше",!i),button("↓",()=>move(i+1),"Ниже",i===items.length-1),
        button("×",()=>move(null),"Убрать"));
      row.append(label(track),actions);
      list.append(row);
    });
    list.scrollTop = scroll;
  }
  drawPreview() {
    if (!this.panel) return;
    const track = this.preview.track;
    this.$(".ma-preview").replaceChildren(track ?
      button("■  "+track.title,()=>this.preview.stop(),"Остановить предпрослушивание") :
      el("small","🎧 Только для ГМа"));
  }
  tick() {
    if (!this.panel) return;
    const {elapsed, duration} = this.air;
    this.$(".ma-at").textContent = time(elapsed);
    this.$(".ma-total").textContent = duration ? time(duration) : "–:––";
    this.$("progress").value = duration ? elapsed/duration : 0;
  }
  drawDeck() {
    if (!this.panel) return;
    const {air,q} = this;
    const info = el("div",null,"ma-label");
    info.append(el("small",this.busy ? "Подождите…" : !air.active ? "Эфир выключен" :
      air.paused ? "Пауза" : "В эфире","ma-live"),q.current ? label(q.current) :
      el("strong",air.active ? "Music Atlas" : "Выберите трек"));
    this.$(".ma-current").replaceChildren(cover(q.current),info);
    this.$(".ma-volume").value = air.volume;
    this.$(".ma-transport").replaceChildren(
      button("⏮",()=>this.transition("previous"),"Предыдущий",!q.history.length || this.busy),
      button(!air.active || air.paused ? "▶" : "Ⅱ",
        ()=> air.active ? this.run(()=>air.pause()) : this.transition("next"),
        !air.active ? "Начать очередь" : air.paused ? "Продолжить" : "Пауза",
        this.busy || !air.active && !q.upcoming.length,"ma-primary"),
      button("⏭",()=>this.transition("next"),"Следующий",!q.upcoming.length || this.busy),
      button("■",()=>this.stop(),"Стоп",!air.active && !this.busy));
    this.tick();
  }
  async run(fn) {
    if (this.busy) return;
    this.busy = true;
    this.drawDeck();
    try { await fn(); }
    catch (e) {
      if (!this.air.active && this.q.current) this.q.stop();
      if (!this.stopRequested) error(e.message);
    } finally {
      this.busy = false;
      this.changed();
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
      this.preview.stop();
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
