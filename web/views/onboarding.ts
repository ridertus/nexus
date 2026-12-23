// First run: balances, the kind of income, and what to do next. Also the two ways to start over.
import { defaultData } from '../../src/seed.js';
import { parseBaht } from '../../src/money.js';
import { env, prefs, setPrefs, svc, tryDo } from '../core.js';
import { loadDemo } from '../demo.js';
import { field, opt } from '../forms.js';
import { accIcon } from '../icons.js';
import * as U from '../ui.js';
import { restore } from './backup.js';
import { billForm } from './bills.js';
import { icon } from './parts.js';

const { $, $$, esc } = U;
let draft = { bal: {} as Record<string, string>, cycle: 1, none: false };
let unwatch = () => {};

export const onboardingOpen = () => !!$('#onb');
const leave = () => { unwatch(); $('#onb')?.remove(); document.body.style.overflow = ''; };

const row = (ic: string, name: string, sub: string) => `<div class="li">${icon(ic)}<span class="tx"><b>${name}</b><small>${sub}</small></span></div>`;
const option = (attr: string, on: boolean, name: string, sub: string) => `<button class="op" ${attr} aria-pressed="${on}"><i aria-hidden="true"></i><span><b>${name}</b><small>${sub}</small></span></button>`;
const STEPS: (() => [body: string, foot: string])[] = [
  () => [`<div class="o-logo">NEXUS</div><h2 tabindex="-1">รู้ทุกวันว่าใช้ได้อีกเท่าไร โดยไม่ต้องเดา</h2>
      ${row('phone', 'ข้อมูลอยู่ในเครื่องนี้เท่านั้น', 'ไม่มีเซิร์ฟเวอร์ ไม่ต้องสมัคร')}${row('plus', 'จดได้ในไม่กี่วินาที', 'ตัวเลข หมวด แล้วบันทึก')}${row('check', 'ฟรี ใช้ได้ออฟไลน์', 'ติดตั้งลงหน้าจอหลักได้')}`,
    `<button class="bt y" data-o="1">เริ่มตั้งค่า (1 นาที)</button><button class="bt" data-o="demo">ลองดูด้วยข้อมูลตัวอย่างก่อน</button><label class="bt">กู้คืนจากไฟล์สำรอง<input type="file" id="onb-restore" accept=".json,application/json" class="sr"></label>`],
  () => [`<h2 tabindex="-1">ตอนนี้มีเงินอยู่เท่าไร</h2><p class="fine">เปิดแอปธนาคารหรือวอลเล็ตแล้วใส่ยอดตามจริง ไม่มีก็เว้นว่างได้ เปลี่ยนชื่อหรือเพิ่มบัญชีได้ทีหลัง</p>
      ${svc.getAccounts().map(a => field(`${icon(accIcon(a.kind))}${esc(a.name)}${a.spendable ? '' : ' (เงินออม)'}`, `<input data-bal="${a.id}" inputmode="decimal" placeholder="0" autocomplete="off" value="${esc(draft.bal[a.id] ?? '')}">`)).join('')}`,
    '<button class="bt y" data-o="2">ต่อไป</button><button class="bt" data-o="0">ย้อนกลับ</button>'],
  () => [`<h2 tabindex="-1">มีรายได้ประจำไหม</h2><p class="fine">ใช้กำหนดว่าหน้าหลักจะบอกอะไร เปลี่ยนได้ทีหลังในตั้งค่า</p>
      ${option('data-mode="regular"', !draft.none, 'มีรายได้ประจำ', 'บอกว่ารอบนี้ใช้ได้อีกเท่าไร นับตามวันเงินเข้า')}${option('data-mode="none"', draft.none, 'ยังไม่มีรายได้ประจำ', 'บอกว่าเงินที่มีพอใช้อีกกี่วัน คิดจากค่าใช้จ่ายจริง')}
      ${draft.none ? '' : `<div class="fd"><span>เงินเข้าวันที่</span></div><div class="wr">${[1, 15, 25, 28].map(d => `<button class="bt" data-cyc="${d}" aria-pressed="${draft.cycle === d}">วันที่ ${d}</button>`).join('')}</div>
      ${field('หรือเลือกวันอื่น', `<select id="onb-cyc">${Array.from({ length: 28 }, (_, i) => opt(String(i + 1), `วันที่ ${i + 1}`, draft.cycle === i + 1)).join('')}</select>`)}`}`,
    '<button class="bt y" data-o="3">ต่อไป</button><button class="bt" data-o="1">ย้อนกลับ</button>'],
  () => [`<h2 tabindex="-1">พร้อมแล้ว</h2>
      ${row('plus', 'จดทันทีหลังสแกนจ่าย', 'ปุ่ม + ตรงกลาง รายการที่จดบ่อยจะขึ้นให้แตะทีเดียว')}${row('calendar', 'ใส่บิลประจำ', 'ค่าห้อง ค่าเน็ต Subscription แล้วยอดใช้ได้จะแม่นขึ้นทันที')}${row('tag', 'ยังไม่ต้องตั้งงบ', 'จดสัก 2–4 สัปดาห์ แล้วตั้งงบจากตัวเลขจริง')}${row('backup', 'สำรองข้อมูลสัปดาห์ละครั้ง', 'ที่ ระบบ › สำรอง / กู้คืนข้อมูล')}`,
    '<button class="bt y" data-o="finish">เริ่มใช้ NEXUS</button><button class="bt" data-o="bills">เพิ่มบิลประจำเลย</button>'],
];

