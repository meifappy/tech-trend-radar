/* Top bar, toast, URL hash and keyboard shortcuts. */
function paintChrome() {
  // One scan a day: after 40 hours without one, say so instead of looking current.
  const m = S.meta, late = m && ts(m.lastScan) && Date.now() - ts(m.lastScan) > 40 * 36e5;
  const txt = S.problem ? '' : m && m.lastScan ? (late ? 'Last update ' + ago(m.lastScan) + ', next scan overdue' : 'Updated ' + ago(m.lastScan)) : S.ok.trends ? '' : 'Loading…';
  $$('.upd').forEach(el => { el.textContent = txt; });
  $('#r-sum').textContent = S.trends.length ? RO.map(r => S.trends.filter(t => t.ring === r).length + ' ' + RINGS[r].label.toLowerCase()).join(', ') + '. ' + (D.total ? plural(D.total, 'update') + ' new for you.' : 'Nothing new for you.') : '';
  const tb = $('#t-brief');
  tb.hidden = !MB.started;
  tb.parentNode.classList.toggle('np', MB.started);
  tb.setAttribute('aria-label', MB.playing ? 'Pause the Morning Briefing' : 'Play the Morning Briefing');
  $('use', tb).setAttribute('href', MB.playing ? '#i-pause' : '#i-play');
  const tc = $('#t-count'); tc.hidden = !D.total; tc.textContent = D.total > 9 ? '9+' : String(D.total); tc.setAttribute('aria-label', D.total + ' unread');
}
let toastT = 0;
function toast(msg, ms) { const el = $('#toast'); el.textContent = msg; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), ms || 2600); }
// History: state.ttr is the depth of the panel stack for that entry. Runs inside iframes and sandboxes too;
// if the History API is unavailable, navigation simply stays inside the page.
const hashFor = c => (c.page === 'trend' ? '#t-' + c.arg : /^(news|about|list|morning)$/.test(c.page) ? '#' + c.page : '');
const histDepth = () => { try { return (history.state && history.state.ttr) || 0; } catch (e) { return 0; } };
let popping = false;
function histSync(push) {
  const url = hashFor(cur()) || location.pathname + location.search;
  try { history[push ? 'pushState' : 'replaceState']({ ttr: P.stack.length }, '', url); } catch (e) { /* optional */ }
}
addEventListener('popstate', e => {
  const d = e.state && e.state.ttr;
  popping = true;
  setTimeout(() => { popping = false; }, 0);
  if (!d) { wanted = readHash(); if (wanted) useWanted(); else if (P.stack.length > 1) { P.stack.length = 1; afterNav(); } return; }
  if (d < P.stack.length) { P.stack.length = d; afterNav(); return; }
  if (d > P.stack.length) { const w = readHash(); if (w && (w.page !== 'trend' || S.byId.has(w.arg))) { P.stack.push(w); afterNav(); } }
});
function readHash() {
  let x = '';
  try { x = decodeURIComponent((location.hash || '').slice(1)); } catch (e) { x = ''; }
  if (x.slice(0, 2) === 't-') return { page: 'trend', arg: x.slice(2) };
  return /^(news|about|list|morning)$/.test(x) ? { page: x } : null;
}
let wanted = readHash();
function useWanted() {
  if (!wanted || !S.ok.trends) return;
  const w = wanted;
  wanted = null;
  if (w.page === 'trend') { if (S.byId.has(w.arg)) openTrend(w.arg, false); } else nav(w.page);
}
addEventListener('hashchange', () => { if (popping) return; wanted = readHash(); useWanted(); });

function focusSearch() { nav('search'); P.q.select(); }
P.q.addEventListener('input', () => {
  S.q = P.q.value;
  if (S.q.trim()) { if (cur().page !== 'search') nav('search'); else renderPanel(false); }
  else if (cur().page === 'search') renderPanel(false);
});
P.q.addEventListener('focus', () => { if (PHONE) sheetTo('full'); });
P.q.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); const first = $('.trow, .fc-t', P.body); if (first) first.focus(); }
});
document.addEventListener('keydown', e => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '');
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); focusSearch(); return; }
  if (e.key === 'Escape') {
    if (typing && P.q.value) { P.q.value = ''; P.q.dispatchEvent(new Event('input')); return; }
    if (typing) { e.target.blur(); return; }
    if (B.on) { briefStop(); return; }
    if (cur().page !== 'home') { back(); return; }
    if (S.quad) { setQuad(null); return; }
    if (S.ring) setRing(S.ring);
    return;
  }
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (B.on && cur().page === 'brief' && !(e.target.closest && e.target.closest('.blip'))) {
    if (e.key === ' ' && !(e.target.closest && e.target.closest('button'))) { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); showSlide(B.i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); showSlide(B.i - 1); }
    return;
  }
  if (cur().page === 'morning' && MB.list.length) {
    if (e.key === ' ' && !(e.target.closest && e.target.closest('button, a'))) { e.preventDefault(); mbToggle(); return; }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); mbGo(MB.i + (e.key === 'ArrowRight' ? 1 : -1)); return; }
  }
  const onBlip = e.target.closest && e.target.closest('.blip');
  if (cur().page === 'trend' && !onBlip && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1); return; }
  if (cur().page === 'home' && !onBlip && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); const l = dockList(); if (l.length) dockGo(e.key === 'ArrowRight' ? 1 : -1); return; }
  if (e.key === '/') { e.preventDefault(); focusSearch(); }
  else if ((e.key === 'j' || e.key === 'k') && cur().page === 'home' && (PHONE || WIDE)) { e.preventDefault(); feedStep(e.key === 'j' ? 1 : -1); }
  else if (e.key === 'b') { if (MB.list.length) nav('morning'); else briefStart(); }
  else if (e.key === 'n') nav('news');
  else if (e.key === 'l') nav('list');
  else if (e.key === 'p') setMotion(!MO.on);
  else if (e.key === '?') nav('about');
  else if (e.key === '0') setQuad(null);
  else if (e.key === '+' || e.key === '=') zoomAt(RD.W / 2, RD.W / 2, 1.6);
  else if (e.key === '-') { if (RD.cam.k / 1.6 <= 1.05) setQuad(null); else zoomAt(RD.W / 2, RD.W / 2, 1 / 1.6); }
});
