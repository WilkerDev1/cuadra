-- src/data/migrations/010_mantenimiento.sql
-- Acelera la inserción masiva en modo mantenimiento (restaurar respaldo, instalar libro de ejemplo) sin quitar
-- ninguna garantía del uso normal:
--   1. Los disparadores de alta ponen la comprobación de sys.maintenance PRIMERO para cortar en corto.
--   2. tx_same_workspace y tfv_type_check_ins también respetan sys.maintenance; al salir de mantenimiento,
--      leaveMaintenance comprueba ambas invariantes en bloque antes del COMMIT.

DROP TRIGGER tx_same_workspace;
CREATE TRIGGER tx_same_workspace BEFORE INSERT ON transactions
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
 AND NEW.workspace_id IS NOT (SELECT workspace_id FROM accounts WHERE id = NEW.account_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;

DROP TRIGGER tx_seq_reserved;
CREATE TRIGGER tx_seq_reserved BEFORE INSERT ON transactions
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
 AND NEW.seq <> (SELECT next_seq - 1 FROM accounts WHERE id = NEW.account_id)
BEGIN SELECT RAISE(ABORT, 'seq_not_reserved'); END;

DROP TRIGGER closed_tx_insert;
CREATE TRIGGER closed_tx_insert BEFORE INSERT ON transactions
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
 AND EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = NEW.workspace_id AND c.reopened_at IS NULL AND c.through_date >= NEW.date)
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;

DROP TRIGGER unsealed_tx_insert;
CREATE TRIGGER unsealed_tx_insert AFTER INSERT ON transactions
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
 AND NOT EXISTS (SELECT 1 FROM sys_unsealed WHERE transaction_id = NEW.id)
BEGIN INSERT INTO sys_unsealed (transaction_id, before) VALUES (NEW.id, NULL); END;

DROP TRIGGER tfv_type_check_ins;
CREATE TRIGGER tfv_type_check_ins BEFORE INSERT ON transaction_field_values
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
 AND CASE (SELECT type FROM fields WHERE id = NEW.field_id)
       WHEN 'text'   THEN NEW.value_text IS NULL
       WHEN 'number' THEN NEW.value_number IS NULL
       WHEN 'date'   THEN NEW.value_date IS NULL
       WHEN 'bool'   THEN NEW.value_bool IS NULL
       WHEN 'list'   THEN NEW.value_option_id IS NULL
            OR (SELECT field_id FROM field_options WHERE id = NEW.value_option_id) IS NOT NEW.field_id
       ELSE 1 END
BEGIN SELECT RAISE(ABORT, 'field_value_type_mismatch'); END;

DROP TRIGGER closed_tfv_insert;
CREATE TRIGGER closed_tfv_insert BEFORE INSERT ON transaction_field_values
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
 AND EXISTS (SELECT 1 FROM transactions t JOIN period_closings c ON c.workspace_id = t.workspace_id AND c.reopened_at IS NULL AND c.through_date >= t.date WHERE t.id = NEW.transaction_id)
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;

DROP TRIGGER unsealed_tfv_insert;
CREATE TRIGGER unsealed_tfv_insert BEFORE INSERT ON transaction_field_values
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
 AND NOT EXISTS (SELECT 1 FROM sys_unsealed WHERE transaction_id = NEW.transaction_id)
BEGIN INSERT INTO sys_unsealed (transaction_id, before) SELECT transaction_id, image FROM sys_movement_image WHERE transaction_id = NEW.transaction_id; END;
