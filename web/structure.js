// "Struttura": pivots, HH/HL/LH/LL, BOS and CHoCH on the chart's own timeframe. A descriptive drawing, not a signal.
// Swing pivots, alternation, labels, BOS/CHoCH. Self-check: `node web/structure.js`.
// Only closed bars: the caller drops the forming one. Nothing is known before its confirmation bar.

// Pivot candidates, not alternated: a high with n highs <= on its left and n highs < on its right
// (on a tie the last one wins), known n bars later. [{ i, c: confirmation bar, dir: 1 high / -1 low, price }]
function pivots (bars, n) {
  const out = []
  for (let i = n; i + n < bars.length; i++) {
    let hi = true, lo = true
    for (let k = 1; k <= n && (hi || lo); k++) {
      const l = bars[i - k], r = bars[i + k]
      hi = hi && l.high <= bars[i].high && r.high < bars[i].high
      lo = lo && l.low >= bars[i].low && r.low > bars[i].low
    }
    if (lo) out.push({ i, c: i + n, dir: -1, price: bars[i].low })
    if (hi) out.push({ i, c: i + n, dir: 1, price: bars[i].high })
  }
  return out
}

// Two highs in a row with no low between: the higher stays (lows: the lower; on a tie the later)
function alternate (piv) {
  const out = []
  for (const p of piv) {
    const last = out.at(-1)
    if (!last || last.dir !== p.dir) out.push(p)
    else if (p.dir * (p.price - last.price) >= 0) out[out.length - 1] = p  // on a tie the last one, like pivots()
  }
  return out
}

// HH/LH on highs and HL/LL on lows, each against the previous one of its kind; state 'su' | 'giù' | 'misto'
function labels (piv) {
  const last = {}, sign = {}
  const out = piv.map(p => {
    const prev = last[p.dir]; last[p.dir] = p.price
    if (prev === undefined) return { ...p }
    sign[p.dir] = p.price > prev ? 1 : -1
    return { ...p, label: (sign[p.dir] > 0 ? 'H' : 'L') + (p.dir > 0 ? 'H' : 'L') }
  })
  const s = (sign[1] || 0) + (sign[-1] || 0)
  return { piv: out, state: s === 2 ? 'su' : s === -2 ? 'giù' : 'misto' }
}

// Breaks of the last confirmed high/low (candidates, not alternated, like onde_misure.bos_choch): first close
// (or wick) beyond it, once per level, from its confirmation bar on. Trend = side of the last break; the first break
// only sets it. [{ from: pivot bar, t: break bar, dir, price, kind: 'BOS' | 'CHoCH' }]
function breaks (bars, piv, wick) {
  const lvl = {}, ev = []
  let trend = 0, j = 0
  for (let t = 0; t < bars.length; t++) {
    for (; j < piv.length && piv[j].c <= t; j++) lvl[piv[j].dir] = { ...piv[j], broken: false }
    const b = bars[t]
    for (const d of [1, -1]) {
      const L = lvl[d], x = wick ? (d > 0 ? b.high : b.low) : b.close
      if (!L || L.broken || d * (x - L.price) <= 0) continue
      L.broken = true
      if (trend) ev.push({ from: L.i, t, dir: d, price: L.price, kind: trend === d ? 'BOS' : 'CHoCH' })
      trend = d
    }
  }
  return ev
}

// Both scales. Internal breaks of a pivot that is also a swing pivot are left to the swing scale.
function structure (bars, nSwing, nInt, wick) {
  const scale = n => { const raw = pivots(bars, n); return { raw, ...labels(alternate(raw)), ev: breaks(bars, raw, wick) } }
  const swing = scale(nSwing)
  if (!nInt) return { swing }
  const internal = scale(nInt), same = new Set(swing.raw.map(p => p.i + ':' + p.dir))
  internal.ev = internal.ev.filter(e => !same.has(e.from + ':' + e.dir))
  return { swing, internal }
}

// --- Liquidity, order blocks, premium/discount. a = ATR array, piv = pivots() candidates ---
const atrOf = typeof atr === 'function' ? atr : require('./indicators.js').atr
const ext = (b, d) => d > 0 ? b.high : b.low  // the bar's extreme on side d

// Equal highs (lows): each pivot, at its confirmation, against the previous one of its kind: within k·ATR and no
// extreme between them beyond the level (the further of the two). end = first bar after that goes beyond the level.
// [{ dir, a: earlier pivot bar, b: later pivot bar, t: confirmation bar, price, end? }]
function equalLevels (bars, piv, a, k) {
  const out = [], prev = {}
  for (const p of piv) {
    const q = prev[p.dir], d = p.dir; prev[d] = p
    if (!q || !(Math.abs(p.price - q.price) <= k * a[p.c])) continue  // no ATR yet: NaN, skipped
    const price = d > 0 ? Math.max(p.price, q.price) : Math.min(p.price, q.price)
    let ok = true
    for (let j = q.i + 1; j < p.i && ok; j++) ok = d * (ext(bars[j], d) - price) <= 0
    if (!ok) continue
    const e = { dir: d, a: q.i, b: p.i, t: p.c, price }
    for (let u = p.c + 1; u < bars.length; u++) if (d * (ext(bars[u], d) - price) > 0) { e.end = u; break }
    out.push(e)
  }
  return out
}

