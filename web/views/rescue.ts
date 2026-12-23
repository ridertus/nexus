// Shown instead of the app when the saved data cannot be opened. Nothing is written over it until the user has confirmed.
import { defaultData } from '../../src/seed.js';
import type { Problem } from '../../src/check.js';
import { setPrefs, storage, store, svc } from '../core.js';
import * as U from '../ui.js';
import { restore } from './backup.js';
import { icon } from './parts.js';
import { problemList } from './problems.js';

const { $ } = U;
let open = false, kept = false;
export const rescueOpen = () => open;

/** `broken`: the data opens, but a page cannot be drawn from it. */
export function rescue(broken: Problem[] = []) {
  if (open) return;
  open = true;
  const seen = storage.ls.getItem('nexus.data') ?? '', newer = store.unreadable?.why === 'newer';
  const away = broken.length > 0 && !/^(#home)?$/.test(location.hash);   // another page may still open
  U.closeSheet(true);
  $('#boot')?.remove(); $('#onb')?.remove();
  document.body.innerHTML = `<main class="onb" id="rescue"><div class="o-in"><div class="eb" aria-hidden="true">// DATA RECOVERY</div>
      <h1 class="o-logo">NEXUS</h1><h2 tabindex="-1">${newer ? 'ข้อมูลมาจาก NEXUS รุ่นที่ใหม่กว่า' : 'เปิดข้อมูลในเครื่องไม่ได้'}</h2>
      <p>${newer ? 'แอปที่เปิดอยู่เก่ากว่าข้อมูล รีโหลดเพื่ออัปเดตแอปก่อน' : 'ข้อมูลที่บันทึกไว้เสียหาย แอปจึงยังไม่เปิดหน้าอื่น'}</p>
      <p class="good">ข้อมูลเดิม ${(seen.length / 1024).toFixed(1)} KB ยังอยู่ในเครื่อง และจะไม่ถูกเขียนทับจนกว่าจะยืนยัน</p>
      ${broken.length ? `<div class="hd"><h2>จุดที่เสีย</h2></div>${problemList(broken, false)}` : ''}
      <div class="li">${icon('backup')}<span class="tx"><b>1 เก็บข้อมูลดิบไว้ก่อน</b><small>เผื่อกู้รายการข้างในทีหลังได้</small></span></div>
      <div class="li">${icon('undo')}<span class="tx"><b>2 กู้คืนจากไฟล์สำรอง</b><small>เห็นว่าในไฟล์มีอะไรก่อนยืนยัน</small></span></div></div>
    <div class="o-ft">${newer || away ? `<button class="bt ${newer ? 'y' : ''}" data-r="reload">${newer ? 'รีโหลดแอป' : 'กลับไปหน้าหลัก'}</button>` : ''}<button class="bt ${newer ? '' : 'y'}" data-r="raw">ดาวน์โหลดข้อมูลดิบ</button>
      <label class="bt">กู้คืนจากไฟล์สำรอง<input type="file" id="rescue-file" accept=".json,application/json" class="sr"></label><button class="bt o" data-r="reset">เริ่มใหม่</button></div></main>`;
  document.body.style.overflow = '';
  $('h2')!.focus();

  /** The only way anything is written from here. */
  const replace = (raw: unknown, prefs: Parameters<typeof setPrefs>[0]) => {
    store.overwrite(seen, () => svc.replaceAll(raw));
    setPrefs(prefs);
    history.replaceState(null, '', '#home');
    location.reload();
  };
  const on = (k: string, fn: () => void) => $(`[data-r=${k}]`)?.addEventListener('click', fn);
  on('reload', () => { if (!newer) history.replaceState(null, '', '#home'); location.reload(); });
  on('raw', () => void U.saveFile(`nexus-raw-${svc.today()}.txt`, seen, 'text/plain').then(how => {
    if (how === 'cancelled') return U.toast('ยังไม่ได้เก็บไฟล์', { error: true });
    kept = true;
    U.toast(how === 'saved' ? 'เก็บข้อมูลดิบแล้ว' : 'ส่งไฟล์ให้เบราว์เซอร์แล้ว เปิดโฟลเดอร์ดาวน์โหลดดูว่ามีไฟล์');
  }).catch(e => U.toast(`เก็บไฟล์ไม่สำเร็จ ${(e as Error).message}`, { error: true })));
  $<HTMLInputElement>('#rescue-file')!.addEventListener('change', e => { const i = e.target as HTMLInputElement, f = i.files?.[0]; i.value = ''; if (f) void restore(f, { replace }); });
  on('reset', () => U.confirmSheet({
    title: 'ลบข้อมูลเดิมแล้วเริ่มใหม่?', danger: true, ok: 'ลบแล้วเริ่มใหม่',
    body: `<p>ข้อมูลเดิมในเครื่องนี้จะถูกลบ ย้อนกลับไม่ได้</p>${kept ? '' : '<p class="late">ยังไม่ได้ดาวน์โหลดข้อมูลดิบ ถ้าอยากเก็บไว้ ให้กดยกเลิกแล้วดาวน์โหลดก่อน</p>'}`,
    onOk: () => { try { replace(defaultData(), { onboarded: false, demo: false, lastBackup: undefined }); } catch (e) { U.toast((e as Error).message, { error: true }); } },
  }));
}
