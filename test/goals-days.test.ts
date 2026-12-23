// NEXUS v4 engine: closing goals, savings, quiet days and the day-by-day view (NEXUS-V4.md section 4.4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClosedGoalError, NexusService, type CloseGoalInput } from '../src/service.js';
import { MemoryStore } from '../src/store.js';
import { defaultData } from '../src/seed.js';
import { runNexusTool } from '../src/ai-tools.js';
import type { DateStr } from '../src/types.js';
import { dayScale } from '../src/engines/days.js';
import { groupCategories, summarize } from '../src/engines/ledger.js';

const B = (n: number) => Math.round(n * 100);
const TODAY = '2026-11-20';

/** Bank 20,000 · savings 50,000. PC: target 30,000, saved 30,000 (28,000 earmarked + 2,000 moved this cycle).
 *  Trip: target 40,000, saved 5,000. So 52,000 in savings: 35,000 assigned, 17,000 unassigned. */
function setup(today: DateStr = TODAY) {
  const store = new MemoryStore();
  let saves = 0;
  const save = store.save.bind(store);
  store.save = d => { saves++; save(d); };
  const svc = new NexusService(store, () => today);
  svc.updateAccount('acc_bank', { openingBalance: B(20_000) });
  svc.updateAccount('acc_savings', { openingBalance: B(50_000) });
  svc.setPlans({ cat_shopping: B(3_000) });
  const pc = svc.addGoal({ name: 'PC', target: B(30_000), monthlyContribution: B(3_000) }).id;
  const trip = svc.addGoal({ name: 'Trip', target: B(40_000), monthlyContribution: B(1_000) }).id;
  svc.assignSavings(pc, B(28_000));
  svc.assignSavings(trip, B(5_000));
  svc.contributeToGoal(pc, B(2_000), 'acc_bank');
  svc.addTransaction({ type: 'expense', amount: B(100), accountId: 'acc_bank', categoryId: 'cat_food' });
  return { svc, pc, trip, saves: () => saves };
}
const numbers = (svc: NexusService) => ({
  savings: svc.getSavings(), safe: svc.getSafeToSpend(), goals: svc.getGoals(), accounts: svc.getAccounts(),
  budgets: svc.getBudgets(), runway: svc.getRunway(), days: svc.getDays(), cashFlow: svc.getCashFlow(),
});
const fromSavings = (amount: number): CloseGoalInput =>
  ({ outcome: 'bought_from_savings', amount, accountId: 'acc_savings', categoryId: 'cat_shopping' });
const goalOf = (svc: NexusService, id: string) => svc.snapshot().goals.find(g => g.id === id)!;
/** The call must throw, save nothing and leave the data exactly as it was. */
function rejects(svc: NexusService, fn: () => unknown, msg: RegExp) {
  const before = svc.snapshot();
  assert.throws(fn, msg);
  assert.deepEqual(svc.snapshot(), before);
}

test('savings: total, assigned and unassigned; assignSavings cannot exceed what is free', () => {
  const { svc, pc } = setup();
  assert.deepEqual(svc.getSavings(), { total: B(52_000), assigned: B(35_000), held: 0, unassigned: B(17_000), deficit: 0 });
  assert.equal(svc.getGoals().find(g => g.goalId === pc)!.saved, B(30_000));
  rejects(svc, () => svc.assignSavings(pc, B(17_000) + 1), /more than the unassigned/);
  rejects(svc, () => svc.assignSavings(pc, 0), /must be > 0/);
  svc.assignSavings(pc, B(17_000));
  assert.equal(svc.getSavings().unassigned, 0);
});

test('savings: money withdrawn from under the goals is a deficit, not negative unassigned', () => {
  const { svc } = setup();
  svc.addTransaction({ type: 'transfer', amount: B(20_000), accountId: 'acc_savings', toAccountId: 'acc_bank' });
  const s = svc.getSavings();
  assert.equal(s.unassigned, 0);
  assert.equal(s.deficit, B(3_000));
});

test('savings: goal money sent to a spending account is progress but not part of savings', () => {
  const { svc, trip } = setup();
  svc.contributeToGoal(trip, B(500), 'acc_bank', 'acc_cash');
  assert.equal(svc.getGoals().find(g => g.goalId === trip)!.saved, B(5_500));
  assert.equal(svc.getSavings().assigned, B(35_000));
});

