// --- Controls ----------------------------------------------------------------------
const tfLabel = k => /[sm]$/.test(k) ? k : k.toUpperCase()
const checkItem = (attr, k, label, on, sub = '') => `<button class="item" role="menuitemcheckbox" ${attr}="${k}" aria-checked="${on}">
  <span class="check"><svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="var(--primary-foreground)" stroke-width="2"><path d="M2.5 6.5l2.5 2.5 4.5-6"/></svg></span>
  ${label}<span class="sub mono">${sub}</span></button>`

const CC_KEYS = ['up', 'down', 'upBorder', 'downBorder', 'upWick', 'downWick']
function renderControls () {
  const { source, symbol, tf, type } = state.last
  $('#symbolName').textContent = symbol || 'Scegli un simbolo'
  $('#tfCur').textContent = tfLabel(tf)
  $('#cmpBtn').setAttribute('aria-pressed', !!state.cmp)
  $('#srcTag').textContent = SRC[source].tag
  $('#where').textContent = SRC[source].where
  renderTabs()
  const tfBtn = k => `<button data-k="${k}" aria-pressed="${k === tf}">${tfLabel(k)}</button>`
  const mine = SRC[source].tfs
  $('#tfs').innerHTML = mine.filter(k => state.tfBar.includes(k) || k === tf).map(tfBtn).join('')  // the chosen one stays visible
  // tfEdit: the menu picks the bar's timeframes (pressed = in the bar) instead of the chart's
  const pick = k => `<button data-kf="${k}" aria-pressed="${state.tfBar.includes(k)}">${tfLabel(k)}</button>`
  $('#tfPop').innerHTML = (tfEdit ? '<p>Scegli quelli da tenere nella barra in alto</p>' : '') +
    [['Secondi', 'second'], ['Minuti', 'minute'], ['Ore', 'hour'], ['Giorni, settimane, mesi', 'day week month']]
    .map(([title, units]) => [title, mine.filter(k => units.includes(TFS[k][0]))]).filter(g => g[1].length)
    .map(([title, list]) => `<h3>${title}</h3><div class="seg wrap">${list.map(tfEdit ? pick : tfBtn).join('')}</div>`).join('') +
    `<hr><button class="item" data-tf-edit>${tfEdit ? 'Fatto' : 'Scegli quelli della barra'}</button>`
  $('#typePop').innerHTML = '<h3>Tipo di grafico</h3>' + Object.entries(TYPES).map(([k, label]) => checkItem('data-y', k, label, k === type)).join('') +
    '<h3>Scala</h3><div class="seg wrap">' + Object.entries(AXES).map(([k, label]) => `<button data-ax="${k}" aria-pressed="${k === state.axis}">${label}</button>`).join('') + '</div>' +
    // body, border and wick of each side; a border or wick not chosen follows its body (09/12/2026)
    '<h3>Colori candele</h3><div class="cc"><span></span><span>Corpo</span><span>Bordo</span><span>Ombra</span>' +
      [['up', 'Rialzo'], ['down', 'Ribasso']].map(([k, label]) => `<span>${label}</span>` + [k, k + 'Border', k + 'Wick'].map((c, i) =>
        `<input type="color" data-cc="${c}" value="${state.look[c] || OV[k]}" aria-label="${label}: ${['corpo', 'bordo', 'ombra'][i]}">`).join('')).join('') + '</div>' +
    (CC_KEYS.some(k => state.look[k]) ? '<button class="item" data-cc-reset>Colori del tema</button>' : '') +
    (SIDE ? '' : '<hr><button class="item" data-look-reset>Aspetto iniziale<span class="sub">colori, indicatori, scala</span></button>')
  renderInd()
  $('#legendBtn').setAttribute('aria-pressed', legendOn())
  fitBar()
}
// Indicator menu: a search on top (typed words in the name, accents ignored), then the list
let indQ = ''
const fold = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
function renderInd () {
  const p = $('#indPop'), q = fold(indQ.trim())
  if (indEdit) return void (p.innerHTML = indEditor(indEdit))
  const part = (title, main) => { const l = INDICATORS.filter(i => !!i[2] === main && fold(i[0] + ' ' + i[1]).includes(q)); return l.length ? `<h3>${title}</h3>` + l.map(indItem).join('') : '' }
  p.innerHTML = '<input type="search" id="indQ" class="find" placeholder="Cerca un indicatore" aria-label="Cerca un indicatore" autocomplete="off">' +
    (part('Sul grafico', true) + part('In un pannello', false) || '<p>Nessun indicatore con questo nome</p>')
  $('#indQ').value = indQ
}
const indItem = ([name, label]) => {
  const on = state.indicators.includes(name), item = checkItem('data-i', name, label, on, name)
  return (on && SETTINGS[name] ? `<div class="row">${item}<button class="ib star" data-set="${name}" aria-label="Impostazioni: ${label}" data-tip="Impostazioni">${svg(gear)}</button></div>` : item) +
    (name === 'FVG' && on ? fvgRow() : '')
}
// Which gaps to show; timeframes below the chart's cannot be computed from it
const fvgRow = () => '<div class="seg wrap" id="fvgTfs" role="group" aria-label="Timeframe degli FVG">' + FVG_TFS.map(k => `<button data-f="${k}" aria-pressed="${state.fvgTfs.includes(k)}" ${
  SRC[state.last.source].tfs.includes(k) && MS[k] >= MS[state.last.tf] ? '' : 'disabled'}>${tfLabel(k)}</button>`).join('') + '<button data-f="all">Tutti</button></div>'
