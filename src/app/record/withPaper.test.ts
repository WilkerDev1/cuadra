import { beforeEach, describe, expect, it } from 'vitest';
import { JPG } from '../../core/compose.testkit';
import { fiscalKit, OWN, type FiscalKit } from '../../test/fiscalKit';
import { backWithEcf, ecfAmong } from './ecfPhoto';
import { atOnce, BadPaper, readyPaper } from './withPaper';

const LINK = `https://ecf.dgii.gov.do/ecf/ConsultaTimbre?RncEmisor=999000012&RncComprador=${OWN}&ENCF=E310000000001&FechaEmision=05-06-2026&MontoTotal=11800.00&FechaFirma=05-06-2026%2010:00:00&CodigoSeguridad=abc123`;
const photo = [{ name: 'factura.jpg', bytes: JPG(1) }];

/** La hora y cuántos anulados hay quedan dichos para siempre: no son dinero. */
const withoutTraces = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, v: unknown) => (key === 'generatedAt' || key === 'voidedCount' ? undefined : v)));

let k: FiscalKit;
let who: string;
beforeEach(async () => {
  k = await fiscalKit();
  who = await k.contact('Almacén Ficticio');
});

const clean = async () => expect(await k.cuadra.integrity.verify(k.ws)).toMatchObject({ ok: true, problems: [] });
const history = async (group: string) => (await k.cuadra.audit.list(k.ws, { group })).items;
/** Lo que la persona ve: saldos, informe, impuestos del mes, comprobantes, adjuntos y el RNC de la ficha. */
const seen = async () => ({
  balances: (await k.cuadra.accounts.list(k.ws)).map((a) => a.balanceMinor),
  report: withoutTraces(await k.cuadra.reports.build(k.ws, k.cuadra.reports.preset('detailed', { from: '2026-06-01', to: '2026-06-30' }))),
  taxes: await k.cuadra.taxes.position(k.ws, '2026-06'),
  // El comprobante de algo anulado se queda escrito, pero no se declara ni impide volver a anotar la factura.
  declared: (await k.cuadra.fiscal.month(k.ws, '2026-06')).obligations.map((o) => [o.key, o.figures]),
  known: (await ecfAmong(k.cuadra, k.ws, [LINK]))!.known,
  // Lo quitado se guarda (nada se borra): se compara lo que se ve.
  files: (({ files, sizeBytes }) => ({ files, sizeBytes }))(await k.cuadra.attachments.usage()),
  taxId: (await k.cuadra.contacts.get(who)).taxId,
});

/** Como Nuevo: el número va en su campo, y al guardar entran el movimiento, la foto y los datos de la factura. */
const record = async (files = photo) => {
  const reading = (await ecfAmong(k.cuadra, k.ws, [LINK]))!;
  return atOnce(k.cuadra, k.ws, async (c) => {
    const { value } = await c.transactions.create({
      accountId: k.acc['banco']!, kind: 'expense', amountMinor: 1_180_000, date: '2026-06-05', description: 'Compra de ejemplo',
      values: { [k.field.contact]: { type: 'list', optionId: who }, [k.field.reference]: { type: 'text', value: 'E310000000001' } },
    });
    await c.attachments.add(value.id, files);
    await backWithEcf(c, value.id, reading, { contactId: who });
    return value.id;
  });
};

