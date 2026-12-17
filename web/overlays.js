/**
 * Extra drawing tools for KLineChart 10.
 *
 * Part 1 is ported from KLineChart Pro 0.1.1 (https://github.com/klinecharts/pro, src/extension),
 * by liihuu, licensed under the Apache License, Version 2.0 (copy in vendor/klinecharts-LICENSE.txt).
 * Changes from the original: TypeScript removed, shared code folded into helpers, adapted to
 * KLineChart 10 (point.value instead of point.price, price precision read from the symbol),
 * colours taken from the page theme.
 *
 * Part 2 (measure, position, pitchfork, ellipse, polyline, regression channel, fixed range volume profile,
 * Fibonacci time zones, Gann fan, zone to the right, anchored VWAP, arrows, cross, highlighter, info line, patterns,
 * flat channel, arc, curve, projection, text tools) is original to this project.
 */
const OV = {}  // theme colours, filled by theme() in index.html
const ALERT_TOOLS = ['horizontalStraightLine', 'horizontalRayLine', 'horizontalSegment', 'priceLine', 'segment', 'rayLine', 'straightLine']  // lines that can carry a price alert
const TREND = ['segment', 'rayLine', 'straightLine', 'arrow', 'parallelStraightLine', 'priceChannelLine']  // lines that slope
const FILL_TOOLS = ['rect', 'rectRight', 'circle', 'ellipse', 'triangle', 'parallelogram', 'gannBox', 'regressionChannel', 'flatChannel', 'xabcd']  // their area takes the fill chosen in the look bar
const NEEDS_TEXT =['simpleAnnotation', 'simpleTag', 'textBox', 'freeText', 'callout', 'textLine']  // tools that are text: typed right after the click, no note on top
// Decimals to show: the symbol's, or more (up to 6) when a typed price has them; a dragged price keeps the symbol's
const exactDigits = (v, d) => { for (let n = d; n <= 6; n++) if (Math.abs(v - +v.toFixed(n)) < 1e-9) return n; return d }
// Rectangle: corners 0 and 1, then four handles in the middle of the sides that stretch one side only
// (2, 3: left and right, they keep the prices; 4, 5: top and bottom, they keep the times). The library calls
// performEventPressedMove after a point moves and when a saved one is loaded: old two-point rectangles get them there.
function rectSides (p, i) {
  const [a, b] = p
  if (i === 2 || i === 3) [a, b][i - 2].timestamp = p[i].timestamp
  if (i === 4 || i === 5) [a, b][i - 4].value = p[i].value
  for (const q of [a, b]) delete q.dataIndex  // the time decides where a point sits
  const tm = (a.timestamp + b.timestamp) / 2, vm = (a.value + b.value) / 2
  ;[{ timestamp: a.timestamp, value: vm }, { timestamp: b.timestamp, value: vm }, { timestamp: tm, value: a.value }, { timestamp: tm, value: b.value }]
    .forEach((q, k) => { p[k + 2] = Object.assign(p[k + 2] || {}, q); delete p[k + 2].dataIndex })
}
;(() => {
const KU = klinecharts.utils
const reg = t => klinecharts.registerOverlay({ needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true, ...t })

const rotate = (c, o, a) => ({ x: (c.x - o.x) * Math.cos(a) - (c.y - o.y) * Math.sin(a) + o.x, y: (c.x - o.x) * Math.sin(a) + (c.y - o.y) * Math.cos(a) + o.y })
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const angle = (a, b) => Math.atan2(b.y - a.y, b.x - a.x)
const box = (a, b) => ({ coordinates: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }] })
const price = (chart, v) => KU.formatThousands(v.toFixed(exactDigits(v, chart.getSymbol()?.pricePrecision ?? 2)), ',')  // same format as the price scale
const plain = { backgroundColor: 'transparent' }  // small labels sit on the chart without a box
// Line from a through b up to the edge of the pane
function ray (a, b, bounding) {
  if (a.x === b.x) return a.y === b.y ? [] : [{ coordinates: [a, { x: a.x, y: b.y > a.y ? bounding.height : 0 }] }]
  const x = b.x > a.x ? bounding.width : 0
  return [{ coordinates: [a, { x, y: KU.getLinearYFromCoordinates(a, b, { x, y: a.y }) }] }]
}
// Horizontal lines with "price (percent)" labels between the x of a and b; from and to are { y, v } at 0% and 100%
function levels (chart, ks, from, to, a, b) {
  const rows = ks.map(k => ({ k, y: from.y + (to.y - from.y) * k, v: from.v + (to.v - from.v) * k }))
  return [
    { type: 'line', attrs: rows.map(r => ({ coordinates: [{ x: a.x, y: r.y }, { x: b.x, y: r.y }] })) },
    { type: 'text', ignoreEvent: true, styles: plain, attrs: rows.map(r => ({ x: Math.min(a.x, b.x), y: r.y, baseline: 'bottom', text: `${price(chart, r.v)} (${(r.k * 100).toFixed(1)}%)` })) },
  ]
}
const tagged = (c, tags) => ({ type: 'text', ignoreEvent: true, styles: plain, attrs: c.map((p, i) => ({ ...p, baseline: 'bottom', text: `(${tags ? tags[i] : i})` })) })

