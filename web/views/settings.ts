// Settings that change the numbers, and the name used in the daily summary.
import { env, prefs, setPrefs, svc, tryDo } from '../core.js';
import { amountSheet, field, formSheet, opt, val } from '../forms.js';
import * as U from '../ui.js';
import { icon, num, subTop } from './parts.js';

const { $, esc } = U;

export function viewSettings(): string {
  const s = svc.getSettings(), mode = s.incomeMode ?? 'regular';
  return `${subTop('SETTINGS', 'ตั้งค่า')}
    <section><div class="hd"><h2>รายได้</h2></div>
      <div class="sg" role="group" aria-label="รายได้">${([['regular', 'มีรายได้ประจำ'], ['none', 'ไม่มีรายได้ประจำ']] as const).map(([k, l]) => `<button class="bt" data-act="income" data-v="${k}" aria-pressed="${mode === k}">${l}</button>`).join('')}</div>
      <p class="fine">${mode === 'none' ? 'หน้าหลักบอกว่าเงินที่มีพอใช้อีกกี่วัน คิดจากค่าใช้จ่ายจริง 30 วันล่าสุด มีงานแล้วค่อยสลับกลับ' : 'หน้าหลักบอกว่ารอบนี้ใช้ได้อีกเท่าไร ถ้าไม่มีรายได้ประจำ จะบอกว่าเงินที่มีพอใช้อีกกี่วันแทน'}</p></section>
    <section>${field('รอบเงินเดือนเริ่มวันที่', `<select id="set-cycle">${Array.from({ length: 28 }, (_, i) => opt(String(i + 1), `วันที่ ${i + 1}`, s.cycleStartDay === i + 1)).join('')}</select>`, 'งบ บิล และ "ใช้ได้" นับตามรอบนี้ เช่น เงินเดือนออกวันที่ 25 ให้เลือก 25')}</section>
    <section class="s-list"><button class="li" data-act="set-reserve">${icon('tax')}<span class="tx"><b>กันเงินไว้จ่ายภาษี</b><small>ต่อเดือน ดูยอดแนะนำได้ในหน้าภาษี</small></span><strong>${num(s.monthlyTaxReserve)}</strong>${icon('chevron')}</button>
      <button class="li" data-act="set-name">${icon('edit')}<span class="tx"><b>ชื่อที่ใช้ทักทาย</b><small>${prefs.name ? esc(prefs.name) : 'ยังไม่ได้ตั้ง'}</small></span>${icon('chevron')}</button></section>
    ${env.installEvt ? `<button class="bt s-add" data-act="install">${icon('phone')}ติดตั้งเป็นแอป</button>` : ''}`;
}
export function afterSettings() {
  $('#set-cycle')?.addEventListener('change', e => { if (tryDo(() => svc.updateSettings({ cycleStartDay: Number((e.target as HTMLSelectElement).value) }))) { env.render(); U.toast('บันทึกแล้ว'); } });
}

export const settingsActions: Record<string, (v: string) => void> = {
  income: v => { if (tryDo(() => svc.updateSettings({ incomeMode: v as 'regular' | 'none' }))) { env.render(); U.toast(v === 'none' ? 'หน้าหลักจะแสดงว่าเงินพอใช้อีกกี่วัน' : 'กลับเป็นโหมดรอบเงินเดือน'); } },
  'set-reserve': () => amountSheet({
    title: 'กันเงินไว้จ่ายภาษีต่อเดือน', initial: svc.getSettings().monthlyTaxReserve, sub: 'สำหรับรายได้ที่ไม่ได้ถูกหัก ณ ที่จ่ายพอ ใส่ 0 เพื่อไม่กัน',
    onSave: v => { if (tryDo(() => svc.updateSettings({ monthlyTaxReserve: v }))) { U.closeSheet(); env.render(); U.toast(v ? `กันเงินภาษีเดือนละ ${num(v)}` : 'ไม่กันเงินภาษีแล้ว'); } },
  }),
  'set-name': () => { formSheet({
    title: 'ชื่อที่ใช้ทักทาย', body: field('ชื่อเล่น (ไม่บังคับ)', `<input name="name" value="${esc(prefs.name ?? '')}" maxlength="24" autocomplete="nickname">`, 'ใช้ในสรุปตอนเปิดแอปครั้งแรกของวัน เก็บในเครื่องนี้เท่านั้น'),
    onSave: f => setPrefs({ name: val(f, 'name') || undefined }),
  }); },
  install: () => {
    if (!env.installEvt) return;
    env.installEvt.prompt();
    env.installEvt.userChoice.finally(() => { env.installEvt = null; setPrefs({ dismissInstall: true }); env.render(); });
  },
};
