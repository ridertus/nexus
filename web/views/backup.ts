// Backup and restore. "Backed up" is only said once the file is really there, and a bad file never reaches the data.
import { BackupError, readBackup, type BackupFault } from '../../src/backup.js';
import type { Problem } from '../../src/check.js';
import { todayBangkok } from '../../src/dates.js';
import { env, prefs, setPrefs, svc, tryDo } from '../core.js';
import * as U from '../ui.js';
import { icon, num, subTop } from './parts.js';
import { bindFixes, problemList } from './problems.js';

const { $, esc } = U;

export function viewBackup(): string {
  const c = svc.getContents(), { broken, fix, loose } = svc.check(), wrong = [...broken, ...fix, ...loose];
  return `${subTop('BACKUP', 'สำรอง / กู้คืนข้อมูล')}
    <div class="note o"><span>ข้อมูลอยู่ในเบราว์เซอร์ของเครื่องนี้เท่านั้น ถ้าล้างข้อมูลเบราว์เซอร์หรือทำเครื่องหาย ข้อมูลจะหาย เก็บไฟล์สำรองไว้ใน Google Drive เป็นประจำ</span></div>
    <section><div class="hd"><h2>สำรองข้อมูล</h2></div>
      <div class="kv2"><span>สำรองล่าสุด</span><b>${prefs.lastBackup ? U.dMed(prefs.lastBackup) : 'ยังไม่เคย'}</b></div><div class="kv2"><span>รายการในเครื่อง</span><b>${c.transactions.toLocaleString('en-US')}</b></div>
      <button class="bt y s-add" data-act="backup">${icon('backup')}สำรองข้อมูล (.json)</button>
      <button class="bt s-add" data-act="csv">ส่งออก CSV สำหรับ Excel</button><p class="fine">ไฟล์ CSV ใช้เปิดดูเท่านั้น กู้คืนไม่ได้</p></section>
    <section><div class="hd"><h2>กู้คืนข้อมูล</h2></div>
      <p class="fine">เลือกไฟล์ .json ที่สำรองไว้ (ใช้ไฟล์ nexus.json จาก NEXUS CLI ได้ด้วย) จะเห็นว่าในไฟล์มีอะไรก่อนยืนยัน</p>
      <label class="bt s-add">เลือกไฟล์สำรอง<input type="file" id="restore" accept=".json,application/json" class="sr"></label></section>
    ${wrong.length ? `<section><div class="hd"><h2>ข้อมูลในเครื่องที่ควรแก้</h2></div>${problemList(wrong, true)}</section>` : ''}
    <section><div class="hd"><h2>ล้างข้อมูล</h2></div><p class="fine">ลบข้อมูลทั้งหมดในเครื่องนี้แล้วเริ่มใหม่</p><button class="bt o s-add" data-act="reset">ล้างข้อมูลทั้งหมด</button></section>`;
}
export function afterBackup() {
  $<HTMLInputElement>('#restore')?.addEventListener('change', e => { const i = e.target as HTMLInputElement, f = i.files?.[0]; i.value = ''; if (f) void restore(f); });
}

// ---------------- backup ----------------
let busy = false;
/** Why this text could not be restored; nothing when it can. */
function faultOf(text: string): BackupError | undefined {
  try { readBackup(JSON.parse(text)); return undefined; } catch (e) { return e instanceof BackupError ? e : new BackupError('damaged', (e as Error).message); }
}
/** The file is still worth keeping, but it is not a backup. */
function keepAnyway(text: string, fault: BackupError) {
  const el = U.openSheet({
    title: 'ไฟล์นี้จะกู้คืนไม่ได้', foot: '<button class="bt" data-no>ปิด</button><button class="bt y" data-ok>เก็บไฟล์ไว้ก่อน</button>',
    body: `<p>ข้อมูลในเครื่องมีจุดที่เสีย NEXUS จึงจะไม่รับไฟล์นี้ตอนกู้คืน</p>${problemList(fault.problems, true)}<p class="fine">เก็บไฟล์ไว้ได้ แต่ไม่นับว่าสำรองแล้ว</p>`,
  });
  bindFixes(el);
  $('[data-no]', el)!.addEventListener('click', () => U.closeSheet());
  $('[data-ok]', el)!.addEventListener('click', () => {
    U.closeSheet();
    void U.saveFile(`nexus-raw-${svc.today()}.json`, text, 'application/json')
      .then(how => U.toast(how === 'cancelled' ? 'ยังไม่ได้เก็บไฟล์' : 'เก็บไฟล์แล้ว แต่ไม่นับว่าสำรอง เพราะกู้คืนไม่ได้', { error: true }))
      .catch(e => U.toast(`เก็บไฟล์ไม่สำเร็จ ${(e as Error).message}`, { error: true }));
  });
}
async function backup() {
  if (busy) return;
  busy = true;
  try {
    const name = `nexus-backup-${svc.today()}.json`, text = svc.exportBackup(), fault = faultOf(text);
    if (fault) return keepAnyway(text, fault);
    const done = () => { setPrefs({ lastBackup: svc.today() }); env.render(); U.toast(`สำรองแล้ว ${name}`); };
    const how = await U.saveFile(name, text, 'application/json');
    if (how === 'saved') return done();
    if (how === 'cancelled') return U.toast('ยังไม่ได้สำรอง เพราะยังไม่ได้เลือกที่เก็บไฟล์', { error: true });
    // a plain download never reports back, so the user has to look
    const el = U.openSheet({
      title: 'ไฟล์ลงเครื่องแล้วหรือยัง', foot: '<button class="bt" data-again>ลองอีกครั้ง</button><button class="bt y" data-ok>เห็นไฟล์แล้ว</button>',
      body: `<p>ส่งไฟล์ให้เบราว์เซอร์ดาวน์โหลดแล้ว เปิดโฟลเดอร์ดาวน์โหลดดูว่ามีไฟล์นี้</p><p class="s-file">${esc(name)}</p><p class="fine">ยังไม่นับว่าสำรองจนกว่าจะกด "เห็นไฟล์แล้ว" จากนั้นย้ายไฟล์ไปเก็บใน Google Drive</p>`,
    });
    $('[data-ok]', el)!.addEventListener('click', () => { U.closeSheet(); done(); });
    $('[data-again]', el)!.addEventListener('click', () => { U.closeSheet(); void backup(); });
  } catch (e) {
    U.toast(`สำรองไม่สำเร็จ ${(e as Error).message}`, { error: true });
  } finally { busy = false; }
}

