// Reading a backup file: is it from NEXUS, and can everything in it be trusted? Nothing here changes any data.
import type { NexusData } from './types.js';
import { checkData, describeProblem, isInt, isObject, optional, type Problem } from './check.js';
import { migrate, SCHEMA_VERSION } from './seed.js';

export type BackupFault = 'not_nexus' | 'newer' | 'damaged';
export class BackupError extends Error {
  /** `problems`: what is damaged, when the file could be read that far. */
  constructor(readonly fault: BackupFault, detail: string, readonly problems: Problem[] = []) { super(detail); }
}

export interface BackupContent {
  data: NexusData;
  exportedAt?: string;
  fix: Problem[];                   // see DataCheck: these do not stop a restore
  loose: Problem[];
}

/** The data in a backup file, ready to use and with no value changed. Throws BackupError when it is damaged. `raw` is left as it is. */
export function readBackup(raw: unknown): BackupContent {
  if (!isObject(raw) || (!Array.isArray(raw.accounts) && !Array.isArray(raw.transactions))) throw new BackupError('not_nexus', 'Not a NEXUS backup file');
  if (!optional(v => isInt(v, 1))(raw.schemaVersion)) throw new BackupError('damaged', 'schemaVersion');
  if (Number(raw.schemaVersion ?? 1) > SCHEMA_VERSION) throw new BackupError('newer', `Backup is schema v${raw.schemaVersion}, this NEXUS only knows v${SCHEMA_VERSION}`);
  const { exportedAt, ...rest } = structuredClone(raw);
  const data = { ...migrate(rest), schemaVersion: SCHEMA_VERSION };
  const { broken, fix, loose } = checkData(data);
  if (broken.length) throw new BackupError('damaged', broken.slice(0, 3).map(describeProblem).join('; '), broken);
  return { data, fix, loose, ...(typeof exportedAt === 'string' && !Number.isNaN(Date.parse(exportedAt)) ? { exportedAt } : {}) };
}
