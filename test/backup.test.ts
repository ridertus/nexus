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

test('data that is already wrong stays editable, but cannot get worse', () => {
  const s = open(flawed(0)), [g0, g1] = s.snapshot().goals as [any, any], bill = s.getBills()[0]!;
  s.updateGoal(g0.id, { name: 'A' }); s.updateGoal(g0.id, { target: 0, targetDate: undefined });   // a form sends every field
  s.updateGoal(g1.id, { name: 'B', monthlyContribution: -100 });
  s.updateBill(bill.id, { name: 'C', amount: 0 });
  s.updateCategory('cat_food', { name: 'D' });
  s.updateSettings({ incomeMode: 'none' });
  s.updateSettings({ taxAllowances: s.getSettings().taxAllowances.slice(0, 1) });
  s.addTransaction({ type: 'expense', amount: B(10), accountId: 'acc_bank', categoryId: 'cat_food' });
  const before = s.snapshot(), no = (run: () => unknown) => assert.throws(run);
  no(() => s.updateGoal(g0.id, { target: -5 }));
  no(() => s.updateGoal(g1.id, { target: 0 }));
  no(() => s.updateBill(bill.id, { amount: -5 }));
  no(() => s.updateSettings({ taxAllowances: [...s.getSettings().taxAllowances, { label: 'again', amount: -100 }] }));
  assert.deepEqual(s.snapshot(), before);
  // corrected once, it cannot go back
  s.updateGoal(g0.id, { target: B(100) });
  no(() => s.updateGoal(g0.id, { target: 0 }));
});

test('commands refuse values a backup could not hold, and change nothing', () => {
  const s = demo(), before = s.snapshot(), goal = before.goals[0]!, bill = before.bills[0]!;
  const no = (name: string, run: () => unknown) => { assert.throws(run, name); assert.deepEqual(s.snapshot(), before, name); };
  const newGoal = { name: 'x', target: 100, monthlyContribution: 0 }, newBill = { name: 'x', amount: 100, categoryId: 'cat_home', accountId: 'acc_bank', cadence: 'monthly' as const, dueDay: 1, isSubscription: false };
  for (const v of [-1, 10.5, NaN, Infinity, 1e19, null, '5'] as any[]) {
    no(`addGoal saving ${v}`, () => s.addGoal({ ...newGoal, monthlyContribution: v }));
    no(`updateGoal saving ${v}`, () => s.updateGoal(goal.id, { monthlyContribution: v }));
    no(`updateCategory ${v}`, () => s.updateCategory('cat_food', { monthlyPlan: v }));
    no(`addCategory ${v}`, () => s.addCategory({ name: 'x', kind: 'expense', monthlyPlan: v }));
    no(`reserve ${v}`, () => s.updateSettings({ monthlyTaxReserve: v }));
    no(`allowance ${v}`, () => s.updateSettings({ taxAllowances: [{ label: 'x', amount: v }] }));
  }
  for (const v of [0, -1, 10.5, NaN, 1e19, null, undefined] as any[]) {
    no(`addGoal target ${v}`, () => s.addGoal({ ...newGoal, target: v }));
    no(`updateGoal target ${v}`, () => s.updateGoal(goal.id, { target: v }));
    no(`addBill ${v}`, () => s.addBill({ ...newBill, amount: v }));
    no(`updateBill ${v}`, () => s.updateBill(bill.id, { amount: v }));
  }
  no('goal date', () => s.updateGoal(goal.id, { targetDate: '2026-02-31' }));
  no('bill day', () => s.updateBill(bill.id, { dueDay: 32 }));
  no('bill account', () => s.updateBill(bill.id, { accountId: 'gone' }));
  no('bill category', () => s.updateBill(bill.id, { categoryId: 'cat_salary' }));
  no('bill month', () => s.updateBill(bill.id, { cadence: 'yearly', dueMonth: undefined }));
  no('account type', () => s.updateAccount('acc_bank', { kind: 'gold' as any }));
  no('empty name', () => s.updateGoal(goal.id, { name: undefined }));
});

test('undoing a restore works even when the old data could not have been restored', () => {
  const d = demo().snapshot();
  (d.transactions[3] as any).amount = 'x';
  const s = open(d), undo = s.replaceAll(demo().snapshot());
  assert.deepEqual(s.check().broken, []);
  undo();
  assert.deepEqual(s.snapshot(), d);
});

