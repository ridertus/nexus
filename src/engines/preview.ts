// What an entry would do to the money left, before it is saved.
import type { NexusData, DateStr, ID, Transaction } from '../types.js';
import type { Satang } from '../money.js';
import { calculateToday } from './days.js';
import { isEverydayExpense } from './ledger.js';
import { calculateRunway } from './runway.js';

export type PreviewInput = Pick<Transaction, 'date' | 'type' | 'amount' | 'accountId' | 'toAccountId' | 'categoryId' | 'withheld'>;

export type EntryPreview =
  | { kind: 'today'; left: Satang }                              // everyday spending today; negative = over
  | { kind: 'per_day'; perDay: Satang }                          // backdated, income, transfer or bill
  | { kind: 'runway'; days: number | null; lowData: boolean };   // no regular income

/** Runs the same engines on the ledger as it would be after saving, so it always matches the home page.
 *  `editId`: the entry being edited, which the new values replace. */
export function previewEntry(data: NexusData, asOf: DateStr, input: PreviewInput, editId?: ID): EntryPreview {
  const old = data.transactions.find(t => t.id === editId);
  const tx: Transaction = { id: 'preview', source: 'manual', voided: false, createdAt: '', ...old, withheld: undefined, ...input };
  const after: NexusData = { ...data, transactions: [...data.transactions.filter(t => t !== old), tx] };
  if (data.settings.incomeMode === 'none') {
    const { days, lowData } = calculateRunway(after, asOf);
    return { kind: 'runway', days, lowData };
  }
  const today = calculateToday(after, asOf);
  return isEverydayExpense(tx) && tx.date === asOf ? { kind: 'today', left: today.left } : { kind: 'per_day', perDay: today.allowance };
}