// --- Part 1: from KLineChart Pro -------------------------------------------------
for (const [name, totalStep] of [['threeWaves', 5], ['fiveWaves', 7], ['eightWaves', 10], ['anyWaves', Number.MAX_SAFE_INTEGER]]) {
  reg({ name, totalStep, createPointFigures: ({ coordinates: c }) => [{ type: 'line', attrs: { coordinates: c } }, tagged(c)] })
}
for (const [name, tags, polys] of [['abcd', 'ABCD', []], ['xabcd', 'XABCD', [[0, 1, 2], [2, 3, 4]]]]) {
  reg({ name, totalStep: tags.length + 1, createPointFigures: ({ coordinates: c }) => [
    { type: 'line', attrs: { coordinates: c } },
    { type: 'line', styles: { style: 'dashed' }, attrs: c.slice(2).map((p, i) => ({ coordinates: [c[i], p] })) },
    { type: 'polygon', ignoreEvent: true, styles: { style: 'fill' }, attrs: polys.filter(t => c.length > t[2]).map(t => ({ coordinates: t.map(i => c[i]) })) },
    tagged(c, tags),
  ] })
}
reg({ name: 'arrow', totalStep: 3, createPointFigures: ({ coordinates: c }) => {
  if (c.length < 2) return []
  const a = angle(c[0], c[1])
  return [
    { type: 'line', attrs: { coordinates: c } },
    { type: 'line', ignoreEvent: true, attrs: { coordinates: [rotate({ x: c[1].x - 8, y: c[1].y + 4 }, c[1], a), c[1], rotate({ x: c[1].x - 8, y: c[1].y - 4 }, c[1], a)] } },
  ]
} })
reg({ name: 'rect', totalStep: 3, createPointFigures: ({ coordinates: c }) => c.length < 2 ? [] : [{ type: 'polygon', attrs: box(c[0], c[1]), styles: { style: 'stroke_fill' } }],
  performEventPressedMove: ({ points, performPointIndex }) => { if (points.length > 1) rectSides(points, performPointIndex) } })
reg({ name: 'circle', totalStep: 3, createPointFigures: ({ coordinates: c }) => c.length < 2 ? [] : [{ type: 'circle', attrs: { ...c[0], r: dist(c[0], c[1]) }, styles: { style: 'stroke_fill' } }] })
reg({ name: 'triangle', totalStep: 4, createPointFigures: ({ coordinates: c }) => [{ type: 'polygon', attrs: { coordinates: c }, styles: { style: 'stroke_fill' } }] })
reg({ name: 'parallelogram', totalStep: 4,
  createPointFigures: ({ coordinates: c }) => {
    if (c.length === 2) return [{ type: 'line', ignoreEvent: true, attrs: { coordinates: c } }]
    if (c.length === 3) return [{ type: 'polygon', attrs: { coordinates: [c[0], c[1], c[2], { x: c[0].x + c[2].x - c[1].x, y: c[2].y }] }, styles: { style: 'stroke_fill' } }]
    return []
  },
  // the first side stays horizontal
  performEventPressedMove: ({ points, performPointIndex, performPoint }) => { if (performPointIndex < 2) points[0].value = points[1].value = performPoint.value },
  performEventMoveForDrawing: ({ currentStep, points, performPoint }) => { if (currentStep === 2) points[0].value = performPoint.value },
})
reg({ name: 'fibonacciSegment', totalStep: 3, createPointFigures: ({ chart, coordinates: c, overlay: { points: p } }) => c.length < 2 ? []
  : levels(chart, [1, .786, .618, .5, .382, .236, 0], { y: c[1].y, v: p[1].value }, { y: c[0].y, v: p[0].value }, c[0], c[1]) })
