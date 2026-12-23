import { useState } from 'react';
import { useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { profilesOf, type BusinessAnswers, type PersonalAnswers, type Profile } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, ButtonGroup, PageHeader, Skeleton } from '../../../ui';
import { Helpers, Income, Sells, Spending, Tasks } from '../components/Questions';
import { answersAt, NO_ANSWERS } from '../flow';
import '../onboarding.css';

/** Ajustes → Para qué lo uso: las mismas preguntas, contestadas otra vez. Lo que se encendió a mano no se toca. */
export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const q = useCuadraQuery(queryDefs.profile(ws));
  const space = useWorkspace(ws).data;
  return (
    <div className="use">
      <PageHeader title={t('onboarding.use.title')} />
      {q.isError ? <Banner tone="error">{t('onboarding.use.error')}</Banner> : q.data === undefined || space === undefined ? <Skeleton rows={8} /> : <Answers profile={q.data.profile} fallback={space.templateId === 'personal' ? 'personal' : 'business'} />}
    </div>
  );
}

type Use = 'personal' | 'business';

function Answers({ profile, fallback }: { profile: Profile | null; fallback: Use }) {
  const t = useT();
  const ws = useWorkspaceId();
  const [use, setUse] = useState<Use>(profile?.use === 'personal' || profile?.use === 'business' ? profile.use : fallback);
  const [personal, setPersonal] = useState<PersonalAnswers>(profile?.use === 'personal' ? { income: profile.income, payEvery: profile.payEvery, spending: profile.spending } : NO_ANSWERS.personal);
  const [business, setBusiness] = useState<BusinessAnswers>(profile?.use === 'business' ? { helpers: profile.helpers, sells: profile.sells, does: profile.does } : NO_ANSWERS.business);
  const names = (list: readonly string[]) => new Intl.ListFormat('es').format(list.map((m) => t(`common.module.${m}`)));
  const save = useCuadraMutation((c, next: Profile) => c.profile.change(ws, next), {
    successToast: ({ turnOn, turnOff }) =>
      turnOn.length > 0 && turnOff.length > 0
        ? { key: 'onboarding.use.both', params: { on: names(turnOn), off: names(turnOff) } }
        : turnOn.length + turnOff.length > 0
          ? { key: turnOn.length > 0 ? 'onboarding.use.on' : 'onboarding.use.off', params: { list: names([...turnOn, ...turnOff]) } }
          : 'onboarding.use.saved',
  });
  const p = { value: personal, onChange: (x: Partial<PersonalAnswers>) => setPersonal((v) => ({ ...v, ...x })) };
  const b = { value: business, onChange: (x: Partial<BusinessAnswers>) => setBusiness((v) => ({ ...v, ...x })) };
  const ask = (id: 'ingresos' | 'gastos' | 'negocio' | 'tareas') => (
    <h2 id={`use-${id}`} className="t-title-lg">
      {t(`onboarding.q.${id}`)}
    </h2>
  );
  return (
    <>
      <ButtonGroup fullWidth label={t('onboarding.use.for')} value={use} onChange={setUse} options={(['personal', 'business'] as const).map((value) => ({ value, label: t(`onboarding.use.${value}`) }))} />
      {use === 'personal' ? (
        <>
          <section className="use__q">{ask('ingresos')}<Income labelledBy="use-ingresos" {...p} /></section>
          <section className="use__q">{ask('gastos')}<Spending labelledBy="use-gastos" {...p} /></section>
        </>
      ) : (
        <>
          <section className="use__q">{ask('negocio')}<Helpers labelledBy="use-negocio" {...b} /><Sells labelledBy="use-negocio" {...b} /></section>
          <section className="use__q">{ask('tareas')}<Tasks labelledBy="use-tareas" {...b} /></section>
        </>
      )}
      <div className="use__save">
        <Button variant="filled" size="lg" loading={save.isPending} onClick={() => save.mutate(profilesOf(answersAt(use, { personal, business }))[0]!)}>
          {t('onboarding.use.save')}
        </Button>
      </div>
    </>
  );
}
