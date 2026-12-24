import { Component, inject, signal } from '@angular/core';
import { AsignacionMesero, CajaDeliveryAbierta, ConfiguracionService } from '../../core/services/configuracion-service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, catchError, exhaustMap, filter, interval, merge } from 'rxjs';
import { ReverbService } from '../../core/services/reverb-service';
import { LocationMap, MapLocation } from '../../shared/components/location-map/location-map';

type CampoAsignacion = Exclude<keyof AsignacionMesero, 'id'>;

@Component({
  selector: 'app-configuracion',
  imports: [LocationMap],
  template: `
    <header><h1>Configuración</h1><p>Personaliza el funcionamiento de tu negocio.</p></header>
    <div class="settings-layout">
      <nav aria-label="Secciones de configuración"><button type="button" aria-current="page">General</button></nav>
      <div class="settings-sections"><section aria-labelledby="pos-title">
        <h2 id="pos-title">POS</h2><p>Opciones del punto de venta.</p>
        <label class="setting"><input type="checkbox" [checked]="config.permiteFechaTrabajo()" [disabled]="cargando() || guardando()" (change)="guardar($any($event.target).checked)">
          <span><strong>Edición de fecha de trabajo</strong><small>Permite elegir la fecha y hora de trabajo al crear o editar órdenes. Si está desactivado, las nuevas órdenes usan la fecha y hora del sistema y las existentes conservan su fecha original.</small></span>
        </label>
        <p class="hint">Los cambios se guardan automáticamente. La programación de preórdenes se mantiene disponible.</p>
        <p role="status" aria-live="polite">{{ estado() }}</p>
        @if (error()) { <p role="alert" class="error">{{ error() }}</p><button type="button" (click)="cargar()">Volver a cargar</button> }
      </section>
      <section aria-labelledby="grill-voice-title">
        <h2 id="grill-voice-title">Parrilla</h2>
        <label class="setting">
          <input type="checkbox" role="switch" [checked]="config.vozParrillaHabilitada()" [disabled]="cargando() || guardandoVozParrilla()"
            (change)="guardarVozParrilla($any($event.target))">
          <span><strong>Asistente de voz</strong><small>Permite consultar la cola y confirmar fichas listas por voz. Cada equipo de Parrilla debe autorizar su micrófono.</small></span>
        </label>
        <p role="status">{{ estadoVozParrilla() }}</p>
      </section>
      <section aria-labelledby="service-title">
        <h2 id="service-title">Asignación de meseros</h2>
        <p>Elige qué fichas recibe cada mesero automáticamente. Con Tablero de Delivery puede ver las ubicaciones, cobrar y marcar platos devueltos.</p>
        <div class="waiter-list">
          @for (mesero of config.meserosDelivery(); track mesero.id) {
            @if (asignaciones().get(mesero.id); as valores) {
              <fieldset class="waiter-option">
                <legend>{{ mesero.nombre }}</legend>
                <div class="waiter-destinations">
                  @for (opcion of opcionesAsignacion; track opcion.campo) {
                    <label>
                      <input type="checkbox" [checked]="valores[opcion.campo] || (opcion.campo === 'tablero_delivery' && valores.delivery)"
                        [disabled]="cargando() || guardandoDelivery() || (opcion.campo === 'tablero_delivery' && valores.delivery)"
                        (change)="cambiarAsignacion(mesero.id, opcion.campo, $any($event.target).checked)">
                      <span>{{ opcion.etiqueta }}</span>
                    </label>
                  }
                </div>
                @if (valores.delivery) { <small>Tablero incluido con Delivery automático.</small> }
              </fieldset>
            }
          } @empty { <p class="hint">No hay usuarios con rol Mesero.</p> }
        </div>
        <div class="save-location"><button type="button" [disabled]="cargando() || guardandoDelivery() || !asignacionesEditadas().size" (click)="guardarMeserosDelivery()">{{ guardandoDelivery() ? 'Guardando…' : 'Guardar asignaciones' }}</button></div>
        @if (mensajeAsignaciones()) { <p role="status">{{ mensajeAsignaciones() }}</p> }
        <div class="setting delivery-cash-setting">
          <div>
            <strong id="delivery-cash-title">Caja para efectivo de Delivery</strong>
            @if (cargando()) {
              <small>Buscando cajas abiertas…</small>
            } @else if (config.cajasDeliveryAbiertas().length === 1) {
              <p><strong>{{ nombreCajaDelivery(config.cajasDeliveryAbiertas()[0]) }}</strong> · Automática</p>
              <small>Es la única caja abierta. Aquí se registrarán los cobros en efectivo.</small>
            } @else if (config.cajasDeliveryAbiertas().length > 1) {
              <select class="delivery-cash-owner" aria-labelledby="delivery-cash-title"
                [disabled]="guardandoCajaDelivery()" (change)="guardarCajaDelivery($any($event.target))">
                <option value="" disabled [selected]="!config.cajaDeliveryId()">Elige una caja abierta</option>
                @for (caja of config.cajasDeliveryAbiertas(); track caja.id) {
                  <option [value]="caja.id" [selected]="caja.id === config.cajaDeliveryId()">{{ nombreCajaDelivery(caja) }}</option>
                }
              </select>
              @if (!config.cajaDeliveryId()) { <small>Elige dónde se registrarán los cobros en efectivo. Mientras tanto, puedes cobrar por QR.</small> }
            } @else {
              <small>No hay cajas abiertas. El tablero permite cobrar por QR.</small>
            }
          </div>
        </div>
        @if (mensajeCajaDelivery()) { <p role="status">{{ mensajeCajaDelivery() }}</p> }
      </section>
      <section aria-labelledby="restaurant-title">
        <h2 id="restaurant-title">Ubicación del restaurante</h2>
        <p>Marca el punto desde donde salen los meseros. Se usará como inicio de las rutas de delivery.</p>
        <app-location-map [editable]="true" [latitud]="restaurante()?.latitud ?? null" [longitud]="restaurante()?.longitud ?? null" (locationChange)="seleccionarRestaurante($event)" />
        <div class="save-location"><button type="button" [disabled]="!restaurante() || guardandoUbicacion()" (click)="guardarRestaurante()">{{ guardandoUbicacion() ? 'Guardando…' : 'Guardar ubicación del restaurante' }}</button></div>
      </section></div>
    </div>`,
  styles: [`:host{display:block;padding:clamp(16px,3vw,32px);color:var(--color-text)}h1{margin:0;font-size:1.7rem}header p,section>p{color:var(--color-text-secondary)}.settings-layout{display:grid;grid-template-columns:200px minmax(0,1fr);gap:24px;margin-top:24px}.settings-sections{display:grid;gap:18px}nav,section{background:var(--color-surface);border:1px solid var(--color-border);border-radius:12px;padding:20px}nav{align-self:start;padding:8px}button{font:inherit;cursor:pointer;padding:12px;border-radius:8px;border:1px solid var(--color-border);background:var(--color-surface);color:var(--color-text)}.delivery-cash-owner{display:block;margin-top:8px;padding:10px;border-radius:8px;border:1px solid var(--color-border);background:var(--color-surface);color:var(--color-text);font:inherit;max-width:100%}button:disabled{opacity:.55;cursor:default}nav button{width:100%;text-align:left;background:var(--color-primary);color:var(--color-on-primary,#fff);font-weight:700}h2{margin-top:0}.setting{display:flex;gap:14px;align-items:flex-start;padding:20px 0;border-top:1px solid var(--color-border);cursor:pointer}.setting input,.waiter-option input{width:22px;height:22px;flex-shrink:0;accent-color:var(--color-primary)}small{display:block;line-height:1.6;margin-top:8px;color:var(--color-text-secondary);max-width:680px}.hint{font-size:.85rem}.error{color:var(--color-danger)}.waiter-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:16px}.waiter-option{margin:0;min-width:0;padding:8px 12px;border:1px solid var(--color-border);border-radius:10px;background:var(--color-hover)}.waiter-option legend{font-weight:700;padding:0 4px}.waiter-destinations{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 8px}.waiter-destinations label{display:flex;align-items:center;gap:7px;min-height:44px;font-size:.9rem;overflow-wrap:anywhere;cursor:pointer}.waiter-option small{margin-top:3px}.save-location{display:flex;justify-content:flex-end;margin-top:14px}.save-location button{border-color:var(--color-primary);background:var(--color-primary);color:var(--color-on-primary,#fff);font-weight:700}@media(max-width:700px){.settings-layout{grid-template-columns:1fr;gap:12px}.waiter-list{grid-template-columns:1fr}}`]
})
export class Configuracion {
  readonly config = inject(ConfiguracionService);
  readonly cargando = signal(true);
  readonly guardando = signal(false);
  readonly estado = signal('Cargando configuración…');
  readonly error = signal('');
  readonly restaurante = signal<MapLocation | null>(null);
  readonly guardandoUbicacion = signal(false);
  readonly guardandoDelivery = signal(false);
  readonly guardandoCajaDelivery = signal(false);
  readonly mensajeCajaDelivery = signal('');
  readonly guardandoVozParrilla = signal(false);
  readonly estadoVozParrilla = signal('');
  readonly opcionesAsignacion: { campo: CampoAsignacion; etiqueta: string }[] = [
    { campo: 'mesa', etiqueta: 'Mesa' },
    { campo: 'llevar', etiqueta: 'Para llevar' },
    { campo: 'delivery', etiqueta: 'Delivery' },
    { campo: 'tablero_delivery', etiqueta: 'Tablero de Delivery' },
  ];
  readonly asignaciones = signal<ReadonlyMap<number, AsignacionMesero>>(new Map());
  readonly asignacionesEditadas = signal<ReadonlySet<number>>(new Set());
  readonly mensajeAsignaciones = signal('');
  constructor() {
    const reverb = inject(ReverbService);
    merge(reverb.escucharCanal('canal-caja', '.CajaActualizada'), interval(30_000)).pipe(
      filter(() => document.visibilityState === 'visible' && !this.cargando()
        && !this.guardandoCajaDelivery() && !this.guardandoDelivery()),
      exhaustMap(() => this.config.cargar().pipe(catchError(() => EMPTY))),
      takeUntilDestroyed(),
    ).subscribe();
    this.cargar();
  }
  cargar() {
    this.cargando.set(true); this.error.set('');
    this.config.cargar().subscribe({
      next: () => { this.restaurante.set(this.config.ubicacionRestaurante()); this.cargarAsignaciones(); this.cargando.set(false); this.estado.set(''); },
      error: () => { this.estado.set(''); this.error.set('No se pudo cargar la configuración. Intenta nuevamente.'); }
    });
  }
  guardar(value: boolean) {
    const previous = this.config.permiteFechaTrabajo();
    this.config.permiteFechaTrabajo.set(value);
    this.guardando.set(true); this.error.set(''); this.estado.set('Guardando…');
    this.config.guardarFechaTrabajo(value).subscribe({
      next: () => { this.guardando.set(false); this.estado.set('Cambios guardados'); },
      error: () => { this.config.permiteFechaTrabajo.set(previous); this.guardando.set(false); this.estado.set(''); this.error.set('No se guardó el cambio. Intenta nuevamente.'); }
    });
  }
  seleccionarRestaurante(value: MapLocation) { this.restaurante.set(value); }
  guardarVozParrilla(control: HTMLInputElement): void {
    this.guardandoVozParrilla.set(true);
    this.estadoVozParrilla.set('Guardando…');
    this.config.guardarVozParrilla(control.checked).subscribe({
      next: () => {
        control.checked = this.config.vozParrillaHabilitada();
        this.guardandoVozParrilla.set(false);
        this.estadoVozParrilla.set(control.checked ? 'Asistente habilitado.' : 'Asistente deshabilitado.');
      },
      error: () => {
        control.checked = this.config.vozParrillaHabilitada();
        this.guardandoVozParrilla.set(false);
        this.estadoVozParrilla.set('No se pudo guardar el cambio.');
      },
    });
  }
  private cargarAsignaciones(): void {
    this.asignaciones.set(new Map(this.config.meserosDelivery().map(mesero => [mesero.id, {
      id: mesero.id,
      mesa: mesero.mesa ?? true,
      llevar: mesero.llevar ?? true,
      delivery: mesero.seleccionado,
      tablero_delivery: mesero.tablero_delivery ?? false,
    }])));
    this.asignacionesEditadas.set(new Set());
  }

