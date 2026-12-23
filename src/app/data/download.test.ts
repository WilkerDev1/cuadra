import { afterEach, describe, expect, it } from 'vitest';
import { useUiStore } from '../state/uiStore';
import { saveFile, saveFileOrWarn, saveTextFile, setNativeSaver } from './download';

afterEach(() => setNativeSaver(null));

describe('saveFile con el diálogo nativo (Tauri)', () => {
  it('pasa nombre y bytes, y devuelve saved con una ruta', async () => {
    const calls: Array<{ name: string; text: string }> = [];
    setNativeSaver(async (name, data) => {
      calls.push({ name, text: new TextDecoder().decode(data) });
      return `/home/x/${name}`;
    });
    expect(await saveTextFile('ñandú,1', 'a.csv', 'text/csv')).toBe('saved');
    expect(calls).toEqual([{ name: 'a.csv', text: 'ñandú,1' }]);
  });

  it('devuelve cancelled si se cierra el diálogo sin guardar', async () => {
    setNativeSaver(async () => null);
    expect(await saveFile(new Blob(['x']), 'b.json')).toBe('cancelled');
  });

  it('quien trata el error se entera del fallo al guardar', async () => {
    setNativeSaver(async () => Promise.reject(new Error('disco lleno')));
    await expect(saveTextFile('{}', 'a.json')).rejects.toThrow('disco lleno');
  });
  it('un fallo de escritura avisa y no cuenta como guardado', async () => {
    setNativeSaver(async () => Promise.reject(new Error('disco lleno')));
    await expect(saveFile(new Blob(['x']), 'c.csv')).rejects.toThrow('disco lleno');
    expect(await saveFileOrWarn(new Blob(['x']), 'c.csv')).toBe('cancelled');
    expect(useUiStore.getState().toasts.at(-1)).toMatchObject({ message: 'common.saveFailed', params: { name: 'c.csv' }, tone: 'warn' });
  });
});