const outcomes: { input: CloseGoalInput; total: number; held: number; unassigned: number; closed: object }[] = [
  // PC had 30,000: paying 28,000 leaves 2,000 extra unassigned
  { input: fromSavings(B(28_000)), total: B(24_000), held: 0, unassigned: B(19_000), closed: { amount: B(28_000) } },
  { input: { outcome: 'bought_elsewhere', amount: B(29_000) }, total: B(52_000), held: 0, unassigned: B(47_000), closed: { amount: B(29_000) } },
  { input: { outcome: 'kept' }, total: B(52_000), held: B(30_000), unassigned: B(17_000), closed: { amount: B(30_000), held: B(30_000) } },
  { input: { outcome: 'dropped' }, total: B(52_000), held: 0, unassigned: B(47_000), closed: { amount: 0 } },
];
for (const o of outcomes) {
  test(`close goal as ${o.input.outcome}, then reopen gives back the exact numbers`, () => {
    const { svc, pc, trip, saves } = setup();
    const before = numbers(svc), n = saves();
    // 17,900 in the bank − Trip 1,000. PC is full after this cycle's 2,000, so its cap is min(3,000, 30,000 − 28,000) − 2,000 = 0
    assert.equal(before.safe.safeToSpend, B(16_900));

    const g = svc.closeGoal(pc, o.input);
    assert.equal(saves(), n + 1, 'one commit');
    assert.equal(g.archived, true);
    const { purchaseTxId, ...closed } = g.closed!;
    assert.deepEqual(closed, { outcome: o.input.outcome, date: TODAY, ...o.closed });
    assert.equal(!!purchaseTxId, o.input.outcome === 'bought_from_savings');
    assert.deepEqual(svc.getSavings(), { total: o.total, assigned: B(5_000), held: o.held, unassigned: o.unassigned, deficit: 0 });
    assert.equal(svc.getSafeToSpend().safeToSpend, B(16_900));
    assert.deepEqual(svc.getGoals().map(x => x.goalId), [trip]);
    rejects(svc, () => svc.closeGoal(pc, { outcome: 'dropped' }), /not open/);

    svc.reopenGoal(pc);
    assert.equal(saves(), n + 2, 'one commit');
    assert.deepEqual(numbers(svc), before);
    assert.equal(goalOf(svc, pc).closed, undefined);
  });
}

test('closing a goal that is still being funded releases its monthly reserve; reopening restores it', () => {
  const { svc, trip } = setup();
  svc.closeGoal(trip, { outcome: 'dropped' });
  assert.equal(svc.getSafeToSpend().safeToSpend, B(17_900));
  svc.reopenGoal(trip);
  assert.equal(svc.getSafeToSpend().safeToSpend, B(16_900));
});

test('kept needs the full target', () => {
  const { svc, trip } = setup();
  rejects(svc, () => svc.closeGoal(trip, { outcome: 'kept' }), /has not reached/);
});

test('a purchase may cost more than the goal saved, up to the unassigned savings', () => {
  const { svc, pc } = setup();
  rejects(svc, () => svc.closeGoal(pc, fromSavings(B(47_000) + 1)), /more than the savings available/);
  svc.closeGoal(pc, fromSavings(B(47_000)));
  assert.deepEqual(svc.getSavings(), { total: B(5_000), assigned: B(5_000), held: 0, unassigned: 0, deficit: 0 });
});

test('invalid purchases are refused and change nothing', () => {
  const { svc, pc } = setup();
  const small = svc.addAccount({ name: 'Small savings', kind: 'bank', openingBalance: B(100), spendable: false }).id;
  rejects(svc, () => svc.closeGoal(pc, { ...fromSavings(B(200)), accountId: small }), /Not enough money/);
  rejects(svc, () => svc.closeGoal(pc, { ...fromSavings(B(200)), accountId: 'acc_bank' }), /not a savings account/);
  rejects(svc, () => svc.closeGoal(pc, { ...fromSavings(B(200)), accountId: undefined }), /accountId required/);
  rejects(svc, () => svc.closeGoal(pc, { ...fromSavings(B(200)), categoryId: undefined }), /categoryId is required/);
  rejects(svc, () => svc.closeGoal(pc, fromSavings(0)), /must be > 0/);
  rejects(svc, () => svc.closeGoal(pc, { outcome: 'bought_elsewhere' }), /amount required/);
});

test('a goal purchase moves balance and cash flow, not budgets, runway burn or daily spending', () => {
  const { svc, pc } = setup();
  const a = numbers(svc);
  svc.closeGoal(pc, fromSavings(B(28_000)));
  const b = numbers(svc);
  const tx = svc.getTransactions().find(t => t.goalPurchaseId === pc)!;
  assert.equal(tx.goalId, undefined);
  assert.equal(b.accounts.find(x => x.id === 'acc_savings')!.balance, B(24_000));
  assert.equal(b.cashFlow.at(-1)!.expense - a.cashFlow.at(-1)!.expense, B(28_000));
  assert.deepEqual(b.budgets, a.budgets);
  assert.deepEqual(b.days, a.days);
  assert.deepEqual({ ...b.runway, withSavings: 0, daysWithSavings: 0 }, { ...a.runway, withSavings: 0, daysWithSavings: 0 });
  // also outside `unplanned` when the category has no plan
  svc.setPlans({ cat_shopping: 0 });
  assert.equal(svc.getBudgets().unplannedSpent, B(100));
});

test('voiding the purchase reopens the goal; undo closes it exactly as it was', () => {
  const { svc, pc, saves } = setup();
  const open = numbers(svc);
  svc.closeGoal(pc, fromSavings(B(28_000)));
  const closed = svc.snapshot(), id = goalOf(svc, pc).closed!.purchaseTxId!, n = saves();
  svc.voidTransaction(id, 'undo');
  assert.equal(saves(), n + 1, 'one commit');
  assert.deepEqual(numbers(svc), open);
  svc.unvoidTransaction(id);
  assert.equal(saves(), n + 2, 'one commit');
  assert.deepEqual(svc.snapshot(), closed);
});

test('an old purchase cannot be restored onto a goal that was closed again', () => {
  const { svc, pc } = setup();
  svc.closeGoal(pc, fromSavings(B(28_000)));
  const id = goalOf(svc, pc).closed!.purchaseTxId!;
  svc.reopenGoal(pc);
  svc.closeGoal(pc, { outcome: 'dropped' });
  rejects(svc, () => svc.unvoidTransaction(id), /already closed/);
});

