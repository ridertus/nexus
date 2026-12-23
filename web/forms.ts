// Forms and amount sheets that more than one page uses.
import { parseBaht } from '../src/money.js';
import { env } from './core.js';
import { bindKeypad, evalExpr, fmtExpr, keypadHtml } from './keypad.js';
import * as U from './ui.js';
import { figureEm } from './views/parts.js';

const { $, esc, baht } = U;

export const field = (label: string, control: string, hint = '') => `<label class="fd"><span>${label}</span>${control}${hint ? `<small>${hint}</small>` : ''}</label>`;
export const check = (name: string, on: boolean, label: string) => `<label class="ck"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
export const opt = (v: string, l: string, sel: boolean) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(l)}</option>`;
export const val = (f: HTMLFormElement, n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '').trim();
export const checked = (f: HTMLFormElement, n: string) => !!(f.elements.namedItem(n) as HTMLInputElement | null)?.checked;
/** Satang from a typed amount; empty = 0. */
export function amountOf(s: string): number {
  if (!s) return 0;
  try { return parseBaht(s); } catch { throw new Error('จำนวนเงินไม่ถูกต้อง'); }
}

/** `onSave` throws what is wrong; it is shown above the button and the sheet stays open. */
export function formSheet(o: { title: string; body: string; onSave: (f: HTMLFormElement) => void; remove?: () => void }): HTMLElement {
  const el = U.openSheet({
    title: o.title, body: `<form id="f" novalidate>${o.body}</form>`,
    foot: `<p class="p-why" role="alert"></p>${o.remove ? '<button class="bt o" data-del>ลบ</button>' : ''}<button class="bt y" type="submit" form="f" data-save>บันทึก</button>`,
  });
  const run = (fn: () => void) => {
    try { fn(); } catch (e) { U.buzz(40); $('.p-why', el)!.textContent = (e as Error).message; return; }
    U.closeSheet(); env.render();
  };
  const f = $<HTMLFormElement>('#f', el)!;
  f.addEventListener('submit', e => { e.preventDefault(); run(() => o.onSave(f)); });
  f.addEventListener('input', () => { $('.p-why', el)!.textContent = ''; });
  $('[data-del]', el)?.addEventListener('click', () => run(o.remove!));
  return el;
}

/** One amount, typed on the number pad. */
export function amountSheet(o: { title: string; initial?: number; sub: string; onSave: (v: number) => void }) {
  let expr = o.initial && o.initial > 0 ? String(o.initial / 100) : '';
  const el = U.openSheet({ title: o.title, body: `<p class="fine">${o.sub}</p><div class="a-amt" aria-live="polite"></div><p class="a-sum"></p>`, keypad: keypadHtml('บันทึก') });
  const draw = () => {
    const v = evalExpr(expr), shown = fmtExpr(expr) || '0';
    $('.a-amt', el)!.innerHTML = `<span class="${v ? '' : 'z'}" style="--n:${figureEm(shown).toFixed(2)}">${esc(shown)}</span>`;
    $('.a-sum', el)!.textContent = expr.includes('+') ? `รวม ${baht(v ?? 0)}` : '';
    $<HTMLButtonElement>('[data-k="ok"]', el)!.disabled = expr !== '' && v === null;
  };
  bindKeypad(el, () => expr, s => { expr = s; draw(); }, () => o.onSave(evalExpr(expr) ?? 0));
  draw();
}
