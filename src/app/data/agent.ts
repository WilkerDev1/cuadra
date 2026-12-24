// Lo que el asistente toma de la app: qué módulos tiene puestos un libro y cómo se dicen el historial y los errores. Son
// las mismas funciones que usan las pantallas, así que dice lo mismo que ellas. No necesita React.
import type { Clock, Cuadra } from '../../core';
import { createGate, type Gate, type OpenScreen } from '../../core/agent/gateway';
import { newMark } from '../../core/agent/refs';
import type { Phrases } from '../../core/agent/tool';
import { createAgentSession, type AgentHost, type AgentSession } from '../../core/agent/session';
import { scoped, t } from '../../i18n';
import { formatDate, formatMoney } from '../../i18n/format';
import { changeLines, entryParts, type ChangeContext } from './changes';
import { errorMessage } from './errorMessage';
import { profileOf } from './spaceProfile';
import { warningText } from './warningText';

export const agentPhrases: Phrases = {
  change(entry, { currency, fields, accounts }) {
    const ctx: ChangeContext = {
      t,
      formatMoney: (minor) => formatMoney(minor, { currency: currency.code, decimals: currency.minorDigits }),
      formatDate,
      fields,
      nameOf: (type, id) => (type === 'account' ? (accounts.find((a) => a.id === id)?.name ?? null) : null),
    };
    const { title, did } = entryParts(entry, ctx);
    return { did: did === null ? title : `${did}: ${title}`, lines: changeLines(entry, ctx) };
  },
  error: (error) => errorMessage(error, t),
  warning: (warning, { currency, accounts }) =>
    warningText(warning, scoped('capture'), { accounts, money: (minor) => formatMoney(minor, { currency: currency.code, decimals: currency.minorDigits }) }),
  smallGroup: (key) => t(`insights.small.group.${key}`),
};

type Needs = Pick<AgentHost, 'cuadra' | 'spaces' | 'clock' | 'onFault' | 'mark' | 'openScreen' | 'door'>;
/** Una por conversación o por conexión: guarda sus referencias mientras dure, con su `mark` (`newMark()`). */
export const agentSession = (host: Needs): AgentSession =>
  createAgentSession({
    ...host,
    phrases: agentPhrases,
    modulesOf: async (space) => profileOf(space, host.cuadra.templates.list(), await host.cuadra.settings.allWs(space.id)).modules,
  });

/** La puerta para las IA de fuera: las mismas herramientas y las mismas frases que dentro. */
export const agentGate = ({ cuadra, clock, openScreen, onFault }: { cuadra: Cuadra; clock: Clock; openScreen: OpenScreen; onFault?: AgentHost['onFault'] }): Gate =>
  createGate({
    auth: cuadra.auth,
    connections: cuadra.connections,
    openSession: (spaces) => agentSession({ cuadra, clock, spaces, openScreen, mark: newMark(), ...(onFault === undefined ? {} : { onFault }) }),
    openScreen,
    ...(onFault === undefined ? {} : { onFault }),
  });
