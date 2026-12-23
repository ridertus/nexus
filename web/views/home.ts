// Home: what is left this cycle, the cycle day by day, today, money set aside, bills, and the selected day's entries.
import type { Transaction } from '../../src/types.js';
import { dayScale, type DaySummary } from '../../src/engines/days.js';
import type { UpcomingBill } from '../../src/engines/safe-to-spend.js';
import { daysBetween, parseDate } from '../../src/dates.js';
import { catIcon } from '../icons.js';
import { env, isNoData, maps, nextDay, prefs, storage, svc, tryDo } from '../core.js';
import * as U from '../ui.js';

const { $, esc, ic } = U;
/** Plain figure with a real minus sign; decimals only when there are any. */
const num = (s: number) => U.baht(s).replace('฿', '');
/** Whole baht, rounded down: never promise more than there is. */
const whole = (s: number) => Math.floor(s / 100).toLocaleString('en-US').replace('-', '−');

/** The picked day. null = follow today. */
let picked: string | null = null;
function selected(days: DaySummary[]): DaySummary {
  return days.find(d => d.date === picked) ?? days.find(d => d.state === 'today')!;
}
/** Fixed-width figure. Screen readers get the text once, not digit by digit. */
function figure(text: string, sr: string, cls = '') {
  const em = [...text].reduce((n, c) => n + (/[,.]/.test(c) ? .3 : .62), 0);
  return `<span class="nu ${cls}" style="--n:${em.toFixed(2)}" aria-hidden="true">${[...text].map(c => `<i${/[,.]/.test(c) ? ' class="p"' : ''}>${c}</i>`).join('')}</span><span class="sr">${esc(sr)}</span>`;
}

const dayName = (d: string) => {
  const h = U.dHeader(d, svc.today());
  return h === 'วันนี้' || h === 'เมื่อวาน' ? `${h} ${U.dShort(d)}` : h;
};

export function viewHome(): string {
  const today = svc.today();
  const days = svc.getDays();
  const hasEntries = svc.getTransactions({ limit: 1 }).length > 0;
  const p = parseDate(today);
  const dow = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()];
  return `<div class="h-top">
    <div class="eb" aria-hidden="true">// ${dow} / ${U.be(p.y)}.${today.slice(5).replace('-', '.')}</div>
    ${svc.getSettings().incomeMode === 'none' ? runwayFigure() : safeFigure()}
    ${storage.persistent ? '' : '<div class="note o"><span>เบราว์เซอร์นี้ไม่ให้เก็บข้อมูล ข้อมูลจะหายเมื่อปิดหน้านี้</span></div>'}
    ${hasEntries ? strip(days) : `<section class="pan key cut h-first"><h2>เริ่มจากรายการแรก</h2><p>จดแล้วจะเห็นว่าแต่ละวันใช้ไปเท่าไร และวันนี้ใช้ได้อีกเท่าไร</p><button class="bt y" data-act="add">จดรายการแรก</button></section>`}
    ${isNoData() ? '' : `<div class="h-two">${todayCard()}${asideCard()}</div>`}
    ${notices(today)}
    ${billList(today)}
    ${budgetWarning()}
    ${hasEntries ? '<section id="h-log"></section>' : ''}
  </div>`;
}

// ---------------- the big figure ----------------
function safeFigure() {
  const s = svc.getSafeToSpend();
  const short = s.shortfall > 0;
  const text = short ? '−' + Math.ceil(s.shortfall / 100).toLocaleString('en-US') : whole(s.safeToSpend);
  return `<section class="h-safe"><h1 tabindex="-1">${short ? 'เงินไม่พอสำหรับที่กันไว้' : 'ใช้ได้อีกในรอบนี้'}</h1>
    <div class="h-big">${figure(text, short ? `ขาด ${num(s.shortfall)} บาท` : `${num(s.safeToSpend)} บาท`, short ? 'short' : '')}
      <span class="out" aria-hidden="true">${s.daysLeft}D</span><span class="sr">เหลืออีก ${s.daysLeft} วันรวมวันนี้</span></div>
    ${short ? '<p class="h-note">ลองเลื่อนการออมหรือลดค่าใช้จ่ายในรอบนี้</p>' : ''}</section>`;
}

