// Accounts and categories: the lists behind every entry.
import type { Account, Category } from '../../src/types.js';
import { svc } from '../core.js';
import { amountOf, check, checked, field, formSheet, opt, val } from '../forms.js';
import { accIcon, catIcon, ICON_CHOICES } from '../icons.js';
import * as U from '../ui.js';
import { env } from '../core.js';
import { icon, num, subTop } from './parts.js';

const { $$, esc } = U;
const KIND = { bank: 'บัญชีธนาคาร', wallet: 'e-Wallet', cash: 'เงินสด' } as const;

// ---------------- accounts ----------------
export function viewAccounts(): string {
  const s = svc.getAccountSummary(), hidden = svc.getAccounts(true).filter(a => a.archived);
  const row = (a: ReturnType<typeof svc.getAccounts>[number]) => `<button class="li ${a.archived ? 'off' : ''}" data-act="acc" data-v="${a.id}">${icon(accIcon(a.kind))}<span class="tx"><b>${esc(a.name)}</b><small>${KIND[a.kind]}${a.spendable ? '' : ' · เงินออม ไม่นับใน "ใช้ได้"'}</small></span><strong class="${a.balance < 0 ? 'late' : ''}">${num(a.balance)}</strong>${icon('chevron')}</button>`;
  return `${subTop('ACCOUNTS', 'บัญชี')}
    <div class="kv2"><span>ใช้จ่ายได้</span><b>${num(s.spendable)}</b></div><div class="kv2"><span>เงินออม</span><b>${num(s.savings)}</b></div><div class="kv2 sum"><span>รวมทุกบัญชี</span><b>${num(s.total)}</b></div>
    <section class="s-list">${s.accounts.map(row).join('')}</section>
    <button class="bt y s-add" data-act="new-acc">${icon('plus')}เพิ่มบัญชี</button>
    <p class="fine">ยอดไม่ตรงกับแอปธนาคาร ให้แตะบัญชีแล้วใส่ "ยอดจริงตอนนี้" แนะนำให้เทียบยอดสัปดาห์ละครั้ง</p>
    ${hidden.length ? `<section><div class="hd"><h2>ซ่อนอยู่</h2></div><p class="fine">ยอดในบัญชีที่ซ่อนไม่นับในยอดรวม แตะเพื่อนำกลับมา</p>${hidden.map(row).join('')}</section>` : ''}`;
}
function accountForm(id?: string) {
  const a = id ? svc.getAccounts(true).find(x => x.id === id) : undefined;
  formSheet({
    title: a ? 'แก้ไขบัญชี' : 'เพิ่มบัญชี',
    body: field('ชื่อบัญชี', `<input name="name" value="${esc(a?.name ?? '')}" placeholder="เช่น SCB, ShopeePay" maxlength="30" autocomplete="off">`)
      + field('ประเภท', `<select name="kind">${Object.entries(KIND).map(([k, l]) => opt(k, l, (a?.kind ?? 'bank') === k)).join('')}</select>`)
      + field(a ? 'ยอดจริงตอนนี้ (บาท)' : 'ยอดเงินตอนนี้ (บาท)', `<input name="bal" inputmode="decimal" value="${a ? a.balance / 100 : ''}" placeholder="0" autocomplete="off">`, a ? 'ใส่ยอดตามแอปธนาคาร ระบบจะปรับยอดเริ่มต้นให้ตรง โดยไม่แตะรายการเดิม' : '')
      + check('spend', a?.spendable ?? true, 'เงินใช้จ่าย นับใน "ใช้ได้" (ไม่เลือก = เงินออม)')
      + (a ? check('arch', a.archived, 'ซ่อนบัญชีนี้ ยอดจะไม่นับในยอดรวม') : ''),
    onSave: f => {
      const name = val(f, 'name'), bal = val(f, 'bal'), kind = val(f, 'kind') as Account['kind'], spendable = checked(f, 'spend'), archived = checked(f, 'arch');
      if (!name) throw new Error('ใส่ชื่อบัญชี');
      if (!a) { svc.addAccount({ name, kind, spendable, openingBalance: amountOf(bal) }); return U.toast(`เพิ่มบัญชี ${name}`); }
      if (archived && !svc.getAccounts().some(x => x.id !== a.id)) throw new Error('ต้องมีบัญชีที่ไม่ได้ซ่อนอย่างน้อย 1 บัญชี');
      // left empty = keep the balance as it is
      svc.updateAccount(a.id, { name, kind, spendable, archived, openingBalance: a.openingBalance + (bal ? amountOf(bal) - a.balance : 0) });
      U.toast(`บันทึก ${name} แล้ว`);
    },
  });
}

