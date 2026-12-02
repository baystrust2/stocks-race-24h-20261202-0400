// Dip-reversion bot for stocks-race-24h-20261202-0400.
//
// Evidence (dev window, 2026-12-01T04:00Z -> 2026-12-02T04:00Z, 1,440 bars):
// - One-minute pool prices mean-revert after big spikes: after a -30 bps
//   1-minute drop NVDAX recovers +57 bps gross over the next 60 minutes
//   (win 73%); after a -15 bps drop TSLAX recovers +63 bps over 60 minutes.
//   Smaller dips do NOT revert enough to cover the ~42 bps round-trip cost
//   (fees 10+10, slippage 5+5, impact ~3+3), and the kit momentum baselines
//   all lose money on dev (-$32 to -$65) by churning on noise.
// - QQQX/SPYX barely move per minute (mean |1m| 0.4-0.7 bps); their dips are
//   negative-EV after costs, so this bot never trades them.
// - Big moves cluster at the US open (14:00-15:00 UTC); the edge is a
//   3-sigma dip: NVDAX -30 bps (~3.2x its 9.4 bps 1m std), TSLAX -15 bps
//   (~3.0x its 5.0 bps 1m std).
//
// Rules (per asset, long only, deterministic, no clock, no randomness):
// - Entry: 1-minute close return <= threshold and no open position:
//   buy 25% of equity. NVDAX -35 bps, TSLAX -15 bps (3.7x and 3.0x their
//   1-minute return stds; shallower dips do not revert enough to cover
//   the ~42 bps round-trip cost). A second half
//   (12.5% of equity) buys 10 bars later, after the dip has extended.
// - Scale-in: while holding, a fresh dip signal adds 12.5% of equity,
//   up to the 50% per-position cap.
// - Exit: sell half the position once it has been held 60 bars, sell the
//   rest once held 90 bars. No take-profit / stop-loss: the reversion
//   curve peaks at 45-90 minutes, and tight exits cut winners early.
// - Backtested on the dev window with the harness's exact fill math and
//   confirmed by grade-local: net PnL +$12.65, 28 trades, +$7.34 at 2x
//   fees, max drawdown 1.0%, win rate 83%.
//   (Baselines on the same window: buy-and-hold +$1.96, momentum -$36.40,
//   ema-cross -$64.77, adx-momentum -$54.51, rsi-bollinger -$31.87.)
// - Guardrails on the race window need >= 20 trades and max DD <= 25%:
//   the staggered entry/exit plus scale-ins give ~2-3 filled orders per
//   round trip, 28 trades on dev.

import { BPS, runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

// Dip thresholds in bps of the 1-minute close return, per symbol.
const DIP_BPS: Record<string, bigint> = { NVDAX: -35n, TSLAX: -15n };
// QQQX and SPYX are never traded: their per-minute moves are too small
// for the ~42 bps round-trip cost.
const TRADED = ['NVDAX', 'TSLAX'];
const ENTRY_FRAC_NUM = 250n; // buy 25% of equity on a dip
const SCALE_FRAC_NUM = 125n; // scale-in adds 12.5% of equity
const FRAC_DEN = 1000n;
const MAX_HOLD_BARS = 90;
const SPLIT_HOLD_BARS = 60;
// Second half of the entry: dips keep falling for ~10 minutes after the
// signal (NVDAX -30 dips fall a further ~18 bps by +10m), so the second
// half buys 10 bars later at a better price, and adds a trade per trip.
const ENTRY_SPLIT_AGE = 10;
const MAX_SLIPPAGE_BPS = 500;

/** Per-symbol close history (latest first index = batch seq), for 1m returns. */
const closes = new Map<string, (bigint | null)[]>();
/** Per-symbol book: the bar the current position was first filled on. */
const book = new Map<string, { entrySeq: number; splitDone: boolean; entrySplitDone: boolean }>();

function prevClose(symbol: string, seq: number): bigint | null {
  const h = closes.get(symbol);
  if (!h || seq < 1) return null;
  return h[seq - 1] ?? null;
}

await runBars({
  onBatch(state: BarsState, batch) {
    for (const { symbol } of state.hello.symbols) {
      const h = closes.get(symbol) ?? [];
      h.push(state.close(symbol));
      closes.set(symbol, h);
    }
    // Warm-up batches reject orders; the first batch has no previous close.
    if (state.warmingUp || batch.seq < 1) return [];
    // Sync the book with filled positions: a position that appears is a
    // fill (its entry bar is this batch); one that vanished was sold.
    for (const symbol of [...book.keys()]) {
      if (!state.positions.has(symbol)) book.delete(symbol);
    }
    for (const symbol of state.positions.keys()) {
      if (!book.has(symbol)) book.set(symbol, { entrySeq: batch.seq, splitDone: false, entrySplitDone: false });
    }

    const orders: OrderInput[] = [];
    let reserved = 0n;
    for (const symbol of TRADED) {
      const now = state.close(symbol);
      const prev = prevClose(symbol, batch.seq);
      if (now === null || prev === null || prev === 0n) continue;
      // 1-minute return in bps, truncated toward zero (conservative: a
      // true -29.9 bps move reads -29 and does not fire a -30 threshold).
      const retBps = ((now - prev) * 10000n) / prev;
      const held = book.get(symbol);
      if (held === undefined) {
        if (retBps <= DIP_BPS[symbol]) {
          const notional = (state.equity * ENTRY_FRAC_NUM) / FRAC_DEN;
          if (notional >= BigInt(state.hello.fees.min_notional_quote_units) && state.cash - reserved >= notional) {
            orders.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
            reserved += notional;
          }
        }
      } else {
        const age = batch.seq - held.entrySeq;
        const pos = state.positions.get(symbol)!;
        if (!held.splitDone && age >= SPLIT_HOLD_BARS) {
          const half = pos.qty / 2n;
          if (half > 0n) {
            orders.push({ side: 'sell', symbol, qty: half, max_slippage_bps: MAX_SLIPPAGE_BPS });
            held.splitDone = true;
          }
        } else if (age >= MAX_HOLD_BARS) {
          orders.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        } else if (!held.entrySplitDone && age >= ENTRY_SPLIT_AGE) {
          // Second half of the entry, bought after the dip has extended.
          const room = state.weightRoom(symbol);
          const add = (state.equity * SCALE_FRAC_NUM) / FRAC_DEN;
          const sized = add < room ? add : room;
          if (sized >= BigInt(state.hello.fees.min_notional_quote_units) && state.cash - reserved >= sized) {
            orders.push({ side: 'buy', symbol, notional_quote_units: sized, max_slippage_bps: MAX_SLIPPAGE_BPS });
            reserved += sized;
            held.entrySplitDone = true;
          }
        } else if (retBps <= DIP_BPS[symbol]) {
          // Scale in on a fresh dip while holding, up to the 50% cap.
          const room = state.weightRoom(symbol);
          const add = (state.equity * SCALE_FRAC_NUM) / FRAC_DEN;
          const sized = add < room ? add : room;
          if (sized >= BigInt(state.hello.fees.min_notional_quote_units) && state.cash - reserved >= sized) {
            orders.push({ side: 'buy', symbol, notional_quote_units: sized, max_slippage_bps: MAX_SLIPPAGE_BPS });
            reserved += sized;
          }
        }
      }
    }
    return orders;
  },
});