test('editing the purchase keeps the link and the closed amount in step', () => {
  const { svc, pc } = setup();
  svc.closeGoal(pc, fromSavings(B(28_000)));
  const id = goalOf(svc, pc).closed!.purchaseTxId!;
  svc.updateTransaction(id, { amount: B(29_500), note: 'GPU' });
  assert.equal(svc.getTransactions().find(t => t.id === id)!.goalPurchaseId, pc);
  assert.equal(goalOf(svc, pc).closed!.amount, B(29_500));
  rejects(svc, () => svc.updateTransaction(id, { amount: B(47_000) + 1 }), /more than the savings available/);
  rejects(svc, () => svc.updateTransaction(id, { accountId: 'acc_bank' }), /not a savings account/);
  rejects(svc, () => svc.updateTransaction(id, { goalId: pc }), /plain expense/);
  rejects(svc, () => svc.updateTransaction(id, { date: '2026-11-21' }), /future/);
  // date moves too, so void + undo still restores the same record
  svc.updateTransaction(id, { date: '2026-11-18' });
  const closed = goalOf(svc, pc).closed;
  svc.voidTransaction(id); svc.unvoidTransaction(id);
  assert.deepEqual(goalOf(svc, pc).closed, closed);
});

test('a closed goal takes no edits or deposits; closed and earmarked cannot be set directly', () => {
  const { svc, pc, trip } = setup();
  svc.closeGoal(pc, { outcome: 'dropped' });
  rejects(svc, () => svc.updateGoal(pc, { archived: false }), /reopen it first/);
  rejects(svc, () => svc.contributeToGoal(pc, B(1), 'acc_bank'), /reopen it first/);
  rejects(svc, () => svc.assignSavings(pc, B(1)), /not open/);
  rejects(svc, () => svc.updateGoal(trip, { earmarked: B(1) } as object), /assignSavings/);
  // hidden in v3 (archived without closed) still works, and can be brought back
  svc.updateGoal(trip, { archived: true });
  assert.equal(svc.reopenGoal(trip).archived, false);
});

test('closing counts only the money that is really in savings accounts', () => {
  const svc = new NexusService(new MemoryStore(), () => TODAY);
  svc.updateAccount('acc_bank', { openingBalance: B(20_000) });
  svc.updateAccount('acc_savings', { openingBalance: B(10_000) });
  const a = svc.addGoal({ name: 'A', target: B(3_000), monthlyContribution: 0 }).id;
  const b = svc.addGoal({ name: 'B', target: B(10_000), monthlyContribution: 0 }).id;
  svc.contributeToGoal(a, B(3_000), 'acc_bank', 'acc_tmw');
  svc.assignSavings(b, B(10_000));
  assert.equal(svc.getGoals().find(g => g.goalId === a)!.saved, B(3_000));

  rejects(svc, () => svc.closeGoal(a, fromSavings(B(3_000))), /more than the savings available/);
  rejects(svc, () => svc.closeGoal(a, fromSavings(1)), /more than the savings available/);
  const g = svc.closeGoal(a, { outcome: 'kept' });
  assert.deepEqual(g.closed, { outcome: 'kept', date: TODAY, amount: B(3_000), held: 0 });
  assert.deepEqual(svc.getSavings(), { total: B(10_000), assigned: B(10_000), held: 0, unassigned: 0, deficit: 0 });
  svc.reopenGoal(a);

  // 1,000 of A moves into savings: exactly that much can be spent, also when the purchase is edited later
  svc.contributeToGoal(a, B(1_000), 'acc_tmw');
  assert.equal(svc.closeGoal(a, { outcome: 'kept' }).closed!.held, B(1_000));
  assert.equal(svc.getSavings().deficit, 0);
  svc.reopenGoal(a);
  svc.closeGoal(a, fromSavings(B(900)));
  const id = goalOf(svc, a).closed!.purchaseTxId!;
  svc.updateTransaction(id, { amount: B(1_000) });
  rejects(svc, () => svc.updateTransaction(id, { amount: B(1_000) + 1 }), /more than the savings available/);
  assert.equal(svc.getSavings().deficit, 0);
});

test('transactions cannot fund a closed goal, but its old ones can still be corrected', () => {
  const { svc, pc, trip } = setup();
  const save = (goalId?: string) => ({ type: 'transfer' as const, amount: B(10), accountId: 'acc_bank', toAccountId: 'acc_savings', goalId });
  const fund = svc.getTransactions().find(t => t.goalId === pc)!.id;
  const voided = svc.addTransaction(save(pc)).id;
  const other = svc.addTransaction(save(trip)).id;
  svc.voidTransaction(voided);
  svc.closeGoal(pc, { outcome: 'kept' });

  const closed = /Goal is closed/;
  rejects(svc, () => svc.addTransaction(save(pc)), closed);
  rejects(svc, () => svc.unvoidTransaction(voided), closed);
  rejects(svc, () => svc.updateTransaction(other, { goalId: pc }), closed);
  rejects(svc, () => svc.updateTransaction(fund, { amount: B(1) }), closed);
  rejects(svc, () => svc.updateTransaction(fund, { accountId: 'acc_cash' }), closed);
  rejects(svc, () => svc.updateTransaction(fund, { toAccountId: 'acc_tmw' }), closed);
  rejects(svc, () => svc.updateTransaction(fund, { goalId: trip }), closed);
  rejects(svc, () => svc.updateTransaction(fund, { goalId: null } as object), closed);
  // the edit sheet sends every field back, changed or not
  const t = svc.updateTransaction(fund, { type: 'transfer', amount: B(2_000), accountId: 'acc_bank', toAccountId: 'acc_savings', categoryId: null, note: 'fixed', date: '2026-11-19' } as object);
  assert.deepEqual([t.goalId, t.note, t.date], [pc, 'fixed', '2026-11-19']);

  svc.reopenGoal(pc);
  svc.unvoidTransaction(voided);
  svc.addTransaction(save(pc));
});

