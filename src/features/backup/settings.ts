// Lo que Respaldo enseña y deja cambiar desde la lista de Ajustes y su buscador.
import { useSetting } from '../../app/data/hooks';
import { useInstallSetting } from '../../app/settings/space';
import { useT } from '../../i18n';
import { backupAge } from './logic';

/** Cuándo fue el último: «Hace 3 días», «Nunca». */
export function useBackupValue() {
  const t = useT();
  const [last] = useSetting('backup.lastVerifiedAt');
  const [days] = useSetting('backup.reminderDays');
  if (last === undefined) return undefined;
  const age = backupAge(last, new Date(), days ?? 30);
  return age.kind === 'never' ? t('backup.last.never') : age.kind === 'today' ? t('backup.age.today') : t(`backup.age.${age.kind}`, { n: age.n });
}

export function useReminder(): readonly [string | undefined, (value: string) => void] {
  const [days, save] = useInstallSetting('backup.reminderDays');
  return [days === undefined ? undefined : String(days), (value) => save(Number(value))];
}
