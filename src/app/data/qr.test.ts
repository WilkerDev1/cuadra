// El lector de QR sin navegador: que lee fotos malas, y que no pide nada fuera.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer';

const require = createRequire(import.meta.url);
const LINK = 'https://ecf.dgii.gov.do/ecf/ConsultaTimbre?RncEmisor=131000009&RncComprador=101000008&ENCF=E310000000451&FechaEmision=05-11-2026&MontoTotal=11800.00&FechaFirma=05-11-2026%2010:00:00&CodigoSeguridad=a%2FB+1x';

const asked: string[] = [];
beforeAll(async () => {
  const wasm = await readFile(require.resolve('zxing-wasm/writer/zxing_writer.wasm'));
  prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer } });
  const own = await readFile(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    asked.push(String(input instanceof Request ? input.url : input));
    return new Response(own, { headers: { 'content-type': 'application/wasm' } });
  });
});
afterAll(() => vi.unstubAllGlobals());

interface Photo { width: number; height: number; data: Uint8ClampedArray }

/** Un papel gris con el código donde se diga: `size` puntos por módulo, girado `angle` grados y con ruido. */
async function photo(text: string, { width = 1200, height = 1600, size = 4, x = 300, y = 900, angle = 0, noise = 0 } = {}): Promise<Photo> {
  const code = await writeBarcode(text, { format: 'QRCode', scale: 1, addQuietZones: false });
  const { data, width: side } = code.symbol;
  const image: Photo = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  let seed = 7;
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const [dx, dy] = [px - x, py - y];
      const col = Math.floor((dx * cos + dy * sin) / size);
      const row = Math.floor((dy * cos - dx * sin) / size);
      const dark = col >= 0 && row >= 0 && col < side && row < side && data[row * side + col] === 0;
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      const level = (dark ? 60 : 205) + (noise === 0 ? 0 : (seed / 2_147_483_648 - 0.5) * noise);
      const at = (py * width + px) * 4;
      image.data.fill(level, at, at + 3);
      image.data[at + 3] = 255;
    }
  }
  return image;
}
const texts = async (image: Photo) => (await import('./qr-engine')).qrTexts({ ...image, colorSpace: 'srgb' } as unknown as ImageData);

describe('el QR de una foto', () => {
  it.each([
    ['derecho', {}],
    ['torcido y con ruido', { angle: 17, noise: 60 }],
    ['de lado', { angle: 90, x: 800 }],
    ['pequeño en una hoja entera', { width: 2400, height: 3200, size: 3, x: 1900, y: 2800 }],
  ])('se lee %s', async (_name, how) => {
    expect(await texts(await photo(LINK, how))).toEqual([LINK]);
  });

  it('una foto sin QR no da nada', async () => {
    expect(await texts({ width: 600, height: 800, data: new Uint8ClampedArray(600 * 800 * 4).fill(200) })).toEqual([]);
  });

  it('solo pide su .wasm, el que viaja con la app', () => {
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/zxing_reader.*\.wasm/);
    expect(asked[0]).not.toMatch(/^https?:|jsdelivr|unpkg/);
  });
});
