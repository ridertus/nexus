// Shared by every view: the service, preferences and small helpers. No rendering of pages here.
import { ClosedGoalError, NexusService } from '../src/service.js';
import { addDays, addMonths, cycleFor, parseDate, toDateStr, type DateRange } from '../src/dates.js';
import { LocalStorageStore, safeStorage } from './browser-store.js';
import * as U from './ui.js';

export const APP_VERSION = '4.0.0';

const { esc, baht } = U;

export const storage = safeStorage();
export const store = new LocalStorageStore(storage.ls);
export const firstRun = !store.exists();
export const svc = new NexusService(store);

export let prefs = U.loadPrefs();
export const setPrefs = (p: Partial<U.Prefs>) => { prefs = { ...prefs, ...p }; U.savePrefs(prefs); };

/** Set by app.ts: views call these without importing the app. */
export const env = { installEvt: null as any, render: () => {} };

export const bkkTime = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());

/** Will the browser keep the data even when space runs low? undefined = it does not say. */
export const isKept = async (): Promise<boolean | undefined> => { try { return await navigator.storage?.persisted?.(); } catch { return undefined; } };
export const keepStorage = async (): Promise<boolean | undefined> => { try { return await navigator.storage?.persist?.(); } catch { return undefined; } };

export function maps() {
  const cats = new Map(svc.getCategories(true).map(c => [c.id, c]));
  const accs = new Map(svc.getAccounts(true).map(a => [a.id, a]));
  return { cats, accs };
}

export const nextDay = (d: string) => addDays(d, 1);
export const prevDay = (d: string) => addDays(d, -1);
export function cycleAt(offset: number): DateRange {
  const base = cycleFor(svc.today(), svc.getSettings().cycleStartDay);
  if (!offset) return base;
  const p = parseDate(base.from);
  const m = addMonths(p.y, p.m, offset);
  return cycleFor(toDateStr(m.y, m.m, Math.min(p.d, 28)), svc.getSettings().cycleStartDay);
}
export const cycleLabel = (r: DateRange) => `${U.dShort(r.from)} – ${U.dMed(prevDay(r.to))}`;

/** Run an action; on error show it and return false. */
export function tryDo(fn: () => unknown): boolean {
  try { fn(); return true; } catch (e) { showError(e); return false; }
}
export function guard<T>(fn: () => T): T | undefined {
  try { return fn(); } catch (e) { showError(e); return undefined; }
}
function showError(e: unknown) {
  U.buzz(40);
  if (e instanceof ClosedGoalError) return closedGoalSheet(e.goalId);
  U.toast((e as Error).message, { error: true });
}
/** Entries of a finished goal are settled: say why, and offer the way out. */
function closedGoalSheet(goalId: string) {
  const g = svc.snapshot().goals.find(x => x.id === goalId)!;
  U.confirmSheet({
    title: 'เป้านี้จบแล้ว', ok: 'เปิดเป้ากลับ',
    body: `รายการนี้เป็นเงินออมของ <b>${esc(g.name)}</b> ถ้ายกเลิก กู้คืน หรือแก้ยอดตอนนี้ ยอดเงินออมจะไม่ตรง ให้เปิดเป้ากลับก่อน แล้วค่อยทำอีกครั้ง${g.closed?.purchaseTxId ? `<br><br>รายการซื้อ ${baht(g.closed.amount)} ของเป้านี้จะถูกยกเลิกด้วย` : ''}`,
    onOk: () => { if (tryDo(() => svc.reopenGoal(goalId))) { env.render(); U.toast(`เปิดเป้า ${g.name} กลับแล้ว`); } },
  });
}

/** Nothing recorded yet: no transactions and every account balance is zero. */
export const isNoData = () => svc.snapshot().transactions.length === 0 && svc.getAccounts().every(a => a.balance === 0);
