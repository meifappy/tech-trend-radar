/* Panel pages. Each returns a list of nodes; renderPanel() swaps them in. */
// One reading flow, news first: title, latest news, what experts say, why it matters, sources, scope, next trend.
function pageTrend(id) {
  const t = S.byId.get(id);
  if (!t) return [h('p', { class: 'muted', text: S.ok.trends ? 'This trend is no longer on the radar.' : 'Loading…' })];
  // With My focus on, a trend shows only its stories in focus (one tap shows the rest), so the thread is never lost.
  const every = S.byT.get(id) || [], lens = focusActive() && !S.open.has('lens:' + id), items = lens ? every.filter(inFocus) : every;
  const nNew = items.filter(n => n._new).length, mv = D.moved.get(id), all = S.open.has('all:' + id);
  const lensNote = focusActive() && (every.length > items.length || !lens)
    ? h('p', { class: 'lens-note' }, h('span', { text: lens ? stories(items.length) + ' of ' + every.length + ' match your focus.' : 'Showing all ' + stories(every.length) + '.' }),
      h('button', { class: 'link sm', type: 'button', onclick: () => { if (lens) S.open.add('lens:' + id); else S.open.delete('lens:' + id); renderPanel(false); } }, lens ? 'Show all ' + every.length : 'Only my focus'))
    : null;
  const out = [h('header', { class: 'thead c-' + t.ring },
    h('p', { class: 'kicker' }, h('i'), RINGS[t.ring].label + ': ' + RINGS[t.ring].hint.toLowerCase()),
    h('h2', { class: 'title', id: 'p-title', tabindex: '-1', text: t.title }),
    h('p', { class: 'lead', text: t.line }),
    momRow(t.id),
    mv ? h('p', { class: 'moved' }, ic(RO.indexOf(mv.ring) < RO.indexOf(mv.from) ? 'i-in' : 'i-outward'), h('span', { text: 'Moved from ' + RINGS[mv.from].label + ' to ' + RINGS[t.ring].label + ', ' + when(mv.at) + '. ' + str(mv.note) })) : null)];
  out.push(section('Latest news', nNew ? nNew + ' new' : items.length ? String(items.length) : '', lensNote,
    items.length ? h('div', { class: 'feed' }, (all ? items : items.slice(0, 4)).map(n => feedCard(n, { chip: false }))) : h('p', { class: 'muted', text: lens ? 'No story on this trend matches your focus yet.' : 'No news yet. The radar scans every morning.' }),
    items.length > 4 && !all ? h('button', { class: 'link', type: 'button', onclick: () => { S.open.add('all:' + id); renderPanel(false); } }, (items.length - 4) + ' more', ic('i-down')) : null));
  const ex = expertOf(t);
  if (ex.length) out.push(section('What experts say', null, h('ul', { class: 'quotes' }, ex.map(x => h('li', null,
    h(x.verbatim ? 'q' : 'p', { class: 'qt', text: x.text }),
    h('p', { class: 'qby' }, linkOut(x.url, x.by), x.at ? h('span', { text: when(x.at) }) : null))))));
  const why = (Array.isArray(t.why) ? t.why : t.why ? [str(t.why)] : []).slice(0, 3);
  if (why.length) out.push(section('Why it matters', null, h('ul', { class: 'bul' }, why.map(w => h('li', { text: w })))));
  const an = Array.isArray(t.analysts) ? t.analysts.filter(x => x && x.by && safeUrl(x.url)) : [];
  const src = Array.isArray(t.sources) ? t.sources.filter(x => x && safeUrl(x.url)) : [];
  const refs = an.map(x => ({ url: x.url, text: x.by + ': ' + str(x.list) })).concat(src.map(x => ({ url: x.url, text: x.title || x.name }))).slice(0, 6);
  if (refs.length) out.push(section('Sources', null, h('ul', { class: 'refs' }, refs.map(r => h('li', null, linkOut(r.url, r.text))))));
  out.push(h('p', { class: 'note' }, (t.scope ? 'Covers: ' + str(t.scope) + ' ' : '') + (validTo(t) ? 'Rating valid until ' + validTo(t) + '.' : '')));
  const nx = S.trends.length > 1 ? nextTrend(t) : null;
  if (nx) out.push(h('button', { class: 'next-trend c-' + nx.t.ring, type: 'button', onclick: () => openTrend(nx.t.id) },
    h('small', { text: nx.news ? 'Next trend with news' : 'Next trend' }),
    h('b', null, h('i', { class: 'tdot' }), nx.t.title),
    h('span', { text: nx.t.line }),
    D.newBy.get(nx.t.id) ? h('em', { class: 'pillnew', text: D.newBy.get(nx.t.id) + ' new' }) : null, ic('i-chev', 'chev')));
  return out;
}


