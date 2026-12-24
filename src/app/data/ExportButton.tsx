import { Download, FileDown, FileSpreadsheet, Printer, Share2, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Sheet } from '../../core';
import { useT } from '../../i18n';
import { Menu, SplitButton, useInBarMenu, type ButtonSize, type MenuItem } from '../../ui';
import { Delivered } from '../../ui/domain/hidden';
import { useUiStore } from '../state/uiStore';
import { canShareFile, fileStem, saveFileOrWarn, shareFile } from './download';
import { errorMessage } from './errorMessage';
import { MIME, sheetsToCsv, sheetsToXlsxBlob } from './sheets';

/** Lo que una pantalla da para exportarse. Las hojas se piden al tocar: pueden leer mucho más de lo que se ve. */
export interface ExportSource {
  /** De qué es: «Movimientos Colmado La Esquina noviembre 2026». De aquí sale el nombre del archivo. */
  name: string;
  /** Para Excel, todas las que ayuden; para CSV, la tabla que se ve: un CSV con varias tablas no lo lee ningún programa. */
  sheets(format: 'xlsx' | 'csv'): Promise<readonly Sheet[]>;
  /**
   * Lo que se imprime o se guarda en PDF. Una función lo prepara al tocar (leer el libro entero, pedir su código). Sin él
   * no hay PDF.
   */
  printable?: ReactNode | (() => Promise<ReactNode>);
}

export type ExportFormat = 'pdf' | 'xlsx' | 'csv' | 'share';
const ICON: Record<ExportFormat, LucideIcon> = { pdf: Printer, xlsx: FileSpreadsheet, csv: FileDown, share: Share2 };

/** Con qué se comparte: Excel si el navegador lo acepta; si no, CSV; `null` si no comparte archivos. */
export function shareFormat(can: (name: string, mime: string) => boolean = canShareFile): 'xlsx' | 'csv' | null {
  return can('a.xlsx', MIME.xlsx) ? 'xlsx' : can('a.csv', MIME.csv) ? 'csv' : null;
}

/** Lo que se puede hacer con algo, en su orden, y cuál va a la vista: lo último que se usó, si aquí se puede. */
export function exportChoices(input: { printable: boolean; share: boolean; last: ExportFormat }): { main: ExportFormat; rest: ExportFormat[] } {
  const all: ExportFormat[] = [...(input.printable ? (['pdf'] as const) : []), 'xlsx', 'csv', ...(input.share ? (['share'] as const) : [])];
  const main = all.includes(input.last) ? input.last : 'xlsx';
  return { main, rest: all.filter((f) => f !== main) };
}

async function fileOf(source: ExportSource, kind: 'xlsx' | 'csv'): Promise<{ blob: Blob; name: string }> {
  const sheets = await source.sheets(kind);
  const blob = kind === 'xlsx' ? await sheetsToXlsxBlob(sheets) : new Blob([sheetsToCsv(sheets)], { type: MIME.csv });
  return { blob, name: `${fileStem(source.name)}.${kind}` };
}

export interface ExportButtonProps {
  source: ExportSource;
  variant?: 'filled' | 'secondary';
  size?: ButtonSize;
  /** Un solo icono que abre todas las formas: para la línea del título en estrecho. */
  bare?: boolean;
  /** Nada que exportar todavía. */
  disabled?: boolean;
  className?: string;
}

type Exporter = { main: ExportFormat; rest: ExportFormat[]; busy: boolean; run: (format: ExportFormat) => Promise<void>; print: ReactNode };

/** Las formas de exportar como acciones de un menú, lo último usado primero. */
export function exportItems({ main, rest, busy, run }: Exporter, t: (key: `common.export.${ExportFormat}Label`) => string): MenuItem[] {
  return [main, ...rest].map((f) => ({ id: `export-${f}`, label: t(`common.export.${f}Label`), icon: ICON[f], disabled: busy, onSelect: () => void run(f) }));
}

