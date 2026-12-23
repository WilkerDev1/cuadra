import { describe, expect, it } from 'vitest';
import { ecfAmount, ecfDate, parseEcfUrl, parseEcfXml, type EcfDocument, type EcfProblem } from './document';
import { ecfDraft, type EcfContext, type PurchaseDraft, type SaleDraft } from './draft';

// RNC, cédulas, nombres y números inventados. La forma es la del Formato de e-CF 1.0 y sus XSD.
const OWN = '999000004';
const OTHER = '999000012';
const PERSON = '99900000011';

interface Options {
  type?: string;
  voucher?: string;
  issuer?: string;
  buyer?: string | null;
  date?: string;
  id?: string;
  totals?: string;
  items?: string;
  tail?: string;
}
const TOTALS =
  '<MontoGravadoTotal>10000.00</MontoGravadoTotal><MontoGravadoI1>10000.00</MontoGravadoI1><ITBIS1>18</ITBIS1><TotalITBIS>1800.00</TotalITBIS><TotalITBIS1>1800.00</TotalITBIS1><MontoTotal>11800.00</MontoTotal>';
const item = (amount: string, kind: 1 | 2 = 1, billing = 1, n = 1) =>
  `<Item><NumeroLinea>${n}</NumeroLinea><IndicadorFacturacion>${billing}</IndicadorFacturacion><NombreItem>Artículo de ejemplo ${n}</NombreItem><IndicadorBienoServicio>${kind}</IndicadorBienoServicio><CantidadItem>1</CantidadItem><PrecioUnitarioItem>${amount}</PrecioUnitarioItem><MontoItem>${amount}</MontoItem></Item>`;
const xml = (o: Options = {}): string => {
  const type = o.type ?? '31';
  const buyer = o.buyer === undefined ? OWN : o.buyer;
  return `<?xml version="1.0" encoding="utf-8"?><ECF xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><Encabezado><Version>1.0</Version><IdDoc><TipoeCF>${type}</TipoeCF><eNCF>${o.voucher ?? `E${type}0000000001`}</eNCF>${o.id ?? '<FechaVencimientoSecuencia>31-12-2027</FechaVencimientoSecuencia><TipoIngresos>01</TipoIngresos><TipoPago>1</TipoPago>'}</IdDoc><Emisor><RNCEmisor>${o.issuer ?? OTHER}</RNCEmisor><RazonSocialEmisor>Proveedor Ficticio &amp; Asociados</RazonSocialEmisor><DireccionEmisor>Calle Ejemplo 1</DireccionEmisor><FechaEmision>${o.date ?? '05-11-2026'}</FechaEmision></Emisor>${buyer === null ? '' : `<Comprador><RNCComprador>${buyer}</RNCComprador><RazonSocialComprador>Comprador Ficticio</RazonSocialComprador></Comprador>`}<Totales>${o.totals ?? TOTALS}</Totales></Encabezado><DetallesItems>${o.items ?? item('10000.00')}</DetallesItems>${o.tail ?? ''}<FechaHoraFirma>05-11-2026 10:00:00</FechaHoraFirma><Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><SignatureValue>AAAA</SignatureValue></Signature></ECF>`;
};
const context: EcfContext = { own: { kind: 'rnc', value: OWN }, today: '2026-12-10' };
const read = (text: string): EcfDocument => {
  const r = parseEcfXml(text);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};
const purchase = (o: Options, more: Partial<EcfContext> = {}): PurchaseDraft => {
  const d = ecfDraft(read(xml(o)), { ...context, ...more });
  if (d.direction !== 'purchase') throw new Error('se esperaba una compra');
  return d;
};
const sale = (o: Options): SaleDraft => {
  const d = ecfDraft(read(xml({ issuer: OWN, buyer: OTHER, ...o })), context);
  if (d.direction !== 'sale') throw new Error('se esperaba una venta');
  return d;
};
const exempt = '<MontoExento>10000.00</MontoExento><MontoTotal>10000.00</MontoTotal>';

