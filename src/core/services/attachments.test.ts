import { afterEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { MAX_ATTACHMENT_BYTES, MAX_MOVEMENT_ATTACHMENTS } from '../attachments';
import { DomainError } from '../errors';
import { sha256Hex } from '../sha256';
import type { Id } from '../types';
import { codeOf, countRows } from './movements.testkit';

let h: TestCuadra | null = null;
afterEach(async () => {
  await h?.driver.close();
  h = null;
});

/** Una «foto» JPEG de `size` bytes; `seed` la hace distinta. */
function photo(seed: number, size = 600): Uint8Array {
  const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 31 + seed * 7 + (i >> 8)) % 256);
  bytes.set([0xff, 0xd8, 0xff, 0xe0, seed & 0xff, seed >> 8]);
  return bytes;
}
const file = (seed: number, name = `recibo ${seed}.jpg`, size?: number) => ({ name, bytes: photo(seed, size), width: 1200, height: 900 });

async function setup() {
  h = await createTestCuadra();
  const { cuadra } = h;
  const ws = (await cuadra.workspaces.create({ name: 'Negocio', currency: { code: 'DOP', symbol: 'RD$', minorDigits: 2 } })).value;
  const cash = (await cuadra.accounts.create({ workspaceId: ws.id, name: 'Caja', type: 'cash' })).value;
  const bank = (await cuadra.accounts.create({ workspaceId: ws.id, name: 'Banco', type: 'bank' })).value;
  const spend = async (amountMinor = 50_000, date = '2026-06-10') =>
    (await cuadra.transactions.create({ accountId: cash.id, kind: 'expense', amountMinor, date, description: 'Compra' })).value;
  return { h, cuadra, ws, cash, bank, spend, files: cuadra.attachments };
}

describe('adjuntar', () => {
  it('guarda, lista sin contenido y devuelve los mismos bytes', async () => {
    const { files, spend, cuadra, ws } = await setup();
    const t = await spend();
    const m = await files.add(t.id, [file(1, 'C:\\fotos\\recibo.HEIC'), { name: 'factura', bytes: new TextEncoder().encode('%PDF-1.7\n...') }]);
    expect(m.value.map((a) => [a.name, a.mime, a.width])).toEqual([['recibo.jpg', 'image/jpeg', 1200], ['factura.pdf', 'application/pdf', null]]);
    expect(await files.list(t.id)).toEqual(m.value);
    const read = await files.read(m.value[0]!.id);
    expect(new Uint8Array(read.bytes)).toEqual(photo(1));
    expect(read.attachment.sha256).toBe(sha256Hex(photo(1)));
    const [entry] = await cuadra.transactions.history(t.id);
    expect(entry).toMatchObject({ action: 'attach', message: 'audit.attachment.add', params: { seq: 1, count: 2, name: 'recibo.jpg' } });
    expect((await cuadra.integrity.verify(ws.id)).ok).toBe(true);
  });

  it('la misma foto no se guarda dos veces, ni en el mismo movimiento ni en otro', async () => {
    const { files, spend, h, ws } = await setup();
    const [a, b] = [await spend(), await spend(20_000)];
    const first = await files.add(a.id, [file(1), file(1, 'otra vez.jpg')]);
    expect(first.value.map((x) => x.id)).toEqual([first.value[0]!.id, first.value[0]!.id]);
    const again = await files.add(a.id, [file(1)]);
    expect(again.auditActionId).toBeNull();
    expect(again.value).toEqual([first.value[0]]);
    await files.add(b.id, [file(1), file(2)]);
    expect([await countRows(h.driver, 'attachments'), await countRows(h.driver, 'attachment_blobs')]).toEqual([3, 2]);
    expect(await files.usage(ws.id)).toEqual({ files: 3, sizeBytes: 1800, removedFiles: 0, removedBytes: 0, storedBytes: 1200 });
    expect(await files.counts([a.id, b.id])).toEqual(new Map([[a.id, 1], [b.id, 2]]));
  });

  it('dice por qué no entra un archivo, y no guarda ninguno de la tanda', async () => {
    const { files, spend, h } = await setup();
    const t = await spend();
    const reasonOf = async (p: Promise<unknown>) => {
      const e = await p.then(() => null, (x: unknown) => x);
      return e instanceof DomainError ? `${e.code}:${String(e.details?.['reason'] ?? '')}` : e;
    };
    const text = (s: string) => ({ name: 'x.jpg', bytes: new TextEncoder().encode(s) });
    expect(await reasonOf(files.add(t.id, [file(1), text('hola')]))).toBe('attachment_type:');
    expect(await reasonOf(files.add(t.id, [text('')]))).toBe('attachment_type:empty');
    expect(await reasonOf(files.add(t.id, [text('\0\0\0\x18ftypheic')]))).toBe('attachment_type:heic');
    expect(await reasonOf(files.add(t.id, [file(1, 'grande.jpg', MAX_ATTACHMENT_BYTES + 1)]))).toBe('attachment_too_large:file');
    expect(await reasonOf(files.add(t.id, Array.from({ length: MAX_MOVEMENT_ATTACHMENTS + 1 }, (_, i) => file(i))))).toBe('attachment_too_large:count');
    expect(await reasonOf(files.add('no-existe', [file(1)]))).toBe('not_found:');
    expect(await countRows(h.driver, 'attachment_blobs')).toBe(0);
  });

  it('entre todos no pasan del tope por movimiento', async () => {
    const { files, spend } = await setup();
    const t = await spend();
    const big = [1, 2, 3, 4].map((n) => file(n, `${n}.jpg`, MAX_ATTACHMENT_BYTES));
    await files.add(t.id, big);
    expect(await codeOf(files.add(t.id, [file(9)]))).toBe('attachment_too_large');
    // Lo quitado no cuenta; recuperarlo, sí.
    const gone = (await files.list(t.id))[0]!;
    await files.remove(gone.id);
    await files.add(t.id, [file(9)]);
    expect(await codeOf(files.restore(gone.id))).toBe('attachment_too_large');
  }, 30_000);

  it('un dispositivo sin espacio lo dice', async () => {
    const { files, spend, h } = await setup();
    const t = await spend();
    const pages = await h.driver.get<{ page_count: number }>('PRAGMA page_count');
    await h.driver.exec(`PRAGMA max_page_count = ${pages!.page_count + 5}`);
    const error = await files.add(t.id, [file(1, 'foto.jpg', 400_000)]).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'attachment_too_large', details: { reason: 'storage' } });
    expect(await files.list(t.id)).toEqual([]);
  });
});

