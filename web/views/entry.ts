// The entry page: log or edit one transaction. The number pad with the save button never scrolls away.
import type { Category, Transaction } from '../../src/types.js';
import { addDays } from '../../src/dates.js';
import { received } from '../../src/engines/ledger.js';
import { parseBaht } from '../../src/money.js';
import { accIcon, catIcon } from '../icons.js';
import { bindKeypad, evalExpr, fmtExpr, keypadHtml } from '../keypad.js';
import { env, guard, keepStorage, maps, nextDay, prefs, prevDay, setPrefs, svc, tryDo } from '../core.js';
import * as U from '../ui.js';
import { dayName, figureEm, icon, num, whole, wholeUp } from './parts.js';

const { $, esc, baht } = U;

type Entry = {
  type: Transaction['type']; expr: string; categoryId?: string; accountId: string; toAccountId?: string;
  note: string; withheld: string; date: string; editId?: string;
};
let e: Entry | null = null;

// ---------------- suggestions from the last 60 days ----------------
const recent = (type: Transaction['type']) => svc.getTransactions({ from: addDays(svc.today(), -60), type });
function frequentCombos(type: Transaction['type']) {
  const counts = new Map<string, { n: number; t: Transaction }>();
  for (const t of recent(type)) {
    if (t.billId || t.goalId || t.goalPurchaseId) continue;
    const k = `${t.categoryId}|${t.accountId}|${t.amount}|${t.note ?? ''}`;
    const c = counts.get(k); if (c) c.n++; else counts.set(k, { n: 1, t });
  }
  return [...counts.values()].filter(c => c.n >= 2).sort((a, b) => b.n - a.n).slice(0, 6).map(c => c.t);
}
/** Most used first. An edited entry keeps its category in the list even when that one is archived. */
function categories(kind: Category['kind'], keep?: string) {
  const n = new Map<string, number>();
  for (const t of recent(kind)) if (t.categoryId) n.set(t.categoryId, (n.get(t.categoryId) ?? 0) + 1);
  return svc.getCategories(true).filter(c => c.kind === kind && (!c.archived || c.id === keep)).sort((a, b) => (n.get(b.id) ?? 0) - (n.get(a.id) ?? 0));
}
/** Fill in what the chosen type needs. */
function settle(x: Entry) {
  if (x.type === 'transfer') {
    const accs = svc.getAccounts().filter(a => a.id !== x.accountId);
    x.categoryId = undefined;
    x.toAccountId ??= (accs.find(a => !a.spendable) ?? accs[0])?.id;
    return;
  }
  x.toAccountId = undefined;
  const cats = categories(x.type, x.editId ? x.categoryId : undefined);
  if (!cats.some(c => c.id === x.categoryId)) x.categoryId = cats[0]?.id;
}

// ---------------- open ----------------
export function openQuickAdd(init: Partial<Entry> = {}) {
  const accs = svc.getAccounts();
  const def = accs.find(a => a.id === prefs.lastAccount && a.spendable) ?? accs.find(a => a.spendable) ?? accs[0]!;
  const fit = () => {                       // the on-screen keyboard must not cover the save button
    const v = window.visualViewport;
    const typing = !!v && matchMedia('(max-width: 899px)').matches && innerHeight - v.height > 80;
    el.style.height = typing ? `${v!.height}px` : '';
    el.style.top = typing ? `${v!.offsetTop}px` : '';
    if (el.classList.contains('typing')) document.activeElement?.scrollIntoView({ block: 'nearest' });
  };
  const el = U.openSheet({
    label: init.editId ? 'แก้ไขรายการ' : 'จดรายการ', cls: 'entry',
    head: `<div class="e-type" role="group" aria-label="ประเภทรายการ">${(['expense', 'income', 'transfer'] as const).map(t => `<button data-e-type="${t}">${{ expense: 'จ่าย', income: 'รับ', transfer: 'โอน' }[t]}</button>`).join('')}</div>`,
    body: '<div class="e-top"><p id="e-cap" hidden>ยอดเต็มก่อนหักภาษี</p><div id="e-amt" aria-live="polite"></div><p id="e-pre" aria-live="polite"></p></div><div id="e-mid"></div>',
    keypad: keypadHtml('บันทึก'),
    onClose: () => { e = null; window.visualViewport?.removeEventListener('resize', fit); },
  });
  e = { type: 'expense', expr: '', accountId: def.id, note: '', withheld: '', date: svc.today(), ...init };
  settle(e);
  window.visualViewport?.addEventListener('resize', fit);
  bindKeypad(el, () => e!.expr, s => { e!.expr = s; drawTop(); }, save);
  // Leaving a text field brings the number pad back and moves everything. Keep the focus until the tap is over, or it misses its button.
  el.addEventListener('mousedown', ev => { if (!(ev.target as HTMLElement).matches('input[type=text]')) ev.preventDefault(); });
  const typing = (on: boolean) => (ev: Event) => el.classList.toggle('typing', on && (ev.target as HTMLElement).matches('input[type=text]'));
  el.addEventListener('focusin', typing(true));
  el.addEventListener('focusout', typing(false));
  el.addEventListener('click', ev => pick(ev.target as HTMLElement));
  el.addEventListener('input', ev => {
    const i = ev.target as HTMLInputElement;
    if (i.id === 'e-note') e!.note = i.value;
    if (i.id === 'e-wh') { e!.withheld = i.value; drawTop(); }
  });
  el.addEventListener('change', ev => {
    const i = ev.target as HTMLInputElement;
    if (i.id === 'e-date' && i.value) { e!.date = i.value > lastDate() ? lastDate() : i.value; draw(); }
  });
  el.addEventListener('keydown', ev => { if (ev.key === 'Enter' && (ev.target as HTMLElement).matches('input[type=text]')) (ev.target as HTMLElement).blur(); });
  draw();
}

