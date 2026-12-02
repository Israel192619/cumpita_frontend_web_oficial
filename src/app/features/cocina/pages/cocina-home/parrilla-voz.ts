import { Component, HostListener, OnDestroy, input, signal } from '@angular/core';

export interface FichaVozParrilla {
  clave: string;
  ordenId: number;
  version: number;
  numero: number;
  sufijo: 'A' | 'B' | 'C' | null;
  destino: 'mesa' | 'llevar' | 'delivery';
  ubicacion: string;
  productos: string;
  detalleIds: number[];
}

interface ReconocimientoLocal {
  processLocally: boolean;
  continuous: boolean;
  lang: string;
  onaudiostart: (() => void) | null;
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start(): void;
  abort(): void;
}
interface OpcionesIdioma { langs: string[]; processLocally: true; }
type MotorVoz = {
  new(): ReconocimientoLocal;
  available?(options: OpcionesIdioma): Promise<string>;
  install?(options: OpcionesIdioma): Promise<boolean>;
};

const numeros = 'cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve'.split(' ');
const decenas = 'treinta cuarenta cincuenta sesenta setenta ochenta noventa'.split(' ');
const centenas = 'ciento doscientos trescientos cuatrocientos quinientos seiscientos setecientos ochocientos novecientos'.split(' ');
const palabrasNumero = [...numeros, ...decenas, ...centenas, 'cien', 'un', 'veintiun', 'y'];

export function normalizarVoz(texto: string): string {
  return texto.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/(\d)([abc])\b/g, '$1 $2').replace(/[^a-z0-9]+/g, ' ').trim();
}

export function identificarFichaVoz(texto: string): { numero: number; sufijo?: string; destino?: string } | null {
  const fichas = texto.match(/\b(?:ficha|pedido)\b/g) ?? [];
  const cifras = [...texto.matchAll(/\b(\d+)\b/g)];
  if (fichas.length > 1 || cifras.length > 1) return null;
  const referencia = texto.match(/\b(?:ficha|pedido)\s+(.+)/)?.[1] ?? texto.match(/\b(?:la|el)\s+(.+)/)?.[1] ?? texto;
  const palabras = referencia.split(' ');
  if (cifras.length && palabras[0] !== cifras[0][1]) return null;
  const partes: string[] = [];
  while (palabrasNumero.includes(palabras[0])) partes.push(palabras.shift()!);
  if (!cifras.length && palabras[0] === 'o' && palabrasNumero.includes(palabras[1])) return null;
  let numero = Number(cifras[0]?.[1] ?? 0);
  if (!cifras.length) {
    for (const parte of partes) {
      if (parte === 'y') continue;
      if (parte === 'cien') numero += 100;
      else if (parte === 'un') numero += 1;
      else if (parte === 'veintiun') numero += 21;
      else if (centenas.includes(parte)) numero += (centenas.indexOf(parte) + 1) * 100;
      else if (decenas.includes(parte)) numero += (decenas.indexOf(parte) + 3) * 10;
      else numero += numeros.indexOf(parte);
    }
  }
  if (!Number.isSafeInteger(numero) || numero <= 0) return null;
  const sufijo = cifras.length ? texto.match(/\b\d+\s+([abc])\b/)?.[1] : palabras[0];
  const destinos = texto.match(/\b(mesa|llevar|delivery)\b/g) ?? [];
  if (new Set(destinos).size > 1) return null;
  return { numero, sufijo: /^[abc]$/.test(sufijo ?? '') ? sufijo!.toUpperCase() : undefined, destino: destinos[0] };
}

