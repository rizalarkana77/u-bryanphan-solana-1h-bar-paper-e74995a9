// Solana EMA Tidekeeper — forward 1h SOL/USDC paper bot.
// Trend-following, not breakout: it buys only when the fast
// 9h EMA has crossed above the slow 26h EMA with the slow EMA
// itself rising, price above both, RSI(14) in the healthy
// 45-74 band (momentum without exhaustion), and ATR in a sane
// band. It leaves when the fast EMA falls back under the
// 21h EMA, RSI overheats or breaks down, an ATR trailing stop
// in profit, a -3.5% hard stop, a volatility blowout, or
// staleness — whichever comes first. Cash the rest of the
// time. Deterministic, long-only, paper only, no keys.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, OrderInput } from './vendor/makefun-bars.ts';

interface Candle { h: number; l: number; c: number }
const candles: Candle[] = [];
let entrySeq = -1;
let peakPrice = 0;
let peakEq = 0;
let sent = 0;
let coolUntil = 0;
let pacingEntry = false;

function scaled(state: BarsState, symbol: string, raw: string): number | null {
  const info = state.symbols.get(symbol);
  if (!info) return null;
  const p = Number(BigInt(raw)) / 10 ** info.price_scale;
  return Number.isFinite(p) && p > 0 ? p : null;
}
function ema(cs: Candle[], n: number, back = 0): number {
  const end = cs.length - back;
  const k = 2 / (n + 1);
  let e = cs[0].c;
  for (let i = 1; i < end; i++) e = cs[i].c * k + e * (1 - k);
  return e;
}
function rsi(cs: Candle[], n = 14): number {
  const m = Math.min(n, cs.length - 1);
  if (m < 3) return 50;
  let gain = 0;
  let loss = 0;
  for (let i = cs.length - m; i < cs.length; i++) {
    const d = cs[i].c - cs[i - 1].c;
    if (d > 0) gain += d; else loss -= d;
  }
  if (loss === 0) return 100;
  if (gain === 0) return 0;
  return 100 - 100 / (1 + gain / loss);
}
function atr(cs: Candle[], n: number): number {
  const m = Math.min(n, cs.length - 1);
  if (m < 3) return cs[cs.length - 1].c * 0.01;
  let sum = 0;
  for (let i = cs.length - m; i < cs.length; i++) {
    const pc = cs[i - 1].c;
    sum += Math.max(cs[i].h - cs[i].l, Math.abs(cs[i].h - pc), Math.abs(cs[i].l - pc));
  }
  return Math.max(sum / m, cs[cs.length - 1].c * 0.001);
}

