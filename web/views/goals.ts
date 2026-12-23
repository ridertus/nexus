// Plan / goals: the peak sits at the month the goal is reached, and saving more pulls it closer.
import type { Goal } from '../../src/types.js';
import type { CloseGoalInput } from '../../src/service.js';
import { monthsAfter, type GoalPlan } from '../../src/engines/goal-plan.js';
import { parseDate } from '../../src/dates.js';
import { parseBaht } from '../../src/money.js';
import { env, guard, prefs, svc, tryDo } from '../core.js';
import * as U from '../ui.js';
import { icon, num, whole, wholeUp } from './parts.js';

const { $, $$, esc } = U;
type Progress = ReturnType<typeof svc.getGoals>[number];

let picked = '';
const opened = new Set<string>();                    // earlier years, and the dropped list, opened by hand
const goalOf = (id: string) => svc.snapshot().goals.find(g => g.id === id)!;
const progress = (id: string) => svc.getGoals().find(g => g.goalId === id)!;
const FAR = 'เกิน 100 ปี';
/** "มิ.ย. 70" */
const my = (d: string) => { const p = parseDate(d); return `${U.MON[p.m - 1]} ${String(U.be(p.y)).slice(2)}`; };
const regular = () => svc.getSettings().incomeMode !== 'none';

/** The chart and slider keep their scale while the monthly saving changes, so the peak moves and not the axis. */
let scale = { key: '', span: 0, max: 0 };
function scaleOf(g: Goal, p: GoalPlan) {
  const key = [g.id, g.target, g.targetDate, p.left, svc.today()].join('|');
  if (scale.key !== key) scale = { key, span: p.span, max: p.max };
  return { span: scale.span, max: Math.max(scale.max, g.monthlyContribution) };
}

// ---------------- page ----------------
export function viewGoals(): string {
  const goals = svc.getGoals(), s = svc.getSavings();
  if (!goals.some(g => g.goalId === picked)) picked = goals[0]?.goalId ?? '';
  const deficit = s.deficit ? `<div class="note o">${icon('alert')}<span><b>เงินออมมีน้อยกว่าที่กันไว้ให้เป้า ${num(s.deficit)}</b><br>เงินออมถูกใช้ไปเกินส่วนที่ว่าง โอนเข้าบัญชีออมคืน หรือลดเป้าลง</span><button class="bt o" data-g="refill">โอนคืน</button></div>` : '';
  if (!goals.length) return `${deficit}<div class="p-none"><svg class="p-flat" viewBox="0 0 362 150" aria-hidden="true"><path d="M0 130l60-24 44 12 70-30 60 22 58-16 70 36z" fill="var(--c2)"/><path d="M0 130h362" stroke="var(--l2)" stroke-width="2"/></svg>
      <h2>ยังไม่มีเป้าหมาย</h2><p>ตั้งชื่อ ยอด และเดือนที่อยากได้ แล้วระบบจะบอกว่าต้องออมเดือนละเท่าไร</p><button class="bt y" data-act="new-goal">ตั้งเป้าใหม่</button></div>${free(s)}${history()}`;
  const at = progress(picked).status;
  return `${deficit}<div class="p-gtop"><div class="p-gsel" role="group" aria-label="เลือกเป้าหมาย">${goals.map(g => `<button data-g="pick" data-v="${g.goalId}" aria-pressed="${g.goalId === picked}"><b>${esc(g.name)}</b><small>${g.status === 'done' ? '<span class="good">ครบแล้ว</span>' : g.status === 'no_target' ? '<span class="late">ยังไม่มียอดเป้า</span>' : `${num(g.saved)} จาก ${num(g.target)}`}</small></button>`).join('')}</div>
      <button class="p-gadd" data-act="new-goal">${icon('plus')}เป้าใหม่</button></div>
    <svg id="p-mt" role="img"></svg><div id="p-gout"></div>
    <input type="range" id="p-gm" min="0" step="100" aria-label="ยอดออมต่อเดือน"><div id="p-geff"></div>
    <div class="p-gact">${at === 'done' || at === 'no_target' ? '' : '<button class="bt" data-g="top">เติมเงิน</button>'}<button class="bt ${at === 'no_target' ? 'y' : ''}" data-g="edit">แก้ไข</button><button class="bt ${at === 'done' ? 'y' : ''}" data-g="close">จบเป้านี้</button></div>${free(s)}${history()}`;
}
const free = (s: ReturnType<typeof svc.getSavings>) => `<div class="li p-free">${icon('savings')}<span class="tx"><b>เงินออมที่ยังไม่มีเป้า</b><small>จากเงินออมทั้งหมด ${num(s.total)}${s.held ? ` กันไว้ให้เป้าที่เก็บครบ ${num(s.held)}` : ''}</small></span><strong>${num(s.unassigned)}</strong></div>`;

