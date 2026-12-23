import { Download, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { saveFile } from '../../../app/data/download';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useUiStore } from '../../../app/state/uiStore';
import type { SafetyCopy } from '../../../core';
import { useT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import { Banner, Button, Card, Dialog, InfoTip, Menu } from '../../../ui';
import { formatBytes, formatMoment, localIsoDate } from '../logic';

type Asking = { act: 'back' | 'delete'; copy: SafetyCopy };

/** Las copias que Cuadra guardó sola antes de reemplazar el libro: volver a una, sacarla a un archivo o borrarla. */
export function CopiesCard() {
  const t = useT();
  const cuadra = useCuadra();
  const toast = useUiStore((s) => s.pushToast);
  const ids = useId();
  // No viven en la base: restaurar toca todas las tablas y las vuelve a pedir; borrar una, a mano.
  const copies = useCuadraQuery({ key: ['backup.copies', undefined], tables: ['settings', 'workspaces'], fn: (c) => c.backup.copies() });
  const [asking, setAsking] = useState<Asking | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const list = copies.data ?? [];
  if (list.length === 0 && !copies.isError) return null;

  const when = (copy: SafetyCopy) => formatMoment(copy.createdAt, getLocale());
  const fail = (error: unknown) => toast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
  const ask = (act: Asking['act'], copy: SafetyCopy) => {
    setAsking({ act, copy });
    setOpen(true);
  };

  const confirm = async () => {
    if (asking === null || busy) return;
    const { act, copy } = asking;
    setBusy(true);
    try {
      if (act === 'back') {
        await cuadra.backup.restoreCopy(copy.id, { confirm: true });
        toast({ message: 'backup.copies.backDone', params: { when: when(copy) } });
      } else {
        await cuadra.backup.deleteCopy(copy.id);
        toast({ message: 'backup.copies.deleted' });
      }
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
      setOpen(false);
      void copies.refetch();
    }
  };

  const download = async (copy: SafetyCopy) => {
    try {
      const file = await cuadra.backup.copyFile(copy.id);
      const extension = file.type === 'application/json' ? 'json' : 'zip';
      await saveFile(file, `cuadra-copia-${localIsoDate(copy.createdAt) ?? ''}.cuadra.${extension}`, { ask: t('backup.copies.title') });
    } catch (error) {
      fail(error);
    }
  };

  return (
    <Card as="section" aria-labelledby={`${ids}-h`} className="bk-card">
      <div className="bk-cardhead">
        <h2 id={`${ids}-h`} className="bk-h2">
          {t('backup.copies.title')}
        </h2>
        <InfoTip>{t('backup.copies.tip')}</InfoTip>
      </div>
      {copies.isError ? <Banner tone="warn">{t('backup.copies.error')}</Banner> : null}
      {list.length === 0 ? null : (
        <ul role="list" className="bk-spaces" aria-labelledby={`${ids}-h`}>
          {list.map((copy) => (
            <li key={copy.id} className="bk-space">
              <span className="bk-space__name num">{when(copy)}</span>
              <span className="bk-space__meta num">
                {[
                  t(`backup.copies.reason.${copy.reason}`),
                  copy.workspaces === null || copy.transactions === null ? null : t('backup.copies.counts', { ws: copy.workspaces, tx: copy.transactions }).replace(/(\d) /g, '$1\u00a0'),
                  formatBytes(copy.bytes, getLocale()).replace(' ', '\u00a0'),
                ]
                  .filter((part) => part !== null)
                  .join(' · ')}
              </span>
              <span className="bk-space__act">
                <Button variant="secondary" aria-label={t('backup.copies.backLabel', { when: when(copy) })} onClick={() => ask('back', copy)}>
                  {t('backup.copies.back')}
                </Button>
                <Menu
                  label={t('backup.copies.more', { when: when(copy) })}
                  items={[
                    { id: 'download', label: t('backup.copies.download'), icon: Download, onSelect: () => void download(copy) },
                    { id: 'delete', label: t('backup.copies.delete'), icon: Trash2, tone: 'danger', onSelect: () => ask('delete', copy) },
                  ]}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
      {asking === null ? null : (
        <Dialog
          open={open}
          onClose={() => setOpen(false)}
          variant="destructive"
          title={t(asking.act === 'back' ? 'backup.copies.backTitle' : 'backup.copies.deleteTitle', { when: when(asking.copy) })}
          description={t(asking.act === 'back' ? 'backup.copies.backBody' : 'backup.copies.deleteBody')}
          confirmLabel={t(asking.act === 'back' ? 'backup.copies.back' : 'backup.copies.delete')}
          confirmLoading={busy}
          onConfirm={() => void confirm()}
        />
      )}
    </Card>
  );
}
