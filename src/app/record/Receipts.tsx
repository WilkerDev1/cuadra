// Fotos y PDF: hacer la foto, elegir o soltar un archivo, verlo a pantalla completa y quitarlo. Lo usan la ficha de un
// movimiento (lo ya guardado) y Nuevo (lo que se guardará con él). `prepareAttachment` comprime antes de guardar.
import { Camera, ChevronLeft, ChevronRight, Download, FileText, ImagePlus, Trash2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import type { Attachment, Id, NewAttachment } from '../../core';
import { useT } from '../../i18n';
import { Button, Chip, IconButton, LoadingIndicator, Sheet, cx } from '../../ui';
import { useCuadra } from '../data/CuadraProvider';
import { hasNativeSaver, localUrl, saveFileOrWarn } from '../data/download';
import { errorMessage } from '../data/errorMessage';
import { usePushToast, useWorkspaceId } from '../data/hooks';
import { prepareAttachment } from '../data/photo';
import { queryDefs } from '../data/queryDefs';
import { useCuadraQuery } from '../data/useCuadraQuery';
import { useReversible } from '../data/useReversible';
import { isPdf, pdfPicture } from './pdfPaper';
import './record.css';

const ACCEPT = 'image/*,application/pdf';

/** Con el dedo hay cámara; con ratón, `capture` no hace nada y serían dos botones para lo mismo. */
const hasCamera = (): boolean => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/**
 * Guarda archivos en un movimiento: los prepara de uno en uno, dice los que no sirven y deja deshacer. `quiet`: van con un
 * movimiento recién anotado, cuyo aviso ya deshace todo.
 */
export function useAttach(): { attach: (transactionId: Id, files: readonly File[], opts?: { quiet?: boolean }) => Promise<void>; busy: boolean } {
  const cuadra = useCuadra();
  const t = useT();
  const run = useReversible();
  const pushToast = usePushToast();
  const [busy, setBusy] = useState(false);
  const attach = useCallback(
    async (transactionId: Id, files: readonly File[], { quiet = false }: { quiet?: boolean } = {}) => {
      if (files.length === 0) return;
      setBusy(true);
      try {
        const ready: NewAttachment[] = [];
        for (const file of files) {
          try {
            ready.push(await prepareAttachment(file));
          } catch (error) {
            pushToast({ message: 'common.receipt.failed', params: { name: file.name, message: errorMessage(error, t) }, tone: 'warn' });
          }
        }
        if (ready.length === 0) return;
        await run(
          async () => {
            const had = new Set((await cuadra.attachments.list(transactionId)).map((a) => a.id));
            const added = (await cuadra.attachments.add(transactionId, ready)).value.filter((a) => !had.has(a.id));
            return async () => {
              for (const a of added) await cuadra.attachments.remove(a.id);
            };
          },
          quiet ? undefined : { key: 'common.receipt.added', params: { n: ready.length } },
        );
      } finally {
        setBusy(false);
      }
    },
    [cuadra, pushToast, run, t],
  );
  return { attach, busy };
}

/** Soltar archivos en cualquier punto de la ficha o del formulario. */
export function useFileDrop(onFiles: (files: File[]) => void, enabled = true) {
  const [over, setOver] = useState(false);
  const inside = useRef(0);
  const carries = (e: DragEvent) => enabled && e.dataTransfer.types.includes('Files');
  return {
    over,
    drop: {
      onDragEnter: (e: DragEvent) => {
        if (!carries(e)) return;
        inside.current += 1;
        setOver(true);
      },
      onDragLeave: (e: DragEvent) => {
        if (!carries(e)) return;
        inside.current -= 1;
        if (inside.current <= 0) setOver(false);
      },
      onDragOver: (e: DragEvent) => {
        if (!carries(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      },
      onDrop: (e: DragEvent) => {
        if (!carries(e)) return;
        e.preventDefault();
        inside.current = 0;
        setOver(false);
        const files = [...e.dataTransfer.files];
        if (files.length > 0) onFiles(files);
      },
    },
  };
}

/**
 * Soltar o pegar un archivo esté donde esté el foco, también sobre el título o las teclas: para Nuevo, que no tiene otro
 * destino para ellos. Devuelve si hay uno encima.
 */
export function useWindowFiles(onFiles: (files: File[]) => void, enabled = true): boolean {
  const [over, setOver] = useState(false);
  const take = useRef(onFiles);
  take.current = onFiles;
  useEffect(() => {
    if (!enabled) return undefined;
    let inside = 0;
    const carries = (e: globalThis.DragEvent) => e.dataTransfer?.types.includes('Files') === true;
    const enter = (e: globalThis.DragEvent) => {
      if (!carries(e)) return;
      inside += 1;
      setOver(true);
    };
    const leave = (e: globalThis.DragEvent) => {
      if (!carries(e)) return;
      inside -= 1;
      if (inside <= 0) setOver(false);
    };
    const hover = (e: globalThis.DragEvent) => {
      if (!carries(e)) return;
      // Sin esto el navegador abre el archivo y se sale de la app.
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
    };
    const dropped = (e: globalThis.DragEvent) => {
      if (!carries(e)) return;
      inside = 0;
      setOver(false);
      // Otra zona de soltar ya lo cogió.
      if (e.defaultPrevented) return;
      e.preventDefault();
      const files = [...e.dataTransfer!.files];
      if (files.length > 0) take.current(files);
    };
    const pasted = (e: globalThis.ClipboardEvent) => {
      const data = e.clipboardData;
      if (data === null || data.files.length === 0 || e.defaultPrevented) return;
      // En un campo, si lo copiado trae también texto, lo que se quería pegar es el texto.
      if (data.types.includes('text/plain') && e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]') !== null) return;
      e.preventDefault();
      take.current([...data.files]);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', hover);
    window.addEventListener('drop', dropped);
    window.addEventListener('paste', pasted);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', hover);
      window.removeEventListener('drop', dropped);
      window.removeEventListener('paste', pasted);
      setOver(false);
    };
  }, [enabled]);
  return over;
}

export interface AddReceiptProps {
  onFiles: (files: File[]) => void;
  busy?: boolean;
  /** Ya hay alguno: el botón pide otro y pesa menos. */
  more?: boolean;
  /** Hay un archivo encima, a punto de soltarse. */
  over?: boolean;
  /** En pastillas, para ir en la línea con lo demás que falta. */
  chips?: boolean;
}

export function AddReceipt({ onFiles, busy = false, more = false, over = false, chips = false }: AddReceiptProps) {
  const t = useT('common');
  const file = useRef<HTMLInputElement>(null);
  const photo = useRef<HTMLInputElement>(null);
  const camera = useMemo(hasCamera, []);
  const pick = (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])];
    // El mismo archivo dos veces seguidas no avisa si no se vacía.
    input.value = '';
    if (files.length > 0) onFiles(files);
  };
  const label = more ? t('receipt.another') : camera ? t('receipt.file') : t('receipt.add');
  return (
    <div className="rec-add" data-over={over || undefined} data-chips={chips || undefined}>
      {over ? (
        <p className="rec-add__drop">
          <ImagePlus aria-hidden="true" />
          {t('receipt.drop')}
        </p>
      ) : chips ? (
        <>
          {camera ? <Chip icon={Camera} disabled={busy} onClick={() => photo.current?.click()}>{t('receipt.camera')}</Chip> : null}
          <Chip icon={ImagePlus} disabled={busy} onClick={() => file.current?.click()}>{busy ? t('receipt.preparing') : label}</Chip>
        </>
      ) : (
        <>
          {camera ? (
            <Button variant="secondary" icon={Camera} disabled={busy} onClick={() => photo.current?.click()}>
              {t('receipt.camera')}
            </Button>
          ) : null}
          <Button variant={camera ? 'ghost' : 'secondary'} icon={ImagePlus} loading={busy} onClick={() => file.current?.click()}>
            {busy ? t('receipt.preparing') : label}
          </Button>
        </>
      )}
      <input ref={photo} type="file" accept="image/*" capture="environment" hidden tabIndex={-1} aria-hidden="true" data-receipt="camera" onChange={(e) => pick(e.currentTarget)} />
      <input ref={file} type="file" accept={ACCEPT} multiple hidden tabIndex={-1} aria-hidden="true" data-receipt="file" onChange={(e) => pick(e.currentTarget)} />
    </div>
  );
}