@Component({
  selector: 'app-parrilla-voz',
  template: `
    <section class="voz" aria-label="Asistente de voz de Parrilla">
      <div>
        <strong>Asistente de voz</strong><span role="status">{{ estado() }}</span>
        @if (!activo() && ofrecerEnLinea()) {
          <span id="parrilla-voz-en-linea">Requiere internet y se activa para una sola consulta o confirmación. El navegador puede enviar el audio durante esa interacción a su servicio de voz.</span>
        }
      </div>
      @if (activo()) {
        <button type="button" (click)="desactivar()">Pausar micrófono</button>
      } @else if (ofrecerEnLinea()) {
        <div class="voz-opciones">
          <button type="button" [disabled]="configurando()" (click)="activar()">Reintentar voz local</button>
          <button type="button" [disabled]="configurando()" aria-describedby="parrilla-voz-en-linea" (click)="activarEnLinea()">Hablar una vez en línea</button>
        </div>
      } @else {
        <button type="button" [disabled]="configurando()" (click)="activar()">{{ configurando() ? 'Preparando voz…' : 'Activar micrófono' }}</button>
      }
    </section>`,
  styles: [`
    .voz{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.65rem;margin:.5rem 0;padding:.65rem .8rem;border:1px solid var(--color-border);border-radius:10px;background:var(--color-surface);color:var(--color-text)}
    .voz div{display:grid;gap:.2rem}.voz span{color:var(--color-text-secondary);font-size:.82rem}
    .voz .voz-opciones{display:flex;flex-wrap:wrap;gap:.4rem}
    .voz button{min-height:38px;padding:.4rem .7rem;border:1px solid var(--color-border);border-radius:8px;background:var(--color-hover);color:var(--color-text);font:inherit;cursor:pointer}
    .voz button:disabled{opacity:.65;cursor:default}.voz button:focus-visible{outline:2px solid var(--color-primary);outline-offset:2px}
  `],
})
export class ParrillaVoz implements OnDestroy {
  readonly fichas = input.required<FichaVozParrilla[]>();
  readonly tableroDisponible = input.required<boolean>();
  readonly marcarLista = input.required<(ficha: FichaVozParrilla) => Promise<void>>();
  readonly estado = signal('Activa el micrófono de este equipo para usar «Oye, Toñito».');
  readonly configurando = signal(false);
  readonly activo = signal(false);
  readonly ofrecerEnLinea = signal(false);
  private motor?: MotorVoz;
  private modoLocal = true;
  private idioma = '';
  private reconocimiento?: ReconocimientoLocal;
  private reinicio?: ReturnType<typeof setTimeout>;
  private tiempoVoz?: ReturnType<typeof setTimeout>;
  private finSesionEnLinea?: ReturnType<typeof setTimeout>;
  private volverEspera?: ReturnType<typeof setTimeout>;
  private hablando = false;
  private guardando = false;
  private destruido = false;
  private conversacionHasta = 0;
  private confirmacion?: { ficha: FichaVozParrilla; hasta: number };
  private ultimaRespuesta = '';

  async activar(): Promise<void> {
    if (this.activo() || this.configurando()) return;
    const motores = this.motoresDelNavegador();
    const motor = motores
      .find(opcion => opcion?.available && 'processLocally' in opcion.prototype);
    if (!motores.length || !('speechSynthesis' in window)) {
      this.estado.set('Este navegador no admite el asistente de voz. Prueba con Chrome actualizado.');
      return;
    }
    if (!motor) {
      this.mostrarAlternativaEnLinea('Este navegador no admite el reconocimiento de voz local.');
      return;
    }
    this.configurando.set(true);
    this.estado.set('Comprobando reconocimiento de español en el dispositivo…');
    const inicio = new SpeechSynthesisUtterance('Preparando la voz de Parrilla.');
    inicio.lang = 'es';
    speechSynthesis.speak(inicio);
    try {
      const opciones = (lang: string): OpcionesIdioma => ({ langs: [lang], processLocally: true });
      const idiomas = ['es-BO', 'es-ES', 'es-MX', 'es-US'];
      const estados = await Promise.all(idiomas.map(lang => motor.available!(opciones(lang)).catch(() => 'unavailable')));
      if (this.destruido) return;
      let indice = estados.indexOf('available');
      if (indice < 0) {
        const instalables = idiomas.filter((_, i) => estados[i] === 'downloadable' || estados[i] === 'downloading');
        if (!instalables.length || !motor.install) throw new Error('Este equipo no ofrece un paquete local de español.');
        this.estado.set('Descargando el paquete local de español…');
        for (const idioma of instalables) {
          const instalado = await motor.install(opciones(idioma)).catch(() => false);
          if (this.destruido) return;
          if (instalado) {
            indice = idiomas.indexOf(idioma);
            break;
          }
        }
        if (indice < 0) throw new Error('Chrome ofreció el paquete local de español, pero la descarga no se completó.');
      }
      if (this.destruido) return;
      this.ofrecerEnLinea.set(false);
      this.iniciar(motor, idiomas[indice], true);
    } catch (error) {
      if (!this.destruido) this.mostrarAlternativaEnLinea(error instanceof Error ? error.message : 'No se pudo preparar la voz local.');
    } finally {
      if (!this.destruido) this.configurando.set(false);
    }
  }

