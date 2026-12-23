import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Money, type AuditEntry, type Field } from '../../core';
import { t } from '../../i18n';
import { changeLines, describeChange, PATHS, PREFIXES, SILENT, type ChangeContext } from './changes';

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
    expect(paths.filter((p) => (p.endsWith(':') ? PREFIXES[p.slice(0, -1)] === undefined : PATHS[p] === undefined && !SILENT.has(p)))).toEqual([]);
  });

  it('cada ruta con nombre tiene su rótulo escrito', () => {
    expect(Object.keys(PATHS).filter((p) => t(`auditlog.path.${p}`).startsWith('⟦'))).toEqual([]);
  });

  it('las que salían crudas', () => {
    expect(say('occurrence:2026-06-10', null, 'tx-77')).toBe('Fecha del 2026-06-10: Pendiente → Anotada');
    expect(say('occurrence:2026-06-10', 'pending', 'skipped')).toBe('Fecha del 2026-06-10: Pendiente → Omitida');
    expect(say('contact:tax_id', null, '131000001')).toBe('RNC o cédula: vacío → 131000001');
    expect(say('contact:credit_limit_minor', 100_000, 250_000)).toBe('Límite de crédito: RD$1,000.00 → RD$2,500.00');
    expect(say('contact:kind', 'other', 'supplier')).toBe('Es: Otro → Proveedor');
    expect(say('tax:t1', { baseMinor: 10_000, amountMinor: 1_800 }, { baseMinor: 20_000, amountMinor: 3_600 })).toBe('ITBIS 18 %: RD$18.00 → RD$36.00');
    expect(say('tax:otro', null, { baseMinor: 0, amountMinor: 500 })).toBe('Impuesto: vacío → RD$5.00');
    expect(say('taxes:in', [], ['t1'])).toBe('Impuestos en las entradas: vacío → ITBIS 18 %');
    expect(say('link:category:from', null, '2026-01-01')).toBe('Vale desde: vacío → 2026-01-01');
    expect(say('link:category', null, 'cuenta-contable')).toBeNull();
    expect(say('entry:e1', undefined, { kind: 'payment', amountMinor: 5_000 })).toBe('Abono: vacío → RD$50.00');
    expect(say('entry:e1', 'active', 'voided')).toBe('Cargo o abono: Activo → Anulado');
    expect(say('attachment:a', null, { name: 'recibo.pdf', removed: false })).toBe('Archivo: vacío → recibo.pdf');
    expect(say('attachment:a', { name: 'recibo.pdf', removed: false }, { name: 'recibo.pdf', removed: true })).toBe('Archivo: recibo.pdf → Quitado');
    expect(say('paid:2:5', false, true)).toBe('Ronda 2, número 5: No → Sí');
    expect(say('module:taxes', false, true)).toBe('Impuestos: No → Sí');
  });

  it('un id nunca sale: sale su nombre o nada', () => {
    expect(say('account_id', 'a1', 'borrada')).toBe('Cuenta: Caja → vacío');
    expect(say('field:f1', 'o1', { type: 'list', optionId: 'o2' })).toBe('Categoría: Luz → Agua');
    expect(say('ruta_nueva', 'a', 'b')).toBeNull();
    expect(say('cosa:nueva', 'a', 'b')).toBeNull();
  });

  it('un cambio en bloque no repite la misma línea cien veces', () => {
    const changes = ['a', 'b', 'c'].map((id) => ({ entityId: id, path: 'date', old: '2026-06-01', new: '2026-06-05' }));
    const entry = { action: 'edit', changes } as unknown as AuditEntry;
    expect(changeLines(entry, ctx)).toHaveLength(1);
  });
});