test('money of a closed goal cannot be voided until the goal is reopened', () => {
  for (const input of [{ outcome: 'kept' }, { outcome: 'dropped' }, fromSavings(B(28_000))] as CloseGoalInput[]) {
    const { svc, pc } = setup();
    const fund = svc.getTransactions().find(t => t.goalId === pc)!.id;
    svc.closeGoal(pc, input);
    rejects(svc, () => svc.voidTransaction(fund), /Goal is closed/);
    assert.throws(() => svc.voidTransaction(fund), (e: unknown) => e instanceof ClosedGoalError && e.goalId === pc);
    assert.equal(svc.getSavings().deficit, 0);
    svc.reopenGoal(pc);
    svc.voidTransaction(fund);
    svc.unvoidTransaction(fund);
  }
});

test('safe to spend never reserves more than the goal still needs', () => {
  const svc = new NexusService(new MemoryStore(), () => TODAY);
  svc.updateAccount('acc_bank', { openingBalance: B(20_000) });
  const g = svc.addGoal({ name: 'Almost', target: B(10_000), monthlyContribution: B(2_000) }).id;
  svc.contributeToGoal(g, B(9_500), 'acc_bank', 'acc_savings', '2026-10-15');
  assert.equal(svc.getSafeToSpend().reserved.goals, B(500));
  svc.contributeToGoal(g, B(200), 'acc_bank');
  assert.equal(svc.getSafeToSpend().reserved.goals, B(300));
  svc.contributeToGoal(g, B(300), 'acc_bank');
  assert.equal(svc.getSafeToSpend().reserved.goals, 0);
});

test('budget projection appears from day 5 and uses the pace so far', () => {
  const at = (today: string) => {
    const svc = new NexusService(new MemoryStore(), () => today);
    svc.setPlans({ cat_food: B(6_000) });
    svc.addTransaction({ type: 'expense', amount: B(1_000), accountId: 'acc_bank', categoryId: 'cat_food', date: '2026-11-01' });
    return svc;
  };
  assert.equal('projectedRemaining' in at('2026-11-04').getBudgets().lines[0]!, false);
  assert.equal(at('2026-11-05').getBudgets().lines[0]!.projectedRemaining, 0);            // 1,000 ÷ 5 × 30 = 6,000
  assert.equal(at('2026-11-10').getBudgets().lines[0]!.projectedRemaining, B(3_000));
});

test('budget page figures: time left, money per day, categories without a budget', () => {
  const svc = new NexusService(new MemoryStore(), () => '2026-12-22');       // 10 days left of 31, today included
  svc.setPlans({ cat_food: B(3_000), cat_transport: B(500) });
  const spend = (categoryId: string, amount: number, date: string) => svc.addTransaction({ type: 'expense', amount: B(amount), accountId: 'acc_bank', categoryId, date });
  spend('cat_food', 1_955, '2026-12-10');
  spend('cat_transport', 620, '2026-12-11');
  spend('cat_fun', 90, '2026-12-12');
  const b = svc.getBudgets();
  assert.equal(Math.round(b.timeLeft * 100), 29);
  assert.deepEqual(b.lines.map(l => [l.remaining, l.perDay, l.over]), [[B(1_045), B(104), false], [B(-120), 0, true]]);
  assert.equal(b.unplanned.find(u => u.categoryId === 'cat_fun')!.spent, B(90));
  assert.ok(!b.unplanned.some(u => u.categoryId === 'cat_food'));
  svc.addTransaction({ type: 'income', amount: B(1_000), withheld: B(30), accountId: 'acc_bank', categoryId: 'cat_salary', date: '2026-11-30' });
  spend('cat_food', 300, '2026-11-30'); spend('cat_food', 600, '2026-09-01'); spend('cat_food', 999, '2026-08-31');
  svc.addBill({ name: 'Net', amount: B(600), categoryId: 'cat_home', accountId: 'acc_bank', cadence: 'monthly', dueDay: 25, isSubscription: false });
  svc.addBill({ name: 'iCloud', amount: B(1_200), categoryId: 'cat_subs', accountId: 'acc_bank', cadence: 'yearly', dueDay: 1, dueMonth: 3, isSubscription: true });
  assert.deepEqual(svc.getPlanSummary(), { budgetLeft: B(925), billsDue: B(600), goalsSaved: 0, billsPerMonth: B(700), subscriptions: { count: 1, perMonth: B(100) }, previousIncome: B(970) });
  assert.equal(svc.getAverageSpent('cat_food'), B(300));                     // Sep, Oct, Nov
});

