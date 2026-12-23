import { describe, expect, it } from 'vitest';
import { selectFeatures } from './collect';
import { DESTINATIONS } from './destinations';
import {
  pickActiveNav,
  pickHomeCards,
  findNavByGoKey,
  findQuickActionByShortcut,
  findRegistryProblems,
  orderDestinations,
  selectDestinations,
  selectHomeCards,
  selectLockScreen,
  selectNav,
  selectQuickActions,
  selectSettingsSections,
  splitBottomBar,
} from './select';
import { cardsOf, MODULE_GROUPS, MODULES, placesOf, usedModules, withModules, type ModuleId } from './modules';
import { applyPreset, matchPreset, PRESETS, presetModules, type KnownCard } from './presets';
import { t } from '../../i18n';
import type { DestinationId, FeatureModule, HomeCardDef, NavEntry, QuickAction } from './types';

const icon = (() => null) as unknown as NavEntry['icon'];
const nav = (id: string, order: number, destination: NavEntry['destination'] = 'movements', extra: Partial<NavEntry> = {}): NavEntry => ({
  id,
  destination,
  to: id,
  labelKey: id,
  icon,
  order,
  ...extra,
});
const quick = (id: string, order: number, shortcut?: string): QuickAction => ({
  id,
  labelKey: id,
  icon,
  tone: 'in',
  to: id,
  order,
  ...(shortcut === undefined ? {} : { shortcut }),
});