reg({ name: 'fibonacciExtension', totalStep: 4, createPointFigures: ({ chart, coordinates: c, overlay: { points: p } }) => [
  { type: 'line', attrs: { coordinates: c }, styles: { style: 'dashed' } },
  ...(c.length < 3 ? [] : levels(chart, [0, .236, .382, .5, .618, .786, 1], { y: c[2].y, v: p[2].value },
    { y: c[2].y + c[1].y - c[0].y, v: p[2].value + p[1].value - p[0].value }, c[1], c[2])),
] })
reg({ name: 'fibonacciCircle', totalStep: 3, createPointFigures: ({ coordinates: c }) => {
  if (c.length < 2) return []
  const ks = [.236, .382, .5, .618, .786, 1], r = dist(c[0], c[1])
  return [
    { type: 'circle', attrs: ks.map(k => ({ ...c[0], r: r * k })), styles: { style: 'stroke' } },
    { type: 'text', ignoreEvent: true, styles: plain, attrs: ks.map(k => ({ x: c[0].x, y: c[0].y + r * k + 6, text: `${(k * 100).toFixed(1)}%` })) },
  ]
} })
reg({ name: 'fibonacciSpiral', totalStep: 3, createPointFigures: ({ coordinates: c, bounding }) => {
  if (c.length < 2) return []
  const r0 = dist(c[0], c[1]) / Math.sqrt(24), a = angle(c[0], c[1])
  const arcs = [
    { ...rotate({ x: c[0].x - r0, y: c[0].y }, c[0], a), r: r0, startAngle: a, endAngle: a + Math.PI / 2 },
    { ...rotate({ x: c[0].x - r0, y: c[0].y - r0 }, c[0], a), r: r0 * 2, startAngle: a + Math.PI / 2, endAngle: a + Math.PI },
  ]
  let x = c[0].x - r0, y = c[0].y - r0
  for (let i = 2; i < 9; i++) {
    const prev = arcs[i - 2].r, q = i % 4
    if (q === 0) x -= prev; else if (q === 1) y -= prev; else if (q === 2) x += prev; else y += prev
    const startAngle = a + q * Math.PI / 2
    arcs.push({ ...rotate({ x, y }, c[0], a), r: prev + arcs[i - 1].r, startAngle, endAngle: startAngle + Math.PI / 2 })
  }
  return [{ type: 'arc', attrs: arcs }, { type: 'line', attrs: ray(c[0], c[1], bounding) }]
} })
reg({ name: 'fibonacciSpeedResistanceFan', totalStep: 3, createPointFigures: ({ coordinates: c, bounding }) => {
  if (c.length < 2) return []
  const grid = [], fan = [], texts = []
  const xo = c[1].x > c[0].x ? -38 : 4, yo = c[1].y > c[0].y ? -2 : 20
  for (const k of [1, .75, .618, .5, .382, .25, 0]) {
    const x = c[1].x - (c[1].x - c[0].x) * k, y = c[1].y - (c[1].y - c[0].y) * k
    grid.push({ coordinates: [{ x, y: c[0].y }, { x, y: c[1].y }] }, { coordinates: [{ x: c[0].x, y }, { x: c[1].x, y }] })
    fan.push(...ray(c[0], { x, y: c[1].y }, bounding), ...ray(c[0], { x: c[1].x, y }, bounding))
    texts.push({ x: c[0].x + xo, y: y + 10, text: k.toFixed(3) }, { x: x - 18, y: c[0].y + yo, text: k.toFixed(3) })
  }
  return [{ type: 'line', attrs: grid }, { type: 'line', attrs: fan }, { type: 'text', ignoreEvent: true, styles: plain, attrs: texts }]
} })
reg({ name: 'gannBox', totalStep: 3, createPointFigures: ({ coordinates: [a, b] }) => {
  if (!b) return []
  const q = (b.y - a.y) / 4, w = b.x - a.x, bl = { x: a.x, y: b.y }
  const seg = (p, x, y) => ({ coordinates: [p, { x, y }] })
  return [
    { type: 'polygon', attrs: box(a, b), styles: { style: 'stroke_fill' } },
    { type: 'line', styles: { style: 'dashed' }, attrs: [
      seg(a, b.x, b.y - q), seg(a, b.x, b.y - q * 2), seg(bl, b.x, a.y + q), seg(bl, b.x, a.y + q * 2),
      seg(a, a.x + w * .236, b.y), seg(a, a.x + w * .5, b.y), seg(bl, a.x + w * .236, a.y), seg(bl, a.x + w * .5, a.y)] },
    { type: 'line', attrs: [seg(a, b.x, b.y), seg(bl, b.x, a.y)] },
  ]
} })

// --- Part 2: ours -------------------------------------------------------------------
function span (ms) {
  const s = Math.round(Math.abs(ms) / 1000)
  if (s < 60) return s + 's'
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60)
  return [d && d + 'g', h && h + 'h', m && m + 'm'].filter(Boolean).join(' ')
}
const pct = (dv, base) => (Math.abs(dv) / base * 100).toFixed(2) + '%'
const label = (x, y, text, color, up) => ({ type: 'text', ignoreEvent: true, attrs: { x, y, text, align: 'center', baseline: up ? 'bottom' : 'top' },
  styles: { color: OV.fg, backgroundColor: OV.card, borderColor: color, borderSize: 1, borderRadius: 6, paddingLeft: 8, paddingRight: 8, paddingTop: 5, paddingBottom: 5 } })

// Measure: price change, percent, bars and time between two points
reg({ name: 'measure', totalStep: 3, createPointFigures: ({ chart, coordinates: c, overlay: { points: p } }) => {
  if (c.length < 2) return []
  const dv = p[1].value - p[0].value, up = dv >= 0, color = up ? OV.up : OV.down, sign = up ? '+' : '−'
  const mx = (c[0].x + c[1].x) / 2, my = (c[0].y + c[1].y) / 2
  const bars = Math.round(Math.abs(c[1].x - c[0].x) / chart.getBarSpace().bar)
  const time = span(p[1].timestamp - p[0].timestamp)
  const text = `${up ? '▲' : '▼'} ${sign}${price(chart, Math.abs(dv))}  ${sign}${pct(dv, p[0].value)}  ·  ${bars} barre  ·  ${time}`
  return [
    { type: 'polygon', attrs: box(c[0], c[1]), styles: { style: 'fill', color: color + '22' } },
    { type: 'line', ignoreEvent: true, styles: { color }, attrs: [{ coordinates: [{ x: mx, y: c[0].y }, { x: mx, y: c[1].y }] }, { coordinates: [{ x: c[0].x, y: my }, { x: c[1].x, y: my }] }] },
    label(mx, up ? Math.min(c[0].y, c[1].y) - 8 : Math.max(c[0].y, c[1].y) + 8, text, color, up),
  ]
} })

