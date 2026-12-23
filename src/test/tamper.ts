// Manipular la base como lo haría alguien con un editor de SQLite: quita los triggers, ejecuta y los vuelve a
// poner, para que lo que la app haga después corra en condiciones normales.
import type { SqlDriver, SqlExecutor } from '../core/ports';

export async function tamper(driver: SqlDriver, ...edits: Array<string | ((ex: SqlExecutor) => Promise<unknown>)>): Promise<void> {
  const triggers = await driver.all<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'");
  for (const { name } of triggers) await driver.exec(`DROP TRIGGER "${name}"`);
  for (const edit of edits) await (typeof edit === 'string' ? driver.run(edit) : edit(driver));
  for (const { sql } of triggers) await driver.exec(sql);
}
