import { ArrowLeft, HardDrive, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useWorkspaces } from '../../../app/data/hooks';
import { homeCardsForPlan } from '../../../app/registry/hooks';
import { useUiStore } from '../../../app/state/uiStore';
import {
  BUSINESS_SELLS, BUSINESS_TASKS, INCOME_SOURCES, PAY_CADENCES, planFromProfile, profilesOf, SPENDING_AREAS, systemClock, type Id, type Profile, type Purpose,
} from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, ButtonGroup, ChoiceTiles, Field, IconButton, Input, prefersReducedMotion, type TileOption } from '../../../ui';
import { DemoRun, type DemoState } from '../components/DemoRun';
import { Notebook } from '../components/Notebook';
import { answersAt, currencyFor, freeName, nextOf, NO_ANSWERS, pathOf, stepOf, type Step } from '../flow';
import { ALONE_ICON, HELPERS_ICON, INCOME_ICON, PURPOSE_ICON, SELLS_ICON, SPENDING_ICON, TASK_ICON } from '../icons';
import { notebookOf } from '../notebook';
import { useAnswers } from '../store';
import '../onboarding.css';

const QUESTION = 'start-q';
/** Lo que tarda la libreta en llenar la pantalla antes de pasar al espacio (--dur-spatial-slow). */
const LEAVE_MS = 420;

