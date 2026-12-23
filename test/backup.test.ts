// Backup files: what goes out can come back, and a bad file never touches the data (NEXUS-V4.md section 5.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BackupError, readBackup } from '../src/backup.js';
import type { NexusData } from '../src/types.js';
import { NexusService } from '../src/service.js';
import { MemoryStore } from '../src/store.js';
import { loadDemo } from '../web/demo.js';

const B = (n: number) => Math.round(n * 100);
const make = (today = '2026-12-23') => new NexusService(new MemoryStore(), () => today);
const demo = () => { const s = make(); loadDemo(s); return s; };

test('a backup restores to exactly the same data, and says what is in it first', () => {
  const a = demo();
  const goal = a.addGoal({ name: 'Bag', target: B(900), monthlyContribution: 0 }, B(900)).id;
  a.closeGoal(goal, { outcome: 'bought_from_savings', amount: B(850), accountId: 'acc_savings', categoryId: 'cat_shopping' });
  a.voidTransaction(a.getTransactions()[3]!.id);
  const file = JSON.parse(a.exportBackup(new Date('2026-12-23T18:30:00Z')));

  const b = make();
  b.markQuietDay('2026-12-20');
  const info = b.inspectBackup(file);
  assert.deepEqual(info, {
    exportedAt: '2026-12-23T18:30:00.000Z', fix: [], loose: [], voided: 1, transactions: a.getTransactions().length, lastDate: '2026-12-23',
    total: a.getAccounts().reduce((s, x) => s + x.balance, 0),
  });
  assert.equal(b.getTransactions().length, 0, 'looking does not restore');
  b.replaceAll(file);
  assert.deepEqual(b.snapshot(), a.snapshot());
  assert.ok(!('exportedAt' in b.snapshot()));
});

test('files without the new fields still restore: v3 backups and the CLI file', () => {
  const a = demo(), b = make();
  assert.equal(b.inspectBackup(a.snapshot()).exportedAt, undefined);
  b.replaceAll(a.snapshot());
  assert.deepEqual(b.snapshot(), a.snapshot());
});

test('a file that is broken or not from NEXUS is refused and nothing changes', () => {
  const svc = demo(), before = svc.snapshot();
  let saves = 0;
  svc.onChange(() => saves++);
  const refuse = (raw: unknown, fault: string, why = fault) => {
    for (const run of [() => svc.inspectBackup(raw), () => svc.replaceAll(raw)]) assert.throws(run, (e: unknown) => e instanceof BackupError && e.fault === fault, why);
  };
  for (const raw of [null, undefined, 5, 'text', [], {}, { hello: 1 }, { settings: {} }]) refuse(raw, 'not_nexus', JSON.stringify(raw));
  refuse({ ...before, schemaVersion: 2 }, 'newer');

  const broken = (name: string, change: (d: any) => void) => { const d: any = structuredClone(before); change(d); refuse(d, 'damaged', name); };
  for (const k of ['accounts', 'categories', 'transactions', 'bills', 'goals', 'settings']) broken(`no ${k}`, d => { delete d[k]; });
  broken('schema', d => { d.schemaVersion = 'x'; });
  broken('no account at all', d => { d.accounts = []; d.transactions = []; d.bills = []; });
  broken('amount text', d => { d.transactions[5].amount = '100'; });
  broken('amount fraction', d => { d.transactions[5].amount = 10.5; });
  broken('amount zero', d => { d.transactions[5].amount = 0; });
  broken('date', d => { d.transactions[5].date = '2026-02-30'; });
  broken('type', d => { d.transactions[5].type = 'gift'; });
  broken('unknown account', d => { d.transactions[5].accountId = 'acc_gone'; });
  broken('unknown category', d => { d.transactions.find((t: any) => t.categoryId).categoryId = 'cat_gone'; });
  broken('same id twice', d => { d.transactions[1].id = d.transactions[0].id; });
  broken('id with markup', d => { d.accounts[0].id = '"><img>'; });
  broken('null record', d => { d.transactions[2] = null; });
  broken('withheld too much', d => { const t = d.transactions.find((x: any) => x.withheld); t.withheld = t.amount + 1; });
  broken('opening balance', d => { d.accounts[0].openingBalance = null; });
  broken('bill day', d => { d.bills[0].dueDay = 40; });
  for (const v of [null, 'abc', 10.5, 1e19]) {
    broken(`goal target ${v}`, d => { d.goals[0].target = v; });
    broken(`goal saving ${v}`, d => { d.goals[0].monthlyContribution = v; });
    broken(`bill amount ${v}`, d => { d.bills[0].amount = v; });
    broken(`tax reserve ${v}`, d => { d.settings.monthlyTaxReserve = v; });
    broken(`allowance ${v}`, d => { d.settings.taxAllowances = [{ label: 'x', amount: v }]; });
    if (v !== null) broken(`budget ${v}`, d => { d.categories.find((c: any) => c.kind === 'expense').monthlyPlan = v; });
  }
  broken('closed goal', d => { d.goals[0].closed = { outcome: 'lost' }; });
  broken('cycle', d => { d.settings.cycleStartDay = 31; });
  broken('quiet days', d => { d.quietDays = ['soon']; });

  assert.deepEqual(svc.snapshot(), before);
  assert.equal(saves, 0);
});

