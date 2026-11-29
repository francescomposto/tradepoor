// Independent reference implementations + fuzz comparison for web/structure.js and web/indicators.js.
// Run: node fuzz.js [casesPerFunction=20000] [seed=1]
const S = require('../web/structure.js')
const I = require('../web/indicators.js')

// ---------- reference implementations (written from the spec only) ----------
const R = {}
R.pivots = (bars, n) => {
  const out = []
  for (let i = n; i < bars.length - n; i++) {
    const h = bars[i].high, l = bars[i].low
    let isH = true, isL = true
    for (let k = 1; k <= n; k++) {
      if (!(bars[i - k].high <= h && bars[i + k].high < h)) isH = false
      if (!(bars[i - k].low >= l && bars[i + k].low > l)) isL = false
    }
    if (isL) out.push({ i, c: i + n, dir: -1, price: l })
    if (isH) out.push({ i, c: i + n, dir: 1, price: h })
  }
  return out
}
R.alternate = piv => {
  const out = []
  for (const p of piv) {
    const last = out[out.length - 1]
    if (last && last.dir === p.dir) {
      if (p.dir === 1 ? p.price >= last.price : p.price <= last.price) out[out.length - 1] = p
    } else out.push(p)
  }
  return out
}
R.labels = piv => {
  const prev = {}, cmp = {}
  const out = piv.map(p => {
    const q = { ...p }
    if (prev[p.dir]) {
      const up = p.price > prev[p.dir].price
      cmp[p.dir] = up
      q.label = (up ? 'H' : 'L') + (p.dir === 1 ? 'H' : 'L')
    }
    prev[p.dir] = p
    return q
  })
  const state = cmp[1] === true && cmp[-1] === true ? 'su' : cmp[1] === false && cmp[-1] === false ? 'giù' : 'misto'
  return { piv: out, state }
}
R.breaks = (bars, piv, wick) => {
  const lv = { 1: null, '-1': null }, ev = []
  let trend = 0
  for (let t = 0; t < bars.length; t++) {
    for (const p of piv) if (p.c === t) lv[p.dir] = { ...p, broken: false }  // c <= t, applied once at c
    for (const dir of [1, -1]) {
      const L = lv[dir]
      const x = wick ? (dir === 1 ? bars[t].high : bars[t].low) : bars[t].close
      if (L && !L.broken && dir * (x - L.price) > 0) {
        L.broken = true
        if (trend !== 0) ev.push({ from: L.i, t, dir, price: L.price, kind: trend === dir ? 'BOS' : 'CHoCH' })
        trend = dir
      }
    }
  }
  return ev
}
R.scale = (bars, n, wick) => {
  const raw = R.pivots(bars, n), lab = R.labels(R.alternate(raw))
  return { raw, piv: lab.piv, state: lab.state, ev: R.breaks(bars, raw, wick) }
}
R.structure = (bars, nS, nI, wick) => {
  const swing = R.scale(bars, nS, wick), out = { swing }
  if (nI) {
    const keys = new Set(swing.raw.map(p => p.i + ',' + p.dir))
    const internal = R.scale(bars, nI, wick)
    internal.ev = internal.ev.filter(e => !keys.has(e.from + ',' + e.dir))
    out.internal = internal
  }
  return out
}
R.findGaps = bars => {
  let gaps = []
  for (let i = 2; i < bars.length; i++) {
    const c = bars[i].close
    gaps = gaps.filter(g => !(g.dir === 1 ? c < g.bottom : c > g.top))
    const t = bars[i - 1].timestamp
    if (bars[i].low > bars[i - 2].high) gaps.push({ dir: 1, bottom: bars[i - 2].high, top: bars[i].low, t })
    else if (bars[i].high < bars[i - 2].low) gaps.push({ dir: -1, bottom: bars[i].high, top: bars[i - 2].low, t })
  }
  return gaps
}
R.atr = (bars, n) => {
  const out = []; let a, sum = 0
  bars.forEach((b, i) => {
    const tr = i === 0 ? b.high - b.low : Math.max(b.high, bars[i - 1].close) - Math.min(b.low, bars[i - 1].close)
    if (i < n - 1) { sum += tr; out.push(undefined); return }
    if (i === n - 1) a = (sum + tr) / n
    else a = (a * (n - 1) + tr) / n
    out.push(a)
  })
  return out
}
// MACD (Appel): EMAs seeded with the SMA of their first n inputs; histogram = DIF - DEA
R.macd = (bars, fast, slow, sig) => {
  const emaAt = (xs, n) => { // xs: array with leading undefineds
    const out = xs.map(() => undefined), first = xs.findIndex(x => x !== undefined)
    if (first < 0 || first + n > xs.length) return out
    let e = xs.slice(first, first + n).reduce((a, v) => a + v, 0) / n
    out[first + n - 1] = e
    for (let i = first + n; i < xs.length; i++) out[i] = e = e * (1 - 2 / (n + 1)) + xs[i] * 2 / (n + 1)
    return out
  }
  const c = bars.map(b => b.close), f = emaAt(c, fast), s = emaAt(c, slow)
  const dif = c.map((_, i) => f[i] !== undefined && s[i] !== undefined ? f[i] - s[i] : undefined), dea = emaAt(dif, sig)
  return c.map((_, i) => {
    if (dif[i] === undefined) return {}
    return dea[i] === undefined ? { dif: dif[i] } : { dif: dif[i], dea: dea[i], macd: dif[i] - dea[i] }
  })
}
// Parabolic SAR, Wilder: value of bar i from the state after bar i-1, then bar i updates the state
R.psar = (bars, af0, inc, afMax) => {
  if (bars.length < 2) return bars.map(() => ({}))
  const out = [{}]
  let long = !(bars[1].close < bars[0].close), prior = long ? bars[0].low : bars[0].high
  let ext = long ? bars[0].high : bars[0].low, af = af0
  for (let i = 1; i < bars.length; i++) {
    let v = i === 1 ? prior : prior + af * (ext - prior)
    const lows = [bars[i - 1].low, bars[Math.max(0, i - 2)].low], highs = [bars[i - 1].high, bars[Math.max(0, i - 2)].high]
    if (long) v = Math.min(v, ...lows); else v = Math.max(v, ...highs)
    const b = bars[i]
    if (long && b.low < v) { v = Math.max(ext, b.high); long = false; ext = b.low; af = af0 }
    else if (!long && b.high > v) { v = Math.min(ext, b.low); long = true; ext = b.high; af = af0 }
    else if (long && b.high > ext) { ext = b.high; af = Math.min(afMax, af + inc) }
    else if (!long && b.low < ext) { ext = b.low; af = Math.min(afMax, af + inc) }
    out.push({ sar: v, up: long }); prior = v
  }
  return out
}
R.supertrend = (bars, n, mult) => {
  const A = R.atr(bars, n), out = []
  let fu, fl, dir = 1, first = true
  bars.forEach((b, i) => {
    if (A[i] === undefined) { out.push({}); return }
    const m = (b.high + b.low) / 2, bu = m + mult * A[i], bl = m - mult * A[i]
    const pc = i > 0 ? bars[i - 1].close : undefined
    fu = first || bu < fu || pc > fu ? bu : fu
    fl = first || bl > fl || pc < fl ? bl : fl
    first = false
    if (dir === 1 && b.close < fl) dir = -1
    else if (dir === -1 && b.close > fu) dir = 1
    out.push(dir === 1 ? { up: fl } : { dn: fu })
  })
  return out
}
R.keltner = (bars, n, nAtr, mult) => {
  const A = R.atr(bars, nAtr), k = 2 / (n + 1), out = []; let e
  bars.forEach((b, i) => {
    e = i === 0 ? b.close : e + k * (b.close - e)
    if (i < n - 1 || A[i] === undefined) out.push({})
    else out.push({ up: e + mult * A[i], mid: e, dn: e - mult * A[i] })
  })
  return out
}
const hiLo = (bars, i, n) => {
  let h = -Infinity, l = Infinity
  for (let j = i - n + 1; j <= i; j++) { h = Math.max(h, bars[j].high); l = Math.min(l, bars[j].low) }
  return [h, l]
}
R.donchian = (bars, n) => bars.map((b, i) => {
  if (i < n - 1) return {}
  const [h, l] = hiLo(bars, i, n); return { up: h, mid: (h + l) / 2, dn: l }
})
R.ichimoku = (bars, nT, nK, nB) => bars.map((b, i) => {
  const o = {}, mid = n => { const [h, l] = hiLo(bars, i, n); return (h + l) / 2 }
  if (i >= nT - 1) o.tenkan = mid(nT)
  if (i >= nK - 1) o.kijun = mid(nK)
  if (o.tenkan !== undefined && o.kijun !== undefined) o.spanA = (o.tenkan + o.kijun) / 2
  if (i >= nB - 1) o.spanB = mid(nB)
  if (i + nK < bars.length) o.chikou = bars[i + nK].close
  return o
})
R.heikinAshi = (bars, prev) => {
  const out = []
  bars.forEach(b => {
    const close = (b.open + b.high + b.low + b.close) / 4
    const open = prev ? (prev.open + prev.close) / 2 : (b.open + b.close) / 2
    prev = { ...b, open, close, high: Math.max(b.high, open, close), low: Math.min(b.low, open, close) }
    out.push(prev)
  })
  return out
}
R.vwap = bars => {
  let day, cv = 0, cpv = 0
  return bars.map(b => {
    const d = Math.floor(b.timestamp / 864e5)
    if (d !== day) { day = d; cv = 0; cpv = 0 }
    cv += b.volume; cpv += (b.high + b.low + b.close) / 3 * b.volume
    return cv > 0 ? { vwap: cpv / cv } : {}
  })
}
R.pivotLevels = d1 => {
  if (d1.length < 2) return []
  const { high: H, low: L, close: C } = d1[d1.length - 2], P = (H + L + C) / 3, t = d1[d1.length - 1].timestamp
  const v = { R3: H + 2 * (P - L), R2: P + H - L, R1: 2 * P - L, P, S1: 2 * P - H, S2: P - H + L, S3: L - 2 * (H - P) }
  return Object.entries(v).map(([label, value]) => ({ label, value, t, kind: 'pivot' }))
}
// volume profile per UTC day: every row checked against every bar; value area grown one row at a time
R.dayProfiles = (bars, rows, va) => {
  const keys = [...new Set(bars.map(b => Math.floor(b.timestamp / 864e5)))]
  return keys.map(d => {
    const day = bars.filter(b => Math.floor(b.timestamp / 864e5) === d)
    const lo = Math.min(...day.map(b => b.low)), hi = Math.max(...day.map(b => b.high)), step = hi > lo ? (hi - lo) / rows : 1
    const up = new Array(rows).fill(0), dn = new Array(rows).fill(0)
    for (const b of day) {
      const into = b.close >= b.open ? up : dn
      if (b.high === b.low) { into[Math.min(rows - 1, Math.floor((b.low - lo) / step))] += b.volume; continue }
      for (let j = 0; j < rows; j++) {
        const o = Math.min(b.high, lo + (j + 1) * step) - Math.max(b.low, lo + j * step)
        if (o > 0) into[j] += b.volume * o / (b.high - b.low)
      }
    }
    const tot = up.map((v, j) => v + dn[j]), total = tot.reduce((x, y) => x + y, 0)
    let poc = 0; for (let j = 1; j < rows; j++) if (tot[j] > tot[poc]) poc = j
    let val = poc, vah = poc, inside = tot[poc]
    while (inside < total * va / 100 && (val > 0 || vah < rows - 1)) {
      const nextUp = vah < rows - 1 ? tot[vah + 1] : -1, nextDn = val > 0 ? tot[val - 1] : -1
      if (nextUp >= nextDn) inside += tot[++vah]; else inside += tot[--val]
    }
    return { t: d * 864e5, lo, step, up, dn, poc, val, vah }
  })
}

