import test from "node:test";
import assert from "node:assert/strict";
import {index, encodePath, rootPath, search, importRows} from "../scripts/catalog.mjs";
import {Queue, shuffled} from "../scripts/queue.mjs";
test("strict Data paths", () => {
  for (const bad of ["/abs", "..", "a/../s", "a/./b", "a//b", "D:/a", "https://x", "a\\s",
      "%2E%2e/x", "a%2fb", "%252e./s", "file:\\"]) assert.throws(() => encodePath(bad));
  assert.throws(() => rootPath("modules/music-atlas"));
  assert.equal(encodePath("Ёж/50% #?.ogg"), "%D0%81%D0%B6/50%25%20%23%3F.ogg");
});
test("manual mapping, nested scopes and missing covers", () => {
  const rows = importRows({list: [{a:"A/b.mp3", c:"x.webp"}, {a:"A/B/d.mp3", c:"../x.webp"}, {a:"../bad"}]},
    {list:"list",file:"a",cover:"c"});
  const {tree,skipped,missing} = index(rows, "Test");
  assert.equal(skipped,1);
  assert.equal(missing,1);
  assert.equal(tree.children.get("A").all.length,2);
  assert.equal(tree.children.get("A").direct.length,1);
  assert.equal(tree.children.get("A").children.get("B").direct[0].cover,null);
});
test("large synthetic catalog keeps original order and searches across fields", () => {
  const {tree} = index(Array.from({length:21338},(_,i)=>({file:"Sky/"+i+".ogg",
    title:"Полёт "+i,artist:"Jane",album:"Night", category:"Breeze"})), "Mock");
  assert.equal(tree.all.length,21338);
  assert.equal(search(tree.all, "полет 21337 jaNE night sky breeze")[0],tree.all.at(-1));
});
test("queue duplicate edits, restore, previous, stop and end", () => {
  const tracks = ["a","b","c"].map(id=>({id}));
  const [a,b,c]=tracks, q=new Queue();
  q.upcoming=[a,b,b,c];
  Object.assign(q,q.plan("next"));
  q.edit(2,0); q.edit(1,null); q.edit(0,-1);
  assert.deepEqual(q.upcoming,[c,b]);
  Object.assign(q,q.plan("next"));
  assert.equal(q.current,c);
  Object.assign(q,q.plan("previous"));
  assert.equal(q.current,a);
  assert.deepEqual(q.upcoming,[c,b]);
  q.stop();
  const next = new Queue();
  next.restore(q.save(), [a,c]);
  assert.deepEqual(next.upcoming,[c]);
  Object.assign(next,next.plan("next"));
  assert.equal(next.plan("next"),null);
  assert.deepEqual(shuffled(tracks,()=>0),[b,c,a]);
  assert.deepEqual(tracks,[a,b,c]);
});
test("GM gate and stale events on skip or stop", async () => {
  const {Air, Preview} = await import("../scripts/air.mjs");
  const sound = new EventTarget();
  const doc = {id:"1", getFlag:()=>true, sound, playing:true, volume:0.4,
    path:"Demo/audio.wav", async update(patch){Object.assign(this,patch);}};
  const list = {sounds:[doc], getFlag:()=>true, async stopSound(d){d.playing=false;},
    async deleteEmbeddedDocuments(){this.sounds=[];}, async playSound(d){d.playing=true;}};
  doc.parent=list;
  globalThis.game={user:{isGM:false,id:"p"},users:{},playlists:[list]};
  let ended=0;
  const air = new Air(()=>ended++,assert.fail);
  await assert.rejects(air.start({}),/ведущего/);
  await assert.rejects(new Preview(()=>{},assert.fail).play({}),/ведущего/);
  game.user={isGM:true,id:"gm"};
  assert.equal(air.recover(),doc.path);
  await air.pause();
  sound.dispatchEvent(new Event("end"));
  assert.equal(ended,0);
  await air.pause();
  sound.dispatchEvent(new Event("end"));
  sound.dispatchEvent(new Event("end"));
  assert.equal(ended,1);
  air.recover();
  await air.stop();
  sound.dispatchEvent(new Event("end"));
  assert.equal(ended,1);
  assert.equal(list.sounds.length,0);
});

