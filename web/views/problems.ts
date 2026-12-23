// Values that are wrong: which record, what is wrong with it, and a button to the form that corrects it.
import type { Problem } from '../../src/check.js';
import { svc } from '../core.js';
import * as U from '../ui.js';
import { billForm } from './bills.js';
import { openEditTx } from './entry.js';
import { goalForm, oldGoal } from './goals.js';
import { num } from './parts.js';
import { openPlan } from './plan.js';
import { settingsActions } from './settings.js';
import { allowanceForm } from './tax.js';

const { $$, esc } = U;

const KIND: Record<Problem['kind'], string> = { account: 'บัญชี', category: 'หมวด', transaction: 'รายการ', bill: 'บิล', goal: 'เป้า', allowance: 'ค่าลดหย่อน', settings: 'ตั้งค่า', data: 'ไฟล์ข้อมูล' };
const FIELD: Record<string, string> = {
  target: 'ยอดเป้าหมาย', monthlyContribution: 'ยอดออมต่อเดือน', targetDate: 'กำหนดวันที่', earmarked: 'เงินที่กันไว้', closed: 'ข้อมูลการจบเป้า', monthlyPlan: 'งบต่อรอบ', monthlyTaxReserve: 'ยอดกันภาษีต่อเดือน',
  amount: 'ยอดเงิน', openingBalance: 'ยอดเริ่มต้น', withheld: 'ภาษีหัก ณ ที่จ่าย', date: 'วันที่', startDate: 'วันที่เริ่ม', dueDay: 'วันครบกำหนด', dueMonth: 'เดือนครบกำหนด', cadence: 'รอบบิล', name: 'ชื่อ', label: 'ชื่อ', note: 'โน้ต',
  accountId: 'บัญชี', toAccountId: 'บัญชีปลายทาง', categoryId: 'หมวด', type: 'ประเภท', kind: 'ประเภท', id: 'รหัส', cycleStartDay: 'วันเริ่มรอบ', section408DeductionRate: 'อัตราหัก 40(8)', taxAllowances: 'ค่าลดหย่อน', quietDays: 'วันที่ไม่ได้ใช้เงิน',
  accounts: 'บัญชี', categories: 'หมวด', transactions: 'รายการ', bills: 'บิล', goals: 'เป้า', settings: 'ตั้งค่า', record: 'ข้อมูล',
};
const LINK: Record<string, string> = { billId: 'ผูกกับบิลที่ไม่มีแล้ว', goalId: 'ผูกกับเป้าที่ไม่มีแล้ว', goalPurchaseId: 'ผูกกับเป้าที่ไม่มีแล้ว' };

const title = (p: Problem) => [KIND[p.kind], p.name || (p.kind === 'settings' || p.kind === 'data' ? '' : p.id.startsWith('#') ? `ลำดับที่ ${p.id.slice(1)}` : 'ไม่มีชื่อ'), p.date ? U.dMed(p.date) : ''].filter(Boolean).join(' ');
function what(p: Problem): string {
  if (LINK[p.field]) return `${LINK[p.field]} เปิดแล้วกดบันทึกเพื่อตัดออก`;
  const f = FIELD[p.field] ?? 'ข้อมูล', v = p.value;
  if (typeof v === 'number' && Number.isSafeInteger(v) && v <= 0 && p.rule.includes('must be >')) return v ? `${f}ติดลบ ${num(v)}` : `${f}เป็น 0`;
  return p.rule === 'is not there' ? `ไม่พบ${f}ที่อ้างถึง` : `${f}อ่านไม่ได้`;
}

/** The form that can correct it, or nothing when no page of the app can. */
function formFor(p: Pick<Problem, 'kind' | 'id' | 'field'>): (() => void) | undefined {
  const { kind, id, field } = p;
  if (kind === 'bill' && field !== 'startDate' && field !== 'id') { const b = svc.getBills().find(x => x.id === id); return b && (() => billForm(b)); }
  if (kind === 'goal' && (field === 'target' || field === 'monthlyContribution')) {
    const g = svc.snapshot().goals.find(x => x.id === id);
    return g && (g.archived ? () => oldGoal(id) : () => goalForm(id));       // a finished or hidden goal has to be opened first
  }
  if (kind === 'category' && field === 'monthlyPlan') return svc.getCategories(true).find(c => c.id === id)?.kind === 'expense' ? () => openPlan(id) : undefined;
  if (kind === 'allowance' && field === 'amount') return () => allowanceForm(Number(id));
  if (kind === 'settings' && field === 'monthlyTaxReserve') return () => settingsActions['set-reserve']!('');
  if (kind === 'transaction' && LINK[field]) return () => openEditTx(id);
  return undefined;
}

const SHOWN = 5;
/** `fixing`: these are the problems of the data in use, so they get buttons. A file that is not restored yet has none. */
export function problemList(ps: Problem[], fixing: boolean): string {
  const row = (p: Problem) => `<div class="s-prob" role="listitem"><span><b>${esc(title(p))}</b><small>${esc(what(p))}</small></span>${fixing && formFor(p) ? `<button class="bt" data-act="fix" data-v="${esc([p.kind, p.id, p.field].join(':'))}" aria-label="แก้ ${esc(title(p))}">แก้</button>` : ''}</div>`;
  const list = (xs: Problem[]) => `<div role="list">${xs.map(row).join('')}</div>`;
  return list(ps.slice(0, SHOWN)) + (ps.length > SHOWN ? `<details class="s-rest"><summary>อีก ${ps.length - SHOWN} จุด</summary>${list(ps.slice(SHOWN))}</details>` : '');
}
export const canFix = (p: Problem) => !!formFor(p);

export const problemActions: Record<string, (v: string) => void> = {
  fix: v => { const [kind, id, field] = v.split(':') as [Problem['kind'], string, string]; formFor({ kind, id, field })?.(); },
};
/** Inside a sheet the page's own click handler does not listen. */
export const bindFixes = (el: HTMLElement) => $$('[data-act=fix]', el).forEach(b => b.addEventListener('click', () => problemActions.fix!(b.dataset.v!)));