// Momentum: is the trend drawing more coverage than a month ago? Eight weekly bars and one word.
function momRow(id) {
  const m = SIG.mom.get(id);
  return m ? h('p', { class: 'mom s-' + m.dir }, spark(m), h('span', { text: momText(m) + '.' })) : null;
}
function pageList() {
  const out = [h('p', { class: 'muted', style: 'margin:0', text: 'The same ' + S.trends.length + ' trends as the radar, from act now to horizon.' })];
  const up = S.trends.filter(t => (SIG.mom.get(t.id) || {}).dir === 'rising').sort((a, b) => SIG.mom.get(b.id).recent - SIG.mom.get(a.id).recent);
  if (up.length) out.push(h('section', { class: 'sec' }, h('h2', null, h('span', { text: 'Gaining momentum' }), h('span', { text: 'More stories than a month ago' })),
    h('div', { class: 'rows' }, up.slice(0, 5).map(t => { const m = SIG.mom.get(t.id); return trendRow(t, plural(m.recent, 'story').replace('storys', 'stories') + ' in 4 weeks, ' + m.before + ' in the 4 before'); }))));
  for (const r of RO) {
    const list = S.trends.filter(t => t.ring === r);
    if (list.length) out.push(h('section', { class: 'sec c-' + r }, h('h2', null, h('span', { class: 'rh' }, h('i'), RINGS[r].label), h('span', { text: RINGS[r].hint })), h('div', { class: 'rows' }, list.map(t => trendRow(t, t.line)))));
  }
  return out;
}
// News: what is new for you, everything recent, and the archive (every month plus every rating change).
function loadMonth(m) {
  if (S.months[m] || !S.db || S.loading === m) return;
  S.loading = m;
  S.db.collection('feed/' + m + '/items').limit(1000).get().then(snap => {
    S.loading = null; S.months[m] = snap.docs.map(asNews); setNews(); refresh(); if (cur().page === 'news' || cur().page === 'home') renderPanel(false);
  }, () => { S.loading = null; toast('Could not load ' + monthName(m) + '. Try again.'); renderPanel(false); });
}
const monthName = m => F.month.format(new Date(ts(m)));
function pageNews() {
  if (S.newsTab == null) S.newsTab = D.total ? 'you' : 'all';
  const tab = (k, label, num) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(S.newsTab === k), onclick: () => { S.newsTab = k; S.archM = null; renderPanel(true); } }, label, num != null ? h('small', { text: String(num) }) : null);
  const out = [h('div', { class: 'seg2 seg3', role: 'tablist', 'aria-label': 'Which news' }, tab('you', 'For you', D.total), tab('all', 'Recent', null), tab('arch', 'Archive', null))];
  const byDay = list => {
    const groups = new Map();
    for (const n of list) { const b = bucket(n.at); if (!groups.has(b)) groups.set(b, []); groups.get(b).push(n); }
    return [...groups].map(([b, items]) => h('div', null, h('h3', { class: 'day', text: b }), h('div', { class: 'feed' }, items.map(n => feedCard(n)))));
  };
  if (S.newsTab === 'arch') return out.concat(pageArchive(byDay));
  const list = S.newsTab === 'you' ? S.news.filter(n => n._new) : S.news.filter(n => S.byId.has(n.t) && inFocus(n)).slice(0, 60);
  if (!list.length) {
    out.push(S.newsTab === 'you'
      ? h('div', { class: 'caught' }, ic('i-check'), h('p', { text: 'You are all caught up' }), h('button', { class: 'link', type: 'button', text: 'See recent news', onclick: () => { S.newsTab = 'all'; renderPanel(true); } }))
      : h('p', { class: 'muted', text: S.ok.news ? 'Nothing here yet.' : 'Loading…' }));
    return out;
  }
  out.push(...byDay(list));
  if (S.newsTab === 'you') out.push(h('button', { class: 'link', type: 'button', onclick: markAll }, ic('i-check'), 'Mark all as seen'));
  else out.push(h('button', { class: 'link', type: 'button', onclick: () => { S.newsTab = 'arch'; renderPanel(true); } }, 'Older news in the archive', ic('i-chev')));
  return out;
}
function pageArchive(byDay) {
  const months = (S.meta && Array.isArray(S.meta.months) ? S.meta.months : Object.keys(S.months)).filter(m => /^\d{4}-\d{2}$/.test(m)).sort().reverse();
  if (S.archM) {
    const m = S.archM, items = S.months[m] ? S.months[m].filter(n => !n.dup && inFocus(n)).sort((a, b) => ts(b.at) - ts(a.at)) : null;
    const out = [h('button', { class: 'link', type: 'button', onclick: () => { S.archM = null; renderPanel(true); } }, ic('i-back'), 'All months'), h('h2', { class: 'arch-h', text: monthName(m) })];
    if (!items) { loadMonth(m); out.push(h('p', { class: 'muted', text: 'Loading ' + monthName(m) + '…' })); return out; }
    return out.concat(items.length ? byDay(items) : [h('p', { class: 'muted', text: 'No news this month.' })]);
  }
  const out = [section('By month', null, h('div', { class: 'rows' }, months.map(m => h('button', { class: 'trow arch-row', type: 'button', onclick: () => { S.archM = m; renderPanel(true); } },
    h('span', { class: 'tt' }, h('b', { text: monthName(m) }), h('small', { text: S.months[m] ? plural(S.months[m].filter(n => !n.dup).length, 'story').replace('storys', 'stories') : 'Tap to load' })), ic('i-chev', 'chev')))))];
  const changes = [];
  for (const t of S.trends) for (const x of Array.isArray(t.history) ? t.history : []) if (x && RINGS[x.ring] && RINGS[x.from]) changes.push({ t, x });
  changes.sort((a, b) => ts(b.x.at) - ts(a.x.at));
  const next = S.trends.map(t => ts(t.validUntil)).filter(Boolean).sort()[0];
  out.push(section('Rating changes', null, changes.length
    ? h('ul', { class: 'changes' }, changes.slice(0, 40).map(({ t, x }) => h('li', null, h('time', { text: when(str(x.at).slice(0, 10)) }),
        h('button', { class: 'link', type: 'button', onclick: () => openTrend(t.id) }, t.title), h('span', { text: RINGS[x.from].label + ' to ' + RINGS[x.ring].label + (x.note ? '. ' + x.note : '') }))))
    : h('p', { class: 'muted', text: 'No rating changes yet. Ratings are reviewed every quarter' + (next ? '; the next review is on ' + fmtDay(next) : '') + '.' })));
  return out;
}