// Sweeps: the last confirmed pivot, used once; beyond it by more than x·ATR (bar s), then a close back on the other
// side within z bars of s (s included). [{ dir, from: pivot bar, s, t: return bar, price }]
function sweeps (bars, piv, a, x, z) {
  const out = [], lvl = {}, open = { 1: [], '-1': [] }
  for (let t = 0, j = 0; t < bars.length; t++) {
    for (; j < piv.length && piv[j].c <= t; j++) lvl[piv[j].dir] = piv[j]
    const b = bars[t]
    for (const d of [1, -1]) {
      const L = lvl[d]
      if (L && d * (ext(b, d) - L.price) > x * a[t]) { open[d].push({ from: L.i, s: t, price: L.price }); lvl[d] = null }
      open[d] = open[d].filter(o => {
        if (d * (b.close - o.price) < 0) { out.push({ dir: d, from: o.from, s: o.s, t, price: o.price }); return false }
        return t - o.s < z
      })
    }
  }
  return out
}

// Order blocks: at each close beyond the last confirmed pivot (as breaks(), the first break too), the bar with the
// most extreme opposite side from the pivot (included) to the break (excluded), on a tie the last. Zone = its range.
// broke = first close through the zone (it becomes a breaker), end = first close back beyond the other side.
// [{ dir, i: block bar, t: break bar, top, bottom, broke?, end? }]
function orderBlocks (bars, piv) {
  const out = [], lvl = {}
  for (let t = 0, j = 0; t < bars.length; t++) {
    for (; j < piv.length && piv[j].c <= t; j++) lvl[piv[j].dir] = piv[j]
    for (const d of [1, -1]) {
      const L = lvl[d]
      if (!L || d * (bars[t].close - L.price) <= 0) continue
      lvl[d] = null
      let m = L.i
      for (let u = L.i + 1; u < t; u++) if (d * (ext(bars[u], -d) - ext(bars[m], -d)) <= 0) m = u
      out.push({ dir: d, i: m, t, top: bars[m].high, bottom: bars[m].low })
    }
  }
  for (const o of out) {
    const through = c => o.dir > 0 ? c < o.bottom : c > o.top, back = c => o.dir > 0 ? c > o.top : c < o.bottom
    for (let u = o.t + 1; u < bars.length; u++) {
      const c = bars[u].close
      if (o.broke === undefined) { if (through(c)) o.broke = u } else if (back(c)) { o.end = u; break }
    }
  }
  return out
}

// Premium/discount on the last alternated high and low of scale n. null until both exist
function premiumDiscount (bars, n) {
  const alt = alternate(pivots(bars, n)), hi = alt.findLast(p => p.dir > 0), lo = alt.findLast(p => p.dir < 0)
  if (!hi || !lo) return null
  return { from: Math.min(hi.i, lo.i), t: Math.max(hi.c, lo.c), hi: hi.price, lo: lo.price, mid: (hi.price + lo.price) / 2 }
}

function smc (bars, n, k, x, z, nSwing) {
  const piv = pivots(bars, n), a = atrOf(bars, 14)
  return { eq: equalLevels(bars, piv, a, k), sw: sweeps(bars, piv, a, x, z), ob: orderBlocks(bars, piv), pd: premiumDiscount(bars, nSwing) }
}

