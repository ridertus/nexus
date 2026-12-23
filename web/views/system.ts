// System: every account on a dial, a check of the real data, switches, colours, and the way to the other pages.
import { ACCENTS } from '../accents.js';
import { APP_VERSION, bkkTime, env, isKept, keepStorage, prefs, setPrefs, storage, svc } from '../core.js';
import { STORAGE_LIMIT, storedData } from '../browser-store.js';
import { checkData } from '../../src/check.js';
import { daysBetween } from '../../src/dates.js';
import * as U from '../ui.js';
import { BACKUP_DAYS, showMissed } from './home.js';
import { figureEm, icon, num, whole, wholeUp } from './parts.js';
import { canFix, problemList } from './problems.js';

const { $, $$, esc } = U;
type Acc = ReturnType<typeof svc.getAccountSummary>['accounts'][number];

let picked = '';
let kept: boolean | undefined;                       // undefined = the browser cannot tell
let checkedAt = '';

export function viewSystem(): string {
  const link = (page: string, ic: string, name: string, sub: string) => `<a class="li" href="#more-${page}">${icon(ic)}<span class="tx"><b>${name}</b><small>${sub}</small></span>${icon('chevron')}</a>`;
  const sw = (k: string, on: boolean, name: string) => `<button data-act="sw" data-v="${k}" aria-pressed="${on}"><span class="slot" aria-hidden="true"><i></i></span>${name}</button>`;
  const accent = ACCENTS.find(([c]) => c === prefs.accent)?.[0] ?? ACCENTS[0][0];
  return `<div class="s-page"><div class="eb" aria-hidden="true">// SYSTEM</div><h1 class="sr" tabindex="-1">ระบบ</h1>
    <div id="s-dial"></div>
    <section class="s-chk"><div class="rw"><h2>ตรวจระบบ</h2><span id="s-at" role="status"></span><button class="bt y" data-act="recheck">ตรวจอีกครั้ง</button></div>
      <ol></ol><div id="s-prob"></div><div class="s-tape ${prefs.lastBackup === svc.today() ? 'on' : ''}" aria-hidden="true"></div></section>
    <div class="s-sw">${sw('haptics', prefs.haptics, 'สั่นเมื่อแตะ')}${sw('bootLog', prefs.bootLog !== false, 'สรุปตอนเปิดแอปครั้งแรกของวัน')}</div>
    <div class="hd"><h2>สีของระบบ</h2></div>
    <div class="s-hue" role="group" aria-label="สีของระบบ">${ACCENTS.map(([c, name]) => `<button data-act="hue" data-v="${c}" style="--k:${c}" aria-pressed="${c === accent}" aria-label="${name}">${c === accent ? icon('check') : ''}</button>`).join('')}</div>
    <section class="s-links">
      ${link('accounts', 'bank', 'บัญชี', 'ยอดเงิน เพิ่ม แก้ไข ซ่อน')}
      ${link('categories', 'tag', 'หมวดหมู่', 'ชื่อ ไอคอน ประเภทเงินได้')}
      ${link('tax', 'tax', 'ภาษี', 'ประมาณการ ภ.ง.ด.90/91')}
      ${link('backup', 'backup', 'สำรอง / กู้คืนข้อมูล', prefs.lastBackup ? `สำรองล่าสุด ${U.dMed(prefs.lastBackup)}` : 'ยังไม่เคยสำรอง')}
      ${link('settings', 'settings', 'ตั้งค่า', 'รายได้ รอบเงินเดือน กันเงินภาษี')}</section>
    <p class="fine s-about"><b>NEXUS v${APP_VERSION}</b><br>ข้อมูลทั้งหมดเก็บในเบราว์เซอร์ของเครื่องนี้เท่านั้น ไม่มีเซิร์ฟเวอร์ ไม่มีบัญชีผู้ใช้ ไฟล์สำรองใช้ร่วมกับ NEXUS CLI ได้</p></div>`;
}

export function afterSystem() {
  if (!$('#s-dial')) return;
  drawDial();
  drawCheck();
  void isKept().then(k => { if (k !== kept) { kept = k; drawCheck(); } });
}

// ---------------- the dial ----------------
const PLAIN = ['#e9e7df', '#ff9a6b', '#8fd19e', '#c3a6e8', '#86c5e6', '#a08d6a', '#b3b2a8'];
const SAVED = ['var(--a)', 'color-mix(in srgb, var(--a) 66%, #000)', 'color-mix(in srgb, var(--a) 44%, #000)'];
const at = (deg: number, r: number) => [150 + r * Math.sin(deg * Math.PI / 180), 150 - r * Math.cos(deg * Math.PI / 180)].map(n => n.toFixed(2)).join(' ');
const arc = (a: number, b: number, R: number, r: number) => `M${at(a, R)}A${R} ${R} 0 ${+(b - a > 180)} 1 ${at(b, R)}L${at(b, r)}A${r} ${r} 0 ${+(b - a > 180)} 0 ${at(a, r)}z`;

