// Pure ledger math: balances and filtering. No I/O.
import type { Account, Transaction, ID } from '../types.js';
import type { Satang } from '../money.js';
import { type DateRange, inRange } from '../dates.js';

export const live = (txs: Transaction[]) => txs.filter(t => !t.voided);

/** What really reached the account: `amount` is before withholding tax, so take the tax off. Only the tax engine uses the full amount. */
export const received = (t: Pick<Transaction, 'amount' | 'withheld'>): Satang => t.amount - (t.withheld ?? 0);

/** Day-to-day spending: not a bill, not goal money, not buying a goal with savings. */
export const isEverydayExpense = (t: Transaction) => t.type === 'expense' && !t.billId && !t.goalId && !t.goalPurchaseId;

export function accountBalances(accounts: Account[], txs: Transaction[], asOf?: string): Map<ID, Satang> {
  const bal = new Map<ID, Satang>(accounts.map(a => [a.id, a.openingBalance]));
  for (const t of live(txs)) {
    if (asOf && t.date > asOf) continue;
    const add = (id: ID, v: Satang) => bal.set(id, (bal.get(id) ?? 0) + v);
    if (t.type === 'income') add(t.accountId, received(t));
    else if (t.type === 'expense') add(t.accountId, -t.amount);
    else { add(t.accountId, -t.amount); if (t.toAccountId) add(t.toAccountId, t.amount); }
  }
  return bal;
}

export interface AccountSummary<A> {
  total: Satang; spendable: Satang; savings: Satang;
  /** `share` = part of all the money there is. An account at zero or below has none. */
  accounts: (A & { share: number })[];
}
export function summarizeAccounts<A extends { balance: Satang; spendable: boolean }>(accounts: A[]): AccountSummary<A> {
  const sum = (as: A[]) => as.reduce((s, a) => s + a.balance, 0);
  const has = sum(accounts.filter(a => a.balance > 0));
  return {
    total: sum(accounts), spendable: sum(accounts.filter(a => a.spendable)), savings: sum(accounts.filter(a => !a.spendable)),
    accounts: accounts.map(a => ({ ...a, share: a.balance > 0 ? a.balance / has : 0 })),
  };
}

export interface CategoryTotal { categoryId: ID; amount: Satang }
export interface LedgerSummary {
  income: Satang;                  // what reached the accounts, after withholding tax
  expense: Satang;                 // everything paid, same as cash flow
  net: Satang;
  spent: Satang;                   // expense without goals bought with savings; the sum of byCategory
  byCategory: CategoryTotal[];     // largest first
}
/** Totals of a list of entries. Voided ones are ignored, so the list may contain them. */
export function summarize(txs: Transaction[]): LedgerSummary {
  let income = 0, expense = 0, spent = 0;
  const by = new Map<ID, Satang>();
  for (const t of live(txs)) {
    if (t.type === 'income') income += received(t);
    if (t.type !== 'expense') continue;
    expense += t.amount;
    if (t.goalPurchaseId) continue;
    spent += t.amount;
    by.set(t.categoryId!, (by.get(t.categoryId!) ?? 0) + t.amount);
  }
  const byCategory = [...by].map(([categoryId, amount]) => ({ categoryId, amount })).sort((a, b) => b.amount - a.amount);
  return { income, expense, net: income - expense, spent, byCategory };
}

export interface CategoryGroup { categoryIds: ID[]; amount: Satang; share: number }
/** At most `max` groups for the category map: the largest on their own, all the others together at the end. */
export function groupCategories(byCategory: CategoryTotal[], max = 7): CategoryGroup[] {
  const total = byCategory.reduce((a, c) => a + c.amount, 0);
  const group = (cs: CategoryTotal[]) => { const amount = cs.reduce((a, c) => a + c.amount, 0); return { categoryIds: cs.map(c => c.categoryId), amount, share: amount / total }; };
  if (byCategory.length <= max) return byCategory.map(c => group([c]));
  return [...byCategory.slice(0, max - 1).map(c => group([c])), group(byCategory.slice(max - 1))];
}

export function totals(txs: Transaction[], r: DateRange): { income: Satang; expense: Satang } {
  let income = 0, expense = 0;
  for (const t of live(txs)) {
    if (!inRange(t.date, r)) continue;
    if (t.type === 'income') income += received(t);
    else if (t.type === 'expense') expense += t.amount;
  }
  return { income, expense };
}
