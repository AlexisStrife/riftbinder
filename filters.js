/* One filter panel for All cards and for every collection.
   Inside a group, any chosen option matches. Different groups must all match. */
const newFilter = (sort = 'set') => ({ q: '', sort, on: {}, min: '', max: '' });
const TYPE_NAMES = { Unit: 'Units', Spell: 'Spells', Gear: 'Gear', Legend: 'Legends', Battlefield: 'Battlefields', Rune: 'Runes' };
const RARITIES = ['Common', 'Uncommon', 'Rare', 'Epic', 'Showcase', 'Promo'];
const VERSIONS = { standard: 'Base', alternate: 'Alternate art', overnumbered: 'Overnumbered', signature: 'Signature', showcase: 'Showcase', art: 'Other special art', metal: 'Metal', award: 'Champion or Top 8 prize', promo: 'Promo, same art' };
const step = (v, top) => v == null ? 'none' : v >= top ? top + '+' : String(v);
const byNumber = (a, b) => (a === 'none' ? 99 : parseInt(a, 10)) - (b === 'none' ? 99 : parseInt(b, 10));
const inOrder = list => (a, b) => (list.indexOf(a) + 1 || 99) - (list.indexOf(b) + 1 || 99) || a.localeCompare(b);
const real = l => l && l.kind !== 'fav' ? l : null; // Favorites holds no copies, so it filters by what is owned
const copies = (c, list) => real(list) ? count(list.cards[c.id]) : owned(c.id);
const GROUPS = [
  { k: 'set', name: 'Set', val: c => [c.set], label: v => catalog.sets.find(s => s.code === v)?.name || v, sort: (a, b) => { const d = x => catalog.sets.find(s => s.code === x)?.date || ''; return d(b).localeCompare(d(a)); } },
  { k: 'tier', name: 'Version', val: c => [tierOf(c)], label: v => ({ base: 'Base cards', special: 'Special versions', same: 'Promo, same art' })[v], sort: inOrder(['base', 'special', 'same']), note: 'Special: different art, overnumbered, signed, metal, and Champion or Top 8 prizes. Promo, same art: the base card again with a promo mark.' },
  { k: 'type', name: 'Type', val: c => [c.type], label: v => TYPE_NAMES[v] || v, sort: inOrder(Object.keys(TYPE_NAMES)) },
  { k: 'dom', name: 'Domain', val: c => c.domains, label: v => v, sort: (a, b) => inOrder(DOMAINS)(a, b), dot: true },
  { k: 'energy', name: 'Energy cost', val: c => [step(c.energy, 8)], label: v => v === 'none' ? 'No cost' : v, sort: byNumber },
  { k: 'copies', name: 'Copies', val: (c, l) => { const n = copies(c, l), a = n ? [n > 3 ? '4+' : String(n)] : []; return real(l) ? a : n ? ['owned', ...a] : ownsAnyVersion(c) ? ['missing'] : ['missing', 'never']; }, label: v => ({ owned: 'Owned', missing: 'Missing', never: 'Missing in every version', 1: '1 copy', 2: '2 copies', 3: '3 copies', '4+': '4 or more' })[v], note: 'Missing in every version: you have no version of that card at all.', noteIf: 'never', sort: inOrder(['owned', 'missing', 'never', '1', '2', '3', '4+']) },
  { k: 'fav', name: 'Favorites', val: c => [isFav(c.id) ? 'yes' : 'no'], label: v => v === 'yes' ? 'Favorites' : 'Not favorites', sort: inOrder(['yes', 'no']) },
  { k: 'finish', name: 'Finish', val: (c, l) => real(l) ? ['normal', 'foil'].filter(f => l.cards[c.id]?.[f]) : c.finishes, label: v => v === 'foil' ? 'Foil' : 'Normal', sort: inOrder(['normal', 'foil']) },
  { k: 'rarity', name: 'Rarity', val: c => [c.rarity], label: v => v, sort: inOrder(RARITIES) },
  { k: 'kind', name: 'Special kind', val: c => c.sup ? [c.sup] : [], label: v => v, sort: inOrder(['Champion', 'Signature', 'Basic', 'Token']), more: true },
  { k: 'version', name: 'Exact version', val: c => [c.variant || (isBase(c) ? 'standard' : /\(metal\)$/i.test(c.name) ? 'metal' : AWARD.test(c.name) ? 'award' : tierOf(c) === 'same' ? 'promo' : 'art')], label: v => VERSIONS[v] || v, sort: inOrder(Object.keys(VERSIONS)), more: true },
  { k: 'might', name: 'Might', val: c => [step(c.might, 8)], label: v => v === 'none' ? 'No might' : v, sort: byNumber, more: true },
  { k: 'power', name: 'Power cost', val: c => [step(c.power, 4)], label: v => v === 'none' ? 'No power' : v, sort: byNumber, more: true }
];
const SORTS = {
  set: null, name: (a, b) => a.name.localeCompare(b.name), cost: (a, b) => (a.energy ?? 99) - (b.energy ?? 99) || a.name.localeCompare(b.name),
  high: (a, b) => (headline(b) ?? -1) - (headline(a) ?? -1), low: (a, b) => (headline(a) ?? 1e9) - (headline(b) ?? 1e9)
};
const amount = s => { const n = parseFloat(String(s).replace(',', '.')); return n >= 0 ? n : null; };
const priceOn = f => (amount(f.min) != null || amount(f.max) != null ? 1 : 0);
const filterCount = f => GROUPS.reduce((n, g) => n + (f.on[g.k]?.length || 0), 0) + priceOn(f);
function passes(c, f, list, skip) {
  for (const g of GROUPS) { const s = f.on[g.k]; if (g.k !== skip && s?.length && !g.val(c, list).some(v => s.includes(v))) return false; }
  const lo = amount(f.min), hi = amount(f.max);
  if (lo != null || hi != null) { const p = headline(c); if (p == null || (lo != null && p < lo) || (hi != null && p > hi)) return false; }
  return true;
}
function applyFilter(cards, f, list) {
  const r = searchCards(cards.filter(c => passes(c, f, list)), f.q);
  if (f.sort === 'new' && list) return r.slice().sort((a, b) => (list.cards[b.id]?.at || 0) - (list.cards[a.id]?.at || 0));
  return SORTS[f.sort] ? r.slice().sort(SORTS[f.sort]) : r;
}
function flip(f, k, v) { const s = f.on[k] || []; f.on[k] = s.includes(v) ? s.filter(x => x !== v) : [...s, v]; }
const clearFilter = f => { f.on = {}; f.min = f.max = ''; };