test('bill route: overdue bills come before today and the route ends at safe-to-spend', () => {
  const svc = new NexusService(new MemoryStore(), () => '2026-12-22');
  svc.updateAccount('acc_bank', { openingBalance: B(6_000) });
  const bill = (name: string, amount: number, dueDay: number) => svc.addBill({ name, amount: B(amount), dueDay, categoryId: 'cat_home', accountId: 'acc_bank', cadence: 'monthly', isSubscription: false, startDate: '2026-12-01' }).id;
  const rent = bill('Rent', 4_500, 5), net = bill('Net', 599, 15);
  bill('Today', 100, 22); bill('Spotify', 69, 27);
  svc.updateSettings({ monthlyTaxReserve: B(500) });
  svc.payBill(rent, { date: '2026-12-05' });
  const r = svc.getBillRoute();                                              // 1,500 left after rent
  assert.deepEqual(r.past.map(b => [b.name, b.overdue, b.after]), [['Rent', false, undefined], ['Net', true, B(901)]]);
  assert.deepEqual(r.next.map(b => [b.name, b.after]), [['Today', B(801)], ['Spotify', B(732)]]);
  assert.deepEqual([r.available, r.overdue, r.end], [B(1_500), B(599), B(232)]);
  assert.equal(r.end, svc.getSafeToSpend().safeToSpend);
  svc.payBill(net);
  assert.deepEqual([svc.getBillRoute().overdue, svc.getBillRoute().end], [0, B(232)]);
  svc.updateSettings({ monthlyTaxReserve: B(1_000) });
  assert.equal(svc.getBillRoute().end, B(-268));                             // short, not floored
  assert.equal(svc.getSafeToSpend().shortfall, B(268));
});

test('goal plan: suggested saving reaches the date, and the chart leaves room to move', () => {
  const svc = new NexusService(new MemoryStore(), () => '2026-07-31');
  svc.updateAccount('acc_savings', { openingBalance: B(10_000) });
  for (const [date, months] of [['2026-10-31', 3], ['2026-11-30', 4], ['2027-02-28', 7], ['2027-07-30', 11], ['2026-08-15', 1]] as const) {
    const m = svc.getSuggestedMonthly(B(20_000), date);
    assert.equal(m, Math.ceil(20_000 / months / 100) * B(100), date);
    const id = svc.addGoal({ name: date, target: B(20_000), monthlyContribution: m, targetDate: date }).id;
    const g = svc.getGoals().find(x => x.goalId === id)!;
    assert.equal(g.status === 'behind', date === '2026-08-15', date);        // under a month away: no monthly saving is in time
    assert.ok(svc.getGoalPlan(id).max >= m && svc.getGoalPlan(id).span >= months);
  }
  assert.equal(svc.getSuggestedMonthly(0), 0);
  const free = svc.addGoal({ name: 'No date', target: B(12_000), monthlyContribution: 0 }).id;
  assert.deepEqual(svc.getGoalPlan(free), { left: B(12_000), months: null, deadline: null, suggested: B(500), span: 36, max: B(1_500) });
  svc.updateGoal(free, { target: B(1_000) });
  svc.assignSavings(free, B(1_000));
  assert.equal(svc.getGoalPlan(free).months, 0);
});

test('a goal can start with unassigned savings, in one save; assigning can be undone', () => {
  const { svc, trip, saves } = setup();                                       // 17,000 unassigned
  rejects(svc, () => svc.addGoal({ name: 'X', target: B(20_000), monthlyContribution: 0 }, B(17_001)), /unassigned/);
  const n = saves(), id = svc.addGoal({ name: 'X', target: B(20_000), monthlyContribution: 0 }, B(7_000)).id;
  assert.equal(saves(), n + 1);
  assert.deepEqual([svc.getSavings().unassigned, svc.getGoals().find(g => g.goalId === id)!.saved], [B(10_000), B(7_000)]);
  const before = svc.snapshot();
  svc.assignSavings(trip, B(2_000));
  svc.unassignSavings(trip, B(2_000));
  assert.deepEqual(svc.snapshot(), before);
  rejects(svc, () => svc.unassignSavings(trip, B(5_001)), /more than/);
  svc.unassignSavings(id, B(7_000));
  assert.equal('earmarked' in goalOf(svc, id), false);
});

test('whatIf shows exactly what closing a goal does, and saves nothing', () => {
  for (const input of [fromSavings(B(29_000)), { outcome: 'bought_elsewhere', amount: B(31_000) }, { outcome: 'kept' }, { outcome: 'dropped' }] as CloseGoalInput[]) {
    const { svc, pc } = setup();
    const before = svc.snapshot();
    const seen = svc.whatIf(s => { s.closeGoal(pc, input); return numbers(s); });
    assert.deepEqual(svc.snapshot(), before);
    svc.closeGoal(pc, input);
    assert.deepEqual(numbers(svc), seen);
  }
});

test('AI tools report the projection in baht', async () => {
  const svc = new NexusService(new MemoryStore(), () => '2026-11-10');
  svc.setPlans({ cat_food: B(6_000) });
  svc.addTransaction({ type: 'expense', amount: B(1_000), accountId: 'acc_bank', categoryId: 'cat_food' });
  assert.equal((await runNexusTool(svc, 'nexus_get_budgets') as any).lines[0].projectedRemaining, 3_000);
});

