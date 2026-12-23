// Small UI toolkit: escaping, formatting, Thai dates, sheet, toast, haptics.
import { formatBaht } from '../src/money.js';
import { parseDate, todayBangkok } from '../src/dates.js';
import { ACCENTS } from './accents.js';
import { ICONS } from './icons.js';

export const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T | null;
export const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll(sel)] as T[];

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ESC[c]!);
export const ic = (name: string) => ICONS[name] ?? ICONS.other!;

/** ฿1,234 (decimals only when non-zero). Uses a real minus sign. A dash when damaged data gives no figure. */
export const baht = (s: number, o: { sign?: boolean; dec?: boolean } = {}) =>
  Number.isFinite(s) ? formatBaht(s, { decimals: o.dec, sign: o.sign }).replace('-', '−') : '–';
/** Split for big displays: { int: "41,676", dec: ".50" | "" } */
export function bahtParts(s: number) {
  if (!Number.isFinite(s)) return { neg: false, int: '–', dec: '' };
  const abs = Math.abs(s);
  const int = Math.floor(abs / 100).toLocaleString('en-US');
  const st = abs % 100;
  return { neg: s < 0, int, dec: st ? '.' + String(st).padStart(2, '0') : '' };
}
const DOW_LONG = ['วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ', 'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์'];
export const MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export const be = (y: number) => y + 543;
const dow = (d: string) => { const p = parseDate(d); return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay(); };

/** "20 พ.ย." */
export function dShort(d: string) { const p = parseDate(d); return `${p.d} ${MON[p.m - 1]}`; }
/** "20 พ.ย. 69" */
export function dMed(d: string) { const p = parseDate(d); return `${p.d} ${MON[p.m - 1]} ${String(be(p.y)).slice(2)}`; }
/** Day header: "วันนี้", "เมื่อวาน", or "วันพฤหัสบดี 20 พ.ย." */
export function dHeader(d: string, today = todayBangkok()) {
  if (d === today) return 'วันนี้';
  const t = parseDate(today);
  const y = new Date(Date.UTC(t.y, t.m - 1, t.d - 1)).toISOString().slice(0, 10);
  if (d === y) return 'เมื่อวาน';
  const p = parseDate(d);
  return `${DOW_LONG[dow(d)]} ${p.d} ${MON[p.m - 1]}${p.y !== t.y ? ' ' + be(p.y) : ''}`;
}
export function relDays(n: number) {
  if (n === 0) return 'วันนี้';
  if (n === 1) return 'พรุ่งนี้';
  if (n === -1) return 'เมื่อวาน';
  return n > 0 ? `อีก ${n} วัน` : `เลยมา ${-n} วัน`;
}

/** Redraw part of the page and put focus back on the same control (matched by id or data attributes). */
export function keepFocus(root: HTMLElement, draw: () => void) {
  const a = document.activeElement;
  let key: string | null = null;
  if (a && a !== root && root.contains(a)) {
    const data = [...a.attributes].filter(x => x.name.startsWith('data-'));
    key = a.id ? `#${CSS.escape(a.id)}` : data.length ? a.tagName.toLowerCase() + data.map(x => `[${x.name}="${CSS.escape(x.value)}"]`).join('') : null;
  }
  draw();
  if (key) root.querySelector<HTMLElement>(key)?.focus({ preventScroll: true });
}

// ---------------- prefs ----------------
export interface Prefs {
  theme: 'auto' | 'light' | 'dark';
  haptics: boolean;
  /** Accent colour, one of ACCENTS. */
  accent?: string;
  lastAccount?: string;
  lastBackup?: string;           // ISO date
  demo?: boolean;
  onboarded?: boolean;
  dismissInstall?: boolean;
  /** UI v3 theme migration done (a stored 'auto' from v2 was moved to 'dark' once). */
  themeV3?: boolean;
  /** Optional name for the Boot Log greeting (Decision 1). */
  name?: string;
  /** Last Bangkok date the Daily Boot Log was shown, 'YYYY-MM-DD'. */
  lastBoot?: string;
  /** The browser was asked to keep the data for good (after the first entry). */
  askedKeep?: boolean;
  /** Show the Daily Boot Log on the first open of the day (default on). */
  bootLog?: boolean;
}
const PREF_KEY = 'nexus.prefs';
/**
 * Dark is the default. v2 saved the whole prefs object, so 'auto' was stored even when
 * nobody chose it: move that to 'dark' once (Decision 4); an 'auto' picked after that stays.
 */
