-- src/data/migrations/007_deshacer_fijo.sql
-- Una fecha de un fijo registrada por error vuelve a pedirse al deshacerla (schedules.undo).
--
-- La 005 no lo dejaba nunca: deshacer un «Pagado» perdía la fecha sin que nadie la hubiera pagado. Ahora puede volver a
-- «pending», y solo a eso, en dos casos: su movimiento está anulado, o se enlazó a mano (consta en el historial) y el
-- movimiento se queda como estaba. Con un movimiento vivo que anotó el fijo sigue siendo definitiva.
-- Ninguna tabla cambia de forma.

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
