// Treat catalog values as raw Data paths, not remote or pre-encoded URLs.
export function encodePath(raw) {
  if (typeof raw !== "string" || /[:\\\x00-\x1f\x7f]|%(?:2e|2f|5c|25)/i.test(raw))
    throw Error("Недопустимый путь. Укажите относительный путь в Data через /");
  const parts = raw.split("/");
  if (parts.some(p => !p.trim() || /^\.{1,2}$/.test(p.trim())))
    throw Error("Путь должен оставаться внутри библиотеки");
  return parts.map(encodeURIComponent).join("/");
}
export function rootPath(raw) {
  if (/^(?:modules|data)(?:\/|$)/i.test(raw)) throw Error("Укажите папку относительно Data, вне modules");
  return encodePath(raw);
}
export function fold(s) {
  return String(s).normalize("NFC").toLocaleLowerCase("ru").replaceAll("ё", "е");
}
export function search(rows, query) {
  const words = fold(query).trim().split(/\s+/).filter(Boolean);
  return words.length ? rows.filter(t => words.every(w => t.key.includes(w))) : rows;
}
function folder(name, path) {
  return { name, path, children: new Map(), direct: [], all: [] };
}
export function index(rows, root) {
  const tree = folder("Вся музыка", "");
  const base = rootPath(root);
  let skipped = 0, missing = 0;
  for (const row of rows) {
    try {
      const file = encodePath(row.file);
      const path = base + "/" + file;
      const parts = row.file.split("/");
      const filename = parts.pop();
      const folderPath = Array.isArray(row.folder) ? row.folder.join("/") : row.folder;
      const names = folderPath ? String(folderPath).split("/").filter(Boolean) : parts;
      if (names.length > 64) throw Error("Слишком много уровней");
      const title = String(row.title || filename.replace(/\.[^.]*$/, ""));
      const artist = String(row.artist || "");
      const album = String(row.album || "");
      const group = names.join("/");
      let cover = null;
      if (/\.webp$/i.test(row.cover)) {
        try { cover = base + "/" + encodePath(row.cover); } catch { /* use fallback */ }
      }
      if (!cover) missing++;
      const track = { id: row.file, path, cover, title, artist, album, group,
        category: String(row.category || ""),
        key: fold([title, artist, album, group, row.category, row.file].join(" ")) };
      let node = tree;
      node.all.push(track);
      for (const name of names) {
        if (!node.children.has(name)) node.children.set(name, folder(name, node.path ? node.path + "/" + name : name));
        node = node.children.get(name);
        node.all.push(track);
      }
      node.direct.push(track);
    } catch { skipped++; }
  }
  if (!tree.all.length) throw Error("Нет доступных треков. Проверьте столбец путей и корень.");
  return { tree, skipped, missing };
}

// Generic JSON importer. No inferred field names or silent column assignments.
export function arrays(data) {
  if (Array.isArray(data)) return new Map([["(список)", data]]);
  return new Map(Object.entries(data ?? {}).filter(([, value]) => Array.isArray(value)));
}
export function importRows(data, map) {
  const rows = arrays(data).get(map?.list);
  if (!rows || !map.file) throw Error("Укажите список записей и поле аудиофайла");
  return rows.map(row => Object.fromEntries(
    ["file", "title", "artist", "album", "folder", "cover", "category"].map(key =>
      [key, map[key] && Object.hasOwn(row ?? {}, map[key]) ? row[map[key]] : null])
  ));
}

// Resolve the native catalog base against the index directory, bounded by the
// explicitly selected Data root. Individual track paths never allow "..".
export function nativeRoot(root, file, base) {
  rootPath(root);
  encodePath(file);
  if (base == null || base === "") return root;
  if (typeof base !== "string") throw Error("Неверная базовая папка каталога");
  const parts = file.split("/").slice(0, -1);
  for (const segment of base.split("/")) {
    if (segment === ".") continue;
    if (segment === "..") {
      if (!parts.length) throw Error("Базовая папка выходит за пределы библиотеки");
      parts.pop();
    } else {
      encodePath(segment);
      parts.push(segment);
    }
  }
  return [root, ...parts].join("/");
}

export function parseCatalog(data, cfg) {
  if (!cfg.manual && Array.isArray(data?.tracks) && data.tracks.some(t => typeof t?.path === "string")) {
    const root = nativeRoot(cfg.root, cfg.file, data.base);
    const rows = data.tracks.map(t => ({
      file: t?.path, title: t?.title, artist: t?.artist, album: t?.album,
      cover: t?.cover, folder: t?.folder || t?.folders, category: t?.category
    }));
    return index(rows, root);
  }
  const rows = arrays(data).get(cfg.map?.list);
  if (!rows?.some(row => typeof row?.[cfg.map.file] === "string")) return null;
  return index(importRows(data, cfg.map), cfg.root);
}