export function loadPrefs(): Prefs {
  let stored: Partial<Prefs> = {};
  try { stored = JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); } catch { /* ignore */ }
  const p: Prefs = { theme: 'dark', haptics: true, ...stored };
  if (!p.themeV3) {
    if (p.theme === 'auto') p.theme = 'dark';
    p.themeV3 = true;
    if (Object.keys(stored).length) savePrefs(p);
  }
  return p;
}
export function savePrefs(p: Prefs) { try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch { /* ignore */ } }

/** v4 is dark only; `theme` stays in prefs untouched for going back to v3. */
export function applyAccent(p: Prefs) {
  const a = ACCENTS.find(([c]) => c === p.accent)?.[0] ?? ACCENTS[0][0];
  document.documentElement.style.setProperty('--a', a);
}

let hapticsOn = true;
export const setHaptics = (on: boolean) => { hapticsOn = on; };
export const buzz = (ms = 10) => { if (hapticsOn) try { navigator.vibrate?.(ms); } catch { /* ignore */ } };

// ---------------- toast ----------------
let toastTimer = 0;
export function toast(msg: string, opts: { undo?: () => void; error?: boolean; action?: { label: string; run: () => void } } = {}) {
  let el = $('#toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.append(el); }
  el.classList.toggle('err', !!opts.error);
  const act = opts.undo ? { label: 'เลิกทำ', run: opts.undo, icon: ic('undo') } : opts.action ? { ...opts.action, icon: '' } : null;
  el.innerHTML = `<span class="t-msg"><b class="t-h" aria-hidden="true">${opts.error ? 'ERROR' : 'NEXUS'}</b>${esc(msg)}</span>${act ? `<button type="button">${act.icon}${esc(act.label)}</button>` : ''}`;
  if (act) el.querySelector('button')!.onclick = () => { el!.classList.remove('on'); act.run(); };
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove('on'), act ? 5000 : 2600);
}

export const hideToast = () => $('#toast')?.classList.remove('on');

// ---------------- sheet (bottom sheet on phone, dialog on desktop) ----------------
/** Runs `close` when the user goes back (Android) or presses Esc, instead of leaving the page. Returns a function that stops watching. */
export function onBack(close: () => void): () => void {
  const Watcher = (window as any).CloseWatcher;
  if (!Watcher) return () => {};
  const w = new Watcher();
  w.onclose = close;
  return () => { w.onclose = null; w.destroy(); };
}

let current: { el: HTMLElement; scrim: HTMLElement; onClose?: () => void; prevFocus: Element | null; unwatch: () => void } | null = null;

