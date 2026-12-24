// Tarea a pantalla completa (Traer, Conciliar, Contar, Cerrar): una ruta con `presentation: 'task'`. El marco pone la
// pantalla, el título, ‹ y ×; aquí van los pasos. El paso va en la dirección (`?paso=columnas`): recargar no lo pierde y
// Atrás vuelve al anterior.
//
//   const task = useTask(['archivo', 'columnas', 'revisar'] as const, { reachable: (s) => s === 'archivo' || file !== null });
//   <TaskFrame task={task} labels={{ archivo: t('…'), … }} primary={{ label: t('…'), onSelect: task.next }}>…</TaskFrame>
import { useCallback, useEffect, useLayoutEffect, useRef, type KeyboardEventHandler, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useT } from '../../i18n';
import { Button, cx } from '../../ui';
import { Check } from 'lucide-react';
import { useGo } from './navigation';
import { useSheet } from './sheet';

const PARAM = 'paso';

export interface Task<S extends string> {
  steps: readonly S[];
  step: S;
  index: number;
  first: boolean;
  last: boolean;
  next(): void;
  /** Al paso anterior; en el primero, sale de la tarea. */
  back(): void;
  go(step: S): void;
  /** Cierra la tarea y vuelve a la pantalla de detrás. */
  close(): void;
}

/** El paso pedido o, si todavía no se puede estar en él, el último al que se llega. */
export function stepFor<S extends string>(steps: readonly S[], asked: string | null, reachable: (step: S) => boolean): S {
  const first = steps[0] as S;
  const wanted = steps.indexOf(asked as S);
  let at = first;
  for (let i = 0; i <= wanted; i += 1) {
    const step = steps[i] as S;
    if (i > 0 && !reachable(step)) break;
    at = step;
  }
  return at;
}

export function useTask<S extends string>(steps: readonly S[], { reachable = () => true }: { reachable?: (step: S) => boolean } = {}): Task<S> {
  const [params] = useSearchParams();
  const go = useGo();
  const sheet = useSheet();
  const asked = params.get(PARAM);
  const step = stepFor(steps, asked, reachable);
  const index = steps.indexOf(step);

  const to = useCallback(
    (next: S, replace = false) => {
      const q = new URLSearchParams(params);
      if (next === steps[0]) q.delete(PARAM);
      else q.set(PARAM, next);
      go({ search: q.toString() }, { replace, viewTransition: false });
    },
    [params, steps, go],
  );
  // Un enlace a un paso al que no se puede llegar todavía (falta el archivo): la dirección dice dónde se está.
  const wrong = asked !== null && asked !== step;
  useEffect(() => {
    if (wrong) to(step, true);
  }, [wrong, step, to]);

  return {
    steps,
    step,
    index,
    first: index === 0,
    last: index === steps.length - 1,
    next: () => {
      const following = steps[index + 1];
      if (following !== undefined) to(following);
    },
    back: () => {
      const previous = steps[index - 1];
      // Con el paso anterior en el historial, Atrás; llegando por enlace directo, se sustituye.
      if (previous === undefined || sheet.depth > 0) sheet.back();
      else to(previous, true);
    },
    go: (s) => to(s),
    close: sheet.close,
  };
}

export interface TaskFrameProps<S extends string> {
  task: Task<S>;
  labels: Record<S, string>;
  /** El botón que hace avanzar. Dice lo que pasa: «Traer 48 movimientos», no «Siguiente». */
  primary?: { label: string; onSelect: () => void; loading?: boolean };
  /** Al lado del principal: «Dejarlo para luego». */
  secondary?: ReactNode;
  /** Lo que acompaña todo el rato: el total, la foto, la ayuda. Al lado en ancho; en estrecho, bajo el título. */
  aside?: ReactNode;
  /** Las teclas de la tarea entera, pie incluido (`enterSaves`). */
  onKeyDown?: KeyboardEventHandler;
  children: ReactNode;
}

export function TaskFrame<S extends string>({ task, labels, primary, secondary, aside, onKeyDown, children }: TaskFrameProps<S>) {
  const t = useT('common');
  const heading = useRef<HTMLHeadingElement>(null);
  const seen = useRef(task.step);
  const way = useRef<'forward' | 'back'>('forward');
  const at = useRef(task.index);
  if (at.current !== task.index) {
    way.current = task.index > at.current ? 'forward' : 'back';
    at.current = task.index;
  }
  // Paso nuevo: arriba del todo y con el foco en su nombre, para que se oiga dónde se está.
  useLayoutEffect(() => {
    if (seen.current === task.step) return;
    seen.current = task.step;
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest('.ui-sheet__body')?.scrollTo({ top: 0 });
  }, [task.step]);
  const many = task.steps.length > 1;
  return (
    <div className="task" onKeyDown={onKeyDown}>
      {many ? (
        <nav className="task__steps" aria-label={t('task.steps')}>
          <ol>
            {task.steps.map((s, i) => {
              const done = i < task.index;
              const current = i === task.index;
              const body = (
                <>
                  <span className="task__dot num" aria-hidden="true">
                    {done ? <Check /> : i + 1}
                  </span>
                  <span className="task__name">{labels[s]}</span>
                </>
              );
              return (
                <li key={s} className={cx(done && 'is-done', current && 'is-current')} aria-current={current ? 'step' : undefined}>
                  {done ? (
                    <button type="button" onClick={() => task.go(s)}>
                      {body}
                    </button>
                  ) : (
                    <span>{body}</span>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
      ) : null}
      <div className={cx('task__main', aside !== undefined && 'task__main--aside')}>
        <h2 ref={heading} tabIndex={-1} className={cx('task__title', !many && 'visually-hidden')}>
          {many ? <span className="task__where num">{t('task.where', { n: task.index + 1, total: task.steps.length })}</span> : null}
          {labels[task.step]}
        </h2>
        {aside === undefined ? null : <aside className="task__aside">{aside}</aside>}
        <div key={task.step} className="task__content" data-way={way.current}>
          {children}
        </div>
      </div>
      {primary === undefined && secondary === undefined && task.first ? null : (
        <footer className="task__foot">
          {task.first ? null : (
            <Button variant="ghost" onClick={task.back}>
              {t('task.back')}
            </Button>
          )}
          <span className="task__gap" />
          {secondary}
          {primary === undefined ? null : (
            <Button variant="primary" size="lg" loading={primary.loading === true} onClick={primary.onSelect}>
              {primary.label}
            </Button>
          )}
        </footer>
      )}
    </div>
  );
}
