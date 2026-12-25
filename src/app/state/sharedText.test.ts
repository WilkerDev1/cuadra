import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_TEXT } from '../../core/quicktext/limits';
import { clearSharedText, collectShared, deliverSharedFile, deliverSharedText, looksLikeList, MAX_SHARED_TEXT, sharedPath, peekSharedText, receiveSharedText, SHARED_CACHE, shareThrough, trimSharedText } from './sharedText';

function fakeWindow(href: string, broken = false) {
  const data = new Map<string, string>();
  const fail = () => {
    throw new Error('sin almacenamiento');
  };
  const win = {
    location: { href },
    history: { replaceState: (_: unknown, __: string, url: string) => void (win.location.href = url) },
    sessionStorage: broken
      ? { getItem: fail, setItem: fail, removeItem: fail }
      : { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) },
  };
  return { win: win as unknown as Window, data, href: () => win.location.href };
}

afterEach(() => clearSharedText(fakeWindow('https://x.test/').win));

describe('texto compartido', () => {
  it('sale de la dirección y espera', () => {
    const f = fakeWindow('https://x.test/app/?texto=pagu%C3%A9+300%0Aluz&titulo=Nota');
    receiveSharedText(f.win);
    expect(f.href()).toBe('https://x.test/app/#/compartir');
    expect(peekSharedText(f.win)).toBe('pagué 300\nluz');
    clearSharedText(f.win);
    expect(peekSharedText(f.win)).toBeNull();
    expect(f.data.size).toBe(0);
  });
  it('sin texto usa el título; sin nada, solo limpia', () => {
    const a = fakeWindow('https://x.test/?titulo=luz+300&texto=');
    receiveSharedText(a.win);
    expect(peekSharedText(a.win)).toBe('luz 300');
    clearSharedText(a.win);
    const b = fakeWindow('https://x.test/?titulo=&texto=+&otro=1');
    receiveSharedText(b.win);
    expect(b.href()).toBe('https://x.test/?otro=1');
    expect(peekSharedText(b.win)).toBeNull();
  });
  it('una dirección normal no se toca', () => {
    const f = fakeWindow('https://x.test/#/e/1?texto=no');
    receiveSharedText(f.win);
    expect(f.href()).toBe('https://x.test/#/e/1?texto=no');
  });
  it('sin sessionStorage queda en memoria; con ella sobrevive a una recarga', () => {
    const f = fakeWindow('https://x.test/?texto=luz', true);
    receiveSharedText(f.win);
    expect(peekSharedText(f.win)).toBe('luz');
    clearSharedText(f.win);
    const g = fakeWindow('https://x.test/#/compartir');
    g.data.set('cuadra.shared', 'agua 200');
    expect(peekSharedText(g.win)).toBe('agua 200');
  });
  it('la app de Android lo entrega sin pasar por la dirección', () => {
    const f = fakeWindow('https://x.test/');
    deliverSharedText('   ', f.win);
    expect(f.win.location.hash).toBeUndefined();
    deliverSharedText(' luz & agua, 50% ', f.win);
    expect(peekSharedText(f.win)).toBe('luz & agua, 50%');
    expect(f.data.get('cuadra.shared')).toBe('luz & agua, 50%');
    expect(f.win.location.hash).toBe('/compartir');
  });
  it('con la app en marcha va por su router, que pregunta antes de dejar algo a medias', async () => {
    const f = fakeWindow('https://x.test/');
    const went: string[] = [];
    const stop = shareThrough((path) => went.push(path));
    deliverSharedText('luz 300', f.win);
    // Dos seguidos sin haber llegado a abrir el primero: se abre el último y se dice que había otro.
    deliverSharedFile({ file: new File(['a'], 'uno.csv'), more: 0 }, f.win);
    deliverSharedFile({ file: new File(['b'], 'dos.csv'), more: 0 }, f.win);
    expect(went).toEqual(['/compartir', '/compartir', '/compartir']);
    expect(f.win.location.hash).toBeUndefined();
    expect(await collectShared(f.win)).toMatchObject({ file: { file: { name: 'dos.csv' }, more: 1 } });
    stop();
    deliverSharedText('luz 300', f.win);
    expect(f.win.location.hash).toBe('/compartir');
  });
});

