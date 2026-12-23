// Un campo para poner el comprobante como se tenga: el número, el enlace del QR, el XML entero o la foto del QR.
import { useEffect, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { formatTaxId, parseVoucher, type EcfReading, type Minor } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Button, Field, FieldGroup, Input } from '../../../ui';
import { looksLikeEcf } from '../model';

interface QrReader {
  detect(image: ImageBitmap): Promise<Array<{ rawValue: string }>>;
}
type QrReaderClass = new (options: { formats: string[] }) => QrReader;
const qrReader = (): QrReaderClass | undefined => (globalThis as { BarcodeDetector?: QrReaderClass }).BarcodeDetector;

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
  pick: (file: File) => Promise<void>;
}

export function useVoucherEntry(initial = ''): VoucherEntry {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const [text, setRaw] = useState(initial);
  const [reading, setReading] = useState<EcfReading | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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
  const pick = async (file: File) => {
    if (!file.type.startsWith('image/')) return setText(await file.text());
    const Reader = qrReader();
    try {
      const image = await createImageBitmap(file);
      const found = Reader === undefined ? undefined : (await new Reader({ formats: ['qr_code'] }).detect(image))[0]?.rawValue;
      image.close();
      if (found === undefined) setError(t('taxes.ecf.noQr'));
      else setText(found);
    } catch {
      setError(t('taxes.ecf.noQr'));
    }
  };
  return { text, setText, reading, number: parsed?.ok === true ? parsed.value.value : null, error, setError, busy, pick };
}

export function VoucherField({ entry, label, expectedMinor, autoFocus }: { entry: VoucherEntry; label: string; /** Lo anotado, para avisar si no es el mismo papel. */ expectedMinor?: Minor; autoFocus?: boolean }) {
  const t = useT();
  const file = useRef<HTMLInputElement>(null);
  const parsed = entry.reading === null && entry.text.trim() !== '' && !looksLikeEcf(entry.text) ? parseVoucher(entry.text) : null;
  const suggestion = parsed !== null && !parsed.ok ? parsed.error.suggestion : null;
  const canPhoto = qrReader() !== undefined;
  return (
    <div className="tx-voucher">
      <FieldGroup>
        <Field label={label} {...(entry.error === null ? {} : { error: entry.error })}>
          <Input value={entry.text} onChange={(e) => entry.setText(e.currentTarget.value)} placeholder="B0100000123" autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus={autoFocus} className="num" />
        </Field>
      </FieldGroup>
      {suggestion === null ? null : <Button size="sm" className="tx-suggest" onClick={() => entry.setText(suggestion)}>{t('taxes.fix.use', { value: suggestion })}</Button>}
      {entry.reading === null ? (
        <>
          <Button size="sm" variant="ghost" icon={FileUp} loading={entry.busy} onClick={() => file.current?.click()}>{t(canPhoto ? 'taxes.ecf.pickBoth' : 'taxes.ecf.pick')}</Button>
          <input
            ref={file}
            type="file"
            hidden
            accept={`.xml,text/xml,application/xml${canPhoto ? ',image/*' : ''}`}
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
