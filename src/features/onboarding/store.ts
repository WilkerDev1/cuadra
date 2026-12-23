// Lo contestado, mientras se contesta. En la sesión del navegador: recargar o ir a otra pantalla y volver no pierde nada.
// Al crear el espacio se vacía.
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { BusinessAnswers, PersonalAnswers, Purpose } from '../../core';
import { NO_ANSWERS } from './flow';

interface AnswersState {
  purpose: Purpose | null;
  personal: PersonalAnswers;
  business: BusinessAnswers;
  setPurpose(purpose: Purpose): void;
  setPersonal(patch: Partial<PersonalAnswers>): void;
  setBusiness(patch: Partial<BusinessAnswers>): void;
  reset(): void;
}

export const useAnswers = create<AnswersState>()(
  persist(
    (set) => ({
      purpose: null,
      ...NO_ANSWERS,
      setPurpose: (purpose) => set({ purpose }),
      setPersonal: (patch) => set((s) => ({ personal: { ...s.personal, ...patch } })),
      setBusiness: (patch) => set((s) => ({ business: { ...s.business, ...patch } })),
      reset: () => set({ purpose: null, ...NO_ANSWERS }),
    }),
    { name: 'cuadra.start', storage: createJSONStorage(() => sessionStorage) },
  ),
);
