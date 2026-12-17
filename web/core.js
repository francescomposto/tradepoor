const $ = s => document.querySelector(s)
const svg = d => `<svg width="18" height="18" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round">${d}</svg>`
const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="1.6"/>`

// Every timeframe of any source, shortest first: key -> [chart period type, span]. Keys are Binance's ('1M' = month)
const UNIT = { second: 1e3, minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2592e6 }
const TFS = Object.fromEntries([['second', [1]], ['minute', [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30]], ['hour', [1, 2, 3, 4, 6, 8, 12]],
  ['day', [1, 3]], ['week', [1]], ['month', [1]]].flatMap(([u, spans]) => spans.map(n => [n + { second: 's', minute: 'm', hour: 'h', day: 'd', week: 'w', month: 'M' }[u], [u, n]])))
const MS = Object.fromEntries(Object.entries(TFS).map(([k, [u, n]]) => [k, UNIT[u] * n]))  // ponytail: a month counts as 30 days, only used to compare
const BINANCE_TFS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w', '1M']
const BAR_TFS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d']  // in the top bar until the user picks their own; the others are behind the arrow
const SRC = {
  binance: { label: 'Binance Spot', tag: 'Spot', where: 'Binance Spot · ora locale', tfs: ['1s', ...BINANCE_TFS],
    rest: 'https://data-api.binance.vision/api/v3', ws: 'wss://data-stream.binance.vision',
    fav: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'EURUSDT'] },
  binancef: { label: 'Binance Futures', tag: 'Futures', where: 'Binance Futures · ora locale', tfs: BINANCE_TFS,
    rest: 'https://fapi.binance.com/fapi/v1', ws: 'wss://fstream.binance.com/market',
    fav: ['XAUUSDT', 'XAGUSDT', 'CLUSDT', 'NATGASUSDT', 'SPYUSDT', 'QQQUSDT', 'NVDAUSDT', 'TSLAUSDT', 'BTCUSDT', 'ETHUSDT'] },
  // Hyperliquid and Lighter: public data, no key; perpetual contracts that trade 24/7, also on indices, forex and gold
  hl: { label: 'Hyperliquid', tag: 'HL', where: 'Hyperliquid · ora locale', tfs: BINANCE_TFS.filter(k => k !== '6h'),
    rest: 'https://api.hyperliquid.xyz/info', wss: 'wss://api.hyperliquid.xyz/ws',
    fav: ['xyz:XYZ100', 'xyz:SP500', 'xyz:GOLD', 'xyz:SILVER', 'xyz:CL', 'xyz:EUR', 'xyz:JPY', 'xyz:GBP', 'xyz:JP225', 'xyz:NVDA', 'BTC', 'ETH'] },
  lighter: { label: 'Lighter', tag: 'Lighter', where: 'Lighter · ora locale', tfs: ['1m', '5m', '15m', '30m', '1h', '4h', '12h', '1d'],
    rest: 'https://mainnet.zklighter.elliot.ai/api/v1', wss: 'wss://mainnet.zklighter.elliot.ai/stream',
    fav: ['US100', 'US500', 'XAU', 'XAG', 'WTI', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'BTC', 'ETH'] },
  mt5: { label: 'MetaTrader 5', tag: 'MT5', where: 'MT5 · ora del broker', tfs: Object.keys(TFS).filter(k => !['1s', '3d'].includes(k)), fav: [] },
}
const KIND = { COIN: 'Crypto', EQUITY: 'Azione', HK_EQUITY: 'Azione', KR_EQUITY: 'Azione', CN_EQUITY: 'Azione', COMMODITY: 'Materia prima', FX: 'Valute', INDEX: 'Indice' }
// Italian words -> the names each source uses (Binance, Hyperliquid, Lighter)
const ALIAS = { ORO: ['XAU', 'GOLD'], ARGENTO: ['XAG', 'SILVER'], PETROLIO: ['CL', 'WTI', 'BRENTOIL'], GAS: ['NATGAS'], RAME: ['COPPER', 'XCU'],
  PLATINO: ['XPT', 'PLATINUM'], PALLADIO: ['XPD', 'PALLADIUM'], NASDAQ: ['US100', 'XYZ100', 'QQQ'], SP500: ['US500', 'SP500', 'SPY'], NIKKEI: ['JP225'] }
const TYPES = { candle_solid: 'Candele piene', candle_up_stroke: 'Candele vuote', heikin_ashi: 'Heikin Ashi', ohlc: 'Barre', area: 'Area' }
const candleType = t => t === 'heikin_ashi' ? 'candle_solid' : t  // Heikin Ashi: our own candles (getBars), drawn as solid ones
const INDICATORS = [
  ['MA', 'Medie mobili', true], ['EMA', 'Medie esponenziali', true], ['BOLL', 'Bande di Bollinger', true], ['SAR', 'Parabolic SAR', true],
  ['ST', 'Supertrend', true], ['ICHI', 'Ichimoku', true], ['KC', 'Canale di Keltner', true], ['DC', 'Canale di Donchian', true],
  ['HMA', 'Hull MA', true], ['VWMA', 'Media ponderata per volume (VWMA)', true],
  ['VWAP', 'VWAP del giorno', true], ['FVG', 'Fair value gap', true], ['LIV', 'Livelli intraday', true], ['PIV', 'Punti pivot', true],
  ['VP', 'Volume profile del giorno', true],
  ['STR', 'Struttura (HH, HL, BOS, CHoCH)', true], ['SMC', 'Liquidità, order block, premium/discount', true],
  ['TRG', 'Trigger (hammer, engulfing, W e M)', true], ['CRT', 'CRT, presa del range (M2, M3, MM, IB)', true],
  ['OBS', 'Order block a sequenza (N candele di fila)', true], ['FIG', 'Figure (engulfing, stelle, tre soldati, testa e spalle)', true],
  ['VOL', 'Volume', false], ['MACD', 'MACD', false], ['RSI', 'RSI', false], ['KDJ', 'Stocastico KDJ', false],
  ['ATR', 'ATR', false], ['CCI', 'CCI', false], ['DMI', 'DMI e ADX', false], ['OBV', 'OBV', false], ['WR', 'Williams %R', false],
  ['AO', 'Awesome Oscillator', false], ['ROC', 'ROC', false], ['RVOL', 'Volume relativo all\'ora (RVOL)', false],
  ['STOCH', 'Stocastico', false], ['SRSI', 'Stoch RSI', false], ['MFI', 'Money Flow Index (MFI)', false], ['CMF', 'Chaikin Money Flow (CMF)', false],
  ['AROON', 'Aroon', false], ['TRIX', 'TRIX', false], ['SD', 'Deviazione standard', false], ['BBP', 'Bollinger %B', false], ['BBW', 'Larghezza delle Bollinger', false],
  ['SQZ', 'Squeeze (Bollinger dentro Keltner)', false],
]
const zig = '<path d="M3 16l5-9 5 6 6-9"/>'
const ruler = '<path d="M3 15L15 3l4 4L7 19z"/><path d="M7 11l2 2M10 8l2 2M13 5l2 2"/>'
// Drawing tools by group: [title, [[overlay name, label, icon], ...]]
const GROUPS = [
  ['Linee', [
    ['segment', 'Segmento', '<path d="M5 17L17 5"/>' + dot(5, 17) + dot(17, 5)],
    ['rayLine', 'Semiretta', '<path d="M5 17L20 2"/>' + dot(5, 17)],
    ['straightLine', 'Retta', '<path d="M2 20L20 2"/>'],
    ['arrow', 'Freccia', '<path d="M4 18L18 4M11 4h7v7"/>'],
    ['horizontalStraightLine', 'Linea orizzontale', '<path d="M2 11h18"/>'],
    ['horizontalRayLine', 'Semiretta orizzontale', '<path d="M5 11h15"/>' + dot(5, 11)],
    ['horizontalSegment', 'Segmento orizzontale', '<path d="M5 11h12"/>' + dot(5, 11) + dot(17, 11)],
    ['verticalStraightLine', 'Linea verticale', '<path d="M11 2v18"/>'],
    ['verticalRayLine', 'Semiretta verticale', '<path d="M11 17V2"/>' + dot(11, 17)],
    ['verticalSegment', 'Segmento verticale', '<path d="M11 5v12"/>' + dot(11, 5) + dot(11, 17)],
    ['priceLine', 'Linea di prezzo', '<path d="M2 11h11"/><rect x="13" y="8" width="7" height="6" rx="1.5"/>'],
    ['crossLine', 'Linea a croce', '<path d="M2 11h18M11 2v18"/>' + dot(11, 11)],
    ['infoLine', 'Linea con informazioni', '<path d="M3 18L15 6"/><rect x="12" y="13" width="8" height="5" rx="1"/>' + dot(3, 18) + dot(15, 6)],
    ['arrowUp', 'Freccia su', '<path d="M11 19V5M6 10l5-5 5 5"/>'],
    ['arrowDown', 'Freccia giù', '<path d="M11 3v14M6 12l5 5 5-5"/>'],
  ]],
  ['Canali', [
    ['parallelStraightLine', 'Canale parallelo', '<path d="M2 14L14 2M8 20L20 8"/>'],
    ['priceChannelLine', 'Canale a tre linee', '<path d="M2 12L12 2M6 16L16 6M10 20L20 10"/>'],
    ['pitchfork', 'Forchetta di Andrews', '<path d="M2 11h17M9 5h10M9 17h10M9 5v12"/>'],
    ['regressionChannel', 'Canale di regressione', '<path d="M2 9L20 3M2 17L20 11"/><path d="M2 13L20 7" stroke-dasharray="2 2"/>'],
    ['flatChannel', 'Canale piatto', '<path d="M2 14L20 4M2 18h18"/>'],
  ]],
  ['Fibonacci e Gann', [
    ['fibonacciLine', 'Ritracciamento', '<path d="M3 4h16M3 9h16M3 13h16M3 18h16" stroke-dasharray="2 2"/>'],
    ['fibonacciSegment', 'Ritracciamento a tratto', '<path d="M6 4h10M6 9h10M6 13h10M6 18h10"/>' + dot(6, 4) + dot(16, 18)],
    ['fibonacciExtension', 'Estensione', '<path d="M2 18l5-9 4 4"/><path d="M11 13h9M11 9h9M11 5h9"/>'],
    ['fibonacciSpeedResistanceFan', 'Ventaglio', '<path d="M3 19L19 3M3 19L19 9M3 19L19 14M3 19L13 3M3 19L8 3"/>'],
    ['fibonacciCircle', 'Cerchi', '<circle cx="11" cy="11" r="3"/><circle cx="11" cy="11" r="6"/><circle cx="11" cy="11" r="9"/>'],
    ['fibonacciSpiral', 'Spirale', '<path d="M11 12a1.5 1.5 0 0 1 1.5-1.5 3 3 0 0 1 3 3 5 5 0 0 1-5 5A7.5 7.5 0 0 1 3 11a9 9 0 0 1 9-9"/>'],
    ['fibonacciTimeZones', 'Zone temporali', '<path d="M3 3v16M6 3v16M9 3v16M13 3v16M19 3v16"/>'],
    ['gannFan', 'Ventaglio di Gann', '<path d="M3 11L19 3M3 11L19 7M3 11h16M3 11l16 4M3 11l16 8"/>' + dot(3, 11)],
    ['gannBox', 'Riquadro di Gann', '<rect x="3" y="3" width="16" height="16" rx="1"/><path d="M3 3l16 16M3 19L19 3"/>'],
  ]],
  ['Figure', [
    ['threeWaves', 'Onde: 3', zig],
    ['fiveWaves', 'Onde: 5', '<path d="M2 17l3-8 3 5 3-8 3 5 3-7"/>'],
    ['eightWaves', 'Onde: 8', '<path d="M2 15l2-7 2 4 2-7 2 4 2-6 2 10 2-5 2 6"/>'],
    ['anyWaves', 'Onde libere', '<path d="M3 15l4-7 4 5 3-6"/>' + dot(17, 14) + dot(20, 14)],
    ['abcd', 'ABCD', '<path d="M3 17L8 5l6 9 5-10"/>' + dot(3, 17) + dot(19, 4)],
    ['xabcd', 'XABCD', '<path d="M2 16L6 5l5 8 4-6 5 10"/><path d="M2 16l9-3 9 4" stroke-dasharray="2 2"/>'],
    ['headShoulders', 'Testa e spalle', '<path d="M2 18l3-7 3 4 3-10 3 10 3-4 3 7"/><path d="M4 15h14" stroke-dasharray="2 2"/>'],
    ['trianglePattern', 'Triangolo (figura)', '<path d="M2 4l4 13 4-10 4 7 5-4"/><path d="M2 4l17 6M6 17l13-7" stroke-dasharray="2 2"/>'],
    ['abcPattern', 'Correzione ABC', '<path d="M3 4l6 11 4-6 6 10"/>' + dot(3, 4)],
    ['wxyPattern', 'Correzione WXY', '<path d="M3 4l5 9 4-4 7 10"/>' + dot(3, 4) + dot(12, 9)],
  ]],
  ['Forme', [
    ['rect', 'Rettangolo', '<rect x="3" y="5" width="16" height="12" rx="1.5"/>'],
    ['circle', 'Cerchio', '<circle cx="11" cy="11" r="8"/>'],
    ['ellipse', 'Ellisse', '<ellipse cx="11" cy="11" rx="9" ry="6"/>'],
    ['polyline', 'Polilinea (doppio clic per finire)', '<path d="M3 17l5-10 5 7 6-9"/>' + dot(3, 17) + dot(8, 7) + dot(13, 14) + dot(19, 5)],
    ['triangle', 'Triangolo', '<path d="M11 3l8 15H3z"/>'],
    ['parallelogram', 'Parallelogramma', '<path d="M7 5h13l-5 12H2z"/>'],
    ['brush', 'Pennello', '<path d="M3 16c3-7 5 2 8-4s5 1 8-6"/>'],
    ['highlighter', 'Evidenziatore', '<path d="M3 15c4-5 8 1 16-6" stroke-width="4" stroke-opacity=".45"/>'],
    ['rectRight', 'Zona estesa a destra', '<path d="M20 6H3v10h17"/><path d="M16 9l3 2-3 2"/>'],
    ['arc', 'Arco (3 punti)', '<path d="M3 18Q11 -2 19 18"/>' + dot(3, 18) + dot(19, 18)],
    ['curve', 'Curva (4 punti)', '<path d="M3 17C7 2 14 20 19 5"/>' + dot(3, 17) + dot(19, 5)],
  ]],
  ['Misura', [
    ['measure', 'Misura', ruler],
    ['position', 'Rischio e rendimento', '<path d="M3 11h16"/><rect x="5" y="4" width="12" height="7"/><rect x="5" y="11" width="12" height="7" stroke-dasharray="2 2"/>'],
    ['fixedRangeVolumeProfile', 'Volume profile a intervallo', '<path d="M3 3v16"/><path d="M3 5h6M3 8h10M3 11h15M3 14h9M3 17h5"/>'],
    ['anchoredVwap', 'VWAP ancorato', '<path d="M4 17c4-1 5-7 9-8s5 1 7-3"/>' + dot(4, 17)],
    ['chartCopy', 'Proiezione: copia un pezzo di grafico (3 punti)', '<path d="M4 7v8M7 5v10M10 8v6"/><path d="M13 7v8M16 5v10M19 8v6" stroke-dasharray="2 2"/>'],
  ]],
  ['Testo', [
    ['simpleAnnotation', 'Testo con freccia', '<path d="M5 6.5V4.5h12v2M11 4.5v13M8.5 17.5h5"/>'],
    ['freeText', 'Testo libero', '<path d="M5 5h12M11 5v13"/>'],
    ['textBox', 'Testo in un riquadro', '<rect x="2.5" y="4.5" width="17" height="13" rx="1.5"/><path d="M6.5 9h9M6.5 13h6"/>'],
    ['callout', 'Fumetto', '<rect x="8" y="3" width="12" height="8" rx="1.5"/><path d="M10 11L4 18"/>' + dot(4, 18)],
    ['textLine', 'Linea orizzontale con testo', '<path d="M2 15h18M4 10.5h8"/>'],
    ['priceNote', 'Prezzo di un punto', '<rect x="9" y="7.5" width="11" height="7" rx="1.5"/><path d="M4 11h5"/>' + dot(4, 11)],
    ['simpleTag', 'Etichetta di prezzo sulla scala', '<path d="M3 11l5-5h11v10H8z"/>'],
  ]],
]
const TOOL = Object.fromEntries(GROUPS.flatMap(g => g[1]).map(t => [t[0], t]))
const TEXT_TOOL = 'simpleAnnotation'  // writing on the chart: always in the dock, key T
const MAX_FAVS = 10  // keys 1 to 9, then 0
const favKey = i => (i + 1) % 10

const state = { last: { source: 'binance', symbol: 'BTCUSDT', tf: '1m', type: 'candle_solid' }, indicators: ['VOL', 'VP'], drawings: {},
  favs: ['segment', 'horizontalStraightLine', 'fibonacciLine', 'rect', 'measure'], magnet: false, fvgTfs: [...FVG_TFS], indSet: {},
  look: {}, axis: 'normal', drawStyle: null, tfBar: [...BAR_TFS],  // tfBar: timeframes in the top bar (the user's favourites)
   // look: candle colours chosen; drawStyle: look of new drawings
  watch: [['binance', 'BTCUSDT'], ['binance', 'ETHUSDT'], ['binancef', 'XAUUSDT'], ['binancef', 'SPYUSDT']].map(([source, symbol]) => ({ source, symbol })), wlOpen: false,
  split: false, side: null, cmp: null }  // cmp: symbol drawn over the candles to compare; side: the second chart's view (timeframe, type, indicators)
// Two charts: the second is this same page in a frame (?side). It shares the first one's drawings object and saves
// through it; `app` is the first chart's window, which owns the symbol, watchlist, sheets and theme
const SIDE = new URLSearchParams(location.search).has('side'), app = SIDE ? parent : window
window.state = state  // the frame reads it as parent.state
const other = () => SIDE ? parent : $('#side')?.contentWindow
let hasServer = false  // true inside the desktop app: state file, TradingView links
let hasMt5 = false  // true when app.py reaches MetaTrader 5 (Windows only, not --no-mt5)
let noSave = ''  // why nothing is saved: state.json there but unreadable, a save would cover it
let tool = 'cursor', drawing = null, selected = null, lastOk = 0, digits = 2  // drawing: id of the overlay being drawn

// --- Data ----------------------------------------------------------------------
async function get (url, body) {
  const r = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
  const j = await r.json().catch(e => { if (r.ok) throw e; return {} })  // an error page in HTML (Lighter's 503, 13/12/2026)
  if (!r.ok) throw Object.assign(new Error(j.error || j.msg || `Fonte non disponibile (${r.status})`), { api: r.status !== 503 })  // api: the server answered, retrying will not help (503: MT5 still downloading)
  return j
}
const decimals = tick => (tick.replace(/0+$/, '').split('.')[1] || '').length
const tickSize = s => decimals(s.filters.find(f => f.filterType === 'PRICE_FILTER').tickSize)

const lists = {}
// names go into innerHTML and anyone can list a market on Hyperliquid's own exchanges (HIP-3):
// a name with markup could run code in the page, which can call /api/order. Real names never have these
const SAFE_NAME = /^[^<>"'&`]+$/
function symbolsOf (src) {
  return lists[src] ??= (async () => {
    if (src === 'mt5') return get('/api/symbols?source=mt5')
    if (src === 'hl') {  // the main exchange (crypto) and the ones built on it ("xyz:GOLD")
      const dexes = (await get(SRC.hl.rest, { type: 'perpDexs' })).map(d => d?.name ?? '')
      const each = await Promise.all(dexes.map(dex => get(SRC.hl.rest, { type: 'metaAndAssetCtxs', dex })))
      return each.flatMap(([meta, ctx], i) => meta.universe.map((u, j) => ({ u, px: +ctx[j]?.markPx || 1, main: !dexes[i] })))
        .filter(({ u }) => !u.isDelisted)
        // prices: at most 5 significant figures and 6 - szDecimals decimals (Hyperliquid's rule)
        .map(({ u, px, main }) => ({ name: u.name, digits: Math.max(0, Math.min(6 - u.szDecimals, 4 - Math.floor(Math.log10(px)))), tag: main ? 'Crypto' : '' }))
    }
    if (src === 'lighter') return (await get(SRC.lighter.rest + '/orderBooks')).order_books
      .filter(s => s.status === 'active' && s.market_type === 'perp').map(s => ({ name: s.symbol, id: s.market_id, digits: s.supported_price_decimals }))
    if (src === 'binancef') return (await get(SRC[src].rest + '/exchangeInfo')).symbols.filter(s => s.status === 'TRADING')
      .map(s => ({ name: s.symbol, digits: tickSize(s), tag: KIND[s.underlyingType] || '' }))
    // ponytail: spot list from /ticker/price (160 KB, names only); the full exchangeInfo is several MB
    return (await get(SRC[src].rest + '/ticker/price')).map(s => ({ name: s.symbol }))
  })().then(l => l.filter(s => SAFE_NAME.test(s.name)))
    .catch(e => { delete lists[src]; throw e })
}
async function digitsOf (src, name) {
  if (src === 'binance') return tickSize((await get(`${SRC[src].rest}/exchangeInfo?symbol=${name}`)).symbols[0])
  return (await symbolsOf(src)).find(s => s.name === name)?.digits ?? 2
}
// The same request already on its way is shared (setSymbol and setPeriod each make the chart load its bars)
const inflight = {}
function fetchBars (...args) {
  const key = args.join()
  return inflight[key] ??= fetchBarsNow(...args).finally(() => delete inflight[key])
}
async function fetchBarsNow (src, symbol, tf, end, limit = 500) {
  if (src === 'mt5') return get(`/api/bars?source=mt5&symbol=${encodeURIComponent(symbol)}&tf=${tf}&limit=${limit}${end ? '&end=' + end : ''}`)
  const bar = k => ({ timestamp: k.t, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v })
  if (src === 'hl') return byWindows(tf, end, limit, async (from, to) =>
    (await get(SRC.hl.rest, { type: 'candleSnapshot', req: { coin: symbol, interval: tf, startTime: from, endTime: to } })).map(bar))
  if (src === 'lighter') {
    const id = (await symbolsOf(src)).find(s => s.name === symbol)?.id
    if (id == null) throw Object.assign(new Error(`${symbol} non c'è su Lighter.`), { api: true })
    return byWindows(tf, end, limit, async (from, to) =>
      (await get(`${SRC.lighter.rest}/candles?market_id=${id}&resolution=${tf}&start_timestamp=${from}&end_timestamp=${to}&count_back=${limit}`)).c.map(bar))
  }
  // endTime is inclusive: stop just before the bar we already have
  const rows = await get(`${SRC[src].rest}/klines?symbol=${symbol}&interval=${tf}&limit=${limit}${end ? '&endTime=' + (end - 1) : ''}`)
  return rows.map(k => ({ timestamp: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }))
}
// Hyperliquid and Lighter answer with the newest bars of a time window, not always as many as asked (Lighter: 500 at most;
// Hyperliquid: only its newest 5000 per symbol). Ask window after window, older each time, until there are enough
// or a window comes back empty. ponytail: a gap longer than the window (a halted market) ends the history there
async function byWindows (tf, end, limit, one) {
  let out = [], to = end ?? Date.now() + 1  // `to` is exclusive
  while (out.length < limit) {
    const rows = (await one(to - (limit - out.length) * MS[tf], to - 1)).filter(b => b.timestamp < to)
    if (!rows.length) break
    out = [...rows, ...out]; to = rows[0].timestamp
  }
  return out.slice(-limit)
}

