// Day by day view of the current cycle: what was spent, what is due, and which days were never logged.
import type { NexusData, DateStr, ID } from '../types.js';
import type { Satang } from '../money.js';
import { addDays, cycleFor } from '../dates.js';
import { isEverydayExpense, live } from './ledger.js';
import { billsInCycle, type UpcomingBill } from './safe-to-spend.js';

export type DayState = 'logged' | 'quiet' | 'missed' | 'today' | 'future' | 'before_start';

export interface DaySummary {
  date: DateStr;
  spent: Satang;                       // everyday spending: no bills, goal money or goal purchases
  byCategory: Record<ID, Satang>;      // same transactions as `spent`
  billsDue: UpcomingBill[];
  state: DayState;
}

export function calculateDays(data: NexusData, asOf: DateStr): DaySummary[] {
  const cycle = cycleFor(asOf, data.settings.cycleStartDay);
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
