# Open Backtesting Engine for Traders

Run a trading strategy on historical candles, inspect fills and compare parameter sets from a local browser or the command line. Start with the included moving-average crossover and synthetic bars. No market data account is needed for the example.

## Quick start

Use Node.js 24 and npm. Run these commands from a terminal.

~~~sh
git clone https://github.com/neeravyadav99-sudo/open-backtesting-engine-for-traders.git
cd open-backtesting-engine-for-traders
npm ci
npm run build
npm start
~~~

Open [the dashboard](http://127.0.0.1:3000). Keep the server local and use only trusted scripts and files. To change ports, run `npm run serve -- --port 3001`.

## Try the CLI

~~~sh
npm run analyze-pine -- --pine strategies/example-pine.pine
npm run backtest -- --source sample --strategy pine:auto --pine strategies/example-pine.pine
npm run optimize -- --source sample --strategy preset:hull-suite --params configs/hull-suite-grid.json
~~~

For your own candles, replace the sample source with `--source csv --csv path/to/candles.csv`. Use time, open, high, low, close and volume columns. Check the symbol, time zone, warm-up history, tick size, point value, quantity step, fees and slippage before comparing runs. Sample results demonstrate execution only.

## Inside the engine

- [Runtime](src/runtime/backtest.mjs) simulates orders, fills, costs and equity. [Run context](src/runtime/runContext.mjs) records inputs and data fingerprints.
- [Pine adapter](src/runtime/genericPineStrategy.mjs) interprets a subset of Pine Script. [Strategy routing](src/runtime/strategies.mjs) also includes specialized presets. Check the selected route before relying on results.
- [Optimizer](src/runtime/optimizer.mjs) evaluates parameter grids. Reserve separate data to check for overfitting.
- [Trade reconciliation](src/research/reconcileTradingViewParity.mjs) compares exported trades. Supply your own exports.
- [Local server](src/server.mjs) powers the [web UI](public/). The [TypeScript example](src/index.ts) runs separately with `node dist/index.js` after building.

## Limits and testing

This independent project does not implement the full Pine language. Multi-timeframe requests, complex control flow and intrabar execution can differ from TradingView. The strict profile checks a limited feature set. It cannot guarantee matching trades. A known accounting caveat affects open positions where metrics.accountEquity may omit entry commission. Check the last equityCurve value as well.

Run `npm test` for capability checks, execution and accuracy regressions, local API tests and chart-data CLI validation. Some tests intentionally trigger rejected requests. External providers can change and may require credentials or permission. No private trading history, provider datasets or personal strategy sources are bundled.

When reporting a mismatch, include a minimal strategy, synthetic or redistributable candles, execution settings and the first differing trade. Remove keys and personal data before posting.

[MIT license](LICENSE)