const LOADING = 'Caricamento…'
function status (ok, text) {
  document.body.classList.toggle('loading', text === LOADING)  // the candles still on screen are the old chart's: shown faded
  $('#live').classList.toggle('off', !ok)
  $('#liveText').textContent = text; quiet()
}
// Live and nothing to say: the strip at the bottom goes away (Francesco 09/12/2026: "dà molto fastidio"); a stop,
// loading or a message bring it back
const quiet = () => $('#status').classList.toggle('quiet', !$('#live').classList.contains('off') && !$('#msg').textContent)
// Messages: `kind` names who clears it (feed, extras); without one it goes away by itself
let msgKind = null, msgTimer = null
function say (text, kind = null, action = null) {
  clearTimeout(msgTimer); msgKind = kind
  const m = $('#msg'); m.textContent = text
  if (action) { const b = document.createElement('button'); b.className = 'act'; b.textContent = action[0]; b.onclick = () => { say(''); action[1]() }; m.append(b) }
  if (text && !kind) msgTimer = setTimeout(() => say(''), action ? 8000 : 4000)
  quiet()
}
const unsay = kind => { if (msgKind === kind) say('') }
function error (e) { status(false, 'Fermo'); say(e.message === 'Failed to fetch' ? 'Nessuna risposta dalla fonte dati. Controlla la connessione.' : e.message, 'feed') }
function ok () {
  lastOk = Date.now()
  unsay('feed')
  // newest candle ended over 5 min ago on the source's clock: the market is closed (MT5 gold at night), not live
  // ponytail: MT5 before its broker clock is known (mt5Offset) reads UTC, behind the broker: never says closed
  const idle = cur && !replay ? srcNow() - cur.timestamp - MS[state.last.tf] : 0
  if (replay) status(false, 'Replay · non in diretta')
  else if (idle > 3e5) status(false, 'Mercato fermo da ' + (idle < 36e5 ? Math.round(idle / 6e4) + ' min' : Math.round(idle / 36e5) + ' ore'))
  else status(true, 'In diretta · ' + new Date().toLocaleTimeString('it-IT'))
}
let lastPrice = null
function tick (p) {
  if (p == null) return
  $('#priceText').textContent = p.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })  // same format as the chart scale
  if (!replay && lastPrice != null && p !== lastPrice) checkAlerts(lastPrice, p)
  // direction: arrow and colour, never colour alone. No background flash: with 2-4 prices a second it never stopped
  // and repainted the screen 60 times a second (12/12/2026, full screen: page 10% -> 4% CPU, GPU 8% -> 3%)
  if (lastPrice != null && p !== lastPrice) {
    const up = p > lastPrice
    $('#price').dataset.dir = up ? 'up' : 'down'
    $('#priceDir').textContent = up ? '▲' : '▼'
  }
  lastPrice = p
  const now = Date.now()  // a session still open: the live price can make a new high or low
  for (const l of EXTRA.levels) if (l.end > now) l.value = l.dir > 0 ? Math.max(l.value, p) : Math.min(l.value, p)
}

