// Our own indicators: fair value gaps on several timeframes, intraday levels, VWAP.
// Pure functions first (self-check: `node web/indicators.js`), chart code at the bottom.

const FVG_TFS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d']
// Forex trading sessions in their own city's clock, so daylight saving time is handled by the browser.
// The fifth field marks the ones off by default: Sydney and COMEX (New York gold futures, the old floor hours)
const SESSIONS = [['Sydney', 'Australia/Sydney', '08:00', '17:00', true], ['Asia', 'Asia/Tokyo', '09:00', '18:00'], ['Londra', 'Europe/London', '08:00', '17:00'],
  ['COMEX', 'America/New_York', '08:20', '13:30', true], ['NY', 'America/New_York', '08:00', '17:00']]
// filled by index.html, drawn by the indicators below. fvgColors: [up, down] or null (theme); hide: level groups not drawn
// cmp: { name, bars } of the compared symbol, or null
const EXTRA = { fvg: [], levels: [], pivots: [], vpBars: [], trg: [], fvgColors: null, hide: [], cmp: null, pos: [] }

// Gaps still valid in a list of closed bars (oldest first), on the bars' own timeframe.
// Bullish gap: bar i low above bar i-2 high. Bearish: bar i high below bar i-2 low.
// A gap keeps its size until a candle closes beyond its far edge: wicks do not count.
// A forming bar must not be passed: it neither makes nor closes a gap.
function findGaps (bars) {
  let gaps = []
  for (let i = 2; i < bars.length; i++) {
    const b = bars[i]
    gaps = gaps.filter(g => g.dir > 0 ? b.close >= g.bottom : b.close <= g.top)
    const a = bars[i - 2], t = bars[i - 1].timestamp
    if (b.low > a.high) gaps.push({ dir: 1, bottom: a.high, top: b.low, t })
    else if (b.high < a.low) gaps.push({ dir: -1, bottom: b.high, top: a.low, t })
  }
  return gaps
}

// Yesterday, this day's open and last week, from daily bars (days and weeks of the data source's clock).
// done: the newest bar has ended (market closed): it is "yesterday" and there is no open of today
function priorLevels (d1, done = false) {
  if (d1.length < (done ? 1 : 2)) return []
  const week = ts => Math.floor((ts / 864e5 + 3) / 7)  // day 0 (1/1/1970) was a Thursday: weeks start on Monday
  const prev = d1.at(done ? -1 : -2), ref = d1.at(-1).timestamp, pw = d1.filter(b => week(b.timestamp) === week(ref) - 1)
  const out = [
    { label: 'Ieri max', value: prev.high, t: prev.timestamp, kind: 'day' },
    { label: 'Ieri min', value: prev.low, t: prev.timestamp, kind: 'day' },
  ]
  if (!done) out.push({ label: 'Apertura', value: d1.at(-1).open, t: ref, kind: 'open' })
  if (pw.length) out.push(
    { label: 'Sett. max', value: Math.max(...pw.map(b => b.high)), t: pw[0].timestamp, kind: 'week' },
    { label: 'Sett. min', value: Math.min(...pw.map(b => b.low)), t: pw[0].timestamp, kind: 'week' })
  return out
}

// UTC time of a wall-clock time in a time zone
function zoneTime (zone, y, m, d, hm) {
  const [h, mi] = hm.split(':').map(Number), guess = Date.UTC(y, m - 1, d, h, mi)
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    .formatToParts(guess).filter(x => x.type !== 'literal').map(x => [x.type, +x.value]))
  return guess - (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - guess)
}

// High and low of the latest session of each market that has bars (the current one, if open).
// off: data clock minus UTC (0 for Binance, the broker's offset for MT5). A session ending before it starts ends the next day.
function sessionLevels (bars, off, now, sessions = SESSIONS) {
  const out = []
  for (const [name, zone, from, to] of sessions) {
    const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now).split('-').map(Number)
    for (let k = 0; k < 5; k++) {  // today, or the last day with bars (weekends have none)
      const day = new Date(Date.UTC(y, m - 1, d - k)), args = [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()]
      const start = zoneTime(zone, ...args, from), end = zoneTime(zone, ...args, to) + (to <= from ? 864e5 : 0)
      if (start > now) continue
      const inside = bars.filter(b => b.timestamp >= start + off && b.timestamp < end + off)
      if (!inside.length) continue
      // end: until then the live price can still push the level (index.html, tick)
      out.push({ label: name + ' max', value: Math.max(...inside.map(b => b.high)), t: start + off, kind: 'session', group: name, end, dir: 1 },
        { label: name + ' min', value: Math.min(...inside.map(b => b.low)), t: start + off, kind: 'session', group: name, end, dir: -1 })
      break
    }
  }
  return out
}

// VWAP that starts again every day (day of the data source's clock)
function vwap (bars, daily = true) {  // daily false: one run from the first bar (anchored VWAP)
  let day = null, pv = 0, v = 0
  return bars.map(b => {
    const d = daily ? Math.floor(b.timestamp / 864e5) : 0
    if (d !== day) { day = d; pv = 0; v = 0 }
    pv += (b.high + b.low + b.close) / 3 * (b.volume || 0); v += b.volume || 0
    return { vwap: v ? pv / v : undefined }
  })
}

// Classic floor pivots of today, from yesterday's daily bar (the newest bar is today's, still forming).
// done: the newest bar has ended (market closed): the pivots of the next day, drawn from that bar
function pivotLevels (d1, done = false) {
  if (d1.length < (done ? 1 : 2)) return []
  const { high: H, low: L, close: C } = d1.at(done ? -1 : -2), P = (H + L + C) / 3, t = d1.at(-1).timestamp
  return [['R3', H + 2 * (P - L)], ['R2', P + H - L], ['R1', 2 * P - L], ['P', P], ['S1', 2 * P - H], ['S2', P - H + L], ['S3', L - 2 * (H - P)]]
    .map(([label, value]) => ({ label, value, t, kind: 'pivot' }))
}

// Average true range, Wilder's smoothing: undefined for the first n-1 bars, then the average of n, then smoothed
function atr (bars, n) {
  let sum = 0, a
  return bars.map((b, i) => {
    const pc = bars[i - 1]?.close, tr = pc === undefined ? b.high - b.low : Math.max(b.high, pc) - Math.min(b.low, pc)
    if (i < n) { sum += tr; return i === n - 1 ? (a = sum / n) : undefined }
    return (a = (a * (n - 1) + tr) / n)
  })
}
// Exponential average seeded with the simple average of the first n values; undefined before them (and skipped)
function ema (vals, n) {
  let e, sum = 0, k = 0
  return vals.map(v => {
    if (v === undefined) return undefined
    if (++k < n) { sum += v; return undefined }
    return (e = k === n ? (sum + v) / n : e + 2 / (n + 1) * (v - e))
  })
}

