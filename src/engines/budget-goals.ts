import type { NexusData, DateStr, ID } from '../types.js';
import { type Satang, sum } from '../money.js';
import { addMonths, cycleFor, daysBetween, inRange, parseDate, toDateStr, type DateRange } from '../dates.js';
import { live, totals } from './ledger.js';
import { goalInSavings, goalSaved } from './savings.js';

// ---------- Budgets (monthly plan per expense category) ----------
export interface BudgetLine { categoryId: ID; name: string; plan: Satang; spent: Satang; remaining: Satang; percentUsed: number; over: boolean;
  perDay: Satang;                   // whole baht a day until the cycle ends; 0 when over
  /** Left at the end of the cycle at the current pace (negative = will go over). Only after PROJECTION_MIN_DAYS. */
  projectedRemaining?: Satang;
}

const PROJECTION_MIN_DAYS = 5;

export interface BudgetResult {
  cycle: DateRange;
  timeLeft: number;                 // share of the cycle after today, 0..1: what a budget should still have
  lines: BudgetLine[];
  unplanned: { categoryId: ID; name: string; spent: Satang }[];   // active categories without a budget
  unplannedSpent: Satang;           // everything outside the budgets, archived categories included
}

export function calculateBudgets(data: NexusData, asOf: DateStr): BudgetResult {
  const cycle = cycleFor(asOf, data.settings.cycleStartDay);
  const exp = live(data.transactions).filter(t => t.type === 'expense' && !t.goalPurchaseId && inRange(t.date, cycle));
  const spentBy = new Map<ID | undefined, Satang>();
  for (const t of exp) spentBy.set(t.categoryId, (spentBy.get(t.categoryId) ?? 0) + t.amount);

  const cycleDays = daysBetween(cycle.from, cycle.to);
  const daysPassed = daysBetween(cycle.from, asOf) + 1; // including today
  const daysLeft = Math.max(1, cycleDays - daysPassed + 1); // including today

  const lines: BudgetLine[] = [];
  const planned = new Set<ID>();
  for (const c of data.categories) {
    if (c.kind !== 'expense' || c.archived || !c.monthlyPlan) continue;
    planned.add(c.id);
    const spent = spentBy.get(c.id) ?? 0;
    lines.push({
      categoryId: c.id, name: c.name, plan: c.monthlyPlan, spent,
      remaining: c.monthlyPlan - spent,
      percentUsed: Math.round((spent / c.monthlyPlan) * 1000) / 10,
      over: spent > c.monthlyPlan,
      perDay: Math.max(0, Math.floor((c.monthlyPlan - spent) / daysLeft / 100) * 100),
      ...(daysPassed >= PROJECTION_MIN_DAYS ? { projectedRemaining: c.monthlyPlan - Math.round((spent * cycleDays) / daysPassed) } : {}),
    });
  }
  const unplannedSpent = sum([...spentBy].filter(([id]) => !id || !planned.has(id)).map(([, v]) => v));
  const unplanned = data.categories.filter(c => c.kind === 'expense' && !c.archived && !c.monthlyPlan)
    .map(c => ({ categoryId: c.id, name: c.name, spent: spentBy.get(c.id) ?? 0 }));
  return { cycle, timeLeft: 1 - daysPassed / cycleDays, lines, unplanned, unplannedSpent };
}

// ---------- Goals ----------
export interface GoalProgress {
  goalId: ID; name: string; target: Satang; saved: Satang; percent: number;
  inSavings: Satang;               // the part of `saved` that is in savings accounts
  status: 'done' | 'ahead' | 'on_track' | 'behind' | 'no_plan' | 'no_target';   // no_target: saved by v3 without an amount
  projectedDate?: DateStr;          // none when it is more than MAX_MONTHS away
  neededPerMonth?: Satang;          // to hit targetDate from here
}

const MAX_MONTHS = 1200;

export function calculateGoals(data: NexusData, asOf: DateStr): GoalProgress[] {
  return data.goals.filter(g => !g.archived).map(g => {
    const saved = goalSaved(data, g, asOf);
    const left = Math.max(0, g.target - saved);
    const percent = g.target > 0 ? Math.min(100, Math.round((saved / g.target) * 1000) / 10) : 0;
    const base = { goalId: g.id, name: g.name, target: g.target, saved, percent, inSavings: goalInSavings(data, g, asOf) };
    if (g.target <= 0) return { ...base, status: 'no_target' as const };
    if (left === 0) return { ...base, status: 'done' as const };

    let projectedDate: DateStr | undefined;
    const months = g.monthlyContribution > 0 ? Math.ceil(left / g.monthlyContribution) : Infinity;
    if (months <= MAX_MONTHS) {
      const { y, m, d } = parseDate(asOf);
      const p = addMonths(y, m, months);
      projectedDate = toDateStr(p.y, p.m, Math.min(d, 28));
    }
    if (!g.targetDate) return { ...base, status: projectedDate ? 'on_track' as const : 'no_plan' as const, projectedDate };

    const monthsToTarget = Math.max(1, Math.ceil(daysBetween(asOf, g.targetDate) / 30.4375));
    const neededPerMonth = Math.ceil(left / monthsToTarget);
    let status: GoalProgress['status'] = 'behind';
    if (projectedDate && projectedDate <= g.targetDate) {
      status = g.monthlyContribution > neededPerMonth * 1.1 ? 'ahead' : 'on_track';
    }
    return { ...base, status, projectedDate, neededPerMonth };
  });
}

// ---------- Cash flow ----------
export interface CashFlowPoint { month: string; income: Satang; expense: Satang; net: Satang }

export function calculateCashFlow(data: NexusData, asOf: DateStr, months = 6): CashFlowPoint[] {
  const { y, m } = parseDate(asOf);
  const out: CashFlowPoint[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const a = addMonths(y, m, -i), b = addMonths(a.y, a.m, 1);
    const t = totals(data.transactions, { from: toDateStr(a.y, a.m, 1), to: toDateStr(b.y, b.m, 1) });
    out.push({ month: `${a.y}-${String(a.m).padStart(2, '0')}`, ...t, net: t.income - t.expense });
  }
  return out;
}
