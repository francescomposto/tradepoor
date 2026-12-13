// Words are typed on the chart, where they show: a field over the text, the drawing follows while typing.
// Enter or a click elsewhere keeps them, Esc puts back what was there. A text tool left empty is removed.
// Where each tool writes, from its points in pixels: [x, y, align, baseline] (as in overlays.js and the library)
const TEXT_AT = {
  simpleAnnotation: ([p]) => [p.x, p.y - 61, 'center', 'bottom'],
  simpleTag: ([p], w) => [w, p.y, 'right', 'middle'],
  textBox: ([p]) => [p.x, p.y, 'left', 'top'],
  callout: ([p, q = p]) => [q.x, q.y, 'center', q.y < p.y ? 'bottom' : 'top'],
  textLine: ([p]) => [p.x + 8, p.y - 3, 'left', 'bottom'],
}
const noteAt = ([p, q = p]) => [(p.x + q.x) / 2, Math.min(p.y, q.y) - 6, 'center', 'bottom']  // a note on any drawing
const SHIFT = { left: '0', right: '-100%', center: '-50%', top: '0', bottom: '-100%', middle: '-50%' }
let endText = null  // closes the open field, keeping its words
function editNote (id = selected) {
  endText?.(true)
  const o = id && chart.getOverlays({ id })[0]; if (!o) return
  const own = NEEDS_TEXT.includes(o.name)  // a text or a price tag: the words are the drawing itself, without them it goes
  const old = (own ? o.extendData : o.extendData?.note) || ''
  const set = v => chart.overrideOverlay({ id, extendData: own ? v : { ...o.extendData, note: v } })
  const px = o.points.map(p => chart.convertToPixel(p, { paneId: 'candle_pane', absolute: true }))
  const [x, y, ax, ay] = (TEXT_AT[o.name] || noteAt)(px, chart.getSize('candle_pane', 'main')?.width ?? 0), r = $('#chart').getBoundingClientRect()
  const f = Object.assign(document.createElement('input'), { className: 'inText', value: old, maxLength: 80, placeholder: 'Scrivi qui', autocomplete: 'off' })
  f.setAttribute('aria-label', 'Testo sul grafico · Invio conferma, Esc annulla')
  Object.assign(f.style, { left: r.left + x + 'px', top: r.top + y + 'px', transform: `translate(${SHIFT[ax]}, ${SHIFT[ay]})` })
  let done = false
  const end = keep => {
    if (done) return; done = true; endText = null; f.remove()
    const v = keep ? f.value.trim() : old
    if (own && !v) chart.removeOverlay({ id }); else set(v)
    renderLook(); persistSoon()
    if (!keep && tool !== 'cursor') setTool('cursor')  // Esc leaves the tool too, as on the chart
  }
  const fit = () => { f.size = Math.max(8, f.value.length + 2) }  // the field grows with the words
  f.oninput = () => { fit(); set(f.value) }; fit()
  f.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false) }
  f.onblur = endText = () => end(true)
  document.body.append(f); f.focus(); f.select()
}
function setTool (t, extendData) {
  if (drawing) { const id = drawing; drawing = null; chart.removeOverlay({ id }) }  // drop a half-drawn overlay
  tool = t
  if (t !== 'cursor') { selected = null; unhideFor(false, t) }  // the look bar now speaks for the new drawing only
  if (t !== 'cursor') drawing = chart.createOverlay({ name: t, extendData, mode: mode(), ...(state.drawStyle && { styles: drawStyles(state.drawStyle) }), ...handlers })
  closePops(); renderDock(); renderLook()
}