// MACD: DIF = fast EMA - slow EMA of the close, DEA = EMA of DIF, histogram = DIF - DEA (Appel's; the library's
// was twice that, the Chinese convention)
function macd (bars, fast, slow, sig) {
  const f = ema(bars.map(b => b.close), fast), s = ema(bars.map(b => b.close), slow)
  const dif = f.map((x, i) => x === undefined || s[i] === undefined ? undefined : x - s[i]), dea = ema(dif, sig)
  return dif.map((d, i) => d === undefined ? {} : dea[i] === undefined ? { dif: d } : { dif: d, dea: dea[i], macd: d - dea[i] })
}

// Parabolic SAR (Wilder). The SAR of bar i comes from bar i-1: SAR += AF × (EP - SAR), never beyond the two bars
// before. A bar through it reverses: SAR = the old extreme, AF back to start. A new extreme: AF + step, up to max.
// First trend from the first two closes. start, step, max as fractions (0.02, 0.02, 0.2)
function psar (bars, start, step, max) {
  const out = bars.map(() => ({}))
  if (bars.length < 2) return out
  let up = bars[1].close >= bars[0].close, sar = up ? bars[0].low : bars[0].high, ep = up ? bars[0].high : bars[0].low, af = start
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i], p = bars[i - 1], q = bars[i - 2] || p
    if (i > 1) sar += af * (ep - sar)
    sar = up ? Math.min(sar, p.low, q.low) : Math.max(sar, p.high, q.high)
    if (up ? b.low < sar : b.high > sar) {
      sar = up ? Math.max(ep, b.high) : Math.min(ep, b.low); up = !up; ep = up ? b.high : b.low; af = start
    } else if (up ? b.high > ep : b.low < ep) { ep = up ? b.high : b.low; af = Math.min(af + step, max) }
    out[i] = { sar, up }
  }
  return out
}

// Highest high and lowest low of the n bars ending at i, or null if there are not n yet
function range (bars, i, n) {
  if (i < n - 1) return null
  let hi = -Infinity, lo = Infinity
  for (let k = i - n + 1; k <= i; k++) { hi = Math.max(hi, bars[k].high); lo = Math.min(lo, bars[k].low) }
  return [hi, lo]
}

// Supertrend: one line below the price while the trend is up, above it while down
function supertrend (bars, n, mult) {
  const a = atr(bars, n)
  let fu, fl, dir = 1
  return bars.map((b, i) => {
    if (a[i] === undefined) return {}
    const mid = (b.high + b.low) / 2, up = mid + mult * a[i], lo = mid - mult * a[i], pc = bars[i - 1]?.close
    const first = fu === undefined
    fu = first || up < fu || pc > fu ? up : fu
    fl = first || lo > fl || pc < fl ? lo : fl
    if (dir > 0 && b.close < fl) dir = -1
    else if (dir < 0 && b.close > fu) dir = 1
    return dir > 0 ? { up: fl } : { dn: fu }
  })
}

// Keltner channel: EMA of the close, plus and minus mult times the ATR
function keltner (bars, n, nAtr, mult) {
  const a = atr(bars, nAtr), k = 2 / (n + 1)
  let e
  return bars.map((b, i) => {
    e = e === undefined ? b.close : e + k * (b.close - e)
    return i < n - 1 || a[i] === undefined ? {} : { up: e + mult * a[i], mid: e, dn: e - mult * a[i] }
  })
}

// Donchian channel: highest high and lowest low of the last n bars
function donchian (bars, n) {
  return bars.map((_, i) => { const r = range(bars, i, n); return r ? { up: r[0], mid: (r[0] + r[1]) / 2, dn: r[1] } : {} })
}

// Ichimoku. Spans a and b are kept on the bar they are computed from: the chart draws them `shift` bars later
// (the cloud reaches into the future). Chikou: the close of `shift` bars later, drawn on this bar.
function ichimoku (bars, nT, nK, nB) {
  const mid = (i, n) => { const r = range(bars, i, n); return r ? (r[0] + r[1]) / 2 : undefined }
  return bars.map((b, i) => {
    const tenkan = mid(i, nT), kijun = mid(i, nK), spanB = mid(i, nB)
    return { tenkan, kijun, chikou: bars[i + nK]?.close, spanA: tenkan === undefined || kijun === undefined ? undefined : (tenkan + kijun) / 2, spanB }
  })
}

// Heikin Ashi candles. prev: the Heikin Ashi candle before the first bar, if known
function heikinAshi (bars, prev) {
  return bars.map(b => {
    const close = (b.open + b.high + b.low + b.close) / 4, open = prev ? (prev.open + prev.close) / 2 : (b.open + b.close) / 2
    return (prev = { ...b, open, close, high: Math.max(b.high, open, close), low: Math.min(b.low, open, close) })
  })
}

// Volume profile of each day (day = floor(ts / 1 day): UTC on Binance, broker midnight on MT5, like VWAP).
// Each bar's volume is spread over the price rows it covers, in proportion; buying = close >= open.
// POC = row with most volume; value area = va% of the volume, grown from the POC toward the bigger neighbour.
function dayProfiles (bars, rows, va) {
  const days = new Map()
  for (const b of bars) { const d = Math.floor(b.timestamp / 864e5); days.has(d) ? days.get(d).push(b) : days.set(d, [b]) }
  return [...days].map(([d, list]) => ({ t: d * 864e5, ...rangeProfile(list, rows, va) }))
}
// Volume profile of any list of bars (the fixed range tool uses it directly)
function rangeProfile (list, rows, va) {
  const lo = Math.min(...list.map(b => b.low)), hi = Math.max(...list.map(b => b.high)), step = (hi - lo) / rows || 1
  const up = Array(rows).fill(0), dn = Array(rows).fill(0), row = p => Math.min(rows - 1, Math.floor((p - lo) / step))
  for (const b of list) {
    const side = b.close >= b.open ? up : dn
    if (b.high === b.low) { side[row(b.low)] += b.volume; continue }
    for (let i = row(b.low); i <= row(b.high); i++) {
      const part = Math.min(b.high, lo + (i + 1) * step) - Math.max(b.low, lo + i * step)
      if (part > 0) side[i] += b.volume * part / (b.high - b.low)
    }
  }
  const tot = up.map((u, i) => u + dn[i]), all = tot.reduce((a, v) => a + v, 0), poc = tot.indexOf(Math.max(...tot))
  let a = poc, z = poc, sum = tot[poc]
  while (sum < all * va / 100 && (a > 0 || z < rows - 1)) {
    const below = a > 0 ? tot[a - 1] : -1, above = z < rows - 1 ? tot[z + 1] : -1
    sum += above >= below ? tot[++z] : tot[--a]
  }
  return { lo, step, up, dn, poc, val: a, vah: z }  // val, vah: first and last row of the value area
}

