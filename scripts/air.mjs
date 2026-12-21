const ID = "music-atlas";
export const route = path => foundry.utils.getRoute(path);

export function requireGM() {
  if (!game.user.isGM) throw Error("Доступ только для ведущего");
}
function control() {
  requireGM();
  if (game.users.activeGM && game.users.activeGM.id !== game.user.id)
    throw Error("Эфиром управляет основной ГМ");
}
function checkFile(path, signal) {
  // Probe only the selected sound. Keep the current programme if this fails.
  return new Promise((resolve, reject) => {
    const probe = new Audio();
    const timeout = setTimeout(() => finish("Сервер не ответил за 15 секунд"), 15000);
    function cancel() { finish("Запуск отменён"); }
    function finish(reason) {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      probe.onloadedmetadata = probe.onerror = null;
      probe.removeAttribute("src");
      probe.load();
      if (reason) reject(Error(reason));
      else resolve();
    }
    signal.addEventListener("abort", cancel, { once: true });
    probe.preload = "metadata";
    probe.onloadedmetadata = () => finish();
    probe.onerror = () => finish("Аудиофайл не найден или браузер не поддерживает его формат");
    probe.src = route(path);
  });
}

export class Air {
  doc = null;
  volume = 0.5;
  #unsubscribe;
  #probe;
  #token = 0;
  constructor(ended, error) {
    this.ended = ended;
    this.error = error;
  }
  get list() {
    return game.playlists.find(p => p.getFlag(ID, "channel") === true);
  }
  get elapsed() {
    return this.doc?.playing ? this.doc.sound?.currentTime || 0 : this.doc?.pausedTime || 0;
  }
  get duration() { return this.doc?.sound?.duration || 0; }
  get paused() { return !!this.doc && !this.doc.playing; }
  get active() { return !!this.doc; }

  recover() {
    this.#detach();
    requireGM();
    const doc = this.list?.sounds.find(s => s.getFlag(ID, "live") === true);
    if (!doc || !(doc.playing || doc.pausedTime > 0)) return null;
    this.doc = doc;
    this.volume = doc.volume;
    if (doc.playing) this.#listen();
    return doc.path;
  }
  #detach() {
    this.#token++;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
  }
  #listen() {
    this.#detach();
    const token = this.#token;
    const doc = this.doc;
    let observed;
    const end = () => {
      if (token !== this.#token) return;
      this.#detach();
      this.ended(doc);
    };
    const inspect = () => {
      const sound = doc.sound;
      if (sound?.failed) {
        this.#detach();
        this.error("Foundry не смог воспроизвести файл. Проверьте кодек и путь.");
      } else if (sound && sound !== observed) {
        observed?.removeEventListener("end", end);
        observed = sound;
        sound.addEventListener("end", end);
      }
    };
    const timer = setInterval(inspect, 500);
    this.#unsubscribe = () => {
      clearInterval(timer);
      observed?.removeEventListener("end", end);
    };
    inspect();
  }
  cancel() { this.#probe?.abort(); }
  async start(track) {
    control();
    if (game.audio.locked) throw Error("Разблокируйте звук Foundry щелчком в окне игры");
    this.#probe = new AbortController();
    try { await checkFile(track.path, this.#probe.signal); }
    finally { this.#probe = null; }
    control();
    const list = this.list ?? await foundry.documents.Playlist.create({
      name: "Music Atlas · Эфир", mode: CONST.PLAYLIST_MODES.DISABLED,
      flags: { [ID]: { channel: true } }
    });
    if (!list || list.sounds.some(s => s.getFlag(ID, "live") !== true))
      throw Error("В служебном плейлисте посторонние записи. Перенесите их перед запуском.");
    await this.stop();
    // Fresh document identity prevents a late 'end' from advancing a replacement.
    const [doc] = await list.createEmbeddedDocuments("PlaylistSound", [{
      name: "Music Atlas", path: track.path, volume: this.volume,
      repeat: false, playing: false, fade: 0, flags: { [ID]: { live: true } }
    }]);
    this.doc = doc;
    try {
      await list.playSound(doc);
      this.#listen();
    } catch (e) {
      await this.stop();
      throw e;
    }
  }
  async pause() {
    control();
    if (!this.doc) return;
    if (this.paused) {
      await this.doc.parent.playSound(this.doc);
      this.#listen();
    } else {
      this.#detach();
      try { await this.doc.update({ playing: false, pausedTime: this.elapsed }); }
      catch (e) { this.#listen(); throw e; }
    }
  }
  async setVolume(value) {
    control();
    if (this.doc) await this.doc.update({ volume: value });
    this.volume = value;
  }
  async stop() {
    control();
    this.#detach();
    const list = this.list;
    const docs = list?.sounds.filter(s => s.getFlag(ID, "live") === true) ?? [];
    for (const doc of docs) {
      if (doc.playing) await list.stopSound(doc);
    }
    if (docs.length) await list.deleteEmbeddedDocuments("PlaylistSound", docs.map(d => d.id));
    this.doc = null;
  }
}

export class Preview {
  audio = null;
  track = null;
  volume = 0.35;
  constructor(refresh, error) {
    this.refresh = refresh;
    this.error = error;
  }
  stop() {
    if (!this.audio) return;
    const old = this.audio;
    this.audio = this.track = null;
    old.onerror = old.onended = null;
    old.pause();
    old.removeAttribute("src");
    old.load();
    this.refresh();
  }
  async play(track) {
    requireGM();
    const toggle = this.track === track;
    this.stop();
    if (toggle) return;
    const audio = this.audio = new Audio(route(track.path));
    this.track = track;
    audio.volume = this.volume;
    const fail = e => {
      if (this.audio !== audio) return;
      this.stop();
      this.error(e?.name === "NotAllowedError" ? "Щёлкните в игре для разблокировки звука" :
        "Предпрослушивание недоступно. Проверьте путь и формат файла.");
    };
    audio.onended = () => { if (this.audio === audio) this.stop(); };
    audio.onerror = fail;
    this.refresh();
    try { await audio.play(); } catch (e) { fail(e); }
  }
}