// Position: entry, stop, target. Long when the stop is below the entry, short when above. A drawing only: no orders.
const sameBar = (points, i) => { if (points[i] && points[1]) { points[i].timestamp = points[1].timestamp; points[i].dataIndex = points[1].dataIndex } }
reg({ name: 'position', totalStep: 4,
  createPointFigures: ({ chart, coordinates: c, overlay: { points: p } }) => {
    if (c.length < 2) return []
    const long = p[1].value < p[0].value, risk = Math.abs(p[1].value - p[0].value), mx = (c[0].x + c[1].x) / 2
    const zone = (y, color) => ({ type: 'polygon', attrs: box(c[0], { x: c[1].x, y }), styles: { style: 'fill', color: color + '26' } })
    const figs = [zone(c[1].y, OV.down), label(mx, c[1].y + (long ? 8 : -8), `Stop ${price(chart, p[1].value)}  −${pct(risk, p[0].value)}`, OV.down, !long)]
    let rr = '—'
    if (c[2]) {
      const reward = (p[2].value - p[0].value) * (long ? 1 : -1)
      if (reward > 0 && risk > 0) rr = '1 : ' + (reward / risk).toFixed(2)
      figs.push(zone(c[2].y, OV.up), label(mx, c[2].y + (c[2].y < c[0].y ? -8 : 8), `Obiettivo ${price(chart, p[2].value)}  ${reward < 0 ? '−' : '+'}${pct(reward, p[0].value)}`, OV.up, c[2].y < c[0].y))
    }
    figs.push({ type: 'line', attrs: { coordinates: [c[0], { x: c[1].x, y: c[0].y }] } },
      label(mx, c[0].y, `${long ? 'Long' : 'Short'} ${price(chart, p[0].value)}  ·  R/R ${rr}`, OV.accent, false))
    figs.at(-1).attrs.baseline = 'middle'
    return figs
  },
  // the target handle sits on the same bar as the stop: only its price matters
  performEventMoveForDrawing: ({ currentStep, points }) => { if (currentStep === 3) sameBar(points, 2) },
  performEventPressedMove: ({ points }) => sameBar(points, 2),
})

// Andrews pitchfork: pivot, then the two swing points
reg({ name: 'pitchfork', totalStep: 4, createPointFigures: ({ coordinates: c, bounding }) => {
  if (c.length < 3) return [{ type: 'line', attrs: { coordinates: c }, styles: { style: 'dashed' } }]
  const m = { x: (c[1].x + c[2].x) / 2, y: (c[1].y + c[2].y) / 2 }, dx = m.x - c[0].x, dy = m.y - c[0].y
  return [
    { type: 'line', attrs: { coordinates: [c[1], c[2]] }, styles: { style: 'dashed' } },
    { type: 'line', attrs: [...ray(c[0], m, bounding), ...ray(c[1], { x: c[1].x + dx, y: c[1].y + dy }, bounding), ...ray(c[2], { x: c[2].x + dx, y: c[2].y + dy }, bounding)] },
  ]
} })

// Ellipse inside the box of two corners (a polygon: KLineChart has no ellipse figure)
reg({ name: 'ellipse', totalStep: 3, createPointFigures: ({ coordinates: c }) => {
  if (c.length < 2) return []
  const cx = (c[0].x + c[1].x) / 2, cy = (c[0].y + c[1].y) / 2, rx = Math.abs(c[1].x - c[0].x) / 2, ry = Math.abs(c[1].y - c[0].y) / 2
  const pts = Array.from({ length: 64 }, (_, i) => ({ x: cx + rx * Math.cos(i * Math.PI / 32), y: cy + ry * Math.sin(i * Math.PI / 32) }))
  return [{ type: 'polygon', attrs: { coordinates: pts }, styles: { style: 'stroke_fill' } }]
} })

// Polyline: any number of points, a double click ends it
reg({ name: 'polyline', totalStep: Number.MAX_SAFE_INTEGER, createPointFigures: ({ coordinates: c }) => [{ type: 'line', attrs: { coordinates: c } }] })

// A drawing that starts before the oldest loaded candle would count the wrong bars: a hint instead, at the left edge.
// Scrolling there makes the chart load the older candles, then the numbers come
const early = (xs, xAxis) => Math.round(xAxis.convertFromPixel(Math.min(...xs))) < 0
const loadHint = (xAxis, y) => [{ type: 'text', ignoreEvent: true, styles: plain,
  attrs: { x: Math.max(xAxis.convertToPixel(0), 0) + 4, y, baseline: 'middle', text: 'Scorri a sinistra: mancano candele' } }]
// First and last bar index under the x of two points, in order, inside the data
const barRange = (data, c, xAxis) => [c[0].x, c[1].x].map(x => Math.round(xAxis.convertFromPixel(x))).sort((a, b) => a - b).map(i => Math.max(0, Math.min(data.length - 1, i)))

// Regression channel: least squares line of the closes between the two points, bands at ±2 standard deviations
const REG_DEV = 2
reg({ name: 'regressionChannel', totalStep: 3, createPointFigures: ({ chart, coordinates: c, xAxis, yAxis }) => {
  if (c.length < 2) return []
  if (early([c[0].x, c[1].x], xAxis)) return loadHint(xAxis, c[0].y)
  const data = chart.getDataList(), [i0, i1] = barRange(data, c, xAxis), n = i1 - i0 + 1
  if (n < 2) return []
  let sx = 0, sy = 0, sxy = 0, sxx = 0
  for (let i = i0; i <= i1; i++) { const y = data[i].close; sx += i; sy += y; sxy += i * y; sxx += i * i }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx), base = (sy - slope * sx) / n, at = i => base + slope * i
  let ss = 0
  for (let i = i0; i <= i1; i++) ss += (data[i].close - at(i)) ** 2
  const d = Math.sqrt(ss / n) * REG_DEV
  const x0 = xAxis.convertToPixel(i0), x1 = xAxis.convertToPixel(i1)
  const seg = k => ({ coordinates: [{ x: x0, y: yAxis.convertToPixel(at(i0) + k) }, { x: x1, y: yAxis.convertToPixel(at(i1) + k) }] })
  return [
    { type: 'polygon', ignoreEvent: true, styles: { style: 'fill' }, attrs: { coordinates: [...seg(d).coordinates, ...seg(-d).coordinates.reverse()] } },
    { type: 'line', attrs: [seg(d), seg(-d)] },
    { type: 'line', styles: { style: 'dashed' }, attrs: seg(0) },
  ]
} })

