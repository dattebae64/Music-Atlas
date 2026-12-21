export function shuffled(items, random = Math.random) {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// A proposed transition is committed only once Foundry accepts the change.
export class Queue {
  current = null;
  history = [];
  upcoming = [];
  edit(index, destination) {
    if (!Number.isInteger(index) || !this.upcoming[index]) return;
    if (destination !== null && (!Number.isInteger(destination) ||
        destination < 0 || destination >= this.upcoming.length)) return;
    const [item] = this.upcoming.splice(index, 1);
    if (destination !== null) this.upcoming.splice(destination, 0, item);
  }
  plan(action, items = []) {
    const history = this.history.slice();
    let upcoming = this.upcoming.slice();
    let current;
    if (action === "previous") {
      current = history.pop();
      if (this.current) upcoming.unshift(this.current);
    } else {
      if (this.current) history.push(this.current);
      if (action === "folder") upcoming = items.slice();
      current = action === "play" ? items[0] : upcoming.shift();
    }
    if (!current) return null;
    return { current, history: history.slice(-100), upcoming };
  }
  stop() {
    if (this.current) this.history = [...this.history, this.current].slice(-100);
    this.current = null;
  }
  save() {
    return JSON.stringify({ history: this.history.map(t => t.id),
      upcoming: this.upcoming.map(t => t.id) });
  }
  restore(value, tracks) {
    if (!value) return;
    const data = JSON.parse(value);
    const byId = new Map(tracks.map(t => [t.id, t]));
    for (const key of ["history", "upcoming"]) {
      this[key] = (data[key] ?? []).map(id => byId.get(id)).filter(Boolean);
    }
  }
}
