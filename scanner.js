/* Card matcher: compares a photo with every card image, entirely on the device.
   Each card becomes a small 16x22 colour grid. A photo is searched for the
   position, tilt and card that correlate best. Works in a page or a worker. */
(function (root) {
  const GW = 16, GH = 22, N = GW * GH, DIM = N * 3;
  const CW = 8, CH = 11, CN = CW * CH, CDIM = CN * 3;
  const WY = Math.sqrt(0.6), WC = Math.sqrt(0.4);
  const ASPECT = 744 / 1039;

  // Summed-area tables of brightness and two colour axes, so any box average is 4 lookups.
  function integrals(rgba, w, h) {
    const W = w + 1, t = [0, 1, 2].map(() => new Float64Array(W * (h + 1)));
    for (let y = 0; y < h; y++) {
      let a = 0, b = 0, c = 0;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, r = rgba[i], g = rgba[i + 1], bl = rgba[i + 2];
        a += 0.3 * r + 0.59 * g + 0.11 * bl; b += r - g; c += (r + g) / 2 - bl;
        const k = (y + 1) * W + x + 1, u = k - W;
        t[0][k] = t[0][u] + a; t[1][k] = t[1][u] + b; t[2][k] = t[2][u] + c;
      }
    }
    return { t, w, h, W };
  }

  // Average the photo under each cell of a gw x gh grid laid over a quad [x,y x4: TL TR BR BL].
  function sample(I, q, gw, gh, out) {
    const { t, w, h, W } = I, n = gw * gh;
    const side = (Math.hypot(q[2] - q[0], q[3] - q[1]) / gw + Math.hypot(q[6] - q[0], q[7] - q[1]) / gh) / 4;
    const r = Math.max(0.5, side);
    let k = 0;
    for (let j = 0; j < gh; j++) {
      const v = (j + 0.5) / gh;
      const lx = q[0] + (q[6] - q[0]) * v, ly = q[1] + (q[7] - q[1]) * v;
      const rx = q[2] + (q[4] - q[2]) * v, ry = q[3] + (q[5] - q[3]) * v;
      for (let i = 0; i < gw; i++, k++) {
        const u = (i + 0.5) / gw, x = lx + (rx - lx) * u, y = ly + (ry - ly) * u;
        let x0 = Math.round(x - r), x1 = Math.round(x + r), y0 = Math.round(y - r), y1 = Math.round(y + r);
        x0 = x0 < 0 ? 0 : x0 > w - 1 ? w - 1 : x0; x1 = x1 <= x0 ? x0 + 1 : x1 > w ? w : x1;
        y0 = y0 < 0 ? 0 : y0 > h - 1 ? h - 1 : y0; y1 = y1 <= y0 ? y0 + 1 : y1 > h ? h : y1;
        const a = y1 * W + x1, b = y0 * W + x1, c = y1 * W + x0, d = y0 * W + x0, s = 1 / ((x1 - x0) * (y1 - y0));
        out[k] = (t[0][a] - t[0][b] - t[0][c] + t[0][d]) * s;
        out[k + n] = (t[1][a] - t[1][b] - t[1][c] + t[1][d]) * s;
        out[k + 2 * n] = (t[2][a] - t[2][b] - t[2][c] + t[2][d]) * s;
      }
    }
    return out;
  }

  // Remove overall light level and light falloff, colour cast, and contrast.
  function normalise(f, gw, gh) {
    const n = gw * gh, mx = (gw - 1) / 2, my = (gh - 1) / 2;
    let m = 0, sx = 0, sy = 0, xx = 0, yy = 0;
    for (let j = 0, k = 0; j < gh; j++) for (let i = 0; i < gw; i++, k++) {
      m += f[k]; sx += f[k] * (i - mx); sy += f[k] * (j - my); xx += (i - mx) ** 2; yy += (j - my) ** 2;
    }
    m /= n; sx /= xx; sy /= yy;
    let e = 1e-6;
    for (let j = 0, k = 0; j < gh; j++) for (let i = 0; i < gw; i++, k++) {
      f[k] -= m + sx * (i - mx) + sy * (j - my); e += f[k] * f[k];
    }
    let s = WY / Math.sqrt(e);
    for (let k = 0; k < n; k++) f[k] *= s;
    e = n * 9; // floor, so near-grey cards do not amplify noise
    for (let p = 1; p < 3; p++) {
      let c = 0; const o = p * n;
      for (let k = o; k < o + n; k++) c += f[k];
      c /= n;
      for (let k = o; k < o + n; k++) { f[k] -= c; e += f[k] * f[k]; }
    }
    s = WC / Math.sqrt(e);
    for (let k = n; k < 3 * n; k++) f[k] *= s;
    return f;
  }

  // Fingerprint of a clean card image. Landscape cards are stored turned to portrait.
  function fingerprint(rgba, w, h) {
    const I = integrals(rgba, w, h);
    const q = w > h ? [0, h, 0, 0, w, 0, w, h] : [0, 0, w, 0, w, h, 0, h];
    const f = normalise(sample(I, q, GW, GH, new Float32Array(DIM)), GW, GH);
    const out = new Int8Array(DIM);
    for (let k = 0; k < DIM; k++) out[k] = Math.max(-127, Math.min(127, Math.round(f[k] * 500)));
    return out;
  }

  // prints: Int8Array of n*DIM
  function buildIndex(prints, n) {
    const fine = new Float32Array(n * DIM), coarse = new Float32Array(n * CDIM);
    for (let c = 0; c < n; c++) {
      let e = 1e-9;
      for (let k = 0; k < DIM; k++) e += prints[c * DIM + k] ** 2;
      const s = 1 / Math.sqrt(e);
      for (let k = 0; k < DIM; k++) fine[c * DIM + k] = prints[c * DIM + k] * s;
      e = 1e-9;
      for (let p = 0; p < 3; p++) for (let j = 0; j < CH; j++) for (let i = 0; i < CW; i++) {
        const b = c * DIM + p * N + 2 * j * GW + 2 * i;
        const v = fine[b] + fine[b + 1] + fine[b + GW] + fine[b + GW + 1];
        coarse[c * CDIM + p * CN + j * CW + i] = v; e += v * v;
      }
      const z = 1 / Math.sqrt(e);
      for (let k = 0; k < CDIM; k++) coarse[c * CDIM + k] *= z;
    }
    return { n, fine, coarse };
  }

  function quad(cx, cy, w, h, deg) {
    const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), x = w / 2, y = h / 2;
    return [[-x, -y], [x, -y], [x, y], [-x, y]].flatMap(([p, q]) => [cx + p * c - q * s, cy + p * s + q * c]);
  }

  // guided: the card roughly fills the frame. Otherwise it can be anywhere, any way up.
  function poses(w, h, guided) {
    const P = [];
    if (guided) {
      const gh = guided.h, gw = guided.w, cx = guided.x + gw / 2, cy = guided.y + gh / 2;
      for (const turn of [0, 180]) for (const s of [0.8, 0.88, 0.96, 1.05]) for (const dx of [-0.06, 0, 0.06])
        for (const dy of [-0.05, 0, 0.05]) for (const r of [-4, 0, 4]) P.push(quad(cx + dx * gw, cy + dy * gh, gw * s, gh * s, turn + r));
      return P;
    }
    for (const turn of [0, 90, 180, 270]) {
      const side = turn % 180 !== 0;
      for (const s of [0.98, 0.84, 0.72, 0.61, 0.52, 0.44]) {
        const bw = side ? 1 : ASPECT, bh = side ? ASPECT : 1, fit = Math.min(w / bw, h / bh) * s;
        const ow = bw * fit, oh = bh * fit, sx = w - ow, sy = h - oh;
        const nx = Math.ceil(sx / (ow * 0.13)), ny = Math.ceil(sy / (oh * 0.11));
        for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++)
          P.push(quad(ow / 2 + (nx ? sx * i / nx : 0), oh / 2 + (ny ? sy * j / ny : 0), ASPECT * fit, fit, turn));
      }
    }
    return P;
  }

  // Nudge a window's position, size, turn and corners until it fits card c best.
  function climb(I, index, g, c, start) {
    const fine = index.fine;
      const o = c * DIM;
      const score = q => {
        normalise(sample(I, q, GW, GH, g), GW, GH);
        let d = 0; for (let k = 0; k < DIM; k++) d += g[k] * fine[o + k];
        return d;
      };
      let q = start, s = score(q), step = Math.hypot(q[2] - q[0], q[3] - q[1]) * 0.05;
      const stop = step / 7;
      while (step > stop) {
        let moved = false;
        const cx = (q[0] + q[2] + q[4] + q[6]) / 4, cy = (q[1] + q[3] + q[5] + q[7]) / 4, R = Math.hypot(q[0] - cx, q[1] - cy), z = step / R;
        const tries = [];
        for (const m of [-1, 1]) {
          tries.push(q.map((v, i) => i % 2 ? v : v + m * step), q.map((v, i) => i % 2 ? v + m * step : v));
          tries.push(q.map((v, i) => { const c0 = i % 2 ? cy : cx; return c0 + (v - c0) * (1 + m * z); }));
          tries.push(q.map((v, i) => i % 2 ? v + m * z * (q[i - 1] - cx) : v - m * z * (q[i + 1] - cy)));
          for (let i = 0; i < 8; i++) { const t = q.slice(); t[i] += m * step; tries.push(t); }
        }
        let bq = q, bs = s;
        for (const t of tries) { const v = score(t); if (v > bs) { bs = v; bq = t; } }
        if (bs > s + 1e-4) { s = bs; q = bq; moved = true; }
        if (!moved) step /= 2;
      }
      return { i: c, score: s, quad: q };
  }

  function match(index, rgba, w, h, guided, keep = 24) {
    const I = integrals(rgba, w, h), { n, coarse } = index;
    const best = new Float32Array(n).fill(-9), at = new Int32Array(n), P = poses(w, h, guided), f = new Float32Array(CDIM);
    for (let p = 0; p < P.length; p++) {
      normalise(sample(I, P[p], CW, CH, f), CW, CH);
      for (let c = 0, o = 0; c < n; c++, o += CDIM) {
        let d = 0;
        for (let k = 0; k < CDIM; k += 4) d += f[k] * coarse[o + k] + f[k + 1] * coarse[o + k + 1] + f[k + 2] * coarse[o + k + 2] + f[k + 3] * coarse[o + k + 3];
        if (d > best[c]) { best[c] = d; at[c] = p; }
      }
    }
    const top = Array.from(best.keys()).sort((a, b) => best[b] - best[a]).slice(0, keep);
    const g = new Float32Array(DIM);
    const res = top.map(c => climb(I, index, g, c, P[at[c]]));
    return res.sort((a, b) => b.score - a.score);
  }

  /* ---------- many cards in one photo ----------
     Slides a card-shaped window over the photo and asks, everywhere, "which card looks most like this?".
     It needs no edges, so touching cards, sleeves, binder pages and dark tables are fine. To make that
     affordable every fingerprint is first squeezed to K numbers. */
  const K = 32, SHADE = .92;
  function squeeze(index) {
    if (index.basis) return;
    const { n, coarse } = index, C = new Float64Array(CDIM * CDIM);
    for (let c = 0; c < n; c++) for (let i = 0, o = c * CDIM; i < CDIM; i++) { const v = coarse[o + i], r = i * CDIM; for (let j = i; j < CDIM; j++) C[r + j] += v * coarse[o + j]; }
    for (let i = 0; i < CDIM; i++) for (let j = 0; j < i; j++) C[i * CDIM + j] = C[j * CDIM + i];
    let B = Array.from({ length: K }, (_, k) => Float64Array.from({ length: CDIM }, (_, i) => Math.sin((k + 1) * (i + 1) * 12.9898) % 1));
    for (let it = 0; it < 14; it++) {
      B = B.map(b => { const o = new Float64Array(CDIM); for (let i = 0; i < CDIM; i++) { let d = 0; const r = i * CDIM; for (let j = 0; j < CDIM; j++) d += C[r + j] * b[j]; o[i] = d; } return o; });
      for (let k = 0; k < K; k++) {
        for (let m = 0; m < k; m++) { let d = 0; for (let i = 0; i < CDIM; i++) d += B[k][i] * B[m][i]; for (let i = 0; i < CDIM; i++) B[k][i] -= d * B[m][i]; }
        const e = 1 / Math.sqrt(B[k].reduce((x, v) => x + v * v, 1e-30)); for (let i = 0; i < CDIM; i++) B[k][i] *= e;
      }
    }
    const basis = new Float32Array(K * CDIM), small = new Float32Array(n * K);
    B.forEach((b, k) => basis.set(b, k * CDIM));
    for (let c = 0; c < n; c++) for (let k = 0; k < K; k++) { let d = 0; for (let i = 0; i < CDIM; i++) d += coarse[c * CDIM + i] * basis[k * CDIM + i]; small[c * K + k] = d; }
    index.basis = basis; index.small = small;
  }
  const mid = q => [(q[0] + q[2] + q[4] + q[6]) / 4, (q[1] + q[3] + q[5] + q[7]) / 4];
  const tall = q => (Math.hypot(q[6] - q[0], q[7] - q[1]) + Math.hypot(q[4] - q[2], q[5] - q[3])) / 2;
  const wide = q => (Math.hypot(q[2] - q[0], q[3] - q[1]) + Math.hypot(q[4] - q[6], q[5] - q[7])) / 2;
  const apart = (a, b, f) => { const [x, y] = mid(a), [u, v] = mid(b); return Math.hypot(x - u, y - v) > f * Math.min(wide(a), wide(b)); };

  function table(index, rgba, w, h, opt = {}) {
    squeeze(index);
    const I = integrals(rgba, w, h), { n, coarse, basis, small } = index, f = new Float32Array(CDIM), p = new Float32Array(K), g = new Float32Array(DIM);
    let looks = 0;
    // the three most similar cards for one window, or null where the photo is flat
    const look = q => {
      sample(I, q, CW, CH, f); looks++;
      let m = 0, v = 0; for (let i = 0; i < CN; i++) m += f[i]; m /= CN; for (let i = 0; i < CN; i++) v += (f[i] - m) ** 2;
      if (v < CN * 90) return null;
      normalise(f, CW, CH);
      for (let k = 0; k < K; k++) { let d = 0; const o = k * CDIM; for (let i = 0; i < CDIM; i += 4) d += f[i] * basis[o + i] + f[i + 1] * basis[o + i + 1] + f[i + 2] * basis[o + i + 2] + f[i + 3] * basis[o + i + 3]; p[k] = d; }
      let a = -9, b = -9, c = -9, ai = 0, bi = 0, ci = 0;
      for (let i = 0, o = 0; i < n; i++, o += K) {
        let d = 0; for (let k = 0; k < K; k += 4) d += p[k] * small[o + k] + p[k + 1] * small[o + k + 1] + p[k + 2] * small[o + k + 2] + p[k + 3] * small[o + k + 3];
        if (d > c) { if (d > a) { c = b; ci = bi; b = a; bi = ai; a = d; ai = i; } else if (d > b) { c = b; ci = bi; b = d; bi = i; } else { c = d; ci = i; } }
      }
      const full = i => { let d = 0; for (let k = 0, o = i * CDIM; k < CDIM; k++) d += f[k] * coarse[o + k]; return [i, d]; };
      return [full(ai), full(bi), full(ci)].sort((x, y) => y[1] - x[1]);
    };
    const near = found => q => found.every(d => apart(q, d.quad, 0.62));
    const sweep = (hh, turns, tilts, step, free, box) => {
      const out = [];
      for (const turn of turns) {
        const side = turn % 180 !== 0, bw = side ? hh : hh * ASPECT, bh = side ? hh * ASPECT : hh, st = step * hh * ASPECT;
        const x0 = box ? Math.max(bw * .3, box.x - hh * (box.r || .5)) : bw * .46, x1 = box ? Math.min(w - bw * .3, box.x + hh * (box.r || .5)) : w - bw * .46, y0 = box ? Math.max(bh * .3, box.y - hh * (box.r || .5)) : bh * .46, y1 = box ? Math.min(h - bh * .3, box.y + hh * (box.r || .5)) : h - bh * .46;
        for (let y = y0; y <= y1; y += st) for (let x = x0; x <= x1; x += st) for (const t of tilts) {
          const q = quad(x, y, hh * ASPECT, hh, turn + t); if (free && !free(q)) continue;
          const r = look(q); if (r) out.push({ quad: q, top: r, s: r[0][1] });
        }
      }
      return out;
    };
    // strongest windows, one per spot, each with the cards seen by the windows around it
    const peaks = (W, max, min) => {
      W.sort((a, b) => b.s - a.s); const P = [];
      for (const c of W) {
        if (c.s < min) break;
        const same = P.find(q => !apart(q.quad, c.quad, 0.45));
        if (same) { if (same.n++ < 12) for (const [i, s] of c.top) if (!(same.votes.get(i)?.s >= s)) same.votes.set(i, { s, quad: c.quad }); continue; }
        if (P.length < max) P.push({ quad: c.quad, n: 1, votes: new Map(c.top.map(([i, s]) => [i, { s, quad: c.quad }])) });
      }
      return P;
    };
    // fit the best guess, then compare that exact spot with every card once
    const settle = P => P.map(k => {
      const [i0, v0] = [...k.votes].reduce((a, b) => b[1].s > a[1].s ? b : a);
      let fit = climb(I, index, g, i0, v0.quad); if (fit.score < .42) return { quad: fit.quad, score: fit.score, all: [fit] };
      let all = everyone(fit.quad);
      if (all[0].i !== i0) { const other = climb(I, index, g, all[0].i, fit.quad); if (other.score > fit.score) { fit = other; all = everyone(fit.quad); } }
      return { quad: fit.quad, score: Math.max(fit.score, all[0].score), all };
    });
    const everyone = q => {
      normalise(sample(I, q, GW, GH, g), GW, GH); const fine = index.fine, best = [];
      for (let c = 0, o = 0; c < n; c++, o += DIM) {
        let y = 0, d = 0;
        for (let k = 0; k < N; k += 4) y += g[k] * fine[o + k] + g[k + 1] * fine[o + k + 1] + g[k + 2] * fine[o + k + 2] + g[k + 3] * fine[o + k + 3];
        for (let k = N; k < DIM; k += 4) d += g[k] * fine[o + k] + g[k + 1] * fine[o + k + 1] + g[k + 2] * fine[o + k + 2] + g[k + 3] * fine[o + k + 3];
        d = Math.max(d + y, y / .6 * SHADE); // foil shine ruins colour but not the light and dark pattern
        if (best.length < 12 || d > best[11].score) { best.push({ i: c, score: d }); best.sort((a, b) => b.score - a.score); if (best.length > 12) best.pop(); }
      }
      return best;
    };
    const shaped = d => { const r = wide(d.quad) / tall(d.quad); return r > .52 && r < .95; };
    const take = (found, D, min) => { for (const d of D.sort((a, b) => b.score - a.score)) if (d.score >= min && shaped(d) && found.every(x => apart(d.quad, x.quad, 0.62))) found.push(d); };

    // only solid finds block a spot; weaker ones wait until every direction has been tried
    const SURE = .8, maybe = [];
    let size = opt.height; const found = (opt.skip || []).map(quad => ({ quad, old: true }));
    if (!size) { // all cards on a table are the same size: find that size first
      let W = []; const big = Math.min(h * .62, w * .62 / ASPECT);
      for (let hh = big; hh > Math.max(h, w) * .085; hh /= 1.17) W = W.concat(peaks(sweep(hh, [0], [0], .17), 14, .5).map(p => ({ quad: p.quad, top: [...p.votes].map(([i, v]) => [i, v.s]).sort((a, b) => b[1] - a[1]).slice(0, 3), s: Math.max(...[...p.votes.values()].map(v => v.s)) })));
      const D = settle(peaks(W, 36, .5)).filter(shaped).sort((a, b) => b.score - a.score), good = D.filter(d => d.score > .74);
      const base = (good.length ? good : D.slice(0, 1)).map(d => tall(d.quad)).sort((a, b) => a - b);
      if (!base.length) return { cards: [], height: 0, looks };
      size = base[base.length >> 1];
      take(found, D.filter(d => Math.abs(tall(d.quad) / size - 1) < .3), SURE);
    }
    const fits = d => Math.abs(tall(d.quad) / size - 1) < .3, min = opt.at ? .45 : .7;
    const rounds = opt.at ? [[[0, 90, 180, 270], [-7, 0, 7], .12, [.92, 1.04]]] : [[[0], [-7, 0, 7], .14, [.94, 1.05]], [[90, 270, 180], [-4, 4], .15, [1]], [[0], [-14, 14], .16, [1]]];
    for (const [turns, tilts, st, scales] of rounds) {
      let W = []; for (const k of scales) W = W.concat(sweep(size * k, turns, tilts, st, near(found), opt.at));
      const D = settle(peaks(W, opt.at ? 5 : 60, opt.at ? .35 : .42)).filter(fits); take(found, D, SURE); maybe.push(...D);
    }
    if (!opt.at) for (const d of maybe) { const o = d.all.find(x => !index.kin || index.kin[x.i] !== index.kin[d.all[0].i]); d.gap = d.all[0].score - (o ? o.score : 0); }
    take(found, opt.at ? maybe : maybe.filter(d => d.score > .78 || d.gap > .03), min);
    if (!opt.at && found.length > 2) { // cards usually lie in rows: look again, harder, at the empty spots of the layout
      const C = found.map(d => mid(d.quad)), pitch = [0, 1].map(ax => { const L = []; for (const a of C) { let m = 1e9; for (const b of C) { const u = Math.abs(b[ax] - a[ax]), v = Math.abs(b[1 - ax] - a[1 - ax]); if (v < size * .3 && u > size * .5 && u < m) m = u; } if (m < size * 1.9) L.push(m); } L.sort((a, b) => a - b); return L[L.length >> 1]; });
      const spots = [];
      for (const c of C) for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const P = pitch[x ? 0 : 1]; if (!P) continue; const p = [c[0] + x * P, c[1] + y * P]; if (p[0] < size * .3 || p[1] < size * .42 || p[0] > w - size * .3 || p[1] > h - size * .42) continue; if ([...C, ...spots].every(o => Math.hypot(o[0] - p[0], o[1] - p[1]) > size * .45)) spots.push(p); }
      for (const [x, y] of spots) {
        let W = []; for (const k of [.95, 1.04]) W = W.concat(sweep(size * k, [0, 180, 90, 270], [-5, 0, 5], .11, null, { x, y, r: .2 }));
        const D = settle(peaks(W, 8, .3)).filter(fits); for (const d of D) { const o = d.all.find(q => !index.kin || index.kin[q.i] !== index.kin[d.all[0].i]); d.gap = d.all[0].score - (o ? o.score : 0); d.spot = true; }
        take(found, D.filter(d => d.gap > .04), .56);
      }
    }
    let cards = found.filter(d => !d.old);
    if (opt.at) cards = cards.sort((a, b) => Math.hypot(mid(a.quad)[0] - opt.at.x, mid(a.quad)[1] - opt.at.y) - Math.hypot(mid(b.quad)[0] - opt.at.x, mid(b.quad)[1] - opt.at.y)).slice(0, 1);
    return { cards: cards.map(d => ({ quad: d.quad, score: d.score, gap: d.gap, spot: d.spot, all: d.all.map(c => ({ i: c.i, score: c.score })) })), height: size, looks };
  }

  root.Scanner = { DIM, ASPECT, fingerprint, buildIndex, match, table };
  if (typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope) {
    let index = null;
    root.onmessage = e => {
      const m = e.data;
      try {
        if (m.op === 'print') root.postMessage({ id: m.id, out: fingerprint(m.rgba, m.w, m.h) });
        if (m.op === 'index') { index = buildIndex(m.prints, m.n); index.kin = m.kin; squeeze(index); root.postMessage({ id: m.id, out: true }); }
        if (m.op === 'table') root.postMessage({ id: m.id, out: table(index, m.rgba, m.w, m.h, m.opt) });
        if (m.op === 'match') root.postMessage({ id: m.id, out: match(index, m.rgba, m.w, m.h, m.guided) });
      } catch (err) { root.postMessage({ id: m.id, err: String(err && err.message || err) }); }
    };
  }
})(typeof self !== 'undefined' ? self : globalThis);
