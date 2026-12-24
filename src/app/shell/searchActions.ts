// Qué se ofrece en la pieza de lo que encuentra Buscar, sin React. Cada botón se llama como en su ficha y solo sale si
// allí también saldría: lo que no se sabe por la fila (qué deja el libro, cuánto toca) llega en `known`.
import { ArrowDownToLine, ArrowLeftRight, ArrowRight, Check, Copy, HandCoins, Pencil, Plus, ShoppingBasket, Wallet, type LucideIcon } from 'lucide-react';
import type { Id, Minor } from '../../core';
import { doneKey } from '../data/answers';
import type { FoundHit } from '../data/search';
import type { Verbs } from '../record/verbs';
import { payCardPath, resolveTo } from '../registry/links';

export interface HitAction {
  id: 'collect' | 'pay' | 'charge' | 'owe' | 'record' | 'transfer' | 'payCard' | 'edit' | 'duplicate' | 'post' | 'open' | 'put';
  icon: LucideIcon;
  /** Clave de su nombre. */
  label: string;
  /** Ruta completa. `post` no va: se registra de un toque. */
  to: string;
}

export interface HitKnown {
  /** De un movimiento: lo que su ficha deja hacer. */
  verbs?: Verbs;
  /** De un fijo: lo que toca se puede dar por hecho sin abrirlo. */
  due?: boolean;
  /** De una tarjeta: lo que falta por pagar. */
  owed?: Minor;
}

/** La primera es la que más se usa. Sin nada propio, tocar la cosa la abre y basta. */
export function actionsFor(hit: FoundHit, wsId: Id, known: HitKnown = {}): HitAction[] {
  if (hit.state !== 'active') return [];
  const id = encodeURIComponent(hit.id);
  const at = (to: string) => resolveTo('workspace', to, wsId);
  const action = (actionId: HitAction['id'], icon: LucideIcon, label: string, to: string): HitAction => ({ id: actionId, icon, label, to: at(to) });
  const settle = (whose: string): HitAction[] =>
    hit.side === null ? [] : [action(hit.side === 'owe' ? 'pay' : 'collect', Wallet, hit.side === 'owe' ? 'contacts.pay' : 'contacts.collect', `personas/cobrar?${whose}=${id}${whose === 'persona' ? `&lado=${hit.side}` : ''}`)];
  const record = (to: string) => action('record', Plus, 'common.fab.label', to);
  switch (hit.kind) {
    case 'contact': {
      // A un proveedor no se le fía: se le queda debiendo. Sin clase puesta, lo es aquel a quien se le compra.
      const supplier = hit.contactKind === 'supplier' || ((hit.contactKind === null || hit.contactKind === 'other') && hit.usual === 'expense');
      // En su ficha es el botón principal de un proveedor («Anotar deuda»); a quien solo se le compra le sale tras ⋯, con el nombre largo.
      const owe = hit.side === 'owe' || hit.contactKind === 'supplier' ? 'contacts.owe.do' : 'contacts.owe.do.long';
      const lend =
        hit.side === 'owe' || (hit.side === null && supplier)
          ? action('owe', ShoppingBasket, owe, `personas/fiar?persona=${id}&lado=owe`)
          : action('charge', HandCoins, 'contacts.charge', `personas/fiar?persona=${id}`);
      // Sin nada pendiente y casi todo al contado, lo primero es anotarlo con ella ya puesta.
      const cash = hit.side === null && hit.usual !== null ? [record(`nuevo?persona=${id}&tipo=${hit.usual === 'income' ? 'entrada' : 'salida'}`)] : [];
      return [...settle('persona'), ...cash, lend];
    }
    case 'debt':
      return settle('deuda');
    case 'invoice':
      return settle('factura');
    case 'account': {
      if (hit.accountType !== 'card') return [record(`nuevo?cuenta=${id}`), action('transfer', ArrowLeftRight, 'accounts.action.transfer', `transferencia?cuenta=${id}`)];
      const owed = known.owed ?? 0;
      const pay: HitAction[] = owed > 0 && hit.amount !== null ? [{ id: 'payCard', icon: Wallet, label: 'accounts.card.pay', to: payCardPath(wsId, hit.id, owed, hit.amount.currency.minorDigits) }] : [];
      return [...pay, record(`nuevo?cuenta=${id}`)];
    }
    case 'transaction': {
      const can = known.verbs === undefined ? [] : [...known.verbs.main, ...known.verbs.more];
      return [
        ...(can.includes('edit') ? [action('edit', Pencil, 'ledger.action.editOne', `nuevo?editar=${id}`)] : []),
        ...(can.includes('duplicate') ? [action('duplicate', Copy, 'ledger.action.duplicate', `nuevo?desde=${id}`)] : []),
      ];
    }
    case 'schedule': {
      // Dar por hecho se dice igual que en Inicio y en Por venir; lo demás se mira en su ficha.
      const post = known.due === true && hit.txKind !== null && hit.txKind !== 'opening' ? [action('post', Check, doneKey(hit.txKind), `fijos/${id}`)] : [];
      return [...post, action('open', ArrowRight, 'common.search.do.open', `fijos/${id}`)];
    }
    case 'goal':
      return [action('put', ArrowDownToLine, 'upcoming.goal.put', `apartados/${id}?mover=apartar`)];
    default:
      return [];
  }
}
