/* Import from and export to other collection apps. Cards are matched by set and number. */
const IMPORT_MAX = 5e6;
function parseCSV(text) {
  const rows = []; let row = [], v = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { v += '"'; i++; } else q = false; } else v += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(v); v = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(v); v = ''; if (row.some(x => x.trim())) rows.push(row); row = []; }
    else v += c;
  }
  row.push(v); if (row.some(x => x.trim())) rows.push(row);
  return rows;
}
const setByName = n => { const f = fold(n); return catalog.sets.filter(s => f === fold(s.name) || f.startsWith(fold(s.name) + ' ')).sort((a, b) => b.name.length - a.name.length)[0]?.code || ''; };
// Each reader returns [code, name, normal, foil, language, set name]
const READERS = [
  { name: 'Riftbound.gg', has: ['CardId', 'Normal', 'Foil'], row: g => [g('CardId'), g('Name'), g('Normal'), g('Foil'), '', g('Set')] },
  { name: 'Riftmana', has: ['Card ID', 'Normal Qty', 'Foil Qty'], row: g => [g('Card ID'), g('Card Name'), g('Normal Qty'), g('Foil Qty'), '', g('Set')] },
  { name: 'Piltover Archive', has: ['Variant Number', 'Quantity', 'Foil'], row: g => { const f = /^(true|yes|1|foil)$/i.test(g('Foil')); return [g('Variant Number'), g('Card Name'), f ? 0 : g('Quantity'), f ? g('Quantity') : 0, g('Language'), g('Set')]; } },
  { name: 'CardNexus', has: ['totalQtyOwned', 'printNumber', 'finish', 'expansion'], row: g => { const f = /foil/i.test(g('finish')); return [setByName(g('expansion')) + '-' + g('printNumber'), g('name'), f ? 0 : g('totalQtyOwned'), f ? g('totalQtyOwned') : 0, g('language'), g('expansion')]; } },
  { name: 'Riftbinder', has: ['Set', 'Number', 'Finish', 'Quantity'], row: g => { const f = /foil/i.test(g('Finish')); return [g('Set') + '-' + g('Number'), g('Name'), f ? 0 : g('Quantity'), f ? g('Quantity') : 0, '', g('Set')]; } }
];
function readExport(text) {
  text = text.replace(/^\ufeff/, '');
  const rows = parseCSV(text), head = (rows[0] || []).map(h => h.trim()), R = READERS.find(r => r.has.every(h => head.includes(h)));
  let lines, source;
  if (R) {
    source = R.name; lines = rows.slice(1).map(r => R.row(h => (r[head.indexOf(h)] || '').trim()));
  } else {
    const L = text.split(/\r?\n/).filter(l => l.trim()), D = L.map(l => l.match(/^\s*(\d+), (.+), ([^,]+), ([^,]+), ([^,]+), ([\d.]+)\s*$/));
    if (L.length && D.filter(Boolean).length > L.length * .9) {
      source = 'Riftscan detailed'; lines = D.filter(Boolean).map(m => { const f = /foil/i.test(m[5]); return [m[3], m[2], f ? 0 : m[1], f ? m[1] : 0, '', m[4]]; });
    } else if (L.length && L.filter(l => /^\s*\d+x? \S/.test(l)).length > L.length * .9) throw new Error('This list has only card names, so it cannot tell sets, foils or alternate art apart. Use a CSV export instead');
    else throw new Error('This file is not a format I know. Use a Riftbound.gg, Riftmana, Piltover Archive or CardNexus CSV');
  }
  const byNo = new Map(catalog.cards.map(c => [c.set + '-' + c.no.toUpperCase(), c]));
  const sets = new Map(), unknown = [], other = [], check = []; let total = 0;
  for (const [code, name, n, f, lang, setName] of lines) {
    let normal = Math.max(0, parseInt(n, 10) || 0), foil = Math.max(0, parseInt(f, 10) || 0); const q = normal + foil; if (!q) continue; total += q;
    if (lang && !/^en/i.test(lang)) { other.push({ code, name, q }); continue; }
    const c = byNo.get(code.toUpperCase().replace(/\*$/, 'S').replace(/^([A-Z]+)-(\d+[A-Z]?)\/\d+$/, '$1-$2'));
    if (!c) { unknown.push({ code, name, q, setName }); continue; }
    // some exports do not mark cards that only exist as foil
    if (normal && c.finishes.length === 1 && c.finishes[0] === 'foil') { foil += normal; normal = 0; }
    if (name && fold(name).split(' ')[0] !== fold(c.name).split(' ')[0]) check.push({ code, name, is: c.name });
    if (!sets.has(c.set)) sets.set(c.set, { code: c.set, name: c.setName, cards: new Map(), q: 0, max: 0 });
    const s = sets.get(c.set), had = s.cards.get(c.id) || { normal: 0, foil: 0 };
    s.cards.set(c.id, { normal: had.normal + normal, foil: had.foil + foil }); s.q += q; s.max = Math.max(s.max, normal, foil);
  }
  // a big set with exactly one of everything was most likely filled in automatically
  for (const s of sets.values()) s.filler = s.cards.size > 100 && s.max === 1;
  return { source, total, sets: [...sets.values()], unknown, other, check };
}
function importList(name, sets) {
  const t = Date.now(), cards = {}; let i = 0;
  for (const s of sets) for (const [id, q] of s.cards) cards[id] = { ...q, at: t - i++, m: t };
  const l = { id: 'l' + t.toString(36) + Math.random().toString(36).slice(2, 6), name, kind: 'own', m: t, cards };
  mine.lists.push(l); mine.last = l.id; return save().then(() => l);
}

