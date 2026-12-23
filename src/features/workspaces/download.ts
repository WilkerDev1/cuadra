// Descarga de un texto como archivo (respaldo de un espacio antes de eliminarlo).
import { saveTextFile, type SaveOutcome } from '../../app/data/download';
export function downloadText(fileName: string, text: string, mime = 'application/json'): Promise<SaveOutcome> {
  return saveTextFile(text, fileName, mime);
}
