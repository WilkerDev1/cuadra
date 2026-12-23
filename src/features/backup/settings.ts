// Lo que Respaldo enseña y deja cambiar desde la lista de Ajustes y su buscador.
import { useSetting } from '../../app/data/hooks';
import { useInstallSetting } from '../../app/settings/space';
import { ageText, backupAge } from '../../app/data/backupAge';

/** Cuándo fue el último: «Hace 3 días», «Nunca». */
export function useBackupValue() {
  const [last] = useSetting('backup.lastVerifiedAt');
  const [days] = useSetting('backup.reminderDays');
  if (last === undefined) return undefined;
  return ageText(backupAge(last, new Date(), days ?? 30).days);
}

export function useReminder(): readonly [string | undefined, (value: string) => void] {
  const [days, save] = useInstallSetting('backup.reminderDays');
  return [days === undefined ? undefined : String(days), (value) => save(Number(value))];
}