// --- Chart -------------------------------------------------------------------
klinecharts.registerLocale('it-IT', { time: 'Ora: ', open: 'Apert.: ', high: 'Max: ', low: 'Min: ', close: 'Chius.: ', volume: 'Vol.: ',
  change: 'Var.: ', turnover: 'Contr.: ', second: 's', minute: 'm', hour: 'h', day: 'g', week: 'sett.', month: 'mese', year: 'anno' })
// The price scale is drawn inside the chart, over its right edge: no column apart (see "Price scale" below)
// barSpaceLimit: the library stops zooming out at 1 px a candle; 0.3 fits about 3x more (Francesco 13/12/2026: 1m got
// too tight to see a whole move). Older bars load by themselves as the view widens
const chart = klinecharts.init('chart', { locale: 'it-IT', layout: { yAxis: { inside: true }, barSpaceLimit: { min: 0.3, max: 50 } } })
// Drawings with zLevel < 0 (copied from TradingView, where they sit under the candles) go under the candles and the
// indicators, as there. The library paints the price pane on two canvases: grid, candles and indicators on the main one,
// every drawing on a layer above it. While some drawing goes under, the main canvas keeps only the grid; candles and
// indicators are painted once on a sheet apart (`sheet`), which the drawing layer lays between the two groups.
// Painted once: anything see-through (volume profile, bands) would come out darker if painted twice.
// ponytail: the library's private parts (v10.1.1); if an update renames them, all drawings are simply on top again
// Their order among themselves is TradingView's (zLevel = their zorder), so a label stays over its zone
const zOf = o => o.zLevel === Number.MAX_SAFE_INTEGER ? o.getPrevZLevel?.() : o.zLevel  // hovered: its zLevel is lifted for a while
const under = o => zOf(o) < 0
{
  const w = chart.getDrawPaneById?.('candle_pane')?.getMainWidget?.(), v = w?._overlayView
  if (v?._drawOverlay && w._indicatorView && w._gridView && w._mainCanvas?._scheduleDraw && w._overlayCanvas?._scheduleDraw) {
    let sheet = null  // null: candles and indicators are on the main canvas
    const main = w.updateMain
    w.updateMain = function (ctx) {
      if (!v.getCompleteOverlays().some(o => o.visible && under(o))) { sheet = null; return main.call(this, ctx) }
      sheet ??= document.createElement('canvas')
      Object.assign(sheet, { width: ctx.canvas.width, height: ctx.canvas.height })  // also clears it
      const s = sheet.getContext('2d'); s.setTransform(ctx.getTransform())
      this.updateMainContent(s); this._indicatorView.draw(s)  // as main() does, in its order
      this._gridView.draw(ctx)
      this._overlayCanvas._scheduleDraw()
    }
    v.drawImp = function (ctx) {
      const all = this.getCompleteOverlays().filter(o => o.visible), low = all.filter(under)
      if (!!low.length !== !!sheet) w._mainCanvas._scheduleDraw()  // drawings went under or came back: main follows
      low.forEach(o => this._drawOverlay(ctx, o))
      if (low.length && sheet) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(sheet, 0, 0); ctx.restore() }
      all.filter(o => !under(o)).forEach(o => this._drawOverlay(ctx, o))
      const p = this.getProgressOverlay(); if (p?.visible) this._drawOverlay(ctx, p)
    }
  }
}

