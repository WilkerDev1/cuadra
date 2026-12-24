// Mira las fotos y los PDF que se van añadiendo hasta dar con una factura electrónica. De una foto lee la original, antes de
// que se encoja para guardarla; de un PDF, además, lo que su texto dice sin duda. No frena nada: mientras busca se puede
// seguir escribiendo y guardar.
import { useEffect, useRef, useState } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useWorkspaceId } from '../../../app/data/hooks';
import { keepPdfReader } from '../../../app/data/pdf';
import { keepQrReader, readQr } from '../../../app/data/qr';
import { ecfAmong, ecfInLook } from '../../../app/record/ecfPhoto';
import { isPdf, lookAtPdf, type PdfLook } from '../../../app/record/pdfPaper';
import { isPhoto } from '../../../app/state/sharedText';
import { isDomainError, type Cuadra, type Id, type IsoDate, type PaperReading } from '../../../core';
import { t } from '../../../i18n';
import { useToday } from '../hooks';

export interface PhotoInvoice {
  /** El papel que se enseña junto al formulario: el de la factura o, si no hay, el primero. */
  file: File | null;
  /** Cómo se ve: la foto, o el PDF dibujado. null mientras se dibuja o si no se puede. */
  picture: Blob | null;
  searching: boolean;
  reading: PaperReading | null;
  /** Por qué no se pudo leer, dicho para quien anota. */
  problem: string | null;
  /** Ese PDF pide contraseña. */
  locked: { wrong: boolean; busy: boolean; open: (password: string) => void } | null;
}

/** Lo que se sabe de un papel ya mirado. */
interface Seen {
  problem: string | null;
  /** Solo de un PDF: una foto se enseña tal cual. */
  picture: Blob | null;
  locked: 'ask' | 'wrong' | null;
}
const NOTHING: Seen = { problem: null, picture: null, locked: null };

const reasonOf = (error: unknown): string => (isDomainError(error) ? String(error.details?.['reason']) : '');
const problemOf = (error: unknown, pdf: boolean): string => (isDomainError(error) ? errorMessage(error, t) : t(pdf ? 'common.ecf.offlinePdf' : 'common.ecf.offline'));

async function readPaper(cuadra: Pick<Cuadra, 'fiscal'>, ws: Id, file: File, today: IsoDate, password?: string): Promise<{ reading: PaperReading | null; seen: Seen }> {
  if (!isPdf(file)) {
    try {
      return { reading: await ecfAmong(cuadra, ws, await readQr(file)), seen: NOTHING };
    } catch (error) {
      return { reading: null, seen: { ...NOTHING, problem: problemOf(error, false) } };
    }
  }
  let look: PdfLook;
  try {
    look = await lookAtPdf(file, today, password);
  } catch (error) {
    const reason = reasonOf(error);
    if (reason === 'password' || reason === 'wrong_password') return { reading: null, seen: { ...NOTHING, locked: reason === 'password' ? 'ask' : 'wrong' } };
    // Uno enorme no es una factura: va adjunto y no hay nada que decir.
    return { reading: null, seen: { ...NOTHING, problem: reason === 'too_large' ? null : problemOf(error, true) } };
  }
  const seen = { ...NOTHING, picture: look.picture };
  if (look.qrMissing) return { reading: null, seen: { ...seen, problem: t('common.ecf.offlinePdf') } };
  try {
    return { reading: await ecfInLook(cuadra, ws, look, today), seen };
  } catch (error) {
    return { reading: null, seen: { ...seen, problem: problemOf(error, true) } };
  }
}

export function usePhotoInvoice({ files, ready, wanted, onReading }: {
  files: readonly File[];
  /** Ya se sabe qué campos hay. */
  ready: boolean;
  /** En este libro caben facturas electrónicas: se guardan los lectores para cuando hagan falta sin conexión. */
  wanted: boolean;
  /** Con la factura al leerla y con `null` al quitar su papel. */
  onReading: (reading: PaperReading | null) => void;
}): PhotoInvoice {
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const today = useToday();
  const [found, setFound] = useState<{ file: File; reading: PaperReading } | null>(null);
  const [looked, setLooked] = useState<ReadonlyMap<File, Seen>>(new Map());
  /** El PDF cuya contraseña se está probando. */
  const [opening, setOpening] = useState<File | null>(null);
  const tell = useRef(onReading);
  tell.current = onReading;
  const now = useRef({ files, found });
  now.current = { files, found };
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const gone = found !== null && !files.includes(found.file);
  useEffect(() => {
    if (!gone) return;
    setFound(null);
    tell.current(null);
  }, [gone]);

  /** Apunta lo visto y, si era la primera factura, la cuenta. */
  const took = (file: File, { reading, seen }: { reading: PaperReading | null; seen: Seen }) => {
    setLooked((all) => new Map([...all, [file, seen]]));
    if (reading === null || now.current.found !== null || !now.current.files.includes(file)) return;
    setFound({ file, reading });
    tell.current(reading);
  };

  const papers = files.filter((f) => isPhoto(f) || isPdf(f));
  const next = ready && found === null ? papers.find((f) => !looked.has(f)) : undefined;
  useEffect(() => {
    if (next === undefined) return undefined;
    let live = true;
    void readPaper(cuadra, ws, next, today).then((result) => live && took(next, result));
    return () => {
      live = false;
    };
  }, [cuadra, ws, next, today]);
  useEffect(() => {
    if (!wanted) return;
    keepQrReader();
    keepPdfReader();
  }, [wanted]);

  const photos = papers.filter(isPhoto);
  const locked = papers.find((f) => looked.get(f)?.locked != null);
  const kept = gone ? null : found;
  const file = kept?.file ?? locked ?? photos[0] ?? papers[0] ?? null;
  const seen = file === null ? undefined : looked.get(file);
  return {
    file,
    picture: file === null ? null : isPdf(file) ? (seen?.picture ?? null) : file,
    searching: next !== undefined || opening !== null,
    reading: kept?.reading ?? null,
    problem: found === null ? (papers.map((f) => looked.get(f)?.problem).find((p) => p != null) ?? null) : null,
    locked:
      file === null || seen?.locked == null
        ? null
        : {
            wrong: seen.locked === 'wrong',
            busy: opening === file,
            open: (password) => {
              setOpening(file);
              void readPaper(cuadra, ws, file, today, password).then((result) => {
                if (!alive.current) return;
                setOpening(null);
                took(file, result);
              });
            },
          },
  };
}