let tfEdit = false
$('#tfs').onclick = $('#tfPop').onclick = e => {
  const b = e.target.closest('[data-k], [data-kf], [data-tf-edit]'); if (!b) return
  if ('tfEdit' in b.dataset) { tfEdit = !tfEdit; return renderControls() }
  const k = b.dataset.kf
  if (k) { state.tfBar = state.tfBar.includes(k) ? state.tfBar.filter(x => x !== k) : [...state.tfBar, k]; save(); return renderControls() }
  state.last.tf = b.dataset.k; closePops(); load()
}
const AXES = { normal: 'Normale', logarithm: 'Logaritmica', percentage: 'Percentuale' }
const setAxis = name => chart.overrideYAxis({ paneId: 'candle_pane', name, inside: true, createTicks: denseTicks })
// The library puts about 8 numbers on the price scale; we want one every ~30 px. Steps 1, 2, 2.5, 5 × 10^n, never finer
// than the price's decimals. Coordinates come from the library's own ticks (linear scales); log keeps the library's
function denseTicks ({ range, bounding, defaultTicks: d }) {
  if (state.axis === 'logarithm' || d.length < 2) return d
  const a = d[0], b = d.at(-1), px = (b.coord - a.coord) / (b.value - a.value)
  const dec = ((a.text.split('.')[1] || '').match(/\d/g) || []).length, unit = a.text.match(/[^\d]*$/)[0]
  const raw = range.displayRange / Math.max(2, bounding.height / 30), e = 10 ** Math.floor(Math.log10(raw)), m = raw / e
  const step = Math.max((m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 && e >= 10 ** (1 - dec) ? 2.5 : m <= 5 ? 5 : 10) * e, 10 ** -dec)
  const out = [], fmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })
  for (let v = Math.ceil(range.displayFrom / step) * step; v <= range.displayTo && out.length < 200; v += step) {
    const coord = a.coord + (v - a.value) * px
    if (coord > 8 && coord < bounding.height - 8) out.push({ text: fmt.format(v) + unit, coord, value: v.toFixed(dec) })
  }
  return out.length > d.length ? out : d
}
$('#typePop').onclick = e => {
  if (e.target.closest('[data-look-reset]')) { closePops(); return resetLook() }
  const b = e.target.closest('[data-y], [data-ax], [data-cc-reset]'); if (!b) return
  if (b.dataset.y) {
    const was = ha(); state.last.type = b.dataset.y; chart.setStyles({ candle: { type: candleType(b.dataset.y) } })
    if (ha() !== was) chart.resetData()  // other candles: load them again
  }
  if (b.dataset.ax) setAxis(state.axis = b.dataset.ax)
  if ('ccReset' in b.dataset) { state.look = {}; theme(); redraw('FVG') }
  renderControls(); save()
}
$('#typePop').oninput = e => {  // no redraw of the menu: it would close the colour picker
  const k = e.target.dataset.cc; if (!k) return
  state.look = { ...state.look, [k]: e.target.value }; theme(); redraw('FVG'); save()
}
$('#typePop').onchange = e => { if (e.target.dataset.cc) renderControls() }  // shows the button back to the theme colours