describe('e-CF en XML', () => {
  it('lee una factura de crédito fiscal entera', () => {
    expect(read(xml())).toMatchObject({
      detail: 'xml',
      type: '31',
      voucher: 'E310000000001',
      issuer: { kind: 'rnc', value: OTHER },
      issuerName: 'Proveedor Ficticio & Asociados',
      buyer: { kind: 'rnc', value: OWN },
      date: '2026-11-05',
      sequenceUntil: '2027-12-31',
      incomeType: 1,
      taxedMinor: { general: 1_000_000, reduced: 0, zero: 0 },
      vatMinor: 180_000,
      totalMinor: 1_180_000,
      goodsMinor: 1_000_000,
      servicesMinor: 0,
      firstItem: 'Artículo de ejemplo 1',
      estimated: [],
      issues: [],
    });
  });

  it('separa propina, selectivo y otros impuestos', () => {
    const d = read(
      xml({
        totals: `<MontoGravadoTotal>1000.00</MontoGravadoTotal><MontoGravadoI1>1000.00</MontoGravadoI1><TotalITBIS>180.00</TotalITBIS><MontoImpuestoAdicional>270.00</MontoImpuestoAdicional><ImpuestosAdicionales>
          <ImpuestoAdicional><TipoImpuesto>001</TipoImpuesto><TasaImpuestoAdicional>10</TasaImpuestoAdicional><OtrosImpuestosAdicionales>100.00</OtrosImpuestosAdicionales></ImpuestoAdicional>
          <ImpuestoAdicional><TipoImpuesto>002</TipoImpuesto><TasaImpuestoAdicional>2</TasaImpuestoAdicional><OtrosImpuestosAdicionales>20.00</OtrosImpuestosAdicionales></ImpuestoAdicional>
          <ImpuestoAdicional><TipoImpuesto>006</TipoImpuesto><TasaImpuestoAdicional>1</TasaImpuestoAdicional><MontoImpuestoSelectivoConsumoEspecifico>50.00</MontoImpuestoSelectivoConsumoEspecifico></ImpuestoAdicional>
          <ImpuestoAdicional><TipoImpuesto>023</TipoImpuesto><TasaImpuestoAdicional>10</TasaImpuestoAdicional><MontoImpuestoSelectivoConsumoAdvalorem>100.00</MontoImpuestoSelectivoConsumoAdvalorem></ImpuestoAdicional>
        </ImpuestosAdicionales><MontoTotal>1450.00</MontoTotal>`,
        items: item('1000.00'),
      }),
    );
    expect(d).toMatchObject({ tipMinor: 10_000, otherTaxesMinor: 2_000, selectiveMinor: 15_000, totalMinor: 145_000, issues: [] });
  });

  it('reparte bienes y servicios, también con el ITBIS dentro del precio y con descuento global', () => {
    const split = (o: Options) => {
      const d = read(xml(o));
      return [d.goodsMinor, d.servicesMinor, d.issues];
    };
    expect(split({ items: item('4000.00', 1) + item('6000.00', 2, 1, 2) })).toEqual([400_000, 600_000, []]);
    expect(split({ id: '<IndicadorMontoGravado>1</IndicadorMontoGravado>', items: item('4720.00', 1) + item('7080.00', 2, 1, 2) })).toEqual([400_000, 600_000, []]);
    expect(split({ items: item('8000.00', 1) + item('12000.00', 2, 1, 2), tail: '<DescuentosORecargos/>' })).toEqual([400_000, 600_000, []]);
    expect(split({ items: item('10000.00', 1) + item('500.00', 2, 0, 2) })).toEqual([1_000_000, 0, []]);
  });

  it('dice cuando el total o las líneas no suman', () => {
    expect(read(xml({ totals: TOTALS.replace('11800.00', '12800.00') })).issues).toEqual(['total_mismatch']);
    expect(read(xml({ items: item('9000.00') })).issues).toEqual(['lines_mismatch']);
    expect(read(xml({ type: '34' })).issues).toEqual(['reference_missing']);
  });

  it('el monto no facturable no cuenta y puede ser negativo', () => {
    expect(read(xml({ totals: `${TOTALS}<MontoNoFacturable>-50.00</MontoNoFacturable>` }))).toMatchObject({ nonBillableMinor: -5_000, issues: [] });
  });

  it('lee el resumen de una factura de consumo', () => {
    const text = `<RFCE><Encabezado><Version>1.0</Version><IdDoc><TipoeCF>32</TipoeCF><eNCF>E320000000009</eNCF><TipoIngresos>01</TipoIngresos><TipoPago>1</TipoPago></IdDoc><Emisor><RNCEmisor>${OTHER}</RNCEmisor><RazonSocialEmisor>Colmado Ficticio</RazonSocialEmisor><FechaEmision>5-1-2026</FechaEmision></Emisor><Totales>${TOTALS}</Totales><CodigoSeguridadeCF>a/B+1x</CodigoSeguridadeCF></Encabezado></RFCE>`;
    expect(read(text)).toMatchObject({ detail: 'summary', type: '32', date: '2026-01-05', securityCode: 'a/B+1x', goodsMinor: 1_000_000, estimated: ['split'] });
  });

  it.each<[string, string, EcfProblem]>([
    ['entidades', '<!DOCTYPE ECF><ECF/>', { reason: 'xml', xml: 'doctype' }],
    ['otro XML', '<Factura/>', { reason: 'not_ecf' }],
    ['vacío por dentro', '<ECF/>', { reason: 'missing', field: 'Encabezado' }],
    ['sin emisor', xml().replace(/<RNCEmisor>.*?<\/RNCEmisor>/, ''), { reason: 'missing', field: 'RNCEmisor' }],
    ['sin total', xml().replace(/<MontoTotal>.*?<\/MontoTotal>/, ''), { reason: 'missing', field: 'MontoTotal' }],
    ['sin fecha', xml().replace(/<FechaEmision>.*?<\/FechaEmision>/, ''), { reason: 'missing', field: 'FechaEmision' }],
    ['fecha imposible', xml({ date: '31-02-2026' }), { reason: 'invalid', field: 'FechaEmision' }],
    ['e-NCF corto', xml({ voucher: 'E3100001' }), { reason: 'invalid', field: 'eNCF' }],
    ['serie B', xml({ voucher: 'B0100000001' }), { reason: 'invalid', field: 'eNCF' }],
    ['tipo que no es el del número', xml({ voucher: 'E320000000001' }), { reason: 'invalid', field: 'TipoeCF' }],
    ['RNC con letras', xml({ issuer: '99900A012' }), { reason: 'invalid', field: 'RNCEmisor' }],
    ['total con comas', xml({ totals: '<MontoTotal>11,800.00</MontoTotal>' }), { reason: 'invalid', field: 'MontoTotal' }],
    ['total negativo', xml({ totals: '<MontoTotal>-1.00</MontoTotal>' }), { reason: 'invalid', field: 'MontoTotal' }],
    ['total enorme', xml({ totals: '<MontoTotal>9999999999999999.99</MontoTotal>' }), { reason: 'invalid', field: 'MontoTotal' }],
  ])('rechaza: %s', (_name, text, error) => {
    expect(parseEcfXml(text)).toEqual({ ok: false, error });
  });

  it('más de 10,000 líneas: las cuenta y avisa', () => {
    const d = read(xml({ items: item('1.00').repeat(10_001) }));
    expect(d.lines).toBe(10_001);
    expect(d.issues).toContain('too_many_items');
  });
});