const codeOut = c => c.set + '-' + c.no.replace(/^[a-z]+/, x => x.toUpperCase()).replace(/^(\d+)s$/, '$1*');
const plain = n => n.replace(/\s*\((alternate art|overnumbered|signature|showcase)[^)]*\)/i, '');
const TYPES = { alternate: 'Alt Art', overnumbered: 'Overnumbered', signature: 'Overnumbered Signed' };
const EXPORTS = {
  gg: { name: 'Riftbound.gg CSV', file: 'riftbound-gg', rows: L => [['CardId', 'Normal', 'Foil', 'Name', 'Set'], ...L.map(([c, q]) => [codeOut(c), q.normal || 0, q.foil || 0, plain(c.name).replace(/,/g, ''), c.setName])] },
  pa: { name: 'Piltover Archive CSV', file: 'piltover-archive', rows: L => [['Variant Number', 'Card Name', 'Set', 'Set Prefix', 'Rarity', 'Variant Type', 'Variant Label', 'Foil', 'Quantity', 'Language', 'Condition', 'Grading Company', 'Grading Value', 'Grading Label', 'Notes'],
    ...L.flatMap(([c, q]) => ['normal', 'foil'].filter(f => q[f]).map(f => [codeOut(c), plain(c.name), c.setName, c.set, c.rarity, TYPES[c.variant] || (f === 'foil' && c.finishes.length > 1 ? 'Standard Foil' : 'Standard'), '', f === 'foil', q[f], 'English', '', '', '', '', '']))] },
  sheet: { name: 'Spreadsheet with prices', file: 'riftbinder', rows: L => [['Name', 'Set', 'Number', 'Rarity', 'Finish', 'Quantity', 'Unit price ' + mine.currency.toUpperCase()], ...L.flatMap(([c, q]) => ['normal', 'foil'].filter(f => q[f]).map(f => [c.name, c.set, c.no, c.rarity, f, q[f], priceOf(c, f) ?? '']))] }
};
const exportList = (l, kind) => EXPORTS[kind].rows(catalog.cards.filter(c => count(l.cards[c.id])).map(c => [c, l.cards[c.id]])).map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