// Settings of each indicator. list: one line per value (any number of lines); fields: fixed values; lines: their names
// of each indicator. int: whole numbers only (ints: only these fields). colors: default line colours, if not the library's
const SETTINGS = {
  MA: { list: 'Periodo', def: [5, 10, 30, 60] }, EMA: { list: 'Periodo', def: [6, 12, 20] },
  VOL: { list: 'Media', def: [5, 10, 20] }, RSI: { list: 'Periodo', def: [6, 12, 24] },
  BOLL: { fields: ['Periodo', 'Deviazioni'], def: [20, 2], ints: [0], lines: ['Sopra', 'Media', 'Sotto'] },
  SAR: { fields: ['Inizio %', 'Passo %', 'Massimo %'], def: [2, 2, 20] },
  MACD: { fields: ['Veloce', 'Lenta', 'Segnale'], def: [12, 26, 9], lines: ['DIF', 'DEA'], int: true },
  KDJ: { fields: ['Periodo', 'K', 'D'], def: [9, 3, 3], lines: ['K', 'D', 'J'], int: true },
  VWAP: { fields: ['Banda 1: deviazioni ×', 'Banda 2: deviazioni ×'], def: [1, 2], zero: [0, 1], lines: ['VWAP', 'Banda 1', 'Banda 2'] },
  PIV: { def: [1, 0, 0], flags: [[0, 'Classici'], [1, 'Fibonacci'], [2, 'Camarilla']] },
  RVOL: { fields: ['Giorni di confronto'], def: [5, 1], ints: [0], flags: [[1, 'Cumulativo: volume dall\'inizio del giorno']], lines: ['Sopra 1'],
    colors: () => [OV.accent] },
  CCI: { fields: ['Periodo'], def: [20], lines: ['CCI'], int: true },
  DMI: { fields: ['Periodo', 'Media ADX'], def: [14, 6], lines: ['+DI', '−DI', 'ADX', 'ADXR'], int: true },
  OBV: { fields: ['Media'], def: [30], lines: ['OBV', 'Media'], int: true },
  WR: { list: 'Periodo', def: [6, 10, 14] },
  AO: { fields: ['Veloce', 'Lenta'], def: [5, 34], int: true },
  ROC: { fields: ['Periodo', 'Media'], def: [12, 6], lines: ['ROC', 'Media'], int: true },
  ATR: { fields: ['Periodo'], def: [14], lines: ['ATR'], int: true },
  ST: { fields: ['ATR', 'Moltiplicatore'], def: [10, 3], ints: [0], lines: ['Rialzo', 'Ribasso'], colors: () => [OV.up, OV.down] },
  KC: { fields: ['Media', 'ATR', 'Moltiplicatore'], def: [20, 10, 2], ints: [0, 1], lines: ['Sopra', 'Media', 'Sotto'] },
  DC: { fields: ['Periodo'], def: [20], lines: ['Sopra', 'Media', 'Sotto'], int: true },
  SQZ: { fields: ['Periodo', 'Bollinger: deviazioni', 'Keltner: ATR ×'], def: [20, 2, 1.5], ints: [0], lines: ['Rialzo, squeeze spento', 'Ribasso, squeeze acceso'],
    colors: () => [OV.up, OV.down] },
  ICHI: { fields: ['Tenkan', 'Kijun', 'Span B'], def: [9, 26, 52], lines: ['Tenkan', 'Kijun', 'Chikou', 'Span A', 'Span B'], int: true,
    colors: () => [...lineColors().slice(0, 3), OV.up, OV.down] },
  // flags: values 1/0 shown as switches
  STR: { fields: ['Swing', 'Interna'], def: [50, 5, 1, 0], flags: [[2, 'Struttura interna'], [3, 'Rottura con lo stoppino']],
    lines: ['Rialzo', 'Ribasso'], colors: () => [OV.up, OV.down], int: true },
  SMC: { fields: ['Pivot', 'Uguali entro ATR ×', 'Sweep oltre ATR ×', 'Sweep: barre per tornare', 'Order block mostrati', 'Premium/discount: pivot'],
    def: [10, 0.25, 0.25, 3, 5, 50, 1, 1, 1, 1], ints: [0, 3, 4, 5], flags: [[6, 'Massimi e minimi uguali'], [7, 'Sweep'], [8, 'Order block e breaker'], [9, 'Premium/discount']],
    lines: ['Rialzo', 'Ribasso'], colors: () => [OV.up, OV.down] },
  CRT: { def: [0, 1, 0, 1], flags: [[0, 'M2: 2 candele'], [1, 'M3: 3 candele, con conferma'], [2, 'MM: range di 3 candele'], [3, 'IB: inside bar']],
    lines: ['Rialzo', 'Ribasso'], colors: () => [OV.up, OV.down] },
  OBS: { fields: ['Candele di fila', 'Variazione minima %'], def: [5, 0, 0], ints: [0], zero: [1], flags: [[2, 'Zona: tutta la candela (da minimo a massimo)']],
    lines: ['Rialzo', 'Ribasso'], colors: () => [OV.up, OV.down] },
  FIG: { fields: ['Pivot (testa e spalle)', 'Spalle entro ATR ×'], def: [5, 1, 1, 1, 1, 1], ints: [0],
    flags: [[2, 'E: engulfing'], [3, 'SM/SS: stella del mattino e della sera'], [4, '3S/3C: tre soldati bianchi, tre corvi neri'], [5, 'T&S: testa e spalle']],
    lines: ['Rialzo', 'Ribasso'], colors: () => [OV.up, OV.down] },
  VP: { fields: ['Righe (0 = automatiche)', 'Area di valore %', 'Larghezza %', 'Giorni'], def: [0, 70, 30, 5], zero: [0], lines: ['Acquisti', 'Vendite', 'POC'], int: true,
    colors: () => [OV.up, OV.down, OV.accent] },
  STOCH: { fields: ['Periodo', 'Media %K', 'Media %D'], def: [14, 3, 3], lines: ['%K', '%D'], int: true },
  SRSI: { fields: ['RSI', 'Stocastico', 'Media %K', 'Media %D'], def: [14, 14, 3, 3], lines: ['%K', '%D'], int: true },
  MFI: { fields: ['Periodo'], def: [14], lines: ['MFI'], int: true }, CMF: { fields: ['Periodo'], def: [20], lines: ['CMF'], int: true },
  AROON: { fields: ['Periodo'], def: [14], lines: ['Su', 'Giù'], int: true, colors: () => [OV.up, OV.down] },
  TRIX: { fields: ['Periodo', 'Segnale'], def: [15, 9], lines: ['TRIX', 'Segnale'], int: true },
  SD: { fields: ['Periodo'], def: [20], lines: ['Dev. std'], int: true },
  BBP: { fields: ['Periodo', 'Deviazioni'], def: [20, 2], ints: [0], lines: ['%B'] },
  BBW: { fields: ['Periodo', 'Deviazioni'], def: [20, 2], ints: [0], lines: ['Larghezza'] },
  HMA: { fields: ['Periodo'], def: [9], lines: ['HMA'], int: true }, VWMA: { fields: ['Periodo'], def: [20], lines: ['VWMA'], int: true },
  FVG: { own: fvgEditor }, LIV: { own: livEditor },  // our indicators: settings kept in EXTRA, see applyOwn
}
const whole = (s, i) => !!(s.list || s.int || s.ints?.includes(i))  // periods and counts: a decimal one breaks the calculation
const MAX_LINES = 5
// the library's default line colours; on the light theme its orange and cyan go darker (contrast 1.7 → 3.6 and 4.2)
const LIB_COLORS = chart.getStyles().indicator.lines.map(l => l.color), LIGHT_LINES = { '#FF9600': '#b86200', '#01C5C4': '#00788f' }
const lineColors = () => document.documentElement.dataset.theme === 'light' ? LIB_COLORS.map(c => LIGHT_LINES[c.toUpperCase()] || c) : LIB_COLORS
const gear = '<path d="M4 7h9M17 7h1M4 15h1M9 15h9"/><circle cx="15" cy="7" r="2"/><circle cx="7" cy="15" r="2"/>'
let indEdit = null  // indicator whose settings are open in the menu
function indConf (name) {
  const s = SETTINGS[name], c = state.indSet?.[name] || {}, params = c.params || s.def
  const n = s.list ? params.length : (s.lines || []).length
  return { params, colors: c.colors || s.colors?.() || lineColors().slice(0, n), width: c.width || 1 }
}
function indOptions (name) {
  if (!SETTINGS[name] || SETTINGS[name].own) return { name }
  const { params, colors, width } = indConf(name)
  return { name, ...(params && { calcParams: params }), ...(colors.length && { styles: { lines: colors.map(color => ({ color, size: width })) } }) }
}
function setIndConf (name, change) {
  state.indSet = { ...state.indSet, [name]: { ...state.indSet?.[name], ...change } }  // only what the user changed: default colours keep following the theme
  chart.overrideIndicator(indOptions(name)); save()
  if (name === 'VP' && change.params) refreshExtras()  // more days need more bars
}
function indEditor (name) {
  const s = SETTINGS[name], label = INDICATORS.find(i => i[0] === name)[1]
  const head = `<button class="item back" data-back>‹ ${label}</button>`, foot = '<hr><button class="item" data-reset>Valori iniziali</button>'
  if (s.own) return head + s.own() + foot
  const { params, colors, width } = indConf(name)
  const color = i => `<input type="color" data-c="${i}" value="${colors[i] || lineColors()[i % LIB_COLORS.length]}" aria-label="Colore ${i + 1}">`
  const num = (i, title) => `<label class="prm">${title}<input type="number" data-p="${i}" value="${params[i]}" min="${s.zero?.includes(i) ? 0 : whole(s, i) ? 1 : 0.1}" step="${whole(s, i) ? 1 : 'any'}"></label>`
  let body = ''
  if (s.list) body = '<h3>Linee</h3>' + params.map((p, i) => `<div class="prm">${color(i)}${num(i, s.list)}${
    params.length > 1 ? `<button class="ib star" data-del="${i}" aria-label="Togli la linea ${i + 1}">×</button>` : ''}</div>`).join('') +
    (params.length < MAX_LINES ? '<button class="item" data-add>+ Aggiungi linea</button>' : '')
  if (s.fields) body += '<h3>Valori</h3>' + s.fields.map((f, i) => `<div class="prm">${num(i, f)}</div>`).join('')
  if (s.flags) body += '<h3>Opzioni</h3>' + s.flags.map(([i, l]) => checkItem('data-fl', i, l, !!params[i])).join('')
  if (s.lines) body += '<h3>Colori</h3>' + s.lines.map((l, i) => `<label class="prm">${color(i)}${l}</label>`).join('')
  if (colors.length) body += '<h3>Spessore</h3><div class="seg wrap">' + [1, 2, 3].map(w => `<button data-w="${w}" aria-pressed="${w === width}">${w}</button>`).join('') + '</div>'
  return head + body + foot
}
const redraw = name => chart.overrideIndicator({ name, extendData: Date.now() })
function applyOwn () {  // FVG and LIV read their settings from EXTRA (indicators.js)
  EXTRA.fvgColors = state.indSet.FVG?.colors || null
  EXTRA.fvgNames = { true: 'full', false: 'tf' }[state.indSet.FVG?.names] ?? state.indSet.FVG?.names ?? 'tf'
  const L = state.indSet.LIV || {}
  EXTRA.hide = [...(L.hide || []), ...OPT_SESSIONS.filter(k => !(L.show || []).includes(k))]
  EXTRA.breaks = L.breaks ? sessionsNow().filter(x => !EXTRA.hide.includes(x[0])) : []
}
function fvgEditor () {
  const [up, down] = EXTRA.fvgColors || fvgDefault()
  return '<h3>Colori</h3>' + [up, down].map((c, i) => `<label class="prm"><input type="color" data-fc="${i}" value="${c}">${['Rialzo', 'Ribasso'][i]}</label>`).join('') +
    '<h3>Scritte sulle zone</h3><div class="seg wrap">' + [['none', 'Nessuna'], ['tf', 'Timeframe'], ['full', 'Completa']]
      .map(([k, l]) => `<button data-fn="${k}" aria-pressed="${EXTRA.fvgNames === k}">${l}</button>`).join('') + '</div>'
}
// Session hours in each city's own clock; a session may end after midnight
const sessionsNow = () => SESSIONS.map(([n, zone, from, to]) => [n, zone, ...(state.indSet.LIV?.hours?.[n] || [from, to])])
// off until switched on: kept in LIV.show, the others in LIV.hide. Opening ranges and ADR too (§11.2, §11.4)
const OPT_SESSIONS = [...SESSIONS.filter(x => x[4]).map(x => x[0]), ...OPENINGS.map(x => x[0]), 'adr']
const orMinutes = () => state.indSet.LIV?.orMin || 30
function livEditor () {
  const on = k => !EXTRA.hide.includes(k)
  return '<h3>Livelli</h3>' + [['day', 'Ieri: massimo e minimo'], ['open', 'Apertura del giorno'], ['week', 'Settimana scorsa'], ['adr', 'ADR: range medio di 14 giorni']].map(([k, l]) => checkItem('data-lv', k, l, on(k))).join('') +
    '<h3>Opening range</h3>' + [['OR Londra', 'Londra, dalle 08:00'], ['OR NY', 'New York, dalle 09:30']].map(([k, l]) => checkItem('data-lv', k, l, on(k))).join('') +
    '<div class="seg wrap">' + [15, 30].map(m => `<button data-orm="${m}" aria-pressed="${m === orMinutes()}">${m} minuti</button>`).join('') + '</div>' +
    '<h3>Sessioni · ora della città</h3>' + checkItem('data-br', 1, 'Linee verticali di inizio e fine', !!state.indSet.LIV?.breaks) + sessionsNow().map(([n, , from, to]) => `<div class="row">${checkItem('data-lv', n, n, on(n))}` +
      `<input type="time" data-lt="${n}:0" value="${from}" aria-label="${n}: inizio"><input type="time" data-lt="${n}:1" value="${to}" aria-label="${n}: fine"></div>`).join('')
}
function setOwn (name, change) { state.indSet = { ...state.indSet, [name]: { ...state.indSet[name], ...change } }; applyOwn(); redraw(name); save() }
$('#indPop').oninput = e => {
  const t = e.target, name = indEdit
  if (t.id === 'indQ') { indQ = t.value; renderInd(); const n = $('#indQ'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); return }
  if (!name) return
  if (t.dataset.fc) { const colors = [...(EXTRA.fvgColors || fvgDefault())]; colors[+t.dataset.fc] = t.value; return setOwn('FVG', { colors }) }
  if (t.dataset.lt && t.value) {
    const [n, i] = t.dataset.lt.split(':'), hours = { ...state.indSet.LIV?.hours }
    hours[n] = sessionsNow().find(x => x[0] === n).slice(2); hours[n][+i] = t.value
    setOwn('LIV', { hours }); return refreshExtras()
  }
  if (t.dataset.c) { const colors = [...indConf(name).colors]; colors[+t.dataset.c] = t.value; setIndConf(name, { colors }) }
  if (t.dataset.p && t.value !== '' && (+t.value > 0 || +t.value === 0 && SETTINGS[name].zero?.includes(+t.dataset.p))) {  // zero: a value that may be 0 (off)
    const i = +t.dataset.p, params = [...indConf(name).params]; params[i] = whole(SETTINGS[name], i) ? Math.max(1, Math.round(+t.value)) : +t.value; setIndConf(name, { params }) }
}

