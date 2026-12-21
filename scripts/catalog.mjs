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
      const names = row.folder ? String(row.folder).split("/").filter(Boolean) : parts;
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
