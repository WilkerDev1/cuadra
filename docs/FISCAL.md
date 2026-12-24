# Reglas fiscales dominicanas

Cuadra prepara cifras, fechas y archivos. No declara, no envía nada y no sustituye al contador. Esta página dice qué calcula, de dónde sale cada regla, qué está sin confirmar y cómo se cambia una tasa.

Fuentes consultadas el 23 de diciembre de 2026. Los RNC, cédulas y comprobantes de las pruebas y de esta página son inventados.

## Dónde está

Todo en `src/core/fiscal/`. Son funciones puras: no leen la base, no usan la red y no miran el reloj. La fecha siempre se pasa.

| Archivo | Qué hace |
| --- | --- |
| `tax-id.ts`, `voucher.ts` | Forma de RNC, cédula, NCF y e-NCF |
| `do/rates.ts` | Tasas y topes con sus fechas: `rateOn`, `limitOn`. También `transferTax`, `legalTip` y `lateCharges` |
| `do/withholding.ts` | `withholdingFor`: cuánto se retiene, sobre qué base y por qué norma, o por qué no toca |
| `do/holidays.ts` | Feriados y días laborables |
| `do/obligations.ts` | `obligationsFor(perfil, mes)`: qué vence y cuándo. `exemptionsFor`: qué no hay que presentar y por qué |
| `do/exports/` | Archivos 606, 607, 608 y 609, con sus comprobaciones, y el resumen de facturas de consumo |
| `do/sheets/` | Hojas para copiar en el IR-17 y en el IT-1 con su Anexo A |
| `do/ecf/` | `parseEcfUrl`, `parseEcfXml` y `ecfDraft`: de un e-CF recibido a un borrador |
| `do/voucher-issues.ts` | Comprobantes con problemas de un mes |

Quien las une con el libro es `cuadra.fiscal` ([ARCHITECTURE.md](ARCHITECTURE.md) 3.16): las pantallas usan ese servicio y no estas funciones.

Las funciones devuelven códigos y datos, no frases. El texto lo escribe la interfaz.

## Cómo se usa

- **Tasas:** `rateOn('isr_fees', fecha)`, con la fecha del movimiento y no la de hoy. `null` significa que Cuadra no sabe la tasa de ese día. No se cambia por la actual.
- **Dato sin confirmar:** toda regla lleva `source` y `confirmed`. Con `confirmed: false` la interfaz avisa. En una obligación, enseña el mes y no el día.
- **Archivos:** `purchasesFor` y `salesFor` eligen las filas del mes. `export606` y las demás devuelven `text`, `fileName` y `problems`. Si un problema impide enviar (`blocks`), `text` es `null`. Los que solo avisan (`warns`) no lo detienen.
- **Escribir el archivo:** `text` es ASCII con CRLF y sin línea final. Hay que guardarlo tal cual, sin BOM ni salto añadido.
- **e-CF:** `parseEcfUrl` devuelve `null` si el texto no es un enlace de la DGII. El enlace no trae el ITBIS: sale propuesto y marcado en `estimated`. La firma del XML no se comprueba, y la interfaz debe decirlo.
- **Hojas:** cada casilla trae `ids`, lo que la forma, o `of`, las casillas de las que sale.

## Dinero y redondeo

- Centavos enteros. Tasas en puntos básicos: 18 % es 1800.
- Los impuestos se redondean al centavo más cercano, con la mitad hacia arriba.
- **El ISR retenido redondea la mitad hacia abajo.** La herramienta de la DGII rechaza lo que pase de su tope por un centavo. Así nunca lo pasa y sigue siendo el centavo más cercano. Hay una prueba que lo compara con el redondeo de .NET.

## Qué cambió en 2026

