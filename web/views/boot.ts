// The day's summary, shown on the first open of the day. All text is in the page from the start.
import { daysBetween } from '../../src/dates.js';
import { bkkTime, prefs, setPrefs, svc } from '../core.js';
import * as U from '../ui.js';
import { onboardingOpen } from './onboarding.js';

const { $, esc, baht } = U;

/** First open (or resume) of the Bangkok day, after onboarding; never in demo, when switched off, or under reduced motion.
 *  (prefs.onboarded, not the load-time firstRun flag, so a session that onboarded and stays open overnight still gets it.) */
export function shouldBoot() {
  if (!prefs.onboarded || onboardingOpen() || prefs.demo || prefs.bootLog === false) return false;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  return prefs.lastBoot !== svc.today();
}

/** Terminal lines. Labels are English (it is a terminal); names are the user's own. A line with nothing to say is left out. */
function bootLines(): string {
  const today = svc.today();
  const line = (html: string, cls = '') => `<div class="bl ${cls}">${html}</div>`;
  const row = (label: string, value: string, cls: string) =>
    line(`<span aria-hidden="true">&gt; </span>${esc(label)} <span aria-hidden="true">${'.'.repeat(Math.max(3, 20 - label.length))}</span> <span class="${cls}">${value}</span>`);
  const out: string[] = [];
  out.push(line(`<span aria-hidden="true">&gt; </span>BOOT SEQUENCE  <span class="b-dim">${today.replace(/-/g, '.')} ${bkkTime()}</span>`));
  const entries = svc.getTransactions().length;
  if (entries) out.push(row('LEDGER', `${entries.toLocaleString('en-US')} ENTRIES`, 'b-info'));

  const accs = svc.getAccounts();
  const bal = accs.reduce((a, x) => a + x.balance, 0);
  if (bal || entries) out.push(row('BALANCE', baht(bal), 'b-sig'));

  let shortfall = false;
  if (svc.getSettings().incomeMode === 'none') {
    const r = svc.getRunway();
    if (r.days !== null) out.push(row('RUNWAY', `${r.days > 999 ? '999+' : r.days} DAYS`, r.days < 30 ? 'b-warn' : 'b-sig'));
  } else {
    const st = svc.getSafeToSpend();
    if (st.shortfall > 0) { shortfall = true; out.push(row('SHORTFALL', baht(st.shortfall), 'b-neg')); }
    else if (st.safeToSpend > 0) out.push(row('SAFE TO SPEND', `${baht(st.safeToSpend)}<span class="b-dim"> · ${U.bahtParts(st.perDay).int}/D</span>`, 'b-sig'));
  }

  const bud = svc.getBudgets();
  const plan = bud.lines.reduce((a, l) => a + l.plan, 0), spent = bud.lines.reduce((a, l) => a + l.spent, 0);
  if (plan > 0) {
    const cyc = svc.getSafeToSpend().cycle;
    const elapsed = (daysBetween(cyc.from, today) + 1) / daysBetween(cyc.from, cyc.to);
    const pct = Math.round((spent / plan) * 100);
    out.push(row('MONTH BUDGET', `${pct}% <span class="b-dim">USED</span>`, pct > elapsed * 100 + 10 ? 'b-warn' : 'b-pos'));
  }

  const cycBills = svc.getUpcomingBills();
  const unpaid = cycBills.filter(b => !b.paid).sort((a, b) => a.due.localeCompare(b.due));
  if (unpaid.length) {
    out.push(row('BILLS DUE', `${unpaid.length} PENDING`, 'b-warn'));
    for (const b of unpaid.slice(0, 3)) out.push(line(`· ${esc(b.name)} ${baht(b.amount)} — ${esc(U.relDays(daysBetween(today, b.due)))}`, 'sub'));
  } else if (cycBills.length) out.push(row('BILLS DUE', 'ALL PAID', 'b-pos'));

  const raw = new Map(svc.snapshot().goals.map(g => [g.id, g]));
  const goal = svc.getGoals().filter(g => g.status !== 'done' && raw.get(g.goalId)?.targetDate)
    .sort((a, b) => raw.get(a.goalId)!.targetDate!.localeCompare(raw.get(b.goalId)!.targetDate!))[0];
  if (goal) out.push(row(`GOAL / ${goal.name}`, `${goal.percent}%`, 'b-info'));

  const year = Number(today.slice(0, 4));
  if (svc.getTax(year).projected.totalGross > 0) out.push(row('TAX P.N.D.90', `READY ${year + 1}.03`, 'b-info'));

  const name = prefs.name?.trim();
  out.push(line(shortfall
    ? `<span class="b-warn">WARNING: SHORTFALL</span>`
    : `<span class="b-pos">ALL SYSTEMS ONLINE.</span> WELCOME BACK${name ? `, ${esc(name.toUpperCase())}` : '.'}`, 'end'));
  return out.join('');
}

/** Full-screen daily summary. All text is in the DOM from the start (animation only hides it visually). */
export function showBootLog() {
  setPrefs({ lastBoot: svc.today() });
  const el = document.createElement('div');
  el.id = 'boot';
  el.className = 'boot';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'สรุปประจำวัน');
  el.innerHTML = `<div class="b-in"><div class="eb" aria-hidden="true">// DAILY BOOT LOG</div><b class="b-logo">NEXUS</b>
      <section>${bootLines()}</section>
      <button type="button" class="bt y">เข้าแอป</button><p class="fine">แสดงครั้งแรกของวัน แตะที่ไหนก็ได้เพื่อข้าม ปิดได้ที่หน้าระบบ</p></div>`;
  document.body.append(el);
  document.body.style.overflow = 'hidden';
  let done = false;
  const unwatch = U.onBack(() => close());
  const close = (e?: Event) => {
    e?.preventDefault(); e?.stopPropagation();
    if (done) return;
    done = true;
    window.removeEventListener('keydown', onKey, true);
    unwatch();
    el.remove();
    document.body.style.overflow = '';
    $('#view h1')?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') close(e);
    else e.stopPropagation(); // e.g. N must not open quick add behind the overlay; Tab still moves focus
  };
  el.addEventListener('click', close);
  window.addEventListener('keydown', onKey, true);
  $('button', el)!.focus();
}
