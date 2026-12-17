// --- Replay -------------------------------------------------------------------------
// The chart gets the bars closed by `end` (getBars); the next ones wait in a queue and go through the live feed's
// callback, one per step. `end` moves on with each step, so another timeframe or symbol opens at the same moment.
// Only this chart; alerts, FVG, levels, volume profile and the compared symbol are off. Not saved.
const PLAY = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M8 5.5v13l10-6.5z"/></svg>'
const PAUSE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M9 6v12M15 6v12"/></svg>'
const mt5Clock = () => state.last.source === 'mt5'  // MT5 bars are on the broker clock, shown as UTC
const when = ts => new Date(ts).toLocaleString('it-IT', { ...(mt5Clock() && { timeZone: 'UTC' }), day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
function reload () { loadGen++; clearTimeout(retry); lastPrice = null; chart.resetData() }  // lastPrice: no alert from the jump back to live
function startReplay (end) {
  clearInterval(replay?.timer)
  replay = { end, queue: null, push: null, timer: null, speed: replay?.speed || 1, busy: false }
  document.body.classList.add('replay'); reload(); renderReplay()
}
function endReplay () { clearInterval(replay?.timer); replay = null; document.body.classList.remove('replay'); renderReplay() }
function stopReplay () { endReplay(); reload() }
function play (on) {
  clearInterval(replay.timer)
  replay.timer = on ? setInterval(replayStep, 1000 / replay.speed) : null
  renderReplay()
}
async function replayStep () {
  const r = replay, { source, symbol, tf } = state.last, my = loadGen
  if (!r?.push || !r.queue || r.busy) return
  if (!r.queue.length) {  // the next 500
    const last = cur?.timestamp ?? r.end - 1
    let next
    r.busy = true
    try { next = (await fetchBars(source, symbol, tf, last + 501 * MS[tf])).filter(b => b.timestamp > last) } catch (e) { if (my === loadGen) { error(e); play(false) } return } finally { r.busy = false }
    if (my !== loadGen || r !== replay) return  // another chart meanwhile: these bars are not its own
    r.queue = next
    if (!r.queue.length) { play(false); return say('Replay: non ci sono candele più recenti.') }
  }
  const bar = r.queue.shift()
  cur = bar; r.end = bar.timestamp + MS[tf]
  r.push(ha() ? haOf(bar) : bar); tick(bar.close); renderReplay()
}
function renderReplay () {
  const r = replay
  $('#replay').hidden = !r; $('#replayBtn').setAttribute('aria-pressed', !!r)
  if (!r) return
  const p = $('#rpPlay'), label = r.timer ? 'Pausa' : 'Avvia'
  p.innerHTML = r.timer ? PAUSE : PLAY; p.setAttribute('aria-label', label); p.dataset.tip = label
  for (const b of $('#rpSpeed').children) b.setAttribute('aria-pressed', +b.dataset.speed === r.speed)
  $('#rpTime').textContent = cur ? when(cur.timestamp) : '—'
}
$('#replayBtn').onclick = () => {
  if (!state.last.symbol) return
  const d = $('#replayDlg'), off = mt5Clock() ? 0 : new Date().getTimezoneOffset() * 6e4
  $('#replayIn').value = new Date((replay && cur ? cur.timestamp : Date.now() - 864e5) - off).toISOString().slice(0, 16)  // the field takes local time
  $('#replayZone').textContent = mt5Clock() ? 'ora del broker' : 'ora del tuo computer'
  d.returnValue = ''; d.showModal()
}
$('#replayDlg').onclose = () => {
  const t = Date.parse($('#replayIn').value + (mt5Clock() ? 'Z' : ''))
  if ($('#replayDlg').returnValue === 'go' && t) startReplay(t)
}
$('#replayDlg').onclick = e => { if (e.target === e.currentTarget) e.currentTarget.close() }  // click on the backdrop
$('#rpPlay').onclick = () => play(!replay.timer)
$('#rpStep').onclick = () => { play(false); replayStep() }
// ponytail: one bar back reloads the chart at the bar before (two fetches); keep the shown bars if it feels slow
$('#rpBack').onclick = () => { if (replay) startReplay(replay.end - MS[state.last.tf]) }
$('#rpSpeed').onclick = e => { const b = e.target.closest('[data-speed]'); if (b) { replay.speed = +b.dataset.speed; play(!!replay.timer) } }
$('#rpExit').onclick = stopReplay

// --- Load ---------------------------------------------------------------------------
let loadedSrc = null
async function load () {
  const my = ++loadGen
  const src = SRC[state.last.source] ? state.last.source : (state.last.source = 'binance')
  if (!SRC[src].tfs.includes(state.last.tf)) state.last.tf = '1m'
  const { symbol, tf } = state.last, was = loadedSrc
  loadedSrc = src
  // the old feed stops now, not at setSymbol: a price of the old symbol after this would trip the new one's alerts
  clearTimeout(retry); stopLive(); lastPrice = null; lastOk = 0
  if (hist.key !== dk()) Object.assign(hist, { key: dk(), undo: [], redo: [] })  // the history is per symbol
  if (replay) {
    replay.queue = null  // the old timeframe's next bars: replayStep waits for the new ones (getBars)
    if (was && (was === 'mt5') !== (src === 'mt5')) {  // MT5 bars are on the broker clock: move the moment to the other clock
      if (state.mt5Offset == null) endReplay()
      else replay.end += src === 'mt5' ? state.mt5Offset : -state.mt5Offset
    }
  }
  EXTRA.fvg = []; EXTRA.levels = []; EXTRA.pivots = []; EXTRA.vpBars = []; EXTRA.trg = []; EXTRA.cmp = null  // never show the previous symbol's gaps
  $('#priceText').textContent = '—'; $('#priceDir').textContent = ''; delete $('#price').dataset.dir
  renderControls(); renderWl(); renderAc(); save()
  if (!symbol) {  // never leave the previous chart on screen
    chart.removeOverlay(); chart.resetData(); status(false, 'Fermo')
    return
  }
  status(false, LOADING); say(noSave, 'state')  // a new chart clears the messages, not why nothing is saved
  // MT5 reads a timeframe not used for a while from the disk: seconds (12 s for XAUUSD 12h on 03/12/2026). Say what is going on
  if (src === 'mt5') setTimeout(() => { if (my === loadGen && document.body.classList.contains('loading') && !noSave) say(`MT5 sta leggendo lo storico di ${symbol} ${tfLabel(tf)}…`, 'feed') }, 2000)
  try { digits = await digitsOf(src, symbol) } catch (e) { digits = 2; error(e) }
  if (my !== loadGen) return
  chart.setTimezone(src === 'mt5' ? 'UTC' : Intl.DateTimeFormat().resolvedOptions().timeZone)
  chart.setSymbol({ ticker: symbol, pricePrecision: digits, volumePrecision: 2 })
  chart.setPeriod({ type: TFS[tf][0], span: TFS[tf][1] })
  loadCal()
  if (!SIDE) other()?.follow?.()
}

// First start of the app (nothing saved): open on the terminal's symbols, the app is made for MT5 first.
// Names differ by broker (XAUUSD.r, USTEC): the first match of each, then Market Watch fills up to 5
async function mt5First () {
  const names = (await get('/api/symbols?source=mt5').catch(() => [])).map(s => s.name)
  const pick = [...new Set([...['XAUUSD', 'US100', 'NAS100', 'USTEC', 'EURUSD', 'US500', 'GER40', 'DE40']
    .map(p => names.find(n => n.startsWith(p))).filter(Boolean), ...names])].slice(0, 5)
  if (!pick.length) return say('MetaTrader 5 non trovato: aprilo e scegli un suo simbolo con Ctrl K. Intanto Binance.')
  Object.assign(state.last, { source: 'mt5', symbol: pick[0] })
  state.watch = pick.map(symbol => ({ source: 'mt5', symbol }))
}

;(async () => {
  if (SIDE) {  // the first chart's state, this frame's own view, the same drawings object
    const p = parent.state
    Object.assign(state, clone(p), { tabs: [], tab: null, wlOpen: false, acOpen: false }, clone(p.side || { last: { ...p.last, tf: p.last.tf === '1h' ? '4h' : '1h' } }))
    state.drawings = p.drawings; Object.assign(state.last, { source: p.last.source, symbol: p.last.symbol })
    document.body.classList.add('side')
  } else {
    let fresh = false
    try { const saved = await get('/api/state'); Object.assign(state, saved); hasServer = true; fresh = !Object.keys(saved).length } catch (e) {
      if (e.api) {  // the server is there, its file is not readable: start empty but never save over it
        hasServer = true; noSave = `Le impostazioni salvate (state.json) non si leggono: ${e.message}. L'app non salva niente finché non le sistemi.`
        say(noSave, 'state')
      } else try { Object.assign(state, JSON.parse(localStorage.getItem('grafici') || '{}')) } catch {}
    }
    if (hasServer) hasMt5 = !!(await get('/api/mt5').catch(() => ({}))).on
    if (fresh && hasMt5) await mt5First()
    if (state.last.source === 'mt5' && !hasMt5) Object.assign(state.last, { source: 'binance', symbol: 'BTCUSDT' })
    if (!state.tabs?.length) { state.tabs = [{ id: 1, name: '', view: snap() }]; state.tab = 1 }  // older saves: one sheet with what was open
    if (!curTab()) state.tab = state.tabs[0].id
    if (!state.vpDefault) { state.tabs.forEach(t => t.view.indicators.includes('VP') || t.view.indicators.push('VP')); state.vpDefault = true }  // on by default, once: switching it off stays off
    Object.assign(state, clone(curTab().view))
    // Drawings of sheets closed before this start: kept for Riapri while the app was open, dropped now (they were 40% of the file on 03/12/2026)
    const sets = new Set(state.tabs.map(t => String(t.dset)))
    const gone = Object.keys(state.drawings).filter(k => k.includes('|') && !sets.has(k.split('|')[0]))
    if (gone.length) { gone.forEach(k => delete state.drawings[k]); save() }
    $('#mt5Info').hidden = $('#acBtn').parentElement.hidden = !hasMt5; $('#tvBtn').hidden = !hasServer
  }
  applyOwn(); theme(); setAxis(state.axis)
  chart.setStyles({ candle: { type: candleType(state.last.type) } })
  state.indicators.forEach(n => applyIndicator(n, true)); applyCmp()
  renderDock(); renderFolds(); wlSync(); acSync(); if (!SIDE) renderSplit()
  load()
})()
addEventListener('resize', () => { narrow(); chart.resize() })
narrow()
// the bar grows when the price arrives, the menu when MT5 shows its button: check the room again (next frame, no resize loop)
const roomCheck = new ResizeObserver(() => requestAnimationFrame(narrow)); roomCheck.observe($('#bar')); roomCheck.observe($('#menu'))