/** Exportar algo desde donde no cabe `ExportButton`: el ⋯ de lo marcado. `print` se pinta siempre. */
export function useExport(source: ExportSource): Exporter {
  const t = useT();
  const last = useUiStore((s) => s.exportAs);
  const setLast = useUiStore((s) => s.setExportAs);
  const pushToast = useUiStore((s) => s.pushToast);
  const [busy, setBusy] = useState(false);
  // Cuenta de impresiones: cada toque monta un papel nuevo aunque el navegador no avise de que terminó el anterior.
  const [printing, setPrinting] = useState(0);
  const [paper, setPaper] = useState<ReactNode>(null);
  const share = useMemo(() => shareFormat(), []);
  const { main, rest } = exportChoices({ printable: source.printable !== undefined, share: share !== null, last });

  const send = async (file: { blob: Blob; name: string }) => {
    // Si preparar el archivo se comió el permiso del toque, el aviso trae el suyo para compartir.
    if ((await shareFile(file.blob, file.name)) === 'blocked') {
      pushToast({ message: 'common.export.ready', params: { name: file.name }, action: { label: 'common.export.share', run: () => void send(file) } });
    }
  };
  const run = async (format: ExportFormat) => {
    setLast(format);
    if (format === 'pdf' && typeof source.printable !== 'function') {
      setPaper(source.printable);
      setPrinting((n) => n + 1);
      return;
    }
    setBusy(true);
    try {
      if (format === 'pdf') {
        setPaper(await (source.printable as () => Promise<ReactNode>)());
        setPrinting((n) => n + 1);
        return;
      }
      const file = await fileOf(source, format === 'share' ? (share ?? 'csv') : format);
      if (format === 'share') await send(file);
      else if ((await saveFileOrWarn(file.blob, file.name)) !== 'cancelled') pushToast({ message: 'common.export.saved', params: { name: file.name } });
    } catch (error) {
      pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };
  const print =
    printing > 0 ? (
      <Print key={printing} name={fileStem(source.name)} onDone={() => setPrinting(0)}>
        {paper}
      </Print>
    ) : null;
  return { main, rest, busy, run, print };
}

/** Exportar, igual en toda la app: lo último usado a la vista (PDF, Excel, CSV o Compartir) y lo demás en la flecha. */
export function ExportButton({ source, variant = 'secondary', size = 'md', bare = false, disabled = false, className }: ExportButtonProps) {
  const t = useT('common');
  const tAll = useT();
  const exporter = useExport(source);
  const { main, rest, busy, run, print } = exporter;
  const items = exportItems(exporter, tAll).map((x) => ({ ...x, disabled: busy || disabled }));
  // En el teléfono va dentro del ⋯ de la cabecera, detrás de lo propio de la pantalla.
  const inBar = useInBarMenu(t('export.menu'), items, 1);
  return (
    <>
      {inBar ? null : bare ? (
        <Menu label={t('export.menu')} icon={Download} items={items} {...(className === undefined ? {} : { className })} />
      ) : (
        <SplitButton
          variant={variant}
          size={size}
          icon={ICON[main]}
          label={t(`export.${main}Label`)}
          menuLabel={t('export.more')}
          disabled={disabled}
          loading={busy}
          onClick={() => void run(main)}
          items={rest.map((f) => ({ id: f, label: t(`export.${f}`), icon: ICON[f], onSelect: () => void run(f) }))}
          {...(className === undefined ? {} : { className })}
        >
          {t(size === 'lg' ? `export.${main}Label` : `export.${main}`)}
        </SplitButton>
      )}
      {print}
    </>
  );
}

/** El papel de lo que se entrega: solo se ve al imprimir, y con sus montos aunque la pantalla los esconda. */
export function PrintPaper({ children }: { children: ReactNode }) {
  return (
    <Delivered.Provider value>
      <div className="ui-print">{children}</div>
    </Delivered.Provider>
  );
}

/** Imprime solo su contenido. El PDF toma su nombre del título del documento. */
export function Print({ name, onDone, children }: { name: string; onDone: () => void; children: ReactNode }) {
  useEffect(() => {
    const { title, documentElement: root } = document;
    const finish = () => onDone();
    document.title = name;
    root.dataset['printing'] = '';
    window.addEventListener('afterprint', finish, { once: true });
    // Un fotograma para que el papel esté pintado. `print` detiene la página mientras el diálogo está abierto.
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('afterprint', finish);
      document.title = title;
      delete root.dataset['printing'];
    };
    // Se imprime una vez por toque.
  }, []);
  return createPortal(<PrintPaper>{children}</PrintPaper>, document.body);
}
