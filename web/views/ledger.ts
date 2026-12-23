// Ledger: where the money of a cycle went, by category and by day. Tap an entry to edit it.
import type { Transaction } from '../../src/types.js';
import { dayScale, type DaySummary } from '../../src/engines/days.js';
import { groupCategories, received, summarize, type CategoryGroup } from '../../src/engines/ledger.js';
import { parseDate } from '../../src/dates.js';
import { catIcon } from '../icons.js';
import { cycleAt, cycleLabel, maps, prevDay, svc } from '../core.js';
import * as U from '../ui.js';
import { catColor, dayName, figure, figureEm, icon, INCOME_COLOR, num, PLAIN_COLOR, txAmount, txText } from './parts.js';

const { $, esc } = U;
type Maps = ReturnType<typeof maps>;

/** `pick`: 'all', 'in' (income) or the category ids of a tile. `flipped`: days opened or closed by hand. */
const st = { offset: 0, pick: 'all', q: '', sort: 'day' as 'day' | 'top', voided: false, flipped: new Set<string>() };
const keyOf = (g: CategoryGroup) => g.categoryIds.join(' ');

export function viewLedger(): string {
  return `<div class="l-top"><div class="eb" aria-hidden="true">// LEDGER</div>
    <div id="l-head"></div><div id="l-map"></div><div id="l-sort" class="l-two" role="group" aria-label="เรียงรายการ"></div>
    <input id="q" class="l-find" type="search" placeholder="ค้นหาโน้ต หมวด บัญชี เป้าหมาย" aria-label="ค้นหารายการ" autocomplete="off" enterkeyhint="search" value="${esc(st.q)}">
    <div id="l-list"></div>${cashFlow()}</div>`;
}
export function afterLedger() {
  $<HTMLInputElement>('#q')?.addEventListener('input', e => { st.q = (e.target as HTMLInputElement).value.trim(); draw(); });
  draw();
}
let width = 0;
window.addEventListener('resize', () => { if ($('#l-map') && innerWidth !== width) draw(); });

export function ledgerAction(d: DOMStringMap) {
  const v = d.v ?? '';
  if (d.l === 'cycle') { st.offset = Math.min(0, st.offset + Number(v)); st.pick = 'all'; st.flipped.clear(); }
  if (d.l === 'pick') st.pick = st.pick === v ? 'all' : v;
  if (d.l === 'sort') st.sort = v as typeof st.sort;
  if (d.l === 'voided') st.voided = !st.voided;
  if (d.l === 'day' && !st.flipped.delete(v)) st.flipped.add(v);
  draw();
}

function draw() {
  const top = $('.l-top');
  if (!top) return;
  width = innerWidth;
  const cycle = cycleAt(st.offset), range = { from: cycle.from, to: cycle.to }, m = maps();
  const whole = summarize(svc.getTransactions(range));
  const groups = groupCategories(whole.byCategory);
  const picked = groups.find(g => keyOf(g) === st.pick);
  if (!picked && st.pick !== 'in') st.pick = 'all';        // the last entry of the category is gone
  const list = svc.getTransactions({ ...range, text: st.q || undefined, includeVoided: st.voided }).filter(t =>
    st.pick === 'all' ? true : st.pick === 'in' ? t.type === 'income' : t.type === 'expense' && !t.goalPurchaseId && picked!.categoryIds.includes(t.categoryId!));
  U.keepFocus(top, () => {
    head(whole, list, picked, m);
    map(groups, m);
    $('#l-sort')!.innerHTML = ([['day', 'เรียงตามวัน'], ['top', 'จ่ายแพงสุด']] as const).map(([k, t]) => `<button class="bt" data-l="sort" data-v="${k}" aria-pressed="${st.sort === k}">${t}</button>`).join('');
    const days = svc.getDays(undefined, cycle);
    $('#l-list')!.innerHTML = (st.sort === 'top' ? byAmount(list, m) : byDay(list, days, m))
      + `<button class="bt l-void" data-l="voided" aria-pressed="${st.voided}">${st.voided ? 'ซ่อน' : 'แสดง'}รายการที่ยกเลิก</button>`;
  });
}

