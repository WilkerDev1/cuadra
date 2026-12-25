-- src/data/migrations/002_porvenir_y_control.sql
-- Fijos, deudas y proyección («Por venir»); cadena del historial, cierres, arqueo, señales y códigos de
-- verificación («Control»). Ver docs/PLAN-0.2.md.
--
-- Corre dentro de la transacción del runner con foreign_keys activo. Por eso audit_log se reconstruye JUNTO
-- con su única tabla hija: se copian las dos, se borra primero la hija y al renombrar la madre SQLite
-- reescribe la referencia de la hija nueva.

-- ───────────── Historial: acciones y entidades abiertas ─────────────
-- 001 enumeraba acciones y entidades en un CHECK: añadir una exigía reconstruir la tabla. Ahora el esquema
-- solo exige la forma de la clave; la lista cerrada vive en src/core/types.ts.

CREATE TABLE audit_log_v2 (
  id            TEXT PRIMARY KEY NOT NULL,
  workspace_id  TEXT REFERENCES workspaces (id),
  at            TEXT NOT NULL,
  action        TEXT NOT NULL CHECK (action GLOB '[a-z]*' AND action NOT GLOB '*[^a-z_]*'),
  entity_type   TEXT NOT NULL CHECK (entity_type GLOB '[a-z]*' AND entity_type NOT GLOB '*[^a-z_]*'),
  entity_id     TEXT,
  account_id    TEXT,
  batch_id      TEXT,
  message       TEXT NOT NULL,
  params        TEXT CHECK (params IS NULL OR json_valid(params)),
  meta          TEXT CHECK (meta IS NULL OR json_valid(meta))
) STRICT;
INSERT INTO audit_log_v2 (id, workspace_id, at, action, entity_type, entity_id, account_id, batch_id, message, params, meta)
  SELECT id, workspace_id, at, action, entity_type, entity_id, account_id, batch_id, message, params, meta
  FROM audit_log ORDER BY id;

CREATE TABLE audit_log_changes_v2 (
  action_id  TEXT NOT NULL REFERENCES audit_log_v2 (id),
  ord        INTEGER NOT NULL,
  entity_id  TEXT,
  path       TEXT NOT NULL,
  old_value  TEXT CHECK (old_value IS NULL OR json_valid(old_value)),
  new_value  TEXT CHECK (new_value IS NULL OR json_valid(new_value)),
  PRIMARY KEY (action_id, ord)
) STRICT, WITHOUT ROWID;
INSERT INTO audit_log_changes_v2 (action_id, ord, entity_id, path, old_value, new_value)
  SELECT action_id, ord, entity_id, path, old_value, new_value FROM audit_log_changes ORDER BY action_id, ord;

DROP TABLE audit_log_changes;
DROP TABLE audit_log;
ALTER TABLE audit_log_v2 RENAME TO audit_log;
ALTER TABLE audit_log_changes_v2 RENAME TO audit_log_changes;

CREATE INDEX audit_ws_at    ON audit_log (workspace_id, at);
CREATE INDEX audit_entity   ON audit_log (entity_type, entity_id, at);
CREATE INDEX audit_account  ON audit_log (account_id, at) WHERE account_id IS NOT NULL;
CREATE INDEX audit_action   ON audit_log (workspace_id, action, at);
CREATE INDEX audit_changes_entity ON audit_log_changes (entity_id) WHERE entity_id IS NOT NULL;

CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_append_only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'audit_append_only'); END;
CREATE TRIGGER audit_changes_no_update BEFORE UPDATE ON audit_log_changes
BEGIN SELECT RAISE(ABORT, 'audit_append_only'); END;
CREATE TRIGGER audit_changes_no_delete BEFORE DELETE ON audit_log_changes
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'audit_append_only'); END;

-- ───────────── Deudas ─────────────
-- Una deuda es una libreta con alguien. Su saldo NO se guarda: cargos − abonos de debt_entries.

