import { describe, expect, it } from 'vitest';
import type { AgentProgram, Connection, Outgoing } from '../../core';
import { ago, byDay, cover, levelIn, linesOf, SAMPLE_KEY, shortPath, slots, wayOf } from './logic';

const program = (id: string, more: Partial<AgentProgram> = {}): AgentProgram => ({ id, installed: true, file: `/home/ana/.config/${id}.json`, state: 'free', lines: `líneas de ${id}`, ...more });
const connection = (id: string, of: string): Connection => ({ id, program: of, name: of, grant: 'read', spaces: ['e'], createdAt: '', seenAt: null, client: null, removedAt: null, total: { calls: 0, rows: 0 }, written: false });
const terminal = { state: 'missing', command: 'cuadra', files: ['/home/ana/.local/bin/cuadra'], kept: [] } as const;

describe('conexiones: lo que se enseña', () => {
  it('editar sube donde ya podía proponer o anotar, no donde se dejó más bajo a propósito', () => {
    const c = { grant: 'record', grants: { b: 'propose', c: 'read' } } as const;
    expect(['a', 'b', 'c'].map((s) => levelIn(c, s, false))).toEqual(['record', 'propose', 'read']);
    expect(['a', 'b', 'c'].map((s) => levelIn(c, s, true))).toEqual(['edit', 'propose', 'read']);
    expect(levelIn({ grant: 'read', grants: { a: 'propose' } }, 'a', true)).toBe('edit');
  });

  it('la clave se tapa entera, esté donde esté', () => {
    expect(cover(`{"env":{"C":"${SAMPLE_KEY}"}} ${SAMPLE_KEY}\n`, SAMPLE_KEY)).toBe('{"env":{"C":"cuadra_••••••••"}} cuadra_••••••••');
  });

  it.each([
    ['/home/ana/.config/x', '~/.config/x'],
    ['/Users/ana/Library/x', '~/Library/x'],
    ['C:\\Users\\ana\\AppData\\x', '~\\AppData\\x'],
    ['/opt/x', '/opt/x'],
    ['/home/ana', '/home/ana'],
  ])('%s se lee %s', (path, short) => expect(shortPath(path)).toBe(short));

  it('hace cuánto', () => {
    const now = Date.parse('2026-06-10T12:00:00Z');
    const at = (s: number) => ago(new Date(now - s * 1000).toISOString(), now, 'es-DO');
    expect([at(-5), at(59), at(60), at(3 * 3600), at(86_400), at(5 * 86_400), at(70 * 86_400)]).toEqual([null, null, 'hace 1 minuto', 'hace 3 horas', 'ayer', 'hace 5 días', 'hace 2 meses']);
  });

  it('lo que salió va por días', () => {
    const out = (at: string): Outgoing => ({ at: new Date(at).toISOString(), tool: 't', space: null, rows: 1, face: 'mcp' });
    expect(byDay([out('2026-06-10T12:00'), out('2026-06-10T09:00'), out('2026-06-08T09:00')]).map((d) => [d.day, d.rows.length])).toEqual([['2026-06-10', 2], ['2026-06-08', 1]]);
  });

  it('un programa no cambia de sitio al conectarlo, y los que no están no salen', () => {
    const programs = [program('claude'), program('chatgpt', { installed: false }), program('t3code')];
    expect(slots(programs, []).map((s) => s.program)).toEqual(['claude', 't3code', 'terminal']);
    const live = [connection('3', 'other'), connection('2', 't3code'), connection('1', 'other')];
    expect(slots(programs, live).map((s) => [s.program, s.connection?.id])).toEqual([['claude', undefined], ['t3code', '2'], ['terminal', undefined], ['other', '1'], ['other', '3']]);
    // Conectado y después desinstalado: sigue a la vista para poder quitarlo.
    expect(slots(programs, [connection('4', 'chatgpt')]).map((s) => s.program)).toEqual(['claude', 'chatgpt', 't3code', 'terminal']);
  });

  it('se escribe solo donde se puede; si no, se copia', () => {
    const programs = [program('claude'), program('chatgpt', { state: 'taken' }), program('antigravity', { state: 'unreadable' }), program('claude_code', { file: null }), program('t3code', { state: 'ours' })];
    const way = (id: string) => wayOf(id, programs, terminal);
    expect(way('claude')).toEqual({ kind: 'write', file: '/home/ana/.config/claude.json' });
    expect(way('t3code')).toMatchObject({ kind: 'write' });
    expect(way('chatgpt')).toEqual({ kind: 'paste', why: 'taken' });
    expect(way('antigravity')).toEqual({ kind: 'paste', why: 'unreadable' });
    expect([way('claude_code'), way('other')]).toEqual([{ kind: 'paste', why: 'by_hand' }, { kind: 'paste', why: 'by_hand' }]);
    expect(way('terminal')).toEqual({ kind: 'terminal', files: terminal.files });
    expect(linesOf('other', programs)).toBe('líneas de claude');
  });
});
