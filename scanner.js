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

  function match(index, rgba, w, h, guided, keep = 24) {
    const I = integrals(rgba, w, h), { n, fine, coarse } = index;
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
    const res = top.map(c => {
      const o = c * DIM;
      const score = q => {
        normalise(sample(I, q, GW, GH, g), GW, GH);
        let d = 0; for (let k = 0; k < DIM; k++) d += g[k] * fine[o + k];
        return d;
      };
      let q = P[at[c]], s = score(q), step = Math.hypot(q[2] - q[0], q[3] - q[1]) * 0.05;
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
    });
    return res.sort((a, b) => b.score - a.score);
  }

  root.Scanner = { DIM, ASPECT, fingerprint, buildIndex, match };
  if (typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope) {
    let index = null;
    root.onmessage = e => {
      const m = e.data;
      try {
        if (m.op === 'print') root.postMessage({ id: m.id, out: fingerprint(m.rgba, m.w, m.h) });
        if (m.op === 'index') { index = buildIndex(m.prints, m.n); root.postMessage({ id: m.id, out: true }); }
        if (m.op === 'match') root.postMessage({ id: m.id, out: match(index, m.rgba, m.w, m.h, m.guided) });
      } catch (err) { root.postMessage({ id: m.id, err: String(err && err.message || err) }); }
    };
  }
})(typeof self !== 'undefined' ? self : globalThis);