/* The row of chosen filters under the search box. Tapping one removes it. */
function filterChips(el, f, changed) {
  const on = GROUPS.flatMap(g => (f.on[g.k] || []).slice().sort(g.sort).map(v => [g, v])), cash = priceOn(f), sign = mine.currency === 'eur' ? '€' : '$';
  const span = amount(f.min) != null && amount(f.max) != null ? `${sign}${amount(f.min)} to ${sign}${amount(f.max)}` : amount(f.min) != null ? `From ${sign}${amount(f.min)}` : `Up to ${sign}${amount(f.max)}`;
  el.hidden = !on.length && !cash;
  const text = (g, v) => ['energy', 'might', 'power'].includes(g.k) && v !== 'none' ? `${{ energy: 'Cost', might: 'Might', power: 'Power' }[g.k]} ${v}` : g.label(v);
  el.innerHTML = on.map(([g, v]) => `<button class="chip on" data-k="${g.k}" data-v="${esc(v)}" aria-label="Remove filter ${esc(text(g, v))}">${g.dot ? dot(v) : ''}${esc(text(g, v))} <span aria-hidden="true">✕</span></button>`).join('')
    + (cash ? `<button class="chip on" data-k="price" aria-label="Remove price filter">${esc(span)} <span aria-hidden="true">✕</span></button>` : '') + '<button class="bare" data-k="all">Clear all</button>';
  el.onclick = e => {
    const b = e.target.closest('[data-k]'); if (!b) return; const k = b.dataset.k;
    if (k === 'all') clearFilter(f); else if (k === 'price') f.min = f.max = ''; else flip(f, k, b.dataset.v);
    changed();
  };
}

/* The panel itself. `base` is every card it can choose from. */
function openFilters(base, f, list, changed) {
  const d = $('#filters');
  const groups = GROUPS.map(g => ({ g, vals: [...new Set([...base.flatMap(c => g.val(c, list)), ...(f.on[g.k] || [])])].sort(g.sort) })).filter(x => x.vals.length > 1 || f.on[x.g.k]?.length);
  const part = ({ g, vals }) => `<fieldset><legend>${g.name}</legend><div class="opts">${vals.map(v => `<button type="button" class="chip" data-k="${g.k}" data-v="${esc(v)}">${g.dot ? dot(v) : ''}${esc(g.label(v))} <span class="soft num"></span></button>`).join('')}</div>${g.note && (!g.noteIf || vals.includes(g.noteIf)) ? `<p class="soft small" style="margin-top:8px">${g.note}</p>` : ''}</fieldset>`;
  const extra = groups.filter(x => x.g.more);
  d.innerHTML = `<div class="fhead"><h2>Filters</h2><button type="button" class="bare" id="f-clear">Clear all</button></div>
    <div class="fbody">${groups.filter(x => !x.g.more).map(part).join('')}
    <fieldset><legend>Price in ${mine.currency === 'eur' ? 'euros' : 'dollars'}</legend><div class="opts"><input id="f-min" inputmode="decimal" placeholder="From" aria-label="Lowest price" value="${esc(f.min)}"><input id="f-max" inputmode="decimal" placeholder="Up to" aria-label="Highest price" value="${esc(f.max)}"></div></fieldset>
    ${extra.length ? `<details ${extra.some(x => f.on[x.g.k]?.length) ? 'open' : ''}><summary>More filters</summary>${extra.map(part).join('')}</details>` : ''}</div>
    <div class="ffoot"><button type="button" class="main" id="f-go"></button></div>`;
  const draw = () => {
    for (const { g } of groups) {
      const n = {}; for (const c of base) if (passes(c, f, list, g.k)) for (const v of g.val(c, list)) n[v] = (n[v] || 0) + 1;
      $$(`[data-k="${g.k}"]`, d).forEach(b => { const v = b.dataset.v, on = !!f.on[g.k]?.includes(v); b.setAttribute('aria-pressed', on); b.classList.toggle('none', !n[v] && !on); $('.num', b).textContent = n[v] || 0; });
    }
    const n = applyFilter(base, f, list).length;
    $('#f-go').textContent = n ? `Show ${n.toLocaleString('en')} ${n === 1 ? 'card' : 'cards'}` : 'No cards match'; $('#f-clear').disabled = !filterCount(f);
  };
  d.onclick = e => {
    if (e.target === d || e.target.id === 'f-go') return d.close();
    if (e.target.id === 'f-clear') { clearFilter(f); $('#f-min').value = $('#f-max').value = ''; return draw(); }
    const b = e.target.closest('[data-k]'); if (b) { flip(f, b.dataset.k, b.dataset.v); draw(); }
  };
  d.oninput = () => { f.min = $('#f-min').value.trim(); f.max = $('#f-max').value.trim(); draw(); };
  d.onclose = changed;
  draw(); d.showModal(); $('.fbody', d).scrollTop = 0;
}
