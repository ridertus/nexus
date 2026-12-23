// Savings: how much is put away, how much of it already belongs to a goal, and how much is free to assign.
import type { NexusData, DateStr, Goal, ID } from '../types.js';
import { type Satang, sum } from '../money.js';
import { accountBalances, live } from './ledger.js';

/** Savings accounts = active accounts whose money is not for day-to-day spending. */
const savingsAccounts = (data: NexusData) => data.accounts.filter(a => !a.spendable && !a.archived);

/** Money put toward a goal up to `asOf`: earmarked savings + transactions that fund it. */
export function goalSaved(data: NexusData, goal: Goal, asOf: DateStr): Satang {
  return (goal.earmarked ?? 0) + sum(live(data.transactions).filter(t => t.goalId === goal.id && t.date <= asOf).map(t => t.amount));
}

/** The part of a goal's money that really is in savings accounts: earmarked + transfers into one.
 *  Money sent to a spending account counts as progress (`goalSaved`) but cannot be kept or spent from savings. */
export function goalInSavings(data: NexusData, goal: Goal, asOf: DateStr): Satang {
  const ids = new Set<ID>(savingsAccounts(data).map(a => a.id));
  return (goal.earmarked ?? 0) + sum(live(data.transactions)
    .filter(t => t.goalId === goal.id && t.date <= asOf && t.toAccountId && ids.has(t.toAccountId))
    .map(t => t.amount));
}

export interface SavingsResult {
  total: Satang;        // balance of all savings accounts
  assigned: Satang;     // belongs to open goals
  held: Satang;         // belongs to goals closed as 'kept'
  unassigned: Satang;   // free to assign, floored at 0
  deficit: Satang;      // > 0 means savings were withdrawn below what goals expect
}

export function calculateSavings(data: NexusData, asOf: DateStr): SavingsResult {
  const accounts = savingsAccounts(data);
  const bal = accountBalances(data.accounts, data.transactions, asOf);
  const total = sum(accounts.map(a => bal.get(a.id) ?? 0));

  const assigned = sum(data.goals.filter(g => !g.archived && !g.closed).map(g => goalInSavings(data, g, asOf)));
  const held = sum(data.goals.map(g => (g.closed?.outcome === 'kept' ? g.closed.held ?? 0 : 0)));

  const raw = total - assigned - held;
  return { total, assigned, held, unassigned: Math.max(0, raw), deficit: Math.max(0, -raw) };
}
