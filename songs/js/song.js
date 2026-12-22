/* Song page behaviour. Reads window.SONG (recordings + cue maps built from the VTTs)
   and the lyric markup song-page.js rendered. Recording ids in the shared player
   are "<slug>:<version>"; another song may still be playing when this page opens. */
(function(){
const P=window.SongPlayer,C=window.SONG,fmt=P.fmt,S=window.SONGS||[];
const NAV=window.SongsNav,sig=NAV?{signal:NAV.signal}:{},sigP=NAV?{signal:NAV.signal,passive:true}:{passive:true};
const lyr=document.querySelector('.lyrics'),scroller=document.querySelector('.lyr-scroll');
const rows=[...lyr.querySelectorAll('.ln')].sort((a,b)=>a.dataset.i-b.dataset.i);
const desktop=matchMedia('(min-width:901px)');
const GAP=4; // seconds a line stays lit after it ends before the view treats it as an instrumental gap
const ID=k=>C.slug+':'+k, KEY=id=>id.split(':')[1];
const mine=()=>!!P.rec&&P.slugOf(P.rec)===C.slug;

/* 1 · register this song's recordings, with cues aligned to the lyric rows */
Object.entries(C.recs).forEach(([k,r])=>P.register(ID(k),{label:r.label,title:C.title,src:r.src,cues:r.cues,href:'song.html?s='+encodeURIComponent(C.slug),slug:C.slug,key:k}));
let viewKey=mine()?KEY(P.rec):C.defaultRec;          // the version whose timing the lyrics show
const cuesOf=k=>P.recs[ID(k)].cues;
if(!P.rec)P.load(ID(C.defaultRec));                  // nothing loaded anywhere: ready this song in the bar

/* 2 · recording cards (durations read from each file's metadata) */
const cards=[...document.querySelectorAll('.rcard')];
cards.forEach(c=>{const k=c.dataset.rec,r=P.recs[ID(k)];
  const show=d=>{c.querySelector('.rdur').textContent=fmt(d)};
  if(r.duration)show(r.duration);else{const probe=new Audio();probe.preload='metadata';
    probe.addEventListener('loadedmetadata',()=>{r.duration=r.duration||probe.duration;show(probe.duration)});
    probe.addEventListener('error',()=>{c.querySelector('.rdur').textContent='missing';c.classList.add('missing')});
    probe.src=r.src}
  c.addEventListener('click',()=>choose(k))});
let everPlayed=mine()&&(P.time()>0||!P.audio.paused);

/* start this song (from the start of a line, or from 0) and make it the playlist position */
function startHere(k,at){
  const id=ID(k);if(P.clip)P.endClip();
  if(!P.syncQueueTo(id))P.albumQueue(id);
  viewKey=k;P.load(id);everPlayed=true;P.seek(at||0);P.play();
}
/* switching recordings: land on the same lyric line (same cue ID), same point within it */
function choose(k){
  const id=ID(k);
  if(P.rec===id&&mine()&&everPlayed){if(P.clip)P.endClip();P.toggle();return}
  if(!mine()||!everPlayed){startHere(k,0);return}
  if(P.clip)P.endClip();
  const t=P.time(),line=lastStarted(t),old=line>=0?cuesOf(KEY(P.rec))[line]:null,from=P.rec;
  const resume=everPlayed&&old;
  viewKey=k;P.from='switch';P.track('songs-switch',{song:C.slug,to:P.recProps(id).rec});P.load(id);
  if(P.queue&&P.queue.ids[P.queue.i]===from){P.queue.ids[P.queue.i]=id}   // the playlist follows the switch
  else P.albumQueue(id);
  if(resume){
    const nc=cuesOf(k)[line];
    if(nc){let target;
      if(t<=old.end){const f=Math.min(1,Math.max(0,(t-old.start)/(old.end-old.start||1)));target=nc.start+f*(nc.end-nc.start)}
      else{target=nc.end+(t-old.end);const nx=nextStart(k,line);if(nx!=null)target=Math.min(target,nx-.3)}
      P.seek(target);P.toast('Now playing '+C.recs[k].label+' — picked up at the same line')}
    else{const d0=P.recs[from].duration||1,d1=P.recs[id].duration||d0;P.seek(t/d0*d1);P.toast('Now playing '+C.recs[k].label+' — no timing for that line, jumped to about the same spot')}
  }
  P.play();
}
function nextStart(k,line){const cs=cuesOf(k);for(let j=line+1;j<cs.length;j++)if(cs[j])return cs[j].start;return null}
function syncCards(){cards.forEach(c=>{const on=mine()&&ID(c.dataset.rec)===P.rec;c.classList.toggle('loaded',on);const b=c.querySelector('.pbtn');b.classList.toggle('playing',on&&!P.audio.paused);c.setAttribute('aria-pressed',on)})}

/* 3 · lyric sync */
function lastStarted(t){const cs=cuesOf(viewKey);let k=-1,best=-1;for(let i=0;i<cs.length;i++){const c=cs[i];if(c&&c.start<=t+0.05&&c.start>=best){best=c.start;k=i}}return k}
function activeAt(t){const k=lastStarted(t);if(k<0)return{k,active:-1};const c=cuesOf(viewKey)[k];return{k,active:(c.inst||t<=c.end+GAP)?k:-1}}
P.describe=t=>{if(!mine())return null;if(!everPlayed&&t===0)return'';const {k,active}=activeAt(t);if(active>=0){const c=cuesOf(viewKey)[active];return c.inst?'— instrumental —':c.text}return k<0?'— intro —':'— instrumental —'};
function stamp(){const cs=cuesOf(viewKey);rows.forEach((r,i)=>{let lt=r.querySelector('.lt');if(!lt){lt=document.createElement('span');lt.className='lt';r.appendChild(lt)}lt.textContent=cs[i]?fmt(cs[i].start):'—';r.classList.toggle('nocue',!cs[i])});document.querySelectorAll('.following b').forEach(b=>b.textContent=C.recs[viewKey].label)}
let cur=-2,curK=-2;
function paint(){
  const live=mine()&&everPlayed,t=P.time(),cs=cuesOf(viewKey);
  const {k,active}=live?activeAt(t):{k:-1,active:-1};
  lyr.classList.toggle('started',live);
  if(active!==cur||k!==curK){
    rows.forEach((r,i)=>{r.classList.toggle('now',i===active);r.classList.toggle('past',!!(cs[i]&&k>=0&&cs[i].start<cs[k].start||(i===k&&active<0)))});
    if(active>=0&&following&&!P.audio.paused)follow(rows[active]);cur=active;curK=k}
  if(active>=0){const c=cs[active];rows[active].style.setProperty('--lp',Math.min(1,Math.max(0,(t-c.start)/(c.end-c.start||1))))}
  resumeState();
}
rows.forEach((r,i)=>{r.tabIndex=0;r.setAttribute('role','button');
  const go=()=>{const c=cuesOf(viewKey)[i];if(!c){P.toast('No timing for this line in the '+C.recs[viewKey].label);return}
    following=true;setFollow();
    if(!mine()||P.rec!==ID(viewKey)){startHere(viewKey,c.start);return}
    if(P.clip)P.endClip();everPlayed=true;P.seek(c.start);P.play()};
  r.addEventListener('click',go);r.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go()}})});

