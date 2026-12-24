// Reabrir el último cierre: dice lo que cambia antes de tocarlo, pide el motivo y, si hay clave, la clave.
import { useRef, useState } from 'react';
import type { PeriodClosing } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAuth } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { Dialog, enterSaves, Field, FieldGroup, Input } from '../../../ui';
import { useClosingName } from '../names';

export function Reopen({ closing, onClose, onDone }: { closing: PeriodClosing; onClose: () => void; onDone?: () => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const auth = useAuth();
  const nameOf = useClosingName();
  const [errors, setErrors] = useState<{ reason?: string; password?: string }>({});
  const reason = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const reopen = useCuadraMutation((c, x: { id: string; reason: string }) => c.closings.reopen(x.id, x.reason), { successToast: 'closing.reopened' });
  // Comprobar la clave tarda: otro Enter mientras tanto no reabre dos veces.
  const busy = useRef(false);

  const submit = async () => {
    if (busy.current) return;
    const why = reason.current?.value.trim() ?? '';
    if (why === '') {
      setErrors({ reason: t('errors.reason_required') });
      return reason.current?.focus();
    }
    busy.current = true;
    if (auth.enabled) {
      try {
        await cuadra.auth.confirmPassword(password.current?.value ?? '');
      } catch (error) {
        busy.current = false;
        setErrors({ password: errorMessage(error, t) });
        return password.current?.focus();
      }
    }
    reopen.mutate({ id: closing.id, reason: why }, {
      onSuccess: () => {
        onClose();
        onDone?.();
      },
      onSettled: () => {
        busy.current = false;
      },
    });
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('closing.reopenName', { name: nameOf(closing.throughDate) })}
      description={t(closing.fromDate === null ? 'closing.reopenBody.all' : 'closing.reopenBody', { date: closing.fromDate === null ? '' : formatDate(closing.fromDate) })}
      confirmLabel={t('closing.reopen')}
      confirmLoading={reopen.isPending}
      onConfirm={() => void submit()}
    >
      <div
        onKeyDown={(e) => {
          if (enterSaves(e)) void submit();
        }}
      >
        <FieldGroup>
          <Field label={t('closing.reason')} error={errors.reason}>
            <Input ref={reason} name="reason" maxLength={200} autoComplete="off" autoFocus />
          </Field>
          {auth.enabled ? (
            <Field label={t('closing.password')} error={errors.password}>
              <Input ref={password} type="password" name="password" autoComplete="current-password" />
            </Field>
          ) : null}
        </FieldGroup>
      </div>
    </Dialog>
  );
}