| Regla | Antes | Desde | Ahora |
| --- | --- | --- | --- |
| ISR a personas físicas: alquileres, honorarios y otras rentas | 10 % | 1 jul 2026 | 15 % |
| ISR a servicios técnicos y trabajos no personales | 2 % | 1 jul 2026 | 3 % |
| Regalías, licencias, publicidad y datos pagados al exterior | 27 % | 1 jul 2026 | 15 % |
| Cheques y transferencias a terceros | 0.15 % | 3 jul 2026 | 0.20 % |
| Recargo por mora | 10 % el primer mes y 4 % los demás | 1 jul 2026 | 3 % al mes, hasta el 100 % del impuesto |
| ITBIS entre sociedades, si quien cobra es emisor electrónico y factura con e-CF | se retiene | 16 sep 2026 | no se retiene |

Salen de la [Ley 30-26][ley], el [Aviso 10-26][aviso] y, la última, la [Norma 02-26][ng0226]. Las demás tasas, con su norma, están en `RATES`.

## De dónde sale cada parte

| Parte | Fuente |
| --- | --- |
| Quién retiene | [Folleto de retenciones de la DGII][retenciones], de diciembre de 2026, y las normas que cita |
| Vencimientos | [Calendario del contribuyente de 2026][calendario], [fechas de pago][fechas] y [calendario de la TSS de 2027][tss] |
| Feriados | Ley 139-97. La lista de 2027 es la del [Ministerio de Trabajo][feriados] |
| Anticipos | Código Tributario, art. 314, y [Guía 12][guia12] |
| Régimen simplificado | [Guía del RST][rst] |
| 606, 607 y 608 | [Norma 07-18][ng0718], [Norma 10-18][ng1018], sus instructivos, las [plantillas][formatos] y la [herramienta de prevalidación][prevalidador] 4.0.0.9 |
| 609 | Norma 07-18 y su instructivo |
| IT-1 | [Instructivo de llenado][it1] |
| IR-17 | [Formulario][ir17] de junio de 2025 y de julio de 2026 |
| e-CF | [Informe técnico, formato y XSD][ecf] |

Las reglas de la herramienta de prevalidación salen de leerla, no de ejecutarla: es un programa de Windows. **Antes de fiarse de un archivo, hay que pasar uno real por ella.** Aún no se ha hecho.

## Lo que se decide al armar cada formulario

- **Una compra pagada en partes.** Con el mismo comprobante y el mismo suplidor en varios movimientos, la persona dice si son la misma factura. Unidos son un renglón: monto e ITBIS sumados, en el mes de la fecha del comprobante (la del primer pago). La fecha y la forma de pago salen de lo pagado hasta el final de ese mes: lo pagado después no las cambia. Al unirlos se suman sus importes propios (bienes y servicios, propina, selectivo, otros impuestos, ITBIS al costo o proporcional), y al separarlos vuelve cada uno al suyo, sin bajar de cero. Si en un mes posterior se le retiene, el 606 repite ahí el comprobante entero.
- **ITBIS retenido a otros, en el IT-1.** La base de la sección A es el ITBIS sobre el que se retuvo ese mes entre la tasa que supone la casilla, no el monto de la factura: media compra si se pagó la mitad, y solo los servicios si solo se retuvo por ellos. Ese ITBIS es el de cada línea de retención o, si el monto se escribió a mano y no es su porcentaje de esa línea, lo retenido entre el porcentaje. Si ese porcentaje no es el de la casilla (30 % en una de 100 %, o al revés), la casilla calcula otra cosa y la hoja avisa que no cuadra con lo retenido. Con ITBIS del 16 % en una casilla del 18 %, la base que da lo retenido es menor que la facturada (10,000.00 se declaran como 8,888.89) y la hoja lo dice. Lo retenido en un pago adelantado se declara el mes del pago, aunque la compra se informe después.
- **Pagos al exterior en el 606.** En un comprobante B17 o E47 las columnas 17 y 18 (tipo y monto de ISR retenido) van vacías: ningún tipo admite el 27 % y la [herramienta][prevalidador] rechazaría la línea. Lo retenido se paga con el IR-17 y se informa en el 609.
- **Pagos al exterior en el IR-17.** Desde julio de 2026, las regalías van en la casilla 22 y el software, la publicidad y los datos, en la 23, al 15 % ([Ley 30-26][ley], [formulario][ir17]). Antes de julio, y todo lo demás, en la 10.
- **Cuándo se pide el IR-17.** Cada mes, a un negocio (sociedad o persona física de único dueño) con régimen. A cualquier otro, solo el mes en que el libro dice que retuvo ISR a alguien: ese dinero es de quien se lo cobró y hay que entregarlo. Lo piden lo que toca, los plazos, los avisos, la cartera y el cierre, como la hoja.
- **609.** Un pago al exterior en el libro hace que toque, aunque los datos fiscales no digan que se paga fuera. La renta presunta es la base de lo que se retuvo ese mes: una compra a crédito pagada en partes declara una parte cada vez, y entre todas, la compra.
- **Retenciones del 27 % y del 5 %.** La primera se ofrece en un pago al exterior (B17, E47) y la segunda en una venta al Estado (B15, E45).
- **Lo que retiene la tarjeta.** No sale del libro: se anota el monto del estado de cuenta y va en la casilla 27 del Anexo A. Se propone el 2 % de lo cobrado con tarjeta ([instructivo del IT-1][it1]).
- **Todo el ITBIS retenido a alguien con RNC.** La casilla depende de qué es (régimen simplificado, ONG o vigilancia): se pregunta y se recuerda por suplidor.
- **Retener a quien factura con e-CF.** Desde el 16 de septiembre de 2026, entre sociedades, se avisa y no se impide: Cuadra no sabe si quien cobra está autorizado como emisor electrónico ([Norma 02-26][ng0226]).
- **Centavos del IT-1.** La casilla 60 sale del total de cada base y lo retenido, factura a factura, así que el redondeo puede dejarla corta. Se suman los centavos justos a la base mayor de la sección A y la hoja lo dice. Una diferencia de más de un centavo por retención no se toca y se avisa.
- **Cambio de régimen.** Cada mes se calcula con el perfil que valía al terminar. Un mes sin IT-1 (RST, o quien no cobra ITBIS) no deja saldo a favor para el siguiente.

