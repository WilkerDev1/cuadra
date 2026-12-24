// Un campo para poner el comprobante como se tenga: el número, el enlace del QR, el XML entero, o la foto o el PDF con su QR.
import { useEffect, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { readQr } from '../../../app/data/qr';
import { PdfPassword } from '../../../app/record/PdfPassword';
import { isPdf, lookAtPdf } from '../../../app/record/pdfPaper';
import { useToday } from '../../../app/state/day';
import { formatTaxId, isDomainError, parseVoucher, type EcfReading, type Minor } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Button, Field, FieldGroup, Input } from '../../../ui';
import { looksLikeEcf } from '../model';

export interface VoucherEntry {
  text: string;
  setText: (text: string) => void;
  /** Lo que dice el comprobante electrónico que se pegó. */
  reading: EcfReading | null;
  /** El número, ya limpio. `null`: no lo es, o es un electrónico entero. */
  number: string | null;
  error: string | null;
  setError: (error: string | null) => void;
  busy: boolean;
  pick: (file: File, password?: string) => Promise<void>;
  /** Un PDF que pide contraseña. */
  locked: { file: File; wrong: boolean } | null;
}

export function useVoucherEntry(initial = ''): VoucherEntry {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const [text, setRaw] = useState(initial);
  const [reading, setReading] = useState<EcfReading | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState<{ file: File; wrong: boolean } | null>(null);
  const today = useToday();
  const ecf = looksLikeEcf(text);
  useEffect(() => {
    setReading(null);
    if (!ecf) return;
    let live = true;
    setBusy(true);
    cuadra.fiscal.readEcf(ws, text).then(
      (r) => live && setReading(r),
      (e: unknown) => live && setError(errorMessage(e, t)),
    ).finally(() => live && setBusy(false));
    return () => {
      live = false;
      setBusy(false);
    };
  }, [cuadra, ws, text, ecf, t]);
  const parsed = ecf ? null : parseVoucher(text);
  const setText = (next: string) => {
    setRaw(next);
    setError(null);
  };
  /** Los QR del papel: de la foto, o de las hojas del PDF dibujadas. */
  const codesOf = async (file: File, password?: string): Promise<readonly string[]> => {
    if (!isPdf(file)) return readQr(file);
    const look = await lookAtPdf(file, today, password);
    if (look.qrMissing) throw new Error('el lector de QR no cargó');
    return look.codes;
  };
  const pick = async (file: File, password?: string) => {
    if (!isPdf(file) && !file.type.startsWith('image/')) return setText(await file.text());
    setError(null);
    setBusy(true);
    try {
      const found = await codesOf(file, password);
      setLocked(null);
      // Una factura lleva a veces otro QR, para pagar o para seguirlos.
      const text = found.find((x) => /dgii\.gov\.do/i.test(x)) ?? found[0];
      if (text === undefined) setError(t(isPdf(file) ? 'taxes.ecf.noQrPdf' : 'taxes.ecf.noQr'));
      else setText(text);
    } catch (error) {
      const reason = isDomainError(error) ? error.details?.['reason'] : null;
      if (reason === 'password' || reason === 'wrong_password') setLocked({ file, wrong: reason === 'wrong_password' });
      else setError(isDomainError(error) ? errorMessage(error, t) : t(isPdf(file) ? 'common.ecf.offlinePdf' : 'common.ecf.offline'));
    } finally {
      setBusy(false);
    }
  };
  return { text, setText, reading, number: parsed?.ok === true ? parsed.value.value : null, error, setError, busy, pick, locked };
}

export function VoucherField({ entry, label, expectedMinor, autoFocus }: { entry: VoucherEntry; label: string; /** Lo anotado, para avisar si no es el mismo papel. */ expectedMinor?: Minor; autoFocus?: boolean }) {
  const t = useT();
  const file = useRef<HTMLInputElement>(null);
  const parsed = entry.reading === null && entry.text.trim() !== '' && !looksLikeEcf(entry.text) ? parseVoucher(entry.text) : null;
  const suggestion = parsed !== null && !parsed.ok ? parsed.error.suggestion : null;
  return (
    <div className="tx-voucher">
      <FieldGroup>
        <Field label={label} {...(entry.error === null ? {} : { error: entry.error })}>
          <Input value={entry.text} onChange={(e) => entry.setText(e.currentTarget.value)} placeholder="B0100000123" autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus={autoFocus} className="num" />
        </Field>
      </FieldGroup>
      {suggestion === null ? null : <Button size="sm" className="tx-suggest" onClick={() => entry.setText(suggestion)}>{t('taxes.fix.use', { value: suggestion })}</Button>}
      {entry.locked === null || entry.reading !== null ? null : <PdfPassword name={entry.locked.file.name} wrong={entry.locked.wrong} busy={entry.busy} onOpen={(password) => void entry.pick(entry.locked!.file, password)} />}
      {entry.reading === null ? (
        <>
          <Button size="sm" variant="ghost" icon={FileUp} loading={entry.busy} onClick={() => file.current?.click()}>{t('taxes.ecf.pick')}</Button>
          <input
            ref={file}
            type="file"
            hidden
            accept=".xml,text/xml,application/xml,image/*,.pdf,application/pdf"
            onChange={(e) => {
              const picked = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (picked !== undefined) void entry.pick(picked);
            }}
          />
        </>
      ) : (
        <Reading r={entry.reading} {...(expectedMinor === undefined ? {} : { expectedMinor })} />
      )}
    </div>
  );
}

/** Lo que dice el comprobante electrónico, antes de guardarlo. */
function Reading({ r, expectedMinor }: { r: EcfReading; expectedMinor?: Minor }) {
  const t = useT();
  const currency = useCurrency();
  const { document: d, draft } = r;
  const other = expectedMinor !== undefined && expectedMinor !== d.totalMinor;
  const warnings = draft.warnings.filter((w) => w !== 'no_credit' || draft.direction === 'purchase');
  return (
    <div className="tx-ecf" role="status">
      <p className="tx-ecf__who">
        <strong>{draft.counterparty.name ?? d.issuerName ?? (draft.counterparty.taxId === null ? formatTaxId(d.issuer) : formatTaxId(draft.counterparty.taxId))}</strong>
        <AmountText minor={d.totalMinor} currency={currency} neutral />
      </p>
      <p className="num">{[d.voucher, d.date === null ? null : formatDate(d.date)].filter(Boolean).join(' · ')}</p>
      {other ? <p className="tx-warn">{t('taxes.ecf.other')}</p> : null}
      {warnings.map((w) => <p key={w} className="tx-warn">{t(`fiscal.ecf.${w}`)}</p>)}
      <p className="tx-note">{t('fiscal.ecf.signature.not_checked')}</p>
    </div>
  );
}
