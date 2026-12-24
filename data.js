/* Card data, prices, storage and the user's collections. No page code here. */
const API = 'https://api.rifthunt.com', IMG = 'https://images.rifthunt.com/cards';
const DAY = 864e5;

/* ---------- storage (IndexedDB, one key-value store) ---------- */
const store = (() => {
  const open = new Promise((ok, no) => {
    const r = indexedDB.open('riftbinder', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  const run = (mode, f) => open.then(db => new Promise((ok, no) => {
    const t = db.transaction('kv', mode), q = f(t.objectStore('kv'));
    t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error);
  }));
  // read, change and write in one step, so two open tabs cannot overwrite each other
  const update = (k, f) => open.then(db => new Promise((ok, no) => {
    const t = db.transaction('kv', 'readwrite'), s = t.objectStore('kv'), q = s.get(k); let v;
    q.onsuccess = () => { try { v = f(q.result); s.put(v, k); } catch (e) { t.abort(); no(e); } };
    t.oncomplete = () => ok(v); t.onerror = t.onabort = () => no(t.error);
  }));
  return { get: k => run('readonly', s => s.get(k)), set: (k, v) => run('readwrite', s => s.put(v, k)), update };
})();

/* ---------- catalogue ---------- */
const slug = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const fold = s => slug(s).replace(/-/g, ' ');
const catalog = { cards: [], byId: new Map(), sets: [], at: 0 };

function shapeCards(raw, prices) {
  const tcg = new Map(prices.prices.map(p => [p.printing_id, p]));
  const cm = new Map(((prices.cardmarket || {}).prices || []).map(p => [p.printing_id, p]));
  return raw.cards.map(c => {
    const t = tcg.get(c.printing_id), e = cm.get(c.printing_id);
    const collector = (t || e || {}).collector || c.riftboundId.split('-')[1].replace('*', 's');
    const p = {};
    for (const f of ['normal', 'foil']) {
      const a = t?.finishes?.[f] || {}, b = e?.finishes?.[f] || {};
      p[f] = { usd: a.market ?? a.mid ?? a.low ?? null, usdLow: a.low ?? null, eur: b.trend ?? b.low ?? null, eurLow: b.low ?? null };
    }
    let finishes = (c.finishes || []).filter(f => f === 'normal' || f === 'foil');
    if (!finishes.length) finishes = ['normal', 'foil'];
    return {
      id: c.printing_id, oracle: c.oracle_id, rid: c.riftboundId, name: c.name, set: c.set, setName: c.setName, no: collector, num: c.num || 0,
      type: c.type, sup: c.supertype, rarity: c.rarity, domains: c.domains || [], energy: c.energy, might: c.might, power: c.power,
      text: c.text || '', flavour: c.flavour || '', tags: c.tags || [], artist: c.artist, variant: c.variant && c.variant !== 'base' ? c.variant : '',
      land: c.orientation === 'landscape', finishes, tcgId: c.tcgId, cmUrl: c.cardmarketUrl, v: c.imgHash || '', slug: slug(c.name), p,
      hay: ' ' + [fold(c.name), c.set.toLowerCase(), collector, collector.replace(/^0+/, ''), c.type, c.supertype, ...(c.domains || []), ...(c.tags || []).map(fold)].join(' ').toLowerCase()
    };
  });
}
const picUrl = (c, size) => `${IMG}/${size}/front/${c.set.toLowerCase()}/${c.no}/${c.slug}.webp${c.v ? '?v=' + c.v : ''}`;

/* Token cards that exist on paper but that the card service does not list yet. */
const EXTRA = [['OGN', '311', 'Buff'], ['SFD', 't01', 'Mech'], ['SFD', 't02', 'Sand Soldier'], ['VEN', 't01', 'Empowered'], ['VEN', 't05', 'Shadow Clone'], ['VEN', 't06', 'Tentacle']];
const extraId = (set, no) => `extra-${set}-${no}`.toLowerCase();
/* Base: the ordinary card you open in packs. Everything else is a special version of one: alternate art,
   overnumbered, signed, showcase, metal, and the promos, some of which the service does not label. */
const PROMO_SETS = ['OPP', 'PR', 'JDG', 'RFTB', 'SGN', 'GRFT', 'KDA'];
const isBase = c => !c.variant && !['Showcase', 'Promo'].includes(c.rarity) && !PROMO_SETS.includes(c.set) && !/\((metal|ultimate|champion|top \d+)\)$/i.test(c.name) && !/^r\d+[a-z]$/.test(c.no);
/* Three kinds of card. `same`: a promo that is an ordinary card again, with the same art and number and only a promo
   mark. `special`: everything else that is not base, so different art, metal, and the Champion and Top 8 prizes. */
const AWARD = /\((metal|ultimate|champion|top \d+)\)$/i;
let baseNos = null;
function tierOf(c) {
  if (isBase(c)) return 'base';
  if (c.variant || AWARD.test(c.name) || !(PROMO_SETS.includes(c.set) || c.rarity === 'Promo')) return 'special';
  const key = x => x.oracle + '|' + x.no.toLowerCase().replace(/^([a-z]*)0+(?=\d)/, '$1').replace(/^(t\d+)g$/, '$1');
  if (baseNos?.of !== catalog.cards) baseNos = { of: catalog.cards, all: new Set(catalog.cards.filter(isBase).map(key)) };
  return baseNos.all.has(key(c)) ? 'same' : 'special';
}
let printings = new Map(); // every version of the same card
const ownsAnyVersion = c => (printings.get(c.oracle) || [c]).some(x => owned(x.id));
function useCatalog(d) {
  const has = new Map(d.cards.map(c => [c.set + c.no, c])), none = { usd: null, usdLow: null, eur: null, eurLow: null };
  const add = EXTRA.filter(([s, n]) => !has.has(s + n)).map(([set, no, name]) => ({ id: extraId(set, no), oracle: extraId(set, no), rid: '', name, set, setName: d.sets.find(s => s.code === set)?.name || set, no, num: 900, type: 'Unit', sup: 'Token', rarity: 'Common', domains: [], text: '', flavour: '', tags: [], variant: '', finishes: ['normal', 'foil'], v: '', slug: slug(name), noPic: true, p: { normal: none, foil: none }, hay: ` ${fold(name)} ${set.toLowerCase()} ${no} token` }));
  d = { ...d, cards: d.cards.filter(c => !c.noPic).concat(add) };
  // once the service lists one of them, copies recorded under the stand-in move to the real card
  for (const [set, no] of EXTRA) { const real = has.get(set + no), id = extraId(set, no); if (real && !real.noPic) for (const l of mine.lists) { const q = l.cards[id]; if (count(q)) { const o = l.cards[real.id], m = stamp(Math.max(q.m || 0, o?.m || 0)); l.cards[real.id] = { normal: (o?.normal || 0) + (q.normal || 0), foil: (o?.foil || 0) + (q.foil || 0), at: q.at, m }; l.cards[id] = { normal: 0, foil: 0, at: q.at, m }; } } }
  const order = new Map(d.sets.map(s => [s.code, s.date || '']));
  d.cards.sort((a, b) => (order.get(b.set) || '').localeCompare(order.get(a.set) || '') || a.set.localeCompare(b.set) || a.num - b.num || a.no.localeCompare(b.no));
  printings = new Map(); for (const c of d.cards) { if (!printings.has(c.oracle)) printings.set(c.oracle, []); printings.get(c.oracle).push(c); }
  Object.assign(catalog, d, { byId: new Map(d.cards.map(c => [c.id, c])) });
}
async function getJSON(path) {
  const r = await fetch(API + path);
  if (!r.ok) throw new Error('The card service answered ' + r.status);
  return r.json();
}
async function refreshCatalog() {
  const [cards, prices, sets] = await Promise.all([getJSON('/bulk/cards'), getJSON('/bulk/prices'), getJSON('/sets')]);
  if (!cards.cards?.length || !prices.prices) throw new Error('The card service sent no cards');
  const d = {
    cards: shapeCards(cards, prices), at: Date.now(),
    sets: (sets.data || []).map(s => ({ code: s.code.toUpperCase(), name: s.name, date: (s.release_date || '').slice(0, 10) }))
  };
  await store.set('catalog', d).catch(() => {});
  useCatalog(d);
}

/* ---------- search ---------- */
function near(a, b, max) { // edit distance, stops early
  if (Math.abs(a.length - b.length) > max) return false;
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const q = [i]; let lo = i;
    for (let j = 1; j <= b.length; j++) { q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1])); lo = Math.min(lo, q[j]); }
    if (lo > max) return false; p = q;
  }
  return p[b.length] <= max;
}
function searchCards(cards, text) {
  const words = fold(text).split(' ').filter(Boolean);
  if (!words.length) return cards;
  const phrase = words.join(' ');
  let hits = cards.filter(c => words.every(w => c.hay.includes(' ' + w)));
  if (!hits.length) hits = cards.filter(c => words.every(w => c.hay.includes(w)));
  if (!hits.length) hits = cards.filter(c => { const n = fold(c.name).split(' '); return words.every(w => n.some(x => near(w, x, w.length > 4 ? 2 : w.length > 3 ? 1 : 0))); });
  const rank = c => { const n = fold(c.name); return n === phrase ? 0 : n.startsWith(phrase) ? 1 : n.includes(phrase) ? 2 : 3; };
  return hits.map(c => [rank(c), c]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
}

/* ---------- the user's collections ---------- */
/* Every list and card entry carries `m`, the time it last changed. Entries at zero and
   deleted lists (`dead`) are kept as markers, so a removal also reaches other devices. */
const blank = () => ({ v: 2, currency: mine?.currency || 'usd', last: 'main', dead: {}, lists: [{ id: 'main', name: 'My collection', kind: 'own', m: 0, cards: {} }] });
var mine; mine = blank();
const stamp = old => Math.max(Date.now(), (old || 0) + 1);
const newer = (a, b) => !b || (a.m || 0) > (b.m || 0) || ((a.m || 0) === (b.m || 0) && (a.normal || 0) * 1e4 + (a.foil || 0) > (b.normal || 0) * 1e4 + (b.foil || 0));
function mergeInto(to, from) { // returns whether `to` changed; keeps its list objects
  let diff = false;
  for (const [id, t] of Object.entries(from.dead || {})) if (!((to.dead ||= {})[id] >= t)) { to.dead[id] = t; diff = true; }
  for (const l of from.lists) {
    if (to.dead?.[l.id]) continue;
    let k = to.lists.find(x => x.id === l.id);
    if (!k) { k = { id: l.id, name: l.name, kind: l.kind, m: l.m || 0, cards: {} }; to.lists.push(k); diff = true; }
    else if ((l.m || 0) > (k.m || 0)) { k.name = l.name; k.kind = l.kind; k.m = l.m; diff = true; }
    for (const [id, q] of Object.entries(l.cards)) if (newer(q, k.cards[id])) { k.cards[id] = { ...q }; diff = true; }
  }
  if ((from.prefs?.m || 0) > (to.prefs?.m || 0)) { to.prefs = JSON.parse(JSON.stringify(from.prefs)); diff = true; }
  for (const [u, s] of Object.entries(from.shops || {})) if ((s.m || 0) > (to.shops?.[u]?.m || 0)) { (to.shops ||= {})[u] = { ...s }; diff = true; }
  for (const [u, cart] of Object.entries(from.carts || {})) for (const [k, x] of Object.entries(cart)) if ((x.m || 0) > (to.carts?.[u]?.[k]?.m || 0)) { ((to.carts ||= {})[u] ||= {})[k] = { ...x }; diff = true; }
  const n = to.lists.length; to.lists = to.lists.filter(l => !to.dead?.[l.id]);
  return diff || to.lists.length !== n;
}
const pack = s => JSON.stringify({ v: 2, dead: s.dead || {}, prefs: s.prefs, shops: s.shops, carts: s.carts, lists: s.lists.map(l => ({ id: l.id, name: l.name, kind: l.kind, m: l.m || 0, cards: Object.fromEntries(Object.entries(l.cards).map(([id, q]) => [id, [q.normal || 0, q.foil || 0, q.at || 0, q.m || 0]])) })) });
const unpack = t => { const d = JSON.parse(t); for (const l of d.lists) for (const id in l.cards) { const [normal, foil, at, m] = l.cards[id]; l.cards[id] = { normal, foil, at, m }; } return d; };
function tidy() { // older data had no change times; and there is always at least one list
  mine.v = 2; mine.dead ||= {};
  for (const l of mine.lists) { l.m ||= l.id === 'main' && l.name === 'My collection' ? 0 : 1; for (const q of Object.values(l.cards)) q.m ||= q.at || 1; }
  if (!normalLists().length) mine.lists.unshift({ id: 'l' + Date.now().toString(36), name: 'My collection', kind: 'own', m: Date.now(), cards: {} });
}
let saving = Promise.resolve();
const keep = () => { tidy(); return (saving = saving.catch(() => {}).then(async () => { let other; await store.update('mine', old => { other = old; const v = JSON.parse(JSON.stringify(mine)); if (old && old.uid === v.uid) mergeInto(v, old); return v; }); if (other && other.uid === mine.uid) mergeInto(mine, other); })); };
const save = () => { const p = keep(); cloud.changed(); return p; };
const listOf = id => mine.lists.find(l => l.id === id);
// Favorites is one fixed list, made the first time a card is marked. It holds cards, not copies.
const favs = () => listOf('fav'), isFav = id => count(favs()?.cards[id]) > 0, normalLists = () => mine.lists.filter(l => l.kind !== 'fav');
function toggleFav(c) {
  let l = favs(); if (!l) { l = { id: 'fav', name: 'Favorites', kind: 'fav', m: 1, cards: {} }; mine.lists.push(l); }
  const old = l.cards[c.id], on = !count(old), one = c.finishes.includes('normal') ? 'normal' : 'foil';
  l.cards[c.id] = { normal: 0, foil: 0, at: Date.now(), m: stamp(old?.m) }; if (on) l.cards[c.id][one] = 1;
  return save().then(() => on);
}
// How the Sets screen looks. Hidden sets are remembered by name, so a new expansion always shows up.
/* The Sets screen: Riot's own art for each set, linked from their site, and one line to tell it apart. A set that is not here shows a card. */
const SET_INFO = {
  OGN: ['6cf5ae382207a6569b542e215d49d0e4266fc617-1200x630.png', 'The first set. Starts the six domains and the first 12 Legends.'],
  OGS: ['dee0abcb5fe6c41a37d6a88ab358dbb8f93a498a-1920x1080.jpg', 'The beginner box: four ready decks with Annie, Master Yi, Lux and Garen.'],
  SFD: ['0c1193017065450e14c227e203a305fcacb9469a-1920x1080.jpg', 'Adds equipment: weapons and gear for your units.'],
  UNL: ['21aaa516665b87e5242c1d1757fcd90521c872df-1920x1080.jpg', 'Units earn XP and level up. Adds Hunt and Ambush.'],
  VEN: ['505bc8c359b0de330eebaeaf2877f2e6813c9d7e-1920x1080.jpg', 'Rivals: Zed and Shen, Vi and Jinx, Nasus and Renekton.'],
  RAD: ['0d895d9d1ec8446fd14649933ff8d7efe1972cc4-1920x1080.jpg', 'Music and the stage, with Seraphine and Evelynn.'],
  LGC: ['764e2893755989d8e984f1e330cfdf0f4c9e0b82-1920x1080.jpg', 'Built around your champion. Ashe, Garen, Lux and Tryndamere get decks.'],
  SGN: ['37a4ca9e5e53017e6884fb9fd08e0ef20c85e852-1920x1080.jpg', 'Collector box with alternate art Lillia, Ivern and Ultrasoft Poro.'],
  RFTB: ['ea03c3013a1406b753c0d644bfeb19ab40f59142-1920x1080.jpg', 'The 2025 Worlds bundle: panda Teemo and three battlefields.'],
  KDA: ['f357e0b4a5545bf27e5303f049ce7a61293f3e7f-1920x1080.png', 'K/DA collector box: four Legends and a battlefield.'],
  GRFT: ['8d56f36fd935c25db93a368c8c0314e99f5149e3-1920x1080.jpg', 'Holiday box. These are its six foil runes.'],
  OPP: ['', 'Prizes from store events and tournaments.'],
  PR: ['', 'One-off promos from launches and special products.'],
  JDG: ['', 'Promos for event judges.']
};
const setArt = code => SET_INFO[code]?.[0] ? `https://cmsassets.rgpub.io/sanity/images/dsfx7636/news_live/${SET_INFO[code][0]}?w=800&fm=webp&q=75` : '';
const SET_LINES = ['base', 'special', 'total'];
const setPrefs = () => ({ hidden: mine.prefs?.hidden || [], lines: mine.prefs?.lines || SET_LINES });
const saveSetPrefs = p => { mine.prefs = { hidden: [...p.hidden], lines: SET_LINES.filter(k => p.lines.includes(k)), m: stamp(mine.prefs?.m) }; return save(); };
const target = () => normalLists().find(l => l.id === mine.last) || normalLists()[0];
const count = q => q ? (q.normal || 0) + (q.foil || 0) : 0;
const owned = id => mine.lists.reduce((n, l) => n + (l.kind === 'own' ? count(l.cards[id]) : 0), 0);
function setQty(list, id, finish, n) {
  const old = list.cards[id], q = { ...(count(old) ? old : { at: Date.now() }), m: stamp(old?.m) };
  q[finish] = Math.max(0, Math.min(9999, n | 0));
  list.cards[id] = q;
  return save();
}
// Adds every copy in `from` to `to`, then removes `from`, so no card is counted twice. Returns an undo.
function mergeLists(from, to) {
  const moved = JSON.parse(JSON.stringify(from));
  const shift = (list, sign) => { for (const [id, q] of Object.entries(moved.cards)) if (count(q)) {
    const o = list.cards[id], n = f => Math.max(0, Math.min(9999, (o?.[f] || 0) + sign * (q[f] || 0)));
    list.cards[id] = { normal: n('normal'), foil: n('foil'), at: count(o) ? o.at : q.at, m: stamp(o?.m) };
  } };
  shift(to, 1); mine.dead[from.id] = stamp(from.m); mine.lists = mine.lists.filter(l => l.id !== from.id); mine.last = to.id;
  return { saved: save(), undo() {
    const t = Date.now(), back = { ...moved, id: 'l' + t.toString(36) + Math.random().toString(36).slice(2, 6), m: t }, dest = listOf(to.id);
    for (const q of Object.values(back.cards)) q.m = t;
    if (dest) shift(dest, -1); mine.lists.push(back); return save().then(() => back);
  } };
}
const priceOf = (c, f) => c.p[f]?.[mine.currency] ?? null;
const headline = c => { for (const f of c.finishes) { const v = priceOf(c, f); if (v != null) return v; } return null; };
const money = v => v == null ? 'No price' : new Intl.NumberFormat('en-US', { style: 'currency', currency: mine.currency.toUpperCase() }).format(v);
function worth(list) {
  let v = 0, n = 0, unpriced = 0;
  for (const [id, q] of Object.entries(list.cards)) {
    const c = catalog.byId.get(id);
    for (const f of ['normal', 'foil']) if (q[f]) { n += q[f]; const p = c && priceOf(c, f); if (p == null) unpriced += q[f]; else v += p * q[f]; }
  }
  return { v, n, unpriced };
}
function readBackup(text) {
  const d = JSON.parse(text);
  if (!d || !Array.isArray(d.lists)) throw new Error('This is not a Riftbinder backup');
  const lists = d.lists.slice(0, 500).map((l, i) => {
    const cards = {};
    for (const [id, q] of Object.entries(l.cards || {})) {
      const n = Math.max(0, q.normal | 0), f = Math.max(0, q.foil | 0);
      if (n + f) cards[id] = { normal: n, foil: f, at: +q.at || Date.now() };
    }
    return { id: /^[a-z0-9]{1,40}$/.test(l.id) ? l.id : 'l' + i, name: String(l.name || 'Collection').slice(0, 60), kind: l.id === 'fav' ? 'fav' : l.kind === 'want' ? 'want' : 'own', cards };
  });
  if (!lists.length) throw new Error('This backup holds no collections');
  return { currency: d.currency === 'eur' ? 'eur' : 'usd', lists };
}
function applyBackup(b) { // recorded as fresh changes, so signed-in devices follow
  const t = stamp(Math.max(0, ...mine.lists.flatMap(l => [l.m || 0, ...Object.values(l.cards).map(q => q.m || 0)])));
  b.lists.forEach((l, i) => { if (mine.dead[l.id]) l.id = 'r' + t.toString(36) + i; });
  const ids = new Set(b.lists.map(l => l.id));
  const heart = ids.has('fav') ? null : favs(); // a backup without favorites leaves the current ones alone
  for (const l of mine.lists) if (!ids.has(l.id) && l !== heart) mine.dead[l.id] = t;
  mine.lists = b.lists.map(l => {
    const old = listOf(l.id)?.cards || {}, cards = {};
    for (const [id, q] of Object.entries(old)) cards[id] = { normal: 0, foil: 0, at: q.at, m: t };
    for (const [id, q] of Object.entries(l.cards)) cards[id] = { ...q, m: t };
    return { ...l, m: t, cards };
  });
  if (heart) mine.lists.push(heart);
  mine.currency = b.currency; mine.last = normalLists()[0]?.id; return save();
}
const csvCell = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function toCSV() {
  const rows = [['Collection', 'Kind', 'Name', 'Set', 'Number', 'Rarity', 'Finish', 'Quantity', 'Unit price ' + mine.currency.toUpperCase()]];
  for (const l of mine.lists) for (const [id, q] of Object.entries(l.cards)) {
    const c = catalog.byId.get(id);
    for (const f of ['normal', 'foil']) if (q[f]) rows.push([l.name, l.kind === 'own' ? 'Owned' : l.kind === 'fav' ? 'Favorites' : 'Wishlist', c?.name || id, c?.set, c?.no, c?.rarity, f, q[f], c ? priceOf(c, f) ?? '' : '']);
  }
  return rows.map(r => r.map(csvCell).join(',')).join('\r\n');
}

/* ---------- scanner: runs in a worker, fingerprints kept on the device ---------- */
const scanner = (() => {
  const DIM = 1056; let w, seq = 0, building = null, ready = false, have = new Map(), done = 0;
  const wait = new Map(), subs = new Set();
  const call = (m, move = []) => new Promise((ok, no) => {
    if (!w) {
      w = new Worker('scanner.js');
      w.onmessage = e => { const p = wait.get(e.data.id); wait.delete(e.data.id); if (p) e.data.err ? p[1](new Error(e.data.err)) : p[0](e.data.out); };
      w.onerror = e => { wait.forEach(p => p[1](new Error('Scanner failed to start'))); wait.clear(); w = null; };
    }
    const id = ++seq; wait.set(id, [ok, no]); w.postMessage({ id, ...m }, move);
  });
  const tell = () => subs.forEach(f => f());
  let ids = [];
  async function index() {
    ids = catalog.cards.filter(c => have.has(c.id));
    const all = new Int8Array(ids.length * DIM);
    ids.forEach((c, i) => all.set(have.get(c.id).f, i * DIM));
    const no = new Map(), kin = ids.map(c => { if (!no.has(c.oracle)) no.set(c.oracle, no.size); return no.get(c.oracle); }); // which prints are the same card
    await call({ op: 'index', prints: all, n: ids.length, kin }, [all.buffer]);
  }
  async function build() {
    const old = await store.get('prints').catch(() => null);
    if (old) have = new Map(old);
    const todo = catalog.cards.filter(c => !c.noPic && have.get(c.id)?.v !== c.v);
    done = catalog.cards.length - todo.length; tell();
    const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
    let next = 0, failed = 0, fresh = 0;
    const one = async c => {
      const r = await fetch(picUrl(c, 'small')); if (!r.ok) throw new Error(r.status);
      const url = URL.createObjectURL(await r.blob()), im = new Image();
      try {
        await new Promise((ok, no) => { im.onload = ok; im.onerror = no; im.src = url; });
        cv.width = im.naturalWidth; cv.height = im.naturalHeight; cx.drawImage(im, 0, 0);
        const d = cx.getImageData(0, 0, cv.width, cv.height);
        have.set(c.id, { v: c.v, f: await call({ op: 'print', rgba: d.data, w: d.width, h: d.height }, [d.data.buffer]) });
      } finally { URL.revokeObjectURL(url); }
    };
    await Promise.all([...Array(6)].map(async () => {
      while (next < todo.length && failed < 40) {
        const c = todo[next++];
        try { await one(c); done++; } catch { failed++; }
        if (++fresh % 25 === 0) tell();
        if (fresh % 300 === 0) await store.set('prints', [...have]).catch(() => {});
      }
    }));
    if (todo.length) await store.set('prints', [...have]).catch(() => {});
    if (!have.size) throw new Error('Card images could not be downloaded');
    await index(); ready = true;
  }
  return {
    subs, get ready() { return ready; }, get done() { return done; }, get total() { return catalog.cards.length; },
    prepare() { return building ||= build().catch(e => { building = null; throw e; }).finally(tell); },
    reset() { building = null; ready = false; },
    // every card in a photo of many: { cards: [{ quad, score, all: [{ card, score }] }], height }
    async table(img, opt) { const r = await call({ op: 'table', rgba: img.data, w: img.width, h: img.height, opt }, [img.data.buffer]); r.cards.forEach(c => { c.all = c.all.map(x => ({ card: ids[x.i], score: x.score })); }); return r; },
    async match(img, guided) { return (await call({ op: 'match', rgba: img.data, w: img.width, h: img.height, guided }, [img.data.buffer])).map(r => ({ card: ids[r.i], score: r.score })); }
  };
})();
