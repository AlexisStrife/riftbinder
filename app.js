/* Screens and interaction. */
const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = $('#view'), sheet = $('#card'), DOMAINS = ['Fury', 'Calm', 'Mind', 'Body', 'Chaos', 'Order', 'Colorless'];
const dot = d => DOMAINS.includes(d) ? `<i class="dot" style="--d:var(--${d.toLowerCase()})"></i>` : '';
const VARIANT = { alternate: 'Alternate art', overnumbered: 'Overnumbered', signature: 'Signature', showcase: 'Showcase' };
let leave = null; // cleanup for the current screen
document.addEventListener('error', e => {
  const i = e.target; if (i.tagName !== 'IMG') return; const art = i.closest('.art');
  if (!art) i.closest('.pic')?.classList.add('gone'); else if (i.dataset.next) { art.classList.add('card'); i.src = i.dataset.next; delete i.dataset.next; } else art.remove();
}, true);

/* ---------- small helpers ---------- */
let toastTimer;
function toast(msg, act, fn) {
  const t = $('#toast'); t.textContent = msg;
  if (act) { const b = document.createElement('button'); b.textContent = act; b.onclick = () => { t.classList.remove('on'); fn(); }; t.append(b); }
  // an open modal dialog covers the page, so the message moves into it
  ($$('dialog[open]').at(-1) || document.body).append(t);
  t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), act ? 12000 : 2600);
}
const guard = p => p.catch(e => toast('Could not save: ' + (e.message || 'storage is full')));
function ask({ title, body = '', field, choices, ok = 'Save', danger }) {
  const d = $('#ask');
  d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${body ? `<p>${esc(body)}</p>` : ''}
    ${field ? `<label>${esc(field.label)}<input id="ask-in" maxlength="60" required value="${esc(field.value || '')}"></label>` : ''}
    ${choices ? `<label>${esc(choices.label)}<select id="ask-sel">${choices.of.map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join('')}</select></label>` : ''}
    <div class="go"><button type="button" data-no>Cancel</button><button class="${danger ? 'danger' : 'main'}" value="ok">${esc(ok)}</button></div></form>`;
  return new Promise(done => {
    d.returnValue = ''; $('[data-no]', d).onclick = () => d.close('');
    d.onclose = () => done(d.returnValue === 'ok' ? { text: $('#ask-in', d)?.value.trim(), pick: $('#ask-sel', d)?.value } : null);
    d.showModal();
  });
}
async function giveFile(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare?.({ files: [file] }) && /iPhone|iPad|Android/.test(navigator.userAgent)) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const pic = (c, size = 'small') => c.noPic ? `<span class="pic gone"><span class="alt">${esc(c.name)}<br>No picture yet</span></span>` : `<span class="pic${c.land ? ' land' : ''}"><img crossorigin="anonymous" loading="lazy" decoding="async" alt="" src="${esc(picUrl(c, size))}"><span class="alt">${esc(c.name)}</span></span>`;
function tile(c, o = {}) {
  const n = copies(c, o.list), heart = isFav(c.id);
  return `<button class="tile${o.dim && !n ? ' dim' : ''}${o.on ? ' on' : ''}" data-card="${esc(c.id)}" aria-label="${esc(c.name)}, ${esc(c.set)} ${esc(c.no)}${n ? ', ' + n + ' copies' : ''}${heart ? ', favorite' : ''}">${n ? `<span class="qty num">${n}</span>` : ''}${heart ? `<span class="heart">${HEART}</span>` : ''}${pic(c)}
    <span class="nm">${esc(c.name)}</span><span class="ft"><span>${esc(c.set)} ${esc(c.no)}</span><b class="num">${headline(c) == null ? '–' : money(headline(c))}</b></span></button>`;
}
const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.500S3.500 15.500 3.500 9.300A4.700 4.700 0 0 1 12 6.600a4.700 4.700 0 0 1 8.500 2.700c0 6.200-8.500 11.200-8.500 11.200z"/></svg>';
const favButton = c => `<button class="fav" data-fav="${esc(c.id)}" aria-pressed="${isFav(c.id)}" aria-label="Favorite ${esc(c.name)}">${HEART}</button>`;
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-fav]'), c = b && catalog.byId.get(b.dataset.fav); if (!c) return;
  const done = toggleFav(c), on = isFav(c.id); $$('[data-fav]').forEach(x => { if (x.dataset.fav === c.id) x.setAttribute('aria-pressed', on); });
  markStale(); toast(on ? 'Added to Favorites' : 'Removed from Favorites'); await guard(done);
});
// Draws a long list 60 tiles at a time as it is scrolled. `goal` is a scroll position to get back to; fill(n) draws up to tile n.
let goal = 0, fill = () => {};
function pour(el, cards, opt) {
  let at = 0; const end = document.createElement('div'); end.style.height = '1px';
  el.innerHTML = ''; el.after(end);
  const more = () => { el.insertAdjacentHTML('beforeend', cards.slice(at, at += 60).map(c => opt.draw ? opt.draw(c) : tile(c, opt)).join('')); if (at >= cards.length) io.disconnect(); };
  const io = new IntersectionObserver(e => e[0].isIntersecting && more(), { rootMargin: '900px' });
  more(); while (goal && at < cards.length && document.documentElement.scrollHeight < goal + innerHeight) more();
  fill = n => { while (at <= n && at < cards.length) more(); };
  if (at < cards.length) io.observe(end);
  return () => { io.disconnect(); end.remove(); };
}

/* ---------- cards ---------- */
const filt = newFilter(), listFilters = {}, setFilters = {};
let onGrid = []; // the cards of the list on screen, in order
const backButton = to => `<button class="back" data-back="${to}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>Back</button>`;
const SORT_NAMES = { new: 'Latest added', set: 'Set and number', name: 'Name', cost: 'Cost', high: 'Price: high', low: 'Price: low', cheap: 'Store price: low', dear: 'Store price: high' };
const sortBox = (f, keys) => `<select id="sort" aria-label="Sort">${keys.map(k => `<option value="${k}"${k === f.sort ? ' selected' : ''}>${SORT_NAMES[k]}</option>`).join('')}</select>`;
const filterButton = '<button id="filt"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg><span>Filters</span></button>';
// Search, sort and filters, shared by All cards and collections. `cards` returns what there is to choose from.
function browse(f, list, cards, empty, how, shown) {
  let stop = () => {}, t; const grid = $('#grid');
  const draw = () => {
    stop(); const r = applyFilter(cards(), f, list), n = filterCount(f);
    $('#filt span').textContent = n ? `Filters (${n})` : 'Filters'; $('#filt').classList.toggle('main', !!n); filterChips($('#on'), f, draw);
    if (list) { let q = 0, v = 0; if (list.kind === 'fav') { q = r.length; v = r.reduce((a, c) => a + (headline(c) || 0), 0); } else for (const c of r) for (const x of ['normal', 'foil']) if (!f.on.finish?.length || f.on.finish.includes(x)) { const k = list.cards[c.id]?.[x] || 0; q += k; v += k * (priceOf(c, x) || 0); } $('#n').textContent = n || f.q ? `Showing ${q.toLocaleString('en')} ${q === 1 ? 'card' : 'cards'}, ${r.length} different, ${money(v)}` : ''; }
    else $('#n').textContent = r.length.toLocaleString('en') + (r.length === 1 ? ' card' : ' cards');
    stop = pour(grid, r, { list, draw: how }); onGrid = r.map(c => c.id); shown?.(r);
    if (!r.length) {
      grid.innerHTML = `<div class="empty" style="grid-column:1/-1">${cards().length ? `<p>${onlyMissing(f) ? 'You already have every card here.' : 'No cards match this search and these filters.'}</p><button id="clr">${onlyMissing(f) ? 'Show them all' : 'Clear all'}</button>` : empty}</div>`;
      if ($('#clr')) $('#clr').onclick = () => { clearFilter(f); f.q = $('#q').value = ''; draw(); };
    }
  };
  const top = () => { const y = $('.bar').offsetTop; if (scrollY > y) scrollTo(0, y); };
  $('#q').oninput = e => { f.q = e.target.value; clearTimeout(t); t = setTimeout(() => { draw(); top(); }, 120); };
  $('#q').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
  $('#sort').onchange = e => { f.sort = e.target.value; draw(); };
  $('#filt').onclick = () => openFilters(cards(), f, list, () => { draw(); top(); });
  draw(); leave = () => { stop(); clearTimeout(t); };
}
const onlyMissing = f => !f.q && filterCount(f) === 1 && f.on.copies?.[0] === 'missing';
function cardsScreen() {
  view.innerHTML = `<div class="head"><h1>All cards</h1><span class="soft num" id="n"></span></div>
  <div class="bar"><input type="search" id="q" placeholder="Search by name or number" aria-label="Search cards" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search" value="${esc(filt.q)}">
  <div class="chips">${filterButton}${sortBox(filt, ['set', 'name', 'cost', 'high', 'low'])}</div><div class="chips" id="on"></div></div>
  <div class="grid" id="grid"></div>`;
  browse(filt, null, () => catalog.cards, '');
}

/* ---------- sets ---------- */
function setScreen(code, tier) {
  const s = catalog.sets.find(s => s.code === code), cards = catalog.cards.filter(c => c.set === code); if (!s || !cards.length) return location.replace('#sets');
  const f = setFilters[location.hash] ||= Object.assign(newFilter(), { on: tier ? { tier: [tier] } : {} });
  view.innerHTML = `<div class="head"><h1>${esc(s.name)}</h1><span class="soft num" id="n"></span></div>
  <div class="bar"><div class="find">${backButton('#sets')}<input type="search" id="q" placeholder="Search in this set" aria-label="Search this set" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search" value="${esc(f.q)}"></div>
  <div class="chips">${filterButton}${sortBox(f, ['set', 'name', 'cost', 'high', 'low'])}</div><div class="chips" id="on"></div></div>
  <div class="grid" id="grid"></div>`;
  browse(f, null, () => cards, '');
}
const LINE_NAMES = { base: 'Base', special: 'Special', same: 'Promo', total: 'Total' };
/* a set's own art; without it (or offline) the art of the set's most valuable card */
function setPic(code, cards) {
  const c = cards.filter(c => !c.noPic).sort((a, b) => !!a.land - !!b.land || (headline(b) || 0) - (headline(a) || 0))[0], card = c ? picUrl(c, 'normal') : '', art = setArt(code);
  return art || card ? `<span class="art${art ? '' : ' card'}"><img loading="lazy" decoding="async" alt="" src="${esc(art || card)}"${art && card ? ` data-next="${esc(card)}"` : ''}></span>` : '';
}
/* how many sets fit side by side; kept on each device, because a phone and a PC need different sizes */
const wide = matchMedia('(min-width:800px)');
const colRange = () => wide.matches ? [2, 6, 3] : [1, 3, 2]; // fewest, most, default
const setCols = () => { const [a, b, d] = colRange(); let n; try { n = +localStorage.getItem(wide.matches ? 'cols-wide' : 'cols'); } catch {} return n >= a && n <= b ? n : d; };
function sizeSlider() {
  const r = $('#size'), rows = $('.sets'); if (!r) return; const [a, b] = colRange();
  r.min = a; r.max = b; const show = n => { rows.style.setProperty('--cols', n); r.setAttribute('aria-valuetext', `${n} side by side`); };
  r.value = a + b - setCols(); show(setCols()); // to the right is bigger
  r.oninput = () => { const n = a + b - r.value; show(n); try { localStorage.setItem(wide.matches ? 'cols-wide' : 'cols', n); } catch {} };
}
wide.addEventListener('change', sizeSlider);
const TILES = n => `<svg viewBox="0 0 20 20" aria-hidden="true">${n === 1 ? '<rect x="2" y="2" width="16" height="16" rx="3"/>' : [2, 11].flatMap(x => [2, 11].map(y => `<rect x="${x}" y="${y}" width="7" height="7" rx="1.500"/>`)).join('')}</svg>`;
function setsScreen() {
  const by = new Map(); for (const c of catalog.cards) { if (!by.has(c.set)) by.set(c.set, []); by.get(c.set).push(c); }
  const all = catalog.sets.filter(s => by.has(s.code)).sort((a, b) => b.date.localeCompare(a.date)), today = new Date().toLocaleDateString('en-CA');
  const draw = () => {
    const p = setPrefs(), shown = all.filter(s => !p.hidden.includes(s.code)), off = all.length - shown.length;
    view.innerHTML = `<div class="head"><h1>Sets</h1><button id="custom">Customize</button></div><label class="size">${TILES(4)}<input type="range" id="size" step="1" aria-label="Size of the sets">${TILES(1)}</label><div class="rows sets">` + shown.map(s => {
      const cards = by.get(s.code), part = { base: [], special: [], same: [], total: cards }; for (const c of cards) part[tierOf(c)].push(c);
      let lines = p.lines.flatMap(k => k === 'special' ? ['special', 'same'] : k).filter(k => part[k].length); if (!lines.length) lines = ['total'];
      if (lines.length === 2 && lines[1] === 'total' && part[lines[0]].length === cards.length) lines.pop(); // one kind only: the total would repeat it
      const when = s.date ? (s.date > today ? 'Out ' : '') + new Date(s.date + 'T12:00').toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' }) : '';
      return `<div class="row set-row"><a href="#set-${esc(s.code)}" class="set-name" data-set="${esc(s.code)}">${setPic(s.code, cards)}<h2>${esc(s.name)}</h2><span class="soft small when">${esc(s.code)} · ${when}</span>${SET_INFO[s.code] ? `<span class="small about">${SET_INFO[s.code][1]}</span>` : ''}</a><button class="hide" data-hide="${esc(s.code)}" aria-label="Hide ${esc(s.name)}"><span aria-hidden="true">✕</span></button>${lines.map(k => {
        const got = part[k].filter(c => owned(c.id)).length, n = part[k].length;
        return `<a href="#set-${esc(s.code)}${k === 'total' ? '' : '-' + k}" class="line" data-set="${esc(s.code)}" data-tier="${k}" aria-label="${LINE_NAMES[k]}: ${got} of ${n}"><span>${LINE_NAMES[k]}</span><span class="meter"><i style="width:${got / n * 100}%"></i></span><span class="num">${got} / ${n}</span></a>`;
      }).join('')}</div>`;
    }).join('') + `</div>${shown.length ? '' : '<div class="empty"><p>Every set is hidden.</p></div>'}${off ? `<p class="soft small" style="text-align:center;margin-top:16px">${off} ${off === 1 ? 'set' : 'sets'} hidden. <button class="bare" id="unhide">Choose sets</button></p>` : ''}`;
    $$('[data-set]').forEach(a => a.onclick = () => { delete setFilters[a.hash]; }); // a tap starts fresh; going back keeps the filters
    $$('[data-hide]').forEach(b => b.onclick = () => hide(b.dataset.hide));
    sizeSlider(); $('#custom').onclick = customize; if ($('#unhide')) $('#unhide').onclick = customize;
  };
  const put = async hidden => { const y = scrollY, done = saveSetPrefs({ hidden, lines: setPrefs().lines }); if ($('.sets')) { draw(); scrollTo(0, y); } await guard(done); };
  const hide = code => {
    put([...new Set([...setPrefs().hidden, code])]);
    toast(`${all.find(s => s.code === code).name} hidden`, 'Undo', () => put(setPrefs().hidden.filter(c => c !== code)));
  };
  function customize() {
    const d = $('#filters'), p = setPrefs(); let hidden = new Set(p.hidden), lines = new Set(p.lines);
    d.innerHTML = `<div class="fhead"><h2>Customize sets</h2><button type="button" class="bare" id="c-def">Default</button></div><div class="fbody">
      <fieldset><legend>Show on each set</legend><div class="opts">${SET_LINES.map(k => `<button type="button" class="chip" data-line="${k}">${LINE_NAMES[k]}</button>`).join('')}</div></fieldset>
      <fieldset><legend>Sets to show</legend><div class="opts" style="margin-bottom:8px"><button type="button" class="chip" id="c-all">All</button><button type="button" class="chip" id="c-main">Only main sets</button></div>
      ${all.map(s => `<label class="tick"><input type="checkbox" data-code="${esc(s.code)}"><span>${esc(s.name)}<br><span class="soft small">${esc(s.code)} · ${by.get(s.code).length} cards</span></span></label>`).join('')}</fieldset></div>
      <div class="ffoot"><button type="button" class="main" id="c-go"></button></div>`;
    const show = () => {
      $$('[data-line]', d).forEach(b => b.setAttribute('aria-pressed', lines.has(b.dataset.line))); $$('[data-code]', d).forEach(b => { b.checked = !hidden.has(b.dataset.code); });
      const n = all.filter(s => !hidden.has(s.code)).length; $('#c-go').textContent = `Show ${n} ${n === 1 ? 'set' : 'sets'}`;
    };
    d.oninput = null;
    d.onclick = e => {
      if (e.target === d || e.target.id === 'c-go') return d.close();
      const b = e.target.closest('[data-line]'), id = e.target.id;
      if (b) { const k = b.dataset.line; if (!lines.has(k)) lines.add(k); else if (lines.size > 1) lines.delete(k); else toast('Keep at least one'); }
      else if (id === 'c-def') { hidden = new Set(); lines = new Set(SET_LINES); }
      else if (id === 'c-all') hidden = new Set();
      else if (id === 'c-main') hidden = new Set(all.filter(s => PROMO_SETS.includes(s.code)).map(s => s.code));
      else return; show();
    };
    d.onchange = e => { const k = e.target.dataset.code; if (!k) return; if (e.target.checked) hidden.delete(k); else hidden.add(k); show(); };
    d.onclose = async () => { d.onchange = null; const same = JSON.stringify([[...hidden].sort(), SET_LINES.filter(k => lines.has(k))]) === JSON.stringify([p.hidden.slice().sort(), p.lines]); if (same) return; const done = saveSetPrefs({ hidden, lines: [...lines] }), y = scrollY; draw(); scrollTo(0, y); await guard(done); };
    show(); d.showModal(); $('.fbody', d).scrollTop = 0;
  }
  draw();
}

/* ---------- collections ---------- */
async function newList() {
  const r = await ask({ title: 'New collection', field: { label: 'Name' }, choices: { label: 'What it holds', of: [['own', 'Cards I own'], ['want', 'Wishlist (not counted as owned)']] }, ok: 'Create' });
  if (!r?.text) return null;
  const l = { id: 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: r.text, kind: r.pick, m: Date.now(), cards: {} };
  mine.lists.push(l); mine.last = l.id; await guard(save()); return l;
}
function listsScreen() {
  const own = mine.lists.filter(l => l.kind === 'own').map(worth), sum = k => own.reduce((a, w) => a + w[k], 0);
  const kinds = catalog.cards.filter(c => owned(c.id)).length;
  view.innerHTML = `<div class="head"><h1>My collections</h1><span class="links" style="flex-wrap:nowrap"><a class="btn" href="#import">Import</a><button id="new" class="main">New</button></span></div>
  <div class="total"><div><span class="num">${money(sum('v'))}</span><small class="soft">market value</small></div><div><span class="num">${sum('n')}</span><small class="soft">cards owned</small></div><div><span class="num">${kinds}</span><small class="soft">different cards</small></div></div>
  <div class="rows">${mine.lists.slice().sort((a, b) => (a.kind === 'fav') - (b.kind === 'fav')).map(l => { const w = worth(l); return `<a class="row" href="#list-${esc(l.id)}"><span class="top"><h2>${l.kind === 'fav' ? `<span class="heart in">${HEART}</span> ` : ''}${esc(l.name)}</h2><span class="num">${money(w.v)}</span></span><span class="soft">${w.n} ${w.n === 1 ? 'card' : 'cards'}${l.kind === 'want' ? ' · Wishlist' : l.kind === 'fav' ? ' · not counted as owned' : ''}</span></a>`; }).join('')}${RELAY ? '<a class="row" href="#shops"><h2>Stores</h2><span class="soft">See which cards you are missing a store sells</span></a>' : ''}</div>${favs() ? '' : '<p class="soft small" style="margin-top:14px">Open any card and tap the heart to start your Favorites.</p>'}`;
  $('#new').onclick = async () => { const l = await newList(); if (l) location.hash = 'list-' + l.id; };
}
function listScreen(id) {
  const l = listOf(id); if (!l) return location.replace('#lists');
  const fav = l.kind === 'fav', f = listFilters[id] ||= newFilter('new'), w = worth(l), others = fav ? [] : mine.lists.filter(x => x !== l && x.kind === l.kind);
  view.innerHTML = `<div class="head"><h1>${esc(l.name)}</h1></div>
  <div class="total"><div><span class="num">${money(w.v)}</span><small class="soft">${fav ? 'price of one each' : l.kind === 'want' ? 'cost to buy' : 'market value'}${w.unpriced ? `, ${w.unpriced} without a price` : ''}</small></div><div><span class="num">${w.n}</span><small class="soft">cards</small></div>${fav ? `<div><span class="num">${Object.keys(l.cards).filter(i => count(l.cards[i]) && owned(i)).length}</span><small class="soft">you own</small></div>` : ''}</div>
  <div class="bar"><div class="find">${backButton('#lists')}<input type="search" id="q" placeholder="Search in ${esc(l.name)}" aria-label="Search this collection" autocomplete="off" autocorrect="off" enterkeyhint="search" value="${esc(f.q)}"></div>
  <div class="chips">${filterButton}${sortBox(f, ['new', 'set', 'name', 'cost', 'high', 'low'])}${others.length && w.n ? '<button id="mix">Merge into…</button>' : ''}${fav ? '' : '<button id="ren">Rename</button>'}<button id="out">Export</button>${!fav && normalLists().length > 1 ? '<button id="del" class="danger">Delete</button>' : ''}</div><div class="chips" id="on"></div></div><p class="soft num" id="n" role="status"></p>
  <div class="grid" id="grid"></div>`;
  if ($('#mix')) $('#mix').onclick = async () => {
    const r = await ask({ title: `Merge ${l.name}`, body: `Its ${w.n.toLocaleString('en')} ${w.n === 1 ? 'card is' : 'cards are'} added to what the other collection already has. ${l.name} is then removed, so nothing is counted twice.`, choices: { label: 'Add them to', of: others.map(x => [x.id, x.name]) }, ok: 'Merge' });
    const from = listOf(id), to = r && listOf(r.pick); if (!from || !to) return;
    const done = mergeLists(from, to); await guard(done.saved); location.hash = 'list-' + to.id;
    toast(`Merged into ${to.name}`, 'Undo', async () => { const back = await done.undo().catch(e => toast('Could not undo: ' + e.message)); if (back) location.hash = 'list-' + back.id; });
  };
  $('#out').onclick = async () => { const r = await ask({ title: 'Export ' + l.name, choices: { label: 'Format', of: Object.entries(EXPORTS).map(([k, x]) => [k, x.name]) }, ok: 'Export' }); if (r) giveFile(`${EXPORTS[r.pick].file}-${new Date().toLocaleDateString('en-CA')}.csv`, exportList(l, r.pick), 'text/csv'); };
  if ($('#ren')) $('#ren').onclick = async () => { const r = await ask({ title: 'Rename collection', field: { label: 'Name', value: l.name } }); if (r?.text) { l.name = r.text; l.m = stamp(l.m); await guard(save()); listScreen(id); } };
  if ($('#del')) $('#del').onclick = async () => {
    if (!await ask({ title: `Delete ${l.name}?`, body: `This removes the collection and the ${w.n} cards recorded in it. It cannot be undone.`, ok: 'Delete', danger: true })) return;
    mine.dead[id] = stamp(l.m); mine.lists = mine.lists.filter(x => x.id !== id); if (mine.last === id) mine.last = normalLists()[0].id; await guard(save()); location.hash = 'lists';
  };
  browse(f, l, () => catalog.cards.filter(c => count(l.cards[c.id])), fav ? '<p>No favorites yet. Open any card and tap the heart.</p><a class="btn main" href="#cards">Search cards</a>' : '<p>This collection is empty. Scan a card, or find one by name.</p><a class="btn main" href="#scan">Scan a card</a><a class="btn" href="#cards">Search cards</a>');
}

/* ---------- card sheet ---------- */
const symbols = t => esc(t).replace(/:rb_(energy|rune)_(\w+?):|:rb_(might|exhaust):/g, (m, k, v, w) => {
  if (w) return `<b class="sym">${w === 'might' ? 'Might' : 'Exhaust'}</b>`;
  if (k === 'energy') return `<b class="sym">${v}</b>`;
  const n = v[0].toUpperCase() + v.slice(1);
  return DOMAINS.includes(n) ? `<b class="sym" style="--d:var(--${v});--s:#fff">${n}</b>` : '<b class="sym">Any rune</b>';
}).replace(/\[([^\]\n]{1,40})\]/g, '<b>$1</b>');
function ownBox(c) {
  const l = target(), q = l.cards[c.id] || {}, F = [...new Set([...c.finishes, ...['normal', 'foil'].filter(f => q[f])])];
  return `<label class="soft small" for="into">Add to</label><select id="into">${normalLists().map(x => `<option value="${esc(x.id)}"${x === l ? ' selected' : ''}>${esc(x.name)}${x.kind === 'want' ? ' (wishlist)' : ''}</option>`).join('')}<option value="+new">New collection…</option></select>
  ${F.map(f => `<div class="step"><span>${f === 'foil' ? 'Foil' : 'Normal'} <span class="soft num">${priceOf(c, f) == null ? '' : money(priceOf(c, f))}</span></span><div><button data-step="-1" data-fin="${f}" aria-label="Remove one ${f}"${q[f] ? '' : ' disabled'}>−</button><span class="num">${q[f] || 0}</span><button data-step="1" data-fin="${f}" aria-label="Add one ${f}">+</button></div></div>`).join('')}
  <span class="soft small"><span class="tot">${owned(c.id)}</span> owned across all collections</span>`;
}
function wireOwn(el, c, after = () => {}) {
  const draw = () => { el.innerHTML = ownBox(c); };
  el.onclick = async e => {
    const b = e.target.closest('[data-step]'); if (!b) return;
    const l = target(), f = b.dataset.fin, saved = setQty(l, c.id, f, (l.cards[c.id]?.[f] || 0) + +b.dataset.step);
    // update in place: replacing the buttons would swallow quick repeated taps
    const n = l.cards[c.id]?.[f] || 0, [less, num] = b.parentNode.children;
    num.textContent = n; less.disabled = !n; $('.tot', el).textContent = owned(c.id);
    await guard(saved); after(l);
  };
  el.onchange = async e => {
    if (e.target.id !== 'into') return;
    if (e.target.value === '+new') await newList(); else { mine.last = e.target.value; await guard(save()); }
    draw(); after();
  };
  draw();
}
let shown = null;
/* The cards the arrows go through: the list the card was opened from. */
let deck = [], deckAt = 0, opened = null;
const ARROW = d => `<button class="flip ${d < 0 ? 'prev' : 'next'}" data-flip="${d}" aria-label="${d < 0 ? 'Previous' : 'Next'} card"${deck[deckAt + d] ? '' : ' disabled'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d < 0 ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'}"/></svg></button>`;
function flipCard(d) {
  const id = deck[deckAt + d]; if (!id) return; openCard(id);
  const ahead = catalog.byId.get(deck[deckAt + d]); if (ahead && !ahead.noPic) Object.assign(new Image(), { crossOrigin: 'anonymous', src: picUrl(ahead, 'normal') });
}
function openCard(id) {
  const c = catalog.byId.get(id); if (!c) return; shown = id;
  if (deck.includes(id)) deckAt = deck.indexOf(id);
  const msg = $('#toast'), inside = sheet.contains(msg); if (inside) document.body.append(msg);
  const kin = catalog.cards.filter(x => x.oracle === c.oracle), eur = mine.currency === 'eur';
  const cell = v => v == null ? '–' : money(v);
  sheet.innerHTML = `<div class="sheet"><button class="x" aria-label="Close">✕</button>${deck.length > 1 ? ARROW(-1) + ARROW(1) : ''}
  <div class="duo">${pic(c, 'normal')}<div class="info">
    <div class="titled">${favButton(c)}<h1>${esc(c.name)}</h1><p class="soft">${esc(c.setName)} · ${esc(c.set)} ${esc(c.no)}${c.variant ? ' · ' + esc(VARIANT[c.variant] || c.variant) : tierOf(c) === 'same' ? ' · Promo, same art as the base card' : ''}</p></div>
    <div class="facts">${c.domains.map(d => `<span>${dot(d)}${esc(d)}</span>`).join('')}<span>${esc([c.sup, c.type].filter(Boolean).join(' '))}</span><span>${esc(c.rarity)}</span>${[['energy', 'Energy'], ['power', 'Power'], ['might', 'Might']].filter(([k]) => c[k] != null).map(([k, n]) => `<span><span class="soft">${n}</span> <b class="num">${esc(c[k])}</b></span>`).join('')}</div>
    <div class="own" id="own"></div>${cardOffers(c)}
    <div><table><thead><tr><th>${eur ? 'Cardmarket' : 'TCGplayer'}</th><th>${eur ? 'Trend' : 'Market'}</th><th>Lowest</th></tr></thead><tbody>${c.finishes.map(f => `<tr><td>${f === 'foil' ? 'Foil' : 'Normal'}</td><td class="num">${cell(c.p[f][mine.currency])}</td><td class="num">${cell(c.p[f][mine.currency + 'Low'])}</td></tr>`).join('')}</tbody></table></div>
    <div class="chart" id="chart"></div>
    ${c.text ? `<p class="rules">${symbols(c.text)}</p>` : ''}${c.flavour ? `<p class="soft rules"><i>${esc(c.flavour)}</i></p>` : ''}
    <p class="soft small">${[c.artist && 'Art by ' + esc(c.artist), c.tags.map(esc).join(', ')].filter(Boolean).join(' · ')}</p>
    <div class="links">${c.tcgId ? `<a class="btn" target="_blank" rel="noopener" href="https://www.tcgplayer.com/product/${encodeURIComponent(c.tcgId)}">TCGplayer</a>` : ''}${/^https:\/\/www\.cardmarket\.com\//.test(c.cmUrl || '') ? `<a class="btn" target="_blank" rel="noopener" href="${esc(c.cmUrl)}">Cardmarket</a>` : ''}</div>
    ${lookups(c)}
  </div></div>
  ${kin.length > 1 ? `<div><h3>Other printings</h3><div class="strip">${kin.map(x => tile(x, { on: x === c })).join('')}</div></div>` : ''}</div>`;
  $('.x', sheet).onclick = () => sheet.close();
  wireOwn($('#own', sheet), c, markStale);
  $$('[data-flip]', sheet).forEach(b => b.onclick = () => { flipCard(+b.dataset.flip); $(`[data-flip="${b.dataset.flip}"]`, sheet)?.focus({ preventScroll: true }); });
  if (inside) sheet.append(msg);
  if (!sheet.open) { sheet.showModal(); opened = { id, h: location.hash }; history.pushState({ i: at, card: 1 }, ''); } // so the phone's back closes the card
  sheet.scrollTop = 0;
  drawHistory(c);
}
async function drawHistory(c) {
  const el = $('#chart', sheet);
  if (!c.rid) return;
  try {
    const h = await getJSON(`/prices/${encodeURIComponent(c.rid)}/history?range=3m&collector=${encodeURIComponent(c.no)}&slug=${encodeURIComponent(c.slug)}`);
    if (shown !== c.id || !el.isConnected) return;
    const s = h.series?.[mine.currency === 'eur' ? 'cardmarket' : 'tcgplayer'] || {};
    const f = c.finishes.find(f => (s[f] || []).filter(v => v != null).length > 1); if (!f) return;
    const pts = h.dates.map((d, i) => [d, s[f][i]]).filter(p => typeof p[1] === 'number');
    const W = 340, H = 100, v = pts.map(p => p[1]), lo = Math.min(...v), hi = Math.max(...v), t = pts.map(p => Date.parse(p[0])), a = t[0], b = t.at(-1);
    const xy = pts.map((p, i) => `${((t[i] - a) / (b - a || 1) * W).toFixed(1)},${(H - 6 - (hi === lo ? .5 : (p[1] - lo) / (hi - lo)) * (H - 12)).toFixed(1)}`).join(' ');
    const day = d => new Date(d + 'T12:00').toLocaleDateString('en', { month: 'short', day: 'numeric' });
    el.innerHTML = `<div class="set"><h3>${f === 'foil' ? 'Foil' : 'Normal'} price since ${day(pts[0][0])}</h3><span class="soft small">${lo === hi ? money(lo) : `${money(lo)} to ${money(hi)}`}</span></div><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Price from ${money(v[0])} to ${money(v.at(-1))}"><polyline points="${xy}" fill="none" stroke="var(--gold)" stroke-width="2.500" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
  } catch { /* the chart is an extra; the card works without it */ }
}
// Quantities changed in the sheet: refresh what is behind it, keeping the scroll position.
let stale = false; const markStale = () => { stale = true; };
sheet.addEventListener('close', () => {
  document.body.append($('#toast')); shown = null; if (history.state?.card) history.back();
  const last = deck[deckAt], from = opened; opened = null;
  if (stale) { stale = false; $$('#view .tile').forEach(t => { const c = catalog.byId.get(t.dataset.card), m = location.hash.match(/^#list-(.+)/); if (!c) return; const n = document.createElement('div'); n.innerHTML = tile(c, m ? { list: listOf(m[1]) } : {}); t.replaceWith(n.firstElementChild); }); const g = location.hash.match(/^#list-(.+)/); if (g) { const y = goal = scrollY; listScreen(g[1]); goal = 0; scrollTo(0, y); } }
  // after moving through cards, show the last one in the list behind
  if (from && last && last !== from.id && from.h === location.hash && $('#grid') && onGrid.includes(last)) {
    fill(onGrid.indexOf(last)); const t = $$('#grid [data-card]').find(t => t.dataset.card === last), b = t?.getBoundingClientRect();
    if (b && (b.top < 130 || b.bottom > innerHeight - 80)) t.scrollIntoView({ block: 'center' });
  }
});
sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });
document.addEventListener('click', e => { const t = e.target.closest('[data-card]'); if (!t) return; if (!sheet.contains(t)) deck = t.closest('#grid') ? onGrid : []; openCard(t.dataset.card); });
addEventListener('popstate', () => { if (sheet.open && !history.state?.card) sheet.close(); });
sheet.addEventListener('keydown', e => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d && !/^(INPUT|SELECT)$/.test(e.target.tagName)) { e.preventDefault(); flipCard(d); } });
// swipe sideways for the next card; the screen edges stay free for the phone's own back swipe
let swipe = null;
sheet.addEventListener('touchstart', e => { const t = e.touches[0]; swipe = e.touches.length === 1 && t.clientX > 28 && t.clientX < innerWidth - 28 && !e.target.closest('.strip, input, select') ? [t.clientX, t.clientY] : null; }, { passive: true });
sheet.addEventListener('touchend', e => { if (!swipe) return; const t = e.changedTouches[0], x = t.clientX - swipe[0], y = t.clientY - swipe[1]; swipe = null; if (Math.abs(x) > 60 && Math.abs(x) > 2 * Math.abs(y)) flipCard(x < 0 ? 1 : -1); });

/* ---------- scan ---------- */
function scanScreen() {
  let stream = null, gone = false, busy = false, photo = null, box = null;
  view.innerHTML = `<div class="head"><h1>Scan a card</h1><span class="soft small" id="prog" role="status"></span></div>${scanModes('scan')}
  <div class="cam" id="cam"><div class="msg" id="msg"><span class="spin"></span></div></div>
  <div class="shoot"><button id="lib">From photos</button><button id="go" class="main" disabled>Scan</button></div>
  <input type="file" id="file" accept="image/*" hidden><p class="soft small" style="text-align:center;margin-top:10px" id="hint">Fill the frame with one card. Avoid strong reflections.</p>
  <div id="res"></div>`;
  const cam = $('#cam'), go = $('#go'), msg = $('#msg');
  const progress = () => {
    if (gone) return; $('#prog').textContent = scanner.ready ? '' : `Preparing scanner: ${scanner.done} of ${scanner.total}`;
    go.disabled = busy || !scanner.ready || !(stream || photo);
  };
  scanner.subs.add(progress);
  scanner.prepare().catch(e => { if (!gone) { $('#prog').textContent = ''; $('#res').innerHTML = `<div class="empty"><p>${esc(e.message)}. Check your connection.</p><button id="again">Try again</button></div>`; $('#again').onclick = () => { leave?.(); scanScreen(); }; } });
  progress();

  const frameBox = () => { const r = cam.getBoundingClientRect(), h = Math.min(r.height * .84, r.width * .8 / Scanner_ASPECT); return { h, w: h * Scanner_ASPECT, x: (r.width - h * Scanner_ASPECT) / 2, y: (r.height - h) / 2 }; };
  const place = (f, b) => Object.assign(f.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' });

  async function startCamera() {
    photo = box = null; cam.innerHTML = ''; cam.append(msg); msg.innerHTML = '<span class="spin"></span>'; go.textContent = 'Scan'; $('#lib').textContent = 'From photos'; progress();
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('none');
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
      if (gone || photo) { s.getTracks().forEach(t => t.stop()); return; }
      stream = s; const v = document.createElement('video'); v.playsInline = v.muted = v.autoplay = true; v.srcObject = s;
      const f = document.createElement('div'); f.className = 'frame'; cam.innerHTML = ''; cam.append(v, f); place(f, frameBox()); await v.play().catch(() => {});
      progress();
    } catch (e) {
      if (gone) return; stream = null;
      msg.innerHTML = `<p>${e.name === 'NotAllowedError' ? 'Camera access is off for this app. Allow it in your browser settings, or take a photo instead.' : 'No live camera here. Take or choose a photo instead.'}</p><button class="main" id="take">Take a photo</button>`;
      $('#take').onclick = () => { $('#file').setAttribute('capture', 'environment'); $('#file').click(); };
    }
  }
  const stopCamera = () => { stream?.getTracks().forEach(t => t.stop()); stream = null; };

  // Cuts the region around `f` (in cam pixels) out of a source drawn with the given scale and offset.
  function cut(src, scale, ox, oy, f) {
    const H = 320, W = 240, k = 270 / f.h, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const cx = cv.getContext('2d', { willReadFrequently: true }), sw = W / k / scale, sh = H / k / scale;
    const sx = (f.x + f.w / 2 - ox) / scale - sw / 2, sy = (f.y + f.h / 2 - oy) / scale - sh / 2;
    // step down through a mid size so the shrink stays smooth on every browser
    const mid = document.createElement('canvas'), m = Math.max(1, Math.min(3, Math.round(sw / W))); mid.width = W * m; mid.height = H * m;
    const mx = mid.getContext('2d'); mx.imageSmoothingQuality = 'high'; mx.drawImage(src, -sx * W * m / sw, -sy * H * m / sh, (src.videoWidth || src.width) * W * m / sw, (src.videoHeight || src.height) * H * m / sh);
    cx.imageSmoothingQuality = 'high'; cx.drawImage(mid, 0, 0, W, H);
    return { cv, data: cx.getImageData(0, 0, W, H), guide: { x: (W - 270 * Scanner_ASPECT) / 2, y: 25, w: 270 * Scanner_ASPECT, h: 270 } };
  }
  async function run(job) {
    if (busy) return; busy = true; go.textContent = 'Looking…'; progress();
    try { const { cv, data, guide } = job(); const r = await scanner.match(data, guide); if (!gone) results(r, cv, !!guide); }
    catch (e) { toast('Scan failed: ' + e.message); }
    busy = false; if (!gone) { go.textContent = photo ? 'Scan again' : 'Scan'; progress(); }
  }
  go.onclick = () => {
    const r = cam.getBoundingClientRect();
    if (photo) return run(() => { const s = Math.min(r.width / photo.width, r.height / photo.height); return cut(photo, s, (r.width - photo.width * s) / 2, (r.height - photo.height * s) / 2, box); });
    const v = $('video', cam); if (!v?.videoWidth) return toast('The camera is still starting');
    run(() => { const s = Math.max(r.width / v.videoWidth, r.height / v.videoHeight); return cut(v, s, (r.width - v.videoWidth * s) / 2, (r.height - v.videoHeight * s) / 2, frameBox()); });
  };
  $('#lib').onclick = () => { if (photo) return startCamera(); $('#file').removeAttribute('capture'); $('#file').click(); };
  $('#file').onchange = async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    const url = URL.createObjectURL(file), im = new Image();
    try { await new Promise((ok, no) => { im.onload = ok; im.onerror = () => no(new Error('That file could not be opened as a photo')); im.src = url; }); } catch (x) { URL.revokeObjectURL(url); return toast(x.message); }
    stopCamera(); const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight));
    photo = document.createElement('canvas'); photo.className = 'photo'; photo.width = Math.round(im.naturalWidth * k); photo.height = Math.round(im.naturalHeight * k); photo.getContext('2d').drawImage(im, 0, 0, photo.width, photo.height); URL.revokeObjectURL(url);
    const f = document.createElement('div'); f.className = 'frame'; f.innerHTML = '<i></i>'; cam.innerHTML = ''; cam.append(photo, f); box = frameBox(); place(f, box); drag(f);
    $('#lib').textContent = 'Use camera'; $('#hint').textContent = 'If the result is wrong, drag the frame onto the card, resize it with the corner handle, and scan again.'; progress();
    const whole = () => { const s = Math.min(1, 320 / Math.max(photo.width, photo.height)), cv = document.createElement('canvas'); cv.width = Math.round(photo.width * s); cv.height = Math.round(photo.height * s); const cx = cv.getContext('2d', { willReadFrequently: true }); cx.imageSmoothingQuality = 'high'; cx.drawImage(photo, 0, 0, cv.width, cv.height); return { cv, data: cx.getImageData(0, 0, cv.width, cv.height), guide: null }; };
    try { await scanner.prepare(); if (!gone && photo) run(whole); } catch { /* the message is already on screen */ }
  };
  function drag(f) {
    f.onpointerdown = e => {
      const size = e.target.tagName === 'I', s = { x: e.clientX, y: e.clientY, b: { ...box } }; f.setPointerCapture(e.pointerId); e.preventDefault();
      f.onpointermove = m => { const dx = m.clientX - s.x, dy = m.clientY - s.y; if (size) { box.h = Math.max(70, Math.min(cam.clientHeight * 1.2, s.b.h + Math.max(dy, dx / Scanner_ASPECT))); box.w = box.h * Scanner_ASPECT; } else { box.x = s.b.x + dx; box.y = s.b.y + dy; } place(f, box); };
      f.onpointerup = f.onpointercancel = () => { f.onpointermove = null; };
    };
  }
  function results(r, shot) {
    const top = r[0], rival = r.find(x => x.card.oracle !== top.card.oracle), sure = top.score > .72 && (!rival || top.score - rival.score > .03);
    const kin = catalog.cards.filter(c => c.oracle === top.card.oracle && c !== top.card), seen = new Set([top.card.oracle]), rest = [];
    for (const x of r) if (!seen.has(x.card.oracle)) { seen.add(x.card.oracle); rest.push(x.card); }
    const pick = c => {
      const el = $('#res'); el.innerHTML = `<div class="own" style="margin-top:18px"><h2>${sure || c !== top.card ? 'Found it' : 'Best guess'}</h2>
        ${sure || c !== top.card ? '' : '<p class="soft">This one is not certain. Compare it with your card, or pick another below.</p>'}
        <div class="found"><button class="tile" data-card="${esc(c.id)}" aria-label="Open ${esc(c.name)}">${pic(c)}</button><div class="info"><div class="titled">${favButton(c)}<h2>${esc(c.name)}</h2><p class="soft">${esc(c.setName)} · ${esc(c.set)} ${esc(c.no)}</p><p class="soft">${esc(c.rarity)}${c.variant ? ' · ' + esc(VARIANT[c.variant] || c.variant) : ''}</p></div><button data-card="${esc(c.id)}">All details</button></div></div>
        <div id="scan-own" style="display:grid;gap:10px"></div></div>
        ${kin.length || c !== top.card ? `<h3 style="margin-top:18px">Same card, other printings</h3><p class="soft small">Match the number printed at the bottom of your card.</p><div class="strip">${[top.card, ...kin].filter(x => x.oracle === top.card.oracle && x !== c).map(x => alt(x)).join('')}</div>` : ''}
        ${rest.length ? `<h3 style="margin-top:14px">Not this card?</h3><div class="strip">${rest.slice(0, 8).filter(x => x !== c).map(alt).join('')}</div>` : ''}`;
      wireOwn($('#scan-own', el), c, l => { if (l) toast(`${l.name}: ${count(l.cards[c.id])} of ${c.name}`); });
      $$('[data-alt]', el).forEach(b => b.onclick = () => pick(catalog.byId.get(b.dataset.alt)));
    };
    const alt = c => `<button class="tile" data-alt="${esc(c.id)}" aria-label="Choose ${esc(c.name)} ${esc(c.set)} ${esc(c.no)}">${pic(c)}<span class="nm">${esc(c.name)}</span><span class="ft"><span>${esc(c.set)} ${esc(c.no)}</span></span></button>`;
    pick(top.card); $('#res').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
  const resize = () => { const f = $('.frame', cam); if (f && !photo) place(f, frameBox()); };
  const vis = () => { if (document.hidden) { if (!photo) stopCamera(); } else if (!photo && !stream && !gone) startCamera(); };
  addEventListener('resize', resize); document.addEventListener('visibilitychange', vis);
  leave = () => { gone = true; stopCamera(); scanner.subs.delete(progress); removeEventListener('resize', resize); document.removeEventListener('visibilitychange', vis); };
  startCamera();
}
const Scanner_ASPECT = 744 / 1039;

/* ---------- more ---------- */
function moreScreen() {
  const standalone = matchMedia('(display-mode:standalone)').matches || navigator.standalone;
  view.innerHTML = `<div class="head"><h1>More</h1></div><div class="rows" style="grid-template-columns:minmax(0,1fr);max-width:640px">
  <div class="row set"><div><h3>Prices in</h3><p class="soft small">Dollars use TCGplayer, euros use Cardmarket.</p></div><select id="cur" aria-label="Currency"><option value="usd">US dollars</option><option value="eur"${mine.currency === 'eur' ? ' selected' : ''}>Euros</option></select></div>
  <div class="row set"><div><h3>Cards and prices</h3><p class="soft small">${catalog.cards.length.toLocaleString('en')} cards. Updated ${new Date(catalog.at).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })}. Checked again after 12 hours.</p></div><button id="ref">Update</button></div>
  <div class="row" id="acct"></div>
  <div class="row"><h3>Backup</h3><p class="soft small">${cloud.user ? 'Your collections are saved here and in your account. A backup file is an extra copy.' : 'Your collections live on this device only. Save a backup now and then, and open it on another device to move them.'}</p><div class="links"><button id="exp" class="main">Save backup</button><button id="imp">Open backup</button><button id="csv">Export CSV</button></div><input type="file" id="bk" accept=".json,application/json" hidden></div>
  ${standalone ? '' : '<div class="row"><h3>Put it on your home screen</h3><p class="soft small">iPhone: open this page in Safari, tap Share, then Add to Home Screen. Android: open the Chrome menu, then Install app. Do this before you start adding cards, because the installed app keeps its own storage.</p></div>'}
  <p class="soft small">Card data, images and prices come from <a href="https://rifthunt.com" target="_blank" rel="noopener" style="color:inherit">RiftHunt</a>. Photos you scan never leave your device. Riftbinder is an unofficial fan project. It is not endorsed by Riot Games and does not reflect the views of Riot Games or anyone officially involved in Riftbound or League of Legends, which are trademarks of Riot Games, Inc.</p></div>`;
  const acct = $('#acct'); acct.hidden = !cloud.on;
  if (cloud.on) { const line = () => { const s = $('#syn', acct); if (s) s.textContent = cloud.status; if (!cloud.user && !$('#acc', acct)) accountBox(acct); }; accountBox(acct); cloud.subs.add(line); leave = () => cloud.subs.delete(line); }
  $('#cur').onchange = e => { mine.currency = e.target.value; guard(save()); };
  $('#ref').onclick = async e => { e.target.disabled = true; e.target.textContent = 'Updating…'; try { await refreshCatalog(); scanner.reset(); toast('Cards and prices are up to date'); } catch (x) { toast('Could not update: ' + x.message); } if (location.hash === '#more') moreScreen(); };
  const d = new Date().toLocaleDateString('en-CA');
  $('#exp').onclick = () => giveFile(`riftbinder-${d}.json`, JSON.stringify(mine), 'application/json');
  $('#csv').onclick = () => giveFile(`riftbinder-${d}.csv`, '\ufeff' + toCSV(), 'text/csv');
  $('#imp').onclick = () => $('#bk').click();
  $('#bk').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const next = readBackup(await f.text()), n = next.lists.reduce((a, l) => a + Object.values(l.cards).reduce((x, q) => x + count(q), 0), 0);
      if (!await ask({ title: 'Replace what is here?', body: `The backup holds ${next.lists.length} collections with ${n} cards. It replaces the collections on this device.`, ok: 'Replace' })) return;
      await applyBackup(next); toast('Backup opened'); moreScreen();
    } catch (x) { toast(x instanceof SyntaxError ? 'This is not a Riftbinder backup' : x.message); }
  };
}

function accountBox(el) {
  if (cloud.user) {
    el.innerHTML = `<h3>Account</h3><p style="overflow-wrap:anywhere">${esc(cloud.user.email)}</p><p class="soft small" id="syn" role="status">${esc(cloud.status)}</p><div class="links"><button id="now" class="main">Sync now</button><button id="out">Sign out</button></div>`;
    $('#now', el).onclick = () => cloud.sync();
    $('#out', el).onclick = async () => {
      if (!await ask({ title: 'Sign out?', body: 'Your collections stay on this device and in your account. Changes made while signed out sync when you sign in again.', ok: 'Sign out' })) return;
      const safe = await cloud.signOut(); toast(safe ? 'Signed out' : 'Signed out. The last changes are only on this device.'); if (location.hash === '#more') moreScreen();
    }; return;
  }
  el.innerHTML = `<h3>Account</h3><p class="soft small">Sign in on each device to see the same collections on all of them. Cards already on this device are added to your account.</p>
    <form id="acc" style="display:grid;gap:10px"><input id="em" type="email" aria-label="Email" placeholder="Email" autocomplete="username" autocapitalize="none" required><input id="pw" type="password" aria-label="Password" placeholder="Password" autocomplete="current-password" minlength="6" required>
    <p id="err" role="alert" style="color:var(--bad)" hidden></p><div class="links"><button class="main" value="signIn">Sign in</button>${FIREBASE.newAccounts === false ? '' : '<button value="signUp">Create account</button>'}<button type="button" class="bare" id="forgot">Forgot password</button></div></form>`;
  const f = $('#acc', el), show = m => { const e = $('#err', el); e.textContent = m; e.hidden = !m; };
  f.onsubmit = async e => {
    e.preventDefault(); show(''); const b = $$('button', f); b.forEach(x => x.disabled = true);
    try { await cloud[e.submitter?.value === 'signUp' ? 'signUp' : 'signIn']($('#em', el).value.trim(), $('#pw', el).value); if (location.hash === '#more') moreScreen(); }
    catch (x) { show(x.message); b.forEach(x => x.disabled = false); }
  };
  $('#forgot', el).onclick = async () => { const m = $('#em', el); if (!m.reportValidity()) return; try { await cloud.reset(m.value.trim()); toast('If that account exists, a reset email is on its way'); } catch (x) { show(x.message); } };
}
// Another device changed something: redraw, unless the person is in the middle of something.
let waiting = false;
function onRemoteChange() {
  const h = location.hash;
  if (sheet.open || $('#filters').open || $('#ask').open || h === '#scan' || h === '#table' || h === '#more' || h === '#import' || document.activeElement?.tagName === 'INPUT') { waiting = true; return; }
  waiting = false; const n = $$('#view .tile').length;
  if (/^#(sets|lists|list-.+|cart-.+)$/.test(h)) route();
  else if (n) $$('#view .tile').forEach(t => { const c = catalog.byId.get(t.dataset.card); if (!c) return; const d = document.createElement('div'); d.innerHTML = tile(c); t.replaceWith(d.firstElementChild); });
}
document.addEventListener('focusout', () => setTimeout(() => waiting && onRemoteChange(), 300));
sheet.addEventListener('close', () => setTimeout(() => waiting && onRemoteChange(), 50));

/* ---------- start ---------- */
/* Each screen visited, with its scroll position, so that going back returns to the same spot. */
history.scrollRestoration = 'manual';
const trail = []; let at = -1;
document.addEventListener('click', e => {
  const b = e.target.closest('[data-back]'); if (!b) return; e.preventDefault();
  if (trail[at - 1]?.h === b.dataset.back) history.back(); else location.replace(b.dataset.back);
});
function route() {
  const hash = location.hash || '#cards'; if (trail[at]) trail[at].y = scrollY;
  let i = history.state?.i, y = 0;
  if (i == null) { i = at + 1; trail.length = i; } else if (trail[i]?.h === hash) y = trail[i].y;
  if (!history.state || history.state.card) history.replaceState({ i }, '');
  trail[at = i] = { h: hash, y };
  leave?.(); leave = null; if (sheet.open) sheet.close(); if ($('#filters').open) { $('#filters').onclose = null; $('#filters').close(); }
  const h = location.hash.slice(1) || 'cards', set = h.match(/^set-([^-]+)(?:-(base|special|same))?$/), tab = set ? 'sets' : /^(list|shop|cart)/.test(h) || h === 'import' ? 'lists' : h === 'table' ? 'scan' : h;
  $$('#tabs a').forEach(a => a.hash === '#' + tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  goal = y;
  if (set) setScreen(set[1], set[2]); else if (RELAY && h === 'shops') shopsScreen(); else if (RELAY && h.startsWith('shop-')) shopScreen(h.slice(5)); else if (RELAY && h.startsWith('cart-')) cartScreen(h.slice(5)); else ({ cards: cardsScreen, sets: setsScreen, scan: scanScreen, lists: listsScreen, more: moreScreen, import: importScreen, table: tableScreen }[h] || (h.startsWith('list-') ? () => listScreen(h.slice(5)) : cardsScreen))();
  goal = 0; scrollTo(0, y);
}
async function start() {
  view.innerHTML = '<div class="empty"><h1>Riftbinder</h1><p>Loading cards and prices…</p></div>';
  try {
    const [m, c] = await Promise.all([store.get('mine'), store.get('catalog')]);
    if (m) { mine = m; tidy(); } if (c?.cards?.length) useCatalog(c);
  } catch { toast('This browser is not letting the app save. Turn off private browsing.'); }
  if (!catalog.cards.length) {
    try { await refreshCatalog(); } catch (e) {
      view.innerHTML = `<div class="empty"><h1>No connection</h1><p>The card list could not be loaded. ${esc(e.message)}.</p><button class="main" id="re">Try again</button></div>`; $('#re').onclick = start; return;
    }
  } else if (Date.now() - catalog.at > DAY / 2) refreshCatalog().then(() => { scanner.reset(); if (!sheet.open && scrollY < 50 && /^(#cards|#sets|#lists)?$/.test(location.hash) && document.activeElement?.tagName !== 'INPUT') route(); }).catch(() => {});
  navigator.storage?.persist?.().catch(() => {});
  onhashchange = route; route(); cloud.start();
  // get the scanner ready in the background, unless the phone is saving data
  if (!navigator.connection?.saveData) setTimeout(() => scanner.prepare().catch(() => {}), 2500);
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
start();
