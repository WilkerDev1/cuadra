import { SettingGroup, SettingRow, SettingsPage } from '../../../app/settings';
import { ExportCard } from '../components/ExportCard';
import { RestoreCard } from '../components/RestoreCard';
import { AutoCopyCard, StorageCard } from '../components/StorageCard';
import '../backup.css';

/** P-14 · Respaldo y restauración (DESIGN §10.14). */
export function Component() {
  return (
    <SettingsPage section="backup">
      <ExportCard />
      <SettingGroup>
        <SettingRow id="backup.reminder" />
      </SettingGroup>
      <RestoreCard />
      <StorageCard />
      <AutoCopyCard />
    </SettingsPage>
  );
}
