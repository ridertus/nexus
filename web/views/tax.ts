// Tax: an estimate for planning, with every number it is made of.
import { rulesFor } from '../../src/engines/tax.js';
import { env, svc, tryDo } from '../core.js';
import { amountOf, field, formSheet, val } from '../forms.js';
import * as U from '../ui.js';
import { figure, icon, num, subTop } from './parts.js';

const { esc } = U;
const st = { basis: 'projected' as 'projected' | 'actual', year: Number(svc.today().slice(0, 4)) };

export function viewTax(): string {
  const { year } = st, now = Number(svc.today().slice(0, 4)), s = svc.getSettings(), rules = rulesFor(year);
  const t = svc.getTax(year), e = t[st.basis], back = e.remaining < 0, amount = num(Math.abs(e.remaining));
  const kv = (k: string, v: string, cls = '') => `<div class="kv2 ${cls}"><span>${k}</span><b>${v}</b></div>`;
  const pick = (act: string, label: string, xs: [string, string, boolean][]) => `<div class="sg" role="group" aria-label="${label}">${xs.map(([v, l, on]) => `<button class="bt" data-act="${act}" data-v="${v}" aria-pressed="${on}">${l}</button>`).join('')}</div>`;
  const hit = e.netIncome > 0 ? e.bands.length - 1 : -1;
  let from = 0;
  const bands = rules.brackets.map((b, i) => {
    const label = b.upTo === null ? `${num(from + 100)} ขึ้นไป` : `${num(from ? from + 100 : 0)} – ${num(b.upTo)}`;
    from = b.upTo ?? from;
    return `<tr class="${i === hit ? 'hit' : ''}"><td>${label}${i === hit ? '<small>ขั้นสูงสุดที่ถึง</small>' : ''}</td><td>${b.rate ? `${Math.round(b.rate * 100)}%` : 'ยกเว้น'}</td><td>${e.bands[i] ? num(e.bands[i]!.tax) : '—'}</td></tr>`;
  }).join('');
  return `${subTop('TAX', 'ภาษี')}
    ${pick('tax-year', 'ปีภาษี', [now - 1, now].map(y => [String(y), `ปีภาษี ${U.be(y)}`, y === year]))}
    ${pick('tax-basis', 'วิธีคิด', [['projected', 'ประมาณทั้งปี', st.basis === 'projected'], ['actual', 'ถึงวันนี้', st.basis === 'actual']])}
    ${t.income.length ? '' : '<div class="note o"><span>ยังไม่มีหมวดรายรับที่ตั้งประเภทเงินได้ ตั้งที่ หมวดหมู่ › รายรับ</span><a class="bt" href="#more-categories">ไปตั้ง</a></div>'}
    <section class="pan key cut s-tax"><span class="eb" aria-hidden="true">P.N.D. 90/91 · ${U.be(year)}</span><h2>${back ? 'อาจได้เงินคืนประมาณ' : 'ภาษีที่อาจต้องจ่ายเพิ่มตอนยื่น'}</h2>
      ${figure(amount, `${amount} บาท`, back ? 'back' : '')}
      <p>ภาษีทั้งปี <b>${num(e.tax)}</b> ถูกหัก ณ ที่จ่ายแล้ว <b>${num(e.withheld)}</b>${e.method === 'progressive' ? '' : ' ใช้วิธีภาษีขั้นต่ำ 0.5%'}</p>
      ${t.reserve && st.basis === 'projected' ? `<div class="s-res"><span>กันไว้เดือนละ <b>${num(t.reserve.perMonth)}</b> อีก ${t.reserve.months} เดือนจะพอ${s.monthlyTaxReserve ? ` ตอนนี้กันไว้ ${num(s.monthlyTaxReserve)}` : ''}</span>${s.monthlyTaxReserve === t.reserve.perMonth ? '' : `<button class="bt" data-act="tax-reserve" data-v="${t.reserve.perMonth}">ใช้ยอดนี้</button>`}</div>` : ''}</section>
    <section><div class="hd"><h2>ที่มาของตัวเลข</h2></div>
      ${kv('เงินได้พึงประเมิน', num(e.totalGross))}${kv('หักค่าใช้จ่าย', num(-(e.salaryExpense + e.bizExpense)))}${kv('ลดหย่อนรวม', num(-e.allowances))}${kv('เงินได้สุทธิ', num(e.netIncome), 'sum')}${kv('ภาษี', num(e.tax), 'sum')}</section>
    <section><div class="hd"><h2>รายได้ที่นับภาษี</h2></div>
      ${t.income.map(i => kv(`${esc(i.name)} · ${i.section}`, num(i.amount))).join('') || '<p class="mute">ยังไม่มี ตั้ง "ประเภทเงินได้" ให้หมวดรายรับก่อน</p>'}
      ${t.income.length ? '<p class="fine">ยอดเต็มก่อนหักภาษี ที่รับแล้วถึงวันนี้</p>' : ''}</section>
    <section><div class="hd"><h2>ค่าลดหย่อน</h2></div>
      ${kv('ส่วนตัว (ทุกคนได้)', num(rules.personalAllowance))}
      ${s.taxAllowances.map((a, i) => `<button class="kv2" data-act="allow" data-v="${i}"><span>${esc(a.label)}</span><b>${num(a.amount)}${icon('chevron')}</b></button>`).join('')}
      <button class="bt s-add" data-act="allow">${icon('plus')}เพิ่มค่าลดหย่อน</button>
      <p class="fine">เช่น ประกันสังคม (สูงสุด 9,000), ประกันชีวิต, กองทุน ตรวจเพดานแต่ละรายการกับกรมสรรพากร</p></section>
    <section><div class="hd"><h2>อัตราขั้นบันได</h2></div><table class="s-bands"><thead><tr><th>เงินได้สุทธิ</th><th>อัตรา</th><th>ภาษี</th></tr></thead><tbody>${bands}</tbody></table></section>
    <section><div class="hd"><h2>หักค่าใช้จ่าย 40(8)</h2></div>
      <button class="kv2" data-act="tax-rate"><span>อัตราหักแบบเหมา</span><b>${Math.round(s.section408DeductionRate * 100)}%${icon('chevron')}</b></button>
      <p class="fine">ขึ้นกับประเภทธุรกิจ (เหมา 60% ใช้ได้กับหลายประเภท) ตรวจก่อนยื่น</p></section>
    <section class="note s-warn"><span><b>ประมาณการเพื่อวางแผนเท่านั้น</b> ไม่ใช่การยื่นภาษี ยืนยันตัวเลขจริงที่ efiling.rd.go.th<br>ภ.ง.ด.90/91 ของปีภาษี ${U.be(year)} ยื่นภายใน 31 มี.ค. ${U.be(year + 1)} (ยื่นออนไลน์มักได้ขยายถึงต้นเมษายน ตรวจประกาศกรมสรรพากรของปีนั้น)<br>อัตราภาษีตรวจล่าสุด ${U.dMed(e.rules.verifiedAt)}<br>ประมาณทั้งปี = ยอดจริง + ค่าเฉลี่ยต่อเดือนตั้งแต่เดือนแรกที่บันทึก × เดือนที่เหลือ</span></section>`;
}