import {parseCatalog, nativeRoot} from "../scripts/catalog.mjs";
test("native index: resolves relative base, slash and array folders, artwork and metadata", () => {
  const cfg={root:"Атлас",file:"MusicAtlas/catalog.json",map:{file:"obsolete",list:"tracks"}};
  const data={version:1,base:"..",tracks:[
    {path:"Музыка/01 #.ogg",title:"Полет",folder:"Сцена/Ночь",artist:"Анна",album:"Тень",category:"Город",cover:"MusicAtlas/covers/a.webp"},
    {path:"2.wav",folders:["Сцена","День"]},
    {path:"a/../bad.wav"}
  ]};
  const {tree,missing,skipped}=parseCatalog(data,cfg);
  assert.deepEqual([...tree.children.get("Сцена").children.keys()],["Ночь","День"]);
  assert.equal(tree.all[0].path,encodePath("Атлас/Музыка/01 #.ogg"));
  assert.equal(tree.all[0].cover,encodePath("Атлас/MusicAtlas/covers/a.webp"));
  assert.equal(search(tree.all,"ночь полет анна тень город").length,1);
  assert.equal(missing,1);
  assert.equal(skipped,1);
  assert.equal(nativeRoot("Library","v2/Atlas/index.json","../Songs"),"Library/v2/Songs");
  for (const bad of ["../..","/outside","https://other","%2e%2e","..\\outside"]) {
    assert.throws(()=>nativeRoot(cfg.root,cfg.file,bad));
  }
  assert.equal(parseCatalog({entries:[{track:"z.wav"}]},cfg),null);
  assert.equal(parseCatalog({entries:[{track:"z.wav"}]},{...cfg,map:{list:"entries",file:"track"}}).tree.all.length,1);
});

test("volume changes during a slow write retain the last level, even zero",async()=>{
  const {Air}=await import("../scripts/air.mjs");
  globalThis.game={user:{isGM:true,id:"gm"},users:{}};
  const writes=[];
  const air=new Air(assert.fail,assert.fail);
  air.doc={volume:0.5,async update({volume}){
    writes.push(volume);
    await new Promise(resolve=>setTimeout(resolve,15));
    this.volume=volume;
  }};
  const first=air.setVolume(0.8,true);
  air.setVolume(0.7);
  air.setVolume(0,true);
  await first;
  assert.deepEqual(writes,[0.8,0]);
  assert.equal(air.doc.volume,0);
  assert.equal(air.volume,0);
});

test("shared seek respects pause and avoids queue advancement on temporary stop",async()=>{
  const {Air}=await import("../scripts/air.mjs");
  const sound=Object.assign(new EventTarget(),{duration:200,currentTime:20});
  const doc={playing:true,sound,volume:0.4,path:"x.wav",getFlag:()=>true,
    async update(patch){Object.assign(this,patch);sound.dispatchEvent(new Event("end"));}};
  const list={sounds:[doc],getFlag:()=>true,async playSound(doc){
    doc.playing=true;
    sound.currentTime=doc.pausedTime;
  }};
  doc.parent=list;
  globalThis.game={user:{isGM:true,id:"gm"},users:{},playlists:[list]};
  const air=new Air(assert.fail,assert.fail);
  air.recover();
  await air.seek(125);
  assert.equal(air.elapsed,125);
  assert.equal(air.paused,false);
  await air.pause();
  await air.seek(0);
  assert.equal(air.paused,true);
  assert.equal(air.elapsed,0);
  await assert.rejects(air.seek(NaN));
});

test("preview seeks only inside available ranges and leaves live audio untouched", async()=>{
  const {Preview}=await import("../scripts/air.mjs");
  globalThis.game={user:{isGM:true}};
  const preview=new Preview(()=>{},assert.fail);
  const ranges={length:1,start:()=>0,end:()=>0};
  preview.audio={duration:60,currentTime:4,seekable:ranges};
  assert.equal(preview.seekable,false);
  assert.throws(()=>preview.seek(10),/недоступна/);
  assert.equal(preview.audio.currentTime,4);
  ranges.end=()=>20;
  assert.equal(preview.seekable,true);
  preview.seek(15);
  assert.equal(preview.audio.currentTime,15);
  assert.throws(()=>preview.seek(40),/недоступна/);
  assert.equal(preview.audio.currentTime,15);
});

import {emptyLibrary, organize, scanFolder, compareScan, changeFolder, folderPath} from "../scripts/library.mjs";

