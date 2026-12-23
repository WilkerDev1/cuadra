// En escritorio «Guardar como» se puede cancelar o fallar: quien descarga tiene que enterarse, o anuncia un archivo
// que no existe.
import { afterEach, expect, it } from 'vitest';
import { setNativeSaver } from '../../app/data/download';
import { downloadBlob } from './files';

afterEach(() => setNativeSaver(null));

it('dice si se canceló y deja pasar el fallo al guardar', async () => {
  setNativeSaver(async () => '/tmp/a');
  expect(await downloadBlob(new Blob(['x']), 'a.csv')).toBe('saved');
  setNativeSaver(async () => null);
  expect(await downloadBlob(new Blob(['x']), 'a.csv')).toBe('cancelled');
  setNativeSaver(async () => Promise.reject(new Error('disco lleno')));
  await expect(downloadBlob(new Blob(['x']), 'a.csv')).rejects.toThrow('disco lleno');
});
