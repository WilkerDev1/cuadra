import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleDashed,
  CreditCard,
  Landmark,
  PiggyBank,
  Scale,
  Smartphone,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { AccountType, Currency, Minor, TxKind } from '../../core/types';
import { useT } from '../../i18n';
import { haptic } from '../haptics';
import { cx } from '../lib';
import { AmountText } from './AmountText';

// ── Sello de cuadre y de anulado ───────────────────────────────────────────

export interface StampProps {
  /** `cuadra` cuadrado de cuatro trazos con relleno lima; `anulado` recuadro girado. */
  variant?: 'cuadra' | 'anulado';
  /**
   * Se dibuja lado a lado, cae y vibra al caer. Solo cuando la coincidencia acaba de comprobarse delante de la persona:
   * lo dice `useMoment`. Al volver a la pantalla el sello ya está puesto. Con movimiento reducido aparece puesto y vibra.
   */
  play?: boolean;
  /** Cuánto espera antes de empezar, en ms: primero se ven las dos cuentas y después el sello. */
  delay?: number;
  /** Lado del sello `cuadra` (CSS), por defecto 3rem. */
  size?: string;
  /** Texto accesible; por defecto «Cuadra» / «Anulado». */
  label?: string;
  className?: string;
}

/**
 * La firma de la marca. Significa una sola cosa: dos cuentas hechas por separado se compararon y dan lo mismo. No es
 * «listo», «guardado» ni «bienvenido» (DESIGN.md §9).
 */
export function Stamp({ variant = 'cuadra', play = false, delay = 0, size = '3rem', label, className }: StampProps) {
  const t = useT();
  if (variant === 'anulado') {
    return (
      <span className={cx('ui-stamp-void', className)} role="img" aria-label={label ?? t('ui.stamp.voided')}>
        <span aria-hidden="true">{t('ui.stamp.voided')}</span>
      </span>
    );
  }
  return (
    <svg
      className={cx('ui-stamp', play && 'ui-stamp--play', className)}
      // La caída empieza cuando se cierra el cuarto lado: ahí se nota en la mano.
      onAnimationStart={(e) => {
        if (e.animationName === 'ui-stamp-land') haptic('stamp');
      }}
      style={{ inlineSize: size, blockSize: size, '--wait': `${delay}ms` } as CSSProperties}
      viewBox="0 0 40 40"
      role="img"
      aria-label={label ?? t('ui.stamp.squared')}
    >
      <rect className="ui-stamp__fill" x="4" y="4" width="32" height="32" />
      <path className="ui-stamp__side" style={{ '--i': 0 } as CSSProperties} d="M4 4 H36" pathLength={1} />
      <path className="ui-stamp__side" style={{ '--i': 1 } as CSSProperties} d="M36 4 V36" pathLength={1} />
      <path className="ui-stamp__side" style={{ '--i': 2 } as CSSProperties} d="M36 36 H4" pathLength={1} />
      <path className="ui-stamp__side" style={{ '--i': 3 } as CSSProperties} d="M4 36 V4" pathLength={1} />
    </svg>
  );
}

export interface StampSlotProps {
  /** `working` se está comprobando; `play` acaba de coincidir; `still` ya estaba comprobado. */
  state: 'working' | 'play' | 'still';
  size?: string;
  label?: string;
}

/**
 * El sitio del sello mientras se comprueba algo que tarda: el indicador trabaja, se queda en su cuadro y el sello lo ocupa.
 * Quien lo usa dice con texto qué se está comprobando.
 */
export function StampSlot({ state, size = '3rem', label }: StampSlotProps) {
  return (
    <span className="ui-stampslot" style={{ '--size': size } as CSSProperties}>
      {state === 'still' ? null : <span className={cx('ui-loading__shape', state === 'play' && 'ui-stampslot__settle')} aria-hidden="true" />}
      {state === 'working' ? null : <Stamp play={state === 'play'} delay={330} size={size} {...(label === undefined ? {} : { label })} />}
    </span>
  );
}

/** «Listo»: algo terminó y no hubo dos cuentas que comparar. El texto de al lado dice qué. */
export function DoneMark({ size = '3rem', play = false, className }: { size?: string; /** Entra: acaba de terminar delante de la persona. */ play?: boolean; className?: string }) {
  return (
    <span className={cx('ui-donemark', play && 'ui-donemark--play', className)} style={{ inlineSize: size, blockSize: size }} aria-hidden="true">
      <Check />
    </span>
  );
}

// ── Doble raya ────────────────────────────────────────────────────────────

export interface DoubleRuleProps {
  /** `single` subtotal, `double` total. */
  variant?: 'single' | 'double';
  /** Redibuja desde la derecha al cambiar `animateKey` (p. ej. el total). */
  animate?: boolean;
  /** Cambia para volver a dibujar. */
  animateKey?: string | number;
  /** Ancho: por defecto el de la cifra (100% del contenedor en línea). */
  width?: string;
  className?: string;
}

/** Raya simple o doble bajo un total. */
export function DoubleRule({ variant = 'double', animate = false, animateKey, width, className }: DoubleRuleProps) {
  return (
    <span
      key={animate ? animateKey : undefined}
      className={cx('ui-rule', `ui-rule--${variant}`, animate && 'ui-rule--animate', className)}
      style={width === undefined ? undefined : { inlineSize: width }}
      aria-hidden="true"
    />
  );
}