// C5 indicators, from the textbook definitions: every value recomputed from its own window, no running sums
const last = (arr, i, n) => i >= n - 1 && arr.slice(i - n + 1, i + 1).every(v => v != null) ? arr.slice(i - n + 1, i + 1) : null
const mean = a => a.reduce((x, y) => x + y, 0) / a.length
const avgOf = (arr, n) => arr.map((_, i) => { const w = last(arr, i, n); return w ? mean(w) : undefined })
const where = (v, lo, hi) => Math.abs(hi - lo) <= 1e-9 * Math.max(1, Math.abs(hi)) ? 50 : (v - lo) / (hi - lo) * 100  // flat within rounding
const popSd = a => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) * (x - m)))) }
R.stoch = (bars, n, k, d) => {
  const raw = bars.map((b, i) => { const w = last(bars, i, n); return w ? where(b.close, Math.min(...w.map(x => x.low)), Math.max(...w.map(x => x.high))) : undefined })
  const K = avgOf(raw, k), D = avgOf(K, d); return K.map((v, i) => ({ k: v, d: D[i] }))
}
R.stddev = (bars, n) => bars.map((_, i) => { const w = last(bars, i, n); return { sd: w ? popSd(w.map(b => b.close)) : undefined } })
R.rsi = (vals, n) => {  // Wilder averages unrolled from the first n changes
  const out = vals.map(() => undefined); let g, l
  for (let i = n; i < vals.length; i++) {
    const ch = j => vals[j] - vals[j - 1]
    if (i === n) { g = 0; l = 0; for (let j = 1; j <= n; j++) { g += Math.max(0, ch(j)) / n; l += Math.max(0, -ch(j)) / n } }
    else { g = (g * (n - 1) + Math.max(0, ch(i))) / n; l = (l * (n - 1) + Math.max(0, -ch(i))) / n }
    out[i] = l === 0 ? (g === 0 ? 50 : 100) : 100 * g / (g + l)
  }
  return out
}
R.stochRsi = (bars, nR, nS, k, d) => {
  const r = R.rsi(bars.map(b => b.close), nR)
  const raw = r.map((v, i) => { const w = last(r, i, nS); return w ? where(v, Math.min(...w), Math.max(...w)) : undefined })
  const K = avgOf(raw, k), D = avgOf(K, d); return K.map((v, i) => ({ k: v, d: D[i] }))
}
R.mfi = (bars, n) => bars.map((_, i) => {
  if (i < n) return {}
  const tp = j => (bars[j].high + bars[j].low + bars[j].close) / 3
  let p = 0, m = 0
  for (let j = i - n + 1; j <= i; j++) { const f = tp(j) * bars[j].volume; if (tp(j) > tp(j - 1)) p += f; else if (tp(j) < tp(j - 1)) m += f }
  return { mfi: m === 0 ? (p === 0 ? 50 : 100) : 100 * p / (p + m) }
})
R.cmf = (bars, n) => bars.map((_, i) => {
  const w = last(bars, i, n); if (!w) return { cmf: undefined }
  const vol = w.reduce((a, b) => a + b.volume, 0)
  const mfv = w.reduce((a, b) => a + (b.high === b.low ? 0 : ((b.close - b.low) - (b.high - b.close)) / (b.high - b.low)) * b.volume, 0)
  return { cmf: vol === 0 ? 0 : mfv / vol }
})
R.aroon = (bars, n) => bars.map((_, i) => {
  if (i < n) return {}
  const w = bars.slice(i - n, i + 1), H = Math.max(...w.map(b => b.high)), L = Math.min(...w.map(b => b.low))
  const sinceH = [...w].reverse().findIndex(b => b.high === H), sinceL = [...w].reverse().findIndex(b => b.low === L)
  return { up: (n - sinceH) / n * 100, dn: (n - sinceL) / n * 100 }
})
const emaRef = (vals, n) => {  // first defined n values averaged, then e += 2/(n+1) (v - e); gaps stay gaps
  const out = vals.map(() => undefined), idx = vals.map((v, i) => v === undefined ? -1 : i).filter(i => i >= 0)
  if (idx.length < n) return out
  let e = mean(idx.slice(0, n).map(i => vals[i])); out[idx[n - 1]] = e
  for (const i of idx.slice(n)) out[i] = e = e + 2 / (n + 1) * (vals[i] - e)
  return out
}
R.trix = (bars, n, sig) => {
  const e = emaRef(emaRef(emaRef(bars.map(b => b.close), n), n), n)
  const t = e.map((v, i) => i && v !== undefined && e[i - 1] !== undefined && e[i - 1] !== 0 ? (v - e[i - 1]) / e[i - 1] * 100 : undefined)
  const s = emaRef(t, sig); return t.map((v, i) => ({ trix: v, sig: s[i] }))
}
const wmaRef = (arr, n) => arr.map((_, i) => { const w = last(arr, i, n); if (!w) return undefined; let a = 0, b = 0; w.forEach((v, k) => { a += v * (k + 1); b += k + 1 }); return a / b })
R.hma = (bars, n) => {
  const c = bars.map(b => b.close), h = wmaRef(c, Math.max(1, Math.floor(n / 2))), f = wmaRef(c, n)
  return wmaRef(c.map((_, i) => h[i] !== undefined && f[i] !== undefined ? 2 * h[i] - f[i] : undefined), Math.max(1, Math.round(Math.sqrt(n)))).map(v => ({ hma: v }))
}
R.vwma = (bars, n) => bars.map((_, i) => {
  const w = last(bars, i, n), v = w ? w.reduce((a, b) => a + b.volume, 0) : 0
  return { vwma: v ? w.reduce((a, b) => a + b.close * b.volume, 0) / v : undefined }
})
R.bbands = (bars, n, k) => bars.map((b, i) => {
  const w = last(bars, i, n); if (!w) return {}
  const c = w.map(x => x.close), m = mean(c), up = m + k * popSd(c), dn = m - k * popSd(c)
  return { pb: up === dn ? 0.5 : (b.close - dn) / (up - dn), bw: m === 0 ? undefined : (up - dn) / m }
})

