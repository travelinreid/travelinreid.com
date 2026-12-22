/* Builds a song page from content/songs/<slug>.md and its timing/*.vtt files, then starts song.js. */
(async function(){
const C=window.SongsContent,esc=C.esc,pad=n=>String(n).padStart(2,'0');
const all=await C.loadAll();window.SONGS=all;SongPlayer.registerSongs(all);
const want=new URLSearchParams(location.search).get('s');
const me=all.find(s=>s.slug===want)||all[0];
if(!me){document.querySelector('.notes').innerHTML='<p>Couldn’t load song content.</p>';return}
const d=me.doc,L=me.L,R=me.R;
document.title=me.title+' — Songs — travelinreid';
document.querySelector('.sb-now').innerHTML='<span>'+pad(me.n)+'</span>'+esc(me.title);
document.querySelector('.song-no').textContent='No. '+pad(me.n)+(C.LOCAL?' · draft '+(all.indexOf(me)+1)+' of '+all.length:'');
document.querySelector('.song-head h1').textContent=me.title;
const skip=['number','title','slug','first line','cover style'];
// credits: a © before Reid's name in the Words / Music rows stands in for a separate rights line
const credit=(k,v)=>/words|music/i.test(k)?C.inline(esc(v)).replace(/\bReid Williams\b/,'© Reid Williams'):C.inline(esc(v));
document.querySelector('.song-meta').innerHTML=d.keys.filter(([k])=>!skip.includes(k.toLowerCase())).map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+credit(k,v)+'</dd>').join('')+(R.length?'<dt>Recordings</dt><dd>Original'+(me.tags||[]).map(t=>' · <a class="meta-tag" href="index.html?tag='+encodeURIComponent(t)+'" title="All songs with a '+esc(t)+' cover">'+esc(t)+'</a>').join('')+'</dd>':'');
document.querySelector('.recs-grid').innerHTML=R.map(r=>'<button type="button" class="rcard" data-rec="'+r.key+'"><span class="rk'+(r.bonus?' bonus':'')+'">'+(r.bonus?'Bonus':esc(r.label))+'</span><span class="rdur"></span><span class="rt">'+C.inline(esc(r.title))+'</span><span class="rd">'+C.inline(esc(r.desc))+'</span><span class="pbtn" aria-hidden="true">'+SongPlayer.ICON+'</span></button>').join('');

/* timing: one VTT per recording, matched to lyric rows by cue ID */
const timings=await Promise.all(R.map(r=>r.vtt?C.fetchText(r.vtt).then(C.vtt).catch(e=>{console.warn(e);return[]}):Promise.resolve([])));
const recs={};
R.forEach((r,k)=>{
  const byId={};timings[k].forEach(c=>{if(c.id)byId[c.id]=c});
  const cues=L.rows.map(row=>{const c=row.id&&byId[row.id];return c?{start:c.start,end:c.end,text:row.text,flag:c.flag}:null});
  // instrumental rows ([Intro], [Break], [Outro]) span the gap around them
  L.rows.forEach((row,i)=>{if(!row.inst)return;
    let prev=0;for(let j=i-1;j>=0;j--)if(cues[j]){prev=cues[j].end;break}
    let next=null;for(let j=i+1;j<cues.length;j++)if(cues[j]){next=cues[j].start;break}
    cues[i]={start:prev,end:next!=null?next:prev+20,text:row.text,inst:true}});
  // first row of each stanza gets a tick on the scrub bar
  L.stanzas.forEach(s=>{const c=cues[s.rows[0].i];if(c)c.stanza=true});
  const missing=L.rows.filter((row,i)=>!row.inst&&!cues[i]).map(r=>r.id);
  if(missing.length)console.warn(r.label+': no timing for',missing);
  const extra=timings[k].filter(c=>c.id&&!L.rows.some(row=>row.id===c.id)).map(c=>c.id);
  if(extra.length)console.warn(r.label+': VTT cues with no matching lyric line',extra);
  recs[r.key]={label:r.label,src:r.src||'',cues};
});

const flagOf=i=>R.map(r=>recs[r.key].cues[i]&&recs[r.key].cues[i].flag?r.label+': '+recs[r.key].cues[i].flag:null).filter(Boolean);
document.querySelector('.lyrics').innerHTML=L.stanzas.map(s=>'<div class="stanza"><div class="st-label">'+esc(s.label)+(s.note?'<em>'+esc(s.note)+'</em>':'')+'</div><div class="st-lines">'+s.rows.map(r=>{
  if(r.inst)return '<p class="ln inst" data-i="'+r.i+'" data-inst="'+r.inst+'"><span class="tx">'+esc(r.text)+'</span><span class="bar"></span></p>';
  const f=flagOf(r.i);
  return '<p class="ln'+(f.length?' flagged':'')+'" data-i="'+r.i+'" data-id="'+r.id+'"'+(f.length?' title="⚑ '+esc(f.join(' · '))+'"':'')+'><span class="flag" aria-hidden="true">⚑</span><span class="tx">'+C.inline(esc(r.text))+'</span></p>'}).join('')+'</div></div>').join('');
document.querySelector('.notes').innerHTML=(C.blocks(d.sec['about the song'],{R,L},me.slug)||'<p class="empty">Commentary coming soon.</p>')+SongExtras.responseForm(me.title);
document.querySelector('.song-end').insertAdjacentHTML('afterend',SongExtras.rights());
SongExtras.wire(document.querySelector('.notes'));
document.querySelector('.lyrics').insertAdjacentHTML('beforeend','<p class="lyr-rights">Lyrics © Reid Williams. All rights reserved.</p>');
document.querySelector('.nextcard .t').textContent='All '+all.length+' songs'+(C.LOCAL?' (draft)':'');
window.SONG={n:me.n,slug:me.slug,title:me.title,defaultRec:R[0]&&R[0].key,recs};
if(!R.length){document.querySelector('.recs-wrap').hidden=true;return}
const s=document.createElement('script');s.src='js/song.js';document.body.appendChild(s);
})();
