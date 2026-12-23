-- src/data/migrations/008_fiscal.sql
-- Lo que las reglas de la DGII preguntan y la 005 no guardaba (ARCHITECTURE.md 3.16). Va en JSON porque la lista cambia con
-- cada norma y nada de ello se busca ni se suma: la forma la comprueba el servicio.

-- Negocio de único dueño, si paga ITBIS, desde qué mes declara, saldo a favor con el que empieza… y a qué se contestó «no sé».
ALTER TABLE fiscal_profiles ADD COLUMN details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details));
-- Forma de pago, tipo de retención, para qué fue la compra, lo que se estimó al leer un QR…
ALTER TABLE vouchers ADD COLUMN details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details));
-- Lo que decía la declaración al presentarla: el saldo a favor del IT-1 pasa al mes siguiente.
ALTER TABLE filings ADD COLUMN figures TEXT CHECK (figures IS NULL OR json_valid(figures));

-- Los libros los buscan en todo el espacio y son pocos.
CREATE INDEX vouchers_to_cost ON vouchers (workspace_id) WHERE vat_to_cost_minor > 0;
CREATE INDEX vouchers_notes ON vouchers (workspace_id) WHERE substr(number, 2, 2) IN ('04', '34');

-- El mismo número en otro movimiento: se mira al guardar y al hacer el mes, y recorría el campo entero.
CREATE INDEX tfv_text ON transaction_field_values (field_id, value_text) WHERE value_text IS NOT NULL;

-- El 608 sale de los anulados en el mes.
CREATE INDEX vouchers_voided ON vouchers (workspace_id, voided_at) WHERE voided_at IS NOT NULL;

-- Los mismos de la 005, con las columnas nuevas.
DROP TRIGGER closed_fiscal_profile_update;
CREATE TRIGGER closed_fiscal_profile_update BEFORE UPDATE ON fiscal_profiles
WHEN (NEW.person IS NOT OLD.person OR NEW.regime IS NOT OLD.regime OR NEW.size IS NOT OLD.size
   OR NEW.fiscal_year_end IS NOT OLD.fiscal_year_end OR NEW.billing IS NOT OLD.billing OR NEW.details IS NOT OLD.details)
 AND EXISTS (SELECT 1 FROM period_closings c WHERE c.workspace_id = OLD.workspace_id AND c.reopened_at IS NULL AND c.through_date >= OLD.from_date)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
DROP TRIGGER closed_voucher_update;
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
   AND NEW.tip_minor IS OLD.tip_minor AND NEW.vat_to_cost_minor IS OLD.vat_to_cost_minor AND NEW.source IS OLD.source
   AND NEW.details IS OLD.details)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
DROP TRIGGER filings_immutable;
CREATE TRIGGER filings_immutable BEFORE UPDATE ON filings
WHEN OLD.voided_at IS NOT NULL OR NEW.id IS NOT OLD.id OR NEW.workspace_id IS NOT OLD.workspace_id OR NEW.obligation IS NOT OLD.obligation
  OR NEW.period IS NOT OLD.period OR NEW.status IS NOT OLD.status OR NEW.filed_at IS NOT OLD.filed_at OR NEW.reference IS NOT OLD.reference
  OR NEW.content_hash IS NOT OLD.content_hash OR NEW.created_at IS NOT OLD.created_at OR NEW.figures IS NOT OLD.figures
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;
