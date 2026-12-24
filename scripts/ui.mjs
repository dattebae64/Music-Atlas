import { route } from "./air.mjs";
export function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
const paths = {
  repeat:"M4 10V8a3 3 0 013-3h13l-3-3m3 3-3 3M20 14v2a3 3 0 01-3 3H4l3 3m-3-3 3-3",
  tree:"M12 2 5 11h3l-5 7h18l-5-7h3zM12 18v4",
  bolt:"M14 2 4 14h7l-1 8 10-12h-7z",
  copy:"M9 8h11v13H9zM15 5V3H4v13h2",
  star:"m12 2 3.09 6.26 6.91 1-5 4.88 1.18 6.86L12 17.76 5.82 21 7 14.14 2 9.26l6.91-1z",
  home:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  history:"M3 5v6h6M3.3 10a9 9 0 1 1 2 8M12 7v5l3 2",
  pin:"M14 3l7 7-3 1-4 4v4l-9-9h4l4-4zM10 14l-7 7",
  sound:"M3 10v4m4-8v12m5-16v20m5-15v10m4-7v4",
  library:"M4 3v18M9 3v18M14 5l6 15",
  more:"M5 11a1 1 0 110 2 1 1 0 110-2m7 0a1 1 0 110 2 1 1 0 110-2m7 0a1 1 0 110 2 1 1 0 110-2",
  menu:"M3 5h18M3 12h18M3 19h18", check:"m4 12 5 5L20 6",
  speaker:"M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8M19 5q7 7 0 14",
  muted:"M3 9h4l5-5v16l-5-5H3zM16 9l6 6m0-6-6 6",
  edit:"m4 15 12-12 5 5-12 12-6 1zM14 5l5 5",
  list:"M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13",
  radio:"M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 7q-5 5 0 10M17 7q5 5 0 10M4 4q-8 8 0 16M20 4q8 8 0 16",
  grip:"M9 5h.2M15 5h.2M9 12h.2M15 12h.2M9 19h.2M15 19h.2",
  play:"M6 4v16l13-8z", pause:"M8 5v14M16 5v14", stop:"M5 5h14v14H5z",
  previous:"M5 5v14M19 5v14L8 12z", next:"M19 5v14M5 5v14l11-7z",
  headphones:"M3 16v-4a9 9 0 0118 0v4M3 13h4v7H5a2 2 0 01-2-2zM21 13h-4v7h2a2 2 0 002-2z",
  plus:"M5 12h14M12 5v14", close:"M6 6l12 12M6 18L18 6",
  folder:"M3 6a1 1 0 011-1h6l2 2h8a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1z",
  queue:"M3 5h18M3 11h10M3 17h8M16 11v9l6-4.5z",
  settings:"M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7zM13 14h4v6h-4z",
  small:"M3 9h6V3m12 12h-6v6M9 9L3 3m12 12l6 6",
  large:"M3 9V3h6m12 12v6h-6M3 3l6 6m6 6l6 6",
  shuffle:"M3 6h2c6 0 8 12 14 12h2m-3-3 3 3-3 3M3 18h2c2 0 3-1 5-3m4-6c2-2 3-3 5-3h2m-3-3 3 3-3 3",
  search:"M17 10a7 7 0 11-14 0 7 7 0 0114 0zm-2 5 6 6",
  right:"M9 6l6 6-6 6", left:"M15 6l-6 6 6 6", down:"M6 9l6 6 6-6", up:"M6 15l6-6 6 6",
  top:"M5 4h14M6 14l6-6 6 6M12 8v13", note:"M9 17V6l11-3v11M9 17a3 3 0 11-6 0 3 3 0 016 0zm11-3a3 3 0 11-6 0 3 3 0 016 0z"
};
export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 24 24");
  svg.setAttribute("aria-hidden","true");
  svg.classList.add("ma-i", "ma-i-"+name);
  const path = document.createElementNS(svg.namespaceURI,"path");
  path.setAttribute("d",paths[name]);
  svg.append(path);
  return svg;
}
export function button(title, fn, symbol, text, cls = "", disabled = false) {
  const node = el("button", null, cls);
  node.type = "button";
  node.title = title;
  node.setAttribute("aria-label",title);
  node.disabled = disabled;
  node.onclick = fn;
  if (symbol) node.append(icon(symbol));
  if (text) node.append(el("span",text));
  return node;
}
export function cover(track) {
  const box = el("span", null, "ma-art");
  box.append(icon("note"));
  if (track) box.style.setProperty("--tone", (hash(track.title)%360)+"deg");
  if (track?.cover) {
    const img = el("img");
    img.loading = "lazy";
    img.draggable=false;
    img.alt = "";
    img.onerror = () => img.remove();
    img.src = route(track.cover);
    box.append(img);
  }
  return box;
}
export function label(track) {
  const box = el("div", null, "ma-label");
  const extra = [track.artist, track.album].filter(Boolean).join(" · ") || track.group || track.category;
  box.append(el("strong",track.title));
  if (extra) box.append(el("small",extra));
  box.title = [...new Set([track.title,extra,track.group].filter(Boolean))].join("\n");
  return box;
}
export function hash(name) {
  let n=7;
  for (const c of name) n=(Math.imul(n,31)+c.codePointAt(0))>>>0;
  return n;
}

