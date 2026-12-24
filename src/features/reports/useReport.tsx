import { useCuadra } from '../../app/data/CuadraProvider';
import { fileStem } from '../../app/data/download';
import type { ExportSource } from '../../app/data/ExportButton';
import { useWorkspaceId } from '../../app/data/hooks';
import { exportTranslate } from '../../app/data/sheets';
import { useCuadraQuery } from '../../app/data/useCuadraQuery';
import { reportToSheets, type Id, type IssuedPaper, type ReportDocument, type ReportRecipe } from '../../core';
import { useT } from '../../i18n';
import { reportsDefs } from './data';
import { deliveredOf, issueTitle } from './model';
import { documentTitle, ReportPaper } from './ReportPaper';

/** Informe armado por el núcleo; se rearma solo cuando cambian los movimientos, cuentas o campos. */
export function useReportDoc(workspaceId: Id, recipe: ReportRecipe | null) {
  return useCuadraQuery({ ...reportsDefs.build(workspaceId, recipe), enabled: recipe !== null, keepPrevious: true });
}

export interface Delivery {
  /** El nombre que lleva: el que le puso la persona o el que dice qué es. */
  heading: string;
  /** Nombre del archivo, sin extensión. */
  stem: string;
  source: ExportSource;
  /** Este mismo papel, si ya salió. */
  delivered: IssuedPaper | undefined;
}

/**
 * Un informe listo para salir. Sale siempre con su código, que queda anotado: por él se sabe que ya se entregó y, con el
 * papel en la mano, si el libro sigue igual. `whole` arma el documento entero al exportar, si lo que se ve es la portada.
 */
export function useDelivery(doc: ReportDocument | undefined, name: string | undefined, whole?: ReportRecipe): Delivery {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const issued = useCuadraQuery(reportsDefs.issued(ws)).data;
  const tReports = useT('reports');
  const kind = doc === undefined ? '' : documentTitle(tReports, doc);
  const heading = name ?? kind;
  const stem = doc === undefined ? t('reports.file.base') : fileStem(heading, doc.meta.workspaceName, doc.meta.period.label);
  const send = async () => {
    const full = whole === undefined ? doc! : await cuadra.reports.build(ws, whole);
    const { display } = await cuadra.reports.issueCode(ws, full, issueTitle(heading, full));
    return { full, display };
  };
  return {
    heading,
    stem,
    delivered: doc === undefined ? undefined : deliveredOf(issued, issueTitle(heading, doc)),
    source: {
      name: stem,
      sheets: async (format) => {
        const { full, display } = await send();
        const sheets = reportToSheets(full, exportTranslate(t));
        // Un CSV lleva una sola tabla: el código va en el Excel y en el papel.
        return format === 'csv' ? sheets : [...sheets, { name: t('reports.doc.codeSheet'), columns: [{ key: 'code', header: t('reports.doc.codeName'), type: 'text' as const, width: 28 }], rows: [[display]] }];
      },
      printable: async () => {
        const { full, display } = await send();
        return <ReportPaper doc={full} title={heading} kindLine={name === undefined ? undefined : kind} code={display} />;
      },
    },
  };
}