// Look of drawings: colour, thickness, line. Shown while drawing or with a drawing chosen; also used for the next ones
const SWATCHES = [['#6aa8ff', 'Blu'], ['#4fa383', 'Verde'], ['#d8645f', 'Rosso'], ['#e0a84a', 'Ambra'], ['#a98bf0', 'Viola'], ['#a2aab6', 'Grigio']]
const DASH = { solid: ['Continuo', 'none'], dash: ['Tratteggiato', '5 3'], dot: ['Punteggiato', '1.5 2.5'] }
const GAPS = { dash: [8, 5], dot: [2, 3] }
const FILLS = [['00', 'Nessuno'], ['22', 'Leggero'], ['55', 'Medio'], ['99', 'Pieno']]  // alpha of the area, hex
function drawStyles ({ color, size, dash, fill = '22' }) {
  const style = dash === 'solid' ? 'solid' : 'dashed', dashedValue = GAPS[dash] || [2, 2]
  const shape = { color: color + fill, borderColor: color, borderSize: size, borderStyle: style, borderDashedValue: dashedValue }
  return { line: { color, size, style, dashedValue }, arc: { color, size, style, dashedValue }, polygon: shape, rect: shape, circle: shape,
    point: { color, borderColor: color + '55', activeColor: color, activeBorderColor: color + '55' } }
}
function curLook () {
  const s = selected ? chart.getOverlays({ id: selected })[0]?.styles : null, l = s?.line
  if (l) return { color: l.color, size: l.size, dash: l.style !== 'dashed' ? 'solid' : l.dashedValue?.[0] < 4 ? 'dot' : 'dash',  // a text has a line style without these fields
    fill: s.polygon?.color?.slice(7) || '22' }
  return selected || !state.drawStyle ? { color: OV.accent, size: 1, dash: 'solid', fill: '22' } : { fill: '22', ...state.drawStyle }
}
const lineIcon = (w, gaps) => `<svg width="20" height="12" viewBox="0 0 20 12" aria-hidden="true"><path d="M2 6h16" stroke="currentColor" stroke-width="${w}" stroke-dasharray="${gaps}"/></svg>`
function renderLook () {
  // with the drawing dock folded the bar stays away: a click on the chart lands on a drawing all the time (zones copied
  // from TradingView fill it) and the bar would come up over the sheets. Unfolding the dock brings it back
  const bar = $('#look'), show = !state.dockMin && (!!selected || tool !== 'cursor'), o = selected && chart.getOverlays({ id: selected })[0]
  bar.hidden = !show; if (!show) return
  const { color, size, dash, fill } = curLook(), area = FILL_TOOLS.includes(o ? o.name : tool)
  if (state.lookMin) return void (bar.innerHTML = grip('look') + `<button class="sw" data-unfold style="--c:${color}" aria-label="Mostra colori e tratto" data-tip="Mostra colori e tratto"><i></i></button>`, placeBar('look'))
  bar.innerHTML = grip('look') + SWATCHES.map(([c, name]) => `<button class="sw" data-color="${c}" aria-pressed="${c === color}" aria-label="Colore ${name}" style="--c:${c}"><i></i></button>`).join('') +
    `<input type="color" value="${color}" aria-label="Altro colore">` +
    '<div class="seg" role="group" aria-label="Spessore">' + [1, 2, 3].map(w => `<button data-size="${w}" aria-pressed="${w === size}" aria-label="Spessore ${w}">${lineIcon(w, 'none')}</button>`).join('') + '</div>' +
    '<div class="seg" role="group" aria-label="Tratto">' + Object.entries(DASH).map(([k, [name, gaps]]) => `<button data-dash="${k}" aria-pressed="${k === dash}" aria-label="${name}">${lineIcon(1.5, gaps)}</button>`).join('') + '</div>' +
    (area ? '<div class="seg" role="group" aria-label="Riempimento">' + FILLS.map(([a, name]) => `<button data-fill="${a}" aria-pressed="${a === fill}" aria-label="Riempimento ${name.toLowerCase()}" data-tip="Riempimento ${name.toLowerCase()}">` +
      `<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="1.5" y="1.5" width="11" height="11" rx="2" fill="currentColor" fill-opacity="${parseInt(a, 16) / 255}" stroke="currentColor"/></svg></button>`).join('') + '</div>' : '') +
    (selected ? `<div class="seg"><button data-note aria-pressed="${NEEDS_TEXT.includes(o?.name) || !!o?.extendData?.note}" aria-label="Testo sul disegno" data-tip="Testo · T o doppio clic">${svg(TEXT)}</button><button data-lock aria-pressed="${!!chart.getOverlays({ id: selected })[0]?.lock}" aria-label="Blocca: non si sposta">${svg(LOCK)}</button>` +
      (ALERT_TOOLS.includes(o?.name) ? `<button data-alert aria-pressed="${!!o.extendData?.alert}" aria-label="Avviso: suona quando il prezzo tocca la linea" data-tip="Avviso di prezzo">${svg(BELL)}</button>` : '') + '</div>' + tfSeg() + priceFields(o) +
      `<button class="ib" data-del aria-label="Elimina il disegno" data-tip="Elimina · Canc">${svg(TRASH)}</button>` : '') +
    `<button class="ib fold" data-fold aria-label="Riduci la barra" data-tip="Riduci la barra">${svg('<path d="M13 6l-5 5 5 5"/>')}</button>`
  placeBar('look')
}
const TRASH = '<path d="M4 6h14M9 6V4h4v2M6 6l1 13h8l1-13"/>'
// The exact price of each point, typed with any decimals (e.g. read from another chart). The rectangle shows its two
// corners, a horizontal line one price; freehand strokes none (a point per mouse move)
const ONE_PRICE = ['horizontalSegment', 'horizontalRayLine']
function priceFields (o) {
  if (['brush', 'highlighter'].includes(o?.name)) return ''
  const pts = o?.name === 'rect' ? o.points.slice(0, 2) : ONE_PRICE.includes(o?.name) ? o.points.slice(0, 1) : o?.points || []
  return pts.length ? '<div class="pts" role="group" aria-label="Prezzi del disegno">' + pts.map((p, i) =>
    `<input type="text" inputmode="decimal" data-pt="${i}" value="${fmtPrice(p.value)}" aria-label="Prezzo del punto ${i + 1}" data-tip="${pts.length > 1 ? `Prezzo del punto ${i + 1}` : 'Prezzo'} · Invio conferma">`).join('') + '</div>' : ''
}
const fmtPrice = v => v.toFixed(exactDigits(v, digits))
// The bar is not rebuilt here: this runs while the focus moves to the next field, which must stay in the page
function setPrice (f) {
  const o = selected && chart.getOverlays({ id: selected })[0], v = parseFloat(f.value.replace(/\s/g, '').replace(',', '.')), i = +f.dataset.pt
  if (!o || !Number.isFinite(v)) return void (f.value = f.defaultValue)  // not a number: the field shows the price again
  const points = o.points.map(p => ({ ...p })); points[i].value = v
  if (ONE_PRICE.includes(o.name)) points.forEach(p => { p.value = v })
  o.performEventPressedMove?.({ points, performPointIndex: i, performPoint: points[i], mode: o.mode, currentStep: -1 })  // the tool's own rule: rect sides, parallelogram top side
  chart.overrideOverlay({ id: selected, points })
  const now = chart.getOverlays({ id: selected })[0]?.points || points
  for (const g of $('#look').querySelectorAll('[data-pt]')) if (now[+g.dataset.pt]) g.value = g.defaultValue = fmtPrice(now[+g.dataset.pt].value)
  persistSoon()
}
// Which timeframes the chosen drawing shows on; a saved "up to" keeps its own timeframe
function tfSeg () {
  const t = tfOf[selected] || '', cur = state.last.tf, le = t.startsWith('le:') ? t : 'le:' + cur
  const b = (v, label, tip) => `<button data-tf="${v}" aria-pressed="${v === t}" aria-label="${tip}" data-tip="${tip}">${label}</button>`
  return '<div class="seg" role="group" aria-label="Timeframe del disegno">' + b('', 'Tutti', 'Visibile su tutti i timeframe') +
    b(le, '≤ ' + tfLabel(le.slice(3)), `Visibile su ${tfLabel(le.slice(3))} e sui timeframe più piccoli`) +
    b('eq:' + cur, 'Solo ' + tfLabel(cur), `Visibile solo su ${tfLabel(cur)}`) + '</div>'
}
function setTf (t) {
  if (!selected) return
  if (t) tfOf[selected] = t; else delete tfOf[selected]
  renderLook(); persistSoon()
}
const BELL = '<path d="M6 15v-4.5a5 5 0 0 1 10 0V15l1.5 2h-13z"/><path d="M9.5 19.5a1.6 1.6 0 0 0 3 0"/>'
// Price alerts on horizontal and trend lines: once the live price crosses the line, sound + message + system notification, then the alert turns off
function toggleAlert () {
  const o = selected && chart.getOverlays({ id: selected })[0]; if (!o) return
  const on = !o.extendData?.alert
  chart.overrideOverlay({ id: selected, extendData: { ...o.extendData, alert: on } })
  if (on && window.Notification?.permission === 'default') Notification.requestPermission()  // asked once, on this click
  renderLook(); persistSoon()
}
// Alt A: a horizontal line with its alert on, at the price under the mouse (the last price when the mouse is off the chart)
let mouseY = null
$('#chart').addEventListener('mousemove', e => { mouseY = e.clientY - $('#chart').getBoundingClientRect().top })
$('#chart').addEventListener('mouseleave', () => { mouseY = null })
function alertHere () {
  const bars = chart.getDataList(); if (!bars.length) return
  const value = mouseY == null ? lastPrice : chart.convertFromPixel({ y: mouseY }, { paneId: 'candle_pane', absolute: true }).value
  if (value == null) return
  const digits = chart.getSymbol()?.pricePrecision ?? 2
  unhideFor(false, 'horizontalStraightLine')
  addSaved({ name: 'horizontalStraightLine', points: [{ timestamp: bars.at(-1).timestamp, value: +value.toFixed(digits) }], extendData: { alert: true } })
  persistSoon()
  if (window.Notification?.permission === 'default') Notification.requestPermission()
  say(`Avviso a ${klinecharts.utils.formatThousands(value.toFixed(digits), ',')}`)  // same format as the price scale
}
// Price of an alert line at the last candle. Trend lines go through their two points by candle count (as drawn:
// gaps don't count, points past the last candle step one period per candle; on a log scale straight in log prices);
// null where the line does not reach the last candle (a segment that ended, a ray going left)
const REACH = { segment: [0, 1], rayLine: [0, Infinity], straightLine: [-Infinity, Infinity] }  // k: 0 first point, 1 second
function lineAt (o) {
  const r = REACH[o.name]; if (!r) return o.points[0]?.value
  const d = chart.getDataList(), n = d.length; if (n < 2 || o.points.length < 2) return null
  const step = d[n - 1].timestamp - d[n - 2].timestamp
  const at = t => { const i = d.findIndex(b => b.timestamp >= t); return t > d[n - 1].timestamp ? n - 1 + (t - d[n - 1].timestamp) / step : i > 0 ? i : (t - d[0].timestamp) / step }
  const [a, b] = o.points.map(p => at(p.timestamp)), k = (n - 1 - a) / (b - a)
  if (!isFinite(k) || k < r[0] || k > r[1]) return null
  const [u, w] = o.points.map(p => p.value)
  return state.axis === 'logarithm' && u > 0 && w > 0 ? u * (w / u) ** k : u + k * (w - u)
}
// Arrows move the selected drawing: up/down one pixel of price (Shift: ten), left/right one candle.
// Shift with left/right stays the library's: it scrolls the chart
function nudge (key, shift) {
  const o = selected && chart.getOverlays({ id: selected })[0], d = chart.getDataList(), n = shift ? 10 : 1
  if (!o || o.lock || d.length < 2 || (shift && /Left|Right/.test(key))) return false
  const pane = { paneId: 'candle_pane', absolute: true }, px = chart.convertFromPixel({ y: 100 }, pane).value - chart.convertFromPixel({ y: 101 }, pane).value
  const dv = { ArrowUp: n * px, ArrowDown: -n * px }[key] || 0, k = { ArrowRight: n, ArrowLeft: -n }[key] || 0
  const step = d.at(-1).timestamp - d.at(-2).timestamp
  const move = t => { const i = d.findIndex(b => b.timestamp === t); return i >= 0 && d[i + k] ? d[i + k].timestamp : t + k * step }  // by candles, so gaps are skipped
  chart.overrideOverlay({ id: selected, points: o.points.map(p => ({ timestamp: move(p.timestamp), value: p.value + dv })) })
  renderLook(); persistSoon()
  return true
}
function checkAlerts (from, to) {
  if (SIDE) return  // same lines as the first chart: one alert, not two
  // ponytail: only the open chart's alerts are checked; others wait for the watchlist's live prices
  const hit = chart.getOverlays().filter(o => o.extendData?.alert && ALERT_TOOLS.includes(o.name) && o.id !== drawing)
    .map(o => [o, lineAt(o)]).filter(([, v]) => v != null && (from < v ? to >= v : from > v && to <= v))
  if (!hit.length) return
  for (const [o] of hit) chart.overrideOverlay({ id: o.id, extendData: { ...o.extendData, alert: false } })
  const v = hit[0][1].toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  const text = `Avviso: ${state.last.symbol} ha toccato ${v}`
  say(text, 'alert', ['OK', () => {}])
  beep()
  if (window.Notification?.permission === 'granted') new Notification(text, { tag: 'alert' })
  renderLook(); persistSoon()
}
let audio = null
function beep () {  // two short tones, no sound file
  try {
    audio ??= new AudioContext()
    for (const [f, t] of [[880, 0], [1320, 0.18]]) {
      const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + t
      o.frequency.value = f; g.gain.setValueAtTime(0.2, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.16)
      o.connect(g).connect(audio.destination); o.start(at); o.stop(at + 0.16)
    }
  } catch {}
}
const TEXT = '<path d="M5 6V4.5h12V6M11 4.5v13M8.5 17.5h5"/>'
const LOCK = '<rect x="5" y="10" width="12" height="9" rx="1.5"/><path d="M8 10V7a3 3 0 0 1 6 0v3"/>'
function setLook (change, again = true, keep = true) {  // keep: also a step of undo (not while the colour picker moves)
  const look = { ...curLook(), ...change }, styles = drawStyles(look)
  state.drawStyle = look
  for (const id of [selected, drawing]) if (id) chart.overrideOverlay({ id, styles })
  if (selected && keep) persistSoon()
  if (again) renderLook()
  save()
}
$('#look').onclick = e => {
  const b = e.target.closest('button'); if (!b) return
  const d = b.dataset
  if ('grip' in d) return
  if ('fold' in d || 'unfold' in d) { state.lookMin = 'fold' in d; renderLook(); return save() }
  if ('lock' in d) return toggleLock()
  if ('note' in d) return editNote()
  if ('alert' in d) return toggleAlert()
  if ('tf' in d) return setTf(d.tf)
  if ('del' in d) return chart.removeOverlay({ id: selected })
  setLook(d.color ? { color: d.color } : d.size ? { size: +d.size } : d.fill ? { fill: d.fill } : { dash: d.dash })
}
$('#look').oninput = e => { if (e.target.type === 'color') setLook({ color: e.target.value }, false, false) }  // no redraw: it would close the colour picker
$('#look').onchange = e => 'pt' in e.target.dataset ? setPrice(e.target) : e.target.type === 'color' ? setLook({ color: e.target.value }) : renderLook()
$('#look').onkeydown = e => {
  if (!('pt' in e.target.dataset)) return
  e.stopPropagation()  // the chart's keys stay out of the field
  if (e.key === 'Enter') e.target.blur()
  if (e.key === 'Escape') { e.target.value = e.target.defaultValue; e.target.blur() }
}
const star = '<svg width="14" height="14" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M11 3l2.5 5.3 5.5.7-4 3.9 1 5.6-5-2.8-5 2.8 1-5.6-4-3.9 5.5-.7z"/></svg>'
function renderDock () {
  const ib = (attrs, tip, d, cls = '') => `<button class="ib ${cls}" ${attrs} data-tip="${tip}" aria-label="${tip}">${svg(d)}</button>`
  if (state.dockMin) return void ($('#tools').innerHTML = grip('tools') + ib('id="fold" aria-expanded="false"', 'Mostra gli strumenti di disegno', '<path d="M4 18l1-4L15 4l3 3L8 17z"/><path d="M13 6l3 3"/>', tool !== 'cursor' ? 'on' : ''), placeBar('tools'))
  $('#tools').innerHTML = grip('tools') +
    ib(`data-t="cursor" aria-pressed="${tool === 'cursor'}"`, 'Puntatore · Esc', '<path d="M6 3l11 6.5-5 1.5-2.5 5z"/>') +
    state.favs.filter(t => TOOL[t]).map((t, i) => ib(`data-t="${t}" aria-pressed="${t === tool}"`, `${TOOL[t][1]} · ${favKey(i)}`, TOOL[t][2])).join('') +
    (state.favs.includes(TEXT_TOOL) ? '' : ib(`data-t="${TEXT_TOOL}" aria-pressed="${tool === TEXT_TOOL}"`, 'Testo · T', TOOL[TEXT_TOOL][2])) + '<hr>' +
    ib(`id="all" aria-haspopup="true" aria-expanded="${$('#fly').classList.contains('open')}"`, 'Tutti gli strumenti · D',
      '<rect x="3" y="3" width="6.5" height="6.5" rx="1.5"/><rect x="12.5" y="3" width="6.5" height="6.5" rx="1.5"/><rect x="3" y="12.5" width="6.5" height="6.5" rx="1.5"/><path d="M15.75 13v6M12.75 16h6"/>',
      tool !== 'cursor' && !state.favs.includes(tool) ? 'on' : '') + '<hr>' +
    ib(`id="magnet" aria-pressed="${!!magnetNow()}"`, magnetNow() === 'strong' ? 'Calamita forte: aggancia sempre al prezzo più vicino della candela · M, Ctrl tenuto: spenta'
      : magnetNow() ? 'Calamita: aggancia ai prezzi vicini della candela · M di nuovo: forte' : 'Calamita: spenta · M, Ctrl tenuto: forte',
      '<path d="M5 3v8a6 6 0 0 0 12 0V3h-4v8a2 2 0 0 1-4 0V3z"/><path d="M5 6h4M13 6h4"/>' + (magnetNow() === 'strong' ? '<path d="M5 3h4v3H5zM13 3h4v3h-4z" fill="currentColor"/>' : '')) +
    ib(`id="undo" ${hist.undo.length ? '' : 'disabled'}`, 'Annulla · Ctrl Z', '<path d="M8 5L4 9l4 4"/><path d="M4 9h9a5 5 0 0 1 0 10H8"/>') +
    ib(`id="redo" ${hist.redo.length ? '' : 'disabled'}`, 'Ripeti · Ctrl Y', '<path d="M14 5l4 4-4 4"/><path d="M18 9H9a5 5 0 0 0 0 10h5"/>') +
    ib(`id="hide" aria-haspopup="true" aria-pressed="${!!(state.hideDrawings || state.hideSet?.length)}"`, 'Nascondi i disegni: tutti o solo alcuni',
      '<path d="M2 11s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><circle cx="11" cy="11" r="2.5"/>' + (state.hideDrawings || state.hideSet?.length ? '<path d="M4 18L18 4"/>' : '')) +
    ib(`id="lockAll" aria-pressed="${allLocked()}" ${state.drawings[dk()]?.length ? '' : 'disabled'}`, allLocked() ? 'Sblocca tutti i disegni' : 'Blocca tutti i disegni: non si spostano', LOCK) +
    ib(`id="clear" aria-haspopup="true" ${state.drawings[dk()]?.length ? '' : 'disabled'}`, 'Cancella i disegni di questo simbolo: tutti o solo alcuni', TRASH) + '<hr>' +
    ib('id="fold" aria-expanded="true"', 'Riduci la barra', '<path d="M13 6l-5 5 5 5"/>')
  placeBar('tools')
}
// Movable bars (Francesco 13/12/2026: the look bar covered the date under the pointer). The drawing dock and the look
// bar go anywhere by their grip; a click on it turns them (standing / lying), a double click puts them back home.
// state.bars = { tools: { x, y, turn }, look: { ... } }: x, y the top left corner in pixels, kept inside the window
const grip = id => `<button class="grip" data-grip="${id}" aria-label="Sposta la barra · Invio: girala" data-tip="Trascina: sposta · Clic: gira · Doppio clic: al suo posto">` +
  `<svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true" fill="currentColor">${[3, 7].map(x => [3, 8, 13].map(y => `<circle cx="${x}" cy="${y}" r="1.3"/>`).join('')).join('')}</svg></button>`