  cambiarAsignacion(id: number, campo: CampoAsignacion, habilitado: boolean): void {
    const anterior = this.asignaciones().get(id);
    if (!anterior || (campo === 'tablero_delivery' && anterior.delivery)) return;
    this.asignaciones.update(meseros => new Map(meseros).set(id, { ...anterior, [campo]: habilitado }));
    this.asignacionesEditadas.update(ids => new Set(ids).add(id));
    this.mensajeAsignaciones.set('');
  }

  guardarMeserosDelivery(): void {
    const cambios = [...this.asignaciones().values()].filter(mesero => this.asignacionesEditadas().has(mesero.id));
    if (!cambios.length) return;
    this.guardandoDelivery.set(true);
    this.config.guardarAsignacionesMeseros(cambios).subscribe({
      next: () => {
        this.cargarAsignaciones();
        this.guardandoDelivery.set(false);
        this.mensajeAsignaciones.set('Asignaciones guardadas.');
      },
      error: error => {
        this.guardandoDelivery.set(false);
        this.mensajeAsignaciones.set(error?.error?.message || 'No se pudieron guardar las asignaciones.');
      },
    });
  }
  guardarRestaurante() {
    const value = this.restaurante();
    if (!value) return;
    this.guardandoUbicacion.set(true); this.error.set(''); this.estado.set('Guardando ubicación…');
    this.config.guardarUbicacionRestaurante(value).subscribe({
      next: () => { this.guardandoUbicacion.set(false); this.estado.set('Ubicación del restaurante guardada'); },
      error: () => { this.guardandoUbicacion.set(false); this.estado.set(''); this.error.set('No se pudo guardar la ubicación del restaurante.'); }
    });
  }

  nombreCajaDelivery(caja: CajaDeliveryAbierta): string {
    return caja.responsable ? `Caja #${caja.id} · ${caja.responsable}` : `Caja #${caja.id}`;
  }

  guardarCajaDelivery(control: HTMLSelectElement): void {
    const id = Number(control.value);
    if (!id) return;
    this.guardandoCajaDelivery.set(true);
    this.mensajeCajaDelivery.set('Guardando caja…');
    this.config.guardarCajaDelivery(id).subscribe({
      next: () => {
        this.guardandoCajaDelivery.set(false);
        this.mensajeCajaDelivery.set('Caja de delivery guardada.');
      },
      error: error => {
        control.value = String(this.config.cajaDeliveryId() ?? '');
        this.config.cargar().pipe(catchError(() => EMPTY)).subscribe();
        this.guardandoCajaDelivery.set(false);
        this.mensajeCajaDelivery.set(error?.error?.message || 'No se pudo guardar la caja de delivery.');
      },
    });
  }
}
