// Our own indicators: fair value gaps on several timeframes, intraday levels, VWAP.
// Pure functions first (self-check: `node web/indicators.js`), chart code at the bottom.

const FVG_TFS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d']
// Forex trading sessions in their own city's clock, so daylight saving time is handled by the browser.
// The fifth field marks the ones off by default: Sydney and COMEX (New York gold futures, the old floor hours)
const SESSIONS = [['Sydney', 'Australia/Sydney', '08:00', '17:00', true], ['Asia', 'Asia/Tokyo', '09:00', '18:00'], ['Londra', 'Europe/London', '08:00', '17:00'],
  ['COMEX', 'America/New_York', '08:20', '13:30', true], ['NY', 'America/New_York', '08:00', '17:00']]
// filled by index.html, drawn by the indicators below. fvgColors: [up, down] or null (theme); hide: level groups not drawn
// cmp: { name, bars } of the compared symbol, or null
const EXTRA = { fvg: [], levels: [], pivots: [], vpBars: [], trg: [], fvgColors: null, fvgNames: 'tf', hide: [], breaks: [], sessOff: 0, cmp: null, pos: [] }
// FVG colours when none chosen (30/11/2026): rising blue (the theme accent), falling red (the falling candles)
const fvgDefault = () => [OV.accent, OV.down]
// Legend with the name only: for indicators whose numbers are switches or inner settings, meaningless there
const NO_PARAMS = () => ({ calcParamsText: '' })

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
      // stop: the end on the data clock, where the chart draws a session's lines once it is over
      out.push({ label: name + ' max', value: Math.max(...inside.map(b => b.high)), t: start + off, kind: 'session', group: name, end, stop: end + off, dir: 1 },
        { label: name + ' min', value: Math.min(...inside.map(b => b.low)), t: start + off, kind: 'session', group: name, end, stop: end + off, dir: -1 })
      break
    }
  }
  return out
}

// Session breaks: start and end times (data clock) of each session on the days from `from` to `to` (data clock, ms)
function sessionBreaks (sessions, off, from, to) {
  const out = []
  for (let day = Math.floor((from - off) / 864e5) - 1; day <= Math.floor((to - off) / 864e5) + 1; day++) {
    const d = new Date(day * 864e5), args = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]
    for (const [name, zone, a, b] of sessions) {
      const start = zoneTime(zone, ...args, a), end = zoneTime(zone, ...args, b) + (b <= a ? 864e5 : 0)
      out.push({ name, start: start + off, end: end + off })
    }
  }
  return out
}

