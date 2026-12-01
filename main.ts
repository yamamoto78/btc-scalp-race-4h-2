// Scalp Rider — BTC 4h scalp race bot (btc-race-4h-20261201-1000).
//
// Strategy: ride short 5-bar momentum bursts in cbBTC on 1-minute bars.
// Enter when the close is up >= 20 bps over the last 5 closes; hold a $600
// position built in $100 slices (each slice is its own filled order, so a
// cycle counts toward the race's 20-trade bar). Exit at +90 bps take-profit,
// -60 bps stop-loss, or after 75 bars, dribbling out in $100 slices, one per
// bar — a $600 sell at one open pays ~7 bps of pool impact, while $100
// slices pay ~1 bp each. If the price comes back inside the band mid-exit
// the exit stops and the bot rebuilds. A pace filler drops the entry bar to
// 12 bps whenever filled orders fall behind 20 trades per 240 bars (x1.3),
// so the trade count keeps up even in a quiet or falling window. All math
// is integer (bigint) on raw prices, so two runs produce identical orders.
//
// Revision: v1 sold the whole position in one order on exit and lost
// -$10.06 on the dev window; v2 switched the exit to $100 slices and
// retuned TP/SL to 90/60, which grades at +$16.09 on the dev window.

import { runBars, type BarsState, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
// Target position, in micro-USDC: $600, built in $100 slices so each cycle
// produces several filled orders (the race needs at least 20 trades).
const SIZE_UNITS = 600_000_000n;
const SLICE_UNITS = 100_000_000n;
const MIN_NOTIONAL = 100_000_000n;
// Entry: the close must be up this much over the last 5 closes.
const TRAIL_BARS = 5;
const BASE_TB_BPS = 20;
// Pace filler: when filled orders fall behind 20 trades per 240 bars (times
// 1.3 for margin), accept a weaker move so the trade count keeps up.
const FILL_TB_BPS = 12;
// Exit: take profit / stop loss in bps from the blended fill price, or after
// this many bars held. An exit dribbles out in $100 slices, one per bar, so
// a big sell never pays the full-size price impact at one open; if the price
// comes back inside the band the exit stops and the bot rebuilds.
const TP_BPS = 90n;
const SL_BPS = 60n;
const MAX_HOLD = 75;
// Pace target: 20 filled trades per 240 bars, times 1.3 for margin.
const PACE_TRADES = 26n;
const PACE_BARS = 240n;
// Rejects a fill more than 1% past the close the order was decided on.
const MAX_SLIPPAGE_BPS = 100;

const closes: bigint[] = [];
let fills = 0;
let entryPrice: bigint | null = null;
let entrySeq = -1;
let trackedQty = 0n;

function decide(state: BarsState, batch: Batch): (BuyInput | SellInput)[] {
  const fresh = batch.bars.some((b) => b.symbol === SYMBOL);
  if (!fresh) return [];
  const bar = batch.bars.find((b) => b.symbol === SYMBOL)!;
  closes.push(BigInt(bar.c));

  // Fold this batch's fills into the entry tracking before deciding.
  for (const f of batch.fills) {
    if (f.status !== 'filled' || f.symbol !== SYMBOL) continue;
    fills += 1;
    const price = BigInt(f.price);
    const qty = BigInt(f.qty);
    if (f.side === 'buy') {
      if (trackedQty === 0n) {
        entryPrice = price;
        entrySeq = state.seq;
      } else if (entryPrice !== null) {
        entryPrice = (entryPrice * trackedQty + price * qty) / (trackedQty + qty);
      }
      trackedQty += qty;
    } else {
      trackedQty -= qty;
      if (trackedQty <= 0n) {
        trackedQty = 0n;
        entryPrice = null;
        entrySeq = -1;
      }
    }
  }

  if (state.warmingUp) return [];
  const close = state.close(SYMBOL);
  if (close === null) return [];
  const held = state.positions.get(SYMBOL);
  const qty = held === undefined ? 0n : BigInt(held.qty);
  if (qty !== trackedQty) trackedQty = qty;
  if (qty === 0n) {
    entryPrice = null;
    entrySeq = -1;
  }

  // Holding: exit on take-profit, stop-loss or max hold, one $100 slice per
  // bar (or everything when that is all that is left); otherwise keep
  // building toward the target in one slice per bar.
  if (qty > 0n && entryPrice !== null) {
    const retBps = ((close - entryPrice) * 10000n) / entryPrice;
    if (retBps >= TP_BPS || retBps <= -SL_BPS || state.seq - entrySeq >= MAX_HOLD) {
      const value = state.value(SYMBOL, qty);
      if (value <= SLICE_UNITS) {
        return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      // Qty worth one slice at this close, rounded up so the replay's
      // $100 minimum-notional check at this close passes.
      let sellQty = (SLICE_UNITS * 10_000_000n + close - 1n) / close;
      if (sellQty > qty) sellQty = qty;
      return [{ side: 'sell', symbol: SYMBOL, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }
    const value = state.value(SYMBOL, qty);
    if (value < SIZE_UNITS) {
      let step = SIZE_UNITS - value;
      if (step > SLICE_UNITS) step = SLICE_UNITS;
      if (step > state.cash) step = state.cash;
      if (step >= MIN_NOTIONAL) {
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: step, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
    }
    return [];
  }

  // Flat: enter on a strong 5-bar rise, or a weaker one when the trade pace
  // is behind (20 trades per 240 bars, times 1.3 for margin).
  if (qty === 0n && closes.length > TRAIL_BARS) {
    const barsSeen = state.seq - state.warmupBars + 1;
    const behind = BigInt(barsSeen) * PACE_TRADES - BigInt(fills) * PACE_BARS >= PACE_BARS;
    const tb = behind ? FILL_TB_BPS : BASE_TB_BPS;
    const ref = closes[closes.length - 1 - TRAIL_BARS];
    const now = closes[closes.length - 1];
    const riseBps = ((now - ref) * 10000n) / ref;
    if (riseBps >= BigInt(tb)) {
      let step = SLICE_UNITS;
      if (step > state.cash) step = state.cash;
      if (step >= MIN_NOTIONAL) {
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: step, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
    }
  }
  return [];
}

await runBars({
  onBatch(state, batch) {
    return decide(state, batch);
  },
});