// Fixed range volume profile: rangeProfile (indicators.js) of the bars between the two points, drawn like the daily
// one: buying then selling volume per row from the left edge, value area stronger, POC solid, VAH and VAL dashed
const FRVP = { rows: 24, va: 70, width: .7 }  // width: longest row as a share of the range
reg({ name: 'fixedRangeVolumeProfile', totalStep: 3, needDefaultYAxisFigure: false, createPointFigures: ({ chart, coordinates: c, xAxis, yAxis }) => {
  if (c.length < 2) return []
  if (early([c[0].x, c[1].x], xAxis)) return loadHint(xAxis, c[0].y)
  const data = chart.getDataList(), [i0, i1] = barRange(data, c, xAxis)
  if (!data.length) return []
  const p = rangeProfile(data.slice(i0, i1 + 1), FRVP.rows, FRVP.va), tot = p.up.map((u, i) => u + p.dn[i]), max = Math.max(...tot) || 1
  const x0 = xAxis.convertToPixel(i0), x1 = Math.max(xAxis.convertToPixel(i1), x0 + 1), w = (x1 - x0) * FRVP.width
  const y = k => yAxis.convertToPixel(p.lo + k * p.step), rows = []
  for (let i = 0; i < FRVP.rows; i++) {
    const top = y(i + 1), h = Math.max(1, y(i) - top - 1), wu = w * p.up[i] / max, wd = w * p.dn[i] / max, a = i >= p.val && i <= p.vah ? '61' : '29'
    if (wu) rows.push({ type: 'rect', attrs: { x: x0, y: top, width: wu, height: h }, styles: { style: 'fill', color: OV.up + a } })
    if (wd) rows.push({ type: 'rect', attrs: { x: x0 + wu, y: top, width: wd, height: h }, styles: { style: 'fill', color: OV.down + a } })
  }
  const line = k => ({ coordinates: [{ x: x0, y: y(k) }, { x: x1, y: y(k) }] }), poc = p.lo + (p.poc + .5) * p.step
  return [
    ...rows,
    { type: 'line', styles: { color: OV.accent, style: 'dashed', dashedValue: [3, 3] }, attrs: [line(p.vah + 1), line(p.val)] },
    { type: 'line', styles: { color: OV.accent, size: 2 }, attrs: line(p.poc + .5) },
    { type: 'text', ignoreEvent: true, styles: { color: OV.fg, backgroundColor: OV.card + 'cc', paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2 },
      attrs: { x: x1, y: y(p.poc + .5) - 3, align: 'right', baseline: 'bottom', text: `POC ${price(chart, poc)}` } },
  ]
} })

// Fibonacci time zones: the distance between the two points is one unit, vertical lines at 0, 1, 2, 3, 5, 8...
reg({ name: 'fibonacciTimeZones', totalStep: 3, needDefaultYAxisFigure: false, createPointFigures: ({ coordinates: c, bounding }) => {
  if (c.length < 2) return []
  const unit = c[1].x - c[0].x, ks = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89]
  const xs = ks.map(k => ({ k, x: c[0].x + unit * k })).filter(z => z.x >= 0 && z.x <= bounding.width)
  return [
    { type: 'line', attrs: xs.map(z => ({ coordinates: [{ x: z.x, y: 0 }, { x: z.x, y: bounding.height }] })) },
    { type: 'text', ignoreEvent: true, styles: plain, attrs: xs.map(z => ({ x: z.x + 3, y: bounding.height - 4, baseline: 'bottom', text: String(z.k) })) },
  ]
} })

// Gann fan: the second point sets the 1x1 line; the others are price x time multiples of it
reg({ name: 'gannFan', totalStep: 3, createPointFigures: ({ coordinates: c, bounding }) => {
  if (c.length < 2) return []
  const a = c[0], dx = c[1].x - a.x, dy = c[1].y - a.y, rays = [], texts = []
  const r = Math.max(dist(a, c[1]), 160)  // labels at least 160 px from the origin, or they pile up on a small fan
  for (const [p, t] of [[1, 8], [1, 4], [1, 3], [1, 2], [1, 1], [2, 1], [3, 1], [4, 1], [8, 1]]) {
    const end = { x: a.x + dx * t, y: a.y + dy * p }, k = r / (dist(a, end) || 1)
    rays.push(...ray(a, end, bounding)); texts.push({ x: a.x + (end.x - a.x) * k, y: a.y + (end.y - a.y) * k, baseline: 'bottom', text: `${p}x${t}` })
  }
  return [{ type: 'line', attrs: rays }, { type: 'text', ignoreEvent: true, styles: plain, attrs: texts }]
} })

// --- Tools added on 28/11/2026 ---
// Zone stretched to the right edge: two corners, the right side always reaches the edge of the chart
reg({ name: 'rectRight', totalStep: 3, createPointFigures: ({ coordinates: c, bounding }) => c.length < 2 ? []
  : [{ type: 'polygon', attrs: box(c[0], { x: bounding.width, y: c[1].y }), styles: { style: 'stroke_fill' } }] })