// Liquidity rules, brute force: every bar re-derives what is known at that bar
const hiOf = (b, d) => d === 1 ? b.high : b.low
const beyond = (v, lvl, d) => d === 1 ? v > lvl : v < lvl
R.equalLevels = (bars, piv, a, k) => {
  const out = []
  piv.forEach((p, n) => {
    const before = piv.slice(0, n).filter(q => q.dir === p.dir), q = before[before.length - 1]
    if (!q || a[p.c] === undefined || Math.abs(p.price - q.price) > k * a[p.c]) return
    const price = p.dir === 1 ? Math.max(p.price, q.price) : Math.min(p.price, q.price)
    if (bars.slice(q.i + 1, p.i).some(b => beyond(hiOf(b, p.dir), price, p.dir))) return
    const e = { dir: p.dir, a: q.i, b: p.i, t: p.c, price }
    const u = bars.findIndex((b, j) => j > p.c && beyond(hiOf(b, p.dir), price, p.dir))
    if (u >= 0) e.end = u
    out.push(e)
  })
  return out
}
R.sweeps = (bars, piv, a, x, z) => {
  const out = []
  for (const d of [1, -1]) {
    const mine = piv.filter(p => p.dir === d)
    let used = null  // the pivot already penetrated
    for (let t = 0; t < bars.length; t++) {
      const L = mine.filter(p => p.c <= t).pop()  // last confirmed at t
      if (!L || L === used || a[t] === undefined) continue
      const v = hiOf(bars[t], d)
      if (!(d === 1 ? v - L.price > x * a[t] : L.price - v > x * a[t])) continue
      used = L
      for (let r = t; r < bars.length && r - t <= z; r++) {
        if (beyond(bars[r].close, L.price, -d)) { out.push({ dir: d, from: L.i, s: t, t: r, price: L.price }); break }
      }
    }
  }
  return out.sort((p, q) => p.t - q.t || q.dir - p.dir || p.s - q.s)
}
R.orderBlocks = (bars, piv) => {
  const out = []
  for (const d of [1, -1]) {
    const mine = piv.filter(p => p.dir === d), done = new Set()
    for (let t = 0; t < bars.length; t++) {
      const L = mine.filter(p => p.c <= t).pop()
      if (!L || done.has(L) || !beyond(bars[t].close, L.price, d)) continue
      done.add(L)
      let m = L.i
      for (let u = L.i; u < t; u++) if (d === 1 ? bars[u].low <= bars[m].low : bars[u].high >= bars[m].high) m = u
      const o = { dir: d, i: m, t, top: bars[m].high, bottom: bars[m].low }
      const br = bars.findIndex((b, j) => j > t && (d === 1 ? b.close < o.bottom : b.close > o.top))
      if (br >= 0) {
        o.broke = br
        const en = bars.findIndex((b, j) => j > br && (d === 1 ? b.close > o.top : b.close < o.bottom))
        if (en >= 0) o.end = en
      }
      out.push(o)
    }
  }
  return out.sort((p, q) => p.t - q.t || q.dir - p.dir)
}
R.premiumDiscount = (bars, n) => {
  const alt = R.alternate(R.pivots(bars, n))
  const hi = alt.filter(p => p.dir === 1).pop(), lo = alt.filter(p => p.dir === -1).pop()
  if (!hi || !lo) return null
  return { from: Math.min(hi.i, lo.i), t: Math.max(hi.c, lo.c), hi: hi.price, lo: lo.price, mid: (hi.price + lo.price) / 2 }
}

