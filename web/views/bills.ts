// Plan / bills: a route through the cycle with the money left after each stop, then every bill.
import type { Bill } from '../../src/types.js';
import type { BillStop } from '../../src/engines/safe-to-spend.js';
import { daysBetween } from '../../src/dates.js';
import { env, guard, prevDay, prefs, svc, tryDo } from '../core.js';
import { amountOf, check, checked, field, formSheet, opt, val } from '../forms.js';
import * as U from '../ui.js';
import { icon, num } from './parts.js';

const { $, $$, esc } = U;

export function viewBills(): string {
  const all = svc.getBills(), r = svc.getBillRoute(), s = svc.getPlanSummary();
  const add = `<button class="bt y p-add" data-act="new-bill">${icon('plus')}เพิ่มบิลประจำ</button>`;
  if (!all.length) return `<div class="p-none"><h2>ยังไม่มีบิล</h2><p>เพิ่มค่าห้อง ค่าเน็ต หรือ Subscription แล้วยอดใช้ได้จะแม่นขึ้น</p>${add}</div>`;
  const stop = (b: BillStop) => `<li class="p-stop ${b.paid ? 'paid' : b.overdue ? 'due' : ''}" data-node="${b.paid ? 'paid' : b.overdue ? 'due' : 'next'}">
    <span class="tx"><b>${esc(b.name)}</b><small>${b.paid ? `${U.dShort(b.due)} จ่ายแล้ว` : b.overdue ? `<span class="late">เลยกำหนด ${-daysBetween(r.asOf, b.due)} วัน</span>` : `${U.relDays(daysBetween(r.asOf, b.due))} <span class="${b.after! < 0 ? 'late' : ''}">${b.after! < 0 ? `ขาด ${num(-b.after!)}` : `เหลือ ${num(b.after!)}`}</span>`}</small></span>
    <span class="amt"><strong>${num(b.amount)}</strong>${b.paid ? '' : `<button class="bt ${b.overdue ? 'o' : ''}" data-pay="${b.billId}" aria-label="บันทึกว่าจ่าย ${esc(b.name)} แล้ว">จ่ายแล้ว</button>`}</span></li>`;
  const none = !r.past.length && !r.next.length;
  return `<div class="p-route"><svg aria-hidden="true"></svg><ol>${r.past.map(stop).join('')}
      <li class="p-stop now" data-node="now"><span class="tx"><b>วันนี้ ${U.dShort(r.asOf)}</b><small>เงินใช้จ่ายที่มี${r.overdue ? ` ยังไม่หักบิลค้าง ${num(r.overdue)}` : ''}</small></span><strong>${num(r.available)}</strong></li>
      ${r.next.map(stop).join('')}
      <li class="p-stop end" data-node="end"><span class="tx"><b>จบรอบ ${U.dShort(prevDay(r.cycle.to))}</b><small>${r.goalsAndTax ? `หลังกันออมกับภาษี ${num(r.goalsAndTax)}` : 'เงินที่ใช้ได้'}</small></span><strong class="${r.end < 0 ? 'late' : ''}">${r.end < 0 ? `ขาด ${num(-r.end)}` : num(r.end)}</strong></li></ol></div>
    ${none ? '<p class="mute">ไม่มีบิลในรอบนี้</p>' : ''}
    <section><div class="hd"><h2>บิลทั้งหมด</h2></div>
      ${all.map(b => `<button class="li ${b.active ? '' : 'off'}" data-bill="${b.id}">${icon(b.isSubscription ? 'subs' : 'calendar')}<span class="tx"><b>${esc(b.name)}</b><small>${b.cadence === 'monthly' ? `ทุกวันที่ ${b.dueDay}` : `ทุกปี ${b.dueDay} ${U.MON[(b.dueMonth ?? 1) - 1]}`}${b.active ? '' : ' · ปิดอยู่'}</small></span><strong>${num(b.amount)}</strong>${icon('chevron')}</button>`).join('')}
      ${add}
      <div class="kv2"><span>บิลประจำ เฉลี่ยต่อเดือน</span><b>${num(s.billsPerMonth)}</b></div>
      ${s.subscriptions.count ? `<div class="kv2"><span>เป็น Subscription ${s.subscriptions.count} รายการ</span><b>${num(s.subscriptions.perMonth)}</b></div>` : ''}</section>`;
}