export function afterGoals() {
  const input = $<HTMLInputElement>('#p-gm');
  if (!input) return;
  $('.p-gsel [aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  draw();
  let queued = 0;
  input.addEventListener('input', () => { cancelAnimationFrame(queued); queued = requestAnimationFrame(() => { if (input.isConnected) draw(Number(input.value) * 100); }); });
  input.addEventListener('change', () => { cancelAnimationFrame(queued); saveMonthly(Number(input.value) * 100); });
}
let width = 0;
window.addEventListener('resize', () => { if ($('#p-mt') && innerWidth !== width) draw(); });

function saveMonthly(m: number) {
  if (tryDo(() => svc.updateGoal(picked, { monthlyContribution: m }))) env.render();
}

/** Draws the picked goal. `monthly`: the saving being tried on the slider, not saved yet. */
function draw(monthly?: number) {
  const look = (s: typeof svc) => ({ goal: s.snapshot().goals.find(g => g.id === picked)!, g: s.getGoals().find(g => g.goalId === picked)!, plan: s.getGoalPlan(picked), safe: s.getSafeToSpend() });
  const { goal, g, plan, safe } = monthly === undefined ? look(svc) : svc.whatIf(s => { s.updateGoal(picked, { monthlyContribution: monthly }); return look(s); });
  width = innerWidth;
  const { span, max } = scaleOf(goal, plan), m = Math.max(0, goal.monthlyContribution), done = g.status === 'done', none = g.status === 'no_target', late = g.status === 'behind';
  const when = g.projectedDate ? my(g.projectedDate) : m ? FAR : '';
  const svg = $('#p-mt')!;
  svg.setAttribute('aria-label', `${goal.name} เก็บได้ ${num(g.saved)} จาก ${num(g.target)} บาท ${Math.floor(g.percent)}%${done ? '' : none ? ' ยังไม่มียอดเป้าหมาย' : when ? ` ครบราว ${when}` : ' ยังไม่ตั้งยอดออม'}${goal.targetDate ? ` กำหนด ${my(goal.targetDate)}` : ''}`);
  svg.innerHTML = mountain(svg.clientWidth, { q: none ? 0 : g.saved / g.target, target: g.target, x: done || none || plan.months === null ? .6 : Math.max(.14, plan.months / span), faded: none || plan.months === null, late, span,
    deadline: goal.targetDate && !done ? { x: Math.min(1, Math.max(0, plan.deadline! / span)), text: my(goal.targetDate) } : undefined });

  const input = $<HTMLInputElement>('#p-gm')!;
  input.hidden = done || none;
  input.max = String(Math.round(max / 100));
  if (monthly === undefined) input.value = String(m / 100);
  input.style.setProperty('--p', `${m / max * 100}%`);
  input.setAttribute('aria-valuetext', m ? `เดือนละ ${num(m)} บาท ครบ ${when}` : 'ไม่ได้ตั้งยอดออม');
  $('#p-gout')!.innerHTML = done ? `<div><span>เก็บได้</span><b class="good">${num(g.saved)}</b></div><div><span>ถึงยอดเขาแล้ว</span></div>`
    : none ? `<div><span>เก็บได้</span><b>${num(g.saved)}</b></div><div><span>ยอดเป้าหมาย</span><b class="late">${num(goal.target)}</b></div>`
    : `<div><span>ออมเดือนละ</span><b>${num(m)}</b></div>${m ? `<div><span>ครบเป้า</span><b class="when ${late ? 'late' : 'good'}">${when}</b></div>` : ''}${late && plan.suggested > m ? `<button class="bt" data-g="fit" data-v="${plan.suggested}">ให้ทัน ${num(plan.suggested)}</button>` : ''}`;
  const outside = g.saved - g.inSavings;
  $('#p-geff')!.innerHTML = (done ? '<p>ครบแล้ว จบเป้านี้เพื่อเก็บเข้าประวัติ และเลิกกันเงินออมให้เป้านี้</p>'
    : none ? '<p class="late">เป้านี้ยังไม่มียอดที่ต้องใช้ กดแก้ไขแล้วใส่ยอด จะได้รู้ว่าครบเมื่อไร</p>'
    : !m ? '<p>ยังไม่ตั้งยอดออม เลื่อนแถบเพื่อดูว่าจะครบเมื่อไร</p>'
    : regular() ? `<p>ถ้าออมเท่านี้ ${safeText(safe)}</p>` : '')
    + (late && plan.suggested <= m ? `<p class="late">${plan.deadline! < 0 ? 'เลยกำหนดแล้ว' : 'เหลือเวลาไม่ถึง 1 เดือน'} เติมอีก ${num(plan.left)} ให้ครบ หรือแก้วันที่</p>` : '')
    + (outside > 0 ? `<p>ในยอดที่เก็บได้ มี ${num(outside)} อยู่ในบัญชีใช้จ่าย</p>` : '');
}
const safeText = (s: ReturnType<typeof svc.getSafeToSpend>) => s.shortfall ? `<span class="late">เงินที่ต้องกันไว้จะเกินเงินที่มี ${wholeUp(s.shortfall)} บาท</span>` : `รอบนี้จะใช้ได้อีก <b>${whole(s.safeToSpend)}</b> บาท`;

interface Peak { q: number; x: number; target: number; faded: boolean; late: boolean; span: number; deadline?: { x: number; text: string } }
function mountain(w: number, o: Peak): string {
  const B = 236, T = 52, N = 9, J = [0, -5, 4, -7, 3, 6, -6, 4, -3, 0], inner = w - 28;
  const px = 14 + inner * Math.min(1.12, o.x), q = Math.max(0, Math.min(.9999, o.q));
  const L = J.map((j, n) => { const u = n / N; return [14 + (px - 14) * u, B - (B - T) * Math.pow(u, 1.35) + j]; });
  const pts = (a: number[][]) => a.map(z => z.map(n => n.toFixed(1)).join()).join(' ');
  const R = [[px + 30, T + 46], [px + 58, T + 62], [px + 110, B - 46], [px + 190, B]];
  const lines = [.2, .4, .6, .8].map(u => { const y = B - (B - T) * u, a = 20 + (px - 14) * Math.pow(u, 1 / 1.35), b = px + (1 - u) * 96; return `<path d="M${a.toFixed(1)} ${y.toFixed(1)}Q${((a + b) / 2).toFixed(1)} ${(y + 15).toFixed(1)} ${b.toFixed(1)} ${(y + 2).toFixed(1)}" fill="none" stroke="var(--l2)" stroke-width="1.5"/>`; }).join('');
  const n0 = Math.floor(q * N), f = q * N - n0, a = L[n0]!, b = L[n0 + 1]!, me = [a[0]! + (b[0]! - a[0]!) * f, a[1]! + (b[1]! - a[1]!) * f];
  const side = px > w - 110 ? -1 : 1, color = o.late ? 'var(--w)' : 'var(--ok)', d = o.deadline, dx = d ? 14 + inner * d.x : 0, right = dx > w - 130;
  return `<polygon points="${pts([[0, B], [w * .18, B - 54], [w * .34, B - 30], [w * .55, B - 96], [w * .74, B - 48], [w, B - 82], [w, B]])}" fill="#111211"/>
    <g ${o.faded ? 'opacity=".4"' : ''}><polygon points="14,${B} ${pts(L)} ${pts(R)}" fill="var(--c2)"/>${lines}</g><line x1="0" x2="${w}" y1="${B}" y2="${B}" stroke="var(--l2)" stroke-width="2"/>
    ${d ? `<line x1="${dx}" x2="${dx}" y1="22" y2="${B}" stroke="${color}" stroke-width="2" stroke-dasharray="5 5"/><text x="${dx + (right ? -6 : 6)}" y="16" text-anchor="${right ? 'end' : 'start'}" style="fill:${color}">กำหนด ${d.text}</text>` : ''}
    <polyline points="${pts(L)}" fill="none" stroke="var(--t)" stroke-width="3" stroke-dasharray="3 6" ${o.faded ? 'opacity=".4"' : ''}/><polyline points="${pts([...L.slice(0, n0 + 1), me])}" fill="none" stroke="var(--a)" stroke-width="6"/>
    ${px < w - 8 ? `<g ${o.faded ? 'opacity=".55"' : ''}><path d="M${px} ${T}v-26l${20 * side} 7-${20 * side} 8" fill="var(--a)" stroke="var(--a)" stroke-width="2"/><text x="${px + 26 * side}" y="${T - 10}" text-anchor="${side < 0 ? 'end' : 'start'}" class="t">${num(o.target)}</text></g>` : ''}
    <path d="M${me[0]} ${me[1]! - 13}l11 11-11 11-11-11z" fill="var(--a)" stroke="#0b0c0d" stroke-width="3"/>
    ${[0, .25, .5, .75, 1].map((u, n) => `<text x="${14 + inner * u}" y="${B + 22}" text-anchor="${n === 0 ? 'start' : n === 4 ? 'end' : 'middle'}">${u ? my(monthsAfter(svc.today(), Math.round(o.span * u))) : 'วันนี้'}</text>`).join('')}`;
}

// ---------------- finished goals ----------------
const HOW = { bought_from_savings: 'ซื้อด้วยเงินออม', bought_elsewhere: 'ซื้อด้วยเงินอื่น', kept: 'เก็บครบ ยังกันเงินไว้', dropped: 'เลิกเป้า' } as const;
function history(): string {
  const all = svc.snapshot().goals.filter(g => g.archived).sort((a, b) => (b.closed?.date ?? '').localeCompare(a.closed?.date ?? ''));
  const won = all.filter(g => g.closed && g.closed.outcome !== 'dropped'), rest = all.filter(g => !won.includes(g));
  const year = svc.today().slice(0, 4), yearOf = (g: Goal) => g.closed!.date.slice(0, 4);
  const row = (g: Goal) => `<button class="p-pk" data-g="old" data-v="${g.id}"><svg viewBox="0 0 64 44" aria-hidden="true"><path d="M2 42L30 14l12 12 6-5 14 21z" fill="var(--c2)" stroke="var(--l2)" stroke-width="1.5"/>${won.includes(g) ? '<path d="M30 14V2l13 5-13 5" fill="var(--a)" stroke="var(--a)" stroke-width="1.5"/>' : ''}</svg>
    <span class="tx"><b>${esc(g.name)}</b><small>${g.closed ? `${HOW[g.closed.outcome]} · ${U.dMed(g.closed.date)}` : 'ซ่อนไว้'}</small></span><strong>${num(g.closed && g.closed.outcome !== 'dropped' ? g.closed.amount : g.target)}</strong></button>`;
  const fold = (k: string, title: string, gs: Goal[]) => `<button class="li p-fold" data-g="fold" data-v="${k}" aria-expanded="${opened.has(k)}"><span class="tx"><b>${title}</b><small>${gs.length} เป้า</small></span>${icon('chevron')}</button>${opened.has(k) ? gs.map(row).join('') : ''}`;
  const years = [...new Set(won.map(yearOf))].filter(y => y !== year);
  return (won.length ? `<section><div class="hd"><h2>พิชิตแล้ว ${won.length} เป้า</h2></div>${won.filter(g => yearOf(g) === year).map(row).join('')}${years.map(y => fold(y, `ปี ${U.be(Number(y))}`, won.filter(g => yearOf(g) === y))).join('')}</section>` : '')
    + (rest.length ? `<section class="p-rest">${fold('rest', 'เลิกหรือซ่อนไว้', rest)}</section>` : '');
}

/** Before → after, so it is clear what changes. */
const change = (name: string, before: number, after: number) => `<div class="kv2"><span>${name}</span><b>${before === after ? `${num(after)} <small>เท่าเดิม</small>` : `<small>${num(before)} →</small> ${num(after)}`}</b></div>`;
const shortNote = (deficit: number) => deficit ? `<p class="late">เงินออมจะน้อยกว่าที่กันไว้ให้เป้า ${num(deficit)}</p>` : '';

export function oldGoal(id: string) {
  const g = goalOf(id), c = g.closed, before = svc.getSavings(), after = svc.whatIf(s => { s.reopenGoal(id); return s.getSavings(); });
  const kv = (k: string, v: string) => `<div class="kv2"><span>${k}</span><b>${v}</b></div>`;
  const el = U.openSheet({
    title: g.name, foot: '<button class="bt y" data-ok>เปิดเป้ากลับ</button>',
    body: `${c ? kv('ผล', HOW[c.outcome]) + kv('วันที่จบ', U.dMed(c.date)) : ''}${c && c.outcome !== 'dropped' ? kv(c.outcome === 'kept' ? 'เก็บได้' : 'จ่ายจริง', num(c.amount)) : ''}${kv('ยอดเป้าหมาย', num(g.target))}${c?.held ? kv('ยังกันไว้ให้เป้านี้', num(c.held)) : ''}
      <div class="p-out"><p>${c?.purchaseTxId ? `ถ้าเปิดเป้ากลับ รายการซื้อ ${num(c.amount)} จะถูกยกเลิก และเงินกลับเข้าบัญชีออม` : 'ถ้าเปิดเป้ากลับ เงินที่ออมไว้จะกลับมาเป็นของเป้านี้'}</p>
        ${change('เงินออมทั้งหมด', before.total, after.total)}${change('เงินออมที่ยังไม่มีเป้า', before.unassigned, after.unassigned)}${shortNote(after.deficit)}</div>`,
  });
  $('[data-ok]', el)!.addEventListener('click', () => { if (tryDo(() => svc.reopenGoal(id))) { picked = id; U.closeSheet(); env.render(); U.toast(`เปิดเป้า ${g.name} กลับแล้ว`); } });
}

// ---------------- sheets ----------------
const field = (id: string, label: string, v: string, ph: string, money = false) => `<label class="fd"><span>${label}</span><input id="${id}" value="${esc(v)}" placeholder="${esc(ph)}" autocomplete="off" ${money ? 'inputmode="decimal"' : 'maxlength="40"'}></label>`;
const text = (el: HTMLElement, id: string) => ($(`#${id}`, el) as HTMLInputElement | null)?.value.trim() ?? '';
/** Satang; 0 when empty, null when it is not an amount. */
const money = (s: string) => { if (!s) return 0; try { const v = parseBaht(s); return v < 0 ? null : v; } catch { return null; } };
const option = (attr: string, on: boolean, title: string, sub: string) => `<button type="button" class="op" ${attr} aria-pressed="${on}"><i aria-hidden="true"></i><span><b>${title}</b><small>${sub}</small></span></button>`;
const chips = (attr: string, items: { v: string; label: string; on: boolean }[]) => items.map(i => `<button type="button" class="bt" ${attr}="${esc(i.v)}" aria-pressed="${i.on}">${esc(i.label)}</button>`).join('');

/** A sheet that recalculates on every change. The result stays in view above the button. `update` fills the parts and returns what is still missing, or '' when it can be saved. */
function form(o: { title: string; ok: string; body: string; update: (el: HTMLElement) => string; click?: (b: HTMLElement, el: HTMLElement) => void; save: () => boolean }) {
  const el = U.openSheet({ title: o.title, cls: 'p-form', body: o.body, foot: `<div class="p-out" aria-live="polite"></div><p class="p-why" role="status"></p><button class="bt y" data-ok>${o.ok}</button>` });
  const ok = $<HTMLButtonElement>('[data-ok]', el)!, body = $('.sheet-b', el)!;
  const run = () => { let why = ''; U.keepFocus(body, () => { why = o.update(el); }); ok.disabled = !!why; $('.p-why', el)!.textContent = why; };
  el.addEventListener('input', run);
  // not for text: its change comes when it loses focus, and redrawing then takes the tapped option away before the click
  el.addEventListener('change', e => { if ((e.target as HTMLElement).matches('select,input[type=date]')) run(); });
  body.addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('button'); if (b) { o.click?.(b, el); run(); } });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') (e.target as HTMLElement).blur(); });
  ok.addEventListener('click', () => { if (o.save()) { U.closeSheet(); U.buzz(15); env.render(); scrollTo(0, 0); } });
  run();
  return el;
}

