import {icon,cover} from "./ui.mjs";
import {fold,search} from "./catalog.mjs";
import {requireGM,route} from "./air.mjs";
import {organize,libraryStore,changeFolder,folderPath,inside,scanFolder,compareScan,compareCatalog,dataPath,duplicateGroups,UNSORTED} from "./library.mjs";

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
function field(name,value,fn) {
  const input=element("input");
  input.placeholder=name;
  input.setAttribute("aria-label",name);
  input.value=value;
  input.oninput=()=>fn(input.value);
  return input;
}

// Only initiated by the GM for a specific group. Read one local file at a time.
async function fileHash(path,signal) {
  requireGM();
  if (!crypto.subtle) throw Error("Для сверки откройте Foundry через HTTPS или localhost");
  const url=new URL(route(path),location.href);
  if (url.origin!==location.origin) throw Error("Сверка доступна только для файлов Foundry");
  const response=await fetch(url,{signal,redirect:"error",cache:"no-cache"});
  if (response.status!==200 || /^(text\/|application\/json)/i.test(response.headers.get("content-type")))
    throw Error("Файл недоступен · HTTP "+response.status);
  const data=await response.arrayBuffer();
  if (!data.byteLength) throw Error("Пустой файл");
  const digest=await crypto.subtle.digest("SHA-256",data);
  signal.throwIfAborted();
  return new Uint8Array(digest).join(",");
}

