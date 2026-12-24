// Lo que la lista de espacios lee por su cuenta.
import { def } from '../../app/data/queryDefs';
import { CLIENT_TABLES } from './portfolio';

export const workspacesDefs = {
  /** La cartera de clientes con lo que le falta a cada uno en ese mes. */
  portfolio: (month: string) => def(['clients.portfolio', undefined, month], CLIENT_TABLES, (c) => c.clients.portfolio(month)),
};
