/* Songs section navigation that keeps the music playing.
   Links between pages of the songs section (the index and song pages) are
   followed in place: the new page's content is fetched and swapped in, and the
   one shared <audio> element and player bar stay put. Every page still works
   on its own when loaded directly, and links out of the section navigate
   normally (which stops the music, as you'd expect). */
(function(){
const SECTION=new URL('./',location.href).pathname;            // e.g. /songs/
const SHARED=['songs-data.js','player.js','songs-content.js','extras.js','nav.js'];
let ctrl=new AbortController(),leaving=[],busy=null;
/* the "Local draft" badge shows only when the pages are served from this computer */
if(!(location.protocol==='file:'||/^(localhost|127\.0\.0\.1|\[::1\]|.*\.localhost)$/.test(location.hostname)))document.documentElement.classList.add('live');

const N={
  /* page scripts pass this to addEventListener so their listeners go away on navigation */
  get signal(){return ctrl.signal},
  onLeave(fn){leaving.push(fn)},
  inSection(url){
    try{const u=new URL(url,location.href);
      if(u.origin!==location.origin||!u.pathname.startsWith(SECTION))return false;
      const f=u.pathname.slice(SECTION.length);
      return f===''||f==='index.html'||f==='song.html'||f==='influences.html'||f==='influences'}catch(e){return false}},
  go,
};

function leave(){
  leaving.forEach(fn=>{try{fn()}catch(e){console.warn(e)}});leaving=[];
  ctrl.abort();ctrl=new AbortController();
  if(window.SongPlayer)SongPlayer.resetPage();
}

async function go(url,push=true){
  const u=new URL(url,location.href);
  const same=u.pathname===location.pathname&&u.search===location.search;
  if(same&&u.hash){if(push)history.pushState(null,'',u.href);const t=document.getElementById(u.hash.slice(1));if(t)t.scrollIntoView();return}
  const my=busy=Symbol();
  let html;
  try{const r=await fetch(u.href,{cache:'no-store'});if(!r.ok)throw new Error(r.status);html=await r.text()}
  catch(e){location.href=u.href;return}
  if(busy!==my)return;                                           // a newer click won
  const doc=new DOMParser().parseFromString(html,'text/html');
  leave();
  // head: stylesheets and page styles
  const want=[...doc.querySelectorAll('head link[rel="stylesheet"]')].map(l=>new URL(l.getAttribute('href'),u).href);
  const have=[...document.querySelectorAll('head link[rel="stylesheet"]')];
  await Promise.all(want.filter(h=>!have.some(l=>l.href===h)).map(h=>new Promise(res=>{const l=document.createElement('link');l.rel='stylesheet';l.href=h;l.onload=l.onerror=res;document.head.appendChild(l)})));
  have.forEach(l=>{if(!want.includes(l.href))l.remove()});
  document.head.querySelectorAll('style').forEach(s=>s.remove());
  doc.head.querySelectorAll('style').forEach(s=>document.head.appendChild(s.cloneNode(true)));
  document.title=doc.title;
  // body: everything but the player
  const player=document.getElementById('player');
  [...document.body.childNodes].forEach(n=>{if(n!==player)n.remove()});
  document.body.className=doc.body.className;
  const scripts=[];
  [...doc.body.childNodes].forEach(n=>{
    if(n.nodeType===1&&n.id==='player')return;
    if(n.nodeType===1&&n.tagName==='SCRIPT'){scripts.push(n);return}
    document.body.insertBefore(document.importNode(n,true),player);
  });
  if(push)history.pushState(null,'',u.href);
  window.scrollTo(0,0);
  // run the new page's own scripts, in order
  for(const s of scripts){
    const src=s.getAttribute('src');
    if(src&&SHARED.some(f=>src.endsWith(f)))continue;
    await new Promise(res=>{const el=document.createElement('script');
      if(src){el.src=src;el.onload=el.onerror=res}else{el.textContent=s.textContent;setTimeout(res,0)}
      document.body.appendChild(el)});
  }
  if(window.SongPlayer)SongPlayer.pageChrome();
}

document.addEventListener('click',e=>{
  if(e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
  const a=e.target.closest('a[href]');if(!a||a.target&&a.target!=='_self'||a.hasAttribute('download'))return;
  const href=a.getAttribute('href');if(!href||href.charAt(0)==='#')return;
  if(!N.inSection(a.href))return;
  e.preventDefault();go(a.href);
});
window.addEventListener('popstate',()=>{if(N.inSection(location.href))go(location.href,false)});
history.scrollRestoration='manual';
window.SongsNav=N;
})();
