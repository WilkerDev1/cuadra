// Propiedad de los lotes, con libros al azar de semilla fija: mezclas de clases, cuentas, monedas y meses cerrados;
// guardar a medias, completar, anular, restaurar y deshacer en cualquier orden. Siempre: la suma del lote es la del
// papel, los saldos son los de `balances` y ninguna fila se pierde.
import { describe, expect, it } from 'vitest';
import { addDays } from '../core/dates';
import { isDomainError } from '../core/errors';
import type { PaperMode } from '../core/paper-sum';
import type { BatchInput, BatchRow } from '../core/services/batch-save';
import { archiveAccount, seedAccount, seedField, seedWorkspace } from '../core/services/movements.testkit';
import type { Actor, Id } from '../core/types';
import { createTestCuadra, TEST_TODAY } from './harness';
import { prng } from './prng';

const ASSISTANT: Actor = { via: 'assistant', client: 'Claude', model: 'modelo-de-prueba' };
/** Lo que se puede contestar que no a una vuelta atrás o a anular algo al azar; cualquier otro error es un fallo. */
const REFUSALS = ['period_closed', 'changed_later', 'not_undoable', 'already_voided', 'not_voided', 'not_found', 'closing_date_invalid', 'closing_not_latest'] as const;

/** Una fila que el libro dice que se guardó: lo que tiene que seguir estando, anulada o no. */
interface Line {
  id: Id;
  batch: Id;
  account: Id;
  signed: number;
  /** Los dos lados de una transferencia comparten `pair`. */
  pair: string | null;
  /** El cargo del banco: está en el lote y no en el papel. */
  aside: boolean;
}

interface Expected {
  account: Id;
  signed: number;
  description: string;
  pair: string | null;
  aside: boolean;
}

/** La cuenta del papel dicha de nuevo, sin usar la del núcleo: con lo que se guardó y lo que sigue vivo. */
function paperOf(lines: readonly Line[], top: Id | null, mode: PaperMode): number {
  const own = new Set(top !== null ? [top] : lines.filter((l) => !l.aside && l.pair === null).map((l) => l.account));
  const shares = new Map<string, number>();
  for (const l of lines) {
    if (l.aside) continue;
    if (own.size === 0) {
      // Solo traspasos y sin cuenta arriba: lo que se pasó.
      if (l.signed < 0) shares.set(l.pair!, -l.signed);
    } else if (l.pair === null) shares.set(l.id, l.signed);
    else if (own.has(l.account)) shares.set(l.pair, (shares.get(l.pair) ?? 0) + l.signed);
  }
  const values = [...shares.values()];
  const enter = values.filter((v) => v > 0).reduce((a, b) => a + b, 0);
  const leave = values.filter((v) => v < 0).reduce((a, b) => a - b, 0);
  if (own.size === 0 || mode === 'in') return enter;
  if (mode === 'out') return leave;
  return enter === 0 ? leave : enter - leave;
}

