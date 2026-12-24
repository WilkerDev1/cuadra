-- src/data/migrations/011_asistente.sql
-- Lo que una IA dejó esperando en una tarjeta, y lo que entró solo (para no anotarlo dos veces si lo repite y para los
-- topes por hora). Es del aparato: no viaja en un respaldo. No guarda pasos para deshacer: salen del historial.
CREATE TABLE agent_proposals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  connection_id TEXT,                 -- NULL: el asistente de dentro
  actor TEXT NOT NULL,                -- JSON: por dónde llegó y quién dijo ser
  tool TEXT NOT NULL,
  request TEXT NOT NULL,              -- huella de la herramienta, los datos y el libro
  plan TEXT NOT NULL,                 -- JSON: las llamadas que se repiten al aceptar
  preview TEXT NOT NULL,              -- JSON: lo que salió al ensayar
  reasons TEXT NOT NULL,              -- JSON: por qué no entró solo
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'discarded', 'entered')),
  group_id TEXT,                      -- lo que comparte en el historial lo que entró
  reply TEXT NOT NULL,                -- lo que se contestó
  changes INTEGER NOT NULL,
  voids INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT
) STRICT;
CREATE INDEX agent_proposals_by_space ON agent_proposals (workspace_id, status, created_at);
CREATE INDEX agent_proposals_by_connection ON agent_proposals (connection_id, created_at);
