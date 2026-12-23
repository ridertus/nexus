// NEXUS PWA: shell, routes and events. Pages are in views/. Engine = ../src (same code and tests as the CLI).
import { parseDate } from '../src/dates.js';
import { APP_VERSION, bkkTime, cycleAt, env, firstRun, keepStorage, prefs, prevDay, store, svc } from './core.js';
import { watchKeyboard } from './keyboard.js';
import { drawTopo } from './topo.js';
import { accountActions, viewAccounts, viewCategories } from './views/accounts.js';
import { afterBackup, backupActions, viewBackup } from './views/backup.js';
import { afterBills, billForm, payBill, viewBills } from './views/bills.js';
import { shouldBoot, showBootLog } from './views/boot.js';
import { openEditTx, openQuickAdd } from './views/entry.js';
import { afterGoals, goalAction, goalForm, viewGoals } from './views/goals.js';
import { afterHome, homeAction, viewHome } from './views/home.js';
import { afterLedger, ledgerAction, viewLedger } from './views/ledger.js';
import { onboarding, onboardingActions, onboardingOpen } from './views/onboarding.js';
import { afterBudget, openPlan, planAction, PLANS, planTop, viewBudget } from './views/plan.js';
import { problemActions } from './views/problems.js';
import { rescue, rescueOpen } from './views/rescue.js';
import { afterSettings, settingsActions, viewSettings } from './views/settings.js';
import { afterSystem, systemActions, viewSystem } from './views/system.js';
import { taxActions, viewTax } from './views/tax.js';
import * as U from './ui.js';

const { $, $$, ic } = U;
U.applyAccent(prefs);
U.setHaptics(prefs.haptics);
watchKeyboard();

type Route = { page: string; sub?: string };

// ------------------------------------------------------------------ shell
const NAV = [
  { page: 'home', label: 'หน้าหลัก', icon: 'homeNav' },
  { page: 'ledger', label: 'รายการ', icon: 'list' },
  { page: 'add', label: 'จด', icon: 'plus' },
  { page: 'plan', label: 'แผน', icon: 'plan' },
  { page: 'more', label: 'ระบบ', icon: 'more' },
];
function shell() {
  document.body.innerHTML = `
  <a class="sr skip" href="#view">ข้ามไปเนื้อหา</a>
  <canvas id="topo" width="560" height="980" aria-hidden="true"></canvas>
  <div class="shell">
    <nav class="rail" aria-label="เมนูหลัก">
      <button class="add" data-act="add">${ic('plus')}<span>จด</span></button>
      ${NAV.filter(n => n.page !== 'add').map(n => `<a href="#${n.page}" data-nav="${n.page}">${ic(n.icon)}<span>${n.label}</span></a>`).join('')}
      <a href="#more-tax" data-nav="tax">${ic('tax')}<span>ภาษี</span></a>
    </nav>
    <div class="main">
      <header class="topbar" id="topbar"></header>
      <div id="demo"></div>
      <main class="wrap" id="view" tabindex="-1"></main>
    </div>
  </div>
  <nav class="nav" aria-label="เมนูหลัก">
    ${NAV.map(n => n.page === 'add'
      ? `<button class="plus" data-act="add" aria-label="จดรายการใหม่">${ic('plus')}</button>`
      : `<a href="#${n.page}" data-nav="${n.page}">${ic(n.icon)}<span>${n.label}</span></a>`).join('')}
  </nav>`;
  drawTopo($<HTMLCanvasElement>('#topo')!);
}