export function goalForm(id?: string) {
  const g = id ? goalOf(id) : undefined, saved = id ? progress(id).saved : 0, today = svc.today(), unassigned = svc.getSavings().unassigned;
  let date = g ? g.targetDate : monthsAfter(today, 12), next: Pick<Goal, 'name' | 'target' | 'monthlyContribution' | 'targetDate'>, start = 0;
  form({
    title: g ? 'แก้ไขเป้าหมาย' : 'ตั้งเป้าใหม่', ok: g ? 'บันทึก' : 'เริ่มเป้านี้',
    body: `${field('g-name', 'อยากได้อะไร', g?.name ?? '', 'เช่น ไปเที่ยวญี่ปุ่น')}${g ? '' : `<div class="wr">${chips('data-name', ['ท่องเที่ยว', 'มือถือใหม่', 'เงินสำรอง', 'คอร์สเรียน'].map(v => ({ v, label: v, on: false })))}</div>`}
      ${field('g-target', 'ต้องใช้เงินเท่าไร (บาท)', g ? String(g.target / 100) : '', 'เช่น 30,000', true)}
      ${g || !unassigned ? '' : field('g-start', `เริ่มด้วยเงินออมที่ยังไม่มีเป้า (มี ${num(unassigned)})`, '', 'ไม่ใส่ก็ได้', true)}
      <div class="fd"><span>อยากได้ภายใน</span></div><div class="wr" id="g-date"></div><label class="p-day"><span>หรือเลือกวันเอง</span><input type="date" id="g-day" min="${today}" value="${date ?? ''}"></label>`,
    click: (b, el) => {
      if (b.dataset.name) { ($('#g-name', el) as HTMLInputElement).value = b.dataset.name; $('#g-target', el)!.focus(); }
      if (b.dataset.months) { date = Number(b.dataset.months) ? monthsAfter(today, Number(b.dataset.months)) : undefined; ($('#g-day', el) as HTMLInputElement).value = date ?? ''; }
    },
    update: el => {
      const target = money(text(el, 'g-target')), from = money(text(el, 'g-start')), day = text(el, 'g-day');
      date = day || undefined;
      $('#g-date', el)!.innerHTML = chips('data-months', [3, 6, 12, 24].map(n => ({ v: String(n), label: `${n} เดือน`, on: date === monthsAfter(today, n) })).concat({ v: '0', label: 'ไม่กำหนด', on: !date }));
      const out = $('.p-out', el)!;
      if (!target) { out.innerHTML = '<p>ใส่ยอดเงิน แล้วจะคำนวณให้ว่าต้องออมเดือนละเท่าไร</p>'; return target === null ? 'ยอดเงินไม่ถูกต้อง' : 'ใส่ยอดเงินที่ต้องใช้'; }
      start = from ?? 0;
      const monthly = g && g.target === target && g.targetDate === date ? Math.max(0, g.monthlyContribution) : svc.getSuggestedMonthly(target - saved - start, date);
      next = { name: text(el, 'g-name'), target, monthlyContribution: monthly, targetDate: date };
      const tooMuch = from === null || start > unassigned;
      if (!tooMuch) {
        const r = svc.whatIf(s => {
          const goal = g ? s.updateGoal(g.id, { ...next, name: 'x' }) : s.addGoal({ ...next, name: 'x' }, start);
          return { p: s.getGoals().find(x => x.goalId === goal.id)!, safe: s.getSafeToSpend() };
        });
        const enough = r.p.status === 'done';
        out.innerHTML = `<p>ออมเดือนละ</p><strong>${num(monthly)}</strong><p>${enough ? 'เงินพอแล้ว ไม่ต้องออมเพิ่ม' : !monthly ? 'ยังไม่ตั้งยอดออม ปรับได้จากแถบเลื่อน' : `ครบราว ${r.p.projectedDate ? my(r.p.projectedDate) : FAR} ปรับทีหลังได้`}</p>${regular() && !enough ? `<p>${safeText(r.safe)}</p>` : ''}`;
      } else out.innerHTML = '';
      return !next.name ? 'ใส่ชื่อเป้าหมาย' : tooMuch ? `เงินออมที่ยังไม่มีเป้ามี ${num(unassigned)}` : '';
    },
    save: () => {
      const r = guard(() => g ? svc.updateGoal(g.id, next) : svc.addGoal(next, start));
      if (!r) return false;
      picked = r.id;
      if (g) U.toast('แก้ไขเป้าแล้ว', g.target <= 0 || g.monthlyContribution < 0 ? {} : { undo: () => { if (tryDo(() => svc.updateGoal(g.id, { name: g.name, target: g.target, monthlyContribution: g.monthlyContribution, targetDate: g.targetDate }))) env.render(); } });
      else U.toast(`ตั้งเป้า ${r.name} แล้ว`, { undo: () => { if (tryDo(() => svc.removeGoal(r.id))) env.render(); } });
      return true;
    },
  });
}