// ---------------- restore ----------------
const WHY: Record<BackupFault, string> = {
  not_nexus: 'ไฟล์นี้ไม่ใช่ไฟล์สำรองของ NEXUS',
  damaged: 'ไฟล์นี้เสียหรือข้อมูลไม่ครบ',
  newer: 'ไฟล์นี้มาจาก NEXUS เวอร์ชันที่ใหม่กว่า อัปเดตแอปก่อน',
};
type NewPrefs = Parameters<typeof setPrefs>[0];
/** Until the user confirms, the file is only read. `onDone` runs after the data was replaced.
 *  `replace`: used when the data in this device cannot be opened, and does the replacing itself. */
export async function restore(file: File, { onDone, replace }: { onDone?: () => void; replace?: (raw: unknown, prefs: NewPrefs) => void } = {}) {
  let raw: unknown, info: ReturnType<typeof svc.inspectBackup>;
  try {
    if (file.size > 20_000_000) throw new BackupError('not_nexus', 'too big');
    try { raw = JSON.parse(await file.text()); } catch { throw new BackupError('damaged', 'not JSON'); }
    info = svc.inspectBackup(raw);
  } catch (e) {
    const problems: Problem[] = e instanceof BackupError ? e.problems : [];
    const el = U.openSheet({
      title: 'กู้คืนไฟล์นี้ไม่ได้', foot: '<button class="bt y" data-ok>ปิด</button>',
      body: `<p>${e instanceof BackupError ? WHY[e.fault] : 'อ่านไฟล์นี้ไม่ได้'}</p><p class="s-file">${esc(file.name)}</p>${problems.length ? problemList(problems, false) : ''}<p class="good">ข้อมูลในเครื่องยังอยู่ครบเหมือนเดิม</p>`,
    });
    $('[data-ok]', el)!.addEventListener('click', () => U.closeSheet());
    return;
  }
  const now = replace ? undefined : svc.getContents(), made = info.exportedAt ? todayBangkok(new Date(info.exportedAt)) : undefined;
  const n = (c: { transactions: number; voided: number }) => `${c.transactions.toLocaleString('en-US')}${c.voided ? `<small>ยกเลิกแล้ว ${c.voided}</small>` : ''}`;
  const day = (d?: string) => d ? U.dMed(d) : '—';
  const NO = 'อ่านไม่ได้', wrong = [...info.fix, ...info.loose];
  const row = (k: string, a: string, b: string) => `<tr><th scope="row">${k}</th><td>${a}</td><td>${b}</td></tr>`;
  U.confirmSheet({
    title: 'กู้คืนจากไฟล์นี้?', danger: true, ok: 'แทนที่ข้อมูล',
    body: `<span class="s-file">${esc(file.name)}</span><table class="s-cmp"><thead><tr><td></td><th scope="col">ในไฟล์</th><th scope="col">ในเครื่องตอนนี้</th></tr></thead><tbody>
      ${row('วันที่สำรอง', made ? day(made) : 'ไฟล์ไม่ได้ระบุ', '—')}${row('รายการล่าสุด', day(info.lastDate), now ? day(now.lastDate) : NO)}${row('จำนวนรายการ', n(info), now ? n(now) : NO)}${row('ยอดรวมทุกบัญชี', num(info.total), now ? num(now.total) : NO)}</tbody></table>
      ${wrong.length ? `<p><b>กู้คืนได้ แต่มี ${wrong.length} จุดที่ควรแก้</b></p>${problemList(wrong, false)}<p class="fine">ค่าจะเข้ามาตามในไฟล์ ไม่ถูกแก้ให้เอง กู้คืนแล้วกดแก้ได้ที่หน้าระบบ</p>` : ''}
      <p>ข้อมูลในเครื่องทั้งหมดจะถูกแทนที่ด้วยข้อมูลในไฟล์${now?.transactions ? ' ถ้าไม่แน่ใจ ให้กดยกเลิกแล้วสำรองข้อมูลตอนนี้ก่อน' : ''}</p>`,
    onOk: () => {
      const was = { ...prefs }, next = { demo: false, onboarded: true, lastBackup: made };
      if (replace) return void tryDo(() => replace(raw, next));
      let undo = () => {};
      if (!tryDo(() => { undo = svc.replaceAll(raw); })) return;
      setPrefs(next);
      onDone?.();
      env.render();
      U.toast('กู้คืนแล้ว', onDone ? {} : { undo: () => { if (tryDo(undo)) { setPrefs({ demo: was.demo, lastBackup: was.lastBackup }); env.render(); } } });
    },
  });
}

export const backupActions: Record<string, () => void> = {
  backup: () => void backup(),
  csv: () => U.download(`nexus-${svc.today()}.csv`, svc.exportCsv(), 'text/csv;charset=utf-8'),
};
