import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readMeta, writeMeta } from './author';
import { auditToSheet } from './export/tabular';
import { CLAUDE, composeKit, type ComposeKit } from './compose.testkit';

describe('lo que se firma', () => {
  it('va y vuelve, con las claves de siempre', () => {
    const json = writeMeta({ actor: CLAUDE, group: 'g1' });
    expect(json).toBe('{"via":"assistant","cliente":"Claude","modelo":"modelo-de-prueba","grupo":"g1"}');
    expect(readMeta(json)).toEqual({ author: CLAUDE, group: 'g1' });
    expect(readMeta(writeMeta({ actor: null, group: 'g2', undoes: 'g1' }))).toEqual({ group: 'g2', undoes: 'g1' });
  });
  it('el nombre lo dice un programa de fuera: corto, en una línea y sin caracteres invisibles', () => {
    const { author } = readMeta(writeMeta({ actor: { via: 'mcp', client: `Cla\u202Eude\n\t tú\u200B ${'x'.repeat(200)}`, model: null }, group: 'g' }));
    expect(author!.client).toMatch(/^Cla ude tú x+$/);
    expect(author!.client.length).toBeLessThanOrEqual(60);
    expect(author!.model).toBeNull();
  });
  it('lo que no se entiende no sale', () => {
    for (const bad of ['', 'x', 'null', '3', '[]', '{}', '{"via":"otro","grupo":7}']) expect(readMeta(bad)).toEqual({});
    expect(readMeta('{"via":"mcp"}')).toEqual({ author: { via: 'mcp', client: '', model: null } });
  });
});

describe('en el historial', () => {
  let k: ComposeKit;
  beforeEach(async () => {
    k = await composeKit();
  });
  afterEach(() => k.driver.close());

  const note = (c: Pick<ComposeKit['cuadra'], 'transactions'>, description: string) =>
    c.transactions.create({ accountId: k.acc['caja']!, kind: 'expense', amountMinor: 500, date: '2026-06-20', description });

  it('dice quién, se filtra, y lo que hace la persona sigue igual', async () => {
    await note(k.cuadra, 'A mano');
    const r = await k.cuadra.compose(CLAUDE, (c) => note(c, 'Con ayuda'), { workspaceId: k.ws, mode: 'commit', expect: null });
    if (r.status !== 'committed') throw new Error(r.status);
    const { items } = await k.cuadra.audit.list(k.ws, { limit: 2 });
    expect(items.map((e) => [e.params?.['description'], e.author, e.group])).toEqual([['Con ayuda', CLAUDE, r.group], ['A mano', undefined, undefined]]);
    expect((await k.cuadra.audit.list(k.ws, { assisted: true })).items.map((e) => e.id)).toEqual(r.entries.map((e) => e.id));
    expect(await k.cuadra.transactions.history(r.value.value.id)).toMatchObject([{ author: CLAUDE }]);
    expect(await k.driver.get("SELECT COUNT(*) AS n FROM audit_log WHERE meta IS NOT NULL")).toEqual({ n: 1 });
  });

  it('entra en el sello: cambiar el autor por fuera se ve', async () => {
    const r = await k.cuadra.compose(CLAUDE, (c) => note(c, 'x'), { workspaceId: k.ws, mode: 'commit', expect: null });
    if (r.status !== 'committed') throw new Error(r.status);
    await k.driver.exec('DROP TRIGGER audit_no_update');
    await k.driver.run('UPDATE audit_log SET meta = NULL WHERE id = ?', [r.entries[0]!.id]);
    expect((await k.cuadra.integrity.verify(k.ws)).ok).toBe(false);
  });

  it('la hoja exportada dice por dónde entró', async () => {
    for (const [via, client] of [['mcp', 'Claude'], ['cli', 'Claude Code'], ['android', '']] as const) {
      await k.cuadra.compose({ via, client, model: null }, (c) => note(c, via), { workspaceId: k.ws, mode: 'commit', expect: null });
    }
    const sheet = auditToSheet((await k.cuadra.audit.list(k.ws, { assisted: true })).items);
    expect(sheet.rows.map((r) => r.at(-1))).toEqual(['Teléfono', 'Claude Code (terminal)', 'Claude']);
  });

  it.each(['assistant', 'mcp', 'cli', 'android'] as const)('lo que entra por «%s» se dice, se filtra y viaja en el respaldo', async (via) => {
    const actor = { ...CLAUDE, via };
    const r = await k.cuadra.compose(actor, (c) => note(c, 'x'), { workspaceId: k.ws, mode: 'commit', expect: null });
    if (r.status !== 'committed') throw new Error(r.status);
    expect((await k.cuadra.audit.list(k.ws, { assisted: true })).items).toMatchObject([{ author: actor }]);
    const file = await k.cuadra.backup.export({ scope: 'all' });
    await k.cuadra.backup.restoreAll(file.blob, { confirm: true });
    expect((await k.cuadra.audit.list(k.ws, { group: r.group })).items).toMatchObject([{ author: actor }]);
    expect((await k.cuadra.integrity.verify(k.ws)).ok).toBe(true);
  });
});
