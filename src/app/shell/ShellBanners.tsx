import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useT } from '../../i18n';
import { Banner, Button } from '../../ui';
import { EditingStrip } from '../proposals/EditingStrip';
import { useBootInfo } from '../data/bootInfo';
import { useUiStore } from '../state/uiStore';
import { CopyStrip } from './CopyStrip';
import { IntegrityBanner } from './IntegrityBanner';

/** El aviso de un libro que falta o que sobra se dice una vez por arranque, aunque se cambie de marco. */
let bookNoticeSeen = false;

/** Avisos persistentes del shell: datos que no se guardan, un libro que falta o que sobra, y versión nueva de la PWA. */
export function ShellBanners() {
  const t = useT();
  const { storage } = useBootInfo();
  const updateReady = useUiStore((s) => s.updateReady);
  const applyUpdate = useUiStore((s) => s.applyUpdate);
  const [dismissed, setDismissed] = useState(false);
  const showUpdate = updateReady && !dismissed;
  const navigate = useNavigate();
  const [seen, setSeen] = useState(bookNoticeSeen);
  const book = seen ? null : storage.lost ? 'lost' : storage.otherBook ? 'other' : null;
  const see = () => {
    bookNoticeSeen = true;
    setSeen(true);
  };
  // Una banda por pantalla: que los datos no se guardan pesa más que todo lo demás.
  if (storage.persistent && !showUpdate && book === null)
    return (
      <>
        <EditingStrip />
        <CopyStrip />
        <IntegrityBanner />
      </>
    );
  return (
    <div className="shell-banners">
      <EditingStrip />
      <CopyStrip />
      {storage.persistent ? null : (
        <Banner tone="warn" title={t('common.storage.memoryOnly.title')}>
          {t('common.storage.memoryOnly.body')}
        </Banner>
      )}
      {book === null ? null : (
        <Banner
          tone="warn"
          title={t(`common.storage.${book}.title`)}
          action={
            <>
              <Button variant="ghost" onClick={see}>
                {t('common.close')}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  see();
                  void navigate('/respaldo');
                }}
              >
                {t(`common.storage.${book}.action`)}
              </Button>
            </>
          }
        >
          {t(`common.storage.${book}.body`)}
        </Banner>
      )}
      {showUpdate ? (
        <Banner
          title={t('common.update.available')}
          action={
            <>
              <Button variant="ghost" onClick={() => setDismissed(true)}>
                {t('common.update.later')}
              </Button>
              <Button variant="primary" onClick={() => applyUpdate?.()}>
                {t('common.update.action')}
              </Button>
            </>
          }
        />
      ) : null}
    </div>
  );
}