function pageSearch() {
  const raw = S.q.trim(), q = raw.toLowerCase().split(/\s+/).filter(Boolean);
  if (!q.length) return [h('p', { class: 'muted', text: 'Search trends, news and sources.' })];
  const hit = (...f) => { const s = f.map(str).join(' ').toLowerCase(); return q.every(w => s.includes(w)); };
  const tr = S.trends.filter(t => hit(t.title, t.short, t.line, expertOf(t).map(x => x.by + ' ' + x.text).join(' '), Array.isArray(t.why) ? t.why.join(' ') : t.why, Array.isArray(t.analysts) ? t.analysts.map(a => a.by + ' ' + a.as).join(' ') : '', AREAS[t.area].label, RINGS[t.ring].label));
  const nw = S.news.filter(n => hit(n.title, n.take, n.src.name)).slice(0, 12);
  const so = S.sources.filter(s => hit(s.name, s.focus)).slice(0, 6);
  const out = [];
  if (tr.length) out.push(section('Trends', String(tr.length), h('div', { class: 'rows' }, tr.map(t => trendRow(t, t.line)))));
  if (nw.length) out.push(section('News', String(nw.length), h('div', { class: 'feed' }, nw.map(n => feedCard(n)))));
  if (so.length) out.push(section('Sources', String(so.length), h('ul', { class: 'slist' }, so.map(s => h('li', null, linkOut(s.url, s.name), h('small', { text: s.focus }))))));
  if (!tr.length && !nw.length && !so.length) out.push(h('p', { class: 'muted', text: 'Nothing matches “' + raw + '”.' }));
  return out;
}

