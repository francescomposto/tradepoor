// --- Watchlist: one socket per Binance source with each symbol's daily candle (change since 00:00 UTC, like the 1D chart);
// MT5 asked once a second through app.py (change since the broker's midnight).
// Messages only store the numbers; the list is redrawn at most once a second, and only while it is open
const WL_SRC = Object.keys(SRC)
const wlKey = w => w.source + ':' + w.symbol
const wlData = {}  // 'source:symbol' -> { o: day open, c: last price, digits }
let wlSocks = [], wlGen = 0, wlDirty = false
function wlSync () {
  const my = ++wlGen; wlSocks.forEach(s => s.close()); wlSocks = []
  if (!state.wlOpen) return
  const mt5 = state.watch.filter(w => w.source === 'mt5').map(w => w.symbol)
  if (mt5.length && hasMt5) {  // looks like a socket to wlPaint and to the next wlSync
    const p = { readyState: 0, busy: false, close () { clearInterval(p.id) } }
    p.id = setInterval(() => {
      if (p.busy) return  // a slow answer: skip a turn instead of piling up requests
      p.busy = true
      get('/api/quotes?symbols=' + mt5.map(encodeURIComponent).join(',')).then(q => {
        if (my !== wlGen) return
        for (const [s, v] of Object.entries(q)) Object.assign(wlData['mt5:' + s] ??= {}, v)
        p.readyState = 1; wlDirty = true
      }).catch(() => { p.readyState = 0 }).finally(() => { p.busy = false })
    }, 1000)
    wlSocks.push(p)
  }
  for (const src of WL_SRC.filter(k => SRC[k].ws)) {
    const names = state.watch.filter(w => w.source === src).map(w => w.symbol.toLowerCase() + '@kline_1d')
    if (!names.length) continue
    const s = new WebSocket(`${SRC[src].ws}/stream?streams=${names.join('/')}`)
    s.onmessage = e => { const k = JSON.parse(e.data).data?.k; if (!k) return; const d = wlData[src + ':' + k.s] ??= {}; d.o = +k.o; d.c = +k.c; wlDirty = true }
    s.onclose = () => { if (my === wlGen) setTimeout(() => my === wlGen && wlSync(), 3000) }  // ponytail: no silence watchdog, a socket that dies quietly shows old prices
    wlSocks.push(s)
  }
  // Hyperliquid: the daily candle of each symbol, as on Binance. Lighter: the last trade (the day open comes from renderWl)
  const sock = (src, subs, onData) => {
    const s = new WebSocket(SRC[src].wss)
    s.onopen = () => subs.forEach(x => s.send(JSON.stringify(x)))
    s.onmessage = e => onData(JSON.parse(e.data))
    s.onclose = () => { if (my === wlGen) setTimeout(() => my === wlGen && wlSync(), 3000) }
    wlSocks.push(s)
    return s
  }
  const hl = state.watch.filter(w => w.source === 'hl').map(w => w.symbol)
  if (hl.length) {
    const s = sock('hl', hl.map(coin => ({ method: 'subscribe', subscription: { type: 'candle', coin, interval: '1d' } })), d => {
      if (d.channel !== 'candle') return
      const x = wlData['hl:' + d.data.s] ??= {}; x.o = +d.data.o; x.c = +d.data.c; wlDirty = true
    })
    const ping = setInterval(() => s.readyState === 1 ? s.send('{"method":"ping"}') : s.readyState > 1 && clearInterval(ping), 30000)
  }
  const lt = state.watch.filter(w => w.source === 'lighter').map(w => w.symbol)
  if (lt.length) symbolsOf('lighter').then(list => {
    if (my !== wlGen) return
    const name = Object.fromEntries(list.map(s => [s.id, s.name]))
    sock('lighter', list.filter(s => lt.includes(s.name)).map(s => ({ type: 'subscribe', channel: 'trade/' + s.id })), d => {
      const t = d.trades?.at(-1), x = t && wlData['lighter:' + name[t.market_id]]
      if (x && x.o != null) { x.c = +t.price; wlDirty = true }
    })
  }).catch(() => {})
}
// The watchlist and the account take room on the right: the top bar may have to fold (fitBar)
function roomRight (cls, on) { if (document.body.classList.contains(cls) !== on) { document.body.classList.toggle(cls, on); narrow() } }
function renderWl () {
  roomRight('wl', !!state.wlOpen); $('#wlBtn').setAttribute('aria-pressed', !!state.wlOpen)
  const open = key(), x = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>'
  $('#wlList').innerHTML = WL_SRC.map(src => { const rows = state.watch.filter(w => w.source === src); return rows.length ? `<h3>${SRC[src].label}</h3>` + rows.map(w =>
    `<div class="wr" data-k="${wlKey(w)}"${wlKey(w) === open ? ' aria-current="true"' : ''}><button class="open" aria-label="Apri ${w.symbol}"><span class="nm">${w.symbol}</span><span class="p mono">—</span><span class="c mono"></span></button>` +
    `<button class="x" aria-label="Togli ${w.symbol} dalla watchlist">${x}</button></div>`).join('') : '' }).join('') ||
    '<p>Vuota. Premi + per aggiungere un simbolo.</p>'
  for (const w of state.watch) {  // asked once per symbol: price decimals as on the chart, and today's candle (quiet symbols push rarely)
    const d = wlData[wlKey(w)] ??= {}
    if ('digits' in d) continue
    d.digits = 2; digitsOf(w.source, w.symbol).then(n => { d.digits = n; wlDirty = true }).catch(() => {})
    fetchBars(w.source, w.symbol, '1d', null, 1).then(([b]) => { if (b && d.c == null) { d.o = b.open; d.c = b.close; wlDirty = true } }).catch(() => {})
  }
  wlDirty = true; wlPaint()
}
function wlPaint () {
  const live = wlSocks.length > 0 && wlSocks.every(s => s.readyState === 1)
  $('#wlLive').classList.toggle('off', !live); $('#wlLiveText').textContent = live ? 'In diretta' : state.watch.length ? 'Collegamento…' : 'Ferma'
  if (!wlDirty) return
  wlDirty = false
  for (const r of $('#wlList').querySelectorAll('.wr')) {
    const d = wlData[r.dataset.k]; if (d?.c == null) continue
    const ch = (d.c - d.o) / d.o * 100, c = r.querySelector('.c')
    r.querySelector('.p').textContent = d.c.toLocaleString('en-US', { minimumFractionDigits: d.digits, maximumFractionDigits: d.digits })
    c.textContent = (ch > 0 ? '+' : ch < 0 ? '−' : '') + Math.abs(ch).toFixed(2) + '%'  // sign and colour, never colour alone
    c.dataset.dir = ch > 0 ? 'up' : ch < 0 ? 'down' : ''
  }
}
setInterval(() => state.wlOpen && wlPaint(), 1000)
// The place on the right holds one panel at a time: the watchlist or the account
function setPanel (wl, ac) { state.wlOpen = wl; state.acOpen = ac; renderWl(); wlSync(); acSync(); setTimeout(() => chart.resize()); save() }
function setWl (on) { setPanel(on, false) }
function setWatch (list) { state.watch = list; renderWl(); wlSync(); save() }
$('#wlBtn').onclick = () => setWl(!state.wlOpen)