function runwayFigure() {
  const r = svc.getRunway();
  const text = r.days === null ? '—' : r.days > 999 ? '999+' : String(r.days);
  return `<section class="h-safe"><h1 tabindex="-1">เงินใช้จ่ายที่มี พอใช้อีก${r.lowData ? 'ประมาณ' : ''}</h1>
    <div class="h-big">${figure(text, r.days === null ? 'ยังคำนวณไม่ได้' : `${text} วัน`, r.days !== null && r.days < 30 ? 'short' : '')}<span class="out" aria-hidden="true">วัน</span></div>
    <p class="h-note">${r.days === null ? 'จดรายจ่ายสักพัก แล้วระบบจะคำนวณให้'
      : `เงินหมดราว <b>${U.dMed(r.runOutDate!)}</b> ถ้าใช้เฉลี่ยวันละ <b>${whole(r.burnPerDay)}</b> บาท`}</p>
    ${r.lowData && r.days !== null ? `<p class="h-note late">ค่าประมาณจากข้อมูล ${r.daysObserved} วัน จะแม่นขึ้นเมื่อจดครบ 2 สัปดาห์</p>` : ''}</section>`;
}

// ---------------- notices kept from v3 ----------------
function notices(today: string) {
  const out: string[] = [];
  const last = prefs.lastBackup;
  if (!prefs.demo && svc.snapshot().transactions.length >= 15 && (!last || daysBetween(last, today) > 14)) {
    out.push(`<div class="note o"><span>${last ? `สำรองข้อมูลล่าสุด ${daysBetween(last, today)} วันก่อน` : 'ยังไม่เคยสำรองข้อมูล'} ข้อมูลอยู่ในเครื่องนี้เท่านั้น</span><a class="bt" href="#more-backup">สำรอง</a></div>`);
  }
  if (env.installEvt && !prefs.dismissInstall) out.push('<div class="note"><span>ติดตั้งเป็นแอป เปิดจากหน้าจอหลักและใช้แบบออฟไลน์ได้</span><button class="bt" data-act="install">ติดตั้ง</button></div>');
  return out.join('');
}

// ---------------- the cycle, day by day ----------------
function strip(days: DaySummary[]) {
  const today = svc.today();
  const perDay = svc.getToday().allowance;
  const scale = dayScale(days, perDay);
  const h = (v: number) => Math.max(.02, Math.min(1, v / scale));
  const at = days.findIndex(d => d.state === 'today'), n = days.length;
  const cols = days.map(d => {
    const height = d.state === 'missed' ? .42 : d.state === 'future' ? h(perDay) : h(d.spent);
    const due = d.billsDue.some(b => !b.paid);
    return `<div class="${d.state}${d.spent > scale ? ' over' : ''}"><i style="transform:scaleY(${height.toFixed(3)})"></i>${due ? `<u class="${d.date < today ? 'late' : ''}" style="bottom:${Math.min(104, Math.round(height * 118) + 7)}px"></u>` : ''}</div>`;
  }).join('');
  const over = days.some(d => d.spent > scale);
  const near = at / n < .2 ? 'l' : at / n > .8 ? 'r' : '';
  return `<section aria-label="แต่ละวันในรอบ" style="--days:${n};--today:${at}">
    <div class="h-strip"><div class="h-cols" aria-hidden="true">${cols}</div>
      <input id="h-day" type="range" min="0" max="${n - 1}" step="1" aria-label="เลือกวันในรอบ"><div class="h-cur ret" id="h-cur"></div></div>
    <div class="h-axis" aria-hidden="true"><span>${near === 'l' ? '' : U.dShort(days[0]!.date)}</span><span class="now ${near}">วันนี้</span><span>${near === 'r' ? '' : U.dShort(days[n - 1]!.date)}</span></div>
    <p class="h-cap">แท่งเต็ม = ${num(scale)} บาทต่อวัน${over ? ' · มีรอยตัด = เกินนี้' : ''}</p>
    <div class="h-sel rw" id="h-sel"></div></section>`;
}

/** What happened (or can happen) on a day, in one line. */
function dayText(d: DaySummary) {
  if (d.state === 'missed') return 'ยังไม่มีรายการ';
  if (d.state === 'before_start') return 'ก่อนเริ่มใช้แอป';
  if (d.state === 'quiet') return 'ไม่ได้ใช้เงิน';
  if (d.state === 'future') {
    const due = d.billsDue.filter(b => !b.paid);
    if (due.length) return due.map(b => `${b.name} ${num(b.amount)} บาท`).join(', ');
    const { allowance } = svc.getToday();
    return svc.getSettings().incomeMode === 'none' ? `ใช้เฉลี่ยราว ${whole(allowance)} บาท` : `ใช้ได้ราว ${num(allowance)} บาท`;
  }
  return `ใช้ไป ${num(d.spent)} บาท`;
}

