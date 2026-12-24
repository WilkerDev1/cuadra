// El puente con otras IA que pone la cáscara de escritorio. Lo registra el arranque (app/data no importa `data/**`); sin
// él, en el navegador y en Android, no hay ni sección en Ajustes.
import type { AgentLink } from '../../core';

let link: AgentLink | null = null;

export function setAgentLink(next: AgentLink | null): void {
  link = next;
}
export const agentLink = (): AgentLink | null => link;
export const hasAgentLink = (): boolean => link !== null;
