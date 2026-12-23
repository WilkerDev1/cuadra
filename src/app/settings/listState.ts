// La lista de Ajustes se vuelve a montar en cada pantalla: aquí queda lo que la persona dejó a medias, para que buscar,
// abrir algo y volver no la devuelva al principio. Al salir de Ajustes se olvida.
import { create } from 'zustand';

interface ListState {
  query: string;
  setQuery(query: string): void;
  /** Desplazamiento de la lista en ancho y de la página en estrecho. */
  scroll: number;
}
export const useListState = create<ListState>((set) => ({ query: '', scroll: 0, setQuery: (query) => set({ query }) }));

let open = 0;
/** Lo llama el marco al montarse; devuelve su limpieza. Entre una pantalla de Ajustes y la siguiente no pasa ni un tic. */
export function enterSettings(): () => void {
  open += 1;
  return () => {
    open -= 1;
    setTimeout(() => {
      if (open === 0) useListState.setState({ query: '', scroll: 0 });
    }, 1000);
  };
}
