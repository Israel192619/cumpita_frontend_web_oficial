import { Component, OnDestroy, OnInit, computed, signal } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { EMPTY, Subject, Subscription, auditTime, catchError, debounceTime, filter, fromEvent, map, merge, of, switchMap, timer } from 'rxjs';
import { RouterLink } from '@angular/router';
import { AppCurrencyPipe } from '@app/shared/pipes/app-currency.pipe';
import { Icon } from '@app/shared/components/icon/icon';
import { Button } from '@app/shared/components/button/button';
import { InputForm } from '@app/shared/components/input-form/input-form';
import { Select, SelectOption } from '@app/shared/components/select/select';
import { DashboardData, DashboardService } from '../../services/dashboard-service';
import { CategoriaService } from '../../../categorias/services/categoria-service';
import { Categoria } from '../../../../core/models/categoria';
import { ReverbService } from '../../../../core/services/reverb-service';

import { DashboardActivity } from '../../components/dashboard-activity/dashboard-activity';

import { ReporteService, ResumenRentabilidad } from '../../../reportes/services/reporte-service';

const FECHA_BOLIVIA = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/La_Paz', dateStyle: 'short' });
const SAL_PIN = new Uint8Array([52, 88, 65, 131, 245, 232, 123, 35, 195, 94, 30, 87, 58, 20, 159, 27]);
const VERIFICADOR_PIN = '4b7d0afb1580ea063be1cdf62d37474bcd97634eaf0a1f995ec34d331071a85a';

type Periodo = 'hoy' | 'ayer' | 'ultimos_7' | 'mes' | 'personalizado';

@Component({
  selector: 'app-dashboard',
  imports: [AppCurrencyPipe, Icon, Button, InputForm, Select, DashboardActivity, RouterLink],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css',
})
export class Dashboard implements OnInit, OnDestroy {
  readonly periodOptions: SelectOption[] = [
    { label: 'Hoy', value: 'hoy' }, { label: 'Ayer', value: 'ayer' },
    { label: 'Últimos 7 días', value: 'ultimos_7' }, { label: 'Este mes', value: 'mes' },
    { label: 'Personalizado', value: 'personalizado' },
  ];
  readonly mostrarMontos = signal(false);
  readonly mostrarGanancia = signal(false);
  readonly errorPin = signal<string | null>(null);
  readonly verificandoPin = signal(false);
  private readonly visibilidadGanancia = toObservable(this.mostrarGanancia);
  readonly fechaRentabilidad = signal(FECHA_BOLIVIA.format(new Date()));
  readonly rentabilidad = signal<ResumenRentabilidad | null>(null);
  readonly errorRentabilidad = signal(false);
  private readonly refrescarRentabilidad = new Subject<void>();
  readonly actividadVersion = signal(0);
  readonly periodo = signal<Periodo>('hoy');
  readonly desde = signal(this.formatearFecha(new Date()));
  readonly hasta = signal(this.formatearFecha(new Date()));
  readonly datos = signal<DashboardData | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly categorias = signal<Categoria[]>([]);
  readonly categoriaId = signal<number | null>(null);
  readonly subcategoriaId = signal<number | null>(null);
  readonly categoryOptions = computed<SelectOption[]>(() => this.categorias().map(categoria => ({ label: categoria.nombre, value: categoria.id })));
  readonly subcategoryOptions = computed<SelectOption[]>(() =>
    (this.categorias().find(categoria => categoria.id === this.categoriaId())?.children ?? [])
      .map(subcategoria => ({ label: subcategoria.nombre, value: subcategoria.id }))
  );
  readonly periodoValido = computed(() => !!this.desde() && !!this.hasta() && this.desde() <= this.hasta());

  private readonly refrescarTiempoReal = new Subject<void>();
  private readonly subscriptions: Subscription[] = [];

  constructor(
    private dashboardService: DashboardService,
    private categoriaService: CategoriaService,
    private reverbService: ReverbService,
    private reporteService: ReporteService
  ) {}

  private readonly reconnectDashboard = () => this.actualizar();

  ngOnInit(): void {
    window.addEventListener('tonito:reconnected', this.reconnectDashboard);
    this.activarActualizacionTiempoReal();
    this.activarRentabilidad();
    this.categoriaService.listarCategorias().subscribe({ next: categorias => this.categorias.set(categorias) });
    this.cargar();
  }

  ngOnDestroy(): void {
    window.removeEventListener('tonito:reconnected', this.reconnectDashboard);
    this.subscriptions.forEach(subscription => subscription.unsubscribe());
    this.refrescarTiempoReal.complete();
    this.refrescarRentabilidad.complete();
  }

  private activarActualizacionTiempoReal(): void {
    const solicitarActualizacion = () => this.refrescarTiempoReal.next();

    this.subscriptions.push(
      this.refrescarTiempoReal.pipe(debounceTime(180)).subscribe(() => this.actualizar()),
      this.reverbService.escucharCanal('canal-caja', '.CajaActualizada').subscribe(solicitarActualizacion),
      this.reverbService.escucharCanal('canal-ordenes', '.OrdenCreada').subscribe(solicitarActualizacion),
      this.reverbService.escucharCanal('canal-ordenes', '.OrdenCocinaActualizada').subscribe(solicitarActualizacion),
      this.reverbService.escucharCanal('canal-ordenes', '.PreordenActualizada').subscribe(solicitarActualizacion),
      this.reverbService.escucharCanal('canal-inventario', '.StockActualizado').subscribe(solicitarActualizacion),
      this.reverbService.escucharCanal('canal-inventario', '.ProductoActualizado').subscribe(solicitarActualizacion)
    );
  }