// Legends top left: a faint background behind each item, so they read over a filled zone (the library has no option).
// Same layout as the library's drawStandardTooltipLegends (v10.1.1): wraps at maxX, rows of rowH
{
  let p = chart.getDrawPaneById?.('candle_pane')?.getMainWidget?.()?._tooltipView
  while (p && !Object.hasOwn(p, 'drawStandardTooltipLegends')) p = Object.getPrototypeOf(p)
  const legends = p?.drawStandardTooltipLegends
  if (legends) p.drawStandardTooltipLegends = function (ctx, items, at, left, rowH, maxX, st) {
    const { marginLeft: ml, marginTop: mt, marginRight: mr, marginBottom: mb, size } = st, c = { ...at }
    ctx.save(); ctx.fillStyle = OV.bg + 'cc'; ctx.font = `${st.weight} ${size}px ${st.family}`
    for (const { title, value } of items) {
      const w = ctx.measureText(title.text).width + ctx.measureText(value.text).width
      if (c.x + ml + w + mr > maxX) { c.x = left; c.y += rowH; rowH = mt + size + mb } else rowH = Math.max(rowH, mt + size + mb)
      if (w) { ctx.beginPath(); ctx.roundRect(c.x + ml - 3, c.y + mt - 2, w + 6, size + 4, 3); ctx.fill() }
      c.x += ml + w + mr
    }
    ctx.restore()
    return legends.apply(this, arguments)
  }
}

// The library defaults to Helvetica Neue, missing on Windows: set our font on every text style
const MONO = 'Azeret Mono, Consolas, monospace'
const setFonts = o => { for (const k in o) k === 'family' ? (o[k] = MONO) : (o[k] && typeof o[k] === 'object' && setFonts(o[k])); return o }
chart.setStyles(setFonts(chart.getStyles()))
document.fonts.ready.then(() => chart.setStyles({}))  // redraw once the web font has loaded

