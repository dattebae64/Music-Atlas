export function shuffled(items, random = Math.random) {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export const modes = new Map([
  ["loop","По кругу"],["once","До конца"],["repeat","Повтор трека"],["single","Один трек"]
]);

// A programme is a snapshot of the selection that started the broadcast.
// Manual insertions temporarily take precedence without advancing its cursor.
export class Queue {
  current = null;
  history = [];
  upcoming = [];
  source = null;
  mode = "loop";

  edit(index, destination) {
    if (!Number.isInteger(index) || !this.upcoming[index]) return;
    if (destination !== null && (!Number.isInteger(destination) ||
        destination < 0 || destination >= this.upcoming.length)) return;
    const [item] = this.upcoming.splice(index, 1);
    if (destination !== null) this.upcoming.splice(destination, 0, item);
  }
  continuation(auto=true) {
    if (auto && this.mode==="single") return null;
    if (auto && this.mode==="repeat") return this.current;
    if (this.upcoming.length) return this.upcoming[0];
    const s=this.source;
    if (!s) return null;
    return s.tracks[s.index+1] ?? (this.mode==="once" ? null : s.tracks[0]);
  }
  plan(action, items = [], origin = {}) {
    const history = this.history.slice();
    let upcoming = this.upcoming.slice();
    let source=this.source;
    let current;
    if (action === "previous") {
      current = history.pop();
      if (this.current) upcoming.unshift(this.current);
    } else {
      if (this.current) history.push(this.current);
      if (action==="start") {
        source={...origin,tracks:items,index:origin.index ?? 0};
        current=items[source.index];
      } else {
        const auto=action==="end";
        current=this.continuation(auto);
        if (auto && this.mode==="repeat" && current) return {current,history:this.history,upcoming:this.upcoming,source};
        if (upcoming.length) upcoming.shift();
        else if (current && source)
          source={...source,index:(source.index+1)%source.tracks.length};
      }
    }
    if (!current) return null;
    return { current, history: history.slice(-100), upcoming, source };
  }
  stop() {
    if (this.current) this.history = [...this.history, this.current].slice(-100);
    this.current = null;
    this.source=null;
  }
  save() {
    const s=this.source;
    // Keep ordered folders compact, even for an entire multi-thousand-track library.
    const source=s && {group:s.group, recursive:s.recursive, title:s.title, shuffle:s.shuffle,
      live:this.current?.id, current:s.tracks[s.index].id, ids:s.shuffle || s.group==null ? s.tracks.map(t=>t.id) : undefined};
    return JSON.stringify({ history: this.history.map(t => t.id), source, mode:this.mode,
      upcoming: this.upcoming.map(t => t.id) });
  }
  restore(value, tracks, folders) {
    if (!value) return;
    const data = JSON.parse(value);
    const byId = new Map(tracks.map(t => [t.id, t]));
    for (const key of ["history", "upcoming"]) {
      this[key] = (data[key] ?? []).map(id => byId.get(id)).filter(Boolean);
    }
    if (modes.has(data.mode)) this.mode=data.mode;
    const s=data.source;
    if (!s) return;
    const node=folders?.get(s.group);
    const rows=s.ids?.map(id=>byId.get(id)).filter(Boolean) ?? (s.recursive ? node?.all : node?.direct);
    const index=rows?.findIndex(t=>t.id===s.current);
    if (index>=0) this.source={...s,index,tracks:rows};
  }
}
