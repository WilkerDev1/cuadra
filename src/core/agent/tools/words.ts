// Palabras de impuestos que usan dos herramientas.
import type { ObligationKey } from '../../fiscal/do/obligations';

export const FILING_NAMES: Record<ObligationKey, string> = {
  tss: 'TSS (seguridad social)',
  infotep: 'INFOTEP',
  ir3: 'IR-3 (retenciones de sueldos)',
  ir13: 'IR-13 (resumen anual de sueldos)',
  ir17: 'IR-17 (otras retenciones)',
  '606': '606 (compras)',
  '607': '607 (ventas)',
  '608': '608 (comprobantes anulados)',
  '609': '609 (pagos al exterior)',
  it1: 'IT-1 (ITBIS)',
  advance: 'anticipo del impuesto sobre la renta',
  ir1: 'IR-1 (renta anual de personas)',
  ir2: 'IR-2 (renta anual de empresas)',
  assets: 'impuesto a los activos',
  rst: 'RST (régimen simplificado)',
  rst_quota: 'cuota del RST',
};