  private activarRentabilidad(): void {
    const visible = () => document.visibilityState === 'visible';
    this.subscriptions.push(
      this.visibilidadGanancia.pipe(
        switchMap(desbloqueada => desbloqueada ? merge(
          timer(0, 60_000), this.refrescarRentabilidad, fromEvent(document, 'visibilitychange'),
        ).pipe(
          filter(visible),
          auditTime(500),
          switchMap(() => {
            const fecha = FECHA_BOLIVIA.format(new Date());
            if (fecha !== this.fechaRentabilidad()) {
              this.fechaRentabilidad.set(fecha);
              this.rentabilidad.set(null);
              this.errorRentabilidad.set(false);
            }
            return this.reporteService.obtener<{ resumen: ResumenRentabilidad }>('rentabilidad', { desde: fecha, hasta: fecha }).pipe(
              map(({ resumen }) => resumen),
              catchError(() => of(null)),
            );
          }),
        ) : EMPTY),
      ).subscribe(resumen => {
        if (!this.mostrarGanancia()) return;
        if (resumen) this.rentabilidad.set(resumen);
        this.errorRentabilidad.set(resumen === null);
      }),
    );
  }

  alternarGanancia(dialogo: HTMLDialogElement): void {
    if (!this.mostrarGanancia()) {
      this.errorPin.set(null);
      dialogo.showModal();
      return;
    }
    this.mostrarGanancia.set(false);
    this.rentabilidad.set(null);
    this.errorRentabilidad.set(false);
  }

  async verificarPin(evento: Event, pin: HTMLInputElement, dialogo: HTMLDialogElement): Promise<void> {
    evento.preventDefault();
    const codigo = pin.value;
    if (this.verificandoPin() || !/^\d{4}$/.test(codigo)) return;
    this.verificandoPin.set(true);
    try {
      const clave = await crypto.subtle.importKey('raw', new TextEncoder().encode(codigo), 'PBKDF2', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt: SAL_PIN, iterations: 600_000 }, clave, 256,
      );
      if (!dialogo.open || pin.value !== codigo) return;
      const verificador = Array.from(new Uint8Array(bits), byte => byte.toString(16).padStart(2, '0')).join('');
      if (verificador !== VERIFICADOR_PIN) {
        this.errorPin.set('Código incorrecto.');
        pin.select();
        return;
      }
      this.mostrarGanancia.set(true);
      dialogo.close();
    } catch {
      if (dialogo.open && pin.value === codigo) this.errorPin.set('No se pudo verificar el código.');
    } finally {
      this.verificandoPin.set(false);
    }
  }

  cambiarCategoria(value: unknown): void {
    this.categoriaId.set(value == null ? null : Number(value));
    this.subcategoriaId.set(null);
    this.cargar();
  }

  cambiarSubcategoria(value: unknown): void {
    this.subcategoriaId.set(value == null ? null : Number(value));
    this.cargar();
  }

  cambiarPeriodo(value: unknown): void {
    const periodo = value as Periodo;
    this.periodo.set(periodo);
    if (periodo === 'personalizado') return;
    const hoy = this.inicioDia(new Date());
    let desde = new Date(hoy);
    let hasta = new Date(hoy);
    if (periodo === 'ayer') { desde.setDate(desde.getDate() - 1); hasta = new Date(desde); }
    else if (periodo === 'ultimos_7') desde.setDate(desde.getDate() - 6);
    else if (periodo === 'mes') desde = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    this.desde.set(this.formatearFecha(desde));
    this.hasta.set(this.formatearFecha(hasta));
    this.cargar();
  }

  actualizarDesde(value: string | number | null): void { this.desde.set(String(value ?? '')); }
  actualizarHasta(value: string | number | null): void { this.hasta.set(String(value ?? '')); }

  actualizar(): void {
    this.cargar();
    this.actividadVersion.update(value => value + 1);
    this.refrescarRentabilidad.next();
  }

  cargar(): void {
    if (!this.periodoValido()) { this.error.set('La fecha inicial no puede ser posterior a la fecha final.'); return; }
    this.cargando.set(true);
    this.error.set(null);
    this.dashboardService.obtener(this.desde(), this.hasta(), this.categoriaId(), this.subcategoriaId()).subscribe({
      next: datos => { this.datos.set(datos); this.cargando.set(false); },
      error: error => { this.error.set(error?.error?.message || 'No fue posible cargar el Dashboard.'); this.cargando.set(false); },
    });
  }

  unidades(cantidad: number): string { return cantidad === 1 ? '1 ud.' : `${cantidad} uds.`; }
  private inicioDia(fecha: Date): Date { return new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate()); }
  private formatearFecha(fecha: Date): string {
    return `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`;
  }
}
