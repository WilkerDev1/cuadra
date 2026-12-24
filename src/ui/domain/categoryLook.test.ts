import {
  AppWindow, Banknote, BookUser, Boxes, Bus, Calculator, CarFront, Coffee, DoorOpen, Fuel, Gavel, HandCoins, Handshake, House, IdCard, IdCardLanyard, KeyRound, Landmark, Lightbulb, Motorbike, NotebookTabs, Plane, PlugZap, Scale, Shapes,
  ShieldCheck, ShoppingCart, SmartphoneCharging, Snowflake, Ticket, Trash2, TrendingUp, Undo2, UserRoundMinus, UserRoundPlus, UsersRound, Wifi, type LucideIcon,
} from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { BUNDLED_TEMPLATES } from '../../templates';
import { CATEGORY_ICONS, categoryLook } from './categoryLook';

const icon = (label: string, key?: string) => categoryLook({ label, ...(key === undefined ? {} : { key }) }).icon;
const categories = BUNDLED_TEMPLATES.flatMap((t) => t.fields.filter((f) => f.role === 'category').map((f) => ({ id: t.id, options: f.options ?? [] })));

describe('icono y color de una categoría', () => {
  it.each<[string, LucideIcon]>([
    ['Colmado', ShoppingCart], ['Compra de mercancía', Boxes], ['Hielo', Snowflake], ['GASOLINA', Fuel], ['Luz', Lightbulb], ['Luz, agua y gas', PlugZap], ['Internet y teléfono', Wifi],
    ['Delivery', Motorbike], ['Taller y mantenimiento', CarFront], ['Nómina', IdCardLanyard], ['Salario', Banknote], ['Honorarios del contador', NotebookTabs], ['Alquiler del local', DoorOpen],
    ['Local', DoorOpen], ['Gastos del local', DoorOpen], ['Transporte local', Bus], ['Otros gastos del local', Shapes],
    ['Aporte del dueño', UserRoundPlus], ['Retiro del dueño', UserRoundMinus], ['Cobros de ventas a crédito', BookUser], ['Pago de préstamo', Handshake], ['Software y suscripciones', AppWindow],
    ['Servicios y recargas', SmartphoneCharging], ['Otros gastos', Shapes],
  ])('«%s» se reconoce por su nombre', (label, expected) => expect(icon(label)).toBe(expected));

  it('todas las categorías de las plantillas tienen icono, y ninguna repite el de otra del mismo lado', () => {
    for (const { id, options } of categories) {
      for (const side of ['in', 'out'] as const) {
        const looks = options.filter((o) => o.appliesTo === side || o.appliesTo === 'both').map((o) => ({ label: o.label, icon: categoryLook(o).icon }));
        expect(looks.filter((l) => l.icon === null).map((l) => l.label), `${id}, ${side}`).toEqual([]);
        const same = looks.filter((l, i) => looks.findIndex((x) => x.icon === l.icon) !== i).map((l) => l.label);
        expect(same, `${id}, ${side}`).toEqual([]);
      }
    }
  });

  it('ninguna lleva un icono que en la app ya es otra cosa', () => {
    const taken = { Calculator, Coffee, Gavel, HandCoins, House, IdCard, KeyRound, Landmark, Plane, Scale, ShieldCheck, Ticket, Trash2, TrendingUp, Undo2, UsersRound };
    expect(Object.entries(taken).filter(([, i]) => CATEGORY_ICONS.has(i)).map(([name]) => name)).toEqual([]);
  });

  it('en las plantillas, el color de cada categoría es el que le toca por lo que es', () => {
    for (const { id, options } of categories) for (const o of options) expect(`var(--${o.color})`, `${id}: ${o.label}`).toBe(categoryLook({ label: o.label, key: o.key }).tint);
  });

  it('manda el nombre; si no lo aclara, la clave de la plantilla', () => {
    expect(icon('Lo de la distribuidora', 'mercancia')).toBe(Boxes);
    expect(icon('Gasolina', 'mercancia')).toBe(Fuel);
    // «servicios» es lo que se vende en una plantilla y la luz en otra: no dice nada.
    expect(icon('Lo de siempre', 'servicios')).toBeNull();
  });

  it('lo que no se reconoce lleva su inicial y siempre el mismo color, que nunca es el gris de «Otros»', () => {
    const a = categoryLook({ label: 'zurrapa' });
    expect(a).toMatchObject({ icon: null, initial: 'Z' });
    expect(categoryLook({ label: 'Zurrapa ' }).tint).toBe(a.tint);
    for (const label of ['zurrapa', 'Xoxo', 'Kikiriki', 'Pim pam', 'Ñoño']) expect(categoryLook({ label }).tint).not.toBe('var(--tint-8)');
  });

  it('el color que eligió la persona gana, sea del sistema o a mano', () => {
    expect(categoryLook({ label: 'Luz', color: 'tint-2' })).toMatchObject({ tint: 'var(--tint-2)', soft: 'var(--tint-2-container)' });
    const own = categoryLook({ label: 'Luz', color: '#aa3366' });
    expect(own.tint).toBe('#aa3366');
    expect(own.soft).toContain('#aa3366');
    for (const color of [null, '', 'red', 'tint-9']) expect(categoryLook({ label: 'Luz', color }).tint).toBe('var(--tint-6)');
  });
});
