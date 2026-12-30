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

const ANILLO_DOCTOR_STRANGE = 'El anillo de Doctor Strange';

export function nombreVisibleLogro(nombre: string): string {
 return nombre === 'El anillo de portales' ? ANILLO_DOCTOR_STRANGE : nombre;
}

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
 { nombre: 'La Máscara', archivo: 'mascara-stanley', efecto: 'destello', escalon: 5 },
 { nombre: 'Los guantes de Rocky', archivo: 'guantes-rocky', efecto: 'suave', escalon: 1 },
 { nombre: 'El ámbar del dinosaurio', archivo: 'ambar-dinosaurio', efecto: 'energia', escalon: 2 },
 { nombre: 'El escudo del Capitán América', archivo: 'escudo-capitan-america', efecto: 'vuelo', escalon: 3 },
 { nombre: 'El tridente de Aquaman', archivo: 'tridente-aquaman', efecto: 'velo', escalon: 4 },
 { nombre: 'La Daga del Tiempo', archivo: 'daga-tiempo', efecto: 'tiempo', escalon: 5 },
 { nombre: 'TARS', archivo: 'tars', efecto: 'tars', escalon: 6 },
 { nombre: 'La Varita de Saúco', archivo: 'varita-sauco', efecto: 'varita', escalon: 7 },
 { nombre: ANILLO_DOCTOR_STRANGE, archivo: 'anillo-portales', efecto: 'energia', escalon: 8 },
 { nombre: 'La Estrella de la Muerte', archivo: 'estrella-muerte', efecto: 'vuelo', escalon: 9 },
 { nombre: 'La casa voladora de Up', archivo: 'casa-up', efecto: 'vuelo', escalon: 1 },
 { nombre: 'La máquina de escribir de El resplandor', archivo: 'maquina-resplandor', efecto: 'velo', escalon: 2 },
 { nombre: 'El Corazón del Océano', archivo: 'corazon-oceano', efecto: 'destello', escalon: 3 },
 { nombre: 'El huevo de Alien', archivo: 'huevo-alien', efecto: 'humo', escalon: 4 },
 { nombre: 'El casco de Iron Man', archivo: 'casco-iron-man', efecto: 'energia', escalon: 5 },
 { nombre: 'La máscara del Depredador', archivo: 'mascara-depredador', efecto: 'termica', escalon: 6 },
 { nombre: 'El casco de Darth Vader', archivo: 'casco-darth-vader', efecto: 'velo', escalon: 7 },
 { nombre: 'El endoesqueleto T-800', archivo: 'endoesqueleto-t800', efecto: 'destello', escalon: 8 },
 { nombre: 'El monolito de 2001', archivo: 'monolito-2001', efecto: 'tiempo', escalon: 9 },
 { nombre: 'Teléfono satelital', subtitulo: 'Jurassic Park III', archivo: 'telefono-espinosaurio', efecto: 'destello', escalon: 1 },
 { nombre: 'Tótem de El origen', archivo: 'peonza-origen', efecto: 'tiempo', escalon: 2 },
 { nombre: 'Jar Jar Binks', archivo: 'jar-jar-binks', efecto: 'vuelo', escalon: 3 },
 { nombre: 'La máquina FLDSMDFR', archivo: 'fldsmdfr', efecto: 'energia', escalon: 4 },
 { nombre: 'Isidorito Cañones', archivo: 'isidorito-canones', efecto: 'suave', escalon: 5 },
 { nombre: 'Pistola trofeo', subtitulo: '(Predator 1990)', archivo: 'pistola-depredador', efecto: 'termica', escalon: 6 },
 { nombre: 'El brazo de Cobra', archivo: 'brazo-cobra', efecto: 'energia', escalon: 7 },
 { nombre: 'El disco de identidad de Tron', archivo: 'disco-tron', efecto: 'tiempo', escalon: 8 },
 { nombre: 'La mano del Terminator', archivo: 'mano-terminator', efecto: 'humo', escalon: 9 },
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
 return meta ? LOGROS_CINE.find(logro => logro.nombre === nombreVisibleLogro(meta.nombre)) : undefined;
}

export function nivelVisualLogro(meta: { nombre: string } | undefined): number {
 return aparienciaLogroCine(meta)?.nivel ??
  APARIENCIAS.findIndex(nombre => nombre === meta?.nombre) + 1;
}