// --- MT5 account, read only: numbers and open positions, asked once a second through app.py while the panel is open.
// The chart of a position's symbol gets its entry, stop loss and take profit lines (indicator POS, indicators.js)
// ponytail: lines on the first chart only, and only with the panel open; the second chart has none
let acTimer = null, acBusy = false, acData = null, acError = '', acRows = '', acLines = '[]', slDrag = null  // slDrag: { ticket, kind, value } of a stop being moved
const money = (v, cur) => v == null ? '' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + cur  // sign and colour, never colour alone
const dirOf = v => v > 0 ? 'up' : v < 0 ? 'down' : ''
const lots = v => String(+v.toFixed(8))  // as MT5 has them: 0.005 stays 0.005
const acPrice = (v, n) => v.toLocaleString('en-US', { minimumFractionDigits: n, maximumFractionDigits: n })  // prices as on the chart and the watchlist
function acSync () {
  const on = !!state.acOpen && hasMt5
  clearInterval(acTimer); acData = null; acError = ''
  chart.removeIndicator({ name: 'POS' })
  if (on) {
    chart.createIndicator({ name: 'POS', paneId: 'candle_pane' }, true)
    const ask = async () => {
      if (acBusy) return  // a slow answer: skip a turn
      acBusy = true
      try { acData = await get('/api/account' + (state.last.source === 'mt5' ? '?symbol=' + encodeURIComponent(state.last.symbol) : '')); acError = '' } catch (e) { acData = null; acError = e.message === 'Failed to fetch' ? "Nessuna risposta dall'app." : e.message } finally { acBusy = false }
      if (state.acOpen) renderAc()
    }
    acTimer = setInterval(ask, 1000); ask()
  }
  renderAc()
}
function renderAc () {
  const on = !!state.acOpen && hasMt5, d = acData, cur = d?.currency
  roomRight('ac', on); $('#acBtn').setAttribute('aria-pressed', on)
  // never old numbers: without a fresh answer the panel shows dashes and why
  $('#acLive').classList.toggle('off', !d); $('#acLiveText').textContent = d ? 'In diretta' : acError ? 'Fermo' : 'Collegamento…'
  $('#acTag').textContent = d ? `${{ demo: 'Demo', contest: 'Gara', real: 'Reale' }[d.mode]} · ${cur}` : '—'
  $('#acNums').innerHTML = [['Saldo', 'balance'], ['Patrimonio', 'equity'], ['Margine libero', 'free'], ['Profitto aperto', 'profit']].map(([name, k]) => {
    const v = d?.[k], signed = k === 'profit'
    return `<dt>${name}</dt><dd${signed && d ? ` data-dir="${dirOf(v)}"` : ''}>${d ? signed ? money(v, cur) : acPrice(v, 2) + ' ' + cur : '—'}</dd>`
  }).join('')
  const pos = d?.positions || []
  // the rows are rebuilt only when a position opens, closes or changes: a row keeps the focus while its profit moves
  const rows = !d ? `<p>${acError || 'Leggo il conto…'}</p>` : `<h3>Posizioni · ${pos.length}</h3>` + (pos.map(p =>
    `<div class="wr pr"${state.last.source === 'mt5' && p.symbol === state.last.symbol ? ' aria-current="true"' : ''}><button class="open" data-symbol="${p.symbol}" aria-label="Apri ${p.symbol}"><span class="nm">${p.symbol}</span><span class="c mono"></span>` +
    `<span class="sub mono">${p.buy ? 'Compra' : 'Vendi'} ${lots(p.volume)} a ${acPrice(p.open, p.digits)}</span>` +
    `<span class="sub mono">${p.sl ? 'SL ' + acPrice(p.sl, p.digits) : 'senza SL'} · ${p.tp ? 'TP ' + acPrice(p.tp, p.digits) : 'senza TP'}</span></button>` +
    `<button class="x" data-close="${p.ticket}" aria-label="Chiudi la posizione ${p.symbol}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`).join('') || '<p>Nessuna posizione aperta.</p>')
  if (rows !== acRows) $('#acList').innerHTML = acRows = rows
  $('#acList').querySelectorAll('.pr .c').forEach((c, i) => { c.textContent = money(pos[i].profit, cur); c.dataset.dir = dirOf(pos[i].profit) })
  // a stop being dragged (slDrag) shows where it would go; its money is known only after MT5's check
  const stop = (p, kind, color) => {
    const drag = slDrag?.ticket === p.ticket && slDrag.kind === kind, value = drag ? slDrag.value : p[kind]
    return value ? [{ t: 0, value, ticket: p.ticket, kind, label: `${kind.toUpperCase()} ${drag ? 'nuovo' : money(p['at_' + kind], cur)}`, color, dash: drag ? [3, 3] : [] }] : []
  }
  const lines = replay || state.last.source !== 'mt5' ? [] : pos.filter(p => p.symbol === state.last.symbol).flatMap(p => [
    { t: 0, value: p.open, label: `${p.buy ? 'COMPRA' : 'VENDI'} ${lots(p.volume)} · ${money(p.profit, cur)}`, color: 'accent', dash: [6, 4] },
    ...stop(p, 'sl', 'down'), ...stop(p, 'tp', 'up')])
  const json = JSON.stringify(lines)
  if (json !== acLines) { acLines = json; EXTRA.pos = lines; chart.overrideIndicator({ name: 'POS', extendData: Date.now() }) }  // a changed value makes the chart repaint
  renderOrd()
}
$('#acBtn').onclick = () => setPanel(false, !state.acOpen)

