import {catalogAddition, encodePath, rootPath, fold} from "./catalog.mjs";

export const UNSORTED = "Неразобранное";
export const audioFile = path => /\.(?:mp3|wav|ogg|flac|m4a|opus|webm|aac)$/i.test(path);
export const inside = (path, parent) => path === parent || path.startsWith(parent+"/");
export const emptyLibrary = () => ({
  revision:0, root:"", personal:[], additions:[], folders:new Set(),
  moves:new Map(), hidden:new Set(), pins:[]
});

// Fuzzy keys only suggest candidates. Keep the actual Data path case-sensitive.
function duplicateName(value) {
  const name=fold(value).trim().replace(/[_–—]+/g," ").replace(/\s+/g," ");
  return name.replace(/^\d{1,3}[ .-]+(?=\p{L})/u,"")
    .replace(/(?:\s*\(\d+\)|\s+(?:-\s*)?(?:copy|копия)(?:\s+\d+)?)+$/u,"").trim() || name;
}

export function duplicateGroups(tracks,by="title") {
  const buckets=new Map();
  for (const t of tracks) {
    let key;
    if (by==="path") key=t.path;
    else if (by==="file") key=duplicateName(decodeURIComponent(t.path.split("/").pop()).replace(/\.[^.]+$/,""));
    else {
      key=duplicateName(t.title);
      if (by==="artist") {
        if (!key || !t.artist.trim()) continue;
        key=fold(t.artist).trim()+"\0"+key;
      }
    }
    if (!key) continue;
    if (!buckets.has(key)) buckets.set(key,[]);
    buckets.get(key).push(t);
  }
  const order=new Intl.Collator("ru",{numeric:true});
  return [...buckets.values()].filter(g=>g.length>1)
    .sort((a,b)=>b.length-a.length || order.compare(a[0].title,b[0].title));
}

export function folderPath(value) {
  const parts = value.split("/").map(s=>s.trim());
  if (parts.length > 64 || parts.some(p=>!p || /^\.{1,2}$/.test(p) || /[\\\x00-\x1f]/.test(p)))
    throw Error("Укажите название папки. Для вложенных папок используйте /");
  return parts.join("/");
}

// Foundry may return already encoded paths. Decode once, then apply our Data boundary.
export function dataPath(value) {
  if (typeof value !== "string" || /%(2f|5c|00)/i.test(value)) throw Error("Некорректный путь в Data");
  const raw = decodeURIComponent(value.replace(/\/$/,"").replace(/%(?![\da-f]{2})/gi,"%25"));
  rootPath(raw);
  return raw;
}
export async function scanFolder(root, browse, progress=()=>{}) {
  rootPath(root);
  const dirs=[root], seen=new Set(), files=new Set();
  for (const dir of dirs) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    progress(seen.size);
    const result = await browse(dir);
    if (!Array.isArray(result?.dirs) || !Array.isArray(result?.files) ||
        (result.target != null && dataPath(result.target)!==dir))
      throw Error("Сервер вернул неполные данные или другую папку");
    const child = name => {
      const path=dataPath(name);
      if (path.lastIndexOf("/")!==dir.length || !path.startsWith(dir+"/"))
        throw Error("Получен путь вне запрошенной папки");
      return path;
    };
    for (const sub of result.dirs) dirs.push(child(sub));
    for (const file of result.files) if (audioFile(file)) files.add(child(file));
  }
  const collator=new Intl.Collator("ru",{numeric:true});
  return [...files].sort(collator.compare);
}

// Keep older IndexedDB saves readable and never rebase additions onto another root.
function catalogPaths(source,state) {
  return (state.additions ?? []).filter(p=>source.root && p.startsWith(source.root+"/") && audioFile(p));
}

export function compareCatalog(view,files) {
  const known=new Set(view.all.map(t=>t.path));
  const added=files.filter(path=>!known.has(encodePath(path)));
  for (const path of added) catalogAddition(view.root,path);
  return {added, duplicates:files.length-added.length};
}

export function compareScan(source, state, files) {
  const known=new Set(source.tree.all.map(t=>t.path));
  for (const path of catalogPaths(source,state)) known.add(encodePath(path));
  const personal=files.filter(path=>!known.has(encodePath(path)));
  const old=new Set(state.personal), next=new Set(personal);
  return {personal, added:personal.filter(p=>!old.has(p)), lost:state.personal.filter(p=>!next.has(p)),
    duplicates:files.length-personal.length};
}

function personalTrack(file,root,name) {
  const parts=file.slice(root.length+1).split("/");
  const title=parts.pop().replace(/\.[^.]*$/,"");
  const group=[name,...parts].join("/");
  return {id:":"+file,path:encodePath(file),title,group,category:name,artist:"",album:"",
    cover:null,key:fold([title,group,file].join(" "))};
}

