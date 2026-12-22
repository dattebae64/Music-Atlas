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
  cards=0;
  constructor(player) {
    this.p=player;
    this.$=player.$;
    this.key="nav:"+player.queueKey;
    let data;
    try { data=JSON.parse(player.read(this.key)); } catch { /* ignore invalid UI preferences */ }
    const list=k=>Array.isArray(data?.[k]) ? data[k].filter(v=>typeof v==="string") : [];
    this.pins=new Set(list("pins"));
    this.stars=new Set(list("stars"));
    this.recent=list("recent");
    this.grid=data?.grid!==false;
    this.attach();
  }
  save() {
    this.p.write(this.key,JSON.stringify({pins:[...this.pins],stars:[...this.stars],recent:this.recent,grid:this.grid}));
  }
  attach() {
    const $=this.$;
    $(".ma-search").oninput=e=>{
      if(!this.p.query) this.beforeSearch=$(".ma-results").scrollTop;
      this.p.query=e.target.value;
      if(!this.p.query) this.local=false;
      if(this.p.pane) this.p.settings(false);
      this.cards=0;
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
    this.cards=0;
    this.render(this.beforeSearch);
  }
  snapshot() {
    return {path:this.p.node.path,mode:this.mode,query:this.p.query,recursive:this.p.recursive,
      cards:this.cards,offset:this.$(".ma-results").scrollTop,local:this.local,beforeSearch:this.beforeSearch};
  }
  travel(from,to) {
    if (!from.length) return;
    to.push(this.snapshot());
    this.show(from.pop());
  }
  go(mode,path="") {
    this.past.push(this.snapshot());
    if (this.past.length>60) this.past.shift();
    this.future=[];
    this.show({mode,path});
  }
  show({mode,path,query="",recursive,offset=0,cards=0,local=false,beforeSearch=0}) {
    const p=this.p;
    p.node=p.catalog.folders.get(path) ?? p.catalog.tree;
    this.mode=mode==="folder" && !p.node.path ? "home" : mode;
    p.recursive=recursive ?? !p.node.direct.length;
    this.cards=cards;
    this.local=local;
    this.beforeSearch=beforeSearch;
    p.query=this.$(".ma-search").value=query;
    p.settings(false);
    if (p.node.path) {
      this.recent=[p.node.path,...this.recent.filter(x=>x!==p.node.path)].slice(0,8);
      this.save();
    }
    this.render(offset);
  }
  pin(node) {
    if(this.pins.has(node.path)) this.pins.delete(node.path);
    else this.pins.add(node.path);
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
    const section=(name,paths,symbol)=>{
      const valid=paths.filter(path=>cat.folders.has(path));
      if (!valid.length) return;
      box.append(el("div",name,"ma-kicker"));
      for(const path of valid) {
        const node=cat.folders.get(path);
        const duplicate=valid.some(other=>other!==path && cat.folders.get(other).name===node.name);
        const title=nice(duplicate ? path.split("/").slice(-2).join(" › ") : node.name);
        const b=button(title,()=>this.go("folder",path),symbol,title,"ma-nav ma-link");
        b.title=path;
        if(!p.query && p.node===node) b.setAttribute("aria-current","page");
        box.append(b);
      }
    };
    section("Закреплено",[...this.pins],"pin");
    section("Недавние папки",this.recent.filter(k=>!this.pins.has(k)).slice(0,4),"folder");
    section("Разделы",[...cat.tree.children.keys()].filter(k=>!this.pins.has(k) && !this.recent.slice(0,4).includes(k)).slice(0,24),"folder");
    box.scrollTop=scroll;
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
  card(node,i,searching) {
    const box=el("div",null,"ma-card");
    const open=button(nice(node.name),()=>this.go("folder",node.path),null,null,"ma-open");
    open.title=node.path;
    const name=el("strong",nice(node.name));
    const text=el("span",null,"ma-card-text");
    text.append(name,el("small",searching && node.path!==node.name ? nice(node.path) : total(node.all.length)));
    open.append(landscape(node.path,i),text);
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
    } else if(this.mode==="favorites") tracks=tracks.filter(t=>this.stars.has(t.path));
    else if(this.mode==="history") tracks=[...new Set([p.q.current,...p.q.history.slice().reverse()].filter(t=>t && !p.edits.hidden.has(t.path)))];
    this.tracks=tracks;
    const head=$(".ma-scope");
    head.replaceChildren();
    const heading=el("h2",searching ? "Результаты" : folder ? nice(node.name) : home ? "Медиатека" : names[this.mode]);
    heading.title=heading.textContent;
    head.append(heading,el("small",total(tracks.length)));
    if(folder) {
      const pin=button(this.pins.has(node.path) ? "Открепить папку" : "Закрепить папку",()=>this.pin(node),"pin");
      pin.setAttribute("aria-pressed",String(this.pins.has(node.path)));
      head.append(pin);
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
      const local=button("Искать в текущей папке",()=>{this.local=!this.local; this.cards=0; this.render();},
        "folder","В этой папке");
      local.setAttribute("aria-pressed",String(this.local));
      head.append(local);
    }
    const replace=items=>{
      if(p.q.upcoming.length && !confirm("Начать воспроизведение и заменить очередь?")) return;
      p.transition("folder",items);
    };
    const actions=el("div",null,"ma-actions");
    if(tracks.length && !home) actions.append(
      button("По порядку",()=>replace(tracks),"play","По порядку","ma-primary"),
      button("Случайно",()=>replace(shuffled(tracks)),"shuffle","Случайно"),
      button("Добавить в очередь",()=>p.enqueue(tracks),"plus","В очередь"));
    if (!home) head.append(actions);
    view.replaceChildren();
    if(children.length) {
      const title=el("div",null,"ma-section"+(!home ? " ma-subsection" : ""));
      title.append(el("h3",home ? "Разделы" : searching ? "Папки" : "Подпапки"),el("small",count(children.length)));
      const limit=home ? 12 : 6;
      this.cards=Math.min(this.cards,Math.floor((children.length-1)/limit));
      if(children.length>limit) {
        const move=d=>{this.cards+=d; this.render();};
        title.append(button("Предыдущие папки",()=>move(-1),"left",null,"",!this.cards),
          el("small",this.cards+1+" / "+Math.ceil(children.length/limit)),
          button("Следующие папки",()=>move(1),"right",null,"",(this.cards+1)*limit>=children.length));
      }
      title.append(button(this.grid ? "Список папок" : "Плитки папок",()=>{
        this.grid=!this.grid; this.save(); this.render();
      },this.grid ? "list" : "home"));
      const grid=el("div",null,this.grid && home ? "ma-grid" : "ma-grid ma-strips");
      for(const [i,n] of children.slice(this.cards*limit,(this.cards+1)*limit).entries()) grid.append(this.card(n,i,searching));
      if(home || children.length>limit) view.append(title);
      view.append(grid);
    }
    const legend=el("div",null,"ma-section ma-legend");
    legend.append(el("h3",home ? "Все треки" : "Треки"));
    if(home && tracks.length) legend.append(icon("headphones"),el("small","Нажмите на название, чтобы послушать"));
    else legend.append(icon("headphones"),el("small","Название · слушать только ГМу"));
    if(tracks.length) view.append(legend);
    this.list=el("div",null,"ma-virtual");
    view.append(this.list);
    if(!tracks.length) {
      const msg=searching ? "Других совпадений нет" : this.mode==="favorites" ? "Добавьте треки звёздочкой рядом с названием." :
        this.mode==="history" ? "Здесь появятся треки из эфира." : children.length ? "Откройте подпапку или измените охват." :
        "Добавьте музыку в разделе «Управление → My Music».";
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
    const preview=button("Предпрослушать только ГМу",()=>p.preview.play(track),null,null,"ma-listen");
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
      button("Включить игрокам",()=>p.transition("play",[track]),"play","В эфир","ma-air"));
    return row;
  }
}
