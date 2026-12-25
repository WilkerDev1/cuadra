-- Índice de los archivos de un movimiento, quitados incluidos: la ficha enseña también lo que se quitó y con el
-- índice de la 004 (solo los que siguen puestos) recorría la tabla entera. No cambia tablas ni datos.
DROP INDEX attachments_tx;
CREATE INDEX attachments_tx ON attachments (transaction_id);
