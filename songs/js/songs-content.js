/* Markdown + WebVTT → page.
   Every song page and the index read their text from content/*.md and their
   timing from timing/*.vtt. Runs in the browser so a re-pull from Notion shows
   on reload. (A production build would bake this into static HTML.) */
(function(){
const norm=s=>String(s).toLowerCase().replace(/[’‘]/g,"'").replace(/[“”]/g,'"').replace(/\s+/g,' ').trim();
const bare=s=>norm(s).replace(/[^a-z0-9 ]/g,'').replace(/\s+/g,' ').trim();
const slug=s=>norm(s).replace(/'/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

function parse(txt){
  txt=txt.replace(/\r/g,'').replace(/<!--[\s\S]*?-->/g,'');
  const meta={},keys=[];let body=txt;const m=txt.match(/^\s*---\n([\s\S]*?)\n---\n?/);
  if(m){body=txt.slice(m[0].length);m[1].split('\n').forEach(l=>{const i=l.indexOf(':');if(i>0){const k=l.slice(0,i).trim(),v=l.slice(i+1).trim();meta[k.toLowerCase()]=v;keys.push([k,v])}})}
  const sec={_:[]};let cur='_';body.split('\n').forEach(l=>{const h=l.match(/^#\s+(.+)$/);if(h){cur=norm(h[1]);sec[cur]=[]}else sec[cur].push(l)});
  return{meta,keys,sec};
}
/* Audio files sit in songs/audio/ (git-ignored) for the local draft, and in the
   Cloudflare R2 bucket served at audio.travelinreid.com on the live site, under the
   same file names. */
const LOCAL=location.protocol==='file:'||/^(localhost|127\.0\.0\.1|\[::1\]|.*\.localhost)$/.test(location.hostname);
const AUDIO_BASE=LOCAL?'audio/':'https://audio.travelinreid.com/';
const audioUrl=p=>!p||/^https?:/.test(p)?p:AUDIO_BASE+p.replace(/^audio\//,'');
function recordings(lines){
  const r=[];let c=null;(lines||[]).forEach(l=>{const t=l.trim(),h=t.match(/^##\s+(.+)/);
    if(h){const lab=h[1].trim();c={label:lab,key:/^bonus\b/i.test(lab)?'bonus':slug(lab),text:[]};r.push(c);return}
    if(!c||!t)return;let a;
    if(a=t.match(/^audio:\s*(.*)$/i))c.src=audioUrl(a[1]);
    else if(a=t.match(/^timing:\s*(.*)$/i))c.vtt=a[1];
    else c.text.push(t)});
  r.forEach((c,i)=>{c.title=c.text[0]||c.label;c.desc=c.text.slice(1).join(' ');c.bonus=i>1});return r;
}
/* Lyrics. Each sung line gets the same cue ID the VTT files use:
   section[.occurrence].l<line>, occurrence only when a label repeats. */
function lyrics(lines){
  const st=[];let c=null;(lines||[]).forEach(l=>{const t=l.trim(),h=t.match(/^\[(.+)\]$/);
    if(h){const p=h[1].split('|').map(s=>s.trim());c={label:p[0],note:p[1]||'',lines:[]};st.push(c);return}
    if(!t)return;if(!c){c={label:'',note:'',lines:[]};st.push(c)}c.lines.push(t)});
  const total={},seen={};
  st.forEach(s=>{if(s.lines.length){const k=slug(s.label);total[k]=(total[k]||0)+1}});
  let i=0;const rows=[];
  st.forEach(s=>{
    if(!s.lines.length){const L=norm(s.label);s.inst=/^intro/.test(L)?'intro':/^outro/.test(L)?'outro':'brk';s.rows=[{i:i++,text:L==='break'?'Instrumental break':s.label,inst:s.inst}]}
    else{const k=slug(s.label);seen[k]=(seen[k]||0)+1;const base=k+(total[k]>1?'.'+seen[k]:'');s.rows=s.lines.map((t,j)=>({i:i++,text:t,id:base+'.l'+(j+1)}))}
    rows.push(...s.rows)});
  return{stanzas:st,rows};
}
/* WebVTT → [{id,start,end,text,flag}]. A "NOTE ⚑ …" just before a cue flags it. */
function vtt(txt){
  const ts=s=>{const p=s.trim().split(':').map(Number);return p.length===3?p[0]*3600+p[1]*60+p[2]:p[0]*60+p[1]};
  const out=[];let flag=null;
  txt.replace(/\r/g,'').split(/\n{2,}/).forEach(b=>{
    const ls=b.trim().split('\n');if(!ls[0]||ls[0]==='WEBVTT')return;
    if(/^NOTE/.test(ls[0])){const f=ls[0].match(/^NOTE\s*⚑\s*(.*)$/);if(f)flag=f[1].trim()||'check';return}   // only a "NOTE ⚑ …" line flags the next cue; the header note doesn't
    const k=ls.findIndex(l=>l.includes('-->'));if(k<0)return;
    const [a,z]=ls[k].split('-->');
    out.push({id:k>0?ls[0].trim():null,start:ts(a),end:ts(z.trim().split(/\s/)[0]),text:ls.slice(k+1).join(' '),flag});flag=null});
  return out;
}
function summary(file,txt,n){
  const d=parse(txt),L=lyrics(d.sec.lyrics),R=recordings(d.sec.recordings);
  const first=d.meta['first line']||L.rows.filter(r=>!r.inst).slice(0,1).map(r=>r.text).join('');
  const tags=(d.meta['cover style']||'').split('|').map(t=>t.trim()).filter(Boolean);
  // "Cover style" lists one genre per cover, in recording order: the first is the
  // 2026 Cover's, the second the Bonus cover's. Each cover recording carries its genre.
  R.filter(r=>r.key!=='original').forEach((r,i)=>{r.tag=tags[i]||null});
  return{n:+d.meta.number||n,tags,slug:d.meta.slug||file,file,title:d.meta.title||file,recs:R.map(r=>r.label),first,href:'song.html?s='+encodeURIComponent(d.meta.slug||file),doc:d,L,R};
}
const _txt={};
function fetchText(p){if(!_txt[p])_txt[p]=fetch(p,{cache:'no-store'}).then(r=>{if(!r.ok)throw new Error(p+' ('+r.status+')');return r.text()}).catch(e=>{delete _txt[p];throw e});return _txt[p]}
let _all=null;
function loadAll(){ // cached for the visit, so moving between pages doesn't refetch every song
  if(!_all)_all=loadAllFresh().catch(e=>{_all=null;throw e});
  return _all;
}
async function loadAllFresh(){
  const files=window.SONG_FILES||[];
  const out=await Promise.all(files.map((f,i)=>fetchText('content/songs/'+f+'.md').then(t=>summary(f,t,i+1)).catch(e=>{console.warn(e);return null})));
  return out.filter(Boolean).sort((a,b)=>a.n-b.n);
}

/* clip refs: [text](#recording "Section: first line … last line") */
function resolve(ref,L){
  ref=ref.trim();let from=0,to=Infinity,q=ref,stz=null;
  if(ref.charAt(0)==='@'){ // exact cue IDs from the Notion importer: "@first-id last-id"
    const ids=ref.slice(1).trim().split(/\s+/),ix=id=>{const r=L.rows.find(r=>r.id===id);return r?r.i:-1};
    const a=ix(ids[0]),b=ix(ids[ids.length-1]);return a<0||b<0?null:[a,b]}
  const byLabel=lab=>{
    const n=norm(lab);
    let s=L.stanzas.find(s=>norm(s.label+(s.note?' '+s.note:''))===n)||L.stanzas.find(s=>norm(s.label)===n);
    if(s)return s;
    const m=lab.match(/^(.*?)\s+(\d+)$/);   // "Chorus 3" = third chorus
    if(m){const all=L.stanzas.filter(s=>norm(s.label)===norm(m[1]));return all[+m[2]-1]||null}
    return null};
  const whole=byLabel(ref);if(whole)return[whole.rows[0].i,whole.rows[whole.rows.length-1].i];
  const m=ref.match(/^([^:]+):\s*(.*)$/);if(m&&(stz=byLabel(m[1]))){from=stz.rows[0].i;to=stz.rows[stz.rows.length-1].i;q=m[2]}
  const parts=q.split(/\s*(?:…|\.\.\.)\s*/).filter(Boolean);
  const find=(t,f,lim)=>{const n=bare(t);const r=L.rows.find(r=>r.i>=f&&r.i<=lim&&bare(r.text).includes(n));return r?r.i:-1};
  let a=find(parts[0]||'',from,to);if(a<0)a=find(parts[0]||'',0,Infinity);if(a<0)return null;
  const b=parts[1]?find(parts[1],a,Infinity):a;return b<0?null:[a,b];
}
function inline(s,ctx){
  const toks=[];const tok=h=>{toks.push(h);return '\u0000'+(toks.length-1)+'\u0000'};
  s=s.replace(/\[([^\]]+)\]\(([^)\s]*)(?:\s+"([^"]*)")?\)/g,(m,t,h,ti)=>{
    const txt=inline(t,null);
    if(ctx&&h.charAt(0)==='#'){const key=slug(h.slice(1)),rec=ctx.R.find(r=>r.key===key);const rg=rec&&resolve(ti||t,ctx.L);
      if(rg)return tok('<span class="snip" data-rec="'+key+'" data-from="'+rg[0]+'" data-to="'+rg[1]+'">'+txt+'</span>');
      console.warn('Clip not found:',h,ti||t);return tok('<span class="snip-missing" title="Clip not found: '+esc(h+' '+(ti||''))+'">'+txt+'</span>')}
    const ext=/^https?:/i.test(h)&&!h.startsWith(location.origin);   // outside links open alongside, so the music keeps playing
    return tok('<a href="'+h+'"'+(ext?' target="_blank" rel="noopener"':'')+'>'+txt+'</a>')});
  // Draft placeholders: [facts only Reid has]
  s=s.replace(/\[([^\]]+)\]/g,(m,t)=>tok('<span class="ph" title="Placeholder from the Notion draft">['+t+']</span>'));
  s=s.replace(/\*\*\*(.+?)\*\*\*/g,'<strong><em>$1</em></strong>').replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/\*(.+?)\*/g,'<em>$1</em>').replace(/(^|[\s(“"])_(.+?)_(?=[\s).,;:!?”"]|$)/g,'$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g,(m,k)=>toks[k]);
}
function blocks(lines,ctx,photoBase){
  const out=[];let para=[],quote=null;
  const fp=()=>{if(para.length){out.push('<p>'+inline(para.join(' '),ctx)+'</p>');para=[]}};
  const fq=()=>{if(!quote)return;let cite='';const last=quote[quote.length-1];if(/^(—|--)\s*/.test(last)){cite=last.replace(/^(—|--)\s*/,'');quote.pop()}
    out.push('<blockquote>'+inline(quote.join(' '),ctx)+(cite?'<cite>'+inline(cite,ctx)+'</cite>':'')+'</blockquote>');quote=null};
  (lines||[]).forEach(l=>{const t=l.trim();
    if(!t){fp();fq();return}
    let m;
    if(/^---+$/.test(t)){fp();fq();out.push('<hr>');return}
    if(m=t.match(/^##\s+(.+)/)){fp();fq();out.push('<h2>'+inline(m[1],ctx)+'</h2>');return}
    if(m=t.match(/^!\[([^\]]*)\]\(([^)\s]*)(?:\s+"([^"]*)")?\)$/)){fp();fq();
      const cls='nph'+(out.length===0?' nph-lead':'')+(m[3]?' '+m[3].split(/\s+/).map(x=>esc(x)).join(' '):'');
      const media=(!m[2]||m[2]==='photo')?'<div class="ph-photo">Photo to come</div>':'<img src="'+m[2]+'" alt="'+esc(m[1])+'">';
      out.push('<figure class="'+cls+'">'+media+(m[1]?'<figcaption>'+inline(esc(m[1]),ctx)+'</figcaption>':'')+'</figure>');return}
    if(m=t.match(/^>\s?(.*)/)){fp();(quote=quote||[]).push(m[1]);return}
    if(m=t.match(/^\[[^\]]*\]\((https?:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{6,}))[^)]*\)$/)){fp();fq();
      out.push('<figure class="nph video"><div class="video-frame"><iframe src="https://www.youtube-nocookie.com/embed/'+m[2]+'" title="YouTube video" allow="encrypted-media; picture-in-picture" allowfullscreen loading="lazy"></iframe></div></figure>');return}
    fq();para.push(t)});
  fp();fq();return out.join('');
}
window.SongsContent={parse,recordings,lyrics,vtt,blocks,inline,loadAll,fetchText,summary,slug,esc,LOCAL,AUDIO_BASE};
})();