/** Savings first. Small accounts get a sliver wide enough to see; the figures are always the real ones. */
function slices(accounts: Acc[]) {
  const n = { saved: 0, plain: 0 };
  const all = [...accounts].sort((a, b) => Number(a.spendable) - Number(b.spendable))
    .map(a => ({ a, color: a.spendable ? PLAIN[n.plain++ % PLAIN.length]! : SAVED[n.saved++ % SAVED.length]!, w: a.share ? Math.max(.045, a.share) : 0 }));
  const sum = all.reduce((s, x) => s + x.w, 0);
  let deg = 0;
  return all.map(x => { const from = deg; deg += sum ? x.w / sum * 360 : 0; return { ...x, from, to: deg }; });
}
const wholeOf = (v: number) => v < 0 ? '−' + wholeUp(-v) : whole(v);

function drawDial() {
  const s = svc.getAccountSummary(), all = slices(s.accounts);
  if (!s.accounts.some(a => a.id === picked)) picked = '';
  const on = all.find(x => x.a.id === picked), v = wholeOf(on ? on.a.balance : s.total);
  const pct = on ? on.a.share ? on.a.share < .01 ? 'ไม่ถึง 1%' : `${Math.round(on.a.share * 100)}% ของเงินที่มี` : on.a.balance < 0 ? 'ติดลบ' : 'ไม่มีเงิน' : `${all.length} บัญชี`;
  const box = $('#s-dial')!;
  U.keepFocus(box, () => {
    box.innerHTML = `<div class="s-ring"><svg viewBox="0 0 300 300" aria-hidden="true">
        ${Array.from({ length: 72 }, (_, n) => `<path d="M${at(n * 5, 146)}L${at(n * 5, n % 6 ? 141 : 135)}" stroke="var(--${n % 6 ? 'l2' : 'd'})" stroke-width="1.5"/>`).join('')}
        ${all.some(x => x.w) ? '' : '<circle cx="150" cy="150" r="112" fill="none" stroke="var(--c2)" stroke-width="32"/>'}
        <g style="transform:rotate(${on?.w ? -(on.from + on.to) / 2 : 0}deg)">${all.filter(x => x.w).map(x => `<path data-act="acc-pick" data-v="${x.a.id}" d="${arc(x.from + 1, x.to - 1, 128, 96)}" fill="${x.color}" ${on && on !== x ? 'opacity=".24"' : ''}/>`).join('')}</g>
        <circle cx="150" cy="150" r="86" fill="none" stroke="var(--l2)" stroke-width="1.5" stroke-dasharray="2 7"/>
        ${on && !on.w ? '' : '<path d="M150 26l-11-19h22z" fill="var(--t)" stroke="var(--bg)" stroke-width="3"/>'}</svg>
      <button class="s-hub" data-act="acc-pick" data-v=""><b>${on ? esc(on.a.name) : 'เงินทั้งหมด'}</b><strong style="--n:${figureEm(v).toFixed(2)}">${v}</strong><span>${pct}</span>${on ? `<span class="all">ทั้งหมด <b>${wholeOf(s.total)}</b></span>` : ''}</button></div>
      <div class="s-acs" role="group" aria-label="เลือกบัญชี">${all.map(x => `<button data-act="acc-pick" data-v="${x.a.id}" style="--k:${x.color}" aria-pressed="${x === on}"><span>${esc(x.a.name)}</span><b class="${x.a.balance < 0 ? 'late' : ''}" style="--n:${figureEm(wholeOf(x.a.balance)).toFixed(2)}">${wholeOf(x.a.balance)}</b></button>`).join('')}</div>`;
  });
}