/** La cámara (o un archivo, si no hay) desde el botón que ponga quien lo usa: `children` recibe cómo abrirla. */
export function TakePhoto({ onFiles, children }: { onFiles: (files: File[]) => void; children: (open: () => void) => ReactNode }) {
  const photo = useRef<HTMLInputElement>(null);
  return (
    <>
      {children(() => photo.current?.click())}
      <input
        ref={photo}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        tabIndex={-1}
        aria-hidden="true"
        data-receipt="camera"
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
    </>
  );
}

/** Una dirección local para enseñar un archivo, que se suelta al dejar de usarla. */
function useObjectUrl(blob: Blob | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (blob === undefined) return undefined;
    const local = localUrl(blob);
    setUrl(local.url);
    return () => {
      local.release();
      setUrl(null);
    };
  }, [blob]);
  return url;
}

/** Cómo se ve un PDF, dibujado aquí mismo. null mientras se dibuja, o si no se puede (pide contraseña, está dañado). */
function usePdfPicture(blob: Blob | undefined): Blob | null {
  const [made, setMade] = useState<{ of: Blob; picture: Blob | null } | null>(null);
  useEffect(() => {
    if (blob === undefined) return undefined;
    let live = true;
    void pdfPicture(blob).then((picture) => live && setMade({ of: blob, picture }));
    return () => {
      live = false;
    };
  }, [blob]);
  return made !== null && made.of === blob ? made.picture : null;
}

