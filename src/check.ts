// Is the data sound? Every record is checked, and every problem names the record it is in. Nothing here changes any data.
import type { DateStr, NexusData } from './types.js';
import { parseDate } from './dates.js';

export type ProblemKind = 'account' | 'category' | 'transaction' | 'bill' | 'goal' | 'allowance' | 'settings' | 'data';
export interface Problem {
  kind: ProblemKind;
  id: string;                       // of the record; its place in the list for an allowance, or when it has no usable id
  field: string;
  value: unknown;
  rule: string;                     // what it should be
  name?: string;                    // of the record; a transaction has its note, or else its category
  date?: DateStr;                   // transactions only
}
export interface DataCheck {
  broken: Problem[];                // cannot be read, or the money cannot be trusted: not restored
  fix: Problem[];                   // an amount older versions accepted by mistake (zero or below): restored as it is, counted as 0
  loose: Problem[];                 // entries naming a bill or goal that is not there; balances are still right
}

const LISTS = { accounts: 'account', categories: 'category', transactions: 'transaction', bills: 'bill', goals: 'goal' } as const;
type ListName = keyof typeof LISTS;
type Rec = Record<string, unknown>;

export const isObject = (x: unknown): x is Rec => typeof x === 'object' && x !== null && !Array.isArray(x);
export const isInt = (v: unknown, min = -Infinity, max = Infinity) => Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;
const isText = (v: unknown) => typeof v === 'string';
const isFlag = (v: unknown) => typeof v === 'boolean';
const isDate = (v: unknown) => { try { parseDate(v as string); return true; } catch { return false; } };
const oneOf = (...xs: unknown[]) => (v: unknown) => xs.includes(v);
export const optional = (ok: (v: unknown) => boolean) => (v: unknown) => v === undefined || v === null || ok(v);

/** Whole enough to open: every list is there and holds records. Single values may still be wrong. */
export const isReadable = (d: unknown): d is NexusData =>
  isObject(d) && isObject(d.settings) && Array.isArray(d.settings.taxAllowances) && Object.keys(LISTS).every(k => Array.isArray(d[k]) && (d[k] as unknown[]).every(isObject));

