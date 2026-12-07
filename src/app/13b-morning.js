/* Morning Briefing: the daily spoken edition (collection briefings/<YYYY-MM-DD>). It plays the MP3 the publish job
   recorded, or reads the text with the device's own voice when there is no file (inside the Claude artifact, or on a
   day the recording failed). Chapters follow the radar: the camera flies to the trend being talked about. */
const MB = { list: [], id: null, i: 0, playing: false, started: false, mode: '', el: null, bad: {}, frac: 0, sent: 0, parts: null, tok: 0, u: null, seek: null, tries: 0, blob: {}, swap: false, base: null, cam: false, spot: null, rate: +ls.get('mbrate', 1) || 1 };
const TTS = (() => { try { return typeof SpeechSynthesisUtterance === 'function' && window.speechSynthesis ? window.speechSynthesis : null; } catch (e) { return null; } })();
const RATES = [1, 1.15, 1.3, 1.5];
if (TTS) { try { TTS.getVoices(); } catch (e) { /* voices load lazily */ } }
const mbCur = () => MB.list.find(b => b.id === MB.id) || null;
const mbMem = () => { const m = ls.get('mb', null); return m && typeof m === 'object' ? m : {}; };
const mbHeard = id => (Array.isArray(mbMem().done) ? mbMem().done : []).includes(id);
// Fresh: today's or yesterday's edition that has not been played to the end. Shown as an orange dot, like unread news.
const mbFresh = () => { const b = MB.list[0]; return !!b && dayDiff(ts(b.id)) <= 1 && !mbHeard(b.id); };
function mbSave(done) {
  const b = mbCur();
  if (!b) return;
  const d = (Array.isArray(mbMem().done) ? mbMem().done : []).filter(x => x !== b.id);
  if (done) d.unshift(b.id);
  ls.set('mb', { id: b.id, i: done ? 0 : MB.i, done: d.slice(0, 14) });
}
function setBriefings(docs) {
  MB.list = docs.map(d => Object.assign({}, d.data(), { id: d.id }))
    .filter(b => /^\d{4}-\d{2}-\d{2}$/.test(b.id) && Array.isArray(b.segments))
    .map(b => Object.assign(b, { segments: b.segments.filter(s => s && typeof s === 'object' && str(s.text).trim()) }))
    .filter(b => b.segments.length)
    .sort((a, b) => (a.id < b.id ? 1 : -1)).slice(0, 7);
  if (!MB.started || !mbCur()) {
    // Resume the newest edition where it was left; a newer edition always starts at the top.
    const m = mbMem(), top = MB.list[0];
    MB.id = top ? top.id : null;
    MB.i = top && m.id === top.id ? clamp(+m.i || 0, 0, top.segments.length - 1) : 0;
    MB.frac = 0;
  }
  paintChrome();
  if (/^(morning|home)$/.test(cur().page)) renderPanel(false);
}

