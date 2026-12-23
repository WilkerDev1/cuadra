// El archivo de un respaldo. Al sacarlo: preparar, guardar y, solo si se escribió, anotar que hay respaldo (Respaldo y
// eliminar un espacio). Al elegirlo: qué se admite (Restaurar y Abrir archivo).
import { isCryptoAvailable, type BackupExport, type BackupScope, type Cuadra } from '../../core';
import { saveFile, type SaveOutcome } from './download';

/** Se lee por partes, así que el tope solo descarta lo que no puede ser un respaldo (un disco, un vídeo). */
export const MAX_BACKUP_BYTES = 8 * 1024 * 1024 * 1024;
export const BACKUP_ACCEPT = '.zip,.cuadra,.json,application/zip,application/json,application/octet-stream,text/plain';

export interface SaveBackupOptions {
  /** Cifrarlo con la contraseña de la sesión. Sin WebCrypto (http en la red local) sale en claro. */
  encrypt: boolean;
  /** Lo que dice el selector de archivos. */
  ask: string;
  /** Cuenta como «Último respaldo». */
  mark?: boolean;
}

/** Si la escritura falla, lanza: ni se marca ni se devuelve nada que parezca un respaldo hecho. */
export async function saveBackup(cuadra: Pick<Cuadra, 'backup' | 'auth'>, target: BackupScope, opts: SaveBackupOptions): Promise<BackupExport & { outcome: SaveOutcome }> {
  const out = await cuadra.backup.export({ ...target, ...(opts.encrypt && isCryptoAvailable() ? { password: cuadra.auth.fileKey } : {}) });
  const outcome = await saveFile(out.blob, out.suggestedName, { ask: opts.ask });
  if (opts.mark === true && outcome !== 'cancelled') await cuadra.backup.markVerified();
  return { ...out, outcome };
}
