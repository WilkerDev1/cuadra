// Quitar las tildes sueltas, contra los cuatro `replace` de siempre: con texto ASCII se saltan y tiene que dar lo mismo.
import { expect, it } from 'vitest';
import { openNodeDriver } from '../../data/node/nodeDriver';
import { prng } from '../../test/prng';
import { bare } from './text-filter';

const PIECES = ['a', 'B', '0', ' ', '-', '_', '%', '*', '[', 'é', 'ñ', 'Á', 'ü', '\u0300', '\u0301', '\u0303', '\u0308', 'e\u0301', '€', '😀', '\n'];

it('da el mismo texto que antes', async () => {
  const db = await openNodeDriver();
  const rng = prng(3);
  const values = ['', 'B0100000012', 'Panadería', 'Panaderi\u0301a', ...Array.from({ length: 4_000 }, () => Array.from({ length: rng.int(0, 8) }, () => rng.pick(PIECES)).join(''))];
  await db.exec('CREATE TABLE v (x TEXT) STRICT');
  await db.runMany('INSERT INTO v VALUES (?)', values.map((v) => [v]));
  await db.run('INSERT INTO v VALUES (NULL)');
  const before = "replace(replace(replace(replace(x, char(768), ''), char(769), ''), char(771), ''), char(776), '')";
  const rows = await db.all<{ x: string | null; a: string | null; b: string | null }>(`SELECT x, ${before} AS a, ${bare('x')} AS b FROM v`);
  expect(rows).toHaveLength(values.length + 1);
  expect(rows.filter((r) => r.a !== r.b)).toEqual([]);
  await db.close();
});