// Candle triggers, bullish rules mirrored by flipping prices (x -> -x swaps high/low, open/close order is kept)
R.candleTriggers = (bars, shadow = 2, doji = 0.1, long = 10, trend = 50) => {
  const out = []
  const avg = xs => xs.reduce((s, x) => s + x, 0) / xs.length
  const bull = (B, flip) => {
    for (let t = 1; t < B.length; t++) {
      const h = B[t - 1], c = B[t], body = x => Math.abs(x.close - x.open), r = h.high - h.low
      const lowBody = Math.min(h.open, h.close), bullC = c.close > c.open
      const st = xs => flip ? -Math.min(...xs.map(x => x.low)) : Math.min(...xs.map(x => x.low))
      const dir = flip ? -1 : 1
      if (bullC && r > 0 && lowBody - h.low >= shadow * body(h) && lowBody >= h.low + r * 2 / 3 && c.close > Math.max(h.open, h.close)) out.push({ t, dir, kind: 'H', stop: st([h, c]) })
      // §8.2: the second body is long (above the average of the `long` bodies before it) and the first candle closes
      // below the average of the last `trend` closes
      const longC = t >= long && body(c) > avg(B.slice(t - long, t).map(body))
      const down = t >= trend && h.close < avg(B.slice(t - trend, t).map(x => x.close))
      if (bullC && h.close < h.open && c.open <= h.close && c.close >= h.open && body(c) > body(h) && longC && down) out.push({ t, dir, kind: 'E', stop: st([h, c]) })
      const a = B[t - 2]
      if (bullC && a && a.close < a.open && r > 0 && body(h) <= doji * r && c.close >= a.open) out.push({ t, dir, kind: '3', stop: st([a, h, c]) })
    }
  }
  bull(bars, false)
  bull(bars.map(b => ({ open: -b.open, close: -b.close, high: -b.low, low: -b.high })), true)
  const K = { H: 0, E: 1, 3: 2 }
  return out.sort((p, q) => p.t - q.t || q.dir - p.dir || K[p.kind] - K[q.kind])
}