// --- Orders, demo account only (app.py refuses the others too). Every order and every close goes through a
// confirmation with the numbers MT5 checked (order_check, nothing sent); the buttons stay off until it is all over
let ordBusy = '', ordNote = '', ordBad = false, ordSym = ''
function renderOrd () {
  const d = acData, q = d?.quote?.symbol === state.last.symbol ? d.quote : null  // just after a change of symbol: the old one's
  $('#ord').hidden = !d
  if (!d) return
  if ((q?.symbol || '') !== ordSym) {  // another symbol: its smallest size, no stops
    ordSym = q?.symbol || ''; ordNote = ''
    if (q) { $('#ordVol').value = q.vmin; $('#ordSl').value = $('#ordTp').value = '' }
  }
  $('#ordTitle').textContent = q ? `Nuovo ordine · ${q.symbol} a mercato` : 'Nuovo ordine'
  $('#ordBid').textContent = q ? acPrice(q.bid, q.digits) : '—'; $('#ordAsk').textContent = q ? acPrice(q.ask, q.digits) : '—'
  const why = d.mode !== 'demo' ? 'Ordini spenti: il conto non è demo.' : replay ? 'Ordini spenti durante il replay.' : state.last.source !== 'mt5' ? 'Apri un simbolo MT5 per fare un ordine.'
    : !q ? `Prezzo di ${state.last.symbol} non disponibile.` : !q.tradable ? `${q.symbol} non si può scambiare in questo momento.` : ''
  $('#ord').querySelectorAll('.sides button').forEach(b => { b.disabled = !!(why || ordBusy) })
  $('#ord').querySelectorAll('input').forEach(i => { i.disabled = !!(d.mode !== 'demo' || !q || ordBusy) })
  $('#ordMsg').textContent = ordBusy || why || ordNote; $('#ordMsg').dataset.dir = !ordBusy && !why && ordBad ? 'down' : ''
}
function ordConfirm (title, text, rows, go, cls) {
  const dlg = $('#ordDlg')
  $('#odTitle').textContent = title; $('#odText').textContent = text
  $('#odNums').innerHTML = rows.map(([k, v, dir]) => `<dt>${k}</dt><dd${dir ? ` data-dir="${dir}"` : ''}>${v}</dd>`).join('')
  $('#odGo').textContent = go; $('#odGo').className = cls
  dlg.returnValue = ''; dlg.showModal(); dlg.querySelector('[value="no"]').focus()  // Enter on the dialog = Annulla
  return new Promise(ok => dlg.addEventListener('close', () => ok(dlg.returnValue === 'yes'), { once: true }))
}
async function ordRun (body, pos) {  // pos: the position to close
  if (ordBusy) return
  ordBusy = 'Controllo con MT5…'; ordNote = ''; renderOrd()
  try {
    const pv = await get('/api/order', body), cur = pv.currency, n = pv.digits, vol = lots(pv.volume)
    const now = () => [`Prezzo ora (${pv.buy ? 'ask' : 'bid'})`, acPrice(pv.price, n)]
    ordBusy = 'In attesa della tua conferma…'; renderOrd()
    const name = { sl: 'lo stop loss', tp: 'il take profit' }, kind = body.sltp && (body.sl !== pos.sl ? 'sl' : 'tp')
    const ok = kind
      ? await ordConfirm(`Spostare ${name[kind]} di ${pos.buy ? 'Compra' : 'Vendi'} ${vol} ${pv.symbol}?`,
        `Sul conto DEMO (${cur}). Vale da subito: MT5 chiude la posizione quando il prezzo lo tocca.`,
        [[kind.toUpperCase() + ' ora', pv['old_' + kind] ? acPrice(pv['old_' + kind], n) : 'nessuno'], [kind.toUpperCase() + ' nuovo', acPrice(pv[kind], n)],
          [`${kind === 'sl' ? 'Perdita se tocca lo SL' : 'Guadagno se tocca il TP'} (circa)`, money(pv['at_' + kind], cur), dirOf(pv['at_' + kind])]],
        `Sposta ${kind.toUpperCase()}`, '')
      : pos
      ? await ordConfirm(`Chiudere ${pos.buy ? 'Compra' : 'Vendi'} ${vol} ${pv.symbol}?`,
        `A mercato sul conto DEMO (${cur}). Il risultato finale può essere un po' diverso.`,
        [now(), ['Profitto ora', money(pos.profit, cur), dirOf(pos.profit)]], 'Chiudi', '')
      : await ordConfirm(`${pv.buy ? 'Comprare' : 'Vendere'} ${vol} lotti di ${pv.symbol}?`,
        `Ordine a mercato sul conto DEMO (${cur}). Il prezzo finale può essere un po' diverso.`,
        [now(), ['Stop loss', pv.sl ? acPrice(pv.sl, n) : 'nessuno'],
          ...(pv.sl ? [['Perdita se tocca lo SL (circa)', money(pv.at_sl, cur), dirOf(pv.at_sl)]] : []),
          ['Take profit', pv.tp ? acPrice(pv.tp, n) : 'nessuno'],
          ...(pv.tp ? [['Guadagno se tocca il TP (circa)', money(pv.at_tp, cur), dirOf(pv.at_tp)]] : []),
          ['Margine richiesto', acPrice(pv.margin, 2) + ' ' + cur]],
        `${pv.buy ? 'Compra' : 'Vendi'} ${vol}`, pv.buy ? 'buy' : 'sell')
    if (!ok) return
    ordBusy = 'Invio…'; renderOrd()
    // the confirmed numbers, not the fields again: they may have changed meanwhile
    const r = await get('/api/order', kind ? { sltp: pos.ticket, sl: pv.sl, tp: pv.tp, send: true } : pos ? { close: pos.ticket, send: true } : { ...body, volume: pv.volume, sl: pv.sl, tp: pv.tp, send: true })
    if (kind) { const live = acData?.positions.find(q => q.ticket === pos.ticket); if (live) live[kind] = r[kind]; ordNote = `${kind.toUpperCase()} di ${r.symbol} a ${acPrice(r[kind], r.digits)}.` }  // the line stays put until the next answer
    else ordNote = `${pos ? 'Chiusa' : r.buy ? 'Comprato' : 'Venduto'} ${lots(r.volume)} ${r.symbol}${r.price ? ' a ' + acPrice(r.price, r.digits) : ''}.`
    ordBad = false
  } catch (e) {
    ordNote = e.message === 'Failed to fetch' ? "Nessuna risposta dall'app: controlla in MT5 se l'ordine è partito." : e.message; ordBad = true
  } finally { ordBusy = ''; slDrag = null; renderAc() }
}