// Small, self-contained illustrations. No network requests or library artwork.
const skies=[
  ["#193b50","#e7ad69","#fff3b1","#526377","#293b4a","#111f30"],
  ["#172d55","#4e9a98","#c4f6db","#387678","#1e4957","#0e2433"],
  ["#452e54","#de7771","#ffd59b","#994e5e","#512f45","#271e33"],
  ["#23335c","#847bba","#ffe6af","#706699","#40446e","#191e3b"],
  ["#10505a","#9bb88c","#ffe7ad","#52786c","#21524e","#0c2d30"],
  ["#204065","#6f9ecd","#e0f3ff","#466797","#274572","#132746"],
  ["#19172d","#9169a7","#f2caff","#443765","#282546","#101527"],
  ["#633547","#fca962","#fff5b3","#b16b52","#72404a","#2c1f36"],
  ["#10214f","#5ab9bc","#e7f2ce","#4f7899","#29395f","#181b38"]
];
let serial=0;
export function landscape(name, index=hash(name)) {
  const box=el("span",null,"ma-scene");
  const kind=/подзем|склеп|пещер|dungeon/i.test(name) ? 6 :
    /путеш|дорог|путь|travel/i.test(name) ? 7 : /неожидан|загад|аномал/i.test(name) ? 8 :
    /город|замок|деревн|таверн|city/i.test(name) ? 0 :
    /лес|природ|forest/i.test(name) ? 1 : /бой|битв|боев|combat/i.test(name) ? 2 :
    /ночь|тайн|магия|мистик/i.test(name) ? 3 : /море|вода|океан|sea/i.test(name) ? 5 : index%6;
  const [a,b,sun,far,mid,near]=skies[kind];
  const id="ma-sky-"+(++serial);
  let seed=hash(name);
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const tree=(x,y,h)=>'<path transform="translate('+x+' '+y+') scale('+h/40+')" d="M0 -40l-6 15 3-1-6 12 5-2-8 14h10v6h4v-6h10l-8-14 5 2-6-12 3 1z"/>';
  const tower=(x,y,h,w)=>'<path d="M'+x+' '+y+'v-'+h+'l'+w/2+' -'+w+' '+w/2+' '+w+'v'+h+'z"/><path fill="'+sun+'" d="M'+(x+w/2)+' '+(y-h+4)+'h1v3h-1z"/>';
  const scene=[];
  for(let i=0;i<24;i++) scene.push('<circle cx="'+Math.floor(rand()*300)+'" cy="'+Math.floor(rand()*60)+'" r="'+(.3+rand()*.65)+'" fill="#fff" opacity=".65"/>');
  const x=175+Math.floor(rand()*66), y=29+Math.floor(rand()*12);
  for(const [r,alpha] of [[36,.08],[25,.14],[17,1]]) scene.push('<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+sun+'" opacity="'+alpha+'"/>');
  for(const [i,color] of [far,mid].entries()) {
    let d='M0 130';
    for(let j=0;j<=16;j++) d+=' L'+(j*20)+' '+(Math.round(32+i*21+rand()*22+Math.sin(j*.7)*9));
    scene.push('<path fill="'+color+'" d="'+d+' V130Z"/>');
  }
  scene.push('<g fill="'+mid+'">');
  if(kind===3 || kind===8) {
    scene.push('<g stroke="'+sun+'" stroke-width=".8" fill="none" opacity=".8"><circle cx="'+x+'" cy="'+y+'" r="27"/><path transform="translate('+x+' '+y+')" d="M0 -34L23 14H-23Z M0 34L-23-14H23Z"/></g>');
    for(let k=0;k<4;k++) scene.push(tower(155+k*26,82,12+Math.round(rand()*15),6));
  } else if(kind===2) {
    for(let k=0;k<5;k++) scene.push('<path transform="translate('+(145+24*k)+' '+(32+Math.round(rand()*24))+')" d="M0 50V0h2v50z M2 3l19-3-7 6 6 5-18 2z"/>');
  } else if (kind===0) {
    for(let k=0;k<8;k++) scene.push(tower(139+k*12,78,10+Math.round(rand()*32),9+k%4));
    scene.push(tower(178,72,48,10),tower(162,75,38,12));
  } else if (kind!==5) for(let j=0;j<20;j++) scene.push(tree(110+j*10,86,Math.round(rand()*39+12)));
  scene.push('</g><path fill="'+b+'" opacity=".65" d="M0 78H300V120H0Z"/>');
  for(let i=0;i<12;i++) scene.push('<path stroke="'+sun+'" opacity=".5" d="M'+(x-18+rand()*23)+' '+(79+i*2)+'h'+(rand()*19)+'"/>');
  scene.push('<g fill="'+near+'"><path d="M0 64Q58 72 110 92L175 105 232 90 300 67V140H0Z"/>');
  if(kind===6) scene.push('<path d="M0 0H300V120H264L244 65 250 31 208 11 163 35 128 120H0Z M173 22l5 23 5-28 9 10 5-19z"/>');
  else if(kind===7) scene.push('<path d="M136 99l41-40 37 40h-21l-16-29-12 29z M163 53l31 25-2 2-31-26z"/>');
  else if(kind===5) scene.push('<path d="M168 88h38l-5 4h-28zm16-3V55l-16 30zm3-22v22h12z"/>');
  else for(let j=0;j<7;j++) scene.push(tree(230+j*11,95-j*3,Math.floor(rand()*28+15+j*4)));
  scene.push('</g>');
  // All markup values above are generated numbers or constants, never catalog strings.
  box.innerHTML='<svg viewBox="0 0 300 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="'+id+'" x2="0" y2="1"><stop stop-color="'+a+'"/><stop offset=".7" stop-color="'+b+'"/></linearGradient></defs><rect width="300" height="120" fill="url(#'+id+')"/>'+scene.join("")+'</svg>';
  return box;
}
