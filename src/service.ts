// The one API everything else uses (Electron IPC, AI tools, CLI). Loads → validates → calls engines → saves.
import type { Account, Bill, Category, DateStr, Goal, GoalOutcome, ID, NexusData, Settings, Transaction } from './types.js';
import { type Satang, assertSatang } from './money.js';
import type { Store } from './store-types.js';
import { readBackup } from './backup.js';
import { checkData, countable, describeProblem, newProblems } from './check.js';
import { parseDate, todayBangkok, cycleFor, type DateRange } from './dates.js';
import { accountBalances, live, summarizeAccounts } from './engines/ledger.js';
import { calculateGoalPlan, suggestMonthly } from './engines/goal-plan.js';
import { averageSpent, calculatePlanSummary } from './engines/plan.js';
import { calculateBillRoute, calculateSafeToSpend, billsInCycle } from './engines/safe-to-spend.js';
import { calculateBudgets, calculateGoals, calculateCashFlow } from './engines/budget-goals.js';
import { calculateSavings, goalInSavings, goalSaved } from './engines/savings.js';
import { calculateDays, calculateToday } from './engines/days.js';
import { previewEntry, type PreviewInput } from './engines/preview.js';
import { estimateTax } from './engines/tax.js';
import { calculateRunway } from './engines/runway.js';

