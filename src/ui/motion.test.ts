import { describe, expect, it } from 'vitest';
import { isSkippedTransition } from './motion';

describe('transición de vista que no llega a verse', () => {
  it('reconoce los tres motivos con los que el navegador la abandona', () => {
    expect(isSkippedTransition(new DOMException('Transition was aborted because of timeout in DOM update', 'TimeoutError'))).toBe(true);
    expect(isSkippedTransition(new DOMException('Transition was skipped', 'AbortError'))).toBe(true);
    expect(isSkippedTransition(new DOMException('Transition was aborted because of invalid state', 'InvalidStateError'))).toBe(true);
  });

  it('no esconde ningún otro error', () => {
    expect(isSkippedTransition(new DOMException('The operation timed out', 'TimeoutError'))).toBe(false);
    expect(isSkippedTransition(new DOMException('A transaction is not active', 'InvalidStateError'))).toBe(false);
    expect(isSkippedTransition(new Error('Transition was skipped'))).toBe(false);
    expect(isSkippedTransition(undefined)).toBe(false);
  });
});
