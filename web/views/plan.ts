// Plan: the three plates on top (budget, bills, goals) and the budget page.
import { catIcon } from '../icons.js';
import { env, maps, svc, tryDo } from '../core.js';
import { amountSheet } from '../forms.js';
import * as U from '../ui.js';
import { catColor, figureEm, icon, num, whole, wholeUp } from './parts.js';

const { $, esc } = U;

export const PLANS = ['budget', 'bills', 'goals'] as const;
export type Plan = (typeof PLANS)[number];

/** Whole baht with a sign; money that is short rounds up, money that is left rounds down. */
const left = (v: number) => v < 0 ? '−' + wholeUp(-v) : whole(v);

export function planTop(at: Plan): string {
  const s = svc.getPlanSummary();
  const seg = (k: Plan, name: string, v: number) => `<a id="p-${k}" href="#plan-${k}" ${at === k ? 'aria-current="page"' : ''}><span>${name}</span><strong style="--n:${figureEm(left(v)).toFixed(2)}">${left(v)}</strong></a>`;
  return `<div class="p-top"><div class="eb" aria-hidden="true">// PLAN</div><h1 class="sr" tabindex="-1">แผน</h1></div>
    <nav class="p-seg" aria-label="แผน">${seg('budget', s.budgetLeft < 0 ? 'เกินงบ' : 'งบเหลือ', s.budgetLeft)}${seg('bills', 'บิลรอจ่าย', s.billsDue)}${seg('goals', 'ออมแล้ว', s.goalsSaved)}</nav>`;
}

// ---------------- budget: tanks drain as money is used; the dashed line is the part of the cycle that is left ----------------
let picked = '', scroll = 0;

export function viewBudget(): string {
  const b = svc.getBudgets(), m = maps(), s = svc.getPlanSummary();
  if (!b.lines.some(l => l.categoryId === picked)) picked = b.lines[0]?.categoryId ?? '';
  const due = Math.round(b.timeLeft * 100), many = b.lines.length > 5;
  const planned = b.lines.reduce((a, l) => a + l.plan, 0);
  const tanks = b.lines.map(l => {
    const c = m.cats.get(l.categoryId)!, q = Math.max(0, Math.min(1, l.remaining / l.plan));
    return `<button class="tank" data-p="tank" data-v="${l.categoryId}" style="--k:${catColor(c)}" aria-pressed="${picked === l.categoryId}" aria-label="${esc(l.name)} ${l.over ? 'เกินงบ' : 'เหลือ'} ${num(Math.abs(l.remaining))} จาก ${num(l.plan)} บาท">
      <span class="g"><i class="q" style="height:${(q * 100).toFixed(2)}%"></i>${icon(catIcon(c))}</span>
      <strong class="${l.over ? 'late' : ''}" style="--n:${figureEm(left(l.remaining)).toFixed(2)}">${left(l.remaining)}</strong><small>${esc(l.name)}</small></button>`;
  }).join('');
  return (b.lines.length ? `
    <div class="p-tanks ${many ? 'many' : ''}" role="group" aria-label="งบแต่ละหมวด"><div class="in">${tanks}
      <div class="p-due ${b.timeLeft > .85 ? 'lo' : ''}" style="--due:${b.timeLeft.toFixed(4)}"><span>ควรเหลือ ${due}%</span></div><i class="ret p-ret" aria-hidden="true"></i></div></div>
    <p class="l-key">เส้นประคือเวลาของรอบที่ยังเหลือ ถังที่ต่ำกว่าเส้นใช้เร็วกว่าเวลา</p>
    <div class="p-info">${info()}</div>`
    : `<div class="p-none"><h2>ยังไม่มีงบ</h2><p>ตั้งงบต่อรอบให้หมวดที่ใช้บ่อย แล้วจะเห็นว่าใช้เร็วกว่าเวลาหรือยัง</p>${b.unplanned.length ? `<button class="bt y" data-plan="${b.unplanned[0]!.categoryId}">ตั้งงบ${esc(b.unplanned[0]!.name)}</button>` : ''}</div>`)
    + (b.unplanned.length ? `<section><div class="hd"><h2>ยังไม่ตั้งงบ</h2></div>${b.unplanned.map(u => `<button class="li" data-plan="${u.categoryId}">${icon(catIcon(m.cats.get(u.categoryId)!))}<span class="tx"><b>${esc(u.name)}</b><small>รอบนี้ใช้ไป ${num(u.spent)}</small></span><span class="bt" aria-hidden="true">ตั้งงบ</span><span class="sr">ตั้งงบ</span></button>`).join('')}</section>` : '')
    + (b.lines.length ? `<section class="p-sum"><div class="hd"><h2>รวมทั้งรอบ</h2></div>
      <div class="kv2"><span>งบที่ตั้งไว้</span><b>${num(planned)}</b></div>
      <div class="kv2"><span>ใช้ไปในงบ</span><b>${num(b.lines.reduce((a, l) => a + l.spent, 0))}</b></div>
      <div class="kv2"><span>ใช้นอกงบ (รวมบิล)</span><b>${num(b.unplannedSpent)}</b></div>
      ${s.previousIncome ? `<p class="mute">งบรวมกับบิลประจำ ${num(planned + s.billsPerMonth)} คิดเป็น ${Math.round((planned + s.billsPerMonth) / s.previousIncome * 100)}% ของเงินที่รับรอบก่อน (${num(s.previousIncome)})</p>` : ''}</section>` : '');
}