/** Draws the line through the stops. Measured after layout, because long names and large text make rows taller. */
export function afterBills() {
  const box = $('.p-route');
  if (!box) return;
  const at = $$('.p-stop', box).map(e => ({ kind: e.dataset.node!, x: e.dataset.node === 'now' || e.dataset.node === 'end' ? 58 : 28, y: e.offsetTop + e.offsetHeight / 2 }));
  const now = at.findIndex(p => p.kind === 'now');
  let done = `M${at[0]!.x} 0V${at[0]!.y}`, ahead = `M${at[now]!.x} ${at[now]!.y}`;
  at.slice(1).forEach((p, i) => {
    const a = at[i]!, d = Math.abs(p.x - a.x), mid = a.y + (p.y - a.y - d) / 2;
    const to = d ? `V${mid}L${p.x} ${mid + d}V${p.y}` : `V${p.y}`;
    if (i + 1 <= now) done += to; else ahead += to;
  });
  const node = ({ kind, x, y }: typeof at[number]) => {
    const dia = (r: number) => `M${x} ${y - r}l${r} ${r}-${r} ${r}-${r}-${r}z`;
    return kind === 'now' ? `<path d="${dia(19)}" fill="var(--t)"/><path d="${dia(9)}" fill="var(--bg)"/>`
      : kind === 'end' ? `<path d="M${x - 13} ${y - 13}h26v26h-26z" fill="var(--bg)" stroke="var(--a)" stroke-width="4"/>`
      : kind === 'paid' ? `<path d="${dia(14)}" fill="var(--a)"/><path d="M${x - 5} ${y}l4 4 7-8" fill="none" stroke="var(--on-a)" stroke-width="3"/>`
      : `<path d="${dia(14)}" fill="${kind === 'due' ? 'var(--w)' : 'var(--bg)'}" stroke="${kind === 'due' ? 'var(--w)' : 'var(--t)'}" stroke-width="4"/>`;
  };
  const svg = $('svg', box)!;
  svg.setAttribute('height', String(box.offsetHeight));
  svg.innerHTML = `<path d="${ahead}" fill="none" stroke="var(--l2)" stroke-width="6"/><path d="${done}" fill="none" stroke="var(--a)" stroke-width="6"/>${at.map(node).join('')}`;
}
window.addEventListener('resize', afterBills);
document.fonts?.ready.then(afterBills);

// ---------------- pay, add, edit ----------------
export function payBill(id: string) {
  const b = svc.getBills().find(x => x.id === id)!;
  if (b.amount <= 0) { billForm(b); U.buzz(40); return void ($('.sheet .p-why')!.textContent = 'ใส่ยอดบิลก่อน แล้วค่อยกดจ่าย'); }
  const t = guard(() => svc.payBill(id));
  if (!t) return;
  U.buzz(15); env.render();
  U.toast(`จ่าย ${b.name} ${num(b.amount)}`, { undo: () => { if (tryDo(() => svc.voidTransaction(t.id, 'undo'))) env.render(); } });
}

export function billForm(b?: Bill) {
  const cats = svc.getCategories(true).filter(c => c.kind === 'expense' && (!c.archived || c.id === b?.categoryId)), accs = svc.getAccounts();
  const home = cats.find(c => c.id === 'cat_home')?.id ?? cats[0]?.id;
  const el = formSheet({
    title: b ? 'แก้ไขบิล' : 'เพิ่มบิลประจำ',
    body: field('ชื่อ', `<input name="name" value="${esc(b?.name ?? '')}" placeholder="เช่น ค่าห้อง, Netflix" maxlength="40" autocomplete="off">`)
      + `<div class="fr">${field('จำนวน (บาท)', `<input name="amount" inputmode="decimal" value="${b ? b.amount / 100 : ''}" autocomplete="off">`)}${field('รอบ', `<select name="cadence">${opt('monthly', 'ทุกเดือน', b?.cadence !== 'yearly')}${opt('yearly', 'ทุกปี', b?.cadence === 'yearly')}</select>`)}</div>`
      + `<div class="fr">${field('วันที่ครบกำหนด', `<select name="day">${Array.from({ length: 31 }, (_, i) => opt(String(i + 1), String(i + 1), (b?.dueDay ?? 1) === i + 1)).join('')}</select>`)}${field('เดือน', `<select name="month">${U.MON.map((m, i) => opt(String(i + 1), m, (b?.dueMonth ?? 1) === i + 1)).join('')}</select>`)}</div>`
      + field('หมวด', `<select name="cat">${cats.map(c => opt(c.id, c.name, (b?.categoryId ?? home) === c.id)).join('')}</select>`)
      + field('จ่ายจากบัญชี', `<select name="acc">${accs.map(a => opt(a.id, a.name, (b?.accountId ?? prefs.lastAccount) === a.id)).join('')}</select>`)
      + check('sub', !!b?.isSubscription, 'เป็น Subscription') + (b ? check('active', b.active, 'ใช้งานอยู่ (ปิดเมื่อยกเลิกบริการแล้ว)') : ''),
    onSave: f => {
      const cadence = val(f, 'cadence') as Bill['cadence'];
      const data = { name: val(f, 'name'), amount: amountOf(val(f, 'amount')), cadence, dueDay: Number(val(f, 'day')), dueMonth: cadence === 'yearly' ? Number(val(f, 'month')) : undefined, categoryId: val(f, 'cat'), accountId: val(f, 'acc'), isSubscription: checked(f, 'sub') };
      if (!data.name) throw new Error('ใส่ชื่อบิล');
      if (data.amount <= 0) throw new Error('ใส่จำนวนเงิน');
      if (b) svc.updateBill(b.id, { ...data, active: checked(f, 'active') }); else svc.addBill(data);
      U.toast(b ? 'บันทึกแล้ว' : `เพิ่มบิล ${data.name}`);
    },
  });
  const month = $<HTMLSelectElement>('[name=month]', el)!, cadence = $<HTMLSelectElement>('[name=cadence]', el)!;
  const sync = () => { month.closest<HTMLElement>('.fd')!.hidden = cadence.value !== 'yearly'; };
  cadence.addEventListener('change', sync); sync();
}