/* 4 · follow-along */
let following=true,autoUntil=0;
const followBtn=document.querySelector('.follow'),resumeBtn=document.querySelector('.resume');
function setFollow(){if(followBtn)followBtn.setAttribute('aria-pressed',following)}
function follow(row){
  autoUntil=performance.now()+700;
  if(desktop.matches){const top=row.offsetTop-scroller.clientHeight*.34;scroller.scrollTo({top,behavior:'smooth'})}
  else{const r=row.getBoundingClientRect();window.scrollTo({top:window.scrollY+r.top-window.innerHeight*.38,behavior:'smooth'})}
}
function userScrolled(){if(performance.now()<autoUntil||P.audio.paused||!everPlayed)return;if(following){following=false;setFollow()}}
['wheel','touchmove'].forEach(ev=>{scroller.addEventListener(ev,userScrolled,{passive:true});window.addEventListener(ev,()=>{if(!desktop.matches)userScrolled()},sigP)});
scroller.addEventListener('keydown',e=>{if(/Arrow|Page/.test(e.key))userScrolled()});
function resumeState(){
  if(!resumeBtn)return;const row=rows[cur];let show=false,dir='↓';
  if(!following&&row&&everPlayed&&mine()){const box=desktop.matches?scroller.getBoundingClientRect():{top:0,bottom:window.innerHeight};const r=row.getBoundingClientRect();if(r.bottom<box.top+20){show=true;dir='↑'}else if(r.top>box.bottom-60){show=true}}
  if(!desktop.matches&&document.querySelector('.song-body').dataset.tab==='notes')show=false;
  resumeBtn.classList.toggle('show',show);resumeBtn.textContent=dir+'  Back to the current line';
}
if(followBtn)followBtn.addEventListener('click',()=>{following=!following;setFollow();if(following&&rows[cur])follow(rows[cur])});
resumeBtn.addEventListener('click',()=>{following=true;setFollow();if(rows[cur])follow(rows[cur]);resumeState()});
scroller.addEventListener('scroll',resumeState,{passive:true});window.addEventListener('scroll',resumeState,sigP);