/** Redraw only what depends on the picked day, so dragging the slider keeps its focus. */
function drawDay() {
  const input = $<HTMLInputElement>('#h-day');
  if (!input) return;
  const days = svc.getDays(), d = selected(days), i = days.indexOf(d);
  input.value = String(i);
  input.setAttribute('aria-valuetext', `${dayName(d.date)} ${dayText(d)}`);
  $('#h-cur')!.style.setProperty('--at', String(i));
  const missed = days.filter(x => x.state === 'missed').length;
  $('#h-sel')!.innerHTML = `<div class="sp"><span class="dn">${esc(dayName(d.date))}</span><b>${esc(dayText(d))}</b></div>${
    d.state === 'missed' ? `<button class="bt" data-h="quiet">ไม่ได้ใช้</button><button class="bt y" data-act="add" data-date="${d.date}">จดย้อนหลัง</button>`
    : d.state === 'quiet' ? `<button class="bt" data-h="unquiet">เปลี่ยน</button>`
    : missed ? `<button class="bt o" data-h="missed">ลืมจด ${missed} วัน</button>` : ''}`;
  const m = maps();
  const txs = svc.getTransactions({ from: d.date, to: nextDay(d.date) });
  const empty = d.state === 'future' ? 'ยังไม่ถึงวันนี้'
    : d.state === 'quiet' ? 'บันทึกไว้ว่าไม่ได้ใช้เงิน'
    : d.state === 'missed' ? 'ถ้าไม่ได้ใช้เงินจริง กด "ไม่ได้ใช้" เพื่อไม่ให้นับว่าลืมจด'
    : d.state === 'before_start' ? 'ก่อนรายการแรกของคุณ' : 'ยังไม่มีรายการ';
  $('#h-log')!.innerHTML = `<div class="hd"><h2>${d.state === 'today' ? 'รายการวันนี้' : 'รายการ ' + U.dShort(d.date)}</h2><a href="#ledger">ดูทั้งหมด</a></div>${
    txs.length ? txs.map(t => txLine(t, m)).join('') : `<p class="mute">${empty}</p>`}`;
}

function txLine(t: Transaction, m: ReturnType<typeof maps>) {
  const c = t.categoryId ? m.cats.get(t.categoryId) : undefined;
  const from = m.accs.get(t.accountId)?.name ?? '';
  const goal = t.goalId ? svc.snapshot().goals.find(g => g.id === t.goalId)?.name : undefined;
  const name = t.type === 'transfer' ? (goal ? `ออม ${goal}` : t.note || 'โอนระหว่างบัญชี') : t.note || c?.name || 'ไม่มีชื่อ';
  const sub = t.type === 'transfer' ? `${from} → ${m.accs.get(t.toAccountId ?? '')?.name ?? ''}` : `${c?.name ?? ''} · ${from}`;
  return `<button class="li" data-tx="${t.id}">${ic(t.type === 'transfer' ? 'transfer' : c ? catIcon(c) : 'other').replace('<svg', '<svg class="i"')}
    <span class="tx"><b>${esc(name)}</b><small>${esc(sub)}${t.source === 'ai' ? ' · AI' : ''}</small></span>
    <strong class="${t.type === 'income' ? 'in' : ''}">${t.type === 'income' ? '+' : ''}${num(t.amount)}</strong></button>`;
}

// ---------------- today and money set aside ----------------
function todayCard() {
  const t = svc.getToday(), over = t.left < 0;
  const avg = svc.getSettings().incomeMode === 'none';
  const abs = over ? Math.ceil(-t.left / 100).toLocaleString('en-US') : whole(t.left);
  const label = avg ? (over ? 'บาท เกินค่าเฉลี่ย' : 'บาท ก่อนถึงค่าเฉลี่ย') : over ? 'บาท เกินวันนี้' : 'บาท ใช้ได้อีกวันนี้';
  const ratio = t.allowance ? Math.min(1, t.spent / t.allowance) : t.spent ? 1 : 0;
  return `<div class="pan key cut"><span class="eb" aria-hidden="true">01 / TODAY</span>
    <div>${figure(abs, abs, over ? 'late' : '')}<small>${label}</small></div>
    <div><small>ใช้ ${num(t.spent)} จาก ${whole(t.allowance)}</small><span class="bar" aria-hidden="true"><i class="${over ? 'o' : ''}" style="transform:scaleX(${ratio.toFixed(3)})"></i></span></div></div>`;
}

