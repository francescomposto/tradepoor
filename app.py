"""Charting prototype: a desktop window with one chart.

Data: the local MetaTrader 5 terminal (Windows only, on unless --no-mt5) and Binance public market data.

  python app.py            desktop window
  python app.py --server   local server only, open the printed URL in a browser
  python app.py --check    self-check (add --mt5 to include MetaTrader 5)
  --no-mt5                 never touch MetaTrader 5
  --port N                 fixed port for --server (default: a free one)
"""
import json
import os
import re
import shutil
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).parent
WEB = ROOT / "web"
WINDOWS = sys.platform == "win32"
# built (tradepoor.exe, tradepoor.app) the code sits in a folder a rebuild wipes: the state lives in
# %APPDATA%\tradepoor (Windows) or ~/Library/Application Support/tradepoor (Mac) instead
APP_DATA = Path(os.environ["APPDATA"]) if WINDOWS else Path.home() / "Library" / "Application Support"
STATE_FILE = (APP_DATA / "tradepoor" if getattr(sys, "frozen", False) else ROOT) / "state.json"
# MetaTrader5 exists only for Windows. --mt5 is still accepted: older shortcuts pass it
USE_MT5 = WINDOWS and "--no-mt5" not in sys.argv
PORT = int(sys.argv[sys.argv.index("--port") + 1]) if "--port" in sys.argv else 0
MT5_PATH = r"C:\Program Files\MetaTrader 5\terminal64.exe"  # preferred when several terminals run
# Page keys (Binance's names, "1M" = month) -> MT5 timeframe names
MT5_TF = ({f"{n}m": f"M{n}" for n in (1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30)}
          | {f"{n}h": f"H{n}" for n in (1, 2, 3, 4, 6, 8, 12)} | {"1d": "D1", "1w": "W1", "1M": "MN1"})
PAGE = 500

# --- Binance (public endpoint, no key): the page asks Binance itself; only --check uses this ---------------
BINANCE = "https://data-api.binance.vision/api/v3"


def binance_bars(symbol, tf, end_ms=None, limit=PAGE):
    q = {"symbol": symbol.upper(), "interval": tf, "limit": limit}
    if end_ms:  # endTime is inclusive: stop just before the bar we already have
        q["endTime"] = end_ms - 1
    with urllib.request.urlopen(f"{BINANCE}/klines?{urllib.parse.urlencode(q)}", timeout=15) as r:
        rows = json.load(r)
    return [{"timestamp": k[0], "open": float(k[1]), "high": float(k[2]), "low": float(k[3]),
             "close": float(k[4]), "volume": float(k[5])} for k in rows]


# --- MetaTrader 5 (local terminal) --------------------------------------------
# ponytail: one global lock, the MetaTrader5 module is a single IPC connection
_mt5_lock = threading.Lock()


def _terminal():
    """The running MT5 terminal: MT5_PATH if it runs, else any terminal64.exe (brokers install in their own folder).
    None if none runs. initialize() starts a closed terminal (with or without path): we never start it."""
    import ctypes
    from ctypes import wintypes as w
    k, pids, n = ctypes.windll.kernel32, (w.DWORD * 4096)(), w.DWORD()
    ctypes.windll.psapi.EnumProcesses(pids, ctypes.sizeof(pids), ctypes.byref(n))
    found = []
    for pid in pids[:n.value // 4]:
        h = k.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            continue
        buf, size = ctypes.create_unicode_buffer(1024), w.DWORD(1024)
        if k.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)) and buf.value.lower().endswith("\\terminal64.exe"):
            found.append(buf.value)
        k.CloseHandle(h)
    # ponytail: several broker terminals, none at MT5_PATH: the first one found; add a choice when someone needs it
    return next((f for f in found if os.path.normcase(f) == os.path.normcase(MT5_PATH)), found[0] if found else None)


def _mt5():
    if not USE_MT5:
        raise RuntimeError("MT5 spento: l'app è partita con --no-mt5" if WINDOWS else "MT5 esiste solo per Windows")
    import MetaTrader5 as mt5
    path = None if mt5.terminal_info() else _terminal()
    if mt5.terminal_info() is None and not path:
        raise Downloading("MT5 è chiuso: aprilo e il grafico riprende da solo.")
    if mt5.terminal_info() is None and not mt5.initialize(path=path):
        raise RuntimeError(f"MT5 non raggiungibile: {mt5.last_error()}")
    return mt5


def _stale(rates, tf, tick_time=None):
    """A symbol the terminal has not synced yet returns old, sparse cached bars plus the newest ones. Seen as:
    two bars further apart than any market pause (5 days, or 20 bars on long timeframes), or the bars covering
    more than 6 times their own length plus 5 days (a market open 4 hours a day still fits).
    Or old bars without gaps (USTEC 1h on 30/11: ending on Friday, the tick of now): the newest bar ends more
    than 10 minutes before the last tick (same broker clock). A closed market's last tick is inside its last bar."""
    bar = int(tf[:-1]) * {"m": 60, "h": 3600, "d": 86400, "w": 604800, "M": 2678400}[tf[-1]]
    t = rates["time"]
    if len(t) and tick_time and tick_time - (int(t[-1]) + bar) > 600:
        return True
    if len(t) < 2:
        return False
    return int((t[1:] - t[:-1]).max()) > max(5 * 86400, 20 * bar) or int(t[-1] - t[0]) > 6 * len(t) * bar + 5 * 86400


