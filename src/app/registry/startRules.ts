/** Con los montos tapados, el aparato prestado o el espacio archivado, una pantalla vacía solo dice que lo está. */
export const canStart = ({ hidden, lent, archived }: { hidden: boolean; lent: boolean; archived: boolean }): boolean => !hidden && !lent && !archived;

/** Las piezas de este espacio: las de un módulo apagado no se ofrecen. */
export const inSpace = <T extends { module?: string }>(items: readonly T[], modules: readonly string[]): T[] => items.filter((i) => i.module === undefined || modules.includes(i.module));