  activarEnLinea(): void {
    if (this.activo() || this.configurando() || !this.ofrecerEnLinea()) return;
    const motor = this.motoresDelNavegador()[0];
    if (motor) this.iniciar(motor, 'es-ES', false);
  }

  private motoresDelNavegador(): MotorVoz[] {
    const browser = window as Window & { SpeechRecognition?: MotorVoz; webkitSpeechRecognition?: MotorVoz };
    return [browser.SpeechRecognition, browser.webkitSpeechRecognition].filter((motor): motor is MotorVoz => !!motor);
  }

  private mostrarAlternativaEnLinea(mensaje: string): void {
    this.ofrecerEnLinea.set(true);
    this.estado.set(mensaje);
  }

  private iniciar(motor: MotorVoz, idioma: string, local: boolean): void {
    this.motor = motor;
    this.idioma = idioma;
    this.modoLocal = local;
    this.activo.set(true);
    if (local) {
      this.responder('Voz de Parrilla activada. Di oye, Toñito.');
    } else {
      this.conversacionHasta = Date.now() + 12000;
      this.finSesionEnLinea = setTimeout(() => {
        if (this.guardando || this.hablando) {
          this.confirmacion = undefined;
          this.conversacionHasta = 0;
        } else {
          this.desactivar('Voz en línea cerrada.');
        }
      }, 30000);
      this.escuchar();
    }
  }

  desactivar(mensaje = 'Micrófono en pausa.'): void {
    this.activo.set(false);
    this.confirmacion = undefined;
    this.conversacionHasta = 0;
    this.cortarEscucha();
    clearTimeout(this.finSesionEnLinea);
    clearTimeout(this.tiempoVoz);
    this.hablando = false;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    this.estado.set(mensaje);
  }

  ngOnDestroy(): void {
    this.destruido = true;
    if (this.activo() || this.configurando()) this.desactivar();
  }

  @HostListener('document:visibilitychange')
  cambiarVisibilidad(): void {
    if (document.hidden) {
      if (this.activo() && !this.modoLocal) {
        this.desactivar('Voz en línea cerrada.');
        return;
      }
      this.confirmacion = undefined;
      this.conversacionHasta = 0;
      this.cortarEscucha();
    } else if (this.activo() && !this.hablando) {
      this.escuchar();
    }
  }

