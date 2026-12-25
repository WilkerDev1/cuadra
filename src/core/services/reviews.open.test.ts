// Abrir el libro de un cliente conservando sus ids: la copia es la misma cosa (huella y códigos), se sabe que es una
// copia, y uno más nuevo la pone al día sin duplicarla ni perder lo que aún no se devolvió.
import { rewriteBackup } from '../../test/backups';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createZipWriter } from '../archive/zip';
import { codeOf, countRows } from './movements.testkit';
import { twoBooks, type TwoBooks } from './reviews.testkit';

let b: TwoBooks;
beforeEach(async () => {
  b = await twoBooks();
});
afterEach(() => b.close());

const reviews = () => b.office.cuadra.reviews;

describe('la primera vez', () => {
  it('entra entero, con los mismos ids: misma huella, misma cadena y sus códigos verifican', async () => {
    const closing = (await b.client.cuadra.closings.close(b.ws, { throughDate: '2026-05-31' })).value;
    const before = await b.verify(b.client);
    const check = await reviews().checkBook(await b.book());
    expect(check).toMatchObject({ workspaceId: b.ws, name: 'Colmado Ejemplo', status: 'new', verified: true, pending: 0, lost: [], transactions: 6 });
    expect(await countRows(b.office.driver, 'workspaces')).toBe(0);

    expect(await b.send()).toMatchObject({ status: 'new', reapplied: 0, clashes: [], copy: null });
    const after = await b.verify(b.office);
    expect(after).toMatchObject({ ok: true, fingerprint: before.fingerprint, head: before.head });
    expect((await b.office.cuadra.transactions.get(b.tx.luz)).description).toBe('Pago Edesur');
    expect((await b.office.cuadra.integrity.verifyCode(closing.code!)).status).toBe('match');
    // Que se abrió consta en este equipo, no en el libro del cliente.
    expect((await b.office.cuadra.integrity.verify(null)).ok).toBe(true);
  });

  it('se sabe que es una copia; un espacio propio no lo es', async () => {
    await b.send();
    const own = (await b.office.cuadra.workspaces.create({ name: 'Mi despacho' })).value.id;
    expect(await reviews().copyOf(b.ws)).toEqual({ workspaceId: b.ws, receivedAt: '2026-06-15T12:00:00.000Z', bookAt: '2026-06-15T12:00:00.000Z', verified: true, returns: [], unsent: false });
    expect(await reviews().copyOf(own)).toBeNull();
    expect((await reviews().copies()).map((c) => c.workspaceId)).toEqual([b.ws]);
  });

  it('sabe si hay algo sin devolver: tras un cambio sí, tras devolverlo no', async () => {
    await b.send();
    const unsent = async () => (await reviews().copyOf(b.ws))!.unsent;
    expect(await unsent()).toBe(false);
    await b.office.cuadra.transactions.update(b.tx.luz, { description: 'Edesur, mayo' });
    expect(await unsent()).toBe(true);
    await reviews().export(b.ws, { from: 'Oficina Ejemplo', period: '2026-05' });
    expect(await unsent()).toBe(false);
    await b.office.cuadra.questions.ask({ workspaceId: b.ws, transactionIds: [b.tx.luz], text: '¿De qué fue esto?' });
    expect(await unsent()).toBe(true);
  });

  it('convive con otros libros del contador y no los toca', async () => {
    const own = (await b.office.cuadra.workspaces.create({ name: 'Mi despacho' })).value.id;
    const account = (await b.office.cuadra.accounts.create({ workspaceId: own, name: 'Caja', type: 'cash' })).value.id;
    await b.office.cuadra.transactions.create({ accountId: account, kind: 'income', amountMinor: 5, date: '2026-06-01', description: 'Iguala' });
    const before = await b.office.cuadra.integrity.verify(own);
    await b.send();
    expect(await b.office.cuadra.integrity.verify(own)).toMatchObject({ ok: true, fingerprint: before.fingerprint, head: before.head });
  });

  it('un respaldo de todo sirve diciendo cuál; cifrado, con su contraseña', async () => {
    await b.client.cuadra.workspaces.create({ name: 'Casa' });
    const all = (await b.client.cuadra.backup.export({ scope: 'all', password: 'clave del libro' })).blob;
    expect(await reviews().kindOf(all)).toBe('locked');
    expect(await reviews().kindOf(all, { password: 'clave del libro' })).toBe('backup');
    expect(await codeOf(reviews().openBook(all))).toBe('password_required');
    expect(await codeOf(reviews().openBook(all, { password: 'otra' }))).toBe('wrong_password');
    expect(await codeOf(reviews().openBook(all, { password: 'clave del libro' }))).toBe('not_found');
    await reviews().openBook(all, { password: 'clave del libro', workspaceId: b.ws });
    expect(await countRows(b.office.driver, 'workspaces')).toBe(1);
    expect((await b.verify(b.office)).ok).toBe(true);
  });

  it('un ZIP cualquiera no es un respaldo; el de Cuadra lo es aunque alguien lo haya vuelto a comprimir', async () => {
    const zip = async (name: string) => {
      const parts: Uint8Array[] = [];
      const writer = createZipWriter(async (bytes) => void parts.push(bytes), new Date('2026-06-15T12:00:00Z'));
      await writer.add(name, [new TextEncoder().encode('{}')]);
      await writer.finish();
      return new Blob(parts as BlobPart[]);
    };
    expect(await reviews().kindOf(await b.book())).toBe('backup');
    expect(await reviews().kindOf(await zip('libro.json'))).toBe('backup');
    expect(await reviews().kindOf(await zip('fotos de la boda.txt'))).toBe('unknown');
  });

  it('un libro tocado por fuera se abre, y se dice', async () => {
    await b.client.driver.exec("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', 'true', '2026-06-15')");
    await b.client.driver.run('UPDATE transactions SET amount_minor = 1 WHERE id = ?', [b.tx.luz]);
    await b.client.driver.exec("DELETE FROM settings WHERE key = 'sys.maintenance'");
    expect(await b.send()).toMatchObject({ status: 'new', verified: false });
    expect((await reviews().copyOf(b.ws))!.verified).toBe(false);
  });

  it('no toma por copia un libro que ya es de este equipo', async () => {
    expect(await codeOf(b.client.cuadra.reviews.openBook(await b.book()))).toBe('book_is_yours');
  });
});

