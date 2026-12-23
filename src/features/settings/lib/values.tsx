// Lo que hay puesto, para la derecha de cada fila de la lista de Ajustes. Corto y sin esperar: mientras carga, nada.
import { useWorkspace } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useHomeCards, useModules, usePresets } from '../../../app/registry/hooks';
import { useUiStore } from '../../../app/state/uiStore';
import type { Id } from '../../../core';
import { useT } from '../../../i18n';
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

/** El perfil que describe lo puesto o, si es a medida, cuántos módulos lleva. */
export function useModulesValue(wsId: Id | undefined) {
  const t = useT();
  const { current } = usePresets(wsId);
  const n = useModules(wsId).filter((m) => m.on).length;
  return current === null ? t('settings.mod.value', { n }) : t(`common.preset.${current}`);
}

export function useHomeValue(wsId: Id | undefined) {
  const t = useT('settings');
  const n = useHomeCards(wsId).filter((c) => c.pinned !== true).length;
  return t('home.value', { n });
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
