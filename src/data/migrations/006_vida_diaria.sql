-- src/data/migrations/006_vida_diaria.sql
-- El dinero de cada día (docs/PLAN-0.2.md §9.4): suscripciones, corte y límite de una tarjeta, y san.
-- «Hasta que cobres», gastos hormiga, doble sueldo y el perfil no llevan tabla: se calculan o son ajustes del espacio.
--
-- Nada de esto entra en el sello de un movimiento. Las cinco tablas y la columna nueva entran en la huella del libro.

-- ───────────── Suscripciones ─────────────
-- Una suscripción ES un fijo de salida; esta fila lo marca y guarda lo que un fijo no sabe. Cancelarla termina el fijo
-- (ended_at) y apunta aquí la fecha, para poder decir que se cobró después.

CREATE TABLE subscriptions (
  schedule_id    TEXT PRIMARY KEY NOT NULL REFERENCES schedules (id),
  trial_ends_on  TEXT CHECK (trial_ends_on IS NULL OR trial_ends_on GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  cancelled_on   TEXT CHECK (cancelled_on IS NULL OR cancelled_on GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  unmarked_at    TEXT,                                                     -- dejó de tratarse como suscripción
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
) STRICT, WITHOUT ROWID;

-- ───────────── Tarjeta: corte y límite ─────────────
-- Días del mes; en un mes más corto valen el último. Los dos NULL: se quitaron.

CREATE TABLE card_terms (
  account_id   TEXT PRIMARY KEY NOT NULL REFERENCES accounts (id),
  closing_day  INTEGER CHECK (closing_day IS NULL OR closing_day BETWEEN 1 AND 31),
  due_day      INTEGER CHECK (due_day IS NULL OR due_day BETWEEN 1 AND 31),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  CHECK ((closing_day IS NULL) = (due_day IS NULL))
) STRICT, WITHOUT ROWID;

-- ───────────── San ─────────────
-- Lo que se pone en un san no es un gasto ni la mano un ingreso: son transferencias con una cuenta que guarda ese dinero.
-- Su saldo dice la posición: a favor me deben, en contra debo. held_for la distingue de las cuentas de la persona: no
-- sale entre ellas ni suma en el total.

ALTER TABLE accounts ADD COLUMN held_for TEXT CHECK (held_for IS NULL OR held_for IN ('san'));

CREATE TABLE sans (
  id                TEXT PRIMARY KEY NOT NULL,
  workspace_id      TEXT NOT NULL REFERENCES workspaces (id),
  account_id        TEXT UNIQUE REFERENCES accounts (id),                  -- NULL: solo lo organizo, no tengo número
  name              TEXT NOT NULL CHECK (length(trim(name)) > 0),
  holder_option_id  TEXT REFERENCES field_options (id),                    -- quién lo lleva, si no soy yo
  organizer         INTEGER NOT NULL DEFAULT 0 CHECK (organizer IN (0, 1)),
  quota_minor       INTEGER NOT NULL CHECK (quota_minor BETWEEN 1 AND 9007199254740991),
  numbers           INTEGER NOT NULL CHECK (numbers BETWEEN 2 AND 100),
  mine              TEXT NOT NULL CHECK (json_valid(mine) AND json_type(mine) = 'array'),   -- mis números
  freq              TEXT NOT NULL CHECK (freq IN ('day', 'week', 'month')),
  every             INTEGER NOT NULL DEFAULT 1 CHECK (every BETWEEN 1 AND 366),
  days              TEXT CHECK (days IS NULL OR (json_valid(days) AND json_type(days) = 'array')),
  start_date        TEXT NOT NULL CHECK (start_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  prior_rounds      INTEGER NOT NULL DEFAULT 0 CHECK (prior_rounds BETWEEN 0 AND numbers),  -- ya habían pasado
  notes             TEXT NOT NULL DEFAULT '',
  closed_at         TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  CHECK (organizer = 1 OR account_id IS NOT NULL)
) STRICT;
CREATE INDEX sans_ws ON sans (workspace_id, closed_at);

-- Quién tiene cada número. Solo los que se saben.
CREATE TABLE san_members (
  san_id      TEXT NOT NULL REFERENCES sans (id),
  number      INTEGER NOT NULL CHECK (number BETWEEN 1 AND 100),
  name        TEXT NOT NULL,                                               -- vacío = quitado
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (san_id, number)
) STRICT, WITHOUT ROWID;

-- Quien lo organiza marca quién puso en cada ronda. No es dinero suyo: no toca ninguna cuenta.
CREATE TABLE san_payments (
  san_id      TEXT NOT NULL REFERENCES sans (id),
  round       INTEGER NOT NULL CHECK (round BETWEEN 1 AND 100),
  number      INTEGER NOT NULL CHECK (number BETWEEN 1 AND 100),
  paid_on     TEXT CHECK (paid_on IS NULL OR paid_on GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),  -- NULL = se desmarcó
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (san_id, round, number)
) STRICT, WITHOUT ROWID;

-- ───────────── Triggers ─────────────

CREATE TRIGGER subscriptions_expense_only BEFORE INSERT ON subscriptions
WHEN (SELECT kind FROM schedules WHERE id = NEW.schedule_id) IS NOT 'expense'
BEGIN SELECT RAISE(ABORT, 'schedule_invalid'); END;
CREATE TRIGGER subscriptions_key_immutable BEFORE UPDATE ON subscriptions
WHEN NEW.schedule_id IS NOT OLD.schedule_id OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER card_terms_key_immutable BEFORE UPDATE ON card_terms
WHEN NEW.account_id IS NOT OLD.account_id OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

-- Una cuenta no pasa a ser de un san ni deja de serlo: su historia cambiaría de sentido.
CREATE TRIGGER accounts_held_for_immutable BEFORE UPDATE ON accounts
WHEN NEW.held_for IS NOT OLD.held_for
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

CREATE TRIGGER sans_same_workspace_ins BEFORE INSERT ON sans
WHEN (NEW.account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM accounts WHERE id = NEW.account_id AND workspace_id = NEW.workspace_id AND held_for IS 'san'))
  OR (NEW.holder_option_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.holder_option_id))
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER sans_same_workspace_upd BEFORE UPDATE ON sans
WHEN NEW.holder_option_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.holder_option_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
-- La cuota, los números y las fechas son el trato. Cambiarlos reescribiría lo ya puesto: se cierra y se empieza otro.
CREATE TRIGGER sans_terms_immutable BEFORE UPDATE ON sans
WHEN NEW.id IS NOT OLD.id OR NEW.workspace_id IS NOT OLD.workspace_id OR NEW.account_id IS NOT OLD.account_id
  OR NEW.organizer IS NOT OLD.organizer OR NEW.quota_minor IS NOT OLD.quota_minor OR NEW.numbers IS NOT OLD.numbers
  OR NEW.mine IS NOT OLD.mine OR NEW.freq IS NOT OLD.freq OR NEW.every IS NOT OLD.every OR NEW.days IS NOT OLD.days
  OR NEW.start_date IS NOT OLD.start_date OR NEW.prior_rounds IS NOT OLD.prior_rounds OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER san_members_in_range BEFORE INSERT ON san_members
WHEN NEW.number > (SELECT numbers FROM sans WHERE id = NEW.san_id)
BEGIN SELECT RAISE(ABORT, 'san_invalid'); END;
CREATE TRIGGER san_payments_in_range BEFORE INSERT ON san_payments
WHEN max(NEW.round, NEW.number) > (SELECT numbers FROM sans WHERE id = NEW.san_id)
BEGIN SELECT RAISE(ABORT, 'san_invalid'); END;

-- Nada se borra fuera del modo mantenimiento.
CREATE TRIGGER no_delete_subscriptions BEFORE DELETE ON subscriptions
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_card_terms BEFORE DELETE ON card_terms
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_sans BEFORE DELETE ON sans
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_san_members BEFORE DELETE ON san_members
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_san_payments BEFORE DELETE ON san_payments
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
