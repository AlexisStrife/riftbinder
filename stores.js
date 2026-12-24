/* Stores: reads a shop's Riftbound catalogue through the relay and shows which cards are missing here.
   Shop data is never trusted: it is escaped on screen, and only https links are used. */
const shopKey = 'shop:';
const hashOf = s => { let h = 5381; for (const c of s) h = (h * 33 ^ c.charCodeAt(0)) >>> 0; return h.toString(36); };
const shops = () => Object.entries(mine.shops || {}).filter(([, s]) => !s.gone).map(([url, s]) => ({ url, name: s.name, id: hashOf(url) })).sort((a, b) => a.name.localeCompare(b.name));
const keepShop = (url, s) => { (mine.shops ||= {})[url] = { ...s, m: stamp(mine.shops[url]?.m) }; return save(); };
function cleanShop(text) {
  text = text.trim(); if (!/^[a-z]+:\/\//i.test(text)) text = 'https://' + text;
  let u; try { u = new URL(text); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return null;
  return 'https://' + u.hostname + u.pathname.replace(/\/page\/\d+\/?$/, '/');
}

/* ---------- reading ---------- */
async function askRelay(q) {
  let r; try { r = await fetch(RELAY + '/?' + new URLSearchParams(q), { credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch { throw new Error(navigator.onLine ? 'The store reader did not answer. Try again in a minute.' : 'You are offline.'); }
  const d = await r.json().catch(() => ({})); if (!r.ok || !Array.isArray(d.items)) throw new Error(d.error || 'The store could not be read.'); return d;
}
async function readShop(url, tell = () => {}) {
  const first = await askRelay({ url }), items = [...first.items]; let pages = Math.min(first.pages || 1, 60), next = 2, done = 1;
  const page = async n => { for (let k = 0; ; k++) try { return await askRelay({ url, kind: first.kind, cat: first.cat, page: n }); } catch (e) { if (k === 2) throw e; await new Promise(r => setTimeout(r, 800 * (k + 1))); } };
  tell(done, pages);
  if (first.kind === 'shopify') while (next <= pages) { const d = await page(next++); items.push(...d.items); pages = Math.min(d.pages, 60); tell(next - 1, pages); }
  else await Promise.all([1, 2, 3].map(async () => { while (next <= pages) { const d = await page(next++); items.push(...d.items); tell(++done, pages); } }));
  const seen = new Set(), v = { at: Date.now(), items: items.filter(x => { const k = x.u + '|' + x.t; return x.t && /^https:\/\//.test(x.u) && !seen.has(k) && seen.add(k); }) };
  await store.set(shopKey + url, v); return v;
}

/* ---------- from a product title to a card ---------- */
const plainNo = n => String(n).toLowerCase().replace('*', 's').replace(/^([a-z]*)0+(?=\d)/, '$1');
const bareName = n => fold(n.replace(/\([^)]*\)/g, ' '));
const SEALED = /\b(playmats?|sleeves?|booster|box|bundle|deck|display|lote|dice|binder|toploaders?|folios?|carpeta|protectores|mazo|sobres?)\b/i;
let shopIndex = null;
function indexCards() {
  if (shopIndex?.at === catalog.at && shopIndex.n === catalog.cards.length) return shopIndex;
  const no = new Map(), set = new Map(), put = (m, k, c) => m.has(k) ? m.get(k).push(c) : m.set(k, [c]);
  for (const c of catalog.cards) { put(no, c.set + ' ' + plainNo(c.no), c); put(set, c.set, c); }
  return shopIndex = { at: catalog.at, n: catalog.cards.length, no, set, names: catalog.sets.map(s => [s.code, fold(s.name)]).filter(([, n]) => n.length > 4).sort((a, b) => b[1].length - a[1].length) };
}
function setOf(title, ix) {
  for (const m of title.matchAll(/\(([A-Z]{2,4})(?::\s*PG)?\)|\b([A-Z]{2,4})[\s-]+(?=[A-Z]?\d{2,3}[a-z]?\b)/g)) { const k = m[1] || m[2]; if (ix.set.has(k)) return k; }
  const t = ' ' + fold(title) + ' '; return ix.names.find(([, n]) => t.includes(' ' + n + ' '))?.[0] || null;
}
// The printed number decides, but only if the name agrees; shops make typing mistakes and number promos their own way.
function cardFor(title) {
  const ix = indexCards(), set = setOf(title, ix); if (!set) return null;
  const m = title.match(/\b([A-Z]?\d{1,3}[a-z]?\*?)\s*[/-]\s*\d{2,3}\b/) || title.match(new RegExp(`\\b${set}[\\s-]+([A-Z]?\\d{2,3}[a-z]?\\*?)(?![\\w/])`)), no = m && plainNo(m[1]);
  const t = ' ' + bareName(title) + ' ', said = c => { const n = bareName(c.name); return t.includes(' ' + n + ' ') || t.replace(/ /g, '').startsWith(n.replace(/ /g, '')); };
  const at = (no && ix.no.get(set + ' ' + no)) || [], exact = at.find(said); if (exact) return { c: exact };
  if (SEALED.test(title) && !no) return null;
  const named = ix.set.get(set).filter(said), long = Math.max(0, ...named.map(c => bareName(c.name).length)), best = named.filter(c => bareName(c.name).length === long);
  if (best.length) return { c: best.find(c => PROMO_SETS.includes(set) || isBase(c)) || best[0], same: best, unsure: !PROMO_SETS.includes(set) || best.length > 1 };
  const word = t.trim().split(' ')[0]; // same number and the same first word: the name is only written differently
  return at[0] && bareName(at[0].name).split(' ')[0] === word ? { c: at[0], unsure: true } : null;
}
const isFoil = t => /\b(foil|holo)\b/i.test(t) && !/\bnon[- ]?foil\b/i.test(t);
function matchShop(items) {
  const offers = new Map(), rest = [];
  for (const x of items) {
    const m = cardFor(x.t); if (!m) { rest.push(x); continue; }
    if (!offers.has(m.c.id)) offers.set(m.c.id, []); offers.get(m.c.id).push({ ...x, foil: isFoil(x.t), unsure: m.unsure });
  }
  for (const l of offers.values()) l.sort((a, b) => b.s - a.s || (a.p ?? 1e15) - (b.p ?? 1e15));
  return { offers, rest };
}

/* ---------- screens ---------- */
let shopNow = null; // the store on screen: its offers per card, also shown inside the card
const cash = (n, c) => n == null ? 'See price' : `${c || ''} ${n.toLocaleString(c === 'ARS' ? 'es-AR' : 'en', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`.trim();
const ago = t => { const m = Math.round((Date.now() - t) / 6e4); return m < 2 ? 'just now' : m < 60 ? m + ' minutes ago' : m < 1440 ? Math.round(m / 60) + (m < 90 ? ' hour ago' : ' hours ago') : new Date(t).toLocaleDateString('en', { month: 'short', day: 'numeric' }); };
const buy = (o, label) => `<a class="btn buy" target="_blank" rel="noopener noreferrer" href="${esc(o.u)}" title="${esc(o.t)}">${label}</a>`;
const offerTile = c => { const o = shopNow.offers.get(c.id)[0]; return `<div class="offer">${tile(c)}${buy(o, `<span class="num">${esc(cash(o.p, o.c))}</span>${o.foil ? '<small>foil</small>' : ''}`)}${o.s ? '' : '<small class="soft">Sold out</small>'}${o.unsure ? '<small class="warn">Check the number</small>' : ''}</div>`; };
const cardOffers = c => { const l = shopNow && location.hash.startsWith('#shop-') && shopNow.offers.get(c.id); return l ? `<div class="own"><h3>At ${esc(shopNow.name)}</h3><div class="links">${l.map(o => buy(o, `${o.foil ? 'Foil' : 'Normal'} <span class="num">${esc(cash(o.p, o.c))}</span>${o.s ? '' : ' · sold out'}`)).join('')}</div></div>` : ''; };
SORTS.cheap = (a, b) => shopPrice(a, 1e15) - shopPrice(b, 1e15); SORTS.dear = (a, b) => shopPrice(b, -1) - shopPrice(a, -1);
const shopPrice = (c, none) => shopNow?.offers.get(c.id)?.[0].p ?? none;

function shopsScreen() {
  view.innerHTML = `<div class="head"><h1>Stores</h1></div><form class="row" id="sform" novalidate><label for="surl"><h3>Find cards you are missing</h3></label><p class="soft small">Paste a store's Riftbound page, or its home page.</p>
    <div class="find">${backButton('#lists')}<input id="surl" type="url" inputmode="url" placeholder="https://…" autocomplete="off" autocapitalize="off" spellcheck="false"></div><button class="main" id="sgo">Search this store</button><p class="soft small" id="smsg" role="status"></p></form>
    <div class="rows" id="slist"></div>`;
  const list = async () => {
    const l = shops(); $('#slist').innerHTML = l.map(s => `<div class="row shop"><a href="#shop-${s.id}"><h2>${esc(s.name)}</h2><span class="soft small" data-when="${s.id}">${esc(new URL(s.url).hostname)}</span></a><button data-drop="${esc(s.url)}" aria-label="Remove ${esc(s.name)}">✕</button></div>`).join('');
    $$('[data-drop]').forEach(b => b.onclick = async () => { const u = b.dataset.drop, old = mine.shops[u]; const p = keepShop(u, { name: old.name, gone: true }); list(); toast(`${old.name} removed`, 'Undo', async () => { const q = keepShop(u, { name: old.name }); if ($('#slist')) list(); await guard(q); }); await guard(p); });
    for (const s of l) { const v = await store.get(shopKey + s.url).catch(() => null), e = $(`[data-when="${s.id}"]`); if (v && e) { const { offers } = matchShop(v.items), n = catalog.cards.filter(c => offers.get(c.id)?.[0].s && !owned(c.id)).length; e.textContent = `${n} ${n === 1 ? 'card' : 'cards'} you are missing in stock · read ${ago(v.at)}`; } }
  };
  list();
  $('#sform').onsubmit = async e => {
    e.preventDefault(); const url = cleanShop($('#surl').value), msg = $('#smsg'), go = $('#sgo'); if (!url) { msg.textContent = 'Paste the address of the store, for example https://store.com/riftbound'; return; }
    go.disabled = true; msg.textContent = 'Reading the store…';
    try {
      const v = await readShop(url, (a, b) => { msg.textContent = `Reading page ${a} of ${b}…`; }); if (!v.items.length) throw new Error('No Riftbound products were found there.');
      const known = mine.shops?.[url]; await guard(keepShop(url, { name: known?.name || shopName(url) })); if (msg.isConnected) location.hash = 'shop-' + hashOf(url);
    } catch (x) { msg.textContent = x.message; } finally { go.disabled = false; }
  };
}
const shopName = url => { const h = new URL(url).hostname.replace(/^www\./, '').split('.')[0].replace(/[-_]+/g, ' '); return h[0].toUpperCase() + h.slice(1); };
const shopFilters = {};
async function shopScreen(id) {
  const s = shops().find(x => x.id === id); if (!s) return location.replace('#shops');
  let gone = false; const back = goal; leave = () => { gone = true; };
  let v = await store.get(shopKey + s.url).catch(() => null); if (gone) return;
  const f = shopFilters[id] ||= Object.assign(newFilter(), { on: { copies: ['missing'] }, all: false });
  const draw = () => {
    const { offers, rest } = matchShop(v.items); shopNow = { name: s.name, offers }; const cards = catalog.cards.filter(c => offers.has(c.id));
    view.innerHTML = `<div class="head"><h1>${esc(s.name)}</h1><span class="soft num" id="n"></span></div>
    <p class="soft small" id="read" role="status">Read ${ago(v.at)}. Store prices can change.</p>
    <div class="bar"><div class="find">${backButton('#shops')}<input type="search" id="q" placeholder="Search in this store" aria-label="Search this store" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search" value="${esc(f.q)}"></div>
    <div class="chips">${filterButton}${sortBox(f, ['set', 'cheap', 'dear', 'name'])}<button id="sold" aria-pressed="${f.all}">${f.all ? 'Hide' : 'Show'} sold out</button><button id="again">Read again</button><button id="sname">Rename</button></div><div class="chips" id="on"></div></div>
    <div class="grid offers" id="grid"></div>${rest.length ? `<details class="rest"><summary>${rest.length} products not matched to a card</summary><p class="soft small">Boxes, sleeves and playmats, and titles the app could not read.</p><ul>${rest.map(x => `<li><a target="_blank" rel="noopener noreferrer" href="${esc(x.u)}">${esc(x.t)}</a>${x.s ? '' : ' <span class="soft small">sold out</span>'}</li>`).join('')}</ul></details>` : ''}`;
    browse(f, null, () => cards.filter(c => f.all || offers.get(c.id)[0].s), '<p>Nothing in stock here.</p>', offerTile);
    const stop = leave; leave = () => { gone = true; stop(); };
    $('#sold').onclick = () => { f.all = !f.all; leave(); gone = false; draw(); };
    $('#again').onclick = fresh;
    $('#sname').onclick = async () => { const r = await ask({ title: 'Rename store', field: { label: 'Name', value: s.name } }); if (r?.text) { s.name = r.text; await guard(keepShop(s.url, { name: r.text })); if (!gone) { leave(); gone = false; draw(); } } };
  };
  const fresh = async () => {
    const say = t => { if (!gone && $('#read')) $('#read').textContent = t; }, b = $('#again'); if (b) b.disabled = true; say('Reading the store…');
    try { const n = await readShop(s.url, (a, b) => say(`Reading page ${a} of ${b}…`)); if (gone) return; v = n; const y = scrollY; leave(); gone = false; goal = y; draw(); goal = 0; scrollTo(0, y); }
    catch (x) { say(x.message); if (b) b.disabled = false; }
  };
  if (v) { goal = back; draw(); goal = 0; scrollTo(0, back); return; }
  view.innerHTML = `<div class="head"><h1>${esc(s.name)}</h1></div>${backButton('#shops')}<p class="soft" id="read" role="status" style="margin-top:14px"></p>`; fresh();
}
