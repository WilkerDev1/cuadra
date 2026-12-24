// El lector de códigos QR (zxing, compilado a WebAssembly). Lo cargan el hilo qr.worker.ts y las pruebas; las pantallas
// usan qr.ts. La biblioteca trae escrita la dirección de un servidor de fuera para bajarse su .wasm: aquí se le da
// siempre el nuestro, y qr.test.ts vigila que no pida otra cosa.
import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

prepareZXingModule({ overrides: { locateFile: () => wasmUrl } });

const OPTIONS: ReaderOptions = { formats: ['QRCode'], tryHarder: true, tryRotate: true, tryInvert: true, tryDownscale: true, maxNumberOfSymbols: 8 };

/** El texto de cada QR que se ve, sin repetir. Una factura lleva a veces dos: el del comprobante y el de pagar o seguir. */
export async function qrTexts(image: ImageData): Promise<string[]> {
  const found = await readBarcodes(image, OPTIONS);
  return [...new Set(found.filter((r) => r.isValid && r.text !== '').map((r) => r.text))];
}
