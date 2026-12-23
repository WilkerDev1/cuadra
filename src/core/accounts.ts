import type { Account } from './types';

/** Se puede elegir para anotar: ni archivada, ni de las que guardan el dinero de un san. */
export const isOpenAccount = (a: Pick<Account, 'archivedAt' | 'heldFor'>): boolean => a.archivedAt === null && a.heldFor === undefined;
