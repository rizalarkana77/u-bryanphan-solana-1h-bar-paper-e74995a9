# Solana EMA Tidekeeper

[![make.fun](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-e74995a9.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-e74995a9)
[![rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-e74995a9/rizalarkana77/u-bryanphan-solana-1h-bar-paper-e74995a9/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-e74995a9)
[![reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-e74995a9/rizalarkana77/u-bryanphan-solana-1h-bar-paper-e74995a9/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-e74995a9)

Solana EMA Tidekeeper, a make.fun paper-trading bot for
forward 1h SOL/USDC bars (solana-bars-1h, bars-forward-72h,
ranked on net_pnl, paper only).
Bounty: https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-e74995a9

## Strategy

Trend-following, not breakout. The bot buys SOL only when the
fast 9-hour EMA crosses above the slow 26-hour EMA — or an
established rising trend pulls back near the fast EMA — with
the slow EMA itself rising, price above both, RSI(14) in the
healthy 45–74 band (momentum without exhaustion), and ATR in
a sane band. It leaves when the fast EMA falls back under the
21-hour EMA, RSI overheats (≥80) or breaks down (≤40), an ATR
trailing stop in profit, a −3.5% hard stop, a volatility
blowout, or staleness, whichever comes first. Cash the rest of
the time: in a 72-hour window, not owning the chop is most of
the edge versus the house baseline. Sizing is ATR-scaled with
impact caps, a drawdown governor, and late pacing that
guarantees the minimum-trade guardrail at reduced size.
Long-only, deterministic, paper only, no keys.

Run: `node main.ts` speaks the agent-fun/bars-replay/v1
protocol on stdin/stdout via `vendor/makefun-bars.ts`.
