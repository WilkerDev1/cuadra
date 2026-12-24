// «Con tu IA»: copia unas instrucciones para que cualquier IA ordene notas o recibos en renglones que Cuadra lee. Sin
// integración ni claves: la persona lleva y trae el texto. Las instrucciones no llevan nada del libro (ni cuentas ni
// categorías), solo la fecha de hoy.
import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../../i18n';
import { usePushToast } from '../../../app/data/hooks';
import { Button, Dialog, FieldAction, Textarea } from '../../../ui';
import { useToday } from '../hooks';
import { isoToDmy } from '../logic/dates';

/** `compact`: junto al rótulo de un campo. */
export function AiPrompt({ compact = false }: { compact?: boolean }) {
  const t = useT('capture');
  const toast = usePushToast();
  const today = useToday();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const prompt = t('ai.prompt', { date: isoToDmy(today) });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      toast({ message: 'capture.ai.copied' });
      setOpen(false);
    } catch {
      setFailed(true);
    }
  };
  const ask = () => {
    setFailed(false);
    setOpen(true);
  };
  return (
    <>
      {compact ? (
        <FieldAction onClick={ask}>
          <Sparkles aria-hidden="true" />
          {t('ai.open')}
        </FieldAction>
      ) : (
        <Button variant="ghost" icon={Sparkles} onClick={ask}>
          {t('ai.open')}
        </Button>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} title={t('ai.title')} description={t('ai.body')} confirmLabel={t('ai.copy')} onConfirm={() => void copy()}>
        <p className="cap-ai__warning">{t('ai.warning')}</p>
        {failed ? (
          <>
            <p className="cap-error" role="alert">
              {t('ai.copyFailed')}
            </p>
            <Textarea readOnly rows={6} value={prompt} aria-label={t('ai.copy')} onFocus={(e) => e.currentTarget.select()} />
          </>
        ) : null}
      </Dialog>
    </>
  );
}