/** Two sources: savings that are already there, or a transfer from an account. */
function topUp() {
  const id = picked, p = progress(id), left = p.target - p.saved, s = svc.getSavings(), accs = svc.getAccounts();
  let from = s.unassigned ? '' : (accs.find(a => a.id === prefs.lastAccount && a.spendable) ?? accs.find(a => a.spendable) ?? accs[0]!).id;   // '' = unassigned savings
  let to = accs.find(a => !a.spendable)?.id, amount = 0;
  const put = (x: typeof svc): string => from ? x.contributeToGoal(id, amount, from, to).id : x.assignSavings(id, amount).id;
  form({
    title: `เติมเงินให้ ${p.name}`, ok: 'เติมเงิน',
    body: `${field('t-amt', 'จำนวน (บาท)', '', `เหลืออีก ${num(left)}`, true)}<div class="wr">${[500, 1000, 5000].filter(x => x * 100 < left).map(x => `<button type="button" class="bt" data-amt="${x}">${num(x * 100)}</button>`).join('')}<button type="button" class="bt" data-amt="${left / 100}">ครบเป้า ${num(left)}</button></div>
      <div class="fd"><span>เอามาจาก</span></div><div id="t-from"></div><div id="t-to"></div>`,
    click: (b, el) => {
      if (b.dataset.amt) ($('#t-amt', el) as HTMLInputElement).value = b.dataset.amt;
      if (b.dataset.from !== undefined) from = b.dataset.from;
      if (b.dataset.to) to = b.dataset.to;
    },
    update: el => {
      const v = money(text(el, 't-amt'));
      amount = v ?? 0;
      if (to === from || !to) to = (accs.find(a => !a.spendable && a.id !== from) ?? accs.find(a => a.id !== from))?.id;
      $('#t-from', el)!.innerHTML = option('data-from=""', !from, 'เงินออมที่ยังไม่มีเป้า', `มี ${num(s.unassigned)} ไม่มีการโอนเงิน`)
        + accs.filter(a => a.spendable).map(a => option(`data-from="${esc(a.id)}"`, from === a.id, `โอนจาก ${esc(a.name)}`, `มี ${num(a.balance)}`)).join('');
      $('#t-to', el)!.innerHTML = from ? `<div class="fd"><span>เก็บไว้ที่</span></div><div class="wr">${chips('data-to', accs.filter(a => a.id !== from).sort((a, b) => Number(a.spendable) - Number(b.spendable)).map(a => ({ v: a.id, label: a.name, on: a.id === to })))}</div>` : '';
      const out = $('.p-out', el)!, src = accs.find(a => a.id === from), dest = accs.find(a => a.id === to);
      if (!amount) { out.innerHTML = '<p>ใส่จำนวนเงิน แล้วจะบอกว่ายอดจะเป็นเท่าไร</p>'; return v === null ? 'จำนวนเงินไม่ถูกต้อง' : 'ใส่จำนวนเงิน'; }
      if (!from && amount > s.unassigned) { out.innerHTML = ''; return `เงินออมที่ยังไม่มีเป้ามี ${num(s.unassigned)}`; }
      const r = svc.whatIf(x => { put(x); return { p: x.getGoals().find(g => g.goalId === id)!, s: x.getSavings(), bal: x.getAccounts().find(a => a.id === from)?.balance ?? 0 }; });
      out.innerHTML = `<p>${esc(p.name)} จะมี</p><strong>${num(r.p.saved)}</strong><p>${r.p.status === 'done' ? 'ครบเป้าแล้ว' : `เหลืออีก ${num(r.p.target - r.p.saved)}`}</p>${src ? change(esc(src.name), src.balance, r.bal) : ''}${src ? '' : change('เงินออมที่ยังไม่มีเป้า', s.unassigned, r.s.unassigned)}
        ${r.bal < 0 ? '<p class="late">ยอดบัญชีจะติดลบ เช็กยอดจริงก่อน</p>' : ''}${src && dest?.spendable ? `<p>${esc(dest.name)} เป็นบัญชีใช้จ่าย เงินนี้ยังนับในยอดที่ใช้ได้</p>` : ''}`;
      return '';
    },
    save: () => {
      const txId = guard(() => put(svc));
      if (txId === undefined) return false;
      const full = progress(id).status === 'done', assigned = amount, moved = !!from;
      U.toast(full ? `${p.name} ครบเป้าแล้ว` : `เติม ${p.name} ${num(amount)}`, { undo: () => { if (tryDo(() => moved ? svc.voidTransaction(txId, 'undo') : svc.unassignSavings(id, assigned))) env.render(); } });
      return true;
    },
  });
}

