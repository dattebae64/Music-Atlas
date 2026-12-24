import {el, icon, button, cover, label, landscape} from "./ui.mjs";
import {search, fold} from "./catalog.mjs";
import {shuffled} from "./queue.mjs";

const names={home:"Обзор", all:"Все треки", favorites:"Избранное", history:"Недавние"};
const symbols={home:"home",all:"note",favorites:"star",history:"history"};
const nice=s=>s.replaceAll("_"," ");
const count=n=>n.toLocaleString("ru");
const words=n=>n%10===1 && n%100!==11 ? "трек" : [2,3,4].includes(n%10) && ![12,13,14].includes(n%100) ? "трека" : "треков";
const total=n=>count(n)+" "+words(n);

export class Navigation {
  past=[];
  future=[];
  mode="home";
  local=false;
  offset=0;
  expanded=new Set();
  scrolls=new Map();
  constructor(player) {
    this.p=player;
    this.$=player.$;
    this.key="nav:"+player.queueKey;
    let data;
    try { data=JSON.parse(player.read(this.key)); } catch { /* ignore invalid UI preferences */ }
    const list=k=>Array.isArray(data?.[k]) ? data[k].filter(v=>typeof v==="string") : [];
    this.pins=new Set(list("pins"));
    this.stars=new Set(list("stars"));
    this.favoriteFolders=new Set(list("favoriteFolders"));
    this.grid=data?.compactTiles===true;
    this.scopes=new Map((data?.scopes instanceof Array ? data.scopes : []).filter(v=>Array.isArray(v)));
    const initial=player.catalog.folders.get(data?.last) ?? player.catalog.tree.children.values().next().value;
    if(initial && initial.path) {
      this.mode="folder";
      player.node=initial;
      player.recursive=!initial.direct.length;
    }
    this.attach();
  }
  save() {
    this.p.write(this.key,JSON.stringify({pins:[...this.pins],stars:[...this.stars],favoriteFolders:[...this.favoriteFolders],compactTiles:this.grid,scopes:[...this.scopes],last:this.p.node.path}));
  }
  attach() {
    const $=this.$;
    $(".ma-search").oninput=e=>{
      if(!this.p.query) this.beforeSearch=$(".ma-results").scrollTop;
      this.p.query=e.target.value;
      if(!this.p.query) this.local=false;
      if(this.p.pane) this.p.closePanes();
      this.render(this.p.query ? 0 : this.beforeSearch);
    };
    $(".ma-search").onkeydown=e=>{
      if(e.key==="ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        this.list?.querySelector(".ma-listen")?.focus();
      }
    };
    $(".ma-results").onscroll=()=>this.window();
    $(".ma-search-clear").onclick=()=>this.clear();
    $(".ma-back").onclick=()=>this.travel(this.past,this.future);
    $(".ma-forward").onclick=()=>this.travel(this.future,this.past);
    this.render(this.offset);
  }
  clear() {
    this.p.query=this.$(".ma-search").value="";
    this.local=false;
    this.render(this.beforeSearch);
  }
  snapshot() {
    return {path:this.p.node.path,mode:this.mode,query:this.p.query,recursive:this.p.recursive,
      offset:this.$(".ma-results").scrollTop,local:this.local,beforeSearch:this.beforeSearch};
  }
  travel(from,to) {
    if (!from.length) return;
    to.push(this.snapshot());
    this.show(from.pop());
  }
  go(mode,path="",recursive) {
    this.past.push(this.snapshot());
    if (this.past.length>60) this.past.shift();
    this.future=[];
    this.show({mode,path,recursive});
  }
  show({mode,path,query="",recursive,offset=0,local=false,beforeSearch=0}) {
    const p=this.p;
    p.node=p.catalog.folders.get(path) ?? p.catalog.tree;
    this.mode=mode==="folder" && !p.node.path ? "home" : mode;
    p.recursive=recursive ?? !p.node.direct.length;
    this.local=local;
    this.beforeSearch=beforeSearch;
    p.query=this.$(".ma-search").value=query;
    p.closePanes();
    this.save();
    this.render(offset);
  }
  pin(node) {
    if(this.pins.has(node.path)) {
      this.pins.delete(node.path);
      this.scopes.delete(node.path);
    } else {
      this.pins.add(node.path);
      this.scopes.set(node.path,node===this.p.node ? this.p.recursive : !node.direct.length);
    }
    this.save();
    this.render(this.$(".ma-results").scrollTop);
  }
  sidebar() {
    const p=this.p, box=this.$(".ma-tree"), cat=p.catalog;
    const scroll=box.scrollTop;
    box.replaceChildren();
    for(const [mode,name] of Object.entries(names)) {
      const b=button(name,()=>this.go(mode),symbols[mode],name,"ma-nav");
      if(this.mode===mode && !p.query) b.setAttribute("aria-current","page");
      if(mode==="all") b.append(el("small",count(cat.tree.all.length)));
      box.append(b);
    }
    box.append(el("div","Разделы · "+cat.tree.children.size,"ma-kicker"));
    const root=p.node.path.split("/")[0];
    for(const node of cat.tree.children.values()) {
      const b=button(nice(node.name),()=>this.go("folder",node.path),null,nice(node.name),"ma-nav ma-link");
      b.dataset.path=node.path;
      b.title=node.name;
      b.append(el("small",count(node.all.length)));
      if(root===node.path) b.setAttribute("aria-current","page");
      box.append(b);
    }
    box.scrollTop=scroll;
    if (root!==this.lastRoot) this.reveal(box);
    this.lastRoot=root;
    this.shortcuts();
  }
  reveal(box) {
    const b=box.querySelector("[aria-current]");
    if(!b) return;
    const view=box.getBoundingClientRect(), rect=b.getBoundingClientRect();
    if(rect.top<view.top) box.scrollTop+=rect.top-view.top;
    else if(rect.bottom>view.bottom) box.scrollTop+=rect.bottom-view.bottom;
  }
  shortcuts() {
    const bar=this.$(".ma-shortcuts");
    bar.replaceChildren();
    for (const path of this.pins) {
      const node=this.p.catalog.folders.get(path);
      if(!node) continue;
      const recursive=this.scopes.get(path) ?? !node.direct.length;
      const tracks=recursive ? node.all : node.direct;
      const group=el("div",null,"ma-scene-link");
      group.dataset.path=path;
      const browse=button("Открыть "+path,()=>this.go("folder",path),"folder");
      const launch=button("Запустить "+path,()=>this.p.startSelection({
        tracks,group:path,recursive,title:nice(node.name)
      }),"play",nice(node.name),"",!tracks.length);
      launch.title="В эфир · "+path+" · "+total(tracks.length)+(recursive ? " с подпапками" : " без подпапок");
      group.append(browse,launch);
      bar.append(group);
    }
    bar.hidden=!bar.children.length;
    if (!bar.hidden) bar.prepend(el("small","Сцены"));
  }
  branches(matches) {
    const p=this.p, $=this.$, node=p.node;
    const box=$(".ma-branches"), list=$(".ma-branch-list");
    const root=p.catalog.folders.get(node.path.split("/")[0]);
    const key=matches ? "search" : root?.path;
    if(this.branchKey && !box.hidden) this.scrolls.set(this.branchKey,list.scrollTop);
    this.branchKey=key;
    box.hidden=matches ? !matches.length : !node.path || !root?.children.size;
    if(box.hidden) return;
    const head=$(".ma-branch-head");
    head.replaceChildren(el("strong",matches ? "Найдено" : "Подпапки"),
      el("small",count(matches?.length ?? root.children.size)),
      button(this.grid ? "Список папок" : "Плитки папок",()=>{
        this.grid=!this.grid;
        this.save();
        this.branches(matches);
        this.reveal(list);
        this.markAir();
      },this.grid ? "list" : "home"));
    list.replaceChildren();
    list.classList.toggle("ma-tiles",this.grid);
    if(!matches) {
      let parent="";
      for(const part of node.path.split("/").slice(0,-1)) {
        parent=parent ? parent+"/"+part : part;
        this.expanded.add(parent);
      }
    }
    const add=(n,depth)=>{
      const row=el("div",null,"ma-branch");
      row.style.paddingInlineStart=Math.min(depth,6)*10+"px";
      const expanded=this.expanded.has(n.path);
      if(!matches && n.children.size) {
        const toggle=button((expanded ? "Свернуть " : "Раскрыть ")+n.name,()=>{
          if(expanded) {
            this.expanded.delete(n.path);
            if(node.path.startsWith(n.path+"/")) return this.go("folder",n.path);
          } else this.expanded.add(n.path);
          this.branches(null);
          this.markAir();
        },expanded ? "down" : "right");
        toggle.setAttribute("aria-expanded",String(expanded));
        row.append(toggle);
      }
      const b=button(nice(n.name),()=>{
        if(n.children.size && !matches) this.expanded.add(n.path);
        this.go("folder",n.path);
      },null,null,"ma-branch-name");
      b.dataset.path=n.path;
      b.title=n.path;
      if(this.grid) b.append(landscape(n.path));
      const text=el("span",nice(n.name));
      if(matches && n.name!==n.path) text.append(el("small",nice(n.path.slice(0,n.path.lastIndexOf("/")))));
      b.append(text,el("small",count(n.all.length)));
      if(n===node && !matches) b.setAttribute("aria-current","page");
      row.append(b);
      list.append(row);
      if(!matches && expanded) for (const child of n.children.values()) add(child,depth+1);
    };
    for(const n of matches ?? root.children.values()) add(n,0);
    list.style.setProperty("--branch-count",Math.max(1,list.childElementCount));
    list.scrollTop=this.scrolls.get(key) ?? 0;
    this.reveal(list);
  }
  markAir() {
    const group=this.p.q.current?.group || this.p.q.source?.group;
    for(const b of this.p.panel.querySelectorAll("[data-path]")) {
      b.classList.toggle("ma-sounding",!!group && (group===b.dataset.path || group.startsWith(b.dataset.path+"/")));
    }
  }
  fromFolder(track) {
    const folder=this.p.catalog.folders.get(track.group);
    const tracks=folder?.direct.includes(track) ? folder.direct : [track];
    return {tracks, index:tracks.indexOf(track), group:folder?.path,recursive:false,title:nice(folder?.name || track.title)};
  }
  selection(track,shuffle=false) {
    const p=this.p;
    if(track && (p.query.trim() || this.mode==="home" || this.mode==="all")) return this.fromFolder(track);
    const folder=!p.query.trim() && (this.mode==="folder" || this.mode==="all");
    const title=p.query.trim() ? "Поиск · "+p.query : this.mode==="folder" ? nice(p.node.name) : names[this.mode];
    return {tracks:shuffle ? shuffled(this.tracks) : this.tracks,index:track ? this.tracks.indexOf(track) : 0,
      group:folder ? p.node.path : null,recursive:p.recursive || this.mode==="all",title,shuffle};
  }
  trail() {
    const p=this.p, crumbs=this.$(".ma-crumbs");
    const root=this.mode==="home" && !p.query;
    crumbs.replaceChildren(button("На главную",()=>this.go("home"),root ? "sound":"home",root ? "Music Atlas" : "Обзор"));
    const add=(name,fn)=>{
      crumbs.append(icon("right"),button(name,fn,null,nice(name)));
    };
    if (p.node.path) {
      let path="";
      for (const part of p.node.path.split("/")) {
        path=path ? path+"/"+part : part;
        const dest=path;
        add(part,()=>this.go("folder",dest));
      }
    } else if(this.mode!=="home") add(names[this.mode],()=>this.go(this.mode));
    if(p.query) add("Поиск",()=>this.$(".ma-search").focus());
    crumbs.scrollLeft=crumbs.scrollWidth;
    this.$(".ma-back").disabled=!this.past.length;
    this.$(".ma-forward").disabled=!this.future.length;
    this.$(".ma-search-clear").hidden=!p.query;
  }
  folderStar(node,cls="") {
    const saved=this.favoriteFolders.has(node.path);
    const star=button(saved ? "Убрать папку из избранного" : "Добавить папку в избранное",()=>{
      if (saved) this.favoriteFolders.delete(node.path);
      else this.favoriteFolders.add(node.path);
      this.save();
      this.render(this.$(".ma-results").scrollTop);
    },"star",null,cls);
    star.setAttribute("aria-pressed",String(saved));
    star.title+=" · "+node.path+" (включая подпапки)";
    return star;
  }
  card(node,i,favorite=false) {
    const box=el("div",null,"ma-card");
    const open=button(nice(node.name),()=>this.go("folder",node.path,favorite ? true : undefined),null,null,"ma-open");
    open.title=node.path;
    const name=el("strong",nice(node.name));
    const text=el("span",null,"ma-card-text");
    text.append(name,el("small",favorite && node.path!==node.name ? nice(node.path) : total(node.all.length)));
    open.append(landscape(node.path,i),text);
    if (favorite) {
      box.append(open,this.folderStar(node,"ma-pin"));
      return box;
    }
    const pinned=this.pins.has(node.path);
    const pin=button((pinned ? "Открепить " : "Закрепить ")+nice(node.name),()=>this.pin(node),"pin",null,"ma-pin");
    pin.setAttribute("aria-pressed",String(pinned));
    box.append(open,pin);
    return box;
  }
  render(scroll=0) {
    const p=this.p, $=this.$, node=p.node, cat=p.catalog;
    this.sidebar();
    this.trail();
    const view=$(".ma-results"), query=p.query.trim(), searching=!!query;
    const home=this.mode==="home" && !searching;
    const favorites=this.mode==="favorites" && !searching;
    const folder=this.mode==="folder" && !searching;
    let tracks=cat.tree.all, children=[];
    if(searching) {
      const terms=fold(query).split(/\s+/);
      const parent=this.local ? node : cat.tree;
      children=[...cat.folders.values()].filter(n=>n.path && (!parent.path || n.path.startsWith(parent.path+"/"))
        && terms.every(t=>fold(nice(n.path)).includes(t)));
      tracks=search(parent.all,query);
    } else if(home || folder) {
      children=[...node.children.values()];
      if(folder) tracks=p.recursive ? node.all : node.direct;
    } else if(favorites) {
      children=[...this.favoriteFolders].map(path=>cat.folders.get(path)).filter(Boolean);
      // Resolve folders against the live index, preserving independent track stars.
      const paths=new Set(this.stars);
      for (const child of children) for (const t of child.all) paths.add(t.path);
      tracks=tracks.filter(t=>paths.delete(t.path));
    }
    else if(this.mode==="history") tracks=[...new Set([p.q.current,...p.q.history.slice().reverse()].filter(t=>t && !p.edits.hidden.has(t.path)))];
    this.tracks=tracks;
    this.branches(searching ? children : null);
    this.markAir();
    const head=$(".ma-scope");
    head.replaceChildren();
    const heading=el("h2",searching ? "Результаты" : folder ? nice(node.name) : home ? "Медиатека" : names[this.mode]);
    heading.title=heading.textContent;
    head.append(heading,el("small",total(tracks.length)));
    if(folder) {
      const pin=button(this.pins.has(node.path) ? "Открепить папку" : "Закрепить папку",()=>this.pin(node),"pin");
      pin.setAttribute("aria-pressed",String(this.pins.has(node.path)));
      head.append(pin,this.folderStar(node));
      if(node.children.size) {
        const scope=el("select");
        scope.setAttribute("aria-label","Охват папки");
        scope.add(new Option("Только эта папка ("+count(node.direct.length)+")","direct"));
        scope.add(new Option("Включая подпапки ("+count(node.all.length)+")","all"));
        scope.value=p.recursive ? "all" : "direct";
        scope.onchange=()=>{p.recursive=scope.value==="all"; this.render();};
        head.append(scope);
      }
    }
    if(searching && node.path) {
      const local=button("Искать в текущей папке",()=>{this.local=!this.local; this.render();},
        "folder","В этой папке");
      local.setAttribute("aria-pressed",String(this.local));
      head.append(local);
    }
    const actions=el("div",null,"ma-actions");
    if(tracks.length && !home) actions.append(
      button("По порядку",()=>p.startSelection(this.selection()),"play","По порядку","ma-primary"),
      button("Случайно",()=>p.startSelection(this.selection(null,true)),"shuffle","Случайно"),
      button("Добавить в очередь",()=>p.enqueue(tracks),"plus","В очередь"));
    if (!home) head.append(actions);
    view.replaceChildren();
    if((home || favorites) && children.length) {
      const title=el("div",null,"ma-section");
      title.append(el("h3",favorites ? "Избранные папки" : "Разделы"),el("small",count(children.length)),
        button(this.grid ? "Список папок" : "Плитки папок",()=>{
          this.grid=!this.grid; this.save(); this.render();
        },this.grid ? "list" : "home"));
      const grid=el("div",null,this.grid ? "ma-grid" : "ma-grid ma-strips");
      for(const [i,n] of children.entries()) grid.append(this.card(n,i,favorites));
      view.append(title,grid);
    }
    this.list=el("div",null,"ma-virtual");
    view.append(this.list);
    if(!tracks.length && !(favorites && children.length)) {
      const msg=searching ? "Других совпадений нет" : this.mode==="favorites" ? "Нажмите звёздочку рядом с названием папки или трека." :
        this.mode==="history" ? "Здесь появятся треки из эфира." : children.length ? "Откройте подпапку или измените охват." :
        p.config.standalone ? "Добавьте музыку в разделе «Управление → Каталог»." :
        "Откройте «Управление → Каталог» и нажмите «Обновить каталог».";
      view.append(el("p",msg,"ma-empty"));
    }
    this.start=-1;
    this.window(scroll);
  }
  // Only keep the visible tracks and a few rows of overscan in the DOM.
  window(restore) {
    if(!this.list?.isConnected) return;
    const view=this.$(".ma-results");
    const height=parseInt(getComputedStyle(view).getPropertyValue("--row")) || 52;
    this.list.style.height=this.tracks.length*height+"px";
    if(restore!=null) view.scrollTop=restore;
    const start=Math.max(0,Math.floor((view.scrollTop-this.list.offsetTop)/height)-5);
    const size=Math.ceil(view.clientHeight/height)+12;
    if(start===this.start && this.size===size && this.height===height) return;
    this.start=start; this.size=size; this.height=height;
    const rows=this.tracks.slice(start,start+size).map((t,j)=>this.track(t,start+j));
    this.list.replaceChildren(...rows);
    this.p.markRows();
  }
  track(track,i) {
    const p=this.p, row=el("div",null,"ma-row");
    row.style.top="calc(var(--row) * "+i+")";
    row.track=track;
    p.mixer.draggable(row,track,()=>this.selection(track));
    const preview=button("Предпрослушать только ГМу",()=>p.preview.play(track,this.selection(track)),null,null,"ma-listen");
    preview.onkeydown=e=>{
      if(!["ArrowUp","ArrowDown"].includes(e.key) || e.altKey || e.ctrlKey) return;
      e.stopPropagation();
      e.preventDefault();
      const dest=i+(e.key==="ArrowUp" ? -1 : 1);
      if(!this.tracks[dest]) return;
      const view=this.$(".ma-results");
      const y=this.list.offsetTop+this.height*dest;
      if(y<view.scrollTop) view.scrollTop=y;
      else if(y+this.height>view.scrollTop+view.clientHeight) view.scrollTop=y+this.height-view.clientHeight;
      this.window();
      this.list.children[dest-this.start]?.querySelector(".ma-listen").focus({preventScroll:true});
    };
    preview.append(cover(track),label(track),icon("headphones"));
    const starred=this.stars.has(track.path);
    const star=button(starred ? "Убрать из избранного" : "В избранное",()=>{
      if(starred) this.stars.delete(track.path); else this.stars.add(track.path);
      this.save();
      this.start=-1;
      if(this.mode==="favorites" && !p.query) this.render(this.$(".ma-results").scrollTop);
      else this.window();
    },"star",null,"ma-star");
    star.setAttribute("aria-pressed",String(starred));
    row.append(preview);
    if(track.group && track.group!==p.node.path && p.catalog.folders.has(track.group)) {
      const jump=button("Открыть "+track.group,()=>this.go("folder",track.group),"folder",nice(track.group.split("/").at(-1)),"ma-locate");
      jump.title=track.group;
      row.append(jump);
    }
    row.append(star,button("Воспроизвести следующим",()=>p.enqueue([track],true),"top"),
      button("В конец очереди",()=>p.enqueue([track]),"plus"),
      button("Включить игрокам",()=>p.mixer.send(track,this.selection(track)),"play","В эфир","ma-air"));
    return row;
  }
}