// ---------------- any commands, in any order ----------------
test('whatever the commands did, the backup restores to the same data', () => {
  let refused = 0, done = 0;
  for (let seed = 1; seed <= 12; seed++) {
    let x = seed * 7919;
    const rnd = () => { x = (x + 0x6D2B79F5) | 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
    const s = seed % 3 ? make() : open(flawed(seed % 2 ? 0 : B(-500)));
    const bad = [0, -1, B(-300), 10.5, NaN, Infinity, 1e19, null, undefined, '12', ''] as any[];
    const money = (): any => rnd() < .2 ? pick(bad) : Math.floor(rnd() * B(3000)) + 1;
    const id = (xs: { id: string }[]) => rnd() < .04 ? 'gone' : pick(xs)?.id ?? 'none';
    const text = (): any => pick(['a', ' ข้าว "มัน" ไก่ ', '<b>x</b>', '\n\u2028', '\ud800', '', undefined, null]);
    const date = (): any => pick(['2026-12-23', '2026-12-01', '2026-11-15', '2025-02-28', '2027-03-01', '2026-02-30', 'soon', '', undefined]);
    const accs = () => s.getAccounts(true), cats = () => s.getCategories(true), txs = () => s.getTransactions({ includeVoided: true }), goals = () => s.snapshot().goals, bills = () => s.getBills();
    const entry = (): any => { const type = pick(['income', 'expense', 'transfer', 'expense']); return { type, amount: money(), accountId: id(accs()), date: date(), note: text(), withheld: rnd() < .2 ? money() : undefined, ...(type === 'transfer' ? { toAccountId: id(accs()) } : { categoryId: id(cats().filter(c => c.kind === type)) }), ...(rnd() < .2 && goals().length ? { goalId: id(goals()) } : {}), ...(rnd() < .1 && bills().length ? { billId: id(bills()) } : {}) }; };
    const goal = (): any => ({ name: text(), target: money(), monthlyContribution: pick([0, money()]), targetDate: date() });
    const bill = (): any => ({ name: text(), amount: money(), categoryId: id(cats()), accountId: id(accs()), cadence: pick(['monthly', 'yearly', 'monthly', 'weekly']), dueDay: pick([1, 15, 31, 0, 32, 2.5]), dueMonth: pick([undefined, 1, 12, 13]), startDate: date(), isSubscription: rnd() < .5 });
    const part = (o: any) => Object.fromEntries(Object.entries(o).filter(() => rnd() < .4));
    const commands: (() => unknown)[] = [
      () => s.addTransaction(entry()), () => s.addTransaction(entry()), () => s.addTransaction(entry()), () => s.updateTransaction(id(txs()), part(entry())),
      () => s.voidTransaction(id(txs()), pick([undefined, 'x'])), () => s.unvoidTransaction(id(txs())),
      () => s.addAccount({ name: text(), kind: pick(['bank', 'wallet', 'cash', 'gold']) as any, openingBalance: money(), spendable: pick([true, false, undefined]) as any }),
      () => s.updateAccount(id(accs()), part({ name: text(), openingBalance: money(), spendable: rnd() < .5, archived: rnd() < .2 })),
      () => s.addCategory({ name: text(), kind: pick(['income', 'expense']), monthlyPlan: money(), taxSection: pick([undefined, '40(1)', '40(8)', '40(9)']) as any }),
      () => s.updateCategory(id(cats()), part({ name: text(), monthlyPlan: money(), taxSection: pick([undefined, '40(2)', '']), icon: text(), archived: rnd() < .2 }) as any),
      () => s.setPlans({ [id(cats())]: money() }),
      () => s.addBill(bill()), () => s.updateBill(id(bills()), part({ ...bill(), active: rnd() < .8 })), () => s.payBill(id(bills()), { date: date(), amount: money() }),
      () => s.addGoal(goal(), pick([0, 0, money()])), () => s.updateGoal(id(goals()), part(goal())), () => s.removeGoal(id(goals())),
      () => s.contributeToGoal(id(goals()), money(), 'acc_bank'), () => s.assignSavings(id(goals()), money()), () => s.unassignSavings(id(goals()), money()),
      () => s.closeGoal(id(goals()), { outcome: pick(['bought_from_savings', 'bought_elsewhere', 'kept', 'dropped']), amount: money(), accountId: 'acc_savings', categoryId: 'cat_shopping' }), () => s.reopenGoal(id(goals())),
      () => s.markQuietDay(date()), () => s.unmarkQuietDay(date()),
      () => s.updateSettings(part({ cycleStartDay: pick([1, 25, 28, 31, 0]), monthlyTaxReserve: money(), incomeMode: pick(['regular', 'none', 'x']), section408DeductionRate: pick([.6, 0, 1, 2, NaN]), taxAllowances: [{ label: text(), amount: money() }] }) as any),
    ];
    const other = make();
    for (let i = 0; i < 60; i++) {
      try { pick(commands)(); done++; } catch { refused++; continue; }
      const file = s.exportBackup();
      other.replaceAll(JSON.parse(file));
      assert.equal(JSON.stringify(other.snapshot()), JSON.stringify(s.snapshot()), `seed ${seed}, step ${i}`);
      if (i % 10 === 0) readEverything(s);
    }
    readBackup(JSON.parse(s.exportBackup()));
    readEverything(s);
  }
  assert.ok(done > 250 && refused > 100, `ran ${done}, refused ${refused}`);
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
