// El archivo de un respaldo tal como se elige: lo comparten Restaurar y Abrir archivo.

/** Se lee por partes, así que el tope solo descarta lo que no puede ser un respaldo (un disco, un vídeo). */
export const MAX_BACKUP_BYTES = 8 * 1024 * 1024 * 1024;
export const BACKUP_ACCEPT = '.zip,.cuadra,.json,application/zip,application/json,application/octet-stream,text/plain';