_synced, _waited = set(), set()  # (symbol, tf): synced since start / already waited 20 s once


class Downloading(Exception):
    """Not ready yet (history still downloading, terminal closed): the page tries again (HTTP 503)."""


def mt5_bars(symbol, tf, end_ms=None, limit=PAGE):
    """One read, in the MT5 process: (bars, do they look stale, MT5's error). bars is None when MT5 gave none.
    1 or 2 bars (watchlist, live poll) cannot look stale."""
    with _mt5_lock:
        mt5 = _mt5()
        code = getattr(mt5, "TIMEFRAME_" + MT5_TF[tf])
        if end_ms:  # bars strictly older than end_ms
            start = datetime.fromtimestamp(end_ms / 1000 - 1, tz=timezone.utc)
            rates = mt5.copy_rates_from(symbol, code, start, limit)
        else:
            rates = mt5.copy_rates_from_pos(symbol, code, 0, limit)
        error = mt5.last_error()
        tick = None if end_ms or limit <= 2 else mt5.symbol_info_tick(symbol)  # the newest bars only
    if rates is None:
        return None, True, str(error)
    # MT5 times are broker server time; the page shows them as UTC = broker clock
    bars = [{"timestamp": int(r["time"]) * 1000, "open": float(r["open"]), "high": float(r["high"]),
             "low": float(r["low"]), "close": float(r["close"]), "volume": float(r["tick_volume"])}
            for r in rates]
    return bars, limit > 2 and _stale(rates, tf, tick and tick.time), None


def bars_synced(symbol, tf, end_ms=None, limit=PAGE, patience=20, read=None):
    """The bars of mt5_bars, giving the terminal time to download. Runs in the server's thread: the MT5 process is
    asked once a second and is free in between, so the live polls and the other charts go on meanwhile (until
    03/12/2026 the wait was inside the MT5 process, the only one: everything MT5 stood still for its 20 s).
    The first request of a symbol and timeframe waits up to `patience` s (DE40 5m: over 10 s, EURGBP 15m: over
    20 s). Still stale and still changing: 503 once, the page asks again and gets what there is.
    Stale but the same from the first read to the last: the hole is the broker's own, not a download (US500 1d
    lacks 55 days from 16/07/2025); taken as it is, no second wait.
    ponytail: a download that shows nothing new for the whole wait is taken as a hole; reloading the chart reads again"""
    read = read or (lambda: mt5_call("mt5_bars", symbol, tf, end_ms, limit))
    key, small = (symbol, tf), limit <= 2
    give_up = 0 if small or key in _synced else time.monotonic() + patience
    first = None
    while True:
        bars, stale, error = read()
        if not stale:
            break
        # the biggest hole, where it is and the newest bar: a download moves at least one of them
        shape = bars and (max(zip((b["timestamp"] - a["timestamp"] for a, b in zip(bars, bars[1:])), range(len(bars))),
                              default=None), bars[-1]["timestamp"])
        first = first or shape
        if time.monotonic() >= give_up:
            if give_up and key not in _waited and (not bars or shape != first):
                _waited.add(key)
                raise Downloading(f"MT5 sta scaricando lo storico di {symbol}: riprovo tra poco.")
            break
        time.sleep(min(1, patience))
    if not small:
        _synced.add(key)
    if bars is None:
        raise RuntimeError(f"MT5: nessun dato per {symbol} ({error})")
    return bars


def mt5_quotes(names):
    """Watchlist: last bid (the price of the chart's candles) and today's open, broker day."""
    out = {}
    with _mt5_lock:
        mt5 = _mt5()
        for s in names:
            tick, day = mt5.symbol_info_tick(s), mt5.copy_rates_from_pos(s, mt5.TIMEFRAME_D1, 0, 1)
            if tick and day is not None and len(day):
                out[s] = {"o": float(day[0]["open"]), "c": float(tick.bid)}
    return out


def mt5_account(symbol=None):
    """Account panel: the account and its open positions. Money is in the account currency.
    at_sl / at_tp: profit if the position closes at its stop loss / take profit (None without one).
    quote: bid, ask and lot limits of `symbol`, for the order form."""
    with _mt5_lock:
        mt5 = _mt5()
        a, positions = mt5.account_info(), mt5.positions_get()
        if a is None or positions is None:
            raise RuntimeError(f"MT5: conto non leggibile ({mt5.last_error()})")
        info, tick = (mt5.symbol_info(symbol), mt5.symbol_info_tick(symbol)) if symbol else (None, None)
        quote = info and tick and {"symbol": symbol, "bid": tick.bid, "ask": tick.ask, "digits": info.digits,
                                   "vmin": info.volume_min, "vstep": info.volume_step, "vmax": info.volume_max,
                                   "tradable": info.trade_mode != mt5.SYMBOL_TRADE_MODE_DISABLED}
        # anything that is not demo or contest counts as real: orders will be refused on it
        mode = {mt5.ACCOUNT_TRADE_MODE_DEMO: "demo", mt5.ACCOUNT_TRADE_MODE_CONTEST: "contest"}.get(a.trade_mode, "real")
        rows = []
        for p in positions:
            buy = p.type == mt5.POSITION_TYPE_BUY
            side = mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL
            info = mt5.symbol_info(p.symbol)
            # ponytail: profit as the terminal's Profit column, without swap and commission
            rows.append({"ticket": p.ticket, "symbol": p.symbol, "digits": info.digits if info else 2, "buy": buy,
                         "volume": p.volume, "open": p.price_open, "sl": p.sl, "tp": p.tp, "profit": p.profit,
                         "at_sl": mt5.order_calc_profit(side, p.symbol, p.volume, p.price_open, p.sl) if p.sl else None,
                         "at_tp": mt5.order_calc_profit(side, p.symbol, p.volume, p.price_open, p.tp) if p.tp else None})
    return {"mode": mode, "currency": a.currency, "balance": a.balance, "equity": a.equity,
            "free": a.margin_free, "profit": a.profit, "positions": rows, "quote": quote or None}