// Indicator legend top left: one choice for both charts, kept by the first
const legendOn = () => (SIDE ? parent.state : state).legend !== false
function theme () {
  if (SIDE) Object.assign(state, { theme: parent.state.theme, look: parent.state.look })  // colours come from the first chart
  document.documentElement.dataset.theme = state.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
  const v = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim()
  const [fg, mfg, border, accent, card] = ['--foreground', '--muted-foreground', '--border', '--primary', '--card'].map(v)
  const L = state.look, up = L.up || v('--candle-up'), down = L.down || v('--candle-down')
  const text = { color: mfg, size: 11 }
  const shape = { color: accent + '22', borderColor: accent }
  Object.assign(OV, { fg, mfg, bg: v('--background'), card, up, down, accent })  // colours for the tools in overlays.js
  const grid = { color: border + '99' }
  chart.setStyles({
    grid: { horizontal: grid, vertical: grid },
    candle: {
      // borders, wicks and the up/down rule: from a TradingView copy (lookTv), else the body colours and the open
      bar: { compareRule: L.prev ? 'previous_close' : 'current_open', upColor: up, downColor: down, noChangeColor: mfg,
        upBorderColor: L.upBorder || up, downBorderColor: L.downBorder || down, noChangeBorderColor: mfg,
        upWickColor: L.upWick || up, downWickColor: L.downWick || down, noChangeWickColor: mfg },
      area: { lineColor: accent, backgroundColor: [{ offset: 0, color: accent + '33' }, { offset: 1, color: accent + '00' }] },
      priceMark: { high: { color: mfg }, low: { color: mfg }, last: { upColor: up, downColor: down, noChangeColor: mfg, text: { color: v('--primary-foreground') } } },  // dark text on the dark theme's bright label
      // legends start below the top island and to the right of the drawing dock
      tooltip: { offsetTop: document.body.classList.contains('narrow') && !SIDE ? 100 : 62, offsetLeft: 62, title: { show: false }, legend: { color: mfg, size: 11 } },  // narrow: below the sheets
    },
    indicator: { tooltip: { showRule: legendOn() ? 'always' : 'none', offsetLeft: 62, title: { color: mfg, size: 11 }, legend: { size: 11 } },
      // volume and other bars: the candle colours, softened (the library's own are loud, and the same in both themes)
      bars: [{ style: 'fill', borderStyle: 'solid', borderSize: 1, borderDashedValue: [2, 2], upColor: up + '73', downColor: down + '73', noChangeColor: mfg + '73' }] },
    xAxis: { axisLine: { show: false }, tickLine: { show: false }, tickText: { ...text, marginStart: 3, marginEnd: 3 } },  // a thinner time axis (13/12/2026)
    yAxis: { axisLine: { show: false }, tickLine: { show: false }, tickText: text },
    separator: { color: border },
    crosshair: {
      horizontal: { line: { color: mfg }, text: { backgroundColor: card, borderColor: border, color: fg } },
      vertical: { line: { color: mfg }, text: { backgroundColor: card, borderColor: border, color: fg, size: 11, paddingTop: 2, paddingBottom: 2 } },  // its label sets the time axis height too
    },
    overlay: {
      line: { color: accent }, point: { color: accent, borderColor: accent + '55', activeColor: accent, activeBorderColor: accent + '55' },
      rect: shape, polygon: shape, circle: shape, arc: { color: accent }, text: { color: fg, backgroundColor: card, borderColor: border },
    },
  })
  // indicators take the new default colours (candle colours, light-theme lines: controls.js), unless the user picked theirs.
  // None exist yet on the first call, so the names from controls.js are only reached later
  for (const i of chart.getIndicators()) if (SETTINGS[i.name] && !SETTINGS[i.name].own && !state.indSet?.[i.name]?.colors) chart.overrideIndicator({ name: i.name, styles: indOptions(i.name).styles })
  if (!SIDE) other()?.theme?.()
  titleBar()
}
// the app window's title bar (app.py) follows the page's theme; the bridge comes up after the page, hence the event
const titleBar = () => window.pywebview?.api?.title_bar?.(document.documentElement.dataset.theme !== 'light')
addEventListener('pywebviewready', titleBar)
theme()
matchMedia('(prefers-color-scheme: light)').addEventListener('change', theme)  // only while no choice is saved
$('#themeBtn').onclick = () => { state.theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'; theme(); save() }

// Heikin Ashi: the chart gets these candles; cur, the live price and the FVG keep the real ones
const ha = () => state.last.type === 'heikin_ashi'
let haTail = []  // last Heikin Ashi candles shown, oldest first
function haOf (bar) {  // a live bar (new, or an update of one shown) on the Heikin Ashi candle before it
  let i = haTail.findIndex(h => h.timestamp >= bar.timestamp)
  if (i < 0) i = haTail.length
  const h = heikinAshi([bar], haTail[i - 1])[0]
  haTail = [...haTail.slice(0, i), h].slice(-3)
  return h
}

// loadGen changes when the user picks another chart, liveGen when the live feed is replaced
let loadGen = 0, liveGen = 0, ws = null, poll = null, retry = null, cur = null
let mt5Moves = 0  // times the chart's newest MT5 bar gained volume between two polls (subscribeBar): 2 = market open
let replay = null  // { end, queue, push, timer, speed, busy } while replaying, see "Replay"
function retryIn (ms) { clearTimeout(retry); retry = setTimeout(() => chart.resetData(), ms) }
function stopLive () { liveGen++; clearInterval(poll); ws?.close(); ws = null }

chart.setDataLoader({
  async getBars ({ type, timestamp, callback }) {
    const { source, symbol, tf } = state.last, my = loadGen
    if (!symbol || (type !== 'init' && type !== 'forward')) return callback([], false)
    try {
      // first page 1000 bars (Structure at N=50 needs them; measured 28/11/2026: no slower per tick), older pages 500.
      // 1000 is the most Binance spot and our MT5 server give in one request
      const page = type === 'init' ? 1000 : 500
      let bars = await fetchBars(source, symbol, tf, type === 'forward' ? timestamp : replay?.end ?? null, page)
      if (my !== loadGen) return  // user moved on
      const more = bars.length >= page  // a full page: older bars may exist (the replay filter below can drop one)
      if (type === 'init' && replay) {  // the chart gets the bars closed by then: a longer candle still open would show the future
        replay.queue = null
        const next = await fetchBars(source, symbol, tf, replay.end + 500 * MS[tf])
        if (my !== loadGen) return
        bars = bars.filter(b => b.timestamp + MS[tf] <= replay.end)
        replay.queue = next.filter(b => b.timestamp > (bars.at(-1)?.timestamp ?? -Infinity))
      }
      if (type === 'init') cur = bars.at(-1) || null
      const shown = ha() ? heikinAshi(bars) : bars  // ponytail: older bars get their own Heikin Ashi start, the join is a little off
      if (type === 'init') haTail = shown.slice(-3)
      callback(shown, { forward: more, backward: false })
      if (type === 'init') {
        restoreDrawings(); ok(); tick(cur?.close)
        const key = source + ' ' + symbol  // the gaps of the chart's own timeframe use these bars
        if (extra.key !== key) extra = { key, bars: {}, busy: {}, deep: {} }
        if (!replay && !(extra.bars[tf]?.length > 500)) extra.bars[tf] = bars.slice(-500)  // keep a longer history fetched for the volume profile
        refreshExtras()  // chart first, other timeframes after
        renderReplay()
      }
    } catch (e) {
      if (my !== loadGen) return  // before the callback: it would empty the chart now on screen
      error(e)
      // older bars: "no more" would stop them for good; the library asks again on the next redraw after this
      if (type === 'forward') return setTimeout(() => { if (my === loadGen) callback([], { forward: true, backward: false }) }, 5000)
      callback([], false)
      if (type === 'init' && !e.api) retryIn(5000)
    }
  },
  subscribeBar ({ callback }) {
    stopLive()
    const { source, symbol, tf } = state.last, my = liveGen
    if (!symbol) return
    if (replay) { replay.push = callback; return }  // no live feed: replayStep() sends the bars
    let seen = 0  // newest bar start seen: a newer one means the previous candle closed
    const feed = bar => {
      if (my !== liveGen) return
      cur = bar; callback(ha() ? haOf(bar) : bar); tick(bar.close); ok()
      if (bar.timestamp > seen) { seen = bar.timestamp; refreshExtras() }
    }
    if (source === 'mt5') {  // the MT5 module has no push feed: ask for the last two bars 4 times a second
      let busy = false, vol = null  // vol: [start, volume] of the newest bar at the last poll
      mt5Moves = 0
      poll = setInterval(async () => {
        if (busy) return  // a slow answer: skip a turn instead of piling up requests
        busy = true
        try {
          const bars = await fetchBars(source, symbol, tf, null, 2), b = bars.at(-1)
          if (my !== liveGen) return
          // back after over 10 s without data (PC asleep, MT5 unreachable): the bars in between come only with a reload
          if (lastOk && Date.now() - lastOk > 10000) return retryIn(0)
          // Market open = the same bar gains volume between polls, twice (once could be the terminal catching up on
          // history). Only then is the broker clock read (brokerOffset); never read before: read it now
          if (b && vol && b.timestamp === vol[0] && b.volume > vol[1] && ++mt5Moves === 2 && state.mt5Offset == null) refreshExtras()
          if (b) vol = [b.timestamp, b.volume]
          // the older of the two only when it is still `cur` (its final values as a new candle opens): an older close would
          // move the price back and trip alerts
          bars.filter(b => !cur || b.timestamp >= cur.timestamp).forEach(feed)
        } catch (e) { if (my === liveGen) error(e) } finally { busy = false }
      }, 250)
      return
    }
    // A price inside the open candle, a new candle when it is past its end (candles start on UTC multiples of the timeframe)
    const price = (p, size, t) => {
      const start = t - t % MS[tf]
      if (!cur || start < cur.timestamp) return
      feed(start === cur.timestamp ? { ...cur, close: p, high: Math.max(cur.high, p), low: Math.min(cur.low, p), volume: cur.volume + size }
        : { timestamp: start, open: p, high: p, low: p, close: p, volume: size })
    }
    const socket = (url, subs, onData) => {
      ws = new WebSocket(url)
      ws.onopen = () => subs.forEach(s => ws.send(JSON.stringify(s)))
      ws.onmessage = e => onData(JSON.parse(e.data))
      ws.onclose = () => { if (my === liveGen) { status(false, 'Fermo · riconnessione…'); retryIn(2000) } }
    }
    if (source === 'hl') {  // Hyperliquid closes a socket after 60 s without messages: a ping every 30 s, its answer counts as alive
      socket(SRC.hl.wss, [{ method: 'subscribe', subscription: { type: 'candle', coin: symbol, interval: tf } }], d => {
        if (d.channel === 'pong') lastOk = Date.now()
        if (d.channel === 'candle' && d.data.s === symbol && d.data.i === tf && !(cur && d.data.t < cur.timestamp)) {
          const k = d.data; feed({ timestamp: k.t, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v })
        }
      })
      poll = setInterval(() => ws?.readyState === 1 && ws.send('{"method":"ping"}'), 30000)
      return
    }
    if (source === 'lighter') {  // trades build the open candle; market stats (several a second) only say the socket is alive
      let from = Infinity  // trades from then on; older ones are in the bars downloaded
      symbolsOf(source).then(list => {
        const id = list.find(s => s.name === symbol)?.id
        if (my !== liveGen || id == null) return
        socket(SRC.lighter.wss, [{ type: 'subscribe', channel: 'trade/' + id }, { type: 'subscribe', channel: 'market_stats/' + id }], d => {
          if (d.channel?.startsWith('market_stats')) lastOk = Date.now()
          for (const t of d.trades || []) if (t.timestamp >= from) price(+t.price, +t.size, t.timestamp)
        })
        // socket open: the open candle once more, with the trades made since the first download
        // ponytail: a trade between this request and its answer can count twice, a sliver of volume
        ws.addEventListener('open', () => {
          from = Date.now()
          fetchBars(source, symbol, tf, null, 1).then(([b]) => { if (my === liveGen && b && cur && b.timestamp === cur.timestamp) feed(b) }).catch(() => {})
        })
      }).catch(e => { if (my === liveGen) error(e) })
      return
    }
    const s = symbol.toLowerCase(), streams = [`${s}@kline_${tf}`]
    // spot candles above 1s are pushed every 2 s: the 1s stream fills the gap
    // only up to 1D: longer candles do not start on UTC multiples of their length (weeks start on Monday)
    if (source === 'binance' && tf !== '1s' && MS[tf] <= MS['1d']) streams.push(`${s}@kline_1s`)
    ws = new WebSocket(`${SRC[source].ws}/stream?streams=${streams.join('/')}`)
    ws.onmessage = e => {
      const k = JSON.parse(e.data).data?.k
      if (!k) return
      const bar = { timestamp: k.t, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v }
      if (k.i === tf) return cur && k.t < cur.timestamp ? null : feed(bar)
      const start = k.t - k.t % MS[tf]  // Binance candles start on UTC multiples of the timeframe
      if (!cur || start < cur.timestamp) return
      feed(start === cur.timestamp ? { ...cur, close: bar.close, high: Math.max(cur.high, bar.high), low: Math.min(cur.low, bar.low) } : { ...bar, timestamp: start })
    }
    ws.onclose = () => { if (my === liveGen) { status(false, 'Fermo · riconnessione…'); retryIn(2000) } }
  },
  unsubscribeBar: stopLive,
})
// Watchdog. MT5: 10 s without data = stale. Sockets can die silently (sleep, network change):
// ponytail: 60 s of silence = reconnect, even on a quiet symbol
setInterval(() => {
  if (!lastOk || replay) return
  const silent = Date.now() - lastOk
  if (state.last.source === 'mt5') { if (silent > 10000) status(false, 'Fermo · ultimo dato ' + new Date(lastOk).toLocaleTimeString('it-IT')) }
  else if (silent > 60000) { lastOk = Date.now(); retryIn(0) }
}, 2000)

// Time left before the candle closes. MT5 bars are on the broker clock: only once its offset is known.
// Not for seconds (too fast) nor months (their length varies)
// Now on the data source's clock (MT5: the broker's; offset never seen: UTC, as brokerOffset). Replay: its end
const srcNow = () => replay ? replay.end : Date.now() + (state.last.source === 'mt5' ? state.mt5Offset ?? 0 : 0)
// Has the bar ended? With the market closed (weekend) the newest bar is finished, not forming
// --- Where a time sits on the chart ---------------------------------------------------
// Outside the loaded candles the library counts by the clock, weekends included: a drawing moved when the timeframe
// changed (calendar.js). Only MT5: the other sources never close. The calendar comes just after the chart, from candles
// the source has anyway; one per symbol, shared by the two charts
const cals = SIDE ? parent.cals : (window.cals = {})
let cal = null, calKey = null
async function loadCal () {
  const { source, symbol } = state.last, my = loadGen
  if (calKey === key() && cal) return  // only the timeframe changed
  cal = null; calKey = key()
  if (source !== 'mt5' || !symbol) return
  try {
    const c = await (cals[symbol] ??= Promise.all(['1h', '4h', '1d'].map(k => fetchBars(source, symbol, k, null, 1000)))
      .then(l => l[0].length > 100 ? marketCalendar(...l) : null))
    if (!c) delete cals[symbol]  // MT5 is still downloading this symbol: again at the next load
    if (my !== loadGen || !c) return
    cal = c
    if (shownKey === dk() && cur) restoreDrawings()
  } catch (e) { delete cals[symbol] }  // no calendar: drawings by the clock, as the library does. The chart's own request says what is wrong
}
const store = chart._chartStore  // ponytail: private part of the library (v10.1.1), see its four functions below
// fn(calendar, candle length, time and number of the nearest loaded candle) outside the loaded candles, else the library's
function outside (d, past, next, fn, lib) {
  const p = chart.getPeriod(), ms = p && UNIT[p.type] * p.span
  if (!cal || !d.length || ms > 864e5 || (!past && !next)) return lib()
  const e = past ? 0 : d.length - 1
  return fn(ms, e - Math.floor(cal.pos(d[e].timestamp, ms) + 1e-6))
}
for (const [name, whole] of [['timestampToDataIndex', true], ['timestampToFloatIndex', false]]) {
  const lib = store[name].bind(store)
  store[name] = t => { const d = chart.getDataList(); return outside(d, t < d[0]?.timestamp, t > d.at(-1)?.timestamp,
    (ms, shift) => shift + (whole ? Math.floor(cal.pos(t, ms) + 1e-6) : cal.pos(t, ms)), () => lib(t)) }
}
for (const name of ['dataIndexToTimestamp', 'floatIndexToTimestamp']) {
  const lib = store[name].bind(store)
  store[name] = i => { const d = chart.getDataList(); return outside(d, i < 0, i > d.length - 1, (ms, shift) => cal.at(i - shift, ms), () => lib(i)) }
}
// The exact place of a time, with the part of the candle already gone as decimals
const exactBar = t => { const d = chart.getDataList(), i = barOf(t), b = d[i], p = chart.getPeriod(); return b ? i + Math.min((t - b.timestamp) / (UNIT[p.type] * p.span), 1) : store.timestampToFloatIndex(t) }
OV.exactX = t => store.dataIndexToCoordinate(exactBar(t))  // for overlays.js
const barOf = t => store.timestampToDataIndex(t), timeOf = i => store.dataIndexToTimestamp(i)
// A point in the middle of a line keeps the times of the line's two ends (p.mid: [a, b]; an end can be a middle itself), so
// on every timeframe it is drawn halfway between them, also between two candles. A copy: moving the line later leaves it there
const midMap = (m, f) => Array.isArray(m) ? m.map(x => midMap(x, f)) : f(m)
const midBar = m => Array.isArray(m) ? (midBar(m[0]) + midBar(m[1])) / 2 : barOf(m)
const drawnBar = p => p.mid ? midBar(p.mid) : barOf(p.timestamp)
const isMid = (m, inner) => inner && Number.isFinite(m) || Array.isArray(m) && m.length === 2 && m.every(x => isMid(x, true))
OV.midX = m => store.dataIndexToCoordinate(midBar(m))

const doneBy = (b, k) => !!b && b.timestamp + MS[k] <= srcNow()
// The chart's newest bar (structure.js). A declaration: an indicator may compute an empty list before this line runs
function lastDone (list) { return list.length > 0 && doneBy(list.at(-1), state.last.tf) }
const two = n => String(n).padStart(2, '0')
function countdown () {
  const { source, tf } = state.last, off = source === 'mt5' ? state.mt5Offset : 0
  const left = cur && off != null && !['second', 'month'].includes(TFS[tf]?.[0]) ? cur.timestamp + MS[tf] - off - Date.now() : -1
  const s = Math.ceil(left / 1000), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60)
  $('#left').textContent = left <= 0 || left > MS[tf] ? '' : d ? `${d}g ${two(h)}h` : h ? `${h}:${two(m)}:${two(s % 60)}` : `${two(m)}:${two(s % 60)}`  // closed market: nothing
}
setInterval(countdown, 1000)