// Stop loss and take profit lines dragged on the chart (first chart, panel open): on release the same confirmation
// with MT5's numbers. Mouse only, like the library: catching mousedown first keeps the chart from scrolling
// ponytail: only stops that exist; a position without SL or TP gets them in MT5, or closed and opened again
const chartEl = $('#chart')
function stopAt (e) {
  const d = acData, b = chart.getSize('candle_pane', 'main'), r = chartEl.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top
  if (tool !== 'cursor' || ordBusy || replay || d?.mode !== 'demo' || !b || x < b.left || x > b.left + b.width || y < b.top || y > b.top + b.height) return null
  const l = EXTRA.pos.find(l => l.kind && Math.abs(chart.convertToPixel({ value: l.value }, { paneId: 'candle_pane', absolute: true }).y - y) <= 5)
  return l && { l, p: d.positions.find(p => p.ticket === l.ticket), y: e => chart.convertFromPixel({ y: e.clientY - r.top }, { paneId: 'candle_pane', absolute: true }).value }
}
chartEl.addEventListener('mousemove', e => { if (!slDrag) document.body.classList.toggle('slHover', !!stopAt(e)) }, true)
chartEl.addEventListener('mousedown', e => {
  const s = e.button === 0 && stopAt(e); if (!s?.p) return
  e.stopPropagation(); e.preventDefault()
  slDrag = { ticket: s.p.ticket, kind: s.l.kind, value: s.l.value }
  const move = e => { slDrag.value = +s.y(e).toFixed(s.p.digits); renderAc() }
  addEventListener('mousemove', move)
  addEventListener('mouseup', () => {
    removeEventListener('mousemove', move); document.body.classList.remove('slHover')
    const p = s.p, v = slDrag.value
    if (v === p[slDrag.kind] || v <= 0) { slDrag = null; return renderAc() }
    ordRun({ sltp: p.ticket, sl: p.sl, tp: p.tp, [slDrag.kind]: v }, p)
  }, { once: true })
}, true)
// --- Price scale: inside the chart, shown on demand. The numbers appear with the mouse on the right edge (always on
// touch screens) and the labels of levels and FVG step left to make room (OV.pad, read by label() in indicators.js).
// The library does not stretch an inside scale on drag, so we do, the way its _zoomYAxis does: drag up or down or
// turn the wheel to stretch, double click to fit again. yAx and relayout use internals of the vendored 10.1.1: check them on an update.
// With the pointer tool the strip belongs to the scale: a drawing under it is picked from its part further left.
// ponytail: main pane only; the panes of RSI and the like keep the automatic scale
const SCALE_W = 66, touch = matchMedia('(hover: none)').matches
const yAx = () => chart.getDrawPaneById?.('candle_pane')?.getYAxisComponentById?.()
const relayout = () => chart.layout?.({ measureWidth: true, update: true, buildYAxisTick: true })
let scaleOn = null, scaleDrag = false
function showScale (on) {
  if (on === scaleOn) return
  scaleOn = on; OV.pad = on ? SCALE_W : 0
  chart.setStyles({ yAxis: { tickText: { show: on } } })
}
function onScale (e) {  // 0 away from the scale, 1 on it, 2 on the part that stretches (the main pane)
  const b = chart.getSize('candle_pane', 'main'), r = chartEl.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top
  if (x <= r.width - SCALE_W || x > r.width || y < 0 || y > r.height) return 0
  return b && y >= b.top && y <= b.top + b.height && e.target.closest?.('#chart') ? 2 : 1
}
showScale(touch)
addEventListener('mousemove', e => {
  if (scaleDrag) return
  const on = onScale(e); showScale(touch || on > 0)
  document.body.classList.toggle('onScale', on === 2 && tool === 'cursor' && !!yAx())
})
document.documentElement.addEventListener('mouseleave', () => { if (!scaleDrag) showScale(touch) })
chartEl.addEventListener('mousedown', e => {
  const ax = yAx()
  if (e.button !== 0 || tool !== 'cursor' || !ax || onScale(e) !== 2 || stopAt(e)) return
  e.stopPropagation(); e.preventDefault()
  if (locked()) return
  const r = { ...ax.getRange() }
  scaleDrag = true
  let k = 1, yLast = e.clientY  // Shift: ten times finer
  const move = e => { k *= Math.exp((e.clientY - yLast) / (e.shiftKey ? 1500 : 150)); yLast = e.clientY; stretch(ax, r, k) }
  addEventListener('mousemove', move)
  addEventListener('mouseup', () => { removeEventListener('mousemove', move); scaleDrag = false }, { once: true })
}, true)
// Wheel on the scale stretches it too (down = more prices in view); elsewhere the wheel zooms the time as before
chartEl.addEventListener('wheel', e => {
  const ax = yAx(); if (!ax || onScale(e) !== 2) return
  e.stopPropagation(); e.preventDefault()
  if (locked()) return
  stretch(ax, { ...ax.getRange() }, Math.exp(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 100) / (e.ctrlKey ? 4000 : 400)))  // Ctrl: finer
}, { capture: true, passive: false })
function stretch (ax, r, k) {  // the range r times k, around its middle
  const range = r.range * k, d = (range - r.range) / 2, from = r.from - d, to = r.to + d
  const realFrom = ax.valueToRealValue(from, { range: r }), realTo = ax.valueToRealValue(to, { range: r })
  const displayFrom = ax.realValueToDisplayValue(realFrom, { range: r }), displayTo = ax.realValueToDisplayValue(realTo, { range: r })
  ax.setRange({ from, to, range, realFrom, realTo, realRange: realTo - realFrom, displayFrom, displayTo, displayRange: displayTo - displayFrom })
  relayout()
}
chartEl.addEventListener('dblclick', e => {
  const ax = yAx(); if (tool !== 'cursor' || !ax || onScale(e) !== 2) return
  e.stopPropagation(); if (!locked()) { ax.setAutoCalcTickFlag(true); relayout() }
}, true)
// --- Smooth motion with the mouse (the library glides on touch only): after a drag the chart glides on and slows
// down, and the wheel zooms over a few frames. The glide follows how far the chart really moved, not the mouse, so
// dragging a drawing, SL/TP or the scale never starts one. A click, the wheel or another symbol stops it.
// scrollPos reads an internal of the vendored 10.1.1: check it on an update.
const FRICTION = 0.95  // speed kept every 1/60 s: higher glides further
const scrollPos = () => chart.getChartStore().getLastBarRightSideDiffBarCount() * chart.getBarSpace().bar
let glide = 0, trail = null
const stopGlide = () => { cancelAnimationFrame(glide); glide = 0 }
chartEl.addEventListener('mousedown', e => { stopGlide(); trail = e.button === 0 ? [[performance.now(), scrollPos()]] : null }, true)
addEventListener('mousemove', e => { if (trail && e.buttons & 1) { trail.push([performance.now(), scrollPos()]); if (trail.length > 30) trail.shift() } })
addEventListener('mouseup', () => {
  const now = performance.now(), t = (trail || []).filter(s => now - s[0] < 100); trail = null
  if (t.length < 2 || now - t.at(-1)[0] > 50) return  // held still before letting go: no glide
  let v = (t.at(-1)[1] - t[0][1]) / Math.max(1, t.at(-1)[0] - t[0][0]), last = now  // px per ms
  if (Math.abs(v) < 0.3) return
  const k = key()
  const step = ts => {
    const dt = Math.min(Math.max(ts - last, 0), 50), p = scrollPos(); last = ts
    v *= FRICTION ** (dt / 16.7)
    if (Math.abs(v) < 0.02 || key() !== k) return (glide = 0)
    chart.scrollByDistance(-v * dt)
    glide = scrollPos() === p && dt > 0 ? 0 : requestAnimationFrame(step)  // stops at the end of the data
  }
  glide = requestAnimationFrame(step)
})
// Wheel: the same zoom as the library (a tenth of the bar width per notch), spread over about 150 ms
let zoomLeft = 0, zoomAt = null, zoomRaf = 0
chartEl.addEventListener('wheel', e => {
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || onScale(e) || !e.target.closest('#chart')) return
  e.stopPropagation(); e.preventDefault(); stopGlide()
  let d = -e.deltaY / 100
  if (e.deltaMode === 1) d *= 32; else if (e.deltaMode === 2) d *= 120
  if (e.ctrlKey) d /= 10  // Ctrl: a tenth of the step, to match the bars to another chart
  const r = chartEl.getBoundingClientRect()
  zoomLeft += Math.sign(d) * Math.min(1, Math.abs(d)); zoomAt = { x: e.clientX - r.left, y: e.clientY - r.top }
  if (zoomRaf) return
  const step = () => {
    const part = Math.abs(zoomLeft) < 0.02 ? zoomLeft : zoomLeft * 0.3
    zoomLeft -= part; chart.getChartStore().zoom(part, zoomAt, 'main')
    zoomRaf = zoomLeft ? requestAnimationFrame(step) : 0
  }
  zoomRaf = requestAnimationFrame(step)
}, { capture: true, passive: false })