function route(): Route {
  const [page = 'home', sub] = location.hash.replace(/^#\/?/, '').split(/[\/-]/);
  return { page: page || 'home', sub };
}

function render() {
  if (rescueOpen()) return;
  try { draw(); } catch (e) {
    const { broken } = svc.check();
    if (!broken.length && !store.unreadable) throw e;
    return rescue(broken);
  }
  if (store.unreadable) rescue();    // another tab may have left it like this
}
function draw() {
  const r = route();
  const navKey = r.page === 'more' && r.sub === 'tax' ? 'tax' : r.page;
  $$('[data-nav]').forEach(a => a.getAttribute('data-nav') === navKey ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  // mobile nav: tax lives under "more"
  $$('.nav [data-nav]').forEach(a => { if (a.getAttribute('data-nav') === 'more' && r.page === 'more') a.setAttribute('aria-current', 'page'); });
  $('#demo')!.innerHTML = prefs.demo ? `<div class="demo-bar"><span><b>โหมดตัวอย่าง</b> ข้อมูลสมมติ</span><button class="bt" data-act="end-demo">เริ่มใช้จริง</button></div>` : '';
  $('#topbar')!.innerHTML = topbar();
  U.keepFocus($('#view')!, () => { $('#view')!.innerHTML = view(r); afterRender(r); });
}
const MORE: Record<string, () => string> = { accounts: viewAccounts, categories: viewCategories, tax: viewTax, backup: viewBackup, settings: viewSettings };
function view(r: Route): string {
  if (r.page === 'ledger') return viewLedger();
  if (r.page === 'more') return (MORE[r.sub ?? ''] ?? viewSystem)();
  if (r.page !== 'plan') return viewHome();
  const at = PLANS.find(p => p === r.sub) ?? 'budget';
  return planTop(at) + { budget: viewBudget, bills: viewBills, goals: viewGoals }[at]();
}
// Top bar: name, the cycle and Bangkok time.
function topbar() {
  const c = cycleAt(0), a = parseDate(c.from), last = prevDay(c.to);
  const range = a.m === parseDate(last).m ? `${a.d}–${U.dShort(last)}` : `${U.dShort(c.from)}–${U.dShort(last)}`;
  return `<div class="in"><b>NEXUS</b><span class="eb"><span>รอบ <em>${range}</em></span><em id="clk">${bkkTime()}</em></span></div>`;
}
setInterval(() => { const c = $('#clk'); if (c) c.textContent = bkkTime(); }, 20000);

// ------------------------------------------------------------------ events (delegated)
function afterRender(r: Route) {
  if (r.page === 'ledger') afterLedger();
  else if (r.page === 'plan') { afterBudget(); afterBills(); afterGoals(); }
  else if (r.page === 'more') { afterSystem(); afterBackup(); afterSettings(); }
  else afterHome();
}

const ACTIONS: Record<string, (v: string, d: DOMStringMap) => void> = {
  add: (_, d) => openQuickAdd(d.date ? { date: d.date } : {}),
  'new-bill': () => billForm(), 'new-goal': () => goalForm(),
  ...systemActions, ...accountActions, ...taxActions, ...backupActions, ...settingsActions, ...onboardingActions, ...problemActions,
};
document.addEventListener('click', e => {
  const t = (e.target as HTMLElement).closest<HTMLElement>('[data-act],[data-h],[data-tx],[data-pay],[data-plan],[data-bill],[data-g],[data-l],[data-p]');
  if (!t || t.closest('.sheet,.onb')) return;
  const d = t.dataset;
  if (d.act) return ACTIONS[d.act]?.(d.v ?? '', d);
  if (d.h) return homeAction(d.h);
  if (d.l) return ledgerAction(d);
  if (d.p) return planAction(d);
  if (d.tx) return openEditTx(d.tx);
  if (d.pay) return payBill(d.pay);
  if (d.plan) return openPlan(d.plan);
  if (d.bill) return billForm(svc.getBills().find(b => b.id === d.bill));
  if (d.g) return goalAction(d, () => openQuickAdd({ type: 'transfer' }));
});

// keyboard: N = new, digits into open keypad, Enter = save, Esc = close
document.addEventListener('keydown', e => {
  const tag = (e.target as HTMLElement).tagName;
  const typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
  if (e.key === 'Escape' && U.sheetOpen()) { e.preventDefault(); U.closeSheet(); return; }   // handled: the browser must not also go back
  const el = U.sheetEl();
  if (el && !typing && el.querySelector('.keypad')) {
    const map: Record<string, string> = { Backspace: 'bs', '+': '+', '.': '.', Enter: 'ok' };
    const k = /^[0-9]$/.test(e.key) ? e.key : map[e.key];
    if (k) { e.preventDefault(); const btn = el.querySelector<HTMLButtonElement>(`[data-k="${k}"]`); if (btn && !btn.disabled) btn.click(); }
    return;
  }
  if (!U.sheetOpen() && !typing && !onboardingOpen() && !rescueOpen() && (e.key === 'n' || e.key === 'N' || e.key === '+')) { e.preventDefault(); openQuickAdd(); }
});

document.addEventListener('click', e => { if ((e.target as HTMLElement).closest('.skip')) { e.preventDefault(); $('#view')!.focus(); } });
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
window.addEventListener('storage', e => { if (e.key !== 'nexus.rev') return; if (rescueOpen()) location.reload(); else if (!U.sheetOpen()) render(); });
document.addEventListener('visibilitychange', () => { // new day / other tab
  if (document.hidden || U.sheetOpen()) return;
  render();
  if (rescueOpen()) return;
  // installed PWAs often resume instead of reloading on a new day: show the day's boot log here too
  if (shouldBoot() && !U.sheetOpen() && !$('#boot')) showBootLog();
});
window.addEventListener('appinstalled', () => void keepStorage());   // browsers are readier to say yes to an installed app
window.addEventListener('beforeinstallprompt', (e: any) => { e.preventDefault(); env.installEvt = e; if (route().page === 'home') render(); });

// ------------------------------------------------------------------ start
env.render = render;
shell();
render();
if (rescueOpen()) { /* nothing else until the data is sorted out */ }
else if (firstRun || !prefs.onboarded) onboarding();
else {
  const q = new URLSearchParams(location.search);
  const add = q.get('add');
  if (add === 'expense' || add === 'income' || add === 'transfer') { openQuickAdd({ type: add }); history.replaceState(null, '', location.pathname + location.hash); }
  else if (shouldBoot()) showBootLog();
}
if ('serviceWorker' in navigator && location.protocol === 'https:' && !/claude|anthropic/.test(location.hostname)) {
  navigator.serviceWorker.register('./sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) U.toast('มี NEXUS เวอร์ชันใหม่', { action: { label: 'รีโหลด', run: () => location.reload() } }); });
    });
  }).catch(() => { /* offline-capable only when hosted */ });
}
(window as any).__nexus = { svc, render, version: APP_VERSION };