class Refused(Exception):
    """An order MT5 or app.py does not accept: the page shows the reason (HTTP 400)."""


MAGIC = 271126  # marks the orders sent from this app in the terminal's history
WHY = {10014: "Lotti non validi", 10015: "Prezzo non valido", 10016: "Stop loss o take profit non validi",
       10017: "Trading spento su questo simbolo", 10018: "Mercato chiuso", 10019: "Margine insufficiente",
       10021: "Nessun prezzo in questo momento", 10027: "Trading automatico spento nel terminale (tasto Algo Trading)",
       10030: "Modo di esecuzione non accettato", 10036: "Posizione già chiusa"}


def _why(mt5, r):
    return f"MT5 non risponde ({mt5.last_error()})" if r is None else f"{WHY.get(r.retcode, r.comment)} (codice {r.retcode})"


def mt5_order(d):
    """Market order, closing a position (d["close"] = ticket) or moving its stops (d["sltp"]). Demo accounts only.
    Without d["send"]: order_check only (it sends nothing) and the numbers for the confirmation.
    With d["send"]: the same check at the price of that moment, then order_send."""
    with _mt5_lock:
        mt5 = _mt5()
        a = mt5.account_info()
        if a is None or a.trade_mode != mt5.ACCOUNT_TRADE_MODE_DEMO:
            raise Refused("Ordini spenti: il conto non è demo.")
        if d.get("sltp"):
            return _sltp(mt5, a, d)
        close = d.get("close")
        if close:
            p = next(iter(mt5.positions_get(ticket=int(close)) or ()), None)
            if p is None:
                raise Refused("Posizione non trovata: forse è già chiusa.")
            symbol, buy, volume = p.symbol, p.type != mt5.POSITION_TYPE_BUY, p.volume  # the opposite side
        else:
            symbol, buy = str(d["symbol"]), bool(d["buy"])
        info, tick = mt5.symbol_info(symbol), mt5.symbol_info_tick(symbol)
        if info is None or tick is None:
            raise Refused(f"{symbol}: simbolo non trovato in MT5.")
        side = mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL
        price = tick.ask if buy else tick.bid
        req = {"action": mt5.TRADE_ACTION_DEAL, "symbol": symbol, "type": side, "price": price, "deviation": 20,
               "magic": MAGIC, "comment": "grafici", "type_time": mt5.ORDER_TIME_GTC}
        if close:
            req |= {"volume": volume, "position": p.ticket}
        else:
            step = info.volume_step
            volume = round(round(float(d["volume"]) / step) * step, 8)
            if not info.volume_min <= volume <= info.volume_max:
                raise Refused(f"Lotti da {info.volume_min:g} a {info.volume_max:g}, a passi di {step:g}.")
            sl, tp = (_on_tick(info, d.get(k)) for k in ("sl", "tp"))
            req |= {"volume": volume, "sl": sl, "tp": tp}
        # the docs do not say how filling_mode maps to type_filling: the first mode order_check accepts
        for fill in (mt5.ORDER_FILLING_FOK, mt5.ORDER_FILLING_IOC, mt5.ORDER_FILLING_RETURN):
            req["type_filling"] = fill
            check = mt5.order_check(req)
            if check is None or check.retcode != mt5.TRADE_RETCODE_INVALID_FILL:
                break
        if check is None or check.retcode != 0:
            raise Refused(_why(mt5, check))
        if not d.get("send"):
            return {"symbol": symbol, "buy": buy, "volume": volume, "price": price, "digits": info.digits,
                    "currency": a.currency, "sl": req.get("sl", 0), "tp": req.get("tp", 0),
                    "margin": mt5.order_calc_margin(side, symbol, volume, price),
                    "at_sl": mt5.order_calc_profit(side, symbol, volume, price, req["sl"]) if req.get("sl") else None,
                    "at_tp": mt5.order_calc_profit(side, symbol, volume, price, req["tp"]) if req.get("tp") else None}
        r = mt5.order_send(req)
        if r is None or r.retcode not in (mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_DONE_PARTIAL):
            raise Refused(_why(mt5, r))
        return {"ok": True, "symbol": symbol, "buy": buy, "volume": r.volume, "price": r.price, "digits": info.digits}