export class NexusError extends Error {}
/** The action touches money of a closed goal. The UI uses `goalId` to offer reopening it. */
export class ClosedGoalError extends NexusError {
  constructor(readonly goalId: ID) { super('Goal is closed; reopen it first'); }
}
const fail = (msg: string): never => { throw new NexusError(msg); };
const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${globalThis.crypto.randomUUID().slice(0, 6)}`;

export interface NewTransaction {
  date?: DateStr;                   // default: today (Bangkok)
  type: Transaction['type'];
  amount: Satang;
  accountId: ID;
  toAccountId?: ID;
  categoryId?: ID;
  note?: string;
  withheld?: Satang;
  goalId?: ID;
  billId?: ID;
  source?: Transaction['source'];
}

export interface CloseGoalInput {
  outcome: GoalOutcome;
  amount?: Satang;                  // bought_*: what was actually paid
  accountId?: ID;                   // bought_from_savings: the savings account that paid
  categoryId?: ID;                  // bought_from_savings: expense category
}

export interface TransactionQuery {
  from?: DateStr; to?: DateStr;     // inclusive from, exclusive to
  accountId?: ID; categoryId?: ID; type?: Transaction['type'];
  text?: string; includeVoided?: boolean; limit?: number;
}

export interface Draft { id: string; createdAt: string; summary: string; transaction: NewTransaction }

// Shared by the commands below; each runs inside a single commit.
const close = (g: Goal, closed: NonNullable<Goal['closed']>) => { g.closed = closed; g.archived = true; };
const reopen = (g: Goal) => { delete g.closed; g.archived = false; };
const markVoided = (t: Transaction, reason?: string) => {
  t.voided = true;
  if (reason) t.note = `${t.note ? t.note + ' · ' : ''}[void: ${reason}]`;
};

/** `earmarked` and `closed` have rules of their own: assignSavings, closeGoal and reopenGoal. */
function rejectManagedGoalFields(patch: object) {
  if ('earmarked' in patch || 'closed' in patch) fail('Use assignSavings / closeGoal / reopenGoal');
}

/** Can this open goal be bought with savings? `data` must not contain the purchase yet. */
function checkPurchase(data: NexusData, goalId: ID, t: Transaction, asOf: DateStr) {
  const acc = data.accounts.find(a => a.id === t.accountId)!;
  if (acc.spendable) fail(`"${acc.name}" is not a savings account`);
  const own = goalInSavings(data, data.goals.find(g => g.id === goalId)!, asOf);
  if (t.amount > own + calculateSavings(data, asOf).unassigned) fail('amount is more than the savings available for this goal');
  if (t.amount > (accountBalances(data.accounts, data.transactions, asOf).get(acc.id) ?? 0)) fail(`Not enough money in "${acc.name}"`);
}

export class NexusService {
  private _data: NexusData;
  /** Always current: reloads if another process (CLI ↔ Roomie) wrote the file since we last touched it. */
  private get data(): NexusData {
    if (this.store.isStale?.()) this._data = this.store.load();
    return this._data;
  }
  private drafts = new Map<string, Draft>();
  private listeners = new Set<() => void>();

  constructor(private store: Store, private clock: () => DateStr = () => todayBangkok()) {
    this._data = store.load();
  }

  today() { return this.clock(); }
  onChange(fn: () => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /** Every change goes through here. What a command leaves behind must pass the same check as a backup file, so a backup can always be restored. */
  private commit(mutate: (d: NexusData) => void, trusted = false) {
    const before = this.data, next = structuredClone(before);
    mutate(next);
    const wrong = trusted ? undefined : newProblems(before, next)[0];
    if (wrong) fail(describeProblem(wrong));
    this.store.save(next);          // only swap in-memory state once the write succeeded
    this._data = next;
    for (const fn of this.listeners) fn();
  }

  /** Try commands on a copy and read the result. Nothing is saved, so what a form shows is what saving will do. */
  whatIf<T>(run: (s: NexusService) => T): T {
    const copy = this.snapshot();
    return run(new NexusService({ load: () => copy, save: () => {} }, this.clock));
  }

  // ---------------- read ----------------
  /** The data as the engines should see it. Use `data` to show or change a stored value. */
  private get figures() { return countable(this.data); }
  snapshot(): NexusData { return structuredClone(this.data); }
  getSettings(): Settings { return structuredClone(this.data.settings); }
  getAccounts(includeArchived = false) {
    const bal = accountBalances(this.data.accounts, this.data.transactions, this.today());
    return this.data.accounts.filter(a => includeArchived || !a.archived).map(a => ({ ...a, balance: bal.get(a.id) ?? 0 }));
  }
  getAccountSummary() { return summarizeAccounts(this.getAccounts()); }
  getCategories(includeArchived = false) { return this.data.categories.filter(c => includeArchived || !c.archived).map(c => ({ ...c })); }
  getBills() { return this.data.bills.map(b => ({ ...b })); }

  getTransactions(q: TransactionQuery = {}): Transaction[] {
    const text = q.text?.toLowerCase();
    const names = new Map([...this.data.categories, ...this.data.accounts, ...this.data.goals].map(x => [x.id, x.name]));
    // everything a list shows about an entry; transfers have no category, so the word itself finds them
    const words = (t: Transaction) => [t.note, t.type === 'transfer' ? 'โอน' : '', ...[t.categoryId, t.accountId, t.toAccountId, t.goalId, t.goalPurchaseId].map(id => names.get(id ?? ''))].join('\n').toLowerCase();
    const out = this.data.transactions.filter(t =>
      (q.includeVoided || !t.voided) &&
      (!q.from || t.date >= q.from) && (!q.to || t.date < q.to) &&
      (!q.accountId || t.accountId === q.accountId || t.toAccountId === q.accountId) &&
      (!q.categoryId || t.categoryId === q.categoryId) &&
      (!q.type || t.type === q.type) &&
      (!text || words(t).includes(text)),
    ).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
    return structuredClone(q.limit ? out.slice(0, q.limit) : out);
  }

  getSafeToSpend(asOf = this.today()) { return calculateSafeToSpend(this.figures, asOf); }
  getBudgets(asOf = this.today()) { return calculateBudgets(this.figures, asOf); }
  getBillRoute(asOf = this.today()) { return calculateBillRoute(this.figures, asOf); }
  getPlanSummary(asOf = this.today()) { return calculatePlanSummary(this.figures, asOf); }
  getAverageSpent(categoryId: ID, cycles = 3) { return averageSpent(this.figures, this.today(), categoryId, cycles); }
  getGoals(asOf = this.today()) { return calculateGoals(this.figures, asOf); }
  getGoalPlan(goalId: ID, asOf = this.today()) { return calculateGoalPlan(this.figures, asOf, this.goal(goalId, this.figures)); }
  getSuggestedMonthly(left: Satang, targetDate?: DateStr) { return suggestMonthly(left, this.today(), targetDate); }
  getSavings(asOf = this.today()) { return calculateSavings(this.figures, asOf); }
  getDays(asOf = this.today(), cycle?: DateRange) { return calculateDays(this.figures, asOf, cycle); }
  getToday(asOf = this.today()) { return calculateToday(this.figures, asOf); }
  previewEntry(input: PreviewInput, editId?: ID) { return previewEntry(this.figures, this.today(), input, editId); }
  getCashFlow(months = 6, asOf = this.today()) { return calculateCashFlow(this.figures, asOf, months); }
  getRunway(asOf = this.today(), window = 30) { return calculateRunway(this.figures, asOf, window); }
  getTax(year = Number(this.today().slice(0, 4))) { return estimateTax(this.figures, year, this.today()); }
  getUpcomingBills(asOf = this.today()) {
    return billsInCycle(this.figures.bills, this.figures, cycleFor(asOf, this.figures.settings.cycleStartDay));
  }

  /** Everything the dashboard needs in one call. */
  getDashboard(asOf = this.today()) {
    const accounts = this.getAccounts();
    return {
      asOf,
      totalBalance: accounts.reduce((s, a) => s + a.balance, 0),
      accounts,
      safeToSpend: this.getSafeToSpend(asOf),
      runway: this.data.settings.incomeMode === 'none' ? this.getRunway(asOf) : undefined,
      budgets: this.getBudgets(asOf),
      goals: this.getGoals(asOf),
      cashFlow: this.getCashFlow(6, asOf),
      upcomingBills: this.getUpcomingBills(asOf),
      recent: this.getTransactions({ limit: 10 }),
    };
  }

  // ---------------- validation ----------------
  private account(id: ID | undefined, label = 'accountId'): Account {
    const a = this.data.accounts.find(x => x.id === id);
    if (!a) fail(`Unknown ${label}: ${id}`);
    if (a!.archived) fail(`Account "${a!.name}" is archived`);
    return a!;
  }

  validateTransaction(input: NewTransaction): Transaction {
    const date = input.date ?? this.today();
    try { parseDate(date); } catch (e) { fail((e as Error).message); }
    assertSatang(input.amount);
    if (input.amount <= 0) fail('amount must be > 0 (type carries the direction)');
    this.account(input.accountId);
    if (input.type === 'transfer') {
      this.account(input.toAccountId, 'toAccountId');
      if (input.toAccountId === input.accountId) fail('Transfer needs two different accounts');
      if (input.categoryId) fail('Transfers have no category');
    } else {
      if (input.toAccountId) fail('toAccountId is only for transfers');
      if (!input.categoryId) fail('categoryId is required for income/expense');
      const c = this.data.categories.find(x => x.id === input.categoryId);
      if (!c) fail(`Unknown categoryId: ${input.categoryId}`);
      if (c!.kind !== input.type) fail(`Category "${c!.name}" is ${c!.kind}, not ${input.type}`);
    }
    if (input.withheld !== undefined) {
      assertSatang(input.withheld, 'withheld');
      if (input.type !== 'income' || input.withheld < 0 || input.withheld > input.amount) fail('withheld must be 0..amount on income');
    }
    if (input.goalId && !this.data.goals.some(g => g.id === input.goalId)) fail(`Unknown goalId: ${input.goalId}`);
    if (input.billId && !this.data.bills.some(b => b.id === input.billId)) fail(`Unknown billId: ${input.billId}`);
    const t: Transaction = {
      id: newId('tx'), date, type: input.type, amount: input.amount, accountId: input.accountId,
      source: input.source ?? 'manual', voided: false, createdAt: new Date().toISOString(),
    };
    for (const k of ['toAccountId', 'categoryId', 'withheld', 'goalId', 'billId'] as const) {
      if (input[k] !== undefined) (t as any)[k] = input[k];
    }
    const note = input.note?.trim();
    if (note) t.note = note;
    return t;
  }

  // ---------------- transactions ----------------
  /** The money behind a closed goal is settled: it cannot change until the goal is reopened. */
  private rejectClosedGoal(...ids: (ID | undefined)[]) {
    const id = ids.find(x => x && this.data.goals.find(g => g.id === x)?.closed);
    if (id) throw new ClosedGoalError(id);
  }

  addTransaction(input: NewTransaction): Transaction {
    const t = this.validateTransaction(input);
    this.rejectClosedGoal(t.goalId);
    this.commit(d => { d.transactions.push(t); });
    return structuredClone(t);
  }

  updateTransaction(id: ID, patch: Partial<NewTransaction>): Transaction {
    const old = this.data.transactions.find(t => t.id === id) ?? fail(`Unknown transaction ${id}`);
    if (old.voided) fail('Cannot edit a voided transaction');
    const { id: _i, createdAt, voided, source, ...rest } = old;
    // a link to a bill or goal that is gone cannot be kept; saving the entry removes it
    if (!this.data.bills.some(b => b.id === rest.billId)) delete rest.billId;
    if (!this.data.goals.some(g => g.id === rest.goalId)) delete rest.goalId;
    const merged = { ...rest, source, ...patch } as NewTransaction;
    // allow clearing optional fields by passing null
    for (const [k, v] of Object.entries(patch)) if (v === null) delete (merged as any)[k];
    const t: Transaction = { ...this.validateTransaction(merged), id, createdAt };
    if (old.goalPurchaseId && this.data.goals.some(g => g.id === old.goalPurchaseId)) {
      t.goalPurchaseId = old.goalPurchaseId;
      this.checkPurchaseEdit(old, t);
    }
    // note, date etc. can still be corrected after the goal is closed
    if ((['type', 'amount', 'accountId', 'toAccountId', 'goalId'] as const).some(k => t[k] !== old[k])) this.rejectClosedGoal(old.goalId, t.goalId);
    this.commit(d => {
      d.transactions[d.transactions.findIndex(x => x.id === id)] = t;
      const closed = d.goals.find(g => g.closed?.purchaseTxId === id)?.closed;
      if (closed) { closed.amount = t.amount; closed.date = t.date; }
    });
    return structuredClone(t);
  }

  voidTransaction(id: ID, reason?: string): void {
    const i = this.data.transactions.findIndex(t => t.id === id);
    if (i < 0) fail(`Unknown transaction ${id}`);
    this.rejectClosedGoal(this.data.transactions[i]!.goalId);
    this.commit(d => {
      const t = d.transactions[i]!;
      markVoided(t, reason);
      const g = d.goals.find(x => x.closed?.purchaseTxId === id);
      if (g) reopen(g);              // the purchase never happened, so the goal is open again
    });
  }

  /** Undo a void (used by the UI's "undo" toast). */
  unvoidTransaction(id: ID): void {
    const i = this.data.transactions.findIndex(t => t.id === id);
    if (i < 0) fail(`Unknown transaction ${id}`);
    const old = this.data.transactions[i]!;
    const bought = old.voided ? this.data.goals.find(g => g.id === old.goalPurchaseId) : undefined;
    if (old.voided) this.rejectClosedGoal(old.goalId);
    if (bought?.closed) fail(`Goal "${bought.name}" is already closed; reopen it first`);
    this.commit(d => {
      const t = d.transactions[i]!;
      t.voided = false;
      if (bought) close(d.goals.find(g => g.id === bought.id)!, { outcome: 'bought_from_savings', date: t.date, amount: t.amount, purchaseTxId: t.id });
      const note = t.note?.replace(/( · )?\[void: [^\]]*\]$/, '');
      if (note) t.note = note; else delete t.note;
    });
  }

  // ---------------- AI drafts (confirmed only by the human, via UI/IPC) ----------------
  proposeTransaction(input: NewTransaction): Draft {
    const t = this.validateTransaction({ ...input, source: 'ai' });
    const acc = this.data.accounts.find(a => a.id === t.accountId)!;
    const cat = this.data.categories.find(c => c.id === t.categoryId);
    const draft: Draft = {
      id: newId('draft'), createdAt: new Date().toISOString(),
      summary: `${t.type} ${(t.amount / 100).toFixed(2)} THB · ${acc.name}${cat ? ' · ' + cat.name : ''} · ${t.date}${t.note ? ' · ' + t.note : ''}`,
      transaction: { ...input, date: t.date, source: 'ai' },
    };
    this.drafts.set(draft.id, draft);
    return structuredClone(draft);
  }
  listDrafts(): Draft[] { return [...this.drafts.values()].map(d => structuredClone(d)); }
  confirmDraft(id: string): Transaction {
    const d = this.drafts.get(id) ?? fail(`No pending draft ${id} (already confirmed, discarded, or app restarted)`);
    const t = this.addTransaction(d.transaction);
    this.drafts.delete(id);
    return t;
  }
  discardDraft(id: string) { this.drafts.delete(id); }

  // ---------------- accounts / categories ----------------
  addAccount(a: Omit<Account, 'id' | 'archived'> & { archived?: boolean }): Account {
    if (!a.name?.trim()) fail('name required');
    assertSatang(a.openingBalance, 'openingBalance');
    const acc: Account = { archived: false, ...a, name: a.name.trim(), id: newId('acc') };
    this.commit(d => { d.accounts.push(acc); });
    return { ...acc };
  }
  updateAccount(id: ID, patch: Partial<Omit<Account, 'id'>>): Account {
    if (!this.data.accounts.some(a => a.id === id)) fail(`Unknown account ${id}`);
    if (patch.openingBalance !== undefined) assertSatang(patch.openingBalance, 'openingBalance');
    let out!: Account;
    this.commit(d => { const a = d.accounts.find(x => x.id === id)!; Object.assign(a, patch, { id }); out = { ...a }; });
    return out;
  }

  addCategory(c: Omit<Category, 'id' | 'archived'>): Category {
    if (!c.name?.trim()) fail('name required');
    if (c.monthlyPlan !== undefined) assertSatang(c.monthlyPlan, 'monthlyPlan');
    if (c.kind === 'expense' && c.taxSection) fail('taxSection is for income categories');
    const cat: Category = { ...c, name: c.name.trim(), id: newId('cat'), archived: false };
    this.commit(d => { d.categories.push(cat); });
    return { ...cat };
  }
  updateCategory(id: ID, patch: Partial<Omit<Category, 'id' | 'kind'>>): Category {
    if (!this.data.categories.some(c => c.id === id)) fail(`Unknown category ${id}`);
    if (patch.monthlyPlan !== undefined) assertSatang(patch.monthlyPlan, 'monthlyPlan');
    let out!: Category;
    this.commit(d => { const c = d.categories.find(x => x.id === id)!; Object.assign(c, patch, { id }); out = { ...c }; });
    return out;
  }
  /** Set this cycle's plan for many categories at once: { cat_food: 600000, ... } (satang). */
  setPlans(plans: Record<ID, Satang>) {
    for (const [id, v] of Object.entries(plans)) {
      const c = this.data.categories.find(x => x.id === id) ?? fail(`Unknown category ${id}`);
      if (c.kind !== 'expense') fail(`${c.name} is not an expense category`);
      assertSatang(v, 'plan'); if (v < 0) fail('plan must be >= 0');
    }
    this.commit(d => { for (const [id, v] of Object.entries(plans)) d.categories.find(c => c.id === id)!.monthlyPlan = v; });
  }

  // ---------------- bills ----------------
  addBill(b: Omit<Bill, 'id' | 'active'> & { active?: boolean }): Bill {
    this.account(b.accountId);
    assertSatang(b.amount); if (b.amount <= 0) fail('amount must be > 0');
    if (!Number.isInteger(b.dueDay) || b.dueDay < 1 || b.dueDay > 31) fail('dueDay must be 1..31');
    if (b.cadence === 'yearly' && !(b.dueMonth && b.dueMonth >= 1 && b.dueMonth <= 12)) fail('yearly bills need dueMonth 1..12');
    const c = this.data.categories.find(x => x.id === b.categoryId);
    if (!c || c.kind !== 'expense') fail('categoryId must be an expense category');
    if (b.startDate) parseDate(b.startDate);
    const bill: Bill = { active: true, startDate: this.today(), ...b, id: newId('bill') };
    this.commit(d => { d.bills.push(bill); });
    return { ...bill };
  }
  updateBill(id: ID, patch: Partial<Omit<Bill, 'id'>>): Bill {
    const old = this.data.bills.find(b => b.id === id) ?? fail(`Unknown bill ${id}`);
    if (patch.accountId !== undefined && patch.accountId !== old.accountId) this.account(patch.accountId);
    if (patch.categoryId !== undefined && patch.categoryId !== old.categoryId && this.data.categories.find(c => c.id === patch.categoryId)?.kind !== 'expense') fail('categoryId must be an expense category');
    let out!: Bill;
    this.commit(d => { const b = d.bills.find(x => x.id === id)!; Object.assign(b, patch, { id }); out = { ...b }; });
    return out;
  }
  /** Record paying a bill: an expense linked to it, so Safe-to-Spend stops reserving it. */
  payBill(id: ID, opts: { date?: DateStr; amount?: Satang; accountId?: ID } = {}): Transaction {
    const b = this.data.bills.find(x => x.id === id) ?? fail(`Unknown bill ${id}`);
    return this.addTransaction({
      type: 'expense', amount: opts.amount ?? b.amount, accountId: opts.accountId ?? b.accountId,
      categoryId: b.categoryId, billId: b.id, note: b.name, date: opts.date,
    });
  }

  // ---------------- goals ----------------
  private goal(id: ID, d = this.data): Goal { return d.goals.find(g => g.id === id) ?? fail(`Unknown goal ${id}`); }

  /** `startWith`: unassigned savings that belong to the goal from the start. */
  addGoal(g: Omit<Goal, 'id' | 'archived' | 'earmarked' | 'closed'>, startWith: Satang = 0): Goal {
    rejectManagedGoalFields(g);
    assertSatang(startWith, 'startWith'); if (startWith < 0) fail('startWith must be >= 0');
    if (startWith > this.getSavings().unassigned) fail('startWith is more than the unassigned savings');
    if (!g.name?.trim()) fail('name required');
    assertSatang(g.target, 'target'); assertSatang(g.monthlyContribution, 'monthlyContribution');
    if (g.target <= 0) fail('target must be > 0');
    if (g.targetDate) parseDate(g.targetDate);
    const goal: Goal = { ...g, name: g.name.trim(), id: newId('goal'), archived: false, ...(startWith ? { earmarked: startWith } : {}) };
    this.commit(d => { d.goals.push(goal); });
    return { ...goal };
  }
  updateGoal(id: ID, patch: Partial<Omit<Goal, 'id' | 'earmarked' | 'closed'>>): Goal {
    if (this.goal(id).closed) fail('Goal is closed; reopen it first');
    rejectManagedGoalFields(patch);
    let out!: Goal;
    this.commit(d => { const g = d.goals.find(x => x.id === id)!; Object.assign(g, patch, { id }); out = { ...g }; });
    return out;
  }
  /** Undo addGoal. Only while nothing refers to the goal; its assigned savings become unassigned again. */
  removeGoal(id: ID): void {
    if (this.goal(id).closed) fail('Goal is closed; reopen it first');
    // voided entries count too: they can be brought back, and still name the goal
    if (this.data.transactions.some(t => t.goalId === id || t.goalPurchaseId === id)) fail('Goal has transactions; close it instead');
    this.commit(d => { d.goals = d.goals.filter(g => g.id !== id); });
  }
  /** Move money into a goal = transfer from a spending account into a (usually non-spendable) savings account. */
  contributeToGoal(goalId: ID, amount: Satang, fromAccountId: ID, toAccountId = 'acc_savings', date?: DateStr): Transaction {
    return this.addTransaction({ type: 'transfer', amount, accountId: fromAccountId, toAccountId, goalId, date, note: 'goal' });
  }

  /** Give a goal some of the savings that no goal owns yet. No money moves. */
  assignSavings(goalId: ID, amount: Satang): Goal {
    const g = this.goal(goalId);
    if (g.closed || g.archived) fail('Goal is not open');
    assertSatang(amount); if (amount <= 0) fail('amount must be > 0');
    if (amount > this.getSavings().unassigned) fail('amount is more than the unassigned savings');
    return this.commitGoal(goalId, x => { x.earmarked = (x.earmarked ?? 0) + amount; });
  }

  /** Undo assignSavings: the money is unassigned again. */
  unassignSavings(goalId: ID, amount: Satang): Goal {
    const g = this.goal(goalId);
    if (g.closed || g.archived) fail('Goal is not open');
    assertSatang(amount); if (amount <= 0) fail('amount must be > 0');
    if (amount > (g.earmarked ?? 0)) fail('amount is more than the savings assigned to this goal');
    return this.commitGoal(goalId, x => { const left = x.earmarked! - amount; if (left) x.earmarked = left; else delete x.earmarked; });
  }

  /** Finish a goal. The goal, and the purchase if there is one, are saved in one commit. */
  closeGoal(goalId: ID, input: CloseGoalInput): Goal {
    const g = this.goal(goalId);
    if (g.closed || g.archived) fail('Goal is not open');
    const date = this.today();
    const paid = (): Satang => {
      const amount = input.amount ?? fail('amount required');
      assertSatang(amount); if (amount <= 0) fail('amount must be > 0');
      return amount;
    };
    switch (input.outcome) {
      case 'bought_from_savings': {
        const amount = paid();
        const tx = this.validateTransaction({
          type: 'expense', amount, date, note: g.name,
          accountId: input.accountId ?? fail('accountId required'), categoryId: input.categoryId,
        });
        tx.goalPurchaseId = goalId;
        checkPurchase(this.data, goalId, tx, date);
        return this.commitGoal(goalId, (x, d) => {
          d.transactions.push(tx);
          close(x, { outcome: 'bought_from_savings', date, amount, purchaseTxId: tx.id });
        });
      }
      case 'bought_elsewhere': {
        const amount = paid();
        return this.commitGoal(goalId, x => close(x, { outcome: 'bought_elsewhere', date, amount }));
      }
      case 'kept': {
        const saved = goalSaved(this.data, g, date);
        if (g.target <= 0) fail('Goal has no target');
        if (saved < g.target) fail('Goal has not reached its target yet');
        const held = goalInSavings(this.data, g, date);
        return this.commitGoal(goalId, x => close(x, { outcome: 'kept', date, amount: saved, held }));
      }
      case 'dropped':
        return this.commitGoal(goalId, x => close(x, { outcome: 'dropped', date, amount: 0 }));
      default: return fail(`Unknown outcome: ${input.outcome}`);
    }
  }

  /** Undo closeGoal, voiding the purchase if there was one. Also brings back a goal hidden in v3. */
  reopenGoal(goalId: ID): Goal {
    const g = this.goal(goalId);
    if (!g.closed && !g.archived) fail('Goal is already open');
    return this.commitGoal(goalId, (x, d) => {
      const tx = d.transactions.find(t => t.id === x.closed?.purchaseTxId);
      if (tx && !tx.voided) markVoided(tx, 'goal reopened');
      reopen(x);
    });
  }

  private commitGoal(id: ID, mutate: (g: Goal, d: NexusData) => void): Goal {
    this.commit(d => mutate(d.goals.find(g => g.id === id)!, d));
    return structuredClone(this.goal(id));
  }

  /** An edited purchase must still be a purchase, and still fit in the savings if it costs more or moves account. */
  private checkPurchaseEdit(old: Transaction, t: Transaction) {
    if (t.type !== 'expense' || t.goalId || t.billId) fail('A goal purchase must stay a plain expense');
    if (t.date > this.today()) fail('A goal purchase cannot be in the future');
    if (t.amount <= old.amount && t.accountId === old.accountId) return;
    const before = this.snapshot();   // as if the purchase had not happened yet
    before.transactions.find(x => x.id === old.id)!.voided = true;
    const g = before.goals.find(x => x.id === old.goalPurchaseId);
    if (g) reopen(g);
    checkPurchase(before, old.goalPurchaseId!, t, this.today());
  }

  // ---------------- quiet days ----------------
  /** Confirm that nothing was spent on a day, so it does not count as forgotten. */
  markQuietDay(date: DateStr): void {
    try { parseDate(date); } catch (e) { fail((e as Error).message); }
    if (date > this.today()) fail('Cannot mark a future day');
    if (live(this.data.transactions).some(t => t.date === date)) fail('That day already has transactions');
    if (this.data.quietDays?.includes(date)) return;
    this.commit(d => { d.quietDays = [...(d.quietDays ?? []), date].sort(); });
  }
  unmarkQuietDay(date: DateStr): void {
    if (!this.data.quietDays?.includes(date)) return;
    this.commit(d => { d.quietDays = d.quietDays!.filter(x => x !== date); });
  }

  // ---------------- settings ----------------
  updateSettings(patch: Partial<Settings>): Settings {
    if (patch.cycleStartDay !== undefined && !(Number.isInteger(patch.cycleStartDay) && patch.cycleStartDay >= 1 && patch.cycleStartDay <= 28))
      fail('cycleStartDay must be 1..28');
    if (patch.incomeMode !== undefined && !['regular', 'none'].includes(patch.incomeMode)) fail('incomeMode must be regular or none');
    if (patch.monthlyTaxReserve !== undefined) assertSatang(patch.monthlyTaxReserve, 'monthlyTaxReserve');
    if (patch.section408DeductionRate !== undefined && !(patch.section408DeductionRate >= 0 && patch.section408DeductionRate <= 1))
      fail('section408DeductionRate must be 0..1');
    this.commit(d => { Object.assign(d.settings, patch); });
    return this.getSettings();
  }

  // ---------------- backup / restore ----------------
  /** What is in here: shown next to a backup file before it is restored. */
  getContents() {
    const txs = live(this.data.transactions);
    const max = (xs: string[]) => xs.reduce<string | undefined>((m, x) => (!m || x > m ? x : m), undefined);
    return { transactions: txs.length, voided: this.data.transactions.length - txs.length, lastDate: max(txs.map(t => t.date)), total: this.getAccountSummary().total };
  }
  check() { return checkData(this.data); }

  /** The text of a backup file: the data and when it was made. */
  exportBackup(now = new Date()): string { return JSON.stringify({ ...this.data, exportedAt: now.toISOString() }, null, 1); }

  /** Look into a backup file without restoring it. Throws BackupError when it cannot be restored. */
  inspectBackup(raw: unknown) {
    const { data, ...about } = readBackup(raw);
    return { ...about, ...new NexusService({ load: () => data, save: () => {} }, this.clock).getContents() };
  }

  /** Replace everything (restore from a backup file). The whole file is checked first; throws BackupError and changes nothing if it is damaged.
   *  Returns the way back: it puts the old data in place exactly as it was, even if that had problems of its own. */
  replaceAll(raw: unknown): () => void {
    const { data } = readBackup(raw), before = this.snapshot();
    const put = (d: NexusData) => {
      this.commit(x => {
        for (const k of Object.keys(x)) delete x[k as keyof NexusData];   // an older backup lacks optional fields like quietDays; ours must not stay behind
        Object.assign(x, d);
      }, true);
      this.drafts.clear();
    };
    put(data);
    return () => put(before);
  }

  // ---------------- export ----------------
  exportCsv(): string {
    const acc = new Map(this.data.accounts.map(a => [a.id, a.name]));
    const cat = new Map(this.data.categories.map(c => [c.id, c.name]));
    const q = (s: string) => /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    const rows = [['date', 'type', 'amount', 'account', 'to_account', 'category', 'note', 'withheld', 'voided']];
    for (const t of [...this.data.transactions].sort((a, b) => a.date.localeCompare(b.date))) {
      rows.push([t.date, t.type, (t.amount / 100).toFixed(2), acc.get(t.accountId) ?? t.accountId,
        t.toAccountId ? acc.get(t.toAccountId) ?? '' : '', t.categoryId ? cat.get(t.categoryId) ?? '' : '',
        t.note ?? '', t.withheld ? (t.withheld / 100).toFixed(2) : '', t.voided ? 'yes' : '']);
    }
    return '﻿' + rows.map(r => r.map(q).join(',')).join('\n') + '\n'; // BOM so Excel shows Thai correctly
  }
}

export { live };
