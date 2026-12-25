// Lo que Respaldo lee por su cuenta.
import { def } from '../../app/data/queryDefs';
import type { Id } from '../../core';

export const backupDefs = {
  /** La plantilla que saldría de un espacio, con sus módulos puestos. */
  template: (ws: Id, modules: readonly string[]) =>
    def(['templates.export', ws, modules.join()], ['workspaces', 'accounts', 'fields', 'field_options', 'saved_views', 'settings'], (c) => c.templates.exportFromWorkspace(ws, { modules })),
  /** Las copias no viven en la base: restaurar toca todas las tablas y las vuelve a pedir; borrar una, a mano. */
  copies: () => def(['backup.copies', undefined], ['settings', 'workspaces'], (c) => c.backup.copies()),
};
