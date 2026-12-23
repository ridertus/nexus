// Plan / bills: a route through the cycle with the money left after each stop, then every bill.
import type { BillStop } from '../../src/engines/safe-to-spend.js';
import { daysBetween } from '../../src/dates.js';
import { prevDay, svc } from '../core.js';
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