test('days: cycle from the 25th across new year, with every state', () => {
  const svc = new NexusService(new MemoryStore(), () => '2027-01-03');
  svc.updateSettings({ cycleStartDay: 25 });
  const spend = (date: string, amount: number, categoryId = 'cat_food') =>
    svc.addTransaction({ type: 'expense', amount: B(amount), accountId: 'acc_bank', categoryId, date });
  spend('2026-12-28', 60); spend('2026-12-28', 40, 'cat_transport'); spend('2026-12-28', 15);
  const bill = svc.addBill({ name: 'Net', amount: B(599), categoryId: 'cat_home', accountId: 'acc_bank', cadence: 'monthly', dueDay: 5, isSubscription: false });
  svc.payBill(bill.id, { date: '2026-12-31' });
  svc.markQuietDay('2026-12-30');

  const days = svc.getDays();
  assert.equal(days.length, 31);
  assert.equal(days[0]!.date, '2026-12-25');
  assert.equal(days.at(-1)!.date, '2027-01-24');
  const on = (d: string) => days.find(x => x.date === d)!;
  assert.equal(on('2026-12-27').state, 'before_start');
  assert.deepEqual({ ...on('2026-12-28'), billsDue: [] },
    { date: '2026-12-28', spent: B(115), byCategory: { cat_food: B(75), cat_transport: B(40) }, billsDue: [], state: 'logged' });
  assert.equal(on('2026-12-29').state, 'missed');
  assert.equal(on('2026-12-30').state, 'quiet');
  assert.equal(on('2026-12-31').state, 'logged');     // only a bill: logged, but no everyday spending
  assert.equal(on('2026-12-31').spent, 0);
  assert.equal(on('2027-01-03').state, 'today');
  assert.equal(on('2027-01-04').state, 'future');
  assert.deepEqual(on('2027-01-05').billsDue.map(b => [b.billId, b.paid]), [[bill.id, true]]);
});

test('days: February has 28 or 29 days, and an empty ledger has no missed days', () => {
  const days = (today: string) => new NexusService(new MemoryStore(), () => today).getDays();
  assert.equal(days('2027-02-10').length, 28);
  assert.equal(days('2028-02-10').length, 29);
  assert.equal(days('2027-02-10').filter(d => d.state === 'before_start').length, 9);
  assert.equal(days('2027-02-10').some(d => d.state === 'missed'), false);
});

test('daily chart scale: 80th percentile rounded up to 100, at least 200', () => {
  const svc = new NexusService(new MemoryStore(), () => '2026-11-10');
  assert.equal(dayScale(svc.getDays()), B(200));
  const spend = (d: number, amount: number) => svc.addTransaction({ type: 'expense', amount: B(amount), accountId: 'acc_bank', categoryId: 'cat_food', date: `2026-11-${String(d).padStart(2, '0')}` });
  for (let d = 1; d <= 8; d++) spend(d, 210 + d);
  spend(9, 5_000); spend(10, 6_000);
  assert.equal(dayScale(svc.getDays()), B(300));    // the two expensive days do not set the scale
  // p80 is 218: an allowance up to twice that must fit in the chart, a larger one is ignored
  assert.equal(dayScale(svc.getDays(), B(100)), B(300));
  assert.equal(dayScale(svc.getDays(), B(350)), B(400));
  assert.equal(dayScale(svc.getDays(), B(436)), B(500));
  assert.equal(dayScale(svc.getDays(), B(437)), B(300));
});

test('today: an even share of what was free this morning, or the average without regular income', () => {
  const svc = new NexusService(new MemoryStore(), () => TODAY);       // 11 days left
  svc.updateAccount('acc_bank', { openingBalance: B(11_000) });
  svc.addTransaction({ type: 'expense', amount: B(1_100), accountId: 'acc_bank', categoryId: 'cat_food' });
  assert.deepEqual(svc.getToday(), { spent: B(1_100), allowance: B(1_000), left: B(-100) });
  svc.updateSettings({ monthlyTaxReserve: B(20_000) });               // nothing was free: no allowance from thin air
  assert.deepEqual(svc.getToday(), { spent: B(1_100), allowance: 0, left: B(-1_100) });
  svc.updateSettings({ incomeMode: 'none' });
  assert.deepEqual(svc.getToday(), { spent: B(1_100), allowance: B(1_100), left: 0 });
});

test('ledger summary: a goal bought with savings is an expense, but not in the category map', () => {
  const { svc, pc } = setup();
  svc.addTransaction({ type: 'income', amount: B(5_000), accountId: 'acc_bank', categoryId: 'cat_salary' });
  svc.voidTransaction(svc.addTransaction({ type: 'expense', amount: B(999), accountId: 'acc_bank', categoryId: 'cat_fun' }).id);
  const before = summarize(svc.getTransactions());
  svc.closeGoal(pc, fromSavings(B(28_000)));
  const s = summarize(svc.getTransactions({ includeVoided: true }));
  assert.equal(s.expense, before.expense + B(28_000));
  assert.equal(s.net, s.income - s.expense);
  assert.deepEqual([s.spent, s.byCategory], [before.spent, before.byCategory]);
  assert.equal(s.byCategory.reduce((a, c) => a + c.amount, 0), s.spent);
});

