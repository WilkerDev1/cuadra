// Llevar a la persona a una pantalla de Cuadra: para lo que solo se hace allí.
import { joined, own, phrase, quote } from '../out';
import { object, text } from '../schema';
import { defineTool, ToolFault } from '../tool';

export const abrir = defineTool({
  name: 'abrir_en_pantalla',
  title: 'Abrir en Cuadra',
  description:
    'Abre una pantalla de Cuadra para que la persona haga allí lo que solo se hace a mano: emitir o anular una factura, cerrar un mes, conciliar, los impuestos, juntar fichas, ajustes. No cambia nada del libro. Úsala solo si la persona lo pide o si otra herramienta dijo que algo se hace en su pantalla.',
  input: object({ pantalla: text('El nombre de la pantalla como sale en Cuadra: inicio, movimientos, por-venir, personas, analisis, control, ajustes, pendientes…') }, ['pantalla']),
  risk: 'screen',
  async run(desk, input) {
    const open = desk.extra.openScreen;
    if (open === undefined) throw new ToolFault('no_se_puede', own('Desde aquí no se pueden abrir pantallas.'));
    const done = await open(desk.ws, input.pantalla);
    if (done.ok) return { value: { abierta: quote(done.name) } };
    if (done.why === 'busy') throw new ToolFault('no_se_puede', own('Hay algo a medio escribir en Cuadra. La persona decide si lo deja.'));
    const names = done.names.map((n) => quote(n));
    throw new ToolFault('no_existe', phrase`No hay ninguna pantalla ${quote(input.pantalla, 60)}. Hay: ${joined(names)}.`, { options: names });
  },
});