describe('montos y fechas del formato', () => {
  it.each([
    ['0', 0],
    ['1250.5', 125_050],
    ['1250.05', 125_005],
    ['-3.10', -310],
    ['1.234', null],
    ['1e5', null],
    ['', null],
    [' 1', null],
  ])('%j → %j', (text, minor) => {
    expect(ecfAmount(text)).toBe(minor);
  });
  it('fechas de día y mes con una o dos cifras', () => {
    expect([ecfDate('5-1-2026'), ecfDate('05-01-2026 10:00:00'), ecfDate('2026-01-05'), ecfDate('32-01-2026')]).toEqual(['2026-01-05', '2026-01-05', null, null]);
  });
});

describe('borrador', () => {
  // [tipo, opciones, dirección]: el libro es OWN.
  it.each<[string, string, Options, 'purchase' | 'sale']>([
    ['31', 'recibida', {}, 'purchase'],
    ['31', 'emitida', { issuer: OWN, buyer: OTHER }, 'sale'],
    ['32', 'recibida', { buyer: null }, 'purchase'],
    ['32', 'emitida', { issuer: OWN, buyer: null }, 'sale'],
    ['33', 'recibida', {}, 'purchase'],
    ['34', 'emitida', { issuer: OWN, buyer: OTHER }, 'sale'],
    ['41', 'emitida: le compré a alguien sin registro', { issuer: OWN, buyer: PERSON }, 'purchase'],
    ['41', 'a mi nombre: quien vendió soy yo', {}, 'sale'],
    ['43', 'emitida: gasto menor', { issuer: OWN, buyer: null, totals: exempt }, 'purchase'],
    ['44', 'emitida', { issuer: OWN, buyer: OTHER, totals: exempt }, 'sale'],
    ['45', 'emitida', { issuer: OWN, buyer: OTHER }, 'sale'],
    ['46', 'emitida', { issuer: OWN, buyer: null }, 'sale'],
    ['47', 'emitida: pago al exterior', { issuer: OWN, buyer: null, totals: exempt }, 'purchase'],
  ])('un %s %s', (type, _name, options, direction) => {
    expect(ecfDraft(read(xml({ type, ...options })), context).direction).toBe(direction);
  });

  it('una compra lista para el 606', () => {
    expect(purchase({ id: '<TipoPago>2</TipoPago>' })).toMatchObject({
      counterparty: { taxId: { value: OTHER }, name: 'Proveedor Ficticio & Asociados' },
      supplier: { value: OTHER },
      voucher: 'E310000000001',
      goodsMinor: 1_000_000,
      vatMinor: 180_000,
      vatToCostMinor: 0,
      credit: 'yes',
      paymentMethod: 4,
      warnings: [],
    });
  });

  it('compras propias: en el 41 vende el «comprador»; en el 43 y el 47, el 606 lleva el RNC propio', () => {
    const totals = `${TOTALS}<TotalITBISRetenido>1800.00</TotalITBISRetenido><TotalISRRetencion>300.00</TotalISRRetencion>`;
    expect(purchase({ type: '41', issuer: OWN, buyer: PERSON, totals })).toMatchObject({
      supplier: { kind: 'cedula', value: PERSON },
      counterparty: { taxId: { value: PERSON } },
      vatWithheldMinor: 180_000,
      isrWithheldMinor: 30_000,
      warnings: [],
    });
    expect(purchase({ type: '43', issuer: OWN, buyer: null, totals: exempt })).toMatchObject({ supplier: { value: OWN }, counterparty: { taxId: null }, warnings: [] });
  });

  it('el consumo no da crédito: su ITBIS se propone como costo', () => {
    expect(purchase({ type: '32', buyer: null })).toMatchObject({ credit: 'no', vatToCostMinor: 180_000, warnings: ['buyer_missing', 'no_credit'] });
  });

  it.each<[string, Options, Partial<EcfContext>, string]>([
    ['a nombre de otro', { buyer: '999000022' }, {}, 'buyer_other'],
    ['gasto menor de otro', { type: '43', buyer: null, totals: exempt }, {}, 'buyer_other'],
    ['ya está', {}, { isKnown: (issuer, voucher) => issuer.value === OTHER && voucher === 'E310000000001' }, 'duplicate'],
    ['libro sin RNC', {}, { own: null }, 'own_unknown'],
    ['fecha futura', { date: '11-12-2026' }, {}, 'date_future'],
    ['secuencia vencida', { id: '<FechaVencimientoSecuencia>31-10-2026</FechaVencimientoSecuencia>' }, {}, 'sequence_expired'],
    ['dígito verificador del emisor', { issuer: '999000013' }, {}, 'issuer_digit'],
    ['total que no suma', { totals: TOTALS.replace('11800.00', '11000.00') }, {}, 'total_mismatch'],
    ['ITBIS que no es el 18 %', { totals: TOTALS.replace('>1800.00</TotalITBIS>', '>1500.00</TotalITBIS>').replace('11800.00', '11500.00') }, {}, 'vat_unusual'],
  ])('avisa: %s', (_name, options, more, warning) => {
    expect(purchase(options, more).warnings).toEqual([warning]);
  });

  it('avisa de la moneda original', () => {
    const text = xml().replace('</Totales>', '</Totales><OtraMoneda><TipoMoneda>USD</TipoMoneda><TipoCambio>60.5000</TipoCambio></OtraMoneda>');
    expect(read(text).currency).toEqual({ code: 'USD', rate: '60.5000' });
    expect(ecfDraft(read(text), context).warnings).toEqual(['foreign_currency']);
  });

  const paid = (...list: Array<[number, string]>) => `<TipoPago>1</TipoPago><TablaFormasPago>${list.map(([c, v]) => `<FormaDePago><FormaPago>${c}</FormaPago><MontoPago>${v}</MontoPago></FormaDePago>`).join('')}</TablaFormasPago>`;
  it.each<[string, string, number | null]>([
    ['efectivo', paid([1, '11800.00']), 1],
    ['permuta: 6 en el e-CF, 05 en el 606', paid([6, '11800.00']), 5],
    ['nota de crédito: 7 en el e-CF, 06 en el 606', paid([7, '11800.00']), 6],
    ['dos formas: mixto', paid([1, '1800.00'], [3, '10000.00']), 7],
    ['otras: no se sabe', paid([8, '11800.00']), null],
    ['a crédito', '<TipoPago>2</TipoPago>', 4],
    ['contado sin decir cómo', '<TipoPago>1</TipoPago>', null],
  ])('forma de pago del 606: %s', (_name, id, code) => {
    expect(purchase({ id }).paymentMethod).toBe(code);
  });

  it('una venta trae cobros, tipo de ingreso y cómo entra en el IT-1', () => {
    expect(sale({ id: `<TipoIngresos>04</TipoIngresos>${paid([1, '1800.00'], [2, '10000.00'])}` })).toMatchObject({
      counterparty: { taxId: { value: OTHER } },
      incomeType: 4,
      baseMinor: 1_000_000,
      collected: { cash: 180_000, transfer: 1_000_000 },
      treatments: { general: 1_000_000 },
      warnings: [],
    });
    expect(sale({ id: paid([1, '100.00']) }).warnings).toEqual(['payments_mismatch']);
    expect(sale({ type: '44', totals: exempt, items: item('10000.00', 1, 4) }).treatments).toEqual({ exempt_buyer: 1_000_000 });
    const zero = '<MontoGravadoTotal>10000.00</MontoGravadoTotal><MontoGravadoI3>10000.00</MontoGravadoI3><TotalITBIS>0.00</TotalITBIS><MontoTotal>10000.00</MontoTotal>';
    expect(sale({ type: '46', totals: zero, items: item('4000.00', 1, 3) + item('6000.00', 2, 3, 2) }).treatments).toEqual({ export_goods: 400_000, export_services: 600_000 });
  });

  it('una nota trae el comprobante que corrige', () => {
    const tail = '<InformacionReferencia><NCFModificado>E310000000001</NCFModificado><FechaNCFModificado>01-10-2026</FechaNCFModificado><CodigoModificacion>3</CodigoModificacion></InformacionReferencia>';
    expect(sale({ type: '34', tail })).toMatchObject({ modifies: 'E310000000001', modifiesDate: '2026-10-01' });
  });
});

