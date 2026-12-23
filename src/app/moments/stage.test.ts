import { describe, expect, it, vi } from 'vitest';
import { backupVerified, recordSaved, setupDone, type Moment } from './momentOf';
import { CLAIM_MS, createStage, RESPONSE_MS } from './stage';

function setup() {
  let clock = 0;
  let day = '2026-12-23';
  let timers: Array<{ at: number; fn: () => void }> = [];
  const voice: string[] = [];
  const stage = createStage({
    announce: (m) => voice.push(`lector:${m.announce}`),
    toast: (m) => voice.push(`aviso:${m.announce}`),
    today: () => day,
    after: (ms, fn) => {
      const timer = { at: clock + ms, fn };
      timers.push(timer);
      return () => {
        timers = timers.filter((x) => x !== timer);
      };
    },
  });
  return {
    stage,
    voice,
    tick(ms: number) {
      clock += ms;
      const due = timers.filter((x) => x.at <= clock);
      timers = timers.filter((x) => x.at > clock);
      for (const x of due) x.fn();
    },
    setDay: (d: string) => {
      day = d;
    },
    /** Lo que hace `useMoment` al montarse: mira y, si puede, reclama. */
    mount(kind: Moment['kind'], subjectId: string | null, spoken = false) {
      const me = {};
      const m = stage.open(kind, (id) => id === subjectId, me);
      return { me, state: m !== null && stage.claim(m, me, { spoken }) ? 'play' : 'still' };
    },
  };
}

const backup = backupVerified({ verified: true, first: false });

describe('una voz por hecho', () => {
  it('lo que llega del libro y de la pantalla es uno solo: sale el aviso de la pantalla, el que se puede deshacer', () => {
    const s = setup();
    s.stage.play(backup);
    s.stage.play({ ...backup }, () => s.voice.push('aviso con Deshacer'));
    s.tick(CLAIM_MS);
    expect(s.voice).toEqual(['aviso con Deshacer']);
  });

  it('un hecho y la fila que entra (la última cuota de una deuda): un solo aviso, el que se puede deshacer', () => {
    const s = setup();
    s.stage.play(backup); // del libro
    s.stage.play({ ...backup }, () => s.voice.push('aviso con Deshacer'));
    s.stage.play(recordSaved('t1'));
    expect(s.mount('record_saved', 't1').state).toBe('play');
    s.tick(5000);
    expect(s.voice).toEqual(['aviso con Deshacer']);
  });

  it('montar, desmontar y montar: play y luego still, con un solo anuncio y sin aviso', () => {
    const s = setup();
    s.stage.play(backup);
    expect(s.mount('backup_verified', null).state).toBe('play');
    expect(s.mount('backup_verified', null).state).toBe('still');
    s.tick(5000);
    expect(s.mount('backup_verified', null).state).toBe('still');
    expect(s.voice).toEqual(['lector:moments.backup_verified']);
  });

  it('nadie lo enseña en 400 ms: sale un aviso con el mismo texto y ya no se reproduce', () => {
    const s = setup();
    s.stage.play(backup);
    s.tick(CLAIM_MS - 1);
    expect(s.voice).toEqual([]);
    s.tick(1);
    expect(s.voice).toEqual(['aviso:moments.backup_verified']);
    expect(s.mount('backup_verified', null).state).toBe('still');
  });

  it('el aviso propio sustituye al corriente, y calla si alguien lo enseña', () => {
    const own = vi.fn();
    const s = setup();
    s.stage.play(backup, own);
    s.tick(CLAIM_MS);
    expect(own).toHaveBeenCalledOnce();
    s.stage.play(backup, own);
    s.mount('backup_verified', null);
    s.tick(CLAIM_MS);
    expect(own).toHaveBeenCalledOnce();
    expect(s.voice).toEqual(['lector:moments.backup_verified']);
  });

  it('si la pantalla ya lo dice, no se anuncia otra vez', () => {
    const s = setup();
    s.stage.play(setupDone('w'));
    expect(s.mount('setup_done', 'w', true).state).toBe('play');
    s.tick(CLAIM_MS);
    expect(s.voice).toEqual([]);
  });

  it('pintar dos veces el mismo componente no anuncia dos veces (modo estricto de React)', () => {
    const s = setup();
    s.stage.play(backup);
    const { me } = s.mount('backup_verified', null);
    const again = s.stage.open('backup_verified', () => true, me);
    expect(again).toBe(backup);
    expect(s.stage.claim(backup, me)).toBe(true);
    expect(s.voice).toHaveLength(1);
  });

  it('responde quien enseña ese elemento, no otro', () => {
    const s = setup();
    s.stage.play(setupDone('w1'));
    expect(s.mount('setup_done', 'w2').state).toBe('still');
    expect(s.mount('import_done', 'w1').state).toBe('still');
    expect(s.mount('setup_done', 'w1').state).toBe('play');
  });

  it('dos hechos seguidos: el primero no se pierde, dice lo suyo en un aviso', () => {
    const s = setup();
    s.stage.play(backup);
    s.stage.play(setupDone('w'));
    expect(s.voice).toEqual(['aviso:moments.backup_verified']);
    expect(s.mount('setup_done', 'w').state).toBe('play');
    s.tick(CLAIM_MS);
    expect(s.voice).toEqual(['aviso:moments.backup_verified', 'lector:moments.setup_done']);
  });
});

describe('respuestas', () => {
  it('hablan por su aviso de siempre: el escenario ni anuncia ni avisa', () => {
    const s = setup();
    s.stage.play(recordSaved('t1'));
    s.tick(CLAIM_MS);
    expect(s.mount('record_saved', 't1').state).toBe('play');
    s.stage.play(recordSaved('t2'));
    s.tick(RESPONSE_MS);
    expect(s.mount('record_saved', 't2').state).toBe('still');
    expect(s.voice).toEqual([]);
  });
});

describe('celebraciones', () => {
  const party: Moment = { ...setupDone('w'), level: 'celebrate' };
  it('la segunda del día baja a confirmación y al día siguiente vuelve', () => {
    const s = setup();
    const levelNow = () => {
      s.stage.play(party);
      const me = {};
      const m = s.stage.open('setup_done', () => true, me);
      if (m !== null) s.stage.claim(m, me);
      return m?.level;
    };
    expect(levelNow()).toBe('celebrate');
    expect(levelNow()).toBe('confirm');
    s.setDay('2026-12-24');
    expect(levelNow()).toBe('celebrate');
  });
});

describe('avisar de los cambios', () => {
  it('avisa al reproducir, al reclamar y al acabarse la espera, y deja de avisar al soltar', () => {
    const s = setup();
    const seen = vi.fn();
    const off = s.stage.subscribe(seen);
    s.stage.play(backup);
    s.tick(CLAIM_MS);
    s.stage.play(backup);
    s.mount('backup_verified', null);
    expect(seen).toHaveBeenCalledTimes(4);
    off();
    s.stage.play(backup);
    expect(seen).toHaveBeenCalledTimes(4);
  });
});