// ---------------- totals ----------------
const groupName = (g: CategoryGroup, m: Maps) => g.categoryIds.length > 1 ? `อื่น ๆ +${g.categoryIds.length}` : m.cats.get(g.categoryIds[0]!)?.name ?? 'ไม่มีหมวด';

function head(whole: ReturnType<typeof summarize>, list: Transaction[], picked: CategoryGroup | undefined, m: Maps) {
  const s = summarize(list), when = st.offset ? 'ในรอบที่เลือก' : 'ในรอบนี้';
  const title = st.pick === 'in' ? `รับเข้ามา${when}` : picked ? `จ่ายหมวด ${groupName(picked, m)} ${when}` : `จ่ายไป${when}`;
  const big = num(st.pick === 'in' ? s.income : s.expense);
  const purchases = whole.expense - whole.spent;
  const note = st.q || st.pick !== 'all' ? `${list.length} รายการ${st.q ? 'ที่พบ' : ''}${st.pick === 'all' ? '' : ' แตะซ้ำเพื่อดูทั้งหมด'}`
    : !whole.byCategory.length ? 'ยังไม่มีรายจ่ายในรอบนี้'
    : purchases ? `รวมซื้อจากเงินออม ${num(purchases)} ซึ่งไม่อยู่ในผัง` : 'แตะหมวดในผังเพื่อดูเฉพาะหมวดนั้น';
  const cell = (name: string, v: number, cls: string, sign = '') => `<small>${name}</small>${figure(sign + num(v), `${sign}${num(v)} บาท`, cls)}`;
  $('#l-head')!.innerHTML = `<div class="l-cyc"><div class="sp"><h1 tabindex="-1">${esc(title)}</h1><span>${esc(cycleLabel(cycleAt(st.offset)))}</span></div>
      <button data-l="cycle" data-v="-1" aria-label="รอบก่อนหน้า">${icon('back')}</button><button data-l="cycle" data-v="1" aria-label="รอบถัดไป" ${st.offset ? '' : 'disabled'}>${icon('chevron')}</button></div>
    <div class="l-big">${figure(big, `${big} บาท`)}</div><p class="l-note" role="status">${note}</p>
    <div class="l-sum"><button data-l="pick" data-v="in" aria-pressed="${st.pick === 'in'}">${cell('รับ', whole.income, 'good', whole.income ? '+' : '')}</button>
      <div>${cell('จ่าย', whole.expense, '')}</div><div>${cell('สุทธิ', whole.net, whole.net < 0 ? 'late' : '')}</div></div>`;
}

// ---------------- category map ----------------
type Box = { x: number; y: number; w: number; h: number };
const MIN = 48;                                    // smallest side of a tile, so every one can be tapped
/** Tiles by area. Splits the box in two along its longer side, over and over, never thinner than MIN. */
function tiles<T extends { size: number }>(items: T[], b: Box): (T & Box)[] {
  if (items.length < 2) return items.map(i => ({ ...i, ...b }));
  const total = items.reduce((a, i) => a + i.size, 0);
  let k = 1, first = items[0]!.size;
  while (k < items.length - 1 && Math.abs(total / 2 - first - items[k]!.size) < Math.abs(total / 2 - first)) first += items[k++]!.size;
  const wide = b.w >= b.h, long = wide ? b.w : b.h, side = wide ? b.h : b.w;
  const need = (n: number) => Math.ceil(n / Math.max(1, Math.floor(side / MIN))) * MIN;
  const cut = Math.max(need(k), Math.min(long - need(items.length - k), long * first / total));
  const [p, q] = wide ? [{ ...b, w: cut }, { ...b, x: b.x + cut, w: b.w - cut }] : [{ ...b, h: cut }, { ...b, y: b.y + cut, h: b.h - cut }];
  return [...tiles(items.slice(0, k), p!), ...tiles(items.slice(k), q!)];
}
function map(groups: CategoryGroup[], m: Maps) {
  const el = $('#l-map')!;
  el.hidden = !groups.length;
  if (!groups.length) { el.innerHTML = ''; return; }
  // area has a 5% floor; the printed numbers are exact
  const boxes = tiles(groups.map(g => ({ g, size: Math.max(g.share, .05) })), { x: 0, y: 0, w: el.clientWidth, h: el.clientHeight });
  const ret = boxes.find(b => keyOf(b.g) === st.pick);
  el.innerHTML = boxes.map(({ g, x, y, w, h }) => {
    const c = m.cats.get(g.categoryIds[0]!), many = g.categoryIds.length > 1, name = groupName(g, m), v = num(g.amount), pct = g.share < .01 ? '&lt;1' : Math.round(g.share * 100);
    const big = w >= 92 && h >= 72, room = w - (big ? 18 : h < 62 ? 36 : 10), px = Math.min(big ? 26 : 16, Math.floor(room / figureEm(v)));
    const k = keyOf(g), cls = [big ? '' : 's', !big && h < 62 ? 'h' : '', st.pick !== 'all' && st.pick !== k ? 'dim' : ''].join(' ');
    return `<button class="${cls}" data-l="pick" data-v="${esc(k)}" aria-pressed="${st.pick === k}" aria-label="${esc(name)}${many ? ' หมวด' : ''} ${v} บาท ${pct}%" style="--k:${many || !c ? PLAIN_COLOR : catColor(c)};left:${x}px;top:${y}px;width:${w}px;height:${h}px">
      <span class="n">${many && big ? '' : icon(many || !c ? 'other' : catIcon(c))}${big ? `<span>${esc(name)}</span>` : ''}</span>
      <span>${px >= 13 ? `<strong style="font-size:${px}px">${v}</strong>` : ''}${big ? ` <small>${pct}%</small>` : ''}</span></button>`;
  }).join('') + (ret ? `<i class="ret l-ret" style="left:${ret.x - 3}px;top:${ret.y - 3}px;width:${ret.w + 6}px;height:${ret.h + 6}px"></i>` : '');
}