export function onboarding(step = 0, fresh = false) {
  if (fresh) draft = { bal: {}, cycle: 1, none: false };
  let el = $('#onb');
  if (!el) {
    el = document.createElement('div');
    el.id = 'onb'; el.className = 'onb';
    for (const [k, v] of [['role', 'dialog'], ['aria-modal', 'true'], ['aria-label', 'เริ่มต้นใช้งาน NEXUS']]) el.setAttribute(k!, v!);
    document.body.append(el);
    document.body.style.overflow = 'hidden';
  }
  const box = el, moved = box.dataset.step !== String(step);
  const [body, foot] = STEPS[step]!();
  U.keepFocus(box, () => {
    box.innerHTML = `<div class="o-in"><div class="eb" aria-hidden="true">// ${step ? `SETUP 0${step} / 03` : 'PERSONAL FINANCE OS'}</div>${body}</div><div class="o-ft">${foot}</div>`;
  });
  box.dataset.step = String(step);
  unwatch();
  unwatch = step === 1 || step === 2 ? U.onBack(() => { keep(); onboarding(step - 1); }) : () => {};
  if (moved) { U.hideToast(); box.scrollTop = 0; $('h2', box)!.focus({ preventScroll: true }); }

  const keep = () => { $$<HTMLInputElement>('[data-bal]', box).forEach(i => { draft.bal[i.dataset.bal!] = i.value.trim(); }); };
  const amounts = () => Object.entries(draft.bal).filter(([, v]) => v).map(([id, v]) => [id, parseBaht(v)] as const);
  const go: Record<string, () => void> = {
    demo: () => { loadDemo(svc); setPrefs({ demo: true, onboarded: true }); leave(); env.render(); U.toast('โหมดตัวอย่าง ลองกดได้ทุกอย่าง'); },
    finish: () => finish('#home'),
    bills: () => { finish('#plan-bills'); billForm(); },
  };
  const next = (to: number) => {
    keep();
    if (to === 2) try { amounts(); } catch { return U.toast('ยอดเงินไม่ถูกต้อง', { error: true }); }
    if (to === 3 && !tryDo(() => {
      for (const [id, v] of amounts()) svc.updateAccount(id, { openingBalance: v });
      svc.updateSettings({ cycleStartDay: draft.cycle, incomeMode: draft.none ? 'none' : 'regular' });
    })) return;
    onboarding(to);
  };
  $$('[data-o]', box).forEach(b => b.addEventListener('click', () => { const o = b.dataset.o!; go[o] ? go[o]!() : next(Number(o)); }));
  $$('[data-mode]', box).forEach(b => b.addEventListener('click', () => { draft.none = b.dataset.mode === 'none'; if (draft.none) draft.cycle = 1; onboarding(step); }));
  $$('[data-cyc]', box).forEach(b => b.addEventListener('click', () => { draft.cycle = Number(b.dataset.cyc); onboarding(step); }));
  $('#onb-cyc', box)?.addEventListener('change', e => { draft.cycle = Number((e.target as HTMLSelectElement).value); onboarding(step); });
  $<HTMLInputElement>('#onb-restore', box)?.addEventListener('change', e => { const i = e.target as HTMLInputElement, f = i.files?.[0]; i.value = ''; if (f) void restore(f, { onDone: leave }); });
}
function finish(to: string) {
  setPrefs({ onboarded: true, demo: false, lastBoot: svc.today() });
  leave();
  if (location.hash !== to) history.replaceState(null, '', to);
  env.render();
}

function startOver(title: string, ok: string, body: string, step: number) {
  U.confirmSheet({
    title, ok, body, danger: true,
    onOk: () => {
      if (!tryDo(() => svc.replaceAll(defaultData()))) return;
      setPrefs({ onboarded: false, demo: false, lastBackup: undefined });
      history.replaceState(null, '', '#home');
      env.render(); scrollTo(0, 0);
      onboarding(step, true);
    },
  });
}
export const onboardingActions: Record<string, () => void> = {
  reset: () => startOver('ล้างข้อมูลทั้งหมด?', 'ล้างข้อมูล', `รายการ บัญชี บิล และเป้าหมายทั้งหมดในเครื่องนี้จะถูกลบ ย้อนกลับไม่ได้<br><br>${prefs.lastBackup ? `สำรองล่าสุด ${U.dMed(prefs.lastBackup)}` : '<b class="late">ยังไม่เคยสำรองข้อมูล</b>'} ถ้ายังไม่ได้สำรอง ให้กดยกเลิกแล้วสำรองก่อน`, 0),
  'end-demo': () => startOver('เริ่มใช้จริง?', 'ล้างข้อมูลตัวอย่าง', 'ข้อมูลตัวอย่างทั้งหมดจะถูกล้าง แล้วเริ่มตั้งค่าบัญชีของคุณ', 1),
};
