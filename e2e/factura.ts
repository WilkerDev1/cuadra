// La foto de una factura electrónica inventada: un ticket con su QR, sobre una mesa, algo torcido y con sombra. La pinta
// el propio navegador de la prueba, así que no hay fotos de nadie en el repositorio.
import type { BrowserContext } from '@playwright/test';
import { writeBarcode } from 'zxing-wasm/writer';
import { invoiceLink, SELLER, type Invoice } from '../scripts/gen-facturas';

export { invoiceLink, SELLER, type Invoice };

export interface PhotoOptions {
  /** Otro texto en el QR, o `null` para un ticket sin ninguno. */
  qr?: string | null;
  angle?: number;
  width?: number;
  height?: number;
  /** JPEG para meterla dentro de un PDF, como un escaneo del teléfono. */
  type?: 'png' | 'jpeg';
}

/** La foto. Se pinta en una página aparte, sin red. */
export async function invoicePhoto(context: BrowserContext, invoice: Invoice, { qr = invoiceLink(invoice), angle = -4, width = 1200, height = 1600, type = 'png' }: PhotoOptions = {}): Promise<Buffer> {
  const code = qr === null ? '' : (await writeBarcode(qr, { format: 'QRCode', scale: 3 })).svg;
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width, height });
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>
      body { margin: 0; height: 100vh; display: grid; place-items: center; background: linear-gradient(130deg, #6b5a49, #3d3129); overflow: hidden; }
      main { width: 46%; padding: 40px 34px; rotate: ${angle}deg; background: linear-gradient(100deg, #f4f1ea, #d9d5cb); box-shadow: 0 24px 60px #0009; font: 22px/1.5 "Liberation Mono", monospace; color: #2b2b2b; }
      h1 { font-size: 30px; text-align: center; margin: 0 } p { margin: 0; text-align: center } dl { display: grid; grid-template-columns: 1fr auto; margin: 26px 0; border-block: 2px dashed #888; padding-block: 14px } dd { margin: 0; text-align: right }
      .t { font-weight: bold; font-size: 28px } figure { margin: 24px auto 0; width: 300px } svg { width: 300px; height: 300px; display: block }
    </style><main><h1>ALMACÉN FICTICIO SRL</h1><p>RNC ${invoice.seller ?? SELLER}</p><p>e-NCF ${invoice.voucher}</p><p>${invoice.date ?? '05-11-2026'} 10:21</p>
      <dl><dt>Arroz 50 lb x 4</dt><dd>9,200.00</dd><dt>Aceite caja</dt><dd>1,850.00</dd><dt>Azúcar 25 lb</dt><dd>750.00</dd><dt class="t">TOTAL</dt><dd class="t">${invoice.total}</dd></dl>
      <p>Gracias por su compra</p><figure>${code}</figure></main>`);
    return await page.screenshot({ type });
  } finally {
    await page.close();
  }
}