// ---------------- entries ----------------
const colorOf = (t: Transaction, m: Maps) => { const c = m.cats.get(t.categoryId ?? ''); return c ? catColor(c) : PLAIN_COLOR; };
const tile = (t: Transaction, m: Maps) => `<i class="l-tile" style="--k:${colorOf(t, m)}">${icon(txText(t, m).icon)}</i>`;
const none = () => `<p class="mute">${st.q || st.pick !== 'all' ? 'ไม่พบรายการ ลองเปลี่ยนคำค้นหรือหมวด' : 'ยังไม่มีรายการในรอบนี้'}</p>`;

function entry(t: Transaction, m: Maps) {
  const x = txText(t, m);
  return `<button class="l-en${t.voided ? ' void' : ''}" data-tx="${t.id}">${tile(t, m)}<span class="tx"><b>${esc(x.name)}</b><small>${esc(x.sub)}${t.voided ? ' · ยกเลิกแล้ว' : ''}</small></span>
    ${txAmount(t, 'good')}</button>`;
}

const TOP = 12, value = (t: Transaction) => t.type === 'income' ? received(t) : t.amount;
function byAmount(list: Transaction[], m: Maps) {
  const out = list.filter(t => !t.voided && t.type === (st.pick === 'in' ? 'income' : 'expense')).sort((a, b) => value(b) - value(a)).slice(0, TOP);
  if (!out.length) return none();
  return `<p class="l-key">${out.length} รายการที่ยอดสูงสุด</p>` + out.map(t => `<button class="l-rk" data-tx="${t.id}">${tile(t, m)}<span class="tx"><b>${esc(txText(t, m).name)}</b><small>${esc(dayName(t.date))}${t.withheld ? ` · ก่อนหัก ${num(t.amount)}` : ''}</small></span>
    <strong>${num(value(t))}</strong><span class="l-bar" aria-hidden="true"><i style="--k:${colorOf(t, m)};left:0;width:${(value(t) / Math.max(1, value(out[0]!)) * 100).toFixed(2)}%"></i></span></button>`).join('');
}

