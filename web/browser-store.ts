// Browser persistence: localStorage (synchronous, ~5 MB — years of personal data).
// Same JSON shape as the CLI's nexus.json, so backups move freely between them.
import type { Store } from '../src/store-types.js';
import type { NexusData } from '../src/types.js';
import { isReadable } from '../src/check.js';
import { defaultData, migrate, SCHEMA_VERSION } from '../src/seed.js';

const KEY = 'nexus.data';
const REV = 'nexus.rev';

/** localStorage, or an in-memory stand-in when the browser blocks it (data then lasts only this session). */
export function safeStorage(): { ls: Storage; persistent: boolean } {
  try { const t = '__nx'; localStorage.setItem(t, t); localStorage.removeItem(t); return { ls: localStorage, persistent: true }; }
  catch {
    const m = new Map<string, string>();
    const ls = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); }, clear: () => m.clear(), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } } as Storage;
    return { ls, persistent: false };
  }
}

/** Browsers allow about 5 million characters. */
export const STORAGE_LIMIT = 5 * 1024 * 1024;
/** Throws when the saved text is not NEXUS data that can be opened. */
function parse(text: string): NexusData {
  const d = migrate(JSON.parse(text));
  if (!isReadable(d)) throw new Error('not readable');
  return d;
}
/** What is really in storage now, read again. `data` is null before the first save, or when it cannot be read. */
export function storedData(ls: Storage): { size: number; data: NexusData | null } {
  const text = ls.getItem(KEY) ?? '';
  try { return { size: text.length, data: parse(text) }; } catch { return { size: text.length, data: null }; }
}

export class LocalStorageStore implements Store {
  private seenRev = '';
  /** Set while the saved data cannot be opened. The app then works on an empty stand-in, and nothing is saved over the data. */
  unreadable: { why: 'damaged' | 'newer' } | null = null;
  constructor(private ls: Storage = safeStorage().ls) {}

  exists() { return this.ls.getItem(KEY) !== null; }

  load(): NexusData {
    const text = this.ls.getItem(KEY);
    this.seenRev = this.ls.getItem(REV) ?? '';
    this.unreadable = null;
    if (text === null) return defaultData();
    try { return parse(text); } catch {
      let v: unknown;
      try { v = JSON.parse(text)?.schemaVersion; } catch { /* not even JSON */ }
      this.unreadable = { why: typeof v === 'number' && v > SCHEMA_VERSION ? 'newer' : 'damaged' };
      return defaultData();
    }
  }

  /** Let `write` save over data that cannot be opened: only after the user agreed to lose it. `seen` is the text they agreed about. */
  overwrite(seen: string, write: () => void) {
    if ((this.ls.getItem(KEY) ?? '') !== seen) throw new Error('ข้อมูลในเครื่องเปลี่ยนไปแล้ว รีโหลดหน้านี้ก่อน');
    const was = this.unreadable;
    this.unreadable = null;
    try { write(); } catch (e) { this.unreadable = was; throw e; }
  }

  save(data: NexusData): void {
    if (this.unreadable) throw new Error('ยังไม่บันทึก เพราะข้อมูลเดิมในเครื่องเปิดไม่ได้');
    const text = JSON.stringify(data);
    try {
      this.ls.setItem(KEY, text);
    } catch (e) {
      throw new Error('พื้นที่เก็บข้อมูลของเบราว์เซอร์เต็ม — สำรองข้อมูลแล้วล้างรายการเก่า');
    }
    const rev = String(Date.now()) + Math.random().toString(36).slice(2, 6);
    this.ls.setItem(REV, rev);
    this.seenRev = rev;
  }

  /** Another tab/window saved since we last loaded or saved. */
  isStale() { return (this.ls.getItem(REV) ?? '') !== this.seenRev; }
}
