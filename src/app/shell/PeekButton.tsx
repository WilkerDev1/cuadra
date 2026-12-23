import { Eye, EyeOff } from 'lucide-react';
import { useT } from '../../i18n';
import { IconButton } from '../../ui';
import { useUiStore } from '../state/uiStore';

/** Con «Esconder los montos», el ojo que los enseña un rato y los vuelve a tapar. Sin ese ajuste, nada. */
export function PeekButton({ variant }: { variant: 'bar' | 'rail' }) {
  const t = useT();
  const hiding = useUiStore((s) => s.prefs.hideAmounts);
  const peeking = useUiStore((s) => s.peeking);
  const setPeeking = useUiStore((s) => s.setPeeking);
  if (!hiding) return null;
  const Icon = peeking ? EyeOff : Eye;
  const label = t(peeking ? 'common.peek.hide' : 'common.peek.show');
  if (variant === 'bar') return <IconButton label={label} icon={Icon} onClick={() => setPeeking(!peeking)} />;
  return (
    <button type="button" className="navitem" aria-label={label} onClick={() => setPeeking(!peeking)}>
      <span className="navitem__pill">
        <Icon aria-hidden />
      </span>
      <span className="navitem__label">{t(peeking ? 'common.peek.hideShort' : 'common.peek.showShort')}</span>
    </button>
  );
}
