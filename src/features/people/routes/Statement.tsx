// El estado de cuenta, para mandárselo: en texto, listo para WhatsApp, o en PDF. Nada sale solo.
import { useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { Copy, HandCoins, MessageCircle } from 'lucide-react';
import { useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { openExternal } from '../../../app/data/openExternal';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { PaperView } from '../../../app/paper/PaperView';
import { Start } from '../../../app/registry/start';
import { statementText, type ContactDetail, type ContactStatement, type DebtSide } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, ButtonGroup, LeafRows, personTint, SheetSave, Skeleton, StartLead, Textarea } from '../../../ui';
import { PaperActions } from '../components/PaperActions';
import { whatsAppUrl } from '../logic/people';
import { statementPaper } from '../paper/statementPaper';
import { pushToast, sideWord, usePaperWords, usePlace, useScreenPaperWords } from '../use';
import '../people.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { contactId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const asked = params.get('lado');
  const side: DebtSide | undefined = asked === 'owed' || asked === 'owe' ? asked : undefined;
  const [whole, setWhole] = useState(false);
  const contact = useCuadraQuery(queryDefs.contact(ws, contactId));
  const opts = { ...(side === undefined ? {} : { side }), ...(whole ? { from: null } : {}) };
  const q = useCuadraQuery({ ...queryDefs.contactStatement(ws, contactId, opts), keepPrevious: true });
  if (contact.isError || q.isError) return <Banner tone="info">{t('contacts.gone')}</Banner>;
  if (contact.data === undefined || q.data === undefined) return <Skeleton rows={8} />;
  const s = q.data;
  const onWhole = s.from === null || whole ? undefined : () => setWhole(true);
  // Puede que lo de antes esté saldado: entonces también se ofrece ver toda la cuenta.
  if (s.lines.length === 0 && s.openingMinor === 0) return <Blank c={contact.data} side={s.side} onWhole={contact.data.debts.length === 0 ? undefined : onWhole} />;
  const both = (['owed', 'owe'] as const).every((x) => contact.data.debts.some((d) => d.side === x));
  return (
    <Share
      key={`${s.side}-${String(s.from)}`}
      c={contact.data}
      s={s}
      sides={both ? <ButtonGroup label={t('contacts.which')} options={(['owed', 'owe'] as const).map((x) => ({ value: x, label: sideWord(x) }))} value={s.side} onChange={(x) => setParams({ lado: x }, { replace: true })} fullWidth /> : null}
      onWhole={onWhole}
    />
  );
}

/** Sin nada en su cuenta: el papel con su nombre y los renglones por escribir. */
function Blank({ c, side, onWhole }: { c: ContactDetail; side: DebtSide; onWhole: (() => void) | undefined }) {
  const t = useT();
  const { open } = usePlace();
  const owe = side === 'owe';
  return (
    <div className="ppl-share">
      <Start
        ask={t(owe ? 'contacts.statement.askOwe' : 'contacts.statement.ask')}
        said={t('contacts.account.none')}
        items={[]}
        lead={
          <StartLead label={t(owe ? 'contacts.owe.do.long' : 'contacts.charge')} {...open(`personas/fiar?persona=${c.id}${owe ? '&lado=owe' : ''}`)} tint={personTint(c.id)} icon={HandCoins}>
            <LeafRows className="ppl-blank" rows={[{ id: 'name', title: c.name, meta: t('contacts.statement.short') }]} blank={3} />
          </StartLead>
        }
      />
      {onWhole === undefined ? null : <Button variant="ghost" onClick={onWhole}>{t('contacts.account.whole')}</Button>}
    </div>
  );
}

function Share({ c, s, sides, onWhole }: { c: ContactDetail; s: ContactStatement; sides: React.ReactNode; onWhole: (() => void) | undefined }) {
  const t = useT();
  const words = usePaperWords();
  const shown = useMoneyFormat();
  const [as, setAs] = useState<'text' | 'pdf'>('text');
  const written = useMemo(() => statementText(s, { contact: c.name, issuer: s.issuer.name, footer: s.issuer.footer }, words), [s, c.name, words]);
  const [text, setText] = useState<string | null>(null);
  const paper = useMemo(() => statementPaper(s, words), [s, words]);
  const seen = useScreenPaperWords();
  const onScreen = useMemo(() => statementPaper(s, seen), [s, seen]);
  const message = text ?? written;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      pushToast({ message: 'contacts.toast.copied' });
    } catch {
      pushToast({ message: 'contacts.toast.notCopied', tone: 'warn' });
    }
  };
  return (
    <div className="ppl-share">
      <ButtonGroup label={t('contacts.shareAs')} options={[{ value: 'text', label: t('contacts.shareAs.text') }, { value: 'pdf', label: t('contacts.shareAs.pdf') }]} value={as} onChange={setAs} fullWidth />
      {sides}
      {as === 'text' ? (
        <Textarea className="ppl-share__text" aria-label={t('contacts.message')} value={message} rows={12} onChange={(e) => setText(e.currentTarget.value)} />
      ) : (
        <PaperView paper={onScreen} label={t('contacts.paper.says', { name: c.name, amount: shown(Math.abs(s.closingMinor)) })} />
      )}
      {onWhole === undefined ? null : <Button variant="ghost" onClick={onWhole}>{t('contacts.account.whole')}</Button>}
      <SheetSave>
        {as === 'pdf' ? (
          <PaperActions paper={paper} variant="primary" />
        ) : (
          <div className="ppl-share__do">
            <Button variant="primary" size="lg" icon={MessageCircle} onClick={() => openExternal(whatsAppUrl(c.phone, message))}>{t('contacts.whatsapp')}</Button>
            <Button size="lg" icon={Copy} onClick={() => void copy()}>{t('contacts.copy')}</Button>
          </div>
        )}
      </SheetSave>
    </div>
  );
}
