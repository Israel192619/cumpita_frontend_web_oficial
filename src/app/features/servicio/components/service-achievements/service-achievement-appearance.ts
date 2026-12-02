// La apariencia pertenece al objeto, no a su posición en una edición.
const APARIENCIAS = [
  "Brújula de Jack Sparrow",
  "Sable de luz",
  "Anillo Único",
  "DeLorean",
  "Stormbreaker",
  "Guantelete del Infinito",
  "TemPad de Aquel que Permanece",
  "Trono de Yggdrasil (Dios Loki)",
  "Máscara de Doctor Doom",
  "Las Pastillas Roja y Azul",
  "Bombilla de Thomas Edison",
  "Un gran salto · La Luna",
  "Estación Espacial Internacional",
  "Voyager 1"
] as const;
export function nivelVisualLogro(meta: { nombre: string } | undefined): number {
 return meta ? APARIENCIAS.findIndex(nombre => nombre === meta.nombre) + 1 : 0;
}
