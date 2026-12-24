import { useState } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { ExportButton } from '../../../app/data/ExportButton';
import { useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { exportTranslate } from '../../../app/data/sheets';
import { useToday } from '../../../app/state/day';
import { booksToSheets, cashEnd, type BooksPack, type Sheet } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { Skeleton } from '../../../ui';
import { booksDefs, rangeText, useBook, type Range } from '../data';
import { Fixes } from './Fixes';
import { Failed, Frame, Nothing } from './Frame';
import { BookPapers } from './Paper';

/** Lo que lleva el paquete, en su orden. */
const PACK = (['income', 'balance', 'cash', 'trial', 'journal', 'ledger'] as const).map((b) => `books.name.${b}`);

/** El paquete para el contador: todos los libros del periodo, en Excel o en papel, con un código que los respalda. */
export function Deliver({ range }: { range: Range }) {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const today = useToday();
  const space = useWorkspace().data?.name ?? '';
  const [code, setCode] = useState<{ display: string; of: string } | null>(null);
  const check = useBook(booksDefs.check(ws, range));
  const trial = useBook(booksDefs.trial(ws, range)).data;
  if (check.isError) return <Frame book="deliver"><Failed retry={() => void check.refetch()} /></Frame>;
  if (check.data === undefined || trial === undefined) return <Frame book="deliver"><Skeleton rows={4} /></Frame>;
  if (trial.rows.length === 0) return <Nothing book="deliver" titles={PACK} />;

  // El paquete cuenta hasta hoy: se nombra por lo que trae.
  const period = rangeText(range.from, cashEnd(range, today)!);
  const name = `${space} ${period} ${t('books.deliver.file')}`;
  const make = async (): Promise<{ pack: BooksPack; display: string }> => {
    const pack = await booksDefs.pack(ws, range)(cuadra);
    const { display } = await cuadra.books.issueCode(ws, pack, name);
    setCode({ display, of: period });
    return { pack, display };
  };
  const cover = (display: string): Sheet => ({
    name: t('books.deliver.cover'),
    columns: [{ key: 'what', header: t('books.name.deliver'), type: 'text', width: 28 }, { key: 'value', header: space, type: 'text', width: 40 }],
    rows: [
      [t('books.deliver.period'), period],
      [t('books.deliver.currency'), trial.currency.code],
      [t('books.deliver.issued'), formatDate(today)],
      [t('books.deliver.code'), display],
    ],
  });
  return (
    <Frame book="deliver">
      <Fixes check={check.data} />
      <section className="lb-pack">
        <h3 className="t-headline-sm">{`${space}, ${period}`}</h3>
        <p>{t(check.data.ready ? 'books.deliver.ready' : 'books.deliver.what')}</p>
        <ExportButton
          variant="filled"
          size="lg"
          source={{
            name,
            sheets: async () => {
              const { pack, display } = await make();
              return [cover(display), ...booksToSheets(pack, { t: exportTranslate(t), date: formatDate })];
            },
            printable: async () => {
              const { pack, display } = await make();
              const { journal, ledgers: _, ...statements } = pack;
              return <BookPapers {...statements} adjustments={{ ...journal, entries: journal.entries.filter((e) => e.kind === 'adjustment') }} stamp={{ space, code: display, issued: today }} />;
            },
          }}
        />
        {code === null || code.of !== period ? null : (
          <p className="lb-pack__code" role="status">
            {t('books.deliver.done')} <strong className="num">{code.display}</strong>
          </p>
        )}
      </section>
    </Frame>
  );
}