/** `d` may come from a file, so nothing about its shape is taken for granted. */
export function checkData(d: NexusData): DataCheck {
  const out: DataCheck = { broken: [], fix: [], loose: [] };
  const raw = d as unknown as Rec, ids = {} as Record<ListName, Set<unknown>>, rows = {} as Record<ListName, { r: Rec; id: string }[]>;

  for (const k of Object.keys(LISTS) as ListName[]) {
    const seen = ids[k] = new Set<unknown>(), kind = LISTS[k], list = raw[k];
    rows[k] = [];
    if (!Array.isArray(list)) { out.broken.push({ kind: 'data', id: k, field: k, value: undefined, rule: 'must be a list' }); continue; }
    list.forEach((r: unknown, i) => {
      if (!isObject(r)) { out.broken.push({ kind, id: `#${i + 1}`, field: 'record', value: r, rule: 'must be a record' }); return; }
      // ids end up in the page, so only plain ones
      const ok = isText(r.id) && /^[\w-]{1,100}$/.test(r.id as string) && !seen.has(r.id), id = ok ? r.id as string : `#${i + 1}`;
      if (!ok) out.broken.push({ kind, id, field: 'id', value: r.id, rule: 'must be plain and used once', ...(isText(r.name) ? { name: r.name as string } : {}) });
      seen.add(r.id);
      rows[k].push({ r, id });
    });
  }

  const test = (kind: ProblemKind, id: string, r: Rec, about: Pick<Problem, 'name' | 'date'>) => {
    const add = (to: Problem[], field: string, rule: string) => { to.push({ kind, id, field, value: r[field], rule, ...about }); };
    return {
      need: (field: string, ok: (v: unknown) => boolean, rule: string) => { if (!ok(r[field])) add(out.broken, field, rule); },
      /** Whole satang, or it is broken; below `min`, it should be corrected. */
      money: (field: string, min: number) => {
        if (!isInt(r[field])) add(out.broken, field, 'must be whole satang');
        else if ((r[field] as number) < min) add(out.fix, field, min ? 'must be > 0' : 'must be >= 0');
      },
      loose: (field: string, list: ListName) => { if (r[field] && !ids[list].has(r[field])) add(out.loose, field, 'is not there'); },
    };
  };
  const known = (list: ListName) => (v: unknown) => ids[list].has(v);
  const named = (r: Rec) => isText(r.name) ? { name: r.name as string } : {};
  const catNames = new Map(rows.categories.map(({ r }) => [r.id, r.name]));

  if (Array.isArray(raw.accounts) && !raw.accounts.length) out.broken.push({ kind: 'data', id: 'accounts', field: 'accounts', value: 0, rule: 'must not be empty' });
  for (const { r, id } of rows.accounts) {
    const t = test('account', id, r, named(r));
    t.need('name', isText, 'must be text');
    t.need('kind', oneOf('bank', 'wallet', 'cash'), 'must be bank, wallet or cash');
    t.need('openingBalance', v => isInt(v), 'must be whole satang');
    t.need('spendable', isFlag, 'must be true or false');
  }
  for (const { r, id } of rows.categories) {
    const t = test('category', id, r, named(r));
    t.need('name', isText, 'must be text');
    t.need('kind', oneOf('income', 'expense'), 'must be income or expense');
    t.need('taxSection', optional(oneOf('40(1)', '40(2)', '40(8)')), 'must be 40(1), 40(2) or 40(8)');
    t.need('icon', optional(isText), 'must be text');
    if (r.monthlyPlan !== undefined && r.monthlyPlan !== null) t.money('monthlyPlan', 0);
  }
  // there are thousands of these and nearly all are right, so only a doubtful one is taken apart
  const sound = (r: Rec) => isInt(r.amount, 1) && isDate(r.date) && isText(r.createdAt) && isFlag(r.voided) && (r.note === undefined || isText(r.note)) && (r.withheld === undefined || isInt(r.withheld, 0, r.amount as number))
    && ids.accounts.has(r.accountId) && (r.type === 'transfer' ? ids.accounts.has(r.toAccountId) : (r.type === 'income' || r.type === 'expense') && ids.categories.has(r.categoryId))
    && (!r.billId || ids.bills.has(r.billId)) && (!r.goalId || ids.goals.has(r.goalId)) && (!r.goalPurchaseId || ids.goals.has(r.goalPurchaseId));
  for (const { r, id } of rows.transactions) {
    if (sound(r)) continue;
    const name = r.note || catNames.get(r.categoryId);
    const t = test('transaction', id, r, { ...(isText(name) ? { name: name as string } : {}), ...(isDate(r.date) ? { date: r.date as string } : {}) });
    t.need('type', oneOf('income', 'expense', 'transfer'), 'must be income, expense or transfer');
    t.need('amount', v => isInt(v, 1), 'must be whole satang > 0');
    t.need('date', isDate, 'must be a date');
    t.need('createdAt', isText, 'must be text');
    t.need('voided', isFlag, 'must be true or false');
    t.need('note', optional(isText), 'must be text');
    t.need('withheld', optional(v => isInt(v, 0, r.amount as number)), 'must be 0..amount');
    t.need('accountId', known('accounts'), 'is not there');
    if (r.type === 'transfer') t.need('toAccountId', known('accounts'), 'is not there'); else t.need('categoryId', known('categories'), 'is not there');
    if (r.voided) continue;
    t.loose('billId', 'bills'); t.loose('goalId', 'goals'); t.loose('goalPurchaseId', 'goals');
  }
  for (const { r, id } of rows.bills) {
    const t = test('bill', id, r, named(r));
    t.need('name', isText, 'must be text');
    t.money('amount', 1);
    t.need('accountId', known('accounts'), 'is not there');
    t.need('categoryId', known('categories'), 'is not there');
    t.need('cadence', oneOf('monthly', 'yearly'), 'must be monthly or yearly');
    t.need('dueDay', v => isInt(v, 1, 31), 'must be 1..31');
    if (r.cadence === 'yearly') t.need('dueMonth', v => isInt(v, 1, 12), 'must be 1..12');
    t.need('startDate', optional(isDate), 'must be a date');
  }
  for (const { r, id } of rows.goals) {
    const t = test('goal', id, r, named(r));
    t.need('name', isText, 'must be text');
    t.money('target', 1);
    t.money('monthlyContribution', 0);
    t.need('targetDate', v => !v || isDate(v), 'must be a date');
    t.need('earmarked', optional(v => isInt(v, 0)), 'must be whole satang >= 0');
    t.need('closed', optional(c => isObject(c) && oneOf('bought_from_savings', 'bought_elsewhere', 'kept', 'dropped')(c.outcome) && isDate(c.date) && isInt(c.amount, 0) && optional(v => isInt(v, 0))(c.held)), 'must say how it ended');
  }

  const s = raw.settings;
  if (!isObject(s)) out.broken.push({ kind: 'data', id: 'settings', field: 'settings', value: undefined, rule: 'must be a record' });
  else {
    const t = test('settings', 'settings', s, {});
    t.need('cycleStartDay', v => isInt(v, 1, 28), 'must be 1..28');
    t.money('monthlyTaxReserve', 0);
    t.need('incomeMode', optional(oneOf('regular', 'none')), 'must be regular or none');
    t.need('section408DeductionRate', v => typeof v === 'number' && v >= 0 && v <= 1, 'must be 0..1');
    t.need('taxAllowances', v => Array.isArray(v), 'must be a list');
    if (Array.isArray(s.taxAllowances)) s.taxAllowances.forEach((a: unknown, i) => {
      const x = test('allowance', String(i), isObject(a) ? a : {}, isObject(a) && isText(a.label) ? { name: a.label as string } : {});
      x.need('label', isText, 'must be text');
      x.money('amount', 0);
    });
  }
  test('data', 'quietDays', raw, {}).need('quietDays', optional(v => Array.isArray(v) && v.every(isDate)), 'must be a list of dates');
  return out;
}

