-- Índices de rendimiento (docs/RENDIMIENTO.md). No cambia tablas ni datos: solo por dónde se leen.

-- Saldos, panel y totales de todo el espacio: la suma por cuenta y día sale del índice, sin abrir cada fila.
CREATE INDEX tx_ws_book ON transactions (workspace_id, account_id, date, status, kind, direction, amount_minor);

-- El saldo corrido de una cuenta también sale entero del índice.
DROP INDEX tx_account_date;
CREATE INDEX tx_account_date ON transactions (account_id, date, seq, status, direction, amount_minor);

-- El listado por fecha, en su orden exacto: los primeros 50 (o los 8 del panel) sin ordenar antes todo el libro.
DROP INDEX tx_ws_status;
CREATE INDEX tx_ws_status ON transactions (workspace_id, status, date, recorded_at, id);

-- Ninguna consulta busca por descripción exacta (la búsqueda usa search_text) y encarecía cada alta.
DROP INDEX tx_ws_desc;
