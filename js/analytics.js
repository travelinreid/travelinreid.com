/*
  travelinreid.com analytics loader (Umami Cloud, no cookies)

  One copy of this file, served from https://travelinreid.com/js/analytics.js,
  is loaded by every travelinreid.com site: the main site, Dispatches (Ghost),
  Tiger Tiles, Sweep, FizzBuzz, Shared Meaning and the Samizdat site.
  Change it here and every site picks up the change.

  Add it to a page's <head> with:
    <script src="https://travelinreid.com/js/analytics.js" defer></script>
  (pages on travelinreid.com itself can use src="/js/analytics.js")

  Plan: "travelinreid.com analytics plan (Umami)" doc.
*/
(function () {
  if (window.__trAnalytics) return;
  window.__trAnalytics = true;

  var WEBSITE_ID = '69ffa5da-59b6-48b0-b588-d15309a44388';

  // Only these hostnames are counted. Local drafts (localhost) and preview
  // deploys send nothing.
  var DOMAINS = [
    'travelinreid.com',
    'dispatches.travelinreid.com',
    '2048.travelinreid.com',
    'sweep.travelinreid.com',
    'fizzbuzz.travelinreid.com',
    'shared-meaning.travelinreid.com',
    'samizdat.travelinreid.com'
  ];

  // Query parameters the reports use. Everything else is dropped before
  // anything is sent (for example Ghost's unsubscribe uuid/key).
  var KEEP_PARAMS = ['s', 'tag', 'rec', 'utm_source', 'utm_medium',
    'utm_campaign', 'utm_content', 'ref'];

  // Umami's Pages report shows paths only, so every song page
  // (/songs/song.html?s=<slug>) would count as one page. Report each song
  // as its own readable path instead: /songs/<slug>. Nothing is served at
  // that path; it exists only in the reports.
  function songPath(u) {
    if (u.pathname === '/songs/song.html' && u.searchParams.get('s')) {
      u.pathname = '/songs/' + u.searchParams.get('s');
      u.searchParams.delete('s');
    }
    return u;
  }

  // Shared Meaning puts private codes in its paths: /m/<token> is a
  // presenter's management key and /s/<slug> a group session's join link.
  // Report them without the codes.
  function maskPath(u) {
    if (u.hostname === 'shared-meaning.travelinreid.com') {
      u.pathname = u.pathname
        .replace(/^\/m\/[^/]+/, '/m/:token')
        .replace(/^\/s\/[^/]+/, '/s/:session');
    }
    return u;
  }

  function cleanUrl(raw) {
    var u = new URL(raw, location.origin);
    Array.from(u.searchParams.keys()).forEach(function (k) {
      if (KEEP_PARAMS.indexOf(k) === -1) u.searchParams.delete(k);
    });
    u.hash = '';
    return maskPath(songPath(u)).toString();
  }

  // Called by the Umami tracker before each send (data-before-send).
  // It must exist before the tracker loads, which is why it lives here.
  window.trBeforeSend = function (type, payload) {
    try {
      if (payload && payload.url) payload.url = cleanUrl(payload.url);
      // The previous page's query string can carry the same private
      // parameters, so referrers keep only their path (same-site referrers,
      // which Umami sends as a bare path) or origin and path (other sites).
      if (payload && payload.referrer) {
        var r = maskPath(songPath(new URL(payload.referrer, location.origin)));
        payload.referrer = payload.referrer.charAt(0) === '/'
          ? r.pathname
          : r.origin + r.pathname;
      }
    } catch (e) { /* send the payload unchanged rather than break */ }
    return payload;
  };

  // Every custom event goes through this. It does nothing when Umami is
  // blocked or not loaded yet, so it can never break a page or a game.
  //   trTrack('tiles-game-start', { roster: 'current', pick: 'chosen' })
  //   trTrack('songs-complete', { song: 'poppy-o', rec: 'original' }, { once: true })
  window.trTrack = function (name, data, opts) {
    try {
      if (opts && opts.once) {
        window.__trOnce = window.__trOnce || {};
        var key = name + JSON.stringify(data || {});
        if (window.__trOnce[key]) return;
        window.__trOnce[key] = true;
      }
      if (window.umami && typeof window.umami.track === 'function') {
        if (data) window.umami.track(name, data);
        else window.umami.track(name);
      } else if (pending.length < 50) {
        // Umami hasn't loaded yet (an event on page load): send it once it has.
        pending.push([name, data]);
      }
    } catch (e) { /* analytics must never break the page */ }
  };
  var pending = [];
  function flush() {
    var queued = pending.splice(0);
    queued.forEach(function (ev) { window.trTrack(ev[0], ev[1]); });
  }

  // site-outbound: a click on a link to any site outside the seven
  // hostnames, recorded by domain only. Links that carry their own
  // data-umami-event (the Songs Influences links, for example) are skipped
  // so nothing is counted twice.
  document.addEventListener('click', function (e) {
    try {
      var a = e.target && e.target.closest && e.target.closest('a[href]');
      if (!a || a.hasAttribute('data-umami-event')) return;
      var u = new URL(a.href, location.href);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
      var host = u.hostname.replace(/^www\./, '');
      if (DOMAINS.indexOf(host) !== -1) return;
      window.trTrack('site-outbound', { domain: host });
    } catch (err) { /* never block the click */ }
  }, true);

  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://cloud.umami.is/script.js';
  s.setAttribute('data-website-id', WEBSITE_ID);
  s.setAttribute('data-domains', DOMAINS.join(','));
  s.setAttribute('data-exclude-hash', 'true');
  s.setAttribute('data-before-send', 'trBeforeSend');
  s.onload = flush;
  (document.head || document.documentElement).appendChild(s);
})();
