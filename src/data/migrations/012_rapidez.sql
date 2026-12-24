-- Con libros grandes.

-- Los conceptos de costumbre (services/habits.ts) se juntaban ordenando el libro entero en cada captura, y el
-- asistente lo hacía en cada apunte: aquí ya salen juntos. Empieza por el concepto y no por el espacio para que
-- ninguna otra consulta lo tome por el suyo.
CREATE INDEX tx_concept ON transactions (lower(description), kind, workspace_id, date, recorded_at, id, seq)
  WHERE status = 'active' AND kind IN ('income', 'expense');

-- `kind` al final: «los últimos N de entradas y salidas» se cuentan sin abrir las filas. El orden no cambia.
DROP INDEX tx_ws_status;
CREATE INDEX tx_ws_status ON transactions (workspace_id, status, date, recorded_at, id, kind);

-- Los nombres fusionados con cada opción. Sin él, la lista de personas recorría todas las opciones por cada una.
CREATE INDEX field_options_merged ON field_options (merged_into_id) WHERE merged_into_id IS NOT NULL;
