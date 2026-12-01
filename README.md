[![make.fun](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/yamamoto78/btc-scalp-race-4h-2/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/yamamoto78/btc-scalp-race-4h-2/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000)

# Scalp Rider — BTC 4h Scalp Race Bot

A trading bot for the make.fun "BTC scalp race on 1-minute bars" competition
(`btc-race-4h-20261201-1000`). It trades Coinbase Wrapped BTC (cbBTC) against
USDC on 1-minute bars, starting from $1,000 of paper money, aiming for the
highest net PnL over the 4-hour race window.

## Strategy

Ride short 5-bar momentum bursts. The bot enters when the close is up at
least 20 bps over the last 5 closes, holds a $600 position built in $100
slices (each slice is its own filled order, so every cycle counts several
trades toward the race's 20-trade bar), and exits at +90 bps take-profit,
-60 bps stop-loss, or after 75 bars held.

The exit dribbles out in $100 slices, one per bar, instead of selling the
whole position at one open: a $600 sell at a single open pays about 7 bps of
pool price impact, while $100 slices pay about 1 bp each. If the price comes
back inside the band mid-exit, the exit stops and the bot rebuilds toward
$600.

A pace filler keeps the trade count up: whenever filled orders fall behind
20 trades per 240 bars (times 1.3 for margin), the entry bar drops to a
12 bps 5-bar rise, so the bot still reaches 20+ trades even in a quiet or
falling window.

All decisions use integer (bigint) math on raw prices — no floats, no wall
clock, no network — so two runs on the same data produce identical orders.

## Dev-window results (frozen 24h dev window, 1,440 bars)

Graded locally with the kit CLI (two executions, reproduced byte for byte):

- Net PnL: **+$16.085250 USDC** (+1.61% return)
- Trades: **172** (about 28.7 per 240 bars — above the 20-trade bar)
- Win rate: **69.23%**
- Max drawdown: **1.58%** (limit 25%)
- Fees: $6.487784 USDC
- Net PnL at 2x fees: **+$9.587425 USDC**
- Exposure: 36.4%, Sharpe (per bar): 0.03
- Rejected orders: 0; guardrails met

## Layout

- `main.ts` — the bot (Node 22, standard library only plus the vendored shim)
- `vendor/makefun-bars.ts` — the kit's `agent-fun/bars-replay/v1` shim, copied byte for byte
- `README.md` — this file
- `LICENSE` — MIT

## Grade

From the kit directory:

```sh
node cli/makefun.mjs grade-local --kit . --bot <path-to-this-repo> --driver process --worktree
```
