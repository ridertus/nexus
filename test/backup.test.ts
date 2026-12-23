// Backup files: what goes out can come back, and a bad file never touches the data (NEXUS-V4.md section 5.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BackupError } from '../src/backup.js';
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
    exportedAt: '2026-12-23T18:30:00.000Z', loose: 0, voided: 1, transactions: a.getTransactions().length, lastDate: '2026-12-23',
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
  broken('goal target', d => { d.goals[0].target = -1; });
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
  assert.ok(svc.inspectBackup(d).loose > 0);
  svc.replaceAll(d);
  assert.deepEqual(svc.check().broken, []);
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
