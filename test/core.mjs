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
  Object.assign(q,q.plan("folder",[a,b,b,c]));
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
