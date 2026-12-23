// En escritorio «Guardar como» se puede cancelar o fallar: quien descarga tiene que enterarse, o anuncia un archivo
// que no existe.
import { afterEach, expect, it } from 'vitest';
import { setNativeSaver } from '../../app/data/download';
import { downloadCsv } from './download';

afterEach(() => setNativeSaver(null));

it('dice si se canceló y deja pasar el fallo al guardar', async () => {
  setNativeSaver(async () => '/tmp/a');
  expect(await downloadCsv('a,b', 'a.csv')).toBe('saved');
  setNativeSaver(async () => null);
  expect(await downloadCsv('a,b', 'a.csv')).toBe('cancelled');
  setNativeSaver(async () => Promise.reject(new Error('disco lleno')));
  await expect(downloadCsv('a,b', 'a.csv')).rejects.toThrow('disco lleno');
});
