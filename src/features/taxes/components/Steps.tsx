// Los pasos para presentar una hoja. Cuadra hace el primero; los otros los hace la persona fuera, y aquí solo los anota.
import { useState, type ReactNode } from 'react';
import { Download, ExternalLink, TriangleAlert } from 'lucide-react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { saveFileOrWarn } from '../../../app/data/download';
import { errorMessage } from '../../../app/data/errorMessage';
import { useWorkspaceId } from '../../../app/data/hooks';
import { openExternal } from '../../../app/data/openExternal';
import { hrefFor, hrefOf, resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useUiStore } from '../../../app/state/uiStore';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { VOID_CODES, type FiscalFilePreview, type FiscalMonth, type Id, type MonthObligation } from '../../../core';
import { useT } from '../../../i18n';
import { Button, Disclosure, DoneMark, Field, FieldGroup, List, ListItem, Select, Skeleton } from '../../../ui';
import { useSkip } from '../actions';
import { taxDefs, taxHref, useTax } from '../data';
import { fixesOf, isEmpty, isFileForm, skipsMonth, whyBlocked, type FormId } from '../model';
import { useFocusWhenLost } from './bits';
import { useTaxWords } from '../words';

/** La herramienta de la DGII que revisa el archivo antes de subirlo (docs/FISCAL.md). */
const PREVALIDATOR = 'https://dgii.gov.do/herramientas/formularios/pre-validacion/Paginas/default.aspx';

export function Steps({ form, m, o }: { form: FormId; m: FiscalMonth; o: MonthObligation | undefined }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useTaxWords();
  const file = useTax(taxDefs.preview(ws, isFileForm(form) ? form : '606', m.month), isFileForm(form)).data;
  // Sin archivo no hay nada que revisar todavía: ese paso se lee, sin botón.
  const stuck = file?.text === null;
  // Al volver de marcarlo, el botón que abrió la hoja ya no está.
  const steps = useFocusWhenLost<HTMLElement>(o?.state ?? null);
  // Con la 60 por debajo de lo retenido, la Oficina Virtual no deja enviar el IT-1: se dice antes de copiar nada.
  const blocking = form === 'it1' ? m.vat.sheet.checks.filter((c) => c.code === 'withheld_differs' && c.blocks) : [];
  if (o === undefined) {
    const none = m.profile === null;
    return (
      <aside className="tx-steps">
        <p className="t-title">{t(none ? 'taxes.steps.noProfile' : 'taxes.steps.notYours')}</p>
        <Button variant={none ? 'filled' : 'ghost'} onClick={() => go(none ? taxHref(ws, '', m.month) : resolveTo('workspace', 'ajustes/impuestos', ws))}>{t(none ? 'taxes.settings.start' : 'taxes.settings.who')}</Button>
      </aside>
    );
  }
  const mark = (again = false) => go(taxHref(ws, `presentado/${form}`, m.month, { de: o.period, ...(again ? { otra: '1' } : {}) }));
  const zero = isEmpty(o);
  const lines = (o.figures?.['count'] ?? 0) > 0;
  const consumers = o.figures?.['consumers'] ?? 0;
  // Solo consumo: se escriben los totales del mes, y no hay archivo que bajar.
  const byHand = consumers > 0 && !lines;
  if (o.state === 'filed') {
    const f = o.filing!;
    return (
      <aside ref={steps} className="tx-steps tx-steps--done">
        <p className="tx-alldone"><DoneMark size="3rem" /><strong className="t-title-lg">{f.status === 'not_applicable' ? t('taxes.filed.skipped') : t(f.status === 'filed_zero' ? 'taxes.filed.zeroOn' : 'taxes.filed.on', { date: words.date(f.filedAt) })}</strong></p>
        {f.reference === '' ? null : <p className="num">{t('taxes.filed.reference', { reference: f.reference })}</p>}
        {o.changes.length === 0 ? null : <Declared o={o} again={() => mark(true)} />}
        <div className="tx-do"><Button fullWidth onClick={() => mark()}>{t('taxes.file.see')}</Button></div>
        {isFileForm(form) && lines ? <Again form={form} month={m.month} /> : null}
      </aside>
    );
  }
  const due = <p className="tx-steps__due" data-late={o.state === 'overdue' || undefined}>{words.due(o)}</p>;
  if (zero && o.state !== 'changed') {
    return (
      <aside ref={steps} className="tx-steps">
        {due}
        <ol>
          <Step title={t(skipsMonth(o) ? 'taxes.steps.skip' : o.whenEmpty === 'file_zero' ? 'taxes.steps.zero' : 'taxes.steps.zeroUnknown')}>
            {skipsMonth(o) ? <Skip o={o} /> : null}
          </Step>
          {skipsMonth(o) ? null : <Step title={t('taxes.steps.mark')}><Button variant="filled" size="lg" fullWidth onClick={() => mark()}>{t('taxes.file.markZero')}</Button></Step>}
        </ol>
      </aside>
    );
  }
  return (
    <aside ref={steps} className="tx-steps">
      {o.state === 'changed' ? <Changed o={o} m={m} /> : due}
      <ol>
        {!isFileForm(form) ? (
          <>
            {blocking.length > 0 ? <SheetBlocked m={m} checks={blocking} /> : <Step title={t('taxes.steps.copy')} />}
            <Step title={t('taxes.steps.type')} />
          </>
        ) : byHand ? null : (
          <>
            <FileStep form={form} m={m} />
            <Step title={t('taxes.steps.upload')}>{stuck ? null : <Button icon={ExternalLink} onClick={() => openExternal(PREVALIDATOR)}>{t('taxes.steps.check')}</Button>}</Step>
          </>
        )}
        {consumers > 0 ? <Step title={t('taxes.steps.consumers')} /> : null}
        <Step title={t('taxes.steps.mark')}>
          <Button {...(isFileForm(form) && !byHand ? {} : { variant: 'filled' as const, size: 'lg' as const, fullWidth: true })} onClick={() => mark(o.filing !== null)}>{t(o.state === 'changed' ? 'taxes.file.markAgain' : 'taxes.file.mark')}</Button>
        </Step>
      </ol>
    </aside>
  );
}

