import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Money, type AuditEntry, type Field } from '../../core';
import { t } from '../../i18n';
import { type ChangeContext, changeLines, describeChange, entryText, labelKey, oldestFirst, PATHS, PREFIXES, SILENT } from './changes';

const field = { id: 'f1', label: 'Categoría', type: 'list', options: [{ id: 'o1', label: 'Luz' }, { id: 'o2', label: 'Agua' }] } as unknown as Field;
const ctx: ChangeContext = {
  t,
  formatMoney: (m) => Money.format(m, { locale: 'es-DO', currency: { code: 'DOP', minorDigits: 2, symbol: 'RD$' } }),
  formatDate: (d) => d,
  fields: [field],
  nameOf: (type, id) => new Map([['account:a1', 'Caja'], ['tax:t1', 'ITBIS 18 %']]).get(`${type}:${id}`) ?? null,
};
const say = (path: string, old: unknown, next: unknown) => {
  const line = describeChange({ entityId: 'x', path, old, new: next }, ctx);
  return line === null ? null : `${line.label}: ${line.old ?? 'vacío'} → ${line.new ?? 'vacío'}`;
};

/** Lo que el núcleo escribe en `path`, leído de su código: una ruta nueva sin palabras no llega a la pantalla cruda. */
function writtenPaths(): string[] {
  const dirs = ['src/core/services', 'src/core/review', 'src/core/books'];
  const found = new Set<string>();
  for (const dir of dirs) {
    for (const file of readdirSync(dir)) {
      if (!file.endsWith('.ts') || /\.(test|testkit)\./.test(file)) continue;
      const code = readFileSync(join(dir, file), 'utf8');
      // `path: '…'` dentro de una línea de historial (con `old` o `new`), y las funciones que comparan antes y después.
      for (const m of code.matchAll(/path: '([a-z_]+)',\s*(?:old|new)\b/g)) found.add(m[1]!);
      for (const m of code.matchAll(/path: `([a-z]+):[^`]*`/g)) found.add(`${m[1]!}:`);
      for (const m of code.matchAll(/\bpush\('([a-z_]+)', /g)) found.add(m[1]!);
    }
  }
  return [...found].sort();
}

describe('el historial en palabras', () => {
  it('toda ruta que escribe el núcleo tiene sus palabras, o está apuntada como callada', () => {
    const paths = writtenPaths();
    expect(paths.length).toBeGreaterThan(30);
    expect(paths.filter((p) => (!SILENT.has(p) && (p.endsWith(':') ? PREFIXES[p.slice(0, -1)] : PATHS[p]) === undefined))).toEqual([]);
  });

  it('cada ruta con nombre tiene su rótulo escrito', () => {
    expect(Object.keys(PATHS).filter((p) => t(labelKey(p)).startsWith('⟦'))).toEqual([]);
  });

  it('las que salían crudas', () => {
    expect(say('contact:tax_id', null, '131000001')).toBe('Cédula o RNC: vacío → 131000001');
    expect(say('contact:credit_limit_minor', 100_000, 250_000)).toBe('Límite para fiarle: RD$1,000.00 → RD$2,500.00');
    expect(say('tax:t1', { baseMinor: 10_000, amountMinor: 1_800 }, { baseMinor: 20_000, amountMinor: 3_600 })).toBe('ITBIS 18 %: RD$18.00 → RD$36.00');
    expect(say('tax:otro', null, { baseMinor: 0, amountMinor: 500 })).toBe('Impuesto: vacío → RD$5.00');
    expect(say('taxes:in', [], ['t1'])).toBe('Impuestos en las entradas: vacío → ITBIS 18 %');
    expect(say('link:category:from', null, '2026-01-01')).toBe('Vale desde: vacío → 2026-01-01');
    expect(say('link:category', null, 'cuenta-contable')).toBeNull();
    expect(say('attachment:a', null, { name: 'recibo.pdf', removed: false })).toBe('Archivo: vacío → recibo.pdf');
    expect(say('attachment:a', { name: 'recibo.pdf', removed: false }, { name: 'recibo.pdf', removed: true })).toBe('Archivo: recibo.pdf → Quitado');
    expect(say('paid:2:5', false, true)).toBe('Ronda 2, número 5: No → Sí');
    expect(say('rule', { freq: 'month', every: 1, days: [5], startDate: '2026-05-01' }, { freq: 'month', every: 1, days: [15], startDate: '2026-05-01' })).toBe('Cuándo: Cada día 5 → Cada día 15');
    expect(say('mode', 'confirm', 'auto')).toBe('Se anota: Cuando digas que sí → Solo, cuando toca');
    expect(say('module:taxes', false, true)).toBe('Impuestos: Quitado → Puesto');
    expect(say('proportional_minor', 700, 1_400)).toBe('ITBIS sujeto a proporcionalidad: RD$7.00 → RD$14.00');
  });

  it('el motivo de una anulación, con sus palabras', () => {
    expect(say('void_code', null, 6)).toBe('Motivo de anulación: vacío → Devolución de productos');
  });

  it('los datos fiscales de un comprobante dicen qué cambió, con sus palabras', () => {
    const lines = (changes: Array<[string, unknown, unknown]>) =>
      changeLines({ action: 'edit', changes: changes.map(([path, old, next]) => ({ entityId: 'v', path, old, new: next })) } as unknown as AuditEntry, ctx)
        .map((l) => `${l.label}: ${l.old ?? 'vacío'} → ${l.new ?? 'vacío'}`);
    expect(lines([['purchase_type', 2, 9], ['income_type', null, 1], ['report_month', '2026-06', '2026-07']])).toEqual([
      'Tipo de compra: Trabajos, suministros y servicios → Costo de lo que vendes',
      'Tipo de ingreso: vacío → Operaciones',
      'Mes en que se informa: junio de 2026 → julio de 2026',
    ]);
    expect(say('fiscal:purchase_type', null, 3)).toBe('Tipo de compra: vacío → Alquileres');
    const details = (old: object, next: object) => lines([['details', JSON.stringify(old), JSON.stringify(next)]]);
    expect(details({ paymentMethod: 1, estimated: ['vat'], aside: {} }, { paymentMethod: 3, withholdingBox: 42, proportionalMinor: 5 })).toEqual([
      'Forma de pago: Efectivo → Tarjeta',
      'Por confirmar: ITBIS → Nada',
      'Casilla del ITBIS retenido: vacío → Casilla 42',
    ]);
    expect(details({ issuerTaxId: '999000012' }, { issuerTaxId: '999000012', isrType: 2, vatUse: 'exports', costReason: 'building' })).toEqual([
      'Tipo de retención de ISR: vacío → Honorarios por servicios',
      'Para qué ventas fue: vacío → Exportaciones',
      'Por qué el ITBIS va al costo: vacío → Construcción o inmueble',
    ]);
    const abroad = { country: '840', serviceDetail: 21, related: false };
    expect(details({}, { foreign: abroad })).toEqual([
      'País del pago al exterior: vacío → Estados Unidos',
      'Qué se pagó afuera: vacío → Honorarios de una empresa',
      'Parte relacionada: vacío → No',
    ]);
    expect(details({ foreign: abroad }, { foreign: { ...abroad, related: true, person: 'natural', concept: 'royalties' } })).toEqual([
      'Parte relacionada: No → Sí',
      'A quién se le pagó afuera: vacío → Una persona',
      'En el IR-17 va como: vacío → Regalías',
    ]);
  });

  it('lo que la frase ya dice se calla', () => {
    for (const path of ['paused_at', 'ended_at', 'cancelled_on', 'settled_as', 'entry:e1', 'voucher:v1', 'occurrence:2026-06-10', 'contact:tax_id_kind', 'moved_to', 'moved_from']) expect(say(path, null, 'x')).toBeNull();
  });

  it('un id nunca sale: sale su nombre o nada', () => {
    expect(say('account_id', 'a1', 'borrada')).toBe('Cuenta: Caja → vacío');
    expect(say('field:f1', 'o1', { type: 'list', optionId: 'o2' })).toBe('Categoría: Luz → Agua');
    expect(say('ruta_nueva', 'a', 'b')).toBeNull();
    expect(say('cosa:nueva', 'a', 'b')).toBeNull();
  });

  it('con los montos ocultos se sigue diciendo que el monto cambió, sin enseñarlo', () => {
    const hidden = (path: string) => changeLines({ action: 'edit', changes: [{ entityId: 'x', path, old: 100, new: 200 }] } as unknown as AuditEntry, { ...ctx, formatMoney: () => 'RD$••••' });
    expect(hidden('amount_minor')).toMatchObject([{ label: 'Monto', old: 'RD$••••', new: 'RD$••••' }]);
    expect(hidden('setting:signals.minMinor')).toMatchObject([{ label: 'Señales desde', new: 'RD$••••' }]);
  });

  it('un cambio en bloque no repite la misma línea cien veces', () => {
    const changes = ['a', 'b', 'c'].map((id) => ({ entityId: id, path: 'date', old: '2026-06-01', new: '2026-06-05' }));
    const entry = { action: 'edit', changes } as unknown as AuditEntry;
    expect(changeLines(entry, ctx)).toHaveLength(1);
  });
});

describe('el historial en la ficha de lo que cambió', () => {
  const entry = (over: Partial<AuditEntry>): AuditEntry => ({
    id: 'e', workspaceId: 'w', at: '2026-11-26T14:32:00Z', action: 'edit', entityType: 'transaction', entityId: 'x', accountId: null, batchId: null, message: 'audit.tx.edit', params: { seq: 12, description: 'Luz' }, changes: [], ...over,
  });
  it('los dos lados de una transferencia dicen el cambio una vez; la instantánea del alta no se desglosa', () => {
    const lines = changeLines(
      entry({
        changes: [
          { entityId: 'a', path: '*', old: null, new: {} },
          { entityId: 'a', path: 'amount_minor', old: 150_000, new: 185_000 },
          { entityId: 'b', path: 'amount_minor', old: 150_000, new: 185_000 },
          { entityId: 'a', path: 'field:f1', old: { type: 'list', optionId: 'o2' }, new: { type: 'list', optionId: 'o1' } },
          { entityId: 'a', path: 'notes', old: '', new: 'ojo' },
        ],
      }),
      ctx,
    );
    expect(lines.map((l) => [l.label, l.old, l.new])).toEqual([['Monto', 'RD$1,500.00', 'RD$1,850.00'], ['Categoría', 'Agua', 'Luz'], ['Notas', null, 'ojo']]);
  });
  it('lo suyo se dice corto; lo que va de algo más, con la frase entera y las fechas en palabras', () => {
    expect(entryText(entry({}), ctx)).toBe('Editado');
    expect(entryText(entry({ action: 'create', message: 'audit.transfer.create', entityType: 'transfer' }), ctx)).toBe('Anotado');
    expect(entryText(entry({ message: 'audit.bulk.date', params: { count: 3, date: '2026-12-01' } }), { ...ctx, formatDate: () => '1 dic 2026' })).toBe('Se cambió la fecha de 3 movimientos al 1 dic 2026');
    expect(entryText(entry({ message: 'audit.no.existe' }), ctx)).toBe('Editado');
  });
  it('del primero al último, con el alta delante si coinciden', () => {
    const edit = entry({ id: 'edit' });
    const born = entry({ id: 'born', action: 'create' });
    const later = entry({ id: 'later', at: '2026-12-01T10:00:00Z' });
    expect(oldestFirst([later, edit, born]).map((e) => e.id)).toEqual(['born', 'edit', 'later']);
  });
});
