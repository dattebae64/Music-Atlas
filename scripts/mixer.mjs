import { Air, channels } from "./air.mjs";
import { el, icon, button } from "./ui.mjs";

// Music uses the player's queue. The two other channels each own one independent
// PlaylistSound. A shared Foundry channel is never muted or stopped globally.
class Layer {
  constructor(channel,mixer) {
    this.mixer=mixer;
    this.air=new Air(doc=>{
      if (this.busy) this.ended=doc;
      else this.stop();
    },mixer.error,channel);
    const saved=mixer.player.read(channel+":repeat");
    this.repeat=saved===null ? channel==="environment" : saved==="true";
    const volume=mixer.player.read(channel+":volume");
    if (volume!==null && +volume>=0 && +volume<=1) this.air.volume=+volume;
    this.air.recover();
    if (this.air.active) this.repeat=this.air.doc.repeat;
  }
  async run(fn) {
    if (this.busy) return;
    this.busy=true;
    this.mixer.update();
    try { await fn(); }
    catch (e) { if (!this.stopping) this.mixer.error(e.message); }
    finally {
      this.busy=false;
      const stop=this.stopping || this.ended && this.ended===this.air.doc;
      this.ended=null;
      this.stopping=false;
      if (stop && this.air.active) this.stop();
      else this.mixer.update();
    }
  }
  play(track) {
    return this.run(async()=>{
      await this.air.start(track,this.repeat);
      this.last=track;
    });
  }
  stop() {
    if (this.busy) { this.stopping=true; this.air.cancel(); return; }
    return this.run(()=>this.air.stop());
  }
  toggleRepeat() {
    return this.run(async()=>{
      await this.air.setRepeat(!this.repeat);
      this.repeat=!this.repeat;
      this.mixer.player.write(this.air.channel+":repeat",String(this.repeat));
    });
  }
}