/** Una hoja vacía que no se presenta: con decirlo aquí, el mes queda hecho. */
function Skip({ o }: { o: MonthObligation }) {
  const t = useT();
  const skip = useSkip();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    await skip(o);
    setBusy(false);
  };
  return <Button variant="filled" size="lg" fullWidth loading={busy} onClick={() => void run()}>{t('taxes.file.skip')}</Button>;
}

function Step({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <li>
      <div>
        <p className="tx-steps__title">{title}</p>
        {children}
      </div>
    </li>
  );
}

function useDownload(form: '606' | '607' | '608' | '609', month: string, draft = false) {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const pushToast = useUiStore((s) => s.pushToast);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const file = await cuadra.fiscal.export(ws, form, month);
      const text = draft ? file.draft : file.text;
      // El borrador lo dice en el nombre: no es el que se sube.
      const name = draft ? file.fileName.replace(/\.txt$/i, '_BORRADOR.txt') : file.fileName;
      if (text != null && (await saveFileOrWarn(new Blob([text], { type: 'text/plain' }), name)) !== 'cancelled') pushToast({ message: 'common.export.saved', params: { name } });
    } catch (e) {
      pushToast({ message: 'common.error.toast', params: { message: errorMessage(e, t) }, tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };
  return { run: () => void run(), busy };
}

function Again({ form, month }: { form: '606' | '607' | '608' | '609'; month: string }) {
  const t = useT();
  const file = useDownload(form, month);
  return <Button variant="ghost" icon={Download} loading={file.busy} onClick={file.run}>{t('taxes.steps.downloadAgain')}</Button>;
}

/** El archivo, o qué le falta para salir. */
function FileStep({ form, m }: { form: '606' | '607' | '608' | '609'; m: FiscalMonth }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const file = useDownload(form, m.month);
  const draft = useDownload(form, m.month, true);
  const p = useTax(taxDefs.preview(ws, form, m.month)).data;
  if (p === undefined) return <li><Skeleton rows={1} /></li>;
  const blocked = whyBlocked(p);
  if (p.text === null) {
    const canFix = fixesOf(m).length > 0;
    // El motivo de una anulación se pone aquí mismo; lo demás, en su sitio.
    const unreasoned = p.problems.filter((x) => x.code === 'void_code_missing');
    const rest = blocked.filter((b) => b.code !== 'void_code_missing');
    return (
      <li data-blocked="">
        <div>
          <p className="tx-steps__title"><TriangleAlert aria-hidden="true" />{t('taxes.steps.blocked')}</p>
          {unreasoned.length === 0 ? null : <VoidCodes p={p} rows={unreasoned} />}
          {rest.length === 0 ? null : (
            <List label={t('taxes.steps.blocked')}>
              {rest.map((b) => {
                const to = b.ref === null ? null : hrefFor(b.ref, ws);
                return <ListItem key={b.code} title={t(`fiscal.file.${b.code}`)} wrap {...(b.count < 2 ? {} : { trailing: <span className="num">{b.count}</span> })} {...(canFix || to === null ? {} : { href: hrefOf(to), onOpen: () => go(to), chevron: true })} />;
              })}
            </List>
          )}
          {canFix && rest.length > 0 ? <Button variant="filled" size="lg" fullWidth onClick={() => go(taxHref(ws, 'arreglar', m.month))}>{t('taxes.fix.go')}</Button> : null}
          {p.draft === undefined ? null : <Button icon={Download} fullWidth loading={draft.busy} onClick={draft.run}>{t('taxes.steps.draft', { n: unreasoned.length })}</Button>}
        </div>
      </li>
    );
  }
  return (
    <Step title={t('taxes.steps.download')}>
      <Button variant="filled" size="lg" icon={Download} fullWidth loading={file.busy} onClick={file.run}>{t('taxes.steps.downloadFile')}</Button>
      <p className="tx-file num">{p.fileName}</p>
      {blocked.length === 0 ? null : (
        <Disclosure label={t('taxes.steps.warns')} aside={blocked.length}>
          <List label={t('taxes.steps.warns')}>{blocked.map((b) => <ListItem key={b.code} title={t(`fiscal.file.${b.code}`)} wrap {...(b.ref === null ? {} : { href: hrefOf(hrefFor(b.ref, ws)), onOpen: () => go(hrefFor(b.ref!, ws)) })} />)}</List>
        </Disclosure>
      )}
    </Step>
  );
}

/** A cada anulada sin motivo se le pone aquí; su número abre lo que era. */
function VoidCodes({ p, rows }: { p: FiscalFilePreview; rows: FiscalFilePreview['problems'] }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const set = useCuadraMutation((c, { id, code }: { id: Id; code: number }) => c.vouchers.void(id, { code }));
  const options = VOID_CODES.map((n) => ({ value: String(n), label: t(`invoices.void.code.${n}`) }));
  return (
    <FieldGroup>
      {rows.map((x) => {
        const number = p.lines[x.row! - 1]?.columns[0] ?? '';
        const to = x.ref === null ? null : hrefFor(x.ref, ws);
        return (
          <div key={x.id}>
            <Field label={t('taxes.steps.voidCode', { number })}>
              <Select value="" placeholder={t('taxes.steps.voidCodePick')} options={options} onChange={(v) => { if (v !== '') set.mutate({ id: x.id!, code: Number(v) }); }} />
            </Field>
            {to === null ? null : <Button variant="ghost" onClick={() => go(to)}>{t('taxes.steps.voidOpen', { number })}</Button>}
          </div>
        );
      })}
    </FieldGroup>
  );
}

/** La hoja del IT-1 no se puede enviar así: por qué, y dónde se arregla. */
function SheetBlocked({ m, checks }: { m: FiscalMonth; checks: FiscalMonth['vat']['sheet']['checks'] }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const missing = m.vat.sheet.checks.some((c) => c.code === 'withholding_box_missing');
  return (
    <li data-blocked="">
      <div>
        <p className="tx-steps__title"><TriangleAlert aria-hidden="true" />{t('taxes.steps.sheetBlocked')}</p>
        <p>{t(missing ? 'fiscal.check.withholding_box_missing' : `fiscal.check.${checks[0]!.code}`)}</p>
        {fixesOf(m).length === 0 ? null : <Button variant="filled" size="lg" fullWidth onClick={() => go(taxHref(ws, 'arreglar', m.month))}>{t('taxes.fix.go')}</Button>}
      </div>
    </li>
  );
}

/** Presentado y sin cambios en su mes, pero hoy saldría otra cifra: la del saldo a favor que viene de antes. */
function Declared({ o, again }: { o: MonthObligation; again: () => void }) {
  const t = useT();
  const words = useTaxWords();
  // Lo que se declara: el total y el saldo a favor. Lo demás sale de ellos.
  const said = o.changes.filter((c) => c.figure === 'totalMinor' || c.figure === 'newCreditMinor');
  return (
    <div className="tx-changed">
      <p className="t-title"><TriangleAlert aria-hidden="true" />{t('taxes.declared.title')}</p>
      <ul>{said.map((c) => <li key={c.figure} className="num">{t(`taxes.declared.${c.figure}`, { before: words.money(c.before), after: words.money(c.after) })}</li>)}</ul>
      <p>{t('taxes.declared.do')}</p>
      <Button variant="filled" fullWidth onClick={again}>{t('taxes.file.again')}</Button>
    </div>
  );
}

/** Se marcó presentado y el libro ya dice otra cosa: qué cambió, y con qué. */
function Changed({ o, m }: { o: MonthObligation; m: FiscalMonth }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useTaxWords();
  const since = m.issues.filter((i) => i.code === 'month_filed' && i.data['form'] === o.key && i.ref !== null);
  return (
    <div className="tx-changed">
      <p className="t-title"><TriangleAlert aria-hidden="true" />{t('taxes.changed.since', { date: words.date(o.filing!.filedAt) })}</p>
      <ul>{(o.changes.length === 0 ? [t('taxes.changed.other')] : words.changed(o)).map((c) => <li key={c}>{c}</li>)}</ul>
      {since.length === 0 ? null : (
        <Disclosure label={t('taxes.changed.with')} aside={since.length}>
          <List label={t('taxes.changed.with')}>
            {since.slice(0, 20).map((i) => <ListItem key={i.ref!.id} title={i.description} meta={i.contact?.name} href={hrefOf(hrefFor(i.ref!, ws))} onOpen={() => go(hrefFor(i.ref!, ws))} />)}
          </List>
        </Disclosure>
      )}
      <p>{t('taxes.changed.do')}</p>
    </div>
  );
}