/* review aid, hidden on the site: add ?review to a song page's address to show the
   aligner's ⚑ flags (lines it only partly heard) */
const head=document.querySelector('.lyr-head');
if(head&&new URLSearchParams(location.search).has('review')){const wrap=document.createElement('div');wrap.className='lyr-tools';const fb=document.createElement('button');fb.type='button';fb.className='flags-toggle';fb.setAttribute('aria-pressed',document.body.classList.contains('show-flags'));fb.textContent='⚑ Timing flags ('+rows.filter(r=>r.classList.contains('flagged')).length+')';fb.title='Lines the aligner only partly heard, in any recording';
  fb.addEventListener('click',()=>{const on=document.body.classList.toggle('show-flags');fb.setAttribute('aria-pressed',on)});
  const fl=head.querySelector('.follow');head.insertBefore(wrap,fl);wrap.appendChild(fb);wrap.appendChild(fl)}

/* 5 · inline snippets — same player, so lyric lines light up while a clip plays */
const snips=[...document.querySelectorAll('.snip')];
function range(s){const cs=cuesOf(s.dataset.rec),a=+s.dataset.from,b=+(s.dataset.to||s.dataset.from);if(!cs[a]||!cs[b])return null;return{a,b,start:cs[a].start,end:cs[b].end}}
snips.forEach(s=>{const r=range(s);
  if(!r){s.classList.replace('snip','snip-missing');s.title='Clip has no timing in '+C.recs[s.dataset.rec].label;return}
  s.dataset.dur=fmt(r.end-r.start);s.tabIndex=0;s.setAttribute('role','button');s.setAttribute('aria-label','Play clip: '+s.textContent.trim()+' ('+s.dataset.dur+', '+C.recs[s.dataset.rec].label+')');
  const go=()=>{const r=range(s);everPlayed=true;if(!mine()||KEY(P.rec)!==s.dataset.rec)P.toast('Clip from '+C.recs[s.dataset.rec].label);
    viewKey=s.dataset.rec;P.playClip(ID(s.dataset.rec),r.start,r.end,s.textContent);activeSnip=s;s.classList.remove('done');syncSnips()};
  s.addEventListener('click',go);s.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go()}})});