// CRT, written independently of web/structure.js ("up" = the high taken: bearish), each model from its first possible bar
R.crt = bars => {
  const out = [], h = bars.map(b => b.high), l = bars.map(b => b.low), c = bars.map(b => b.close)
  const inside = (x, H, L) => L < x && x < H
  const upT = (i, H, L) => h[i] > H && l[i] >= L && inside(c[i], H, L), dnT = (i, H, L) => l[i] < L && h[i] <= H && inside(c[i], H, L)
  for (let i = 0; i < bars.length; i++) {
    const found = []
    if (i >= 1) { const H = h[i - 1], L = l[i - 1]; found.push(['M2', i - 1, H, L, upT(i, H, L), dnT(i, H, L)]) }
    if (i >= 2) {
      const H = h[i - 2], L = l[i - 2]
      found.push(['M3', i - 2, H, L, upT(i - 1, H, L) && L < c[i] && c[i] < l[i - 1], dnT(i - 1, H, L) && h[i - 1] < c[i] && c[i] < H])
    }
    if (i >= 3) { const H = Math.max(h[i - 3], h[i - 2], h[i - 1]), L = Math.min(l[i - 3], l[i - 2], l[i - 1]); found.push(['MM', i - 3, H, L, upT(i, H, L), dnT(i, H, L)]) }
    if (i >= 2 && h[i - 1] <= h[i - 2] && l[i - 1] >= l[i - 2]) { const H = h[i - 2], L = l[i - 2]; found.push(['IB', i - 2, H, L, upT(i, H, L), dnT(i, H, L)]) }
    for (const [kind, from, hi, lo, up, dn] of found) {
      if (up) out.push({ t: i, dir: -1, kind, from, hi, lo })
      else if (dn) out.push({ t: i, dir: 1, kind, from, hi, lo })
    }
  }
  return out
}

