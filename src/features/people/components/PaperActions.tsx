// Sacar un papel de la app: compartirlo, guardarlo en PDF o imprimirlo. Nada sale solo: la persona elige a quién.
import { useMemo, useState } from 'react';
import { Download, Printer, Share2 } from 'lucide-react';
import { canShareFile, fileStem, saveFileOrWarn, shareFile } from '../../../app/data/download';
import { errorMessage } from '../../../app/data/errorMessage';
import { Print } from '../../../app/data/ExportButton';
import { paperFile } from '../../../app/paper/images';
import type { Paper } from '../../../app/paper/paper';
import { PaperView } from '../../../app/paper/PaperView';
import { t as tGlobal, useT } from '../../../i18n';
import { SplitButton, type ButtonVariant } from '../../../ui';
import { pushToast } from '../use';

const PDF = 'application/pdf';

export function PaperActions({ paper, variant = 'filled' }: { paper: Paper; variant?: Extract<ButtonVariant, 'primary' | 'filled' | 'secondary'> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState(0);
  const canShare = useMemo(() => canShareFile('a.pdf', PDF), []);
  const name = `${fileStem(paper.title)}.pdf`;

  const share = async (blob: Blob): Promise<void> => {
    if ((await shareFile(blob, name, paper.title)) === 'blocked') {
      // Preparar el PDF se comió el permiso del toque: el aviso trae el suyo.
      pushToast({ message: 'common.export.ready', params: { name }, action: { label: 'common.export.share', run: () => void share(blob) } });
    }
  };
  const save = async (blob: Blob): Promise<void> => {
    if ((await saveFileOrWarn(blob, name)) === 'saved') pushToast({ message: 'common.export.saved', params: { name } });
  };
  const run = async (what: (blob: Blob) => Promise<void>) => {
    setBusy(true);
    try {
      await what(await paperFile(paper));
    } catch (error) {
      pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, tGlobal) }, tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };
  const print = { id: 'print', label: t('paper.print'), icon: Printer, onSelect: () => setPrinting((n) => n + 1) };
  return (
    <>
      <SplitButton
        label={canShare ? t('paper.share') : t('paper.save')}
        menuLabel={t('paper.more')}
        icon={canShare ? Share2 : Download}
        variant={variant}
        loading={busy}
        onClick={() => void run(canShare ? share : save)}
        items={canShare ? [{ id: 'save', label: t('paper.save'), icon: Download, onSelect: () => void run(save) }, print] : [print]}
      >
        {canShare ? t('paper.share') : t('paper.save')}
      </SplitButton>
      {printing === 0 ? null : (
        <Print key={printing} name={fileStem(paper.title)} onDone={() => setPrinting(0)}>
          <PaperView paper={paper} label={paper.title} />
        </Print>
      )}
    </>
  );
}
