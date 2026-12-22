import {fold,search} from "./catalog.mjs";
import {requireGM} from "./air.mjs";
import {organize,libraryStore,changeFolder,folderPath,inside,scanFolder,compareScan,dataPath,UNSORTED} from "./library.mjs";

function element(tag,text,cls) {
  const node=document.createElement(tag);
  if (text!=null) node.textContent=text;
  if (cls) node.className=cls;
  return node;
}
function action(text,fn,disabled=false,cls="") {
  const b=element("button",null,cls);
  b.append(element("span",text));
  b.type="button";
  b.title=text;
  b.disabled=disabled;
  b.onclick=async()=>{
    try { requireGM(); await fn(); }
    catch (e) { ui.notifications.error("Music Atlas · "+e.message); }
  };
  return b;
}
function select(label, options, value, change) {
  const input=element("select");
  input.setAttribute("aria-label",label);
  for (const [key,text] of options) input.add(new Option(text,key,false,key===value));
  input.onchange=()=>change(input.value);
  return input;
}
function field(name,value,fn) {
  const input=element("input");
  input.placeholder=name;
  input.setAttribute("aria-label",name);
  input.value=value;
  input.oninput=()=>fn(input.value);
  return input;
}

export class Editor {
  tab="Папки";
  path="";
  dest="";
  query="";
  page=0;
  selected=new Set();
  undo=[];
  skipped=[];
  sortPath=null;
  constructor(player) {
    this.player=player;
    if (player.config.standalone && !player.edits.root) this.tab="My Music";
    this.state=structuredClone(player.edits);
    this.view=player.catalog;
    this.box=element("div",null,"ma-editor");
    this.box.tabIndex=-1;
    this.box.onkeydown=e=>{
      if (!game.user.isGM || this.saving) return;
      if (e.key==="Escape") {
        e.stopPropagation();
        this.close();
      } else if (this.tab==="Разбор" && /^[1-9]$/.test(e.key) &&
          !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey &&
          !e.target.closest("input,textarea,select,[contenteditable=true]")) {
        const path=this.state.pins[Number(e.key)-1];
        if (path && this.current) {
          e.preventDefault();
          e.stopPropagation();
          this.assign(path);
        }
      }
    };
    player.$(".ma-work").append(this.box);
    player.panel.classList.add("ma-editing");
    for (const node of this.box.parentElement.children) if (node!==this.box) node.inert=true;
    this.render();
  }
  close(force=false) {
    if (!force && (this.saving || this.undo.length && !confirm("Закрыть без сохранения правок?"))) return;
    this.player.preview.stop();
    this.player.panel?.classList.remove("ma-editing");
    for (const node of this.box.parentElement.children) node.inert=false;
    this.box.remove();
    this.player.editor=null;
  }
  async save() {
    this.saving=true;
    this.box.inert=true;
    try {
      const saved=await libraryStore(this.player.editKey,this.state);
      this.player.applyEdits(saved);
      if (this.box.isConnected) this.close(true);
    } finally { this.saving=false; this.box.inert=false; }
  }
  edit(fn) {
    const next=structuredClone(this.state);
    fn(next);
    this.undo.push(this.state);
    if (this.undo.length>25) this.undo.shift();
    this.state=next;
    this.view=organize(this.player.source,next);
    this.selected.clear();
    this.render();
  }
  render() {
    const tabs=element("div",null,"ma-edbar");
    for (const tab of ["Папки","My Music","Разбор","Скрытые"]) {
      tabs.append(action(tab,()=>{
        this.player.preview.stop();
        this.tab=tab;
        this.selected.clear();
        this.skipped=[];
        this.query="";
        this.page=0;
        this.render();
      },false,this.tab===tab ? "ma-primary" : ""));
    }
    tabs.append(action("Закрыть",()=>this.close(),false,"ma-push"));
    this.body=element("div",null,"ma-edbody ma-scroll");
    const footer=element("div",null,"ma-edbar");
    const warning=this.view.unmatched.size;
    const message=warning ? "Без совпадений · "+warning : this.undo.length ? "Есть правки" : "Только в этом браузере";
    const status=element("small",message);
    if (warning) status.title="Для этих путей сохранены правки, но нет треков. Привязка сохранится до их возвращения.";
    footer.append(status,action("Предыдущая версия",async()=>{
      const prev=await libraryStore(this.player.editKey,null,true);
      if (!prev) throw Error("Нет предыдущей версии");
      if (this.box.isConnected && confirm("Открыть предыдущую версию для проверки?")) {
        this.edit(s=>Object.assign(s,prev,{revision:this.state.revision}));
      }
    },!this.state.revision,"ma-push"),action("Отменить",()=>{
      this.state=this.undo.pop();
      this.view=organize(this.player.source,this.state);
      this.selected.clear();
      this.skipped=[];
      this.player.preview.stop();
      this.render();
    },!this.undo.length),action("Сохранить",()=>this.save(),!this.undo.length,"ma-primary"));
    this.box.replaceChildren(tabs,this.body,footer);
    if (this.tab==="My Music") this.personal();
    else if (this.tab==="Разбор") this.sort();
    else this.folders();
    this.box.focus({preventScroll:true});
  }
  options() {
    return [...this.view.folders.keys()].filter(Boolean).map(p=>[p,p.replaceAll("/"," / ")]);
  }
  folders() {
    const hidden=this.tab==="Скрытые";
    if (!this.view.folders.has(this.path)) this.path="";
    if (!this.view.folders.has(this.dest)) this.dest="";
    const options=this.options();
    const controls=element("div",null,"ma-edbar");
    const list=element("div",null,"ma-edlist");
    const tools=element("div",null,"ma-edbar");
    const bottom=element("div",null,"ma-edbar");
    if (!hidden) {
      const manage=element("div",null,"ma-edbar");
      const choose=select("Исходная папка",[["","Все папки"],...options],this.path,p=>{
        this.path=p;
        this.page=0;
        this.selected.clear();
        this.render();
      });
      const editFolder=mode=>{
        const current=this.path;
        const remove=mode==="remove";
        if (remove && !confirm("Убрать папку вместе с подпапками? Треки останутся в «Неразобранном». Файлы на диске не изменятся.")) return;
        const value=remove ? "" : prompt(mode==="new" ? "Новая папка или путь через /" : "Новый путь папки",
          mode==="new" ? (current ? current+"/" : "") : current);
        if (value==null) return;
        const to=remove ? null : folderPath(value);
        this.edit(state=>{
          if (mode==="new") {
            if (this.view.folders.has(to)) throw Error("Папка уже существует");
            state.folders.add(to);
          } else changeFolder(state,this.view,current,to);
          this.path=to ?? UNSORTED;
          this.page=0;
        });
      };
      const fixed=!this.path || this.path==="My Music" || this.path===UNSORTED;
      manage.append(choose,action("+ Папка",()=>editFolder("new")),
        action("Переименовать",()=>editFolder("rename"),fixed),action("Удалить",()=>editFolder("remove"),fixed));
      this.body.append(manage);
    }
    const input=field("Найти трек",this.query,v=>{this.query=v; this.page=0; draw();});
    input.type="search";
    this.body.append(controls,tools,list,bottom);
    const hide=()=>this.edit(state=>{
      for (const id of this.selected) hidden ? state.hidden.delete(id) : state.hidden.add(id);
    });
    const target=select("Куда перенести",[["","Куда перенести…"],...options],this.dest,p=>{this.dest=p; refresh();});
    const move=action("Перенести",()=>this.edit(state=>{
      for (const id of this.selected) state.moves.set(id,this.dest);
      state.folders.add(this.dest);
    }));
    const hideButton=action(hidden ? "Вернуть" : "Скрыть",hide);
    const clear=action("Снять выбор",()=>{this.selected.clear(); draw();});
    const counter=element("small");
    const refresh=()=>{
      counter.textContent="Выбрано · "+this.selected.size;
      move.disabled=!this.selected.size || !this.dest;
      clear.disabled=hideButton.disabled=!this.selected.size;
    };
    if (!hidden) tools.append(target,move);
    tools.append(hideButton,clear,counter);
    const tracks=hidden ? this.view.all.filter(t=>this.state.hidden.has(t.path)) : this.view.folders.get(this.path).all;
    const allButton=action("",()=>{});
    controls.append(input,allButton);
    const draw=()=>{
      const rows=search(tracks,this.query);
      const pages=Math.max(1,Math.ceil(rows.length/40));
      this.page=Math.min(pages-1,this.page);
      allButton.firstChild.textContent=allButton.title="Выбрать все ("+rows.length+")";
      allButton.disabled=!rows.length;
      allButton.onclick=()=>{
        for (const t of rows) this.selected.add(t.path);
        draw();
      };
      list.replaceChildren();
      for (const track of rows.slice(this.page*40,this.page*40+40)) {
        const row=element("div",null,"ma-edrow");
        const label=element("label");
        const check=element("input");
        check.type="checkbox";
        check.checked=this.selected.has(track.path);
        check.onchange=()=>{
          if (check.checked) this.selected.add(track.path);
          else this.selected.delete(track.path);
          refresh();
        };
        label.append(check,element("strong",track.title),element("small",track.group));
        row.append(label,action("Прослушать",()=>this.player.preview.play(track)));
        list.append(row);
      }
      if (!rows.length) list.append(element("p",hidden ? "Скрытых треков нет" : "Нет треков"));
      bottom.replaceChildren(action("Назад",()=>{this.page--;draw();},!this.page),
        element("small",(this.page+1)+" / "+pages),action("Дальше",()=>{this.page++;draw();},this.page+1>=pages));
      refresh();
      this.body.scrollTop=0;
    };
    draw();
  }
  personal() {
    const root=field("Папка в Data",this.state.root || "My Music",()=>result.replaceChildren());
    const row=element("div",null,"ma-edbar"), result=element("div",null,"ma-diff");
    const picker=()=>foundry.applications.apps.FilePicker;
    const choose=action("Выбрать",()=>{
      const Picker=picker();
      const dialog=new Picker({type:"folder",activeSource:"data",current:root.value,callback:value=>{
        try { root.value=dataPath(value); result.replaceChildren(); }
        catch(e) { ui.notifications.error(e.message); }
      }});
      dialog.render({force:true});
    });
    const scan=action("Обновить папку",async()=>{
      const path=root.value.trim().replace(/\/$/,"");
      const state=this.state;
      const status=element("p","Читаю папку…");
      result.replaceChildren(status);
      scan.disabled=choose.disabled=root.disabled=true;
      try {
        const files=await scanFolder(path,dir=>{
          if (!status.isConnected) throw Error("Проверка отменена");
          requireGM();
          return picker().browse("data",dir);
        },n=>{status.textContent="Проверяю папку № "+n;});
        if (!status.isConnected || state!==this.state) return;
        const diff=compareScan(this.player.source,state,files);
        status.textContent="Новых · "+diff.added.length+"   Пропало · "+diff.lost.length+"   Уже в каталоге · "+diff.duplicates;
        const apply=action("Применить",()=>{
          if (diff.lost.length && !confirm("Убрать из индекса отсутствующие треки ("+diff.lost.length+")? Файлы на диске не изменятся.")) return;
          this.edit(s=>{s.root=path; s.personal=diff.personal;});
        },false,"ma-primary");
        result.append(apply);
        for (const [label,paths] of [["Добавятся",diff.added],["Пропали",diff.lost]]) {
          if (!paths.length) continue;
          const details=element("details");
          details.append(element("summary",label+" · "+paths.length));
          details.ontoggle=()=>{
            if (details.open && details.children.length===1)
              for (const p of paths) details.append(element("p",p));
          };
          result.append(details);
        }
      } catch (e) {
        if (status.isConnected) status.textContent="Индекс сохранён без изменений. "+e.message;
      } finally { scan.disabled=choose.disabled=root.disabled=false; }
    },false,"ma-primary");
    row.append(root,choose,scan);
    this.body.append(element("h3","My Music · "+this.state.personal.length+" треков"),
      element("p","Добавьте музыку в папку Foundry Data через проводник. Укажите её здесь и обновите индекс. Будут проверены имена файлов и подпапки только внутри выбранной папки."),row,result);
  }
  sort() {
    const options=this.options();
    if (this.sortPath===null) this.sortPath=options.find(([p])=>fold(p).includes("неожидан"))?.[0] || this.path || "";
    const origin=this.sortPath;
    const source=element("div",null,"ma-edbar");
    if (origin && !this.view.folders.has(origin)) options.unshift([origin,origin]);
    source.append(element("small","Разобрать"),select("Папка для разбора",[["","Выберите папку"],...options],origin,p=>{
      this.sortPath=p; this.skipped=[]; this.player.preview.stop(); this.sort();
    }));
    const rows=origin ? this.view.folders.get(origin)?.all ?? [] : [];
    const skipped=new Set(this.skipped);
    this.current=rows.find(t=>!skipped.has(t.path));
    const remaining=rows.reduce((n,t)=>n+!skipped.has(t.path),0);
    const card=element("div",null,"ma-sort-card");
    card.append(element("small","Осталось · "+remaining+"   Пропущено · "+this.skipped.length),
      element("h2",this.current?.title ?? (origin ? "Разбор завершён" : "Выберите папку")),element("p",this.current?.group ?? ""));
    const row=element("div",null,"ma-edbar");
    row.append(action("Назад",()=>{
      this.skipped.pop(); this.sort(); this.fragment();
    },!this.skipped.length),action("С середины",()=>this.fragment(),!this.current,"ma-primary"),
      action("Пропустить",()=>{
        this.skipped.push(this.current.path); this.sort(); this.fragment();
      },!this.current));
    card.append(row);
    const pins=element("div",null,"ma-pins");
    const targets=options.filter(([p])=>!origin || !inside(p,origin));
    for (const [i,path] of this.state.pins.entries()) {
      const pair=element("div",null,"ma-edbar");
      const b=action((i+1)+" · "+path,()=>this.assign(path),!this.current || !!origin && inside(path,origin));
      pair.append(b,action("×",()=>this.edit(s=>s.pins.splice(i,1))));
      pins.append(pair);
    }
    const add=element("div",null,"ma-edbar");
    const free=targets.filter(([p])=>!this.state.pins.includes(p));
    const dest=select("Закрепить категорию",free,free[0]?.[0],()=>{});
    add.append(dest,action("Закрепить",()=>this.edit(s=>s.pins.push(dest.value)),
      !free.length || this.state.pins.length>=9));
    this.body.classList.add("ma-sorting");
    this.body.replaceChildren(source,card,pins,add,element("p","Клавиши 1–9 переносят трек в закреплённую папку. Следующий фрагмент слышит только ГМ."));
    this.box.focus({preventScroll:true});
  }
  async fragment() {
    const preview=this.player.preview;
    preview.stop();
    const track=this.current;
    if (!track) return;
    await preview.play(track);
    if (preview.track!==track) return;
    const duration=preview.audio.duration;
    if (Number.isFinite(duration) && preview.seekable) {
      try { preview.seek(duration/2); } catch { /* play from start if the server can't seek */ }
    }
  }
  assign(dest) {
    if (!this.current || this.saving || this.sortPath && inside(dest,this.sortPath)) return;
    // Keep an empty source selectable after its last track is sorted.
    const {path}=this.current;
    this.edit(s=>{
      s.moves.set(path,dest);
      s.folders.add(dest);
      if (this.sortPath) s.folders.add(this.sortPath);
    });
    this.fragment();
  }
}
