-- src/data/migrations/009_fijos.sql
-- Dos reglas de los fijos que impedían volver atrás. Ninguna tabla cambia de forma.

-- 1. Una fecha registrada por error vuelve a pedirse al deshacerla (schedules.undo).
-- La 005 no lo dejaba nunca: deshacer un «Pagado» perdía la fecha sin que nadie la hubiera pagado. Ahora puede volver a
-- «pending», y solo a eso, en dos casos: su movimiento está anulado, o se enlazó a mano (consta en el historial) y el
-- movimiento se queda como estaba. Con un movimiento vivo que anotó el fijo sigue siendo definitiva.
DROP TRIGGER occurrences_posted_final;
CREATE TRIGGER occurrences_posted_final BEFORE UPDATE ON schedule_occurrences
WHEN NEW.schedule_id IS NOT OLD.schedule_id OR NEW.due_date IS NOT OLD.due_date
  OR (OLD.status = 'posted' AND NEW.status = 'skipped')
  OR (OLD.status = 'posted' AND NEW.transaction_id IS NOT OLD.transaction_id
    AND (SELECT status FROM transactions WHERE id = OLD.transaction_id) IS NOT 'voided'
    AND NOT (NEW.status = 'pending' AND EXISTS (
      SELECT 1 FROM audit_log_changes c JOIN audit_log a ON a.id = c.action_id
      WHERE c.entity_id = OLD.schedule_id AND c.path = 'occurrence:' || OLD.due_date
        AND c.new_value = '"' || OLD.transaction_id || '"' AND a.message = 'audit.schedule.link')))
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

-- 2. Un respaldo con un fijo que fue suscripción se puede restaurar.
-- Al desmarcarla su fila se queda, y el fijo puede pasar después a transferencia o a ingreso. La 006 rechazaba esa fila al
-- volver a entrar, y con ella el respaldo entero. Al restaurar no se mira; marcar un fijo sigue pidiendo que sea un gasto.
DROP TRIGGER subscriptions_expense_only;
CREATE TRIGGER subscriptions_expense_only BEFORE INSERT ON subscriptions
WHEN (SELECT kind FROM schedules WHERE id = NEW.schedule_id) IS NOT 'expense'
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'schedule_invalid'); END;
