/* Riftbinder store relay, for Cloudflare Workers (free plan).
   The browser may not read most shops directly, so this reads a shop's public product list and passes it on.
   What it will not do:
   - return pages as they are: only product names, prices, stock and links come back
   - send anything about the user to the shop: no cookies, no address, no login
   - answer other websites, change anything on a shop, or keep any record */
const APP = 'https://alexisstrife.github.io';
const PER = 100;

const fail = (status, error, code = 'address') => Object.assign(new Error(error), { status, code });
function shopUrl(text) {
  let u; try { u = new URL(text); } catch { throw fail(400, 'That is not a web address.'); }
  const h = u.hostname;
  if (text.length > 500 || u.protocol !== 'https:' || u.port || u.username || u.password || !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(h) || /\.(local|localhost|internal|lan|home|test|invalid|onion|arpa)$/i.test(h) || /(^|\.)workers\.dev$/i.test(h)) throw fail(400, 'That address cannot be read.');
  return u;
}
const plain = s => String(s ?? '').replace(/<[^>]*>/g, '').replace(/&#(\d+);/g, (_, n) => +n < 65536 ? String.fromCharCode(n) : '').replace(/&#x([0-9a-f]{1,4});/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&(quot|apos|nbsp|lt|gt|amp);/g, (_, n) => ({ quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>', amp: '&' })[n]).trim().slice(0, 300);

async function read(url) {
  const r = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'Riftbinder personal card tracker' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok || !/json/i.test(r.headers.get('content-type') || '')) { await r.body?.cancel(); throw Object.assign(fail(502, 'The store did not answer.'), { from: r.status }); }
  return { data: await r.json(), pages: +r.headers.get('x-wp-totalpages') || 0, total: +r.headers.get('x-wp-total') || 0 };
}
const last = u => u.pathname.replace(/\/page\/\d+\/?$/, '').split('/').filter(Boolean).at(-1) || '';

/* WooCommerce: the shop feed that every WooCommerce store has */
async function woo(u, cat, page) {
  const api = u.origin + '/wp-json/';
  if (!cat) {
    const slug = last(u), by = async q => { try { const { data } = await read(`${api}wp/v2/product_cat?${q}&per_page=50&_fields=id,name,slug,count`); return Array.isArray(data) ? data : []; } catch { return []; } };
    let found = /rift/i.test(slug) ? await by('slug=' + encodeURIComponent(decodeURIComponent(slug))) : [];
    if (!found.length) found = (await by('search=riftbound')).sort((a, b) => b.count - a.count);
    cat = found[0] ? String(found[0].id) : 'search';
  }
  const { data, pages, total } = await read(`${api}wc/store/v1/products?${cat === 'search' ? 'search=riftbound' : 'category=' + cat}&per_page=${PER}&page=${page}&orderby=id&order=asc`);
  if (!Array.isArray(data)) throw fail(502, 'The store did not answer.');
  return { kind: 'woo', cat, pages, total, items: data.map(p => {
    const m = p.prices || {}, n = parseInt(m.price, 10);
    return { t: plain(p.name), u: p.permalink, p: n > 0 ? n / 10 ** (m.currency_minor_unit ?? 2) : null, c: m.currency_code || '', s: p.is_in_stock !== false && p.is_purchasable !== false };
  }) };
}
/* Shopify: the product list that every Shopify store has */
async function shopify(u, cat, page) {
  cat ||= (u.pathname.match(/\/collections\/([a-z0-9-]+)/i) || [])[1] || 'riftbound';
  if (!/^[a-z0-9-]{1,100}$/i.test(cat)) throw fail(400, 'That address cannot be read.');
  const [{ data }, meta] = await Promise.all([read(`${u.origin}/collections/${cat}/products.json?limit=250&page=${page}`), read(u.origin + '/meta.json').catch(() => null)]);
  if (!Array.isArray(data.products)) throw fail(502, 'The store did not answer.');
  return { kind: 'shopify', cat, pages: data.products.length === 250 ? page + 1 : page, total: 0, items: data.products.flatMap(p => (p.variants || []).map(v => ({
    t: plain(p.title + (v.title && v.title !== 'Default Title' ? ' - ' + v.title : '')), u: `${u.origin}/products/${encodeURIComponent(p.handle)}`, p: parseFloat(v.price) || null, c: meta?.data?.currency || '', s: v.available !== false
  }))) };
}