def _on_tick(info, v):
    """A price on the symbol's tick (a dragged line or a typed price lands anywhere); empty = 0 = none."""
    tick = info.trade_tick_size or 10 ** -info.digits
    return round(round(float(v or 0) / tick) * tick, info.digits)


def _sltp(mt5, a, d):
    """New stop loss and take profit of a position (d["sltp"] = ticket); 0 = none. Same check-then-send as orders."""
    p = next(iter(mt5.positions_get(ticket=int(d["sltp"])) or ()), None)
    if p is None:
        raise Refused("Posizione non trovata: forse è già chiusa.")
    info = mt5.symbol_info(p.symbol)
    if info is None:
        raise Refused(f"{p.symbol}: simbolo non trovato in MT5.")
    sl, tp = (_on_tick(info, d.get(k)) for k in ("sl", "tp"))
    req = {"action": mt5.TRADE_ACTION_SLTP, "position": p.ticket, "symbol": p.symbol, "sl": sl, "tp": tp, "magic": MAGIC}
    check = mt5.order_check(req)
    if check is None or check.retcode != 0:
        raise Refused(_why(mt5, check))
    buy = p.type == mt5.POSITION_TYPE_BUY
    if not d.get("send"):
        side = mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL
        at = lambda v: mt5.order_calc_profit(side, p.symbol, p.volume, p.price_open, v) if v else None
        return {"symbol": p.symbol, "buy": buy, "volume": p.volume, "digits": info.digits, "currency": a.currency,
                "old_sl": p.sl, "old_tp": p.tp, "sl": sl, "tp": tp, "at_sl": at(sl), "at_tp": at(tp)}
    r = mt5.order_send(req)
    if r is None or r.retcode != mt5.TRADE_RETCODE_DONE:
        raise Refused(_why(mt5, r))
    return {"ok": True, "symbol": p.symbol, "sl": sl, "tp": tp, "digits": info.digits}


def mt5_symbols():
    # only symbols already in Market Watch: we never change the terminal's lists
    with _mt5_lock:
        return [{"name": s.name, "digits": s.digits} for s in _mt5().symbols_get() if s.visible]


SOURCES = {"mt5": (bars_synced, mt5_symbols)}


# The MetaTrader5 module keeps Python's lock (GIL) while it waits for the terminal: mt5.initialize took 88 s on
# 03/12/2026 (other programs on the same terminal) and froze the whole app, window and Binance charts included.
# So the server runs every MT5 call in its own process: a slow terminal only slows the MT5 parts.
_mt5_pool = None
_pool_lock = threading.Lock()


def _in_mt5(name, args):  # runs in the MT5 process; exceptions come back as (class name, text)
    try:
        return True, globals()[name](*args)
    except Exception as e:
        return False, (type(e).__name__, str(e))


def mt5_call(name, *args, wait=30):
    """Runs mt5_<name>(*args) in the MT5 process. Reads give up after `wait` s (the page asks again);
    orders pass wait=None: an order in flight is never left without its answer."""
    global _mt5_pool
    if not USE_MT5:  # the MT5 process does not get this app's options (--no-mt5)
        _mt5()
    from concurrent.futures import ProcessPoolExecutor, TimeoutError as Late
    from concurrent.futures.process import BrokenProcessPool
    with _pool_lock:
        _mt5_pool = pool = _mt5_pool or ProcessPoolExecutor(1)
    try:
        ok, r = pool.submit(_in_mt5, name, args).result(timeout=wait)
    except Late:
        # ponytail: the late call still runs and the ones behind it wait their turn; kill and restart the
        # process if a terminal ever stays stuck for good
        raise Downloading("MT5 non risponde: riprovo tra poco.")
    except BrokenProcessPool:  # the MT5 process died: a new one at the next call
        with _pool_lock:
            _mt5_pool = None if _mt5_pool is pool else _mt5_pool
        if name == "mt5_order":
            raise RuntimeError("Collegamento a MT5 interrotto: controlla nel terminale se l'operazione è passata.")
        raise Downloading("Collegamento a MT5 interrotto: riprovo tra poco.")
    if ok:
        return r
    raise {"Refused": Refused, "Downloading": Downloading}.get(r[0], RuntimeError)(r[1])


def mt5_stop():
    """Window closed: the MT5 process goes too, even in the middle of a call (else the app would wait for it)."""
    for p in list(getattr(_mt5_pool, "_processes", {}).values()):  # ponytail: ProcessPoolExecutor's own list
        p.kill()


# --- Drawings from a shared TradingView chart link (only when the user pastes one) ---------------------------
def _tv_ok(url):
    u = urllib.parse.urlparse(url)
    host = (u.hostname or "").lower()
    return (u.scheme == "https" and (host == "tradingview.com" or host.endswith(".tradingview.com"))
            and u.path.startswith("/chart/") and not u.username and u.port is None)


def tv_fetch(url):
    """The page of a shared chart; only tradingview.com/chart/..., so the server never fetches other addresses."""
    if not _tv_ok(url):
        raise Refused("Serve un link di grafico condiviso: https://…tradingview.com/chart/…")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                                               "(KHTML, like Gecko) Chrome/120.0 Safari/537.36", "Accept-Language": "it,en"})
    with urllib.request.urlopen(req, timeout=20) as r:
        if not _tv_ok(r.geturl()):  # a redirect elsewhere
            raise Refused("TradingView ha mandato a un altro indirizzo.")
        return tv_drawings(r.read(8_000_000).decode("utf-8", "replace"))