// --- Saving ----------------------------------------------------------------------
const key = () => state.last.source + ':' + state.last.symbol
// Where this chart's drawings are kept: per symbol and, for sheets copied since 28/11/2026, per sheet (dset). Older sheets share them
const dk = () => { const s = app.state, d = s.tabs?.find(t => t.id === s.tab)?.dset; return (d ? d + '|' : '') + key() }
let saveTimer = null
function save () {
  if (SIDE) { const { split, side, ...v } = snap(); parent.state.side = v; return parent.save() }
  if (noSave) return say(noSave, 'state')
  const t = curTab(); if (t) t.view = snap()  // the open sheet keeps what is on screen
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => hasServer ? get('/api/state', state).then(() => unsay('save'), e => say('Salvataggio non riuscito: ' + e.message, 'save'))
    : saveLocal(), 300)
}
// The browser keeps about 5 MB per site; full (many copied sheets with drawings) or blocked: say it instead of failing quietly
function saveLocal () {
  try { localStorage.setItem('grafici', JSON.stringify(state)); unsay('save') } catch (e) { say('Salvataggio nel browser non riuscito: ' + e.message, 'save') }
}
// Earlier and undone versions of this symbol's drawings, as JSON. One history for both charts: the frame uses the first's
const hist = SIDE ? parent.hist : { key: null, undo: [], redo: [] }
window.hist = hist
let shownKey = null  // whose drawings are on the chart: until a new symbol's arrive, the old ones are never saved under it
// Timeframes a drawing shows on, by overlay id (the library keeps no own fields): 'le:4h' = 4h and smaller, 'eq:4h' = only 4h, none = all
const tfOf = {}
const onTf = t => { if (!t) return true; const [m, k] = t.split(':'), cur = state.last.tf; return m === 'eq' ? k === cur : MS[cur] <= MS[k] }
// Drawings copied from TradingView, by overlay id (saved as tv: true; the ones copied before 09/12/2026 count as the user's)
const tvOf = {}
// Drawings whose future points follow the market calendar, by overlay id (saved as cal: 1; the others still go by the clock)
const calOf = {}
const GROUP_OF = Object.fromEntries(GROUPS.flatMap(([g, l]) => l.map(t => [t[0], g])))
// Which drawings a choice of the clear and hide menus covers: 'all', 'mine', 'tv' or 'g:<group of tools>'
const inSet = (k, tv, name) => k === 'all' || (k === 'tv' ? tv : k === 'mine' ? !tv : 'g:' + GROUP_OF[name] === k)
const shown = (tv, name, tf) => !state.hideDrawings && !(state.hideSet || []).some(k => inSet(k, tv, name)) && onTf(tf)
// copies, not the library's live objects: an edit changes them in place and would also change the saved version
const asSaved = o => ({ name: o.name, points: o.points.map(p => ({ timestamp: p.timestamp, value: p.value, ...(p.mid && { mid: p.mid }) })), extendData: structuredClone(o.extendData),
  ...(o.styles?.line && { styles: structuredClone(o.styles) }), ...(o.lock && { lock: true }), ...(tfOf[o.id] && { tf: tfOf[o.id] }), ...(tvOf[o.id] && { tv: true }),
  ...(under(o) && { under: zOf(o) }), ...(calOf[o.id] && { cal: 1 }) })  // cal last, as byCalendar adds it: versions are compared as text