/* Tiendanube: each product on a list page carries a small machine-readable description. Only that is used. */
async function page(url) {
  let r; try { r = await fetch(url, { headers: { accept: 'text/html', 'user-agent': 'Riftbinder personal card tracker' }, signal: AbortSignal.timeout(20000) }); } catch { throw fail(502, 'Nothing answered at that address.', 'unreachable'); }
  const s = r.status;
  if (!r.ok) { await r.body?.cancel(); throw s === 404 || s === 410 ? fail(502, 'That page does not exist.', 'notfound') : [401, 403, 429, 503].includes(s) ? fail(502, `The store refused (${s}).`, 'refused') : s === 530 ? fail(502, 'Nothing answered at that address.', 'unreachable') : fail(502, `The store has a problem (${s}).`, 'down'); }
  if (!/html/i.test(r.headers.get('content-type') || '')) { await r.body?.cancel(); throw fail(502, 'That is not a store page.', 'unsupported'); }
  return r.text();
}
async function tienda(u, cat, n) {
  cat ||= u.pathname === '/' ? 'search' : 'page';
  let html;
  if (cat === 'page') html = await page(`${u.origin}${u.pathname}?page=${n}`);
  else try { html = await page(`${u.origin}/search/?q=riftbound&page=${n}`); } catch (e) { if (e.code !== 'notfound') throw e; html = await page(u.origin + '/'); } // no search page: the home page tells what kind of site it is
  if (!/(mitiendanube|tiendanube|nuvemshop)\.com/i.test(html)) throw fail(502, 'This kind of store cannot be read.', 'unsupported');
  const items = [];
  for (const [, text] of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([^]*?)<\/script>/gi)) {
    let d; try { d = JSON.parse(text); } catch { continue; }
    if (d?.['@type'] !== 'Product') continue;
    const o = [d.offers].flat()[0] || {}, link = d.mainEntityOfPage?.['@id'] || o.url;
    items.push({ t: plain(d.name), u: link, p: parseFloat(o.price ?? o.lowPrice) || null, c: plain(o.priceCurrency).slice(0, 3), s: !/OutOfStock|SoldOut|Discontinued/i.test(o.availability || '') });
  }
  return { kind: 'tienda', cat, pages: items.length ? n + 1 : n, total: 0, items };
}

async function answer(q) {
  const u = shopUrl(q.get('url') || ''), page0 = +(q.get('page') || 1), kind = q.get('kind') || '', cat = q.get('cat') || '';
  if (!(Number.isInteger(page0) && page0 >= 1 && page0 <= 100)) throw fail(400, 'Wrong page.');
  if (kind === 'woo') { if (!/^(\d{1,12}|search)$/.test(cat)) throw fail(400, 'Wrong category.'); return woo(u, cat, page0); }
  if (kind === 'shopify') return shopify(u, cat, page0);
  if (kind === 'tienda') { if (!/^(search|page)$/.test(cat)) throw fail(400, 'Wrong category.'); return tienda(u, cat, page0); }
  const tries = u.pathname.includes('/collections/') ? [shopify, woo] : [woo, shopify]; let refused = 0;
  for (const f of tries) try { return await f(u, '', page0); } catch (e) { if ([401, 403, 429, 503].includes(e.from)) refused = e.from; }
  try { return await tienda(u, '', page0); }
  catch (e) { throw refused && e.code === 'unsupported' ? fail(502, `The store refused (${refused}).`, 'refused') : e; }
}

export default {
  async fetch(req) {
    const h = { 'access-control-allow-origin': APP, vary: 'origin', 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" };
    const say = (status, body) => new Response(JSON.stringify(body), { status, headers: h });
    if (req.headers.get('origin') !== APP) return say(403, { error: 'Only Riftbinder may use this.' });
    if (req.method !== 'GET') return say(405, { error: 'Only reading is allowed.' });
    try { const r = await answer(new URL(req.url).searchParams); r.items = r.items.filter(x => /^https:\/\//.test(x.u || '')); return say(200, r); }
    catch (e) { return say(e.status || 502, { error: e.status ? e.message : 'The store did not answer.', code: e.code || 'down' }); }
  }
};
