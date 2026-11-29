# tradepoor

Grafici di mercato gratuiti, da guardare e disegnare, per MetaTrader 5. App per Windows e Mac (sul Mac senza
MetaTrader 5), senza account e senza chiavi.
*Free market charts you can draw on, for MetaTrader 5. Windows and Mac app (no MetaTrader 5 on Mac), no account,
no keys. Interface in Italian.*

## Cosa fa
- Pensata per chi fa trading di CFD e future con MetaTrader 5: grafici dal vivo del tuo broker, conto, posizioni e
  ordini (solo demo) dal terminale MT5 aperto sul PC.
- Anche Binance Spot e Futures, Hyperliquid e Lighter (dati pubblici, senza chiave): crypto, indici, forex, oro, azioni.
- 61 strumenti da disegno, con calamita, annulla e preferiti.
- 39 indicatori, tra cui FVG su più timeframe, livelli e sessioni, struttura, liquidità, volume profile.
- Schede, watchlist, avvisi, replay, confronto tra simboli, schermo diviso, tema chiaro e scuro.
- Foto del grafico, esportazione CSV, esportazione e importazione dei disegni.

## Come si usa
**Installa** (Windows 10 o 11): apri [Releases](https://github.com/francescomposto/tradepoor/releases/latest),
scarica `tradepoor-setup.exe` e aprilo. Non chiede la password di amministratore; si disinstalla da Impostazioni →
App. Le tue schede restano in `%APPDATA%\tradepoor`.

**Senza installare**: scarica `tradepoor-windows.zip`, tasto destro → "Estrai tutto", poi apri `tradepoor.exe`
nella cartella estratta.

L'app non è ancora firmata, quindi Windows avvisa. Se compare "Windows ha protetto il PC": "Ulteriori informazioni"
→ "Esegui comunque". Se invece Windows la blocca senza scelta, sul PC è acceso il "Controllo intelligente delle app":
in quel caso aspetta la versione firmata (in arrivo) o usa l'app dal codice, qui sotto.

Per fissarla sulla barra delle applicazioni: menu Start → tasto destro su "tradepoor" → "Aggiungi alla barra delle
applicazioni".

**Mac** (chip Apple M1 o successivi): scarica `tradepoor-mac.zip`, aprilo e trascina `tradepoor` in Applicazioni.
L'app non è firmata da Apple: al primo avvio il Mac la blocca. Vai in Impostazioni di Sistema → Privacy e sicurezza
→ "Apri comunque", poi conferma. Sul Mac non c'è MetaTrader 5 (il pacchetto esiste solo per Windows): restano
Binance, Hyperliquid e Lighter. Le tue schede restano in `~/Library/Application Support/tradepoor`.

**Dal codice** (Windows o Mac, Python 3.12):
```
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python app.py
```
Sul Mac: `.venv/bin/pip` e `.venv/bin/python` al posto di `.venv\Scripts\...`.
- MetaTrader 5 si collega da solo al terminale già aperto (qualunque broker); l'app non lo apre mai.
  Al primo avvio si apre sui suoi simboli. `--no-mt5`: non toccare MetaTrader 5.
- `--server`: solo il server locale, poi apri l'indirizzo stampato nel browser.
- `--check`: controllo automatico.

Con MetaTrader 5 gli ordini partono solo su un **conto demo** e chiedono conferma a ogni invio.

## Avvertenza
È uno strumento per guardare i grafici, non un consiglio di investimento. Nessuna garanzia: usalo a tuo rischio.

## Come è costruita
`tradepoor.exe`, gli zip per Windows e Mac e `tradepoor-setup.exe` sono costruiti da GitHub Actions a partire da questo codice
([build.yml](.github/workflows/build.yml)), mai sul PC di qualcuno.

## Code signing policy
Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by
[SignPath Foundation](https://signpath.org) *(application in progress: until it is granted, releases are unsigned)*.
- Committers and reviewers: [Francesco Composto](https://github.com/francescomposto)
- Approvers: [Francesco Composto](https://github.com/francescomposto)

Only the files built from this repository are signed. Every signed release is approved by hand.

## Privacy
This program will not transfer any information to other networked systems unless specifically requested by the
user or the person installing or operating it. In detail:
- MetaTrader 5: the app talks only to the MT5 terminal already open on the same PC; the terminal talks to your broker.
- Binance: market prices are downloaded from Binance's public servers (no account, no key) when a Binance symbol is
  open or in the watchlist. [Binance privacy policy](https://www.binance.com/en/privacy).
- Hyperliquid and Lighter: market prices are downloaded from their public servers (no account, no key) when one of
  their symbols is open, in the watchlist or in the symbol search.
- TradingView: a shared chart link is read only when you paste it. [TradingView privacy policy](https://www.tradingview.com/privacy-policy/).
- No analytics, no account, no telemetry. Settings and drawings stay on your computer: `%APPDATA%\tradepoor` on
  Windows, `~/Library/Application Support/tradepoor` on Mac.

## Licenza
MIT, vedi [LICENSE](LICENSE).
Usa [KLineChart](https://github.com/klinecharts/KLineChart) 10.1.1 (Apache-2.0) e parti adattate da
[KLineChart Pro](https://github.com/klinecharts/pro) 0.1.1 (Apache-2.0, modifiche descritte in `web/overlays.js`);
l'app per il computer usa [pywebview](https://github.com/r0x0r/pywebview) (BSD-3) e il pacchetto
[MetaTrader5](https://pypi.org/project/MetaTrader5/) (MIT). Non è collegato a TradingView, Binance o MetaQuotes.
