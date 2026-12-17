// Market calendar: the hours a symbol really trades, read from its candles, so a point before the first loaded candle or
// after the last one sits as many candles away as there are (or will be) in between. The library counts by the clock,
// weekends included: on 17/12/2026 a gold ray drawn on 4h passed at 3591 there and at 3446 on 5m, where only four days
// of candles are loaded; and a point in the future came closer by two days of candles every weekend.
// Pure functions, no page: `node web/calendar.js` checks them.
const HOUR = 36e5, DAY = 24 * HOUR
// h1, h4, d1: candles of the symbol, oldest first (each list may go further back than the one before). years: how far ahead
function marketCalendar (h1, h4 = [], d1 = [], years = 3) {
  const times = l => l.map(b => b.timestamp), hourOfWeek = t => Math.floor(t / HOUR) % 168
  h1 = times(h1); h4 = times(h4); d1 = times(d1)
  // the weekly timetable: hours open in at least half of the weeks seen (a holiday does not close them, an odd candle does not open them)
  const seen = {}, weeks = (h1.at(-1) - h1[0]) / (7 * DAY)
  for (const t of h1) seen[hourOfWeek(t)] = (seen[hourOfWeek(t)] || 0) + 1
  const open = new Set(Object.keys(seen).filter(k => seen[k] >= weeks / 2).map(Number))
  const hours = [], fill = (from, to) => { for (let t = from; t < to; t += HOUR) if (open.has(hourOfWeek(t))) hours.push(t) }
  // past: the days of the daily candles, then the 4h ones, then the real hours; holidays have no candle, so they are out
  const from4 = h4[0] < h1[0] ? h4[0] : h1[0]
  for (const t of d1) if (t < from4) fill(t, Math.min(t + DAY, from4))
  for (const t of h4) if (t < h1[0]) fill(t, Math.min(t + 4 * HOUR, h1[0]))
  for (const t of h1) hours.push(t)
  // ponytail: a future holiday counts as open until its day has passed; a list of holidays per broker if it ever matters
  fill(h1.at(-1) + HOUR, h1.at(-1) + years * 365 * DAY)
  const lists = {}  // candle starts per timeframe from 1h up
  const starts = ms => lists[ms] ??= ms <= HOUR ? hours : [...new Set(hours.map(t => Math.floor(t / ms) * ms))]
  const per = ms => Math.max(1, HOUR / ms)  // candles in an hour
  const rate = l => (l.length - 1) / (l.at(-1) - l[0])  // outside the calendar: its average
  // Candle number of a time, with the part of the candle already gone as decimals
  function pos (t, ms) {
    const l = starts(ms), k = per(ms), n = l.length - 1
    if (t < l[0]) return (t - l[0]) * rate(l) * k
    if (t >= l[n]) return (n + (t - l[n]) * rate(l)) * k
    let lo = 0, hi = n
    while (hi - lo > 1) { const m = (lo + hi) >> 1; l[m] <= t ? lo = m : hi = m }
    return (lo + Math.min((t - l[lo]) / Math.max(ms, HOUR), 1 - 1e-9)) * k  // market closed: the end of the last candle
  }
  // The time of a candle number: the opposite of pos
  function at (p, ms) {
    const l = starts(ms), k = per(ms), n = l.length - 1, q = p / k, i = Math.floor(q + 1e-9)
    if (q < 0) return Math.round(l[0] + q / rate(l))
    if (i >= n) return Math.round(l[n] + (q - n) / rate(l))
    return Math.round(l[i] + Math.max(0, q - i) * Math.max(ms, HOUR))
  }
  return { pos, at, last: h1.at(-1) }
}
// A drawing saved before the calendar: its points in the future were placed by the clock, weekends included. Returns the
// same points at the times where they are seen now, counted in the candles of the timeframe they were drawn on (the
// largest one all its points fall on)
function toCalendar (cal, points) {
  const ms = [DAY, 8 * HOUR, 4 * HOUR, HOUR, HOUR / 2, HOUR / 4, HOUR / 12].find(m => points.every(p => p.timestamp % m === 0)) || HOUR / 60
  const last = Math.floor(cal.last / ms) * ms
  return points.map(p => p.timestamp <= last + ms ? p : { ...p, timestamp: cal.at(Math.floor(cal.pos(last, ms) + 1e-6) + (p.timestamp - last) / ms, ms) })
}
if (typeof module !== 'undefined') module.exports = { marketCalendar, toCalendar }

if (typeof module !== 'undefined' && require.main === module) {
  const assert = require('assert')
  // a market like gold at the broker: Monday to Friday, 01:00 to 24:00
  const isOpen = t => { const d = new Date(t); return d.getUTCDay() % 6 && d.getUTCHours() > 0 }
  const now = Date.UTC(2026, 11, 16, 13), bars = (ms, from, to) => {
    const s = new Set(); for (let t = from; t < to; t += Math.min(ms, HOUR)) if (isOpen(t)) s.add(Math.floor(t / ms) * ms)
    return [...s].map(timestamp => ({ timestamp }))
  }
  const cal = marketCalendar(bars(HOUR, now - 60 * DAY, now + HOUR), bars(4 * HOUR, now - 200 * DAY, now + HOUR), bars(DAY, now - 900 * DAY, now + HOUR))
  for (const ms of [HOUR / 60, HOUR / 12, HOUR / 4, HOUR, 4 * HOUR, 8 * HOUR, DAY]) {
    // past and future: as many candles as there really are
    const last = Math.floor(now / ms) * ms, real = bars(ms, now - 400 * DAY, now + 90 * DAY).map(b => b.timestamp), n = real.indexOf(last)
    for (let i = ms < HOUR ? n - 20000 : 1; i < real.length; i += 7) {
      if (i < 0) continue
      assert.equal(Math.floor(cal.pos(real[i], ms) + 1e-6) - Math.floor(cal.pos(last, ms) + 1e-6), i - n, `pos ${ms} ${new Date(real[i]).toISOString()}`)
      assert.equal(cal.at(cal.pos(last, ms) + i - n, ms), real[i], `at ${ms}`)
    }
  }
  // outside the calendar: still in order, and there and back gives the same time
  for (const t of [now - 4000 * DAY, now + 3000 * DAY]) assert.ok(Math.abs(cal.at(cal.pos(t, HOUR), HOUR) - t) < 10)
  // an old drawing keeps its place: 60 candles of 4h by the clock are 60 candles of the market
  const l4 = Math.floor(now / 4 / HOUR) * 4 * HOUR, [a, b] = toCalendar(cal, [{ timestamp: l4 - 80 * HOUR, value: 1 }, { timestamp: l4 + 240 * HOUR, value: 2 }])
  assert.deepEqual(a, { timestamp: l4 - 80 * HOUR, value: 1 })
  assert.equal(Math.round(cal.pos(b.timestamp, 4 * HOUR) - cal.pos(l4, 4 * HOUR)), 60); assert.equal(b.value, 2)
  // a market that never closes: nothing changes
  const all = marketCalendar(Array.from({ length: 900 }, (_, i) => ({ timestamp: now - (899 - i) * HOUR })))
  assert.equal(Math.round(all.pos(now + 500 * HOUR, HOUR) - all.pos(now - 700 * HOUR, HOUR)), 1200)
  console.log('ok calendar')
}
