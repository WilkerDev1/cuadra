// Lo que se cambia en Libros. Todo lo que tiene vuelta atrás la ofrece en su aviso.
import { useCuadraMutation } from '../../app/data/useCuadraMutation';
import { formatDate } from '../../i18n/format';
import type { AdjustmentInput, CatalogAccount, Id, LedgerClass, LinkView, Mutation } from '../../core';
import { t } from '../../i18n';

export interface LinkChange {
  workspaceId: Id;
  source: LinkView['source'];
  sourceId: Id;
  ledgerAccountId: Id | null;
  /** A dónde iba, para deshacer. `null`: a la propuesta. */
  previous: Id | null;
}
/** A qué cuenta va algo. Con meses cerrados el aviso dice desde cuándo vale. */
export function useLink() {
  return useCuadraMutation(
    async (c, { previous, ...input }: LinkChange): Promise<Mutation<LinkView & { back: LinkChange }>> => {
      const m = await c.books.link(input);
      return { ...m, value: { ...m.value, back: { ...input, ledgerAccountId: previous, previous: null } } };
    },
    {
      successToast: (l) => (l.since === null ? { key: 'books.toast.linked', params: { label: l.label, name: l.target.name } } : { key: 'books.toast.linkedSince', params: { label: l.label, name: l.target.name, date: formatDate(l.since) } }),
      undo: (c, { back: { previous: _, ...input } }) => c.books.link(input),
    },
  );
}

export const useCreateAccount = () =>
  useCuadraMutation((c, input: { workspaceId: Id; class: LedgerClass; name: string; code?: string }) => c.books.createAccount(input), {
    errorToast: false,
    successToast: (a) => ({ key: 'books.toast.created', params: { name: a.name, code: a.code } }),
    undo: (c, a) => c.books.archiveAccount(a.workspaceId, a.id),
  });

export const useSaveAccount = () =>
  useCuadraMutation(
    async (c, { before, ...patch }: { before: CatalogAccount; name: string; code: string }) => {
      const m = await c.books.updateAccount(before.workspaceId, before.id, patch);
      return { ...m, value: { now: m.value, before } };
    },
    { errorToast: false, successToast: ({ now }) => ({ key: 'books.toast.saved', params: { name: now.name } }), undo: (c, { before }) => c.books.updateAccount(before.workspaceId, before.id, { name: before.name, code: before.code }) },
  );

export const useArchiveAccount = () =>
  useCuadraMutation((c, { account, archived }: { account: CatalogAccount; archived: boolean }) => (archived ? c.books.archiveAccount(account.workspaceId, account.id) : c.books.unarchiveAccount(account.workspaceId, account.id)), {
    successToast: (a) => ({ key: a.archivedAt === null ? 'books.toast.unarchived' : 'books.toast.archived', params: { name: a.name } }),
    undo: (c, a) => (a.archivedAt === null ? c.books.archiveAccount(a.workspaceId, a.id) : c.books.unarchiveAccount(a.workspaceId, a.id)),
  });

export const useAdjust = () =>
  useCuadraMutation((c, input: AdjustmentInput) => c.books.adjust(input), {
    errorToast: false,
    successToast: (a) => ({ key: 'books.toast.adjusted', params: { number: a.number } }),
    undo: (c, a) => c.books.voidAdjustment(a.id, t('books.adjust.undone')),
  });

/** Anular un asiento no se deshace: por eso se pregunta y se pide el motivo. */
export const useVoidAdjustment = () =>
  useCuadraMutation((c, { id, reason }: { id: Id; reason: string }) => c.books.voidAdjustment(id, reason), { errorToast: false, successToast: (a) => ({ key: 'books.toast.voided', params: { number: a.number } }) });
