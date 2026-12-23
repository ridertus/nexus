// What a goal needs per month, and the fixed scale its chart is drawn on.
import type { DateStr, Goal, NexusData } from '../types.js';
import type { Satang } from '../money.js';
import { addMonths, daysBetween, daysInMonth, parseDate, toDateStr } from '../dates.js';
import { goalSaved } from './savings.js';

const STEP = 100_00;                          // monthly amounts go in steps of 100 baht
const DEFAULT_MONTHS = 24;                    // pace suggested for a goal without a date
const up = (v: number, step: number) => Math.ceil(v / step) * step;

/** The same day `n` months later, or the last day of a shorter month. */
export function monthsAfter(d: DateStr, n: number): DateStr {
  const p = parseDate(d), m = addMonths(p.y, p.m, n);
  return toDateStr(m.y, m.m, Math.min(p.d, daysInMonth(m.y, m.m)));
}
/** Whole months from `a` to `b`; 0 when `b` is less than a month away or already past. */
export function wholeMonths(a: DateStr, b: DateStr): number {
  let n = 0;
  while (n < 1200 && monthsAfter(a, n + 1) <= b) n++;
  return n;
}
/** Monthly saving that reaches the target in time. With less than a month to go, all of it at once. */
export function suggestMonthly(left: Satang, asOf: DateStr, targetDate?: DateStr): Satang {
  return left <= 0 ? 0 : up(left / (targetDate ? Math.max(1, wholeMonths(asOf, targetDate)) : DEFAULT_MONTHS), STEP);
}

export interface GoalPlan {
  left: Satang;
  months: number | null;                      // until the target at the current saving; null = saving nothing
  deadline: number | null;                    // months until targetDate, with decimals; negative = past
  suggested: Satang;                          // see suggestMonthly
  span: number;                               // months shown on the chart
  max: Satang;                                // end of the monthly saving slider, which starts at 0
}
export function calculateGoalPlan(data: NexusData, asOf: DateStr, goal: Goal): GoalPlan {
  const left = Math.max(0, goal.target - goalSaved(data, goal, asOf)), m = goal.monthlyContribution;
  const months = left === 0 ? 0 : m > 0 ? Math.ceil(left / m) : null;
  const deadline = goal.targetDate ? daysBetween(asOf, goal.targetDate) / 30.4375 : null;
  const suggested = suggestMonthly(left, asOf, goal.targetDate);
  const pace = months || DEFAULT_MONTHS;
  const span = Math.min(600, Math.max(12, up(Math.max(pace, deadline ?? 0) * 1.5, 12)));
  const soonest = Math.max(2, Math.min(pace, deadline && deadline > 0 ? deadline : pace) * .4);
  return { left, months, deadline, suggested, span, max: Math.max(STEP * 5, up(Math.max(left / soonest, m, suggested), STEP * 5)) };
}