/** El service worker de verdad, con una caché de mentira. */
function worker(broken = false, maxFile?: number) {
  const boxes = new Map<string, Map<string, Response>>();
  const caches = {
    has: async (name: string) => boxes.has(name),
    delete: async (name: string) => boxes.delete(name),
    open: async (name: string) => {
      if (broken) throw new Error('sin espacio');
      const box = boxes.get(name) ?? new Map<string, Response>();
      boxes.set(name, box);
      return {
        put: async (url: string, response: Response) => void box.set(url, response),
        keys: async () => [...box.keys()].map((url) => ({ url })),
        match: async (request: { url: string }) => box.get(request.url),
      };
    },
  } as unknown as CacheStorage;
  let listener: (event: unknown) => void = () => undefined;
  const self = { registration: { scope: 'https://x.test/app/' }, addEventListener: (_: string, fn: typeof listener) => void (listener = fn) };
  const code = readFileSync('public/compartir-sw.js', 'utf8');
  // El tope real son 200 MB: para probarlo se baja.
  new Function('self', 'caches', maxFile === undefined ? code : code.replace('200 * 1024 * 1024', String(maxFile)))(self, caches);
  const send = async (url: string, init: RequestInit, request: unknown = new Request(url, init)) => {
    let answer: Promise<Response> | undefined;
    listener({ request, respondWith: (r: Promise<Response>) => void (answer = r) });
    return answer === undefined ? null : (await answer).headers.get('location');
  };
  const share = (parts: Record<string, string | File | File[]>) => {
    const body = new FormData();
    for (const [name, value] of Object.entries(parts)) for (const v of [value].flat()) body.append(name, v);
    return send('https://x.test/app/compartir', { method: 'POST', body });
  };
  return { caches, boxes, send, share };
}

describe('lo compartido por POST', () => {
  it('un archivo espera en el equipo con su nombre, se recoge una vez y no queda copia', async () => {
    const sw = worker();
    const to = await sw.share({ titulo: '', archivos: [new File(['a;b'], 'ventas ñ.csv', { type: 'text/csv' }), new File(['x'], 'otro.csv')] });
    expect(to).toBe('https://x.test/app/?compartido=1');
    const f = fakeWindow(to!);
    receiveSharedText(f.win, sw.caches);
    expect(f.href()).toBe('https://x.test/app/#/compartir');
    const shared = await collectShared(f.win, sw.caches);
    expect(shared).toMatchObject({ file: { more: 1, file: { name: 'ventas ñ.csv', type: 'text/csv' } } });
    expect(await (shared as { file: { file: File } }).file.file.text()).toBe('a;b');
    expect(sw.boxes.has(SHARED_CACHE)).toBe(false);
    expect(await collectShared(f.win, sw.caches)).toBeNull();
  });
  it('un texto llega igual y espera a que lo lean', async () => {
    const sw = worker();
    const f = fakeWindow((await sw.share({ titulo: 'Nota', texto: 'luz 300' }))!);
    receiveSharedText(f.win, sw.caches);
    expect(await collectShared(f.win, sw.caches)).toEqual({ text: 'luz 300' });
    expect(peekSharedText(f.win)).toBe('luz 300');
  });
  it('si no se pudo guardar, se dice; sin nada, se abre la app y ya', async () => {
    const f = fakeWindow((await worker(true).share({ texto: 'luz 300' }))!);
    receiveSharedText(f.win);
    expect(await collectShared(f.win)).toEqual({ failed: 'read' });
    expect(await collectShared(f.win)).toBeNull();
    const g = fakeWindow((await worker().share({ texto: ' ' }))!);
    receiveSharedText(g.win);
    expect(g.href()).toBe('https://x.test/app/');
  });
  it('lo demás no es suyo', async () => {
    const sw = worker();
    expect(await sw.send('https://x.test/app/compartir', {})).toBeNull();
    expect(await sw.send('https://x.test/otra', { method: 'POST', body: 'x' })).toBeNull();
  });
  it('lo que nadie abrió se borra al arrancar de forma normal', async () => {
    const sw = worker();
    await sw.share({ texto: 'luz 300' });
    receiveSharedText(fakeWindow('https://x.test/app/#/compartir').win, sw.caches);
    expect(sw.boxes.size).toBe(1);
    receiveSharedText(fakeWindow('https://x.test/app/#/e/1').win, sw.caches);
    expect(sw.boxes.size).toBe(0);
  });
  it('Android lo entrega en memoria, o dice que no pudo', async () => {
    const f = fakeWindow('https://x.test/');
    const file = new File(['x'], 'a.csv');
    deliverSharedFile({ file, more: 0 }, f.win);
    expect(f.win.location.hash).toBe('/compartir');
    expect(await collectShared(f.win)).toEqual({ file: { file, more: 0 } });
    deliverSharedFile(null, f.win);
    expect(await collectShared(f.win)).toEqual({ failed: 'read' });
    deliverSharedFile('big', f.win);
    expect(await collectShared(f.win)).toEqual({ failed: 'big' });
  });
  it.each([
    ['solo: se entrega y Traer dice que no trae nada', { archivos: [new File([], 'vacio.csv')] }, { file: { file: { name: 'vacio.csv', size: 0 } } }],
    ['junto a otro: gana el que trae algo', { archivos: [new File([], 'vacio.csv'), new File(['a'], 'lleno.csv')] }, { file: { file: { name: 'lleno.csv' } } }],
    ['junto a un texto: gana el texto', { archivos: [new File([], 'vacio.csv')], texto: 'luz 300' }, { text: 'luz 300' }],
  ])('un archivo vacío %s', async (_, parts, expected) => {
    const sw = worker();
    const f = fakeWindow((await sw.share(parts))!);
    receiveSharedText(f.win, sw.caches);
    expect(await collectShared(f.win, sw.caches)).toMatchObject(expected);
  });
  it('un archivo sin nombre pero con algo dentro se entrega', async () => {
    const sw = worker();
    // El formulario sin serializar: Node, al leer el cuerpo, convierte en texto un archivo sin nombre.
    const form = new FormData();
    form.append('archivos', new File(['a'], ''));
    const url = 'https://x.test/app/compartir';
    const f = fakeWindow((await sw.send(url, {}, { method: 'POST', url, formData: async () => form }))!);
    receiveSharedText(f.win, sw.caches);
    expect(await collectShared(f.win, sw.caches)).toMatchObject({ file: { file: { size: 1 } } });
  });
  it('un archivo por encima del tope dice que es enorme', async () => {
    const sw = worker(false, 3);
    const f = fakeWindow((await sw.share({ archivos: [new File(['1234'], 'todo.csv')] }))!);
    receiveSharedText(f.win, sw.caches);
    expect(await collectShared(f.win, sw.caches)).toEqual({ failed: 'big' });
  });

  const long = `${'3 junio gasolina 1,500\n'.repeat(30_000)}`;
  it.each([
    ['por POST', async () => {
      const sw = worker();
      const f = fakeWindow((await sw.share({ texto: long }))!);
      receiveSharedText(f.win, sw.caches);
      return { win: f.win, caches: sw.caches };
    }],
    ['en la dirección', async () => {
      const f = fakeWindow(`https://x.test/?texto=${encodeURIComponent(long)}`);
      receiveSharedText(f.win, worker().caches);
      return { win: f.win, caches: worker().caches };
    }],
    ['desde Android', async () => {
      const f = fakeWindow('https://x.test/');
      deliverSharedText(long.slice(0, MAX_SHARED_TEXT + 1), f.win);
      expect(f.win.location.hash).toBe('/compartir');
      return { win: f.win, caches: worker().caches };
    }],
  ])('un texto que no cabe entero (%s) no se corta: se dice', async (_, arrive) => {
    const { win, caches } = await arrive();
    expect(await collectShared(win, caches)).toEqual({ failed: 'long' });
    expect(peekSharedText(win)).toBeNull();
    expect(await collectShared(win, caches)).toBeNull();
  });
});