// Opening ranges (§11.2): high and low of the 5m bars in the first `minutes` after London's and New York's open,
// the latest of each, through sessionLevels (live while forming). kind 'or', group = the name
const OPENINGS = [['OR Londra', 'Europe/London', '08:00'], ['OR NY', 'America/New_York', '09:30']]
function openingRanges (bars, off, now, minutes) {
  const plus = hm => { const [h, m] = hm.split(':').map(Number), t = h * 60 + m + minutes; return String(Math.floor(t / 60) % 24).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0') }
  return sessionLevels(bars, off, now, OPENINGS.map(([name, zone, from]) => [name, zone, from, plus(from)])).map(l => ({ ...l, kind: 'or' }))
}

// VWAP that starts again every day (day of the data source's clock). Bands (docs/SMC.md §11.1): VWAP ± m·σ, σ the
// volume-weighted standard deviation of the typical price since the day's start; m 0 = that band off
function vwap (bars, daily = true, m1 = 0, m2 = 0) {  // daily false: one run from the first bar (anchored VWAP)
  let day = null, pv = 0, pv2 = 0, v = 0
  return bars.map(b => {
    const d = daily ? Math.floor(b.timestamp / 864e5) : 0, tp = (b.high + b.low + b.close) / 3, vol = b.volume || 0
    if (d !== day) { day = d; pv = 0; pv2 = 0; v = 0 }
    pv += tp * vol; pv2 += tp * tp * vol; v += vol
    if (!v) return { vwap: undefined }
    const w = pv / v, sd = Math.sqrt(Math.max(0, pv2 / v - w * w))
    return { vwap: w, ...(m1 && { u1: w + m1 * sd, l1: w - m1 * sd }), ...(m2 && { u2: w + m2 * sd, l2: w - m2 * sd }) }
  })
}

// Pivots of today, from yesterday's daily bar (the newest bar is today's, still forming). set: 0 classic floor,
// 1 Fibonacci, 2 Camarilla (§11.3); P has none (drawn when any set is on).
// done: the newest bar has ended (market closed): the pivots of the next day, drawn from that bar
function pivotLevels (d1, done = false) {
  if (d1.length < (done ? 1 : 2)) return []
  const { high: H, low: L, close: C } = d1.at(done ? -1 : -2), P = (H + L + C) / 3, t = d1.at(-1).timestamp, R = H - L
  const lv = (set, pre, list) => list.map(([label, value]) => ({ label: pre + label, value, t, kind: 'pivot', set }))
  return [{ label: 'P', value: P, t, kind: 'pivot' },
    ...lv(0, '', [['R3', H + 2 * (P - L)], ['R2', P + H - L], ['R1', 2 * P - L], ['S1', 2 * P - H], ['S2', P - H + L], ['S3', L - 2 * (H - P)]]),
    ...lv(1, 'Fib ', [1, 2, 3].flatMap(k => [['R' + k, P + [0.382, 0.618, 1][k - 1] * R], ['S' + k, P - [0.382, 0.618, 1][k - 1] * R]])),
    ...lv(2, 'Cam ', [1, 2, 3, 4].flatMap(k => [['R' + k, C + 1.1 * R / [12, 6, 4, 2][k - 1]], ['S' + k, C - 1.1 * R / [12, 6, 4, 2][k - 1]]]))]
}

// Average daily range (§11.4): mean of high − low over the n closed days before today; levels today's low + ADR and
// today's high − ADR. None with the market closed (done) or fewer than n days
function adrLevels (d1, done = false, n = 14) {
  if (done || d1.length < n + 1) return []
  const today = d1.at(-1), adr = d1.slice(-n - 1, -1).reduce((s, b) => s + b.high - b.low, 0) / n
  return [{ label: 'ADR max', value: today.low + adr, t: today.timestamp, kind: 'adr' },
    { label: 'ADR min', value: today.high - adr, t: today.timestamp, kind: 'adr' }]
}

// Relative volume at time (§11.5): the bar's volume (cum 1: its day's volume up to it) over the average of the same
// offset from the day's start on the n days before that have bars; a day without that offset: the last bar before it
function rvol (bars, n = 10, cum = 1) {
  const days = [], byDay = new Map()  // per day: offsets and values, in time order
  return bars.map(b => {
    const d = Math.floor(b.timestamp / 864e5), off = b.timestamp - d * 864e5
    let day = byDay.get(d)
    if (!day) { day = { k: days.length, offs: [], vals: [], sum: 0 }; byDay.set(d, day); days.push(day) }
    day.sum += b.volume || 0
    const val = cum ? day.sum : b.volume || 0, k = day.k
    day.offs.push(off); day.vals.push(val)
    if (k < n) return {}
    let total = 0
    for (const p of days.slice(k - n, k)) {
      let lo = 0, hi = p.offs.length  // last offset <= off
      while (lo < hi) { const m = (lo + hi) >> 1; p.offs[m] <= off ? lo = m + 1 : hi = m }
      total += lo ? p.vals[lo - 1] : 0
    }
    return total ? { rvol: val / (total / n) } : {}
  })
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
function byDay (bars) {
  const days = new Map()
  for (const b of bars) { const t = Math.floor(b.timestamp / 864e5) * 864e5; days.has(t) ? days.get(t).push(b) : days.set(t, [b]) }
  return [...days]
}
const dayProfiles = (bars, rows, va) => byDay(bars).map(([t, list]) => ({ t, ...rangeProfile(list, rows, va) }))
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

// Squeeze (§12, Carter's TTM via StockCharts and LazyBear): Bollinger (mean ± mBB·σ) inside Keltner (same mean ±
// mKC · mean true range) <=> mBB·σ < mKC·TR. Momentum: least-squares line over n bars of close − (Donchian mid + mean) / 2,
// read on the last bar. on: squeeze on. Both start together, at bar 2n − 1
function squeeze (bars, n, mBB, mKC) {
  const c = bars.map(b => b.close), tr = bars.map((b, i) => i ? Math.max(b.high, c[i - 1]) - Math.min(b.low, c[i - 1]) : b.high - b.low)
  const d = bars.map((b, i) => { const w = win(c, i, n), r = range(bars, i, n); return w && r ? b.close - ((r[0] + r[1]) / 2 + sum(w) / n) / 2 : undefined })
  const sx = n * (n - 1) / 2, den = n * (n - 1) * n * (2 * n - 1) / 6 - sx * sx  // 0 for n = 1: one point, flat line
  return bars.map((_, i) => {
    const y = win(d, i, n); if (!y) return {}
    const sy = sum(y), sxy = sum(y.map((v, k) => k * v)), slope = den ? (n * sxy - sx * sy) / den : 0
    const kc = mKC * sum(win(tr, i, n)) / n  // equal within rounding (ticks make exact ties): off
    return { mom: (sy - slope * sx) / n + slope * (n - 1), sqz: 0, on: kc - mBB * sd(win(c, i, n)) > 1e-9 * Math.max(1, kc) }
  })
}

if (typeof module !== 'undefined') module.exports = { findGaps, dayProfiles, rangeProfile, priorLevels, zoneTime, sessionLevels, sessionBreaks, openingRanges, vwap, pivotLevels, adrLevels, rvol, atr, ema, macd, psar, supertrend, keltner, donchian, ichimoku, heikinAshi,
  stoch, stddev, rsi, stochRsi, mfi, cmf, aroon, trix, hma, vwma, bbands, squeeze }

// --- Labels on a plate, shared with structure.js ------------------------------------------
// 01/12/2026: bare red/green letters over the candles were "a jumble of letters"; on a plate, in words,
// they read like FVG's names. tag: centred on (cx, cy), text in the colour of the side
const FONT = '10px Azeret Mono, Consolas, monospace'
function tag (ctx, text, cx, cy, color, align = 'center') {
  ctx.font = FONT
  const w = ctx.measureText(text).width + 8, x = align === 'left' ? cx : align === 'right' ? cx - w : cx - w / 2
  ctx.fillStyle = OV.card; ctx.beginPath(); ctx.roundRect(x, cy - 7, w, 14, 3); ctx.fill()
  ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x + w / 2, cy)
}
// Per-candle labels: place(px, edge, dir, text, color), edge = pixel of the candle's tip, dir 1 under it, -1 over it.
// One touching another moves 15 px further out, at most twice: a third one is left out (the candle still has two).
// Candles narrower than 4 px: no per-candle labels at all, zoom in to see them.
// The places taken are shared by all the indicators of a chart during one paint (they draw one after the other in the
// same task; the list is dropped after it), so a Trigger name and a CRT name no longer cover each other
let tagPlaces = null
function tagStack (ctx, chart) {
  if (!tagPlaces) { tagPlaces = new Map(); queueMicrotask(() => { tagPlaces = null }) }
  tagPlaces.has(chart) || tagPlaces.set(chart, [])
  const placed = tagPlaces.get(chart), dense = chart.getBarSpace().bar < 4
  return (px, edge, dir, text, color) => {
    if (dense) return
    ctx.font = FONT
    const w = ctx.measureText(text).width + 8
    let cy = edge + dir * 11
    // ponytail: O(n²) over the visible labels, fine for a few hundred
    for (let k = 0; placed.some(p => p.dir === dir && Math.abs(p.x - px) < (p.w + w) / 2 + 3 && Math.abs(p.y - cy) < 15); k++) {
      if (k === 2) return
      cy += dir * 15
    }
    placed.push({ dir, x: px, y: cy, w }); tag(ctx, text, px, cy, color)
  }
}

// --- Chart ----------------------------------------------------------------------------
if (typeof klinecharts !== 'undefined') {
  // Right-aligned at x, on a plate so candles and zones do not hide it. The words are in the text colour (a red or
  // green word on a tinted zone was unreadable); the colour of the level or zone is the small bar on the left
  // left: x is the left edge instead (a name inside a zone, away from the price scale)
  const label = (ctx, text, x, y, color, left = false) => {
    ctx.font = FONT
    const w = ctx.measureText(text).width + (left ? 17 : 13)  // left: a square mark, not a bar
    x = left ? x + w : x - (OV.pad || 0)  // OV.pad: room for the price scale while it shows
    ctx.fillStyle = OV.card; ctx.beginPath(); ctx.roundRect(x - w, y - 7, w, 14, 4); ctx.fill()
    ctx.fillStyle = color; ctx.fillRect(x - w + 4, y - (left ? 3 : 4), left ? 6 : 2, left ? 6 : 8)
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
        const [up, down] = EXTRA.fvgColors || fvgDefault()
        boxes.push({ g, x, top: Math.min(y1, y2), h: Math.max(Math.abs(y2 - y1), 1), y: (y1 + y2) / 2, color: g.dir > 0 ? up : down })
      }
      for (const dir of [1, -1]) {  // one fill per side: zones lying on each other do not add up to a wall of colour
        const side = boxes.filter(b => b.g.dir === dir); if (!side.length) continue
        // 30/11/2026: the whole zone well visible until a close passes its far edge (was 12%, hard to see)
        ctx.beginPath(); for (const b of side) ctx.rect(b.x, b.top, right - b.x, b.h)
        ctx.fillStyle = side[0].color + '38'; ctx.fill()
        ctx.beginPath()  // edges, the left one too, keep each zone readable over the fill
        for (const b of side) {
          const x = Math.round(b.x) + .5, y1 = Math.round(b.top) + .5, y2 = Math.round(b.top + b.h) + .5
          ctx.moveTo(right, y1); ctx.lineTo(x, y1); ctx.lineTo(x, y2); ctx.lineTo(right, y2)
        }
        ctx.strokeStyle = side[0].color + '99'; ctx.lineWidth = 1; ctx.stroke()
      }
      // 30/11/2026: the name inside the zone where it starts ("▲ FVG 5m", mark in the zone's colour), none on the right.
      // zLevel -1 paints the zones under the candles; the names go on top. A zone goes when a close passes its far edge
      // A name that would cover another is left out (its zone stays); higher timeframes first. 48 px: clear of the tool bar
      // 09/12/2026 (Francesco: "troppe scritte"): by default only the timeframe, small, in the zone's colour, no plate
      // (the colour tells the side); 'full' the named plate, 'none' nothing
      const names = EXTRA.fvgNames; if (names === 'none') return true
      const under = ctx.globalCompositeOperation, taken = []
      ctx.globalCompositeOperation = 'source-over'; ctx.font = FONT
      for (const b of boxes.sort((p, q) => MS[q.g.tf] - MS[p.g.tf] || p.x - q.x)) {
        const full = names === 'full', text = full ? `${b.g.dir > 0 ? '▲' : '▼'} FVG ${tfName(b.g.tf)}` : tfName(b.g.tf)
        const x = Math.max(b.x + 4, 48), y = Math.min(Math.max(b.y, 8), bounding.height - 8), w = ctx.measureText(text).width + (full ? 17 : 0)
        if (!full && b.h < 11) continue  // too thin to hold the text
        if (taken.some(r => x < r.x + r.w + 4 && r.x < x + w + 4 && Math.abs(r.y - y) < (full ? 16 : 12))) continue
        taken.push({ x, y, w })
        if (full) label(ctx, text, x, y, b.color, true)
        else { ctx.fillStyle = b.color; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(text, x, y) }
      }
      ctx.globalCompositeOperation = under
      return true
    },
  })

  // Trigger names under the figure's low (bullish) or over its high (bearish); one label per candle, side and
  // timeframe ("Hammer Engulf 5m"), labels of other timeframes on the same candle pushed further out
  const TRG_WORD = { H: 'Hammer', E: 'Engulf', 3: 'Doji', W: 'W', M: 'M' }
  klinecharts.registerIndicator({
    name: 'TRG', shortName: 'Trigger', figures: [], calc: blank,
    draw ({ ctx, chart, bounding, xAxis, yAxis }) {
      const marks = new Map()
      for (const e of EXTRA.trg) {
        const x = xAxis.convertTimestampToPixel(e.time)
        if (x < 0 || x > bounding.width) continue
        const key = [e.time, e.dir, e.tf].join(' '), m = marks.get(key)
        if (m) { m.kinds.includes(e.kind) || m.kinds.push(e.kind); m.y = e.dir > 0 ? Math.max(m.y, yAxis.convertToPixel(e.stop)) : Math.min(m.y, yAxis.convertToPixel(e.stop)) }
        else marks.set(key, { x, dir: e.dir, tf: e.tf, kinds: [e.kind], y: yAxis.convertToPixel(e.stop), time: e.time })
      }
      const place = tagStack(ctx, chart)
      for (const m of [...marks.values()].sort((p, q) => p.x - q.x || p.tf.localeCompare(q.tf))) {
        place(m.x, m.y, m.dir, m.kinds.map(k => TRG_WORD[k] || k).join(' ') + (m.tf ? ' ' + m.tf : ''), m.dir > 0 ? OV.up : OV.down)
      }
      return true
    },
  })

  // Horizontal levels from their start time to the right edge, each with its name and price.
  // A session that is over stops at its end, name at the end of its lines (Francesco 09/12/2026: in Asia the London and
  // New York lines of the day before stayed across the whole chart)
  const drawLevels = (list, look) => ({ ctx, chart, bounding, xAxis, yAxis }) => {
    const right = bounding.width, digits = chart.getSymbol()?.pricePrecision ?? 2, labels = [], now = Date.now()
    for (const l of list()) {
      const y = Math.round(yAxis.convertToPixel(l.value)) + .5, x = xOf(xAxis, l.t), [color, dash] = look(l)
      const end = l.kind === 'session' && l.end <= now ? Math.min(right, xAxis.convertTimestampToPixel(l.stop)) : right
      if (y < 0 || y > bounding.height || x >= end) continue
      ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash(dash)
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(end, y); ctx.stroke()
      labels.push({ y: y - 8, x: end, text: `${l.label} ${l.value.toFixed(digits)}`, color })
    }
    ctx.setLineDash([])
    for (const l of stack(labels)) label(ctx, l.text, l.x === right ? right - 4 : l.x + (OV.pad || 0), l.y, l.color)
    return true
  }
  const LOOK = { day: () => [OV.accent, []], open: () => [OV.accent, [2, 3]], week: () => [OV.fg + 'b3', []], session: () => [OV.fg + '80', [4, 4]],
    or: () => [OV.accent, [6, 3]], adr: () => [OV.fg + 'b3', [1, 3]] }
  // Session breaks (Francesco 09/12/2026): dashed vertical lines where each shown session starts and ends, its name at the
  // bottom by the start (the top bar covers the top). Only on sessions that have bars (no weekends) and below the daily timeframe
  const drawBreaks = ({ ctx, chart, bounding, xAxis }) => {
    const data = chart.getDataList(), { from, to } = chart.getVisibleRange(), p = chart.getPeriod?.()
    if (!EXTRA.breaks.length || !data.length || (p && ['day', 'week', 'month'].includes(p.type))) return
    const t0 = data[Math.max(0, from)].timestamp, t1 = data[Math.min(data.length, to) - 1].timestamp
    const has = (a, b) => {  // a bar in [a, b)
      let lo = 0, hi = data.length; while (lo < hi) { const m = (lo + hi) >> 1; data[m].timestamp < a ? lo = m + 1 : hi = m }
      return lo < data.length && data[lo].timestamp < b
    }
    ctx.strokeStyle = OV.fg + '73'; ctx.lineWidth = 1; ctx.setLineDash([3, 4]); ctx.font = FONT; ctx.textBaseline = 'bottom'; ctx.textAlign = 'left'
    for (const s of sessionBreaks(EXTRA.breaks, EXTRA.sessOff, t0, t1)) {
      if (s.end < t0 || s.start > t1 || !has(s.start, s.end)) continue
      for (const t of [s.start, s.end]) {
        const x = Math.round(xAxis.convertTimestampToPixel(t)) + .5; if (x < 0 || x > bounding.width) continue
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, bounding.height); ctx.stroke()
        if (t === s.start) { ctx.fillStyle = OV.mfg; ctx.fillText(s.name, x + 3, bounding.height - 4) }
      }
    }
    ctx.setLineDash([])
  }
  const drawLiv = drawLevels(() => EXTRA.levels.filter(l => !EXTRA.hide.includes(l.group || l.kind)), l => LOOK[l.kind]())
  klinecharts.registerIndicator({
    name: 'LIV', shortName: 'Livelli', figures: [], calc: blank,
    draw: args => { drawBreaks(args); return drawLiv(args) },
  })
  // calcParams: classic, Fibonacci, Camarilla on/off (1/0); P when any is on. R red, S green, dashes per set
  klinecharts.registerIndicator({
    name: 'PIV', shortName: 'Pivot', calcParams: [1, 0, 0], createTooltipDataSource: NO_PARAMS, figures: [], calc: blank,
    draw: args => drawLevels(() => EXTRA.pivots.filter(l => l.set === undefined ? args.indicator.calcParams.some(Boolean) : args.indicator.calcParams[l.set]),
      l => [l.label === 'P' ? OV.accent : { R: OV.down, S: OV.up }[l.label.at(-2)], [[4, 4], [2, 3], [8, 3]][l.set] || []])(args),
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

  // Volume profile: one histogram per day, from the day's first bar to the right; value area stronger, POC line.
  // It fits the screen (09/12/2026): width = `width`% of the day, at least 80 px (4h: a day is a few candles) and at most
  // width/2 % of the chart (1m: a day is 1440 candles, it covered everything); a day begun off the left edge starts past
  // the drawing bar (62 px, as the legends); rows 0 = automatic, 4 to 8 px each at this zoom, in steps of 12 × 2ⁿ so the POC seldom jumps
  let vpMemo = {}
  klinecharts.registerIndicator({
    name: 'VP', shortName: 'Volume profile', zLevel: -1, calcParams: [0, 70, 30, 5], createTooltipDataSource: NO_PARAMS, figures: [], calc: blank,
    draw ({ ctx, bounding, xAxis, yAxis, indicator }) {
      const [fixed, va, width] = indicator.calcParams, [up, dn, pocColor] = indicator.styles.lines.map(l => l.color)
      if (vpMemo.bars !== EXTRA.vpBars || vpMemo.va !== va) {
        vpMemo = { bars: EXTRA.vpBars, va,
          days: byDay(EXTRA.vpBars).map(([t, bars]) => ({ t, bars, lo: Math.min(...bars.map(b => b.low)), hi: Math.max(...bars.map(b => b.high)) })) }
      }
      for (const d of vpMemo.days) {
        const x0 = xAxis.convertTimestampToPixel(d.t), x1 = xAxis.convertTimestampToPixel(d.t + 864e5), x = Math.max(x0, 62)
        if (x0 >= bounding.width || x1 <= 0) continue
        const w = Math.min(x1 - x - 2, bounding.width * width / 200, Math.max((x1 - x0) * width / 100, 80))
        if (w <= 0) continue
        let rows = fixed
        if (!rows) { rows = 12; while (rows < 384 && (yAxis.convertToPixel(d.lo) - yAxis.convertToPixel(d.hi)) / rows > 8) rows *= 2 }
        const p = (d.cache ??= {})[rows] ??= rangeProfile(d.bars, rows, va)  // per day and row count: zooming back costs nothing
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
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(Math.min(bounding.width, x1), y); ctx.stroke()
      }
      return true
    },
  })

  // VWAP and its bands (§11.1): band k in the colour of line k, ±1 solid, ±2 dashed
  const band = (key, title, k) => ({ key, title: title + ': ', type: 'line',
    styles: ({ indicator, defaultStyles }) => ({ color: (indicator.styles?.lines?.[k] ?? defaultStyles.lines[k]).color, style: k > 1 ? 'dashed' : 'solid', dashedValue: [4, 3] }) })
  klinecharts.registerIndicator({
    name: 'VWAP', shortName: 'VWAP', calcParams: [1, 2], createTooltipDataSource: NO_PARAMS,
    figures: [{ key: 'vwap', title: 'VWAP: ', type: 'line' }, band('u1', '+1', 1), band('l1', '−1', 1), band('u2', '+2', 2), band('l2', '−2', 2)],
    calc: (list, { calcParams: [m1, m2] }) => vwap(list, true, m1, m2),
  })
  // Relative volume at time (§11.5): bars from 1, above in the accent colour, below grey
  klinecharts.registerIndicator({
    name: 'RVOL', shortName: 'RVOL', calcParams: [5, 1], precision: 2, createTooltipDataSource: NO_PARAMS,
    figures: [{ key: 'rvol', title: 'RVOL: ', type: 'bar', baseValue: 1,
      styles: ({ data, indicator, defaultStyles }) => {
        const color = (data.current?.rvol ?? 0) >= 1 ? (indicator.styles?.lines?.[0] ?? defaultStyles.lines[0]).color : OV.mfg
        return { style: 'fill', color, borderColor: color }
      } }],
    calc: (list, { calcParams: [n, cum] }) => rvol(list, n, cum),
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
  // Squeeze (§12): momentum bars, green above and red below, solid while growing away from zero; dots on zero, red on
  const lineColor = (ind, def, k) => (ind.styles?.lines?.[k] ?? def.lines[k]).color
  klinecharts.registerIndicator({
    name: 'SQZ', shortName: 'Squeeze', calcParams: [20, 2, 1.5], createTooltipDataSource: NO_PARAMS,
    figures: [
      { key: 'mom', title: 'Momento: ', type: 'bar', baseValue: 0,
        styles: ({ data, indicator, defaultStyles }) => {
          const v = data.current?.mom ?? 0, p = data.prev?.mom, color = lineColor(indicator, defaultStyles, v >= 0 ? 0 : 1)
          return { style: p === undefined || (v >= 0 ? v >= p : v <= p) ? 'fill' : 'stroke', color, borderColor: color }
        } },
      { key: 'sqz', type: 'circle',
        styles: ({ data, indicator, defaultStyles }) => ({ color: lineColor(indicator, defaultStyles, data.current?.on ? 1 : 0) }) },
    ],
    calc: (list, { calcParams: [n, b, k] }) => squeeze(list, n, b, k),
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
  // session breaks: London in winter is UTC; one in summer an hour earlier; a session over midnight ends the next day; off shifts all
  const br = (t, ss, off = 0) => sessionBreaks(ss, off, t, t).find(x => x.start <= t + off && x.end > t + off)
  assert.deepStrictEqual(br(Date.UTC(2025, 10, 11, 12), [['Londra', 'Europe/London', '08:00', '17:00']]), { name: 'Londra', start: Date.UTC(2025, 10, 11, 8), end: Date.UTC(2025, 10, 11, 17) })
  assert.strictEqual(br(Date.UTC(2025, 6, 1, 12), [['Londra', 'Europe/London', '08:00', '17:00']]).start, Date.UTC(2025, 6, 1, 7))
  assert.strictEqual(br(Date.UTC(2025, 10, 11, 1), [['Notte', 'UTC', '22:00', '02:00']]).end, Date.UTC(2025, 10, 11, 2))
  assert.strictEqual(br(Date.UTC(2025, 10, 11, 12), [['Londra', 'Europe/London', '08:00', '17:00']], 2 * 36e5).start, Date.UTC(2025, 10, 11, 10))
  assert.deepStrictEqual(vwap([bar(0, 1, 3), bar(1, 3, 3), bar(864e5, 5, 5)]).map(r => r.vwap), [(1 + 3 + 3) / 3, (7 / 3 + 3) / 2, 5])
  assert.deepStrictEqual(vwap([bar(0, 1, 3), bar(1, 3, 3), bar(864e5, 5, 5)], false).map(r => r.vwap), [(1 + 3 + 3) / 3, (7 / 3 + 3) / 2, (7 / 3 + 3 + 5) / 3])
  // pivots: yesterday H 110 L 90 C 100 -> P 100, R1 110, S1 90, R2 120, S2 80, R3 130, S3 70
  const pv = pivotLevels([bar(0, 90, 110, 100), bar(864e5, 95, 96)]), pvOf = set => pv.filter(l => l.set === set).map(l => [l.label, +l.value.toFixed(4)])
  assert.deepStrictEqual(pv.filter(l => l.set === 0 || l.label === 'P').map(l => [l.label, l.value, l.t]),
    [['P', 100, 864e5], ['R3', 130, 864e5], ['R2', 120, 864e5], ['R1', 110, 864e5], ['S1', 90, 864e5], ['S2', 80, 864e5], ['S3', 70, 864e5]])
  assert.strictEqual(pivotLevels([bar(0, 50, 60), bar(864e5, 90, 110, 100)], true).find(l => l.label === 'P').value, 100)  // closed: from the newest
  // Fibonacci: P ± 0.382, 0.618, 1 × 20; Camarilla: C ± 1.1 × 20 / 12, 6, 4, 2 (§11.3)
  assert.deepStrictEqual(pvOf(1), [['Fib R1', 107.64], ['Fib S1', 92.36], ['Fib R2', 112.36], ['Fib S2', 87.64], ['Fib R3', 120], ['Fib S3', 80]])
  assert.deepStrictEqual(pvOf(2), [['Cam R1', 101.8333], ['Cam S1', 98.1667], ['Cam R2', 103.6667], ['Cam S2', 96.3333], ['Cam R3', 105.5], ['Cam S3', 94.5], ['Cam R4', 111], ['Cam S4', 89]])
  // VWAP bands: tp 10 and 20, volume 1 each -> VWAP 15, σ = √((100 + 400) / 2 − 225) = 5 (§11.1); m 0: no band
  const vb = vwap([bar(0, 10, 10), bar(1, 20, 20)], true, 1, 2)[1]
  assert.deepStrictEqual(vb, { vwap: 15, u1: 20, l1: 10, u2: 25, l2: 5 })
  assert.deepStrictEqual(vwap([bar(0, 10, 10), bar(1, 20, 20)], true, 0, 2)[1], { vwap: 15, u2: 25, l2: 5 })
  // ADR: 14 days of range 10, today 100-105 -> ADR max 110, min 95; 13 days: none; market closed: none (§11.4)
  const flatDays = n => Array.from({ length: n }, (_, i) => bar(i * 864e5, 90, 100))
  assert.deepStrictEqual(adrLevels([...flatDays(14), bar(14 * 864e5, 100, 105)]).map(l => [l.label, l.value, l.t]), [['ADR max', 110, 14 * 864e5], ['ADR min', 95, 14 * 864e5]])
  assert.deepStrictEqual(adrLevels([...flatDays(13), bar(13 * 864e5, 100, 105)]), [])
  assert.deepStrictEqual(adrLevels([...flatDays(15)], true), [])
  // RVOL (§11.5), 2 days back. Day 0: 10 at 00:00, 20 at 01:00; day 1: 30, 40; day 2: 20, 60, and 5 at 00:30
  const vb3 = (d, h, volume) => ({ timestamp: d * 864e5 + h * 36e5, open: 1, high: 1, low: 1, close: 1, volume })
  const rv = [vb3(0, 0, 10), vb3(0, 1, 20), vb3(1, 0, 30), vb3(1, 1, 40), vb3(2, 0, 20), vb3(2, 0.5, 5), vb3(2, 1, 60)]
  // cumulative: 20 / avg(10, 30); 25 / avg(10, 30) (no 00:30 bar: the one before); 85 / avg(30, 70)
  assert.deepStrictEqual(rvol(rv, 2, 1).map(r => r.rvol), [undefined, undefined, undefined, undefined, 1, 1.25, 1.7])
  // regular: 20 / avg(10, 30); 5 / avg(10, 30); 60 / avg(20, 40)
  assert.deepStrictEqual(rvol(rv, 2, 0).map(r => r.rvol), [undefined, undefined, undefined, undefined, 1, 0.25, 2])
  // opening range 30 min: London 08:00-08:30 UTC in winter (bars 96-101 of a 5m day), on a broker clock 2 h ahead
  const or = Object.fromEntries(openingRanges(m5, off, now, 30).map(l => [l.label, [l.value, l.kind]]))
  assert.deepStrictEqual(or, { 'OR Londra max': [8 * 12 + 6, 'or'], 'OR Londra min': [8 * 12, 'or'] })  // New York not open yet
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
  // Squeeze (§12), n = 3. Steady rise of 1 a bar: d = 1 everywhere, mom 1 from bar 2n − 2 = 4; 2σ = 1.63 vs TR 1
  const rise = Array.from({ length: 6 }, (_, i) => bar(i, i, i, i))
  assert.deepStrictEqual(squeeze(rise, 3, 2, 2).slice(3, 5), [{}, { mom: 1, sqz: 0, on: true }])
  assert.strictEqual(squeeze(rise, 3, 2, 1.5)[5].on, false)
  // closes 0 0 0 0 3: d = 0, 0, 1.75 on bars 2-4; line through (0,0) (1,0) (2,1.75) read at 2: 35/24
  assert.ok(Math.abs(squeeze([0, 0, 0, 0, 3].map((c, i) => bar(i, c, c, c)), 3, 2, 1.5)[4].mom - 35 / 24) < 1e-12)
  // flat price: no squeeze (σ and TR both 0), momentum 0
  assert.deepStrictEqual(squeeze(Array.from({ length: 5 }, (_, i) => bar(i, 5, 5)), 2, 2, 1.5)[4], { mom: 0, sqz: 0, on: false })
  console.log('ok indicators')
}