function placeBar (id) {
  const el = $('#' + id), p = state.bars?.[id] || {}
  el.classList.toggle('turned', !!p.turn)
  if (p.x == null) for (const k of ['left', 'top', 'bottom', 'transform', 'margin']) el.style[k] = ''
  else {
    const r = el.getBoundingClientRect()
    Object.assign(el.style, { left: Math.max(0, Math.min(p.x, innerWidth - r.width)) + 'px', top: Math.max(0, Math.min(p.y, innerHeight - r.height)) + 'px',
      bottom: 'auto', transform: 'none', margin: '0' })
  }
  // tooltips toward the middle of the window: beside a standing bar, above or below a lying one
  const r = el.getBoundingClientRect(), standing = (id === 'tools') !== !!p.turn
  el.dataset.tipAt = standing ? (r.left + r.width / 2 > innerWidth / 2 ? 'left' : 'right') : (r.top + r.height / 2 > innerHeight / 2 ? 'up' : 'down')
}
let dragged = false
document.addEventListener('pointerdown', e => {
  const g = e.target.closest('[data-grip]'); if (!g || e.button) return
  const id = g.dataset.grip, r = $('#' + id).getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top
  dragged = false; g.setPointerCapture(e.pointerId)
  g.onpointermove = m => {
    if (!dragged && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 4) return  // a click, not a drag
    if (!dragged) closePops()
    dragged = true; state.bars = { ...state.bars, [id]: { ...state.bars?.[id], x: m.clientX - dx, y: m.clientY - dy } }; placeBar(id)
  }
  g.onpointerup = g.onpointercancel = () => { g.onpointermove = g.onpointerup = g.onpointercancel = null; if (dragged) save() }
})
document.addEventListener('click', e => {
  const g = e.target.closest('[data-grip]'); if (!g) return
  if (dragged) return void (dragged = false)
  const id = g.dataset.grip, p = state.bars?.[id] || {}, at = g.getBoundingClientRect()
  state.bars = { ...state.bars, [id]: e.detail === 2 ? {} : { ...p, turn: !p.turn } }  // the double click's first click turned it: home undoes that too
  placeBar(id)
  if (e.detail !== 2) {  // the grip stays under the pointer, or a double click's second click would miss it (the dock is centred)
    const now = g.getBoundingClientRect(), r = $('#' + id).getBoundingClientRect()
    const mid = (q, k) => q[k] + q[k === 'left' ? 'width' : 'height'] / 2  // centres: a turned grip is turned too
    state.bars[id] = { ...state.bars[id], x: r.left + mid(at, 'left') - mid(now, 'left'), y: r.top + mid(at, 'top') - mid(now, 'top') }; placeBar(id)
  }
  save()
})
addEventListener('resize', () => { placeBar('tools'); if (!$('#look').hidden) placeBar('look') })
// Folding: the box closes over its icons (or opens and they fade in), staying centred. Not a view transition: that
// photographs the whole page, and the icons slid apart from the box
function foldDock () {
  const el = $('#tools'), old = el.innerHTML, h0 = el.offsetHeight
  state.dockMin = !state.dockMin; closePops()
  if (state.dockMin && tool !== 'cursor') setTool('cursor')  // no tool left on out of sight
  renderDock(); renderLook(); save()
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const h1 = el.offsetHeight, closing = state.dockMin, fade = (from, ms, delay = 0) =>
    [...el.children].forEach(c => c.animate({ opacity: [from, 1 - from] }, { duration: ms, delay, easing: 'ease-out', fill: 'both' }))
  el.getAnimations().forEach(a => a.cancel())
  if (closing) el.innerHTML = old  // the icons stay inside while the box closes over them
  el.style.overflow = 'hidden'; el.style.pointerEvents = 'none'
  const a = el.animate({ height: [h0 + 'px', h1 + 'px'] }, closing ? { duration: 240, easing: 'cubic-bezier(.4, 0, .2, 1)' } : { duration: 340, easing: 'cubic-bezier(.22, 1, .36, 1)' })
  fade(closing ? 1 : 0, closing ? 150 : 260, closing ? 0 : 80)
  a.onfinish = () => { el.style.overflow = el.style.pointerEvents = ''; if (closing) { renderDock(); fade(0, 160) } }
  a.oncancel = () => { el.style.overflow = el.style.pointerEvents = '' }
}
function renderFly () {
  $('#fly').innerHTML = '<div class="cols">' + GROUPS.map(([title, list]) => `<section><h3>${title}</h3>` + list.map(([t, label, d]) => { const fav = state.favs.includes(t); return `<div class="row">
    <button class="item" role="menuitem" data-t="${t}" aria-current="${t === tool}">${svg(d)}${label}</button>
    <button class="ib star" data-fav="${t}" aria-pressed="${fav}" aria-label="${fav ? 'Togli dai preferiti' : 'Metti nei preferiti'}: ${label}">${star}</button></div>` }).join('') + '</section>').join('') + '</div>'
}
function toggleFly () {
  const fly = $('#fly'), open = !fly.classList.contains('open')
  closePops(); if (!open) return
  renderFly()
  const top = $('#bar').getBoundingClientRect().bottom + 8  // below the top bar: symbol and price stay in sight
  fly.style.top = top + 'px'; fly.style.maxHeight = innerHeight - top - 12 + 'px'
  fly.classList.add('open'); renderDock()
  const d = $('#tools').getBoundingClientRect(), w = fly.offsetWidth  // beside the dock: on its right, or its left when it sits on the right
  fly.style.left = (d.right + 12 + w <= innerWidth ? d.right + 12 : Math.max(12, d.left - 12 - w)) + 'px'
}
// Every drawing of this symbol locked or unlocked at once (each keeps it, as its own lock); one undo takes it back
const allLocked = () => { const l = chart.getOverlays().filter(o => o.id !== drawing); return !!l.length && l.every(o => o.lock) }
function lockAll (on) {
  for (const o of chart.getOverlays()) if (o.id !== drawing) chart.overrideOverlay({ id: o.id, lock: on })
  persistDrawings(); renderDock(); renderLook(); say(on ? 'Disegni bloccati: si selezionano ma non si spostano' : 'Disegni sbloccati')
}
function setMagnet (on) { state.magnet = on; magnetFlip = false; chart.overrideOverlay({ mode: mode() }); renderDock(); save() }
const nextMagnet = () => setMagnet(state.magnet === 'strong' ? false : state.magnet ? 'strong' : true)  // off, near, strong
function flipMagnet (on) { if (magnetFlip === on) return; magnetFlip = on; chart.overrideOverlay({ mode: mode() }); renderDock() }
$('#tools').onclick = e => {
  const b = e.target.closest('button'); if (!b || 'grip' in b.dataset) return
  if (b.id === 'clear') return dockMenu(b, e, 'clear')
  if (b.id === 'magnet') return nextMagnet()
  if (b.id === 'undo') return undo()
  if (b.id === 'redo') return redo()
  if (b.id === 'hide') return dockMenu(b, e, 'hide')
  if (b.id === 'lockAll') return lockAll(!allLocked())
  if (b.id === 'all') { e.stopPropagation(); return toggleFly() }
  if (b.id === 'fold') return foldDock()
  setTool(b.dataset.t)
}
// Clear and hide by kind (Francesco 09/12/2026: "tutto" was the only choice): all, the user's own, the ones copied from
// TradingView, or a group of tools. No confirm: undo brings them back. One drawing: right click on it, then Elimina
function kinds () {  // the drawings of this symbol, counted by origin and by group of tools
  const n = { all: 0, mine: 0, tv: 0 }
  for (const o of chart.getOverlays()) if (o.id !== drawing && TOOL[o.name]) { n.all++; n[tvOf[o.id] ? 'tv' : 'mine']++; const k = 'g:' + GROUP_OF[o.name]; n[k] = (n[k] || 0) + 1 }
  return n
}
const KIND_NAME = { all: 'Tutti i disegni', mine: 'Fatti da me', tv: 'Copiati da TradingView' }
const kindName = k => KIND_NAME[k] || k.slice(2)
function menuHtml (what) {
  const n = kinds(), groups = Object.keys(n).filter(k => k.startsWith('g:'))
  if (what === 'clear') {
    const item = k => `<button class="item" role="menuitem" data-clear="${k}">${kindName(k)}<span class="sub mono">${n[k]}</span></button>`
    return '<h3>Cancella su questo simbolo</h3>' + item('all') + (n.tv ? item('mine') + item('tv') : '') +
      (groups.length > 1 ? '<h3>Per tipo</h3>' + groups.map(item).join('') : '') +
      (CC_KEYS.some(k => app.state.look[k]) ? '<hr><button class="item" role="menuitem" data-clear="look">Colori delle candele di TradingView<span class="sub">torna il tema</span></button>' : '') +
      '<p>Uno solo: tasto destro sul disegno · Ctrl Z annulla</p>'
  }
  const hidden = k => k === 'all' ? !!state.hideDrawings : (state.hideSet || []).includes(k)
  const list = ['mine', 'tv', ...new Set([...groups, ...(state.hideSet || []).filter(k => k.startsWith('g:'))])]
  return '<h3>Nascondi, su tutti i simboli</h3>' + checkItem('data-hide', 'all', kindName('all'), hidden('all')) +
    list.map(k => checkItem('data-hide', k, kindName(k), hidden(k), n[k] || '')).join('')
}
// what: 'clear', 'hide' (next to the button b) or 'drawing' (at the mouse, for the chosen drawing)
function dockMenu (b, e, what) {
  e?.stopPropagation()
  const p = $('#clearPop'), open = !(p.classList.contains('open') && p.dataset.what === what); closePops(); if (!open) return
  p.dataset.what = what
  if (what === 'drawing') {
    const o = chart.getOverlays({ id: selected })[0]; if (!o) return
    p.innerHTML = `<button class="item" role="menuitem" data-dm="del">Elimina<span class="sub mono">Canc</span></button>` +
      `<button class="item" role="menuitem" data-dm="lock">${o.lock ? 'Sblocca' : 'Blocca'}</button>`
    p.style.left = mouseAt[0] + 'px'; p.style.top = mouseAt[1] + 'px'
  } else {
    p.innerHTML = menuHtml(what)
    const r = b.getBoundingClientRect(); p.style.left = r.right + 12 + 'px'; p.style.top = r.top - 6 + 'px'
  }
  p.classList.add('open')
  const r = p.getBoundingClientRect()  // inside the window
  if (r.bottom > innerHeight - 8) p.style.top = Math.max(8, innerHeight - 8 - r.height) + 'px'
  if (r.right > innerWidth - 8) p.style.left = Math.max(8, innerWidth - 8 - r.width) + 'px'
}
const drawingMenu = () => dockMenu(null, null, 'drawing')
function clearKind (k) {
  setTool('cursor')
  if (k === 'look') {
    const w = SIDE ? parent : window  // the candle colours belong to the first chart
    w.state.look = {}; w.theme(); redraw('FVG'); w.save(); return say('Colori delle candele del tema')
  }
  for (const o of chart.getOverlays()) if (o.id !== drawing && inSet(k, !!tvOf[o.id], o.name)) chart.removeOverlay({ id: o.id })
  persistDrawings(); say(`Cancellati: ${kindName(k).toLowerCase()} · Ctrl Z li riporta`)
}
$('#clearPop').onclick = e => {
  const b = e.target.closest('[data-clear], [data-hide], [data-dm]'); if (!b) return
  const d = b.dataset
  if (d.clear) { closePops(); return clearKind(d.clear) }
  if (d.dm) { closePops(); return d.dm === 'del' ? chart.removeOverlay({ id: selected }) : toggleLock() }
  if (d.hide === 'all') state.hideDrawings = !state.hideDrawings
  else { const s = state.hideSet || []; state.hideSet = s.includes(d.hide) ? s.filter(x => x !== d.hide) : [...s, d.hide] }
  applyHide(); $('#clearPop').innerHTML = menuHtml('hide'); $(`#clearPop [data-hide="${d.hide}"]`).focus()
}
$('#fly').onclick = e => {
  const b = e.target.closest('button'); if (!b) return
  const t = b.dataset.fav
  if (!t) return setTool(b.dataset.t)
  if (state.favs.includes(t)) state.favs = state.favs.filter(f => f !== t)
  else if (state.favs.length < MAX_FAVS) state.favs = [...state.favs, t]
  else return say(`Al massimo ${MAX_FAVS} preferiti: prima togline uno.`)
  renderDock(); renderFly(); save()
}