// Creates a saved drawing on the chart, hidden on the timeframes it is not for; `under`: below the candles, its layer
// (true: saved before layers were kept)
function addSaved ({ tf, tv, cal: byCal, under: low, ...d }) {
  const id = chart.createOverlay({ ...d, ...(low && { zLevel: low === true ? -1 : low }), mode: mode(), visible: shown(!!tv, d.name, tf), ...handlers })
  if (tf) tfOf[id] = tf
  if (tv) tvOf[id] = true
  if (byCal) calOf[id] = true
}
// One save after the current events: removing 300 drawings (restore, clear) fires 300 onRemoved, one save each was N²
// Twins: the same drawing, maybe on another layer. Of two the higher stays (the list goes from the bottom up): it is the one seen
const twinKey = d => JSON.stringify({ ...d, under: undefined })
let persistQueued = 0
const persistSoon = () => { if (!persistQueued) persistQueued = setTimeout(() => { persistQueued = 0; persistDrawings() }) }
function persistDrawings () {
  if (shownKey !== dk() || hist.key !== dk()) return  // hist.key: the other chart may already be on another symbol
  // a copy lying on another (the same TradingView link copied twice) goes: deleting one left its twin in place
  const now = [], seen = new Set()
  for (const o of chart.getOverlays().filter(o => o.id !== drawing && o.points.length && o.points.every(p => p.timestamp)).reverse()) {
    const d = asSaved(o), k = twinKey(d)
    if (seen.has(k)) chart.removeOverlay({ id: o.id }); else { seen.add(k); now.unshift(d) }
  }
  const before = JSON.stringify(state.drawings[dk()] || [])
  if (JSON.stringify(now) === before) return
  hist.undo.push(before); if (hist.undo.length > 50) hist.undo.shift()
  hist.redo = []
  state.drawings[dk()] = now
  other()?.restoreDrawings?.()  // same object: the other chart only redraws
  renderDock(); other()?.renderDock?.(); save()
}
// Undo and redo: move the current version to one stack and take the other's top
function step (from, to) {
  if (!from.length || shownKey !== dk() || hist.key !== dk()) return
  to.push(JSON.stringify(state.drawings[dk()] || []))
  state.drawings[dk()] = JSON.parse(from.pop())
  restoreDrawings(); other()?.restoreDrawings?.(); renderDock(); other()?.renderDock?.(); save()
}
const undo = () => step(hist.undo, hist.redo), redo = () => step(hist.redo, hist.undo)
// Copy and paste: in memory, also across symbols; on the same symbol the copy lands 5 bars later
let clip = null
function copyDrawing () { const o = selected && chart.getOverlays({ id: selected })[0]; if (o) clip = { from: dk(), d: asSaved(o) } }
function pasteDrawing () {
  if (!clip) return
  const shift = clip.from === dk() ? MS[state.last.tf] * 5 : 0
  const { tf, ...rest } = clip.d  // a copy hidden on this timeframe could not be seen: it goes on all of them
  const d = { ...rest, ...(onTf(tf) && tf && { tf }), points: clip.d.points.map(p => ({ ...p, timestamp: p.timestamp + shift, ...(p.mid && { mid: midMap(p.mid, t => t + shift) }) })) }
  unhideFor(!!d.tv, d.name)
  addSaved(d)
  persistSoon()
}
// Hidden drawings, on every symbol: all of them (hideDrawings) or some kinds (hideSet, see inSet). A new drawing shows its kind again
function applyHide () {
  for (const o of chart.getOverlays()) chart.overrideOverlay({ id: o.id, visible: o.id === drawing || shown(!!tvOf[o.id], o.name, tfOf[o.id]) })
  renderDock(); save()
}
function showDrawings () {  // every drawing seen again (a copy from TradingView, an import)
  if (!state.hideDrawings && !state.hideSet?.length) return
  state.hideDrawings = false; state.hideSet = []; applyHide()
}
function unhideFor (tv, name) {
  const keep = (state.hideSet || []).filter(k => !inSet(k, tv, name))
  if (!state.hideDrawings && keep.length === (state.hideSet || []).length) return
  state.hideDrawings = false; state.hideSet = keep; applyHide()
}
function toggleLock () {
  const o = selected && chart.getOverlays({ id: selected })[0]; if (!o) return
  chart.overrideOverlay({ id: selected, lock: !o.lock }); renderLook(); persistSoon()
}
// magnet: points snap to open, high, low, close. state.magnet: false, true (near the candle) or 'strong' (always).
// magnetFlip: Ctrl held: off becomes strong, on becomes off, until Ctrl is let go
let magnetFlip = false
const magnetNow = () => magnetFlip ? (state.magnet ? false : 'strong') : state.magnet
const mode = () => ({ strong: 'strong_magnet', true: 'weak_magnet' })[magnetNow()] || 'normal'
let pressedFrom = null, shiftHeld = false  // prices, times and candles at the start of a drag; Shift as the mouse last saw it
let mouseAt = [0, 0]  // where the right-click menu of a drawing opens
addEventListener('mousemove', e => { shiftHeld = e.shiftKey; mouseAt = [e.clientX, e.clientY] }, true)
// A point put on the high, low or close of a candle takes the time of the small candle that made that price: seen on a
// smaller timeframe the line still touches it, instead of starting at the beginning of the 4 hours. On this timeframe
// nothing changes (same candle). Not for horizontal lines, zones and freehand: there the time does not matter
const SLOPED = ['segment', 'rayLine', 'straightLine', 'arrow', 'infoLine', 'parallelStraightLine', 'priceChannelLine', 'pitchfork', 'fibonacciSegment', 'fibonacciExtension', 'abcd', 'xabcd', 'polyline', 'triangle']
async function exactTimes (id) {
  const o = chart.getOverlays({ id })[0], { source, symbol, tf } = state.last, ms = MS[tf], into = dk()
  if (!o || !SLOPED.includes(o.name) || ms <= 6e4 || ms > 864e5 || ha()) return  // Heikin Ashi prices are not real ones
  const fine = ms > 6e7 ? '5m' : '1m', d = chart.getDataList()  // at most 1000 candles, one request
  if (!SRC[source].tfs.includes(fine)) return
  const found = await Promise.all(o.points.map(async p => {
    const b = !p.mid && d[barOf(p.timestamp)]
    const k = b && ['high', 'low', 'close'].find(k => b[k] === p.value); if (!k || p.value === b.open) return null
    const small = (await fetchBars(source, symbol, fine, b.timestamp + ms, ms / MS[fine]).catch(() => [])).filter(s => s.timestamp >= b.timestamp && s.timestamp < b.timestamp + ms)
    const hit = small[k === 'close' ? 'findLast' : 'find'](s => s[k] === p.value)
    return hit && { was: p.timestamp, value: p.value, t: hit.timestamp }
  }))
  const now = chart.getOverlays({ id })[0]; if (!now || dk() !== into || !found.some(Boolean)) return
  persistDrawings()  // the drawing as made is the step Ctrl Z goes back to; its exact times are not a step of their own
  const steps = hist.undo.length
  chart.overrideOverlay({ id, points: now.points.map((p, i) => ({ ...p, timestamp: found[i] && p.timestamp === found[i].was && p.value === found[i].value ? found[i].t : p.timestamp })) })
  persistDrawings(); hist.undo.length = Math.min(hist.undo.length, steps)
}
// With the magnet on, a point near the middle of a drawn line goes exactly there (Francesco, 17/12/2026). Not zones: copied
// charts have hundreds. ponytail: halfway in price; on a log scale that is a little off the line as drawn
const MID_TOOLS = ['segment', 'rayLine', 'straightLine', 'arrow', 'infoLine', 'parallelStraightLine', 'priceChannelLine', 'horizontalSegment', 'verticalSegment', 'measure']
let midSnap = null  // the middle the pointer is on: { timestamp, value, mid }
OV.mids = o => !!drawing && o.id !== drawing && !!magnetNow() && MID_TOOLS.includes(o.name)  // these show their middle while drawing
function midNear (o, e, axis) {
  let best = null, far = 8
  for (const l of chart.getOverlays()) {
    const [a, b] = l.points; if (l.id === o.id || !l.visible || !b || !MID_TOOLS.includes(l.name)) continue
    const mid = [a.mid || a.timestamp, b.mid || b.timestamp], value = (a.value + b.value) / 2, dist = Math.hypot(OV.midX(mid) - e.x, axis.convertToPixel(value) - e.y)
    if (dist < far) { far = dist; best = { value, mid } }
  }
  if (!best) return null
  const at = midBar(best.mid), i = Math.floor(at), p = chart.getPeriod()
  return { ...best, timestamp: timeOf(i) + Math.round((at - i) * UNIT[p.type] * p.span) }
}
{
  const v = chart.getDrawPaneById?.('candle_pane')?.getMainWidget?.()?._overlayView, lib = v?._coordinateToPoint  // private, as above: without it no middles
  if (lib) v._coordinateToPoint = function (o, e) {
    const p = lib.call(this, o, e), held = store.getPressedOverlayInfo(); midSnap = null
    // one point being placed or dragged, not a drawing moved whole nor freehand
    if (magnetNow() && !o.isContinuousDrawingMode() && (o.isDrawing() || (held.overlay === o && held.figureType === 'point'))) midSnap = midNear(o, e, this.getWidget().getPane().getYAxisComponentById())
    return midSnap ? { ...p, timestamp: midSnap.timestamp, value: midSnap.value } : p
  }
}
const onMid = p => midSnap && p.timestamp === midSnap.timestamp && p.value === midSnap.value
const handlers = {
  onDrawing: e => { const p = e.overlay.points.at(-1); if (p && onMid(p)) p.mid = midSnap.mid },
  // the tool stays on for the next drawing until Esc or the pointer; a text opens its field on the chart (it saves at the end)
  // The new drawing stays chosen, as the library shows it (its handles): the look bar changes it. With every drawing locked it
  // locks too, so "all locked" stays on without clicking it again
  onDrawStart: () => { if (selected) { selected = null; renderLook() } },
  onDrawEnd: e => {
    const lockIt = allLocked()  // the others, before this one counts
    drawing = null
    const o = e?.overlay; if (o && cal) calOf[o.id] = true
    if (o?.name === 'rect') chart.overrideOverlay({ id: o.id, points: o.points })  // adds the side handles (overlays.js)
    if (o && lockIt) chart.overrideOverlay({ id: o.id, lock: true })
    const text = NEEDS_TEXT.includes(o?.name)
    if (!text) { persistSoon(); if (o) exactTimes(o.id) }
    setTimeout(() => { setTool(tool); if (o) { selected = o.id; renderLook(); renderDock() } if (text) editNote(o.id) })
  },
  // the library deletes a drawing on right click: here it chooses it and opens its menu (Elimina, Blocca); Canc deletes too
  onRightClick: e => { if (e.overlay.id === drawing) return; e.preventDefault(); selected = e.overlay.id; renderLook(); drawingMenu() },
  // Shift while dragging a drawing or one of its points: the prices stay, only the time moves
  // The library puts every dragged point on the start of a candle of this timeframe: a line drawn on 5m and moved on 4h
  // lost its times for good. A point still on its candle keeps its time, a drawing moved whole keeps the part inside the candle
  onPressedMoveStart: e => { pressedFrom = e.overlay.points.map(p => ({ value: p.value, t: p.timestamp, mid: p.mid, bar: p.timestamp && barOf(p.timestamp) })) },
  onPressedMoving: e => {
    const pts = e.overlay.points
    if (!pressedFrom) return
    const free = e.overlay.isContinuousDrawingMode()  // freehand: the library already keeps the part inside the candle
    const moved = pts.map((p, i) => !free && p.timestamp && pressedFrom[i]?.t && barOf(p.timestamp) !== pressedFrom[i].bar), whole = pts.length > 1 && moved.every(Boolean)
    pts.forEach((p, i) => {
      const f = pressedFrom[i]; if (!f) return
      if (shiftHeld && f.value != null) p.value = f.value
      if (free || !f.t) return
      if (whole) { if (f.mid) { const n = barOf(p.timestamp) - f.bar; p.mid = midMap(f.mid, t => timeOf(barOf(t) + n) + t - timeOf(barOf(t))) } }
      else if (onMid(p)) { p.mid = midSnap.mid; return }
      else if (f.mid && store.getPressedOverlayInfo().figureType === 'point') { if (moved[i] || p.value !== f.value) delete p.mid; else p.mid = f.mid }
      if (!moved[i]) p.timestamp = f.t; else if (whole) p.timestamp = timeOf(barOf(p.timestamp)) + f.t - timeOf(f.bar)
    })
  },
  onPressedMoveEnd: e => { pressedFrom = null; renderLook(); persistSoon(); if (e?.overlay) exactTimes(e.overlay.id) },
  onRemoved: e => { if (e?.overlay?.id === selected) { selected = null; renderLook() } persistSoon() },
  onSelected: e => { selected = e.overlay.id; renderLook() },
  // the library selects only when the clicked drawing changes: after a tool or Esc it still thinks this one is chosen
  onClick: e => { if (selected !== e.overlay.id) { selected = e.overlay.id; renderLook() } },
  onDeselected: () => { selected = null; renderLook() },
  onDoubleClick: e => editNote(e.overlay.id),
  // the drawing under the mouse: pressing on a locked one would move the chart without a word (see below)
  onMouseEnter: e => { hovered = e.overlay.id },
  onMouseLeave: e => { if (hovered === e.overlay.id) hovered = null },
}
let hovered = null
$('#chart').addEventListener('mousedown', e => {
  if (!e.button && hovered && chart.getOverlays({ id: hovered })[0]?.lock) say('Disegno bloccato: tasto destro per sceglierlo, poi il lucchetto per sbloccarlo')
}, true)
// Drawings saved before the calendar (17/12/2026): their future points move to where they are seen now, once
function byCalendar (list) {
  const old = cal ? list.filter(d => !d.cal) : []
  for (const d of old) {
    const rect = d.name === 'rect', was = rect ? d.points.slice(0, 2) : d.points, p = toCalendar(cal, was)
    if (p.some((q, i) => q !== was[i])) { if (rect) rectSides(p, 0); d.points = p }
    d.cal = 1
  }
  return old.length
}
function restoreDrawings () {
  // a change not saved yet (a copy from TradingView made as the chart reloads) would be wiped below and lost
  if (persistQueued) { clearTimeout(persistQueued); persistQueued = 0; persistDrawings() }
  if (drawing && shownKey !== dk()) setTool('cursor')  // another symbol: a half-drawn one has the old prices
  shownKey = dk()
  for (const o of chart.getOverlays()) if (o.id !== drawing) chart.removeOverlay({ id: o.id })  // same symbol: a half-drawn one stays, its tool goes on
  selected = null; renderLook()
  const list = state.drawings[dk()] || [], seen = new Set()
  const uniq = list.toReversed().filter(d => { const k = twinKey(d); return !seen.has(k) && seen.add(k) }).reverse()
  if (uniq.length < list.length) { state.drawings[dk()] = uniq; save() }  // exact copies saved before 01/12/2026: see persistDrawings
  if (byCalendar(uniq)) save()
  for (const d of uniq) if (TOOL[d.name]) addSaved(d)
}