test("My Music scans only the chosen folder, handles encoded paths and compares before applying",async()=>{
  const state=emptyLibrary();
  state.personal=["My Music/old.mp3"];
  const calls=[];
  const files=await scanFolder("My Music",dir=>{
    calls.push(dir);
    return dir==="My Music" ?
      {target:"My%20Music",dirs:["My%20Music/Ночь"],files:["My Music/a.mp3","My Music/list.json"]} :
      {target:dir,dirs:[],files:["My Music/Ночь/Звук%20%231.WAV","My Music/Ночь/a.webp"]};
  });
  assert.deepEqual(calls,["My Music","My Music/Ночь"]);
  const source=index([{file:"a.mp3"}],"My Music");
  const diff=compareScan(source,state,files);
  assert.deepEqual(diff.added,["My Music/Ночь/Звук #1.WAV"]);
  assert.deepEqual(diff.lost,["My Music/old.mp3"]);
  assert.equal(diff.duplicates,1);
  assert.deepEqual(state.personal,diff.lost);
  for (const bad of [{dirs:[]},{target:"Other",files:[],dirs:[]},
    {dirs:["Other/Y"],files:[]},{dirs:[],files:["My Music/../a.mp3"]},
    {dirs:[],files:["My Music/%252e%252e%252fa.mp3"]}])
    await assert.rejects(scanFolder("My Music",()=>bad));
  await assert.rejects(scanFolder("My Music",dir=>{
    if (dir==="My Music") return {files:["My Music/a.mp3"],dirs:["My Music/hidden"]};
    throw Error("No access");
  }),/No access/);
});

test("virtual folder edits preserve files, hidden items, manual sorting and source metadata",()=>{
  const source=index([{file:"one.mp3",folder:"Город/Ночь"},{file:"two.ogg",folder:"Город"}],"Music");
  const state=emptyLibrary();
  state.root="Extra";
  state.personal=["Extra/A/three.wav"];
  state.pins=["Город/Ночь"];
  state.hidden.add("Music/two.ogg");
  let view=organize(source,state);
  assert.equal(view.tree.all.length,2);
  assert.equal(view.folders.get("My Music/A").direct[0].title,"three");
  assert.throws(()=>folderPath("x/../y"));
  assert.throws(()=>changeFolder(state,view,"Город","Город/Ночь"));
  changeFolder(state,view,"Город","Сцена");
  view=organize(source,state);
  assert.deepEqual(state.pins,["Сцена/Ночь"]);
  assert.equal(view.folders.get("Сцена/Ночь").direct[0].path,"Music/one.mp3");
  assert.equal(source.tree.all[0].group,"Город/Ночь");
  changeFolder(state,view,"Сцена",null);
  state.hidden.clear();
  assert.equal(organize(source,state).folders.get("Неразобранное").direct.length,2);
  assert.equal(organize(index([{file:"one.mp3"}],"Music"),state).unmatched.size,1);
});

test("one thousand assignments remain keyed by path on refreshed catalog",()=>{
  const rows=Array.from({length:1000},(_,i)=>({file:"inbox/"+i+".ogg",folder:"Неожиданное"}));
  const source=index(rows,"Music");
  const state=emptyLibrary();
  for (const track of source.tree.all) state.moves.set(track.path,"Ночь");
  const view=organize(index([...rows.reverse(),{file:"new.mp3",folder:"Неожиданное"}],"Music"),state);
  assert.equal(view.folders.get("Ночь").all.length,1000);
  assert.equal(view.folders.get("Неожиданное").all.length,1);
});
test("starting in the middle, insert, resume after reload, wrap and stop", () => {
  const tracks=["a","b","c","d"].map(id=>({id})), extra={id:"extra"};
  const q=new Queue(), group="Norse/Tavern";
  Object.assign(q,q.plan("start",tracks,{group,index:2}));
  assert.equal(q.current,tracks[2]);
  assert.equal(q.continuation(),tracks[3]);
  q.upcoming.push(extra);
  Object.assign(q,q.plan("end"));
  assert.equal(q.current,extra);
  const resumed=new Queue();
  resumed.restore(q.save(),tracks,new Map([[group,{direct:tracks}]]));
  assert.equal(resumed.continuation(),tracks[3]);
  Object.assign(resumed,resumed.plan("end"));
  assert.equal(resumed.continuation(),tracks[0]);
  resumed.mode="once";
  assert.equal(resumed.plan("end"),null);
  resumed.stop();
  assert.equal(resumed.continuation(),null);
});
test("repeat and single do not consume manual inserts, explicit next and previous still work",()=>{
  const [a,b,c]=["a","b","c"].map(id=>({id})),q=new Queue();
  Object.assign(q,q.plan("start",[a,b]));
  q.upcoming=[c];
  q.mode="single";
  assert.equal(q.plan("end"),null);
  q.mode="repeat";
  Object.assign(q,q.plan("end"));
  assert.equal(q.current,a);
  assert.deepEqual(q.upcoming,[c]);
  assert.deepEqual(q.history,[]);
  Object.assign(q,q.plan("next"));
  assert.equal(q.current,c);
  Object.assign(q,q.plan("previous"));
  assert.equal(q.current,a);
  q.mode="loop";
  Object.assign(q,q.plan("end"));
  assert.equal(q.current,c);
  assert.equal(q.continuation(),b);
});