// Anchored VWAP: from the clicked bar on, typical price x volume over volume (vwap() in indicators.js, no daily reset).
// With MT5 the volume is the tick count
reg({ name: 'anchoredVwap', totalStep: 2, needDefaultYAxisFigure: false, createPointFigures: ({ chart, coordinates: c, xAxis, yAxis }) => {
  const data = chart.getDataList(); if (!c.length || !data.length) return []
  if (early([c[0].x], xAxis)) return loadHint(xAxis, c[0].y)
  const i0 = Math.max(0, Math.min(data.length - 1, Math.round(xAxis.convertFromPixel(c[0].x))))
  const v = vwap(data.slice(i0), false), { from, to } = chart.getVisibleRange(), pts = []
  for (let i = Math.max(i0, from - 1); i <= Math.min(to, data.length - 1); i++) {
    const y = v[i - i0].vwap; if (y !== undefined) pts.push({ x: xAxis.convertToPixel(i), y: yAxis.convertToPixel(y) })
  }
  const end = pts.at(-1)
  return [{ type: 'line', attrs: { coordinates: pts } }, ...(end ? [{ type: 'text', ignoreEvent: true, styles: plain, attrs: { x: end.x + 4, y: end.y, baseline: 'middle', text: 'VWAP' } }] : [])]
} })

// Arrow under a bar pointing up, or over a bar pointing down (with the magnet the point sits on its low or high).
// Green or red unless a colour was chosen
for (const [name, k] of [['arrowUp', 1], ['arrowDown', -1]]) {
  reg({ name, totalStep: 2, createPointFigures: ({ coordinates: c, overlay: o }) => {
    if (!c.length) return []
    const { x } = c[0], t = c[0].y + k * 4, y = d => t + k * d
    return [{ type: 'polygon', styles: { style: 'fill', color: o.styles?.line?.color || (k > 0 ? OV.up : OV.down) },
      attrs: { coordinates: [{ x, y: t }, { x: x + 7, y: y(10) }, { x: x + 2.5, y: y(10) }, { x: x + 2.5, y: y(22) }, { x: x - 2.5, y: y(22) }, { x: x - 2.5, y: y(10) }, { x: x - 7, y: y(10) }] } }]
  } })
}

// Cross: a horizontal and a vertical line through one point
reg({ name: 'crossLine', totalStep: 2, createPointFigures: ({ coordinates: c, bounding }) => c.length ? [{ type: 'line', attrs: [
  { coordinates: [{ x: 0, y: c[0].y }, { x: bounding.width, y: c[0].y }] }, { coordinates: [{ x: c[0].x, y: 0 }, { x: c[0].x, y: bounding.height }] }] }] : [] })

// Highlighter: a thick see-through brush stroke, amber unless a colour was chosen
reg({ name: 'highlighter', totalStep: 2, drawingMode: 'continuous', needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
  createPointFigures: ({ coordinates: c, overlay: o }) => c.length < 2 ? [] : [{ type: 'line', attrs: { coordinates: c },
    styles: { size: 12, color: (o.styles?.line?.color || '#e0a84a') + '55', smooth: false, lineCap: 'round', lineJoin: 'round' } }] })

// Line with its numbers at the end: price change, percent, bars, angle on screen
reg({ name: 'infoLine', totalStep: 3, createPointFigures: ({ chart, coordinates: c, overlay: { points: p } }) => {
  if (c.length < 2) return []
  const dv = p[1].value - p[0].value, sign = dv >= 0 ? '+' : '−', up = c[1].y <= c[0].y
  const bars = Math.round(Math.abs(c[1].x - c[0].x) / chart.getBarSpace().bar)
  const deg = Math.round(Math.atan2(c[0].y - c[1].y, Math.abs(c[1].x - c[0].x)) * 180 / Math.PI)
  return [{ type: 'line', attrs: { coordinates: c } },
    label(c[1].x, c[1].y + (up ? -8 : 8), `${sign}${price(chart, Math.abs(dv))}  ${sign}${pct(dv, p[0].value)}  ·  ${bars} barre  ·  ${deg}°`, OV.accent, up)]
} })

// Chart patterns: points joined in order, with their names over highs and under lows; sides: pairs of points whose
// line goes on dashed up to the last point (the neckline of head and shoulders, the two sides of a triangle)
const named = (c, tags) => ({ type: 'text', ignoreEvent: true, styles: plain, attrs: c.flatMap((p, i) => {
  if (!tags[i]) return []
  const high = p.y <= (c[i - 1] ?? c[i + 1] ?? p).y
  return [{ x: p.x, y: p.y + (high ? -4 : 4), align: 'center', baseline: high ? 'bottom' : 'top', text: tags[i] }]
}) })
const reach = (a, b, x) => a.x === b.x ? b : { x, y: KU.getLinearYFromCoordinates(a, b, { x, y: a.y }) }
for (const [name, tags, sides] of [
  ['headShoulders', ['', 'Spalla', '', 'Testa', '', 'Spalla', ''], [[2, 4]]],
  ['trianglePattern', ['A', 'B', 'C', 'D', 'E'], [[0, 2], [1, 3]]],
  ['abcPattern', ['', 'A', 'B', 'C'], []],
  ['wxyPattern', ['', 'W', 'X', 'Y'], []],
]) {
  reg({ name, totalStep: tags.length + 1, createPointFigures: ({ coordinates: c }) => {
    const x = Math.max(...c.map(p => p.x))
    return [{ type: 'line', attrs: { coordinates: c } },
      { type: 'line', styles: { style: 'dashed' }, attrs: sides.filter(([, j]) => c[j]).map(([i, j]) => ({ coordinates: [c[i], reach(c[i], c[j], x)] })) },
      named(c, tags)]
  } })
}

