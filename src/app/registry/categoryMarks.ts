// El icono de las categorías que traen las plantillas, por su clave. El color es el que la categoría ya tiene en este
// espacio; la que alguien creó lleva una etiqueta.
import {
  Boxes, Calculator, Car, Droplets, Fuel, Gift, GraduationCap, HandHeart, House, KeyRound, Landmark, Lightbulb, Megaphone, Package, Percent, Pill, Repeat2, ShieldPlus, Shirt, ShoppingBasket, Sofa, Tag, Users, Utensils, Wallet, Wifi, Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { Tint } from '../../ui';

const ICON: Record<string, LucideIcon | undefined> = {
  supermercado: ShoppingBasket, vivienda: House, servicios: Lightbulb, telefono: Wifi, transporte: Fuel, vehiculo: Car, salud: Pill, seguro: ShieldPlus,
  educacion: GraduationCap, restaurantes: Utensils, ropa: Shirt, hogar: Sofa, suscripciones: Repeat2, familia: HandHeart, deudas: Landmark, regalos_donaciones: Gift,
  mercancia: Package, alquiler: KeyRound, electricidad: Lightbulb, agua: Droplets, internet: Wifi, nomina: Users, impuestos: Percent, contador: Calculator,
  mantenimiento: Wrench, suministros: Boxes, publicidad: Megaphone, comisiones: Landmark, pago_prestamo: Landmark, retiro_dueno: Wallet,
};

export function categoryMark(option: { key?: string | null; color?: string | null } | undefined): { icon: LucideIcon; tint: Tint } {
  const tint = /^tint-([1-8])$/.exec(option?.color ?? '')?.[1];
  return { icon: ICON[option?.key ?? ''] ?? Tag, tint: tint === undefined ? 8 : (Number(tint) as Tint) };
}
