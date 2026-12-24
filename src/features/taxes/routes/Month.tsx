// /e/:ws/impuestos?periodo=2026-11: cuánto sale, qué se presenta y cuándo, y qué falta para que salga bien.
import { FileStack, Scale, Tags } from 'lucide-react';
import { useRef } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { ExportButton } from '../../../app/data/ExportButton';
import { useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { exportTranslate } from '../../../app/data/sheets';
import { resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { fiscalPackToSheets, shiftMonth } from '../../../core';
import { useT } from '../../../i18n';
import { Menu, MonthStepper, PageHeader, Skeleton } from '../../../ui';
import { Agenda } from '../components/Agenda';
import { Before, ClosedNote, Failed, useFocusWhenLost } from '../components/bits';
import { Hero, NextHero } from '../components/Hero';
import { NotYours, ToFix, Unsure, Withheld } from '../components/Side';
import { Start } from '../components/Start';
import { taxDefs, useFiscalMonth, useTax } from '../data';
import { dueGroups, toFile } from '../model';
import { monthText } from '../words';
import '../taxes.css';

export function Component() {
  const t = useT();
  const cuadra = useCuadra();
  const go = useGo();
  const ws = useWorkspaceId();
  const space = useWorkspace().data?.name ?? '';
  const { month, last, setMonth } = useFiscalMonth();
  const q = useTax(taxDefs.month(ws, month ?? last), month !== undefined);
  const next = useTax(taxDefs.next(ws)).data;
  const m = q.data;
  // Al volver de poner los datos fiscales, la pantalla es otra: el foco va a su título.
  const asked = useRef(false);
  if (m?.profile === null) asked.current = true;
  const page = useFocusWhenLost<HTMLDivElement>(asked.current && m?.profile != null);
  // En el teléfono, la barra de arriba solo tiene sitio para el icono.
  const wide = atLeast(useBreakpoint(), 'expanded');
  const settings = (path: string) => () => go(resolveTo('workspace', `ajustes/impuestos${path}`, ws));
  // Sin datos fiscales no hay nada que entregar ni que ordenar.
  const known = m !== undefined && m.profile !== null;
  const header = (
    <PageHeader
      title={t('taxes.title')}
      {...(month === undefined || (m !== undefined && !known) ? {} : { tools: <MonthStepper label={monthText(month)} onStep={(by) => setMonth(shiftMonth(month, by))} nextDisabled={month >= last} /> })}
      {...(known
        ? {
            actions: (
              <>
                <ExportButton bare={!wide} source={{ name: `${t('taxes.title')} ${space} ${monthText(m.month)}`, sheets: async () => fiscalPackToSheets(await cuadra.fiscal.pack(ws, m.month), { t: exportTranslate(t) }) }} />
                <Menu
                  label={t('taxes.more')}
                  items={[
                    { id: 'profile', label: t('taxes.settings.who'), icon: Scale, onSelect: settings('') },
                    { id: 'types', label: t('taxes.types.title'), icon: Tags, onSelect: settings('/tipos') },
                    { id: 'sequences', label: t('taxes.seq.title'), icon: FileStack, onSelect: settings('/comprobantes') },
                  ]}
                />
              </>
            ),
          }
        : {})}
    />
  );
  if (q.isError) return <div className="tx">{header}<Failed retry={() => void q.refetch()} /></div>;
  if (m === undefined || month === undefined) return <div className="tx">{header}<Skeleton rows={6} /></div>;
  if (m.profile === null) return <div className="tx">{header}<Start month={m.month} now={last} /></div>;
  const since = m.profile.since;
  const before = since !== undefined && m.month < since;
  return (
    <div ref={page} className="tx" data-loading={q.isPlaceholderData || undefined}>
      {header}
      {before ? (
        <Before since={since} onGo={() => setMonth(since)} />
      ) : (
        <>
          {m.vat.applies ? <Hero m={m} running={m.month === last} /> : <NextHero next={dueGroups(toFile(m).filter((o) => o.note !== 'profile_unknown'))[0]?.items[0] ?? next ?? null} month={m.month} />}
          {m.vat.applies ? null : <ClosedNote m={m} />}
          <div className="tx-two">
            <Agenda m={m} />
            <div className="tx-side">
              <ToFix m={m} />
              <Unsure m={m} />
              <Withheld m={m} />
              <NotYours m={m} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