describe('registro de features', () => {
  const a: FeatureModule = { id: 'a', nav: [nav('a2', 2), nav('a9', 9, 'control')], quickActions: [] };
  const b: FeatureModule = {
    id: 'b',
    nav: [nav('b1', 1)],
    quickActions: [{ id: 'q', labelKey: 'q', icon, tone: 'in', to: 'nuevo', order: 3 }],
  };

  it('los destinos salen en su orden fijo, con sus secciones por order, y los vacíos no salen', () => {
    const home: FeatureModule = { id: 'h', nav: [nav('inicio', 10, 'home', { to: '' })] };
    const found = selectDestinations([a, home, b]);
    expect(found.map((d) => [d.id, d.sections.map((n) => n.id)])).toEqual([
      ['home', ['inicio']],
      ['movements', ['b1', 'a2']],
      ['control', ['a9']],
    ]);
    expect(found[1]?.landing.id).toBe('b1');
    expect(selectNav([a, home, b]).map((n) => n.id)).toEqual(['inicio', 'b1', 'a2', 'a9']);
  });
  it('reúne las acciones rápidas', () => {
    expect(selectQuickActions([a, b]).map((q) => q.id)).toEqual(['q']);
  });
  it('desempata el mismo order por id para que el orden sea estable', () => {
    const f: FeatureModule = { id: 'f', nav: [nav('z', 1), nav('m', 1), nav('a', 1)] };
    expect(selectNav([f]).map((n) => n.id)).toEqual(['a', 'm', 'z']);
  });
  it('oculta features con prefijo _ fuera de desarrollo', () => {
    const mods = { './x/index.ts': { feature: { id: '_gallery' } }, './y/index.ts': { feature: { id: 'home' } } };
    expect(selectFeatures(mods, false).map((f) => f.id)).toEqual(['home']);
    expect(selectFeatures(mods, true).map((f) => f.id)).toEqual(['_gallery', 'home']);
  });
  it('ordena tarjetas del inicio y secciones de ajustes por scope', () => {
    const f: FeatureModule = {
      id: 'f',
      homeCards: [
        { id: 'c2', titleKey: 'c2', order: 2, size: 'half', defaultVisible: true, lazy: async () => ({ Component: () => null }) },
        { id: 'c1', titleKey: 'c1', order: 1, size: 'full', defaultVisible: true, lazy: async () => ({ Component: () => null }) },
      ],
      settingsSections: [
        { id: 's2', scope: 'workspace', labelKey: 's2', icon, to: 's2', order: 2 },
        { id: 's1', scope: 'root', labelKey: 's1', icon, to: 's1', order: 1 },
      ],
    };
    expect(selectHomeCards([f]).map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(selectSettingsSections([f], 'workspace').map((s) => s.id)).toEqual(['s2']);
    expect(selectSettingsSections([f], 'root').map((s) => s.id)).toEqual(['s1']);
  });

  describe('barra inferior', () => {
    const bar = (ids: DestinationId[], preferred?: DestinationId[]) => {
      const { tabs, overflow } = splitBottomBar(ids.map((id) => ({ id })), preferred);
      return [tabs.map((d) => d.id), overflow.map((d) => d.id)];
    };
    const all = DESTINATIONS.map((d) => d.id);
    it('hasta cinco destinos caben todos', () => {
      expect(bar(['home', 'movements', 'accounts', 'control', 'settings'])).toEqual([['home', 'movements', 'accounts', 'control', 'settings'], []]);
    });
    it('con más de cinco van los de la plantilla, en el orden del riel, y el resto a «Más»', () => {
      expect(bar(all)).toEqual([['home', 'movements', 'upcoming', 'analysis'], ['accounts', 'people', 'control', 'settings']]);
      expect(bar(all, ['people', 'home', 'movements', 'upcoming'])).toEqual([['home', 'movements', 'upcoming', 'people'], ['accounts', 'analysis', 'control', 'settings']]);
    });
    it('el sitio de un destino sin pantallas lo toma el siguiente, nunca Ajustes', () => {
      const some = all.filter((id) => id !== 'upcoming' && id !== 'people');
      expect(bar(some)).toEqual([['home', 'movements', 'accounts', 'analysis'], ['control', 'settings']]);
      expect(bar(some, ['home', 'movements', 'upcoming', 'people'])[0]).toEqual(['home', 'movements', 'accounts', 'analysis']);
    });
  });

  describe('atajos', () => {
    it('encuentra la acción rápida por letra sin distinguir mayúsculas', () => {
      const actions = [quick('in', 1, 'e'), quick('out', 2, 's'), quick('plain', 3)];
      expect(findQuickActionByShortcut(actions, 'E')?.id).toBe('in');
      expect(findQuickActionByShortcut(actions, 'x')).toBeUndefined();
    });
    it('encuentra el destino de g + letra', () => {
      const entries = [nav('inicio', 1, 'home', { goKey: 'i' }), nav('mov', 2, 'movements', { goKey: 'M' })];
      expect(findNavByGoKey(entries, 'm')?.id).toBe('mov');
      expect(findNavByGoKey(entries, 'z')).toBeUndefined();
    });
  });

  describe('pantalla de bloqueo', () => {
    const lazy = async () => ({ Component: () => null });
    it('no bloquea nada si nadie la registra', () => {
      expect(selectLockScreen([a, b])).toBeNull();
    });
    it('usa la primera por id si se registra', () => {
      const x: FeatureModule = { id: 'x-auth', lockScreen: { lazy } };
      const y: FeatureModule = { id: 'a-auth', lockScreen: { lazy: async () => ({ Component: () => null }) } };
      expect(selectLockScreen([x, y])).toBe(y.lockScreen);
    });
    it('la de un banco de pruebas (_…) no desplaza a la real', () => {
      const real: FeatureModule = { id: 'auth', lockScreen: { lazy } };
      const preview: FeatureModule = { id: '_preview', lockScreen: { lazy: async () => ({ Component: () => null }) } };
      expect(selectLockScreen([preview, real])).toBe(real.lockScreen);
      expect(selectLockScreen([preview])).toBe(preview.lockScreen);
      expect(findRegistryProblems([preview, real])).toEqual([]);
    });
  });

  describe('validación del registro', () => {
    it('no avisa de nada en un registro sano', () => {
      expect(findRegistryProblems([a, b])).toEqual([]);
    });
    it('detecta ids, atajos y rutas repetidos', () => {
      const f1: FeatureModule = { id: 'f', nav: [nav('x', 1, 'movements', { goKey: 'i' })], quickActions: [quick('q', 1, 'e')] };
      const f2: FeatureModule = {
        id: 'f',
        nav: [nav('x', 1, 'movements', { goKey: 'I' })],
        quickActions: [quick('q2', 2, 'E'), quick('q3', 3, 'g')],
        routes: [
          { path: 'nuevo', scope: 'workspace', lazy: async () => ({ Component: () => null }) },
          { path: 'nuevo', scope: 'workspace', lazy: async () => ({ Component: () => null }) },
        ],
      };
      const problems = findRegistryProblems([f1, f2]);
      expect(problems).toEqual(
        expect.arrayContaining([
          'id de feature repetido: f',
          'id de navegación repetido: x',
          'orden en el destino repetido: movements:1',
          'atajo de acción repetido: e',
          'goKey repetido: i',
          'ruta repetido: workspace:nuevo',
          'atajo reservado: g',
        ]),
      );
    });
    it('avisa de dos pantallas de bloqueo y hojas en scope root', () => {
      const lazy = async () => ({ Component: () => null });
      const l1: FeatureModule = { id: 'l1', lockScreen: { lazy } };
      const l2: FeatureModule = {
        id: 'l2',
        lockScreen: { lazy },
        routes: [{ path: 'x', scope: 'root', presentation: 'sheet', lazy }],
      };
      const problems = findRegistryProblems([l1, l2]);
      expect(problems).toEqual(
        expect.arrayContaining(['más de una lockScreen', 'ruta sheet en scope root: l2/x']),
      );
    });
  });
});

describe('pickActiveNav', () => {
  const paths = ['/e/w', '/e/w/movimientos', '/e/w/ajustes', '/e/w/ajustes/campos', '/respaldo'];
  const exact = [true, false, false, false, false];
  it('marca solo la coincidencia más larga', () => {
    expect(pickActiveNav(paths, '/e/w/ajustes/campos', exact)).toBe(3);
    expect(pickActiveNav(paths, '/e/w/ajustes/campos/f1', exact)).toBe(3);
    expect(pickActiveNav(paths, '/e/w/ajustes/vistas', exact)).toBe(2);
    expect(pickActiveNav(paths, '/e/w/ajustes', exact)).toBe(2);
  });
  it('el índice del espacio solo cuenta exacto', () => {
    expect(pickActiveNav(paths, '/e/w', exact)).toBe(0);
    expect(pickActiveNav(paths, '/e/w/', exact)).toBe(0);
    expect(pickActiveNav(paths, '/e/w/historial', exact)).toBe(-1);
  });
  it('no confunde prefijos de texto con segmentos', () => {
    expect(pickActiveNav(['/e/w/mov'], '/e/w/movimientos')).toBe(-1);
    expect(pickActiveNav(paths, '/e/w/movimientos/tx1', exact)).toBe(1);
  });
});

describe('módulos', () => {
  const card = (id: string, order: number, extra: Partial<HomeCardDef> = {}): HomeCardDef => ({ id, titleKey: id, order, size: 'half', defaultVisible: true, lazy: async () => ({ Component: () => null }), ...extra });
  const features: FeatureModule[] = [
    { id: 'libro', nav: [nav('mov', 10), nav('libros', 20, 'control', { flag: 'books' })], homeCards: [card('saldo', 1)], uses: ['taxes'] },
    { id: 'facturas', flag: 'invoices', nav: [nav('fac', 10, 'people')], quickActions: [quick('fac', 5)], homeCards: [card('fac', 2)], routes: [{ path: 'facturas', scope: 'workspace', lazy: async () => ({ Component: () => null }) }] },
  ];

  it('un módulo apagado quita lo suyo de todas partes menos las rutas', () => {
    const off = withModules(features, []);
    expect(selectNav(off).map((n) => n.id)).toEqual(['mov']);
    expect(selectQuickActions(off)).toEqual([]);
    expect(selectHomeCards(off).map((c) => c.id)).toEqual(['saldo']);
    expect(off.flatMap((f) => f.routes ?? []).map((r) => r.path)).toEqual(['facturas']);
  });

  it('encendido vuelve todo, y una sola entrada también puede pertenecer a un módulo', () => {
    expect(selectNav(withModules(features, ['invoices'])).map((n) => n.id)).toEqual(['mov', 'fac']);
    expect(selectNav(withModules(features, ['books'])).map((n) => n.id)).toEqual(['mov', 'libros']);
  });

  it('solo se ofrecen los que alguna feature nombra, y todos tienen nombre', () => {
    expect(usedModules(features).map((m) => m.id)).toEqual(['invoices', 'taxes', 'books']);
    expect(usedModules([{ id: 'sola' }])).toEqual([]);
    for (const m of MODULES) for (const key of [m.labelKey, `${m.labelKey}.adds`, `${m.labelKey}.words`]) expect(t(key), key).not.toBe(key);
  });

  it('las tarjetas de Inicio: las elegidas y en su orden, o las visibles por defecto', () => {
    const cards = [card('a', 1), card('b', 2, { defaultVisible: false }), card('c', 3)];
    expect(pickHomeCards(cards, null).map((c) => c.id)).toEqual(['a', 'c']);
    expect(pickHomeCards(cards, ['c', 'nada', 'b']).map((c) => c.id)).toEqual(['c', 'b']);
    // Las fijas van siempre delante, se hayan nombrado o no, y no cuentan como elegidas.
    const withPinned = [...cards, card('saldo', 4, { pinned: true })];
    expect(pickHomeCards(withPinned, null).map((c) => c.id)).toEqual(['saldo', 'a', 'c']);
    expect(pickHomeCards(withPinned, ['b']).map((c) => c.id)).toEqual(['saldo', 'b']);
    expect(pickHomeCards(withPinned, ['saldo']).map((c) => c.id)).toEqual(['saldo', 'a', 'c']);
    expect(cardsOf([{ id: 'home', homeCards: withPinned }]).map((c) => c.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('lo que pone un módulo', () => {
  const card = (id: string, extra: Partial<HomeCardDef> = {}): HomeCardDef => ({ id, titleKey: `${id}.t`, order: 1, size: 'half', defaultVisible: true, lazy: async () => ({ Component: () => null }), ...extra });
  const features: FeatureModule[] = [
    { id: 'capture', uses: ['taxes'], nav: [nav('mov', 10)] },
    {
      id: 'facturas', flag: 'invoices', nav: [nav('fac', 10, 'people')], quickActions: [quick('nueva', 5)], homeCards: [card('cobrar')],
      settingsSections: [{ id: 'documents', scope: 'workspace', labelKey: 'd', icon, to: 'ajustes/documentos', order: 50 }],
    },
    { id: 'libros', nav: [nav('diario', 30, 'analysis', { flag: 'books' })] },
  ];

  it('dice dónde se nota, sitio a sitio, y nada de lo que es de otro', () => {
    expect(placesOf(features, 'invoices').map((p) => [p.kind, 'id' in p ? p.id : p.kind === 'tab' ? p.destination : p.feature])).toEqual([
      ['tab', 'people'], ['card', 'cobrar'], ['quick', 'nueva'], ['setting', 'documents'],
    ]);
    expect(placesOf(features, 'books')).toMatchObject([{ kind: 'tab', destination: 'analysis' }]);
    expect(placesOf(features, 'taxes')).toEqual([{ kind: 'inside', feature: 'capture', labelKey: null }]);
    expect(placesOf(features, 'san')).toEqual([]);
  });
  it('cada módulo tiene su grupo, y lo que pide y lo que trae existe', () => {
    for (const m of MODULES) {
      expect(MODULE_GROUPS).toContain(m.group);
      if ('brings' in m) expect(DESTINATIONS.map((d) => d.id)).toContain(m.brings);
    }
  });
  it('sabe de qué módulo es cada tarjeta', () => {
    expect(cardsOf([...features, { id: 'home', homeCards: [card('dinero', { order: 0, defaultVisible: false })] }])).toEqual([
      { id: 'dinero', module: null, defaultVisible: false },
      { id: 'cobrar', module: 'invoices', defaultVisible: true },
    ]);
  });
});

describe('orden de los destinos', () => {
  const all = DESTINATIONS.map(({ id }) => ({ id }));
  const ids = (order: DestinationId[]) => orderDestinations(all, order).map((d) => d.id);
  it('sin decir nada, el de siempre; dicho, el suyo, con Inicio al principio y Ajustes al final', () => {
    expect(ids([])).toEqual(DESTINATIONS.map((d) => d.id));
    expect(ids(['settings', 'people', 'home', 'movements', 'upcoming', 'accounts', 'analysis', 'control'])).toEqual(['home', 'people', 'movements', 'upcoming', 'accounts', 'analysis', 'control', 'settings']);
  });
  it('uno que el orden guardado no conoce sale junto a su vecino de siempre', () => {
    expect(ids(['home', 'control', 'movements', 'settings'])).toEqual(['home', 'control', 'movements', 'upcoming', 'accounts', 'people', 'analysis', 'settings']);
  });
  it('la barra no se queda nunca sin Inicio', () => {
    expect(splitBottomBar(all, ['people', 'control', 'analysis', 'accounts']).tabs.map((d) => d.id)[0]).toBe('home');
  });
});

describe('perfiles de partida', () => {
  const known: KnownCard[] = [
    { id: 'money', module: null, defaultVisible: true },
    { id: 'movements', module: null, defaultVisible: true },
    { id: 'lend', module: null, defaultVisible: false },
    { id: 'owed', module: 'invoices', defaultVisible: true },
  ];
  const state = (modules: ModuleId[], chosen: string[] | null = null) => ({ modules, chosen });

  it('cada uno pone lo suyo y «Todo» lo pone todo', () => {
    expect(presetModules('money')).toEqual(['budget', 'goals', 'subscriptions', 'small_spend']);
    expect(presetModules('solo')).toEqual(['invoices']);
    expect(presetModules('client')).toEqual(['taxes', 'books']);
    expect(presetModules('all')).toEqual(MODULES.map((m) => m.id));
    for (const p of PRESETS) expect(t(p.labelKey), p.id).not.toBe(p.labelKey);
  });
  it('se reconoce por lo que hay puesto, y al tocar algo es «A tu medida»', () => {
    expect(matchPreset(state(['invoices']), known)).toBe('solo');
    expect(matchPreset(state(['invoices'], ['money', 'lend']), known)).toBe('team');
    expect(matchPreset(state(['invoices', 'budget']), known)).toBeNull();
    expect(matchPreset(state([]), known)).toBeNull();
  });
  it('elegir uno y volver a mirar da ese mismo, desde cualquier partida', () => {
    for (const from of [state([]), state(['taxes', 'books']), state(['invoices'], ['movements', 'lend']), state([...presetModules('all')], ['money'])]) {
      for (const p of PRESETS) {
        const e = applyPreset(p.id, from, known);
        expect(matchPreset({ modules: MODULES.map((m) => m.id).filter((id) => e.modules[id]), chosen: e.homeCards.length === 0 ? null : e.homeCards }, known), p.id).toBe(p.id);
      }
    }
  });
  it('dice qué se enciende y qué se apaga', () => {
    expect(applyPreset('client', state(['invoices', 'books']), known)).toMatchObject({ turnsOn: ['taxes'], turnsOff: ['invoices'] });
  });
  it('respeta el Inicio que la persona ordenó y solo le suma lo nuevo', () => {
    expect(applyPreset('team', state([], ['movements', 'money']), known).homeCards).toEqual(['movements', 'money', 'owed', 'lend']);
    expect(applyPreset('solo', state(['invoices'], ['movements', 'lend']), known).homeCards).toEqual(['movements']);
    expect(applyPreset('solo', state([]), known).homeCards).toEqual([]);
  });
  it('no toca un módulo que esta versión no conoce', () => {
    expect(applyPreset('solo', state([]), known, { inventario: true }).modules).toMatchObject({ inventario: true, invoices: true, taxes: false });
  });
});