// Time axis: dragging it stretches the bars by how far the mouse moves (the library goes by where the mouse is on the
// screen, so it jumps near the left edge). Shift: ten times finer. Anchored where the drag starts, as the library does.
const onTimeAxis = e => { const b = chart.getSize('x_axis_pane', 'main'), y = e.clientY - chartEl.getBoundingClientRect().top; return !!b && y >= b.top && y <= b.top + b.height }
chartEl.addEventListener('mousedown', e => {
  if (e.button !== 0 || !onTimeAxis(e)) return
  e.stopPropagation(); e.preventDefault(); trail = null  // no glide after it
  if (locked()) return
  const r = chartEl.getBoundingClientRect(), at = { x: e.clientX - r.left, y: e.clientY - r.top }
  let x0 = e.clientX
  const move = e => { const k = Math.exp((x0 - e.clientX) / (e.shiftKey ? 6000 : 600)); x0 = e.clientX; chart.getChartStore().zoom(10 * (k - 1), at, 'xAxis') }
  addEventListener('mousemove', move)
  addEventListener('mouseup', () => removeEventListener('mousemove', move), { once: true })
}, true)

$('#ord').onsubmit = e => e.preventDefault()
$('#ord .sides').onclick = e => {
  const b = e.target.closest('button'), q = acData?.quote; if (!b || b.disabled || q?.symbol !== state.last.symbol) return
  // empty = none; anything else must be a number: a typo never turns into "no stop loss"
  const [volume, sl, tp] = ['#ordVol', '#ordSl', '#ordTp'].map(id => { const t = $(id).value.trim().replace(',', '.'); return t === '' ? 0 : /^\d*\.?\d+$/.test(t) ? +t : NaN })
  const bad = ['Lotti', 'Stop loss', 'Take profit'][[volume, sl, tp].findIndex(Number.isNaN)]
  if (bad) { ordNote = `${bad}: scrivi un numero, per esempio 0.01.`; ordBad = true; return renderOrd() }
  ordRun({ symbol: q.symbol, buy: b.dataset.buy === '1', volume, sl, tp })
}
$('#acList').onclick = e => {
  const x = e.target.closest('[data-close]')
  if (x) { const p = acData?.positions.find(p => p.ticket === +x.dataset.close); if (p) ordRun({ close: p.ticket }, p); return }
  const b = e.target.closest('[data-symbol]'); if (!b) return
  if (key() !== 'mt5:' + b.dataset.symbol) { Object.assign(state.last, { source: 'mt5', symbol: b.dataset.symbol }); load() }
}

