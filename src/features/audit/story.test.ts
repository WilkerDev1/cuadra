import { describe, expect, it } from 'vitest';
import type { AuditEntry } from '../../core';
import { t as translate } from '../../i18n';
import { dictionary } from '../../i18n/es';
import { createTestCuadra } from '../../test/harness';
import { fromChange } from '../../app/data/changes';
import { changedSince, entryParts, newsLines, says } from './model';
import { mergeChanges } from '../../app/data/fold';
import { entriesOf, flatten, tell, undoOffer } from './story';

let n = 0;
/** `at`: segundos antes de las 12. */
const entry = (at: number, over: Partial<AuditEntry> = {}): AuditEntry => ({
  id: `e${(n += 1)}`, workspaceId: 'w', at: new Date(Date.UTC(2026, 10, 26, 16) - at * 1000).toISOString(), action: 'edit', entityType: 'transaction', entityId: 'tx1', accountId: 'a1', batchId: null,
  message: 'audit.tx.edit', params: { seq: 12, description: 'Cemento' }, changes: [], ...over,
});
const amount = (old: number, now: number) => [{ entityId: 'tx1', path: 'amount_minor', old, new: now }];
const schedule = (at: number, id: string) => entry(at, { action: 'create', entityType: 'schedule', entityId: id, message: 'audit.schedule.create', params: { description: id } });

describe('lo mismo editado varias veces seguidas es una edición', () => {
  it('con el antes de la primera y el después de la última', () => {
    const [story, ...rest] = tell([entry(0, { changes: amount(300, 400) }), entry(25, { changes: amount(200, 300) }), entry(55, { changes: amount(100, 200) })]);
    expect(rest).toEqual([]);
    expect(story).toMatchObject({ times: 3, parts: [] });
    expect(story!.head.changes).toEqual(amount(100, 400));
  });

  it('un dato que volvió a su sitio no cambió', () => {
    expect(mergeChanges(amount(200, 100), amount(100, 200))).toEqual([]);
    expect(mergeChanges([{ entityId: 'tx1', path: 'date', old: 'a', new: 'b' }], amount(1, 2)).map((c) => c.path)).toEqual(['amount_minor', 'date']);
  });

  it('aunque entre medias se tocara otra; pasado un minuto, son dos', () => {
    expect(tell([entry(0), entry(10, { entityId: 'otro' }), entry(20)]).map((s) => s.times)).toEqual([2, 1]);
    expect(tell([entry(0), entry(61)])).toHaveLength(2);
  });

  it('el rato se cuenta desde la última: veinte seguidas no acaban en una entrada sin cambios', () => {
    const run = Array.from({ length: 20 }, (_, i) => entry(i * 55, { changes: i % 2 === 0 ? amount(200, 100) : amount(100, 200) }));
    const stories = tell(run);
    expect(stories.length).toBeGreaterThan(1);
    expect(stories.every((s) => s.head.changes.length > 0)).toBe(true);
    expect(stories.reduce((n, s) => n + s.times, 0)).toBe(20);
  });

  it('no se junta por encima de anular y restaurar la misma cosa', () => {
    const story = tell([
      entry(0, { changes: amount(900, 500) }),
      entry(5, { action: 'restore', message: 'audit.tx.restore' }),
      entry(10, { action: 'void', message: 'audit.tx.void' }),
      entry(15, { changes: amount(100, 900) }),
    ]);
    expect(story.map((s) => [s.head.action, s.times])).toEqual([['edit', 1], ['restore', 1], ['void', 1], ['edit', 1]]);
  });

  it('anular y restaurar no se juntan: son dos hechos', () => {
    const story = tell([entry(0, { action: 'restore', message: 'audit.tx.restore' }), entry(5, { action: 'void', message: 'audit.tx.void' })]);
    expect(story.map((s) => s.head.action)).toEqual(['restore', 'void']);
  });

  it('lo que se le suma a una misma cosa no es corregirla: seis abonos son seis', () => {
    const link = (at: number) => entry(at, { entityType: 'debt', entityId: 'd1', message: 'audit.debt.link_payment', params: { name: 'Nevera', seq: at } });
    expect(tell([link(0), link(20), link(40)])).toHaveLength(3);
    // En el mismo gesto sí van juntos, con sus partes para verlos.
    expect(tell([link(0), link(0), link(1)]).map((s) => s.parts.length)).toEqual([3]);
  });

  it('empezar y emitir una factura en el acto es haberla emitido', () => {
    const invoice = (at: number, action: 'issue' | 'create') => entry(at, { action, entityType: 'invoice', entityId: 'i1', message: `audit.invoice.${action}`, params: { name: 'María', number: 3 } });
    expect(tell([invoice(0, 'issue'), invoice(30, 'create')]).map((s) => s.head.action)).toEqual(['issue']);
    expect(tell([invoice(0, 'issue'), invoice(3600, 'create')])).toHaveLength(2);
  });

  it('el motivo escrito al anular es parte de la anulación', () => {
    const reason = [{ entityId: 'tx1', path: 'void_reason', old: null, new: 'Repetido' }];
    const [story, ...rest] = tell([entry(0, { message: 'audit.tx.void_reason', changes: reason }), entry(9, { action: 'void', message: 'audit.tx.void' })]);
    expect(rest).toEqual([]);
    expect(story!.head).toMatchObject({ action: 'void', changes: reason });
  });
});