// --- Sheets: saved charts. Each keeps symbol, timeframe, type, indicators and their settings, scale.
// Drawings stay per symbol: two sheets on the same symbol share them.
const TAB_KEYS = ['last', 'indicators', 'indSet', 'fvgTfs', 'axis', 'split', 'side', 'cmp']
const clone = o => JSON.parse(JSON.stringify(o))
const snap = () => clone(Object.fromEntries(TAB_KEYS.map(k => [k, state[k]])))
const curTab = () => state.tabs?.find(t => t.id === state.tab)
function openTab (id) {
  const t = state.tabs.find(x => x.id === id); if (!t || id === state.tab) return
  save()
  state.indicators.forEach(n => applyIndicator(n, false))
  state.tab = id; Object.assign(state, { split: false, side: null }, clone(t.view))  // older sheets have no split
  $('#side')?.remove(); renderSplit()  // the frame starts again with this sheet's second chart
  indEdit = null; applyOwn(); setAxis(state.axis); chart.setStyles({ candle: { type: candleType(state.last.type) } })
  state.indicators.forEach(n => applyIndicator(n, true)); applyCmp()
  load()  // setSymbol always reloads the candles, Heikin Ashi or not
}
function newTab () {
  save()
  const c = curTab(), id = Date.now(), pre = c?.dset ? c.dset + '|' : ''
  const t = { id, name: c?.name ? c.name + ' (copia)' : '', view: snap(), dset: id }  // a copy of this one, with a copy of its drawings
  for (const k of Object.keys(state.drawings)) if (pre ? k.startsWith(pre) : !k.includes('|')) state.drawings[id + '|' + k.slice(pre.length)] = clone(state.drawings[k])
  state.tabs.splice(state.tabs.indexOf(c) + 1, 0, t); state.tab = t.id
  Object.assign(hist, { key: dk(), undo: [], redo: [] }); restoreDrawings(); other()?.restoreDrawings?.()  // same drawings on screen, now the copy's
  renderTabs(); save()
}
// Back to the starting look: colours, chart type, scale, indicators and their settings, tools. Drawings, sheets, watchlist, theme stay
const LOOK_KEYS = ['look', 'axis', 'indicators', 'indSet', 'fvgTfs', 'favs', 'drawStyle', 'magnet', 'legend', 'tfBar']
const lookOf = s => clone({ ...Object.fromEntries(LOOK_KEYS.filter(k => k in s).map(k => [k, s[k]])), type: s.last.type })
const START = lookOf(state)
function applyLook (v) {
  const was = ha()
  state.indicators.forEach(n => applyIndicator(n, false))
  for (const k of LOOK_KEYS) k in v ? (state[k] = clone(v[k])) : delete state[k]
  state.last.type = v.type
  indEdit = null; applyOwn(); setAxis(state.axis); theme(); chart.setStyles({ candle: { type: candleType(state.last.type) } })
  state.indicators.forEach(n => applyIndicator(n, true))
  if (ha() !== was) chart.resetData()
  renderDock(); renderControls(); save(); refreshExtras()
}
function resetLook () { const was = lookOf(state); applyLook(START); say('Aspetto iniziale', null, ['Annulla', () => applyLook(was)]) }
// Double click on a sheet: rename it. Empty name: the symbol again
$('#sheetList').ondblclick = e => {
  const s = e.target.closest('.sheet'), t = s && state.tabs.find(x => x.id === +s.dataset.id); if (!t) return
  const inp = Object.assign(document.createElement('input'), { className: 'rename', value: t.name || '', placeholder: s.querySelector('.nm').textContent })
  inp.setAttribute('aria-label', 'Nome della scheda'); s.querySelector('.open').replaceWith(inp); inp.select()
  inp.onblur = () => { t.name = inp.value.trim().slice(0, 40); renderTabs(); save() }
  inp.onkeydown = ev => { ev.stopPropagation(); if (ev.key === 'Enter') inp.blur(); if (ev.key === 'Escape') { inp.onblur = null; renderTabs() } }
}
function closeTab (id) {
  if (state.tabs.length < 2) return
  const i = state.tabs.findIndex(t => t.id === id), [t] = state.tabs.splice(i, 1)  // its own drawings (dset) stay for Riapri; dropped at the next start (boot.js)
  if (id === state.tab) { state.tab = null; openTab(state.tabs[Math.min(i, state.tabs.length - 1)].id) } else { renderTabs(); save() }
  say(`Scheda ${t.view.last.symbol || 'vuota'} ${tfLabel(t.view.last.tf)} chiusa`, null, ['Riapri', () => { state.tabs.splice(Math.min(i, state.tabs.length), 0, t); openTab(t.id) }])  // × is easy to hit by mistake
}
function renderTabs () {
  if (!state.tabs) return
  $('#sheetList').innerHTML = state.tabs.map((t, i) => { const v = t.id === state.tab ? state.last : t.view.last
    return `<div class="sheet" role="tab" draggable="true" data-id="${t.id}" aria-selected="${t.id === state.tab}">` +
      `<button class="open" aria-label="Scheda ${i + 1}: ${v.symbol || 'vuota'} ${tfLabel(v.tf)}"><span class="nm"></span><span class="tf">${tfLabel(v.tf)}</span></button>` +
      `<button class="x" aria-label="Chiudi la scheda ${i + 1}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>` }).join('')
  $('#sheetList').querySelectorAll('.nm').forEach((s, i) => { s.textContent = state.tabs[i].name || (i === state.tabs.indexOf(curTab()) ? state.last : state.tabs[i].view.last).symbol || 'Vuota' })
  $('#sheetList [aria-selected="true"]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
}
$('#sheetList').onclick = e => {
  const s = e.target.closest('.sheet'); if (!s) return
  e.target.closest('.x') ? closeTab(+s.dataset.id) : openTab(+s.dataset.id)
}
$('#sheetList').onauxclick = e => { const s = e.target.closest('.sheet'); if (s && e.button === 1) closeTab(+s.dataset.id) }  // middle click closes
$('#newSheet').onclick = newTab
// Drag a sheet to reorder: a bar shows where it lands
let dragId = null
$('#sheetList').ondragstart = e => { const s = e.target.closest('.sheet'); dragId = +s.dataset.id; s.classList.add('drag'); e.dataTransfer.effectAllowed = 'move' }
$('#sheetList').ondragover = e => {
  const s = e.target.closest('.sheet'); if (!s || dragId == null) return
  e.preventDefault(); $('#sheetList').querySelectorAll('.over').forEach(x => x.classList.remove('over')); s.classList.add('over')
}
$('#sheetList').ondrop = e => {
  const s = e.target.closest('.sheet'); if (!s || dragId == null) return
  e.preventDefault(); if (+s.dataset.id === dragId) return  // dropped on itself
  const t = state.tabs.find(x => x.id === dragId); state.tabs = state.tabs.filter(x => x !== t)
  state.tabs.splice(state.tabs.findIndex(x => x.id === +s.dataset.id), 0, t); renderTabs(); save()
}
$('#sheetList').ondragend = () => { dragId = null; renderTabs() }