describe('quitar y recuperar', () => {
  it('quitar oculta, no borra, y añadirla otra vez la recupera', async () => {
    const { files, spend, cuadra, ws, h } = await setup();
    const t = await spend();
    const a = (await files.add(t.id, [file(1)])).value[0]!;
    const gone = (await files.remove(a.id)).value;
    expect(gone.removedAt).not.toBeNull();
    expect((await files.remove(a.id)).auditActionId).toBeNull();
    expect(await files.list(t.id)).toEqual([]);
    expect(await files.list(t.id, { includeRemoved: true })).toEqual([gone]);
    expect((await files.read(a.id)).bytes.length).toBe(600);
    expect(await files.usage()).toMatchObject({ files: 0, removedFiles: 1, storedBytes: 600 });
    expect((await files.restore(a.id)).value).toEqual(a);
    await files.remove(a.id);
    expect((await files.add(t.id, [file(1)])).value).toEqual([a]);
    expect(await countRows(h.driver, 'attachments')).toBe(1);
    expect((await cuadra.transactions.history(t.id)).map((e) => e.message)).toEqual([
      'audit.attachment.add', 'audit.attachment.remove', 'audit.attachment.restore', 'audit.attachment.remove', 'audit.attachment.add', 'audit.tx.create',
    ]);
    expect((await cuadra.integrity.verify(ws.id)).ok).toBe(true);
  });

  it('en un periodo cerrado se añade el recibo que faltaba, pero no se quita', async () => {
    const { files, spend, cuadra, ws } = await setup();
    const t = await spend(50_000, '2026-05-10');
    await cuadra.closings.close(ws.id, { throughDate: '2026-05-31' });
    const a = (await files.add(t.id, [file(1)])).value[0]!;
    expect(await codeOf(files.remove(a.id))).toBe('period_closed');
    expect((await cuadra.integrity.verify(ws.id)).ok).toBe(true);
  });

  it('a un movimiento anulado no se le añade; lo que tenía se sigue viendo', async () => {
    const { files, spend, cuadra } = await setup();
    const t = await spend();
    await files.add(t.id, [file(1)]);
    await cuadra.transactions.void(t.id);
    expect(await codeOf(files.add(t.id, [file(2)]))).toBe('already_voided');
    expect(await files.list(t.id)).toHaveLength(1);
  });
});

describe('movimientos que van juntos', () => {
  it('en una compra dividida la foto es del recibo: queda en la primera parte y se ve desde todas', async () => {
    const { files, spend, cuadra, ws } = await setup();
    const t = await spend();
    const own = (await files.add(t.id, [file(1)])).value[0]!;
    const receipt = (await cuadra.transactions.split(t.id, { parts: [{ amountMinor: 30_000 }, { amountMinor: 20_000 }] })).value;
    const second = receipt.parts[1]!.id;
    const other = (await files.add(second, [file(2)])).value[0]!;
    expect(other.transactionId).toBe(t.id);
    for (const id of [t.id, second]) expect((await files.list(id)).map((a) => a.id)).toEqual([own.id, other.id]);
    expect(await files.counts([t.id, second])).toEqual(new Map([[t.id, 2], [second, 2]]));
    expect((await files.add(second, [file(1)])).auditActionId).toBeNull();
    await cuadra.transactions.unsplit(second);
    expect(await files.list(t.id)).toHaveLength(2);
    expect((await cuadra.integrity.verify(ws.id)).ok).toBe(true);
  });

  it('en una transferencia se ve desde los dos lados', async () => {
    const { files, cuadra, cash, bank } = await setup();
    const tr = (await cuadra.transactions.createTransfer({
      fromAccountId: cash.id, toAccountId: bank.id, amountMinor: 10_000, date: '2026-06-10', description: 'Depósito',
    })).value;
    const a = (await files.add(tr.in.id, [file(1)])).value[0]!;
    expect(a.transactionId).toBe(tr.out.id);
    expect(await files.list(tr.in.id)).toEqual(await files.list(tr.out.id));
  });
});