// --- Oscillators and averages added in C5 (public formulas; each value uses only its bar and the ones before) ---
// Window of the n values ending at i, or null if one is missing
const win = (vals, i, n) => { if (i < n - 1) return null; const w = vals.slice(i - n + 1, i + 1); return w.some(v => v === undefined) ? null : w }
const sum = w => w.reduce((a, v) => a + v, 0)
const sma = (vals, n) => vals.map((_, i) => { const w = win(vals, i, n); return w ? sum(w) / n : undefined })
const wma = (vals, n) => vals.map((_, i) => { const w = win(vals, i, n); return w ? sum(w.map((v, k) => v * (k + 1))) / (n * (n + 1) / 2) : undefined })
const sd = w => { const m = sum(w) / w.length; return Math.sqrt(sum(w.map(v => (v - m) ** 2)) / w.length) }  // population, as Bollinger
// Position of v in [lo, hi] as 0..100; a flat range gives the middle. Flat includes rounding noise: an RSI that does
// not move can come out a few units in the last decimal apart, and would jump to 0 or 100
const pos100 = (v, lo, hi) => hi - lo > 1e-9 * Math.max(1, Math.abs(hi)) ? 100 * (v - lo) / (hi - lo) : 50

// Stochastic (Lane): raw %K = where the close sits in the range of the last n bars; %K = its k-bar average, %D = %K's d-bar average
function stoch (bars, n, k, d) {
  const raw = bars.map((b, i) => { const r = range(bars, i, n); return r ? pos100(b.close, r[1], r[0]) : undefined })
  const K = sma(raw, k), D = sma(K, d)
  return K.map((v, i) => ({ k: v, d: D[i] }))
}
// Standard deviation of the close over n bars
function stddev (bars, n) {
  const c = bars.map(b => b.close)
  return c.map((_, i) => { const w = win(c, i, n); return { sd: w ? sd(w) : undefined } })
}
// RSI, Wilder: first average of n changes is simple, then smoothed. No losses: 100; no moves at all: 50
function rsi (vals, n) {
  let g = 0, l = 0
  return vals.map((v, i) => {
    if (!i) return undefined
    const ch = v - vals[i - 1], up = Math.max(ch, 0), dn = Math.max(-ch, 0)
    if (i < n) { g += up; l += dn; return undefined }
    if (i === n) { g = (g + up) / n; l = (l + dn) / n } else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n }
    return l ? 100 - 100 / (1 + g / l) : g ? 100 : 50
  })
}
// Stochastic RSI: the stochastic of the RSI over nSt values, then smoothed like the stochastic
function stochRsi (bars, nRsi, nSt, k, d) {
  const r = rsi(bars.map(b => b.close), nRsi)
  const raw = r.map((_, i) => { const w = win(r, i, nSt); return w ? pos100(r[i], Math.min(...w), Math.max(...w)) : undefined })
  const K = sma(raw, k), D = sma(K, d)
  return K.map((v, i) => ({ k: v, d: D[i] }))
}
// Money flow index: RSI built on typical price × volume. Money flows up when the typical price rises, down when it falls
function mfi (bars, n) {
  const tp = bars.map(b => (b.high + b.low + b.close) / 3)
  const flow = bars.map((b, i) => i ? (tp[i] > tp[i - 1] ? 1 : tp[i] < tp[i - 1] ? -1 : 0) * tp[i] * (b.volume || 0) : undefined)
  return flow.map((_, i) => {
    const w = win(flow, i, n); if (!w) return {}
    const p = sum(w.filter(v => v > 0)), m = -sum(w.filter(v => v < 0))
    return { mfi: m ? 100 - 100 / (1 + p / m) : p ? 100 : 50 }
  })
}
// Chaikin money flow: volume weighted by where the close sits in the bar (-1 at the low, +1 at the high), over n bars
function cmf (bars, n) {
  const mv = bars.map(b => (b.high > b.low ? (2 * b.close - b.low - b.high) / (b.high - b.low) : 0) * (b.volume || 0))
  const v = bars.map(b => b.volume || 0)
  return bars.map((_, i) => { const a = win(mv, i, n), w = win(v, i, n); return { cmf: a ? (sum(w) ? sum(a) / sum(w) : 0) : undefined } })
}
// Aroon: how recent the highest high and lowest low of the last n+1 bars are, 100 = this bar. Ties: the most recent
function aroon (bars, n) {
  return bars.map((_, i) => {
    if (i < n) return {}
    let h = i, l = i
    for (let j = i - 1; j >= i - n; j--) { if (bars[j].high > bars[h].high) h = j; if (bars[j].low < bars[l].low) l = j }
    return { up: 100 * (n - (i - h)) / n, dn: 100 * (n - (i - l)) / n }
  })
}
// TRIX: one-bar % change of a triple EMA of the close; signal = EMA of TRIX
function trix (bars, n, sig) {
  const e = ema(ema(ema(bars.map(b => b.close), n), n), n)
  const t = e.map((v, i) => v === undefined || e[i - 1] === undefined || !e[i - 1] ? undefined : 100 * (v / e[i - 1] - 1)), s = ema(t, sig)
  return t.map((v, i) => ({ trix: v, sig: s[i] }))
}
// Hull moving average: WMA over √n bars of (2 × WMA(n/2) − WMA(n))
function hma (bars, n) {
  const c = bars.map(b => b.close), a = wma(c, Math.max(1, Math.floor(n / 2))), b = wma(c, n)
  const diff = a.map((v, i) => v === undefined || b[i] === undefined ? undefined : 2 * v - b[i])
  return wma(diff, Math.max(1, Math.round(Math.sqrt(n)))).map(v => ({ hma: v }))
}
// Volume-weighted moving average of the close; no volume in the window: no value
function vwma (bars, n) {
  return bars.map((_, i) => {
    const w = i >= n - 1 ? bars.slice(i - n + 1, i + 1) : null, v = w && sum(w.map(b => b.volume || 0))
    return { vwma: v ? sum(w.map(b => b.close * (b.volume || 0))) / v : undefined }
  })
}
// Bollinger %B (where the close sits between the bands, 0..1; flat bands: 0.5) and width ((upper − lower) / middle)
function bbands (bars, n, mult) {
  const c = bars.map(b => b.close)
  return c.map((v, i) => {
    const w = win(c, i, n); if (!w) return {}
    const m = sum(w) / n, up = m + mult * sd(w), dn = m - mult * sd(w)
    return { pb: up > dn ? (v - dn) / (up - dn) : 0.5, bw: m ? (up - dn) / m : undefined }
  })
}

