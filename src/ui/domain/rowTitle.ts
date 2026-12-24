/** El nombre y lo que lleva entre paréntesis al final: «Nómina de la quincena» y «(los tres empleados)». Sin él, `null`. */
export function splitAside(title: string): [name: string, aside: string | null] {
  const m = /^(.*\S)\s+(\([^()]+\))$/u.exec(title.trim());
  return m === null ? [title, null] : [m[1]!, m[2]!];
}