describe('lo hecho de una vez es una entrada que se despliega', () => {
  it('lo mismo a varias cosas se junta donde estaba la primera, aunque venga mezclado', () => {
    const other = entry(0, { action: 'create', entityType: 'debt', entityId: 'd1', message: 'audit.debt.create', params: { name: 'Julio' } });
    const stories = tell([schedule(0, 'Luz'), other, schedule(0, 'Agua'), schedule(1, 'Renta')]);
    expect(stories.map((s) => s.parts.map((p) => p.head.entityId))).toEqual([['Luz', 'Agua', 'Renta'], []]);
  });

  it('lo que se deshace entero nunca queda dentro de un grupo, donde no habría cómo deshacerlo', () => {
    const many = (at: number) => entry(at, { action: 'create', entityType: 'schedule', entityId: `s${at}`, message: 'audit.schedule.post_many', params: { count: 3 } });
    const stories = tell([many(0), schedule(0, 'Luz'), many(1), schedule(1, 'Agua')]);
    expect(stories.map((s) => [s.head.message, s.parts.length])).toEqual([
      ['audit.schedule.post_many', 0],
      ['audit.schedule.create', 2],
      ['audit.schedule.post_many', 0],
    ]);
  });

  it('hecho a mano, con segundos de por medio, cada cosa es la suya', () => {
    expect(tell([schedule(0, 'Luz'), schedule(5, 'Agua')])).toHaveLength(2);
  });

  it('lo que un asistente hizo de una vez va junto aunque sean cosas distintas, y sin mezclarse con lo de la persona', () => {
    const own = { group: 'g1', author: { via: 'assistant', client: 'Claude', model: null } } as const;
    const stories = tell([
      entry(0, { changes: amount(200, 300) }),
      entry(1, { ...own, changes: amount(100, 200) }),
      entry(1, { ...own, action: 'create', entityType: 'debt', entityId: 'd1', message: 'audit.debt.create' }),
      // Aunque tardara: es el mismo grupo.
      entry(9, { ...own, action: 'create', entityType: 'schedule', entityId: 's1', message: 'audit.schedule.create' }),
      entry(10, { changes: amount(50, 100) }),
    ]);
    expect(stories.map((s) => entriesOf(s).map((e) => e.entityId))).toEqual([['tx1'], ['tx1', 'd1', 's1'], ['tx1']]);
    expect(stories[1]!.head.author?.client).toBe('Claude');
    // Desplegado, cada parte dice qué se le hizo: arriba no cabe una frase para todas.
    expect(flatten(stories, new Set([stories[1]!.key])).flatMap((i) => (i.type === 'part' ? [i.said] : []))).toEqual([false, false, false]);
  });

  it('desplegada, sus partes van debajo y dentro de su día', () => {
    const stories = tell([schedule(0, 'Luz'), schedule(0, 'Agua'), entry(86_400)]);
    expect(flatten(stories, new Set()).map((i) => i.type)).toEqual(['day', 'story', 'day', 'story']);
    expect(flatten(stories, new Set([stories[0]!.key])).map((i) => i.type)).toEqual(['day', 'story', 'part', 'part', 'day', 'story']);
  });

  it('nada se pierde ni cambia de orden: cada entrada está en una historia y solo en una', async () => {
    const h = await createTestCuadra();
    const { id } = (await h.cuadra.demo.seed('despacho')).value.workspace;
    const { items } = await h.cuadra.audit.list(id, { limit: 500 });
    const stories = tell(items);
    expect(stories.length).toBeLessThan(items.length);
    expect(stories.reduce((sum, s) => sum + s.times, 0)).toBe(items.length);
    const at = stories.map((s) => s.head.at);
    expect(at).toEqual([...at].sort().reverse());
    await h.driver.close();
  }, 60_000);
});