// Popovers
const pops = [['#tfBtn', '#tfPop'], ['#indBtn', '#indPop'], ['#typeBtn', '#typePop'], ['#infoBtn', '#infoPop'], ['#fileBtn', '#filePop'], ['#viewBtn', '#viewPop']]
function closePops () {
  pops.forEach(([b, p]) => { $(p).classList.remove('open'); $(b).setAttribute('aria-expanded', false) })
  if ($('#fly').classList.contains('open')) { $('#fly').classList.remove('open'); renderDock() }
  $('#clearPop').classList.remove('open')
  if (indEdit || indQ) { indEdit = null; indQ = ''; renderInd() }
  if (tfEdit) { tfEdit = false; renderControls() }  // the indicator menu opens on its whole list again
}
pops.forEach(([b, p]) => $(b).addEventListener('click', e => {
  const open = !$(p).classList.contains('open'); closePops()
  if (open) { $(p).classList.add('open'); $(b).setAttribute('aria-expanded', true); $(p).querySelector('.find')?.focus() }
  e.stopPropagation()
}))
// composedPath: a menu may redraw itself on click, detaching the target before this runs
// the other chart of a split screen is another document: its menus close too
document.addEventListener('click', e => { other()?.closePops?.(); if (!e.composedPath().some(n => n.classList?.contains('pop'))) closePops() })

