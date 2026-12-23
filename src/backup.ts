// Reading a backup file: is it from NEXUS, and is every record whole? Nothing here changes any data.
import type { NexusData } from './types.js';
import { parseDate } from './dates.js';
import { migrate, SCHEMA_VERSION } from './seed.js';

export type BackupFault = 'not_nexus' | 'newer' | 'damaged';
export class BackupError extends Error {
  constructor(readonly fault: BackupFault, detail: string) { super(detail); }
}

export interface DataCheck {
  broken: string[];                 // records the engine cannot work with
  loose: number;                    // entries naming a bill or goal that is not there; balances are still right
}

const LISTS = ['accounts', 'categories', 'transactions', 'bills', 'goals'] as const;
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isInt = (v: unknown, min = -Infinity, max = Infinity) => Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;
const isDate = (v: unknown) => { try { parseDate(v as string); return true; } catch { return false; } };
const oneOf = (v: unknown, ...xs: unknown[]) => xs.includes(v);
const optional = (v: unknown, ok: (v: unknown) => boolean) => v === undefined || v === null || ok(v);

/** Checks every record. `d` may come from a file, so nothing about its shape is taken for granted. */
export function checkData(d: NexusData): DataCheck {
  const broken: string[] = [];
  const need = (ok: boolean, what: string) => { if (!ok) broken.push(what); };
  const ids = {} as Record<(typeof LISTS)[number], Set<string>>;

  for (const k of LISTS) {
    const seen = ids[k] = new Set<string>(), list: unknown = d[k];
    if (!Array.isArray(list)) { broken.push(`${k}: missing`); continue; }
    list.forEach((x, i) => {
      // ids end up in the page, so only plain ones
      const ok = isObject(x) && typeof x.id === 'string' && /^[\w-]{1,100}$/.test(x.id) && !seen.has(x.id);
      need(ok && (k === 'transactions' || typeof x.name === 'string'), `${k}[${i}]: bad id or name`);
      if (ok) seen.add(x.id as string);
    });
  }
  const s: unknown = d.settings;
  need(isObject(s) && isInt(s.cycleStartDay, 1, 28) && isInt(s.monthlyTaxReserve, 0) && optional(s.incomeMode, v => oneOf(v, 'regular', 'none'))
    && typeof s.section408DeductionRate === 'number' && s.section408DeductionRate >= 0 && s.section408DeductionRate <= 1
    && Array.isArray(s.taxAllowances) && s.taxAllowances.every(a => isObject(a) && typeof a.label === 'string' && isInt(a.amount, 0)), 'settings');
  need(optional(d.quietDays, v => Array.isArray(v) && v.every(isDate)), 'quietDays');
  if (broken.length) return { broken, loose: 0 };

  need(d.accounts.length > 0, 'accounts: empty');
  for (const a of d.accounts) need(oneOf(a.kind, 'bank', 'wallet', 'cash') && isInt(a.openingBalance) && typeof a.spendable === 'boolean', `account ${a.id}`);
  for (const c of d.categories) need(oneOf(c.kind, 'income', 'expense') && optional(c.monthlyPlan, v => isInt(v, 0)) && optional(c.taxSection, v => oneOf(v, '40(1)', '40(2)', '40(8)')) && optional(c.icon, v => typeof v === 'string'), `category ${c.id}`);
  let loose = 0;
  for (const t of d.transactions) {
    need(isInt(t.amount, 1) && isDate(t.date) && typeof t.createdAt === 'string' && typeof t.voided === 'boolean' && optional(t.note, v => typeof v === 'string')
      && ids.accounts.has(t.accountId) && optional(t.withheld, v => isInt(v, 0, t.amount))
      && (t.type === 'transfer' ? ids.accounts.has(t.toAccountId!) : oneOf(t.type, 'income', 'expense') && ids.categories.has(t.categoryId!)), `transaction ${t.id}`);
    if ((t.billId && !ids.bills.has(t.billId)) || [t.goalId, t.goalPurchaseId].some(g => g && !ids.goals.has(g))) loose++;
  }
  for (const b of d.bills) need(isInt(b.amount, 1) && ids.accounts.has(b.accountId) && ids.categories.has(b.categoryId) && isInt(b.dueDay, 1, 31)
    && (b.cadence === 'monthly' || (b.cadence === 'yearly' && isInt(b.dueMonth, 1, 12))) && optional(b.startDate, isDate), `bill ${b.id}`);
  for (const g of d.goals) need(isInt(g.target, 1) && isInt(g.monthlyContribution, 0) && (!g.targetDate || isDate(g.targetDate)) && optional(g.earmarked, v => isInt(v, 0))
    && optional(g.closed, c => isObject(c) && oneOf(c.outcome, 'bought_from_savings', 'bought_elsewhere', 'kept', 'dropped') && isDate(c.date) && isInt(c.amount, 0) && optional(c.held, v => isInt(v, 0))), `goal ${g.id}`);
  return { broken, loose };
}

/** The data in a backup file, ready to use. Throws BackupError when it is not whole. `raw` is left as it is. */
export function readBackup(raw: unknown): { data: NexusData; exportedAt?: string; loose: number } {
  if (!isObject(raw) || (!Array.isArray(raw.accounts) && !Array.isArray(raw.transactions))) throw new BackupError('not_nexus', 'Not a NEXUS backup file');
  if (!optional(raw.schemaVersion, v => isInt(v, 1))) throw new BackupError('damaged', 'schemaVersion');
  if (Number(raw.schemaVersion ?? 1) > SCHEMA_VERSION) throw new BackupError('newer', `Backup is schema v${raw.schemaVersion}, this NEXUS only knows v${SCHEMA_VERSION}`);
  const { exportedAt, ...rest } = structuredClone(raw);
  const data = { ...migrate(rest), schemaVersion: SCHEMA_VERSION };
  const { broken, loose } = checkData(data);
  if (broken.length) throw new BackupError('damaged', broken.slice(0, 3).join('; '));
  return { data, loose, ...(typeof exportedAt === 'string' && !Number.isNaN(Date.parse(exportedAt)) ? { exportedAt } : {}) };
}