export interface SheetOpts { title?: string; head?: string; body: string; foot?: string; keypad?: string; cls?: string; onClose?: () => void; label?: string }
export function openSheet(o: SheetOpts): HTMLElement {
  closeSheet(true);
  if (o.keypad || o.foot) hideToast();   // it would cover the keys or the buttons
  const scrim = document.createElement('div');
  scrim.className = 'scrim';
  const el = document.createElement('div');
  el.className = 'sheet ' + (o.cls ?? '');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', o.label ?? o.title ?? 'NEXUS');
  el.innerHTML = `<div class="grab" aria-hidden="true"></div>
    <div class="sheet-h">${o.head ?? `<h3>${esc(o.title ?? '')}</h3>`}<button class="icon-btn" data-close aria-label="ปิด">${ic('close')}</button></div>
    <div class="sheet-b">${o.body}</div>
    ${o.foot ? `<div class="sheet-f">${o.foot}</div>` : ''}${o.keypad ?? ''}`;
  const prevFocus = document.activeElement;
  document.body.append(scrim, el);
  scrim.onclick = () => closeSheet();
  el.querySelector('[data-close]')!.addEventListener('click', () => closeSheet());
  current = { el, scrim, onClose: o.onClose, prevFocus, unwatch: onBack(() => closeSheet()) };
  document.body.style.overflow = 'hidden';
  // keyboard focus starts in the sheet and stays there
  el.tabIndex = -1;
  el.focus({ preventScroll: true });
  el.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const all = $$('button,a[href],input,select,textarea', el).filter(x => !(x as HTMLButtonElement).disabled && x.getClientRects().length);
    const first = all[0], last = all[all.length - 1], at = document.activeElement;
    if (e.shiftKey ? at === first || at === el : at === last) { e.preventDefault(); (e.shiftKey ? last : first)?.focus(); }
  });
  requestAnimationFrame(() => { scrim.classList.add('on'); el.classList.add('on'); });
  // swipe down to close (phone)
  let y0 = 0, dy = 0;
  const grabZone = el.querySelector('.sheet-h') as HTMLElement;
  grabZone.addEventListener('touchstart', e => { y0 = e.touches[0]!.clientY; dy = 0; el.style.transition = 'none'; }, { passive: true });
  grabZone.addEventListener('touchmove', e => { dy = Math.max(0, e.touches[0]!.clientY - y0); el.style.transform = `translateY(${dy}px)`; }, { passive: true });
  grabZone.addEventListener('touchend', () => { el.style.transition = ''; el.style.transform = ''; if (dy > 90) closeSheet(); });
  return el;
}
export function closeSheet(silent = false) {
  if (!current) return;
  const { el, scrim, onClose, prevFocus, unwatch } = current;
  current = null;
  unwatch();
  el.classList.remove('on'); scrim.classList.remove('on');
  document.body.style.overflow = '';
  setTimeout(() => { el.remove(); scrim.remove(); }, 220);
  if (!silent) { onClose?.(); (prevFocus as HTMLElement | null)?.focus?.(); }
}
export const sheetOpen = () => current !== null;
export const sheetEl = () => current?.el ?? null;

/** Confirm dialog for destructive or irreversible actions. */
export function confirmSheet(o: { title: string; body: string; ok: string; danger?: boolean; onOk: () => void }) {
  const el = openSheet({
    title: o.title, body: `<div class="s-ask">${o.body}</div>`,
    foot: `<button class="bt" data-no>ยกเลิก</button><button class="bt ${o.danger ? 'r' : 'y'}" data-ok>${esc(o.ok)}</button>`,
  });
  el.querySelector('[data-no]')!.addEventListener('click', () => closeSheet());
  el.querySelector('[data-ok]')!.addEventListener('click', () => { closeSheet(true); o.onOk(); });
}

export function download(name: string, text: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/**
 * Save a file and say what really happened. 'saved': the user chose a place and the whole file is there.
 * 'sent': handed to the browser as a download, which never reports back. 'cancelled': no file.
 */
export async function saveFile(name: string, text: string, type: string): Promise<'saved' | 'sent' | 'cancelled'> {
  const pick = (window as any).showSaveFilePicker;
  let file: any;
  if (pick) {
    try { file = await pick.call(window, { suggestedName: name, types: [{ accept: { [type]: ['.' + name.split('.').pop()] } }] }); }
    catch (e) { if ((e as Error).name === 'AbortError') return 'cancelled'; }   // any other reason: fall back to a download
  }
  if (!file) { download(name, text, type); return 'sent'; }
  const blob = new Blob([text], { type }), w = await file.createWritable();
  await w.write(blob);
  await w.close();
  if (await (await file.getFile()).text() !== await blob.text()) throw new Error('ไฟล์ที่ได้ไม่ครบ ลองเก็บที่อื่น');
  return 'saved';
}