// --- Candle triggers. Each on the bar t that completes it; stop = the figure's
// extreme on the other side. [{ t, dir, kind: 'H' | 'E' | '3' | 'W' | 'M', stop }]
function candleTriggers (bars, shadow = 2, doji = 0.1, long = 10, trend = 50) {
  const out = []
  const top = b => Math.max(b.open, b.close), bot = b => Math.min(b.open, b.close), body = b => top(b) - bot(b)
  const side = b => Math.sign(b.close - b.open)
  const mean = (f, t, n) => { let s = 0; for (let i = t - n; i < t; i++) s += f(bars[i]); return s / n }  // of the n bars before t
  for (let t = 1; t < bars.length; t++) {
    const p = bars[t - 1], b = bars[t], q = bars[t - 2], r = p.high - p.low
    for (const d of [1, -1]) {
      const add = (kind, ...xs) => out.push({ t, dir: d, kind, stop: d > 0 ? Math.min(...xs.map(x => x.low)) : Math.max(...xs.map(x => x.high)) })
      // hammer (d=-1: shooting star): long tail on the side -d, the whole body in the third on side d
      const tail = d > 0 ? bot(p) - p.low : p.high - top(p)
      const third = d > 0 ? bot(p) >= p.low + r * 2 / 3 : top(p) <= p.high - r * 2 / 3
      if (side(b) === d) {
        if (r > 0 && tail >= shadow * body(p) && third && d * (b.close - (d > 0 ? top(p) : bot(p))) > 0) add('H', p, b)
        // engulfing: a long body (TA-Lib BodyLong: above the average of the `long` bodies before it) against the trend
        // (candle 1 closes on the far side of the average of the last `trend` closes, its own included)
        // ponytail: float averages, an exact tie with the average can go either way (155 of 181,764 in a test); compare sums in ticks if it ever matters
        if (side(p) === -d && top(b) >= top(p) && bot(b) <= bot(p) && body(b) > body(p) && t >= Math.max(long, trend) &&
          body(b) > mean(body, t, long) && d * (p.close - mean(x => x.close, t, trend)) < 0) add('E', p, b)
        if (q && side(q) === -d && r > 0 && body(p) <= doji * r && d * (b.close - q.open) >= 0) add('3', q, p, b)
      }
    }
  }
  return out
}

// Double bottom W / double top M: the equal lows / highs of §7.1, at the confirmation of the second pivot
function doubleTriggers (bars, n = 5, k = 0.25) {
  return equalLevels(bars, pivots(bars, n), atrOf(bars, 14), k)
    .map(e => ({ t: e.t, dir: -e.dir, kind: e.dir < 0 ? 'W' : 'M', stop: e.price }))
}

// --- CRT, Candle Range Theory. On the bar t that completes it.
// [{ t, dir, kind: 'M2' | 'M3' | 'MM' | 'IB', from, hi, lo }]: dir 1 = the low was taken, target hi; from = first bar of the range
function crt (bars) {
  const out = []
  // 1: b takes the high only and closes inside, -1: the low only, 0: neither (both ends taken do not count)
  const took = (b, H, L) => !(b.close > L && b.close < H) ? 0 : b.high > H && b.low >= L ? 1 : b.low < L && b.high <= H ? -1 : 0
  for (let t = 1; t < bars.length; t++) {
    const b = bars[t], p = bars[t - 1], q = bars[t - 2]
    const add = (kind, from, H, L, s) => { if (s) out.push({ t, dir: -s, kind, from, hi: H, lo: L }) }
    add('M2', t - 1, p.high, p.low, took(b, p.high, p.low))
    if (q) {
      // M3: candle t-1 takes, candle t closes beyond its other end, still inside the range
      const s = took(p, q.high, q.low)
      add('M3', t - 2, q.high, q.low, s > 0 ? +(b.close > q.low && b.close < p.low) : s < 0 ? -(b.close > p.high && b.close < q.high) : 0)
    }
    if (t >= 3) {
      const r = bars.slice(t - 3, t), H = Math.max(...r.map(x => x.high)), L = Math.min(...r.map(x => x.low))
      add('MM', t - 3, H, L, took(b, H, L))
    }
    if (q && p.high <= q.high && p.low >= q.low) add('IB', t - 2, q.high, q.low, took(b, q.high, q.low))
  }
  return out
}

if (typeof module !== 'undefined') module.exports = { pivots, alternate, labels, breaks, structure, equalLevels, sweeps, orderBlocks, premiumDiscount, smc, candleTriggers, doubleTriggers, crt }