test('an entry that names a missing goal or bill is counted, not refused', () => {
  const d = demo().snapshot();
  d.goals.pop();
  const svc = make();
  const { loose } = svc.inspectBackup(d);
  assert.ok(loose.length > 0 && loose.every(p => p.kind === 'transaction' && p.field === 'goalId' && p.date));
  svc.replaceAll(d);
  assert.deepEqual(svc.check().broken, []);
  // such an entry can be voided, brought back and edited; saving it removes the dead link
  const [a, b] = loose as [typeof loose[0], typeof loose[0]];
  svc.voidTransaction(a.id); svc.unvoidTransaction(a.id);
  svc.updateTransaction(a.id, { note: 'checked' });
  assert.equal(svc.check().loose.length, loose.length - 1);
  assert.notEqual(a.id, b.id);
});

// ---------------- values v3 accepted by mistake ----------------
/** Every amount v3 could save as zero or below, set to `v`. */
const flawed = (v: number): NexusData => {
  const d = demo().snapshot();
  d.goals[0]!.target = v;
  d.goals[0]!.targetDate = '2027-06-01';
  d.goals[1]!.monthlyContribution = Math.min(v, -100);
  d.bills[0]!.amount = v;
  d.categories.find(c => c.id === 'cat_food')!.monthlyPlan = Math.min(v, -100);
  d.settings.monthlyTaxReserve = Math.min(v, -100);
  d.settings.taxAllowances = [{ label: 'SSO', amount: Math.min(v, -100) }, { label: 'RMF', amount: B(100) }];
  return d;
};
const open = (d: NexusData) => new NexusService(new MemoryStore(d), () => '2026-12-23');

test('amounts of zero or below are restored as they are, and named', () => {
  for (const v of [0, B(-500)]) {
    const old = flawed(v), a = open(old), b = make();
    const info = b.inspectBackup(JSON.parse(a.exportBackup()));
    assert.deepEqual(info.fix.map(p => `${p.kind}.${p.field}`).sort(), ['allowance.amount', 'bill.amount', 'category.monthlyPlan', 'goal.monthlyContribution', 'goal.target', 'settings.monthlyTaxReserve']);
    assert.ok(info.fix.every(p => p.name || p.kind === 'settings'));
    b.replaceAll(JSON.parse(a.exportBackup()));
    assert.deepEqual(b.snapshot(), old, 'no value was corrected');
    assert.deepEqual(b.check().broken, []);
  }
});