def tv_drawings(html):
    """The chart's drawings: [{type, state, points: [{time (s, UTC), price}]}] and the symbol.
    The layout is a JSON string inside the page's JSON ("content"). A point's time is time_t, except when it has an
    offset (bars from time_t): then it is indexes[i].time, which is in the chart's time zone; that zone's offset
    is taken from the nearest point without one (there index time - time_t = the offset)."""
    m = re.search(r'"content"\s*:\s*(?="\{)', html)
    if not m:
        raise Refused("Nessun grafico in questa pagina: il link è di un grafico condiviso?")
    layout = json.loads(json.JSONDecoder().raw_decode(html, m.end())[0])
    # only the price pane of the first chart, and its symbol: a layout of several charts, or drawings kept for other
    # symbols, would all land on ours
    chart = (layout.get("charts") or [{}])[0]
    panes = [p for p in chart.get("panes", [])
             if any(s.get("type") == "MainSeries" for s in p.get("sources", []))]
    series = next((s for p in panes for s in p["sources"] if s.get("type") == "MainSeries"), {})
    main = series.get("state", {}).get("symbol")
    scale = (series.get("formattingDeps") or {}).get("pricescale")  # 1000: 3 decimals (OANDA gold)
    tools = [s for p in panes for s in p.get("sources", [])
             if str(s.get("type", "")).startswith("LineTool") and s.get("points")
             and s.get("state", {}).get("symbol") in (None, main)]
    pairs = [(p, ix) for t in tools for p, ix in zip(t["points"], t.get("indexes") or [])]
    # ponytail: nearest point's zone offset; a point within hours of a DST change may land an hour off
    known = sorted((ix["time"], ix["time"] - p["time_t"]) for p, ix in pairs if not p.get("offset"))
    def utc(p, ix):
        if not p.get("offset") or not ix:
            return p["time_t"]
        if not known:
            return ix["time"]
        return ix["time"] - min(known, key=lambda kv: abs(kv[0] - ix["time"]))[1]
    # zorder: their layer, from the bottom; under the MainSeries' = under the candles there, so under ours too ("below")
    # and in the same order among themselves (a label over its zone)
    out = [{"type": t["type"][8:], "state": t.get("state", {}), "zorder": t.get("zorder"),
            "below": (t.get("zorder") or 0) < (series.get("zorder") or 0),
            "points": [{"time": utc(p, ix), "price": p["price"]}
                       for p, ix in zip(t["points"], (t.get("indexes") or []) + [None] * len(t["points"]))]}
           for t in tools]
    candle = series.get("state", {}).get("candleStyle") or {}
    # their chart's colours, so ours can match: bodies, and borders and wicks (black ones keep red candles visible on a
    # red zone), off = their body colour; prev: up/down against the previous close, not the open
    edge = lambda k, on: candle.get(k) if candle.get(on, True) else None
    look = {"bg": ((chart.get("chartProperties") or {}).get("paneProperties") or {}).get("background"),
            "up": candle.get("upColor"), "down": candle.get("downColor"),
            "upBorder": edge("borderUpColor", "drawBorder"), "downBorder": edge("borderDownColor", "drawBorder"),
            "upWick": edge("wickUpColor", "drawWick"), "downWick": edge("wickDownColor", "drawWick"),
            "prev": bool(candle.get("barColorsOnPrevClose"))}
    return {"symbol": main, "decimals": len(str(scale)) - 1 if isinstance(scale, int) and str(scale).rstrip("0") == "1" else None,
            "drawings": out, "look": look}


# --- Saved drawings and indicators ---------------------------------------------
def load_state(path=STATE_FILE):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


_state_lock = threading.Lock()  # two saves at once would share the .tmp file


def save_state(data, path=STATE_FILE):
    tmp = path.with_suffix(".tmp")
    path.parent.mkdir(exist_ok=True)  # APP_DATA/tradepoor on the first save of the built app
    with _state_lock:
        # one line: with indent Python writes with its slow encoder (0.2 s for 3 MB, measured 03/12/2026) and the file is 1.7 times as big
        tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        backup_daily(path)
        os.replace(tmp, path)  # atomic: a crash never leaves half a file


def backup_daily(path, keep=7):
    """First save of the day: the file as it was, into backups\\ next to it; the last `keep` days stay."""
    folder = path.parent / "backups"
    copy = folder / f"{path.stem}-{datetime.now():%Y-%m-%d}.json"
    if not path.exists() or copy.exists():
        return
    folder.mkdir(exist_ok=True)
    shutil.copy2(path, copy)
    for old in sorted(folder.glob(f"{path.stem}-????-??-??.json"))[:-keep]:
        old.unlink()


