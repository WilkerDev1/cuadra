// El papel a la vista: se amplía, se mueve y se gira. Es para mirar; nada de la hoja depende de tocarlo. Un texto pegado
// sale con sus renglones, y ahí sí se señala el de la fila que se escribe: de ese renglón salió.
import { ChevronLeft, ChevronRight, ImageOff, Minus, Plus, RotateCw, Ellipsis, Trash2, Camera, FileUp } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { usePhotoUrl } from '../../../app/record/Receipts';
import { useT } from '../../../i18n';
import { IconButton, LoadingIndicator, Menu, cx } from '../../../ui';
import { pan, rotate, settle, transformOf, zoomAt, type PaperView, type Size } from '../logic/view';
import type { Papers } from './usePapers';

export interface PaperPaneProps {
  papers: Papers;
  /** El recibo de la fila que se escribe: mientras esté en ella, se mira ese. */
  receipt?: { id: string; label: string; onRemove: () => void } | undefined;
  /** El renglón del texto del que salió la fila activa. */
  line: number | undefined;
  /** Los renglones de los que salió alguna fila. */
  used: ReadonlySet<number>;
  onLine: (line: number) => void;
  onCamera: () => void;
  onFile: (instead?: string) => void;
}

export function PaperPane({ papers, receipt, line, used, onLine, onCamera, onFile }: PaperPaneProps) {
  const t = useT('capture');
  const { index, files } = papers;
  const current = receipt === undefined ? papers.current : { id: receipt.id, name: receipt.label, text: undefined };
  const count = receipt === undefined ? papers.papers.length : 1;
  if (current === undefined) return null;
  const file = files.get(current.id);
  return (
    <section id="bt-papel" className="bt-view" aria-label={t('many.paper.name')}>
      {current.text !== undefined ? (
        <TextPaper text={current.text} line={line} used={used} onLine={onLine} />
      ) : file === undefined ? (
        <LoadingIndicator label={t('many.paper.loading')} />
      ) : file === null ? (
        <div className="bt-view__lost">
          <ImageOff aria-hidden="true" />
          <p>{t('many.paper.lost')}</p>
        </div>
      ) : (
        <PhotoPaper key={current.id} file={file} start={papers.viewOf(current.id)} onView={(v) => papers.views.set(current.id, v)} label={receipt !== undefined ? receipt.label : count > 1 ? t('many.paper.photoN', { n: index + 1, total: count }) : t('many.paper.photo')} />
      )}
      <div className="bt-view__top">
        {count < 2 ? null : (
          <div className="bt-view__pages">
            <IconButton size="sm" icon={ChevronLeft} label={t('many.paper.prev')} disabled={index === 0} onClick={() => papers.go(index - 1)} />
            <span className="num">{t('many.paper.at', { n: index + 1, total: count })}</span>
            <IconButton size="sm" icon={ChevronRight} label={t('many.paper.next')} disabled={index === count - 1} onClick={() => papers.go(index + 1)} />
          </div>
        )}
        <Menu
          label={t('many.paper.more')}
          items={receipt !== undefined ? [{ id: 'remove', label: t('many.receipt.remove'), icon: Trash2, tone: 'danger' as const, onSelect: receipt.onRemove }] : [
            { id: 'camera', label: t('many.paper.camera'), icon: Camera, onSelect: onCamera },
            { id: 'file', label: t('many.paper.add'), icon: FileUp, onSelect: () => onFile() },
            ...(current.text === undefined ? [{ id: 'change', label: t('many.paper.change'), icon: FileUp, onSelect: () => onFile(current.id) }] : []),
            { id: 'remove', label: t('many.paper.remove'), icon: Trash2, tone: 'danger' as const, onSelect: () => papers.remove(current.id) },
          ]}
          trigger={(props) => <IconButton size="sm" variant="secondary" icon={Ellipsis} label={t('many.paper.more')} {...props} />}
        />
      </div>
    </section>
  );
}

