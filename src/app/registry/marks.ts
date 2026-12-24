// De qué es cada cosa, de un vistazo: el mismo icono y el mismo color en Pendientes y en Historial. Las claves son los tipos
// del núcleo; una persona no está: su distintivo es su inicial (`PersonMark`).
import {
  BookLock, Calculator, ChartPie, CircleDashed, FileCheck2, FileText, Filter, Handshake, Layers, LibraryBig, ListTree, MessageCircleQuestion, Percent, PiggyBank, Receipt, ReceiptText, Repeat, RotateCw, Scale, Settings, ShieldCheck, Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { Tint } from '../../ui';

export interface ThingMark {
  icon: LucideIcon;
  tint: Tint;
}

const MARKS: Record<string, ThingMark | undefined> = {
  transaction: { icon: Receipt, tint: 8 },
  batch: { icon: Layers, tint: 8 },
  account: { icon: Wallet, tint: 2 },
  cash_count: { icon: Calculator, tint: 2 },
  statement: { icon: Scale, tint: 8 },
  schedule: { icon: Repeat, tint: 4 },
  debt: { icon: Handshake, tint: 5 },
  invoice: { icon: FileText, tint: 5 },
  san: { icon: RotateCw, tint: 5 },
  budget: { icon: ChartPie, tint: 1 },
  goal: { icon: PiggyBank, tint: 1 },
  tax: { icon: Percent, tint: 3 },
  voucher: { icon: ReceiptText, tint: 3 },
  filing: { icon: FileCheck2, tint: 3 },
  fiscal_profile: { icon: Percent, tint: 3 },
  fiscal_sequence: { icon: ReceiptText, tint: 3 },
  field_option: { icon: Percent, tint: 3 },
  ledger_account: { icon: LibraryBig, tint: 3 },
  journal_entry: { icon: LibraryBig, tint: 3 },
  closing: { icon: BookLock, tint: 8 },
  question: { icon: MessageCircleQuestion, tint: 2 },
  review: { icon: MessageCircleQuestion, tint: 2 },
  signal: { icon: ShieldCheck, tint: 8 },
  code: { icon: ShieldCheck, tint: 8 },
  field: { icon: ListTree, tint: 6 },
  option: { icon: ListTree, tint: 6 },
  view: { icon: Filter, tint: 6 },
  workspace: { icon: Settings, tint: 6 },
  settings: { icon: Settings, tint: 6 },
};
const OTHER: ThingMark = { icon: CircleDashed, tint: 8 };

export const thingMark = (type: string): ThingMark => MARKS[type] ?? OTHER;
