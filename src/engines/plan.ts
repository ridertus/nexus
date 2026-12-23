// Figures shared by the three plan pages.
import type { Bill, DateStr, ID, NexusData } from '../types.js';
import { type Satang, sum } from '../money.js';
import { addDays, cycleFor, inRange, type DateRange } from '../dates.js';
import { calculateBudgets, calculateGoals } from './budget-goals.js';
import { live, totals } from './ledger.js';
import { calculateSafeToSpend } from './safe-to-spend.js';

/** Active bills as an amount per month; yearly ones are spread over 12 months. */
export const billsPerMonth = (bills: Bill[]): Satang => sum(bills.filter(b => b.active).map(b => (b.cadence === 'yearly' ? Math.round(b.amount / 12) : b.amount)));

const cycleBefore = (data: NexusData, c: DateRange) => cycleFor(addDays(c.from, -1), data.settings.cycleStartDay);

export interface PlanSummary {
  budgetLeft: Satang;               // of all planned categories; negative = over
  billsDue: Satang;                 // unpaid this cycle
  goalsSaved: Satang;               // open goals
  billsPerMonth: Satang;
  subscriptions: { count: number; perMonth: Satang };
  previousIncome: Satang;           // received in the cycle before this one
}

export function calculatePlanSummary(data: NexusData, asOf: DateStr): PlanSummary {
  const s = calculateSafeToSpend(data, asOf);
  const subs = data.bills.filter(b => b.active && b.isSubscription);
  return {
    budgetLeft: sum(calculateBudgets(data, asOf).lines.map(l => l.remaining)),
    billsDue: s.reserved.bills,
    goalsSaved: sum(calculateGoals(data, asOf).map(g => g.saved)),
    billsPerMonth: billsPerMonth(data.bills),
    subscriptions: { count: subs.length, perMonth: billsPerMonth(subs) },
    previousIncome: totals(data.transactions, cycleBefore(data, s.cycle)).income,
  };
}

/** Average spending of a category over the cycles before this one, without goals bought with savings. */
export function averageSpent(data: NexusData, asOf: DateStr, categoryId: ID, cycles = 3): Satang {
  let c = cycleFor(asOf, data.settings.cycleStartDay), total = 0;
  for (let i = 0; i < cycles; i++) {
    c = cycleBefore(data, c);
    total += sum(live(data.transactions).filter(t => t.type === 'expense' && t.categoryId === categoryId && !t.goalPurchaseId && inRange(t.date, c)).map(t => t.amount));
  }
  return Math.round(total / cycles);
}