// ---------------- system check: every line is read from the data and the browser at that moment ----------------
const checkSaved = () => { const saved = storedData(storage.ls); return { ...(saved.data ? checkData(saved.data) : svc.check()), size: saved.size }; };
interface Line { name: string; text: string; state: 'ok' | 'warn' | 'idle'; act?: [act: string, label: string] }
function lines({ broken, fix, loose, size }: ReturnType<typeof checkSaved>): Line[] {
  const used = size / STORAGE_LIMIT, wrong = fix.length + loose.length;
  const c = svc.getContents(), days = svc.getDays(), missed = days.filter(d => d.state === 'missed').length;
  const lines = svc.getBudgets().lines, over = lines.filter(l => l.over).length;
  const ago = prefs.lastBackup ? daysBetween(prefs.lastBackup, svc.today()) : undefined;
  const none = !c.transactions;
  return [
    { name: 'ข้อมูล', text: `${(size / 1024).toFixed(1)} KB จาก 5 MB`, state: used > .8 ? 'warn' : 'ok' },
    broken.length ? { name: 'รายการ', text: `ข้อมูลเสีย ${broken.length} จุด`, state: 'warn' }
      : { name: 'รายการ', text: none ? 'ยังไม่มีรายการ' : `${c.transactions.toLocaleString('en-US')} รายการ อ่านได้ครบ`, state: none ? 'idle' : 'ok' },
    ...(wrong ? [{ name: 'ควรแก้', text: `${wrong} จุด ยอดที่ผิดนับเป็น 0 ไปก่อน`, state: 'warn' } as Line] : []),
    missed ? { name: 'วันที่จด', text: `ลืมจด ${missed} วันในรอบนี้`, state: 'warn', act: ['go-missed', 'ไปจด'] } : { name: 'วันที่จด', text: none ? 'ยังไม่เริ่มจด' : 'ครบทุกวันในรอบนี้', state: none ? 'idle' : 'ok' },
    over ? { name: 'งบ', text: `เกินงบ ${over} หมวด`, state: 'warn', act: ['go-budget', 'ดูงบ'] } : { name: 'งบ', text: lines.length ? 'ทุกหมวดอยู่ในงบ' : 'ยังไม่ตั้งงบ', state: lines.length ? 'ok' : 'idle' },
    { name: 'สำรอง', text: ago === undefined ? 'ยังไม่เคยสำรอง' : ago <= 0 ? 'วันนี้' : `${ago} วันก่อน`, ...(ago === undefined ? { state: none ? 'idle' : 'warn' } : { state: ago > BACKUP_DAYS ? 'warn' : 'ok' }), act: ago !== undefined && ago <= 0 || none ? undefined : ['backup', 'สำรอง'] },
    !storage.persistent ? { name: 'เก็บถาวร', text: 'เบราว์เซอร์นี้ไม่ให้เก็บข้อมูล จะหายเมื่อปิดหน้านี้', state: 'warn' }
      : kept === undefined ? { name: 'เก็บถาวร', text: 'เบราว์เซอร์นี้ไม่บอกสถานะ', state: 'idle' }
      : kept ? { name: 'เก็บถาวร', text: 'เบราว์เซอร์จะไม่ลบข้อมูลเอง', state: 'ok' }
      : { name: 'เก็บถาวร', text: 'ยังไม่ได้ เบราว์เซอร์อาจลบเมื่อพื้นที่เต็ม', state: 'warn', act: ['keep', 'ขอเก็บ'] },
  ];
}
function drawCheck() {
  const list = $('.s-chk ol');
  if (!list) return;
  const word = { ok: 'ปกติ', warn: 'ควรดู', idle: 'ยังไม่มีข้อมูล' };
  const found = checkSaved(), { broken } = found, all = [...broken, ...found.fix, ...found.loose];
  U.keepFocus($('#s-prob')!, () => {
    $('#s-prob')!.innerHTML = all.length ? `${problemList(all, true)}${broken.length ? `<p class="fine">${broken.every(canFix) ? 'แก้จุดที่เสียก่อน ไฟล์สำรองจึงจะกู้คืนได้' : 'จุดที่ไม่มีปุ่มแก้ แก้ในแอปไม่ได้ ให้กู้คืนจากไฟล์สำรองล่าสุดที่ยังดี'}</p>` : ''}` : '';
  });
  U.keepFocus(list, () => {
    list.innerHTML = lines(found).map(l => `<li class="${l.state}"><i aria-hidden="true"></i><span>${l.name}</span><em>${l.text}<span class="sr"> ${word[l.state]}</span></em>${l.act ? `<button class="bt ${l.state === 'warn' ? 'o' : ''}" data-act="${l.act[0]}">${l.act[1]}</button>` : ''}</li>`).join('');
  });
  $('#s-at')!.textContent = checkedAt;
}

export const systemActions: Record<string, (v: string) => void> = {
  'acc-pick': v => { picked = v === picked ? '' : v; U.buzz(5); drawDial(); },
  recheck: () => void isKept().then(k => {
    kept = k;
    checkedAt = `ตรวจแล้ว ${bkkTime()}`;
    U.buzz(5); drawCheck();
  }),
  'go-missed': () => showMissed(),
  'go-budget': () => { location.hash = '#plan-budget'; },
  keep: () => void keepStorage().then(k => {
    kept = k; drawCheck();
    U.toast(k ? 'เบราว์เซอร์จะไม่ลบข้อมูลเอง' : 'เบราว์เซอร์ยังไม่อนุญาต ลองติดตั้งเป็นแอปแล้วขออีกครั้ง', { error: !k });
  }),
  sw: v => {
    if (v === 'haptics') { setPrefs({ haptics: !prefs.haptics }); U.setHaptics(prefs.haptics); }
    else setPrefs({ bootLog: prefs.bootLog === false });
    U.buzz(15);
    $$(`[data-act=sw][data-v=${v}]`).forEach(b => b.setAttribute('aria-pressed', String(v === 'haptics' ? prefs.haptics : prefs.bootLog)));
  },
  hue: v => { setPrefs({ accent: v }); U.applyAccent(prefs); U.buzz(5); env.render(); },
};