describe('lo que se anota con su papel entra de una vez', () => {
  it('va en un grupo, y deshacerlo devuelve saldos, informe, impuestos y archivos a como estaban', async () => {
    const before = await seen();
    const { group, result: id } = (await record()).value;
    expect((await history(group)).map((e) => e.message)).toContain('audit.attachment.add');
    expect((await history(group)).map((e) => e.message)).toContain('audit.tx.create');
    expect(await k.cuadra.attachments.list(id)).toHaveLength(1);
    expect((await k.cuadra.contacts.get(who)).taxId).toEqual({ kind: 'rnc', value: '999000012' });

    await k.cuadra.undo.group(null, k.ws, group);
    expect(await seen()).toEqual(before);
    expect(await k.cuadra.attachments.list(id)).toEqual([]);
    expect((await k.cuadra.transactions.get(id)).status).toBe('voided');
    await clean();
  });

  it('si el archivo no entra, no queda ni el movimiento', async () => {
    const before = await seen();
    const count = (await k.cuadra.audit.list(k.ws, {})).items.length;
    await expect(record([{ name: 'raro.bin', bytes: Uint8Array.from([1, 2, 3]) }])).rejects.toMatchObject({ code: 'attachment_type' });
    expect(await seen()).toEqual(before);
    expect((await k.cuadra.audit.list(k.ws, {})).items).toHaveLength(count);
    await clean();
  });

  it('si la factura no se le puede poner, tampoco quedan el movimiento ni la foto', async () => {
    const before = await seen();
    await expect(
      atOnce(k.cuadra, k.ws, async (c) => {
        const { value } = await c.transactions.create({ accountId: k.acc['banco']!, kind: 'expense', amountMinor: 100, date: '2026-06-05', description: 'x' });
        await c.attachments.add(value.id, photo);
        await c.vouchers.attach({ transactionId: value.id }, { number: 'no es un número' });
      }),
    ).rejects.toThrow();
    expect(await seen()).toEqual(before);
    await clean();
  });

  it('lo que llega tarde se suma al mismo grupo, y el mismo «Deshacer» se lo lleva', async () => {
    const before = await seen();
    const reading = (await ecfAmong(k.cuadra, k.ws, [LINK]))!;
    const first = (
      await atOnce(k.cuadra, k.ws, async (c) => {
        const { value } = await c.transactions.create({ accountId: k.acc['banco']!, kind: 'expense', amountMinor: 1_180_000, date: '2026-06-05', description: 'Compra de ejemplo', values: { [k.field.contact]: { type: 'list', optionId: who } } });
        await c.attachments.add(value.id, photo);
        return value.id;
      })
    ).value;
    const late = (await atOnce(k.cuadra, k.ws, (c) => backWithEcf(c, first.result, reading, { contactId: who }), first.group)).value;
    expect(late.group).toBe(first.group);

    await k.cuadra.undo.group(null, k.ws, first.group);
    expect(await seen()).toEqual(before);
    await clean();
  });
});

describe('dejar el papel listo', () => {
  const file = (name: string) => new File([Uint8Array.from([1])], name);

  it('se prepara una sola vez, y de uno en uno', async () => {
    const calls: string[] = [];
    const prepare = async (f: File) => {
      calls.push(f.name);
      await Promise.resolve();
      calls.push(`fin ${f.name}`);
      return { name: f.name, bytes: new Uint8Array(1) };
    };
    const [a, b] = [file('a'), file('b')];
    await Promise.all([readyPaper(a, prepare), readyPaper(b, prepare), readyPaper(a, prepare)]);
    expect(calls).toEqual(['a', 'fin a', 'b', 'fin b']);
  });

  it('lo que no sirve se dice con su nombre, y se vuelve a intentar', async () => {
    const bad = file('rara.heic');
    let tries = 0;
    const prepare = () => {
      tries += 1;
      return Promise.reject(new Error('no'));
    };
    await expect(readyPaper(bad, prepare)).rejects.toBeInstanceOf(BadPaper);
    await expect(readyPaper(bad, prepare)).rejects.toMatchObject({ file: 'rara.heic' });
    expect(tries).toBe(2);
  });
});

describe('«Anotar varios» con fotos', () => {
  /** Como la hoja: el lote, y detrás la foto de cada fila que la tiene. */
  const save = (rows: number[], batchId?: string) =>
    atOnce(k.cuadra, k.ws, async (c) => {
      const { value } = await c.batches.save({
        workspaceId: k.ws, accountId: k.acc['banco']!, kind: 'expense', date: '2026-06-05', label: 'Del día', acceptControlMismatch: true,
        rows: rows.map((amount) => ({ amount, description: `Fila ${amount}` })), ...(batchId === undefined ? {} : { batchId }),
      });
      if (value.status !== 'saved') throw new Error(value.status);
      for (const [n, id] of value.ids.entries()) await c.attachments.add(id, [{ name: `${n}.jpg`, bytes: JPG(rows[n]!) }]);
      return value;
    });

  it('es un grupo, y deshacerlo quita las filas y sus fotos', async () => {
    const before = await seen();
    const { group } = (await save([1, 2])).value;
    expect((await history(group)).map((e) => e.message).sort()).toEqual(['audit.attachment.add', 'audit.attachment.add', 'audit.batch.capture']);
    await k.cuadra.undo.group(null, k.ws, group);
    expect(await seen()).toEqual(before);
    await clean();
  });

  it('completar el lote después no impide deshacer lo primero, y cada uno se lleva lo suyo', async () => {
    const before = await seen();
    const first = (await save([1])).value;
    const second = (await save([2], first.result.batchId)).value;
    await k.cuadra.undo.group(null, k.ws, first.group);
    expect((await seen()).files.files).toBe(1);
    await k.cuadra.undo.group(null, k.ws, second.group);
    expect(await seen()).toEqual(before);
    await clean();
  });
});