if (typeof module !== 'undefined') module.exports = { findGaps, dayProfiles, rangeProfile, priorLevels, zoneTime, sessionLevels, vwap, pivotLevels, atr, ema, macd, psar, supertrend, keltner, donchian, ichimoku, heikinAshi,
  stoch, stddev, rsi, stochRsi, mfi, cmf, aroon, trix, hma, vwma, bbands }

// --- Chart ----------------------------------------------------------------------------
if (typeof klinecharts !== 'undefined') {
  const FONT = '10px Azeret Mono, Consolas, monospace'
  // Right-aligned at x, on a plate so candles and zones do not hide it. The words are in the text colour (a red or
  // green word on a tinted zone was unreadable); the colour of the level or zone is the small bar on the left
  const label = (ctx, text, x, y, color) => {
    ctx.font = FONT; x -= OV.pad || 0  // OV.pad: room for the price scale while it shows
    const w = ctx.measureText(text).width + 13
    ctx.fillStyle = OV.card; ctx.beginPath(); ctx.roundRect(x - w, y - 7, w, 14, 4); ctx.fill()
    ctx.fillStyle = color; ctx.fillRect(x - w + 4, y - 4, 2, 8)
    ctx.fillStyle = OV.fg; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(text, x - 4, y)
  }
  const tfName = k => /[sm]$/.test(k) ? k : k.toUpperCase()
  const xOf = (xAxis, t) => Math.max(0, xAxis.convertTimestampToPixel(t))
  const blank = list => list.map(() => ({}))
  const stack = items => {  // labels sorted top to bottom, each pushed below the one above it
    items.sort((a, b) => a.y - b.y).forEach((l, i) => { if (i) l.y = Math.max(l.y, items[i - 1].y + 15) })
    return items
  }

  klinecharts.registerIndicator({
    name: 'FVG', shortName: 'FVG', zLevel: -1, figures: [], calc: blank,
    draw ({ ctx, bounding, xAxis, yAxis }) {
      const right = bounding.width, boxes = []
      for (const g of EXTRA.fvg) {
        const x = xOf(xAxis, g.t), y1 = yAxis.convertToPixel(g.top), y2 = yAxis.convertToPixel(g.bottom)
        if (x >= right || Math.max(y1, y2) < 0 || Math.min(y1, y2) > bounding.height) continue
        const [up, down] = EXTRA.fvgColors || [OV.up, OV.down]
        boxes.push({ g, x, top: Math.min(y1, y2), h: Math.max(Math.abs(y2 - y1), 1), y: (y1 + y2) / 2, color: g.dir > 0 ? up : down })
      }
      // zLevel -1 paints boxes under the candles; the labels go on top of everything
      const under = ctx.globalCompositeOperation
      ctx.globalCompositeOperation = 'source-over'
      // One label per run of zones of a side closer than a label's height: "▲ 1m 5m" instead of a column of "▲ 1m"
      const runs = []
      for (const dir of [1, -1]) {
        let run = null
        for (const b of boxes.filter(b => b.g.dir === dir).sort((p, q) => p.y - q.y)) {
          if (run && b.y - run.last < 15) { run.tfs.add(b.g.tf); run.last = b.y } else runs.push(run = { dir, color: b.color, tfs: new Set([b.g.tf]), first: b.y, last: b.y })
        }
      }
      for (const r of stack(runs.map(r => ({ ...r, y: (r.first + r.last) / 2 })))) {
        label(ctx, (r.dir > 0 ? '▲ ' : '▼ ') + FVG_TFS.filter(k => r.tfs.has(k)).map(tfName).join(' '), right - 4, r.y, r.color)
      }
      ctx.globalCompositeOperation = under
      for (const dir of [1, -1]) {  // one fill per side: zones lying on each other do not add up to a wall of colour
        const side = boxes.filter(b => b.g.dir === dir); if (!side.length) continue
        ctx.beginPath(); for (const b of side) ctx.rect(b.x, b.top, right - b.x, b.h)
        ctx.fillStyle = side[0].color + '12'; ctx.fill()  // faint: a big zone of a higher timeframe can cover most of the chart
        ctx.beginPath()  // thin edges keep each zone readable over the faint fill
        for (const b of side) for (const y of [b.top, b.top + b.h]) { const py = Math.round(y) + .5; ctx.moveTo(b.x, py); ctx.lineTo(right, py) }
        ctx.strokeStyle = side[0].color + '59'; ctx.lineWidth = 1; ctx.stroke()
      }
      return true
    },
  })

  // Trigger letters under the figure's low (bullish) or over its high (bearish); one label per candle, side and
  // timeframe ("H E 5m"), labels of other timeframes on the same candle pushed further out
  klinecharts.registerIndicator({
    name: 'TRG', shortName: 'Trigger', figures: [], calc: blank,
    draw ({ ctx, bounding, xAxis, yAxis }) {
      const marks = new Map()
      for (const e of EXTRA.trg) {
        const x = xAxis.convertTimestampToPixel(e.time)
        if (x < 0 || x > bounding.width) continue
        const key = [e.time, e.dir, e.tf].join(' '), m = marks.get(key)
        if (m) { m.kinds.includes(e.kind) || m.kinds.push(e.kind); m.y = e.dir > 0 ? Math.max(m.y, yAxis.convertToPixel(e.stop)) : Math.min(m.y, yAxis.convertToPixel(e.stop)) }
        else marks.set(key, { x, dir: e.dir, tf: e.tf, kinds: [e.kind], y: yAxis.convertToPixel(e.stop), time: e.time })
      }
      // a label touching one already placed on its side (neighbouring candles, other timeframes) moves further out
      ctx.font = FONT; ctx.textAlign = 'center'
      const placed = []
      for (const m of [...marks.values()].sort((p, q) => p.x - q.x || p.tf.localeCompare(q.tf))) {
        const text = m.kinds.join(' ') + (m.tf ? ' ' + m.tf : ''), w = ctx.measureText(text).width
        let y = m.y + m.dir * 4
        // ponytail: O(n²) over the visible labels, fine for a few hundred
        while (placed.some(p => p.dir === m.dir && Math.abs(p.x - m.x) < (p.w + w) / 2 + 8 && Math.abs(p.y - y) < 12)) y += m.dir * 12
        placed.push({ dir: m.dir, x: m.x, y, w })
        ctx.fillStyle = m.dir > 0 ? OV.up : OV.down; ctx.textBaseline = m.dir > 0 ? 'top' : 'bottom'
        ctx.fillText(text, m.x, y)
      }
      return true
    },
  })

  // Horizontal levels from their start time to the right edge, each with its name and price
  const drawLevels = (list, look) => ({ ctx, chart, bounding, xAxis, yAxis }) => {
    const right = bounding.width, digits = chart.getSymbol()?.pricePrecision ?? 2, labels = []
    for (const l of list()) {
      const y = Math.round(yAxis.convertToPixel(l.value)) + .5, x = xOf(xAxis, l.t), [color, dash] = look(l)
      if (y < 0 || y > bounding.height || x >= right) continue
      ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash(dash)
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(right, y); ctx.stroke()
      labels.push({ y: y - 8, text: `${l.label} ${l.value.toFixed(digits)}`, color })
    }
    ctx.setLineDash([])
    for (const l of stack(labels)) label(ctx, l.text, right - 4, l.y, l.color)
    return true
  }
  const LOOK = { day: () => [OV.accent, []], open: () => [OV.accent, [2, 3]], week: () => [OV.fg + 'b3', []], session: () => [OV.fg + '80', [4, 4]] }
  klinecharts.registerIndicator({
    name: 'LIV', shortName: 'Livelli', figures: [], calc: blank,
    draw: drawLevels(() => EXTRA.levels.filter(l => !EXTRA.hide.includes(l.group || l.kind)), l => LOOK[l.kind]()),
  })
  klinecharts.registerIndicator({
    name: 'PIV', shortName: 'Pivot', figures: [], calc: blank,
    draw: drawLevels(() => EXTRA.pivots, l => [{ P: OV.accent, R: OV.down, S: OV.up }[l.label[0]], l.label === 'P' ? [] : [4, 4]]),
  })
  // Open positions of the chart's symbol (MT5 account panel): entry, stop loss and take profit across the whole pane
  klinecharts.registerIndicator({
    name: 'POS', shortName: 'Posizioni', figures: [], calc: blank,
    draw: drawLevels(() => EXTRA.pos, l => [OV[l.color], l.dash]),
  })

  // Compared symbol: its closes as a line over the candles, scaled so it starts at the close of the candle the
  // percentage scale counts from (visible range `from`, just left of the edge). Done in calc, so the price scale
  // makes room for the line; a new extendData (scroll, new bars) runs it again
  klinecharts.registerIndicator({
    name: 'CMP', shortName: 'Sovrapposto', figures: [{ key: 'cmp' }],
    shouldUpdate: (a, b) => ({ calc: a.extendData !== b.extendData, draw: true }),
    calc (data) {
      const close = new Map((EXTRA.cmp?.bars || []).map(b => [b.timestamp, b.close]))
      let i = chart.getVisibleRange().from; while (i < data.length && !close.has(data[i].timestamp)) i++
      const k = i < data.length ? data[i].close / close.get(data[i].timestamp) : 0
      return data.map(d => close.has(d.timestamp) && k ? { cmp: close.get(d.timestamp) * k } : {})
    },
    draw ({ ctx, chart, indicator, bounding, xAxis, yAxis }) {
      const at = i => indicator.result[i]?.cmp, { from, to } = chart.getVisibleRange()
      let first = null, last = null, open = false, x = 0, y = 0
      // neutral grey, not the text colour: the candles stay the main series (rule: one accent, the rest neutral)
      ctx.strokeStyle = OV.mfg; ctx.lineWidth = 1.5; ctx.lineJoin = 'round'; ctx.setLineDash([]); ctx.beginPath()
      for (let i = from; i < to; i++) {
        const v = at(i)
        if (v == null) { open = false; continue }  // a bar the other symbol does not have: a gap in the line
        y = yAxis.convertToPixel(v); x = xAxis.convertToPixel(i)
        open ? ctx.lineTo(x, y) : ctx.moveTo(x, y); open = true; first ??= v; last = v
      }
      ctx.stroke()
      if (first == null) return true
      // a dot where the line ends (it shows when the other symbol stops earlier) and a filled tag at the right
      // edge, like the candles' price label but grey: "SYMBOL +x.xx%" from the left edge
      ctx.fillStyle = OV.mfg; ctx.beginPath(); ctx.arc(x, y, 3, 0, 2 * Math.PI); ctx.fill()
      const pct = (last / first - 1) * 100, text = `${EXTRA.cmp.name} ${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(2)}%`
      ctx.font = FONT; const w = ctx.measureText(text).width + 12, right = bounding.width - (OV.pad || 0) - 2
      const tx = Math.min(x + 8, right - w)  // right of the dot; no room there: above it (below near the top)
      const ty = Math.min(Math.max(tx < x + 8 ? y + (y > 30 ? -14 : 14) : y, 9), bounding.height - 9)
      ctx.beginPath(); ctx.roundRect(tx, ty - 8, w, 16, 3); ctx.fill()
      ctx.fillStyle = OV.bg; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(text, tx + 6, ty)
      return true
    },
  })

  // Volume profile: one histogram per day, from the day's first bar to the right; value area stronger, POC line
  let vpMemo = {}
  klinecharts.registerIndicator({
    name: 'VP', shortName: 'Volume profile', zLevel: -1, calcParams: [24, 70, 30, 5], figures: [], calc: blank,
    draw ({ ctx, bounding, xAxis, yAxis, indicator }) {
      const [rows, va, width] = indicator.calcParams, [up, dn, pocColor] = indicator.styles.lines.map(l => l.color)
      const key = [rows, va].join()
      if (vpMemo.bars !== EXTRA.vpBars || vpMemo.key !== key) vpMemo = { bars: EXTRA.vpBars, key, list: dayProfiles(EXTRA.vpBars, rows, va) }
      for (const p of vpMemo.list) {
        const x = xAxis.convertTimestampToPixel(p.t), w = (xAxis.convertTimestampToPixel(p.t + 864e5) - x) * width / 100
        if (x >= bounding.width || x + w <= 0) continue
        const max = Math.max(...p.up.map((u, i) => u + p.dn[i])) || 1
        for (let i = 0; i < rows; i++) {
          const y1 = yAxis.convertToPixel(p.lo + (i + 1) * p.step), y2 = yAxis.convertToPixel(p.lo + i * p.step)
          if (y2 < 0 || y1 > bounding.height) continue
          const h = Math.max(1, y2 - y1 - 1), wu = w * p.up[i] / max, wd = w * p.dn[i] / max
          ctx.globalAlpha = i >= p.val && i <= p.vah ? .38 : .16
          ctx.fillStyle = up; ctx.fillRect(x, y1, wu, h)
          ctx.fillStyle = dn; ctx.fillRect(x + wu, y1, wd, h)
        }
        ctx.globalAlpha = 1
        const y = Math.round(yAxis.convertToPixel(p.lo + (p.poc + .5) * p.step)) + .5
        ctx.strokeStyle = pocColor; ctx.lineWidth = indicator.styles.lines[2].size; ctx.setLineDash([])
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(Math.min(bounding.width, xAxis.convertTimestampToPixel(p.t + 864e5)), y); ctx.stroke()
      }
      return true
    },
  })

  klinecharts.registerIndicator({
    name: 'VWAP', shortName: 'VWAP', figures: [{ key: 'vwap', title: 'VWAP: ', type: 'line' }], calc: vwap,
  })
  const lines = (...pairs) => pairs.map(([key, title]) => ({ key, title: title + ': ', type: 'line' }))
  klinecharts.registerIndicator({
    name: 'ATR', shortName: 'ATR', calcParams: [14], figures: lines(['atr', 'ATR']),
    calc: (list, { calcParams: [n] }) => atr(list, n).map(v => ({ atr: v })),
  })
  // C5: one entry per indicator, [name, short name, defaults, lines, calc]
  for (const [name, shortName, calcParams, figs, calc] of [
    ['STOCH', 'Stocastico', [14, 3, 3], [['k', '%K'], ['d', '%D']], (l, [n, k, d]) => stoch(l, n, k, d)],
    ['SRSI', 'Stoch RSI', [14, 14, 3, 3], [['k', '%K'], ['d', '%D']], (l, [r, n, k, d]) => stochRsi(l, r, n, k, d)],
    ['MFI', 'MFI', [14], [['mfi', 'MFI']], (l, [n]) => mfi(l, n)],
    ['CMF', 'CMF', [20], [['cmf', 'CMF']], (l, [n]) => cmf(l, n)],
    ['AROON', 'Aroon', [14], [['up', 'Su'], ['dn', 'Giù']], (l, [n]) => aroon(l, n)],
    ['TRIX', 'TRIX', [15, 9], [['trix', 'TRIX'], ['sig', 'Segnale']], (l, [n, s]) => trix(l, n, s)],
    ['SD', 'Dev. std', [20], [['sd', 'Dev. std']], (l, [n]) => stddev(l, n)],
    ['BBP', 'Bollinger %B', [20, 2], [['pb', '%B']], (l, [n, m]) => bbands(l, n, m)],
    ['BBW', 'Larghezza Bollinger', [20, 2], [['bw', 'Larghezza']], (l, [n, m]) => bbands(l, n, m)],
    ['HMA', 'Hull MA', [9], [['hma', 'HMA']], (l, [n]) => hma(l, n)],
    ['VWMA', 'VWMA', [20], [['vwma', 'VWMA']], (l, [n]) => vwma(l, n)],
  ]) klinecharts.registerIndicator({ name, shortName, calcParams, figures: lines(...figs), calc: (list, ind) => calc(list, ind.calcParams),
    ...(['HMA', 'VWMA'].includes(name) && { series: 'price', precision: 2 }) })
  // Ours in place of the library's (same name: the menu and settings stay). Colours: the library's up/down ones
  const pick = (ind, def, key, k) => ind.styles?.[key]?.[0]?.[k] ?? def[key][0][k]
  klinecharts.registerIndicator({
    name: 'SAR', shortName: 'SAR', series: 'price', calcParams: [2, 2, 20], precision: 2, shouldOhlc: true,
    figures: [{ key: 'sar', title: 'SAR: ', type: 'circle',
      styles: ({ data, indicator, defaultStyles }) => ({ color: pick(indicator, defaultStyles, 'circles', data.current?.up ? 'upColor' : 'downColor') }) }],
    calc: (list, { calcParams: [a, s, m] }) => psar(list, a / 100, s / 100, m / 100),
  })
  klinecharts.registerIndicator({
    name: 'MACD', shortName: 'MACD', calcParams: [12, 26, 9],
    figures: [...lines(['dif', 'DIF'], ['dea', 'DEA']), { key: 'macd', title: 'MACD: ', type: 'bar', baseValue: 0,
      styles: ({ data, indicator, defaultStyles }) => {  // hollow while growing, as the library drew it
        const v = data.current?.macd ?? 0, color = pick(indicator, defaultStyles, 'bars', v > 0 ? 'upColor' : v < 0 ? 'downColor' : 'noChangeColor')
        return { style: (data.prev?.macd ?? -Infinity) < v ? 'stroke' : 'fill', color, borderColor: color }
      } }],
    calc: (list, { calcParams: [f, s, g] }) => macd(list, f, s, g),
  })
  klinecharts.registerIndicator({
    name: 'ST', shortName: 'Supertrend', calcParams: [10, 3], figures: lines(['up', 'Su'], ['dn', 'Giù']),
    calc: (list, { calcParams: [n, m] }) => supertrend(list, n, m),
  })
  klinecharts.registerIndicator({
    name: 'KC', shortName: 'Keltner', calcParams: [20, 10, 2], figures: lines(['up', 'Sopra'], ['mid', 'Media'], ['dn', 'Sotto']),
    calc: (list, { calcParams: [n, na, m] }) => keltner(list, n, na, m),
  })
  klinecharts.registerIndicator({
    name: 'DC', shortName: 'Donchian', calcParams: [20], figures: lines(['up', 'Sopra'], ['mid', 'Media'], ['dn', 'Sotto']),
    calc: (list, { calcParams: [n] }) => donchian(list, n),
  })
  klinecharts.registerIndicator({
    name: 'ICHI', shortName: 'Ichimoku', calcParams: [9, 26, 52], figures: lines(['tenkan', 'Tenkan'], ['kijun', 'Kijun'], ['chikou', 'Chikou']),
    calc: (list, { calcParams: [t, k, b] }) => ichimoku(list, t, k, b),
    // spans a and b and the cloud between them, `kijun` bars later; returns false so the three lines above are drawn too
    draw ({ ctx, indicator, bounding, xAxis, yAxis }) {
      const res = indicator.result, shift = indicator.calcParams[1], st = indicator.styles.lines
      const pts = []
      for (let i = 0; i < res.length; i++) {
        const r = res[i], x = xAxis.convertToPixel(i + shift)
        if (r.spanA === undefined || r.spanB === undefined || x < -50 || x > bounding.width + 50) continue
        pts.push([x, yAxis.convertToPixel(r.spanA), yAxis.convertToPixel(r.spanB), r.spanA >= r.spanB])
      }
      for (let i = 1; i < pts.length; i++) {  // fill bar by bar, in the colour of the span on top
        const [x1, a1, b1, upA] = pts[i - 1], [x2, a2, b2] = pts[i]
        ctx.fillStyle = (upA ? st[3] : st[4]).color; ctx.globalAlpha = .12
        ctx.beginPath(); ctx.moveTo(x1, a1); ctx.lineTo(x2, a2); ctx.lineTo(x2, b2); ctx.lineTo(x1, b1); ctx.fill()
      }
      ctx.globalAlpha = 1; ctx.setLineDash([])
      for (const [k, s] of [[1, st[3]], [2, st[4]]]) {
        ctx.strokeStyle = s.color; ctx.lineWidth = s.size; ctx.beginPath()
        pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[k]) : ctx.moveTo(p[0], p[k])); ctx.stroke()
      }
      return false
    },
  })
}

