-- src/data/migrations/004_contabilidad.sql
-- Uso profesional (docs/PLAN-0.2.md §9): contactos, impuestos, facturas, conciliación bancaria, catálogo y
-- asientos, presupuesto, apartados, adjuntos y movimientos divididos.
--
-- Un solo libro. La contabilidad por partida doble NO se guarda: se deriva de los movimientos, las deudas y las
-- facturas. Aquí solo está lo que no se puede deducir (códigos de cuenta y asientos de ajuste).

-- ───────────── Contactos ─────────────
-- Un contacto ES una opción del campo con papel 'contact' (así filtros, informes y fusiones siguen valiendo).
-- Esta tabla le añade la ficha. Sin fila, el contacto existe igual y no tiene datos.

CREATE TABLE contacts (
  option_id           TEXT PRIMARY KEY NOT NULL REFERENCES field_options (id),
  workspace_id        TEXT NOT NULL REFERENCES workspaces (id),
  kind                TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('customer', 'supplier', 'both', 'other')),
  legal_name          TEXT NOT NULL DEFAULT '',
  tax_id_kind         TEXT CHECK (tax_id_kind IS NULL OR tax_id_kind IN ('rnc', 'cedula', 'passport', 'other')),
  tax_id              TEXT CHECK (tax_id IS NULL OR length(trim(tax_id)) > 0),        -- solo dígitos en rnc y cédula
  phone               TEXT NOT NULL DEFAULT '',
  email               TEXT NOT NULL DEFAULT '',
  address             TEXT NOT NULL DEFAULT '',
  notes               TEXT NOT NULL DEFAULT '',
  credit_days         INTEGER CHECK (credit_days IS NULL OR credit_days BETWEEN 0 AND 3650),
  credit_limit_minor  INTEGER CHECK (credit_limit_minor IS NULL OR credit_limit_minor BETWEEN 0 AND 9007199254740991),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  CHECK ((tax_id IS NULL) = (tax_id_kind IS NULL))
) STRICT, WITHOUT ROWID;
CREATE INDEX contacts_ws ON contacts (workspace_id, kind);
CREATE INDEX contacts_tax_id ON contacts (workspace_id, tax_id) WHERE tax_id IS NOT NULL;

ALTER TABLE debts ADD COLUMN contact_option_id TEXT REFERENCES field_options (id);
CREATE INDEX debts_contact ON debts (contact_option_id) WHERE contact_option_id IS NOT NULL;
-- De qué fue un cargo sin movimiento (fiado): con esto el libro sabe si es venta, compra u otra cosa.
ALTER TABLE debt_entries ADD COLUMN category_option_id TEXT REFERENCES field_options (id);
CREATE INDEX debt_entries_category ON debt_entries (category_option_id) WHERE category_option_id IS NOT NULL;

-- ───────────── Impuestos ─────────────

CREATE TABLE taxes (
  id              TEXT PRIMARY KEY NOT NULL,
  workspace_id    TEXT NOT NULL REFERENCES workspaces (id),
  key             TEXT,                                                    -- clave estable del juego fiscal: 'itbis_18'
  name            TEXT NOT NULL CHECK (length(trim(name)) > 0),
  -- vat: va dentro del total. withholding: se descuenta de lo que se cobra o se paga.
  kind            TEXT NOT NULL CHECK (kind IN ('vat', 'withholding')),
  rate_bp         INTEGER NOT NULL CHECK (rate_bp BETWEEN 0 AND 10000),    -- 18 % = 1800
  applies_to      TEXT NOT NULL DEFAULT 'both' CHECK (applies_to IN ('both', 'in', 'out')),
  sort_order      INTEGER NOT NULL DEFAULT 0,
  deactivated_at  TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
) STRICT;
CREATE INDEX taxes_ws ON taxes (workspace_id, sort_order);
CREATE UNIQUE INDEX taxes_ws_key ON taxes (workspace_id, key) WHERE key IS NOT NULL;