  private escuchar(): void {
    if (!this.activo() || document.hidden || this.hablando || this.reconocimiento || !this.motor) return;
    const esperandoRespuesta = this.esperandoRespuesta();
    if (!this.modoLocal && !esperandoRespuesta) {
      this.desactivar('Voz en línea cerrada.');
      return;
    }
    const reconocimiento = new this.motor();
    this.reconocimiento = reconocimiento;
    reconocimiento.lang = this.idioma;
    if ('processLocally' in reconocimiento) reconocimiento.processLocally = this.modoLocal;
    reconocimiento.continuous = this.modoLocal;
    reconocimiento.onaudiostart = () => {
      if (this.reconocimiento === reconocimiento) {
        const esperaLocal = 'En espera · Di «Oye, Toñito» o «Toñito»';
        this.estado.set(!this.modoLocal ? 'Escuchando esta consulta en línea…'
          : esperandoRespuesta ? 'Esperando tu respuesta…' : esperaLocal);
        if (this.modoLocal && esperandoRespuesta) {
          clearTimeout(this.volverEspera);
          this.volverEspera = setTimeout(() => {
            if (this.reconocimiento === reconocimiento) this.estado.set(esperaLocal);
          }, Math.max(0, Math.max(this.conversacionHasta, this.confirmacion?.hasta ?? 0) - Date.now()));
        }
      }
    };
    reconocimiento.onresult = event => {
      if (this.reconocimiento !== reconocimiento || this.guardando) return;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal && this.escucharFrase(normalizarVoz(result[0].transcript))) break;
      }
    };
    reconocimiento.onend = () => {
      if (this.reconocimiento !== reconocimiento) return;
      this.reconocimiento = undefined;
      if (this.modoLocal) this.reinicio = setTimeout(() => this.escuchar(), 450);
      else this.desactivar('Voz en línea cerrada.');
    };
    reconocimiento.onerror = ({ error }) => {
      if (this.reconocimiento !== reconocimiento || error === 'no-speech' || error === 'aborted') return;
      this.desactivar();
      if (this.modoLocal && error === 'language-not-supported') {
        this.mostrarAlternativaEnLinea('Este equipo no pudo iniciar el reconocimiento local en español.');
        return;
      }
      this.estado.set(error === 'not-allowed' || error === 'service-not-allowed'
        ? 'Autoriza el micrófono del navegador y vuelve a activarlo.'
        : error === 'network'
          ? 'El servicio de voz del navegador no respondió. Revisa internet y vuelve a activarlo.'
          : 'Se interrumpió el reconocimiento. Revisa el micrófono y vuelve a activarlo.');
    };
    try {
      this.estado.set('Iniciando micrófono…');
      reconocimiento.start();
    } catch {
      this.desactivar();
      this.estado.set('No se pudo iniciar el micrófono. Vuelve a activarlo.');
    }
  }

  private cortarEscucha(): void {
    clearTimeout(this.reinicio);
    clearTimeout(this.volverEspera);
    const reconocimiento = this.reconocimiento;
    this.reconocimiento = undefined;
    reconocimiento?.abort();
  }

  private escucharFrase(frase: string): boolean {
    if (!frase) return false;
    const ahora = Date.now();
    const activacion = /^(?:(?:oye|hola) )?tonito\b/;
    if (activacion.test(frase)) {
      frase = frase.replace(activacion, '').trim();
      this.conversacionHasta = ahora + 15000;
    } else if (!this.confirmacion && ahora > this.conversacionHasta) {
      return false;
    }
    if (this.confirmacion) {
      if (ahora > this.confirmacion.hasta) {
        this.confirmacion = undefined;
        if (!this.conversacionHasta || ahora > this.conversacionHasta) return false;
      } else if (/^(?:si )?confirmo$/.test(frase)) {
        const ficha = this.confirmacion.ficha;
        this.confirmacion = undefined;
        void this.confirmar(ficha);
        return true;
      } else if (/^(no\b|cancela\b|cancelar\b|todavia no\b|aun no\b|falta\b)/.test(frase)) {
        this.confirmacion = undefined;
        this.responder('La ficha sigue pendiente.');
        return true;
      } else if (/^repite$/.test(frase)) {
        this.preguntar(this.confirmacion.ficha);
        return true;
      } else {
        return false;
      }
    }
    if (!frase) { this.responder('Te escucho.'); return true; }
    this.conversacionHasta = 0;
    if (!this.tableroDisponible()) {
      this.responder('La cola de hoy no está disponible ahora.');
    } else if (/\b(sigue|siguiente|proxima)\b/.test(frase)) {
      const ficha = this.fichas()[0];
      this.responder(ficha ? `Sigue ${this.descripcion(ficha)}. Pendiente: ${ficha.productos}.` : 'No hay fichas pendientes en Parrilla.');
    } else if (/\b(cuantas|cuantos)\b.*\bpendientes?\b/.test(frase)) {
      this.responder(`Fichas pendientes en Parrilla: ${this.fichas().length}.`);
    } else if (/\b(list[oa]s?|terminad[oa]s?)\b/.test(frase) && !/\b(no|falta|faltan|casi)\b/.test(frase)) {
      const id = identificarFichaVoz(frase);
      const fichas = id ? this.fichas().filter(ficha => ficha.numero === id.numero
        && (!id.sufijo || ficha.sufijo === id.sufijo) && (!id.destino || ficha.destino === id.destino)) : [];
      if (fichas.length === 1) this.preguntar(fichas[0]);
      else this.responder(fichas.length > 1 ? 'Hay más de una ficha con ese número. Di el número y si es para mesa, llevar o delivery.'
        : 'No identifiqué una ficha pendiente. Di, por ejemplo, ficha diecinueve lista.');
    } else if (frase === 'repite' && this.ultimaRespuesta) {
      this.responder(this.ultimaRespuesta);
    } else {
      this.responder('Puedes preguntar qué ficha sigue, cuántas están pendientes o decir el número de una ficha lista.');
    }
    return true;
  }

  private descripcion(ficha: FichaVozParrilla): string {
    return `ficha ${ficha.numero}${ficha.sufijo ? ' ' + ficha.sufijo : ''}, ${ficha.ubicacion}`;
  }

  private preguntar(ficha: FichaVozParrilla): void {
    this.confirmacion = { ficha, hasta: Date.now() + 25000 };
    this.responder(`¿Marco lista en Parrilla la ${this.descripcion(ficha)}? Pendiente: ${ficha.productos}. Di confirmo o cancela.`);
  }

  private esperandoRespuesta(): boolean {
    const ahora = Date.now();
    return ahora < this.conversacionHasta || (this.confirmacion?.hasta ?? 0) > ahora;
  }

  private async confirmar(ficha: FichaVozParrilla): Promise<void> {
    this.guardando = true;
    this.conversacionHasta = 0;
    this.cortarEscucha();
    try {
      await this.marcarLista()(ficha);
      this.responder(`Registrada como lista en Parrilla la ${this.descripcion(ficha)}.`);
    } catch (error) {
      this.responder(error instanceof Error && error.message.startsWith('La ficha cambió')
        ? error.message : 'No pude confirmar el cambio. Consulta la ficha de nuevo.');
    } finally {
      this.guardando = false;
    }
  }

  private responder(texto: string): void {
    if (!this.activo() || document.hidden) return;
    this.ultimaRespuesta = texto;
    this.estado.set(texto);
    this.cortarEscucha();
    this.hablando = true;
    clearTimeout(this.tiempoVoz);
    speechSynthesis.cancel();
    const mensaje = new SpeechSynthesisUtterance(texto);
    mensaje.lang = this.idioma;
    const voz = speechSynthesis.getVoices().find(voz => voz.localService && voz.lang.toLowerCase().startsWith('es'));
    if (voz) mensaje.voice = voz;
    const terminar = () => {
      clearTimeout(this.tiempoVoz);
      this.hablando = false;
      if (this.activo() && (this.modoLocal || this.esperandoRespuesta())) {
        this.reinicio = setTimeout(() => this.escuchar(), 400);
      } else if (this.activo()) {
        this.desactivar(texto);
      }
    };
    mensaje.onend = terminar;
    mensaje.onerror = event => {
      if (event.error === 'canceled' || event.error === 'interrupted') return;
      this.desactivar();
      this.estado.set('No se pudo reproducir la voz. Revisa el sonido y vuelve a activarla.');
    };
    this.tiempoVoz = setTimeout(() => { speechSynthesis.cancel(); terminar(); }, 18000);
    speechSynthesis.speak(mensaje);
  }
}