// --- Chart: indicator STR. calcParams: N swing, N internal, internal on (1/0), break on the wick (1/0) -----------
if (typeof klinecharts !== 'undefined') {
  let res = null, times = []  // last calculation, read by draw
  klinecharts.registerIndicator({
    name: 'STR', shortName: 'Struttura', calcParams: [50, 5, 1, 0], figures: [],
    calc (list, ind) {
      const [nS, nI, inOn, wick] = ind.calcParams, bars = lastDone(list) ? list : list.slice(0, -1)  // the newest bar may be forming (index.html)
      times = bars.map(b => b.timestamp); res = structure(bars, nS, inOn ? nI : 0, !!wick)
      return list.map(() => ({}))
    },
    draw ({ ctx, indicator, bounding, xAxis, yAxis }) {
      if (!res) return true
      const [up, down] = indicator.styles.lines.map(l => l.color), size = indicator.styles.lines[0].size
      const [nS, nI] = indicator.calcParams, x = i => xAxis.convertTimestampToPixel(times[i]), w = bounding.width
      const text = (s, px, py, color, below) => {
        ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = below ? 'top' : 'bottom'; ctx.fillText(s, px, py + (below ? 3 : -3))
      }
      ctx.font = '10px Azeret Mono, Consolas, monospace'
      for (const [sc, dash] of [[res.internal, [3, 3]], [res.swing, []]]) {
        if (!sc) continue
        ctx.setLineDash(dash); ctx.lineWidth = dash.length ? 1 : size
        for (const e of sc.ev) {
          const x1 = x(e.from), x2 = x(e.t), y = Math.round(yAxis.convertToPixel(e.price)) + .5, color = e.dir > 0 ? up : down
          if (x2 < 0 || x1 > w) continue
          ctx.strokeStyle = color; ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke()
          text(e.kind, (x1 + x2) / 2, y, color, e.dir < 0)
        }
      }
      ctx.setLineDash([])
      for (const p of res.swing.piv) {
        const px = x(p.i)
        if (!p.label || px < 0 || px > w) continue
        text(p.label, px, yAxis.convertToPixel(p.price), p.label[0] === 'H' ? up : down, p.dir < 0)
      }
      // trend of the last confirmed pivots, bottom left
      ctx.fillStyle = OV.fg + 'b3'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'
      ctx.fillText(`Struttura ${nS}: ${res.swing.state}` + (res.internal ? ` · interna ${nI}: ${res.internal.state}` : ''), 8, bounding.height - 6)
      return true
    },
  })

  // Indicator SMC. calcParams: N pivot, equal k·ATR, sweep x·ATR, sweep bars, order blocks shown, N premium/discount,
  // then on/off (1/0): equal highs/lows, sweeps, order blocks, premium/discount
  let r2 = null, t2 = []
  klinecharts.registerIndicator({
    name: 'SMC', shortName: 'Liquidità', calcParams: [10, 0.25, 0.25, 3, 5, 50, 1, 1, 1, 1], figures: [],
    calc (list, ind) {
      const [n, k, x, z, , nS] = ind.calcParams, bars = lastDone(list) ? list : list.slice(0, -1)
      t2 = bars.map(b => b.timestamp); r2 = smc(bars, n, k, x, z, nS)
      return list.map(() => ({}))
    },
    draw ({ ctx, indicator, bounding, xAxis, yAxis }) {
      if (!r2) return true
      const [up, down] = indicator.styles.lines.map(l => l.color), size = indicator.styles.lines[0].size
      const [, , , , m, , onEq, onSw, onOb, onPd] = indicator.calcParams, w = bounding.width
      const x = i => i === undefined ? w : xAxis.convertTimestampToPixel(t2[i]), y = p => Math.round(yAxis.convertToPixel(p)) + .5
      const col = d => d > 0 ? up : down
      const text = (s, px, py, color, align, base) => { ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = base; ctx.fillText(s, px, py) }
      const line = (x1, x2, py, color, dash) => { ctx.setLineDash(dash); ctx.strokeStyle = color; ctx.beginPath(); ctx.moveTo(x1, py); ctx.lineTo(x2, py); ctx.stroke() }
      ctx.font = '10px Azeret Mono, Consolas, monospace'; ctx.lineWidth = size
      if (onPd && r2.pd) {  // two bands from the start of the leg to the right edge
        const { from, hi, lo, mid } = r2.pd, x1 = Math.max(0, x(from)), yh = y(hi), ym = y(mid), yl = y(lo)
        ctx.fillStyle = down + '14'; ctx.fillRect(x1, Math.min(yh, ym), w - x1, Math.abs(ym - yh))
        ctx.fillStyle = up + '14'; ctx.fillRect(x1, Math.min(ym, yl), w - x1, Math.abs(yl - ym))
        line(x1, w, ym, OV.fg + '80', [6, 4])
        text('Premium', w - 4, yh + 3, down, 'right', 'top'); text('50%', w - 4, ym - 2, OV.fg + 'b3', 'right', 'bottom')
        text('Discount', w - 4, yl - 3, up, 'right', 'bottom')
      }
      if (onOb) {  // the last m blocks still alive: order block until broken, then breaker until closed back
        for (const o of r2.ob.filter(o => o.end === undefined).slice(-m)) {
          const br = o.broke !== undefined, x1 = Math.max(0, x(br ? o.broke : o.i)), x2 = x(o.end), color = col(br ? -o.dir : o.dir)
          const yt = y(o.top), yb = y(o.bottom)
          if (x2 < 0 || x1 > w) continue
          ctx.fillStyle = color + (br ? '14' : '29'); ctx.fillRect(x1, yt, x2 - x1, yb - yt)
          ctx.setLineDash(br ? [3, 3] : []); ctx.strokeStyle = color + '99'; ctx.strokeRect(x1, yt, x2 - x1, yb - yt)
          text(br ? 'Breaker' : 'OB', x1 + 4, (yt + yb) / 2, color, 'left', 'middle')
        }
      }
      if (onEq) {
        for (const e of r2.eq) {
          const x1 = x(e.a), x2 = x(e.end), py = y(e.price)
          if (x2 < 0 || x1 > w) continue
          line(x1, x2, py, col(e.dir), [2, 3])
          text(e.dir > 0 ? '=H' : '=L', x(e.b), py + (e.dir > 0 ? -3 : 3), col(e.dir), 'center', e.dir > 0 ? 'bottom' : 'top')
        }
      }
      if (onSw) {  // dotted line from the swept pivot to the close back inside
        for (const e of r2.sw) {
          const x1 = x(e.from), x2 = x(e.t), py = y(e.price), color = col(-e.dir)
          if (x2 < 0 || x1 > w) continue
          line(x1, x2, py, color, [1, 2])
          text('sweep', x2, py + (e.dir > 0 ? -3 : 3), color, 'center', e.dir > 0 ? 'bottom' : 'top')
        }
      }
      ctx.setLineDash([])
      return true
    },
  })

  // Indicator CRT. calcParams: models on/off (1/0) in the order of KINDS. Only a drawing: the backtest
  // of 24/10/2026 found nothing that pays
  const KINDS = ['M2', 'M3', 'MM', 'IB']
  let r3 = [], b3 = []
  klinecharts.registerIndicator({
    name: 'CRT', shortName: 'CRT', calcParams: [0, 1, 0, 1], figures: [],
    calc (list, ind) {
      b3 = lastDone(list) ? list : list.slice(0, -1)
      r3 = crt(b3).filter(e => ind.calcParams[KINDS.indexOf(e.kind)])
      return list.map(() => ({}))
    },
    draw ({ ctx, indicator, bounding, xAxis, yAxis }) {
      const [up, down] = indicator.styles.lines.map(l => l.color), size = indicator.styles.lines[0].size
      const w = bounding.width, x = i => xAxis.convertToPixel(i), y = p => Math.round(yAxis.convertToPixel(p)) + .5
      const shown = r3.filter(e => x(e.t + 5) >= 0 && x(e.from) <= w)
      // range from its first bar to 5 bars after the signal (the backtest's exit); one fill per side, so ranges lying
      // on each other do not add up to a wall of colour
      for (const d of [1, -1]) {
        const side = shown.filter(e => e.dir === d); if (!side.length) continue
        ctx.beginPath(); for (const e of side) ctx.rect(x(e.from), y(e.hi), x(e.t + 5) - x(e.from), y(e.lo) - y(e.hi))
        ctx.fillStyle = (d > 0 ? up : down) + '14'; ctx.fill()
      }
      ctx.lineWidth = size
      const marks = new Map()
      for (const e of shown) {  // target: dashed, on the other end, from the signal on
        const color = e.dir > 0 ? up : down, yt = y(e.dir > 0 ? e.hi : e.lo)
        ctx.setLineDash([4, 3]); ctx.strokeStyle = color; ctx.beginPath(); ctx.moveTo(x(e.t), yt); ctx.lineTo(x(e.t + 5), yt); ctx.stroke()
        const key = e.t + ' ' + e.dir, m = marks.get(key)
        if (m) m.kinds.push(e.kind); else marks.set(key, { e, color, kinds: [e.kind] })
      }
      ctx.setLineDash([])
      // one label per candle and side ("M2 MM"), over the sweep's high or under its low (for M3 the candle before)
      ctx.font = '10px Azeret Mono, Consolas, monospace'; ctx.textAlign = 'center'
      const placed = []  // a label touching one already placed on its side moves further out, as in the Trigger's
      for (const { e, color, kinds } of marks.values()) {
        const near = [b3[e.t], b3[e.t - 1]], tip = e.dir > 0 ? Math.min(...near.map(b => b.low)) : Math.max(...near.map(b => b.high))
        const text = kinds.join(' '), tw = ctx.measureText(text).width, px = x(e.t)
        let py = y(tip) + e.dir * 4
        // ponytail: O(n²) over the visible labels, fine for a few hundred
        while (placed.some(p => p.dir === e.dir && Math.abs(p.x - px) < (p.w + tw) / 2 + 4 && Math.abs(p.y - py) < 12)) py += e.dir * 12
        placed.push({ dir: e.dir, x: px, y: py, w: tw })
        ctx.fillStyle = color; ctx.textBaseline = e.dir > 0 ? 'top' : 'bottom'
        ctx.fillText(text, px, py)
      }
      return true
    },
  })
}