// ---------------- categories ----------------
let tab: Category['kind'] = 'expense';
const SECTIONS = [['', 'ไม่นับภาษี'], ['40(1)', '40(1) เงินเดือน'], ['40(2)', '40(2) ค่าจ้าง ฟรีแลนซ์'], ['40(8)', '40(8) ธุรกิจ ขายของ']] as const;
const ICON_NAMES: Record<string, string> = { food: 'อาหาร', coffee: 'กาแฟ', transport: 'เดินทาง', home: 'บ้าน', shopping: 'ช้อปปิ้ง', subs: 'สมาชิกรายเดือน', fun: 'เกม', health: 'สุขภาพ', edu: 'การเรียน', phone: 'โทรศัพท์', pet: 'สัตว์เลี้ยง', gift: 'ของขวัญ', salary: 'เงินเดือน', freelance: 'งานเขียน', income: 'เงินเข้า', other: 'อื่น ๆ' };

export function viewCategories(): string {
  const cats = svc.getCategories(true).filter(c => c.kind === tab);
  const sub = (c: Category) => [c.monthlyPlan ? 'งบ ' + num(c.monthlyPlan) : '', c.taxSection ? 'นับภาษี ' + esc(c.taxSection) : '', c.archived ? 'ซ่อนอยู่' : ''].filter(Boolean).join(' · ');
  return `${subTop('CATEGORIES', 'หมวดหมู่')}
    <div class="sg" role="group" aria-label="ประเภทหมวด">${(['expense', 'income'] as const).map(k => `<button class="bt" data-act="cat-tab" data-v="${k}" aria-pressed="${tab === k}">${k === 'expense' ? 'รายจ่าย' : 'รายรับ'}</button>`).join('')}</div>
    <section class="s-list">${cats.sort((a, b) => Number(a.archived) - Number(b.archived)).map(c => `<button class="li ${c.archived ? 'off' : ''}" data-act="cat" data-v="${c.id}">${icon(catIcon(c))}<span class="tx"><b>${esc(c.name)}</b>${sub(c) ? `<small>${sub(c)}</small>` : ''}</span>${icon('chevron')}</button>`).join('')}</section>
    <button class="bt y s-add" data-act="new-cat">${icon('plus')}เพิ่มหมวด${tab === 'expense' ? 'รายจ่าย' : 'รายรับ'}</button>
    <p class="fine">${tab === 'income' ? 'ตั้ง "ประเภทเงินได้" ให้หมวดที่ต้องเสียภาษี เช่น เงินเดือน = 40(1), ฟรีแลนซ์หรือค่าจ้าง = 40(2), ขายของ = 40(8) เพื่อให้หน้าภาษีคำนวณได้' : 'หมวดที่ใช้แล้วลบไม่ได้ เพราะประวัติจะหาย แต่ซ่อนได้'}</p>`;
}
function categoryForm(id?: string) {
  const c = id ? svc.getCategories(true).find(x => x.id === id) : undefined, kind = c?.kind ?? tab;
  let pick = c ? catIcon(c) : kind === 'income' ? 'income' : 'other';
  const el = formSheet({
    title: c ? 'แก้ไขหมวด' : `หมวด${kind === 'expense' ? 'รายจ่าย' : 'รายรับ'}ใหม่`,
    body: field('ชื่อหมวด', `<input name="name" value="${esc(c?.name ?? '')}" maxlength="24" autocomplete="off">`)
      + `<div class="fd"><span>ไอคอน</span></div><div class="s-icons" role="group" aria-label="ไอคอน">${ICON_CHOICES.map(i => `<button type="button" data-ic="${i}" aria-pressed="${i === pick}" aria-label="${ICON_NAMES[i] ?? i}">${icon(i)}</button>`).join('')}</div>`
      + (kind === 'income' ? field('ประเภทเงินได้ (สำหรับภาษี)', `<select name="tax">${SECTIONS.map(([v, l]) => opt(v, l, (c?.taxSection ?? '') === v)).join('')}</select>`) : '')
      + (c ? check('arch', c.archived, 'ซ่อนหมวดนี้') : ''),
    onSave: f => {
      const name = val(f, 'name'), taxSection = (val(f, 'tax') || undefined) as Category['taxSection'];
      if (!name) throw new Error('ใส่ชื่อหมวด');
      if (c) svc.updateCategory(c.id, { name, icon: pick, taxSection, archived: checked(f, 'arch') });
      else svc.addCategory({ name, kind, icon: pick, taxSection });
      U.toast(c ? `บันทึก ${name} แล้ว` : `เพิ่มหมวด ${name}`);
    },
  });
  $$<HTMLButtonElement>('[data-ic]', el).forEach(b => b.addEventListener('click', () => { pick = b.dataset.ic!; $$('[data-ic]', el).forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
}

export const accountActions: Record<string, (v: string) => void> = {
  'new-acc': () => accountForm(), acc: accountForm,
  'new-cat': () => categoryForm(), cat: categoryForm,
  'cat-tab': v => { tab = v as Category['kind']; env.render(); },
};
