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
      const duration = probe.duration;
      probe.removeAttribute("src");
      probe.load();
      if (reason) reject(Error(reason));
      else resolve(duration);
    }
    signal.addEventListener("abort", cancel, { once: true });
    probe.preload = "metadata";
    probe.onloadedmetadata = () => finish();
    probe.onerror = () => finish("Аудиофайл не найден или браузер не поддерживает его формат");
    probe.src = route(path);
  });
}

function position(seconds, duration) {
  if (!Number.isFinite(seconds) || !Number.isFinite(duration) || duration <= 0)
    throw Error("Длительность трека пока неизвестна");
  return Math.max(0, Math.min(seconds, duration - 0.05));
}

function level(value) {
  if (!Number.isFinite(value)) throw Error("Недопустимая громкость");
  return Math.max(0, Math.min(1, value));
}

export const channels = {music:"Музыка",environment:"Окружение",interface:"Интерфейс"};

export class Air {
  doc = null;
  volume = 0.5;
  #unsubscribe;
  #probe;
  #duration = 0;
  #volumeTimer;
  #writing;
  #token = 0;
  constructor(ended, error, channel="music") {
    this.channel=channel;
    // The original music playlist uses the boolean true as its ownership flag.
    this.flag=channel==="music" ? true : channel;
    this.ended = ended;
    this.error = error;
  }
  get list() {
    return game.playlists.find(p => p.getFlag(ID, "channel") === this.flag);
  }
  get elapsed() {
    return this.doc?.playing ? this.doc.sound?.currentTime || 0 : this.doc?.pausedTime || 0;
  }
  get duration() {
    const duration = this.doc?.sound?.duration;
    return Number.isFinite(duration) && duration > 0 ? duration : this.#duration;
  }
  get paused() { return !!this.doc && !this.doc.playing; }
  get active() { return !!this.doc; }