/** Today, unless the entry being edited is already dated later. */
const lastDate = () => {
  const old = e?.editId ? svc.getTransactions().find(t => t.id === e!.editId)?.date : undefined;
  return old && old > svc.today() ? old : svc.today();
};

function pick(target: HTMLElement) {
  const b = target.closest<HTMLElement>('[data-e-type],[data-e-day],[data-e-combo],[data-e-cat],[data-e-acc],[data-e-to],[data-e-void],[data-e-manage],#e-date');
  if (!b || !e) return;
  const d = b.dataset;
  if (b.id === 'e-date') { try { (b as HTMLInputElement).showPicker(); } catch { /* the browser opens it itself */ } return; }
  if (d.eManage !== undefined) return U.closeSheet();          // the link itself then opens the categories page
  if (d.eVoid !== undefined) { const id = e.editId!; U.closeSheet(); return voidTx(id); }
  if (d.eType) { e.type = d.eType as Entry['type']; settle(e); }
  if (d.eDay) e.date = d.eDay === '1' ? nextDay(e.date) : prevDay(e.date);
  if (d.eCat) e.categoryId = d.eCat;
  if (d.eTo) e.toAccountId = d.eTo;
  if (d.eAcc) e.accountId = d.eAcc;
  if (d.eCombo) {
    const t = frequentCombos(e.type)[Number(d.eCombo)]!;
    Object.assign(e, { expr: String(t.amount / 100), categoryId: t.categoryId, accountId: t.accountId, note: t.note ?? '' });
    settle(e);
  }
  U.buzz(5);
  const typed = document.activeElement;
  if (typed instanceof HTMLInputElement && typed.type === 'text') typed.blur();
  draw();
}

// ---------------- draw ----------------
/** What is wrong with the entry, or null when it can be saved. An empty string: nothing typed yet. */
function problem(amount: number | null): string | null {
  if (!amount) return '';
  if (e!.type === 'transfer') return !e!.toAccountId ? 'เลือกบัญชีปลายทาง' : e!.toAccountId === e!.accountId ? 'เลือกบัญชีปลายทางที่ต่างกัน' : null;
  if (!e!.categoryId) return 'เลือกหมวด';
  const w = withheld();
  if (w === null) return 'ยอดภาษีหัก ณ ที่จ่ายไม่ถูกต้อง';
  return w > amount ? 'ภาษีหัก ณ ที่จ่ายมากกว่ายอดที่รับ' : null;
}
/** Satang, or null when it is not a number. Only income has it. */
function withheld(): number | null {
  if (e!.type !== 'income' || !e!.withheld.trim()) return 0;
  try { const v = parseBaht(e!.withheld); return v < 0 ? null : v; } catch { return null; }
}

