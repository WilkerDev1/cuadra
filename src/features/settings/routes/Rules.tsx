// ajustes/reglas: lo que protege el libro. Qué no puede faltar al anotar y hasta dónde está cerrado se ven aquí y se
// cambian en su pantalla; desde qué monto avisa una señal se cambia aquí.
import { BookLock, SquarePen } from 'lucide-react';
import { requiredFields, type Id } from '../../../core';
import { useAuth, useCurrency, useFields, useMoneyFormat, useMoneyParse, useWorkspaceId } from '../../../app/data/hooks';
import { moneyText } from '../../../app/data/MoneyInput';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { ControlRow, SettingGroup, SettingsPage, useAutoText, useSpaceSetting } from '../../../app/settings';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { Input, ListItem, Skeleton } from '../../../ui';
import { signalFloor } from '../lib/rules';
import '../settings.css';

export function Component() {
  const ws = useWorkspaceId();
  return (
    <SettingsPage section="rules">
      <Required ws={ws} />
      <Closing ws={ws} />
      <Signals ws={ws} />
    </SettingsPage>
  );
}

function Required({ ws }: { ws: Id }) {
  const t = useT();
  const go = useGo();
  const fields = useFields().data;
  const [required] = useSpaceSetting(ws, 'capture.required');
  const to = `/e/${ws}/ajustes/anotar`;
  if (fields === undefined || required === undefined) return <Skeleton rows={1} />;
  const names = [
    t('capture.amount.label'),
    t('capture.description.label'),
    ...requiredFields(fields, required).map((f) => (f.appliesTo === 'both' ? f.label : t('settings.rules.only', { name: f.label, kind: t(`settings.appliesShort.${f.appliesTo}`).toLowerCase() }))),
  ];
  return (
    <SettingGroup title={t('settings.sec.capture')}>
      <ListItem icon={SquarePen} title={t('settings.rules.required')} meta={names.join(', ')} wrap className="set-rules__required" chevron href={hrefOf(to)} onOpen={() => go(to)} />
    </SettingGroup>
  );
}

function Closing({ ws }: { ws: Id }) {
  const t = useT();
  const go = useGo();
  const { enabled } = useAuth();
  const data = useCuadraQuery(queryDefs.closing(ws)).data;
  const to = `/e/${ws}/cierres`;
  if (data === undefined) return <Skeleton rows={1} />;
  return (
    <SettingGroup title={t('closing.title')}>
      <ListItem
        icon={BookLock}
        title={data.closing === null ? t('settings.rules.open') : t('settings.rules.closed', { date: formatDate(data.closing.throughDate) })}
        meta={t(enabled ? 'settings.rules.reopen.password' : 'settings.rules.reopen.free')}
        wrap
        chevron
        href={hrefOf(to)}
        onOpen={() => go(to)}
      />
    </SettingGroup>
  );
}

function Signals({ ws }: { ws: Id }) {
  const [min, save] = useSpaceSetting(ws, 'signals.minMinor');
  return min === undefined ? <Skeleton rows={1} /> : <SignalFloor min={min} save={save} />;
}

function SignalFloor({ min, save }: { min: number; save: (value: number, toast: { key: string; params?: Record<string, string> }) => Promise<boolean> }) {
  const t = useT();
  const currency = useCurrency();
  const parse = useMoneyParse();
  const money = useMoneyFormat();
  const floorOf = (typed: string) =>
    signalFloor(typed, (text) => {
      const r = parse(text);
      return r.ok ? r.value : null;
    });
  const { error, input } = useAutoText({
    value: min === 0 ? '' : moneyText(min, currency.minorDigits),
    check: (text) => (floorOf(text) === null ? t('settings.rules.signals.bad') : null),
    onSave: (text) => {
      const next = floorOf(text)!;
      // «0» y vacío dicen lo mismo: sin cambio no hay aviso ni nada que deshacer.
      if (next === min) return Promise.resolve(false);
      return save(next, next === 0 ? { key: 'settings.rules.signals.savedAny' } : { key: 'settings.rules.signals.saved', params: { amount: money(next) } });
    },
  });
  return (
    <SettingGroup title={t('closing.step.signals')}>
      <ControlRow title={t('settings.rules.signals.from')} hint={error ?? t('settings.rules.signals.any')} anchor="rules.signals" className={error === null ? undefined : 'set-rules__bad'}>
        <Input {...input} className="set-rules__amount" inputMode="decimal" prefix={currency.symbol ?? currency.code} invalid={error !== null} aria-label={t('settings.rules.signals.label')} />
      </ControlRow>
    </SettingGroup>
  );
}
