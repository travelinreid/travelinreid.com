/* Shared bits for the songs pages: the rights notice, the "tell me about it" form,
   and photo sizing. Used by song-page.js and the index. */
(function(){
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const FORM_ACTION='https://formspree.io/f/mjyrgoyr';   // Reid's Formspree form (also used by the Photography page)
const OWNER='Reid Williams', CONTACT='hey@travelinreid.com';

/* the rights notice that closes each song page, below the next-song cards */
function rights(){
  return '<section class="rights-end" aria-label="Rights"><div class="rights-in">'
    +'<p class="rights-main"><b>Words &amp; music</b> © <b>'+OWNER+'. All rights reserved.</b></p>'
    +'<p>The lyrics and recordings here may not be copied, reproduced, or shared without permission. To ask about using a song, <a href="mailto:'+CONTACT+'">get in touch</a>.</p>'
    +'</div></section>';
}

/* a private note to Reid about one song (title) or the whole project (no title) */
function responseForm(title){
  const about=title?'“'+esc(title)+'”':'these songs';
  return '<section class="respond" aria-label="Send a note">'
    +'<div class="respond-k">Tell me about it</div>'
    +'<h2>'+(title?'What did '+about+' do for you?':'I’d love to hear what you think')+'</h2>'
    +'<p>A reaction, a memory it brought back, a style you think one of them should try next, or even that AI music is gross. I’ll take it all.</p>'
    +'<form class="respond-form" action="'+FORM_ACTION+'" method="POST">'
    +'<input type="hidden" name="_subject" value="Song note: '+(title?esc(title):'the songs project')+' (travelinreid.com)">'
    +'<input type="hidden" name="song" value="'+(title?esc(title):'(the whole project)')+'">'
    +'<input type="hidden" name="page" value="">'
    +'<div class="respond-hp" aria-hidden="true"><label>Leave this empty <input type="text" name="_gotcha" tabindex="-1" autocomplete="off"></label></div>'
    +'<label class="respond-msg"><span>Your note</span><textarea name="message" rows="5" required></textarea></label>'
    +'<div class="respond-row"><label><span>Name <em>(optional)</em></span><input type="text" name="name" autocomplete="name"></label>'
    +'<label><span>Email <em>(if you’d like a reply)</em></span><input type="email" name="email" autocomplete="email"></label></div>'
    +'<label class="respond-ok"><input type="checkbox" name="ok_to_share" value="yes"> It’s fine to share this on the site, with my first name.</label>'
    +'<div class="respond-actions"><button type="submit">Send it →</button><span class="respond-status" role="status" aria-live="polite"></span></div>'
    +'</form></section>';
}

function wire(root){
  // photos: portrait shots get a smaller, centred frame
  root.querySelectorAll('.nph img').forEach(img=>{
    const fit=()=>{if(img.naturalHeight>img.naturalWidth*1.08)img.closest('.nph').classList.add('portrait')};
    if(img.complete&&img.naturalWidth)fit();else img.addEventListener('load',fit,{once:true});
  });
  // the note form posts in place
  root.querySelectorAll('.respond-form').forEach(f=>{
    f.querySelector('[name=page]').value=location.href;
    f.addEventListener('submit',async e=>{
      e.preventDefault();
      const st=f.querySelector('.respond-status'),btn=f.querySelector('button[type=submit]');
      btn.disabled=true;st.textContent='Sending…';st.className='respond-status';
      try{
        const r=await fetch(f.action,{method:'POST',body:new FormData(f),headers:{Accept:'application/json'}});
        if(!r.ok)throw new Error(r.status);
        f.reset();f.querySelector('[name=page]').value=location.href;
        st.textContent='Thanks — it’s on its way to me.';st.classList.add('ok');
        // analytics: which songs draw notes (nothing typed into the form is sent)
        try{if(window.trTrack){const sl=(new URLSearchParams(location.search).get('s'))||'index';trTrack('site-contact-submit',{form:'song-note',song:sl})}}catch(e){}
      }catch(err){
        st.innerHTML='That didn’t go through. You can also email <a href="mailto:'+CONTACT+'">'+CONTACT+'</a>.';st.classList.add('err');
      }finally{btn.disabled=false}
    });
  });
}
window.SongExtras={rights,responseForm,wire};
})();
