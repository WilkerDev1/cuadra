import { Tag } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { t } from '../../../i18n';
import { commonFor } from '../logic/form';
import { commonLook, tileLook } from './looks';

describe('tileLook', () => {
  it('cada fijo de los que se proponen tiene su icono, sin lista propia', () => {
    const common = [...commonFor('personal'), ...commonFor('negocio')];
    expect(common.filter((c) => commonLook(c.key, t(`upcoming.start.${c.key}`)).icon === Tag)).toEqual([]);
  });
  it('un color a mano, que no tiene tono propio, va en el neutro', () => {
    expect(tileLook({ label: 'Luz', color: '#123456' }).tint).toBe(8);
    expect(tileLook({ label: 'Luz', color: 'tint-3' }).tint).toBe(3);
  });
});