/** El contenido de uno guardado. */
function useStored(id: Id | null) {
  const ws = useWorkspaceId();
  return useCuadraQuery({ ...queryDefs.attachmentFile(ws, id ?? ''), enabled: id !== null });
}

const sizeText = (bytes: number): string => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1_000))} KB`);

interface TileProps {
  name: string;
  pdf: boolean;
  url: string | null;
  size?: number;
  failed?: boolean;
  onOpen?: () => void;
  onRemove?: () => void;
}

/** La miniatura: la foto, o el PDF dibujado. El que no se deja dibujar, la hoja con su nombre. */
function Tile({ name, pdf, url, size, failed = false, onOpen, onRemove }: TileProps) {
  const t = useT('common');
  const face = pdf && url === null ? (
    <span className="rec-tile__doc">
      <FileText aria-hidden="true" />
      <span className="rec-tile__name">{name}</span>
      {size === undefined ? null : <span className="num">{sizeText(size)}</span>}
    </span>
  ) : failed ? (
    <span className="rec-tile__doc">{t('receipt.missing')}</span>
  ) : url === null ? (
    <LoadingIndicator label={t('receipt.preparing')} />
  ) : (
    <img src={url} alt="" decoding="async" draggable={false} />
  );
  return (
    <li className={cx('rec-tile', pdf && url === null && 'rec-tile--doc')}>
      {onOpen === undefined ? (
        <span className="rec-tile__face">{face}</span>
      ) : (
        <button
          type="button"
          className="rec-tile__face"
          aria-label={t('receipt.open', { name })}
          onClick={onOpen}
        >
          {face}
        </button>
      )}
      {pdf && url !== null ? (
        <span className="rec-tile__kind" aria-hidden="true">
          PDF
        </span>
      ) : null}
      {onRemove === undefined ? null : <IconButton icon={X} className="rec-tile__remove" label={t('receipt.removeOne', { name })} onClick={onRemove} />}
    </li>
  );
}

function StoredTile({ item, onOpen }: { item: Attachment; onOpen: () => void }) {
  const pdf = item.mime === 'application/pdf';
  const stored = useStored(item.id);
  const picture = usePdfPicture(pdf ? stored.data : undefined);
  return <Tile name={item.name} pdf={pdf} size={item.sizeBytes} url={useObjectUrl(pdf ? (picture ?? undefined) : stored.data)} failed={stored.isError} onOpen={onOpen} />;
}

/** Los de un movimiento guardado, con su visor. Sin `onFiles` no se añaden; con `canRemove`, sí se quitan. */
export function Receipts({ transactionId, over = false, onFiles, busy = false, canRemove = onFiles !== undefined }: { transactionId: Id; over?: boolean; onFiles?: (files: File[]) => void; busy?: boolean; canRemove?: boolean }) {
  const t = useT('common');
  const items = useCuadraQuery(queryDefs.attachments(useWorkspaceId(), transactionId)).data;
  const [openId, setOpenId] = useState<Id | null>(null);
  if (items === undefined || (items.length === 0 && onFiles === undefined)) return null;
  return (
    <div className="rec-receipts">
      {items.length === 0 ? null : (
        <ul className="rec-tiles" data-count={Math.min(items.length, 3)} aria-label={t('receipt.title')}>
          {items.map((a) => (
            <StoredTile key={a.id} item={a} onOpen={() => setOpenId(a.id)} />
          ))}
        </ul>
      )}
      {onFiles === undefined ? null : <AddReceipt onFiles={onFiles} busy={busy} over={over} more={items.length > 0} />}
      <Viewer items={items} openId={openId} onOpen={setOpenId} canRemove={canRemove} />
    </div>
  );
}

/** Los elegidos para un movimiento que aún no existe. */
export function PendingReceipts({ files, onChange }: { files: readonly File[]; onChange: (files: File[]) => void }) {
  const t = useT('common');
  const [open, setOpen] = useState<File | null>(null);
  if (files.length === 0) return null;
  return (
    <>
      <ul className="rec-tiles rec-tiles--small" aria-label={t('receipt.title')}>
        {files.map((f, i) => (
          <PendingTile key={`${f.name}-${f.size}-${f.lastModified}-${i}`} file={f} onOpen={() => setOpen(f)} onRemove={() => onChange(files.filter((_, j) => j !== i))} />
        ))}
      </ul>
      <PendingViewer file={open} onClose={() => setOpen(null)} />
    </>
  );
}

function PendingTile({ file, onOpen, onRemove }: { file: File; onOpen: () => void; onRemove: () => void }) {
  const pdf = isPdf(file);
  const picture = usePdfPicture(pdf ? file : undefined);
  const url = useObjectUrl(pdf ? (picture ?? undefined) : file);
  return <Tile name={file.name} pdf={pdf} size={file.size} url={url} {...(url === null ? {} : { onOpen })} onRemove={onRemove} />;
}

/** Una foto que todavía no está guardada, donde haga falta verla. `null` mientras se abre. */
export const usePhotoUrl = (file: Blob | null): string | null => useObjectUrl(file ?? undefined);

/** Y a pantalla completa. `picture`: cómo se ve, cuando quien la abre ya lo tiene (un PDF con contraseña). */
export function PendingViewer({ file, picture, onClose }: { file: File | null; picture?: Blob | null; onClose: () => void }) {
  const t = useT('common');
  const drawn = usePdfPicture(file !== null && picture === undefined && isPdf(file) ? file : undefined);
  const url = usePhotoUrl(file === null ? null : picture !== undefined ? picture : isPdf(file) ? drawn : file);
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => setZoomed(false), [file]);
  return (
    <Sheet
      open={file !== null}
      onClose={onClose}
      variant="full"
      className="rec-viewer"
      title={file?.name ?? ''}
      footer={
        <div className="rec-viewer__bar">
          <IconButton icon={zoomed ? ZoomOut : ZoomIn} label={t(zoomed ? 'receipt.zoomOut' : 'receipt.zoomIn')} onClick={() => setZoomed(!zoomed)} />
        </div>
      }
    >
      <div className="rec-viewer__stage" data-zoomed={zoomed || undefined}>
        {file === null ? null : url === null ? <LoadingIndicator label={t('receipt.preparing')} /> : <ViewerPhoto url={url} name={file.name} zoomed={zoomed} onZoom={() => setZoomed(!zoomed)} />}
      </div>
    </Sheet>
  );
}

function ViewerPhoto({ url, name, zoomed, onZoom }: { url: string; name: string; zoomed: boolean; onZoom: () => void }) {
  const t = useT('common');
  return (
    <button type="button" className="rec-viewer__photo" aria-label={t(zoomed ? 'receipt.zoomOut' : 'receipt.zoomIn')} onClick={onZoom}>
      <img src={url} alt={name} draggable={false} />
    </button>
  );
}

function Viewer({ items, openId, onOpen, canRemove }: { items: readonly Attachment[]; openId: Id | null; onOpen: (id: Id | null) => void; canRemove: boolean }) {
  const t = useT('common');
  const cuadra = useCuadra();
  const run = useReversible();
  const at = items.findIndex((a) => a.id === openId);
  const item = items[at];
  const stored = useStored(item?.id ?? null);
  const url = useObjectUrl(stored.data);
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => setZoomed(false), [openId]);
  const pdf = item?.mime === 'application/pdf';
  const picture = useObjectUrl(usePdfPicture(pdf ? stored.data : undefined) ?? undefined);
  const go = (step: number) => onOpen(items[(at + step + items.length) % items.length]?.id ?? null);
  const remove = () => {
    if (item === undefined) return;
    onOpen(null);
    void run(
      async () => {
        await cuadra.attachments.remove(item.id);
        return () => cuadra.attachments.restore(item.id);
      },
      { key: 'common.receipt.removed' },
    );
  };
  return (
    <Sheet
      open={item !== undefined}
      onClose={() => onOpen(null)}
      variant="full"
      className="rec-viewer"
      title={item?.name ?? ''}
      footer={
        <div className="rec-viewer__bar">
          {items.length < 2 ? null : (
            <div className="rec-viewer__steps">
              <IconButton icon={ChevronLeft} label={t('receipt.previous')} onClick={() => go(-1)} />
              <span className="num">{t('receipt.position', { n: at + 1, total: items.length })}</span>
              <IconButton icon={ChevronRight} label={t('receipt.next')} onClick={() => go(1)} />
            </div>
          )}
          {pdf && picture === null ? null : <IconButton icon={zoomed ? ZoomOut : ZoomIn} label={t(zoomed ? 'receipt.zoomOut' : 'receipt.zoomIn')} onClick={() => setZoomed(!zoomed)} />}
          {pdf && picture !== null && url !== null && !hasNativeSaver() ? (
            <a className="ui-btn ui-btn--secondary" href={url} target="_blank" rel="noopener">
              <span className="ui-btn__label">{t('receipt.openPdf')}</span>
            </a>
          ) : null}
          <IconButton icon={Download} label={t('receipt.save')} disabled={stored.data === undefined} onClick={() => item !== undefined && stored.data !== undefined && void saveFileOrWarn(stored.data, item.name)} />
          {canRemove ? <IconButton icon={Trash2} label={t('receipt.remove')} onClick={remove} /> : null}
        </div>
      }
    >
      <div
        className="rec-viewer__stage"
        data-zoomed={zoomed || undefined}
        onKeyDown={(e) => {
          if (items.length > 1 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !zoomed) go(e.key === 'ArrowLeft' ? -1 : 1);
        }}
      >
        {item === undefined ? null : stored.isError ? (
          <p>{t('receipt.missing')}</p>
        ) : pdf && picture !== null ? (
          <ViewerPhoto url={picture} name={item.name} zoomed={zoomed} onZoom={() => setZoomed(!zoomed)} />
        ) : pdf ? (
          <div className="rec-viewer__doc">
            <FileText aria-hidden="true" />
            <p>{sizeText(item.sizeBytes)}</p>
            {url === null || hasNativeSaver() ? null : (
              <a className="ui-btn ui-btn--primary" href={url} target="_blank" rel="noopener">
                <span className="ui-btn__label">{t('receipt.openPdf')}</span>
              </a>
            )}
          </div>
        ) : url === null ? (
          <LoadingIndicator label={t('receipt.preparing')} />
        ) : (
          <ViewerPhoto url={url} name={item.name} zoomed={zoomed} onZoom={() => setZoomed(!zoomed)} />
        )}
      </div>
    </Sheet>
  );
}
