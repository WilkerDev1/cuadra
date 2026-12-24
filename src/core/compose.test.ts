import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangeEvent, ComposedCuadra, ComposeResult, Composition, Cuadra } from './index';
import { createCompose } from './compose';
import { CLAUDE, composeKit, dump, money, OPERATIONS, type ComposeKit } from './compose.testkit';
import { codeOf } from './services/movements.testkit';
import type { CoreDeps } from './uow';

let k: ComposeKit;
beforeEach(async () => {
  k = await composeKit();
});
afterEach(() => k.driver.close());

const rehearse = async <T>(fn: (c: ComposedCuadra) => Promise<T>) => {
  const r = await k.cuadra.compose(CLAUDE, fn, { workspaceId: k.ws, mode: 'rehearse' });
  if (r.status !== 'rehearsed') throw new Error(r.status);
  return r;
};
const accept = <T>(fn: (c: ComposedCuadra) => Promise<T>, expect: string) => k.cuadra.compose(CLAUDE, fn, { workspaceId: k.ws, mode: 'commit', expect });
const clean = async () => expect(await k.cuadra.integrity.verify(k.ws)).toMatchObject({ ok: true, problems: [] });
const spend = (amountMinor: number, account = 'caja') => (c: ComposedCuadra | Cuadra) =>
  c.transactions.create({ accountId: k.acc[account]!, kind: 'expense', amountMinor, date: '2026-06-20', description: 'Hielo' });

/** Lo que se enseñó, sin lo que cambia siempre. */
const story = (r: Composition<unknown>) => r.entries.map((e) => [e.message, e.params, e.changes.map((c) => c.path.replace(/[0-9a-f-]{36}/g, '#'))]);

