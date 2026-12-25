// Los perfiles de ejemplo sin sus libros: lo que enseña la bienvenida. Los planes (./index) pesan mucho más y
// services/demo.ts los pide solo al cargar un ejemplo, para que no viajen en la primera pantalla.
import type { DemoPlan, DemoProfileId } from './plan';

export interface DemoProfile {
  id: DemoProfileId;
  name: string;
  description: string;
  templateId: DemoPlan['templateId'];
}

export const DEMO_PROFILES: readonly DemoProfile[] = Object.freeze([
  {
    id: 'colmado',
    name: 'Colmado La Esquina',
    description: 'Un colmado de barrio: ventas diarias por lotes con total de control, compras a distribuidoras, nómina quincenal, depósitos al banco y tarjeta de crédito.',
    templateId: 'negocio',
  },
  {
    id: 'despacho',
    name: 'Estudio Creativo Brisa, SRL',
    description: 'El cliente de un contador independiente: facturas por cliente con NCF e ITBIS, pagos a proveedores, caja chica y un extracto del banco importado desde Excel.',
    templateId: 'despacho',
  },
  {
    id: 'personal',
    name: 'Mis finanzas',
    description: 'Finanzas personales: salario quincenal, gastos por categoría, ahorro por transferencias, tarjeta de crédito y un viaje anotado de una vez.',
    templateId: 'personal',
  },
  {
    id: 'iglesia',
    name: 'Iglesia Camino de Luz',
    description: 'Una iglesia mediana sin fines de lucro: conteo de diezmos y ofrendas en lote en cada culto, fondo de construcción, misiones, ayudas sociales, actividades del año y un estado del banco importado desde Excel.',
    templateId: 'organizacion',
  },
]);

export const isDemoProfileId = (x: unknown): x is DemoProfileId => DEMO_PROFILES.some((p) => p.id === x);