function PhotoPaper({ file, start, onView, label }: { file: File; start: PaperView; onView: (v: PaperView) => void; label: string }) {
  const t = useT('capture');
  const url = usePhotoUrl(file);
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Size>({ w: 0, h: 0 });
  const [size, setSize] = useState<Size | null>(null);
  const [view, setView] = useState(start);
  const [held, setHeld] = useState(false);
  /** Con el dedo no hay «pasar por encima»: los botones salen al tocar el papel y se van solos. */
  const [awake, setAwake] = useState(false);
  useEffect(() => {
    if (!awake || held) return undefined;
    const timer = window.setTimeout(() => setAwake(false), 3500);
    return () => window.clearTimeout(timer);
  }, [awake, held, view]);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const tapped = useRef(0);
  const dragged = useRef(false);
  const now = useRef({ size, room });
  now.current = { size, room };

  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return undefined;
    const measure = () => setRoom({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // Se guarda lo que la persona puso; el hueco solo limita lo que se ve.
  const seen = size === null ? view : settle(view, size, room);
  const move = (next: (v: PaperView, paper: Size, room: Size) => PaperView) =>
    setView((v) => {
      const { size: paper, room: space } = now.current;
      if (paper === null) return v;
      const after = next(settle(v, paper, space), paper, space);
      onView(after);
      return after;
    });
  const from = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  };

  // La rueda se escucha aparte: React la registra pasiva y no dejaría parar el desplazamiento de la página.
  useEffect(() => {
    const el = box.current;
    if (el === null) return undefined;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) move((v, p, r) => zoomAt(v, Math.exp(-e.deltaY / 240), from(e), p, r));
      else move((v, p, r) => pan(v, -(e.shiftKey ? e.deltaY : e.deltaX), e.shiftKey ? 0 : -e.deltaY, p, r));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragged.current = fingers.current.size > 1;
    setHeld(true);
    setAwake(true);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const before = fingers.current.get(e.pointerId);
    if (before === undefined) return;
    const other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1];
    const here = { x: e.clientX, y: e.clientY };
    fingers.current.set(e.pointerId, here);
    if (other === undefined) {
      if (Math.hypot(here.x - before.x, here.y - before.y) > 2) dragged.current = true;
      move((v, p, r) => pan(v, here.x - before.x, here.y - before.y, p, r));
      return;
    }
    const far = (a: { x: number; y: number }) => Math.max(1, Math.hypot(a.x - other.x, a.y - other.y));
    const middle = from({ clientX: (here.x + other.x) / 2, clientY: (here.y + other.y) / 2 });
    move((v, p, r) => zoomAt(pan(v, (here.x - before.x) / 2, (here.y - before.y) / 2, p, r), far(here) / far(before), middle, p, r));
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!fingers.current.delete(e.pointerId)) return;
    setHeld(fingers.current.size > 0);
    const at = e.timeStamp;
    if (dragged.current) tapped.current = 0;
    else if (e.type === 'pointerup' && at - tapped.current < 320) {
      const here = from(e);
      move((v, p, r) => zoomAt(v, v.zoom > 1.4 ? 1 / v.zoom : 2.2, here, p, r));
      tapped.current = 0;
    } else tapped.current = at;
  };
  const middle = { x: 0, y: 0 };
  const step = 60;
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const act: Record<string, () => void> = {
      ArrowUp: () => move((v, p, r) => pan(v, 0, step, p, r)),
      ArrowDown: () => move((v, p, r) => pan(v, 0, -step, p, r)),
      ArrowLeft: () => move((v, p, r) => pan(v, step, 0, p, r)),
      ArrowRight: () => move((v, p, r) => pan(v, -step, 0, p, r)),
      '+': () => move((v, p, r) => zoomAt(v, 1.4, middle, p, r)),
      '-': () => move((v, p, r) => zoomAt(v, 1 / 1.4, middle, p, r)),
      r: () => move(rotate),
    };
    const run = act[e.key];
    if (run === undefined) return;
    e.preventDefault();
    run();
  };
  return (
    <>
      <div ref={box} className={cx('bt-photo', held && 'is-held')} role="group" aria-roledescription={t('many.paper.photo')} aria-label={t('many.paper.keys', { name: label })} tabIndex={0} onMouseDown={(e) => e.preventDefault()} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}>
        {url === null ? null : (
          <img
            src={url}
            alt=""
            draggable={false}
            decoding="async"
            data-ready={size !== null || undefined}
            onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            style={size === null ? undefined : { transform: transformOf(seen, size, room) }}
          />
        )}
      </div>
      <div className="bt-view__tools" data-awake={awake || undefined} onMouseDown={(e) => e.preventDefault()} role="group" aria-label={t('many.paper.tools')}>
        <IconButton size="sm" variant="secondary" icon={Minus} label={t('many.paper.out')} onClick={() => move((v, p, r) => zoomAt(v, 1 / 1.5, middle, p, r))} />
        <IconButton size="sm" variant="secondary" icon={Plus} label={t('many.paper.in')} onClick={() => move((v, p, r) => zoomAt(v, 1.5, middle, p, r))} />
        <IconButton size="sm" variant="secondary" icon={RotateCw} label={t('many.paper.turn')} onClick={() => move(rotate)} />
      </div>
    </>
  );
}

function TextPaper({ text, line, used, onLine }: { text: string; line: number | undefined; used: ReadonlySet<number>; onLine: (line: number) => void }) {
  const t = useT('capture');
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (line !== undefined) list.current?.querySelector(`[data-line="${line}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [line]);
  return (
    <ol ref={list} className="bt-text" tabIndex={0} aria-label={t('many.paper.text')}>
      {text.split('\n').map((words, i) =>
        words.trim() === '' ? null : (
          <li key={i} data-line={i} data-on={i === line || undefined} data-used={used.has(i) || undefined}>
            {used.has(i) ? (
              <button type="button" onClick={() => onLine(i)}>
                {words}
              </button>
            ) : (
              words
            )}
          </li>
        ),
      )}
    </ol>
  );
}