test('category map: at most 7 groups, the smallest ones together', () => {
  const cats = (n: number) => Array.from({ length: n }, (_, i) => ({ categoryId: `c${i}`, amount: B(100 - i) }));
  assert.equal(groupCategories(cats(7)).length, 7);
  const g = groupCategories(cats(9));
  assert.equal(g.length, 7);
  assert.deepEqual(g.at(-1)!.categoryIds, ['c6', 'c7', 'c8']);
  assert.equal(g.at(-1)!.amount, B(94 + 93 + 92));
  assert.ok(Math.abs(g.reduce((a, x) => a + x.share, 0) - 1) < 1e-9);
  assert.deepEqual(groupCategories([]), []);
});

test('days of an earlier cycle: no today or future, and forgotten days still show', () => {
  const svc = new NexusService(new MemoryStore(), () => TODAY);
  svc.addTransaction({ type: 'expense', amount: B(60), accountId: 'acc_bank', categoryId: 'cat_food', date: '2026-10-10' });
  const days = svc.getDays(TODAY, { from: '2026-10-01', to: '2026-11-01' });
  assert.equal(days.length, 31);
  assert.deepEqual([...new Set(days.map(d => d.state))], ['before_start', 'logged', 'missed']);
});

test('entry preview says what the home page will show after saving', () => {
  const svc = new NexusService(new MemoryStore(), () => TODAY);       // 11 days left
  svc.updateAccount('acc_bank', { openingBalance: B(11_000) });
  const entry = (o: object) => ({ type: 'expense' as const, amount: B(300), accountId: 'acc_bank', categoryId: 'cat_food', date: TODAY, ...o });
  const same = (o: object, editId?: string) => {
    const before = svc.snapshot(), p = svc.previewEntry(entry(o), editId);
    assert.deepEqual(svc.snapshot(), before);                          // a preview never saves
    const id = editId ? svc.updateTransaction(editId, entry(o)).id : svc.addTransaction(entry(o)).id;
    if (p.kind === 'today') assert.equal(p.left, svc.getToday().left);
    if (p.kind === 'per_day') assert.equal(p.perDay, svc.getToday().allowance);
    if (p.kind === 'runway') assert.equal(p.days, svc.getRunway().days);
    return { p, id };
  };
  const first = same({});
  assert.deepEqual(first.p, { kind: 'today', left: B(700) });
  assert.deepEqual(same({ amount: B(1_200) }, first.id).p, { kind: 'today', left: B(-200) });   // replaced, not added
  assert.deepEqual(same({ amount: B(1_100), date: '2026-11-19' }).p, { kind: 'per_day', perDay: B(900) });
  assert.deepEqual(same({ type: 'income', categoryId: 'cat_salary', amount: B(2_200) }).p, { kind: 'per_day', perDay: B(1_100) });
  assert.deepEqual(same({ type: 'transfer', categoryId: undefined, toAccountId: 'acc_savings', amount: B(1_100) }).p, { kind: 'per_day', perDay: B(1_000) });
  svc.updateSettings({ incomeMode: 'none' });
  assert.equal(same({}).p.kind, 'runway');
  assert.equal(same({ type: 'income', categoryId: 'cat_other_in' }).p.kind, 'runway');
});

test('withholding tax: the account gets the amount after tax, the tax page still sees the full amount', () => {
  const svc = new NexusService(new MemoryStore(), () => TODAY);       // 11 days left
  svc.updateAccount('acc_bank', { openingBalance: B(11_000) });
  svc.addTransaction({ type: 'expense', amount: B(200), accountId: 'acc_bank', categoryId: 'cat_food', date: '2026-11-19' });
  const before = numbers(svc);
  const bank = () => svc.getAccounts().find(a => a.id === 'acc_bank')!.balance;
  const job = { type: 'income' as const, amount: B(4_500), withheld: B(135), accountId: 'acc_bank', categoryId: 'cat_freelance', date: TODAY };
  const check = (net: number, gross: number, withheld: number) => {
    assert.equal(bank(), B(10_800 + net));
    assert.equal(svc.getSafeToSpend().available, B(10_800 + net));
    assert.equal(svc.getRunway().spendable, B(10_800 + net));
    assert.equal(svc.getRunway().incomeInWindow, B(net));
    assert.equal(svc.getCashFlow(1)[0]!.income, B(net));
    const s = summarize(svc.getTransactions());
    assert.deepEqual([s.income, s.net], [B(net), B(net - 200)]);
    const { actual } = svc.getTax(2026);
    assert.deepEqual([actual.totalGross, actual.withheld], [B(gross), B(withheld)]);
  };
  const p = svc.previewEntry(job);
  const t = svc.addTransaction(job);
  check(4_365, 4_500, 135);
  assert.deepEqual(p, { kind: 'per_day', perDay: svc.getToday().allowance });

  const edit = { ...job, amount: B(5_000), withheld: B(150) };
  const p2 = svc.previewEntry(edit, t.id);
  svc.updateTransaction(t.id, edit);
  check(4_850, 5_000, 150);
  assert.deepEqual(p2, { kind: 'per_day', perDay: svc.getToday().allowance });

  const { withheld: _, ...noTax } = job;
  const p3 = svc.previewEntry(noTax, t.id);                            // the old tax must not linger in the preview
  svc.updateTransaction(t.id, { ...noTax, withheld: null } as object);
  check(4_500, 4_500, 0);
  assert.deepEqual(p3, { kind: 'per_day', perDay: svc.getToday().allowance });

  svc.updateTransaction(t.id, { withheld: B(135) });
  check(4_365, 4_500, 135);
  svc.voidTransaction(t.id);
  assert.deepEqual(numbers(svc), before);
  svc.unvoidTransaction(t.id);
  check(4_365, 4_500, 135);
});