function applyIndicator (name, on) {
  const main = INDICATORS.find(i => i[0] === name)[2]
  if (!on) return chart.removeIndicator({ name })
  main ? chart.createIndicator({ ...indOptions(name), paneId: 'candle_pane' }, true) : chart.createIndicator(indOptions(name))
}
$('#indPop').onclick = e => {
  const ed = e.target.closest('[data-set], [data-back], [data-add], [data-del], [data-w], [data-reset], [data-lv], [data-fl], [data-orm], [data-fn], [data-br]')
  if (ed) {
    const d = ed.dataset, name = indEdit, c = name && indConf(name), own = state.indSet[name]?.colors  // own: colours picked by the user
    if (d.set) indEdit = d.set
    else if ('back' in d) indEdit = null
    else if ('add' in d) setIndConf(name, { params: [...c.params, c.params.at(-1) * 2], ...(own && { colors: [...c.colors, lineColors()[c.params.length % LIB_COLORS.length]] }) })
    else if (d.del) setIndConf(name, { params: c.params.filter((_, i) => i !== +d.del), ...(own && { colors: c.colors.filter((_, i) => i !== +d.del) }) })
    else if (d.w) setIndConf(name, { width: +d.w })
    else if (d.fl) setIndConf(name, { params: c.params.map((p, i) => i === +d.fl ? +!p : p) })
    else if (d.lv) { const k = OPT_SESSIONS.includes(d.lv) ? 'show' : 'hide', list = state.indSet.LIV?.[k] || []; setOwn('LIV', { [k]: list.includes(d.lv) ? list.filter(x => x !== d.lv) : [...list, d.lv] }) }
    else if (d.fn) setOwn('FVG', { names: d.fn })
    else if (d.br) setOwn('LIV', { breaks: !state.indSet.LIV?.breaks })
    else if (d.orm) { setOwn('LIV', { orMin: +d.orm }); refreshExtras() }
    else if ('reset' in d && SETTINGS[name].own) { delete state.indSet[name]; applyOwn(); redraw(name); save(); refreshExtras() }
    else if ('reset' in d) { delete state.indSet[name]; const cs = indConf(name).colors; chart.overrideIndicator({ ...indOptions(name), styles: { lines: lineColors().map((color, i) => ({ color: cs[i] || color, size: 1 })) } }); save() }
    return renderControls()
  }
  const f = e.target.closest('[data-f]')
  if (f) {
    const k = f.dataset.f
    state.fvgTfs = k === 'all' ? [...FVG_TFS] : state.fvgTfs.includes(k) ? state.fvgTfs.filter(x => x !== k) : [...state.fvgTfs, k]
    EXTRA.fvg = EXTRA.fvg.filter(g => state.fvgTfs.includes(g.tf)); chart.overrideIndicator({ name: 'FVG', extendData: Date.now() })  // hide at once
    renderControls(); save(); return refreshExtras()
  }
  const b = e.target.closest('[data-i]'); if (!b) return
  const name = b.dataset.i, on = !state.indicators.includes(name)
  state.indicators = on ? [...state.indicators, name] : state.indicators.filter(n => n !== name)
  applyIndicator(name, on); save()
  renderControls(); $(`#indPop [data-i="${name}"]`).focus()  // shows or hides its settings button and the FVG row
  if (on && EXTRAS.includes(name)) refreshExtras()
}
// In the search: Enter switches the first one found, Esc closes (the page's keys skip text fields)
$('#indPop').onkeydown = e => {
  if (e.target.id !== 'indQ') return
  if (e.key === 'Enter') $('#indPop [data-i]')?.click()
  if (e.key === 'Escape') { closePops(); $('#indBtn').focus() }
}
// Legend top left: in the View menu, one choice for both charts
$('#legendBtn').onclick = () => { const w = SIDE ? parent : window; w.state.legend = !legendOn(); w.theme(); w.save(); renderControls() }

