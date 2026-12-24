import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AmountText, DEFAULT_CURRENCY } from '../../ui/domain/AmountText';
import { setAmountsHidden } from '../../ui/domain/hidden';
import { canShareFile, saveFile, shareFile } from './download';
import { exportChoices, PrintPaper, shareFormat } from './ExportButton';

afterEach(() => vi.unstubAllGlobals());

describe('lo que ofrece ExportButton', () => {
  it('deja a la vista lo último usado y lo demás en su orden', () => {
    expect(exportChoices({ printable: true, share: true, last: 'csv' })).toEqual({ main: 'csv', rest: ['pdf', 'xlsx', 'share'] });
  });
  it('si lo último no se puede aquí, Excel', () => {
    expect(exportChoices({ printable: false, share: false, last: 'pdf' })).toEqual({ main: 'xlsx', rest: ['csv'] });
    expect(exportChoices({ printable: true, share: false, last: 'share' }).main).toBe('xlsx');
  });
  it('comparte en Excel si el navegador lo acepta, si no en CSV, y si no, no ofrece compartir', () => {
    expect(shareFormat(() => true)).toBe('xlsx');
    expect(shareFormat((name) => name.endsWith('.csv'))).toBe('csv');
    expect(shareFormat(() => false)).toBeNull();
  });
});

describe('«Esconder montos»', () => {
  afterEach(() => setAmountsHidden(false));

  it('tapa la pantalla, nunca lo que se imprime o se guarda en PDF', () => {
    const text = (node: ReactNode) => renderToString(node).replace(/<[^>]*>/g, '');
    const amount = createElement(AmountText, { minor: 123_456, currency: DEFAULT_CURRENCY });
    setAmountsHidden(true);
    expect(text(amount)).toContain('••••');
    expect(text(createElement(PrintPaper, null, amount))).toContain('1,234.56');
  });
});

describe('compartir', () => {
  const nav = (share: () => Promise<void>, can = true) => vi.stubGlobal('navigator', { canShare: () => can, share });
  const refuse = (name: string) => () => Promise.reject(new DOMException('no', name));
  const blob = new Blob(['x'], { type: 'text/csv;charset=utf-8' });

  it('distingue compartido, cerrado sin elegir y permiso caducado', async () => {
    nav(async () => undefined);
    expect(await shareFile(blob, 'a.csv')).toBe('shared');
    nav(refuse('AbortError'));
    expect(await shareFile(blob, 'a.csv')).toBe('cancelled');
    nav(refuse('NotAllowedError'));
    expect(await shareFile(blob, 'a.csv')).toBe('blocked');
    nav(refuse('DataError'));
    await expect(shareFile(blob, 'a.csv')).rejects.toThrow();
  });
  it('sin Web Share no se puede', () => {
    vi.stubGlobal('navigator', {});
    expect(canShareFile('a.csv', 'text/csv')).toBe(false);
    nav(async () => undefined, false);
    expect(canShareFile('a.csv', 'text/csv')).toBe(false);
  });
});

describe('guardar preguntando dónde', () => {
  it('cerrar el selector cuenta como no guardado; elegir sitio, como guardado', async () => {
    vi.stubGlobal('showSaveFilePicker', () => Promise.reject(new DOMException('no', 'AbortError')));
    expect(await saveFile(new Blob(['x'], { type: 'application/json' }), 'r.json', { ask: 'Respaldo' })).toBe('cancelled');
    const picked: unknown[] = [];
    vi.stubGlobal('showSaveFilePicker', async (o: unknown) => {
      picked.push(o);
      return { createWritable: async () => ({ write: async () => undefined, close: async () => undefined }) };
    });
    expect(await saveFile(new Blob(['x'], { type: 'application/json' }), 'r.json', { ask: 'Respaldo' })).toBe('saved');
    // Con sitio elegido, un disco lleno es un fallo: no se tapa con una descarga ni cuenta como guardado.
    vi.stubGlobal('showSaveFilePicker', async () => ({ createWritable: async () => ({ write: () => Promise.reject(new DOMException('lleno', 'QuotaExceededError')), close: async () => undefined }) }));
    await expect(saveFile(new Blob(['x']), 'r.json', { ask: 'Respaldo' })).rejects.toThrow('lleno');
    expect(picked).toEqual([{ suggestedName: 'r.json', types: [{ description: 'Respaldo', accept: { 'application/json': ['.json'] } }] }]);
  });
});