-- Impuestos de un movimiento. Forman parte de su contenido: se sellan con él y respetan el periodo cerrado.
CREATE TABLE transaction_taxes (
  transaction_id  TEXT NOT NULL REFERENCES transactions (id),
  tax_id          TEXT NOT NULL REFERENCES taxes (id),
  base_minor      INTEGER NOT NULL CHECK (base_minor BETWEEN 0 AND 9007199254740991),
  amount_minor    INTEGER NOT NULL CHECK (amount_minor BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (transaction_id, tax_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX transaction_taxes_tax ON transaction_taxes (tax_id);

-- ───────────── Facturas y cotizaciones ─────────────

CREATE TABLE invoices (
  id                 TEXT PRIMARY KEY NOT NULL,
  workspace_id       TEXT NOT NULL REFERENCES workspaces (id),
  kind               TEXT NOT NULL CHECK (kind IN ('quote', 'invoice', 'credit_note')),
  number             INTEGER CHECK (number IS NULL OR number >= 1),         -- se asigna al emitir; sin huecos
  status             TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'voided')),
  contact_option_id  TEXT REFERENCES field_options (id),
  issue_date         TEXT NOT NULL CHECK (issue_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  due_date           TEXT CHECK (due_date IS NULL OR due_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  fiscal_number      TEXT CHECK (fiscal_number IS NULL OR length(trim(fiscal_number)) > 0),  -- NCF o e-NCF
  category_option_id TEXT REFERENCES field_options (id),
  notes              TEXT NOT NULL DEFAULT '',
  subtotal_minor     INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_minor BETWEEN 0 AND 9007199254740991),
  discount_minor     INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor BETWEEN 0 AND 9007199254740991),
  tax_minor          INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor BETWEEN 0 AND 9007199254740991),
  total_minor        INTEGER NOT NULL DEFAULT 0 CHECK (total_minor BETWEEN 0 AND 9007199254740991),
  quote_id           TEXT REFERENCES invoices (id),                          -- cotización de la que salió
  debt_entry_id      TEXT REFERENCES debt_entries (id),                      -- cargo que dejó en «Me deben»
  issued_at          TEXT,
  voided_at          TEXT,
  void_reason        TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  CHECK (due_date IS NULL OR due_date >= issue_date),
  CHECK ((status = 'draft') = (issued_at IS NULL)),
  CHECK ((status = 'draft') = (number IS NULL)),
  CHECK ((status = 'voided') = (voided_at IS NOT NULL)),
  CHECK (total_minor = subtotal_minor - discount_minor + tax_minor)
) STRICT;
CREATE INDEX invoices_ws ON invoices (workspace_id, kind, status, issue_date);
CREATE INDEX invoices_contact ON invoices (contact_option_id) WHERE contact_option_id IS NOT NULL;
CREATE UNIQUE INDEX invoices_number ON invoices (workspace_id, kind, number) WHERE number IS NOT NULL;
CREATE UNIQUE INDEX invoices_debt_entry ON invoices (debt_entry_id) WHERE debt_entry_id IS NOT NULL;

CREATE TABLE invoice_lines (
  invoice_id        TEXT NOT NULL REFERENCES invoices (id),
  ord               INTEGER NOT NULL CHECK (ord >= 0),
  description       TEXT NOT NULL CHECK (length(trim(description)) > 0),
  quantity_milli    INTEGER NOT NULL DEFAULT 1000 CHECK (quantity_milli BETWEEN 1 AND 1000000000000),  -- 1.5 = 1500
  unit_price_minor  INTEGER NOT NULL CHECK (unit_price_minor BETWEEN 0 AND 9007199254740991),
  discount_minor    INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor BETWEEN 0 AND 9007199254740991),
  tax_id            TEXT REFERENCES taxes (id),
  tax_minor         INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor BETWEEN 0 AND 9007199254740991),
  total_minor       INTEGER NOT NULL CHECK (total_minor BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (invoice_id, ord),
  CHECK (tax_id IS NOT NULL OR tax_minor = 0)
) STRICT, WITHOUT ROWID;