describe('verificación', () => {
  const tamper = (h: TestCuadra, sql: string[]) =>
    h.driver.transaction(async (tx) => {
      for (const s of sql) await tx.run(s);
    });
  const codes = async (cuadra: TestCuadra['cuadra'], ws: Id) => (await cuadra.integrity.verify(ws)).problems.map((p) => p.code);

  it('comprueba el contenido de cada foto contra su huella, con progreso', async () => {
    const { files, spend, cuadra, ws, h } = await setup();
    const t = await spend();
    const [a] = (await files.add(t.id, [file(1), file(2), file(3)])).value;
    const seen: number[] = [];
    const report = await cuadra.integrity.verify(ws.id, { onProgress: (p) => seen.push(p.done / p.total) });
    expect(report).toMatchObject({ ok: true, attachments: 3 });
    expect(seen).toEqual([...seen].sort((x, y) => x - y));
    expect(seen.at(-1)).toBe(1);
    expect(seen.length).toBeGreaterThan(4);

    await tamper(h, ['DROP TRIGGER attachment_blobs_no_update', `UPDATE attachment_blobs SET bytes = x'ffd8ff00' WHERE sha256 = '${a!.sha256}'`]);
    const bad = await cuadra.integrity.verify(ws.id);
    expect(bad.problems).toEqual([{ code: 'attachment_changed', attachmentId: a!.id, transactionId: t.id }]);
  });

  it('nota una foto ocultada, cambiada de nombre, colada o borrada por fuera', async () => {
    const { files, spend, cuadra, ws, h } = await setup();
    const t = await spend();
    const [a, b] = (await files.add(t.id, [file(1), file(2)])).value;
    await tamper(h, [`UPDATE attachments SET removed_at = '2026-06-15T00:00:00.000Z' WHERE id = '${a!.id}'`]);
    expect(await codes(cuadra, ws.id)).toEqual(['attachment_changed']);
    await tamper(h, [`UPDATE attachments SET removed_at = NULL WHERE id = '${a!.id}'`, `UPDATE attachments SET name = 'otro.jpg' WHERE id = '${b!.id}'`]);
    expect(await codes(cuadra, ws.id)).toEqual(['attachment_changed']);
    await tamper(h, [
      `UPDATE attachments SET name = '${b!.name}' WHERE id = '${b!.id}'`,
      `INSERT INTO attachments (id, workspace_id, transaction_id, sha256, name, mime, size, created_at)
       SELECT 'colada', workspace_id, transaction_id, sha256, name, mime, size, created_at FROM attachments WHERE id = '${a!.id}'`,
    ]);
    expect(await codes(cuadra, ws.id)).toEqual(['attachment_changed']);
    await tamper(h, ['DROP TRIGGER no_delete_attachments', `DELETE FROM attachments WHERE id IN ('colada', '${a!.id}')`]);
    expect((await cuadra.integrity.verify(ws.id)).problems).toEqual([{ code: 'attachment_missing', attachmentId: a!.id }]);
  });

  it('cancelar a mitad de las fotos corta ahí', async () => {
    const { files, spend, cuadra, ws } = await setup();
    const t = await spend();
    await files.add(t.id, [file(1), file(2), file(3)]);
    const stop = new AbortController();
    let calls = 0;
    const run = cuadra.integrity.verify(ws.id, {
      signal: stop.signal,
      onProgress: () => {
        if (++calls === 5) stop.abort(new Error('ya no'));
      },
    });
    await expect(run).rejects.toThrow('ya no');
  });

  it('un espacio importado conserva sus fotos y su verificación', async () => {
    const { files, spend, cuadra, ws } = await setup();
    const t = await spend();
    const [, b] = (await files.add(t.id, [file(1), file(2)])).value;
    await files.remove(b!.id);
    const out = await cuadra.backup.export({ scope: 'workspace', workspaceId: ws.id });
    const copy = (await cuadra.backup.importWorkspace(out.text, ws.id)).value;
    expect(await cuadra.integrity.verify(copy.id)).toMatchObject({ ok: true, attachments: 2, problems: [] });
    expect(await files.usage(copy.id)).toMatchObject({ files: 1, removedFiles: 1 });
    expect(await files.usage()).toMatchObject({ files: 2, storedBytes: 1200 });
  });
});