/** `/bienvenida`: las preguntas del principio. Sirve también para «Nuevo espacio». */
export function Component() {
  const t = useT();
  const cuadra = useCuadra();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const answers = useAnswers();
  const spaces = useWorkspaces({ includeArchived: true });
  const [currency] = useState(() => currencyFor(navigator.languages));
  const [failed, setFailed] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [demo, setDemo] = useState<DemoState | null>(null);
  const [client, setClient] = useState('');
  const [clientMissing, setClientMissing] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const { purpose } = answers;
  const step = stepOf(params.get('paso'), purpose);
  const path = pathOf(purpose);
  const known = spaces.data ?? [];

  // Al cambiar de pregunta el foco va a ella; la primera pantalla no lo roba.
  const shown = useRef(step);
  const [direction, setDirection] = useState<'forward' | 'back' | null>(null);
  useLayoutEffect(() => {
    if (shown.current === step) return;
    setDirection(path.indexOf(step) >= path.indexOf(shown.current) ? 'forward' : 'back');
    shown.current = step;
    root.current?.querySelector<HTMLElement>('.start__panel')?.scrollTo({ top: 0 });
    root.current?.querySelector<HTMLElement>(`#${QUESTION}`)?.focus({ preventScroll: true });
  }, [step, path]);

  const goTo = (to: Step) => setParams(to === 'para' ? {} : { paso: to });
  const back = () => {
    // Atrás del botón y del sistema hacen lo mismo: retroceder en el historial, si la pregunta anterior está en él.
    if ((window.history.state as { idx?: number } | null)?.idx) void navigate(-1);
    else goTo('para');
  };

  // ── Crear ──────────────────────────────────────────────────────────────────────────────
  const busy = useRef(false);
  const create = async (list: ReadonlyArray<{ profile: Profile; name: string }>, then: (id: Id) => string) => {
    if (busy.current) return;
    busy.current = true;
    setFailed(null);
    setLeaving(true);
    const settle = new Promise((r) => setTimeout(r, prefersReducedMotion() ? 0 : LEAVE_MS));
    try {
      const names = known.map((w) => w.name);
      let first: Id | null = null;
      for (const { profile, name } of list) {
        const free = freeName(name, names);
        names.push(free);
        const plan = planFromProfile(profile);
        const made = await cuadra.profile.start({ profile, name: free, currency, homeCards: homeCardsForPlan(['setup', ...plan.home], plan.modules) });
        first ??= made.value.id;
      }
      void cuadra.settings.set('disclaimer.acceptedAt', systemClock.now().toISOString()).catch(() => undefined);
      await settle;
      if (first === null || !alive.current) return;
      void navigate(then(first), { replace: true, viewTransition: true });
      answers.reset();
    } catch (e) {
      busy.current = false;
      if (!alive.current) return;
      setLeaving(false);
      setFailed(errorMessage(e, t));
    }
  };
  const nameOf = (p: Profile) => t(p.use === 'business' ? 'onboarding.name.business' : 'onboarding.name.personal');
  const finish = (use: Purpose = purpose ?? 'personal', given: Pick<typeof answers, 'personal' | 'business'> = answers) =>
    void create(profilesOf(answersAt(use, given)).map((profile) => ({ profile, name: nameOf(profile) })), (id) => `/e/${id}`);

  const choose = (use: Purpose) => {
    answers.setPurpose(use);
    if (use === 'accountant') void navigate('/', { state: { clients: true }, viewTransition: true });
    else goTo(pathOf(use)[1]!);
  };
  const next = () => {
    const to = nextOf(step, purpose);
    if (to === null) finish();
    else goTo(to);
  };

  const seedDemo = async () => {
    setDemo({ percent: 0, phase: 'structure', profileName: '', failed: null });
    const names = new Map(cuadra.demo.profiles().map((p) => [p.id, p.name]));
    try {
      const made = await cuadra.demo.seedAll({
        onProgress: (p) => {
          if (alive.current) setDemo((d) => ({ percent: Math.max(d?.percent ?? 0, Math.min(100, Math.round(p.fraction * 100))), phase: p.phase, profileName: names.get(p.profile) ?? '', failed: null }));
        },
      });
      void cuadra.settings.set('demo.offered', true).catch(() => undefined);
      const id = made[0]?.value.workspace.id;
      if (alive.current) void navigate(id === undefined ? '/' : `/e/${id}`, { replace: true, viewTransition: true });
    } catch (e) {
      if (alive.current) setDemo((d) => ({ percent: d?.percent ?? 0, phase: d?.phase ?? 'structure', profileName: '', failed: errorMessage(e, t) }));
    }
  };

  // ── La libreta ─────────────────────────────────────────────────────────────────────────
  // En las preguntas del negocio, la del negocio; en las demás, la de casa.
  const businessStep = step === 'negocio' || step === 'tareas' || step === 'ambos';
  const writing = purpose === null || step === 'para' || step === 'excel' || step === 'cliente' ? null : profilesOf(answersAt(purpose, answers))[businessStep && purpose === 'both' ? 1 : 0]!;
  const content = writing === null ? null : notebookOf(writing, cuadra.templates.list());

  const tiles = <V extends string>(values: readonly V[], icons: Record<V, TileOption<V>['icon']>, prefix: string): TileOption<V>[] => values.map((value) => ({ value, icon: icons[value], label: t(`${prefix}.${value}`) }));

  const { personal, business } = answers;
  const helpers = (
    <ChoiceTiles
      labelledBy={QUESTION}
      layout="row"
      options={[{ value: 'alone', icon: ALONE_ICON, label: t('onboarding.helpers.alone') }, { value: 'team', icon: HELPERS_ICON, label: t('onboarding.helpers.team') }]}
      value={business.helpers === null ? null : business.helpers ? 'team' : 'alone'}
      onChange={(v) => answers.setBusiness({ helpers: v === 'team' })}
    />
  );
  const does = <ChoiceTiles multiple labelledBy={QUESTION} layout="row" options={tiles(BUSINESS_TASKS, TASK_ICON, 'onboarding.does')} value={business.does ?? []} onChange={(v) => answers.setBusiness({ does: v })} />;

  let body: ReactNode;
  switch (step) {
    case 'para':
      body = (
        <>
          <ChoiceTiles labelledBy={QUESTION} options={tiles(['personal', 'business', 'both', 'accountant'] as const, PURPOSE_ICON, 'onboarding.purpose')} value={purpose} onChange={choose} />
          <div className="start__doors">
            <Button variant="ghost" onClick={() => goTo('excel')}>{t('onboarding.door.excel')}</Button>
            <Button variant="ghost" onClick={() => void navigate('/respaldo', { viewTransition: true })}>{t('onboarding.door.book')}</Button>
            {known.some((w) => w.isDemo) ? null : <Button variant="ghost" onClick={() => void seedDemo()}>{t('onboarding.door.demo')}</Button>}
            {known.length === 0 ? null : <Button variant="ghost" onClick={() => void navigate('/bienvenida/plantillas', { viewTransition: true })}>{t('onboarding.door.template')}</Button>}
          </div>
          <p className="start__local">
            <HardDrive aria-hidden="true" />
            {t('onboarding.local')}
          </p>
        </>
      );
      break;
    case 'ingresos': {
      const salary = personal.income?.includes('salary') ?? false;
      const [first, ...rest] = tiles(INCOME_SOURCES, INCOME_ICON, 'onboarding.income');
      const set = (income: NonNullable<typeof personal.income>) => answers.setPersonal({ income, payEvery: income.includes('salary') ? (personal.payEvery ?? 'half_month') : null });
      body = (
        <>
          <ChoiceTiles multiple labelledBy={QUESTION} layout="row" options={[{ ...first!, wide: true }]} value={personal.income ?? []} onChange={set} />
          {salary ? (
            <ButtonGroup
              fullWidth
              className="start__cadence"
              label={t('onboarding.payEvery')}
              options={PAY_CADENCES.map((value) => ({ value, label: t(`onboarding.every.${value}`) }))}
              value={personal.payEvery ?? 'half_month'}
              onChange={(payEvery) => answers.setPersonal({ payEvery })}
            />
          ) : null}
          <ChoiceTiles multiple columns={3} labelledBy={QUESTION} options={rest} value={personal.income ?? []} onChange={set} />
        </>
      );
      break;
    }
    case 'gastos':
      body = <ChoiceTiles multiple columns={3} labelledBy={QUESTION} options={tiles(SPENDING_AREAS, SPENDING_ICON, 'onboarding.spending')} value={personal.spending ?? []} onChange={(spending) => answers.setPersonal({ spending })} />;
      break;
    case 'negocio':
      body = (
        <>
          {helpers}
          <ChoiceTiles columns={3} labelledBy={QUESTION} options={tiles(BUSINESS_SELLS, SELLS_ICON, 'onboarding.sells')} value={business.sells} onChange={(sells) => answers.setBusiness({ sells })} />
        </>
      );
      break;
    case 'tareas':
      body = does;
      break;
    case 'ambos':
      body = (
        <>
          {helpers}
          {does}
        </>
      );
      break;
    case 'excel':
      body = (
        <ChoiceTiles
          columns={3}
          labelledBy={QUESTION}
          options={tiles(['personal', 'business', 'accountant'] as const, PURPOSE_ICON, 'onboarding.excel')}
          value={null}
          onChange={(use) => {
            const profile: Profile = use === 'accountant' ? { v: 1, use: 'client' } : profilesOf(answersAt(use, NO_ANSWERS))[0]!;
            void create([{ profile, name: use === 'accountant' ? t('onboarding.name.client') : nameOf(profile) }], (id) => `/e/${id}/importar`);
          }}
        />
      );
      break;
    case 'cliente':
      body = (
        <form
          id="start-client"
          className="start__form"
          onSubmit={(e) => {
            e.preventDefault();
            setClientMissing(client.trim() === '');
            if (client.trim() !== '') void create([{ profile: { v: 1, use: 'client' }, name: client.trim() }], (id) => `/e/${id}`);
          }}
        >
          <Field label={t('onboarding.client.name')} {...(clientMissing ? { error: t('onboarding.client.missing') } : {})}>
            <Input value={client} onChange={(e) => setClient(e.target.value)} maxLength={80} autoComplete="off" autoFocus />
          </Field>
        </form>
      );
      break;
  }

  if (demo !== null) {
    return (
      <div className="start start--run">
        <DemoRun state={demo} onRetry={() => void seedDemo()} onBack={() => setDemo(null)} />
      </div>
    );
  }

  const last = nextOf(step, purpose) === null;
  const asks = step !== 'para' && step !== 'excel';
  const lastSpace = useUiStore.getState().lastWorkspaceId;
  return (
    <div ref={root} className="start" data-step={step} data-leaving={leaving ? '' : undefined} data-dir={direction ?? undefined}>
      <header className="start__bar">
        {step !== 'para' ? (
          <IconButton icon={ArrowLeft} label={t('onboarding.back')} variant="on-forest" onClick={back} />
        ) : known.length > 0 ? (
          <IconButton icon={X} label={t('onboarding.close')} variant="on-forest" onClick={() => void navigate(lastSpace === null ? '/' : `/e/${lastSpace}`, { viewTransition: true })} />
        ) : (
          <span />
        )}
        {path.length > 1 && step !== 'excel' && step !== 'cliente' ? (
          <span className="start__pace" role="img" aria-label={t('onboarding.step', { n: path.indexOf(step) + 1, total: path.length })}>
            {path.map((s, i) => (
              <span key={s} data-done={i <= path.indexOf(step) ? '' : undefined} />
            ))}
          </span>
        ) : null}
        {step === 'cliente' ? <span /> : (
          <Button variant="on-forest" className="start__skip" onClick={() => (step === 'excel' ? goTo('para') : finish())}>
            {t('onboarding.skip')}
          </Button>
        )}
      </header>

      <div className="start__stage">
        <Notebook content={content} name={writing === null ? '' : nameOf(writing)} color={writing?.use === 'business' ? 'tint-1' : 'tint-4'} currency={currency} behind={purpose === 'both'} />
      </div>

      <section className="start__panel" aria-labelledby={QUESTION}>
        <div key={step} className="start__ask">
          <h1 id={QUESTION} tabIndex={-1} className="start__q">
            {t(`onboarding.q.${step}`)}
          </h1>
          {body}
          {failed === null ? null : <Banner tone="error">{failed}</Banner>}
        </div>
        {asks ? (
          <div className="start__go">
            {step === 'cliente' ? (
              <Button type="submit" form="start-client" variant="primary" size="lg" fullWidth>
                {t('onboarding.client.create')}
              </Button>
            ) : (
              <Button variant="primary" size="lg" fullWidth onClick={next}>
                {t(last ? 'onboarding.finish' : 'onboarding.next')}
              </Button>
            )}
          </div>
        ) : null}
      </section>
    </div>
  );
}
