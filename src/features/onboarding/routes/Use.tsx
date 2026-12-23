// ajustes/uso, «Para qué lo uso»: las mismas preguntas del principio, contestadas otra vez. Se abre desde «Qué lleva» y
// abajo dice qué cambia antes de guardar. Lo que se encendió a mano no se toca.
import { useState } from 'react';
import { useSpaceProfile, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useChangeProfile, useModules } from '../../../app/registry/hooks';
import { useSheet } from '../../../app/registry/sheet';
import { profilesOf, type BusinessAnswers, type PersonalAnswers, type Profile, type ProfileChange } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, ButtonGroup, SheetSave, Skeleton } from '../../../ui';
import { Helpers, Income, Sells, Spending, Tasks } from '../components/Questions';
import { answersAt, NO_ANSWERS } from '../flow';
import '../onboarding.css';

const USES = ['personal', 'business', 'client'] as const;
type Use = (typeof USES)[number];

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const q = useCuadraQuery(queryDefs.profile(ws));
  const space = useWorkspace(ws).data;
  if (q.isError) return <Banner tone="error">{t('onboarding.use.error')}</Banner>;
  if (q.data === undefined || space === undefined) return <Skeleton rows={8} />;
  const born: Use = space.templateId === 'personal' ? 'personal' : space.templateId === 'despacho' ? 'client' : 'business';
  return <Answers profile={q.data.profile} born={born} />;
}

function Answers({ profile, born }: { profile: Profile | null; born: Use }) {
  const t = useT();
  const sheet = useSheet();
  const changeProfile = useChangeProfile();
  const offered = useModules().map((m) => m.id as string);
  const [use, setUse] = useState<Use>(profile?.use ?? born);
  const [personal, setPersonal] = useState<PersonalAnswers>(profile?.use === 'personal' ? { income: profile.income, payEvery: profile.payEvery, spending: profile.spending } : NO_ANSWERS.personal);
  const [business, setBusiness] = useState<BusinessAnswers>(profile?.use === 'business' ? { helpers: profile.helpers, sells: profile.sells, does: profile.does } : NO_ANSWERS.business);
  const next: Profile = use === 'client' ? { v: 1, use } : profilesOf(answersAt(use, { personal, business }))[0]!;
  const touch = <A,>(set: (make: (now: A) => A) => void) => (x: Partial<A>) => {
    set((v) => ({ ...v, ...x }));
    sheet.setDirty(true);
  };

  // Un módulo que esta versión aún no enseña se guarda igual, pero no se nombra.
  const names = (list: readonly string[]) => new Intl.ListFormat('es').format(list.filter((m) => offered.includes(m)).map((m) => t(`common.module.${m}`)));
  const save = useCuadraMutation(changeProfile, {
    successToast: ({ turnOn, turnOff }) => {
      const [on, off] = [names(turnOn), names(turnOff)];
      if (on !== '' && off !== '') return { key: 'onboarding.use.both', params: { on, off } };
      return on + off === '' ? 'onboarding.use.saved' : { key: on === '' ? 'onboarding.use.off' : 'onboarding.use.on', params: { list: on + off } };
    },
  });
  const p = { value: personal, onChange: touch(setPersonal) };
  const b = { value: business, onChange: touch(setBusiness) };
  const ask = (id: 'ingresos' | 'gastos' | 'negocio' | 'tareas') => (
    <h2 id={`use-${id}`} className="t-title-lg">
      {t(`onboarding.q.${id}`)}
    </h2>
  );
  return (
    <div className="use">
      <ButtonGroup
        fullWidth
        label={t('onboarding.use.for')}
        value={use}
        onChange={(to) => {
          setUse(to);
          sheet.setDirty(true);
        }}
        options={USES.map((value) => ({ value, label: t(`onboarding.use.${value}`) }))}
      />
      {use === 'personal' ? (
        <>
          <section className="use__q">{ask('ingresos')}<Income labelledBy="use-ingresos" {...p} /></section>
          <section className="use__q">{ask('gastos')}<Spending labelledBy="use-gastos" {...p} /></section>
        </>
      ) : use === 'business' ? (
        <>
          <section className="use__q">{ask('negocio')}<Helpers labelledBy="use-negocio" {...b} /><Sells labelledBy="use-negocio" {...b} /></section>
          <section className="use__q">{ask('tareas')}<Tasks labelledBy="use-tareas" {...b} /></section>
        </>
      ) : null}
      <SheetSave>
        <Effect next={next} names={names} />
        <Button
          variant="filled"
          size="lg"
          loading={save.isPending}
          onClick={() =>
            save.mutate(next, {
              onSuccess: () => {
                sheet.setDirty(false);
                sheet.close();
              },
            })
          }
        >
          {t('onboarding.use.save')}
        </Button>
      </SheetSave>
    </div>
  );
}

/** Qué cambia si se guarda, en frases cortas. Sin cambios no dice nada. */
function Effect({ next, names }: { next: Profile; names: (list: readonly string[]) => string }) {
  const t = useT();
  const { modules } = useSpaceProfile();
  const { data } = useCuadraQuery({ ...queryDefs.profilePreview(useWorkspaceId(), next, modules), keepPrevious: true });
  const say = (c: ProfileChange): string[] => {
    const [on, off] = [names(c.turnOn), names(c.turnOff)];
    const more = c.add.length + c.show.length;
    return [
      ...(on === '' ? [] : [t('onboarding.use.puts', { list: on })]),
      ...(off === '' ? [] : [t('onboarding.use.drops', { list: off })]),
      ...(more === 0 ? [] : [t('onboarding.use.adds', { n: more })]),
      ...(c.hide.length === 0 ? [] : [t('onboarding.use.hides', { n: c.hide.length })]),
    ];
  };
  return (
    <p className="use__effect" aria-live="polite">
      {data === undefined ? '' : say(data).join(' · ')}
    </p>
  );
}
