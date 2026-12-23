-- src/data/migrations/005_tejido.sql
-- Tejido entre las partes y uso fiscal (docs/PLAN-0.2.md §9): enlaces contables con fecha, divisiones y
-- conciliación protegidas por la base, impuesto propuesto por categoría, perfil fiscal, comprobantes, lo
-- presentado, preguntas del contador y notas por cuenta.
--
-- Qué entra en el sello y qué no. El sello es del movimiento y no cambia: aquí no entra nada nuevo en él, así que
-- los sellos anteriores siguen valiendo. Lo que sí es una cifra que alguien firma se nota de otra forma:
--   · filings: la verificación compara cada fila con la copia que lleva su acción del historial, y content_hash
--     dice si las filas presentadas ya no son las mismas.
--   · vouchers, voucher_links, debt_entry_taxes, perfil, secuencias, enlaces y notas: entran en la huella del
--     libro y respetan el cierre donde cambiarían un mes cerrado.
--   · questions: es la conversación sobre el libro, no el libro. No entra en la huella: contestar una pregunta no
--     puede hacer que un informe impreso deje de coincidir.
-- Qué devoluciones del contador ya se aplicaron no lleva tabla: es su propia acción del historial (al final).

-- ───────────── Libros: el enlace vale desde una fecha ─────────────
-- Cambiar a qué cuenta va una categoría reescribiría los asientos de los meses cerrados. Ahora manda la fila más
-- reciente con from_date menor o igual que la fecha del asiento. '1000-01-01' = desde siempre.