  recover() {
    this.#detach();
    requireGM();
    const doc = this.list?.sounds.find(s => s.getFlag(ID, "live") === true);
    this.doc = null;
    this.#duration = 0;
    if (!doc || !(doc.playing || doc.pausedTime > 0 || doc.getFlag(ID, "paused") === true)) return null;
    this.doc = doc;
    const duration = doc.getFlag(ID, "duration");
    if (Number.isFinite(duration)) this.#duration = duration;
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
  // Track native sidebar edits without writing them back to Foundry.
  reflect(doc,change,deleted) {
    if (doc!==this.doc) return;
    if ("volume" in change && !this.#writing && !this.#volumeTimer) this.volume=doc.volume;
    else if (!deleted && !("repeat" in change || "playing" in change)) return;
    if (deleted || "playing" in change) {
      if (!deleted && doc.playing) this.#listen();
      else {
        this.#detach();
        if (deleted || !doc.pausedTime) {
          this.doc=null;
          this.#duration=0;
        }
      }
    }
    return true;
  }
  cancel() { this.#probe?.abort(); }
  async start(track, repeat=false) {
    control();
    if (game.audio.locked) throw Error("Разблокируйте звук Foundry щелчком в окне игры");
    this.#probe = new AbortController();
    let duration;
    try { duration = await checkFile(track.path, this.#probe.signal); }
    finally { this.#probe = null; }
    control();
    const list = this.list ?? await foundry.documents.Playlist.create({
      name: "Music Atlas · "+channels[this.channel], mode: CONST.PLAYLIST_MODES.DISABLED, channel:this.channel,
      flags: { [ID]: { channel: this.flag } }
    });
    if (!list || list.sounds.some(s => s.getFlag(ID, "live") !== true))
      throw Error("В служебном плейлисте посторонние записи. Перенесите их перед запуском.");
    await this.stop();
    // Fresh document identity prevents a late 'end' from advancing a replacement.
    const [doc] = await list.createEmbeddedDocuments("PlaylistSound", [{
      name: "Music Atlas · "+channels[this.channel], path: track.path, volume: this.volume,
      channel: this.channel, repeat, playing: false, fade: 0, flags: { [ID]: { live: true, duration: Number.isFinite(duration) ? duration : 0 } }
    }]);
    this.doc = doc;
    this.#duration = Number.isFinite(duration) ? duration : 0;
    try {
      await list.playSound(doc);
      if (doc.volume !== this.volume) this.setVolume(this.volume, true);
      this.#listen();
    } catch (e) {
      await this.stop();
      throw e;
    }
  }
  async setRepeat(repeat) {
    control();
    if (this.doc) await this.doc.update({repeat});
  }
  async pause() {
    control();
    const doc = this.doc;
    if (!doc) return;
    if (this.paused) {
      await doc.parent.playSound(doc);
      this.#listen();
      if (doc.getFlag(ID,"paused")) await doc.update({"flags.music-atlas.paused":false});
    } else {
      this.#detach();
      try { await doc.update({ playing: false, pausedTime: this.elapsed, "flags.music-atlas.paused": true }); }
      catch (e) { this.#listen(); throw e; }
    }
  }

  async seek(seconds) {
    control();
    const doc = this.doc;
    if (!doc) return;
    const target = position(seconds, this.duration);
    const resume = doc.playing;
    this.#detach();
    try {
      // Commit the offset on the shared document before resuming on every client.
      // Moving only the GM's Sound would leave players at the previous position.
      await doc.update({playing: false, pausedTime: target, "flags.music-atlas.paused": !resume});
      if (resume) await doc.parent.playSound(doc);
    } finally {
      if (this.doc === doc && doc.playing) this.#listen();
    }
  }

  setVolume(value, commit = false) {
    control();
    this.volume = level(value);
    if (!this.doc) return;
    if (commit) return this.flushVolume();
    // Coalesce pointer input and serialize writes. Never block the transport UI.
    this.#volumeTimer ??= setTimeout(() => this.flushVolume(), 90);
  }

  async flushVolume() {
    clearTimeout(this.#volumeTimer);
    this.#volumeTimer = null;
    if (this.#writing) return this.#writing;
    const doc = this.doc;
    if (!doc || this.volume === doc.volume) return;
    this.#writing = (async () => {
      let sent;
      do {
        sent = this.volume;
        try {
          control();
          await doc.update({volume: sent});
        } catch (e) {
          if (this.doc === doc && sent === this.volume) {
            this.volume = doc.volume;
            this.error(e.message);
          }
        }
      } while (this.doc === doc && sent !== this.volume && doc.volume !== this.volume);
    })();
    try { await this.#writing; }
    finally { this.#writing = null; }
  }

  async stop() {
    control();
    this.#detach();
    clearTimeout(this.#volumeTimer);
    this.#volumeTimer = null;
    await this.#writing;
    const list = this.list;
    const docs = list?.sounds.filter(s => s.getFlag(ID, "live") === true) ?? [];
    for (const doc of docs) {
      if (doc.playing) await list.stopSound(doc);
    }
    if (docs.length) await list.deleteEmbeddedDocuments("PlaylistSound", docs.map(d => d.id));
    this.doc = null;
    this.#duration = 0;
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
    this.audio = this.track = this.selection = null;
    old.onerror = old.onended = null;
    old.pause();
    old.removeAttribute("src");
    old.load();
    this.refresh();
  }
  setVolume(value) {
    requireGM();
    this.volume = level(value);
    if (this.audio) this.audio.volume = this.volume;
  }
  get seekable() {
    const ranges = this.audio?.seekable;
    return !!ranges?.length && ranges.end(ranges.length - 1) > 0;
  }
  seek(seconds) {
    requireGM();
    if (!this.audio) return;
    const target = position(seconds, this.audio.duration);
    const ranges = this.audio.seekable;
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= target && target <= ranges.end(i) && ranges.end(i) > 0) {
        this.audio.currentTime = target;
        return;
      }
    }
    throw Error("Эта часть трека пока недоступна для перемотки");
  }
  async play(track,selection=null) {
    requireGM();
    const toggle = this.track === track;
    this.stop();
    if (toggle) return;
    const audio = this.audio = new Audio(route(track.path));
    this.track = track;
    this.selection=selection;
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

// Extra gain in the GM's local Foundry Sound graph. Never modify the shared
// document, master volume or the gain automation maintained by Foundry.
export class Monitor {
  #sound;
  #node;
  #remove;
  #failed;
  #ratio;

  sync(sound, ratio) {
    if (this.#sound && this.#sound!==sound) this.release();
    if (!sound || sound===this.#failed || !sound.playing) return;
    try {
      if (!this.#node) {
        const node=sound.context.createGain();
        node.gain.value=1;
        sound.applyEffects([...(sound.effects ?? []),node]);
        this.#sound=sound;
        this.#node=node;
      }
      clearTimeout(this.#remove);
      this.#remove=null;
      if (!sound.effects.includes(this.#node)) sound.applyEffects([...sound.effects,this.#node]);
      if (ratio!==this.#ratio) this.#node.gain.setTargetAtTime(level(ratio),sound.context.currentTime,0.025);
      this.#ratio=ratio;
    } catch {
      this.release();
      this.#failed=sound;
      ui.notifications.warn("Music Atlas · Не удалось приглушить звук на этом устройстве. Эфир не изменён.");
    }
  }
  release(smooth=false) {
    const node=this.#node, sound=this.#sound;
    if (!node) return;
    clearTimeout(this.#remove);
    this.#ratio=null;
    if (smooth) {
      node.gain.setTargetAtTime(1,sound.context.currentTime,0.035);
      this.#remove=setTimeout(()=>this.release(),180);
      return;
    }
    this.#sound=this.#node=null;
    node.gain.cancelScheduledValues(0);
    node.gain.value=1;
    try {
      if (sound.effects.includes(node)) sound.applyEffects(sound.effects.filter(n=>n!==node));
    } catch { /* The Sound may already have disposed of its graph. Gain is neutral. */ }
  }
}
