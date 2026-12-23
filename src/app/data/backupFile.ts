// Sacar un respaldo a un archivo: preparar, guardar y, solo si se escribió, anotar que hay respaldo. Lo usan la pantalla
// de Respaldo y el diálogo de eliminar un espacio.
import { isCryptoAvailable, type BackupExport, type BackupScope, type Cuadra } from '../../core';
import { saveFile, type SaveOutcome } from './download';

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