// --- Second chart, right of this one (see SIDE). Kept per sheet
// Narrow layout (menu at the bottom, sheets on top) when the chart is too narrow for the top bar and the menu side by side
function narrow () {
  const b = document.body.classList, was = b.contains('narrow')
  let on = innerWidth <= (SIDE ? 900 : 720) || !!state.split
  if (!on) {  // or the menu would cover the top bar (timeframes included): measured with the wide layout
    b.remove('narrow'); if (!state.barMin) $('#bar').classList.remove('tight1', 'tight2')
    on = $('#bar').getBoundingClientRect().right + 8 > $('#menu').getBoundingClientRect().left
  }
  b.toggle('narrow', on); if (on !== was) theme()  // theme: legends move
  fitBar()
}
// The top bar never scrolls: when it does not fit, it drops the source tag, then shows the timeframes in the menu only
function fitBar () {
  const bar = $('#bar'); bar.classList.remove('tight1', 'tight2')
  if (state.barMin) return bar.classList.add('tight1', 'tight2')  // folded by its arrow: timeframes in the menu
  const over = () => $('#tfWrap').getBoundingClientRect().right > bar.getBoundingClientRect().right + 1  // not scrollWidth: the hidden menu counts there
  for (const c of ['tight1', 'tight2']) { if (!over()) break; bar.classList.add(c) }
}
// The arrows of the top bar and of the menu fold them (Francesco 13/12/2026: more room); kept in state.barMin, menuMin
function renderFolds () {
  $('#menu').classList.toggle('min', !!state.menuMin)
  for (const [b, min, open, close] of [['#barFold', state.barMin, 'Mostra i timeframe', 'Riduci la barra: timeframe nel menu'], ['#menuFold', state.menuMin, 'Mostra il menu', 'Riduci il menu']]) {
    const el = $(b); el.setAttribute('aria-expanded', !min); el.ariaLabel = el.dataset.tip = min ? open : close
  }
  narrow()
}
$('#barFold').onclick = () => { state.barMin = !state.barMin; renderFolds(); save() }
$('#menuFold').onclick = () => { state.menuMin = !state.menuMin; closePops(); renderFolds(); save() }
function renderSplit () {
  document.body.classList.toggle('split', !!state.split); narrow(); $('#splitBtn').setAttribute('aria-pressed', !!state.split)
  const f = $('#side')
  if (!state.split) f?.remove()
  else if (!f) document.body.append(Object.assign(document.createElement('iframe'), { id: 'side', title: 'Secondo grafico', src: location.pathname + '?side' }))
  setTimeout(() => chart.resize())
}
function setSplit (on) { state.split = on; renderSplit(); save() }
$('#splitBtn').onclick = () => setSplit(!state.split)
function follow () {  // in the frame: the first chart changed symbol
  const { source, symbol } = parent.state.last
  if (source !== state.last.source || symbol !== state.last.symbol) { Object.assign(state.last, { source, symbol }); load() }
}
$('#wlAdd').onclick = () => openPalette('watch')
$('#wlList').onclick = e => {
  const r = e.target.closest('.wr'); if (!r) return
  const i = state.watch.findIndex(w => wlKey(w) === r.dataset.k), w = state.watch[i]
  if (e.target.closest('.x')) {
    setWatch(state.watch.filter(x => x !== w))
    return say(`${w.symbol} tolto dalla watchlist`, null, ['Riapri', () => setWatch([...state.watch.slice(0, i), w, ...state.watch.slice(i)])])
  }
  if (r.dataset.k !== key()) { Object.assign(state.last, w); load() }
}