export const describeProblem = (p: Problem) => `${p.kind} ${p.name ? `"${p.name}"` : p.id}: ${p.field} ${p.rule}`;

/** Problems in `after` that `before` did not have. A wrong value that was already there may stay while something else is changed. */
export function newProblems(before: NexusData, after: NexusData): Problem[] {
  const all = (d: NexusData) => { const c = checkData(d); return [...c.broken, ...c.fix]; };
  const found = all(after);          // nearly always empty, and then `before` need not be checked
  if (!found.length) return found;
  // an allowance has no id, and its place changes when another one is removed
  const key = (p: Problem) => [p.kind, p.kind === 'allowance' ? '' : p.id, p.field, String(p.value)].join('|');
  const had = new Map<string, number>();
  for (const p of all(before)) had.set(key(p), (had.get(key(p)) ?? 0) + 1);
  return found.filter(p => { const n = had.get(key(p)) ?? 0; had.set(key(p), n - 1); return n <= 0; });
}

/** For calculating only: amounts that must not be below zero count as 0 until they are corrected. The same object when there are none. */
export function countable(d: NexusData): NexusData {
  const s = d.settings, up = (v: number) => Math.max(0, v);
  if (!(s.monthlyTaxReserve < 0) && !s.taxAllowances.some(a => a.amount < 0) && !d.categories.some(c => c.monthlyPlan! < 0)
    && !d.bills.some(b => b.amount < 0) && !d.goals.some(g => g.target < 0 || g.monthlyContribution < 0)) return d;
  return {
    ...d,
    settings: { ...s, monthlyTaxReserve: up(s.monthlyTaxReserve), taxAllowances: s.taxAllowances.map(a => ({ ...a, amount: up(a.amount) })) },
    categories: d.categories.map(c => (c.monthlyPlan! < 0 ? { ...c, monthlyPlan: 0 } : c)),
    bills: d.bills.map(b => ({ ...b, amount: up(b.amount) })),
    goals: d.goals.map(g => ({ ...g, target: up(g.target), monthlyContribution: up(g.monthlyContribution) })),
  };
}
