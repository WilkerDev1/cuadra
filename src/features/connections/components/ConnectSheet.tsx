// Conectar un programa: qué espacios podrá leer y qué se le va a escribir; luego, la espera hasta que llame.
import { useState } from 'react';
import { agentLink } from '../../../app/data/agentLink';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { usePushToast, useWorkspaces } from '../../../app/data/hooks';
import { useSettingsSpace } from '../../../app/settings';
import type { AgentProgram, AgentTerminal, AgentWritten, Connection } from '../../../core';
import { useT } from '../../../i18n';
import { Button, Checkbox, Disclosure, Field, FieldGroup, FieldNote, Input, Sheet, SheetSave } from '../../../ui';
import { useConnections } from '../data';
import { connectKey, cover, linesOf, OTHER, SAMPLE_KEY, wayOf } from '../logic';
import { CopyButton, Lines, Path } from './Lines';
import { ProgramMark } from '../../../app/proposals/ProgramMark';
import { SpaceName } from './SpaceName';

export interface Here {
  programs: readonly AgentProgram[];
  terminal: AgentTerminal;
}
/** Lo que pasó al conectar. La clave vive aquí, mientras la hoja está abierta, y en ningún otro sitio. */
export interface Made {
  connection: Connection;
  done: { kind: 'written'; file: string; backup: string | null } | { kind: 'paste'; lines: string; why: string | null } | { kind: 'terminal'; command: string };
}

/** `start`: empieza en la espera, con líneas nuevas para una conexión que ya existe. */
export function ConnectSheet({ program, here, start, open, onClose }: { program: string; here?: Here; start?: Made; open: boolean; onClose: () => void }) {
  const t = useT();
  const [made, setMade] = useState<Made | null>(start ?? null);
  const [copied, setCopied] = useState(false);
  const connections = useConnections().data;
  const on = made !== null && connections?.some((c) => c.id === made.connection.id && c.seenAt !== null) === true;
  const name = t(`connections.program.${program}`);
  const title = made !== null ? made.connection.name : t(connectKey(program), { name });
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      step={made === null ? 'choose' : 'wait'}
      // Las líneas llevan la única copia de la clave: cerrar sin haberlas copiado se pregunta.
      dirty={made?.done.kind === 'paste' && !copied && !on}
      unsaved={{ title: t('connections.unsaved.title'), body: t('connections.unsaved.body'), discard: t('connections.unsaved.discard'), keep: t('connections.unsaved.keep') }}
    >
      {made !== null ? (
        <Wait made={made} on={on} onCopied={() => setCopied(true)} onClose={onClose} />
      ) : here === undefined ? null : (
        <Choose program={program} name={program === OTHER ? '' : name} here={here} onMade={setMade} />
      )}
    </Sheet>
  );
}

function Choose({ program, name: given, here, onMade }: { program: string; name: string; here: Here; onMade: (made: Made) => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const toast = usePushToast();
  const spaces = useWorkspaces().data ?? [];
  const inUse = useSettingsSpace()?.id;
  // Solo se marca lo que se ve: con el espacio en uso archivado no hay ninguno marcado, y se elige.
  const current = inUse === undefined ? spaces[0]?.id : spaces.find((s) => s.id === inUse)?.id;
  const [picked, setPicked] = useState<readonly string[] | null>(null);
  const [name, setName] = useState(given);
  const [missing, setMissing] = useState<'name' | 'spaces' | null>(null);
  const [busy, setBusy] = useState(false);
  const way = wayOf(program, here.programs, here.terminal);
  const chosen = (picked ?? (current === undefined ? [] : [current])).filter((id) => spaces.some((s) => s.id === id));

  const connect = async () => {
    if (busy) return;
    if (name.trim() === '') return setMissing('name');
    if (chosen.length === 0) return setMissing('spaces');
    setBusy(true);
    let half: string | null = null;
    try {
      const { connection, key } = await cuadra.connections.add({ program, name, spaces: chosen });
      half = connection.id;
      const done = await place(program, key, way.kind);
      if (done.kind !== 'paste') await cuadra.connections.markWritten(connection.id);
      onMade({ connection, done });
    } catch (error) {
      // Sin nadie que tenga su clave, esa conexión no sirve.
      if (half !== null) await cuadra.connections.remove(half).catch(() => undefined);
      toast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
      setBusy(false);
    }
  };

  const lines = () => cover(linesOf(program, here.programs), SAMPLE_KEY);
  return (
    <form
      className="cx-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void connect();
      }}
    >
      {program === OTHER ? (
        <FieldGroup>
          <Field label={t('connections.sheet.name')} error={missing === 'name' ? t('connections.sheet.nameMissing') : undefined}>
            <Input value={name} autoComplete="off" onChange={(e) => (setName(e.target.value), setMissing(null))} />
          </Field>
        </FieldGroup>
      ) : null}
      <div className="cx-pick">
        <FieldGroup title={t('connections.sheet.spaces')}>
          {spaces.map((s) => (
            <Checkbox
              key={s.id}
              label={<SpaceName space={s} />}
              checked={chosen.includes(s.id)}
              onChange={(on) => {
                setMissing(null);
                setPicked(on ? [...chosen, s.id] : chosen.filter((id) => id !== s.id));
              }}
            />
          ))}
        </FieldGroup>
        {missing === 'spaces' ? <FieldNote>{t('connections.sheet.spacesMissing')}</FieldNote> : null}
        <p className="cx-note">{t('connections.sheet.leaves')}</p>
      </div>
      {/* Lo que se escribe, plegado: quien quiera verlo lo ve. Lo que no se va a tocar, a la vista. */}
      <div className="cx-plan">
        {way.kind === 'write' ? (
          <Disclosure label={t('connections.sheet.adds', { file: way.file.split(/[/\\]/).at(-1)! })}>
            <Lines where={<Paths paths={[way.file]} />}>{lines()}</Lines>
          </Disclosure>
        ) : way.kind === 'terminal' ? (
          <>
            {here.terminal.state === 'taken' ? <p className="cx-note">{t('connections.sheet.commandTaken')}</p> : null}
            {here.terminal.kept.length === 0 ? null : (
              <div className="cx-note">
                {t('connections.sheet.noteKept')}
                <Paths paths={here.terminal.kept} />
              </div>
            )}
            <Disclosure label={t('connections.sheet.writes')} aside={way.files.length}>
              <Lines where={<Paths paths={way.files} />} />
            </Disclosure>
          </>
        ) : (
          <>
            {way.why === 'by_hand' ? null : <p className="cx-note">{t(`connections.refused.${way.why}`)}</p>}
            <Disclosure label={t('connections.sheet.paste')}>
              <Lines where={t(`connections.program.${program}`)}>{lines()}</Lines>
            </Disclosure>
          </>
        )}
      </div>
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" loading={busy}>
          {t(way.kind === 'paste' ? 'connections.sheet.create' : 'connections.connect')}
        </Button>
      </SheetSave>
    </form>
  );
}