const liveSnips=snips.filter(s=>s.classList.contains('snip'));
let activeSnip=null;
function syncSnips(){
  liveSnips.forEach(s=>{const on=s===activeSnip&&P.clip;s.classList.toggle('playing',!!(on&&!P.audio.paused));if(!on)s.style.setProperty('--p',0)});
  const r=activeSnip&&P.clip?range(activeSnip):null;
  if(r)activeSnip.style.setProperty('--p',Math.min(1,Math.max(0,(P.time()-r.start)/(r.end-r.start))));
  rows.forEach((row,i)=>row.classList.toggle('in-clip',!!(r&&i>=r.a&&i<=r.b)));
}
P.on('clipend',()=>{if(activeSnip){activeSnip.classList.add('done');activeSnip=null}syncSnips()});

/* 6 · wiring (P.on subscriptions are cleared by nav.js when the page changes) */
P.on('time',()=>{paint();syncSnips()});
P.on('scrub',()=>{if(mine())everPlayed=true});
P.on('state',()=>{if(mine()&&!P.audio.paused)everPlayed=true;syncCards();syncSnips();paint()});
P.on('recording',id=>{if(P.slugOf(id)===C.slug&&KEY(id)!==viewKey){viewKey=KEY(id)}else if(P.slugOf(id)!==C.slug){everPlayed=false}stamp();cur=-2;curK=-2;syncCards();paint()});
stamp();syncCards();paint();
if(mine()&&everPlayed&&rows[lastStarted(P.time())])setTimeout(()=>{const k=activeAt(P.time()).active;if(k>=0)follow(rows[k])},50);

/* 7 · songbar, drawer, prev/next, tabs */
const idx=S.findIndex(s=>s.slug===C.slug),prev=S[idx-1],next=S[idx+1],pad=n=>String(n).padStart(2,'0');
const sbNow=document.querySelector('.sb-now');
const io=new IntersectionObserver(([e])=>sbNow.classList.toggle('show',!e.isIntersecting),{rootMargin:'-100px 0px 0px 0px'});
io.observe(document.querySelector('.song-head h1'));if(NAV)NAV.onLeave(()=>io.disconnect());
const link=(s,el)=>{if(s&&s.href){el.href=s.href}else{el.removeAttribute('href');el.setAttribute('aria-disabled','true')}};
link(prev,document.getElementById('sb-prev'));link(next,document.getElementById('sb-next'));
const endNext=document.getElementById('end-next');
if(next){endNext.querySelector('.t').textContent=pad(next.n)+'  '+next.title;endNext.querySelector('.f').textContent=next.first;endNext.href=next.href}else{endNext.style.visibility='hidden'}
const list=document.querySelector('.dr-list');
list.innerHTML=S.map(s=>{const inner='<span class="dn">'+pad(s.n)+'</span><span>'+s.title+'</span><span class="dc">'+s.recs.length+' rec.</span>';return '<li class="'+(s.slug===C.slug?'cur':'')+'"><a href="'+s.href+'">'+inner+'</a></li>'}).join('');
const openD=()=>{document.body.classList.add('drawer-open');document.querySelector('.dr-close').focus()},closeD=()=>document.body.classList.remove('drawer-open');
document.querySelectorAll('[data-open-contents]').forEach(b=>b.addEventListener('click',openD));
document.querySelector('.dr-close').addEventListener('click',closeD);document.querySelector('.drawer-bg').addEventListener('click',closeD);
list.addEventListener('click',e=>{if(e.target.closest('a'))closeD()});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeD()},sig);
const body=document.querySelector('.song-body');
document.querySelectorAll('.tabs button').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('.tabs button').forEach(x=>x.setAttribute('aria-selected',x===b));body.dataset.tab=b.dataset.tab;resumeState()}));
if(location.hash==='#notes'){const nb=document.querySelector('.tabs button[data-tab="notes"]');if(nb)nb.click()}
})();
