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

const LOGROS_CINE = [
 { nombre: 'Wilson', archivo: 'wilson', efecto: 'suave' },
 { nombre: 'El boleto dorado', archivo: 'boleto', efecto: 'suave' },
 { nombre: 'La bicicleta voladora', archivo: 'bicicleta', efecto: 'vuelo' },
 { nombre: 'La capa de invisibilidad', archivo: 'capa', efecto: 'velo' },
 { nombre: 'El neuralizador', archivo: 'neuralizador', efecto: 'destello' },
 { nombre: 'La mochila de protones', archivo: 'protones', efecto: 'energia' },
 { nombre: 'El tablero de Jumanji', archivo: 'jumanji', efecto: 'energia' },
 { nombre: 'El control remoto universal', archivo: 'control', efecto: 'tiempo' },
 { nombre: 'La lámpara del Genio', archivo: 'lampara', efecto: 'humo' },
].map((logro, index) => {
 const base = '/images/logros/cine/' + logro.archivo;
 return {
  ...logro,
  nivel: APARIENCIAS.length + index + 1,
  imagen: base + '.webp',
  banner: 'url("' + base + '-banner.webp")',
 };
});

export type LogroCine = (typeof LOGROS_CINE)[number];

export function aparienciaLogroCine(meta: { nombre: string } | undefined): LogroCine | undefined {
 return LOGROS_CINE.find(logro => logro.nombre === meta?.nombre);
}

export function nivelVisualLogro(meta: { nombre: string } | undefined): number {
 return aparienciaLogroCine(meta)?.nivel ??
  APARIENCIAS.findIndex(nombre => nombre === meta?.nombre) + 1;
}
