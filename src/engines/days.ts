// Day by day view of the current cycle: what was spent, what is due, and which days were never logged.
import type { NexusData, DateStr, ID } from '../types.js';
import type { Satang } from '../money.js';
import { addDays, cycleFor, type DateRange } from '../dates.js';
import { isEverydayExpense, live } from './ledger.js';
import { calculateRunway } from './runway.js';
import { billsInCycle, calculateSafeToSpend, type UpcomingBill } from './safe-to-spend.js';

export type DayState = 'logged' | 'quiet' | 'missed' | 'today' | 'future' | 'before_start';

export interface DaySummary {
  date: DateStr;
  spent: Satang;                       // everyday spending: no bills, goal money or goal purchases
  byCategory: Record<ID, Satang>;      // same transactions as `spent`
  billsDue: UpcomingBill[];
  state: DayState;
}

/** Full height of the daily chart: the 80th percentile of the days so far, rounded up to ฿100, at least ฿200.
 *  One expensive day then does not flatten all the others. The daily allowance also fits in the chart,
 *  unless it is more than twice the 80th percentile: then it would flatten every day. */
export function dayScale(days: DaySummary[], allowance: Satang = 0): Satang {
  const spent = days.filter(d => d.state === 'logged' || d.state === 'quiet' || d.state === 'today').map(d => d.spent).sort((a, b) => a - b);
  const p80 = spent[Math.ceil(spent.length * 0.8) - 1] ?? 0;
  const top = allowance <= p80 * 2 ? Math.max(p80, allowance) : p80;
  return Math.max(200_00, Math.ceil(top / 100_00) * 100_00);
}

export interface TodaySummary {
  spent: Satang;
  allowance: Satang;    // regular: an even share of what was free this morning; no regular income: the daily average
  left: Satang;         // negative = over
}

export function calculateToday(data: NexusData, asOf: DateStr): TodaySummary {
  const spent = calculateDays(data, asOf).find(d => d.date === asOf)!.spent;
  let allowance: Satang;
  if (data.settings.incomeMode === 'none') allowance = calculateRunway(data, asOf).flexiblePerDay;
  else {
    const s = calculateSafeToSpend(data, asOf);
    allowance = Math.floor(Math.max(0, s.available - s.reserved.total + spent) / s.daysLeft / 100) * 100; // whole baht
  }
  return { spent, allowance, left: allowance - spent };
}

/** `cycle`: another cycle to look at; states are still relative to `asOf`. */
export function calculateDays(data: NexusData, asOf: DateStr, cycle: DateRange = cycleFor(asOf, data.settings.cycleStartDay)): DaySummary[] {
  const txs = live(data.transactions);
  const first = txs.reduce<DateStr | null>((m, t) => (!m || t.date < m ? t.date : m), null);
  const quiet = new Set(data.quietDays ?? []);
  const bills = billsInCycle(data.bills, data, cycle);

  const out: DaySummary[] = [];
  for (let date = cycle.from; date < cycle.to; date = addDays(date, 1)) {
    const dayTx = txs.filter(t => t.date === date);
    const byCategory: Record<ID, Satang> = {};
    let spent = 0;
    for (const t of dayTx) {
      if (!isEverydayExpense(t)) continue;
      spent += t.amount;
      if (t.categoryId) byCategory[t.categoryId] = (byCategory[t.categoryId] ?? 0) + t.amount;
    }
    const state: DayState = date === asOf ? 'today'
      : date > asOf ? 'future'
      : dayTx.length ? 'logged'
      : quiet.has(date) ? 'quiet'
      : !first || date < first ? 'before_start'
      : 'missed';
    out.push({ date, spent, byCategory, billsDue: bills.filter(b => b.due === date), state });
  }
  return out;
}