CREATE TABLE ledger_links_v2 (
  workspace_id       TEXT NOT NULL REFERENCES workspaces (id),
  source             TEXT NOT NULL CHECK (source IN ('account', 'option_in', 'option_out', 'tax_in', 'tax_out')),
  source_id          TEXT NOT NULL,
  from_date          TEXT NOT NULL DEFAULT '1000-01-01' CHECK (from_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  ledger_account_id  TEXT NOT NULL REFERENCES ledger_accounts (id),
  PRIMARY KEY (workspace_id, source, source_id, from_date)
) STRICT, WITHOUT ROWID;
INSERT INTO ledger_links_v2 (workspace_id, source, source_id, ledger_account_id)
  SELECT workspace_id, source, source_id, ledger_account_id FROM ledger_links;
DROP TABLE ledger_links;
ALTER TABLE ledger_links_v2 RENAME TO ledger_links;
CREATE INDEX ledger_links_account ON ledger_links (ledger_account_id);

-- ───────────── Impuestos: vigencia, propuesta por categoría y ventas o compras a crédito ─────────────
-- Un cambio de ley no edita la fila: crea otra con su fecha y termina la anterior. NULL = sin límite.

ALTER TABLE taxes ADD COLUMN valid_from TEXT
  CHECK (valid_from IS NULL OR valid_from GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]');
ALTER TABLE taxes ADD COLUMN valid_to TEXT
  CHECK (valid_to IS NULL OR (valid_to GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]' AND (valid_from IS NULL OR valid_to >= valid_from)));

-- Impuestos que se proponen al anotar con una categoría. Es una propuesta: nunca se aplica sola.
CREATE TABLE option_taxes (
  option_id  TEXT NOT NULL REFERENCES field_options (id),
  direction  TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  tax_id     TEXT NOT NULL REFERENCES taxes (id),
  PRIMARY KEY (option_id, direction, tax_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX option_taxes_tax ON option_taxes (tax_id);

-- Tipo de gasto o de ingreso de una categoría para los envíos (606 y 607): se pregunta una vez. Los códigos los
-- pone la norma y cambian: el esquema solo exige un número pequeño, la lista vive en src/core/fiscal.
CREATE TABLE option_fiscal (
  option_id      TEXT PRIMARY KEY NOT NULL REFERENCES field_options (id),
  purchase_type  INTEGER CHECK (purchase_type IS NULL OR purchase_type BETWEEN 1 AND 99),
  income_type    INTEGER CHECK (income_type IS NULL OR income_type BETWEEN 1 AND 99),
  updated_at     TEXT NOT NULL
) STRICT, WITHOUT ROWID;

-- Impuesto de un cargo sin movimiento (compra o venta a crédito): vive donde nace la obligación. Si la línea tiene
-- movimiento, el impuesto es del movimiento y está en transaction_taxes.
CREATE TABLE debt_entry_taxes (
  debt_entry_id  TEXT NOT NULL REFERENCES debt_entries (id),
  tax_id         TEXT NOT NULL REFERENCES taxes (id),
  base_minor     INTEGER NOT NULL CHECK (base_minor BETWEEN 0 AND 9007199254740991),
  amount_minor   INTEGER NOT NULL CHECK (amount_minor BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (debt_entry_id, tax_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX debt_entry_taxes_tax ON debt_entry_taxes (tax_id);

-- ───────────── Perfil fiscal ─────────────
-- Sin fila, el espacio no es fiscal. Con fecha, como los enlaces: quien cambia de régimen en enero sigue teniendo
-- el de antes en los meses anteriores. Régimen, tamaño y facturación son claves abiertas (cambian con la ley).

CREATE TABLE fiscal_profiles (
  workspace_id     TEXT NOT NULL REFERENCES workspaces (id),
  from_date        TEXT NOT NULL DEFAULT '1000-01-01' CHECK (from_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  legal_name       TEXT NOT NULL DEFAULT '',
  tax_id_kind      TEXT CHECK (tax_id_kind IS NULL OR tax_id_kind IN ('rnc', 'cedula')),
  tax_id           TEXT CHECK (tax_id IS NULL OR length(trim(tax_id)) > 0),               -- solo dígitos
  person           TEXT NOT NULL CHECK (person IN ('natural', 'company')),
  regime           TEXT NOT NULL CHECK (regime GLOB '[a-z]*' AND regime NOT GLOB '*[^a-z_]*'),   -- 'ordinary', 'rst_income'…
  size             TEXT CHECK (size IS NULL OR (size GLOB '[a-z]*' AND size NOT GLOB '*[^a-z_]*')),  -- 'micro', 'small'…
  fiscal_year_end  TEXT NOT NULL DEFAULT '12-31' CHECK (fiscal_year_end GLOB '[01][0-9]-[0-3][0-9]'),
  billing          TEXT NOT NULL DEFAULT 'none' CHECK (billing GLOB '[a-z]*' AND billing NOT GLOB '*[^a-z_]*'),  -- 'paper', 'electronic'…
  has_employees    INTEGER NOT NULL DEFAULT 0 CHECK (has_employees IN (0, 1)),
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  PRIMARY KEY (workspace_id, from_date),
  CHECK ((tax_id IS NULL) = (tax_id_kind IS NULL))
) STRICT, WITHOUT ROWID;

-- ───────────── Comprobantes ─────────────
-- Qué documento respalda qué. Guarda solo lo que no se puede deducir: el ITBIS y las retenciones están en lo que
-- enlaza. number NULL = la persona dijo que no tiene comprobante: no va al 606 y se suma aparte.
-- report_month es el mes en que se informa; nace de doc_date y puede ser uno posterior.

CREATE TABLE vouchers (
  id                 TEXT PRIMARY KEY NOT NULL,
  workspace_id       TEXT NOT NULL REFERENCES workspaces (id),
  side               TEXT NOT NULL CHECK (side IN ('received', 'issued')),
  number             TEXT CHECK (number IS NULL OR (length(number) BETWEEN 1 AND 50 AND number = upper(number) AND instr(number, ' ') = 0)),
  doc_date           TEXT NOT NULL CHECK (doc_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  report_month       TEXT NOT NULL CHECK (report_month GLOB '[12][0-9][0-9][0-9]-[01][0-9]' AND substr(report_month, 6) BETWEEN '01' AND '12'),
  contact_option_id  TEXT REFERENCES field_options (id),
  modifies           TEXT CHECK (modifies IS NULL OR length(trim(modifies)) > 0),          -- número que corrige una nota
  purchase_type      INTEGER CHECK (purchase_type IS NULL OR purchase_type BETWEEN 1 AND 99),
  income_type        INTEGER CHECK (income_type IS NULL OR income_type BETWEEN 1 AND 99),
  goods_minor        INTEGER NOT NULL DEFAULT 0 CHECK (goods_minor BETWEEN 0 AND 9007199254740991),       -- sin impuestos
  services_minor     INTEGER NOT NULL DEFAULT 0 CHECK (services_minor BETWEEN 0 AND 9007199254740991),
  selective_minor    INTEGER NOT NULL DEFAULT 0 CHECK (selective_minor BETWEEN 0 AND 9007199254740991),
  other_taxes_minor  INTEGER NOT NULL DEFAULT 0 CHECK (other_taxes_minor BETWEEN 0 AND 9007199254740991),
  tip_minor          INTEGER NOT NULL DEFAULT 0 CHECK (tip_minor BETWEEN 0 AND 9007199254740991),
  vat_to_cost_minor  INTEGER NOT NULL DEFAULT 0 CHECK (vat_to_cost_minor BETWEEN 0 AND 9007199254740991),
  source             TEXT NOT NULL DEFAULT 'typed' CHECK (source GLOB '[a-z]*' AND source NOT GLOB '*[^a-z_]*'),  -- 'qr', 'xml', 'invoice'
  voided_at          TEXT,
  void_code          INTEGER CHECK (void_code IS NULL OR void_code BETWEEN 1 AND 99),       -- motivo del 608, en los emitidos
  void_reason        TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  CHECK (voided_at IS NOT NULL OR (void_code IS NULL AND void_reason IS NULL)),
  CHECK (number IS NOT NULL OR side = 'received')
) STRICT;
CREATE INDEX vouchers_month ON vouchers (workspace_id, side, report_month);
CREATE INDEX vouchers_number ON vouchers (workspace_id, number) WHERE number IS NOT NULL;
CREATE INDEX vouchers_contact ON vouchers (contact_option_id) WHERE contact_option_id IS NOT NULL;
-- Un número propio se usa una vez. En los recibidos puede repetirse (de dos suplidores, o anotado dos veces): se avisa.
CREATE UNIQUE INDEX vouchers_issued_once ON vouchers (workspace_id, number) WHERE side = 'issued' AND voided_at IS NULL;

-- Un comprobante puede respaldar varias cosas (mitad efectivo y mitad tarjeta) y un pago, varios comprobantes.
CREATE TABLE voucher_links (
  id              TEXT PRIMARY KEY NOT NULL,
  voucher_id      TEXT NOT NULL REFERENCES vouchers (id),
  transaction_id  TEXT REFERENCES transactions (id),
  debt_entry_id   TEXT REFERENCES debt_entries (id),
  invoice_id      TEXT REFERENCES invoices (id),
  created_at      TEXT NOT NULL,
  CHECK ((transaction_id IS NOT NULL) + (debt_entry_id IS NOT NULL) + (invoice_id IS NOT NULL) = 1)
) STRICT;
CREATE INDEX voucher_links_voucher ON voucher_links (voucher_id);
CREATE UNIQUE INDEX voucher_links_tx ON voucher_links (transaction_id, voucher_id) WHERE transaction_id IS NOT NULL;
CREATE UNIQUE INDEX voucher_links_entry ON voucher_links (debt_entry_id, voucher_id) WHERE debt_entry_id IS NOT NULL;
CREATE UNIQUE INDEX voucher_links_invoice ON voucher_links (invoice_id, voucher_id) WHERE invoice_id IS NOT NULL;

-- Nota de crédito: a qué factura corrige.
ALTER TABLE invoices ADD COLUMN related_invoice_id TEXT REFERENCES invoices (id)
  CHECK (related_invoice_id IS NULL OR kind = 'credit_note');
CREATE INDEX invoices_related ON invoices (related_invoice_id) WHERE related_invoice_id IS NOT NULL;

-- Numeración propia autorizada (serie B).
CREATE TABLE fiscal_sequences (
  workspace_id  TEXT NOT NULL REFERENCES workspaces (id),
  prefix        TEXT NOT NULL CHECK (prefix GLOB '[A-Z]*' AND prefix NOT GLOB '*[^A-Z0-9]*'),   -- 'B01'
  from_number   INTEGER NOT NULL CHECK (from_number >= 1),
  to_number     INTEGER NOT NULL CHECK (to_number <= 9999999999),
  next_number   INTEGER NOT NULL,
  expires_on    TEXT CHECK (expires_on IS NULL OR expires_on GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  closed_at     TEXT,                                                      -- se dejó de usar antes de agotarse
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (workspace_id, prefix, from_number),
  CHECK (to_number >= from_number),
  CHECK (next_number BETWEEN from_number AND to_number + 1)
) STRICT, WITHOUT ROWID;

-- ───────────── Presentado ─────────────
-- Qué se presentó, cuándo y con qué contenido. Varias filas del mismo periodo: la segunda es una rectificativa.
-- No respeta el cierre a propósito: diciembre se cierra y se presenta en enero.

CREATE TABLE filings (
  id            TEXT PRIMARY KEY NOT NULL,
  workspace_id  TEXT NOT NULL REFERENCES workspaces (id),
  obligation    TEXT NOT NULL CHECK (length(obligation) > 0 AND obligation NOT GLOB '*[^a-z0-9_]*'),   -- '606', 'it1', 'ir17'…
  period        TEXT NOT NULL CHECK (period GLOB '[12][0-9][0-9][0-9]' OR period GLOB '[12][0-9][0-9][0-9]-[01][0-9]'),
  status        TEXT NOT NULL CHECK (status GLOB '[a-z]*' AND status NOT GLOB '*[^a-z_]*'),    -- 'filed', 'filed_zero', 'not_applicable'
  filed_at      TEXT NOT NULL CHECK (filed_at GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  reference     TEXT NOT NULL DEFAULT '',                                  -- código que da la Oficina Virtual
  content_hash  TEXT CHECK (content_hash IS NULL OR length(content_hash) > 0),   -- de las filas exportadas
  voided_at     TEXT,                                                      -- se marcó por error
  void_reason   TEXT,
  created_at    TEXT NOT NULL,
  CHECK (voided_at IS NOT NULL OR void_reason IS NULL)
) STRICT;
CREATE INDEX filings_period ON filings (workspace_id, period, obligation);

-- ───────────── Preguntas y notas del contador ─────────────

CREATE TABLE questions (
  id            TEXT PRIMARY KEY NOT NULL,
  workspace_id  TEXT NOT NULL REFERENCES workspaces (id),
  text          TEXT NOT NULL CHECK (length(trim(text)) > 0),
  asked_at      TEXT NOT NULL,
  answer        TEXT,
  answered_at   TEXT,
  closed_at     TEXT,
  CHECK ((answer IS NULL) = (answered_at IS NULL))
) STRICT;
CREATE INDEX questions_ws ON questions (workspace_id, closed_at, asked_at);

CREATE TABLE question_items (
  question_id     TEXT NOT NULL REFERENCES questions (id),
  transaction_id  TEXT NOT NULL REFERENCES transactions (id),
  PRIMARY KEY (question_id, transaction_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX question_items_tx ON question_items (transaction_id);

-- Nota a un saldo: «esto es el depósito del local». Se escribe después de cerrar, así que el cierre no la impide.
CREATE TABLE ledger_notes (
  ledger_account_id  TEXT NOT NULL REFERENCES ledger_accounts (id),
  period             TEXT NOT NULL CHECK (period GLOB '[12][0-9][0-9][0-9]-[01][0-9]'),
  text               TEXT NOT NULL,                                        -- vacía = quitada
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  PRIMARY KEY (ledger_account_id, period)
) STRICT, WITHOUT ROWID;

-- ───────────── Triggers: todo lo enlazado es del mismo espacio ─────────────

CREATE TRIGGER ledger_links_same_workspace_ins BEFORE INSERT ON ledger_links
WHEN NEW.workspace_id IS NOT (SELECT workspace_id FROM ledger_accounts WHERE id = NEW.ledger_account_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER ledger_links_same_workspace_upd BEFORE UPDATE ON ledger_links
WHEN NEW.workspace_id IS NOT (SELECT workspace_id FROM ledger_accounts WHERE id = NEW.ledger_account_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER option_taxes_same_workspace BEFORE INSERT ON option_taxes
WHEN (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.option_id) IS NOT (SELECT workspace_id FROM taxes WHERE id = NEW.tax_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER debt_entry_taxes_same_workspace BEFORE INSERT ON debt_entry_taxes
WHEN (SELECT d.workspace_id FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE e.id = NEW.debt_entry_id) IS NOT (SELECT workspace_id FROM taxes WHERE id = NEW.tax_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER vouchers_same_workspace_ins BEFORE INSERT ON vouchers
WHEN NEW.contact_option_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.contact_option_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER vouchers_same_workspace_upd BEFORE UPDATE ON vouchers
WHEN NEW.contact_option_id IS NOT NULL AND NEW.workspace_id IS NOT (SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = NEW.contact_option_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER voucher_links_same_workspace BEFORE INSERT ON voucher_links
WHEN (SELECT workspace_id FROM vouchers WHERE id = NEW.voucher_id) IS NOT CASE
    WHEN NEW.transaction_id IS NOT NULL THEN (SELECT workspace_id FROM transactions WHERE id = NEW.transaction_id)
    WHEN NEW.debt_entry_id IS NOT NULL THEN (SELECT d.workspace_id FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE e.id = NEW.debt_entry_id)
    ELSE (SELECT workspace_id FROM invoices WHERE id = NEW.invoice_id) END
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER question_items_same_workspace BEFORE INSERT ON question_items
WHEN (SELECT workspace_id FROM questions WHERE id = NEW.question_id) IS NOT (SELECT workspace_id FROM transactions WHERE id = NEW.transaction_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
-- La nota de crédito corrige una factura del mismo espacio, no una cotización ni otra nota.
CREATE TRIGGER invoices_related_same_workspace_ins BEFORE INSERT ON invoices
WHEN NEW.related_invoice_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.id = NEW.related_invoice_id AND i.workspace_id = NEW.workspace_id AND i.kind = 'invoice')
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')   -- al restaurar entran en cualquier orden
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;
CREATE TRIGGER invoices_related_same_workspace_upd BEFORE UPDATE ON invoices
WHEN NEW.related_invoice_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.id = NEW.related_invoice_id AND i.workspace_id = NEW.workspace_id AND i.kind = 'invoice')
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;

-- ───────────── Triggers: divisiones, conciliación, fijos y deudas ─────────────

-- Las partes de una compra dividida son de la misma cuenta, fecha y sentido. Una parte anulada pudo quedarse con
-- la fecha de antes: no cuenta.
CREATE TRIGGER transaction_groups_same_purchase BEFORE INSERT ON transaction_groups
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
 AND EXISTS (
  SELECT 1 FROM transaction_groups g JOIN transactions a ON a.id = g.transaction_id JOIN transactions n ON n.id = NEW.transaction_id
  WHERE g.group_id = NEW.group_id AND (a.account_id <> n.account_id
    OR (a.status = 'active' AND n.status = 'active' AND (a.date <> n.date OR a.direction <> n.direction))))
BEGIN SELECT RAISE(ABORT, 'split_mismatch'); END;

-- Lo conciliado y terminado cuadra con el banco: el movimiento no cambia de monto, fecha, sentido ni estado hasta
-- reabrir la conciliación. Los servicios lo comprueban antes; esto es la red.
CREATE TRIGGER reconciled_movement BEFORE UPDATE ON transactions
WHEN (NEW.amount_minor <> OLD.amount_minor OR NEW.date <> OLD.date OR NEW.status <> OLD.status
   OR NEW.kind <> OLD.kind OR NEW.direction <> OLD.direction)
 AND EXISTS (SELECT 1 FROM statement_items i JOIN statements s ON s.id = i.statement_id WHERE i.transaction_id = OLD.id AND s.status = 'done')
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'movement_reconciled'); END;

-- Una fecha de un fijo ya registrada no vuelve a quedar pendiente. Solo cambia de movimiento si el suyo se anuló:
-- así, volver a anotarlo o pasarlo a otra cuenta no la deja apuntando a algo que ya no cuenta.
DROP TRIGGER occurrences_posted_final;
CREATE TRIGGER occurrences_posted_final BEFORE UPDATE ON schedule_occurrences
WHEN NEW.schedule_id IS NOT OLD.schedule_id OR NEW.due_date IS NOT OLD.due_date
  OR (OLD.status = 'posted' AND (NEW.status <> 'posted' OR (NEW.transaction_id IS NOT OLD.transaction_id
    AND (SELECT status FROM transactions WHERE id = OLD.transaction_id) IS NOT 'voided')))
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER occurrences_same_workspace_upd BEFORE UPDATE ON schedule_occurrences
WHEN NEW.transaction_id IS NOT NULL AND NEW.transaction_id IS NOT OLD.transaction_id
 AND (SELECT workspace_id FROM schedules WHERE id = NEW.schedule_id) IS NOT (SELECT workspace_id FROM transactions WHERE id = NEW.transaction_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;

-- La fecha de un abono es la de su movimiento, si lo tiene: la de la línea se queda vieja al corregirlo.
DROP TRIGGER closed_debt_entry_update;
CREATE TRIGGER closed_debt_entry_update BEFORE UPDATE ON debt_entries
WHEN EXISTS (SELECT 1 FROM debts d JOIN period_closings c ON c.workspace_id = d.workspace_id AND c.reopened_at IS NULL
      AND c.through_date >= COALESCE((SELECT t.date FROM transactions t WHERE t.id = OLD.transaction_id), OLD.date) WHERE d.id = OLD.debt_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;

-- ───────────── Triggers: impuestos ─────────────

-- Un impuesto usado no cambia de tasa ni de clase: se termina y se crea otro. Así lo ya anotado sigue explicándose.
CREATE TRIGGER taxes_used_immutable BEFORE UPDATE ON taxes
WHEN (NEW.id <> OLD.id OR NEW.workspace_id <> OLD.workspace_id OR NEW.rate_bp <> OLD.rate_bp OR NEW.kind <> OLD.kind)
 AND (EXISTS (SELECT 1 FROM transaction_taxes WHERE tax_id = OLD.id)
   OR EXISTS (SELECT 1 FROM debt_entry_taxes WHERE tax_id = OLD.id)
   OR EXISTS (SELECT 1 FROM invoice_lines WHERE tax_id = OLD.id))
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER option_taxes_no_update BEFORE UPDATE ON option_taxes
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER debt_entry_taxes_no_movement BEFORE INSERT ON debt_entry_taxes
WHEN (SELECT transaction_id FROM debt_entries WHERE id = NEW.debt_entry_id) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'tax_not_applicable'); END;
CREATE TRIGGER debt_entry_taxes_key_immutable BEFORE UPDATE ON debt_entry_taxes
WHEN NEW.debt_entry_id IS NOT OLD.debt_entry_id OR NEW.tax_id IS NOT OLD.tax_id
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER closed_debt_tax_insert BEFORE INSERT ON debt_entry_taxes
WHEN EXISTS (SELECT 1 FROM debt_entries e JOIN debts d ON d.id = e.debt_id JOIN period_closings c ON c.workspace_id = d.workspace_id AND c.reopened_at IS NULL AND c.through_date >= e.date WHERE e.id = NEW.debt_entry_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_debt_tax_update BEFORE UPDATE ON debt_entry_taxes
WHEN EXISTS (SELECT 1 FROM debt_entries e JOIN debts d ON d.id = e.debt_id JOIN period_closings c ON c.workspace_id = d.workspace_id AND c.reopened_at IS NULL AND c.through_date >= e.date WHERE e.id = OLD.debt_entry_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_debt_tax_delete BEFORE DELETE ON debt_entry_taxes
WHEN EXISTS (SELECT 1 FROM debt_entries e JOIN debts d ON d.id = e.debt_id JOIN period_closings c ON c.workspace_id = d.workspace_id AND c.reopened_at IS NULL AND c.through_date >= e.date WHERE e.id = OLD.debt_entry_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;

-- ───────────── Triggers: lo que vale desde una fecha no reescribe lo cerrado ─────────────
-- El primer enlace (o el primer perfil) sí entra con el libro ya cerrado: antes no había nada que cambiar.

CREATE TRIGGER closed_ledger_link_insert BEFORE INSERT ON ledger_links
WHEN EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = NEW.workspace_id AND c.reopened_at IS NULL AND c.through_date >= NEW.from_date)
 AND EXISTS (SELECT 1 FROM ledger_links l WHERE l.workspace_id = NEW.workspace_id AND l.source = NEW.source AND l.source_id = NEW.source_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_ledger_link_update BEFORE UPDATE ON ledger_links
WHEN EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = OLD.workspace_id AND c.reopened_at IS NULL AND c.through_date >= min(OLD.from_date, NEW.from_date))
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_ledger_link_delete BEFORE DELETE ON ledger_links
WHEN EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = OLD.workspace_id AND c.reopened_at IS NULL AND c.through_date >= OLD.from_date)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_fiscal_profile_insert BEFORE INSERT ON fiscal_profiles
WHEN EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = NEW.workspace_id AND c.reopened_at IS NULL AND c.through_date >= NEW.from_date)
 AND EXISTS (SELECT 1 FROM fiscal_profiles p WHERE p.workspace_id = NEW.workspace_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
-- El nombre y el documento se corrigen siempre; lo que cambia las cuentas de un mes, no.
CREATE TRIGGER closed_fiscal_profile_update BEFORE UPDATE ON fiscal_profiles
WHEN (NEW.person IS NOT OLD.person OR NEW.regime IS NOT OLD.regime OR NEW.size IS NOT OLD.size
   OR NEW.fiscal_year_end IS NOT OLD.fiscal_year_end OR NEW.billing IS NOT OLD.billing)
 AND EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = OLD.workspace_id AND c.reopened_at IS NULL AND c.through_date >= OLD.from_date)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER fiscal_profiles_key_immutable BEFORE UPDATE ON fiscal_profiles
WHEN NEW.workspace_id IS NOT OLD.workspace_id OR NEW.from_date IS NOT OLD.from_date OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

-- ───────────── Triggers: comprobantes y cierre ─────────────
-- Un comprobante pertenece al mes en que se informa: por su fecha si es la de ese mes y, si se informa en uno
-- posterior, hasta que ese mes se cierre entero. Así, una factura de diciembre que llega en enero entra en enero.

CREATE TRIGGER closed_voucher_insert BEFORE INSERT ON vouchers
WHEN EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = NEW.workspace_id AND c.reopened_at IS NULL AND c.through_date >=
      CASE WHEN substr(NEW.doc_date, 1, 7) = NEW.report_month THEN NEW.doc_date ELSE date(NEW.report_month || '-01', '+1 month', '-1 day') END)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
-- En lo cerrado, lo único que se le puede hacer es anularlo diciendo por qué.
CREATE TRIGGER closed_voucher_update BEFORE UPDATE ON vouchers
WHEN EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = OLD.workspace_id AND c.reopened_at IS NULL AND (
        c.through_date >= CASE WHEN substr(OLD.doc_date, 1, 7) = OLD.report_month THEN OLD.doc_date ELSE date(OLD.report_month || '-01', '+1 month', '-1 day') END
     OR c.through_date >= CASE WHEN substr(NEW.doc_date, 1, 7) = NEW.report_month THEN NEW.doc_date ELSE date(NEW.report_month || '-01', '+1 month', '-1 day') END))
 AND NOT (OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL AND (NEW.void_code IS NOT NULL OR length(trim(COALESCE(NEW.void_reason, ''))) > 0)
   AND NEW.number IS OLD.number AND NEW.doc_date IS OLD.doc_date AND NEW.report_month IS OLD.report_month
   AND NEW.contact_option_id IS OLD.contact_option_id AND NEW.modifies IS OLD.modifies
   AND NEW.purchase_type IS OLD.purchase_type AND NEW.income_type IS OLD.income_type
   AND NEW.goods_minor IS OLD.goods_minor AND NEW.services_minor IS OLD.services_minor
   AND NEW.selective_minor IS OLD.selective_minor AND NEW.other_taxes_minor IS OLD.other_taxes_minor
   AND NEW.tip_minor IS OLD.tip_minor AND NEW.vat_to_cost_minor IS OLD.vat_to_cost_minor AND NEW.source IS OLD.source)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER vouchers_immutable BEFORE UPDATE ON vouchers
WHEN NEW.id IS NOT OLD.id OR NEW.workspace_id IS NOT OLD.workspace_id OR NEW.side IS NOT OLD.side OR NEW.created_at IS NOT OLD.created_at
  -- El de una factura es copia de ella, y una factura emitida no cambia.
  OR (OLD.source = 'invoice' AND (NEW.source IS NOT OLD.source OR NEW.number IS NOT OLD.number OR NEW.doc_date IS NOT OLD.doc_date))
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER closed_voucher_link_insert BEFORE INSERT ON voucher_links
WHEN EXISTS (SELECT 1 FROM vouchers v JOIN period_closings c ON c.workspace_id = v.workspace_id AND c.reopened_at IS NULL AND c.through_date >=
      CASE WHEN substr(v.doc_date, 1, 7) = v.report_month THEN v.doc_date ELSE date(v.report_month || '-01', '+1 month', '-1 day') END WHERE v.id = NEW.voucher_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER closed_voucher_link_delete BEFORE DELETE ON voucher_links
WHEN EXISTS (SELECT 1 FROM vouchers v JOIN period_closings c ON c.workspace_id = v.workspace_id AND c.reopened_at IS NULL AND c.through_date >=
      CASE WHEN substr(v.doc_date, 1, 7) = v.report_month THEN v.doc_date ELSE date(v.report_month || '-01', '+1 month', '-1 day') END WHERE v.id = OLD.voucher_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER voucher_links_no_update BEFORE UPDATE ON voucher_links
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

-- ───────────── Triggers: facturas con nota de crédito ─────────────
-- Sustituyen a los de la 004, que solo conocían la factura.

DROP TRIGGER closed_invoices_insert;
CREATE TRIGGER closed_invoices_insert BEFORE INSERT ON invoices
WHEN NEW.kind <> 'quote' AND NEW.status <> 'draft'
 AND EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = NEW.workspace_id AND c.reopened_at IS NULL AND c.through_date >= NEW.issue_date)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
DROP TRIGGER closed_invoices_update;
CREATE TRIGGER closed_invoices_update BEFORE UPDATE ON invoices
WHEN NEW.kind <> 'quote' AND NEW.status IS NOT OLD.status
 AND EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = NEW.workspace_id AND c.reopened_at IS NULL AND c.through_date >= NEW.issue_date)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER invoices_related_immutable BEFORE UPDATE ON invoices
WHEN OLD.status <> 'draft' AND NEW.related_invoice_id IS NOT OLD.related_invoice_id
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

-- ───────────── Triggers: lo que solo crece ─────────────

-- Un número propio no se vuelve a usar: el siguiente nunca baja.
CREATE TRIGGER fiscal_sequences_monotonic BEFORE UPDATE ON fiscal_sequences
WHEN NEW.next_number < OLD.next_number OR NEW.workspace_id IS NOT OLD.workspace_id OR NEW.prefix IS NOT OLD.prefix
  OR NEW.from_number IS NOT OLD.from_number OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
-- De lo presentado solo cambia si se marcó por error.
CREATE TRIGGER filings_immutable BEFORE UPDATE ON filings
WHEN OLD.voided_at IS NOT NULL OR NEW.id IS NOT OLD.id OR NEW.workspace_id IS NOT OLD.workspace_id OR NEW.obligation IS NOT OLD.obligation
  OR NEW.period IS NOT OLD.period OR NEW.status IS NOT OLD.status OR NEW.filed_at IS NOT OLD.filed_at OR NEW.reference IS NOT OLD.reference
  OR NEW.content_hash IS NOT OLD.content_hash OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER questions_immutable BEFORE UPDATE ON questions
WHEN NEW.id IS NOT OLD.id OR NEW.workspace_id IS NOT OLD.workspace_id OR NEW.text IS NOT OLD.text OR NEW.asked_at IS NOT OLD.asked_at
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER question_items_no_update BEFORE UPDATE ON question_items
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
CREATE TRIGGER ledger_notes_key_immutable BEFORE UPDATE ON ledger_notes
WHEN NEW.ledger_account_id IS NOT OLD.ledger_account_id OR NEW.period IS NOT OLD.period OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

-- Nada se borra fuera del modo mantenimiento. Las excepciones son conjuntos cuyo rastro queda en el historial:
-- enlaces contables y de comprobante, e impuestos propuestos o de un cargo.
CREATE TRIGGER no_delete_option_fiscal BEFORE DELETE ON option_fiscal
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_fiscal_profiles BEFORE DELETE ON fiscal_profiles
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_vouchers BEFORE DELETE ON vouchers
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_fiscal_sequences BEFORE DELETE ON fiscal_sequences
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_filings BEFORE DELETE ON filings
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_questions BEFORE DELETE ON questions
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_question_items BEFORE DELETE ON question_items
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_ledger_notes BEFORE DELETE ON ledger_notes
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;

-- ───────────── Devolución del contador ─────────────
-- Aplicar una devolución es una acción del historial ('review_apply', entity_id = id del archivo), que ya va en la
-- cadena. Con esto la base no deja aplicar la misma dos veces, ni con dos ventanas abiertas.
CREATE UNIQUE INDEX audit_review_once ON audit_log (workspace_id, entity_id) WHERE action = 'review_apply';
