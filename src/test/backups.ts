// Respaldos por dentro, para las pruebas: abrir uno, cambiarle algo y volver a cerrarlo, o escribirlo como lo hacía el
// formato 1. No comprueba nada: justo sirve para hacer archivos que no deberían abrirse.
import { blobSink, blobSource } from '../core/archive/bytes';
import { createZipWriter, openZip } from '../core/archive/zip';
import { bytesToBase64 } from '../core/crypto';
import { computeChecksum, type BackupFile } from '../core/services/backup';

/** Las fotos, por el nombre que llevan en el archivo (`fotos/<sha>.jpg`). */
export type Photos = Map<string, Uint8Array>;

export async function unpackBackup(blob: Blob): Promise<{ file: BackupFile; photos: Photos }> {
  const zip = await openZip(blobSource(blob), { accept: () => true, maxEntries: 10_000 });
  const photos: Photos = new Map();
  for (const name of zip.entries.keys()) if (name !== 'libro.json') photos.set(name, await zip.read(name));
  return { file: JSON.parse(new TextDecoder().decode(await zip.read('libro.json'))) as BackupFile, photos };
}

export const backupFile = async (blob: Blob): Promise<BackupFile> => (await unpackBackup(blob)).file;

export async function packBackup(file: BackupFile, photos: Photos = new Map()): Promise<Blob> {
  const out = blobSink();
  const zip = createZipWriter(out.write, new Date('2026-06-15T12:00:00.000Z'));
  await zip.add('libro.json', [new TextEncoder().encode(JSON.stringify(file))]);
  for (const [name, bytes] of photos) await zip.add(name, [bytes]);
  await zip.finish();
  return out.blob('application/zip');
}

/** Cambia un respaldo y le recalcula el checksum: un archivo manipulado «bien». */
export async function rewriteBackup(blob: Blob, change: (file: BackupFile, photos: Photos) => void): Promise<Blob> {
  const { file, photos } = await unpackBackup(blob);
  change(file, photos);
  file.checksum = await computeChecksum(file.tables);
  return packBackup(file, photos);
}

/** El mismo respaldo como lo escribía el formato 1: un JSON con las fotos en base64. */
export async function legacyBackup(blob: Blob, change: (file: BackupFile) => void = () => undefined): Promise<string> {
  const { file, photos } = await unpackBackup(blob);
  const bytesOf = new Map([...photos].map(([name, bytes]) => [name.slice(6, 70), bytes]));
  file.formatVersion = 1;
  file.tables.attachment_blobs = { columns: ['sha256', 'bytes'], rows: file.tables.attachment_blobs.rows.map((r) => [r[0]!, bytesToBase64(bytesOf.get(String(r[0]))!)]) };
  change(file);
  file.checksum = await computeChecksum(file.tables);
  return JSON.stringify(file);
}