function info(): string {
  const b = svc.getBudgets(), l = b.lines.find(x => x.categoryId === picked)!;
  const p = l.projectedRemaining;
  return `<h2>${esc(l.name)}</h2>
    <p>${l.over ? `เกินงบแล้ว <b class="late">${num(-l.remaining)}</b> บาท` : `ใช้ได้อีกวันละ <b>${whole(l.perDay)}</b> บาท`} <span>ใช้ไป ${num(l.spent)}</span></p>
    <p>${p === undefined ? 'ผ่านไป 5 วันแล้วจะบอกได้ว่าจบรอบจะเหลือเท่าไร' : p < 0 ? `ถ้าใช้เท่าเดิม จบรอบจะเกินราว <b class="late">${wholeUp(-p)}</b> บาท` : `ถ้าใช้เท่าเดิม จบรอบจะเหลือราว <b>${whole(p)}</b> บาท`}</p>
    <div class="p-stp"><button class="bt" data-p="step" data-v="-1" aria-label="ลดงบ ${esc(l.name)} 100 บาท" ${l.plan <= STEP ? 'disabled' : ''}>−</button>
      <button class="p-num" data-plan="${l.categoryId}" aria-label="งบ ${esc(l.name)} ต่อรอบ ${num(l.plan)} บาท แตะเพื่อพิมพ์เอง"><b>${num(l.plan)}</b><span>งบต่อรอบ แตะเพื่อพิมพ์</span></button>
      <button class="bt" data-p="step" data-v="1" aria-label="เพิ่มงบ ${esc(l.name)} 100 บาท">+</button></div>`;
}
const STEP = 100_00;

export function afterBudget() {
  const box = $('.p-tanks'), on = $('.tank[aria-pressed=true]');
  if (!box || !on) return;
  box.scrollLeft = scroll;
  box.addEventListener('scroll', () => { scroll = box.scrollLeft; }, { passive: true });
  const r = $('.p-ret')!;
  r.style.left = on.offsetLeft - 5 + 'px';
  r.style.width = on.offsetWidth + 10 + 'px';
}
window.addEventListener('resize', afterBudget);

export function planAction(d: DOMStringMap) {
  scroll = $('.p-tanks')?.scrollLeft ?? scroll;
  if (d.p === 'tank') picked = d.v!;
  if (d.p === 'step') {
    const l = svc.getBudgets().lines.find(x => x.categoryId === picked)!;
    if (!tryDo(() => svc.setPlans({ [picked]: Math.max(STEP, l.plan + Number(d.v) * STEP) }))) return;
  }
  U.buzz(5);
  env.render();
}

/** Type the budget of a category. */
export function openPlan(catId: string) {
  const c = svc.getCategories(true).find(x => x.id === catId)!, avg = svc.getAverageSpent(catId);
  amountSheet({
    title: `งบ ${c.name} ต่อรอบ`, initial: c.monthlyPlan,
    sub: avg ? `เฉลี่ย 3 รอบที่ผ่านมา ${num(Math.round(avg / 100) * 100)} ใส่ 0 เพื่อยกเลิกงบ` : 'ใส่ 0 เพื่อยกเลิกงบ',
    onSave: v => { if (tryDo(() => svc.setPlans({ [catId]: v }))) { U.closeSheet(); env.render(); U.toast(v ? `ตั้งงบ ${c.name} ${num(v)}` : `ยกเลิกงบ ${c.name}`); } },
  });
}
