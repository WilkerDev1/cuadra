// En escritorio «Guardar como» se puede cancelar o fallar: quien descarga tiene que enterarse, o anuncia un archivo
// que no existe (aquí, justo antes de eliminar el espacio para siempre).
import { afterEach, expect, it } from 'vitest';
import { setNativeSaver } from '../../app/data/download';
import { downloadText } from './download';

afterEach(() => setNativeSaver(null));

it('dice si se canceló y deja pasar el fallo al guardar', async () => {
  setNativeSaver(async () => '/tmp/a');
  expect(await downloadText('a.json', '{}')).toBe('saved');
  setNativeSaver(async () => null);
  expect(await downloadText('a.json', '{}')).toBe('cancelled');
  setNativeSaver(async () => Promise.reject(new Error('disco lleno')));
  await expect(downloadText('a.json', '{}')).rejects.toThrow('disco lleno');
});
