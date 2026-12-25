// Lista ordenada de migraciones. El SQL se empaqueta como texto ('?raw') y su sha-256 se guarda en
// schema_migrations: una migración aplicada NO se edita nunca; los cambios van en una nueva.
import init001 from './001_init.sql?raw';
import porvenir002 from './002_porvenir_y_control.sql?raw';
import perfIndexes003 from './003_perf_indexes.sql?raw';
import contabilidad004 from './004_contabilidad.sql?raw';
import tejido005 from './005_tejido.sql?raw';
import vida006 from './006_vida_diaria.sql?raw';
import adjuntos007 from './007_adjuntos.sql?raw';
import fiscal008 from './008_fiscal.sql?raw';
import fijos009 from './009_fijos.sql?raw';
import mantenimiento010 from './010_mantenimiento.sql?raw';
import asistente011 from './011_asistente.sql?raw';
import rapidez012 from './012_rapidez.sql?raw';

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, name: 'init', sql: init001 },
  { version: 2, name: 'porvenir_y_control', sql: porvenir002 },
  { version: 3, name: 'perf_indexes', sql: perfIndexes003 },
  { version: 4, name: 'contabilidad', sql: contabilidad004 },
  { version: 5, name: 'tejido', sql: tejido005 },
  { version: 6, name: 'vida_diaria', sql: vida006 },
  { version: 7, name: 'adjuntos', sql: adjuntos007 },
  { version: 8, name: 'fiscal', sql: fiscal008 },
  { version: 9, name: 'fijos', sql: fijos009 },
  { version: 10, name: 'mantenimiento', sql: mantenimiento010 },
  { version: 11, name: 'asistente', sql: asistente011 },
  { version: 12, name: 'rapidez', sql: rapidez012 },
];

/** Versión de esquema que espera esta compilación de la app. */
export const LATEST_SCHEMA_VERSION = MIGRATIONS.reduce((max, m) => Math.max(max, m.version), 0);