// "Last candle" button: only while the last candle is off screen (to is exclusive)
const atEnd = () => { $('#toEnd').hidden = chart.getVisibleRange().to >= chart.getDataList().length }
chart.subscribeAction('onVisibleRangeChange', atEnd)
$('#toEnd').onclick = () => chart.scrollToRealTime()

// --- Symbol search -------------------------------------------------------------------
const palette = $('#palette')
let pSrc = 'all', pIdx = 0, pRows = []
// Where word w starts in a name ("xyz:" of Hyperliquid's other exchanges left out), -1 if absent.
// An Italian word (ALIAS) only matches at the start of a name or after a sign: "oro" finds XAU, not TRXAUD
const hitAt = (name, w, whole) => {
  const n = name.toUpperCase().replace(/^\w+:/, '')
  if (!whole) return n.indexOf(w)
  const m = new RegExp('(^|[^A-Z])' + w).exec(n); return m ? m.index + m[1].length : -1
}
async function renderPalette () {
  const my = pSrc, every = pSrc === 'all', cur = pTarget.state.last.source
  const srcs = Object.keys(SRC).filter(k => k !== 'mt5' || hasMt5)
  $('#srcTabs').innerHTML = (pMode === 'cmp' ? [pSrc] : ['all', ...srcs])
    .map(k => `<button data-src="${k}" aria-pressed="${k === pSrc}">${k === 'all' ? 'Tutte' : SRC[k].label}</button>`).join('')
  const from = every ? srcs.sort((a, b) => (b === cur) - (a === cur)) : [pSrc]  // the chart's source first
  if (!$('#results').innerHTML) $('#results').innerHTML = '<p>Carico gli elenchi…</p>'
  const got = await Promise.allSettled(from.map(symbolsOf))
  if (my !== pSrc) return
  if (got.every(r => r.status === 'rejected')) {
    $('#results').innerHTML = `<p>${pSrc === 'mt5' ? got[0].reason.message : 'Elenco non disponibile. Controlla la connessione e riprova.'}</p>`
    return
  }
  const all = got.flatMap((r, i) => r.status === 'fulfilled' ? r.value.map(s => ({ ...s, src: from[i] })) : [])
  const typed = $('#q').value.trim().toUpperCase(), alias = ALIAS[typed], qs = alias || [typed], q = qs[0]
  if (typed) {
    const at = s => Math.min(...qs.map(w => hitAt(s.name, w, !!alias)).filter(i => i >= 0))  // Infinity: no match
    pRows = all.filter(s => at(s) < Infinity).sort((a, b) => at(a) - at(b) || a.name.length - b.name.length)
  } else {
    const fav = from.flatMap(k => SRC[k].fav.map(n => all.find(s => s.src === k && s.name === n)).filter(Boolean))
    pRows = [...fav, ...all.filter(s => !fav.includes(s))]
  }
  pRows = pRows.slice(0, 60)  // ponytail: first 60 matches, typing narrows the rest
  const tf = tfTyped($('#q').value.trim())  // "15", "1h", "4H", "1D": a timeframe row on top, Enter picks it
  if (tf && pMode === 'open' && (every || pSrc === state.last.source)) pRows.unshift({ tf, name: 'Timeframe ' + tfLabel(tf), tag: tf === state.last.tf ? 'aperto' : 'timeframe' })
  pIdx = Math.min(pIdx, Math.max(pRows.length - 1, 0))
  const sub = s => pMode === 'watch' && state.watch.some(w => w.source === s.src && w.symbol === s.name) ? 'in lista'
    : pTarget.state.last.source === s.src && pTarget.state.last.symbol === s.name ? 'aperto' : s.tag || ''
  $('#results').innerHTML = pRows.length
    ? pRows.map((s, i) => `<button class="item${i === pIdx ? ' active' : ''}" role="option" aria-selected="${i === pIdx}" data-n="${i}">${s.name}<span class="sub">${
      [every && s.src && SRC[s.src].label, sub(s)].filter(Boolean).join(' · ')}</span></button>`).join('')
    : `<p>${q ? `Nessun simbolo con "${typed.replace(/[<&]/g, c => c === "<" ? "&lt;" : "&amp;")}" ${every ? 'in nessuna fonte.' : `su ${SRC[pSrc].label}. Prova un'altra fonte.`}` : 'Nessun simbolo. Su MT5 compaiono quelli già nel Market Watch.'}</p>`
  $('#results .active')?.scrollIntoView({ block: 'nearest' })
}
// mode: open the picked symbol, add it to the watchlist (watch) or compare it on target's chart (cmp, same source only)
let pMode = 'open', pTarget = window
function openPalette (mode = 'open', target = window) {
  pMode = mode; pTarget = target; closePops(); target.closePops?.(); pIdx = 0; $('#q').value = ''; pRows = []; $('#results').innerHTML = ''
  pSrc = mode === 'cmp' ? target.state.last.source : 'all'  // compare: same source only
  $('#q').placeholder = { open: 'Cerca: BTC, oro, NVDA o un timeframe: 15m, 4h', watch: 'Aggiungi alla watchlist: BTC, oro, NVDA', cmp: 'Sovrapponi: argento, ETH, NVDA' }[mode]
  $('#pVerb').textContent = { open: 'apri', watch: 'aggiungi', cmp: 'sovrapponi' }[mode]
  palette.showModal(); renderPalette()
}
// Typed timeframe -> key of this source's list. Only digits = minutes; capital M = month, as on most platforms
function tfTyped (t) {
  const m = /^(\d+)([smhdwM]?)$/i.exec(t); if (!m) return null
  const u = m[2] === 'M' ? 'M' : (m[2] || 'm').toLowerCase(), k = m[1] + u
  return SRC[state.last.source].tfs.includes(k) ? k : null
}
function pick (i) {
  const s = pRows[i]; if (!s) return
  if (s.tf) { state.last.tf = s.tf; palette.close(); return load() }
  if (pMode === 'cmp') {
    if (s.name === pTarget.state.last.symbol) return say(`${s.name} è il simbolo del grafico.`)
    palette.close(); return pTarget.setCmp(s.name)
  }
  if (pMode === 'watch') {
    const w = { source: s.src, symbol: s.name }
    if (state.watch.some(x => wlKey(x) === wlKey(w))) return say(`${s.name} è già nella watchlist.`)
    palette.close(); setWatch([...state.watch, w]); return say(`${s.name} aggiunto alla watchlist`)
  }
  state.last.source = s.src; state.last.symbol = s.name
  palette.close(); load()
}
$('#symbolBtn').onclick = () => app.openPalette()
$('#q').oninput = () => { pIdx = 0; renderPalette() }
$('#srcTabs').onclick = e => { const b = e.target.closest('button'); if (b) { pSrc = b.dataset.src; pIdx = 0; pRows = []; $('#results').innerHTML = ''; renderPalette(); $('#q').focus() } }
$('#results').onclick = e => { const b = e.target.closest('[data-n]'); if (b) pick(+b.dataset.n) }
palette.onclick = e => { if (e.target === palette) palette.close() }  // click on the backdrop
palette.onkeydown = e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    pIdx = (pIdx + (e.key === 'ArrowDown' ? 1 : pRows.length - 1)) % (pRows.length || 1)
    renderPalette(); e.preventDefault()
  }
  if (e.key === 'Enter') { pick(pIdx); e.preventDefault() }
}