test('entry preview without any spending has no runway, and a bill paid today is not everyday spending', () => {
  const svc = new NexusService(new MemoryStore(), () => TODAY);
  const income = { type: 'income' as const, amount: B(500), accountId: 'acc_bank', categoryId: 'cat_other_in', date: TODAY };
  const bill = svc.addBill({ name: 'Net', amount: B(599), categoryId: 'cat_home', accountId: 'acc_bank', cadence: 'monthly', dueDay: 25, isSubscription: false });
  const paid = svc.payBill(bill.id);
  assert.equal(svc.previewEntry({ type: 'expense', amount: B(650), accountId: 'acc_bank', categoryId: 'cat_home', date: TODAY }, paid.id).kind, 'per_day');
  svc.updateBill(bill.id, { active: false });
  svc.updateSettings({ incomeMode: 'none' });
  assert.deepEqual(svc.previewEntry(income), { kind: 'runway', days: null, lowData: true });
});

test('search finds notes, categories, accounts, goals and transfers', () => {
  const { svc, pc } = setup();
  const n = (text: string) => svc.getTransactions({ text }).length;
  svc.addTransaction({ type: 'transfer', amount: B(50), accountId: 'acc_bank', toAccountId: 'acc_tmw' });
  svc.addTransaction({ type: 'expense', amount: B(40), accountId: 'acc_tmw', categoryId: 'cat_transport', note: 'BTS' });
  assert.equal(n('โอน'), 2);
  assert.equal(n('pc'), 1);
  assert.equal(n('bts'), 1);
  assert.equal(n(svc.getAccounts().find(a => a.id === 'acc_tmw')!.name), 2);      // from and to
  assert.equal(n(svc.getCategories().find(c => c.id === 'cat_food')!.name), 1);
  svc.closeGoal(pc, fromSavings(B(25_000)));
  assert.equal(n('pc'), 2);                                                       // the purchase too
  assert.equal(n('ไม่มีคำนี้'), 0);
});

test('quiet days: no future days, no days with transactions, and they can be undone', () => {
  const { svc } = setup();
  rejects(svc, () => svc.markQuietDay('2026-11-21'), /future/);
  rejects(svc, () => svc.markQuietDay(TODAY), /already has transactions/);
  rejects(svc, () => svc.markQuietDay('2026-02-30'), /Invalid date/);
  svc.markQuietDay('2026-11-19'); svc.markQuietDay('2026-11-18'); svc.markQuietDay('2026-11-19');
  assert.deepEqual(svc.snapshot().quietDays, ['2026-11-18', '2026-11-19']);
  svc.unmarkQuietDay('2026-11-19');
  assert.deepEqual(svc.snapshot().quietDays, ['2026-11-18']);
});

test('a v3 backup restores cleanly and does not keep the current quiet days', () => {
  const v3 = defaultData();
  v3.goals.push({ id: 'g1', name: 'Old', target: B(100), monthlyContribution: 0, archived: true }); // hidden in v3
  const { svc } = setup();
  svc.markQuietDay('2026-11-19');
  svc.replaceAll(JSON.parse(JSON.stringify(v3)));
  assert.deepEqual(svc.snapshot(), v3);
  assert.equal('quietDays' in svc.snapshot(), false);
  assert.equal(svc.snapshot().schemaVersion, 1);
});

test('a v4 backup round-trips with its new fields', () => {
  const { svc, pc } = setup();
  svc.closeGoal(pc, fromSavings(B(28_000)));
  svc.markQuietDay('2026-11-19');
  const copy = new NexusService(new MemoryStore(), () => TODAY);
  copy.replaceAll(JSON.parse(JSON.stringify(svc.snapshot())));
  assert.deepEqual(copy.snapshot(), svc.snapshot());
});

test('a new goal can be removed while nothing refers to it', () => {
  const { svc, pc, saves } = setup();
  const before = svc.snapshot(), was = numbers(svc);
  const id = svc.addGoal({ name: 'Phone', target: B(9_000), monthlyContribution: B(500) }, B(1_000)).id;
  const n = saves();
  svc.removeGoal(id);
  assert.equal(saves(), n + 1);
  assert.deepEqual(svc.snapshot(), before);
  assert.deepEqual(numbers(svc), was);

  // goals with entries stay, even when the only entry is voided or the goal is closed
  const refused = (goalId: string, why: RegExp) => { const d = svc.snapshot(); assert.throws(() => svc.removeGoal(goalId), why); assert.deepEqual(svc.snapshot(), d); };
  refused(pc, /has transactions/);
  const g2 = svc.addGoal({ name: 'Bag', target: B(900), monthlyContribution: 0 }).id;
  svc.voidTransaction(svc.contributeToGoal(g2, B(100), 'acc_bank').id);
  refused(g2, /has transactions/);
  const g3 = svc.addGoal({ name: 'Hat', target: B(300), monthlyContribution: 0 }).id;
  svc.closeGoal(g3, { outcome: 'dropped' });
  refused(g3, /closed/);
  refused('goal_nope', /Unknown goal/);
});