## Qué casillas se escriben en el IT-1 y en el IR-17

La pantalla enseña en cada casilla lo que va escrito en ella y solo pone botón de copiar en las que se escriben a mano; las que calcula el formulario salen con su monto, para comprobar. Sale de la hoja de cálculo del IT-1 de 2020 (la última publicada) con su [instructivo][it1], y de la del IR-17 de julio de 2026 en adelante ([formulario][ir17]). La lista vive en `features/taxes/model.ts`.

| Dónde | Se escriben | Las calcula el formulario |
| --- | --- | --- |
| Anexo A del IT-1 | A1 a A10 (cantidad y monto), A12 a A18, A20 a A25, A27 a A31, A43, y en cada columna (compras locales, servicios, importaciones) A45 a A47, A49 a A51 y A53; A54 | A11, A19, A26, A33, A48, A52, A55, A56 |
| IT-1 | 2 a 5, 8, 11 a 15, 28, 29, 31, 32, 37, 39, 40, 42 a 45, 47, 48, 61, 66 | El resto: 1, 6 y 7 (salen del anexo), 9, 10, 16 a 27, 30, 33, 34, 38, 41, 46, 49 a 58, 60, 62, 63, 67 y 68. En 35, 36, 64 y 65 se escribe el porcentaje y sale el monto. La 59 y la A32 (ITBIS percibido) no están habilitadas |
| IR-17 | El monto imponible de las casillas 1 a 24; compensable, pagado a cuenta, saldo anterior, recargo e interés (30, 31, 32, 35 y 36) | El impuesto de cada concepto, convenios (del anexo), retribuciones complementarias (del anexo IR-9) y los totales |

- **A1 a A8.** La Oficina Virtual las llena con el 607, salvo en el RST, con el libro de ventas de una solución fiscal o con e-CF. Cuadra no las pide a quien factura en papel. Con facturación electrónica, mixta o sin contestar, se escriben.
- **A44.** La llena con el 606.
- **A34 a A42** (constructoras y comisionistas) no las lleva Cuadra: si tocan, se llenan a mano allí.
- **A54.** La hoja de cálculo la calcula; el instructivo dice que hay que colocarla y que la Oficina Virtual la comprueba. Se enseña como casilla que se escribe cuando hay ventas gravadas y exentas a la vez, o ITBIS en proporcionalidad.