// Flat channel: a sloped line (points 1 and 2) and a flat one at the third point's price, over the same bars
reg({ name: 'flatChannel', totalStep: 4, createPointFigures: ({ coordinates: c }) => {
  if (c.length < 2) return []
  const [a, b, f] = c
  if (!f) return [{ type: 'line', attrs: { coordinates: [a, b] } }]
  const fa = { x: a.x, y: f.y }, fb = { x: b.x, y: f.y }
  return [{ type: 'polygon', ignoreEvent: true, styles: { style: 'fill' }, attrs: { coordinates: [a, b, fb, fa] } },
    { type: 'line', attrs: [{ coordinates: [a, b] }, { coordinates: [fa, fb] }] }]
} })

// Arc: from point 1 to point 2, bending through point 3. Curve: points 3 and 4 pull it (an S is possible)
const bez = (ps, n = 40) => Array.from({ length: n + 1 }, (_, k) => {  // Bezier curve as n segments (de Casteljau)
  let q = ps
  while (q.length > 1) q = q.slice(1).map((p, i) => ({ x: q[i].x + (p.x - q[i].x) * k / n, y: q[i].y + (p.y - q[i].y) * k / n }))
  return q[0]
})
reg({ name: 'arc', totalStep: 4, createPointFigures: ({ coordinates: c }) => {
  if (c.length < 3) return [{ type: 'line', attrs: { coordinates: c } }]
  const [a, b, m] = c, ctl = { x: 2 * m.x - (a.x + b.x) / 2, y: 2 * m.y - (a.y + b.y) / 2 }  // the curve passes through m halfway
  return [{ type: 'line', attrs: { coordinates: bez([a, ctl, b]) } }]
} })
reg({ name: 'curve', totalStep: 5, createPointFigures: ({ coordinates: c }) =>
  [{ type: 'line', attrs: { coordinates: c.length < 3 ? c : bez([c[0], ...c.slice(2), c[1]]) } }] })

// Projection: points 1 and 2 pick a piece of chart, point 3 is where its copy starts. The copy keeps the bars' shape
// and moves to the third point's price (its first open lands there), in faded colours
reg({ name: 'chartCopy', totalStep: 4, needDefaultYAxisFigure: false, createPointFigures: ({ chart, coordinates: c, xAxis, yAxis, overlay: { points: p } }) => {
  if (c.length < 2) return []
  const figs = [{ type: 'polygon', ignoreEvent: true, styles: { style: 'fill' }, attrs: box(c[0], c[1]) }], data = chart.getDataList()
  if (!c[2] || !data.length) return figs
  const [i0, i1] = barRange(data, c, xAxis), bars = data.slice(i0, i1 + 1), d = p[2].value - bars[0].open, w = chart.getBarSpace(), wicks = { up: [], dn: [] }
  bars.forEach((b, k) => {
    const x = c[2].x + k * w.bar, yo = yAxis.convertToPixel(b.open + d), yc = yAxis.convertToPixel(b.close + d), up = b.close >= b.open
    wicks[up ? 'up' : 'dn'].push({ coordinates: [{ x, y: yAxis.convertToPixel(b.high + d) }, { x, y: yAxis.convertToPixel(b.low + d) }] })
    figs.push({ type: 'rect', ignoreEvent: true, styles: { style: 'fill', color: (up ? OV.up : OV.down) + '80' },
      attrs: { x: x - w.halfGapBar, y: Math.min(yo, yc), width: Math.max(1, w.gapBar), height: Math.max(1, Math.abs(yo - yc)) } })
  })
  figs.push({ type: 'line', ignoreEvent: true, styles: { color: OV.up + '80' }, attrs: wicks.up }, { type: 'line', ignoreEvent: true, styles: { color: OV.down + '80' }, attrs: wicks.dn })
  return figs
} })

// Text tools. Words come from extendData (typed on the chart, editNote in draw.js); the colour is the drawing's line colour
const ink = o => o.styles?.line?.color || OV.accent
const words = o => typeof o.extendData === 'string' ? o.extendData : ''
const boxed = color => ({ color: OV.fg, backgroundColor: OV.card, borderColor: color, borderSize: 1, borderRadius: 4, paddingLeft: 8, paddingRight: 8, paddingTop: 5, paddingBottom: 5 })
// Text in a box, its top left corner at the point
reg({ name: 'textBox', totalStep: 2, createPointFigures: ({ coordinates: c, overlay: o }) =>
  [{ type: 'text', attrs: { x: c[0].x, y: c[0].y, text: words(o), align: 'left', baseline: 'top' }, styles: boxed(ink(o)) }] })
// Free text: just the words, no box, its top left corner at the point
reg({ name: 'freeText', totalStep: 2, createPointFigures: ({ coordinates: c, overlay: o }) =>
  [{ type: 'text', attrs: { x: c[0].x, y: c[0].y, text: words(o), align: 'left', baseline: 'top' }, styles: { ...plain, color: ink(o), size: 12, weight: 600 } }] })
