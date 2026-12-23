// Small pieces that more than one page draws.
import type { Category, Transaction } from '../../src/types.js';
import { catIcon } from '../icons.js';
import { maps, svc } from '../core.js';
import { received } from '../../src/engines/ledger.js';
import * as U from '../ui.js';

/** Plain figure with a real minus sign; decimals only when there are any. */
export const num = (s: number) => U.baht(s).replace('฿', '');
/** Whole baht, rounded down: never promise more than there is. */
export const whole = (s: number) => Number.isFinite(s) ? Math.floor(s / 100).toLocaleString('en-US').replace('-', '−') : '–';
/** Whole baht, rounded up: for amounts that are over or missing. */
export const wholeUp = (s: number) => Number.isFinite(s) ? Math.ceil(s / 100).toLocaleString('en-US') : '–';

/** Top of a page under the system page. */
export const subTop = (en: string, th: string) => `<div class="s-top"><a href="#more" aria-label="กลับไปหน้าระบบ">${icon('back')}</a><div><div class="eb" aria-hidden="true">// SYSTEM / ${en}</div><h1 tabindex="-1">${th}</h1></div></div>`;

export const icon = (name: string) => U.ic(name).replace('<svg', '<svg class="i"');

/** Width of a figure in em, for sizing it to its box. */
export const figureEm = (text: string) => [...text].reduce((n, c) => n + (/[,.]/.test(c) ? .3 : .62), 0);
/** Fixed-width figure. Screen readers get the text once, not digit by digit. */
export function figure(text: string, sr: string, cls = '') {
  return `<span class="nu ${cls}" style="--n:${figureEm(text).toFixed(2)}" aria-hidden="true">${[...text].map(c => `<i${/[,.]/.test(c) ? ' class="p"' : ''}>${U.esc(c)}</i>`).join('')}</span><span class="sr">${U.esc(sr)}</span>`;
}

/** "วันนี้ 23 ธ.ค.", "เมื่อวาน 22 ธ.ค.", "วันจันทร์ 21 ธ.ค." */
export const dayName = (d: string) => {
  const h = U.dHeader(d, svc.today());
  return h === 'วันนี้' || h === 'เมื่อวาน' ? `${h} ${U.dShort(d)}` : h;
};

/** Amount of an entry in a list. Income shows what reached the account, with the full amount under it if tax was withheld. */
export const txAmount = (t: Transaction, cls: string) => t.type === 'income'
  ? `<strong class="${cls}">+${num(received(t))}${t.withheld ? `<small>ก่อนหัก ${num(t.amount)}</small>` : ''}</strong>` : `<strong>${num(t.amount)}</strong>`;

/** Name, detail and icon of an entry. Not escaped. */
export function txText(t: Transaction, m: ReturnType<typeof maps>) {
  const c = t.categoryId ? m.cats.get(t.categoryId) : undefined;
  const from = m.accs.get(t.accountId)?.name ?? '';
  const goal = t.goalId ? svc.snapshot().goals.find(g => g.id === t.goalId)?.name : undefined;
  return {
    icon: t.type === 'transfer' ? 'transfer' : c ? catIcon(c) : 'other',
    name: t.type === 'transfer' ? (goal ? `ออม ${goal}` : t.note || 'โอนระหว่างบัญชี') : t.note || c?.name || 'ไม่มีชื่อ',
    sub: (t.type === 'transfer' ? `${from} → ${m.accs.get(t.toAccountId ?? '')?.name ?? ''}` : `${c?.name ?? ''} · ${from}`)
      + (t.goalPurchaseId ? ' · จากเงินออม' : '') + (t.source === 'ai' ? ' · AI' : ''),
  };
}

const COLORS: Record<string, string> = {
  cat_home: '#e9e7df', cat_food: '#f2d02e', cat_shopping: '#ff9a6b', cat_fun: '#c3a6e8', cat_health: '#8fd19e',
  cat_transport: '#86c5e6', cat_subs: '#b3b2a8', cat_other_out: '#a08d6a',
};
export const INCOME_COLOR = '#8fd19e', PLAIN_COLOR = '#8b8b84';
/** Built-in categories have their own colour; the user's own get one of the same set from their id. */
export function catColor(c: Pick<Category, 'id' | 'kind'>) {
  if (c.kind === 'income') return INCOME_COLOR;
  const set = Object.values(COLORS);
  return COLORS[c.id] ?? set[[...c.id].reduce((h, x) => (h * 31 + x.charCodeAt(0)) >>> 0, 7) % set.length]!;
}