## Sin confirmar

Nada de esto se aplica como regla cerrada.

**Tasas y montos**
- Interés por mora desde enero de 2027. Se repite el 1.10 % de 2026.
- Topes del RST de 2027 y el reglamento de la Ley 30-26, que puede cambiar cuotas y topes.
- Recargo de lo que venció en junio de 2026: la DGII escribe «a partir de julio» y «anteriores a junio».
- Base de la propina legal. La ley dice 10 %, pero no sobre qué monto. Tampoco corresponde cobrarla en pedidos para llevar, y eso lo decide quien llama a la función.
- Retención de intereses a sociedades y de juegos telefónicos: la tasa viene del folleto y no se leyó la norma.
- Retención del 3 % en construcción.
- ISR retenido a quien está en el RST. El folleto sigue diciendo 10 %; se propone la tasa de la ley, con aviso.
- Tasa transitoria del 30 % en pagos al exterior de contribuyentes muy grandes. No se aplica.

**Fechas**
- Días calculados que aún no están en un calendario publicado: salen con `basis: 'calculated'`.
- Día de las cuotas de anticipos desde 2027. La ley dice el mes.
- Segunda cuota del impuesto a los activos: el calendario no la nombra.
- INFOTEP cuando el día 10 no es laborable. Se recuerda sin correrlo.
- Formulario y tasa del negocio de único dueño.

**Archivos**
- Que un emisor totalmente electrónico no envíe 607 ni 608. Lo dice un comunicado, sin norma citada.
- Si el 606 en cero sigue haciendo falta en ese caso, y si lleva los E41 y E43 propios.
- Máximo de filas que acepta la Oficina Virtual. Los de la plantilla solo avisan.
- Notas de crédito en el resumen de consumo: van aparte.
- Si los RD$250,000 del consumo en papel se miden con impuestos. El 607 los mide sin ellos, como la herramienta. Los casos en medio salen en `unclearIds`.

**Formularios y e-CF**
- Cómo declara lo que retuvo quien no es agente de retención (una persona física que no es único dueño, o quien no tiene régimen). Cuadra le pide el IR-17 el mes en que retuvo, con vencimiento el día 10; no se encontró una fuente que lo diga para este caso.
- Que el IT-1 siga igual en 2027.
- Si quien tenía saldo a favor de ITBIS lo conserva al pasar al RST y volver. Cuadra empieza en cero y sin confirmar; quien sepa que lo tiene lo pone como saldo al empezar, con el mes en que volvió.
- Casilla para lo retenido sobre ITBIS del 16 % fuera del RST y de los comprobantes de compras. El formulario no tiene otra que las del 18 %.
- Que la Oficina Virtual pida escribir la A54 o la llene sola.
- Decimales del coeficiente de proporcionalidad. Se usan dos.
- Que el ITBIS retenido en un comprobante de compras se pueda adelantar.
- Que las secuencias E32 y E34 no venzan.
- Casillas del IR-17 sin tasa en Cuadra: 3, 4, 7, 9, 14, 15, 18, 20 y 24. Se copia lo que se retuvo, sin comprobar la tasa.

## Donde las fuentes no coinciden

- **Tarjetas:** lo que retiene la adquirente es el 2 % de lo cobrado (Norma 06-23), no el 30 % del ITBIS.
- **RST en el IT-1:** el folleto manda a las casillas 47 y 48; el instructivo del formulario, a las 44 y 45. Se usa el instructivo.
- **Fecha del 608:** la norma pide el día de la anulación y el instructivo, el de la factura. Se exige que caiga en el mes que se reporta.

## Qué no cubre

- El 623, el cálculo del IR-3 y la nómina.
- Convenios para evitar la doble tributación.
- ITBIS de agencias por comisión y de construcción con materiales.
- Comprobar en la DGII si un RNC o un comprobante existen o siguen activos.
- Emitir e-CF.

## Cómo se cambia una tasa

Ejemplo: una ley sube los honorarios al 17 % desde el 1 de marzo de 2028.