describe('la frase, en dos: de qué va y qué se le hizo', () => {
  const ctx = { t: (k: string, p?: Record<string, string | number>) => translate(k, p), formatDate: (d: string) => d };
  const parts = (message: string, params: Record<string, unknown>) => entryParts({ action: 'edit', entityType: 'transaction', message, params }, ctx);

  it('el nombre delante si cierra la frase; si no, la frase entera', () => {
    expect(parts('audit.tx.edit', { seq: 12, description: 'Cemento' })).toEqual({ title: 'Cemento', did: 'Se editó el n.º 12' });
    expect(parts('audit.schedule.create', { description: 'Luz' })).toEqual({ title: 'Luz', did: 'Se creó el fijo' });
    expect(parts('audit.contact.edit', { name: 'María' })).toEqual({ title: 'María', did: 'Se cambiaron los datos' });
    expect(parts('audit.batch.capture', { count: 7 })).toEqual({ title: 'Se guardó un lote de 7 movimientos', did: null });
    expect(parts('audit.invoice.void', { number: 5, name: 'María', reason: 'Error' })).toEqual({ title: 'Se anuló la factura n.º 5 de «María»: Error', did: null });
    expect(parts('audit.tx.create', { seq: 3, description: '' })).toEqual({ title: 'Se anotó el n.º 3', did: null });
  });

  it('ningún mensaje se parte dejando una palabra colgando', () => {
    const params = Object.fromEntries(['description', 'memo', 'text', 'name', 'label', 'oldName', 'oldLabel', 'sourceName', 'targetLabel', 'sourceLabel', 'number', 'code', 'reason', 'what', 'answer', 'fieldLabel', 'templateName'].map((k) => [k, `[${k}]`]));
    for (const key of Object.keys(dictionary).filter((k) => k.startsWith('audit.'))) {
      const { title, did } = parts(key, { ...params, seq: 3, count: 2 });
      expect(title, key).not.toBe('');
      if (did !== null) expect(did, key).not.toMatch(/ (de|del|a|al|en|con|para|y|que)$|[«:,]$/);
    }
  });
});

it('un valor ya dicho en la frase no se repite debajo, y un trozo de otro número no cuenta', () => {
  expect(says('Corta el 31 y se paga antes del 20', '20')).toBe(true);
  expect(says('Se cerró hasta el 31 oct 2026', '20')).toBe(false);
  expect(says('Hasta 2026, o el 20', '20')).toBe(true);
  expect(says('Se creó la cuenta «Caja»', 'Caja')).toBe(true);
});

it('lo que la frase ya cuenta no se repite; lo que coincide con el nombre de la cosa, sí se ve', () => {
  const ctx = { t: (k: string, p?: Record<string, string | number>) => translate(k, p), formatMoney: String, formatDate: (d: string) => d, fields: [] };
  const name = (old: string | null, now: string) => [{ entityId: 'x', path: 'name', old, new: now }];
  const said = (over: Partial<AuditEntry>) => newsLines(entry(0, over), ctx).map((l) => [l.old, l.new]);
  expect(said({ message: 'audit.account.rename', entityType: 'account', params: { oldName: 'Caja', name: 'Caja chica' }, changes: name('Caja', 'Caja chica') })).toEqual([]);
  // La nota que dice lo mismo que el concepto es un dato nuevo.
  expect(said({ params: { seq: 12, description: 'Farmacia' }, changes: [{ entityId: 'tx1', path: 'notes', old: null, new: 'Farmacia' }] })).toEqual([[null, 'Farmacia']]);
});

it('de dos notas largas que empiezan igual se enseña desde donde cambian', () => {
  const note = 'Compra de materiales de construcción para la obra de la calle';
  expect(fromChange(`${note} cinco`, `${note} siete`)).toEqual(['…de la calle cinco', '…de la calle siete']);
  expect(fromChange('Luz', 'Luz de marzo')).toEqual(['Luz', 'Luz de marzo']);
});