/** Finish a goal. Says where the money goes, and what is left, before anything is saved. */
function closeForm() {
  const id = picked, g = goalOf(id), p = progress(id), before = svc.getSavings(), safe0 = svc.getSafeToSpend();
  const banks = svc.getAccounts().filter(a => !a.spendable), cats = svc.getCategories().filter(c => c.kind === 'expense');
  const full = p.target > 0 && p.saved >= p.target, room = p.inSavings + before.unassigned;
  let how: CloseGoalInput['outcome'] = full && room >= p.target ? 'bought_from_savings' : full ? 'kept' : 'bought_elsewhere';
  let acc = [...banks].sort((a, b) => b.balance - a.balance)[0]?.id, cat = (cats.find(c => c.id === 'cat_shopping') ?? cats[0])?.id, input: CloseGoalInput;
  form({
    title: `จบเป้า ${g.name}`, ok: 'จบเป้านี้',
    body: `<div id="c-how"></div><div id="c-pay">${field('c-amt', 'จ่ายจริงเท่าไร (บาท)', String(g.target / 100), '', true)}</div><div id="c-buy"></div>`,
    click: b => {
      if (b.dataset.how) how = b.dataset.how as typeof how;
      if (b.dataset.acc) acc = b.dataset.acc;
    },
    update: el => {
      const pays = how === 'bought_from_savings' || how === 'bought_elsewhere', amount = pays ? money(text(el, 'c-amt')) : 0;
      cat = ($('#c-cat', el) as HTMLSelectElement | null)?.value ?? cat;
      $('#c-how', el)!.innerHTML = ([
        ['bought_from_savings', 'ซื้อแล้ว จ่ายจากเงินออม', 'หักยอดที่จ่ายจริงจากบัญชีเงินออม และจดรายการซื้อให้'],
        ['bought_elsewhere', 'ซื้อแล้ว จ่ายจากเงินอื่น หรือจดไว้แล้ว', 'ไม่หักเงินซ้ำ เงินที่ออมไว้กลับไปเป็นเงินออมที่ยังไม่มีเป้า'],
        ...(full ? [['kept', 'เก็บครบแล้ว ยังไม่ใช้', 'เหมาะกับเงินสำรอง เงินยังอยู่ในบัญชีและกันไว้ให้เป้านี้']] : []),
        ['dropped', 'เลิกเป้านี้', 'ไม่นับว่าพิชิต เงินที่ออมไว้กลับไปเป็นเงินออมที่ยังไม่มีเป้า'],
      ] as [typeof how, string, string][]).map(([k, t, d]) => option(`data-how="${k}"`, how === k, t, d)).join('');
      $('#c-pay', el)!.hidden = !pays;
      const buy = how === 'bought_from_savings', bank = banks.find(a => a.id === acc);
      $('#c-buy', el)!.innerHTML = !buy ? '' : `${banks.length > 1 ? `<div class="fd"><span>จ่ายจากบัญชี</span></div><div class="wr">${chips('data-acc', banks.map(a => ({ v: a.id, label: `${a.name} ${num(a.balance)}`, on: a.id === acc })))}</div>` : ''}
        <label class="fd"><span>จดในหมวด</span><select id="c-cat">${cats.map(c => `<option value="${esc(c.id)}" ${c.id === cat ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>`;
      $('[data-ok]', el)!.textContent = how === 'dropped' ? 'เลิกเป้านี้' : 'จบเป้านี้';
      const out = $('.p-out', el)!;
      const why = pays && !amount ? 'ใส่ยอดที่จ่ายจริง' : !buy ? '' : !bank ? 'ยังไม่มีบัญชีเงินออม' : amount! > room ? 'เงินออมไม่พอ' : amount! > bank.balance ? `${bank.name} มีไม่พอ` : '';
      if (why) {
        out.innerHTML = !buy || !amount ? '' : `<p class="late">${amount > room ? `เงินออมที่ใช้กับเป้านี้ได้มี ${num(room)}` : `${esc(bank!.name)} มี ${num(bank!.balance)}`} ถ้าจ่ายจากเงินอื่นให้เลือกข้อสอง</p>`;
        return why;
      }
      input = { outcome: how, ...(pays ? { amount: amount! } : {}), ...(buy ? { accountId: acc, categoryId: cat } : {}) };
      const r = svc.whatIf(s => { s.closeGoal(id, input); return { s: s.getSavings(), safe: s.getSafeToSpend(), bal: s.getAccounts().find(a => a.id === acc)?.balance ?? 0 }; });
      const outside = p.saved - p.inSavings, gain = r.safe.safeToSpend - safe0.safeToSpend;
      out.innerHTML = `<p class="big">${buy ? `จ่าย <b>${num(amount!)}</b> จาก ${esc(bank!.name)}` : how === 'kept' ? `กัน <b>${num(p.inSavings)}</b> ไว้ให้เป้านี้ในบัญชีออม` : `<b>${num(p.inSavings)}</b> กลับไปเป็นเงินออมที่ยังไม่มีเป้า`}</p>
        ${buy ? change(esc(bank!.name), bank!.balance, r.bal) : change('เงินออมทั้งหมด', before.total, r.s.total)}${change('เงินออมที่ยังไม่มีเป้า', before.unassigned, r.s.unassigned)}
        ${outside > 0 ? `<p>อีก ${num(outside)} ที่ออมไว้อยู่ในบัญชีใช้จ่ายอยู่แล้ว ไม่มีการย้ายเงิน</p>` : ''}
        ${gain > 0 && regular() ? `<p>รอบนี้ไม่ต้องกันออมให้เป้านี้แล้ว ใช้ได้เพิ่ม ${num(gain)}</p>` : ''}${shortNote(r.s.deficit)}`;
      return '';
    },
    save: () => {
      if (!tryDo(() => svc.closeGoal(id, input))) return false;
      U.toast(`${how === 'dropped' ? 'เลิกเป้า' : 'จบเป้า'} ${g.name} แล้ว`, { undo: () => { if (tryDo(() => svc.reopenGoal(id))) { picked = id; env.render(); } } });
      return true;
    },
  });
}

export function goalAction(d: DOMStringMap, openTransfer: () => void) {
  const v = d.v ?? '';
  if (d.g === 'top') return topUp();
  if (d.g === 'edit') return goalForm(picked);
  if (d.g === 'close') return closeForm();
  if (d.g === 'old') return oldGoal(v);
  if (d.g === 'refill') return openTransfer();
  if (d.g === 'fit') return saveMonthly(Number(v));
  if (d.g === 'pick') picked = v;
  if (d.g === 'fold' && !opened.delete(v)) opened.add(v);
  U.buzz(5);
  env.render();
}
