/* Many cards in one photo: find them all, let the person check them, then save them together. */
const tray = { items: [], next: 1 }; // cards found so far, kept until saved or discarded
const keepTray = () => store.set('tray', { next: tray.next, items: tray.items.map(({ crop, ...x }) => x) }).catch(() => {});
const loadTray = async () => { const t = await store.get('tray').catch(() => null); if (t && !tray.items.length) { tray.items = t.items.filter(x => catalog.byId.has(x.id)); tray.next = t.next || 1; } };

// Lets the person choose a card: likely ones first, or by name.
function pickCard(title, likely = []) {
  const d = $('#pickd'); let chosen = null;
  const tile2 = c => `<button type="button" class="tile" data-p="${esc(c.id)}" aria-label="${esc(c.name)} ${esc(c.set)} ${esc(c.no)}">${pic(c)}<span class="nm">${esc(c.name)}</span><span class="ft"><span>${esc(c.set)} ${esc(c.no)}</span></span></button>`;
  d.innerHTML = `<div class="fhead"><h2>${esc(title)}</h2><button type="button" class="bare" id="p-x">Cancel</button></div><div class="fbody"><input type="search" id="p-q" placeholder="Search by name or number" aria-label="Search by name or number" autocomplete="off" autocorrect="off"><div class="grid" id="p-g" style="margin:0"></div></div>`;
  const draw = () => { const q = $('#p-q').value.trim(), r = q ? searchCards(catalog.cards, q).slice(0, 30) : likely; $('#p-g').innerHTML = r.map(tile2).join('') || `<p class="soft" style="grid-column:1/-1">${q ? 'No card with that name.' : 'Type the name of the card.'}</p>`; };
  $('#p-q').oninput = draw; draw();
  return new Promise(done => {
    d.onclick = e => { const b = e.target.closest('[data-p]'); if (b) { chosen = b.dataset.p; d.close(); } else if (e.target === d || e.target.id === 'p-x') d.close(); };
    d.onclose = () => done(chosen && catalog.byId.get(chosen)); d.showModal();
  });
}