describe('enlace del QR', () => {
  const link = `https://ecf.dgii.gov.do/ecf/ConsultaTimbre?RncEmisor=${OTHER}&RncComprador=${OWN}&ENCF=E310000000001&FechaEmision=05-11-2026&MontoTotal=11800.00&FechaFirma=05-11-2026%2010:00:00&CodigoSeguridad=a%2FB+1x`;
  const fc = `https://fc.dgii.gov.do/eCF/ConsultaTimbreFC?RncEmisor=${OTHER}&ENCF=E320000000009&MontoTotal=1180&CodigoSeguridad=abc123`;
  const open = (text: string): EcfDocument => {
    const r = parseEcfUrl(text);
    if (r === null || !r.ok) throw new Error(JSON.stringify(r));
    return r.value;
  };

  it('saca lo que trae y propone el ITBIS, marcado como estimado', () => {
    expect(open(link)).toMatchObject({
      detail: 'link',
      environment: 'production',
      type: '31',
      voucher: 'E310000000001',
      issuer: { value: OTHER },
      buyer: { value: OWN },
      date: '2026-11-05',
      totalMinor: 1_180_000,
      vatMinor: 180_000,
      goodsMinor: 1_000_000,
      estimated: ['vat', 'split'],
      securityCode: 'a/B+1x',
    });
    expect(ecfDraft(open(link), context)).toMatchObject({ direction: 'purchase', estimated: ['vat', 'split'], warnings: [] });
  });

  it('el de consumo menor no trae fecha ni comprador', () => {
    expect(ecfDraft(open(fc), context)).toMatchObject({ date: null, totalMinor: 118_000, vatToCostMinor: 18_000, warnings: ['buyer_missing', 'date_missing', 'no_credit'] });
  });

  it.each([
    ['dentro de un texto compartido', `Mira esta factura: ${link} gracias`],
    ['con otras mayúsculas', link.replace('/ecf/ConsultaTimbre', '/eCF/consultatimbre').replace('RncEmisor', 'rncemisor').replace('ENCF', 'encf')],
    ['con http', link.replace('https', 'http')],
  ])('se lee %s', (_name, text) => {
    expect(open(text)).toMatchObject({ voucher: 'E310000000001', issuer: { value: OTHER } });
  });

  it('reconoce los ambientes de prueba', () => {
    const test = open(link.replace('/ecf/', '/testecf/'));
    expect(test.environment).toBe('test');
    expect(ecfDraft(test, context).warnings).toEqual(['test']);
    expect(open(link.replace('/ecf/', '/certecf/')).environment).toBe('certification');
  });

  it('un tipo sin ITBIS no lo inventa', () => {
    expect(open(link.replace('E310000000001', 'E440000000001'))).toMatchObject({ vatMinor: 0, exemptMinor: 1_180_000 });
  });

  it.each([
    ['nada', 'hola'],
    ['otra web', link.replace('dgii.gov.do', 'dgii.gov.do.ejemplo.com')],
    ['otra ruta', link.replace('ConsultaTimbre', 'Otra')],
    ['otro ambiente', link.replace('/ecf/', '/xyz/')],
  ])('no es un enlace de e-CF: %s', (_name, text) => {
    expect(parseEcfUrl(text)).toBeNull();
  });

  it.each<[string, string, EcfProblem]>([
    ['sin emisor', link.replace(`RncEmisor=${OTHER}&`, ''), { reason: 'missing', field: 'RncEmisor' }],
    ['sin fecha', link.replace('FechaEmision=05-11-2026&', ''), { reason: 'missing', field: 'FechaEmision' }],
    ['monto raro', link.replace('11800.00', '11.800,00'), { reason: 'invalid', field: 'MontoTotal' }],
    ['e-NCF raro', link.replace('E310000000001', 'E31'), { reason: 'invalid', field: 'ENCF' }],
    ['codificación rota', link.replace('a%2FB', '%zz'), { reason: 'invalid', field: 'codigoseguridad' }],
    ['dos emisores', `${link}&RncEmisor=1`, { reason: 'invalid', field: 'rncemisor' }],
  ])('enlace incompleto: %s', (_name, text, error) => {
    expect(parseEcfUrl(text)).toEqual({ ok: false, error });
  });
});
