// Los iconos de un propósito y de un fijo corriente. El color sale de `logic/goalLook`.
import {
  Baby, Backpack, Banknote, Cake, Car, Droplets, Gem, GraduationCap, HeartPulse, HousePlus, KeyRound, Landmark, Laptop, Lightbulb, Motorbike, PawPrint, PiggyBank, Plane, School, Smartphone, Store, TreePine, Umbrella, Users, Wifi,
  type LucideIcon,
} from 'lucide-react';
import type { Goal } from '../../../core';
import { TintMark, type Tint } from '../../../ui';
import { goalKind, goalTint, type GoalKind } from '../logic/goalLook';
import type { CommonFixed } from '../logic/form';

const GOAL_ICON: Record<GoalKind, LucideIcon> = {
  emergency: Umbrella, christmas: TreePine, trip: Plane, home: HousePlus, car: Car, health: HeartPulse, study: GraduationCap, school: Backpack, wedding: Gem, birthday: Cake, business: Store,
  motorbike: Motorbike, baby: Baby, phone: Smartphone, laptop: Laptop, pet: PawPrint,
};

export const FIXED_LOOK: Record<CommonFixed, { icon: LucideIcon; tint: Tint }> = {
  rent: { icon: KeyRound, tint: 7 }, power: { icon: Lightbulb, tint: 6 }, water: { icon: Droplets, tint: 3 }, internet: { icon: Wifi, tint: 4 },
  phone: { icon: Smartphone, tint: 2 }, school: { icon: School, tint: 5 }, salary: { icon: Banknote, tint: 1 },
  payroll: { icon: Users, tint: 1 }, premises: { icon: Store, tint: 7 }, loan: { icon: Landmark, tint: 8 },
};

/** Sin propósito reconocido, la alcancía. */
export const goalIcon = (name: string): LucideIcon => {
  const kind = goalKind(name);
  return kind === null ? PiggyBank : GOAL_ICON[kind];
};

export function GoalMark({ goal, size }: { goal: Pick<Goal, 'name' | 'color'>; size?: string }) {
  return <TintMark icon={goalIcon(goal.name)} tint={goalTint(goal)} {...(size === undefined ? {} : { size })} />;
}