// --- Self-check ------------------------------------------------------------------------------------------
if (typeof module !== 'undefined' && require.main === module) {
  const assert = require('assert')
  const series = (...pts) => pts.slice(1).flatMap((b, k) => Array.from({ length: 20 }, (_, j) => pts[k] + (b - pts[k]) * j / 20)).concat(pts.at(-1))
  const make = c => c.map((x, i) => ({ timestamp: i, open: x, high: x + .5, low: x - .5, close: x }))
  // 1. up-down-up-down 100-110-100-112-98, 20 bars each
  const line = (a, b) => Array.from({ length: 20 }, (_, k) => a + (b - a) * k / 19)
  const tri = make([...line(100, 110), ...line(110, 100), ...line(100, 112), ...line(112, 98)])
  const alt = alternate(pivots(tri, 5))
  assert.deepStrictEqual(alt.map(p => [p.i, p.dir]), [[20, 1], [40, -1], [60, 1]])  // equal highs 19/20, lows 39/40: the last one
  assert.ok(alt.every(p => p.c === p.i + 5))
  // above 110.5 sets the trend up, unmarked; below 99.5 (low at 40) goes against it: CHoCH, at the first close below
  const ev = breaks(tri, pivots(tri, 5), false)
  assert.deepStrictEqual(ev.map(e => [e.kind, e.dir, e.from]), [['CHoCH', -1, 40]])
  assert.ok(tri[ev[0].t].close < 99.5 && tri[ev[0].t - 1].close >= 99.5)
  // 2. rising staircase 100-110-104-116-108-120, then down to 100
  const st = make(series(100, 110, 104, 116, 108, 120, 100))
  const s = structure(st, 5, 0, false).swing
  assert.deepStrictEqual(s.piv.map(p => [p.i, p.label]), [[20, undefined], [40, undefined], [60, 'HH'], [80, 'HL'], [100, 'HH']])
  assert.strictEqual(s.state, 'su')
  // above 110.5: trend up, unmarked; above 116.5 (high at 60): BOS; below 107.5 (low at 80): CHoCH
  assert.deepStrictEqual(s.ev.map(e => [e.kind, e.dir, e.from, e.price]), [['BOS', 1, 60, 116.5], ['CHoCH', -1, 80, 107.5]])
  // wick: the high of 120.5 breaks the BOS level one bar sooner than the close
  assert.ok(structure(st, 5, 0, true).swing.ev[0].t === s.ev[0].t - 1)
  // internal scale: the same pivots as the swing scale leave their breaks to it
  assert.deepStrictEqual(structure(st, 5, 5, false).internal.ev, [])
  // 3. no look-ahead: on every prefix of the data, the same events as on the whole data up to that bar
  for (let L = 1; L <= st.length; L++) {
    const part = st.slice(0, L)
    assert.deepStrictEqual(breaks(part, pivots(part, 5), false), s.ev.filter(e => e.t < L))
    assert.deepStrictEqual(pivots(part, 5), pivots(st, 5).filter(p => p.c < L))
  }
  // 4. equal highs at 110 (bars 20 and 60), taken on the rise to 115
  const eqb = make(series(100, 110, 104, 110, 100, 115)), eqs = equalLevels(eqb, pivots(eqb, 5), atrOf(eqb, 14), 0.1)
  assert.deepStrictEqual(eqs.map(e => [e.dir, e.a, e.b, e.t, e.price]), [[1, 20, 60, 65, 110.5]])
  assert.ok(eqb[eqs[0].end].high > 110.5 && eqb[eqs[0].end - 1].high <= 110.5)
  // 5. sweep: pivot high 110.5 (bar 20), a bar to 112 that closes back at 109.8; and one that closes back a bar later
  const swb = make(series(100, 110, 104)), wick = { timestamp: 41, open: 109, high: 112, low: 108, close: 109.8 }
  const sw = (bars, z) => sweeps(bars, pivots(bars, 5), atrOf(bars, 14), 0.25, z)
  assert.deepStrictEqual(sw([...swb, wick], 3), [{ dir: 1, from: 20, s: 41, t: 41, price: 110.5 }])
  const late = [...swb, { ...wick, close: 111 }, { ...wick, timestamp: 42, high: 111, close: 110 }]
  assert.deepStrictEqual(sw(late, 0), [])
  assert.deepStrictEqual(sw(late, 3).map(e => [e.s, e.t]), [[41, 42]])
  // 6. order block: the staircase breaks 110.5 at bar 51; lowest low from the pivot (20) to there is bar 40.
  // The fall to 100 closes below it: breaker
  const obs = orderBlocks(st, pivots(st, 5))
  assert.deepStrictEqual(obs[0], { dir: 1, i: 40, t: 51, top: 104.5, bottom: 103.5, broke: obs[0].broke })
  assert.ok(st[obs[0].broke].close < 103.5 && st[obs[0].broke - 1].close >= 103.5)
  // 7. premium/discount on the last high (bar 100, 120.5) and low (bar 80, 107.5)
  assert.deepStrictEqual(premiumDiscount(st, 5), { from: 80, t: 105, hi: 120.5, lo: 107.5, mid: 114 })
  // 8. no look-ahead: on a prefix, the same events up to its last bar, and what happens later is not known yet
  const upto = (list, L) => list.filter(e => e.t < L).map(e => Object.fromEntries(Object.entries(e).filter(([k, v]) => !['end', 'broke'].includes(k) || v < L)))
  const all = smc(eqb, 5, 0.1, 0.25, 3, 5)
  for (let L = 1; L <= eqb.length; L++) {
    const p = smc(eqb.slice(0, L), 5, 0.1, 0.25, 3, 5)
    for (const k of ['eq', 'sw', 'ob']) assert.deepStrictEqual(p[k], upto(all[k], L))
  }
  // 9. candle triggers. c(open, high, low, close)
  const c = (open, high, low, close) => ({ timestamp: 0, open, high, low, close })
  const kinds = bars => candleTriggers(bars).map(e => [e.t, e.dir, e.kind, e.stop])
  // hammer: body 9.5-10, tail to 8 (4 bodies), then a bullish close above 10; stop at the hammer's low
  assert.deepStrictEqual(kinds([c(10, 10.2, 8, 9.5), c(9.6, 10.6, 9.5, 10.5)]), [[1, 1, 'H', 8]])
  // same close at the hammer's body top: no continuation
  assert.deepStrictEqual(kinds([c(10, 10.2, 8, 9.5), c(9.6, 10.6, 9.5, 10)]), [])
  // engulfing needs 50 candles before it: two candles alone are not one
  assert.deepStrictEqual(kinds([c(10, 12, 7, 9), c(8.9, 10.5, 8.5, 10.2)]), [])
  // 50 falling bearish candles (body 10, the last one 1510 -> 1500, low 1490), then a bullish body of 30 over the last
  // body (the wick of the first candle below the second's does not matter); and the bearish mirror after a rise
  const fall = n => Array.from({ length: n }, (_, i) => c(2000 - 10 * i, 2010 - 10 * i, 1980 - 10 * i, 1990 - 10 * i))
  const rise = n => Array.from({ length: n }, (_, i) => c(2000 + 10 * i, 2020 + 10 * i, 1990 + 10 * i, 2010 + 10 * i))
  assert.deepStrictEqual(kinds([...fall(50), c(1500, 1540, 1495, 1530)]), [[50, 1, 'E', 1490]])
  assert.deepStrictEqual(kinds([...rise(50), c(2500, 2505, 2460, 2470)]), [[50, -1, 'E', 2510]])
  const eng = c(1500, 1540, 1495, 1530), E50 = [[50, 1, 'E', 1490]]
  // equal bodies of 30 (long, in a downtrend): not engulfing
  assert.deepStrictEqual(kinds([...fall(49), c(1510, 1520, 1470, 1480), c(1480, 1515, 1475, 1510)]), [])
  // the defaults the page uses. 49 candles before it are not enough
  assert.deepStrictEqual(kinds([...fall(49), c(1510, 1550, 1505, 1540)]), [])
  // 10 bodies: a body of 250 on the 10th candle before (bar 40) lifts the average to 34, on the 11th it does not count
  const big = i => fall(50).map((b, j) => j === i ? c(b.close + 250, b.close + 260, b.low, b.close) : b)
  assert.deepStrictEqual(kinds([...big(40), eng]), [])
  assert.deepStrictEqual(kinds([...big(39), eng]), E50)
  // 50 closes: a very low close on the 50th candle before pulls the average under candle 1; on the 51st it is out
  const low0 = c(2000, 2010, -11020, -11010)
  assert.deepStrictEqual(kinds([low0, ...fall(50).slice(1), eng]), [])
  assert.deepStrictEqual(kinds([low0, ...fall(50), eng]), [[51, 1, 'E', 1490]])
  // body 5 over a body of 2, but the last 10 bodies average 9.2: not long, no engulfing
  assert.deepStrictEqual(kinds([...fall(49), c(1510, 1520, 1490, 1508), c(1508, 1516, 1500, 1513)]), [])
  // a long bullish body over a bearish one at the top of a rise: against no downtrend, no engulfing
  assert.deepStrictEqual(kinds([...rise(49), c(2490, 2495, 2475, 2480), c(2480, 2520, 2475, 2510)]), [])
  // bearish, doji (body 0.1 of range 1), bullish closing at the first one's open: '3' (no E: the doji is bullish)
  assert.deepStrictEqual(kinds([c(10, 10.1, 8.9, 9), c(9, 9.5, 8.5, 9.1), c(9.1, 10.2, 9, 10)]), [[2, 1, '3', 8.5]])
  // shooting star (bearish hammer) then a bearish close below its body
  assert.deepStrictEqual(kinds([c(10, 12, 9.9, 10.4), c(10.3, 10.4, 9.5, 9.6)]), [[1, -1, 'H', 12]])
  // 10. W: two equal lows at 100 (bars 20 and 60), known 5 bars after the second
  const wb = make(series(110, 100, 106, 100, 112))
  assert.deepStrictEqual(doubleTriggers(wb, 5, 0.25).map(e => [e.t, e.dir, e.kind, e.stop]), [[65, 1, 'W', 99.5]])
  // 11. CRT. Range 10-12; a candle up to 12.5 closing at 11.5 takes the high: M2, bearish, target 10
  const k = bars => crt(bars).map(e => [e.t, e.dir, e.kind, e.from, e.hi, e.lo])
  const R0 = c(11, 12, 10, 11.2)
  assert.deepStrictEqual(k([R0, c(11.2, 12.5, 10.5, 11.5)]), [[1, -1, 'M2', 0, 12, 10]])
  // closing at the high (12) is not inside; taking both ends (low 9.9) does not count; the low taken: bullish
  assert.deepStrictEqual(k([R0, c(11.2, 12.5, 10.5, 12)]), [])
  assert.deepStrictEqual(k([R0, c(11.2, 12.5, 9.9, 11.5)]), [])
  assert.deepStrictEqual(k([R0, c(11, 11.5, 9.5, 10.5)]), [[1, 1, 'M2', 0, 12, 10]])
  // touching the other end (low 10, high 12) is not taking it
  assert.deepStrictEqual(k([R0, c(11.2, 12.5, 10, 11.5)]), [[1, -1, 'M2', 0, 12, 10]])
  assert.deepStrictEqual(k([R0, c(11, 12, 9.5, 10.5)]), [[1, 1, 'M2', 0, 12, 10]])
  // bullish M3: candle 2 takes the low (high 11.2), candle 3 closes at 11.5; at 12 (the range's high) it does not confirm
  const lowTaken = c(10.8, 11.2, 9.5, 10.5)
  assert.deepStrictEqual(k([R0, lowTaken, c(10.5, 11.8, 10.4, 11.5)]), [[1, 1, 'M2', 0, 12, 10], [2, 1, 'M3', 0, 12, 10]])
  assert.deepStrictEqual(k([R0, lowTaken, c(10.5, 12, 10.4, 12)]).filter(e => e[2] === 'M3'), [])
  // M3: candle 2 takes the high (low 10.8), candle 3 closes at 10.5, under 10.8 and over 10. Candle 2 is an M2 itself;
  // candle 3 closes under candle 2, so it is no M2 against it
  assert.deepStrictEqual(k([R0, c(11.2, 12.5, 10.8, 11.5), c(11.5, 11.6, 10.4, 10.5)]),
    [[1, -1, 'M2', 0, 12, 10], [2, -1, 'M3', 0, 12, 10]])
  // closing at 10.8 (the low of candle 2) does not confirm; closing at 9.9 is out of the range
  assert.deepStrictEqual(k([R0, c(11.2, 12.5, 10.8, 11.5), c(11.5, 11.6, 10.8, 10.8)]).filter(e => e[2] === 'M3'), [])
  assert.deepStrictEqual(k([R0, c(11.2, 12.5, 10.8, 11.5), c(11.5, 11.6, 9.8, 9.9)]).filter(e => e[2] === 'M3'), [])
  // IB: candle 2 inside candle 1 (11-11.5), candle 3 takes candle 1's low (9.8) and closes at 10.6. M2 against candle 2
  // does not count (it closes outside candle 2): only IB
  assert.deepStrictEqual(k([R0, c(11.1, 11.5, 11, 11.3), c(11.3, 11.6, 9.8, 10.6)]), [[2, 1, 'IB', 0, 12, 10]])
  // a high (12) or a low (10) equal to candle 1's is still inside
  assert.deepStrictEqual(k([R0, c(11.1, 12, 11, 11.3), c(11.3, 11.6, 9.8, 10.6)]), [[2, 1, 'IB', 0, 12, 10]])
  assert.deepStrictEqual(k([R0, c(11.1, 11.5, 10, 11.3), c(11.3, 11.6, 9.8, 10.6)]), [[2, 1, 'IB', 0, 12, 10]])
  // MM: 3 candles 10-12, 10.5-13, 9-11 (range 9-13); the 4th up to 13.5, low 10, closing at 12: MM only
  // (against candle 3 alone it takes the high 11 but closes above it)
  assert.deepStrictEqual(k([R0, c(11, 13, 10.5, 12), c(11, 11, 9, 10), c(10, 13.5, 10, 12)]), [[3, -1, 'MM', 0, 13, 9]])
  // with 2 candles before it is not MM: the same last candle on 2 candles is nothing
  assert.deepStrictEqual(k([c(11, 13, 10.5, 12), c(11, 11, 9, 10), c(10, 13.5, 10, 12)]), [])
  // a high of 14 on the 4th candle before does not count: the range is still 9-13
  assert.deepStrictEqual(k([c(11, 14, 10, 11), R0, c(11, 13, 10.5, 12), c(11, 11, 9, 10), c(10, 13.5, 10, 12)]), [[4, -1, 'MM', 1, 13, 9]])
  console.log('ok structure')
}