-- Qué parte de cada abono paga cada factura.
CREATE TABLE invoice_payments (
  invoice_id     TEXT NOT NULL REFERENCES invoices (id),
  debt_entry_id  TEXT NOT NULL REFERENCES debt_entries (id),
  amount_minor   INTEGER NOT NULL CHECK (amount_minor BETWEEN 1 AND 9007199254740991),
  created_at     TEXT NOT NULL,
  PRIMARY KEY (invoice_id, debt_entry_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX invoice_payments_entry ON invoice_payments (debt_entry_id);

-- ───────────── Conciliación ─────────────

CREATE TABLE statements (
  id             TEXT PRIMARY KEY NOT NULL,
  workspace_id   TEXT NOT NULL REFERENCES workspaces (id),
  account_id     TEXT NOT NULL REFERENCES accounts (id),
  source         TEXT NOT NULL CHECK (source IN ('manual', 'file', 'text')),
  file_name      TEXT,
  from_date      TEXT CHECK (from_date IS NULL OR from_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  through_date   TEXT NOT NULL CHECK (through_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  opening_minor  INTEGER,                                                  -- saldo inicial según el banco, si lo dice
  closing_minor  INTEGER NOT NULL,                                         -- saldo final según el banco
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'discarded')),
  done_at        TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  CHECK (from_date IS NULL OR from_date <= through_date),
  CHECK ((status = 'done') = (done_at IS NOT NULL))
) STRICT;
CREATE INDEX statements_account ON statements (account_id, status, through_date);
-- Una conciliación abierta por cuenta: dos a la vez se pisarían los movimientos.
CREATE UNIQUE INDEX statements_one_open ON statements (account_id) WHERE status = 'open';

CREATE TABLE statement_lines (
  id            TEXT PRIMARY KEY NOT NULL,
  statement_id  TEXT NOT NULL REFERENCES statements (id),
  ord           INTEGER NOT NULL,
  date          TEXT NOT NULL CHECK (date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  description   TEXT NOT NULL DEFAULT '',
  reference     TEXT NOT NULL DEFAULT '',
  amount_minor  INTEGER NOT NULL CHECK (amount_minor <> 0 AND amount_minor BETWEEN -9007199254740991 AND 9007199254740991),  -- + entra, − sale
  ignored_at    TEXT,
  UNIQUE (statement_id, ord)
) STRICT;

-- Un movimiento se concilia una sola vez. Varias filas con la misma línea: el banco lo juntó en un solo cargo.
CREATE TABLE statement_items (
  transaction_id  TEXT PRIMARY KEY NOT NULL REFERENCES transactions (id),
  statement_id    TEXT NOT NULL REFERENCES statements (id),
  line_id         TEXT REFERENCES statement_lines (id),                    -- NULL: marcado a mano
  created_at      TEXT NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX statement_items_statement ON statement_items (statement_id);
CREATE INDEX statement_items_line ON statement_items (line_id) WHERE line_id IS NOT NULL;

-- ───────────── Libros: catálogo y asientos de ajuste ─────────────

CREATE TABLE ledger_accounts (
  id            TEXT PRIMARY KEY NOT NULL,
  workspace_id  TEXT NOT NULL REFERENCES workspaces (id),
  code          TEXT NOT NULL CHECK (code GLOB '[1-9]*' AND code NOT GLOB '*[^0-9.]*'),
  name          TEXT NOT NULL CHECK (length(trim(name)) > 0),
  class         TEXT NOT NULL CHECK (class IN ('asset', 'liability', 'equity', 'income', 'cost', 'expense')),
  system_key    TEXT,                                                      -- 'receivable', 'payable', 'vat_payable'…
  archived_at   TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (workspace_id, code)
) STRICT;
CREATE UNIQUE INDEX ledger_accounts_system ON ledger_accounts (workspace_id, system_key) WHERE system_key IS NOT NULL;

-- A qué cuenta del catálogo va cada cuenta de dinero, categoría (según sea entrada o salida) e impuesto.
CREATE TABLE ledger_links (
  workspace_id       TEXT NOT NULL REFERENCES workspaces (id),
  source             TEXT NOT NULL CHECK (source IN ('account', 'option_in', 'option_out', 'tax_in', 'tax_out')),
  source_id          TEXT NOT NULL,
  ledger_account_id  TEXT NOT NULL REFERENCES ledger_accounts (id),
  PRIMARY KEY (workspace_id, source, source_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX ledger_links_account ON ledger_links (ledger_account_id);

-- Lo que no mueve dinero: depreciación, provisiones, reclasificaciones.
CREATE TABLE journal_entries (
  id            TEXT PRIMARY KEY NOT NULL,
  workspace_id  TEXT NOT NULL REFERENCES workspaces (id),
  number        INTEGER NOT NULL CHECK (number >= 1),
  date          TEXT NOT NULL CHECK (date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  memo          TEXT NOT NULL CHECK (length(trim(memo)) > 0),
  total_minor   INTEGER NOT NULL CHECK (total_minor BETWEEN 1 AND 9007199254740991),  -- suma del debe = suma del haber
  voided_at     TEXT,
  void_reason   TEXT,
  created_at    TEXT NOT NULL,
  UNIQUE (workspace_id, number),
  CHECK (voided_at IS NOT NULL OR void_reason IS NULL)
) STRICT;
CREATE INDEX journal_entries_ws ON journal_entries (workspace_id, date);

CREATE TABLE journal_lines (
  entry_id           TEXT NOT NULL REFERENCES journal_entries (id),
  ord                INTEGER NOT NULL CHECK (ord >= 0),
  ledger_account_id  TEXT NOT NULL REFERENCES ledger_accounts (id),
  debit_minor        INTEGER NOT NULL DEFAULT 0 CHECK (debit_minor BETWEEN 0 AND 9007199254740991),
  credit_minor       INTEGER NOT NULL DEFAULT 0 CHECK (credit_minor BETWEEN 0 AND 9007199254740991),
  note               TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (entry_id, ord),
  CHECK ((debit_minor = 0) <> (credit_minor = 0))
) STRICT, WITHOUT ROWID;
CREATE INDEX journal_lines_account ON journal_lines (ledger_account_id);

-- ───────────── Presupuesto y apartados ─────────────

-- Monto mensual de una categoría desde un mes; manda la fila más reciente. 0 = sin presupuesto desde ahí.
CREATE TABLE budget_lines (
  id            TEXT PRIMARY KEY NOT NULL,
  workspace_id  TEXT NOT NULL REFERENCES workspaces (id),
  option_id     TEXT NOT NULL REFERENCES field_options (id),
  direction     TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  from_month    TEXT NOT NULL CHECK (from_month GLOB '[12][0-9][0-9][0-9]-[01][0-9]'),
  amount_minor  INTEGER NOT NULL CHECK (amount_minor BETWEEN 0 AND 9007199254740991),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (workspace_id, option_id, direction, from_month)
) STRICT;

-- Dinero apartado dentro de una cuenta para algo. No es un movimiento: sigue en la cuenta, pero no está disponible.
CREATE TABLE goals (
  id            TEXT PRIMARY KEY NOT NULL,
  workspace_id  TEXT NOT NULL REFERENCES workspaces (id),
  account_id    TEXT NOT NULL REFERENCES accounts (id),
  name          TEXT NOT NULL CHECK (length(trim(name)) > 0),
  color         TEXT,
  target_minor  INTEGER CHECK (target_minor IS NULL OR target_minor BETWEEN 1 AND 9007199254740991),
  target_date   TEXT CHECK (target_date IS NULL OR target_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  sort_order    INTEGER NOT NULL DEFAULT 0,
  closed_at     TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
) STRICT;
CREATE INDEX goals_ws ON goals (workspace_id, closed_at, sort_order);
CREATE INDEX goals_account ON goals (account_id);

CREATE TABLE goal_moves (
  id            TEXT PRIMARY KEY NOT NULL,
  goal_id       TEXT NOT NULL REFERENCES goals (id),
  amount_minor  INTEGER NOT NULL CHECK (amount_minor <> 0 AND amount_minor BETWEEN -9007199254740991 AND 9007199254740991),
  date          TEXT NOT NULL CHECK (date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  note          TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL
) STRICT;
CREATE INDEX goal_moves_goal ON goal_moves (goal_id, date);

-- ───────────── Adjuntos y movimientos divididos ─────────────

-- El contenido va aparte: listar adjuntos no lee las fotos, y la misma foto se guarda una vez.
CREATE TABLE attachment_blobs (
  sha256  TEXT PRIMARY KEY NOT NULL CHECK (length(sha256) = 64),
  bytes   BLOB NOT NULL CHECK (length(bytes) BETWEEN 1 AND 8388608)
) STRICT;
CREATE TABLE attachments (
  id              TEXT PRIMARY KEY NOT NULL,
  workspace_id    TEXT NOT NULL REFERENCES workspaces (id),
  transaction_id  TEXT NOT NULL REFERENCES transactions (id),
  sha256          TEXT NOT NULL REFERENCES attachment_blobs (sha256),
  name            TEXT NOT NULL CHECK (length(trim(name)) > 0),
  mime            TEXT NOT NULL CHECK (mime IN ('image/webp', 'image/jpeg', 'image/png', 'application/pdf')),
  size            INTEGER NOT NULL CHECK (size BETWEEN 1 AND 8388608),
  width           INTEGER,
  height          INTEGER,
  removed_at      TEXT,                                                    -- quitado: se oculta, no se borra
  created_at      TEXT NOT NULL
) STRICT;
CREATE INDEX attachments_tx ON attachments (transaction_id) WHERE removed_at IS NULL;
CREATE INDEX attachments_blob ON attachments (sha256);

-- Una compra con varias categorías son varios movimientos de la misma cuenta y fecha con el mismo grupo.
CREATE TABLE transaction_groups (
  transaction_id  TEXT PRIMARY KEY NOT NULL REFERENCES transactions (id),
  group_id        TEXT NOT NULL,
  created_at      TEXT NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX transaction_groups_group ON transaction_groups (group_id);

-- ───────────── Triggers ─────────────

-- Todo lo enlazado es del mismo espacio.
CREATE TRIGGER contacts_same_workspace_ins BEFORE INSERT ON contacts
WHEN NEW.workspace_id IS NOT (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.option_id)
  OR (SELECT f.role FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.option_id) IS NOT 'contact'
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER contacts_same_workspace_upd BEFORE UPDATE ON contacts
WHEN NEW.workspace_id IS NOT (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.option_id)
  OR (SELECT f.role FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.option_id) IS NOT 'contact'
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER debts_same_workspace_ins BEFORE INSERT ON debts
WHEN (NEW.contact_option_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.contact_option_id))
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER debts_same_workspace_upd BEFORE UPDATE ON debts
WHEN (NEW.contact_option_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.contact_option_id))
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER invoices_same_workspace_ins BEFORE INSERT ON invoices
WHEN (NEW.contact_option_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.contact_option_id))
  OR (NEW.category_option_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.category_option_id))
  OR (NEW.quote_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT workspace_id FROM invoices WHERE id = NEW.quote_id))
  OR (NEW.debt_entry_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT d.workspace_id FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE e.id = NEW.debt_entry_id))
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER invoices_same_workspace_upd BEFORE UPDATE ON invoices
WHEN (NEW.contact_option_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.contact_option_id))
  OR (NEW.category_option_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.category_option_id))
  OR (NEW.quote_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT workspace_id FROM invoices WHERE id = NEW.quote_id))
  OR (NEW.debt_entry_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT d.workspace_id FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE e.id = NEW.debt_entry_id))
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER statements_same_workspace_ins BEFORE INSERT ON statements
WHEN NEW.workspace_id IS NOT (SELECT workspace_id FROM accounts WHERE id = NEW.account_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER statements_same_workspace_upd BEFORE UPDATE ON statements
WHEN NEW.workspace_id IS NOT (SELECT workspace_id FROM accounts WHERE id = NEW.account_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER ledger_links_same_workspace_ins BEFORE INSERT ON ledger_links
WHEN NEW.workspace_id IS NOT (SELECT workspace_id FROM ledger_accounts WHERE id = NEW.ledger_account_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER ledger_links_same_workspace_upd BEFORE UPDATE ON ledger_links
WHEN NEW.workspace_id IS NOT (SELECT workspace_id FROM ledger_accounts WHERE id = NEW.ledger_account_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER budget_lines_same_workspace_ins BEFORE INSERT ON budget_lines
WHEN NEW.workspace_id IS NOT (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.option_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER budget_lines_same_workspace_upd BEFORE UPDATE ON budget_lines
WHEN NEW.workspace_id IS NOT (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.option_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER goals_same_workspace_ins BEFORE INSERT ON goals
WHEN NEW.workspace_id IS NOT (SELECT workspace_id FROM accounts WHERE id = NEW.account_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER goals_same_workspace_upd BEFORE UPDATE ON goals
WHEN NEW.workspace_id IS NOT (SELECT workspace_id FROM accounts WHERE id = NEW.account_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER attachments_same_workspace_ins BEFORE INSERT ON attachments
WHEN NEW.workspace_id IS NOT (SELECT workspace_id FROM transactions WHERE id = NEW.transaction_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER transaction_taxes_same_workspace_ins BEFORE INSERT ON transaction_taxes
WHEN (SELECT workspace_id FROM transactions WHERE id = NEW.transaction_id) IS NOT (SELECT workspace_id FROM taxes WHERE id = NEW.tax_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER journal_lines_same_workspace_ins BEFORE INSERT ON journal_lines
WHEN (SELECT workspace_id FROM journal_entries WHERE id = NEW.entry_id) IS NOT (SELECT workspace_id FROM ledger_accounts WHERE id = NEW.ledger_account_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER invoice_payments_same_workspace_ins BEFORE INSERT ON invoice_payments
WHEN (SELECT workspace_id FROM invoices WHERE id = NEW.invoice_id) IS NOT (SELECT d.workspace_id FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE e.id = NEW.debt_entry_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER statement_items_same_account_ins BEFORE INSERT ON statement_items
WHEN (SELECT account_id FROM statements WHERE id = NEW.statement_id) IS NOT (SELECT account_id FROM transactions WHERE id = NEW.transaction_id)
  OR (NEW.line_id IS NOT NULL AND NEW.statement_id IS NOT (SELECT statement_id FROM statement_lines WHERE id = NEW.line_id))
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;

-- Los impuestos son contenido del movimiento: se sellan con él y no cambian en un periodo cerrado.
-- La imagen que se compara con el sello anterior pasa a incluirlos.
DROP VIEW sys_movement_image;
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
    FROM transaction_field_values v WHERE v.transaction_id = t.id)),
  'x', json((SELECT json_group_array(json_array(x.tax_id, x.base_minor, x.amount_minor))
    FROM transaction_taxes x WHERE x.transaction_id = t.id))
) AS image FROM transactions t;
CREATE TRIGGER unsealed_tax_insert BEFORE INSERT ON transaction_taxes
WHEN NOT EXISTS (SELECT 1 FROM sys_unsealed WHERE transaction_id = NEW.transaction_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN INSERT INTO sys_unsealed (transaction_id, before) SELECT transaction_id, image FROM sys_movement_image WHERE transaction_id = NEW.transaction_id; END;
CREATE TRIGGER closed_tax_insert BEFORE INSERT ON transaction_taxes
WHEN EXISTS (SELECT 1 FROM transactions t JOIN period_closings c ON c.workspace_id = t.workspace_id AND c.reopened_at IS NULL AND c.through_date >= t.date WHERE t.id = NEW.transaction_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER unsealed_tax_update BEFORE UPDATE ON transaction_taxes
WHEN NOT EXISTS (SELECT 1 FROM sys_unsealed WHERE transaction_id = OLD.transaction_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN INSERT INTO sys_unsealed (transaction_id, before) SELECT transaction_id, image FROM sys_movement_image WHERE transaction_id = OLD.transaction_id; END;
CREATE TRIGGER closed_tax_update BEFORE UPDATE ON transaction_taxes
WHEN EXISTS (SELECT 1 FROM transactions t JOIN period_closings c ON c.workspace_id = t.workspace_id AND c.reopened_at IS NULL AND c.through_date >= t.date WHERE t.id = OLD.transaction_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER unsealed_tax_delete BEFORE DELETE ON transaction_taxes
WHEN NOT EXISTS (SELECT 1 FROM sys_unsealed WHERE transaction_id = OLD.transaction_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN INSERT INTO sys_unsealed (transaction_id, before) SELECT transaction_id, image FROM sys_movement_image WHERE transaction_id = OLD.transaction_id; END;
CREATE TRIGGER closed_tax_delete BEFORE DELETE ON transaction_taxes
WHEN EXISTS (SELECT 1 FROM transactions t JOIN period_closings c ON c.workspace_id = t.workspace_id AND c.reopened_at IS NULL AND c.through_date >= t.date WHERE t.id = OLD.transaction_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER transaction_taxes_key_immutable BEFORE UPDATE ON transaction_taxes
WHEN NEW.transaction_id IS NOT OLD.transaction_id OR NEW.tax_id IS NOT OLD.tax_id
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

-- Asientos y facturas emitidas tampoco entran ni cambian en un periodo cerrado.
CREATE TRIGGER closed_journal_entries_insert BEFORE INSERT ON journal_entries
WHEN EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = NEW.workspace_id AND c.reopened_at IS NULL AND c.through_date >= NEW.date)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_journal_entries_update BEFORE UPDATE ON journal_entries
WHEN EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = NEW.workspace_id AND c.reopened_at IS NULL AND c.through_date >= min(OLD.date, NEW.date))
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_invoices_insert BEFORE INSERT ON invoices
WHEN NEW.kind = 'invoice' AND NEW.status <> 'draft'
 AND EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = NEW.workspace_id AND c.reopened_at IS NULL AND c.through_date >= NEW.issue_date)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_invoices_update BEFORE UPDATE ON invoices
WHEN NEW.kind = 'invoice' AND NEW.status IS NOT OLD.status
 AND EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = NEW.workspace_id AND c.reopened_at IS NULL AND c.through_date >= NEW.issue_date)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;

-- Un documento emitido no se corrige: se anula y se hace otro.
CREATE TRIGGER invoices_issued_immutable BEFORE UPDATE ON invoices
WHEN OLD.status <> 'draft' AND (NEW.status = 'draft' OR OLD.status = 'voided'
  OR NEW.id IS NOT OLD.id
  OR NEW.workspace_id IS NOT OLD.workspace_id
  OR NEW.kind IS NOT OLD.kind
  OR NEW.number IS NOT OLD.number
  OR NEW.contact_option_id IS NOT OLD.contact_option_id
  OR NEW.issue_date IS NOT OLD.issue_date
  OR NEW.due_date IS NOT OLD.due_date
  OR NEW.fiscal_number IS NOT OLD.fiscal_number
  OR NEW.category_option_id IS NOT OLD.category_option_id
  OR NEW.notes IS NOT OLD.notes
  OR NEW.subtotal_minor IS NOT OLD.subtotal_minor
  OR NEW.discount_minor IS NOT OLD.discount_minor
  OR NEW.tax_minor IS NOT OLD.tax_minor
  OR NEW.total_minor IS NOT OLD.total_minor
  OR NEW.quote_id IS NOT OLD.quote_id
  OR NEW.issued_at IS NOT OLD.issued_at
  OR NEW.created_at IS NOT OLD.created_at
  OR (OLD.debt_entry_id IS NOT NULL AND NEW.debt_entry_id IS NOT OLD.debt_entry_id))
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER invoice_lines_draft_only_insert BEFORE INSERT ON invoice_lines
WHEN (SELECT status FROM invoices WHERE id = NEW.invoice_id) <> 'draft'
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'invoice_issued'); END;
CREATE TRIGGER invoice_lines_draft_only_update BEFORE UPDATE ON invoice_lines
WHEN (SELECT status FROM invoices WHERE id = OLD.invoice_id) <> 'draft'
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'invoice_issued'); END;
CREATE TRIGGER invoice_lines_draft_only_delete BEFORE DELETE ON invoice_lines
WHEN (SELECT status FROM invoices WHERE id = OLD.invoice_id) <> 'draft'
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'invoice_issued'); END;
CREATE TRIGGER journal_entries_immutable BEFORE UPDATE ON journal_entries
WHEN OLD.voided_at IS NOT NULL OR NEW.id IS NOT OLD.id OR NEW.workspace_id IS NOT OLD.workspace_id OR NEW.number IS NOT OLD.number OR NEW.date IS NOT OLD.date OR NEW.memo IS NOT OLD.memo OR NEW.total_minor IS NOT OLD.total_minor OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER journal_lines_no_update BEFORE UPDATE ON journal_lines
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

-- Una conciliación terminada queda fija hasta que se reabre.
CREATE TRIGGER statement_items_open_only_insert BEFORE INSERT ON statement_items
WHEN (SELECT status FROM statements WHERE id = NEW.statement_id) <> 'open'
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'statement_done'); END;
CREATE TRIGGER statement_lines_open_only_insert BEFORE INSERT ON statement_lines
WHEN (SELECT status FROM statements WHERE id = NEW.statement_id) <> 'open'
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'statement_done'); END;
CREATE TRIGGER statement_items_open_only_update BEFORE UPDATE ON statement_items
WHEN (SELECT status FROM statements WHERE id = OLD.statement_id) <> 'open'
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'statement_done'); END;
CREATE TRIGGER statement_lines_open_only_update BEFORE UPDATE ON statement_lines
WHEN (SELECT status FROM statements WHERE id = OLD.statement_id) <> 'open'
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'statement_done'); END;
CREATE TRIGGER statement_items_open_only_delete BEFORE DELETE ON statement_items
WHEN (SELECT status FROM statements WHERE id = OLD.statement_id) <> 'open'
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'statement_done'); END;
CREATE TRIGGER statement_lines_open_only_delete BEFORE DELETE ON statement_lines
WHEN (SELECT status FROM statements WHERE id = OLD.statement_id) <> 'open'
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'statement_done'); END;

-- El cargo de una deuda tampoco cambia de categoría. (Sustituye al de la 002, que no conocía esa columna.)
DROP TRIGGER debt_entries_immutable;
CREATE TRIGGER debt_entries_immutable BEFORE UPDATE ON debt_entries
WHEN NEW.id IS NOT OLD.id OR NEW.debt_id IS NOT OLD.debt_id OR NEW.kind IS NOT OLD.kind
  OR NEW.amount_minor IS NOT OLD.amount_minor OR NEW.date IS NOT OLD.date OR NEW.note IS NOT OLD.note
  OR NEW.transaction_id IS NOT OLD.transaction_id OR NEW.created_at IS NOT OLD.created_at
  OR NEW.category_option_id IS NOT OLD.category_option_id
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

-- Solo crecen.
CREATE TRIGGER goal_moves_no_update BEFORE UPDATE ON goal_moves
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER attachment_blobs_no_update BEFORE UPDATE ON attachment_blobs
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER transaction_groups_no_update BEFORE UPDATE ON transaction_groups
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER invoice_payments_no_update BEFORE UPDATE ON invoice_payments
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER attachments_immutable BEFORE UPDATE ON attachments
WHEN NEW.id IS NOT OLD.id OR NEW.workspace_id IS NOT OLD.workspace_id OR NEW.transaction_id IS NOT OLD.transaction_id OR NEW.sha256 IS NOT OLD.sha256 OR NEW.mime IS NOT OLD.mime OR NEW.size IS NOT OLD.size OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

-- Nada se borra fuera del modo mantenimiento. Las excepciones son lo que aún es borrador: líneas de una
-- factura sin emitir, marcas de una conciliación abierta y los impuestos de un movimiento al editarlo.
CREATE TRIGGER no_delete_contacts BEFORE DELETE ON contacts
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_taxes BEFORE DELETE ON taxes
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_invoices BEFORE DELETE ON invoices
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_invoice_payments BEFORE DELETE ON invoice_payments
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_statements BEFORE DELETE ON statements
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_ledger_accounts BEFORE DELETE ON ledger_accounts
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_journal_entries BEFORE DELETE ON journal_entries
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_journal_lines BEFORE DELETE ON journal_lines
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_budget_lines BEFORE DELETE ON budget_lines
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_goals BEFORE DELETE ON goals
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_goal_moves BEFORE DELETE ON goal_moves
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_attachments BEFORE DELETE ON attachments
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_attachment_blobs BEFORE DELETE ON attachment_blobs
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_transaction_groups BEFORE DELETE ON transaction_groups
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