describe('compose', () => {
  it.each(Object.entries(OPERATIONS))('%s: ensayar no deja nada, aceptar deja lo ensayado', async (_, op) => {
    const fn = (c: ComposedCuadra) => op(c, k);
    const events: ChangeEvent[] = [];
    k.cuadra.subscribe((e) => events.push(e));
    const [bytes, tables] = [await k.driver.exportBytes(), await dump(k.driver)];

    const shown = await rehearse(fn);
    expect(await dump(k.driver)).toEqual(tables);
    expect(Buffer.from(await k.driver.exportBytes()).equals(Buffer.from(bytes))).toBe(true);
    expect(events).toEqual([]);
    expect(shown.entries.length).toBeGreaterThan(0);
    expect(shown.balances.length).toBeGreaterThan(0);
    await clean();

    k.clock.advance(60_000);
    const saved = await accept(fn, shown.print);
    expect(saved.status).toBe('committed');
    if (saved.status !== 'committed') return;
    expect(story(saved)).toEqual(story(shown));
    const amounts = (r: Composition<unknown>) => r.balances.map((b) => [b.type, b.name, b.beforeMinor, b.afterMinor]);
    expect(amounts(saved)).toEqual(amounts(shown));
    await clean();

    // Un aviso, no cinco; y en el historial, todas juntas y firmadas.
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ workspaceId: k.ws, reason: 'compose', action: null });
    const listed = (await k.cuadra.audit.list(k.ws, { group: saved.group })).items;
    expect(listed.map((e) => e.id).sort()).toEqual(saved.entries.map((e) => e.id).sort());
    expect(new Set(listed.map((e) => e.author?.client))).toEqual(new Set(['Claude']));
  });

  it('dice los saldos de antes y de después, también de lo que nace', async () => {
    const r = await rehearse(async (c) => {
      const jar = (await c.accounts.create({ workspaceId: k.ws, name: 'Alcancía', type: 'cash' })).value;
      await c.transactions.createTransfer({ fromAccountId: k.acc['caja']!, toAccountId: jar.id, amountMinor: 100_000, date: '2026-06-20', description: 'A la alcancía' });
      return jar.id;
    });
    expect(r.balances).toHaveLength(2);
    expect(r.balances.find((b) => b.name === 'Alcancía')).toMatchObject({ id: r.value, beforeMinor: null, afterMinor: 100_000 });
    expect(r.balances.find((b) => b.id === k.acc['caja'])).toMatchObject({ beforeMinor: 5_000_000, afterMinor: 4_900_000 });
  });

  it('si falla el tercer paso no queda ninguno', async () => {
    const before = await dump(k.driver);
    const events: ChangeEvent[] = [];
    k.cuadra.subscribe((e) => events.push(e));
    const fn = async (c: ComposedCuadra) => {
      await c.contacts.create({ workspaceId: k.ws, name: 'Persona que no queda' });
      const { value } = await spend(10_000)(c);
      await c.attachments.add(value.id, [{ name: 'x.txt', bytes: new TextEncoder().encode('no es una foto') }]);
    };
    expect(await codeOf(rehearse(fn))).toBe('attachment_type');
    expect(await codeOf(k.cuadra.compose(CLAUDE, fn, { workspaceId: k.ws, mode: 'commit', expect: null }))).toBe('attachment_type');
    expect(await dump(k.driver)).toEqual(before);
    expect(events).toEqual([]);
  });

  it('un paso que falla y se atrapa no deja lo suyo, y lo demás sigue', async () => {
    const r = await k.cuadra.compose(CLAUDE, async (c) => {
      await spend(10_000)(c);
      expect(await codeOf(c.contacts.create({ workspaceId: k.ws, name: 'Yudelka Ejemplo' }))).toBe('contact_exists');
      await spend(20_000)(c);
    }, { workspaceId: k.ws, mode: 'commit', expect: null });
    expect(r).toMatchObject({ status: 'committed', entries: [{ message: 'audit.tx.create' }, { message: 'audit.tx.create' }] });
    await clean();
  });

  describe('algo cambia entre proponer y aceptar', () => {
    const changed = (r: ComposeResult<unknown>) => {
      if (r.status !== 'changed') throw new Error(r.status);
      return r;
    };
    it('otro saldo: no guarda, dice cuál, y con lo nuevo sí', async () => {
      const fn = spend(10_000);
      const shown = await rehearse(fn);
      await k.cuadra.transactions.create({ accountId: k.acc['caja']!, kind: 'income', amountMinor: 700, date: '2026-06-20', description: 'Venta' });
      const before = await dump(k.driver);
      const r = changed(await accept(fn, shown.print));
      expect(await dump(k.driver)).toEqual(before);
      expect(r.differences).toContainEqual({
        what: 'balance', type: 'account', id: k.acc['caja'], name: 'Caja',
        shown: { beforeMinor: 5_000_000, afterMinor: 4_990_000 }, now: { beforeMinor: 5_000_700, afterMinor: 4_990_700 },
      });
      expect(r.balances).toMatchObject([{ beforeMinor: 5_000_700, afterMinor: 4_990_700 }]);
      expect((await accept(fn, r.print)).status).toBe('committed');
      await clean();
    });
    it('un repetido nuevo cambia los avisos', async () => {
      const fn = spend(10_000);
      const shown = await rehearse(fn);
      // La misma compra anotada a mano, y un ingreso que deja la caja como estaba.
      await fn(k.cuadra);
      await k.cuadra.transactions.create({ accountId: k.acc['caja']!, kind: 'income', amountMinor: 10_000, date: '2026-06-20', description: 'Venta' });
      expect(changed(await accept(fn, shown.print)).differences).toContainEqual({ what: 'warnings' });
    });
    it('un mes cerrado: lo dice el propio servicio y no guarda', async () => {
      const fn = spend(10_000);
      const shown = await rehearse(fn);
      await k.cuadra.reconciliation.discard(k.statement);
      await k.cuadra.closings.close(k.ws, { throughDate: '2026-06-30' });
      const before = await dump(k.driver);
      expect(await codeOf(accept(fn, shown.print))).toBe('period_closed');
      expect(await dump(k.driver)).toEqual(before);
    });
    it('otro pedido con la huella de este no pasa', async () => {
      const shown = await rehearse(spend(10_000));
      const r = changed(await accept(spend(10_001), shown.print));
      expect(r.differences.map((d) => d.what)).toEqual(['balance', 'action', 'movements']);
    });
    it('lo de otro espacio no estorba', async () => {
      const fn = spend(10_000);
      const shown = await rehearse(fn);
      const other = (await k.cuadra.workspaces.create({ name: 'Otro' })).value;
      const till = (await k.cuadra.accounts.create({ workspaceId: other.id, name: 'Caja', type: 'cash' })).value;
      await k.cuadra.transactions.create({ accountId: till.id, kind: 'income', amountMinor: 5, date: '2026-06-20', description: 'x' });
      expect((await accept(fn, shown.print)).status).toBe('committed');
    });
  });

  it('aceptar dos veces guarda una, también a la vez', async () => {
    const fn = spend(10_000);
    const { print, group } = await rehearse(fn);
    const [a, b] = await Promise.all([accept(fn, print), accept(fn, print)]);
    expect([a.status, b.status]).toEqual(['committed', 'already']);
    expect(await accept(fn, print)).toMatchObject({ status: 'already', group, entries: [{ message: 'audit.tx.create' }] });
    expect((await k.cuadra.queries.balances(k.ws)).byAccount[k.acc['caja']!]).toBe(4_990_000);
    // La misma compra otra vez es otro ensayo, con otro grupo.
    expect((await rehearse(fn)).group).not.toBe(group);
  });

  it('solo toca el espacio que se enseña', async () => {
    const before = await dump(k.driver);
    expect(await codeOf(rehearse((c) => c.workspaces.create({ name: 'Otro' })))).toBe('workspace_mismatch');
    expect(await codeOf(rehearse((c) => c.settings.set('theme', 'dark')))).toBe('workspace_mismatch');
    expect(await dump(k.driver)).toEqual(before);
  });

  it('los servicios que leen por su cuenta también van por la transacción', async () => {
    const r = await rehearse(async (c) => {
      const { value } = await spend(10_000)(c);
      const [views, page, checked, account] = await Promise.all([c.views.list(k.ws, 'filter'), c.queries.listTransactions(k.ws, { filter: {} }), c.integrity.verify(k.ws), c.accounts.get(k.acc['caja']!)]);
      return { views: views.length, seen: page.items.some((t) => t.id === value.id), ok: checked.ok, name: account.name };
    });
    expect(r.value).toMatchObject({ seen: true, ok: true, name: 'Caja' });
  });

  describe('el cuadra de fuera', () => {
    it('no se puede pasar donde va el de dentro: no compila', () => {
      const tool = (c: ComposedCuadra) => c.contacts.list(k.ws);
      const wrong = () => {
        // @ts-expect-error -- el `cuadra` de fuera no lleva la marca de `compose`.
        void tool(k.cuadra);
        // @ts-expect-error -- ni sus servicios sueltos hacen uno.
        const c: ComposedCuadra = { ...k.cuadra };
        // @ts-expect-error -- y dentro no se puede componer, respaldar ni abrir la sesión.
        void [c.compose, c.backup, c.auth];
      };
      expect(wrong).toBeTypeOf('function');
      expect(tool).toBeTypeOf('function');
    });
    it('si se cuela por un cierre, se corta y el libro sigue vivo', async () => {
      const compose = createCompose({ driver: k.driver, clock: k.clock, ids: k.ids, locale: 'es-DO' } as unknown as CoreDeps, () => ({}), { idleMs: 20 });
      await expect(compose(CLAUDE, () => k.cuadra.contacts.list(k.ws), { workspaceId: k.ws, mode: 'rehearse' })).rejects.toThrow('el cuadra de fuera');
      expect((await k.cuadra.contacts.list(k.ws)).items.length).toBeGreaterThan(0);
    });
    const outside: Array<[string, (id: string) => Promise<unknown>]> = [
      ['una escritura', () => spend(10_000)(k.cuadra)],
      // Anular lee antes de escribir: lo que espera turno es la lectura.
      ['una que lee antes de escribir', (id) => k.cuadra.transactions.void(id)],
    ];
    it.each(outside)('si fn pide por fuera %s y la espera, al cortar no se hace', async (_, ask) => {
      const id = (await spend(5_000)(k.cuadra)).value.id;
      const before = await dump(k.driver);
      vi.useFakeTimers();
      try {
        let answer: Promise<unknown> = Promise.resolve();
        const run = expect(
          rehearse(() => {
            const asked = ask(id);
            answer = asked.then(() => 'hecho', (error: Error) => error.message);
            return asked;
          }),
        ).rejects.toThrow('el cuadra de fuera');
        await vi.advanceTimersByTimeAsync(5_000);
        await run;
        expect(await answer).toContain('colgado');
      } finally {
        vi.useRealTimers();
      }
      expect(await dump(k.driver)).toEqual(before);
    });
    it('lo que se queda atrás después de terminar no escribe', async () => {
      let kept: ComposedCuadra | undefined;
      await rehearse(async (c) => {
        kept = c;
      });
      const before = await dump(k.driver);
      await expect(spend(10_000)(kept!)).rejects.toThrow('compose ya terminó');
      expect(await dump(k.driver)).toEqual(before);
    });
  });

  describe('solo entra lo que se enseña', () => {
    const rejects = async (fn: (c: ComposedCuadra) => Promise<unknown>, what: string) => {
      const before = await dump(k.driver);
      await expect(rehearse(fn)).rejects.toThrow(what);
      await expect(k.cuadra.compose(CLAUDE, fn, { workspaceId: k.ws, mode: 'commit', expect: null })).rejects.toThrow(what);
      expect(await dump(k.driver)).toEqual(before);
    };

    const forgotten: Array<[string, (c: ComposedCuadra) => Promise<unknown>]> = [
      ['un cargo', (c) => c.debts.chargeContact({ workspaceId: k.ws, side: 'owe', contactId: k.friend, amountMinor: 777, date: '2026-06-20' })],
      ['un contacto', (c) => c.contacts.create({ workspaceId: k.ws, name: 'Colada' })],
    ];
    it.each(forgotten)('sin await, %s no se guarda', async (_, op) => {
      await rejects(async (c) => {
        void op(c);
      }, 'falta un await');
    });

    const silent: Array<[string, (c: ComposedCuadra) => Promise<unknown>]> = [
      ['un ajuste sin historial', (c) => c.settings.setWs(k.ws, 'attention.muted', true)],
      ['reordenar las cuentas', (c) => c.accounts.reorder(k.ws, [k.acc['banco']!, k.acc['caja']!])],
      ['soltar una línea del banco', (c) => c.reconciliation.unmatch(k.statement, [k.line])],
    ];
    it.each(silent)('%s no deja historial y no entra', async (_, op) => {
      await rejects(op, 'no deja historial');
    });

    it('lo que la persona casó no se suelta por dentro', async () => {
      const fee = async (amountMinor: number) => (await k.cuadra.transactions.create({ accountId: k.acc['banco']!, kind: 'expense', amountMinor, date: '2026-06-12', description: 'Comisión' })).value.id;
      const [mine, other] = [await fee(17_500), await fee(17_500)];
      await k.cuadra.reconciliation.match(k.statement, [{ lineIds: [k.line], transactionIds: [mine] }]);
      const before = await dump(k.driver);
      expect(await codeOf(rehearse((c) => c.reconciliation.ignore(k.statement, [k.line], 'No es mío')))).toBe('statement_line_settled');
      expect(await codeOf(rehearse((c) => c.reconciliation.match(k.statement, [{ lineIds: [k.line], transactionIds: [other] }])))).toBe('statement_line_settled');
      expect(await dump(k.driver)).toEqual(before);
    });

    /** Dos líneas en la caja: 10.00 y 15.00 del 10 de junio. */
    const two = async () => {
      const text = 'Fecha,Descripción,Débito,Crédito,Balance\n2026-06-10,PAGO UNO,10.00,,49990.00\n2026-06-10,PAGO DOS,15.00,,49975.00';
      const s = (await k.cuadra.reconciliation.start({ accountId: k.acc['caja']!, source: { kind: 'text', text } })).value;
      return { id: s.statement.id, lines: s.lines.map((l) => l.id) };
    };
    const paid = async (amountMinor: number) => (await k.cuadra.transactions.create({ accountId: k.acc['caja']!, kind: 'expense', amountMinor, date: '2026-06-10', description: 'PAGO' })).value.id;

    it('lo que la persona omitió o marcó no se rehace por dentro: deshacer lo soltaría', async () => {
      const s = await two();
      const both = await paid(2_500);
      await k.cuadra.reconciliation.mark(s.id, [both]);
      await k.cuadra.reconciliation.ignore(s.id, [s.lines[0]!], 'Cargo mío');
      const before = await dump(k.driver);
      expect(await codeOf(rehearse((c) => c.reconciliation.ignore(s.id, [s.lines[0]!], 'Otro motivo')))).toBe('statement_line_settled');
      await k.cuadra.reconciliation.unignore(s.id, [s.lines[0]!]);
      expect(await codeOf(rehearse((c) => c.reconciliation.match(s.id, [{ lineIds: s.lines, transactionIds: [both] }])))).toBe('statement_line_settled');
      await k.cuadra.reconciliation.ignore(s.id, [s.lines[0]!], 'Cargo mío');
      expect((await dump(k.driver))['statement_items']).toEqual(before['statement_items']);
    });

    it('anotar unas líneas no casa otras con lo que ya había: eso no se enseñaría', async () => {
      const s = await two();
      await paid(1_000);
      await rejects((c) => c.reconciliation.record(s.id, s.lines.map((lineId) => ({ lineId }))), 'no deja historial');
    });
  });

  it('una huella que no lo es se rechaza sin abrir nada', async () => {
    for (const bad of ['', '{}', 'null', '{"v":2}']) await expect(accept(spend(1), bad)).rejects.toThrow('huella');
  });

  it('el dinero que se ve es el mismo tras ensayar', async () => {
    const before = await money(k);
    for (const op of Object.values(OPERATIONS)) await rehearse((c) => op(c, k));
    expect(await money(k)).toEqual(before);
  });
});
