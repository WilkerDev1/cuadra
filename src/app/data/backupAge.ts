// Hace cuánto fue el último respaldo. Lo dicen Inicio, los avisos, Ajustes y Respaldo, siempre con las mismas palabras.
import { isBackupOverdue } from '../../core';
import { t } from '../../i18n';

export interface BackupAge {
  /** Días de calendario. `null`: nunca se hizo. */
  days: number | null;
  overdue: boolean;
}

const DAY_MS = 86_400_000;

/** Días enteros de calendario entre dos instantes (según la fecha local de cada uno). */
export function calendarDaysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / DAY_MS);
}

export function backupAge(lastVerifiedAt: string | null, now: Date, reminderDays: number): BackupAge {
  const at = lastVerifiedAt === null ? Number.NaN : Date.parse(lastVerifiedAt);
  const days = Number.isNaN(at) ? null : Math.max(0, calendarDaysBetween(new Date(at), now));
  return { days, overdue: isBackupOverdue(days, reminderDays) };
}

/** «Hace 3 días», «Hace 5 semanas», «Hace 2 meses», «Hoy», «Nunca». */
export function ageText(days: number | null): string {
  if (days === null) return t('backup.last.never');
  if (days === 0) return t('backup.age.today');
  if (days < 14) return t('backup.age.days', { n: days });
  return days < 60 ? t('backup.age.weeks', { n: Math.floor(days / 7) }) : t('backup.age.months', { n: Math.floor(days / 30) });
}