describe('deshacer un grupo desde el historial', () => {
  async function group(extra: 'nada' | 'algo sin vuelta') {
    const h = await createTestCuadra();
    const c = h.cuadra;
    const ws = (await c.workspaces.create({ name: 'Colmado' })).value.id;
    const caja = (await c.accounts.create({ workspaceId: ws, name: 'Caja', type: 'cash' })).value.id;
    const run = await c.compose(
      { via: 'assistant', client: 'Claude', model: null },
      async (x) => {
        await x.contacts.create({ workspaceId: ws, name: 'Yudelka Ejemplo' });
        for (const description of ['Hielo', 'Arroz']) await x.transactions.create({ accountId: caja, kind: 'expense', amountMinor: 100, date: '2026-06-10', description });
        if (extra !== 'nada') await x.workspaces.update(ws, { name: 'Colmado La Esquina' });
      },
      { workspaceId: ws, mode: 'commit', expect: null },
    );
    if (run.status !== 'committed') throw new Error(run.status);
    const whole = (await c.audit.list(ws, { group: run.group })).items;
    const [onlyContact] = tell(whole.filter((e) => e.entityType !== 'transaction' && e.entityType !== 'workspace'));
    return { c, ws, id: run.group, whole, onlyContact: onlyContact! };
  }

  it('con un filtro, la fila dice cuántos se deshacen de verdad; sin haberlo leído entero no ofrece nada', async () => {
    const g = await group('nada');
    expect(undoOffer(g.onlyContact, undefined)).toBeNull();
    expect(undoOffer(g.onlyContact, g.whole)).toEqual({ how: 'group', all: 3 });
    expect(undoOffer(tell(g.whole)[0]!, g.whole)).toEqual({ how: 'group', all: null });
  });

  it('lo que el filtro esconde también impide deshacer, y se dice por qué', async () => {
    const g = await group('algo sin vuelta');
    expect(undoOffer(g.onlyContact, g.whole)).toEqual({ how: null, why: 'person' });
  });

  it('si algo cambió después, se dice qué y se puede ir a verlo', async () => {
    const g = await group('nada');
    const rice = g.whole.find((e) => e.params?.['description'] === 'Arroz')!;
    await g.c.transactions.update(rice.entityId!, { amountMinor: 250 });
    const error = await g.c.undo.group(null, g.ws, g.id).then(() => null, (e: unknown) => e);
    const what = changedSince(error, g.whole, { t: translate, formatDate: (d) => d }, g.ws);
    expect(what).toMatchObject({ name: 'Arroz', to: expect.stringContaining(rice.entityId!) });
    expect(translate('auditlog.undo.changed', { what: what!.name })).toBe('No se deshizo nada: «Arroz» cambió después.');
  });
});

describe('lo anotado con su papel es una sola cosa', () => {
  const group = 'g1';
  const file = (mime: string) => [{ entityId: 'tx1', path: 'attachment:a1', old: null, new: { mime } }];
  const made = (over: Partial<AuditEntry> = {}) => entry(1, { action: 'create', message: 'audit.tx.create', group, ...over });
  const added = (mime = 'image/jpeg') => entry(0, { action: 'attach', message: 'audit.attachment.add', group, changes: file(mime) });
  const voucher = entry(0, { entityType: 'voucher', entityId: 'v1', message: 'audit.voucher.edit', group });
  const taxId = entry(0, { entityType: 'option', entityId: 'p1', message: 'audit.contact.edit', group, changes: [{ entityId: 'p1', path: 'contact:tax_id', old: null, new: '999000012' }] });

  it('el movimiento, su foto y su factura salen en un renglón, con un solo «Deshacer»', () => {
    const run = [taxId, voucher, added(), made()];
    const [story, ...rest] = tell(run);
    expect(rest).toEqual([]);
    expect(story).toMatchObject({ head: { message: 'audit.tx.create' }, parts: [], paper: { what: 'invoice', n: 1 } });
    expect(undoOffer(story!, run)).toEqual({ how: 'group', all: null });
    expect(flatten([story!], new Set([story!.key]))).toHaveLength(2);
  });

  it('sin factura, dice qué era el archivo', () => {
    expect(tell([added(), made()])[0]!.paper).toEqual({ what: 'photo', n: 1 });
    expect(tell([added('application/pdf'), made()])[0]!.paper).toEqual({ what: 'pdf', n: 1 });
    expect(tell([added('application/pdf'), added(), made()])[0]!.paper).toEqual({ what: 'file', n: 2 });
  });

  it('un lote y lo que se deshizo, igual', () => {
    expect(tell([added(), added(), made({ message: 'audit.batch.capture', entityType: 'batch' })])[0]!.paper).toEqual({ what: 'photo', n: 2 });
    const back = (e: AuditEntry) => ({ ...e, undoes: 'g0' });
    const gone = entry(0, { action: 'detach', message: 'audit.attachment.remove', group, changes: [{ entityId: 'tx1', path: 'attachment:a1', old: { mime: 'image/jpeg' }, new: null }] });
    const [story, ...rest] = tell([back(voucher), back(gone), back(made({ action: 'void', message: 'audit.tx.void' }))]);
    expect(rest).toEqual([]);
    expect(story).toMatchObject({ head: { message: 'audit.tx.void' }, paper: { what: 'invoice', n: 1 } });
  });

  it('lo que un asistente hizo de más en el mismo grupo no se esconde', () => {
    const phone = entry(0, { entityType: 'option', message: 'audit.contact.edit', group, changes: [{ entityId: 'p1', path: 'contact:phone', old: null, new: '809' }] });
    expect(tell([phone, added(), made()])[0]!.parts).toHaveLength(3);
    expect(tell([added(), made({ entityId: 'tx2' }), made()])[0]!.parts).toHaveLength(3);
    // Sin grupo, cada cosa en su renglón.
    expect(tell([added(), made()].map(({ group: _, ...e }) => e))).toHaveLength(2);
  });
});