type Layer = { name: string; value: number; colors: [string, string, string] };
const WHITE: Layer['colors'] = ['#e9e7df', '#b0aea5', '#7f7e77'];
const ACCENT: Layer['colors'] = ['var(--a)', 'color-mix(in srgb,var(--a) 74%,#000)', 'color-mix(in srgb,var(--a) 52%,#000)'];
/** Where the spendable money goes, bottom layer first. Tax only when a reserve is set. */
function layers(): Layer[] {
  const s = svc.getSafeToSpend();
  const out: Layer[] = [
    { name: 'บิลที่รอจ่าย', value: s.reserved.bills, colors: ['#ff9a6b', '#c56a40', '#8f4a2b'] },
    { name: 'ออมรอบนี้', value: s.reserved.goals, colors: WHITE },
    { name: 'ใช้ได้', value: s.safeToSpend, colors: ACCENT },
  ];
  if (s.reserved.tax) out.unshift({ name: 'กันภาษี', value: s.reserved.tax, colors: ['#a3a39a', '#6c6d67', '#4d4e4a'] });
  return out;
}
/** Without regular income nothing is set aside: just spending money on top of savings. */
function runwayLayers(): Layer[] {
  const r = svc.getRunway();
  return [
    { name: 'เงินออม', value: r.withSavings - r.spendable, colors: WHITE },
    { name: 'เงินใช้จ่าย', value: r.spendable, colors: ACCENT },
  ].filter(l => l.value > 0) as Layer[];
}
function miniStack(ls: Layer[]) {
  const W = 112, total = ls.reduce((a, l) => a + l.value, 0) || 1;
  const pt = (x: number, y: number, z: number) => `${((x - y) * .866).toFixed(1)},${((x + y) * .5 - z).toFixed(1)}`;
  const face = (fill: string, ...ps: [number, number, number][]) => `<polygon fill="${fill}" points="${ps.map(p => pt(...p)).join(' ')}"/>`;
  let z = 0;
  return `<svg class="h-mini" viewBox="-102 -140 204 260" aria-hidden="true">${ls.map(({ value, colors: [top, left, right] }) => {
    const a = z, b = z + (value ? Math.max(9, value / total * 120) : 2);
    z = b;
    return face(left, [0, W, a], [W, W, a], [W, W, b], [0, W, b]) + face(right, [W, 0, a], [W, W, a], [W, W, b], [W, 0, b]) + face(top, [0, 0, b], [W, 0, b], [W, W, b], [0, W, b]);
  }).join('')}</svg>`;
}
function asideCard() {
  const avg = svc.getSettings().incomeMode === 'none';
  const s = svc.getSafeToSpend(), short = s.shortfall > 0;
  const v = avg ? svc.getRunway().spendable : s.reserved.total;
  const stack = avg ? runwayLayers() : short ? layers().filter(l => l.value) : layers();
  return `<button class="pan cut" data-h="aside" aria-haspopup="dialog">${miniStack(stack)}<span class="eb" aria-hidden="true">02 / VAULT</span>
    <small>${avg ? 'เงินใช้จ่าย' : short ? 'ต้องกันไว้' : 'กันไว้แล้ว'}<b>${num(v)}</b><span class="sr"> บาท ดูรายละเอียด</span></small></button>`;
}
function openAside() {
  const kv = (k: string, v: string) => `<div class="h-kv"><span>${k}</span><b>${v}</b></div>`;
  if (svc.getSettings().incomeMode === 'none') {
    const r = svc.getRunway();
    U.openSheet({ title: 'เงินที่มีกับการใช้', body: kv('เงินใช้จ่ายตอนนี้', num(r.spendable)) + kv('ใช้ทั่วไปเฉลี่ยต่อวัน', whole(r.flexiblePerDay)) + kv('บิลประจำต่อวัน', whole(r.billsPerDay))
      + (r.withSavings !== r.spendable ? kv(`ถ้ารวมเงินออม (${num(r.withSavings)})`, r.daysWithSavings === null ? '—' : `${r.daysWithSavings} วัน`) : '')
      + (r.incomeInWindow ? kv(`ได้รับเข้ามาใน ${r.daysObserved} วัน`, '+' + num(r.incomeInWindow)) : '') });
    return;
  }
  const s = svc.getSafeToSpend();
  U.openSheet({ title: s.shortfall ? 'เงินที่ต้องกันไว้' : 'เงินที่กันไว้', body: kv('เงินใช้จ่ายที่มี', num(s.available)) + layers().reverse().map(l => kv(l.name, num(l.value))).join('')
    + (s.shortfall ? kv('<span class="late">ขาดอยู่</span>', `<span class="late">${num(s.shortfall)}</span>`) : '') });
}