const Paths = ({ paths }: { paths: readonly string[] }) => (
  <>
    {paths.map((path) => (
      <span key={path} className="cx-path">
        <Path path={path} />
      </span>
    ))}
  </>
);

/** Con la clave en la mano: se escribe en su sitio y, si no se puede, quedan las líneas para copiarlas. */
async function place(program: string, key: string, kind: ReturnType<typeof wayOf>['kind']): Promise<Made['done']> {
  const link = agentLink()!;
  if (kind === 'terminal') return { kind: 'terminal', command: (await link.connectTerminal(key)).command };
  let why: string | null = null;
  if (kind === 'write') {
    const written: AgentWritten = await link.connect(program, key);
    if (!('refused' in written)) return { kind: 'written', ...written };
    why = written.refused;
  }
  return { kind: 'paste', lines: linesOf(program, (await link.look(key)).programs), why };
}

function Wait({ made: { connection, done }, on, onCopied, onClose }: { made: Made; on: boolean; onCopied: () => void; onClose: () => void }) {
  const t = useT();
  const { program, name } = connection;
  const byHand = program === 'claude_code' || program === 't3code' ? program : 'other';
  const todo = done.kind === 'written' ? t('connections.wait.restart', { name }) : done.kind === 'terminal' ? t('connections.wait.terminal') : t(`connections.wait.${byHand}`, { name });
  return (
    <div className="cx-wait">
      <div className="cx-hero" data-on={on || undefined}>
        <ProgramMark program={program} state={on ? 'on' : 'waiting'} size="7rem" />
        <p className="cx-hero__title" role="status">
          {on ? t('connections.wait.connected') : todo}
        </p>
      </div>
      {done.kind === 'paste' ? (
        <Lines
          where={
            <>
              {done.why === null ? null : t(`connections.refused.${done.why}`)}
              {on ? null : <span className="cx-lines__once">{t(program === 'claude_code' ? 'connections.wait.keyInHistory' : 'connections.wait.keyOnce')}</span>}
            </>
          }
          action={on ? undefined : <CopyButton text={done.lines.trimEnd()} variant="primary" onCopied={onCopied} />}
        >
          {on ? cover(done.lines, /cuadra_[\w-]{43}/.exec(done.lines)?.[0] ?? '') : done.lines.trimEnd()}
        </Lines>
      ) : done.kind === 'terminal' ? (
        <Lines where={t('connections.program.terminal')} action={<CopyButton text={`${done.command} estado`} />}>{`${done.command} estado`}</Lines>
      ) : (
        <dl className="cx-saved">
          <dt>{t('connections.wait.saved')}</dt>
          <dd className="cx-path"><Path path={done.file} /></dd>
          {done.backup === null ? null : (
            <>
              <dt>{t('connections.wait.backup')}</dt>
              <dd className="cx-path"><Path path={done.backup} /></dd>
            </>
          )}
        </dl>
      )}
      <SheetSave>
        <Button variant={on ? 'primary' : 'secondary'} size="lg" onClick={onClose}>
          {t('connections.wait.done')}
        </Button>
      </SheetSave>
    </div>
  );
}