// Gaps and levels need other timeframes: fetched apart from the chart and kept per symbol.
// A timeframe is fetched again only once one of its candles has closed, and only the bars missing.
const EXTRAS = ['FVG', 'LIV', 'PIV', 'VP', 'TRG']  // indicators drawn from bars fetched apart from the chart
let extra = { key: '', bars: {}, busy: {}, deep: {} }
// Levels, sessions and the day's volume profile also move inside a long candle (New York opens in the middle of a 4h
// one): look again every 5 minutes. barsOf() asks the source only for the lists old by then
setInterval(() => { if (!document.hidden) refreshExtras() }, 3e5)
// n: how many bars; more than 500 are fetched backwards in pages of 500 (deep: how many were asked for)
function barsOf (source, symbol, k, n = 500) {
  const e = extra, have = e.bars[k], last = have?.at(-1), short = (e.deep[k] || 500) < n
  const at = (e.at ??= {}), age = Date.now() - (at[k] || 0)  // at: when each list was last fetched, by this computer's clock
  // Old when the chart's newest bar starts at or after the end of our newest bar (that bar has closed since), or
  // when one bar's time has passed since the fetch: on a 4h or daily chart the 5m bars must not wait for its candle
  const old = !last || (cur && cur.timestamp >= last.timestamp + MS[k]) || age >= MS[k]
  if (!old && !short) return have
  return e.busy[k] ??= (async () => {
    let bars = have || []
    if (old) {
      // how many: the bars since the last fetch. Counted on the time passed, not on the chart's candle: that left a
      // hole after a change of timeframe in the middle of a candle. More than a page missing: start again
      const limit = last ? Math.ceil(age / MS[k]) + 2 : 500
      at[k] = Date.now()
      const fresh = await fetchBars(source, symbol, k, null, Math.min(500, limit))
      bars = limit > 500 ? fresh : [...bars.filter(b => b.timestamp < (fresh[0]?.timestamp ?? Infinity)), ...fresh]
    }
    for (let older; bars.length && bars.length < n; bars = [...older, ...bars]) {
      older = await fetchBars(source, symbol, k, bars[0].timestamp, 500)
      if (!older.length) break  // no more history
    }
    e.deep[k] = Math.max(e.deep[k] || 500, n)
    return (e.bars[k] = bars.slice(-e.deep[k]))
  })().finally(() => delete e.busy[k])
}
function brokerOffset (bars) {  // MT5 clock minus UTC, read from the newest bar while the market is open
  const diff = bars.at(-1).timestamp - Date.now(), off = Math.round(diff / 36e5) * 36e5
  // With the market closed the newest bar is hours old and lands near a whole hour 20 minutes in every 60: read only
  // with the market seen open. More than an hour (a change of summer time) away from the value we know: not an offset
  const known = state.mt5Offset
  if (mt5Moves >= 2 && Math.abs(diff - off) < 6e5 && Math.abs(off) <= 14 * 36e5 && (known == null || Math.abs(off - known) <= 36e5)) state.mt5Offset = off
  return state.mt5Offset ?? 0  // never seen open = UTC, until the first live candle
}
// Compared symbol: same source and timeframe as the chart; only the bars missing are fetched again on each new candle
function applyCmp () {
  chart.removeIndicator({ name: 'CMP' }); EXTRA.cmp = null
  if (state.cmp) chart.createIndicator({ name: 'CMP', shortName: 'Sovrapposto ' + state.cmp, paneId: 'candle_pane' }, true)
}
let cmpTick = 0  // a new extendData makes CMP compute again (indicators.js)
const cmpRedraw = () => chart.overrideIndicator({ name: 'CMP', extendData: ++cmpTick })
chart.subscribeAction('onVisibleRangeChange', () => { if (state.cmp) cmpRedraw() })  // the line starts again at the left edge
function setCmp (symbol) { state.cmp = symbol; applyCmp(); save(); renderControls(); refreshCmp() }
// The overlay button: on = take it off (with a way back), off = pick a symbol
function toggleCmp () {
  const was = state.cmp
  if (!was) return app.openPalette('cmp', window)
  setCmp(null); say(`${was} tolto dal grafico`, null, ['Rimetti', () => setCmp(was)])
}
$('#cmpBtn').onclick = toggleCmp
// MT5 answers a symbol without an open chart with its old bars while it downloads the new ones (or with "still
// downloading"): ask again in 5 s, 3 times, instead of at the next candle (hours away on 1H or 4H)
let cmpTries = 0
const cmpAgain = () => { if (cmpTries++ < 3) setTimeout(() => refreshCmp(true), 5000) }
async function refreshCmp (again = false) {
  const { source, tf } = state.last, name = state.cmp, my = loadGen
  if (!again) cmpTries = 0
  if (!name) return
  try {
    if (!(await symbolsOf(source)).some(s => s.name === name)) return say(`Sovrapposizione: ${name} non c'è su ${SRC[source].label}.`, 'cmp')
    const have = EXTRA.cmp?.name === name ? EXTRA.cmp.bars : [], last = have.at(-1)
    // ponytail: the latest 500 bars; further back (chart scrolled left) the line stops
    const limit = last && cur ? Math.min(500, Math.ceil((cur.timestamp - last.timestamp) / MS[tf]) + 2) : 500
    const fresh = await fetchBars(source, name, tf, null, limit)
    if (my !== loadGen || state.cmp !== name) return
    EXTRA.cmp = { name, bars: [...have.filter(b => b.timestamp < (fresh[0]?.timestamp ?? Infinity)), ...fresh].slice(-500) }
    cmpRedraw(); unsay('cmp')
    if (cur && EXTRA.cmp.bars.at(-1)?.timestamp < cur.timestamp - MS[tf]) cmpAgain()  // more than a bar behind the chart
  } catch (e) {
    if (my !== loadGen) return
    say(`Sovrapposizione di ${name}: ` + (e.message === 'Failed to fetch' ? 'nessuna risposta dalla fonte dati' : e.message), 'cmp')
    if (!e.api) cmpAgain()
  }
}
// MT5's first fetch of a timeframe may wait 20 s (app.py): one at a time there, or six waiting ones take all the
// browser's connections to the server and the live poll and the saves queue behind them
// Another chart chosen meanwhile (`my`): the timeframes not asked yet are dropped, the new chart's candles do not queue behind them
const barsEach = (source, symbol, tfs, my) => source !== 'mt5' ? Promise.all(tfs.map(k => barsOf(source, symbol, k)))
  : tfs.reduce(async (all, k) => { const got = await all; return my === loadGen ? [...got, await barsOf(source, symbol, k)] : got }, [])
