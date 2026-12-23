// El marco de Ajustes. En el móvil, una pantalla por tema con su flecha de volver; en ancho, la lista a la izquierda y el
// tema a la derecha. Lo usan todas las pantallas de Ajustes, sean de la feature que sean.
import { ArrowLeft } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useT } from '../../i18n';
import { IconButton, PageHeader, setNavDirection, type PageHeaderProps } from '../../ui';
import { allFeatures } from '../registry/hooks';
import { useGo } from '../registry/navigation';
import { enterSettings } from './listState';
import { SettingsList, useKeepScroll } from './SettingsList';
import { settingsHome, useSettingsSpace } from './space';
import './settings.css';

/** Con menos de esto (en tamaño de letra, no en píxeles) la lista y el tema no caben juntos. */
const TWO_PANES_REM = 44;

function usePanes(ref: RefObject<HTMLElement | null>): boolean {
  const [wide, setWide] = useState(() => document.body.clientWidth >= 1024);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const measure = () => setWide(el.clientWidth / parseFloat(getComputedStyle(document.documentElement).fontSize) >= TWO_PANES_REM);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return wide;
}

export interface SettingsPageProps {
  /** Id de la pantalla en el registro (`settingsSections`): da el título y lo marca en la lista. */
  section: string;
  /** Dentro de un tema (un campo): su propio nombre. */
  title?: ReactNode;
  meta?: ReactNode;
  /** Adónde vuelve la flecha dentro de un tema. Por defecto, a la lista, y en ancho no hace falta. */
  back?: { to: string; label: string };
  actions?: ReactNode;
  /** Lo que se crea aquí (`PageHeader.create`). */
  create?: PageHeaderProps['create'];
  /** Lleva algo al lado que mirar mientras se cambia: gana ancho. */
  wide?: boolean;
  children: ReactNode;
}

export const SettingsPage = (props: SettingsPageProps) => <Frame {...props} />;

/** `index`: es la propia pantalla de Ajustes, abierta por uno de sus temas. El título de la página es «Ajustes». */
function Frame({ section, title, meta, back, actions, create, wide: roomy, index = false, children }: SettingsPageProps & { index?: boolean }) {
  const t = useT();
  const go = useGo();
  const root = useRef<HTMLDivElement>(null);
  const wide = usePanes(root);
  const space = useSettingsSpace();
  const def = allFeatures().flatMap((f) => f.settingsSections ?? []).find((s) => s.id === section);
  useEffect(enterSettings, []);
  const up = back ?? (wide ? null : { to: settingsHome(space?.id), label: t('common.dest.settings') });
  return (
    <div className="ajustes" ref={root} data-panes={wide ? 2 : 1}>
      {wide ? <Side current={section} index={index} /> : null}
      <div className="ajustes__page" data-wide={roomy === true || undefined}>
        <PageHeader
          level={wide && index ? 2 : 1}
          title={title ?? (def === undefined ? null : t(def.labelKey))}
          meta={meta}
          actions={actions}
          {...(create === undefined ? {} : { create })}
          lead={
            up === null ? undefined : (
              <IconButton
                className="ajustes__back"
                icon={ArrowLeft}
                label={t('common.settings.back', { name: up.label })}
                onClick={() => {
                  setNavDirection('back', 'x');
                  go(up.to);
                }}
              />
            )
          }
        />
        {children}
      </div>
    </div>
  );
}

function Side({ current, index }: { current: string; index: boolean }) {
  const t = useT();
  const ref = useKeepScroll();
  const Title = index ? 'h1' : 'p';
  return (
    <div className="ajustes__side" ref={ref}>
      <Title className="ajustes__title" {...(index ? { tabIndex: -1 } : {})}>
        {t('common.dest.settings')}
      </Title>
      <SettingsList current={current} compact={false} />
    </div>
  );
}

/** El índice. En estrecho es la lista; en ancho se abre por `first`, que ya enseña algo útil. */
export function SettingsHome({ first, children }: { first: string; children: ReactNode }) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const wide = usePanes(root);
  useEffect(enterSettings, []);
  if (wide) {
    return (
      <div ref={root}>
        <Frame section={first} index>
          {children}
        </Frame>
      </div>
    );
  }
  return (
    <div className="ajustes" ref={root} data-panes={1}>
      <div className="ajustes__page">
        <PageHeader title={t('common.dest.settings')} />
        <SettingsList compact />
      </div>
    </div>
  );
}
