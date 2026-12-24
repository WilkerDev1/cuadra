// Mira las fotos que se van añadiendo hasta dar con una factura electrónica. La lee en la foto original, antes de que se
// encoja para guardarla. No frena nada: mientras busca se puede seguir escribiendo y guardar.
import { useEffect, useRef, useState } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useWorkspaceId } from '../../../app/data/hooks';
import { keepQrReader } from '../../../app/data/qr';
import { ecfInPhoto } from '../../../app/record/ecfPhoto';
import { isPhoto } from '../../../app/state/sharedText';
import { isDomainError, type EcfReading } from '../../../core';
import { t } from '../../../i18n';

export interface PhotoInvoice {
  /** La foto que se enseña junto al formulario: la de la factura o, si no hay, la primera. */
  photo: File | null;
  searching: boolean;
  reading: EcfReading | null;
  /** Por qué no se pudo leer, dicho para quien anota. */
  problem: string | null;
}

export function usePhotoInvoice({ files, ready, wanted, onReading }: {
  files: readonly File[];
  /** Ya se sabe qué campos hay. */
  ready: boolean;
  /** En este libro caben facturas electrónicas: se guarda el lector para cuando haga falta sin conexión. */
  wanted: boolean;
  /** Con la factura al leerla y con `null` al quitar su foto. */
  onReading: (reading: EcfReading | null) => void;
}): PhotoInvoice {
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const [found, setFound] = useState<{ file: File; reading: EcfReading } | null>(null);
  const [looked, setLooked] = useState<ReadonlyMap<File, string | null>>(new Map());
  const tell = useRef(onReading);
  tell.current = onReading;

  const gone = found !== null && !files.includes(found.file);
  useEffect(() => {
    if (!gone) return;
    setFound(null);
    tell.current(null);
  }, [gone]);

  const next = ready && found === null ? files.find((f) => isPhoto(f) && !looked.has(f)) : undefined;
  useEffect(() => {
    if (next === undefined) return undefined;
    let live = true;
    const done = (problem: string | null) => live && setLooked((now) => new Map([...now, [next, problem]]));
    ecfInPhoto(cuadra, ws, next).then(
      (reading) => {
        if (!live) return;
        done(null);
        if (reading === null) return;
        setFound({ file: next, reading });
        tell.current(reading);
      },
      (error: unknown) => done(isDomainError(error) ? errorMessage(error, t) : t('common.ecf.offline')),
    );
    return () => {
      live = false;
    };
  }, [cuadra, ws, next]);
  useEffect(() => {
    if (wanted) keepQrReader();
  }, [wanted]);

  const photos = files.filter(isPhoto);
  return {
    photo: gone ? (photos[0] ?? null) : (found?.file ?? photos[0] ?? null),
    searching: next !== undefined,
    reading: gone ? null : (found?.reading ?? null),
    problem: found === null ? (photos.map((f) => looked.get(f)).find((p) => p != null) ?? null) : null,
  };
}