function outcome(amount: number): string {
  const p = svc.previewEntry({ date: e!.date, type: e!.type, amount, accountId: e!.accountId, toAccountId: e!.toAccountId, categoryId: e!.categoryId, withheld: withheld() || undefined }, e!.editId);
  if (p.kind === 'runway') return p.days === null ? 'จดรายจ่ายก่อน แล้วจะบอกได้ว่าเงินพอใช้กี่วัน' : `เงินจะพอใช้อีก${p.lowData ? 'ประมาณ' : ''} ${p.days > 999 ? '999+' : p.days} วัน`;
  if (p.kind === 'per_day') return `จะใช้ได้วันละ ${num(p.perDay)} บาท`;
  return p.left < 0 ? `<span class="late">วันนี้จะเกินไป ${wholeUp(-p.left)} บาท</span>` : `วันนี้จะเหลือ ${whole(p.left)} บาท`;
}

function drawTop() {
  const el = U.sheetEl(); if (!el || !e) return;
  const amount = evalExpr(e.expr), wrong = problem(amount), tax = withheld(), shown = fmtExpr(e.expr) || '0';
  $('#e-amt', el)!.innerHTML = `<span class="${amount ? '' : 'z'}" style="--n:${figureEm(shown).toFixed(2)}">${esc(shown)}</span>`;
  $('#e-cap', el)!.hidden = tax === 0;
  $('#e-pre', el)!.innerHTML = wrong === '' ? `<span class="e-dim">${$('[data-e-combo]', el) ? 'แตะรายการที่ใช้บ่อย หรือพิมพ์ยอด' : 'พิมพ์ยอดเงิน'}</span>`
    : wrong ? `<span class="late">${wrong}</span>`
    : (e.expr.includes('+') ? `รวม ${num(amount!)} · ` : '') + (tax ? `<b>เข้าบัญชีจริง ${num(received({ amount: amount!, withheld: tax }))} บาท</b><br>` : '') + outcome(amount!);
  const btn = $('[data-k="ok"]', el) as HTMLButtonElement;
  btn.disabled = wrong !== null;
  const to = e.type === 'transfer' ? maps().accs.get(e.toAccountId!)?.name : maps().cats.get(e.categoryId!)?.name;
  btn.innerHTML = wrong === null ? `<span>บันทึก ${num(amount!)}</span><span class="to"> · ${esc(to)}</span>` : 'บันทึก';
  btn.setAttribute('aria-label', wrong === null ? `บันทึก ${num(amount!)} ${to}` : 'บันทึก');
}