export class Mixer {
  constructor(player,error) {
    this.player=player;
    this.error=error;
    this.layers={environment:new Layer("environment",this),interface:new Layer("interface",this)};
    // The GM player is a singleton that keeps the queue alive while its window is closed.
    Hooks.on("updatePlaylistSound",(doc,change)=>this.reflect(doc,change));
    Hooks.on("deletePlaylistSound",doc=>this.reflect(doc,{playing:false},true));
  }
  reflect(doc,change,deleted=false) {
    const p=this.player;
    if (!game.user.isGM || doc.getFlag("music-atlas","live")!==true) return;
    const owner=[p,...Object.values(this.layers)].find(o=>o.air.list===doc.parent);
    if (!owner || owner.busy) return;
    const air=owner.air;
    const resumed=!air.active && !deleted && change.playing && air.recover()===doc.path;
    if (air.doc!==doc) return;
    // Allow a natural Sound end to advance the queue before handling a sidebar stop.
    if (!deleted && change.playing===false && !doc.pausedTime) {
      setTimeout(()=>{
        if (!owner.busy && !doc.playing && !doc.pausedTime) this.reflect(doc,change,true);
      },0);
      return;
    }
    if (!air.reflect(doc,change,deleted)) return;
    if (owner===p) {
      if (!air.active) p.q.stop();
      if (resumed) p.q.current=p.catalog?.all.find(t=>t.path===doc.path) ?? null;
      if (resumed || "repeat" in change) {
        if (doc.repeat && p.q.mode!=="repeat") {
          p.previousMode=p.q.mode;
          p.q.mode="repeat";
        } else if (!doc.repeat && p.q.mode==="repeat") p.q.mode=p.previousMode ?? "loop";
      }
      p.changed();
    } else {
      if (resumed || "repeat" in change) owner.repeat=doc.repeat;
      this.update();
    }
  }
  reconnect() {
    for (const layer of Object.values(this.layers)) {
      const path=layer.air.doc?.path ?? layer.last?.path;
      layer.last=path && this.player.catalog.all.find(t=>t.path===path);
    }
  }
  send(track,selection,channel=this.target) {
    if (channel==="music") return this.player.startSelection(selection ?? this.player.nav.fromFolder(track));
    if (this.layers[channel].busy) return;
    if (this.player.preview.track===track) this.player.preview.stop();
    return this.layers[channel].play(track);
  }
  draggable(row,track,selection) {
    row.draggable=true;
    row.addEventListener("dragstart",e=>{
      if (this.player.editor) return e.preventDefault();
      this.drag={track,selection:selection?.()};
      e.dataTransfer.effectAllowed="copyMove";
      e.dataTransfer.setData("application/x-music-atlas","track");
      this.player.panel.classList.add("ma-dragging");
    });
    row.addEventListener("dragend",()=>this.clearDrag());
  }
  clearDrag() {
    this.drag=null;
    this.player.panel?.classList.remove("ma-dragging");
    for (const item of Object.values(this.items)) item.field.classList.remove("ma-over");
  }
  get expanded() { return !this.outputs.hidden; }
  collapse() {
    this.toggle(false);
    this.trigger.focus({preventScroll:true});
  }
  toggle(open) {
    this.outputs.hidden=!open;
    // Closing DJ changes the destination of future launches only.
    if (!open) this.target="music";
    this.trigger.setAttribute("aria-expanded",String(open));
    this.update();
    this.player.nav?.window();
  }
  attach() {
    this.items={};
    this.target="music";
    const outputs=this.outputs=this.player.$(".ma-outputs");
    const trigger=this.trigger=button("DJ",()=>this.toggle(!this.expanded),"up","DJ");
    trigger.setAttribute("aria-controls",outputs.id);
    trigger.setAttribute("aria-expanded","false");
    this.player.$(".ma-dj").append(trigger);
    for (const [channel,name] of Object.entries(channels)) {
      const layer=this.layers[channel];
      const field=el("div",null,"ma-output");
      field.dataset.channel=channel;
      const select=button("Выбрать канал · "+name,()=>{
        this.target=channel;
        this.update();
      },({music:"note",environment:"tree",interface:"bolt"})[channel],null,"ma-target");
      select.title="Перетащите трек сюда или выберите канал для кнопки «В эфир»";
      const caption=el("span"), title=el("small");
      caption.append(el("strong",name),title);
      select.append(caption);
      field.append(select);
      const item=this.items[channel]={field,select,title};
      const internal=e=>this.drag && e.dataTransfer.types.includes("application/x-music-atlas");
      field.ondragover=e=>{
        if (!internal(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect="copy";
        field.classList.add("ma-over");
      };
      field.ondragleave=e=>{ if (!field.contains(e.relatedTarget)) field.classList.remove("ma-over"); };
      field.ondrop=e=>{
        if (!internal(e)) return;
        e.preventDefault();
        e.stopPropagation();
        const {track,selection}=this.drag;
        this.clearDrag();
        this.send(track,selection,channel);
      };
      if (layer) {
        const {air}=layer;
        item.repeat=button("Повторять · "+name,()=>layer.toggleRepeat(),"repeat");
        item.pause=button(name,()=>air.active ? layer.run(()=>air.pause()) : layer.play(layer.last),"play");
        item.stop=button("Стоп · "+name,()=>layer.stop(),"stop");
        const volume=item.volume=el("input");
        volume.type="range";
        volume.min=0;
        volume.max=1;
        volume.step=0.01;
        volume.setAttribute("aria-label","Громкость · "+name);
        volume.oninput=volume.onchange=e=>{
          try {
            air.setVolume(volume.valueAsNumber,e.type==="change");
            if (e.type==="change") this.player.write(channel+":volume",volume.value);
          } catch (e) { this.error(e.message); }
          this.level(item,air);
        };
        field.append(item.repeat,item.pause,item.stop,volume);
      }
      outputs.append(field);
    }
    this.update();
  }
  level({volume},air) {
    volume.value=air.volume;
    volume.title=Math.round(air.volume*100)+"%";
    volume.style.setProperty("--fill",volume.title);
  }
  update() {
    const p=this.player;
    if (!p.panel) return;
    const live=[];
    for (const [channel,item] of Object.entries(this.items)) {
      const layer=this.layers[channel];
      const {air,busy}=layer ?? p;
      const track=layer ? layer.last : p.q.current;
      item.field.classList.toggle("ma-on",air.active && !air.paused);
      item.select.setAttribute("aria-pressed",String(this.target===channel));
      const name=track?.title ?? (air.active ? air.doc.name : "");
      item.title.textContent=busy ? "Подождите…" : !name ? "Перетащите трек" :
        (!air.active ? "Повторить · " : air.paused ? "Пауза · " : "")+name;
      item.title.title=item.title.textContent;
      if (!layer) continue;
      const playing=air.active && !air.paused;
      if (playing) live.push(channels[channel]);
      item.repeat.setAttribute("aria-pressed",String(layer.repeat));
      item.repeat.disabled=!!busy;
      item.pause.disabled=busy || !air.active && !track;
      item.pause.replaceChildren(icon(playing ? "pause" : "play"));
      item.pause.title=(!air.active ? "Запустить снова" : playing ? "Пауза" : "Продолжить")+" · "+channels[channel];
      item.pause.setAttribute("aria-label",item.pause.title);
      item.stop.disabled=!busy && !air.active;
      this.level(item,air);
    }
    this.trigger.classList.toggle("ma-on",live.length>0);
    this.trigger.title=(this.expanded ? "Свернуть каналы" : "Показать каналы")+
      (live.length ? " · В эфире — "+live.join(", ") : "");
    p.markRows();
  }
  mark(button,track) {
    const name=channels[this.target];
    const layer=this.layers[this.target];
    const air=layer?.air ?? this.player.air;
    const active=air.doc?.path===track.path && !air.paused;
    button.classList.toggle("ma-on",active);
    const text=button.querySelector("span");
    text.textContent=layer ? name : "В эфир";
    button.title=(active ? "Играет" : "Включить игрокам")+" · "+name;
    button.setAttribute("aria-label",layer ? button.title : button.closest(".ma-preview") ?
      "Вывести прослушиваемый трек в эфир" : "Включить игрокам");
  }
}