async function refreshExtras () {
  if (replay) {  // they are fetched apart from the chart, up to now: off during a replay
    Object.assign(EXTRA, { fvg: [], levels: [], pivots: [], vpBars: [], trg: [], cmp: null })
    for (const name of EXTRAS) chart.overrideIndicator({ name, extendData: Date.now() })
    if (state.cmp) cmpRedraw()
    return
  }
  refreshCmp()
  const { source, symbol, tf } = state.last, my = loadGen, on = n => state.indicators.includes(n)
  if (!symbol || !EXTRAS.some(on)) return
  if (extra.key !== source + ' ' + symbol) extra = { key: source + ' ' + symbol, bars: {}, busy: {}, deep: {} }
  // closed = ends by the start of the chart's newest bar (same clock as the data source), or by now: market closed
  const closed = (bars, k) => bars.filter(b => b.timestamp + MS[k] <= (cur?.timestamp ?? Infinity) || doneBy(b, k))
  try {
    if (on('FVG')) {
      const tfs = FVG_TFS.filter(k => state.fvgTfs.includes(k) && SRC[source].tfs.includes(k) && MS[k] >= MS[tf])
      const all = await barsEach(source, symbol, tfs, my)
      if (my !== loadGen) return
      EXTRA.fvg = all.flatMap((bars, i) => findGaps(closed(bars, tfs[i])).map(g => ({ ...g, tf: tfs[i] })))
        .filter(g => state.fvgTfs.includes(g.tf))  // an older, slower fetch may land after the choice changed
    }
    if (on('TRG')) {  // candle figures on 1m-5m, W/M on 15m, from the chart's timeframe up
      const tfs = ['1m', '3m', '5m', '15m'].filter(k => SRC[source].tfs.includes(k) && MS[k] >= MS[tf])
      const all = await barsEach(source, symbol, tfs, my)
      if (my !== loadGen) return
      EXTRA.trg = all.flatMap((list, i) => {
        const k = tfs[i], bars = closed(list, k), found = k === '15m' ? doubleTriggers(bars) : candleTriggers(bars)
        // on the chart's last candle inside the trigger's candle: never before it closed
        return found.map(e => ({ ...e, time: bars[e.t].timestamp + MS[k] - MS[tf], tf: k === tf ? '' : tfLabel(k) }))
      })
    }
    if (on('LIV') || on('PIV')) {
      const [d1, m5] = await Promise.all([barsOf(source, symbol, '1d'), on('LIV') ? barsOf(source, symbol, '5m') : []])
      if (my !== loadGen) return
      const dayDone = doneBy(d1.at(-1), '1d')  // weekend: Friday is "yesterday", no open of today
      EXTRA.pivots = pivotLevels(d1, dayDone)
      // the cached 5m candle may be older than the live price: an open session keeps the high/low tick() saw
      const seen = Object.fromEntries(EXTRA.levels.map(l => [l.label + l.t, l.value]))
      const off = m5.length && source === 'mt5' ? brokerOffset(m5) : 0
      EXTRA.sessOff = off  // the session breaks use it too
      EXTRA.levels = [...priorLevels(d1, dayDone), ...adrLevels(d1, dayDone),
        ...(m5.length ? [...sessionLevels(m5, off, Date.now(), sessionsNow()), ...openingRanges(m5, off, Date.now(), orMinutes())] : [])]
        .map(l => l.end > Date.now() && (l.label + l.t) in seen ? { ...l, value: (l.dir > 0 ? Math.max : Math.min)(l.value, seen[l.label + l.t]) } : l)
    }
    if (on('VP')) {
      const days = indConf('VP').params[3]  // not from 1D up: one bar is the whole profile
      const m5 = MS[tf] >= 864e5 ? [] : await barsOf(source, symbol, '5m', (days + 1) * 288)  // 5m: the chart's own bars may be Heikin Ashi or too few on 1m
      if (my !== loadGen) return
      const from = m5.length ? (Math.floor(m5.at(-1).timestamp / 864e5) - days + 1) * 864e5 : 0
      EXTRA.vpBars = m5.filter(b => b.timestamp >= from)
    }
    for (const name of EXTRAS) chart.overrideIndicator({ name, extendData: Date.now() })  // a changed value makes the chart repaint
    unsay('extras')
  } catch (e) { if (my === loadGen) say('FVG e livelli: ' + (e.message === 'Failed to fetch' ? 'nessuna risposta dalla fonte dati' : e.message), 'extras') }
}