function draw() {
  const el = U.sheetEl(); if (!el || !e) return;
  const x = e, mid = $('#e-mid', el)!, m = maps(), accs = svc.getAccounts();
  el.querySelectorAll<HTMLElement>('[data-e-type]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.eType === x.type)));
  const accRow = (attr: string, sel: string | undefined, label: string) => `<div class="e-acc" role="group" aria-label="${label}">${accs.map(a => `<button class="bt" ${attr}="${a.id}" aria-pressed="${sel === a.id}">${esc(a.name)}</button>`).join('')}</div>`;
  const combos = x.editId || x.type === 'transfer' ? [] : frequentCombos(x.type);
  const scroll = [mid.scrollTop, ...[...mid.querySelectorAll('.e-fq,.e-acc')].map(y => y.scrollLeft)];
  U.keepFocus(mid, () => {
    mid.innerHTML = `
    <div class="e-day"><button data-e-day="-1" aria-label="วันก่อนหน้า">${icon('back')}</button>
      <label><b>${dayName(x.date)}</b>${icon('calendar')}<input type="date" id="e-date" aria-label="เลือกวันที่" value="${x.date}" max="${lastDate()}"></label>
      <button data-e-day="1" aria-label="วันถัดไป" ${x.date >= lastDate() ? 'disabled' : ''}>${icon('chevron')}</button></div>
    ${combos.length ? `<div class="e-fq" role="group" aria-label="ใช้บ่อย">${combos.map((t, i) => `<button class="bt" data-e-combo="${i}">${esc(t.note || m.cats.get(t.categoryId!)?.name || '')} <b>${num(t.amount)}</b></button>`).join('')}</div>` : ''}
    ${x.type === 'transfer'
      ? `<p class="e-lab">โอนไปที่</p><div class="e-cat" role="group" aria-label="โอนไปที่">${accs.map(a => `<button data-e-to="${a.id}" aria-pressed="${x.toAccountId === a.id}">${icon(accIcon(a.kind))}<span>${esc(a.name)}</span></button>`).join('')}</div><p class="e-lab">จากบัญชี</p>`
      : `<div class="e-cat" role="group" aria-label="หมวด">${categories(x.type, x.editId ? x.categoryId : undefined).map(c => `<button data-e-cat="${c.id}" aria-pressed="${x.categoryId === c.id}">${icon(catIcon(c))}<span>${esc(c.name)}</span></button>`).join('')}</div>`}
    ${accRow('data-e-acc', x.accountId, x.type === 'income' ? 'เข้าบัญชี' : 'จากบัญชี')}
    ${x.type === 'income' ? `<label class="e-in"><span>ภาษีหัก ณ ที่จ่าย</span><input type="text" id="e-wh" inputmode="decimal" autocomplete="off" enterkeyhint="done" placeholder="ถ้ามี" value="${esc(x.withheld)}"></label>` : ''}
    <div class="e-more"><input type="text" id="e-note" aria-label="โน้ต" placeholder="โน้ต เช่น ข้าวมันไก่" maxlength="80" enterkeyhint="done" autocomplete="off" value="${esc(x.note)}">
      ${x.type === 'transfer' ? '' : '<a class="bt" href="#more-categories" data-e-manage>จัดการหมวด</a>'}</div>
    ${x.editId ? '<button class="bt o e-void" data-e-void>ยกเลิกรายการนี้</button>' : ''}`;
  });
  mid.scrollTop = scroll[0]!;
  mid.querySelectorAll('.e-fq,.e-acc').forEach((y, i) => { y.scrollLeft = scroll[i + 1] ?? 0; });
  drawTop();
}

// ---------------- save, void, edit ----------------
function save() {
  if (!e) return;
  const amount = evalExpr(e.expr);
  if (problem(amount) !== null) return;
  const x = e, w = withheld();
  const input = { type: x.type, amount: amount!, accountId: x.accountId, toAccountId: x.toAccountId, categoryId: x.categoryId, note: x.note.trim() || undefined, withheld: w || undefined, date: x.date };
  // null clears a field on an existing entry
  const patch = { ...input, toAccountId: input.toAccountId ?? null, categoryId: input.categoryId ?? null, note: input.note ?? null, withheld: input.withheld ?? null };
  const t = guard(() => x.editId ? svc.updateTransaction(x.editId, patch as object) : svc.addTransaction(input));
  if (!t) return;
  setPrefs({ lastAccount: x.accountId });
  U.buzz(15);
  U.closeSheet();
  env.render();
  if (x.editId) return U.toast('แก้ไขแล้ว');
  if (!prefs.demo && !prefs.askedKeep) { setPrefs({ askedKeep: true }); void keepStorage(); }   // there is something to lose now
  const c = t.categoryId ? svc.getCategories(true).find(y => y.id === t.categoryId) : undefined;
  const sign = t.type === 'expense' ? '−' : t.type === 'income' ? '+' : '';
  U.toast(`บันทึก ${sign}${baht(t.type === 'income' ? received(t) : t.amount)}${c ? ' · ' + c.name : ''}`, { undo: () => { if (tryDo(() => svc.voidTransaction(t.id, 'undo'))) { env.render(); U.toast('เลิกทำแล้ว'); } } });
}

function voidTx(id: string) {
  if (!tryDo(() => svc.voidTransaction(id))) return;
  env.render();
  U.toast('ยกเลิกรายการแล้ว', { undo: () => { if (tryDo(() => svc.unvoidTransaction(id))) env.render(); } });
}

export function openEditTx(id: string) {
  const t = svc.getTransactions({ includeVoided: true }).find(x => x.id === id);
  if (!t) return;
  if (t.voided) {
    return U.confirmSheet({ title: 'รายการที่ยกเลิกแล้ว', body: `${esc(t.note ?? '')} ${baht(t.type === 'income' ? received(t) : t.amount)} นำกลับมาใช้ไหม`, ok: 'นำกลับมา', onOk: () => { if (tryDo(() => svc.unvoidTransaction(id))) { env.render(); U.toast('นำกลับมาแล้ว'); } } });
  }
  openQuickAdd({
    type: t.type, expr: String(t.amount / 100), categoryId: t.categoryId, accountId: t.accountId, toAccountId: t.toAccountId,
    note: t.note ?? '', withheld: t.withheld ? String(t.withheld / 100) : '', date: t.date, editId: t.id,
  });
}
