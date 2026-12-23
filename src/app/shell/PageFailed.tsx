import { Component, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { Button } from '../../ui';

/** Una pantalla que no se pudo abrir: sin red y sin guardar todavía, una versión nueva a medias o un fallo suyo. */
export function PageFailed() {
  const t = useT('common');
  return (
    <div className="shell-missing" role="alert">
      <h1 className="shell-title">{t('pageFailed.title')}</h1>
      <p className="shell-lede">{t('pageFailed.body')}</p>
      <Button variant="filled" onClick={() => location.reload()}>
        {t('pageFailed.action')}
      </Button>
    </div>
  );
}

/** Lo que falla en una pantalla se queda en ella: el marco y su navegación siguen. Con otra `at` se vuelve a intentar. */
export class PageBoundary extends Component<{ at: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override componentDidUpdate(before: { at: string }) {
    if (this.state.failed && before.at !== this.props.at) this.setState({ failed: false });
  }
  override render() {
    return this.state.failed ? <PageFailed /> : this.props.children;
  }
}
