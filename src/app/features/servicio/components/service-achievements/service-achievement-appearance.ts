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
 { nombre: 'El látigo de Indiana Jones', archivo: 'latigo-indiana', efecto: 'suave', escalon: 1 },
 { nombre: 'El paraguas volador de Mary Poppins', archivo: 'paraguas-poppins', efecto: 'vuelo', escalon: 2 },
 { nombre: 'El Sombrero Seleccionador', archivo: 'sombrero-seleccionador', efecto: 'velo', escalon: 3 },
 { nombre: 'La kryptonita de Superman', archivo: 'kryptonita-superman', efecto: 'energia', escalon: 4 },
 { nombre: 'La máscara de Stanley', archivo: 'mascara-stanley', efecto: 'destello', escalon: 5 },
].map((logro, index) => {
 const base = '/images/logros/cine/' + logro.archivo;
 return {
  ...logro,
  nivel: APARIENCIAS.length + (logro.escalon ?? index + 1),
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