function byDay(list: Transaction[], days: DaySummary[], m: Maps) {
  const today = svc.today(), filtered = !!st.q || st.pick !== 'all';
  const scale = dayScale(days, st.offset ? 0 : svc.getToday().allowance);     // same scale as the home page
  const crosses = days[0]!.date.slice(0, 7) !== days[days.length - 1]!.date.slice(0, 7);
  let over = false, bars = false;
  const rows = [...days].reverse().map(d => {
    const txs = list.filter(t => t.date === d.date), day = parseDate(d.date).d;
    const [name] = U.dHeader(d.date, today).split(' '), when = `<em>${name}${crosses ? ' ' + U.dShort(d.date).split(' ')[1] : ''}</em>`;
    if (txs.every(t => t.voided) && !(filtered && txs.length)) {
      if (filtered || (!txs.length && d.state !== 'missed' && d.state !== 'quiet')) return '';
      const missed = d.state === 'missed';
      return `<section class="l-day"><div class="l-dh"><b>${day}</b><span class="tx"><span class="w">${when} · ${missed ? 'ลืมจด' : txs.length && d.state !== 'quiet' ? 'ยกเลิกแล้ว' : 'ไม่ได้ใช้เงิน'}</span><span class="l-bar ${missed ? 'no' : ''}" aria-hidden="true"></span></span>
        ${missed ? `<button class="bt o" data-act="add" data-date="${d.date}" aria-label="จดเพิ่มวันที่ ${U.dShort(d.date)}">จดเพิ่ม</button>` : ''}</div>${txs.map(t => entry(t, m)).join('')}</section>`;
    }
    const s = summarize(txs), w = Math.min(1, s.spent / scale) * 100;
    const open = !!st.q || st.flipped.has(d.date) !== (d.date >= prevDay(today));
    if (s.spent > scale) over = true;
    if (s.spent) bars = true;
    let x = 0;
    const segs = s.byCategory.map(c => { const cw = c.amount / s.spent * w, cat = m.cats.get(c.categoryId), h = `<i style="--k:${cat ? catColor(cat) : PLAIN_COLOR};left:${x.toFixed(2)}%;width:${cw.toFixed(2)}%"></i>`; x += cw; return h; }).join('');
    const onlyIn = !s.spent && s.income > 0;
    const inner = `<b>${day}</b><span class="tx"><span class="w">${when} · ${txs.length} รายการ</span><span class="l-bar ${s.spent > scale ? 'cap' : ''}" aria-hidden="true">${onlyIn ? `<i style="--k:${INCOME_COLOR};left:0;width:100%"></i>` : segs}</span></span>
      <strong class="${onlyIn ? 'good' : ''}">${onlyIn ? '+' + num(s.income) : num(s.spent)}</strong>`;
    // a search opens every day, so there is nothing to toggle
    return `<section class="l-day">${st.q ? `<div class="l-dh">${inner}</div>` : `<button class="l-dh ${d.date === today ? 'now' : ''}" data-l="day" data-v="${d.date}" aria-expanded="${open}">${inner}${icon('chevron')}</button>`}${open ? txs.map(t => entry(t, m)).join('') : ''}</section>`;
  }).join('');
  if (!rows) return none();
  return (bars ? `<p class="l-key">แถบเต็ม = ${num(scale)} บาทต่อวัน${over ? ' · มีรอยตัด = เกินนี้' : ''}</p>` : '') + rows;
}

// ---------------- last six months ----------------
function cashFlow() {
  const rows = svc.getCashFlow(6), max = Math.max(1, ...rows.flatMap(r => [r.income, r.expense]));
  if (max === 1) return '';
  const bar = (v: number, color: string) => `<span class="l-bar" aria-hidden="true"><i style="--k:${color};left:0;width:${(v / max * 100).toFixed(2)}%"></i></span>`;
  return `<section><div class="hd"><h2>รับจ่าย 6 เดือน</h2></div><p class="l-key"><i style="--k:${INCOME_COLOR}"></i>รับ <i style="--k:#ff9a6b"></i>จ่าย ตัวเลขคือสุทธิ</p>${[...rows].reverse().map(r => {
    const [y, mo] = r.month.split('-').map(Number);
    return `<div class="l-mo"><b>${U.MON[mo! - 1]} ${String(U.be(y!)).slice(2)}</b><span class="tx">${bar(r.income, INCOME_COLOR)}${bar(r.expense, '#ff9a6b')}<span class="sr">รับ ${num(r.income)} จ่าย ${num(r.expense)} สุทธิ</span></span><strong class="${r.net < 0 ? 'late' : ''}">${num(r.net)}</strong></div>`;
  }).join('')}</section>`;
}