/* ---------- sound: the recorded file, else the device's voice ---------- */
const mbMark = (b, i) => { const m = b.audio && Array.isArray(b.audio.marks) ? b.audio.marks : []; return typeof m[i] === 'number' ? m[i] : 0; };
function mbFile(b) {
  const a = b && b.audio;
  if (!a || typeof a !== 'object' || MB.bad[b.id]) return null;
  const abs = safeUrl(a.url);
  if (abs) return abs;
  const f = str(a.file);
  return MB.base != null && /^[\w./-]+\.mp3(\?[\w=.-]*)?$/.test(f) && f.indexOf('..') < 0 ? MB.base + f : null;
}
// Split into sentences so a pause resumes close to where it stopped (and long texts do not stall the voice).
// Dates ("28. November") and short abbreviations ("z. B.") do not end a sentence.
function sentences(text) {
  const t = str(text).replace(/\s+/g, ' ').trim(), out = [], re = /[.!?…]["”»')]?\s+(?=[A-ZÄÖÜ„“"«(\d])/g;
  let a = 0, m;
  while ((m = re.exec(t))) {
    const end = m.index + m[0].length, before = t.slice(Math.max(a, m.index - 3), m.index);
    if (t[m.index] === '.' && (/\d$/.test(before) || /(^|\s)[A-Za-zÄÖÜäöü]$/.test(before))) continue;
    if (end - a < 40) continue;
    out.push(t.slice(a, end).trim());
    a = end;
  }
  if (a < t.length) out.push(t.slice(a).trim());
  return out.filter(Boolean);
}
function mbVoice(lang) {
  let vs = [];
  try { vs = TTS.getVoices() || []; } catch (e) { vs = []; }
  const want = lang === 'en' ? 'en' : 'de', tag = v => str(v.lang).toLowerCase().replace('_', '-');
  const score = v => (/natural|neural|premium|enhanced|erweitert|siri/i.test(v.name) ? 8 : 0) + (/online|google/i.test(v.name) ? 2 : 0) + (/^(de-de|en-gb)$/.test(tag(v)) ? 1 : 0) + (v.default ? 1 : 0) - (/compact|espeak/i.test(v.name) ? 4 : 0);
  return vs.filter(v => tag(v).split('-')[0] === want).sort((a, b) => score(b) - score(a))[0] || null;
}
// A jump stays pending until the player really is there. Some browsers drop a jump made before the file can play,
// and a host that does not answer range requests sends every jump back to the start.
function mbSeekTry() {
  const el = MB.el, b = mbCur();
  if (!el || MB.seek == null) return;
  if (Math.abs(el.currentTime - MB.seek) < 1) { MB.seek = null; return; }
  if (el.seeking) return;
  if (++MB.tries > 6) { if (!b || MB.blob[b.id] !== null) MB.seek = null; return; } // still loading into memory: mbSwap finishes the jump
  try { el.currentTime = MB.seek; } catch (e) { /* not ready yet: the next event tries again */ }
}
// The whole recording in memory (about 1 MB): jumping between chapters then never depends on the host or the network.
function mbFetch(b) {
  const file = mbFile(b);
  if (!file || MB.blob[b.id] !== undefined || typeof fetch !== 'function' || typeof URL !== 'function' || !URL.createObjectURL) return;
  MB.blob[b.id] = null;
  fetch(file).then(r => (r.ok ? r.blob() : Promise.reject(new Error('no file'))))
    .then(x => { MB.blob[b.id] = URL.createObjectURL(/^audio\//.test(x.type) ? x : new Blob([x], { type: 'audio/mpeg' })); mbSwap(b); })
    .catch(() => { MB.blob[b.id] = false; if (MB.tries > 6) MB.seek = null; });
}
// Switch the playing edition to the copy in memory when the host's copy cannot jump (or a jump is still waiting).
function mbSwap(b) {
  const el = MB.el, u = MB.blob[b.id];
  if (!el || !u || el.dataset.id !== b.id || el.dataset.mem) return;
  const can = el.readyState > 0 && el.seekable.length && el.seekable.end(el.seekable.length - 1) > 1;
  if (can && MB.seek == null) return;
  const at = MB.seek != null ? MB.seek : el.currentTime;
  MB.swap = true;
  MB.seek = at > .3 ? at : null; MB.tries = 0;
  el.src = u; el.dataset.mem = '1';
  el.defaultPlaybackRate = el.playbackRate = MB.rate;
  if (MB.playing) { const p = el.play(); if (p && p.catch) p.catch(() => { /* the pause handler reports it */ }); }
  setTimeout(() => { MB.swap = false; }, 800);
}
function mbEl() {
  if (MB.el) return MB.el;
  const el = MB.el = new Audio();
  el.preload = 'auto';
  ['loadedmetadata', 'canplay', 'playing', 'seeked'].forEach(k => el.addEventListener(k, mbSeekTry));
  el.addEventListener('timeupdate', mbTick);
  el.addEventListener('ended', mbDone);
  // Paused or resumed from the lock screen, a headset or the car.
  el.addEventListener('pause', () => { if (MB.mode === 'file' && MB.playing && !el.ended && !MB.swap) { MB.playing = false; mbSeg(); } });
  el.addEventListener('play', () => { if (MB.mode === 'file' && !MB.playing) { MB.playing = true; mbSeg(); } });
  el.addEventListener('error', () => { const b = mbCur(); if (b && MB.mode === 'file' && el.dataset.id === b.id) mbFail(b); });
  return el;
}
// No recording after all (not published yet, or blocked): read with the device's voice instead, once per edition.
function mbFail(b) {
  if (MB.bad[b.id]) return;
  MB.bad[b.id] = true;
  try { MB.el.pause(); MB.el.removeAttribute('src'); delete MB.el.dataset.id; delete MB.el.dataset.mem; } catch (e) { /* nothing loaded */ }
  MB.seek = null;
  if (TTS) { MB.mode = 'voice'; MB.parts = null; MB.sent = 0; MB.playing = true; toast('No recording yet. Reading with this device’s voice.'); mbSpeak(); }
  else { MB.mode = ''; MB.playing = false; toast('The recording could not be loaded. The full text is below.'); }
  mbSeg();
}
function mbTick() {
  const b = mbCur(), el = MB.el;
  if (!b || MB.mode !== 'file' || !el || MB.seek != null || el.seeking || el.dataset.id !== b.id) return;
  const t = el.currentTime, marks = b.audio && Array.isArray(b.audio.marks) ? b.audio.marks : [], n = b.segments.length;
  let i = 0;
  for (let k = 1; k < n; k++) if (typeof marks[k] === 'number' && t >= marks[k] - .05) i = k;
  const a = mbMark(b, i), z = i + 1 < n && typeof marks[i + 1] === 'number' ? marks[i + 1] : el.duration || +b.audio.seconds || a + 1;
  MB.frac = clamp((t - a) / Math.max(.5, z - a), 0, 1);
  if (i !== MB.i) { if (i === MB.i + 1) mbRead(MB.i); MB.i = i; mbSeg(); } else mbFill();
}
function mbSpeak() {
  const b = mbCur(), s = b && b.segments[MB.i];
  if (!s || !MB.playing || !TTS) return;
  if (!MB.parts) { MB.parts = sentences(s.say || s.text); MB.sent = 0; }
  if (MB.sent >= MB.parts.length) {
    mbRead(MB.i);
    if (MB.i + 1 >= b.segments.length) { mbDone(); return; }
    MB.i++; MB.parts = null; MB.frac = 0;
    mbSeg();
    mbSpeak();
    return;
  }
  const u = new SpeechSynthesisUtterance(MB.parts[MB.sent]), v = mbVoice(b.lang), tok = ++MB.tok;
  if (v) u.voice = v;
  u.lang = v ? v.lang : b.lang === 'en' ? 'en-GB' : 'de-DE';
  u.rate = MB.rate;
  u.onend = () => { if (tok !== MB.tok || !MB.playing) return; MB.sent++; MB.frac = MB.sent / MB.parts.length; mbFill(); mbSpeak(); };
  u.onerror = e => { if (tok !== MB.tok || /interrupted|canceled/.test(str(e && e.error))) return; MB.playing = false; toast('This device could not read aloud. The full text is below.'); mbSeg(); };
  MB.u = u; // keep a reference: some browsers drop the end event of an utterance that was garbage-collected
  try { TTS.speak(u); } catch (e) { MB.playing = false; }
}
function mbPlay() {
  const b = mbCur();
  if (!b) return;
  if (B.on) briefStop(true);
  const file = mbFile(b);
  MB.mode = file ? 'file' : TTS ? 'voice' : '';
  if (!MB.mode) { toast('This browser cannot read aloud here. The full text is below.'); return; }
  MB.started = true;
  MB.playing = true;
  if (MB.mode === 'file') {
    const el = mbEl();
    if (el.dataset.id !== b.id) {
      const mem = MB.blob[b.id];
      el.src = mem || file; el.dataset.id = b.id;
      if (mem) el.dataset.mem = '1'; else delete el.dataset.mem;
      MB.seek = mbMark(b, MB.i) || null; MB.tries = 0;
    }
    mbFetch(b);
    el.defaultPlaybackRate = el.playbackRate = MB.rate;
    const p = el.play();
    if (p && p.catch) p.catch(e => { if (e && e.name === 'AbortError') return; if (e && e.name === 'NotAllowedError') { MB.playing = false; mbSeg(); return; } mbFail(b); });
  } else {
    try { TTS.cancel(); } catch (e) { /* nothing queued */ }
    setTimeout(mbSpeak, 60); // a cancel right before speak swallows the new utterance on some browsers
  }
  mbSeg();
}
function mbPause() {
  if (!MB.playing) return;
  MB.playing = false;
  if (MB.mode === 'file' && MB.el) MB.el.pause();
  else { MB.tok++; try { TTS.cancel(); } catch (e) { /* silent already */ } }
  mbSeg();
}
const mbToggle = () => (MB.playing ? mbPause() : mbPlay());
function mbGo(i) {
  const b = mbCur();
  if (!b) return;
  MB.i = clamp(i, 0, b.segments.length - 1);
  MB.frac = 0; MB.parts = null; MB.sent = 0;
  if (MB.el && MB.el.dataset.id === b.id) { MB.seek = mbMark(b, MB.i) + .01; MB.tries = 0; mbSeekTry(); }
  if (MB.mode === 'voice' && MB.playing) { MB.tok++; try { TTS.cancel(); } catch (e) { /* silent already */ } setTimeout(mbSpeak, 60); }
  if (!MB.playing) mbPlay(); else mbSeg();
}
function mbRate() {
  MB.rate = RATES[(RATES.indexOf(MB.rate) + 1) % RATES.length] || 1;
  ls.set('mbrate', MB.rate);
  if (MB.el) MB.el.defaultPlaybackRate = MB.el.playbackRate = MB.rate;
  if (cur().page === 'morning') renderPanel(false);
}
function mbOpen(id) {
  if (MB.playing) mbPause();
  MB.id = id; MB.i = 0; MB.frac = 0; MB.parts = null; MB.sent = 0; MB.mode = ''; MB.started = false;
  if (MB.el) { try { MB.el.removeAttribute('src'); delete MB.el.dataset.id; delete MB.el.dataset.mem; } catch (e) { /* nothing loaded */ } }
  MB.seek = null;
  paintChrome();
  P.body.scrollTop = 0;
  renderPanel(true);
}
// Listening counts as reading: the stories of a finished chapter are no longer new.
function mbRead(i) {
  const b = mbCur(), s = b && b.segments[i];
  if (!s || !Array.isArray(s.news)) return;
  const items = s.news.map(id => S.news.find(n => n.id === id)).filter(Boolean);
  if (items.length) markNews(items);
}
function mbDone() {
  const b = mbCur();
  if (!b) return;
  mbRead(b.segments.length - 1);
  MB.playing = false;
  mbSave(true);
  MB.started = false; MB.i = 0; MB.frac = 0; MB.parts = null; MB.sent = 0;
  toast('That was your Morning Briefing.');
  mbSeg();
}
function mbFill() {
  if (cur().page !== 'morning') return;
  const f = $('.mb-bar .sc i', P.body);
  if (f) f.style.transform = 'scaleX(' + MB.frac.toFixed(3) + ')';
}
// The radar follows the chapter: fly to its trend, light it and dim the rest (only while the briefing page is open).
function mbLook() {
  const b = mbCur(), s = b && b.segments[MB.i], on = cur().page === 'morning';
  const t = on && MB.playing && s && S.byId.has(s.t) ? s.t : null, n = t && RD.nodes.get(t);
  if (n) { camTo(n.wx * .72, n.wy * .72, PHONE ? 1.55 : 1.6); MB.cam = true; }
  else if (MB.cam) { camTo(0, 0, 1); MB.cam = false; }
  if (t !== MB.spot) { MB.spot = t; RD.sig = ''; paintRadar(); }
}
function mbSeg() {
  if (MB.started) mbSave(false);
  mbLook();
  mbSession();
  paintChrome();
  if (cur().page !== 'morning') return;
  renderPanel(false);
  if (MB.playing) requestAnimationFrame(() => {
    const el = $('.mb-chap.on', P.body), bar = $('.mb-bar', P.body);
    if (!el) return;
    const r = el.getBoundingClientRect(), p = P.body.getBoundingClientRect(), top = p.top + (bar ? bar.offsetHeight : 0) + 8;
    if (r.top < top || r.top > p.bottom - 120) P.body.scrollTo({ top: P.body.scrollTop + r.top - top, behavior: CALM ? 'auto' : 'smooth' });
  });
}
// Lock screen, headset and car controls (recorded file only; the device voice has no media session).
function mbSession() {
  const ms = navigator.mediaSession, b = mbCur();
  if (!ms || !b || MB.mode !== 'file') return;
  try {
    if (typeof MediaMetadata === 'function') ms.metadata = new MediaMetadata({ title: str(b.title) || 'Morning Briefing', artist: 'Tech Trend Radar', album: 'Morning Briefing ' + b.id });
    ms.playbackState = MB.playing ? 'playing' : 'paused';
    if (!MB.ms) { MB.ms = true; [['play', mbPlay], ['pause', mbPause], ['previoustrack', () => mbGo(MB.i - 1)], ['nexttrack', () => mbGo(MB.i + 1)]].forEach(([k, fn]) => { try { ms.setActionHandler(k, fn); } catch (e) { /* not supported */ } }); }
  } catch (e) { /* optional */ }
}
function mbNav(c) {
  if (c.page === 'morning') { if (MB.playing) mbLook(); return; }
  if (MB.cam) { camTo(0, 0, 1); MB.cam = false; }
  if (MB.spot) { MB.spot = null; RD.sig = ''; paintRadar(); }
}
addEventListener('pagehide', () => { try { if (TTS) TTS.cancel(); } catch (e) { /* closing anyway */ } });

/* ---------- the page ---------- */
const mbDay = b => new Intl.DateTimeFormat(b.lang === 'en' ? 'en-GB' : 'de-DE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(ts(b.id)));
function mbMinutes(b) {
  const rec = b.audio && +b.audio.seconds, words = b.segments.reduce((n, s) => n + str(s.say || s.text).split(/\s+/).length, 0);
  return Math.max(1, Math.round((rec || words / 2.4) / 60));
}
function pageMorning() {
  const b = mbCur();
  if (!b) return [h('p', { class: 'lead', text: S.ok.news ? 'No Morning Briefing yet.' : 'Loading…' }),
    h('p', { class: 'muted', text: 'A new edition is written every morning from the stories the scan kept, and read aloud. Until the first one arrives, the radar tour plays the latest news stop by stop.' }),
    h('button', { class: 'link', type: 'button', onclick: () => briefStart() }, ic('i-play'), 'Start the radar tour')];
  const n = b.segments.length, file = !!mbFile(b), live = MB.started, old = dayDiff(ts(b.id)), top = MB.list[0] === b;
  if (file && !(navigator.connection && navigator.connection.saveData)) mbFetch(b); // ready before the first tap
  const out = [h('header', { class: 'mb-hero' },
    h('p', { class: 'kicker', text: mbDay(b) + ' · ' + mbMinutes(b) + ' min' }),
    h('h2', { class: 'title', id: 'p-title', tabindex: '-1', text: str(b.title) || 'Morning Briefing' }),
    top && old > 1 ? h('p', { class: 'muted', text: 'This is the latest edition. Today’s has not arrived yet.' }) : null)];
  out.push(h('div', { class: 'mb-bar' },
    h('div', { class: 'bseg' }, b.segments.map((s, i) => h('button', { type: 'button', class: i < MB.i ? 'sd' : i === MB.i ? 'sc' : '', 'aria-label': 'Chapter ' + (i + 1) + ' of ' + n + (s.head ? ': ' + s.head : ''), onclick: () => mbGo(i) },
      h('span', null, h('i', i === MB.i ? { style: 'transform:scaleX(' + MB.frac.toFixed(3) + ')' } : null))))),
    h('div', { class: 'bctl' },
      h('button', { class: 'chip mb-rate', type: 'button', 'aria-label': 'Speed: ' + MB.rate + ' times. Tap to change.', onclick: mbRate, text: String(MB.rate).replace('.', ',') + '×' }),
      h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Previous chapter', disabled: MB.i === 0, onclick: () => mbGo(MB.i - 1) }, ic('i-back')),
      h('button', { class: 'primary', type: 'button', 'aria-label': MB.playing ? 'Pause the Morning Briefing' : 'Play the Morning Briefing', onclick: mbToggle }, ic(MB.playing ? 'i-pause' : 'i-play')),
      h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Next chapter', disabled: MB.i >= n - 1, onclick: () => mbGo(MB.i + 1) }, ic('i-chev')),
      h('span', { class: 'mb-time', text: (MB.i + 1) + ' / ' + n })),
    file ? null : h('p', { class: 'mb-note', text: TTS ? 'Read by this device’s own voice' + (MB.base == null ? '. The website plays the recorded edition.' : ': no recording for this edition yet.') : 'This browser cannot read aloud here. The full text is below.' })));
  out.push(h('ol', { class: 'mb-list' }, b.segments.map((s, i) => {
    const t = S.byId.get(s.t), here = live && i === MB.i;
    const items = (Array.isArray(s.news) ? s.news : []).map(id => S.news.find(x => x.id === id)).filter(x => x && S.byId.has(x.t)).slice(0, 4);
    return h('li', { class: 'mb-chap' + (here ? ' on' : '') },
      h('button', { class: 'mb-go', type: 'button', 'aria-label': (here && MB.playing ? 'Pause' : 'Play from here') + (s.head ? ': ' + s.head : ''), onclick: () => (here ? mbToggle() : mbGo(i)) }, ic(here && MB.playing ? 'i-pause' : 'i-play')),
      h('div', { class: 'mb-tx' },
        s.head ? h('h3', { text: s.head }) : null,
        str(s.text).split(/\n{2,}/).map(p => p.trim()).filter(Boolean).map(p => h('p', { text: p })),
        items.length || t ? h('div', { class: 'mb-refs' },
          items.map(x => h('button', { class: 'link sm', type: 'button', title: x.title, onclick: () => { S.open.add(x.id); openTrend(x.t); markNews([x]); } }, str(x.src.name) || 'Story', ic('i-chev'))),
          !items.length && t ? h('button', { class: 'link sm', type: 'button', onclick: () => openTrend(t.id) }, t.short || t.title, ic('i-chev')) : null) : null));
  })));
  const rest = MB.list.filter(x => x !== b);
  if (rest.length) out.push(section('Other editions', null, h('div', { class: 'mb-old' }, rest.map(x => h('button', { type: 'button', onclick: () => mbOpen(x.id) },
    h('b', { text: str(x.title) || 'Morning Briefing' }), h('small', { text: mbDay(x) + (mbHeard(x.id) ? ' · played' : '') }), ic('i-chev', 'chev'))))));
  const pod = safeUrl(S.meta && S.meta.podcast);
  out.push(h('div', { class: 'mb-foot' },
    pod ? linkOut(pod, 'Podcast feed: follow it in your podcast app') : null,
    h('button', { class: 'link', type: 'button', onclick: () => briefStart() }, ic('i-play'), 'Radar tour: the latest news stop by stop'),
    h('p', { class: 'fine', text: 'Written every morning from the stories on this radar. Each chapter links to the stories behind it, and each story to its source.' })));
  return out;
}
