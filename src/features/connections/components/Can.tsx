// Qué puede hacer una conexión, por lo que pasa: se elige mirando el dibujo. A lápiz, lo que espera; a tinta, lo que entra solo.
// Editar no se guarda: se enciende un rato, con su hoja, y se apaga aquí mismo.
import { useId, useState, type ReactNode } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { EditableField } from '../../../app/data/EditableField';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAuth, useWorkspaces } from '../../../app/data/hooks';
import { moneyText } from '../../../app/data/MoneyInput';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { useEditing } from '../../../app/proposals/connections';
import { proposalDefs } from '../../../app/proposals/data';
import { ControlRow, SettingGroup } from '../../../app/settings';
import { DomainError, Money, type Connection, type ConnectionLevel, type Grant, type Id, type WorkspaceSummary } from '../../../core';
import { useT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import { Banner, Button, ButtonGroup, ChoiceTiles, Disclosure, Field, FieldGroup, Input, List, Select, Sheet, SheetSave } from '../../../ui';
import { EDIT_TIMES, grantIn, levelIn, type EditTime } from '../logic';
import { SpaceName } from './SpaceName';

const LEVELS: readonly ConnectionLevel[] = ['read', 'propose', 'record', 'edit'];
const GRANTS: readonly Grant[] = ['read', 'propose', 'record'];

/** Tres renglones del libro y lo que esa IA les hace. */
const Drawing = ({ level }: { level: ConnectionLevel }) => (
  <svg className="cx-draw" data-level={level} viewBox="0 0 72 44" aria-hidden="true">
    <g className="cx-draw__row"><rect x="4" y="3" width="10" height="10" rx="3" /><path d="M20 8h48" /></g>
    <g className="cx-draw__row"><rect x="4" y="17" width="10" height="10" rx="3" /><path d={level === 'edit' ? 'M20 22h16M23 27l10-10' : 'M20 22h48'} /></g>
    {level === 'edit' ? <path className="cx-draw__ink" d="M44 22h24" /> : null}
    <g className={level === 'read' ? 'cx-draw__row' : level === 'propose' ? 'cx-draw__draft' : 'cx-draw__ink'}><rect x="4" y="31" width="10" height="10" rx="3" /><path d="M20 36h48" /></g>
  </svg>
);

export function Can({ connection: c }: { connection: Connection }) {
  const t = useT();
  const cuadra = useCuadra();
  const reversible = useReversible();
  const name = useId();
  const editing = useEditing().find((e) => e.connection.id === c.id);
  const [asked, setAsked] = useState<{ open: boolean; n: number }>({ open: false, n: 0 });
  const all = useWorkspaces({ includeArchived: true }).data ?? [];
  const mine = all.filter((w: WorkspaceSummary) => c.spaces.includes(w.id));
  const level: ConnectionLevel = editing === undefined ? c.grant : 'edit';
  const word = (l: ConnectionLevel) => t(`connections.can.${l}`);

  const pick = (next: ConnectionLevel) => {
    if (next === 'edit') {
      if (editing === undefined) setAsked((a) => ({ open: true, n: a.n + 1 }));
      return;
    }
    if (editing !== undefined) void cuadra.connections.stopEditing(c.id);
    if (next !== c.grant || c.grants !== undefined) grant(next);
  };
  const grant = (next: Grant, space?: Id) =>
    void reversible(
      async () => {
        const { grant: before, grants } = c;
        await cuadra.connections.setGrant(c.id, next, space);
        return async () => {
          if (space !== undefined) return cuadra.connections.setGrant(c.id, grants?.[space] ?? before, space);
          await cuadra.connections.setGrant(c.id, before);
          for (const [id, g] of Object.entries(grants ?? {})) await cuadra.connections.setGrant(c.id, g, id);
        };
      },
      { key: 'connections.can.saved', params: { name: c.name, can: word(next) }, about: `connections:${c.id}` },
    );
  const tile = (l: ConnectionLevel): ReactNode =>
    l === 'edit' && editing !== undefined ? (
      <>
        {word(l)}
        <span className="cx-left num">{editing.left === null ? t('connections.can.untilOff') : t('connections.can.left', { n: editing.left })}</span>
      </>
    ) : (
      word(l)
    );
  // El tope solo cuenta donde algo entra solo.
  const alone = mine.filter((w) => { const l = levelIn(c, w.id, editing !== undefined); return l === 'record' || l === 'edit'; });
  return (
    <>
      <section className="ajgroup" aria-labelledby={name}>
        <div className="ajgroup__head">
          <h2 id={name} className="ajgroup__title">{t('connections.can.title')}</h2>
        </div>
        <ChoiceTiles className="cx-can" labelledBy={name} value={level} onChange={pick} options={LEVELS.map((l) => ({ value: l, label: tile(l), picture: <Drawing level={l} /> }))} />
        {mine.length < 2 ? null : (
          <Disclosure label={t('connections.can.bySpace')} open={c.grants !== undefined}>
            <List>
              {mine.map((w) => (
                <ControlRow key={w.id} title={<SpaceName space={w} />}>
                  <Select aria-label={t('connections.can.in', { space: w.name })} value={grantIn(c, w.id)} options={GRANTS.map((g) => ({ value: g, label: word(g) }))} onChange={(g) => grant(g as Grant, w.id)} />
                </ControlRow>
              ))}
            </List>
          </Disclosure>
        )}
      </section>
      {alone.length === 0 ? null : (
        <SettingGroup title={t('connections.can.limit')}>
          {alone.map((w) => <Limit key={w.id} connection={c} space={w} named={mine.length > 1} />)}
        </SettingGroup>
      )}
      {asked.n === 0 ? null : (
        <EditSheet
          key={asked.n} connection={c} spaces={mine} open={asked.open}
          onClose={() => setAsked((a) => ({ ...a, open: false }))}
                  />
      )}
    </>
  );
}

/** Lo que puede entrar de una vez sin preguntar. Sin poner, el que sale de lo normal de ese libro. */
function Limit({ connection: c, space: w, named }: { connection: Connection; space: WorkspaceSummary; named: boolean }) {
  const t = useT();
  const cuadra = useCuadra();
  const usual = useCuadraQuery(proposalDefs.usual(w.id)).data;
  const own = c.limits?.[w.id];
  const minor = own ?? usual ?? null;
  const parse = (v: string) => Money.parse(v, { locale: getLocale(), currency: w.currency });
  const say = (m: number) => Money.format(m, { locale: getLocale(), currency: w.currency });
  if (usual === undefined && own === undefined) return null;
  return (
    <ControlRow title={named ? <SpaceName space={w} /> : t('connections.can.limitOne')}>
      <EditableField
        label={named ? t('connections.can.limitIn', { space: w.name }) : t('connections.can.limitOne')}
        type="decimal" align="end" value={moneyText(minor, w.currency.minorDigits)}
        {...(minor === null ? {} : { display: <span className="cx-limit num">{say(minor)}</span> })}
        placeholder={t('connections.can.always')}
        say={(v) => { const m = parse(v); return m.ok ? say(m.value) : t('connections.can.always'); }}
        validate={(v) => { const m = parse(v); return v === '' || (m.ok && m.value >= 0) ? null : t('contacts.amount.missing'); }}
        onSave={(v) => { const m = parse(v); return cuadra.connections.setLimit(c.id, w.id, v !== '' && m.ok ? m.value : null); }}
      />
    </ControlRow>
  );
}

/** Encender la edición: cuánto rato, y con contraseña si la hay. */
function EditSheet({ connection: c, spaces, open, onClose, }: { connection: Connection; spaces: readonly WorkspaceSummary[]; open: boolean; onClose: () => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const auth = useAuth();
  const [time, setTime] = useState<EditTime>('30');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asks = auth.enabled;
  const start = async () => {
    setBusy(true);
    setError(null);
    // Una de solo leer no se sube a editar: pasa antes a proponer, que es a lo que vuelve al acabarse.
    const raise = !c.spaces.some((id) => grantIn(c, id) !== 'read');
    try {
      if (raise) await cuadra.connections.setGrant(c.id, 'propose');
      await cuadra.connections.startEditing(c.id, { minutes: time === 'off' ? null : Number(time), ...(asks ? { password } : {}) });
      onClose();
    } catch (e) {
      if (raise) await cuadra.connections.setGrant(c.id, 'read').catch(() => undefined);
      setError(e instanceof DomainError && e.code === 'wrong_password' ? t('errors.wrong_password') : errorMessage(e, t));
    }
    setBusy(false);
  };
  return (
    <Sheet open={open} onClose={onClose} title={t('connections.edit.title', { name: c.name })} height="auto">
      <form
        className="cx-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void start();
        }}
      >
        <ButtonGroup fullWidth label={t('connections.edit.time')} value={time} onChange={setTime} options={EDIT_TIMES.map((v) => ({ value: v, label: t(`connections.edit.time.${v}`) }))} />
        {asks ? (
          <FieldGroup>
            <Field id="cx-password" label={t('connections.edit.password')} error={error ?? undefined}>
              <Input type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.currentTarget.value)} />
            </Field>
          </FieldGroup>
        ) : error === null ? null : (
          <Banner tone="error">{error}</Banner>
        )}
        <SettingGroup title={t('connections.can.limit')}>
          {spaces.map((w) => <Limit key={w.id} connection={c} space={w} named={spaces.length > 1} />)}
        </SettingGroup>
        <p className="cx-note">{t('connections.edit.risk')}</p>
        <SheetSave>
          <Button type="submit" variant="primary" size="lg" fullWidth loading={busy}>
            {t(`connections.edit.start.${time}`)}
          </Button>
        </SheetSave>
      </form>
    </Sheet>
  );
}