describe('a dónde va un archivo', () => {
  it.each([
    ['factura.jpg', 'image/jpeg', '/e/w/nuevo'],
    ['IMG_0012.HEIC', '', '/e/w/nuevo'],
    ['foto.png', 'application/octet-stream', '/e/w/nuevo'],
    ['estado.pdf', 'application/pdf', '/e/w/importar'],
    ['ventas.csv', 'text/csv', '/e/w/importar'],
    ['banco.ofx', 'application/octet-stream', '/e/w/importar'],
  ])('%s (%s)', (name, type, path) => expect(sharedPath('w', { name, type })).toBe(path));
  it('sin ningún libro todavía', () => {
    expect(sharedPath(null, { name: 'copia.cuadra', type: '' })).toBe('/respaldo');
    expect(sharedPath(null, { name: 'factura.jpg', type: 'image/jpeg' })).toBe('/');
  });
});

describe('a dónde va un texto', () => {
  it('una lista o una tabla se distinguen de una frase', () => {
    for (const list of ['hielo 300\npan 200\nagua 50', 'fecha\tmonto\n1/2\t300', 'Gastos de ayer\nhielo 300\npan 200\nagua 50']) expect(looksLikeList(list), list).toBe(true);
    for (const one of ['pagué 300 de luz', 'pagué 300\nluz', 'Hola\ncómo estás\nte debo 300']) expect(looksLikeList(one), one).toBe(false);
  });
  it('al formulario va recortado', () => {
    const f = fakeWindow('https://x.test/');
    deliverSharedText('a'.repeat(MAX_TEXT + 5), f.win);
    expect(peekSharedText(f.win)).toHaveLength(MAX_TEXT + 5);
    trimSharedText(f.win);
    expect(peekSharedText(f.win)).toHaveLength(MAX_TEXT);
  });
});
