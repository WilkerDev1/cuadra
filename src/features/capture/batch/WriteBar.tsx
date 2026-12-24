// Donde se escribe en el teléfono: «hielo 350» y el siguiente. Con las teclas propias, el concepto y el monto van aparte.
import { ArrowLeftRight, Calculator, CornerDownLeft, Keyboard } from 'lucide-react';
import type { RefObject } from 'react';
import type { Minor, QuickKind } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { AmountKeypad, ButtonGroup, IconButton, KIND_ICON } from '../../../ui';
import type { ManySheet } from './useManySheet';

export interface WriteBarProps {
  sheet: ManySheet;
  text: string;
  onText: (text: string) => void;
  onAdd: () => void;
  onAddAmount: (minor: Minor) => void;
  onKind: (kind: QuickKind) => void;
  keys: boolean;
  onKeys: (on: boolean) => void;
  expression: string;
  onExpression: (e: string) => void;
  onPaste: (text: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}

export function WriteBar({ sheet, text, onText, onAdd, onAddAmount, onKind, keys, onKeys, expression, onExpression, onPaste, inputRef }: WriteBarProps) {
  const t = useT('capture');
  const { kind } = sheet.data;
  const field = (
    <div className="bt-write">
      <input
        ref={inputRef}
        data-write=""
        type="text"
        className="bt-write__field"
        aria-label={t(keys ? 'description.label' : 'many.write')}
        placeholder={t(keys ? 'many.concept' : 'many.example')}
        autoComplete="off"
        autoCapitalize="sentences"
        enterKeyHint="enter"
        value={text}
        onChange={(e) => onText(e.currentTarget.value)}
        onPaste={(e) => {
          const pasted = e.clipboardData.getData('text/plain');
          if (!pasted.trim().includes('\n')) return;
          e.preventDefault();
          onPaste(pasted);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          if (!keys) onAdd();
        }}
      />
      <IconButton icon={keys ? Keyboard : Calculator} label={t(keys ? 'many.keysOff' : 'many.keysOn')} selected={keys} onClick={() => onKeys(!keys)} />
      {keys ? null : <IconButton variant="filled" icon={CornerDownLeft} label={t('many.add')} disabled={text.trim() === ''} onPointerDown={(e) => e.preventDefault()} onClick={onAdd} />}
    </div>
  );
  return (
    <>
      <ButtonGroup<QuickKind>
        label={t('kind.label')}
        className="bt-kinds"
        fullWidth
        value={kind}
        onChange={onKind}
        options={(['income', 'expense', 'transfer'] as const).map((k) => ({ value: k, label: k === 'transfer' ? t('many.transferShort') : tGlobal(`ui.kind.${k}`), icon: k === 'transfer' ? ArrowLeftRight : KIND_ICON[k] }))}
      />
      {keys ? (
        <div className="bt-keys">
          <AmountKeypad kind={kind} currency={sheet.currency} locale={sheet.locale} expression={expression} onExpressionChange={onExpression} onSubmit={onAddAmount} adding submitLabel={t('many.add')}>
            {field}
          </AmountKeypad>
        </div>
      ) : (
        field
      )}
    </>
  );
}
