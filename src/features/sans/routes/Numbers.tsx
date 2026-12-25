import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import type { SanView } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, ctrlEnterSaves, Field, FieldGroup, Input, Skeleton, SheetSave } from '../../../ui';
import '../sans.css';

export function Component() {
  const t = useT();
  const { sanId = '' } = useParams();
  const q = useCuadraQuery(queryDefs.san(useWorkspaceId(), sanId));
  if (q.isError) return <Banner tone="info">{t('sans.missing')}</Banner>;
  return q.data === undefined ? <Skeleton rows={8} /> : <Names key={q.data.id} san={q.data} />;
}

function Names({ san }: { san: SanView }) {
  const t = useT();
  const sheet = useSheet();
  const others = san.turns.filter((r) => !r.mine);
  const [names, setNames] = useState<Record<number, string>>(() => Object.fromEntries(others.map((r) => [r.number, r.name ?? ''])));
  const save = useCuadraMutation(async (c, changed: Array<{ number: number; name: string }>) => {
    let last = { value: san, warnings: [], auditActionId: null } as Awaited<ReturnType<typeof c.sans.setMember>>;
    for (const m of changed) last = await c.sans.setMember(san.id, m);
    return last;
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const done = () => { sheet.setDirty(false); sheet.close(); };
    const changed = others.filter((r) => (r.name ?? '') !== names[r.number]!.trim()).map((r) => ({ number: r.number, name: names[r.number]!.trim() }));
    if (changed.length === 0) done();
    else save.mutate(changed, { onSuccess: done });
  };
  return (
    <form className="sans-form" onSubmit={submit} onKeyDown={ctrlEnterSaves}>
      <FieldGroup>
        {others.map((r) => (
          <Field key={r.number} label={t('sans.turn.number', { n: r.number })}>
            <Input value={names[r.number]!} maxLength={60} autoComplete="off" enterKeyHint="done" onChange={(e) => { const name = e.target.value; setNames((all) => ({ ...all, [r.number]: name })); sheet.setDirty(true); }} />
          </Field>
        ))}
      </FieldGroup>
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={save.isPending}>
          {t('sans.numbers.save')}
        </Button>
      </SheetSave>
    </form>
  );
}