async function history(seed: number, steps: number) {
  const t = await createTestCuadra({ seed });
  const c = t.cuadra;
  const rng = prng(seed);
  const digits = ([2, 0, 3] as const)[seed % 3]!;
  const ws = await seedWorkspace(t, { minorDigits: digits });
  const cash = await seedAccount(t, ws, { name: 'Caja' });
  const bank = await seedAccount(t, ws, { name: 'Banco', type: 'bank' });
  const savings = await seedAccount(t, ws, { name: 'Ahorro', type: 'savings' });
  const gone = await seedAccount(t, ws, { name: 'Vieja' });
  await archiveAccount(t, gone);
  const accounts = [cash, bank, savings];
  const method = await seedField(t, ws, { key: 'metodo', type: 'list', role: 'payment_method', options: ['Transferencia'] });
  await t.driver.run("UPDATE field_options SET key = 'transferencia' WHERE id = ?", [method.options['Transferencia']!]);
  await c.settings.setWs(ws, 'capture.transferTax', 'on');

  const lines: Line[] = [];
  const batches = new Map<Id, { top: Id | null; mode: PaperMode }>();
  const groups: Id[] = [];
  const done = new Map<string, number>();
  const count = (what: string) => done.set(what, (done.get(what) ?? 0) + 1);
  let serial = 0;
  let pairs = 0;

  const row = (): BatchRow => {
    const description = rng.chance(0.08) ? '' : `r${(serial += 1)}`;
    const amount = rng.int(1, 9_000_000);
    const written = rng.chance(0.07) ? rng.pick(['US$ 40', '1,2,x', '-5']) : rng.chance(0.3) ? (amount / 10 ** digits).toFixed(digits) : amount;
    const kind = rng.pick(['income', 'expense', 'expense', 'transfer'] as const);
    const account = rng.chance(0.05) ? gone : rng.chance(0.4) ? rng.pick(accounts) : undefined;
    const to = kind === 'transfer' ? rng.pick(accounts) : undefined;
    return {
      kind,
      amount: written,
      description,
      ...(account === undefined ? {} : { accountId: account }),
      ...(to === undefined ? {} : { toAccountId: to }),
      ...(rng.chance(0.15) ? { date: addDays(TEST_TODAY, -rng.int(20, 80)) } : {}),
      ...(rng.chance(0.1) ? { proposed: true } : {}),
      ...(kind === 'expense' && rng.chance(0.3) ? { values: { [method.id]: { type: 'list' as const, optionId: method.options['Transferencia']! } } } : {}),
    };
  };

  /** Lo que las filas guardadas tienen que haber dejado en el libro. */
  const expected = (input: BatchInput, top: Id | null, saved: readonly number[], taxes: ReadonlyMap<number, number>): Expected[] =>
    saved.flatMap((i): Expected[] => {
      const r = input.rows[i]!;
      const amount = typeof r.amount === 'number' ? r.amount : Math.round(Number(r.amount) * 10 ** digits);
      const account = r.accountId ?? top!;
      const description = r.description!;
      if (r.kind === 'transfer') {
        const pair = `p${(pairs += 1)}`;
        return [
          { account, signed: -amount, description, pair, aside: false },
          { account: r.toAccountId!, signed: amount, description, pair, aside: false },
        ];
      }
      const own: Expected = { account, signed: r.kind === 'income' ? amount : -amount, description, pair: null, aside: false };
      const tax = taxes.get(i);
      return tax === undefined ? [own] : [own, { account, signed: -tax, description: 'cargo', pair: null, aside: true }];
    });

  const transactions = () => t.driver.all<{ id: Id; batch_id: Id; account_id: Id; direction: 'in' | 'out'; amount_minor: number; description: string; status: string }>('SELECT id, batch_id, account_id, direction, amount_minor, description, status FROM transactions ORDER BY id');

  const save = async (batchId: Id | undefined) => {
    const mode = rng.pick(['net', 'net', 'in', 'out'] as const);
    const control = rng.chance(0.5) ? null : rng.int(0, 20_000_000) * (mode === 'net' && rng.chance(0.2) ? -1 : 1);
    const input: BatchInput = {
      workspaceId: ws,
      accountId: rng.chance(0.2) ? null : rng.pick(accounts),
      date: addDays(TEST_TODAY, -rng.int(0, 30)),
      label: `Lote ${serial}`,
      mode,
      controlTotalMinor: control,
      acceptControlMismatch: rng.chance(0.7),
      transferTax: { label: 'cargo' },
      rows: Array.from({ length: rng.int(1, 6) }, row),
      ...(batchId === undefined ? {} : { batchId }),
    };
    const before = await transactions();
    const preview = await c.batches.preview(input);
    const through = rng.chance(0.25);
    const { value, group } = through
      ? await c.compose(ASSISTANT, (s) => s.batches.save(input), { workspaceId: ws, mode: 'commit', expect: null }).then((r) => {
          if (r.status !== 'committed') throw new Error(r.status);
          return { value: r.value.value, group: r.group };
        })
      : { value: (await c.batches.save(input)).value, group: null };

    // Cada fila escrita, o entró o vuelve con su estado: ni se repite ni desaparece. Sin guardar nada por el total, la
    // pantalla se queda con todas y vuelven dichas solo las que además fallan.
    const written = input.rows.map((_, i) => i).filter((i) => preview.rows[i]!.state !== 'blank');
    const saved = value.status === 'saved' ? value.savedRowIndexes : [];
    const returned = value.rows.map((r) => r.index);
    if (value.status === 'control_mismatch') expect(returned).toEqual(written.filter((i) => preview.rows[i]!.state !== 'ready'));
    else expect([...saved, ...returned].sort((a, b) => a - b), `filas, semilla ${seed}`).toEqual(written);

    const after = await transactions();
    const known = new Set(before.map((x) => x.id));
    const added = after.filter((x) => !known.has(x.id));
    if (value.status !== 'saved') {
      expect(added).toEqual([]);
      count(value.status);
      return;
    }
    const base = batchId === undefined ? undefined : batches.get(batchId);
    const info = batches.get(value.batchId) ?? { top: base === undefined ? input.accountId : base.top, mode: base?.mode ?? mode };
    batches.set(value.batchId, info);
    if (group !== null) groups.push(group);
    count(value.appended ? 'completar' : value.rows.length > 0 ? 'a medias' : 'guardar');
    const taxes = new Map(preview.rows.flatMap((r) => (r.transferTax === undefined ? [] : [[r.index, r.transferTax.amountMinor] as const])));
    const wanted = expected(input, info.top, saved, taxes);
    const key = (x: { account: Id; signed: number; description: string }) => `${x.account} ${x.signed} ${x.description}`;
    const got = added.map((x) => ({ id: x.id, account: x.account_id, signed: (x.direction === 'in' ? 1 : -1) * Number(x.amount_minor), description: x.description }));
    expect(got.map(key).sort(), `anotado, semilla ${seed}`).toEqual(wanted.map(key).sort());
    expect(added.every((x) => x.batch_id === value.batchId)).toBe(true);
    for (const w of wanted) {
      const at = got.findIndex((g) => key(g) === key(w));
      const [g] = got.splice(at, 1);
      lines.push({ id: g!.id, batch: value.batchId, account: w.account, signed: w.signed, pair: w.pair, aside: w.aside });
    }
  };

  const refusable = async (what: string, run: () => Promise<unknown>) => {
    try {
      await run();
      count(what);
    } catch (e) {
      if (!REFUSALS.some((code) => isDomainError(e, code))) throw e;
    }
  };
  const anyLine = () => rng.pick(lines).id;
  const anyBatch = () => rng.pick([...batches.keys()]);

  const check = async (step: number) => {
    const rows = await transactions();
    const live = new Set(rows.filter((x) => x.status === 'active').map((x) => x.id));
    expect(rows.map((x) => x.id), `ninguna fila se pierde, semilla ${seed} paso ${step}`).toEqual(lines.map((l) => l.id).sort());
    const balances = (await c.queries.balances(ws)).byAccount;
    for (const account of [...accounts, gone]) {
      const mine = lines.filter((l) => l.account === account && live.has(l.id)).reduce((a, l) => a + l.signed, 0);
      expect(balances[account] ?? 0, `saldo, semilla ${seed} paso ${step}`).toBe(mine);
    }
    for (const b of await c.batches.list(ws, { source: 'capture' })) {
      const info = batches.get(b.id)!;
      const own = lines.filter((l) => l.batch === b.id && live.has(l.id));
      expect(b.paper.sumMinor, `papel, semilla ${seed} paso ${step}`).toBe(paperOf(own, info.top, info.mode));
    }
  };

  for (let step = 0; step < steps; step++) {
    const dice = rng.int(1, 100);
    if (dice <= 30) await save(undefined);
    else if (dice <= 50 && batches.size > 0) await save(anyBatch());
    else if (dice <= 58 && lines.length > 0) await refusable('anular fila', () => c.transactions.void(anyLine(), 'azar'));
    else if (dice <= 64 && lines.length > 0) await refusable('recuperar fila', () => c.transactions.restore(anyLine()));
    else if (dice <= 70 && batches.size > 0) await refusable('anular lote', () => c.batches.void(anyBatch(), 'azar'));
    else if (dice <= 76 && batches.size > 0) await refusable('recuperar lote', () => c.batches.restore(anyBatch()));
    else if (dice <= 90 && groups.length > 0) await refusable('deshacer', () => c.undo.group(null, ws, rng.pick(groups)));
    else if (dice <= 95) await refusable('cerrar', () => c.closings.close(ws, { throughDate: addDays(TEST_TODAY, -rng.int(25, 60)) }));
    else {
      await refusable('reabrir', async () => {
        const last = await c.closings.current(ws);
        if (last !== null) await c.closings.reopen(last.id, 'azar');
      });
    }
    await check(step);
  }
  expect(await c.integrity.verify(ws)).toMatchObject({ ok: true, problems: [] });
  await t.driver.close();
  return done;
}

describe('lotes al azar', () => {
  const total = new Map<string, number>();
  it.each([1, 2, 3, 4, 5, 6])('semilla %i: la suma es la del papel, los saldos cuadran y no se pierde ninguna fila', async (seed) => {
    for (const [what, n] of await history(seed, 45)) total.set(what, (total.get(what) ?? 0) + n);
  }, 60_000);

  it('pasó por todo lo que dice probar', () => {
    for (const what of ['guardar', 'a medias', 'completar', 'nothing_to_save', 'control_mismatch', 'anular fila', 'recuperar fila', 'anular lote', 'recuperar lote', 'deshacer', 'cerrar']) expect(total.get(what) ?? 0, what).toBeGreaterThan(0);
  });
});