# --- Local HTTP server -----------------------------------------------------------
class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def end_headers(self):
        # without this the window may keep an old script next to a new page for hours after an update
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _json(self, code, data):
        body = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _ours(self):
        # DNS rebinding: another site can point its own name at 127.0.0.1, so only our own address counts
        port = self.server.server_address[1]
        return self.headers.get("Host") in (f"127.0.0.1:{port}", f"localhost:{port}")

    def do_GET(self):
        if not self._ours():
            return self._json(403, {"error": "Richiesta non ammessa"})
        url = urllib.parse.urlparse(self.path)
        q = {k: v[0] for k, v in urllib.parse.parse_qs(url.query).items()}
        try:
            if url.path == "/api/bars":
                if q["tf"] not in MT5_TF:
                    return self._json(400, {"error": "Timeframe non valido"})
                end = int(q["end"]) if q.get("end") else None
                limit = min(int(q.get("limit", PAGE)), 1000)
                return self._json(200, SOURCES[q["source"]][0](q["symbol"], q["tf"], end, limit))
            if url.path == "/api/quotes":
                return self._json(200, mt5_call("mt5_quotes", q["symbols"].split(",")[:100]))
            if url.path == "/api/account":
                return self._json(200, mt5_call("mt5_account", q.get("symbol")))
            if url.path == "/api/symbols":
                return self._json(200, mt5_call(SOURCES[q["source"]][1].__name__))
            if url.path == "/api/state":
                return self._json(200, load_state())
            if url.path == "/api/mt5":  # the page hides MT5 (source, account, orders) when off
                return self._json(200, {"on": USE_MT5})
            if url.path == "/api/tv":
                return self._json(200, tv_fetch(q.get("url", "")))
        except Refused as e:
            return self._json(400, {"error": str(e)})
        except Downloading as e:
            return self._json(503, {"error": str(e)})
        except Exception as e:  # shown in the page status bar
            return self._json(502, {"error": str(e)})
        return super().do_GET()

    def do_POST(self):
        # only our own page: another site open in the browser could post to 127.0.0.1 too. A cross-site JSON
        # post needs a preflight we never answer, and a browser always sends Origin on a cross-site post
        origin = self.headers.get("Origin")
        if (not self._ours() or self.headers.get("Content-Type") != "application/json"
                or origin not in (None, f"http://{self.headers['Host']}")):
            return self._json(403, {"error": "Richiesta non ammessa"})
        try:
            data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        except (TypeError, ValueError):
            return self._json(400, {"error": "Richiesta non valida"})
        try:
            if self.path == "/api/state":
                save_state(data)
                return self._json(200, {"ok": True})
            if self.path == "/api/order":
                return self._json(200, mt5_call("mt5_order", data, wait=None))
        except Refused as e:
            return self._json(400, {"error": str(e)})
        except Exception as e:
            return self._json(502, {"error": str(e)})
        return self._json(404, {"error": "not found"})


class Server(ThreadingHTTPServer):
    # Python's default queue is 5 waiting connections: the browser opens 6 at once for the page's scripts, and on a busy
    # PC the extra one was refused, so the page started without a script (draw.js, 12/12/2026; 40 at once: 4 of 200 refused)
    request_queue_size = 128


