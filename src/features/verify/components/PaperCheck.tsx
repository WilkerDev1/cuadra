// Comprobar un papel: su código dice si el libro sigue dando lo mismo.
import { useEffect, useState, type FormEvent } from 'react';
import type { Id, VerificationResult } from '../../../core';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCurrency } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { bookVerified, playMoment, useMoment } from '../../../app/moments';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Banner, Button, Card, Field, Input, Skeleton, StampSlot } from '../../../ui';
import { verifyDefs } from '../data';
import { once } from '../once';
import { plainCode, readCode, type Typed } from '../logic';

export function PaperCheck({ ws, fingerprint }: { ws: Id; fingerprint: string | null }) {
  const t = useT();
  const [text, setText] = useState('');
  const [asked, setAsked] = useState<Typed | null>(null);
  const [bad, setBad] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const typed = readCode(text);
    setBad(typed === null);
    setAsked(typed);
  };
  return (
    <Card className="vfy-check">
      <h2 className="vfy-check__head">{t('verify.check')}</h2>
      <form className="vfy-check__form" onSubmit={submit} noValidate>
        <Field label={t('verify.check.code')} error={bad ? t('verify.check.short') : undefined}>
          <Input
            value={text}
            maxLength={20}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="vfy-check__input"
            onChange={(e) => {
              setText(e.target.value.toUpperCase());
              setBad(false);
              setAsked(null);
            }}
          />
        </Field>
        <Button type="submit" variant="secondary">
          {t('verify.check.go')}
        </Button>
      </form>
      <div className="vfy-check__out" role="status">
        {asked === null ? null : asked.kind === 'today' ? (
          fingerprint === null ? (
            <Skeleton rows={1} />
          ) : (
            <Today same={plainCode(fingerprint) === asked.code} code={asked.code} />
          )
        ) : (
          <Found ws={ws} code={asked.code} />
        )}
      </div>
    </Card>
  );
}

/** El sello cae una vez cuando coincide delante de la persona. */
function Matched({ code, title, meta }: { code: string; title: string; meta?: string }) {
  const stamp = useMoment('book_verified', code);
  useEffect(() => once(`code:${code}`, () => playMoment(bookVerified(code), () => undefined)), [code]);
  return (
    <div className="vfy-verdict" data-kind="match">
      <StampSlot state={stamp} size="3.5rem" />
      <div>
        <p className="vfy-verdict__what">{title}</p>
        {meta === undefined ? null : <p className="vfy-verdict__meta">{meta}</p>}
      </div>
    </div>
  );
}

function Verdict({ title, meta }: { title: string; meta?: string }) {
  return (
    <div className="vfy-verdict" data-kind="other">
      <div>
        <p className="vfy-verdict__what">{title}</p>
        {meta === undefined ? null : <p className="vfy-verdict__meta">{meta}</p>}
      </div>
    </div>
  );
}

function Today({ same, code }: { same: boolean; code: string }) {
  const t = useT();
  return same ? <Matched code={code} title={t('verify.check.today')} /> : <Verdict title={t('verify.check.other')} />;
}

function Found({ ws, code }: { ws: Id; code: string }) {
  const t = useT();
  const found = useCuadraQuery(verifyDefs.check(code));
  const spaces = useCuadraQuery(queryDefs.workspaces({ includeArchived: true }));
  if (found.error !== null) return <Banner tone="error" title={errorMessage(found.error, t)} />;
  const r = found.data;
  if (r === undefined) return <Skeleton rows={2} />;
  if (r.status === 'unknown') return <Verdict title={t('verify.check.unknown')} />;
  const space = r.workspaceId === ws ? null : (spaces.data?.find((w) => w.id === r.workspaceId)?.name ?? null);
  const meta = [r.title ?? '', ...(r.createdAt === null ? [] : [t('verify.check.issued', { date: formatDate(r.createdAt.slice(0, 10)) })]), ...(space === null ? [] : [t('verify.check.space', { name: space })])]
    .filter((x) => x !== '')
    .join(' · ');
  return (
    <>
      {r.status === 'match' ? <Matched code={code} title={t('verify.check.match')} meta={meta} /> : <Verdict title={t('verify.check.changed')} meta={meta} />}
      {r.status === 'changed' ? <Differences r={r} /> : null}
      {r.kind === 'closing' && r.workspaceId === ws ? <ClosingLink ws={ws} code={code} /> : null}
    </>
  );
}

/** Lo que decía el papel junto a lo que da hoy, solo donde difiere. */
function Differences({ r }: { r: VerificationResult }) {
  const t = useT();
  const currency = useCurrency();
  const rows = (
    [
      ['verify.check.balance', r.printedBalanceMinor, r.currentBalanceMinor],
      ['verify.check.in', r.printed?.inMinor ?? null, r.current?.inMinor ?? null],
      ['verify.check.out', r.printed?.outMinor ?? null, r.current?.outMinor ?? null],
    ] as const
  ).filter(([, a, b]) => a !== null && b !== null && a !== b);
  return (
    <>
      {rows.length === 0 ? null : (
        <table className="vfy-diff">
          <thead>
            <tr>
              <th />
              <th scope="col">{t('verify.check.printed')}</th>
              <th scope="col">{t('verify.check.now')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([key, a, b]) => (
              <tr key={key}>
                <th scope="row">{t(key)}</th>
                <td>
                  <AmountText minor={a!} currency={currency} neutral />
                </td>
                <td>
                  <AmountText minor={b!} currency={currency} neutral />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {r.booksChanged !== null && r.booksChanged > 0 ? <p className="vfy-verdict__meta">{t('verify.check.books', { n: r.booksChanged })}</p> : null}
      {r.historyIntact === false ? <p className="vfy-verdict__meta">{t('verify.check.rewritten')}</p> : null}
    </>
  );
}

function ClosingLink({ ws, code }: { ws: Id; code: string }) {
  const t = useT();
  const go = useGo();
  const c = useCuadraQuery(verifyDefs.closing(ws, code)).data;
  if (c === undefined || c === null) return null;
  const to = hrefFor({ type: 'closing', id: c.id }, ws);
  return (
    <a className="ui-btn ui-btn--secondary" href={hrefOf(to)} onClick={(e) => { e.preventDefault(); go(to); }}>
      {t('verify.check.closing')}
    </a>
  );
}
