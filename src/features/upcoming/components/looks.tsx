// Los iconos de un propósito, con el color de `logic/goalLook`, y los de una pieza de fijo o de presupuesto, que son los de su
// categoría.
import {
  Baby, Backpack, Cake, Car, Gem, GraduationCap, HeartPulse, HousePlus, Laptop, Motorbike, PawPrint, PiggyBank, Plane, Smartphone, Store, Tag, TreePine, Umbrella,
  type LucideIcon,
} from 'lucide-react';
import type { Goal } from '../../../core';
import { categoryLook, TintMark, type CategoryLike, type Tint } from '../../../ui';
import type { CommonFixed } from '../logic/form';
import { goalKind, goalTint, type GoalKind } from '../logic/goalLook';

const GOAL_ICON: Record<GoalKind, LucideIcon> = {
  emergency: Umbrella, christmas: TreePine, trip: Plane, home: HousePlus, car: Car, health: HeartPulse, study: GraduationCap, school: Backpack, wedding: Gem, birthday: Cake, business: Store,
  motorbike: Motorbike, baby: Baby, phone: Smartphone, laptop: Laptop, pet: PawPrint,
};

/** El mismo icono y color de `CategoryMark`, para las piezas grandes, que van teñidas enteras. */
export function tileLook(category: CategoryLike): { icon: LucideIcon; tint: Tint } {
  const { icon, tint } = categoryLook(category);
  const n = /^var\(--tint-([1-8])\)$/.exec(tint)?.[1];
  return { icon: icon ?? Tag, tint: n === undefined ? 8 : (Number(n) as Tint) };
}

/** Los fijos que se proponen al empezar. «Local» a secas no dice de qué es: aquí es su alquiler. */
export const commonLook = (key: CommonFixed, label: string) => tileLook({ label, key: key === 'premises' ? 'alquiler' : null });

/** Sin propósito reconocido, la alcancía. */
export const goalIcon = (name: string): LucideIcon => {
  const kind = goalKind(name);
  return kind === null ? PiggyBank : GOAL_ICON[kind];
};

export function GoalMark({ goal, size }: { goal: Pick<Goal, 'name' | 'color'>; size?: string }) {
  return <TintMark icon={goalIcon(goal.name)} tint={goalTint(goal)} {...(size === undefined ? {} : { size })} />;
}
