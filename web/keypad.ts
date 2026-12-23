// The number pad and its "60+45.5" expressions. Used by the entry page and by every amount sheet.
import { parseBaht } from '../src/money.js';
import * as U from './ui.js';

const { ic, baht } = U;

export function keypadHtml(saveLabel: string) {
  const k = (v: string, label = v, name = label) => `<button type="button" data-k="${v}" aria-label="${name}">${label}</button>`;
  return `<div class="keypad" role="group" aria-label="แป้นตัวเลข">
    ${k('1')}${k('2')}${k('3')}${k('bs', ic('backspace'), 'ลบ')}
    ${k('4')}${k('5')}${k('6')}${k('+', '+', 'บวก')}
    ${k('7')}${k('8')}${k('9')}${k('00')}
    ${k('.', '.', 'จุด')}${k('0')}<button type="button" class="save" data-k="ok" disabled>${saveLabel}</button>
  </div>`;
}
/** Expression like "60+45.5" → satang, or null if empty/invalid. A dot or plus at the end is still being typed. */
export function evalExpr(expr: string): number | null {
  if (!expr) return null;
  const parts = expr.split('+').map(p => p.replace(/\.$/, '')).filter(Boolean);
  try { return parts.reduce((a, p) => a + parseBaht(p), 0); } catch { return null; }
}
function pressKey(expr: string, k: string): string {
  const parts = expr.split('+');
  const cur = parts[parts.length - 1]!;
  if (k === 'bs') return expr.slice(0, -1);
  if (k === '+') return !cur ? expr : expr + '+';
  if (k === '.') return cur.includes('.') ? expr : expr + (cur ? '.' : '0.');
  if (/\.\d{2}$/.test(cur)) return expr;                     // max 2 decimals
  if (/\.\d$/.test(cur) && k === '00') return expr + '0';
  if (cur.replace('.', '').length >= 9) return expr;          // sane max
  if (cur === '0') return expr.slice(0, -1) + (k === '00' ? '0' : k);
  if (!cur && k === '00') return expr + '0';
  return expr + k;
}
/** "1234.5+60" as typed, with thousands separators. */
export const fmtExpr = (expr: string) => expr.split('+').map(p => {
  const [i = '', d] = p.split('.');
  return p && Number(i || '0').toLocaleString('en-US') + (d !== undefined ? '.' + d : '');
}).join('+');

export function amountDisplay(expr: string) {
  const v = evalExpr(expr);
  const plus = expr.includes('+');
  const shown = !expr ? '0' : plus ? (() => { const p = U.bahtParts(v ?? 0); return p.int + p.dec; })() : fmtExpr(expr);
  return {
    html: `<span class="cur">฿</span><span class="v ${expr ? '' : 'ph'}">${shown}</span>`,
    expr: plus ? `${expr.replace(/\+/g, ' + ')} = ${baht(v ?? 0)}` : '',
    value: v,
  };
}
export function bindKeypad(root: HTMLElement, get: () => string, set: (s: string) => void, onOk: () => void) {
  root.querySelectorAll<HTMLButtonElement>('[data-k]').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.k!;
    U.buzz(5);
    if (k === 'ok') return onOk();
    set(pressKey(get(), k));
  }));
}