// ---------- comparison ----------
function eq (a, b) {
  if (a == null && b == null) return true
  if (typeof a === 'number' && typeof b === 'number') return a === b || Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))
  if (typeof a !== 'object' || typeof b !== 'object' || a == null || b == null) return a === b
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a) && a.length !== b.length) return false
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!eq(a[k], b[k])) return false
  return true
}

// ---------- random generators (coarse grid -> many ties) ----------
let seed = +(process.argv[3] || 1)
// mulberry32. The LCG used until 28/11/2026 multiplied past 2^53 in doubles and repeated after 10,466 draws
const rnd = () => {
  seed = (seed + 0x6D2B79F5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1))
const pick = a => a[ri(0, a.length - 1)]
function genBars () {
  const len = pick([0, 1, 2, 3, ri(0, 12), ri(0, 40), ri(20, 80)])
  const top = pick([3, 5, 10]), scale = pick([1, 1, 0.5, 1.5, 0.1])
  const step = pick([1e3, 6e4, 36e5, 6 * 36e5, 864e5])
  let ts = pick([0, 1.7e12, 1.7e12 + ri(0, 864e5)]), base = ri(0, top), bars = []
  for (let i = 0; i < len; i++) {
    if (i && rnd() < 0.2) { const p = bars[i - 1]; bars.push({ ...p, timestamp: ts }); ts += step; continue } // flat / repeat
    if (rnd() < 0.15) base = Math.max(0, Math.min(top, base + ri(-top, top)))                                // gap
    let h = Math.min(top, base + ri(0, 3)), l = Math.max(0, base - ri(0, 3))
    if (rnd() < 0.1) l = h
    const o = ri(l, h), c = ri(l, h)
    bars.push({ timestamp: ts, open: o * scale, high: h * scale, low: l * scale, close: c * scale, volume: pick([0, 0, 1, 2, 3, 0.5]) })
    ts += step * (rnd() < 0.05 ? ri(2, 30) : 1)
  }
  return bars
}
const n6 = () => ri(1, 6)
const genArgs = {
  pivots: () => [genBars(), n6()],
  alternate: () => [R.pivots(genBars(), n6())],
  labels: () => { const p = R.pivots(genBars(), n6()); return [rnd() < 0.5 ? R.alternate(p) : p] },
  breaks: () => { const b = genBars(); return [b, R.pivots(b, n6()), rnd() < 0.5] },
  structure: () => [genBars(), n6(), pick([0, 0, n6()]), rnd() < 0.5],
  findGaps: () => [genBars()],
  atr: () => [genBars(), n6()],
  supertrend: () => [genBars(), n6(), pick([0.5, 1, 2, 3])],
  macd: () => [genBars(), n6(), n6() + 2, n6()],
  psar: () => [genBars(), pick([0.01, 0.02, 0.05]), pick([0.01, 0.02, 0.05]), pick([0.02, 0.1, 0.2])],
  keltner: () => [genBars(), n6(), n6(), pick([0.5, 1, 2])],
  donchian: () => [genBars(), n6()],
  ichimoku: () => [genBars(), n6(), n6(), ri(1, 10)],
  heikinAshi: () => { const b = genBars(); return [b, rnd() < 0.5 ? null : { open: ri(0, 10), close: ri(0, 10), high: 10, low: 0 }] },
  vwap: () => [genBars()],
  pivotLevels: () => [genBars()],
  dayProfiles: () => [genBars(), ri(1, 30), pick([0, 50, 70, 100])],
  equalLevels: () => { const b = genBars(); return [b, R.pivots(b, n6()), R.atr(b, n6()), pick([0, 0.1, 0.5, 1, 3])] },
  sweeps: () => { const b = genBars(); return [b, R.pivots(b, n6()), R.atr(b, n6()), pick([0, 0.1, 0.25, 1]), ri(0, 4)] },
  orderBlocks: () => { const b = genBars(); return [b, R.pivots(b, n6())] },
  premiumDiscount: () => [genBars(), n6()],
  candleTriggers: () => [genBars(), pick([1, 2, 3]), pick([0, 0.1, 0.5]), pick([1, 3, 10]), pick([2, 5, 20])],  // trend 1 can never fire
  crt: () => [genBars()],
  stoch: () => [genBars(), n6(), n6(), n6()],
  stddev: () => [genBars(), n6()],
  rsi: () => [genBars().map(b => b.close), n6()],
  stochRsi: () => [genBars(), n6(), n6(), n6(), n6()],
  mfi: () => [genBars(), n6()],
  cmf: () => [genBars(), n6()],
  aroon: () => [genBars(), n6()],
  trix: () => [genBars(), n6(), n6()],
  hma: () => [genBars(), ri(1, 16)],
  vwma: () => [genBars(), n6()],
  bbands: () => [genBars(), n6(), pick([0.5, 1, 2])],
}
// C5 indicators: a value on a prefix of the bars equals the value on the whole data (no look-ahead)
const CAUSAL = ['stoch', 'stddev', 'stochRsi', 'mfi', 'cmf', 'aroon', 'trix', 'hma', 'vwma', 'bbands']
const mod = Object.assign({}, S, I)
const clone = x => JSON.parse(JSON.stringify(x))

