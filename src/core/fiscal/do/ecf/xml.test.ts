import { describe, expect, it } from 'vitest';
import { child, childrenOf, parseXml, textOf, type XmlProblem } from './xml';
import { cpuNow } from '../../../../test/cpu';

const problem = (text: string): XmlProblem | null => {
  const r = parseXml(text);
  return r.ok ? null : r.error;
};

describe('lector de XML', () => {
  it('lee elementos, atributos, prefijos, CDATA, comentarios y caracteres', () => {
    const r = parseXml(`\uFEFF<?xml version="1.0" encoding="utf-8"?>\r\n<!-- hola -->\n<d:ECF xmlns:d="urn:x" a='1'>
      <A>uno &amp; dos &#233;&#xE9;</A><B/><C id="2" /><A><![CDATA[<3 & 4>]]></A><V>  </V></d:ECF>\n`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.name).toBe('ECF');
    expect(childrenOf(r.value, 'A').map((n) => n.text)).toEqual(['uno & dos éé', '<3 & 4>']);
    expect(textOf(r.value, 'V')).toBeNull();
    expect(textOf(r.value, 'no')).toBeNull();
    expect(child(r.value, 'C')?.children).toEqual([]);
  });

  it.each<[string, string, XmlProblem]>([
    ['vacío', ' \n ', 'empty'],
    ['no es XML', 'hola', 'malformed'],
    ['entidad externa', '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>', 'doctype'],
    ['entidades que se multiplican', '<!DOCTYPE l [<!ENTITY a "ja"><!ENTITY b "&a;&a;&a;">]><l>&b;</l>', 'doctype'],
    ['DTD en otra caja', '<!doctype a><a/>', 'doctype'],
    ['entidad desconocida', '<a>&nbsp;</a>', 'entity'],
    ['entidad con nombre de un método', '<a>&toString;</a>', 'entity'],
    ['& suelto', '<a>Pérez & Hijos</a>', 'entity'],
    ['carácter prohibido', '<a>&#0;</a>', 'entity'],
    ['carácter fuera de rango', '<a>&#x110000;</a>', 'entity'],
    ['sin cerrar', '<a><b></b>', 'malformed'],
    ['cruzado', '<a><b></a></b>', 'malformed'],
    ['dos raíces', '<a/><b/>', 'malformed'],
    ['texto fuera', '<a/>hola', 'malformed'],
    ['atributo sin comillas', '<a b=1/>', 'malformed'],
    ['comentario sin cerrar', '<a><!-- </a>', 'malformed'],
    ['etiqueta sin cerrar', '<a', 'malformed'],
    ['demasiado hondo', '<a>'.repeat(100) + '</a>'.repeat(100), 'too_deep'],
    ['demasiado grande', `<a>${' '.repeat(16_000_001)}</a>`, 'too_large'],
    ['demasiados elementos', `<a>${'<b/>'.repeat(500_001)}</a>`, 'too_many_nodes'],
  ])('rechaza: %s', (_name, text, expected) => {
    expect(problem(text)).toBe(expected);
  });

  it('un archivo cortado en cualquier punto es un error, nunca una excepción', () => {
    const whole = '<?xml version="1.0"?><a x="1"><b>1 &lt; 2</b><![CDATA[z]]><!-- c --><c/></a>';
    expect(problem(whole)).toBeNull();
    for (let i = 0; i < whole.length; i += 1) expect(problem(whole.slice(0, i))).not.toBeNull();
  });

  it('no se atasca con entradas hechas para eso', () => {
    const start = cpuNow();
    problem(`<a${' '.repeat(2_000_000)}x`);
    problem(`<a${' '.repeat(2_000_000)}!></a>`);
    problem(`<a>${'&'.repeat(1_000_000)}</a>`);
    problem(`<a ${'b="1" '.repeat(300_000)}!/>`);
    expect(cpuNow() - start).toBeLessThan(3000);
  });
});