function tableScreen() {
  let stream = null, gone = false, busy = false, photo = null, height = 0, marks = [];
  view.innerHTML = `<div class="head"><h1>Scan many cards</h1><span class="soft small" id="prog" role="status"></span></div>${scanModes('table')}
  <div class="cam" id="cam"><div class="msg" id="msg"><span class="spin"></span></div></div>
  <div class="shoot"><button id="lib">From photos</button><button id="go" class="main" disabled>Take photo</button></div>
  <input type="file" id="file" accept="image/*" hidden><p class="soft small" style="text-align:center;margin-top:10px" id="hint"></p><div id="out"></div>`;
  const cam = $('#cam'), go = $('#go'), msg = $('#msg'), TIP = 'Lay the cards flat without overlapping, and shoot from straight above. About 20 per photo works best.';
  $('#hint').textContent = TIP;
  const progress = () => { if (gone) return; $('#prog').textContent = scanner.ready ? '' : `Preparing scanner: ${scanner.done} of ${scanner.total}`; go.disabled = busy || !scanner.ready || !(stream || photo); $('#lib').disabled = busy; };
  scanner.subs.add(progress); scanner.prepare().catch(e => { if (!gone) $('#prog').textContent = e.message; });

  const stopCamera = () => { stream?.getTracks().forEach(t => t.stop()); stream = null; };
  async function startCamera() {
    photo = null; marks = []; cam.innerHTML = ''; cam.append(msg); msg.innerHTML = '<span class="spin"></span>'; go.textContent = 'Take photo'; $('#hint').textContent = TIP; progress();
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('none');
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 } } });
      if (gone || photo) { s.getTracks().forEach(t => t.stop()); return; }
      stream = s; const v = document.createElement('video'); v.playsInline = v.muted = v.autoplay = true; v.srcObject = s; v.style.objectFit = 'contain'; cam.innerHTML = ''; cam.append(v); await v.play().catch(() => {}); progress();
    } catch (e) {
      if (gone) return; stream = null;
      msg.innerHTML = `<p>${e.name === 'NotAllowedError' ? 'Camera access is off for this app. Allow it in your browser settings, or take a photo instead.' : 'No live camera here. Take or choose a photo instead.'}</p><button class="main" id="take">Take a photo</button>`;
      $('#take').onclick = () => { $('#file').setAttribute('capture', 'environment'); $('#file').click(); };
    }
  }
  const pixels = () => photo.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, photo.width, photo.height);
  function hold(src, w, h) { // keep the photo at a size where each card still has plenty of detail
    const k = Math.min(1, 1200 / Math.max(w, h)), m = document.createElement('canvas'); m.width = Math.round(w * k); m.height = Math.round(h * k); m.className = 'photo';
    const x = m.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, m.width, m.height);
    stopCamera(); photo = m; marks = []; cam.innerHTML = ''; cam.append(photo); go.textContent = 'Next photo';
  }
  async function crop(q) {
    const c = document.createElement('canvas'), W = 120, H = 168; c.width = W; c.height = H; const x = c.getContext('2d');
    // map the found corners to an upright card
    const a = (q[2] - q[0]) / W, b = (q[3] - q[1]) / W, e = (q[6] - q[0]) / H, d = (q[7] - q[1]) / H, D = a * d - b * e;
    x.setTransform(d / D, -b / D, -e / D, a / D, (e * q[1] - d * q[0]) / D, (b * q[0] - a * q[1]) / D); x.drawImage(photo, 0, 0);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .85)); return URL.createObjectURL(blob);
  }
  async function add(found) {
    const seen = new Set(), alts = found.all.filter(x => !seen.has(x.card.id) && seen.add(x.card.id)).map(x => x.card), top = alts[0];
    const rival = found.all.find(x => x.card.oracle !== top.oracle), gap = found.score - (rival ? rival.score : 0);
    const it = { n: tray.next++, id: top.id, finish: top.finishes[0], sure: found.score > .9 || (found.score > .78 && gap > .05), alts: alts.slice(0, 6).map(c => c.id), crop: await crop(found.quad) };
    tray.items.push(it); marks.push({ n: it.n, quad: found.quad }); return it;
  }
  function outline() {
    $('svg.marks', cam)?.remove(); if (!photo) return;
    const live = marks.map(m => [m, tray.items.find(i => i.n === m.n)]).filter(x => x[1]), r = photo.width / 34;
    cam.insertAdjacentHTML('beforeend', `<svg class="marks" viewBox="0 0 ${photo.width} ${photo.height}" preserveAspectRatio="xMidYMid meet">${live.map(([m, i]) => { const x = (m.quad[0] + m.quad[4]) / 2, y = (m.quad[1] + m.quad[5]) / 2; return `<g data-n="${m.n}" class="${i.sure ? '' : 'unsure'}"><polygon points="${m.quad.map(v => v.toFixed(1)).join(' ')}"/><circle cx="${x}" cy="${y}" r="${r}"/><text x="${x}" y="${y}" font-size="${r * 1.1}" text-anchor="middle" dominant-baseline="central">${m.n}</text></g>`; }).join('')}</svg>`);
    $('svg.marks', cam).onclick = tapPhoto;
  }
  async function tapPhoto(e) {
    if (busy) return; const g = e.target.closest('g');
    if (g) { const el = $(`[data-item="${g.dataset.n}"]`); el?.scrollIntoView({ block: 'center' }); el?.classList.add('flash'); setTimeout(() => el?.classList.remove('flash'), 1200); return; }
    const svg = $('svg.marks', cam), p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    if (p.x < 0 || p.y < 0 || p.x > photo.width || p.y > photo.height) return;
    await work('Looking there…', async () => {
      const r = height ? await scanner.table(pixels(), { height, at: { x: p.x, y: p.y }, skip: marks.filter(m => tray.items.some(i => i.n === m.n)).map(m => m.quad) }) : { cards: [] };
      if (gone) return; if (!r.cards.length) return toast('No card recognised there', 'Add by name', addByName);
      const it = await add(r.cards[0]); if (r.cards[0].score < .7) it.sure = false; toast(`Added ${catalog.byId.get(it.id).name}`); draw();
    });
  }
  async function work(text, f) {
    if (busy) return; busy = true; progress(); const b = document.createElement('div'); b.className = 'busy'; b.innerHTML = `<span class="spin"></span><b>${esc(text)}</b>`; cam.append(b);
    try { await f(); } catch (e) { if (!gone) toast('Scan failed: ' + e.message); }
    b.remove(); busy = false; progress();
  }
  const read = () => work('Looking for cards…', async () => {
    await scanner.prepare(); const r = await scanner.table(pixels(), {}); if (gone) return; height = r.height;
    // number them the way you read: row by row, left to right
    const top = c => (c.quad[1] + c.quad[5]) / 2, left = c => (c.quad[0] + c.quad[4]) / 2, rows = [];
    for (const c of r.cards.sort((a, b) => top(a) - top(b))) { const row = rows.at(-1); if (row && top(c) - top(row[0]) < height * .5) row.push(c); else rows.push([c]); }
    for (const c of rows.flatMap(x => x.sort((a, b) => left(a) - left(b)))) await add(c);
    draw(); $('#hint').textContent = r.cards.length ? 'Missed one? Tap it in the photo. Orange outlines need a check.' : 'No cards found. Try more light, less reflection, or get a little closer.';
    if (r.cards.length) $('#out').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  });
  go.onclick = () => {
    if (photo) { scrollTo(0, 0); return startCamera(); }
    const v = $('video', cam); if (!v?.videoWidth) return toast('The camera is still starting'); hold(v, v.videoWidth, v.videoHeight); read();
  };
  $('#lib').onclick = () => { $('#file').removeAttribute('capture'); $('#file').click(); };
  $('#file').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return; const url = URL.createObjectURL(f), im = new Image();
    try { await new Promise((ok, no) => { im.onload = ok; im.onerror = () => no(new Error('That file could not be opened as a photo')); im.src = url; }); hold(im, im.naturalWidth, im.naturalHeight); read(); } catch (x) { toast(x.message); } finally { URL.revokeObjectURL(url); }
  };
  async function addByName() { const c = await pickCard('Add a card'); if (!c || gone) return; tray.items.push({ n: tray.next++, id: c.id, finish: c.finishes[0], sure: true, alts: [] }); draw(); }

  function draw() {
    keepTray(); outline(); const L = tray.items, out = $('#out'); if (!L.length) { out.innerHTML = ''; return; }
    const doubt = L.filter(i => !i.sure).length, value = L.reduce((a, i) => a + (priceOf(catalog.byId.get(i.id), i.finish) || 0), 0), day = new Date().toLocaleDateString('en', { month: 'short', day: 'numeric' });
    const old = $('#to')?.value || '+new', name = $('#toname')?.value ?? 'Scan ' + day;
    out.innerHTML = `<div class="head" style="margin-top:22px;scroll-margin-top:12px"><h2>${L.length} ${L.length === 1 ? 'card' : 'cards'} found</h2><span class="soft num">${money(value)}</span></div>
      <p class="soft small">${doubt ? `${doubt} need${doubt === 1 ? 's' : ''} a check, shown first. ` : ''}Your photo is on the left, the match on the right. Set the foils yourself, since a photo can't show them.</p>
      <div class="found-list">${L.slice().sort((a, b) => a.sure - b.sure || a.n - b.n).map(row).join('')}</div>
      <div class="links" style="margin:12px 0"><button id="byname">Add by name</button><button id="drop" class="danger">Discard all</button></div>
      <div class="own"><label class="soft small" for="to">Save to</label><select id="to"><option value="+new">A new collection</option>${mine.lists.filter(l => l.kind === 'own').map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')}</select>
      <input id="toname" maxlength="60" aria-label="Name of the new collection" value="${esc(name)}"><button class="main" id="keep">Save ${L.length} ${L.length === 1 ? 'card' : 'cards'}</button><span class="soft small">Taking another photo adds to this list, so don't photograph the same card twice.</span></div>`;
    const to = $('#to'); to.value = [...to.options].some(o => o.value === old) ? old : '+new'; const vis = () => { $('#toname').hidden = to.value !== '+new'; }; to.onchange = vis; vis();
    $('#byname').onclick = addByName;
    $('#drop').onclick = async () => { if (await ask({ title: 'Discard all?', body: `This clears the ${L.length} cards on this list. Nothing in your collections changes.`, ok: 'Discard', danger: true })) { clear(); draw(); } };
    $('#keep').onclick = commit;
  }
  const row = i => {
    const c = catalog.byId.get(i.id);
    return `<div class="hit${i.sure ? '' : ' unsure'}" data-item="${i.n}"><span class="no num">${i.n}</span>${i.crop ? `<img class="snap" src="${esc(i.crop)}" alt="Your photo of card ${i.n}">` : ''}<button class="tile" data-change aria-label="Change ${esc(c.name)}">${pic(c)}</button>
      <div class="hit-t"><b>${esc(c.name)}</b><span class="soft small">${esc(c.set)} ${esc(c.no)}${priceOf(c, i.finish) == null ? '' : ' · ' + money(priceOf(c, i.finish))}</span>${i.sure ? '' : `<button class="ok" data-ok>It's right</button>`}
      <span class="hit-b"><button data-change>Change</button>${c.finishes.length > 1 ? `<button data-foil aria-pressed="${i.finish === 'foil'}">${i.finish === 'foil' ? 'Foil' : 'Normal'}</button>` : `<span class="soft small">${c.finishes[0] === 'foil' ? 'Foil only' : 'Normal only'}</span>`}<button data-del aria-label="Remove ${esc(c.name)}">✕</button></span></div></div>`;
  };
  $('#out').onclick = async e => {
    const h = e.target.closest('[data-item]'), b = e.target.closest('button'); if (!h || !b) return; const it = tray.items.find(i => i.n === +h.dataset.item), y = scrollY; if (!it) return;
    if ('del' in b.dataset) { tray.items = tray.items.filter(i => i !== it); toast('Removed', 'Undo', () => { tray.items.push(it); if (!gone) draw(); }); }
    else if ('ok' in b.dataset) it.sure = true;
    else if ('foil' in b.dataset) it.finish = it.finish === 'foil' ? 'normal' : 'foil';
    else if ('change' in b.dataset) {
      const c0 = catalog.byId.get(it.id), ids = new Set([it.id, ...catalog.cards.filter(c => c.oracle === c0.oracle).map(c => c.id), ...it.alts]);
      const c = await pickCard('Which card is it?', [...ids].map(i => catalog.byId.get(i)).filter(Boolean)); if (!c || gone) return;
      it.id = c.id; it.sure = true; if (!c.finishes.includes(it.finish)) it.finish = c.finishes[0];
    }
    draw(); scrollTo(0, y);
  };
  const clear = () => { tray.items.forEach(i => i.crop && URL.revokeObjectURL(i.crop)); tray.items = []; tray.next = 1; marks = []; keepTray(); };
  async function commit() {
    const L = tray.items, to = $('#to').value, name = $('#toname').value.trim(); if (to === '+new' && !name) return toast('Give the new collection a name');
    const doubt = L.filter(i => !i.sure).length; if (doubt && !await ask({ title: `${doubt} not checked yet`, body: 'Some matches are uncertain. Save them anyway?', ok: 'Save anyway' })) return;
    const sum = new Map(); for (const i of L) { const q = sum.get(i.id) || { normal: 0, foil: 0 }; q[i.finish]++; sum.set(i.id, q); }
    $('#keep').disabled = true;
    try {
      let l = listOf(to);
      if (!l) l = await importList(name, [{ cards: sum }]);
      else { for (const [id, q] of sum) { const o = l.cards[id]; l.cards[id] = { normal: (o?.normal || 0) + q.normal, foil: (o?.foil || 0) + q.foil, at: count(o) ? o.at : Date.now(), m: stamp(o?.m) }; } await save(); }
      const n = L.length; clear(); location.hash = 'list-' + l.id; toast(`${n} ${n === 1 ? 'card' : 'cards'} saved to ${l.name}`);
    } catch (x) { $('#keep').disabled = false; toast('Could not save: ' + x.message); }
  }
  const vis = () => { if (document.hidden) { if (!photo) stopCamera(); } else if (!photo && !stream && !gone) startCamera(); };
  document.addEventListener('visibilitychange', vis);
  leave = () => { gone = true; stopCamera(); scanner.subs.delete(progress); document.removeEventListener('visibilitychange', vis); if ($('#pickd').open) $('#pickd').close(); };
  loadTray().then(() => { if (!gone && tray.items.length) draw(); }); startCamera();
}
const scanModes = on => `<div class="modes" role="group" aria-label="Scan mode"><a href="#scan"${on === 'scan' ? ' aria-current="page"' : ''}>One card</a><a href="#table"${on === 'table' ? ' aria-current="page"' : ''}>Many cards</a></div>`;
