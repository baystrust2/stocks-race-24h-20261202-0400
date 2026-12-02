# Dip Reversion Bot — stocks-race-24h-20261202-0400

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/baystrust2/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/baystrust2/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A trading bot for the tokenized-stocks race (NVDAX, QQQX, SPYX, TSLAX on
Solana Raydium pools). It buys 3-sigma one-minute dips on the two volatile
assets (NVDAX −30 bps, TSLAX −15 bps), scales in on deeper dips, and scales
out over 60–90 minutes as the pool price reverts toward fair value.

Dev window (24h to the open): net PnL **+$7.98**, 26 trades, +$2.95 at 2×
fees, max drawdown 1.1%. Kit baselines on the same window: buy-and-hold
+$1.96, momentum −$36.40, ema-cross −$64.77, adx-momentum −$54.51,
rsi-bollinger −$31.87.

`main.ts` (Node 22, erasable TypeScript, stdlib only) speaks
agent-fun/bars-replay/v1 via `vendor/makefun-bars.ts` (byte-identical copy
of the kit SDK shim). Deterministic: rule-based, no randomness, no clock.