export function allowanceForm(i: number) {
  const list = svc.getSettings().taxAllowances, a = list[i];
  formSheet({
    title: a ? 'แก้ไขค่าลดหย่อน' : 'เพิ่มค่าลดหย่อน',
    body: field('รายการ', `<input name="label" value="${esc(a?.label ?? '')}" list="allow-list" placeholder="เช่น ประกันสังคม" maxlength="60" autocomplete="off"><datalist id="allow-list">${['ประกันสังคม', 'เบี้ยประกันชีวิต', 'เบี้ยประกันสุขภาพ', 'กองทุน RMF', 'กองทุน ThaiESG', 'ค่าลดหย่อนบิดามารดา'].map(x => `<option>${x}</option>`).join('')}</datalist>`)
      + field('จำนวน (บาท ต่อปี)', `<input name="amount" inputmode="decimal" value="${a ? a.amount / 100 : ''}" autocomplete="off">`),
    onSave: f => {
      const label = val(f, 'label'), amount = amountOf(val(f, 'amount'));
      if (!label) throw new Error('ใส่ชื่อรายการ');
      if (amount <= 0) throw new Error('ใส่จำนวนเงิน');
      svc.updateSettings({ taxAllowances: a ? list.map((x, j) => j === i ? { label, amount } : x) : [...list, { label, amount }] });
    },
    remove: a && (() => { svc.updateSettings({ taxAllowances: list.filter((_, j) => j !== i) }); }),
  });
}
function rateForm() {
  formSheet({
    title: 'หักค่าใช้จ่าย 40(8)', body: field('อัตรา (%)', `<input name="rate" inputmode="decimal" value="${Math.round(svc.getSettings().section408DeductionRate * 100)}" autocomplete="off">`, 'ขึ้นกับประเภทธุรกิจ เหมา 60% ใช้ได้กับหลายประเภท ตรวจก่อนยื่น'),
    onSave: f => {
      const v = Number(val(f, 'rate'));
      if (!val(f, 'rate') || !(v >= 0 && v <= 100)) throw new Error('ใส่ 0 ถึง 100');
      svc.updateSettings({ section408DeductionRate: v / 100 });
    },
  });
}

export const taxActions: Record<string, (v: string) => void> = {
  'tax-year': v => { st.year = Number(v); env.render(); },
  'tax-basis': v => { st.basis = v as typeof st.basis; env.render(); },
  'tax-reserve': v => { if (tryDo(() => svc.updateSettings({ monthlyTaxReserve: Number(v) }))) { env.render(); U.toast(`กันเงินภาษีเดือนละ ${num(Number(v))}`); } },
  allow: v => allowanceForm(v ? Number(v) : -1),
  'tax-rate': rateForm,
};
