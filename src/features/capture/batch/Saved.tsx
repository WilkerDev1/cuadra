// La hoja ya guardada, en tinta: las mismas filas, que ya no se tocan, y a dónde ir.
import { Layers, Undo2 } from 'lucide-react';
import { useT } from '../../../i18n';
import { AmountText, Button, DoneMark, Stamp } from '../../../ui';
import { Lines } from './Lines';
import { commonOf } from '../logic/sheet';
import type { ManySheet } from './useManySheet';
import type { SavedSheet } from './useSaveSheet';
import type { Selection } from '../../../app/state/useSelection';

const NONE = new Map<string, string>();
const NEW = new Set<string>();
const IDLE = { active: false, has: () => false, listProps: {} } as unknown as Selection;

export function Saved({ sheet, saved, onUndo, undoing, onSee, onMore, photos }: { sheet: ManySheet; saved: SavedSheet; onUndo: () => void; undoing: boolean; onSee: () => void; onMore: () => void; photos: ReadonlyMap<string, File | null> }) {
  const t = useT('capture');
  const inked: ManySheet = { ...sheet, data: { ...sheet.data, rows: saved.rows.map((r) => r.row) }, results: saved.rows.map((r) => r.result), common: commonOf(saved.rows.map((r) => r.row), sheet.fields) };
  return (
    <>
      <section className="bt-gap is-square" aria-label={t('many.saved')}>
        {saved.square ? <Stamp size="var(--bt-stamp)" label={t('tape.squareLabel')} /> : <DoneMark play size="var(--bt-stamp)" />}
        <div className="bt-gap__main" role="status">
          <span className="bt-gap__label">{t('many.savedN', { n: saved.rows.length })}</span>
          <span className="bt-gap__fig"><AmountText minor={saved.sumMinor} currency={sheet.currency} size="l" neutral onForest /></span>
        </div>
        <Button className="bt-undo" variant="on-forest" size="sm" icon={Undo2} loading={undoing} onClick={onUndo}>{t('undo')}</Button>
      </section>
      <div className="bt-list">
        <Lines sheet={inked} selection={IDLE} repeated={NONE} photos={photos} editing={null} editor={() => null} onOpen={() => undefined} writing={[]} fresh={NEW} ink />
      </div>
      <div className="bt-dock">
        <div className="bt-after">
          <Button variant="secondary" size="lg" icon={Layers} onClick={onSee}>{t('many.see')}</Button>
          <Button variant="filled" size="lg" onClick={onMore}>{t('many.again')}</Button>
        </div>
      </div>
    </>
  );
}