export class Editor {
  matchBy="title";
  path="";
  query="";
  page=0;
  selected=new Set();
  undo=[];
  skipped=[];
  sortPath=null;
  get canSwitch() {
    return this.tab==="Настройки" && !this.undo.length && !this.saving;
  }
  constructor(player,tab) {
    this.player=player;
    this.tab=tab;
    this.config=player.$(".ma-config");
    this.path=player.node?.path || "";
    this.state=structuredClone(player.edits);
    this.view=player.catalog;
    this.box=element("div",null,"ma-editor");
    this.box.tabIndex=-1;
    this.box.onkeydown=e=>{
      if (!game.user.isGM || this.saving) return;
      if (e.key==="Escape") {
        e.stopPropagation();
        if(this.dialog) this.dismiss(); else this.close();
      } else if (!this.dialog && this.tab==="Разбор" && /^[1-9]$/.test(e.key) &&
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
    for (const node of this.box.parentElement.children) if (node!==this.box && node!==this.config) node.inert=true;
    this.render();
  }
  close(force=false) {
    if (!force && (this.saving || this.undo.length && !confirm("Закрыть без сохранения правок?"))) return;
    this.comparison?.abort();
    if (this.tab!=="Настройки") this.player.preview.stop();
    this.config.hidden=true;
    this.box.parentElement.append(this.config);
    this.player.panel?.classList.remove("ma-editing");
    for (const node of this.box.parentElement.children) node.inert=false;
    this.box.remove();
    this.player.editor=null;
    this.player.$(".ma-manage").focus({preventScroll:true});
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
    this.comparison?.abort();
    const tabs=element("div",null,"ma-edbar ma-tabs");
    for (const tab of ["Настройки","Каталог","Папки","Дубликаты","Разбор","Скрытые"]) {
      const link=action(tab,()=>{
        if (this.tab===tab) return;
        this.player.preview.stop();
        this.tab=tab;
        this.selected.clear();
        this.skipped=[];
        this.sortSession=null;
        this.extra=false;
        this.query="";
        this.page=0;
        this.render();
      },!this.view && tab!=="Настройки",this.tab===tab ? "ma-primary" : "");
      if (tab===this.tab) link.setAttribute("aria-current","page");
      tabs.append(link);
    }
    const close=action("Закрыть",()=>this.close(),false,"ma-push");
    close.setAttribute("aria-label","Закрыть");
    close.replaceChildren(icon("close"));
    tabs.append(close);
    this.body=element("div",null,"ma-edbody ma-scroll");
    const settings=this.tab==="Настройки";
    this.config.hidden=!settings;
    this.config.querySelector(".ma-library-fields").disabled=!!this.undo.length;
    this.config.querySelector(".ma-config-lock").hidden=!this.undo.length;
    this.body.hidden=settings;
    this.box.replaceChildren(tabs,this.config,this.body);
    this.box.focus({preventScroll:true});
    if (this.canSwitch) return;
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
    this.box.append(footer);
    if (settings) return;
    if (this.tab==="Дубликаты") this.duplicates();
    else if (this.tab==="Каталог") this.scanTab();
    else if (this.tab==="Разбор") this.sort();
    else this.folders();
  }
  dismiss() {
    this.dialog?.remove();
    this.dialog=null;
    for(const node of this.box.children) node.inert=false;
    this.box.focus({preventScroll:true});
  }
  sheet(title) {
    for(const node of this.box.children) node.inert=true;
    const overlay=this.dialog=element("div",null,"ma-overlay");
    const panel=element("div",null,"ma-picker");
    panel.setAttribute("role","dialog");
    panel.setAttribute("aria-label",title);
    const head=element("div",null,"ma-edbar");
    head.append(element("h3",title),action("Закрыть",()=>this.dismiss(),false,"ma-push"));
    panel.append(head);
    overlay.append(panel);
    this.box.append(overlay);
    overlay.onclick=e=>{if(e.target===overlay) this.dismiss();};
    return panel;
  }
  // Browse one level at a time or jump straight to any path by typing.
  picker(title,options,value,change,placeholder) {
    const trigger=action(placeholder || options.find(([p])=>p===value)?.[1] || title,()=>{
      const panel=this.sheet(title);
      const input=field("Найти папку","",()=>{page=0; draw();});
      input.type="search";
      const trail=element("div",null,"ma-edbar"), results=element("div",null,"ma-scroll");
      let branch="",page=0;
      const allowed=new Map(options);
      const choose=path=>{
        trigger.querySelector("span").textContent=allowed.get(path);
        trigger.value=path;
        this.dismiss();
        change(path);
      };
      const draw=()=>{
        const terms=fold(input.value).trim().split(/\s+/);
        const searching=!!terms[0];
        const node=this.view.folders.get(branch);
        const paths=searching ? options.filter(([k])=>terms.every(t=>fold(k.replaceAll("_"," ")).includes(t))).map(([k])=>k)
          : [...node.children.values()].map(n=>n.path);
        if(!searching && !branch && allowed.has("")) paths.unshift("");
        trail.replaceChildren();
        if(!searching && branch) {
          trail.append(action("Вверх",()=>{branch=branch.split("/").slice(0,-1).join("/");page=0;draw();}),element("small",branch));
        }
        if(paths.length>50) {
          trail.append(action("Назад",()=>{page--;draw();},page===0),element("small",(page+1)+" / "+Math.ceil(paths.length/50)),
            action("Дальше",()=>{page++;draw();},(page+1)*50>=paths.length));
        }
        results.replaceChildren();
        for (const path of paths.slice(50*page,50*(page+1))) {
          const n=this.view.folders.get(path);
          const row=element("div",null,"ma-edbar");
          const title=searching ? path : path ? n.name : "Все папки";
          const select=action(title,()=>choose(path),!allowed.has(path));
          select.title=path || title;
          select.prepend(icon("folder"));
          row.append(select);
          if(path && n?.children.size) {
            const into=action("Открыть",()=>{branch=path;input.value="";page=0;draw();});
            into.append(icon("right"));
            row.append(into);
          }
          results.append(row);
        }
        if (!paths.length) results.append(element("p","Таких папок нет"));
        results.scrollTop=0;
      };
      input.onkeydown=e=>{
        if(e.key==="Enter") results.querySelector("button:not(:disabled)")?.click();
      };
      panel.append(input,trail,results);
      draw();
      input.focus();
    },!options.length,"ma-choose");
    trigger.prepend(icon("folder"));
    trigger.append(icon("down"));
    trigger.setAttribute("aria-label",title);
    trigger.value=value;
    return trigger;
  }
  options() {
    return [...this.view.folders.keys()].filter(Boolean).map(p=>[p,p.replaceAll("/"," / ")]);
  }
  folders() {
    const hidden=this.tab==="Скрытые";
    if (!this.view.folders.has(this.path)) this.path="";
    const options=this.options();
    const controls=element("div",null,"ma-edbar");
    const list=element("div",null,"ma-edlist");
    const tools=element("div",null,"ma-edbar");
    const bottom=element("div",null,"ma-edbar");
    if (!hidden) {
      const manage=element("div",null,"ma-edbar");
      const choose=this.picker("Исходная папка",[["","Все папки"],...options],this.path,p=>{
        this.path=p;
        this.page=0;
        this.selected.clear();
        this.render();
      });
      const editFolder=mode=>{
        const current=this.path;
        const remove=mode==="remove";
        if (remove && !confirm("Убрать папку вместе с подпапками? Треки останутся в «Неразобранном». Файлы на диске не изменятся.")) return;
        const commit=value=>{
          const to=remove ? null : folderPath(value);
          this.edit(state=>{
            if (mode==="new") {
              if (this.view.folders.has(to)) throw Error("Папка уже существует");
              state.folders.add(to);
            } else changeFolder(state,this.view,current,to);
            this.path=to ?? UNSORTED;
            this.page=0;
            this.dialog=null;
          });
        };
        if (remove) return commit("");
        const sheet=this.sheet(mode==="new" ? "Новая папка" : "Переименовать папку");
        const input=field("Путь папки",mode==="new" ? (current ? current+"/" : "") : current,()=>{});
        const submit=action(mode==="new" ? "Создать" : "Переименовать",()=>commit(input.value),false,"ma-primary");
        sheet.append(input,element("p","Используйте / для вложенных папок. Файлы останутся на месте."),submit);
        input.onkeydown=e=>{if(e.key==="Enter") submit.click();};
        input.focus();
        input.setSelectionRange(input.value.lastIndexOf("/")+1,input.value.length);
      };
      const personal=this.state.root && this.path===(this.state.personalName ?? "My Music");
      const fixed=!this.path || personal || this.path===UNSORTED;
      manage.append(choose,action("+ Папка",()=>editFolder("new")),
        action("Переименовать",()=>editFolder("rename"),fixed),action("Удалить",()=>editFolder("remove"),fixed));
      this.body.append(manage);
    }
    const input=field("Найти трек",this.query,v=>{this.query=v; this.page=0; draw();});
    input.type="search";
    this.body.append(controls,tools,list,bottom);
    tools.classList.add("ma-selection");
    const hide=()=>this.edit(state=>{
      for (const id of this.selected) hidden ? state.hidden.delete(id) : state.hidden.add(id);
    });
    const move=this.picker("Куда перенести",options,"",dest=>this.edit(state=>{
      for (const id of this.selected) state.moves.set(id,dest);
      state.folders.add(dest);
    }),"Перенести в…");
    const hideButton=action(hidden ? "Вернуть" : "Скрыть",hide);
    const clear=action("Снять выбор",()=>{this.selected.clear(); draw();});
    const counter=element("small");
    const refresh=()=>{
      counter.textContent="Выбрано · "+this.selected.size;
      tools.hidden=!this.selected.size;
      clear.disabled=hideButton.disabled=!this.selected.size;
    };
    if (!hidden) tools.append(move);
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
        label.append(check,cover(track),element("strong",track.title),element("small",track.group));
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
  duplicates() {
    const controls=element("div",null,"ma-edbar ma-dup-controls");
    const by=element("select");
    by.setAttribute("aria-label","Критерий совпадения");
    for (const [value,name] of [["title","Название"],["artist","Название и исполнитель"],
        ["file","Имя файла"],["path","Один путь"]]) {
      by.add(new Option(name,value,false,value===this.matchBy));
    }
    by.onchange=()=>{
      this.matchBy=by.value;
      this.page=0;
      this.render();
    };
    const groups=duplicateGroups(this.view.tree.all,this.matchBy);
    const filter=field("Поиск по совпадениям",this.query,value=>{
      this.query=value;
      this.page=0;
      draw();
    });
    filter.type="search";
    const pages=element("div",null,"ma-edbar");
    const list=element("div",null,"ma-dup-list");
    controls.append(by,filter,pages);
    this.body.append(controls,element("p",this.matchBy==="path"
      ? "Один файл указан в JSON несколько раз. Откройте его папку в Foundry или скопируйте путь от Data."
      : "Сравните файлы или откройте их папки в Foundry. «Скрыть» убирает трек из списка и оставляет файл на диске."),list);
    const draw=()=>{
      this.comparison?.abort();
      const matches=this.query.trim() ? groups.filter(g=>search(g,this.query).length) : groups;
      const size=6, total=Math.max(1,Math.ceil(matches.length/size));
      this.page=Math.min(this.page,total-1);
      pages.replaceChildren(element("small","Групп · "+matches.length));
      if (total>1) pages.append(action("Назад",()=>{this.page--;draw();},!this.page),
        element("small",(this.page+1)+" / "+total),action("Дальше",()=>{this.page++;draw();},this.page+1===total));
      list.replaceChildren();
      for (const group of matches.slice(this.page*size,(this.page+1)*size)) list.append(this.duplicateCard(group));
      if (!matches.length) list.append(element("p",groups.length ? "По запросу совпадений нет" : "Совпадений по этому критерию нет"));
      this.body.scrollTop=0;
    };
    draw();
  }
  duplicateCard(group) {
    const card=element("section",null,"ma-dup-card");
    const head=element("div",null,"ma-edbar");
    const paths=[...new Set(group.map(t=>t.path))];
    const status=element("small",paths.length===1 ? "Один путь" : "Возможный повтор");
    status.setAttribute("role","status");
    const title=this.matchBy==="file" ? decodeURIComponent(paths[0].split("/").pop()) : group[0].title;
    head.append(element("strong",title),element("small","× "+group.length),status);
    const labels=new Map();
    if (paths.length>1) {
      const check=action("Сверить файлы",async()=>{
        if (check.dataset.busy) return this.comparison?.abort();
        if (paths.length>10 && !confirm("Для сверки браузер загрузит файлы этой группы ("+paths.length+"). Продолжить?")) return;
        this.comparison?.abort();
        const controller=this.comparison=new AbortController();
        check.dataset.busy="true";
        check.firstChild.textContent="Прервать";
        labels.clear();
        try {
          const sets=new Map();
          for (const [i,path] of paths.entries()) {
            status.textContent="Проверяю "+(i+1)+" / "+paths.length;
            const hash=await fileHash(path,controller.signal);
            if (!sets.has(hash)) sets.set(hash,[]);
            sets.get(hash).push(path);
          }
          let n=0;
          for (const same of sets.values()) if (same.length>1) {
            n++;
            for (const p of same) labels.set(p,"Копия · "+n);
          }
          status.textContent=!n ? "Содержимое различается" : sets.size===1 ? "Файлы идентичны" : "Есть точные копии";
        } catch(e) {
          status.textContent=controller.signal.aborted ? "Сверка прервана" : e.message;
        } finally {
          delete check.dataset.busy;
          check.firstChild.textContent="Сверить файлы";
          for (const row of card.querySelectorAll(".ma-dup-row")) row.querySelector("small").textContent=labels.get(row.track.path) ?? "";
        }
      },false,"ma-push");
      head.append(check);
    }
    card.append(head);
    let offset=0;
    const more=action("Показать ещё",()=>show());
    const show=()=>{
      more.remove();
      for (const t of group.slice(offset,offset+20)) {
        const row=element("div",null,"ma-dup-row");
        row.track=t;
        const info=element("div");
        info.append(element("strong",[t.title,t.artist,t.album].filter(Boolean).join(" · ")),
          element("p",decodeURIComponent(t.path)));
        const listen=action("Прослушать",()=>this.player.preview.play(t));
        listen.prepend(icon("headphones"));
        listen.setAttribute("aria-label","Прослушать");
        row.append(info,element("small",labels.get(t.path)),listen);
        if (paths.length>1) row.append(action("Скрыть",()=>{
          this.player.preview.stop();
          this.edit(s=>s.hidden.add(t.path));
        }));
        const path=decodeURIComponent(t.path);
        const open=action("Открыть папку",async()=>{
          const Picker=foundry.applications.apps.FilePicker;
          const dialog=new (Picker.implementation ?? Picker)({type:"audio",activeSource:"data",current:t.path});
          await dialog.browse(path.slice(0,path.lastIndexOf("/")));
          if (!dialog.rendered) await dialog.render({force:true});
        },false,"ma-reveal");
        open.prepend(icon("folder"));
        open.setAttribute("aria-label","Открыть папку");
        open.title="Открыть папку в Foundry · Data/"+path;
        const copy=action("Скопировать путь",async()=>{
          try {
            await navigator.clipboard.writeText(path);
            copy.replaceChildren(icon("check"));
            setTimeout(()=>copy.replaceChildren(icon("copy")),1500);
          } catch {
            prompt("Скопируйте путь относительно Data",path);
          }
        });
        copy.setAttribute("aria-label","Скопировать путь");
        copy.replaceChildren(icon("copy"));
        row.append(open,copy);
        card.append(row);
      }
      offset+=20;
      if (offset<group.length) card.append(more);
    };
    show();
    return card;
  }
  scanTab() {
    const standalone=this.player.config.standalone;
    const catalog=!standalone && !this.extra;
    const source=this.player.source;
    const initial=catalog ? source.root : this.state.root || (standalone ? this.player.config.root : "") || "RPG_Music";
    const root=field("Папка в Data",initial,()=>result.replaceChildren());
    const row=element("div",null,"ma-edbar"), result=element("div",null,"ma-diff");
    result.setAttribute("role","status");
    const picker=()=>foundry.applications.apps.FilePicker;
    const choose=action("Выбрать",()=>{
      const Picker=picker();
      const dialog=new Picker({type:"folder",activeSource:"data",current:root.value,callback:value=>{
        try { root.value=dataPath(value); result.replaceChildren(); }
        catch(e) { ui.notifications.error(e.message); }
      }});
      dialog.render({force:true});
    });
    const scan=action(catalog ? "Обновить каталог" : "Обновить папку",async()=>{
      const path=root.value.trim().replace(/\/$/,"");
      const state=this.state;
      const status=element("p","Читаю папку…");
      result.replaceChildren(status);
      scan.disabled=choose.disabled=root.disabled=true;
      try {
        if (catalog && !inside(path,source.root)) throw Error("Выберите папку внутри "+source.root);
        const files=await scanFolder(path,dir=>{
          if (!status.isConnected) throw Error("Проверка отменена");
          requireGM();
          return picker().browse("data",dir);
        },n=>{status.textContent="Проверяю папку № "+n;});
        if (!status.isConnected || state!==this.state) return;
        const diff=catalog ? compareCatalog(this.view,files) : compareScan(source,state,files);
        status.textContent=catalog
          ? (diff.added.length ? "Новых треков — "+diff.added.length : "Новых треков нет")+". Уже в медиатеке — "+diff.duplicates+"."
          : "Новых · "+diff.added.length+"   Пропало · "+diff.lost.length+"   Уже в каталоге · "+diff.duplicates;
        if (catalog && !diff.added.length) return;
        const apply=action("Применить",()=>{
          if (catalog) return this.edit(s=>{s.additions=s.additions.concat(diff.added);});
          if (diff.lost.length && !confirm("Убрать из индекса отсутствующие треки ("+diff.lost.length+")? Файлы на диске не изменятся.")) return;
          this.edit(s=>{
            if (s.root!==path) s.personalName=path.split("/").at(-1);
            s.root=path;
            s.personal=diff.personal;
          });
        },false,"ma-primary");
        result.append(apply);
        for (const [label,paths] of [["Добавятся",diff.added],["Пропали",diff.lost ?? []]]) {
          if (!paths.length) continue;
          const details=element("details");
          details.append(element("summary",label+" · "+paths.length));
          let offset=0;
          const showMore=()=>{
            more.remove();
            for (const p of paths.slice(offset,offset+100)) details.append(element("p",p));
            offset+=100;
            if (offset<paths.length) details.append(more);
          };
          const more=action("Показать ещё",showMore);
          details.ontoggle=()=>{ if (details.open && !offset) showMore(); };
          result.append(details);
        }
      } catch (e) {
        if (status.isConnected) status.textContent="Индекс сохранён без изменений. "+e.message;
      } finally { scan.disabled=choose.disabled=root.disabled=false; }
    },false,"ma-primary");
    row.append(root,choose,scan);
    this.body.classList.add("ma-personal");
    if (catalog) {
      const count=this.view.additions.length;
      this.body.append(element("h2","Каталог · "+(source.tree.all.length+count).toLocaleString("ru")),
        element("p","Проверьте всю папку «"+source.root+"» или выберите подпапку с новой музыкой. Плеер предложит добавить только новые треки и сохранит все прежние записи."),
        row,result);
      const exportRow=element("div",null,"ma-edbar ma-export");
      const download=action("Скачать JSON",async()=>{
        download.disabled=true;
        try { await this.player.downloadCatalog(this.view); }
        finally { download.disabled=false; }
      });
      const cfg=this.player.config;
      exportRow.append(element("strong",count ? "Добавлено локально · "+count.toLocaleString("ru") :
        cfg.local ? "Копия в браузере" : "Каталог на сервере"),download);
      this.body.append(exportRow,element("p","«Сохранить» запишет изменения в этом браузере. «Скачать JSON» создаст копию в загрузках. Путь для замены файла на сервере — Data/"+cfg.root+"/"+cfg.file));
      const extra=action("Дополнительная папка",()=>{this.extra=true;this.render();});
      extra.prepend(icon("folder"));
      this.body.append(extra,element("p",this.state.root ? "Подключена папка Data/"+this.state.root :
        "Если часть музыки лежит вне каталога, подключите ещё одну папку без JSON."));
      return;
    }
    if (!standalone) this.body.append(action("К основному каталогу",()=>{this.extra=false;this.render();}));
    this.body.append(element("h2",(standalone ? "Папка без JSON" : "Дополнительная папка")+" · "+this.view.all.filter(t=>t.id.startsWith(":")).length),
      element("p","Укажите папку в Data и нажмите «Обновить папку». Атлас проверит её и все подпапки. Список хранится в браузере и не попадает в JSON."),row,result);
  }
  sort() {
    const options=this.options();
    const origin=this.sortPath ??= this.path || (this.view.folders.has(UNSORTED) ? UNSORTED : "");
    const node=this.view.folders.get(origin);
    if (!node) {
      this.sortPath="";
      return this.sort();
    }
    if (!this.sortSession || this.sortSession.origin!==origin) {
      // Snapshot source paths so a move to a nested folder also counts as done.
      this.sortSession={origin,groups:new Map(node.all.map(t=>[t.path,t.group]))};
      this.skipped=[];
      this.focusPath=null;
    }
    const {groups}=this.sortSession;
    const left=new Map();
    for (const t of node.all) {
      if (groups.get(t.path)===t.group) left.set(t.path,t);
    }
    const moved=groups.size-left.size;
    this.skipped=this.skipped.filter(path=>left.has(path));
    for (const path of this.skipped) left.delete(path);
    this.current=left.get(this.focusPath) ?? left.values().next().value;
    const current=this.current;
    const source=element("div",null,"ma-edbar ma-sort-source");
    source.append(element("strong","1. Откуда"),this.picker("Папка для разбора",[["","Все папки"],...options],origin,path=>{
      this.sortSession=null;
      this.sortPath=path;
      this.player.preview.stop();
      this.sort();
    }),
      element("small","Осталось · "+left.size+"   Перенесено · "+moved+"   Пропущено · "+this.skipped.length));
    const card=element("div",null,"ma-sort-card");
    card.append(element("h3","2. Прослушайте трек"));
    if (current) card.append(cover(current),element("h2",current.title),element("p",decodeURIComponent(current.path)));
    else card.append(element("p",!groups.size ? "В этой папке нет треков." :
      this.skipped.length ? "Остались пропущенные треки. Вернитесь к ним кнопкой «Назад»." : "Готово. Нажмите «Сохранить»."));
    const listen=element("div",null,"ma-edbar");
    listen.append(action("С начала",()=>this.fragment(false),!current),
      action("С середины",()=>this.fragment(true),!current,"ma-primary"));
    const row=element("div",null,"ma-edbar");
    row.append(action("Назад",()=>{
      this.focusPath=this.skipped.pop();
      this.advance();
    },!this.skipped.length),action("Пропустить",()=>{
      this.skipped.push(current.path);
      this.advance();
    },!current));
    const auto=element("label",null,"ma-auto");
    const toggle=element("input");
    toggle.type="checkbox";
    toggle.checked=this.autoPlay ?? true;
    toggle.onchange=()=>{this.autoPlay=toggle.checked;};
    auto.append(toggle,document.createTextNode("Слушать следующий автоматически"));
    card.append(listen,row,auto);
    const target=element("div",null,"ma-sort-target");
    target.append(element("h3","3. Куда перенести"));
    const targets=options.filter(([p])=>p!==current?.group);
    const move=this.picker("Перенести в папку",targets,"",path=>this.assign(path),"Перенести в папку");
    move.classList.add("ma-primary");
    move.disabled=!current || !targets.length;
    const create=action("Создать папку и перенести",()=>{
      const sheet=this.sheet("Новая папка для трека");
      const input=field("Путь папки","",()=>{});
      const submit=action("Создать и перенести",()=>{
        const path=folderPath(input.value);
        if (this.view.folders.has(path)) throw Error("Папка уже существует");
        this.dismiss();
        this.assign(path);
      },false,"ma-primary");
      sheet.append(input,element("p","Для вложенных папок используйте /"),submit);
      input.onkeydown=e=>{if(e.key==="Enter") submit.click();};
      input.focus();
    },!current);
    create.setAttribute("aria-label",create.title);
    create.replaceChildren(icon("plus"));
    const actions=element("div",null,"ma-edbar");
    actions.append(move,create);
    target.append(actions,element("p","Трек переместится в Атласе. Аудиофайл останется на месте."));
    const pins=element("div",null,"ma-pins");
    for (const [i,path] of this.state.pins.entries()) {
      const pair=element("div",null,"ma-edbar");
      const b=action((i+1)+" · "+path,()=>this.assign(path),!current || path===current.group);
      const unpin=action("Убрать закрепление",()=>this.edit(s=>s.pins.splice(i,1)));
      unpin.replaceChildren(icon("close"));
      pair.append(b,unpin);
      pins.append(pair);
    }
    const free=targets.filter(([p])=>!this.state.pins.includes(p));
    const dest=this.picker("Закрепить категорию",free,"",path=>this.edit(s=>s.pins.push(path)),"Закрепить папку");
    dest.disabled=!free.length || this.state.pins.length>=9;
    target.append(element("strong","Быстрый перенос · 1–9"),pins,dest);
    const list=element("div",null,"ma-sort-list");
    for (const t of left.values()) {
      if (list.childElementCount===12) break;
      const item=action(t.title,()=>{this.focusPath=t.path; this.sort(); this.fragment();});
      item.title=decodeURIComponent(t.path);
      if (t===current) item.setAttribute("aria-current","true");
      list.append(item);
    }
    this.body.classList.add("ma-sorting");
    this.body.replaceChildren(source,card,target,list);
    this.body.scrollTop=0;
    this.box.focus({preventScroll:true});
  }
  advance() {
    this.player.preview.stop();
    this.sort();
    if (this.autoPlay!==false) this.fragment();
  }
  async fragment(middle=this.middle ?? true) {
    this.middle=middle;
    const preview=this.player.preview;
    preview.stop();
    const track=this.current;
    if (!track) return;
    await preview.play(track);
    if (!middle || preview.track!==track) return;
    const duration=preview.audio.duration;
    if (Number.isFinite(duration) && preview.seekable) {
      try { preview.seek(duration/2); } catch { /* use the beginning */ }
    }
  }
  assign(dest) {
    if (!this.current || this.saving || dest===this.current.group) return;
    const {path}=this.current;
    this.player.preview.stop();
    this.edit(s=>{
      s.moves.set(path,dest);
      s.folders.add(dest);
      if (this.sortPath) s.folders.add(this.sortPath);
    });
    if (this.autoPlay!==false) this.fragment();
  }
}