def start_server():
    server = Server(("127.0.0.1", PORT), partial(Handler, directory=str(WEB)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_address[1]}/"


def check():
    def sane(bars, name):
        assert bars, f"{name}: no bars"
        ts = [b["timestamp"] for b in bars]
        assert ts == sorted(ts) and len(set(ts)) == len(ts), f"{name}: unsorted or duplicate bars"
        assert all(b["low"] <= min(b["open"], b["close"]) <= max(b["open"], b["close"]) <= b["high"]
                   for b in bars), f"{name}: OHLC out of range"
        assert max(b - a for a, b in zip(ts, ts[1:])) < 5 * 864e5, f"{name}: hole of more than 5 days"
        return ts

    if WINDOWS:  # MT5 bars ending long before the last tick are old (numpy comes with MetaTrader5, Windows only)
        import numpy as np
        hours = {"time": np.arange(10) * 3600}  # 10 bars of 1h, the last one 9:00-10:00
        assert _stale(hours, "1h", 10 * 3600 + 601) and not _stale(hours, "1h", 10 * 3600 + 600)
        assert not _stale(hours, "1h", 9 * 3600 + 30) and not _stale(hours, "1h"), "mt5: fresh bars seen as old"
        print("ok mt5 old bars rule")
        assert mt5_call("_stale", hours, "1h") is False, "mt5 process: no answer"  # starts it, the terminal untouched
        print("ok mt5 process starts and answers")

    # waiting for the terminal (bars_synced), with made-up reads: nothing here touches MT5
    day = [{"timestamp": t * 86400000} for t in (1, 2, 60, 61)]
    assert bars_synced("HOLE", "1d", patience=.05, read=lambda: (day, True, None)) == day, "bars: a hole that stays is not taken"
    assert ("HOLE", "1d") in _synced and ("HOLE", "1d") not in _waited
    grow = iter([(day[2:], True, None)] + [(day[1:], True, None)] * 9)
    try:
        bars_synced("LOAD", "1d", patience=.05, read=lambda: next(grow))
        raise AssertionError("bars: a download still running is not told to the page")
    except Downloading:
        pass
    assert bars_synced("LOAD", "1d", patience=.05, read=lambda: (day, True, None)) == day, "bars: second request gets nothing"
    assert bars_synced("LIVE", "1m", limit=2, read=lambda: (day[:2], False, None)) == day[:2] and ("LIVE", "1m") not in _synced
    for told in (Downloading, RuntimeError):  # no bars at all: "downloading" once, then MT5's error
        try:
            bars_synced("NONE", "1d", patience=0, read=lambda: (None, True, "(-1, 'x')"))
            raise AssertionError("bars: no data and no error")
        except told as e:
            assert told is Downloading or "nessun dato" in str(e)
    print("ok bars wait: hole taken, download told once, live reads never wait")

    # Binance: the page asks it directly with the same endTime rule (fetchBarsNow), checked here
    for src, symbol in [("binance", "BTCUSDT")] + ([("mt5", mt5_symbols()[0]["name"])] if "--mt5" in sys.argv else []):
        fetch = binance_bars if src == "binance" else (lambda *a, **k: mt5_bars(*a, **k)[0])
        ts = sane(fetch(symbol, "1h"), src)
        older = sane(fetch(symbol, "1h", end_ms=ts[0]), src + " older page")
        assert older[-1] < ts[0], f"{src}: older page overlaps"
        print(f"ok {src} {symbol}: {len(ts)} + {len(older)} bars, last {datetime.fromtimestamp(ts[-1] / 1000, timezone.utc)}")

    if "--mt5" in sys.argv:  # the check touches the terminal only when asked
        a = mt5_account()
        assert a["mode"] in ("demo", "contest", "real") and a["currency"], "mt5 account: no type or currency"
        assert all(isinstance(a[k], float) for k in ("balance", "equity", "free", "profit")), "mt5 account: numbers missing"
        assert all(p["volume"] > 0 and p["open"] > 0 for p in a["positions"]), "mt5 account: position without size or price"
        print(f"ok mt5 account: {a['mode']} {a['currency']}, {len(a['positions'])} positions")
        if a["mode"] == "demo":  # order_check only: nothing is sent
            name = mt5_symbols()[0]["name"]
            q = mt5_account(name)["quote"]
            try:
                mt5_order({"symbol": name, "buy": True, "volume": q["vmax"] * 2})
                raise AssertionError("mt5 order: too many lots accepted")
            except Refused:
                pass
            try:
                pv = mt5_order({"symbol": name, "buy": True, "volume": q["vmin"]})
                assert pv["margin"] > 0 and pv["price"] > 0, "mt5 order: no margin or price"
                print(f"ok mt5 order check {name} {pv['volume']} lots: margin {pv['margin']:.2f} {pv['currency']}")
            except Refused as e:  # market closed, symbol not tradable: not a bug of ours
                print(f"-- mt5 order check {name} refused by MT5: {e}")
            try:
                mt5_order({"sltp": 1, "sl": 1})
                raise AssertionError("mt5 sltp: unknown ticket accepted")
            except Refused:
                print("ok mt5 sltp refuses an unknown position")
        # the server's way: in the MT5 process, with the answer and the exception class back
        assert mt5_call("mt5_symbols"), "mt5 process: no symbols"
        try:
            mt5_call("mt5_order", {"sltp": 1, "sl": 1}, wait=None)
            raise AssertionError("mt5 process: unknown ticket accepted")
        except Refused:
            print("ok mt5 calls in their own process")

    import http.client
    port = int(start_server().rstrip("/").rsplit(":", 1)[1])

    def answer(method, path, **headers):  # nothing here may pass: a passing POST would overwrite state.json
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c.request(method, path, body=b"{}" if method == "POST" else None, headers=headers)
        return c.getresponse().status
    evil, js = f"evil.example:{port}", "application/json"
    assert answer("GET", "/") == 200, "server: own page refused"
    assert answer("GET", "/api/state", Host=evil) == 403, "server: DNS rebinding read allowed"
    assert answer("POST", "/api/order", Host=evil, Origin=f"http://{evil}", **{"Content-Type": js}) == 403, "server: rebinding post allowed"
    assert answer("POST", "/api/order", Origin="http://evil.example", **{"Content-Type": js}) == 403, "server: cross-site post allowed"
    assert answer("POST", "/api/order", **{"Content-Type": "text/plain"}) == 403, "server: form post allowed"
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=5); c.request("GET", "/indicators.js")
    assert c.getresponse().getheader("Cache-Control") == "no-cache", "server: page files may be served stale"
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=5); c.request("GET", "/api/mt5")
    assert json.load(c.getresponse()) == {"on": USE_MT5}, "server: /api/mt5 does not say whether MT5 is on"
    print("ok server refuses other hosts and origins, says whether MT5 is on")

    # TradingView link: only its chart pages; drawings out of a made-up page (layout as a JSON string in JSON)
    for bad in ("http://it.tradingview.com/chart/x/", "https://tradingview.com.evil.example/chart/x/",
                "https://evil.example/?tradingview.com/chart/", "https://it.tradingview.com/accounts/",
                "https://u@it.tradingview.com/chart/x/", "file:///etc/passwd"):
        assert not _tv_ok(bad), f"tv: {bad} accepted"
    assert _tv_ok("https://it.tradingview.com/chart/XAUUSD/abc123/")
    line = {"type": "LineToolTrendLine", "zorder": -40, "state": {"symbol": "OANDA:XAUUSD", "text": "è \"x\""},
            "points": [{"time_t": 1000, "offset": 0, "price": 1.5}, {"time_t": 9000, "offset": -3, "price": 2}],
            "indexes": [{"time": 4600}, {"time": 5000}]}  # zone +3600: the second point is at 5000 - 3600
    other = {**line, "state": {"symbol": "OANDA:EURUSD"}}  # another symbol's, another pane's, another chart's: left out
    main = {"type": "MainSeries", "state": {"symbol": "OANDA:XAUUSD", "candleStyle": {
        "upColor": "#0006ff", "downColor": "#f23645", "borderUpColor": "#000000", "borderDownColor": "#000000", "drawWick": False,
        "wickUpColor": "#000000", "barColorsOnPrevClose": True}},
            "formattingDeps": {"pricescale": 1000}}
    charts = [{"panes": [{"sources": [main, line, other]}, {"sources": [line]}],
               "chartProperties": {"paneProperties": {"background": "rgba(219, 219, 219, 1)"}}}, {"panes": [{"sources": [main, line]}]}]
    page = json.dumps({"x": {"content": json.dumps({"charts": charts})}})
    got = tv_drawings("<script>" + page + "</script>")
    assert got["symbol"] == "OANDA:XAUUSD" and len(got["drawings"]) == 1, "tv: drawings not found"
    assert got["decimals"] == 3, f"tv: decimals {got['decimals']} from pricescale 1000"
    assert got["look"] == {"bg": "rgba(219, 219, 219, 1)", "up": "#0006ff", "down": "#f23645", "upBorder": "#000000",
                           "downBorder": "#000000", "upWick": None, "downWick": None, "prev": True}, f"tv: look {got['look']}"
    d = got["drawings"][0]
    assert d["type"] == "TrendLine" and d["state"]["text"] == "è \"x\"", "tv: type or text wrong"
    assert d["below"] is True and d["zorder"] == -40, "tv: a drawing under the candles there is not under them here"
    assert d["points"] == [{"time": 1000, "price": 1.5}, {"time": 1400, "price": 2}], f"tv: points {d['points']}"
    print("ok tv link: only tradingview.com/chart, drawings and times read")

    tick = type("Info", (), {"trade_tick_size": 0.05, "digits": 2})
    assert _on_tick(tick, "2650.123") == 2650.1 and _on_tick(tick, None) == 0, "orders: SL/TP not on the tick"
    print("ok SL/TP on the symbol's tick")

    with tempfile.TemporaryDirectory() as d:
        tmp = Path(d) / "state.json"
        save_state({"a": [1, "è"]}, tmp)
        assert load_state(tmp) == {"a": [1, "è"]}
        print("ok state round-trip")
        for day in range(1, 10):  # nine old days: only the newest seven stay, today's copy holds the day's first state
            (Path(d) / "backups").mkdir(exist_ok=True)
            (Path(d) / "backups" / f"state-2026-01-0{day}.json").write_text("{}")
        save_state({"b": 2}, tmp)
        save_state({"c": 3}, tmp)
        kept = sorted(p.name for p in (Path(d) / "backups").iterdir())
        today = f"state-{datetime.now():%Y-%m-%d}.json"
        assert len(kept) == 7 and today in kept and "state-2026-01-03.json" not in kept, kept
        assert load_state(Path(d) / "backups" / today) == {"a": [1, "è"]}, "backup is not the day's first state"
    print("ok daily backup")