function importScreen() {
  view.innerHTML = `<div class="head"><h1>Import cards</h1><button data-back="#lists">Cancel</button></div>
  <div style="max-width:640px;display:grid;gap:14px"><p class="soft">Open an export from another app, such as Riftscan. It becomes a new collection, and nothing is saved until you confirm. Riftbound.gg, Riftmana, Piltover Archive and CardNexus files all work.</p>
  <div><button id="pick" class="main">Choose file</button><input type="file" id="imf" accept=".csv,.txt,text/csv,text/plain" hidden></div><p id="imerr" role="alert" style="color:var(--bad)" hidden></p><div id="imout"></div></div>`;
  $('#pick').onclick = () => $('#imf').click();
  $('#imf').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return; const err = $('#imerr'); err.hidden = true; $('#imout').innerHTML = '';
    try { if (f.size > IMPORT_MAX) throw new Error('This file is too large'); show(readExport(await f.text())); } catch (x) { err.textContent = x.message + '.'; err.hidden = false; }
  };
  function show(r) {
    const n = a => a.reduce((t, x) => t + x.q, 0), items = (a, f) => `<ul class="small" style="margin:8px 0 0;padding-left:18px">${a.slice(0, 40).map(x => `<li>${f(x)}</li>`).join('')}</ul>`;
    $('#imout').innerHTML = `<form id="imform" class="row" style="gap:14px"><div><h2>${r.total.toLocaleString('en')} cards in this file</h2><p class="soft small">${esc(r.source)} format</p></div>
      <label class="small soft" style="display:grid;gap:6px">Name of the new collection<input id="imname" required maxlength="60" value="${esc(r.source === 'Riftbinder' ? 'Imported' : 'From Riftscan')}"></label>
      <fieldset style="border:0;padding:0;margin:0;display:grid;gap:4px"><legend class="small soft">Sets to bring in</legend>${r.sets.map((s, i) => `<label style="display:flex;gap:12px;align-items:center;min-height:44px"><input type="checkbox" data-s="${i}" ${s.filler ? '' : 'checked'} style="width:22px;min-height:22px;accent-color:var(--gold);flex:none"><span>${esc(s.name)}<br><span class="soft small">${s.q} cards, ${s.cards.size} different${s.filler ? '. Exactly one of each, so it may be a set the other app filled in for you' : ''}</span></span></label>`).join('')}</fieldset>
      ${r.unknown.length ? `<details><summary>${n(r.unknown)} not recognised, left out</summary>${items(r.unknown, x => `${x.q} × ${esc(x.name)} (${esc(x.code)})`)}</details>` : ''}
      ${r.other.length ? `<details><summary>${n(r.other)} not in English, left out</summary>${items(r.other, x => `${x.q} × ${esc(x.name)} (${esc(x.code)})`)}</details>` : ''}
      ${r.check.length ? `<details open><summary>${r.check.length} with a different name, please check</summary>${items(r.check, x => `${esc(x.code)}: ${esc(x.name)} in the file, ${esc(x.is)} here`)}</details>` : ''}
      <button class="main" id="imgo"></button></form>`;
    const chosen = () => $$('[data-s]').filter(b => b.checked).map(b => r.sets[b.dataset.s]);
    const draw = () => { const q = n(chosen()); $('#imgo').textContent = q ? `Create collection with ${q.toLocaleString('en')} cards` : 'Choose at least one set'; $('#imgo').disabled = !q; };
    $('#imform').onchange = draw; draw();
    $('#imform').onsubmit = async e => { e.preventDefault(); const name = $('#imname').value.trim(); if (!name || !chosen().length) return; $('#imgo').disabled = true; try { const l = await importList(name, chosen()); toast('Collection created'); location.hash = 'list-' + l.id; } catch (x) { $('#imgo').disabled = false; toast('Could not save: ' + x.message); } };
  }
}