// ---------------- bills ----------------
function billList(today: string) {
  const active = svc.getBills().some(b => b.active);
  const due = svc.getUpcomingBills().filter(b => !b.paid);
  const any = svc.getUpcomingBills().length > 0;
  return `<section><div class="hd"><h2>บิลที่ต้องจ่าย</h2><a href="#plan-bills">${active ? 'จัดการ' : 'เพิ่มบิล'}</a></div>${
    !active ? '<p class="mute">ยังไม่มีบิลประจำ เพิ่มค่าห้องหรือค่าเน็ตเพื่อให้ยอดใช้ได้แม่นขึ้น</p>'
    : due.length ? due.map(b => billLine(b, today)).join('')
    : any ? '<p class="good">จ่ายครบทุกบิลแล้ว</p>' : '<p class="mute">ไม่มีบิลในรอบนี้</p>'}</section>`;
}
function billLine(b: UpcomingBill, today: string) {
  const n = daysBetween(today, b.due);
  return `<div class="li"><strong class="day ${n < 0 ? 'late' : ''}" aria-hidden="true">${parseDate(b.due).d}</strong>
    <span class="tx"><b>${esc(b.name)}</b><small class="${n < 3 ? 'late' : ''}">${n < 0 ? `เลยกำหนด ${-n} วัน` : U.relDays(n)}<span class="sr"> ครบกำหนด ${U.dShort(b.due)}</span></small></span>
    <strong>${num(b.amount)}</strong><button class="bt" data-pay="${b.billId}" aria-label="บันทึกว่าจ่าย ${esc(b.name)} แล้ว">จ่ายแล้ว</button></div>`;
}

/** One row for categories that are over, or will be at this pace. Nothing when all is well. */
function budgetWarning() {
  const over = svc.getBudgets().lines
    .map(l => ({ name: l.name, over: l.over, by: l.over ? -l.remaining : -(l.projectedRemaining ?? 0) }))
    .filter(l => l.by > 0)
    .sort((a, b) => Number(b.over) - Number(a.over) || b.by - a.by);
  if (!over.length) return '';
  const text = (l: typeof over[number]) => l.over ? `${l.name} เกินแล้ว ${num(l.by)}` : `${l.name} คาดว่าจะเกิน ${num(Math.ceil(l.by / 100) * 100)}`;
  const now = over.filter(l => l.over).length, soon = over.length - now;
  const title = now ? `เกินงบ ${now} หมวด${soon ? ` อาจเกินอีก ${soon}` : ''}` : `งบอาจไม่พอ ${soon} หมวด`;
  const rest = over.length - 2;
  return `<a class="li h-bud" href="#plan-budget">${ic('alert').replace('<svg', '<svg class="i"')}
    <span class="tx"><b>${title}</b><small>${over.slice(0, 2).map(l => esc(text(l))).join('<br>')}${rest > 0 ? `<br>และอีก ${rest} หมวด` : ''}</small></span>${ic('chevron').replace('<svg', '<svg class="i"')}</a>`;
}

// ---------------- events ----------------
export function afterHome() {
  drawDay();
  $<HTMLInputElement>('#h-day')?.addEventListener('input', e => {
    const d = svc.getDays()[Number((e.target as HTMLInputElement).value)]!;
    picked = d.state === 'today' ? null : d.date;
    drawDay();
  });
}
export function homeAction(action: string) {
  const days = svc.getDays(), d = selected(days).date;
  if (action === 'aside') return openAside();
  if (action === 'missed') { picked = days.filter(x => x.state === 'missed').at(-1)?.date ?? null; drawDay(); $('#h-day')?.focus({ preventScroll: true }); return; }
  if (action === 'quiet' && tryDo(() => svc.markQuietDay(d))) {
    env.render();
    U.toast(`${dayName(d)} ไม่ได้ใช้เงิน`, { undo: () => { svc.unmarkQuietDay(d); env.render(); } });
  }
  if (action === 'unquiet' && tryDo(() => svc.unmarkQuietDay(d))) env.render();
}