1. Busca la ley y el aviso de la DGII que dice desde cuándo se aplica. La prensa no basta.
2. En `RATES`, de `do/rates.ts`, añade un tramo al final de la fila. No borres ni cambies los anteriores: rehacer un mes viejo tiene que dar lo mismo que dio.

   ```ts
   isr_fees: dated(
     [1000, FLOOR, ART_309],
     [1500, LAW_30_26, `${ART_17}: párr. b`],
     [1700, '2028-03-01', 'Ley 00-28, art. 0, y Aviso 00-28 de la DGII'],
   ),
   ```

   El tramo anterior se cierra solo la víspera.
3. Si no lo has podido confirmar, añade `false` al final del tramo.
4. En `rates.test.ts` añade el último día de la tasa vieja y el primero de la nueva.
5. Corre `pnpm exec vitest run src/core/fiscal`. La retención, el tope del 606 y las hojas leen la misma tabla.
6. Mira si la ley cambió también la base, a quién se retiene o el formulario. Eso no está en la tabla: está en `withholding.ts` y en `sheets/`.
7. Actualiza esta página.

`tax-set.ts` crea los impuestos de un libro nuevo a partir de esta tabla. Un libro que ya existe necesita que se le añada la fila de la tasa nueva.

### Lo que toca cada año

- **Diciembre:** copiar los feriados oficiales en `OFFICIAL_HOLIDAYS`. Una prueba los compara con la regla de la Ley 139-97. Sin lista, se calculan y salen sin confirmar.
- **Enero:** ampliar `CALENDARS`, en `obligations.ts`, cuando la DGII y la TSS publiquen los suyos, y comparar las fechas. Revisar el interés por mora y los topes del RST.
- **Una prórroga:** una línea en `OVERRIDES`, con su aviso.
- **Un formulario nuevo:** otra versión en `sheets/`, elegida por el mes. La anterior se queda.
- **Una versión nueva de la herramienta de prevalidación:** pasar por ella los ejemplos de `exports/*.test.ts`.

[ley]: https://dgii.gov.do/legislacion/leyesTributarias/Documents/Codigo%20Tributario%20y%20Leyes%20que%20lo%20modifican%20y%20complementan/30-26.pdf
[aviso]: https://dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2026/10-26.pdf
[ng0226]: https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Impuesto%20sobre%20Transferencias%20de%20Bienes%20Industrializados%20y%20Servicios%20(ITBIS)/Norma02-26.pdf
[retenciones]: https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/retencionesRetribucionesComplementarias/Documents/Retenciones-ISR-ITBIS.pdf
[calendario]: https://dgii.gov.do/publicacionesOficiales/Calendario%20del%20contribuyente/Calendario%20del%20contribuyente%202026.pdf
[fechas]: https://dgii.gov.do/cicloContribuyente/obligacionesTributarias/declaracionPagoImpuestos/Paginas/PagodeImpuesto.aspx
[tss]: https://tss.gob.do/consultas/calendario-de-pagos/
[feriados]: https://mt.gob.do/ministerio-de-trabajo-informa-dias-feriados-correspondientes-al-ano-2027/
[guia12]: https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/isr/ISR%20Persona%20Fsica/7-Guia%2012-Liquidaci%C3%B3n%20y%20Pagos%20de%20Anticipos%20ISR.pdf
[rst]: https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rst/Documents/Guia%20de%20Regimen%20Simplificado%20de%20Tributacion%20(RST).pdf
[ng0718]: https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma07-18.pdf
[ng1018]: https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma10-18.pdf
[formatos]: https://dgii.gov.do/herramientas/formularios/formatoEnvioDatos/Paginas/default.aspx
[prevalidador]: https://dgii.gov.do/herramientas/formularios/pre-validacion/Paginas/default.aspx
[it1]: https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/itbis/Documents/Instructivo%20LLENADO%20IT-1%202020.pdf
[ir17]: https://dgii.gov.do/herramientas/formularios/formularioDeclaraciones/Paginas/impuestosRetencionesyRetribuciones.aspx
[ecf]: https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/documentacionSobreE-CF.aspx