// Clean screen and full screen
function setClean (on) { document.body.classList.toggle('clean', on); $('#cleanBtn').setAttribute('aria-pressed', on); closePops(); setTimeout(() => chart.resize()) }
$('#cleanBtn').onclick = () => setClean(!document.body.classList.contains('clean'))
// in the app the window goes full screen (app.py): the page's own would leave the title bar and the taskbar
window.fullscreen = () => window.pywebview?.api?.toggle_fullscreen ? pywebview.api.toggle_fullscreen()
  : document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
$('#fullBtn').onclick = fullscreen

// Photo of the chart with drawings: a strip on top says what and when. Saved as PNG and, where allowed, copied
async function photo () {
  const { symbol, source, tf } = state.last; if (!symbol) return
  const bg = getComputedStyle(document.body).backgroundColor, img = new Image()
  img.src = chart.getConvertPictureUrl(true, 'png', bg); await img.decode()
  const k = img.width / $('#chart').clientWidth, strip = Math.round(30 * k), c = document.createElement('canvas'), x = c.getContext('2d')
  c.width = img.width; c.height = img.height + strip
  x.fillStyle = bg; x.fillRect(0, 0, c.width, strip); x.drawImage(img, 0, strip)
  const when = new Date().toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  x.font = `600 ${13 * k}px ${getComputedStyle(document.body).fontFamily}`; x.textBaseline = 'middle'; x.fillStyle = OV.fg
  x.fillText(`${symbol} · ${tfLabel(tf)} · ${SRC[source].label} · ${when}`, 12 * k, strip / 2)
  const blob = await new Promise(r => c.toBlob(r, 'image/png')), name = download(blob, 'png')
  let copied = false
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); copied = true } catch {}  // not every browser allows it
  say(`Foto salvata: ${name}${copied ? ' · copiata negli appunti' : ''}`)
}
// Saves a file named symbol-timeframe-date-time.ext with an <a download>; returns the name
function download (blob, ext) {
  const { symbol, tf } = state.last, d = new Date(), a = document.createElement('a')
  a.download = `${symbol}-${tf}-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}.${ext}`
  a.href = URL.createObjectURL(blob); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4)
  return a.download
}
// The candles loaded on the chart, times in UTC
function saveCsv () {
  const rows = chart.getDataList().map(b => [new Date(b.timestamp).toISOString(), b.open, b.high, b.low, b.close, b.volume ?? ''].join(','))
  if (rows.length) say('Dati salvati: ' + download(new Blob(['time_utc,open,high,low,close,volume\n' + rows.join('\n') + '\n'], { type: 'text/csv' }), 'csv'))
}
// Drawings of this symbol to a file and back. A file is checked before use: only known tools, points with numbers
function saveDrawings () {
  persistDrawings()
  const list = state.drawings[dk()] || []
  if (!list.length) return say('Nessun disegno da esportare su questo simbolo')
  say('Disegni salvati: ' + download(new Blob([JSON.stringify({ app: 'grafici', symbol: dk(), drawings: list }, null, 1)], { type: 'application/json' }), 'json'))
}
$('#drawFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return
  let list
  try { list = JSON.parse(await f.text()).drawings } catch {}
  const known = klinecharts.getSupportedOverlays(), ok = d => d && known.includes(d.name) && Array.isArray(d.points) && d.points.length &&
    d.points.every(p => Number.isFinite(p?.timestamp) && (p.value == null || Number.isFinite(p.value)))
  const good = Array.isArray(list) ? list.filter(ok) : []
  if (!good.length) return say('File non valido: nessun disegno da importare')
  showDrawings()
  for (const { name, points, extendData, styles, lock, tf } of good) addSaved({ name, points: points.map(p => ({ timestamp: p.timestamp, value: p.value })), extendData, styles, lock, tf: typeof tf === 'string' ? tf : undefined })
  persistSoon()
  say(`Importati ${good.length} disegni` + (good.length < list.length ? ` (${list.length - good.length} scartati)` : '') + ' · Ctrl Z per toglierli')
}
$('#viewPop').onclick = e => { if (e.target.closest('.item')) closePops() }  // after the item's own click
$('#filePop').onclick = e => {
  if (!e.target.closest('.item')) return
  closePops(); const f = e.target.closest('[data-f]')?.dataset.f; if (!f) return  // trace and TradingView link: their own click
  ;({ photo, csv: saveCsv, out: saveDrawings, in: () => $('#drawFile').click() })[f]()
}
// Lock: the chart stops panning and zooming (drawings still move), e.g. to keep it matched with a picture to trace. Not saved
const locked = () => !chart.isZoomEnabled()
function lockChart (on) {
  chart.setScrollEnabled(!on); chart.setZoomEnabled(!on)
  $('#lockBtn').setAttribute('aria-pressed', on); say(on ? 'Grafico bloccato: non scorre e non cambia zoom · L per sbloccare' : '')
}
$('#lockBtn').onclick = () => lockChart(!locked())
// Picture to trace (a photo of another chart), from a file or pasted: see-through over the chart, clicks go through.
// Pan and zoom our chart under it until the candles match, then draw. Not saved: gone on reload
function showTrace (file) {
  const old = $('#trace'); if (old) { URL.revokeObjectURL(old.src); old.remove() }
  if (file) $('#chart').append(Object.assign(new Image(), { id: 'trace', alt: '', src: URL.createObjectURL(file) }))
  $('#traceBtn').setAttribute('aria-pressed', !!file)
}
$('#traceBtn').onclick = () => {
  if ($('#trace')) return showTrace(null)
  const i = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' })
  i.onchange = () => { if (i.files[0]) showTrace(i.files[0]) }; i.click()
}
// ponytail: with a copied drawing in memory Ctrl V pastes the drawing (keydown stops the paste); the button still works
addEventListener('paste', e => { const f = [...e.clipboardData.files].find(f => f.type.startsWith('image/')); if (f) { showTrace(f); e.preventDefault() } })