// shrink: drop bars one at a time, then lower n-type ints, while still failing
function shrink (fails, args) {
  let changed = true
  while (changed) {
    changed = false
    for (let a = 0; a < args.length; a++) {
      if (Array.isArray(args[a])) {
        for (let j = 0; j < args[a].length; j++) {
          const t = args.slice(); t[a] = args[a].filter((_, k) => k !== j)
          if (fails(t)) { args = t; changed = true; j-- }
        }
      } else if (typeof args[a] === 'number' && Number.isInteger(args[a]) && args[a] > 1) {
        const t = args.slice(); t[a] = args[a] - 1
        if (fails(t)) { args = t; changed = true }
      }
    }
  }
  return args
}

const N = +(process.argv[2] || 20000)
let allOk = true
for (const name of Object.keys(genArgs)) {
  const fails = args => { try { return !eq(clone(mod[name](...clone(args))), clone(R[name](...clone(args)))) } catch (e) { return true } }
  let bad = null, k = 0
  for (; k < N && !bad; k++) { const a = genArgs[name](); if (fails(a)) bad = a }
  if (!bad) { console.log(`PASS ${name} ${N}`); continue }
  allOk = false
  const m = shrink(fails, bad)
  let got; try { got = mod[name](...clone(m)) } catch (e) { got = 'THROWS ' + e.message }
  console.log(`FAIL ${name} at case ${k}\n  args: ${JSON.stringify(m)}\n  expected: ${JSON.stringify(R[name](...clone(m)))}\n  got:      ${JSON.stringify(got)}`)
}

