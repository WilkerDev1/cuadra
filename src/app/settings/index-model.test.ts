import { Settings } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { t as translate } from '../../i18n';
import { usedModules, type ModuleId } from '../registry/modules';
import { features as real } from '../registry/collect';
import type { FeatureModule } from '../registry/types';
import { buildSettingsIndex, groupSections, searchSettings } from './index-model';

const t = (key: string) => translate(key as never);
/** Una feature de mentira con facturas: pantalla y ajuste que solo tienen sentido con el módulo. */
const invoices: FeatureModule = {
  id: 'zz-facturas',
  uses: ['invoices'],
  routes: [{ path: 'facturas', lazy: () => Promise.reject(new Error('no se abre')), scope: 'workspace' }],
  settingsSections: [{ id: 'documents', labelKey: 'common.nav.settings', icon: Settings, order: 55, scope: 'workspace', to: 'ajustes/documentos', flag: ['invoices', 'taxes'] }],
};
const index = (on: readonly ModuleId[] = [], extra: FeatureModule[] = [], hasSpace = true) => buildSettingsIndex({ t, features: [...real, ...extra], on, hasSpace });
const first = (query: string, ...args: Parameters<typeof index>) => searchSettings(index(...args), query)[0];

describe('el buscador de Ajustes', () => {
  it.each([
    ['huella', 'section:root:security'],
    ['modo oscuro', 'setting:appearance.theme'],
    ['letra grande', 'setting:appearance.text'],
    ['ocultar saldos', 'setting:security.hideAmounts'],
    ['copia de seguridad', 'section:root:backup'],
    ['exportar todo', 'section:root:backup'],
    ['cambiar nombre', 'setting:space.name'],
    ['fusionar categorías', 'section:workspace:fields'],
    ['excel', 'section:workspace:import'],
    ['módulos', 'section:workspace:modules'],
    ['qué lleva', 'section:workspace:modules'],
    ['que lleva', 'section:workspace:modules'],
    ['reglas', 'section:workspace:rules'],
    ['cerrar mes', 'setting:rules.closing'],
    ['señales', 'setting:rules.signals'],
  ])('«%s» lleva a su sitio', (query, key) => {
    expect(first(query)?.key).toBe(key);
  });

  // Como lo diría la gente (AJUSTES §5), no como se llama la pantalla.
  it.each([
    ['pasar al teléfono nuevo', 'section:root:backup'],
    ['guardar una copia', 'section:root:backup'],
    ['que me recuerde guardar', 'setting:backup.reminder'],
    ['que no me vean el dinero', 'setting:security.hideAmounts'],
    ['prestarle el celular al empleado', 'setting:security.lend'],
    ['letras más grandes', 'setting:appearance.text'],
    ['pantalla negra', 'setting:appearance.theme'],
    ['fecha al revés', 'setting:formats.date'],
    ['subir mi excel', 'section:workspace:import'],
    ['que empiece la quincena el 15', 'setting:periods.start'],
    ['que el concepto no sea obligatorio', 'setting:capture.fields'],
    ['agregar una categoría', 'section:workspace:fields'],
    ['cuánto es el itbis', 'section:workspace:taxes'],
    ['borrar el negocio', 'section:workspace:space'],
    ['qué versión tengo', 'section:root:about'],
    ['actualizar', 'section:root:about'],
    ['reportar', 'setting:about.report'],
  ])('«%s», dicho a su manera, también', (query, key) => {
    expect(first(query, ['taxes'])?.key).toBe(key);
  });

  it('«quitar facturas» lleva al módulo, esté puesto o no', () => {
    expect(first('quitar facturas', ['invoices'], [invoices])?.key).toBe('module:invoices');
    expect(first('quitar facturas', [], [invoices])?.key).toBe('module:invoices');
  });

  it('lo de un módulo apagado se encuentra y dice cuál falta', () => {
    const off = index([], [invoices]).find((h) => h.key === 'section:workspace:documents');
    expect(off).toMatchObject({ missing: 'invoices' });
    const on = index(['invoices'], [invoices]).find((h) => h.key === 'section:workspace:documents');
    expect(on).toMatchObject({ missing: null });
  });

  it('un módulo sin nada detrás no se nombra', () => {
    const used = new Set(usedModules(real).map((m) => m.id));
    expect(index().filter((h) => h.kind === 'module').map((h) => h.key)).toEqual([...used].map((id) => `module:${id}`));
    expect(index([], [invoices]).filter((h) => h.kind === 'module').map((h) => h.key)).toContain('module:invoices');
  });

  it('sin espacio solo queda lo de la app', () => {
    const hits = index([], [invoices], false);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.kind !== 'module' && h.section.scope === 'root')).toBe(true);
    expect(groupSections(real.flatMap((f) => f.settingsSections ?? []), false).map((g) => g.id)).not.toContain('space');
  });

  it('cada entrada tiene nombre y sitio escritos', () => {
    for (const hit of index([], [invoices])) {
      expect(hit.label, hit.key).not.toMatch(/^[a-z]+\.[a-z]/);
      expect(hit.path, hit.key).not.toMatch(/^[a-z]+\.[a-z]/);
    }
  });
});