export interface TotalProps {
  /** Etiqueta del total: «Total general». */
  label: ReactNode;
  minor: Minor;
  currency: Currency;
  /** `double` total de grupo (por defecto), `single` subtotal. */
  variant?: 'single' | 'double';
  notation?: 'sign' | 'parens';
  animate?: boolean;
}

/** Fila de total: etiqueta a la izquierda y cifra con su raya a la derecha. */
export function Total({ label, minor, currency, variant = 'double', notation = 'sign', animate }: TotalProps) {
  return (
    <div className={cx('ui-total', `ui-total--${variant}`)}>
      <span className="ui-total__label">{label}</span>
      <span className="ui-total__value">
        <AmountText minor={minor} size="m" notation={notation} rule={variant} animate={animate === true} currency={currency} />
      </span>
    </div>
  );
}

// ── Tipo de movimiento ──────────────────────────────────────────────────────────────────

export const KIND_ICON: Record<TxKind, LucideIcon> = {
  income: ArrowDownLeft,
  expense: ArrowUpRight,
  transfer: ArrowLeftRight,
  opening: Scale,
};
export const KIND_TONE: Record<TxKind, string> = {
  income: 'var(--c-in)',
  expense: 'var(--c-out)',
  transfer: 'var(--c-transfer)',
  opening: 'var(--c-on-surface-variant)',
};

export interface KindBadgeProps {
  kind: TxKind;
  /** Solo icono (con nombre accesible). */
  iconOnly?: boolean;
  /** `sm` en línea, `lg` la palabra grande de Nuevo movimiento, `mark` ficha con forma propia para el inicio de una fila. */
  size?: 'sm' | 'lg' | 'mark';
  className?: string;
}

/** Glifo + palabra del tipo, en su color: el color nunca va solo. */
export function KindBadge({ kind, iconOnly = false, size = 'sm', className }: KindBadgeProps) {
  const t = useT();
  const Icon = KIND_ICON[kind];
  const text = t(`ui.kind.${kind}`);
  return (
    <span className={cx('ui-kind', `ui-kind--${kind}`, `ui-kind--${size}`, className)} aria-label={iconOnly ? text : undefined} role={iconOnly ? 'img' : undefined}>
      <Icon aria-hidden="true" />
      {iconOnly ? null : <span>{text}</span>}
    </span>
  );
}

// ── Cuenta ──────────────────────────────────────────────────────────────────────────────

export const ACCOUNT_ICON: Record<AccountType, LucideIcon> = {
  cash: Wallet,
  bank: Landmark,
  card: CreditCard,
  savings: PiggyBank,
  wallet: Smartphone,
  other: CircleDashed,
};

/** Una cuenta en una ficha, sin color propio: dice de qué clase es. */
export function AccountMark({ type }: { type: AccountType }) {
  const Icon = ACCOUNT_ICON[type];
  return (
    <span className="ui-accmark" aria-hidden="true">
      <Icon />
    </span>
  );
}

export interface AccountChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'type'> {
  name: string;
  /** Tipo de cuenta: decide el icono. */
  accountType: AccountType;
  /** Saldo actual; se muestra si existe. */
  balanceMinor?: Minor;
  currency: Currency;
  /** `chip` en línea con ▾ (chips de contexto); `card` ficha de 148px (tira de cuentas, Desde/Hacia). */
  variant?: 'chip' | 'card';
  /** Rótulo encima en la ficha: «Desde», «Hacia». */
  caption?: string;
  /** Contenido extra en la ficha (sparkline). */
  extra?: ReactNode;
  /** Cuenta archivada: gris. */
  archived?: boolean;
}

/** Chip o ficha de cuenta con icono del tipo, nombre y saldo. */
export function AccountChip({ name, accountType: type, balanceMinor, currency, variant = 'chip', caption, extra, archived, className, ...rest }: AccountChipProps) {
  const t = useT();
  const Icon = ACCOUNT_ICON[type];
  if (variant === 'card') {
    return (
      <button type="button" className={cx('ui-acct', 'ui-acct--card', archived === true && 'is-archived', className)} {...rest}>
        {caption === undefined ? null : <span className="ui-acct__caption">{caption}</span>}
        <span className="ui-acct__head">
          <Icon aria-hidden="true" />
          <span className="ui-acct__name truncate">{name}</span>
        </span>
        <span className="visually-hidden">{t(`ui.account.${type}`)}</span>
        {balanceMinor === undefined ? null : <AmountText minor={balanceMinor} size="m" currency={currency} />}
        {extra}
      </button>
    );
  }
  return (
    <button type="button" className={cx('ui-chip', 'ui-chip--choice', 'ui-acct', archived === true && 'is-archived', className)} {...rest}>
      <Icon aria-hidden="true" className="ui-chip__icon" />
      <span className="ui-chip__label">{name}</span>
      {balanceMinor === undefined ? null : <AmountText minor={balanceMinor} size="row" currency={currency} />}
      <ChevronDown aria-hidden="true" className="ui-chip__icon" />
    </button>
  );
}