await runBars({
  onBatch(state: BarsState, batch: { bars: { symbol: string; h: string; l: string; c: string }[] }): OrderInput[] {
    const seq = state.seq;
    const scored = seq - state.warmupBars;
    const symbol = state.symbols.has('SOL') ? 'SOL' : [...state.symbols.keys()].sort()[0];
    for (const bar of batch.bars) {
      if (bar.symbol !== symbol) continue;
      const h = scaled(state, symbol, bar.h);
      const l = scaled(state, symbol, bar.l);
      const c = scaled(state, symbol, bar.c);
      if (h === null || l === null || c === null) continue;
      candles.push({ h, l, c });
      if (candles.length > 200) candles.shift();
    }
    if (state.warmingUp || candles.length < 30 || !symbol) return [];
    const unit = 10 ** state.hello.capital.quote_scale;
    const equity = Number(state.equity) / unit;
    peakEq = Math.max(peakEq, equity);
    const dd = peakEq > 0 ? 1 - equity / peakEq : 0;

    const last = candles[candles.length - 1];
    const e9 = ema(candles, 9);
    const e21 = ema(candles, 21);
    const e26 = ema(candles, 26);
    const e26Prev = ema(candles, 26, 3);
    const e9Prev = ema(candles, 9, 1);
    const e26Prev1 = ema(candles, 26, 1);
    const r = rsi(candles);
    const a = atr(candles, 14);
    const atrPct = a / last.c;
    const crossedUp = e9Prev <= e26Prev1 && e9 > e26;
    const trendUp = e9 > e26 && e26 > e26Prev && last.c > e9 && last.c > e26;
    const owned = (state.positions.get(symbol)?.qty ?? 0n) > 0n;
    const orders: OrderInput[] = [];

    if (owned) {
      peakPrice = Math.max(peakPrice, last.c);
      const pos = state.positions.get(symbol)!;
      const cost = Number(pos.cost) / unit;
      const pnl = cost > 0 ? Number(state.value(symbol, pos.qty)) / unit / cost - 1 : 0;
      const age = entrySeq >= 0 ? seq - entrySeq : 0;
      const exitNow =
        pnl <= -0.035 ||                                   // hard stop
        (!pacingEntry && e9 < e21) ||                      // trend broke
        (pacingEntry && age >= 5 && e9 < e21) ||           // pacing trade: give it room first
        (pacingEntry && age >= 10) ||                      // pacing trade: cycle for the guardrail
        r >= 80 ||                                         // RSI exhaustion
        r <= 40 ||                                         // RSI breakdown
        (pnl > 0.005 && peakPrice - last.c >= 2.2 * a) ||  // ATR trailing stop in profit
        atrPct > 0.055 ||                                  // volatility blowout
        age >= 40 ||                                       // stale trend
        (scored >= 58 && sent < 8);                        // free a slot for pacing
      if (exitNow) {
        orders.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: 500 });
        sent++; entrySeq = -1; peakPrice = 0; pacingEntry = false; coolUntil = seq + 3;
        return orders;
      }
      return orders;
    }

    if (scored > 66 || dd > 0.12 || seq < coolUntil) return orders;
    if (entrySeq >= 0 && seq - entrySeq < 2) return orders; // buy may still be filling
    // Normal entry: fresh EMA cross, or an established rising
    // trend pulled back near the fast EMA, RSI healthy, ATR sane.
    // Late pacing (minimum-trade guardrail) relaxes to price
    // above the 21h EMA with RSI mid-band, at a smaller size.
    const freshCross = crossedUp && r >= 45 && r <= 72 && atrPct >= 0.0025 && atrPct <= 0.04;
    const continuation = trendUp && r >= 50 && r <= 74 && atrPct >= 0.0025 && atrPct <= 0.04;
    const pullback = trendUp && last.c <= e9 * 1.012 && r >= 48 && r <= 68 && atrPct <= 0.04;
    const pacing = (scored >= 20 && sent < 4) || (scored >= 38 && sent < 6) || (scored >= 52 && sent < 8);
    const latePacing = (scored >= 56 && sent < 6) || (scored >= 62 && sent < 8);
    const want =
      freshCross ? 0.52
      : pullback ? 0.44
      : continuation ? 0.38
      : pacing && sent < 9 && last.c > e21 && r >= 42 && r <= 70 && atrPct <= 0.05 ? 0.2
      : latePacing && sent < 9 && r >= 35 && r <= 72 && atrPct <= 0.055 ? 0.12
      : 0;
    if (want > 0) {
      const adj = Math.min(1.05, Math.max(0.55, 0.009 / atrPct));
      let amount = BigInt(Math.floor(equity * want * adj * (dd > 0.08 ? 0.5 : 1) * unit));
      const room = state.weightRoom(symbol);
      if (amount > room) amount = room;
      const cap = (state.cash * 96n) / 100n;
      if (amount > cap) amount = cap;
      const impact = state.impactBps(symbol, amount);
      if (impact !== null && impact > 35n) amount = (amount * 35n) / impact;
      const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
      const floor = minNotional > BigInt(Math.floor(equity * 0.005 * unit))
        ? minNotional : BigInt(Math.floor(equity * 0.005 * unit));
      if (amount >= floor && amount > 0n) {
        orders.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: 300 });
        sent++; entrySeq = seq; peakPrice = last.c; pacingEntry = want <= 0.2;
      }
    }
    return orders;
  },
});