// Ctrl held flips the magnet while drawing or moving a point (any other key with it, like Ctrl Z, ends the flip)
document.addEventListener('keydown', e => flipMagnet(e.key === 'Control' && !e.target.closest?.('input')))
document.addEventListener('keyup', e => { if (e.key === 'Control') flipMagnet(false) })
addEventListener('blur', () => flipMagnet(false))
document.addEventListener('keydown', e => {
  if (palette.open || $('#replayDlg').open || $('#ordDlg').open || $('#tvDlg').open || $('#keysDlg').open) return
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { app.openPalette(); return e.preventDefault() }
  if (e.target.closest?.('input')) return  // "/" and the letters below are typed in a field (lots, SL/TP, settings)
  if (e.key === '/') { app.openPalette(); return e.preventDefault() }
  if (e.altKey && /^[1-9]$/.test(e.key) && app.state.tabs[e.key - 1]) { app.openTab(app.state.tabs[e.key - 1].id); return e.preventDefault() }
  if (e.ctrlKey || e.metaKey) {
    const k = e.key.toLowerCase()
    const act = k === 'z' ? (e.shiftKey ? redo : undo) : k === 'y' ? redo : k === 'c' && selected ? copyDrawing : k === 'v' && clip ? pasteDrawing : null
    if (act) { act(); return e.preventDefault() }
  }
  if (e.altKey && !e.ctrlKey && e.code === 'KeyA') { alertHere(); return e.preventDefault() }
  if (e.altKey && !e.ctrlKey && e.code === 'KeyR') { chart.scrollToRealTime(); return e.preventDefault() }
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === '?') return openKeys()
  if (e.key.startsWith('Arrow') && nudge(e.key, e.shiftKey)) return e.preventDefault()
  const fav = /^\d$/.test(e.key) && state.favs[(+e.key + 9) % 10]  // 1 = first, 0 = tenth
  if (fav) setTool(fav)
  if (e.key.toLowerCase() === 't') { selected ? editNote() : setTool(TEXT_TOOL); return e.preventDefault() }  // preventDefault: the letter must not land in the text field
  if (e.key.toLowerCase() === 'm') nextMagnet()
  if (e.key.toLowerCase() === 'd') toggleFly()
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected) chart.removeOverlay({ id: selected })
  if (e.key === 'Escape') {
    const from = pops.find(([, p]) => $(p).classList.contains('open'))?.[0]  // the menu's button gets the focus back
    closePops(); setTool('cursor'); setClean(false); if (from) $(from).focus()
  }
  if (e.key.toLowerCase() === 'h') setClean(!document.body.classList.contains('clean'))
  if (e.key.toLowerCase() === 'f') app.fullscreen()
  if (e.key.toLowerCase() === 'p') photo()
  if (e.key.toLowerCase() === 'w') app.setWl(!app.state.wlOpen)
  if (e.key.toLowerCase() === 's') app.setSplit(!app.state.split)
  if (e.key.toLowerCase() === 'o') toggleCmp()
  if (e.key.toLowerCase() === 'l') lockChart(!locked())
})