if __name__ == "__main__":
    import multiprocessing
    multiprocessing.freeze_support()  # tradepoor.exe started as the MT5 process (mt5_call) runs that, not the app
    if "--check" in sys.argv:
        check()
    elif "--server" in sys.argv:
        print(start_server(), flush=True)
        threading.Event().wait()
    else:
        import webview
        # from source: own taskbar button, not grouped under "Python"; the shortcut must carry the same ID
        # (System.AppUserModel.ID) or the window can't be pinned. The .exe needs no ID: Windows groups by its path
        if WINDOWS and not getattr(sys, "frozen", False):
            import ctypes
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("tradepoor.grafici")
        w = webview.create_window("tradepoor", start_server(), width=1400, height=860, min_size=(900, 560),
                                  background_color="#0e1014")
        # the page saves 300 ms after a change: a close right after would lose it. This runs on the window's thread
        # (the page, its own process, goes on): tried, without it the last change was lost, with it saved
        # A save being written ends first: with a big state it takes longer than the wait (the lock is the save's)
        w.events.closing += lambda: (time.sleep(0.5), _state_lock.acquire(timeout=5))

        def title_bar(dark):  # the page calls this: the title bar follows the page's theme, not Windows'
            from webview.platforms.winforms import DwmSetWindowAttribute
            DwmSetWindowAttribute(w.native.Handle.ToInt32(), 20, int(bool(dark)))  # 20: immersive dark mode
        if WINDOWS:  # the Mac draws its own title bar
            w.expose(title_bar)
        # the page's own full screen (requestFullscreen) only fills the window: the title bar and the Windows taskbar
        # stayed (Francesco 13/12/2026). This one covers the whole screen
        w.expose(w.toggle_fullscreen)
        webview.start(icon=str(Path(__file__).parent / "web" / "icon.ico"))
        mt5_stop()  # the page has saved while closing (closing event above)
        os._exit(0)  # without waiting for server threads or an MT5 call still running
