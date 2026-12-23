// De qué es un apartado, por su nombre: de ahí salen su icono y, si no se guardó otro, su color.
import { normalizeSearch } from '../../../core';
import type { Tint } from '../../../ui';
import { tintOf } from './subscription';

/** Por orden: gana la primera que coincide. Las palabras, sin tildes y en minúscula. */
const KINDS = [
  ['emergency', 6, /\b(emergenc|imprevist|colchon)/],
  ['christmas', 1, /\b(navid|nochebuena|reyes|angelit)/],
  ['trip', 3, /\b(viaj|vacacion|playa|resort|crucero|pasaje|vuelo)/],
  ['home', 7, /\b(casa\b|apartamento|vivienda|hogar|solar\b|terreno|mudanza|remodel)/],
  ['car', 2, /\b(carro|vehiculo|jeepeta|yipeta|guagua|marbete)/],
  ['health', 5, /\b(salud|medic|dentist|operacion|cirugia|lentes)/],
  ['study', 4, /\b(estudi|universidad|carrera|maestria|curso)/],
  ['school', 6, /\b(utiles|escolar|colegio|mochila|uniforme)/],
  ['wedding', 3, /\b(boda|matrimonio|casamiento|anillo)/],
  ['birthday', 7, /\b(cumple|quincean|fiesta|bautizo)/],
  ['business', 1, /\b(negocio|empresa|local\b|mercancia)/],
  ['motorbike', 2, /\b(motor\b|moto|pasola)/],
  ['baby', 5, /\b(bebe|canastilla|parto)/],
  ['phone', 4, /\b(telefono|celular)/],
  ['laptop', 3, /\b(computador|laptop)/],
  ['pet', 7, /\b(perr[oa]|gat[oa]|mascota|veterinari)/],
] as const satisfies ReadonlyArray<readonly [string, Tint, RegExp]>;

export type GoalKind = (typeof KINDS)[number][0];

/** Los que se proponen, en orden. Doce con «Otra cosa»: llenan dos, tres y cuatro columnas. */
export const GOAL_STARTS: readonly GoalKind[] = ['emergency', 'christmas', 'trip', 'home', 'car', 'health', 'study', 'school', 'wedding', 'birthday', 'business'];

export const goalKind = (name: string): GoalKind | null => KINDS.find(([, , words]) => words.test(normalizeSearch(name)))?.[0] ?? null;

const tintNumber = (color: string): Tint | null => (/^tint-[1-8]$/.test(color) ? (Number(color.slice(5)) as Tint) : null);

export function goalTint(g: { name: string; color: string | null }): Tint {
  const kind = goalKind(g.name);
  return tintNumber(g.color ?? '') ?? KINDS.find(([k]) => k === kind)?.[1] ?? tintOf(normalizeSearch(g.name));
}

/** Lo que falta por proponer a quien ya tiene alguno. */
export function startsLeft(names: readonly string[], n: number): GoalKind[] {
  const has = new Set(names.map(goalKind));
  return GOAL_STARTS.filter((k) => !has.has(k)).slice(0, n);
}
