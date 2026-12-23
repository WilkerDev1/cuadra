import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { saveBackup } from './backupFile';

let h: TestCuadra;
beforeEach(async () => {
  h = await createTestCuadra();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await h.driver.close();
});

const picker = (write: () => Promise<void>) => vi.stubGlobal('showSaveFilePicker', async () => ({ createWritable: async () => ({ write, close: async () => undefined }) }));
const marked = () => h.cuadra.settings.get('backup.lastVerifiedAt');

describe('saveBackup', () => {
  it('con el disco lleno falla y no queda marcado como respaldado', async () => {
    picker(() => Promise.reject(new DOMException('lleno', 'QuotaExceededError')));
    await expect(saveBackup(h.cuadra, { scope: 'all' }, { encrypt: false, ask: 'Respaldo', mark: true })).rejects.toThrow('lleno');
    expect(await marked()).toBeNull();
  });
  it('escrito, sí se marca; cerrado el selector, no', async () => {
    vi.stubGlobal('showSaveFilePicker', () => Promise.reject(new DOMException('no', 'AbortError')));
    expect((await saveBackup(h.cuadra, { scope: 'all' }, { encrypt: false, ask: 'Respaldo', mark: true })).outcome).toBe('cancelled');
    expect(await marked()).toBeNull();
    picker(async () => undefined);
    expect((await saveBackup(h.cuadra, { scope: 'all' }, { encrypt: false, ask: 'Respaldo', mark: true })).outcome).toBe('saved');
    expect(await marked()).not.toBeNull();
  });
  it('con contraseña sale cifrado', async () => {
    await h.cuadra.auth.setup({ profileName: 'Ana', password: 'clave segura' });
    picker(async () => undefined);
    const out = await saveBackup(h.cuadra, { scope: 'all' }, { encrypt: true, ask: 'Respaldo' });
    expect(out).toMatchObject({ encrypted: true, outcome: 'saved' });
    expect(await out.blob.slice(0, 40).text()).toContain('cuadra-encrypted');
  });
});
