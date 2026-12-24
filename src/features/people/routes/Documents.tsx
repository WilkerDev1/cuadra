// ajustes/documentos: lo que llevan los papeles del negocio (logotipo, RNC, cómo pagar) y por qué número empiezan.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { prepareLogo } from '../../../app/paper/images';
import { PaperStrips } from '../../../app/paper/PaperView';
import { AutoText, SettingsPage, useSettingsSpace, useSpaceSettingParts } from '../../../app/settings';
import { useToday } from '../../../app/state/day';
import { formatTaxId, guessTaxId, type Id, type InvoiceIssuerSettings, type InvoiceKind } from '../../../core';
import { useT } from '../../../i18n';
import { Button, Field, FieldGroup, Input, Skeleton } from '../../../ui';
import { letterheadStrips } from '../paper/letterheadStrips';
import { pushToast, usePaperWords } from '../use';
import '../people.css';

export function Component() {
  const ws = useSettingsSpace()?.id;
  return (
    <SettingsPage section="documents" wide>
      {ws === undefined ? <Skeleton rows={6} /> : <Panel ws={ws} />}
    </SettingsPage>
  );
}

const KINDS = ['invoice', 'quote', 'credit_note'] as const satisfies readonly InvoiceKind[];

function Panel({ ws }: { ws: Id }) {
  const t = useT();
  const today = useToday();
  const words = usePaperWords();
  const [typed, save] = useSpaceSettingParts(ws, 'invoices.issuer');
  const next = useCuadraQuery({ ...queryDefs.invoiceDefaults(ws, { kind: 'invoice', date: today }), keepPrevious: true }).data;
  const issuer = next?.issuer;
  /** Lo que se está escribiendo: el membrete lo enseña letra a letra, antes de guardarlo. */
  const [draft, setDraft] = useState<Partial<InvoiceIssuerSettings>>({});
  useEffect(() => setDraft({}), [typed]);
  const strips = useMemo(
    () => (issuer === undefined || next === undefined ? [] : letterheadStrips({ ...issuer, ...draft }, { number: next.nextNumber, date: next.issueDate }, words)),
    [issuer, draft, next, words],
  );
  if (typed === undefined || issuer === undefined) return <Skeleton rows={6} />;

  // Lo que dice el perfil fiscal manda: se enseña y se cambia allí.
  const fiscal = (key: 'legalName' | 'taxId') => issuer[key] !== typed[key];
  const bind = (key: keyof InvoiceIssuerSettings) => ({
    onDraft: (value: string | null) => setDraft((d) => ({ ...d, [key]: value ?? typed[key] })),
    onSave: (value: string) => save({ [key]: value }, { key: 'invoices.settings.saved' }),
  });
  const doc = guessTaxId(issuer.taxId);
  const taxId = doc === null ? issuer.taxId : formatTaxId(doc);
  const own = bind('taxId');
  return (
    <div className="ppl-docs">
      <PaperStrips strips={strips} label={t('invoices.settings.preview')} />
      <FieldGroup>
        <Logo ws={ws} src={issuer.logoDataUrl} />
        {fiscal('legalName') ? (
          <Field label={t('contacts.legalName')} half="wide" lock={t('invoices.settings.fromFiscal')}><Input value={issuer.legalName} /></Field>
        ) : (
          <AutoText label={t('contacts.legalName')} half="wide" value={typed.legalName} maxLength={200} autoComplete="organization" {...bind('legalName')} />
        )}
        {fiscal('taxId') ? (
          <Field label={t('contacts.taxId')} half lock={t('invoices.settings.fromFiscal')}><Input value={taxId} /></Field>
        ) : (
          <AutoText
            label={t('contacts.taxId')} half format="taxId" value={taxId} maxLength={20}
            check={(v) => (v === '' || guessTaxId(v) !== null ? null : t('contacts.taxId.length'))}
            onDraft={own.onDraft}
            onSave={(v) => own.onSave(guessTaxId(v)?.value ?? v)}
          />
        )}
        <AutoText label={t('contacts.phone')} half type="tel" value={typed.phone} maxLength={60} autoComplete="tel" {...bind('phone')} />
        <AutoText label={t('contacts.email')} half="wide" type="email" value={typed.email} maxLength={120} autoComplete="email" {...bind('email')} />
        <AutoText label={t('contacts.address')} wrap value={typed.address} maxLength={300} autoComplete="street-address" {...bind('address')} />
        <AutoText label={t('invoices.settings.footer')} help={t('invoices.settings.footer.help')} multiline value={typed.footer} maxLength={1000} {...bind('footer')} />
      </FieldGroup>
      <StartNumbers ws={ws} />
    </div>
  );
}

function Logo({ ws, src }: { ws: Id; src: string | null }) {
  const t = useT();
  const cuadra = useCuadra();
  const reversible = useReversible();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const set = (logoDataUrl: string | null) =>
    reversible(
      async () => {
        await cuadra.workspaces.update(ws, { logoDataUrl });
        return () => cuadra.workspaces.update(ws, { logoDataUrl: src });
      },
      { key: logoDataUrl === null ? 'invoices.settings.logoGone' : 'invoices.settings.logoSaved' },
    );
  const pick = async (chosen: File | undefined) => {
    if (chosen === undefined) return;
    setBusy(true);
    try {
      await set(await prepareLogo(chosen));
    } catch {
      pushToast({ message: 'invoices.settings.logo.bad', tone: 'warn' });
    }
    setBusy(false);
  };
  return (
    <div className="ui-field ppl-logo">
      <span className="ppl-logo__name">{t('invoices.settings.logo')}</span>
      {src === null ? null : <Button size="sm" variant="ghost" onClick={() => void set(null)}>{t('invoices.settings.logo.drop')}</Button>}
      <Button size="sm" loading={busy} {...(src === null ? { icon: ImagePlus } : {})} onClick={() => file.current?.click()}>{t(src === null ? 'invoices.settings.logo.put' : 'invoices.settings.logo.change')}</Button>
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
    </div>
  );
}

/** Por qué número se empieza, para quien viene de un talonario. Con uno emitido, sigue de ese y ya no se elige. */
function StartNumbers({ ws }: { ws: Id }) {
  const t = useT();
  const today = useToday();
  const [start, save] = useSpaceSettingParts(ws, 'invoices.start');
  const next = {
    invoice: useCuadraQuery(queryDefs.invoiceDefaults(ws, { kind: 'invoice', date: today })).data?.nextNumber,
    quote: useCuadraQuery(queryDefs.invoiceDefaults(ws, { kind: 'quote', date: today })).data?.nextNumber,
    credit_note: useCuadraQuery(queryDefs.invoiceDefaults(ws, { kind: 'credit_note', date: today })).data?.nextNumber,
  };
  if (start === undefined) return null;
  const free = KINDS.filter((k) => next[k] === (start[k] ?? 1));
  if (free.length === 0) return null;
  return (
    <FieldGroup title={t('invoices.settings.start')}>
      {free.map((k, i) => (
        <AutoText
          key={k} half={free.length % 2 === 0 || i < free.length - 1} label={t(`invoices.settings.start.${k}`)} className="num" inputMode="numeric" maxLength={9} value={String(start[k] ?? 1)}
          check={(v) => (/^[1-9]\d{0,8}$/.test(v) ? null : t('invoices.settings.start.bad'))}
          onSave={(v) => save({ [k]: Number(v) }, { key: 'invoices.settings.saved' })}
        />
      ))}
    </FieldGroup>
  );
}