export function organize(source,state) {
  const tree={name:"Вся музыка",path:"",children:new Map(),direct:[],all:[]};
  const folders=new Map([["",tree]]);
  function ensure(group) {
    if (folders.has(group)) return folders.get(group);
    let node=tree;
    for (const name of group.split("/").filter(Boolean)) {
      if (!node.children.has(name)) {
        const path=node.path ? node.path+"/"+name : name;
        const sub={name,path,children:new Map(),direct:[],all:[]};
        node.children.set(name,sub);
        folders.set(path,sub);
      }
      node=node.children.get(name);
    }
    return node;
  }
  const all=[], seen=new Set();
  const add = original => {
    const group=state.moves.get(original.path) ?? original.group;
    const track=group===original.group ? original : {...original,group,key:original.key+" "+fold(group)};
    all.push(track);
    seen.add(track.path);
    if (state.hidden.has(track.path)) return;
    let node=tree;
    node.all.push(track);
    if (group) {
      ensure(group);
      for (const part of group.split("/").filter(Boolean)) {
        node=node.children.get(part);
        node.all.push(track);
      }
    }
    node.direct.push(track);
  };
  for (const t of source.tree.all) add(t);
  const additions=[];
  for (const path of catalogPaths(source,state)) {
    const track=catalogAddition(source.root,path);
    if (seen.has(track.path)) continue;
    additions.push(path);
    add(track);
  }
  // Keep the original internal folder path for existing pins and moves.
  const personalName=state.personalName ?? "My Music";
  if (state.root) ensure(personalName);
  for (const file of state.personal) {
    if (inside(file,state.root) && audioFile(file) && !seen.has(encodePath(file))) add(personalTrack(file,state.root,personalName));
  }
  for (const path of state.folders) ensure(path);
  const unmatched=new Set([...state.moves.keys(),...state.hidden].filter(p=>!seen.has(p)));
  return {...source, tree, folders, all, additions, unmatched, missing:tree.all.reduce((n,t)=>n+!t.cover,0)};
}

// Logical moves never change the path referenced by the native PlaylistSound.
export function changeFolder(state,view,from,to) {
  if (!from || !view.folders.has(from)) throw Error("Выберите папку");
  if (to && (inside(to,from) || view.folders.has(to))) throw Error("Выберите новое имя вне этой папки");
  const move=path=>to ? to+path.slice(from.length) : UNSORTED;
  for (const t of view.all) if (inside(t.group,from)) state.moves.set(t.path,move(t.group));
  for (const path of view.folders.keys()) if (inside(path,from)) {
    state.folders.delete(path);
    if (to) state.folders.add(move(path));
  }
  state.pins=state.pins.flatMap(p=>!inside(p,from) ? [p] : to ? [move(p)] : []);
}

function openLibrary() {
  const open=indexedDB.open("music-atlas-library",1);
  open.onupgradeneeded=()=>open.result.createObjectStore("edits");
  return open;
}

// Only an explicitly imported JSON is stored. Keep it outside edit history.
export function catalogCopy(key, blob=null) {
  return new Promise((resolve,reject)=>{
    const open=openLibrary();
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result;
      const tx=db.transaction("edits",blob ? "readwrite" : "readonly");
      const store=tx.objectStore("edits");
      const id=["catalog",key];
      const req=blob ? store.put(blob,id) : store.get(id);
      tx.onabort=()=>reject(tx.error);
      tx.oncomplete=()=>resolve(req.result);
      db.close();
    };
  });
}

// A single IndexedDB transaction serializes writes from multiple GM windows.
export function libraryStore(key, next=null, previous=false) {
  return new Promise((resolve,reject)=>{
    const open=openLibrary();
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result;
      const tx=db.transaction("edits",next ? "readwrite" : "readonly");
      const store=tx.objectStore("edits");
      const req=store.get([key,Number(previous)]);
      let value, conflict=false;
      req.onsuccess=()=>{
        value=req.result ?? (previous ? null : emptyLibrary());
        if (value) value.additions ??= [];
        if (!next) return;
        if (next.revision!==value.revision) {
          conflict=true;
          tx.abort();
          return;
        }
        store.put(value,[key,1]);
        value={...next,revision:value.revision+1};
        store.put(value,[key,0]);
      };
      tx.onabort=()=>reject(conflict ? Error("Правки уже сохранены в другом окне. Откройте медиатеку заново.") :
        tx.error ?? Error("Не удалось сохранить изменения"));
      tx.oncomplete=()=>resolve(value);
      db.close();
    };
  });
}