// Drawings from a shared TradingView chart link: app.py reads the page (desktop app only, the browser cannot), here their
// tools become ours. Types without one here (null) are skipped and named; false = nothing to see (a stroke of one point,
// an empty text), skipped quietly. One undo takes the whole import away
const rgbOf = c => {
  const m = /rgba?\(([^)]+)\)/.exec(c || ''), h = /^#([0-9a-f]{6})$/i.exec(c || '')
  if (!m && !h) return ['#a2aab6', 1]
  const [r, g, b, a = 1] = m ? m[1].split(',').map(Number) : [0, 2, 4].map(i => parseInt(h[1].slice(i, i + 2), 16))
  return ['#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join(''), a]  // their colours as they are: copyTv takes their theme too
}
const alphaHex = a => Math.round(Math.min(Math.max(a, 0), 1) * 255).toString(16).padStart(2, '0')
// Their chart's background picks our theme (black lines stay visible), their candle colours become ours
function lookTv ({ bg, up, down, upBorder, downBorder, upWick, downWick, prev } = {}) {
  const w = SIDE ? parent : window  // theme and candle colours belong to the first chart
  if (bg) { const [r, g, b] = rgbOf(bg)[0].slice(1).match(/../g).map(x => parseInt(x, 16)); w.state.theme = r * .299 + g * .587 + b * .114 > 128 ? 'light' : 'dark' }
  // borders and wicks: theirs; none = the body colour (TradingView draws none then), so it follows a later body change
  const c = x => x ? rgbOf(x)[0] : undefined
  if (up && down) w.state.look = { up: c(up), down: c(down), upBorder: c(upBorder), downBorder: c(downBorder),
    upWick: c(upWick), downWick: c(downWick), ...(prev && { prev: true }) }
  w.theme(); redraw('FVG'); w.save()
}
// ponytail: brokers on EU summer time (this one: its week opens at 01:00 all year); one on New York time would be
// an hour off for the 3 weeks a year the two differ. 1 from the last Sunday of March to that of October, 01:00 UTC
const euSummer = ms => {
  const y = new Date(ms).getUTCFullYear(), last = m => { const d = Date.UTC(y, m, 0, 1); return d - new Date(d).getUTCDay() * 864e5 }
  return ms >= last(3) && ms < last(10) ? 1 : 0
}
// `dec`: decimals of TradingView's symbol (OANDA gold 3): their hand-placed prices have 13, shown rounded to these
function fromTv ({ type, state: s, points, below, zorder }, bar, off, dec) {
  const pts = points.map(p => ({ timestamp: p.time * 1000 + off(p.time * 1000), value: dec == null ? p.price : +p.price.toFixed(dec) }))
  const look = { color: rgbOf(s.linecolor || s.lineColor || s.color)[0], size: Math.min(s.linewidth || s.lineWidth || 1, 4),
    dash: { 1: 'dot', 2: 'dash' }[s.linestyle ?? s.lineStyle] || 'solid' }
  const text = (s.text || '').trim()
  const make = (name, p = pts, extra = {}, extendData = text ? { note: text } : undefined) => ({ name, tv: true, points: p, extendData, styles: drawStyles({ ...look, ...extra }), ...(s.frozen && { lock: true }), ...(below && { under: Math.min(zorder || -1, -1) }) })
  const two = pts.length >= 2
  switch (type) {
    case 'TrendLine': { const l = s.extendLeft, r = s.extendRight
      return two && make(l && r ? 'straightLine' : l || r ? 'rayLine' : 'segment', l && !r ? pts.slice(0, 2).reverse() : pts.slice(0, 2)) }
    case 'HorzRay': return make('horizontalRayLine', [pts[0], { ...pts[0], timestamp: pts[0].timestamp + bar }], {}, { ...(text && { note: text }), ...(s.showPrice && { axis: true }) })
    case 'HorzLine': return make('horizontalStraightLine', [pts[0]])
    case 'Rectangle': { const [color, a] = rgbOf(s.backgroundColor)  // the fill is what one sees: its colour for the whole shape
      if (!two) return false
      const o = make(s.extendRight ? 'rectRight' : 'rect', pts.slice(0, 2), { color, fill: s.fillBackground === false ? '00' : alphaHex(a) },
        { ...(text && { note: text }), ...(s.middleLine?.showLine && { mid: rgbOf(s.middleLine.lineColor)[0] }) })
      o.styles.polygon.borderColor = rgbOf(s.color)[0]  // their border has its own colour
      return o }
    case 'Text': return !!text && make(s.drawBorder || s.fillBackground ? 'textBox' : 'freeText', [pts[0]], {}, text)
    case 'Brush': return two && make('brush')
    case 'Highlighter': return two && make('highlighter')
    case 'Path': return two && make('polyline')
    case 'PriceRange': return two && make('measure', pts.slice(0, 2))
    case 'FixedRangeVolumeProfile': return two && make('fixedRangeVolumeProfile', pts.slice(0, 2))
  }
  return null
}
// TradingView's interval as ours ('15' minutes, '60', '1D', '1W', '1M', '30S'); one our source lacks: null
const tvTf = i => {
  const m = /^(\d*)([SDWM]?)$/.exec(i || ''); if (!m) return null
  const n = +(m[1] || 1), k = m[2] ? n + { S: 's', D: 'd', W: 'w', M: 'M' }[m[2]] : n % 60 ? n + 'm' : n / 60 + 'h'
  return SRC[state.last.source].tfs.includes(k) ? k : null
}
// Points TradingView's magnet put on a candle price go to the nearest open, high, low or close of the broker's candle at
// that time, on the timeframe the drawing was made on: OANDA's candles and the broker's differ (median 0.16 $ on gold).
// Snapped = at most 3 decimals and within 0.03% of a broker price: in the example link those are within 0.77 $, while
// hand-placed points (OANDA gold has 3 decimals too) are 1.4 $ to 427 $ away. ponytail: a hand-placed point within 0.03%
// of a candle price snaps too. Freehand strokes never. Changes `drawings` in place; returns how many points it snapped
async function snapTv (drawings, at) {
  const want = {}  // timeframe → points
  for (const d of drawings) { const tf = !['Brush', 'Highlighter'].includes(d.type) && tvTf(d.state.interval); if (tf) for (const p of d.points) if (!/\.\d{4}/.test(String(p.price))) (want[tf] ??= []).push(p) }
  const { source, symbol } = state.last, near = (b, v) => [b.open, b.high, b.low, b.close].reduce((x, y) => Math.abs(y - v) < Math.abs(x - v) ? y : x)
  let n = 0
  for (const [tf, pts] of Object.entries(want)) {
    let left = pts.sort((a, b) => at(b) - at(a))  // newest first: one page of bars ends at the newest point not done
    while (left.length) {
      const bars = await fetchBars(source, symbol, tf, at(left[0]) + MS[tf], 1000)
      const rest = left.filter(p => !bars.length || at(p) < bars[0].timestamp)
      for (const p of left) if (!rest.includes(p)) {
        const b = bars.findLast(b => b.timestamp <= at(p))
        const v = b && at(p) < b.timestamp + MS[tf] && near(b, p.price)  // no candle there (market closed): it stays
        if (v && Math.abs(v - p.price) <= p.price * 3e-4) { p.price = v; n++ }
      }
      if (rest.length === left.length) break  // the history ends before these
      left = rest
    }
  }
  return n
}
async function copyTv (url) {
  say('Leggo il grafico da TradingView…', 'tv')
  try {
    const { symbol, drawings, decimals, look } = await get('/api/tv?url=' + encodeURIComponent(url)), into = dk()
    // MT5 candles are on the broker clock; its offset was read now, a drawing on the other side of a summer time change
    // is an hour away from it
    const now = state.last.source === 'mt5' ? state.mt5Offset ?? 0 : 0
    const off = t => now && now + (euSummer(t) - euSummer(Date.now())) * 36e5
    say('Aggancio i punti alle candele…', 'tv')
    let snapped = 0, snapErr = ''
    try { snapped = await snapTv(drawings, p => p.time * 1000 + off(p.time * 1000)) } catch (e) { snapErr = ' · aggancio alle candele non riuscito: ' + e.message }
    if (dk() !== into) return say('Copia annullata: il grafico è cambiato nel frattempo.', 'tv', ['OK', () => {}])
    const made = drawings.map(d => [d.type, fromTv(d, MS[state.last.tf], off, decimals)]), ok = made.filter(m => m[1]).map(m => m[1])
    const miss = Object.entries(made.filter(m => m[1] === null).reduce((n, [t]) => ({ ...n, [t]: (n[t] || 0) + 1 }), {})).map(([t, n]) => `${n} ${t}`)
    if (!ok.length) return say(`Nessun disegno da copiare in questo link${miss.length ? ' (saltati: ' + miss.join(', ') + ')' : ''}.`, 'tv')
    lookTv(look); showDrawings(); setTool('cursor'); ok.forEach(addSaved); persistSoon()
    say(`Copiati ${ok.length} disegni di ${symbol || 'TradingView'} su ${state.last.symbol}, con tema e colori delle candele di TradingView` + (miss.length ? ` · saltati: ${miss.join(', ')}` : '') +
      ` · ${snapped} punti agganciati alle candele, gli altri hanno i prezzi di TradingView${snapErr} · Ctrl Z annulla`, 'tv', ['OK', () => {}])
  } catch (e) { say('TradingView: ' + e.message, 'tv', ['OK', () => {}]) }
}
$('#tvBtn').onclick = () => { const d = $('#tvDlg'); d.returnValue = ''; d.showModal() }
$('#tvDlg').onclose = () => { const u = $('#tvIn').value.trim(); if ($('#tvDlg').returnValue === 'go' && u) copyTv(u) }
$('#tvDlg').onclick = $('#keysDlg').onclick = e => { if (e.target === e.currentTarget) e.currentTarget.close() }  // click on the backdrop
// Keyboard shortcuts, alone: "?" or the Info menu
const openKeys = () => { closePops(); $('#keysDlg').showModal() }
$('#keysOpen').onclick = openKeys