// --- Self-check: node web/indicators.js -----------------------------------------------------
if (typeof module !== 'undefined' && require.main === module) {
  const assert = require('assert')
  const bar = (timestamp, low, high, close = high) => ({ timestamp, open: low, high, low, close, volume: 1 })
  // bullish gap 11..12 made by bars 0-2. Bar 3 wicks through it but closes inside: the gap stays whole.
  // Bar 4 closes below 11: gone.
  const up = [bar(0, 10, 11), bar(1, 11, 13), bar(2, 12, 14), bar(3, 10, 13, 11), bar(4, 10, 12, 10.9)]
  assert.deepStrictEqual(findGaps(up.slice(0, 4)), [{ dir: 1, bottom: 11, top: 12, t: 1 }])
  assert.deepStrictEqual(findGaps(up), [])
  // bearish gap 8..9; a close at 9 is not beyond it
  const down = [bar(0, 9, 10), bar(1, 7, 9), bar(2, 6, 8), bar(3, 7, 9.5, 9), bar(4, 7, 8.5, 8)]
  assert.deepStrictEqual(findGaps(down), [{ dir: -1, bottom: 8, top: 9, t: 1 }])
  // levels: Mon 3/11/2025 .. Tue 11/11/2025, today = Tuesday
  const days = Array.from({ length: 7 }, (_, i) => Date.UTC(2025, 10, 3 + i + (i > 4 ? 2 : 0)))
  const d1 = days.map((t, i) => ({ timestamp: t, open: 100 + i, high: 110 + i, low: 90 - i, close: 100 }))
  const lv = Object.fromEntries(priorLevels(d1).map(l => [l.label, l.value]))
  assert.deepStrictEqual(lv, { 'Ieri max': 115, 'Ieri min': 85, Apertura: 106, 'Sett. max': 114, 'Sett. min': 86 })
  // market closed after Tuesday: Tuesday is "yesterday", no open
  const lvDone = Object.fromEntries(priorLevels(d1, true).map(l => [l.label, l.value]))
  assert.deepStrictEqual(lvDone, { 'Ieri max': 116, 'Ieri min': 84, 'Sett. max': 114, 'Sett. min': 86 })
  // London 08:00 is 08:00 UTC in winter and 07:00 UTC in summer
  assert.strictEqual(zoneTime('Europe/London', 2025, 11, 11, '08:00'), Date.UTC(2025, 10, 11, 8))
  assert.strictEqual(zoneTime('Europe/London', 2025, 7, 1, '08:00'), Date.UTC(2025, 6, 1, 7))
  assert.strictEqual(zoneTime('America/New_York', 2025, 11, 11, '09:30'), Date.UTC(2025, 10, 11, 14, 30))
  // sessions on a broker clock two hours ahead of UTC
  const off = 2 * 36e5, now = Date.UTC(2025, 10, 11, 12)
  const m5 = Array.from({ length: 24 * 12 }, (_, i) => bar(Date.UTC(2025, 10, 11) + off + i * 3e5, i, i + 1))
    .filter(b => b.timestamp - off <= now)
  const s = Object.fromEntries(sessionLevels(m5, off, now).map(l => [l.label, l.value]))
  assert.strictEqual(s['Asia min'], 0); assert.strictEqual(s['Asia max'], 9 * 12)  // 00:00-09:00 UTC
  assert.strictEqual(s['Londra min'], 8 * 12); assert.strictEqual(s['Londra max'], 12 * 12 + 1)  // still open
  assert.ok(!('NY max' in s))  // New York not open yet today, no bars on the days before
  // a session over midnight (22:00-02:00 UTC), seen at 01:00: it started yesterday and is still open
  const night = Array.from({ length: 48 }, (_, i) => bar(Date.UTC(2025, 10, 10) + i * 36e5, i, i + 1)).filter(b => b.timestamp <= Date.UTC(2025, 10, 11, 1))
  const n = sessionLevels(night, 0, Date.UTC(2025, 10, 11, 1), [['Notte', 'UTC', '22:00', '02:00']])
  assert.deepStrictEqual(n.map(l => [l.label, l.value, l.group]), [['Notte max', 26, 'Notte'], ['Notte min', 22, 'Notte']])
  assert.strictEqual(n[0].end, Date.UTC(2025, 10, 11, 2))
  assert.deepStrictEqual(vwap([bar(0, 1, 3), bar(1, 3, 3), bar(864e5, 5, 5)]).map(r => r.vwap), [(1 + 3 + 3) / 3, (7 / 3 + 3) / 2, 5])
  assert.deepStrictEqual(vwap([bar(0, 1, 3), bar(1, 3, 3), bar(864e5, 5, 5)], false).map(r => r.vwap), [(1 + 3 + 3) / 3, (7 / 3 + 3) / 2, (7 / 3 + 3 + 5) / 3])
  // pivots: yesterday H 110 L 90 C 100 -> P 100, R1 110, S1 90, R2 120, S2 80, R3 130, S3 70
  assert.deepStrictEqual(pivotLevels([bar(0, 90, 110, 100), bar(864e5, 95, 96)]).map(l => [l.label, l.value, l.t]),
    [['R3', 130, 864e5], ['R2', 120, 864e5], ['R1', 110, 864e5], ['P', 100, 864e5], ['S1', 90, 864e5], ['S2', 80, 864e5], ['S3', 70, 864e5]])
  assert.strictEqual(pivotLevels([bar(0, 50, 60), bar(864e5, 90, 110, 100)], true).find(l => l.label === 'P').value, 100)  // closed: from the newest
  // MACD 1,2,1 on closes 1,2,4: EMA1 = close, EMA2 = (1+2)/2 then 1.5+2/3*(4-1.5); DEA1 = DIF, histogram 0
  const r6 = rows => JSON.stringify(rows, (k, v) => typeof v === 'number' ? +v.toFixed(6) : v)
  assert.strictEqual(r6(macd([1, 2, 4].map((c, i) => bar(i, c, c, c)), 1, 2, 1)),
    r6([{}, { dif: 0.5, dea: 0.5, macd: 0 }, { dif: 4 - 19 / 6, dea: 4 - 19 / 6, macd: 0 }]))
  // SAR, AF 0.1 fixed, rising bars: starts at the first low (9); at bar 2 9.2 is held under the low two bars back (9);
  // bar 3: 9 + .1 × (12 - 9); bar 4 drops through 9.67 and reverses to the highest high, 13
  const sr = psar([bar(0, 9, 10, 10), bar(1, 10, 11, 11), bar(2, 11, 12, 12), bar(3, 12, 13, 13), bar(4, 8, 12, 8)], 0.1, 0, 0.1)
  assert.strictEqual(r6(sr.map(r => r.sar ?? null)), r6([null, 9, 9, 9.3, 13]))
  assert.deepStrictEqual(sr.map(r => r.up), [undefined, true, true, true, false])
  // ATR: each bar starts at the previous close, true range 1; a gap counts from the previous close (11 -> 14 = 3)
  const steps = Array.from({ length: 6 }, (_, i) => bar(i, 10 + i, 11 + i))
  assert.deepStrictEqual(atr(steps, 3), [undefined, undefined, 1, 1, 1, 1])
  assert.deepStrictEqual(atr([bar(0, 10, 11), bar(1, 13, 14), bar(2, 13, 14)], 2), [undefined, 2, (2 + 1) / 2])
  assert.deepStrictEqual(donchian(steps, 2).map(r => r.up), [undefined, 12, 13, 14, 15, 16])
  // Supertrend: up while rising, the line under the price; a crash below it turns it down, the line above
  const crash = [...Array.from({ length: 10 }, (_, i) => bar(i, 100 + i, 101 + i)), bar(10, 80, 81)]
  const st = supertrend(crash, 3, 1)
  assert.ok(st[9].up < crash[9].low && st[9].dn === undefined)
  assert.ok(st[10].dn > crash[10].high && st[10].up === undefined)
  assert.deepStrictEqual(st.slice(0, 2), [{}, {}])
  // Keltner: flat price, no range -> all three lines on the price
  assert.deepStrictEqual(keltner(Array.from({ length: 4 }, (_, i) => bar(i, 5, 5)), 2, 2, 2).slice(1, 3), [{ up: 5, mid: 5, dn: 5 }, { up: 5, mid: 5, dn: 5 }])
  // Ichimoku with 2/3/4 bars: tenkan of bars 0-1, chikou = close 3 bars later, span b needs 4 bars
  const ich = ichimoku(steps, 2, 3, 4)
  assert.deepStrictEqual(ich[1], { tenkan: 11, kijun: undefined, chikou: 15, spanA: undefined, spanB: undefined })
  assert.deepStrictEqual(ich[3], { tenkan: (14 + 12) / 2, kijun: (14 + 11) / 2, chikou: undefined, spanA: 12.75, spanB: (14 + 10) / 2 })
  // Heikin Ashi: close = mean of OHLC, open = middle of the previous HA candle's body
  const ha = heikinAshi([{ timestamp: 0, open: 10, high: 14, low: 8, close: 12 }, { timestamp: 1, open: 12, high: 13, low: 11, close: 12 }])
  assert.deepStrictEqual(ha.map(b => [b.open, b.high, b.low, b.close]), [[11, 14, 8, 11], [11, 13, 11, 12]])
  // volume profile, 4 rows of 1 between 10 and 14. Bar A 10-14 buying 4 (1 per row); bar B 12-13 selling 6 (row 2);
  // bar C flat at 11.5 buying 1 (row 1); a bar the next day makes a second profile
  const vp = dayProfiles([{ timestamp: 0, open: 10, high: 14, low: 10, close: 14, volume: 4 }, { timestamp: 1, open: 13, high: 13, low: 12, close: 12, volume: 6 },
    { timestamp: 2, open: 11.5, high: 11.5, low: 11.5, close: 11.5, volume: 1 }, { timestamp: 864e5, open: 5, high: 6, low: 5, close: 6, volume: 1 }], 4, 70)
  assert.deepStrictEqual(vp[0].up, [1, 2, 1, 1]); assert.deepStrictEqual(vp[0].dn, [0, 0, 6, 0])
  assert.strictEqual(vp[0].poc, 2)  // totals 1 2 7 1 of 11: POC row 2 (7), then row 1 (9 >= 7.7)
  assert.deepStrictEqual([vp[0].val, vp[0].vah], [1, 2])
  assert.deepStrictEqual([vp.length, vp[1].t, vp[1].lo], [2, 864e5, 5])
  // fixed range: same rows as the day profile when the range is that day; across two days it is one profile from 5 to 14
  const fr = rangeProfile([{ timestamp: 0, open: 10, high: 14, low: 10, close: 14, volume: 4 }, { timestamp: 1, open: 13, high: 13, low: 12, close: 12, volume: 6 },
    { timestamp: 2, open: 11.5, high: 11.5, low: 11.5, close: 11.5, volume: 1 }], 4, 70)
  assert.deepStrictEqual({ t: 0, ...fr }, vp[0])
  const two = rangeProfile([{ timestamp: 0, open: 10, high: 14, low: 10, close: 14, volume: 4 }, { timestamp: 864e5, open: 5, high: 6, low: 5, close: 6, volume: 1 }], 9, 70)
  assert.deepStrictEqual([two.lo, two.step, two.up], [5, 1, [1, 0, 0, 0, 0, 1, 1, 1, 1]])
  // C5, worked by hand on `steps` (bar i: low 10+i, high 11+i, close at the high, volume 1)
  assert.deepStrictEqual(stoch(steps, 3, 1, 1).map(r => r.k), [undefined, undefined, 100, 100, 100, 100])  // close at the top of the range
  assert.deepStrictEqual(rsi([1, 2, 3, 2], 2), [undefined, undefined, 100, 50])  // gains 1,1 then a loss 1: (.5 / .5)
  assert.deepStrictEqual(aroon(steps, 2)[2], { up: 100, dn: 0 })  // high on this bar, low two bars back
  assert.deepStrictEqual(cmf(steps, 2).map(r => r.cmf), [undefined, 1, 1, 1, 1, 1])  // every close on the high
  assert.deepStrictEqual(mfi(steps, 2).map(r => r.mfi), [undefined, undefined, 100, 100, 100, 100])  // only rising money
  assert.deepStrictEqual(stddev([1, 3, 5].map((c, i) => bar(i, c, c, c)), 2).map(r => r.sd), [undefined, 1, 1])
  assert.deepStrictEqual(vwma([bar(0, 2, 2), { ...bar(1, 4, 4), volume: 3 }], 2).map(r => r.vwma), [undefined, (2 + 12) / 4])
  // Hull 4 on closes 11..16: WMA2 = (c[i-1] + 2c[i]) / 3, WMA4 = (c-3 + 2c-2 + 3c-1 + 4c) / 10; on a straight line the Hull
  // is ahead of the close: 2(c − 1/3) − (c − 1) = c + 1/3, smoothed over 2 bars: c + 1/3 − 1/3 = c
  assert.strictEqual(r6(hma(steps, 4).map(r => r.hma ?? null)), r6([null, null, null, null, 15, 16]))
  // %B: close on the upper band of 1 deviation in 2 bars (1 and 3: mean 2, sd 1) = 1; width (3 − 1) / 2 = 1
  assert.deepStrictEqual(bbands([1, 3].map((c, i) => bar(i, c, c, c)), 2, 1)[1], { pb: 1, bw: 1 })
  console.log('ok indicators')
}