// no look-ahead: breaks on a prefix == full breaks filtered to t < L (module's own pivots and breaks)
{
  const fails = ([b, n, w, L]) => {
    const full = S.breaks(b, S.pivots(b, n), w).filter(e => e.t < L)
    const pre = S.breaks(b.slice(0, L), S.pivots(b.slice(0, L), n), w)
    return !eq(clone(full), clone(pre))
  }
  let bad = null
  for (let k = 0; k < N && !bad; k++) { const b = genBars(); const a = [b, n6(), rnd() < 0.5, ri(0, b.length)]; if (fails(a)) bad = a }
  if (!bad) console.log(`PASS breaks-no-lookahead ${N}`)
  else { allOk = false; console.log('FAIL breaks-no-lookahead', JSON.stringify(bad)) }
}
// same property for the full structure() event lists
{
  const fails = ([b, nS, nI, w, L]) => {
    const f = S.structure(b, nS, nI, w), p = S.structure(b.slice(0, L), nS, nI, w)
    return ['swing', 'internal'].some(k => f[k] && !eq(clone(f[k].ev.filter(e => e.t < L)), clone(p[k].ev)))
  }
  let bad = null
  for (let k = 0; k < N && !bad; k++) { const b = genBars(); const a = [b, n6(), pick([0, n6()]), rnd() < 0.5, ri(0, b.length)]; if (fails(a)) bad = a }
  if (!bad) console.log(`PASS structure-no-lookahead ${N}`)
  else { allOk = false; console.log('FAIL structure-no-lookahead', JSON.stringify(bad)) }
}
// same property for smc(): events with t < L, and their later bars (end, broke) only if already seen
{
  const upto = (list, L) => list.filter(e => e.t < L).map(e => Object.fromEntries(Object.entries(e).filter(([k, v]) => !['end', 'broke'].includes(k) || v < L)))
  const fails = ([b, n, k, x, z, L]) => {
    const f = S.smc(b, n, k, x, z, n), p = S.smc(b.slice(0, L), n, k, x, z, n)
    return ['eq', 'sw', 'ob'].some(key => !eq(clone(upto(f[key], L)), clone(p[key])))
  }
  let bad = null
  for (let k = 0; k < N && !bad; k++) {
    const b = genBars(); const a = [b, n6(), pick([0.1, 0.5, 1]), pick([0, 0.25, 1]), ri(0, 4), ri(0, b.length)]
    if (fails(a)) bad = a
  }
  if (!bad) console.log(`PASS smc-no-lookahead ${N}`)
  else { allOk = false; console.log('FAIL smc-no-lookahead', JSON.stringify(bad)) }
}
// triggers: on a prefix, the same ones as on the whole data up to its last bar
{
  const all = b => [...S.candleTriggers(b, 2, 0.1, 3, 5), ...S.doubleTriggers(b, 2, 0.5)]  // short averages: bars are few
  const fails = ([b, L]) => !eq(clone(all(b).filter(e => e.t < L)), clone(all(b.slice(0, L))))
  let bad = null
  for (let k = 0; k < N && !bad; k++) { const b = genBars(); const a = [b, ri(0, b.length)]; if (fails(a)) bad = a }
  if (!bad) console.log(`PASS triggers-no-lookahead ${N}`)
  else { allOk = false; console.log('FAIL triggers-no-lookahead', JSON.stringify(bad)) }
}
// CRT: same property; the range starts before the signal (from < t)
{
  const fails = ([b, L]) => !eq(clone(S.crt(b).filter(e => e.t < L)), clone(S.crt(b.slice(0, L)))) || S.crt(b).some(e => e.from >= e.t)
  let bad = null
  for (let k = 0; k < N && !bad; k++) { const b = genBars(); const a = [b, ri(0, b.length)]; if (fails(a)) bad = a }
  if (!bad) console.log(`PASS crt-no-lookahead ${N}`)
  else { allOk = false; console.log('FAIL crt-no-lookahead', JSON.stringify(bad)) }
}
for (const name of CAUSAL) {
  const fails = ([args, L]) => !eq(clone(I[name](args[0].slice(0, L), ...args.slice(1))), clone(I[name](...args).slice(0, L)))
  let bad = null
  for (let k = 0; k < N && !bad; k++) { const a = genArgs[name](); const c = [a, ri(0, a[0].length)]; if (fails(c)) bad = c }
  if (!bad) console.log(`PASS ${name}-no-lookahead ${N}`)
  else { allOk = false; console.log(`FAIL ${name}-no-lookahead`, JSON.stringify(bad)) }
}
process.exitCode = allOk ? 0 : 1
