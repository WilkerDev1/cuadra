// Lector de XML mínimo para comprobantes electrónicos. Propio, porque en las pruebas y en un worker no hay DOMParser y
// una biblioteca completa trae lo que aquí sobra: entidades, DTD y espacios de nombres. El archivo viene de fuera, así
// que lo que un e-CF no necesita se rechaza en vez de interpretarse.
import { err, ok, type Result } from '../../../result';

export interface XmlNode {
  /** Sin prefijo de espacio de nombres. */
  name: string;
  children: XmlNode[];
  text: string;
}
export type XmlProblem =
  | 'empty'
  | 'too_large'
  | 'too_deep'
  | 'too_many_nodes'
  | 'doctype' // DTD: de ahí salen las entidades externas y las que se multiplican
  | 'entity' // entidad que no es una de las cinco del estándar ni un carácter
  | 'malformed';

/** Una factura de consumo llega a 10,000 líneas. */
const MAX_CHARS = 16_000_000;
const MAX_DEPTH = 32;
const MAX_NODES = 500_000;

const NAMED: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const NAME = /^[A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?$/;
/** Nombre y atributos con comillas. No retrocede: cada trozo empieza por un carácter distinto. */
const ATTRIBUTES = /^(?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*$/;

class XmlError extends Error {
  constructor(readonly problem: XmlProblem) {
    super(problem);
  }
}

function decode(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&([^;&]{0,12})(;?)/g, (_all, body: string, end: string) => {
    const char = /^#(?:x([0-9a-fA-F]{1,6})|(\d{1,7}))$/.exec(body);
    if (end === '') throw new XmlError('entity');
    if (char) {
      const code = char[1] !== undefined ? parseInt(char[1], 16) : Number(char[2]);
      const allowed = code === 9 || code === 10 || code === 13 || (code >= 0x20 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff));
      if (!allowed) throw new XmlError('entity');
      return String.fromCodePoint(code);
    }
    const known = Object.hasOwn(NAMED, body) ? NAMED[body] : undefined;
    if (known === undefined) throw new XmlError('entity');
    return known;
  });
}

function read(source: string): XmlNode {
  const top: XmlNode = { name: '', children: [], text: '' };
  const stack: Array<{ node: XmlNode; raw: string }> = [{ node: top, raw: '' }];
  let nodes = 0;
  let at = 0;
  const until = (mark: string, from: number): number => {
    const end = source.indexOf(mark, from);
    if (end < 0) throw new XmlError('malformed');
    return end;
  };
  while (at < source.length) {
    const open = source.indexOf('<', at);
    const parent = stack[stack.length - 1]!;
    const text = source.slice(at, open < 0 ? source.length : open);
    if (text !== '') {
      if (stack.length === 1 && text.trim() !== '') throw new XmlError('malformed');
      parent.node.text += decode(text);
    }
    if (open < 0) break;
    if (source.startsWith('<!--', open)) {
      at = until('-->', open + 4) + 3;
    } else if (source.startsWith('<![CDATA[', open)) {
      if (stack.length === 1) throw new XmlError('malformed');
      const end = until(']]>', open + 9);
      parent.node.text += source.slice(open + 9, end);
      at = end + 3;
    } else if (source.startsWith('<?', open)) {
      at = until('?>', open + 2) + 2;
    } else if (source.startsWith('<!', open)) {
      throw new XmlError('doctype');
    } else if (source.startsWith('</', open)) {
      const end = until('>', open + 2);
      if (stack.length === 1 || source.slice(open + 2, end).trimEnd() !== parent.raw) throw new XmlError('malformed');
      stack.pop();
      at = end + 1;
    } else {
      // Un «>» dentro de un atributo es legal, pero ningún e-CF lo lleva: ahí el nombre o los atributos no cierran.
      const end = until('>', open + 1);
      const empty = source[end - 1] === '/';
      const tag = source.slice(open + 1, empty ? end - 1 : end);
      const space = tag.search(/\s/);
      const raw = space < 0 ? tag : tag.slice(0, space);
      if (raw.length > 200 || !NAME.test(raw) || (space >= 0 && !ATTRIBUTES.test(tag.slice(space)))) throw new XmlError('malformed');
      if (stack.length === 1 && top.children.length > 0) throw new XmlError('malformed');
      if (++nodes > MAX_NODES) throw new XmlError('too_many_nodes');
      const node: XmlNode = { name: raw.slice(raw.indexOf(':') + 1), children: [], text: '' };
      parent.node.children.push(node);
      if (!empty) {
        if (stack.length > MAX_DEPTH) throw new XmlError('too_deep');
        stack.push({ node, raw });
      }
      at = end + 1;
    }
  }
  const root = top.children[0];
  if (root === undefined || stack.length !== 1) throw new XmlError('malformed');
  return root;
}

export function parseXml(text: string): Result<XmlNode, XmlProblem> {
  if (text.length > MAX_CHARS) return err('too_large');
  const source = text.replace(/^\uFEFF/, '');
  if (source.trim() === '') return err('empty');
  try {
    return ok(read(source));
  } catch (e) {
    if (e instanceof XmlError) return err(e.problem);
    throw e;
  }
}

/** El único hijo con ese nombre. null si no está; el primero si se repite. */
export const child = (node: XmlNode | null, name: string): XmlNode | null => node?.children.find((c) => c.name === name) ?? null;
export const childrenOf = (node: XmlNode | null, name: string): XmlNode[] => node?.children.filter((c) => c.name === name) ?? [];
/** Texto sin espacios de más. null si falta o está vacío. */
export function textOf(node: XmlNode | null, name: string): string | null {
  const text = child(node, name)?.text.replace(/\s+/g, ' ').trim();
  return text === undefined || text === '' ? null : text;
}
