/* Stores: reads a shop's Riftbound catalogue through the relay and shows which cards are missing here.
   Shop data is never trusted: it is escaped on screen, and only https links are used. */
/* Stores that sell singles but do not allow automatic reading. The app never reads them: each card only gets a
   link that opens the store's own search in the browser. */
const BY_HAND = [
  { name: 'TCG Fans', host: 'tcg.fans', home: 'https://tcg.fans/riftbound', find: 'https://tcg.fans/riftbound/search?query=', about: 'Marketplace: many sellers for each card, in pesos.' },
  { name: 'Phoenix Reborn', host: 'phoenixreborn.com.ar', home: 'https://phoenixreborn.com.ar/categoria-producto/riftbound/singles-riftbound/', find: 'https://phoenixreborn.com.ar/?post_type=product&s=', about: 'Large singles catalog. Stores in Buenos Aires and La Plata.' },
  { name: 'El Perchero', host: 'elpercherotcg.com', home: 'https://www.elpercherotcg.com/riftbound', find: 'https://www.elpercherotcg.com/catalog?q=', about: 'Online from Villa del Parque. Also brings cards from abroad.' }
];
const byHand = url => BY_HAND.find(s => new URL(url).hostname.replace(/^www\./, '') === s.host);
const lookups = c => `<div class="elsewhere"><h3>Search in Argentina</h3><div class="links">${BY_HAND.map(s => `<a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(s.find + encodeURIComponent(c.name.replace(/\([^)]*\)/g, ' ').replace(/[,/]+/g, ' ').replace(/\s+/g, ' ').trim()))}">${esc(s.name)}</a>`).join('')}</div></div>`;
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
// Why a store could not be read. Each says whether the problem is the address, the store or the app.
const REASONS = {
  unreachable: 'Nothing answered at that address. Check that it is spelled correctly, or that the store is online.',
  notfound: 'The store answered, but that page does not exist. Try its Riftbound page or its home page.',
  refused: 'The store is there, but it blocks automatic reading. This does not tell you whether it sells singles.',
  down: 'The store is having problems right now. Try again later.',
  unsupported: 'That website works, but the app cannot read this kind of store. This does not tell you whether it sells singles.'
};
async function askRelay(q) {
  let r; try { r = await fetch(RELAY + '/?' + new URLSearchParams(q), { credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch { throw new Error(navigator.onLine ? 'The store reader did not answer. Try again in a minute.' : 'You are offline.'); }
  const d = await r.json().catch(() => ({})); if (!r.ok || !Array.isArray(d.items)) throw Object.assign(new Error(REASONS[d.code] || d.error || 'The store could not be read. Try again in a minute.'), { code: d.code }); return d;
}
async function readShop(url, tell = () => {}) {
  const first = await askRelay({ url }), items = [...first.items]; let pages = Math.min(first.pages || 1, 60), next = 2, done = 1;
  const page = async n => { for (let k = 0; ; k++) try { return await askRelay({ url, kind: first.kind, cat: first.cat, page: n }); } catch (e) { if (k === 2) throw e; await new Promise(r => setTimeout(r, 800 * (k + 1))); } };
  tell(done, first.kind === 'tienda' ? 0 : pages);
  const urls = new Set(items.map(x => x.u));
  if (first.kind !== 'woo') while (next <= pages) { const d = await page(next++), n = d.items.filter(x => !urls.has(x.u)); if (!n.length) break; n.forEach(x => urls.add(x.u)); items.push(...d.items); pages = Math.min(d.pages, 60); tell(next - 1, first.kind === 'tienda' ? 0 : pages); }
  else await Promise.all([1, 2, 3].map(async () => { while (next <= pages) { const d = await page(next++); items.push(...d.items); tell(++done, pages); } }));
  const seen = new Set(), v = { at: Date.now(), items: items.filter(x => { const k = x.u + '|' + x.t; return x.t && /^https:\/\//.test(x.u) && !seen.has(k) && seen.add(k); }) };
  await store.set(shopKey + url, v); return v;
}

/* ---------- from a product title to a card ---------- */
const plainNo = n => String(n).toLowerCase().replace('*', 's').replace(/^([a-z]*)0+(?=\d)/, '$1');
const bareName = n => fold(n.replace(/\([^)]*\)/g, ' '));
const SEALED = /\b(playmats?|sleeves?|booster|box|bundle|deck|display|lote|dice|binder|toploaders?|folios?|carpetas?|protectores|mazos?|sobres?|packs?|cases?|cajas?|kits?|bulk|combos?|pre-?\s?rift|prerelease|preventa|tapetes?|vaults?)\b/i;
const FOREIGN = /\b(french|chinese|japanese|korean|german|italian|spanish|portuguese|franc[eé]s|chin[oa]|japon[eé]s|coreano|alem[aá]n|italiano)\b/i; // only English copies are tracked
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
  const m = title.match(/\b([A-Z]?\d{1,3}[a-z]?\*?)(?:-STAR)?\s*[/-]\s*\d{2,3}\b/) || title.match(/\b(R\d{2}[a-z]?)\b/) || title.match(new RegExp(`\\b${set}[\\s-]+([A-Z]?\\d{2,3}[a-z]?\\*?)(?![\\w/])`)), no = m && plainNo(m[1]);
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
    const m = FOREIGN.test(x.t) ? null : cardFor(x.t); if (!m) { rest.push(x); continue; }
    if (!offers.has(m.c.id)) offers.set(m.c.id, []); offers.get(m.c.id).push({ ...x, foil: isFoil(x.t), unsure: m.unsure });
  }
  for (const l of offers.values()) l.sort((a, b) => b.s - a.s || (a.p ?? 1e15) - (b.p ?? 1e15));
  return { offers, rest };
}

/* ---------- carts: what the user plans to buy, one per store ---------- */
/* An entry is one product. At zero it stays as a marker, so removing it also reaches other devices. */
const cartKey = o => o.u + (o.foil ? '|foil' : '|normal');
const inCart = (url, k) => mine.carts?.[url]?.[k]?.n || 0;
function setCart(url, changes) { // [[offer, card id, copies]]
  const cart = (mine.carts ||= {})[url] ||= {};
  for (const [o, id, n] of changes) { const k = o.k || cartKey(o); cart[k] = { id, n: Math.max(0, Math.min(99, n)), t: o.t, p: o.p, c: o.c, foil: !!o.foil, m: stamp(cart[k]?.m) }; }
  return save();
}
// Each entry with today's price and stock, if the store still lists it
function readCart(url, offers) {
  const rows = Object.entries(mine.carts?.[url] || {}).filter(([, x]) => x.n > 0).map(([k, x]) => ({ ...x, k, c0: x.p, card: catalog.byId.get(x.id), now: offers?.get(x.id)?.find(o => cartKey(o) === k) }));
  const price = r => (r.now ? r.now.p : r.p) || 0;
  return { rows, copies: rows.reduce((a, r) => a + r.n, 0), sum: rows.reduce((a, r) => a + r.n * price(r), 0), cur: rows[0]?.now?.c || rows[0]?.c || '' };
}
// The same card and finish, in stock and cheaper at another saved store
const cheaper = (o, id) => (shopNow?.others || []).flatMap(s => (s.offers.get(id) || []).filter(x => x.s && x.p && o.p && x.c === o.c && x.foil === !!o.foil && x.p < o.p).map(x => ({ ...x, at: s.name }))).sort((a, b) => a.p - b.p)[0];
async function otherStores(url) {
  const r = []; for (const s of shops()) if (s.url !== url) { const v = await store.get(shopKey + s.url).catch(() => null); if (v) r.push({ name: s.name, offers: matchShop(v.items).offers }); } return r;
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-cart]'); if (!b || !shopNow) return;
  const id = b.dataset.id, o = shopNow.offers.get(id)?.find(o => cartKey(o) === b.dataset.cart); if (!o) return;
  const on = !inCart(shopNow.url, b.dataset.cart), done = setCart(shopNow.url, [[o, id, on ? 1 : 0]]);
  drawCart(); await guard(done);
});
function drawCart() { // the buttons and the cart total on the store page
  $$('[data-cart]').forEach(b => { const n = inCart(shopNow.url, b.dataset.cart); b.setAttribute('aria-pressed', !!n); b.firstElementChild.textContent = n > 1 ? n : n ? '✓' : '+'; });
  const go = $('#cartgo'); if (go) { const c = readCart(shopNow.url, shopNow.offers); go.innerHTML = c.copies ? `Cart (${c.copies}) <span class="num">${esc(cash(c.sum, c.cur))}</span>` : 'Cart is empty'; go.classList.toggle('main', !!c.copies); }
}
const cartButton = (o, id, name) => { const k = cartKey(o), n = shopNow ? inCart(shopNow.url, k) : 0; return `<button class="incart" data-cart="${esc(k)}" data-id="${esc(id)}" aria-pressed="${!!n}" aria-label="${esc(name)} in cart"><span>${n > 1 ? n : n ? '✓' : '+'}</span></button>`; };

// What a store that could be read turned out to have
function verdict(items) {
  const { offers, rest } = matchShop(items), rift = items.filter(x => /rift\s?bound/i.test(x.t)), open = rest.filter(x => !SEALED.test(x.t)), numbered = open.filter(x => /\d{1,3}[a-z]?\s*\/\s*\d{2,3}/i.test(x.t)).length, loose = numbered || (rift.length && open.filter(x => rift.includes(x)).length * 2 > rift.length ? open.length : 0);
  if (offers.size) return null;
  if (loose) return { code: 'unclear', text: `The app read ${items.length} products. ${loose} may be single cards, but their titles do not say which card they are.`, list: rest };
  if (rift.length || (items.length && items.every(x => SEALED.test(x.t)))) return { code: 'sealed', text: `The app can read this store, but it has no single cards: its ${rift.length || items.length} Riftbound products are things like packs, decks, sleeves and playmats.`, list: rift.length ? rift : items };
  return { code: 'none', text: 'The app can read this store, but found no Riftbound products there. If it does sell them, paste the link of its Riftbound page.', list: [] };
}
const productList = l => `<ul>${l.map(x => `<li><a target="_blank" rel="noopener noreferrer" href="${esc(x.u)}">${esc(x.t)}</a> <span class="soft small">${esc(cash(x.p, x.c))}${x.s ? '' : ', sold out'}</span></li>`).join('')}</ul>`;
const paging = (a, b) => b ? `Reading page ${a} of ${b}…` : `Reading page ${a}…`;

/* ---------- screens ---------- */
let shopNow = null; // the store on screen: its offers per card, also shown inside the card
const cash = (n, c) => n == null ? 'See price' : `${c || ''} ${n.toLocaleString(c === 'ARS' ? 'es-AR' : 'en', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`.trim();
const ago = t => { const m = Math.round((Date.now() - t) / 6e4); return m < 2 ? 'just now' : m < 60 ? m + ' minutes ago' : m < 1440 ? Math.round(m / 60) + (m < 90 ? ' hour ago' : ' hours ago') : new Date(t).toLocaleDateString('en', { month: 'short', day: 'numeric' }); };
const buy = (o, label) => `<a class="btn buy" target="_blank" rel="noopener noreferrer" href="${esc(o.u)}" title="${esc(o.t)}">${label}</a>`;
const offerTile = c => { const o = shopNow.offers.get(c.id)[0]; return `<div class="offer">${tile(c)}${buy(o, `<span class="num">${esc(cash(o.p, o.c))}</span>${o.foil ? '<small>foil</small>' : ''}`)}${o.s ? '' : '<small class="soft">Sold out</small>'}${o.unsure ? '<small class="warn">Check the number</small>' : ''}${lessNote(cheaper(o, c.id))}${cartButton(o, c.id, c.name)}</div>`; };
const lessNote = x => x ? `<small class="less">${esc(cash(x.p, x.c))} at ${esc(x.at)}</small>` : '';
const cardOffers = c => { const l = shopNow && location.hash.startsWith('#shop-') && shopNow.offers.get(c.id); return l ? `<div class="own"><h3>At ${esc(shopNow.name)}</h3>${l.map(o => `<div class="pick">${buy(o, `${o.foil ? 'Foil' : 'Normal'} <span class="num">${esc(cash(o.p, o.c))}</span>${o.s ? '' : ' · sold out'}`)}${cartButton(o, c.id, c.name)}${lessNote(cheaper(o, c.id))}</div>`).join('')}</div>` : ''; };
SORTS.cheap = (a, b) => shopPrice(a, 1e15) - shopPrice(b, 1e15); SORTS.dear = (a, b) => shopPrice(b, -1) - shopPrice(a, -1);
const shopPrice = (c, none) => shopNow?.offers.get(c.id)?.[0].p ?? none;

function shopsScreen() {
  view.innerHTML = `<div class="head"><h1>Stores</h1></div><form class="row" id="sform" novalidate><label for="surl"><h3>Find cards you are missing</h3></label><p class="soft small">Paste a store's Riftbound page, or its home page.</p>
    <div class="find">${backButton('#lists')}<input id="surl" type="url" inputmode="url" placeholder="https://…" autocomplete="off" autocapitalize="off" spellcheck="false"></div><button class="main" id="sgo">Search this store</button><p class="soft small" id="smsg" role="status"></p><div class="rest" id="sfound" hidden></div></form>
    <div class="rows" id="slist"></div>
    <h2 class="byhand">Stores to check yourself</h2><p class="soft small">They sell singles but do not allow apps to read them. Open any card to search for it there with one tap.</p>
    <div class="rows">${BY_HAND.map(s => `<a class="row" target="_blank" rel="noopener noreferrer" href="${esc(s.home)}"><h2>${esc(s.name)}</h2><span class="soft small">${esc(s.about)}</span></a>`).join('')}</div>`;
  const list = async () => {
    const l = shops(); $('#slist').innerHTML = l.map(s => `<div class="row shop"><a href="#shop-${s.id}"><h2>${esc(s.name)}</h2><span class="soft small" data-when="${s.id}">${esc(new URL(s.url).hostname)}</span><span class="small" data-carted="${s.id}"></span></a><button data-drop="${esc(s.url)}" aria-label="Remove ${esc(s.name)}">✕</button></div>`).join('');
    $$('[data-drop]').forEach(b => b.onclick = async () => { const u = b.dataset.drop, old = mine.shops[u]; const p = keepShop(u, { name: old.name, gone: true }); list(); toast(`${old.name} removed`, 'Undo', async () => { const q = keepShop(u, { name: old.name }); if ($('#slist')) list(); await guard(q); }); await guard(p); });
    for (const s of l) { const cart = readCart(s.url), ce = $(`[data-carted="${s.id}"]`); if (cart.copies && ce) ce.textContent = `Cart: ${cart.copies} ${cart.copies === 1 ? 'card' : 'cards'}, ${cash(cart.sum, cart.cur)}`; const v = await store.get(shopKey + s.url).catch(() => null), e = $(`[data-when="${s.id}"]`); if (v && e) { const { offers } = matchShop(v.items); if (!offers.size) { e.textContent = `No single cards last time · read ${ago(v.at)}`; continue; } const n = catalog.cards.filter(c => offers.get(c.id)?.[0].s && !owned(c.id)).length; e.textContent = `${n} ${n === 1 ? 'card' : 'cards'} you are missing in stock · read ${ago(v.at)}`; } }
  };
  list();
  $('#sform').onsubmit = async e => {
    e.preventDefault(); const url = cleanShop($('#surl').value), msg = $('#smsg'), go = $('#sgo'); if (!url) { msg.textContent = 'Paste the address of the store, for example https://store.com/riftbound'; return; }
    const found = $('#sfound'); found.hidden = true; msg.className = 'soft small'; go.disabled = true; msg.textContent = 'Reading the store…';
    try {
      const v = await readShop(url, (a, b) => { msg.textContent = paging(a, b); }), known = mine.shops?.[url], no = verdict(v.items);
      const add = async () => { await guard(keepShop(url, { name: known?.name || shopName(url) })); };
      if (no) {
        msg.className = 'found-no'; msg.textContent = no.text;
        found.hidden = false; found.innerHTML = `${known && !known.gone ? '' : '<button type="button" id="keepit">Save it anyway, to check again later</button>'}${no.list.length ? `<details><summary>See the ${no.list.length} products</summary>${productList(no.list)}</details>` : ''}`;
        if ($('#keepit')) $('#keepit').onclick = async e => { e.target.remove(); await add(); if ($('#slist')) list(); toast('Store saved'); };
        return;
      }
      await add(); if (msg.isConnected) location.hash = 'shop-' + hashOf(url);
    } catch (x) { const s = byHand(url); msg.className = 'found-no'; msg.textContent = s ? `${s.name} sells singles but does not allow automatic reading. Every card in the app has a button that searches it there.` : x.message; } finally { go.disabled = false; }
  };
}
const shopName = url => { const h = new URL(url).hostname.replace(/^www\./, '').split('.')[0].replace(/[-_]+/g, ' '); return h[0].toUpperCase() + h.slice(1); };
const shopFilters = {};
async function shopScreen(id) {
  const s = shops().find(x => x.id === id); if (!s) return location.replace('#shops');
  let gone = false; const back = goal; leave = () => { gone = true; };
  let v = await store.get(shopKey + s.url).catch(() => null); const others = await otherStores(s.url); if (gone) return;
  const f = shopFilters[id] ||= Object.assign(newFilter(), { on: { copies: ['missing'] }, all: false });
  const draw = () => {
    const { offers, rest } = matchShop(v.items); shopNow = { name: s.name, url: s.url, offers, others }; const cards = catalog.cards.filter(c => offers.has(c.id));
    view.innerHTML = `<div class="head"><h1>${esc(s.name)}</h1><span class="soft num" id="n"></span></div>
    <p class="soft small" id="read" role="status">Read ${ago(v.at)}. Store prices can change.</p>
    <div class="bar"><div class="find">${backButton('#shops')}<input type="search" id="q" placeholder="Search in this store" aria-label="Search this store" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search" value="${esc(f.q)}"></div>
    <div class="chips">${filterButton}${sortBox(f, ['set', 'cheap', 'dear', 'name'])}<button id="sold" aria-pressed="${f.all}">${f.all ? 'Hide' : 'Show'} sold out</button><button id="again">Read again</button><button id="sname">Rename</button></div><div class="chips" id="on"></div>
    <div class="sum"><span id="sum" role="status"></span><a class="btn" id="cartgo" href="#cart-${id}"></a></div></div>
    <div class="grid offers" id="grid"></div>${rest.length ? `<details class="rest"><summary>${rest.length} products not matched to a card</summary><p class="soft small">Boxes, sleeves and playmats, and titles the app could not read.</p>${productList(rest)}</details>` : ''}`;
    browse(f, null, () => cards.filter(c => f.all || offers.get(c.id)[0].s), offers.size ? '<p>All its single cards are sold out right now.</p>' : `<p>${esc(verdict(v.items).text)}</p>`, offerTile, r => {
      const l = r.map(c => [offers.get(c.id)[0], c.id]), free = l.filter(([o]) => o.s && !inCart(s.url, cartKey(o))), sum = l.reduce((a, [o]) => a + (o.p || 0), 0);
      $('#sum').innerHTML = l.length ? `<b class="num">${esc(cash(sum, l[0][0].c))}</b> <span class="soft small">for 1 of each (${l.length})</span>${free.length ? ' <button class="bare" id="addall">Add all</button>' : ''}` : '';
      if ($('#addall')) $('#addall').onclick = async () => {
        const done = setCart(s.url, free.map(([o, i]) => [o, i, 1])); drawCart(); $('#addall').remove();
        toast(`${free.length} added to the cart`, 'Undo', () => { const p = setCart(s.url, free.map(([o, i]) => [o, i, 0])); if (!gone) { drawCart(); $('#q').oninput({ target: $('#q') }); } guard(p); }); await guard(done);
      };
      drawCart();
    });
    const stop = leave; leave = () => { gone = true; stop(); };
    $('#sold').onclick = () => { f.all = !f.all; leave(); gone = false; draw(); };
    $('#again').onclick = fresh;
    $('#sname').onclick = async () => { const r = await ask({ title: 'Rename store', field: { label: 'Name', value: s.name } }); if (r?.text) { s.name = r.text; await guard(keepShop(s.url, { name: r.text })); if (!gone) { leave(); gone = false; draw(); } } };
  };
  const fresh = async () => {
    const say = t => { if (!gone && $('#read')) $('#read').textContent = t; }, b = $('#again'); if (b) b.disabled = true; say('Reading the store…');
    try { const n = await readShop(s.url, (a, b) => say(paging(a, b))); if (gone) return; v = n; const y = scrollY; leave(); gone = false; goal = y; draw(); goal = 0; scrollTo(0, y); }
    catch (x) { say(x.message); if (b) b.disabled = false; }
  };
  if (v) { goal = back; draw(); goal = 0; scrollTo(0, back); return; }
  view.innerHTML = `<div class="head"><h1>${esc(s.name)}</h1></div>${backButton('#shops')}<p class="soft" id="read" role="status" style="margin-top:14px"></p>`; fresh();
}

async function cartScreen(id) {
  const s = shops().find(x => x.id === id); if (!s) return location.replace('#shops');
  let gone = false; const back = goal; leave = () => { gone = true; };
  const v = await store.get(shopKey + s.url).catch(() => null), others = await otherStores(s.url); if (gone) return;
  const offers = v ? matchShop(v.items).offers : new Map(); shopNow = { name: s.name, url: s.url, offers, others };
  const draw = () => {
    const c = readCart(s.url, offers), out = c.rows.filter(r => !r.now?.s).length; c.rows.sort((a, b) => (a.card?.set || '').localeCompare(b.card?.set || '') || (a.card?.num || 0) - (b.card?.num || 0) || a.foil - b.foil);
    view.innerHTML = `<div class="head"><h1>Cart</h1><span class="soft">${esc(s.name)}</span></div>
    <div class="bar"><div class="find">${backButton('#shop-' + id)}<span class="carttotal"><b class="num">${esc(cash(c.sum, c.cur))}</b><small class="soft">${c.copies} ${c.copies === 1 ? 'card' : 'cards'}</small></span>${c.copies ? '<button id="empty" class="danger">Empty</button>' : ''}</div></div>
    ${v ? `<p class="soft small">Prices read ${ago(v.at)}. This is your own list: nothing is reserved or sent to the store.${out ? ` ${out} ${out === 1 ? 'is' : 'are'} not in stock now.` : ''}</p>` : ''}
    <div class="cart">${c.rows.map(r => { const p = r.now ? r.now.p : r.p, less = r.now && cheaper(r.now, r.id), name = r.card?.name || r.t; return `<div class="row item">${r.card ? `<button class="tile" data-card="${esc(r.id)}" aria-label="Open ${esc(name)}">${pic(r.card)}</button>` : '<span></span>'}
      <div><h3>${esc(name)}</h3><p class="soft small">${r.card ? esc(r.card.set + ' ' + r.card.no) : ''}${r.foil ? ' · Foil' : ''}${r.card && owned(r.id) ? ' · you own ' + owned(r.id) : ''}</p>
      <p>${buy({ u: r.now?.u || r.k.replace(/\|\w+$/, ''), t: r.t }, `<span class="num">${esc(cash(p, r.now?.c || r.c))}</span>`)}</p>
      ${!r.now ? '<small class="warn">No longer listed</small>' : !r.now.s ? '<small class="warn">Sold out</small>' : ''}${r.now?.p && r.p && r.now.p !== r.p ? `<small class="soft">Was ${esc(cash(r.p, r.c))} when added</small>` : ''}${lessNote(less)}</div>
      <div class="num step"><button data-n="${esc(r.k)}" data-by="-1" aria-label="One less ${esc(name)}">−</button><span>${r.n}</span><button data-n="${esc(r.k)}" data-by="1" aria-label="One more ${esc(name)}">+</button></div></div>`; }).join('')}</div>
    ${c.rows.length ? '' : '<div class="empty"><p>Your cart for this store is empty. Tap + on a card to add it.</p></div>'}`;
    $$('[data-n]').forEach(b => b.onclick = async () => { const r = c.rows.find(r => r.k === b.dataset.n), y = scrollY, n = r.n + +b.dataset.by, done = setCart(s.url, [[r, r.id, n]]); draw(); scrollTo(0, y); if (!n) toast('Removed', 'Undo', () => { const p = setCart(s.url, [[r, r.id, 1]]); if (!gone) draw(); guard(p); }); await guard(done); });
    if ($('#empty')) $('#empty').onclick = async () => { const old = c.rows.map(r => [r, r.id, r.n]), done = setCart(s.url, c.rows.map(r => [r, r.id, 0])); draw(); toast('Cart emptied', 'Undo', () => { const p = setCart(s.url, old); if (!gone) draw(); guard(p); }); await guard(done); };
  };
  draw(); scrollTo(0, back);
}
