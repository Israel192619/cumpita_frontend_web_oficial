import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { EMPTY, catchError, switchMap, tap } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ReverbService } from './reverb-service';
import { environment } from '../../../environments/environment';

export interface UbicacionRestaurante { latitud: number; longitud: number; }
export interface AsignacionMesero {
  id: number;
  mesa: boolean;
  llevar: boolean;
  delivery: boolean;
  tablero_delivery: boolean;
}
interface MeseroDeliveryAutomatico {
  id: number;
  nombre: string;
  seleccionado: boolean;
  mesa?: boolean;
  llevar?: boolean;
  tablero_delivery?: boolean;
}
interface Configuracion {
  pos: { editar_fecha_trabajo: boolean };
  parrilla?: { voz_habilitada: boolean };
  restaurante: UbicacionRestaurante | null;
  servicio: {
    modo_logros?: boolean;
    meseros_delivery: MeseroDeliveryAutomatico[];
    caja_delivery_responsable_id?: number | null;
    responsables_caja_delivery?: { id: number; name: string }[];
  };
}

@Injectable({ providedIn: 'root' })
export class ConfiguracionService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}/configuracion`;
  readonly permiteFechaTrabajo = signal(false);
  readonly ubicacionRestaurante = signal<UbicacionRestaurante | null>(null);
  readonly modoLogrosHabilitado = signal(false);
  readonly vozParrillaHabilitada = signal(false);
  readonly meserosDelivery = signal<MeseroDeliveryAutomatico[]>([]);
  readonly responsablesCajaDelivery = signal<{ id: number; name: string }[]>([]);
  readonly cajaDeliveryResponsableId = signal<number | null>(null);
  constructor() {
    inject(ReverbService).escucharCanal('canal-configuracion', '.ConfiguracionActualizada').pipe(
      switchMap(() => this.cargar().pipe(catchError(() => EMPTY))),
      takeUntilDestroyed()
    ).subscribe();
  }
  cargar() {
    return this.http.get<Configuracion>(this.url).pipe(tap(data => {
      this.permiteFechaTrabajo.set(data.pos?.editar_fecha_trabajo ?? false);
      this.ubicacionRestaurante.set(data.restaurante);
      this.meserosDelivery.set(data.servicio?.meseros_delivery ?? []);
      this.responsablesCajaDelivery.set(data.servicio?.responsables_caja_delivery ?? []);
      this.cajaDeliveryResponsableId.set(data.servicio?.caja_delivery_responsable_id ?? null);
      this.modoLogrosHabilitado.set(data.servicio?.modo_logros ?? false);
      this.vozParrillaHabilitada.set(data.parrilla?.voz_habilitada ?? false);
    }));
  }
  guardarModoLogros(value: boolean) {
    return this.http.put<Configuracion>(this.url, { servicio: { modo_logros: value } })
      .pipe(tap(data => this.modoLogrosHabilitado.set(data.servicio?.modo_logros ?? false)));
  }
  guardarFechaTrabajo(value: boolean) {
    return this.http.put<Configuracion>(this.url, { pos: { editar_fecha_trabajo: value } })
      .pipe(tap(data => this.permiteFechaTrabajo.set(data.pos.editar_fecha_trabajo)));
  }
  guardarVozParrilla(value: boolean) {
    return this.http.put<Configuracion>(this.url, { parrilla: { voz_habilitada: value } })
      .pipe(tap(data => this.vozParrillaHabilitada.set(data.parrilla?.voz_habilitada ?? false)));
  }
  guardarUbicacionRestaurante(value: UbicacionRestaurante) {
    return this.http.put<Configuracion>(this.url, { restaurante: value })
      .pipe(tap(data => this.ubicacionRestaurante.set(data.restaurante)));
  }
  guardarAsignacionesMeseros(asignaciones: AsignacionMesero[]) {
    return this.http.put<Configuracion>(this.url, { servicio: { asignaciones_meseros: asignaciones } })
      .pipe(tap(data => this.meserosDelivery.set(data.servicio.meseros_delivery)));
  }
  guardarCajaDelivery(id: number | null) {
    return this.http.put<Configuracion>(this.url, { servicio: { caja_delivery_responsable_id: id } })
      .pipe(tap(data => this.cajaDeliveryResponsableId.set(data.servicio.caja_delivery_responsable_id ?? null)));
  }
}
