/* Serves audio files from the R2 bucket bound as AUDIO, honouring HTTP range
   requests. Browsers ask for byte ranges when a listener scrubs; without a
   206 Partial Content reply, Chrome can't seek and snaps back.
   Paths map straight to object names: /poppy-o.original.m4a → "poppy-o.original.m4a". */
const TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', vtt: 'text/vtt' };

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const key = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  if (!key || key === 'index.html') return env.ASSETS.fetch(request);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors() });
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD, OPTIONS' } });

  const range = parseRange(request.headers.get('range'));
  let obj;
  try {
    obj = request.method === 'HEAD'
      ? await env.AUDIO.head(key)
      : await env.AUDIO.get(key, range ? { range } : undefined);
  } catch (e) {
    obj = 'unsatisfiable';
  }
  if (obj === 'unsatisfiable' || (obj && range && 'offset' in range && range.offset >= obj.size)) {
    const meta = await env.AUDIO.head(key);   // a range that starts past the end of the file
    if (!meta) return notFound();
    return new Response(null, { status: 416, headers: { ...cors(), 'content-range': `bytes */${meta.size}` } });
  }
  if (!obj) return notFound();

  const h = new Headers(cors());
  obj.writeHttpMetadata(h);
  if (!h.get('content-type') || h.get('content-type') === 'application/octet-stream')
    h.set('content-type', TYPES[key.split('.').pop().toLowerCase()] || 'application/octet-stream');
  h.set('etag', obj.httpEtag);
  h.set('accept-ranges', 'bytes');
  h.set('cache-control', 'public, max-age=86400');

  if (range) {
    const size = obj.size;
    const offset = 'suffix' in range ? Math.max(0, size - range.suffix) : range.offset;
    const length = 'suffix' in range ? size - offset : Math.min(range.length ?? size - offset, size - offset);
    h.set('content-range', `bytes ${offset}-${offset + length - 1}/${size}`);
    h.set('content-length', String(length));
    return new Response(request.method === 'HEAD' ? null : obj.body, { status: 206, headers: h });
  }
  h.set('content-length', String(obj.size));
  return new Response(request.method === 'HEAD' ? null : obj.body, { status: 200, headers: h });
}

/* "bytes=0-99", "bytes=5000-", "bytes=-500" → an R2 range; anything else (including
   several ranges at once) → null, which serves the whole file */
function parseRange(header) {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header || '').trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  if (m[1] === '') return Number(m[2]) > 0 ? { suffix: Number(m[2]) } : null;
  const offset = Number(m[1]);
  if (m[2] === '') return { offset };
  const end = Number(m[2]);
  return end >= offset ? { offset, length: end - offset + 1 } : null;
}

function cors() {
  return { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range, content-length, accept-ranges' };
}
function notFound() { return new Response('Not found', { status: 404, headers: cors() }); }
