// Tipos de entrada del núcleo fiscal dominicano. Pequeños y propios: los servicios los llenan desde la base, y aquí
// no se sabe de dónde salen. Sin reloj: toda fecha se recibe.
import type { IsoDate, Minor } from '../../types';
import type { TaxIdValue } from '../tax-id';

/**
 * Un dato que la ley cambia: vale de `from` a `to`, los dos días incluidos. `confirmed: false` se enseña como
 * pendiente de comprobar y nunca se aplica en silencio.
 */
export interface Dated<T> {
  from: IsoDate;
  /** Último día en que vale. null: sigue vigente. */
  to: IsoDate | null;
  value: T;
  /** Ley, norma o publicación de donde sale. */
  source: string;
  confirmed: boolean;
}

/** Tasas en puntos básicos: 18 % = 1800; 2 por mil = 20. */
export type BasisPoints = number;

/** natural: persona física. company: sociedad o EIRL. */
export type Person = 'natural' | 'company';
export type Regime = 'ordinary' | 'rst_income' | 'rst_purchases' | 'none';
export type FiscalYearEnd = '12-31' | '03-31' | '06-30' | '09-30';

export interface FiscalProfile {
  legalName: string;
  taxId: TaxIdValue | null;
  person: Person;
  regime: Regime;
  /** Solo si es sociedad o negocio de único dueño: decide los anticipos desde 2027. */
  size: 'micro' | 'small' | 'medium' | 'large' | null;
  fiscalYearEnd: FiscalYearEnd;
  billing: 'none' | 'paper' | 'electronic' | 'mixed';
  hasEmployees: boolean;
  // Lo de abajo no está en el perfil mínimo. Cada uno dice qué pasa si falta.
  /** Negocio de único dueño: persona física que retiene ISR y declara como tal. Si falta, no lo es. */
  soleProprietor?: boolean;
  /** ¿Es contribuyente del ITBIS? Si falta, sí en régimen ordinario. */
  vatPayer?: boolean;
  /** Persona física con actividad comercial o industrial: cambia los anticipos de 2026. Si falta, no. */
  commercialActivity?: boolean;
  /** ¿Pagó servicios a alguien del exterior? Enseña el 609. Si falta, no. */
  paysAbroad?: boolean;
  /** Meses ('AAAA-MM') en que el libro trae un pago al exterior: ahí toca el 609, se haya contestado lo que se haya contestado. */
  abroadMonths?: ReadonlySet<string>;
  /** Meses ('AAAA-MM') en que el libro dice que se retuvo ISR a alguien: ahí toca el IR-17, sea quien sea. */
  withheldMonths?: ReadonlySet<string>;
  /** Primer mes ('AAAA-MM') en que declara: antes no hay obligaciones. */
  since?: string;
  /** Qué vende, para saber en qué casilla va el ITBIS de sus compras. Si falta, bienes. */
  sells?: 'goods' | 'services' | 'both';
  /** Saldo a favor del ITBIS con el que empezó. */
  openingCreditMinor?: Minor;
  /** A qué se contestó «no sé». Su valor es lo que se supone mientras tanto, y nada que dependa de él va confirmado. */
  unknown?: readonly ProfileQuestion[];
}
/** Las preguntas que admiten «no sé». */
export type ProfileQuestion = 'person' | 'regime' | 'size' | 'fiscalYearEnd' | 'billing' | 'hasEmployees' | 'soleProprietor' | 'vatPayer' | 'commercialActivity' | 'paysAbroad';

/** Quién paga o quién cobra, con lo que hace falta para saber qué se retiene. */
export interface Party {
  person: Person;
  regime?: Regime;
  soleProprietor?: boolean;
  /** Entidad del Estado. */
  state?: boolean;
  /** Entidad sin fines de lucro. */
  nonprofit?: boolean;
  /** false: sin RNC activo; se le compra con comprobante de compras. */
  registered?: boolean;
  /** No residente: el pago va al exterior. */
  abroad?: boolean;
  /** Emisor electrónico autorizado por la DGII. undefined: no se sabe. */
  electronicIssuer?: boolean;
}

export type { IsoDate, Minor, TaxIdValue };
