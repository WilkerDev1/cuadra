// Quien arma los libros de ejemplo en la app (CuadraDeps.demoBuilder): un worker de usar y tirar por libro, con su
// propio SQLite en memoria (builder.worker.ts). El libro abierto no se toca hasta que el núcleo mete el resultado.
import type { DemoBook, DemoBuilder } from '../../core';
import type { BuildReply } from './protocol';

/** Sin una palabra en este tiempo, se da por perdido: mejor anotarlos aquí que esperar para siempre. */
const SILENCE_MS = 45_000;

export function createDemoBuilder(
  spawn: () => Worker = () => new Worker(new URL('./builder.worker.ts', import.meta.url), { type: 'module' }),
): DemoBuilder {
  return (request, onProgress) =>
    new Promise<DemoBook>((resolve, reject) => {
      const worker = spawn(); // si no hay workers, lanza y la promesa se rechaza
      const rows = new Map<string, DemoBook['tables'][keyof DemoBook['tables']]['rows']>();
      let silence: ReturnType<typeof setTimeout> | undefined;
      const end = (settle: () => void): void => {
        clearTimeout(silence);
        worker.terminate();
        settle();
      };
      const wait = (): void => {
        clearTimeout(silence);
        silence = setTimeout(() => end(() => reject(new Error('El constructor del ejemplo no responde'))), SILENCE_MS);
      };
      worker.addEventListener('error', (event) => end(() => reject(new Error((event as ErrorEvent).message || 'El constructor del ejemplo falló'))));
      worker.addEventListener('message', ({ data }: MessageEvent<BuildReply>) => {
        wait();
        switch (data.type) {
          case 'progress':
            onProgress(data.progress);
            break;
          case 'rows': {
            const list = rows.get(data.table);
            if (list === undefined) rows.set(data.table, [...data.rows]);
            else list.push(...data.rows);
            break;
          }
          case 'error':
            end(() => reject(new Error(data.message)));
            break;
          case 'done':
            for (const [table, list] of rows) data.book.tables[table as keyof DemoBook['tables']].rows = list;
            end(() => resolve(data.book));
        }
      });
      wait();
      worker.postMessage(request);
    });
}
