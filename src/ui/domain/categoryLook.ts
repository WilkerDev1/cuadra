// De qué es una categoría, de un vistazo: su icono y su color. Una sola respuesta para toda la app. Manda lo que dice su
// nombre, porque la persona pudo cambiarlo; si el nombre no lo aclara, la clave de su plantilla; y si tampoco, no hay
// icono: `CategoryMark` pone su inicial. El color guardado siempre gana al de aquí.
import {
  AppWindow, Armchair, Award, Baby, BadgeCheck, BadgeDollarSign, Banknote, BanknoteArrowDown, Bean, Beef, Beer, BookUser, Boxes, BriefcaseBusiness, Bus, CarFront, Carrot, Cctv, Church, Clapperboard, ClipboardCheck, Clover,
  Coins, Croissant, DoorOpen, Droplets, Dumbbell, FilePenLine, Flame, Fuel, Gift, GraduationCap, Hammer, HandHeart, Handshake, HardHat, HeartHandshake, HeartPulse, Hourglass, HouseHeart, IdCardLanyard, Lightbulb, Luggage,
  Megaphone, Motorbike, NotebookTabs, Package, PackageOpen, Paperclip, PartyPopper, PawPrint, Percent, PiggyBank, PlugZap, Recycle, Refrigerator, Reply, School, Scissors, Send, Shapes, ShieldPlus, ShieldUser, Shirt,
  ShoppingCart, Smartphone, SmartphoneCharging, Snowflake, Sofa, SprayCan, Sprout, SquareParking, Store, Tickets, Tractor, Tv, Umbrella, UserRoundMinus, UserRoundPlus, Utensils, Wifi, Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { Tint } from '../primitives/Tint';
import { hashString, spaceInitial } from './spaceTint';

/**
 * Por orden: gana la primera que coincide, así que lo concreto va antes que lo general. Las palabras, sin tildes. Ningún icono que en
 * la app ya sea otra cosa: las personas de «Personas», la papelera de borrar, la llave de la contraseña.
 */
const LOOKS: ReadonlyArray<readonly [LucideIcon, Tint, RegExp]> = [
  // Entre la persona y su negocio
  [UserRoundMinus, 7, /\bretiro/],
  [UserRoundPlus, 7, /\baportes? (del?|de los|de las|de la)? ?(duen|soci|propietari|capital)|^aporte duen/],
  // Lo prestado y lo fiado
  [BookUser, 3, /\bfiad|\b(cobro|venta)s?\b.*\bcredito/],
  [BanknoteArrowDown, 5, /\bprestamos? recibid/],
  [Handshake, 5, /\b(prestamo|deuda|financiamiento|tarjeta de credito)/],
  [Hourglass, 2, /\b(anticipo|avance|deposito)s? de (l|un|los )?\w*(client|alumn)|^anticipos clientes/],
  [Reply, 2, /\b(reembols|devoluci)/],
  // Impuestos antes que «servicios» o «seguro»
  [ShieldUser, 5, /\b(seguridad social|tss|afp|infotep)\b/],
  [Scissors, 4, /\bretenci/],
  [Percent, 3, /\b(impuesto|itbis|isr\b|dgii|ipi\b|marbete)/],
  // Los recibos de la casa y del local
  [PlugZap, 6, /\b(luz|electric\w*|energia)\b.*\b(agua|gas|internet)\b|\bservicios (basicos|publicos)/],
  [Wifi, 4, /\b(internet|wifi|cable\b)/],
  [Lightbulb, 6, /\b(luz|electric|energia|planta electrica|inversor|ede(norte|sur|este))/],
  [Flame, 6, /\b(gas|propano|glp)\b/],
  [Droplets, 3, /\b(agua|botellon)/],
  [SmartphoneCharging, 2, /\b(recarga|paquetico)/],
  [Smartphone, 2, /\b(telefono|celular|telefonia|minutos)/],
  [Recycle, 8, /\b(basura|ayuntamiento)/],
  [DoorOpen, 7, /\b(alquiler|renta\b|hipoteca|arrendamiento|vivienda)/],
  // Gente que cobra
  [IdCardLanyard, 5, /\b(nomina|emplead|jornal|regalia|salarios y|dia de trabajo)/],
  [Banknote, 1, /\b(salario|sueldo|quincena)/],
  [Hammer, 2, /\b(trabajos? extra|ingresos? extra|chirip|picoteo|freelance)/],
  [NotebookTabs, 4, /\b(contador|contable|contabilidad)/],
  [FilePenLine, 4, /\b(abogad|legal|notari|multa)/],
  [BriefcaseBusiness, 4, /\b(honorario|asesor|consultor)/],
  // Moverse
  [Fuel, 2, /\b(combustible|gasolina|gasoil|diesel)/],
  [Motorbike, 2, /\b(delivery|motoconcho|motor\b|moto\b|pasola|mensajer|envio|flete|acarreo)/],
  [SquareParking, 2, /\b(parqueo|peaje|estacionamiento)/],
  [CarFront, 8, /\b(taller|vehiculo|carro|jeepeta|yipeta|gomas?\b|repuesto)/],
  [Luggage, 3, /\b(viaje|vacacion|vuelo|hotel|resort)/],
  [Bus, 2, /\b(transporte|pasaje|taxi|uber|concho|guagua|metro\b|viatico)/],
  // El local y sus cosas
  [HardHat, 7, /\b(construcci|obras?\b|albanil)/],
  [Wrench, 8, /\b(mantenimiento|reparaci|arreglo|plomer|herramienta)/],
  [Refrigerator, 8, /\b(equipo|nevera|freezer|electrodomestico|maquinaria)/],
  [SprayCan, 2, /\b(limpieza|aseo|detergente)/],
  [Cctv, 8, /\b(vigilan|guardian|alarma|camaras?\b|seguridad\b)/],
  [Megaphone, 6, /\b(publicidad|mercadeo|marketing|anuncio|promoci|letrero|volante)/],
  [BadgeDollarSign, 8, /\b(comisi|bancari|banco\b|cargos?\b)/],
  [AppWindow, 3, /\b(software|hosting|dominio|licencia)/],
  [Tv, 4, /\b(suscripci|netflix|spotify|streaming)/],
  [PackageOpen, 5, /\b(suministro|empaque|funda|envase|desechable)/],
  [Paperclip, 3, /\b(material|papeleria|oficina|imprenta|fotocopia)/],
  // Vender y comprar
  [Snowflake, 3, /\bhielo/],
  [Beer, 7, /\b(bebida|cerveza|ron\b|licor|refresco)/],
  [Croissant, 7, /\b(pan\b|panes\b|panaderia|reposteria|bizcocho)/],
  [Beef, 6, /\b(carne|carniceria|pollo|embutido|salami|pescad)/],
  [Carrot, 1, /\b(viveres|vegetal|fruta|platano|verdura)/],
  [Boxes, 1, /\b(mercancia|inventario|mayorista|proveedor|suplidor)/],
  [Package, 3, /\b(bienes|productos?\b)/],
  [ClipboardCheck, 2, /\bventas? de servicio|\bservicios (prestad|profesional)/],
  [Store, 1, /\b(ventas?\b|mi negocio|negocio\b|tienda|caja del dia)/],
  // Comer
  [ShoppingCart, 1, /\b(supermercado|colmado|despensa|compra (de la casa|del mes|semanal)|alimento|comida (de la )?casa|mercado\b)/],
  [Bean, 7, /\b(cafe\b|cafeteria)/],
  [Utensils, 7, /\b(restaurante|comida|comedor|almuerzo|cena\b|desayuno|salidas?\b|picadera)/],
  // La salud, la escuela y la casa
  [ShieldPlus, 3, /\b(seguro (medico|de salud)|ars\b)/],
  [Umbrella, 3, /\b(seguros?\b|poliza)/],
  [HeartPulse, 5, /\b(salud|farmacia|medic|doctor|dentist|clinica|hospital|laboratorio|terapia|lentes)/],
  [School, 5, /\b(colegio|escuela|escolar|utiles|uniforme|guarderia)/],
  [GraduationCap, 4, /\b(educaci|universidad|estudio|curso|maestria|capacitaci|diplomado)/],
  [Baby, 5, /\b(bebe|panal|ninos?\b|ninas?\b|hij[oa]s?\b)/],
  [PawPrint, 7, /\b(mascota|perr[oa]s?\b|gat[oa]s?\b|veterinari)/],
  [Dumbbell, 6, /\b(gimnasio|gym\b|deporte|ejercicio)/],
  [Scissors, 5, /\b(salon\b|barber|belleza|peluquer|unas\b)/],
  [Clapperboard, 5, /\b(entretenimiento|cine\b|diversion|ocio\b|juego|teteo|bonche)/],
  [Shirt, 6, /\b(ropa|calzado|zapato|tenis\b|lavanderia)/],
  [Sofa, 8, /\b(hogar|mueble|decoraci)/],
  [HouseHeart, 7, /\b(casa\b|apartamento|remodel)/],
  // Dar y recibir
  [Church, 1, /\b(diezmo|iglesia|primicia)/],
  [Coins, 7, /\b(ofrenda|propina|menudo|vuelto)/],
  [BadgeCheck, 2, /\b(cuotas?\b|membresia|socios?\b)/],
  [Clover, 1, /\b(loteria|banca de apuesta|bingo|quiniela)/],
  [Tickets, 7, /\b(actividad|rifa|boleta|kermes)/],
  [PartyPopper, 5, /\b(evento|fiesta|celebraci|cumple|navidad|bautizo)/],
  [Award, 3, /\b(subvenci|patrocini|fondos?\b)/],
  [HeartHandshake, 6, /\b(familia|ayuda|mama\b|papa\b|manutenci)/],
  [Gift, 5, /\bregalo/],
  [HandHeart, 5, /\b(donaci|donativo|caridad|aporte)/],
  [Send, 3, /\bremesa/],
  [Armchair, 4, /\b(pension|jubilaci|retirad)/],
  // Guardar y crecer
  [PiggyBank, 1, /\b(ahorro|san\b|sanes\b|alcancia)/],
  [Sprout, 7, /\b(interes|inversi|certificado|dividendo|ganancia)/],
  [Tractor, 1, /\b(finca|siembra|semilla|cosecha|jardin)/],
  [ClipboardCheck, 2, /\bservicios?\b/],
  // El cajón de sastre, siempre gris
  [Shapes, 8, /\b(otr[oa]s?\b|varios|miscelane|general(es)?\b|imprevist)/],
  // Lo que solo dice «local» es donde está el negocio. Al final: con cualquier otra palabra, manda la otra.
  [DoorOpen, 7, /\blocal\b/],
];

/** Todos los que puede llevar una categoría. */
export const CATEGORY_ICONS: ReadonlySet<LucideIcon> = new Set(LOOKS.map(([icon]) => icon));

export interface CategoryLook {
  /** `null`: no se sabe de qué es; se enseña su inicial. */
  icon: LucideIcon | null;
  initial: string;
  /** Color CSS: el suyo o, si no eligió, el de lo que es. */
  tint: string;
  /** Su tono claro, para el fondo. */
  soft: string;
}

export interface CategoryLike {
  label: string;
  /** Clave de su plantilla, si salió de una. */
  key?: string | null;
  color?: string | null;
}

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const find = (text: string) => LOOKS.find(([, , words]) => words.test(text));
/** Claves que significan cosas distintas según la plantilla: «servicios» es lo que se vende o es la luz y el agua. */
const VAGUE_KEYS: ReadonlySet<string> = new Set(['servicios']);

export function categoryLook({ label, key, color }: CategoryLike): CategoryLook {
  const said = find(fold(label));
  const look = said ?? (key === undefined || key === null || VAGUE_KEYS.has(key) ? undefined : find(key.replaceAll('_', ' ')));
  const own = /^tint-([1-8])$/.exec(color ?? '');
  const base = { icon: look?.[0] ?? null, initial: spaceInitial(label) };
  // Un color a mano no trae su tono claro: se mezcla con la superficie. Uno ilegible es como no tenerlo.
  if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)) return { ...base, tint: color, soft: `color-mix(in oklab, ${color} 22%, var(--c-surface-container-lowest))` };
  const n = own !== null ? Number(own[1]) : (look?.[1] ?? (hashString(fold(label)) % 7) + 1);
  return { ...base, tint: `var(--tint-${n})`, soft: `var(--tint-${n}-container)` };
}