describe('las siguientes', () => {
  it('el mismo archivo otra vez no hace nada', async () => {
    const book = await b.book();
    await reviews().openBook(book);
    const actions = await countRows(b.office.driver, 'audit_log');
    expect(await reviews().openBook(book)).toMatchObject({ status: 'same' });
    expect(await countRows(b.office.driver, 'audit_log')).toBe(actions);
  });

  it('uno más nuevo sustituye al que había, con copia automática, sin duplicar el espacio', async () => {
    await b.send();
    const id = (await b.client.cuadra.transactions.create({ accountId: b.cash, kind: 'income', amountMinor: 700, date: '2026-06-14', description: 'Venta' })).value.id;
    await b.client.cuadra.transactions.update(b.tx.agua, { values: b.cat('Agua') });
    const out = await b.send();
    expect(out).toMatchObject({ status: 'newer', pending: 0, reapplied: 0, lost: [] });
    expect(out.copy).toMatchObject({ reason: 'review', workspaces: 1 });
    expect(await b.office.cuadra.backup.copies()).toEqual([out.copy]);
    expect(await countRows(b.office.driver, 'workspaces')).toBe(1);
    expect((await b.office.cuadra.transactions.get(id)).amountMinor).toBe(700);
    const [client, office] = [await b.verify(b.client), await b.verify(b.office)];
    expect(office).toMatchObject({ ok: true, fingerprint: client.fingerprint, head: client.head });
  });

  it('uno más viejo no pisa la copia; uno de otro historial tampoco', async () => {
    const old = await b.book();
    await b.client.cuadra.transactions.void(b.tx.raro);
    await b.send();
    expect(await codeOf(reviews().openBook(old))).toBe('book_older');

    // El cliente restaura el respaldo viejo y sigue por otro camino.
    await b.client.cuadra.backup.restoreAll(await rewriteBackup(old, (f) => { f.scope = 'all'; }), { confirm: true });
    await b.client.cuadra.transactions.update(b.tx.luz, { notes: 'otra rama' });
    await b.client.cuadra.transactions.update(b.tx.luz, { notes: 'otra rama 2' });
    expect(await codeOf(b.send())).toBe('book_other_history');
    expect((await b.office.cuadra.transactions.get(b.tx.raro)).status).toBe('voided');
  });

  it('lo que no se ha devuelto se vuelve a poner encima; lo que choca queda como lo tiene el cliente', async () => {
    await b.send();
    const o = b.office.cuadra;
    await o.bulk.reclassify({ workspaceId: b.ws, select: { ids: [b.tx.luz, b.tx.agua] }, set: b.cat('Luz') });
    const added = (await o.transactions.create({ accountId: b.bank, kind: 'expense', amountMinor: 1_500, date: '2026-06-10', description: 'Comisión del banco' })).value.id;
    await o.transactions.update(b.tx.raro, { amountMinor: 1 }); // esto no se puede devolver
    // Mientras, el cliente cambia uno de los mismos y anota otros.
    await b.client.cuadra.transactions.update(b.tx.agua, { amountMinor: 46_000 });
    await b.client.cuadra.transactions.create({ accountId: b.bank, kind: 'expense', amountMinor: 99, date: '2026-06-12', description: 'Hielo' });

    const check = await reviews().checkBook(await b.book());
    expect(check).toMatchObject({ status: 'newer', pending: 3, lost: [{ what: 'amount', count: 1, transactionIds: [b.tx.raro] }] });
    const out = await b.send();
    expect(out.reapplied).toBe(2);
    expect(out.clashes).toMatchObject([{ op: 'classify', state: 'conflict', movement: { id: b.tx.agua, amountMinor: 46_000 }, lines: [{ old: null, new: b.opt('Luz') }] }]);
    expect(await b.labelOf(b.office, b.tx.luz)).toBe('Luz');
    expect(await b.labelOf(b.office, b.tx.agua)).toBeNull();
    // El suyo conserva el id; el número lo da la cuenta, detrás de lo nuevo del cliente.
    expect(await o.transactions.get(added)).toMatchObject({ amountMinor: 1_500, seq: 8 });
    expect((await b.verify(b.office)).ok).toBe(true);
    // Y sigue siendo devolvible.
    expect((await reviews().draft(b.ws)).proposals.map((p) => p.op).sort()).toEqual(['add', 'classify']);
  });
});

it('sin fotos el libro pesa menos y se abre igual', async () => {
  const bytes = new Uint8Array(3_000).fill(7);
  const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (x) => x.toString(16).padStart(2, '0')).join('');
  await b.client.driver.run('INSERT INTO attachment_blobs (sha256, bytes) VALUES (?, ?)', [sha, bytes]);
  await b.client.driver.run(
    "INSERT INTO attachments (id, workspace_id, transaction_id, sha256, name, mime, size, width, height, removed_at, created_at) VALUES (?, ?, ?, ?, 'recibo.jpg', 'image/jpeg', 3000, 10, 10, NULL, '2026-06-10T00:00:00.000Z')",
    [b.client.ids.next(), b.ws, b.tx.luz, sha],
  );
  const send = (photos: boolean) => b.client.cuadra.backup.export({ scope: 'workspace', workspaceId: b.ws, photos });
  const [whole, light] = [await send(true), await send(false)];
  expect([whole.counts.attachments, light.counts.attachments, light.counts.attachment_blobs]).toEqual([1, 0, 0]);
  expect(light.bytes).toBeLessThan(whole.bytes - 3_000);
  await b.office.cuadra.reviews.openBook(light.blob);
  expect((await b.verify(b.office)).ok).toBe(true);
});