function pageAbout() {
  const m = S.meta || {}, basis = Array.isArray(m.basis) ? m.basis : [];
  const out = [h('p', { class: 'lead', style: 'margin:0', text: plural(S.trends.length, 'stable megatrend') + ', sorted by how soon management should act. Fresh news is added every morning, from ' + S.sources.length + ' top-tier sources only.' })];
  out.push(section('Morning Briefing', null, h('p', { class: 'muted', text: 'Every morning the scan writes one short edition from the stories it kept: what happened, why it matters, what to watch. Play it like a podcast: the website plays a recording (with lock-screen controls and chapters), elsewhere your device’s own voice reads it. The radar flies to the trend being talked about, and listening counts as reading. Speed and the place you stopped are remembered in this browser.' }), MB.list.length ? h('button', { class: 'link', type: 'button', onclick: () => nav('morning') }, ic('i-play'), 'Open the Morning Briefing') : null));
  out.push(h('button', { class: 'link', type: 'button', onclick: () => { nav('home'); setTimeout(tourStart, 450); } }, ic('i-play'), 'Take the 15-second tour'));
  out.push(section('How long a rating holds', null, h('p', { class: 'muted', text: 'Each trend\u2019s ring is reviewed every quarter and stays valid until the date on the trend, so trends do not come and go with the news. A move between reviews needs two top-tier sources. News on each trend is added every morning. The ' + S.trends.length + ' trends are defined so they do not overlap: each one says what it covers and what belongs elsewhere.' })));
  out.push(section('Movements', null, h('p', { class: 'muted', text: 'A small arrow next to a dot means its rating changed in the last 90 days: pointing to the centre, it became more urgent; pointing outward, less urgent. A dashed line shows a move since your last visit.' })));
  out.push(section('The rings', null, h('ul', { class: 'rings' }, RO.map(r => h('li', { class: 'c-' + r }, h('i'), h('b', { text: RINGS[r].label }), h('span', { text: RINGS[r].hint }))))));
  out.push(section('Reading the radar', null, h('ul', { class: 'bul' },
    h('li', { text: 'Distance from the centre: how soon to act. The rings run from Act now in the middle to Horizon at the edge.' }),
    h('li', { text: 'Corner: what kind of trend it is. Business & AI (creating value with technology), Risk & regulation (security, identity, the law), Platforms & data (what everything runs on), Emerging tech (not yet in production). Trends close together are related.' }),
    h('li', { text: 'Colour: orange means stories you have not opened yet, from the last 7 days; grey means nothing new. Opening a story turns it grey.' }),
    h('li', { text: 'Size: the bigger the dot, the bigger the business impact.' }))));
  out.push(section('Hot, Top and momentum', null,
    h('p', { class: 'muted', text: 'Every story gets a heat score from 0 to 100: the scan\u2019s quality score (decision relevance, evidence, novelty), up to 9 points when other publishers cover the same trend within a week, up to 9 for an act-now, high-impact trend, then faded by age. Hot marks at most six stories from the last 14 days with heat 75 or more, one per trend. Top lists the last 30 days by heat.' }),
    h('p', { class: 'muted', text: 'Momentum compares a trend\u2019s stories in the last four weeks with the four weeks before: Rising, Steady or Cooling, shown as eight weekly bars on each trend. It needs three stories to say anything. Ratings themselves change only at the quarterly review.' })));
  out.push(section('My focus', null, h('p', { class: 'muted', text: 'Add your industry, systems, rules or priorities (or paste a short strategy text) under Focus (next to the filters). While it is on, everything shows only matching stories: All, Top, Audio, the briefing, the unread count and the orange dots, and the radar dims trends that do not touch your focus. A story matches when its title or summary names one of your terms as a whole word; a passing mention elsewhere only counts within a matching trend. Tap Focus again to see everything. Saved in this browser only.' })));
  out.push(section('New for you', null, h('p', { class: 'muted', text: 'Orange dots mark trends with news you have not opened yet. A story stays new until you open it (or play the briefing yourself); scrolling past it or the automatic briefing does not count. ' + (Me.mode === 'account' ? 'Your reading state is saved to your account, so it follows you to other devices.' : Me.mode === 'browser' ? 'Your reading state is saved in this browser.' : 'Your reading state lasts for this visit only.') }), h('button', { class: 'link', type: 'button', onclick: resetNew }, 'Show the last 7 days as new again', ic('i-chev'))));
  out.push(section('Motion', null, h('p', { class: 'muted', text: 'The pause button at the top stops the radar beam and the news bar from moving. If your device asks for reduced motion (on Windows: Animation effects off), moves between views are shorter; the play button turns full motion on.' })));
  if (basis.length) out.push(section('Built on the big trend reports', null, h('div', { class: 'basis' }, basis.map(b => h('span', { text: b }))), m.nextTaxonomyReview ? h('p', { class: 'fine', text: 'Next review of the megatrends: ' + str(m.nextTaxonomyReview).replace(/^After /, 'after ') + '.' }) : null));
  out.push(section('Sources', String(S.sources.length), STYPES.map(([k, l]) => {
    const list = S.sources.filter(s => s.type === k).sort((a, b) => str(a.name).localeCompare(str(b.name)));
    return list.length ? fold('st-' + k, l, list.length, h('ul', { class: 'slist' }, list.map(s => h('li', null, linkOut(s.url, s.name), h('small', { text: s.focus }))))) : null;
  })));
  if (S.scans.length) out.push(section('Recent scans', null, h('ol', { class: 'scans' }, S.scans.slice(0, 6).map(s => h('li', null, h('time', { text: ts(s.at) ? F.scan.format(new Date(ts(s.at))) : '' }), h('span', { text: s.note }))))));
  out.push(section('Keyboard', null, h('ul', { class: 'keys' },
    [['⌘K or /', 'Search'], ['L', 'All trends as a list'], ['N', 'News'], ['B', 'Morning Briefing'], ['Space', 'Play or pause the briefing'], ['P', 'Pause or play motion'], ['+ and −', 'Zoom in or out (or scroll, pinch, double-click)'], ['0', 'Show the whole radar'], ['Arrow keys', 'Move between dots, news or trends'], ['Esc', 'Back']].map(([k, l]) => [h('kbd', { text: k }), h('span', { text: l })]))));
  return out;
}