/** Every number in a result must be one that can be shown. */
const finite = (x: unknown, at: string): void => {
  if (typeof x === 'number') assert.ok(Number.isFinite(x), `${at} is ${x}`);
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) finite(v, `${at}.${k}`);
};
const readEverything = (s: NexusService) => {
  for (const [name, get] of Object.entries({
    dashboard: () => s.getDashboard(), route: () => s.getBillRoute(), plan: () => s.getPlanSummary(), savings: () => s.getSavings(), days: () => s.getDays(), today: () => s.getToday(),
    runway: () => s.getRunway(), tax: () => s.getTax(), accounts: () => s.getAccountSummary(), contents: () => s.getContents(), goals: () => s.getGoals().map(g => s.getGoalPlan(g.goalId)),
    preview: () => s.previewEntry({ date: s.today(), type: 'expense', amount: 100, accountId: 'acc_bank', categoryId: 'cat_food' }),
  })) finite(get(), name);
};

test('wrong amounts count as 0: no NaN or Infinity, and they never add money', () => {
  for (const v of [0, B(-500)]) for (const incomeMode of ['regular', 'none'] as const) {
    const d = flawed(v); d.settings.incomeMode = incomeMode;
    const s = open(d);
    readEverything(s);
    const none = structuredClone(d);
    none.bills[0]!.amount = 0; none.settings.monthlyTaxReserve = 0; none.goals[1]!.monthlyContribution = 0; none.settings.taxAllowances.shift();
    assert.equal(s.getSafeToSpend().safeToSpend, open(none).getSafeToSpend().safeToSpend);
    assert.equal(s.getRunway().days, open(none).getRunway().days);
    assert.equal(s.getTax().actual.tax, open(none).getTax().actual.tax);
    const g = s.getGoals()[0]!;
    assert.deepEqual([g.status, g.percent], ['no_target', 0], 'a goal without an amount is not finished');
    assert.throws(() => s.closeGoal(g.goalId, { outcome: 'kept' }));
  }
});

test('undoing a restore works even when the old data could not have been restored', () => {
  const d = demo().snapshot();
  (d.transactions[3] as any).amount = 'x';
  const s = open(d), undo = s.replaceAll(demo().snapshot());
  assert.deepEqual(s.check().broken, []);
  undo();
  assert.deepEqual(s.snapshot(), d);
});

test('account summary: all accounts, and shares of the money there is', () => {
  const svc = make();
  for (const [id, v] of [['acc_bank', 600], ['acc_tmw', -50], ['acc_savings', 200]] as const) svc.updateAccount(id, { openingBalance: B(v) });
  const s = svc.getAccountSummary();
  assert.deepEqual([s.total, s.spendable, s.savings], [B(750), B(550), B(200)]);
  assert.deepEqual(s.accounts.map(a => a.share), [0.75, 0, 0, 0.25]);
  assert.deepEqual(make().getAccountSummary().accounts.map(a => a.share), [0, 0, 0, 0]);
});

test('tax: income per category adds up, and the reserve covers what is left', () => {
  const svc = make('2026-10-10');
  svc.addTransaction({ type: 'income', amount: B(60_000), accountId: 'acc_bank', categoryId: 'cat_salary', date: '2026-10-01' });
  svc.addTransaction({ type: 'income', amount: B(400_000), withheld: B(1_000), accountId: 'acc_bank', categoryId: 'cat_freelance', date: '2026-10-02' });
  svc.updateCategory('cat_freelance', { archived: true });
  const t = svc.getTax(2026);
  assert.equal(t.income.reduce((a, i) => a + i.amount, 0), t.actual.totalGross);
  assert.equal(t.reserve!.months, 3);
  assert.ok(t.reserve!.perMonth * 3 >= t.projected.remaining && (t.reserve!.perMonth - 100) * 3 < t.projected.remaining);
  assert.equal(svc.getTax(2025).reserve, undefined);
});