CREATE TABLE debts (
  id            TEXT PRIMARY KEY NOT NULL,
  workspace_id  TEXT NOT NULL REFERENCES workspaces (id),
  side          TEXT NOT NULL CHECK (side IN ('owe', 'owed')),            -- debo | me deben
  name          TEXT NOT NULL CHECK (length(trim(name)) > 0),             -- con quién o qué
  notes         TEXT NOT NULL DEFAULT '',
  due_date      TEXT CHECK (due_date IS NULL OR due_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  settled_at    TEXT,                                                     -- cerrada (saldada o perdonada)
  settled_as    TEXT CHECK (settled_as IS NULL OR settled_as IN ('paid', 'forgiven')),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  CHECK ((settled_at IS NULL) = (settled_as IS NULL))
) STRICT;
CREATE INDEX debts_ws ON debts (workspace_id, side, settled_at);

-- Una línea de la libreta. Sin movimiento (fiado: no se movió dinero) lleva su monto. Con movimiento, el
-- monto es el del movimiento salvo que se indique qué parte va a la deuda (el resto son intereses).
CREATE TABLE debt_entries (
  id              TEXT PRIMARY KEY NOT NULL,
  debt_id         TEXT NOT NULL REFERENCES debts (id),
  kind            TEXT NOT NULL CHECK (kind IN ('charge', 'payment')),    -- sube la deuda | la baja
  amount_minor    INTEGER CHECK (amount_minor IS NULL OR amount_minor BETWEEN 1 AND 9007199254740991),
  date            TEXT NOT NULL CHECK (date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  note            TEXT NOT NULL DEFAULT '',
  transaction_id  TEXT REFERENCES transactions (id),
  voided_at       TEXT,
  created_at      TEXT NOT NULL,
  CHECK (amount_minor IS NOT NULL OR transaction_id IS NOT NULL)
) STRICT;
CREATE INDEX debt_entries_debt ON debt_entries (debt_id, date);
-- Un movimiento abona o carga como mucho una deuda.
CREATE UNIQUE INDEX debt_entries_tx ON debt_entries (transaction_id)
  WHERE transaction_id IS NOT NULL AND voided_at IS NULL;

-- ───────────── Fijos ─────────────

CREATE TABLE schedules (
  id                  TEXT PRIMARY KEY NOT NULL,
  workspace_id        TEXT NOT NULL REFERENCES workspaces (id),
  kind                TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
  account_id          TEXT NOT NULL REFERENCES accounts (id),             -- en transferencias, la de origen
  to_account_id       TEXT REFERENCES accounts (id),
  amount_minor        INTEGER NOT NULL CHECK (amount_minor BETWEEN 1 AND 9007199254740991),
  amount_is_estimate  INTEGER NOT NULL DEFAULT 0 CHECK (amount_is_estimate IN (0, 1)),
  description         TEXT NOT NULL CHECK (length(trim(description)) > 0),
  notes               TEXT NOT NULL DEFAULT '',
  debt_id             TEXT REFERENCES debts (id),                         -- cada registro abona esta deuda
  freq                TEXT NOT NULL CHECK (freq IN ('day', 'week', 'month', 'year')),
  every               INTEGER NOT NULL DEFAULT 1 CHECK (every BETWEEN 1 AND 366),
  -- week: días ISO 1..7; month: 1..31 (31 = último día); day y year: NULL (manda start_date).
  days                TEXT CHECK (days IS NULL OR (json_valid(days) AND json_type(days) = 'array')),
  weekend             TEXT NOT NULL DEFAULT 'keep' CHECK (weekend IN ('keep', 'before', 'after')),
  start_date          TEXT NOT NULL CHECK (start_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  end_date            TEXT CHECK (end_date IS NULL OR end_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  max_times           INTEGER CHECK (max_times IS NULL OR max_times BETWEEN 1 AND 1000),
  mode                TEXT NOT NULL DEFAULT 'confirm' CHECK (mode IN ('auto', 'confirm')),
  paused_at           TEXT,
  ended_at            TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  CHECK ((kind = 'transfer') = (to_account_id IS NOT NULL)),
  CHECK (to_account_id IS NULL OR to_account_id <> account_id),
  CHECK (amount_is_estimate = 0 OR mode = 'confirm'),
  CHECK (end_date IS NULL OR end_date >= start_date),
  CHECK (debt_id IS NULL OR kind <> 'transfer')
) STRICT;
CREATE INDEX schedules_ws ON schedules (workspace_id, ended_at);
CREATE INDEX schedules_debt ON schedules (debt_id) WHERE debt_id IS NOT NULL;

CREATE TABLE schedule_field_values (
  schedule_id      TEXT NOT NULL REFERENCES schedules (id),
  field_id         TEXT NOT NULL REFERENCES fields (id),
  value_text       TEXT,
  value_number     REAL,
  value_date       TEXT CHECK (value_date IS NULL OR value_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  value_option_id  TEXT REFERENCES field_options (id),
  value_bool       INTEGER CHECK (value_bool IS NULL OR value_bool IN (0, 1)),
  PRIMARY KEY (schedule_id, field_id),
  CHECK ((value_text IS NOT NULL) + (value_number IS NOT NULL) + (value_date IS NOT NULL)
       + (value_option_id IS NOT NULL) + (value_bool IS NOT NULL) = 1)
) STRICT, WITHOUT ROWID;
CREATE INDEX sfv_field ON schedule_field_values (field_id);
CREATE INDEX sfv_option ON schedule_field_values (value_option_id) WHERE value_option_id IS NOT NULL;

-- Qué pasó con cada fecha de un fijo. La clave primaria ES la garantía de no duplicar: dos arranques, dos
-- pestañas o un corte a mitad chocan aquí. due_date es la fecha de la regla, antes del ajuste de fin de semana.
CREATE TABLE schedule_occurrences (
  schedule_id     TEXT NOT NULL REFERENCES schedules (id),
  due_date        TEXT NOT NULL CHECK (due_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  status          TEXT NOT NULL CHECK (status IN ('posted', 'skipped', 'pending')),
  transaction_id  TEXT REFERENCES transactions (id),                      -- en transferencias, el lado de salida
  resolved_at     TEXT NOT NULL,
  PRIMARY KEY (schedule_id, due_date),
  CHECK ((status = 'posted') = (transaction_id IS NOT NULL))
) STRICT, WITHOUT ROWID;
CREATE UNIQUE INDEX schedule_occurrences_tx ON schedule_occurrences (transaction_id) WHERE transaction_id IS NOT NULL;

-- ───────────── Cadena del historial y sellos ─────────────
-- Una fila por acción de audit_log. scope = workspace_id, o '' para acciones de instalación.
-- hash = SHA-256 de (versión, scope, pos, prev_hash, acción completa con sus cambios, sellos de la acción).

CREATE TABLE audit_chain (
  action_id  TEXT PRIMARY KEY NOT NULL REFERENCES audit_log (id),
  scope      TEXT NOT NULL,
  pos        INTEGER NOT NULL CHECK (pos >= 1),
  prev_hash  TEXT NOT NULL,                                               -- '' en la primera
  hash       TEXT NOT NULL CHECK (length(hash) = 64),
  UNIQUE (scope, pos)
) STRICT, WITHOUT ROWID;

-- Contenido de cada movimiento tal como lo dejó cada acción que lo tocó. El último sello de un movimiento
-- tiene que coincidir con lo que hay hoy en transactions + transaction_field_values.
CREATE TABLE audit_seals (
  transaction_id  TEXT NOT NULL REFERENCES transactions (id),
  action_id       TEXT NOT NULL REFERENCES audit_log (id),
  hash            TEXT NOT NULL CHECK (length(hash) = 32),                -- 128 bits en hex
  PRIMARY KEY (transaction_id, action_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX audit_seals_action ON audit_seals (action_id);

-- Movimientos tocados en la transacción en curso: la llenan los triggers y la vacía la unidad de trabajo al
-- sellar. Tras cada COMMIT está vacía. No viaja en los respaldos. `before` es cómo estaba el movimiento antes
-- del primer cambio (NULL si es nuevo): si no coincide con su último sello, alguien lo cambió por fuera de la
-- app, y editarlo después no lo blanquea.
CREATE TABLE sys_unsealed (
  transaction_id  TEXT PRIMARY KEY NOT NULL,
  before          TEXT CHECK (before IS NULL OR json_valid(before))
) STRICT, WITHOUT ROWID;

-- Lo que entra en el sello de un movimiento (core/integrity/seal.ts). quote() escribe un REAL sin perder cifras;
-- como número de JSON se redondearía a 15.
CREATE VIEW sys_movement_image AS
SELECT t.id AS transaction_id, json_object(
  't', json_object('id', t.id, 'workspace_id', t.workspace_id, 'account_id', t.account_id, 'seq', t.seq, 'kind', t.kind,
    'direction', t.direction, 'amount_minor', t.amount_minor, 'date', t.date, 'description', t.description,
    'notes', t.notes, 'status', t.status, 'void_reason', t.void_reason, 'voided_at', t.voided_at,
    'voided_with_batch', t.voided_with_batch, 'batch_id', t.batch_id, 'transfer_group_id', t.transfer_group_id,
    'recorded_at', t.recorded_at),
  'v', json((SELECT json_group_array(json_object('field_id', v.field_id, 'value_text', v.value_text,
      'value_number', CASE WHEN v.value_number IS NOT NULL THEN quote(v.value_number) END, 'value_date', v.value_date,
      'value_option_id', v.value_option_id, 'value_bool', v.value_bool))
    FROM transaction_field_values v WHERE v.transaction_id = t.id))
) AS image FROM transactions t;

-- ───────────── Cierres, arqueo, señales y códigos ─────────────

CREATE TABLE period_closings (
  id             TEXT PRIMARY KEY NOT NULL,
  workspace_id   TEXT NOT NULL REFERENCES workspaces (id),
  through_date   TEXT NOT NULL CHECK (through_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  note           TEXT NOT NULL DEFAULT '',
  snapshot       TEXT NOT NULL CHECK (json_valid(snapshot)),              -- saldos por cuenta y totales al cerrar
  closed_at      TEXT NOT NULL,
  reopened_at    TEXT,
  reopen_reason  TEXT,
  CHECK ((reopened_at IS NULL) = (reopen_reason IS NULL)),
  CHECK (reopen_reason IS NULL OR length(trim(reopen_reason)) > 0)
) STRICT;
CREATE INDEX period_closings_active ON period_closings (workspace_id, through_date) WHERE reopened_at IS NULL;

CREATE TABLE cash_counts (
  id                         TEXT PRIMARY KEY NOT NULL,
  workspace_id               TEXT NOT NULL REFERENCES workspaces (id),
  account_id                 TEXT NOT NULL REFERENCES accounts (id),
  date                       TEXT NOT NULL CHECK (date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  expected_minor             INTEGER NOT NULL,                            -- saldo de la cuenta en ese momento
  counted_minor              INTEGER NOT NULL CHECK (counted_minor BETWEEN 0 AND 9007199254740991),
  breakdown                  TEXT CHECK (breakdown IS NULL OR json_valid(breakdown)),  -- [[denominación, cantidad]…]
  note                       TEXT NOT NULL DEFAULT '',
  adjustment_transaction_id  TEXT REFERENCES transactions (id),
  created_at                 TEXT NOT NULL
) STRICT;
CREATE INDEX cash_counts_account ON cash_counts (account_id, created_at);

-- Las señales se calculan; aquí solo queda qué revisó la persona.
CREATE TABLE signal_reviews (
  id            TEXT PRIMARY KEY NOT NULL,
  workspace_id  TEXT NOT NULL REFERENCES workspaces (id),
  signal_key    TEXT NOT NULL,                                            -- regla + sujeto + valores que la dispararon
  note          TEXT NOT NULL DEFAULT '',
  reviewed_at   TEXT NOT NULL,
  UNIQUE (workspace_id, signal_key)
) STRICT;

-- Códigos impresos en informes y cierres: anclas fuera del equipo.
CREATE TABLE verification_codes (
  id            TEXT PRIMARY KEY NOT NULL,
  workspace_id  TEXT NOT NULL REFERENCES workspaces (id),
  code          TEXT NOT NULL CHECK (length(code) = 12),                  -- base32 de Crockford, sin guiones
  kind          TEXT NOT NULL CHECK (kind IN ('report', 'closing')),
  subject_id    TEXT,                                                     -- cierre al que pertenece
  title         TEXT NOT NULL,
  content       TEXT NOT NULL CHECK (json_valid(content)),                -- receta, periodo y totales impresos
  chain_pos     INTEGER NOT NULL,
  chain_hash    TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  UNIQUE (workspace_id, code)
) STRICT;

-- ───────────── Triggers ─────────────

-- Todo lo enlazado es del mismo espacio.
CREATE TRIGGER schedules_same_workspace_ins BEFORE INSERT ON schedules
WHEN NEW.workspace_id IS NOT (SELECT workspace_id FROM accounts WHERE id = NEW.account_id)
  OR (NEW.to_account_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT workspace_id FROM accounts WHERE id = NEW.to_account_id))
  OR (NEW.debt_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT workspace_id FROM debts WHERE id = NEW.debt_id))
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER schedules_same_workspace_upd BEFORE UPDATE ON schedules
WHEN NEW.id IS NOT OLD.id OR NEW.workspace_id IS NOT OLD.workspace_id
  OR NEW.workspace_id IS NOT (SELECT workspace_id FROM accounts WHERE id = NEW.account_id)
  OR (NEW.to_account_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT workspace_id FROM accounts WHERE id = NEW.to_account_id))
  OR (NEW.debt_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT workspace_id FROM debts WHERE id = NEW.debt_id))
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER debt_entries_same_workspace BEFORE INSERT ON debt_entries
WHEN NEW.transaction_id IS NOT NULL
 AND (SELECT workspace_id FROM debts WHERE id = NEW.debt_id) IS NOT (SELECT workspace_id FROM transactions WHERE id = NEW.transaction_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER occurrences_same_workspace BEFORE INSERT ON schedule_occurrences
WHEN NEW.transaction_id IS NOT NULL
 AND (SELECT workspace_id FROM schedules WHERE id = NEW.schedule_id) IS NOT (SELECT workspace_id FROM transactions WHERE id = NEW.transaction_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER cash_counts_same_workspace BEFORE INSERT ON cash_counts
WHEN NEW.workspace_id IS NOT (SELECT workspace_id FROM accounts WHERE id = NEW.account_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;

-- Una fecha ya registrada no vuelve a quedar pendiente ni cambia de movimiento.
CREATE TRIGGER occurrences_posted_final BEFORE UPDATE ON schedule_occurrences
WHEN OLD.status = 'posted' OR NEW.schedule_id IS NOT OLD.schedule_id OR NEW.due_date IS NOT OLD.due_date
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

-- De una línea de deuda solo cambia si está anulada.
CREATE TRIGGER debt_entries_immutable BEFORE UPDATE ON debt_entries
WHEN NEW.id IS NOT OLD.id OR NEW.debt_id IS NOT OLD.debt_id OR NEW.kind IS NOT OLD.kind
  OR NEW.amount_minor IS NOT OLD.amount_minor OR NEW.date IS NOT OLD.date OR NEW.note IS NOT OLD.note
  OR NEW.transaction_id IS NOT OLD.transaction_id OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

-- El valor usa la columna de su tipo y, si es opción, pertenece al campo (igual que en transaction_field_values).
CREATE TRIGGER sfv_type_check_ins BEFORE INSERT ON schedule_field_values
WHEN CASE (SELECT type FROM fields WHERE id = NEW.field_id)
       WHEN 'text'   THEN NEW.value_text IS NULL
       WHEN 'number' THEN NEW.value_number IS NULL
       WHEN 'date'   THEN NEW.value_date IS NULL
       WHEN 'bool'   THEN NEW.value_bool IS NULL
       WHEN 'list'   THEN NEW.value_option_id IS NULL
            OR (SELECT field_id FROM field_options WHERE id = NEW.value_option_id) IS NOT NEW.field_id
       ELSE 1 END
BEGIN SELECT RAISE(ABORT, 'field_value_type_mismatch'); END;
CREATE TRIGGER sfv_type_check_upd BEFORE UPDATE ON schedule_field_values
WHEN NEW.field_id IS NOT OLD.field_id OR NEW.schedule_id IS NOT OLD.schedule_id
  OR CASE (SELECT type FROM fields WHERE id = NEW.field_id)
       WHEN 'text'   THEN NEW.value_text IS NULL
       WHEN 'number' THEN NEW.value_number IS NULL
       WHEN 'date'   THEN NEW.value_date IS NULL
       WHEN 'bool'   THEN NEW.value_bool IS NULL
       WHEN 'list'   THEN NEW.value_option_id IS NULL
            OR (SELECT field_id FROM field_options WHERE id = NEW.value_option_id) IS NOT NEW.field_id
       ELSE 1 END
BEGIN SELECT RAISE(ABORT, 'field_value_type_mismatch'); END;

-- Periodo cerrado: hasta through_date no entra, cambia ni se anula nada. La capa de servicios lo comprueba
-- antes para dar un error claro; esto es la red por debajo de cualquier código que se la salte.
CREATE TRIGGER closed_tx_insert BEFORE INSERT ON transactions
WHEN EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = NEW.workspace_id AND c.reopened_at IS NULL AND c.through_date >= NEW.date)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_tx_update BEFORE UPDATE ON transactions
WHEN EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = OLD.workspace_id AND c.reopened_at IS NULL AND c.through_date >= min(OLD.date, NEW.date))
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_tfv_insert BEFORE INSERT ON transaction_field_values
WHEN EXISTS (SELECT 1 FROM transactions t JOIN period_closings c ON c.workspace_id = t.workspace_id AND c.reopened_at IS NULL AND c.through_date >= t.date WHERE t.id = NEW.transaction_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_tfv_update BEFORE UPDATE ON transaction_field_values
WHEN EXISTS (SELECT 1 FROM transactions t JOIN period_closings c ON c.workspace_id = t.workspace_id AND c.reopened_at IS NULL AND c.through_date >= t.date WHERE t.id = OLD.transaction_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_tfv_delete BEFORE DELETE ON transaction_field_values
WHEN EXISTS (SELECT 1 FROM transactions t JOIN period_closings c ON c.workspace_id = t.workspace_id AND c.reopened_at IS NULL AND c.through_date >= t.date WHERE t.id = OLD.transaction_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_debt_entry_insert BEFORE INSERT ON debt_entries
WHEN EXISTS (SELECT 1 FROM debts d JOIN period_closings c ON c.workspace_id = d.workspace_id AND c.reopened_at IS NULL AND c.through_date >= NEW.date WHERE d.id = NEW.debt_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_debt_entry_update BEFORE UPDATE ON debt_entries
WHEN EXISTS (SELECT 1 FROM debts d JOIN period_closings c ON c.workspace_id = d.workspace_id AND c.reopened_at IS NULL AND c.through_date >= OLD.date WHERE d.id = OLD.debt_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;

-- Un cierre solo cambia una vez: al reabrirse.
CREATE TRIGGER period_closings_immutable BEFORE UPDATE ON period_closings
WHEN OLD.reopened_at IS NOT NULL OR NEW.id IS NOT OLD.id OR NEW.workspace_id IS NOT OLD.workspace_id
  OR NEW.through_date IS NOT OLD.through_date OR NEW.note IS NOT OLD.note
  OR NEW.snapshot IS NOT OLD.snapshot OR NEW.closed_at IS NOT OLD.closed_at
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

-- Movimientos por sellar, con su estado anterior: por eso los cambios se miran BEFORE. Sin INSERT OR IGNORE:
-- dentro de un trigger manda la política de conflicto de la sentencia que lo disparó, y un upsert la convierte
-- en ABORT.
CREATE TRIGGER unsealed_tx_insert AFTER INSERT ON transactions
WHEN NOT EXISTS (SELECT 1 FROM sys_unsealed WHERE transaction_id = NEW.id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN INSERT INTO sys_unsealed (transaction_id, before) VALUES (NEW.id, NULL); END;
CREATE TRIGGER unsealed_tx_update BEFORE UPDATE ON transactions
WHEN NOT EXISTS (SELECT 1 FROM sys_unsealed WHERE transaction_id = OLD.id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN INSERT INTO sys_unsealed (transaction_id, before) SELECT transaction_id, image FROM sys_movement_image WHERE transaction_id = OLD.id; END;
CREATE TRIGGER unsealed_tfv_insert BEFORE INSERT ON transaction_field_values
WHEN NOT EXISTS (SELECT 1 FROM sys_unsealed WHERE transaction_id = NEW.transaction_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN INSERT INTO sys_unsealed (transaction_id, before) SELECT transaction_id, image FROM sys_movement_image WHERE transaction_id = NEW.transaction_id; END;
CREATE TRIGGER unsealed_tfv_update BEFORE UPDATE ON transaction_field_values
WHEN NOT EXISTS (SELECT 1 FROM sys_unsealed WHERE transaction_id = OLD.transaction_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN INSERT INTO sys_unsealed (transaction_id, before) SELECT transaction_id, image FROM sys_movement_image WHERE transaction_id = OLD.transaction_id; END;
CREATE TRIGGER unsealed_tfv_delete BEFORE DELETE ON transaction_field_values
WHEN NOT EXISTS (SELECT 1 FROM sys_unsealed WHERE transaction_id = OLD.transaction_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN INSERT INTO sys_unsealed (transaction_id, before) SELECT transaction_id, image FROM sys_movement_image WHERE transaction_id = OLD.transaction_id; END;

-- Solo crece: cadena, sellos, arqueos y códigos.
CREATE TRIGGER audit_chain_no_update BEFORE UPDATE ON audit_chain
BEGIN SELECT RAISE(ABORT, 'audit_append_only'); END;
CREATE TRIGGER audit_seals_no_update BEFORE UPDATE ON audit_seals
BEGIN SELECT RAISE(ABORT, 'audit_append_only'); END;
CREATE TRIGGER cash_counts_no_update BEFORE UPDATE ON cash_counts
BEGIN SELECT RAISE(ABORT, 'audit_append_only'); END;
CREATE TRIGGER verification_codes_no_update BEFORE UPDATE ON verification_codes
BEGIN SELECT RAISE(ABORT, 'audit_append_only'); END;
CREATE TRIGGER audit_chain_no_delete BEFORE DELETE ON audit_chain
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'audit_append_only'); END;
CREATE TRIGGER audit_seals_no_delete BEFORE DELETE ON audit_seals
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'audit_append_only'); END;

-- Nada se borra fuera del modo mantenimiento.
CREATE TRIGGER no_delete_debts BEFORE DELETE ON debts
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_debt_entries BEFORE DELETE ON debt_entries
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_schedules BEFORE DELETE ON schedules
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_schedule_occurrences BEFORE DELETE ON schedule_occurrences
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_period_closings BEFORE DELETE ON period_closings
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_cash_counts BEFORE DELETE ON cash_counts
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_verification_codes BEFORE DELETE ON verification_codes
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
