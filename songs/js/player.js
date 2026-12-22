/* travelinreid songs — one shared <audio> element for the whole songs section.
   Every entry point (index play buttons, recording cards, lyric lines, inline
   clips) drives this one element, so only one thing ever sounds at once. With
   nav.js, it survives moving between the index and song pages.

   Recordings are registered as "<song-slug>:<version>" (e.g. "poppy-o:original").
   A queue (playlist) decides what plays when a recording ends. */
(function(){
const fmt=s=>{s=Math.max(0,Math.floor(s||0));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')};
const ICON='<svg class="i-play" viewBox="0 0 16 16"><path d="M4 2.5v11l9.5-5.5z" fill="currentColor"/></svg><svg class="i-pause" viewBox="0 0 16 16"><rect x="3.5" y="2.5" width="3" height="11" fill="currentColor"/><rect x="9.5" y="2.5" width="3" height="11" fill="currentColor"/></svg>';
const SKIP_B='<svg viewBox="0 0 16 16"><rect x="2.5" y="3" width="2" height="10" fill="currentColor"/><path d="M13.5 3v10L5.5 8z" fill="currentColor"/></svg>';
const SKIP_F='<svg viewBox="0 0 16 16"><rect x="11.5" y="3" width="2" height="10" fill="currentColor"/><path d="M2.5 3v10l8-5z" fill="currentColor"/></svg>';

const audio=new Audio();audio.preload='metadata';
const P={audio,recs:{},rec:null,clip:null,queue:null,songTitle:'',fmt,ICON,_subs:{},_pendingSeek:null};
/* analytics: Umami through trTrack() in /js/analytics.js. Does nothing when that
   isn't loaded (local drafts) or Umami is blocked. Events per the analytics plan:
   songs-play, songs-complete, songs-clip (songs-switch and songs-filter are sent by
   the pages). Before starting playback a page may set P.from to say where it came
   from: 'index' | 'filtered' | 'song-page' (default) | 'switch' (no songs-play). */
const REC_KIND={'original':'original','2026-cover':'cover','bonus':'bonus'};
P.track=(name,data,opts)=>{try{if(window.trTrack)window.trTrack(name,data,opts)}catch(e){}};
P.recProps=id=>{const p=String(id||'').split(':');return{song:p[0],rec:REC_KIND[p[1]]||p[1]}};
P.from=null;let freshId=null;
P.on=(ev,fn)=>{(P._subs[ev]=P._subs[ev]||[]).push(fn)};
P.emit=(ev,d)=>{(P._subs[ev]||[]).forEach(f=>{try{f(d)}catch(e){console.error(e)}})};
/* page scripts subscribe with P.on; nav.js clears those subscriptions when the page changes */
P.resetPage=()=>{P._subs={};P.describe=null};
P.register=(id,r)=>{const old=P.recs[id];P.recs[id]=Object.assign({},old||{},r);if(old&&!r.cues&&old.cues)P.recs[id].cues=old.cues};
P.slugOf=id=>id?id.split(':')[0]:null;
/* register every recording of every song (from SongsContent.loadAll) */
P.registerSongs=S=>{S.forEach(s=>s.R.forEach(r=>{const id=s.slug+':'+r.key;
  if(!P.recs[id])P.register(id,{label:r.label,title:s.title,src:r.src,vtt:r.vtt,href:s.href,slug:s.slug,key:r.key,duration:0})}))};
P.dur=()=>{const r=P.recs[P.rec];return (audio.duration&&isFinite(audio.duration))?audio.duration:(r&&r.duration)||0};
function loadCues(id){const r=P.recs[id];if(!r||r.cues||!r.vtt||r._loading||!window.SongsContent)return;
  r._loading=true;SongsContent.fetchText(r.vtt).then(t=>{if(!r.cues){r.cues=SongsContent.vtt(t).map(c=>({start:c.start,end:c.end,text:c.text,stanza:/\.l1$/.test(c.id||'')}));drawTrack()}}).catch(()=>{})}
P.load=(id)=>{if(P.rec===id)return;P.rec=id;freshId=id;const r=P.recs[id];P._pendingSeek=null;audio.src=r.src;audio.load();loadCues(id);drawTrack();P.emit('recording',id)};
P.play=()=>{const p=audio.play();if(p&&p.catch)p.catch(e=>{if(e.name!=='AbortError'){console.warn('Playback failed:',e);P.toast('Couldn’t play '+(P.recs[P.rec]||{}).src)}});return p};
P.pause=()=>audio.pause();
P.toggle=()=>{if(!P.rec)return;audio.paused?P.play():P.pause()};
P.time=()=>P._pendingSeek!=null?P._pendingSeek:audio.currentTime;
P.seek=t=>{t=Math.max(0,t);if(audio.readyState<1){P._pendingSeek=t;tick();return}try{audio.currentTime=t}catch(e){P._pendingSeek=t}tick()};
audio.addEventListener('loadedmetadata',()=>{const r=P.recs[P.rec];if(r)r.duration=audio.duration;if(P._pendingSeek!=null){audio.currentTime=P._pendingSeek;P._pendingSeek=null}drawTrack();P.emit('duration',P.rec)});
P.playClip=(id,start,end,label)=>{
  if(P.clip&&P.clip.start===start&&P.clip.rec===id&&!audio.paused){P.pause();return}
  P.load(id);freshId=id;P.from='clip';P.track('songs-clip',P.recProps(id));P.clip={rec:id,start,end,label};P.seek(start);P.play();P.emit('clip',P.clip);syncBar();
};
P.endClip=()=>{if(!P.clip)return;const c=P.clip;P.clip=null;P.emit('clipend',c);syncBar()};

/* ── queue ──────────────────────────────────────────────────────────────
   {label, ids:[recording ids], i}. Whatever started playback sets it. */
P.setQueue=(ids,i,label)=>{P.queue={ids,i:Math.max(0,i),label:label||''};P.emit('queue',P.queue);syncBar()};
P.playQueueAt=i=>{const q=P.queue;if(!q||i<0||i>=q.ids.length)return false;q.i=i;if(P.clip)P.endClip();
  const id=q.ids[i];if(P.rec===id){P.seek(0);freshId=id}else P.load(id);P.play();P.emit('queue',q);syncBar();return true};
P.next=()=>{const q=P.queue;if(q&&q.i+1<q.ids.length)return P.playQueueAt(q.i+1);return false};
P.prev=()=>{const q=P.queue;if(P.time()>4||!q||q.i===0){P.seek(0);return true}return P.playQueueAt(q.i-1)};
/* keep the queue's position honest when something inside it is chosen directly */
P.syncQueueTo=id=>{const q=P.queue;if(!q)return false;const i=q.ids.indexOf(id);if(i<0)return false;q.i=i;syncBar();return true};
/* the default playlist: every song in track order, preferring one version */
P.albumQueue=(fromId)=>{
  const S=window.SONGS||[];const key=fromId.split(':')[1];
  const ids=S.map(s=>{const k=s.R.some(r=>r.key===key)?key:(s.R[0]&&s.R[0].key);return k?s.slug+':'+k:null}).filter(Boolean);
  let i=ids.indexOf(fromId);if(i<0){ids.unshift(fromId);i=0}
  P.setQueue(ids,i,'All songs');
};

P.toast=msg=>{const el=bar&&bar.querySelector('.pl-toast');if(!el)return;el.textContent=msg;el.classList.add('show');clearTimeout(P._tt);P._tt=setTimeout(()=>el.classList.remove('show'),2400)};
/* a page may set P.describe(t) to label the current moment; otherwise the lyric line from the cues */
P.describe=null;
function cueText(t){const r=P.recs[P.rec];if(!r||!r.cues)return'';let best=null;
  for(const c of r.cues){if(c&&c.start<=t+0.05&&(!best||c.start>=best.start))best=c}
  return best&&(best.inst?'— instrumental —':t<=best.end+4?best.text:'— instrumental —')||''}

let bar;
function build(){
  bar=document.getElementById('player');if(!bar||bar.dataset.built)return;bar.dataset.built='1';
  bar.innerHTML='<div class="pl-ctrls"><button class="pl-skip" type="button" data-skip="-1" aria-label="Previous song">'+SKIP_B+'</button><button class="pbtn" type="button" aria-label="Play">'+ICON+'</button><button class="pl-skip" type="button" data-skip="1" aria-label="Next song">'+SKIP_F+'</button></div><div class="pl-info"><div class="pl-kicker"></div><a class="pl-title"></a><div class="pl-line"></div></div><div class="pl-scrub" role="slider" aria-label="Seek" tabindex="0"><div class="pl-track"><div class="pl-insts"></div><div class="pl-fill"></div></div><div class="pl-ticks"></div><div class="pl-range"></div><div class="pl-knob"></div></div><div class="pl-time"><span class="pl-cur">0:00</span><span style="opacity:.4">/</span><span class="pl-dur">0:00</span></div><div class="pl-toast"></div>';
  bar.querySelector('.pbtn').addEventListener('click',P.toggle);
  bar.querySelectorAll('.pl-skip').forEach(b=>b.addEventListener('click',()=>{P.from='next-track';b.dataset.skip==='1'?P.next():P.prev();if(!freshId)P.from=null}));
  const sc=bar.querySelector('.pl-scrub');
  const seekFromX=x=>{const r=sc.getBoundingClientRect();const f=Math.min(1,Math.max(0,(x-r.left)/r.width));if(P.clip)P.endClip();P.seek(f*P.dur());P.emit('scrub')};
  sc.addEventListener('pointerdown',e=>{if(!P.rec)return;sc.setPointerCapture(e.pointerId);seekFromX(e.clientX);const mv=ev=>seekFromX(ev.clientX);const up=()=>{sc.removeEventListener('pointermove',mv);sc.removeEventListener('pointerup',up)};sc.addEventListener('pointermove',mv);sc.addEventListener('pointerup',up)});
  sc.addEventListener('keydown',e=>{if(e.key==='ArrowRight'){P.seek(P.time()+5);e.preventDefault()}if(e.key==='ArrowLeft'){P.seek(P.time()-5);e.preventDefault()}});
  document.addEventListener('keydown',e=>{if(e.code==='Space'&&!/INPUT|TEXTAREA|BUTTON|A/.test(e.target.tagName)&&e.target.getAttribute('role')!=='button'){e.preventDefault();P.toggle()}});
}
function drawTrack(){
  if(!bar)return;const r=P.recs[P.rec];if(!r)return;const d=P.dur();
  bar.querySelector('.pl-dur').textContent=d?fmt(d):'–:––';
  const cues=(r.cues||[]).filter(Boolean);
  const gaps=[];let prevEnd=0;cues.slice().sort((a,b)=>a.start-b.start).forEach(c=>{if(c.inst){gaps.push([c.start,c.end])}else{if(c.start-prevEnd>6)gaps.push([prevEnd,c.start]);prevEnd=Math.max(prevEnd,c.end)}});
  if(d&&cues.length&&d-prevEnd>6)gaps.push([prevEnd,d]);
  bar.querySelector('.pl-insts').innerHTML=d?gaps.map(g=>'<div class="pl-inst" style="left:'+(g[0]/d*100)+'%;width:'+((g[1]-g[0])/d*100)+'%"></div>').join(''):'';
  bar.querySelector('.pl-ticks').innerHTML=d?cues.filter(c=>c.stanza&&c.start>0).map(c=>'<div class="pl-tick" style="left:'+(c.start/d*100)+'%"></div>').join(''):'';
  syncBar();
}
function syncBar(){
  if(!bar)return;const r=P.recs[P.rec];if(!r)return;const t=P.time(),d=P.dur()||1;
  bar.classList.remove('hidden');document.body.classList.add('has-player');
  bar.querySelector('.pl-fill').style.width=(t/d*100)+'%';
  bar.querySelector('.pl-knob').style.left=(t/d*100)+'%';
  bar.querySelector('.pl-cur').textContent=fmt(t);
  const b=bar.querySelector('.pbtn');b.classList.toggle('playing',!audio.paused);b.setAttribute('aria-label',audio.paused?'Play':'Pause');
  const rg=bar.querySelector('.pl-range');
  if(P.clip){rg.style.display='block';rg.style.left=(P.clip.start/d*100)+'%';rg.style.width=((P.clip.end-P.clip.start)/d*100)+'%'}else rg.style.display='none';
  const q=P.queue,inQ=q&&q.ids[q.i]===P.rec;
  bar.querySelector('.pl-kicker').innerHTML=(P.clip?'<span class="clip">Clip · '+fmt(P.clip.start)+'–'+fmt(P.clip.end)+'</span> · ':'')+r.label+(inQ&&!P.clip&&q.ids.length>1?' <span class="pl-q">· '+(q.label?q.label+' ':'')+(q.i+1)+'/'+q.ids.length+'</span>':'');
  const ti=bar.querySelector('.pl-title');ti.textContent=r.title||P.songTitle||'';if(r.href)ti.href=r.href;else ti.removeAttribute('href');
  bar.querySelector('.pl-line').textContent=(P.describe&&P.describe(t))||cueText(t);
  const [bk,fw]=bar.querySelectorAll('.pl-skip');fw.disabled=!(inQ&&q.i+1<q.ids.length);bk.disabled=!P.rec;
}
/* timeupdate only fires ~4×/sec; a rAF loop while playing keeps the lyric
   highlight and clip stops tight. */
let raf=0;
function tick(){
  if(P.clip&&audio.currentTime>=P.clip.end&&!audio.paused){P.pause();P.endClip()}
  if(!P.clip&&!audio.paused&&P.rec){const d=P.dur();if(d>30&&audio.currentTime>=d*0.9)P.track('songs-complete',P.recProps(P.rec),{once:true})}
  syncBar();P.emit('time',P.time());
}
function loop(){tick();if(!audio.paused)raf=requestAnimationFrame(loop)}
audio.addEventListener('play',()=>{
  if(freshId&&freshId===P.rec){const from=P.from||'song-page';if(from!=='switch')P.track('songs-play',Object.assign(P.recProps(P.rec),{from}))}
  freshId=null;P.from=null;cancelAnimationFrame(raf);raf=requestAnimationFrame(loop);syncBar();P.emit('state')});
audio.addEventListener('pause',()=>{cancelAnimationFrame(raf);tick();P.emit('state')});
audio.addEventListener('seeked',tick);
audio.addEventListener('ended',()=>{if(P.clip){P.endClip();tick();P.emit('state');return}
  const q=P.queue;if(q&&q.ids[q.i]===P.rec){P.from='next-track';if(P.next())return;P.from=null}tick();P.emit('state')});
audio.addEventListener('error',()=>{const r=P.recs[P.rec];if(!audio.src)return;console.warn('Audio error',r&&r.src,audio.error);P.toast('Audio file not found: '+(r?r.src:''))});

/* per-page chrome: info modal and the player bar's space at the bottom */
P.pageChrome=()=>{
  build();if(P.rec){syncBar();drawTrack()}
  const btn=document.getElementById('footer-info-btn'),m=document.getElementById('info-modal');if(!btn||!m)return;
  const c=document.getElementById('info-modal-close'),d=m.querySelector('.info-modal');const close=()=>{m.classList.remove('open');m.setAttribute('aria-hidden','true')};
  const sig=window.SongsNav?{signal:SongsNav.signal}:{};
  btn.addEventListener('click',e=>{e.stopPropagation();m.classList.add('open');m.setAttribute('aria-hidden','false')});c.addEventListener('click',close);m.addEventListener('click',e=>{if(!d.contains(e.target))close()});document.addEventListener('keydown',e=>{if(e.key==='Escape')close()},sig);
};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',P.pageChrome);else P.pageChrome();

window.SongPlayer=P;
})();
