// Lo que hay puesto, para la derecha de cada fila de la lista de Ajustes. Corto y sin esperar: mientras carga, nada.
import { useSpaceProfile, useWorkspace } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useHomeCards, useModules } from '../../../app/registry/hooks';
import { isFreeCard } from '../../../app/registry/select';
import { useSpaceSetting } from '../../../app/settings/space';
import { useUiStore } from '../../../app/state/uiStore';
import type { Id } from '../../../core';
import { useT } from '../../../i18n';
import { formatDayMonth } from '../../../i18n/format';
import { amountStyleOf } from './controls';
import { useSetting } from '../../../app/data/hooks';

export function useCurrencyValue(wsId: Id | undefined) {
  const { data } = useWorkspace(wsId);
  return data === undefined ? undefined : (data.currency.symbol ?? data.currency.code);
}

export function useFieldsValue(wsId: Id | undefined) {
  const t = useT('settings');
  const { data } = useCuadraQuery({ ...queryDefs.fields(wsId ?? '', { includeInactive: true }), enabled: wsId !== undefined });
  return data === undefined ? undefined : t('fields.count', { n: data.filter((f) => f.active).length });
}

export function useModulesValue(wsId: Id | undefined) {
  const t = useT();
  return t('settings.mod.value', { n: useModules(wsId).filter((m) => m.on).length });
}

export function useHomeValue(wsId: Id | undefined) {
  const t = useT('settings');
  const n = useHomeCards(wsId).filter(isFreeCard).length;
  return t('home.value', { n });
}

/** La barra trae los suyos hasta que se cambian. */
export function useBarValue(wsId: Id | undefined) {
  const t = useT('settings');
  const [bar] = useSpaceSetting(wsId, 'nav.bar');
  const [order] = useSpaceSetting(wsId, 'nav.order');
  return bar === undefined || order === undefined ? undefined : t(bar.length + order.length === 0 ? 'bar.asBorn' : 'bar.own');
}

export function useCaptureValue(wsId: Id | undefined) {
  const t = useT();
  const [kind] = useSpaceSetting(wsId, 'capture.kind');
  return kind === undefined ? undefined : t(kind === 'last' ? 'settings.capture.value.last' : `ui.kind.${kind}`);
}

export function usePeriodsValue(wsId: Id | undefined) {
  const t = useT('settings');
  const { periodUnit, rules } = useSpaceProfile(wsId);
  return rules.monthStart === 1 ? t(`periods.unit.${periodUnit}`) : t('periods.value', { day: rules.monthStart });
}

export function useRulesValue(wsId: Id | undefined) {
  const t = useT('settings');
  const { data } = useCuadraQuery({ ...queryDefs.closing(wsId ?? ''), enabled: wsId !== undefined });
  if (data === undefined) return undefined;
  return data.closing === null ? t('rules.value.none') : t('rules.value', { date: formatDayMonth(data.closing.throughDate) });
}

export function useThemeValue() {
  const t = useT();
  return t(`common.theme.${useUiStore((s) => s.theme)}`);
}

export function useFormatsValue() {
  const t = useT('settings');
  const [locale] = useSetting('locale');
  return locale === undefined ? undefined : <span className="num">{t(`amountStyle.${amountStyleOf(locale)}`)}</span>;
}

export const APP_VERSION = (import.meta.env.VITE_APP_VERSION as string | undefined) ?? '';
export const useVersionValue = () => (APP_VERSION === '' ? undefined : <span className="num">{APP_VERSION}</span>);
