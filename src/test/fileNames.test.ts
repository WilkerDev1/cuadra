// En Windows y en macOS `AmountText` y `amountText` son el mismo archivo: con los dos, allí no compila.
import { readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

it('ningún par de archivos se distingue solo por las mayúsculas', () => {
  const names = ['src', 'e2e', 'scripts', 'site/src', 'docs'].flatMap((root) => readdirSync(root, { recursive: true, encoding: 'utf8' }).map((name) => `${root}/${name}`));
  const seen = new Map<string, string>();
  const clashes: string[] = [];
  for (const name of names) {
    // Sin la extensión: un import tampoco la lleva.
    const bare = name.replace(/\.(tsx?|mjs|js)$/, '');
    const other = seen.get(bare.toLowerCase());
    if (other !== undefined && other !== bare) clashes.push(`${other} y ${bare}`);
    seen.set(bare.toLowerCase(), bare);
  }
  expect(clashes).toEqual([]);
});