// Callout: first click on what it points at, second click where the box goes
reg({ name: 'callout', totalStep: 3, createPointFigures: ({ coordinates: c, overlay: o }) => {
  const [p, q = p] = c, color = ink(o)
  return [
    { type: 'line', ignoreEvent: true, attrs: { coordinates: [p, q] } },
    { type: 'circle', ignoreEvent: true, attrs: { ...p, r: 3 }, styles: { style: 'fill', color } },
    { type: 'text', attrs: { x: q.x, y: q.y, text: words(o), align: 'center', baseline: q.y < p.y ? 'bottom' : 'top' }, styles: boxed(color) },
  ]
} })
// Horizontal line across the chart; its words and price above it, from where it was clicked
reg({ name: 'textLine', totalStep: 2, createPointFigures: ({ chart, coordinates: c, bounding, overlay: o }) => [
  { type: 'line', attrs: { coordinates: [{ x: 0, y: c[0].y }, { x: bounding.width, y: c[0].y }] } },
  { type: 'text', ignoreEvent: true, styles: { ...plain, color: ink(o), size: 13, weight: 600 }, attrs: { x: c[0].x + 8, y: c[0].y - 3, text: `${words(o)}  ${price(chart, o.points[0].value)}`, baseline: 'bottom' } },
] })
// The price of a point: a dot and the price in a box to its right
reg({ name: 'priceNote', totalStep: 2, createPointFigures: ({ chart, coordinates: c, overlay: o }) => {
  const color = ink(o)
  return [
    { type: 'circle', ignoreEvent: true, attrs: { ...c[0], r: 3 }, styles: { style: 'fill', color } },
    { type: 'line', ignoreEvent: true, attrs: { coordinates: [c[0], { x: c[0].x + 10, y: c[0].y }] } },
    { type: 'text', attrs: { x: c[0].x + 10, y: c[0].y, text: price(chart, o.points[0].value), align: 'left', baseline: 'middle' }, styles: boxed(color) },
  ]
} })

// Every drawing, ours and the library's, wrapped once: a note (extendData.note) above the middle of its first two
// points, and on horizontal lines a label "avviso" at their right end while extendData.alert is on.
// From a TradingView copy: extendData.mid (a colour) draws a zone's middle line, extendData.axis keeps the price on
// the price scale.
// The template is read back from an instance: the library copies the template's fields onto each overlay
for (const name of klinecharts.getSupportedOverlays().filter(n => !NEEDS_TEXT.includes(n))) {
  const base = new (klinecharts.getOverlayClass(name))()
  const tpl = Object.fromEntries(Object.entries(base).filter(([k, v]) => typeof v === 'function' || k === 'totalStep' || k === 'drawingMode' || k.startsWith('need')))
  klinecharts.registerOverlay({ ...tpl, name, createPointFigures: a => {
    const c = a.coordinates, e = a.overlay.extendData, [p0, p1] = a.overlay.points
    // a horizontal ray whose two points share one candle (drawn or copied on 1m, seen on 4h) went left, away from the
    // price: its times say the side
    const sameBar = name === 'horizontalRayLine' && c[1] && c[0].x === c[1].x && p1?.timestamp > p0.timestamp
    a.overlay.points.forEach((p, i) => { if (p.mid && c[i] && OV.midX) c[i].x = OV.midX(p.mid) })  // placed in the middle of a line (core.js)
    // a trend line drawn on 5m whose points share one candle of 4h stood up straight: there it goes by the exact times
    if (TREND.includes(name) && c[1] && c[0].x === c[1].x && p0.timestamp !== p1.timestamp && OV.exactX) c.forEach((q, i) => { q.x = OV.exactX(a.overlay.points[i].timestamp) ?? q.x })
    const figs = [base.createPointFigures?.(sameBar ? { ...a, coordinates: [c[0], { ...c[1], x: c[0].x + 1 }] } : a) ?? []].flat()
    if (!c.length) return figs
    if (c[1] && OV.mids?.(a.overlay)) figs.push({ type: 'circle', ignoreEvent: true, attrs: { x: (c[0].x + c[1].x) / 2, y: (c[0].y + c[1].y) / 2, r: 4 },
      styles: { style: 'stroke', borderColor: a.overlay.styles?.line?.color || OV.accent, borderSize: 1.5 } })
    if (e?.axis)  // at the right edge like the other labels (OV.pad: room for the price scale while it shows)
      figs.push({ type: 'text', ignoreEvent: true, attrs: { x: a.bounding.width - (OV.pad || 0) - 2, y: c[0].y, align: 'right', baseline: 'middle',
        text: price(a.chart, a.overlay.points[0].value) }, styles: { ...boxed(a.overlay.styles?.line?.color || OV.accent), borderRadius: 2, paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2 } })
    const zone = e?.mid && figs.find(f => f.type === 'polygon')?.attrs.coordinates
    if (zone) {
      const xs = zone.map(p => p.x), y = (Math.min(...zone.map(p => p.y)) + Math.max(...zone.map(p => p.y))) / 2
      figs.push({ type: 'line', ignoreEvent: true, attrs: { coordinates: [{ x: Math.min(...xs), y }, { x: Math.max(...xs), y }] }, styles: { color: e.mid } })
    }
    if (e?.alert && ALERT_TOOLS.includes(name)) {
      // at the right end of the line as drawn (trend lines: its height there)
      const [p, q = p] = figs.filter(f => f.type === 'line').flatMap(f => [f.attrs].flat())[0]?.coordinates.toSorted((m, n) => n.x - m.x) ?? [c[0]]
      const x = Math.min(p.x, a.bounding.width), y = p.x === q.x ? p.y : q.y + (p.y - q.y) * (x - q.x) / (p.x - q.x)
      figs.push({ type: 'text', ignoreEvent: true, attrs: { x: x - 4, y: y - 3, align: 'right', baseline: 'bottom', text: 'avviso' } })
    }
    if (e?.note) {
      const [p, q = p] = c
      figs.push({ type: 'text', attrs: { x: (p.x + q.x) / 2, y: Math.min(p.y, q.y) - 6, align: 'center', baseline: 'bottom', text: e.note } })
    }
    return figs
  } })
}
})()
