import { Component, computed, inject, input, OnChanges, OnInit, SimpleChanges, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
import { environment } from '../../../../../environments/environment';
import { AppCurrencyPipe } from '../../../../shared/pipes/app-currency.pipe';
import { Select, SelectOption } from '../../../../shared/components/select/select';
import { Icon } from '../../../../shared/components/icon/icon';

type Metodo = 'promedio' | 'receta' | 'opciones';
interface ComponenteReceta { nombre: string; costo: number | null; porciones: number | null; }
interface Opcion { id: number; nombre: string; grupo: string; stock: number; costo_unitario: string | null; }
interface ProductoCosto {
  id: number; nombre: string; maneja_stock: boolean; stock: number | null; metodo: Metodo | null;
  costo_unitario: string | null; receta: ComponenteReceta[]; opciones?: Opcion[];
}
type ProductoCatalogo = Pick<ProductoCosto, 'id' | 'nombre'> & { sku?: string | null };
interface Compra { id: number; nombre: string; cantidad: number; costo: string; promedio: string; fecha: string; motivo: string; }

@Component({
  selector: 'app-costeo-productos', imports: [FormsModule, RouterLink, AppCurrencyPipe, DatePipe, Select, Icon],
  templateUrl: './costeo-productos.html', styleUrl: './costeo-productos.css',
})
export class CosteoProductos implements OnInit, OnChanges {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly base = `${environment.apiUrl}/costos-productos`;
  private operacionPendiente?: { firma: string; id: string };
  readonly productoFijo = input<number | null>(null);
  readonly esCompras = this.route.snapshot.data['seccionCosteo'] === 'compras';
  private readonly catalogo = signal<ProductoCatalogo[]>([]);
  readonly productos = computed<SelectOption[]>(() => this.catalogo().map(p => ({ value: p.id, label: p.nombre })));
  readonly buscando = signal(false);
  readonly busqueda = signal('');
  readonly compras = signal<Compra[]>([]);
  readonly seleccionado = signal<number | null>(null);
  readonly producto = signal<ProductoCosto | null>(null);
  readonly nombreSeleccionado = computed(() =>
    this.catalogo().find(p => p.id === this.seleccionado())?.nombre ?? this.producto()?.nombre ?? '');
  readonly coincidencias = computed(() => {
    const texto = this.busqueda().trim().toLowerCase();
    return this.catalogo().filter(p => `${p.sku ?? ''} ${p.nombre}`.toLowerCase().includes(texto));
  });
  readonly guardando = signal(false);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly mensaje = signal<string | null>(null);
  metodo: Metodo = 'receta';
  costoInicial: number | null = null;
  receta: ComponenteReceta[] = [];
  opcionId: number | null = null;
  cantidad: number | null = null;
  costoCompra: number | null = null;
  referencia = '';

  ngOnInit(): void {
    if (this.productoFijo() !== null) return;
    this.cargarCatalogo();
    const id = Number(this.route.snapshot.queryParamMap.get('producto'));
    if (Number.isSafeInteger(id) && id > 0) this.seleccionar(id);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['productoFijo'] && this.productoFijo() !== null) this.seleccionar(this.productoFijo());
  }

  abrirBusqueda(input: HTMLInputElement): void {
    this.busqueda.set(this.nombreSeleccionado());
    this.buscando.set(true);
    input.select();
  }

  cerrarBusquedaAlSalir(event: FocusEvent): void {
    if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) this.buscando.set(false);
  }

  confirmarBusqueda(): void {
    if (!this.buscando()) return;
    const texto = this.busqueda().trim().toLowerCase();
    if (!texto) return;
    const resultados = this.coincidencias();
    const coincidencia = resultados.find(p => p.sku?.trim().toLowerCase() === texto)
      ?? (resultados.length === 1 ? resultados[0] : undefined);
    if (coincidencia) this.elegirProducto(coincidencia.id);
  }

  elegirProducto(id: number): void {
    this.buscando.set(false);
    if (id !== this.seleccionado() || (!this.cargando() && !this.producto())) this.seleccionar(id);
  }

  limpiarBusqueda(input: HTMLInputElement): void {
    if (this.seleccionado() !== null) this.seleccionar(null);
    input.focus();
    this.busqueda.set('');
    this.buscando.set(true);
  }

  seleccionar(value: unknown): void {
    const id = typeof value === 'number' ? value : null;
    this.seleccionado.set(id);
    this.producto.set(null);
    this.mensaje.set(null);
    this.error.set(null);
    this.opcionId = null;
    this.cantidad = this.costoCompra = null;
    this.referencia = '';
    this.cargando.set(id !== null);
    if (id === null) return;
    this.http.get<ProductoCosto>(`${this.base}/${id}`).subscribe({
      next: producto => { if (this.seleccionado() === id) { this.aplicarProducto(producto); this.cargando.set(false); } },
      error: error => { if (this.seleccionado() === id) { this.cargando.set(false); this.mostrarError(error); } },
    });
  }

  private cargarCatalogo(): void {
    this.http.get<{ productos: ProductoCatalogo[]; compras: Compra[] }>(this.base).subscribe({
      next: data => {
        this.catalogo.set(data.productos);
        this.compras.set(data.compras);
      },
      error: error => this.mostrarError(error),
    });
  }

  get opciones(): SelectOption[] {
    return (this.producto()?.opciones ?? []).map(opcion => ({ value: opcion.id, label: `${opcion.grupo} · ${opcion.nombre}` }));
  }

  get opcion(): Opcion | undefined { return this.producto()?.opciones?.find(opcion => opcion.id === this.opcionId); }
  get costoReceta(): number {
    return this.receta.reduce((total, parte) => total + ((parte.porciones ?? 0) > 0 ? (parte.costo ?? 0) / parte.porciones! : 0), 0);
  }

  seleccionarOpcion(value: unknown): void {
    this.opcionId = typeof value === 'number' ? value : null;
    this.costoInicial = this.opcion?.costo_unitario != null ? Number(this.opcion.costo_unitario) : null;
  }

  agregarComponente(): void { this.receta.push({ nombre: '', costo: null, porciones: 1 }); }

  guardarConfiguracion(): void {
    const producto = this.producto();
    if (!producto || this.guardando()) return;
    const datos = this.metodo === 'receta'
      ? { metodo: this.metodo, receta: this.receta }
      : { metodo: this.metodo, costo_unitario: this.metodo === 'promedio' ? this.costoInicial : null };
    this.guardar(this.http.put<ProductoCosto>(`${this.base}/${producto.id}`, datos), 'Configuración guardada.');
  }

  guardarCostoOpcion(): void {
    const producto = this.producto();
    if (!producto || !this.opcion || this.costoInicial === null || this.guardando()) return;
    this.guardar(this.http.put<ProductoCosto>(`${this.base}/${producto.id}/opciones/${this.opcion.id}`, { costo_unitario: this.costoInicial }), 'Costo de la opción guardado.');
  }

  recibirCompra(): void {
    const producto = this.producto();
    if (!producto || this.guardando() || this.cantidad === null || this.costoCompra === null) return;
    const datos = { opcion_id: producto.metodo === 'opciones' ? this.opcionId : null, cantidad: this.cantidad,
      costo_unitario: this.costoCompra, referencia: this.referencia.trim() || null };
    const firma = JSON.stringify([producto.id, datos]);
    if (this.operacionPendiente?.firma !== firma) {
      const id = globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const n = globalThis.crypto.getRandomValues(new Uint8Array(1))[0] & 15;
        return (c === 'x' ? n : (n & 3) | 8).toString(16);
      });
      this.operacionPendiente = { firma, id };
    }
    this.guardar(this.http.post<ProductoCosto>(`${this.base}/${producto.id}/compras`, { ...datos, operacion_id: this.operacionPendiente.id }), 'Compra registrada. Stock y costo actualizados.', true);
  }

  private guardar(operacion: Observable<ProductoCosto>, mensaje: string, compra = false): void {
    this.guardando.set(true);
    this.error.set(null);
    this.mensaje.set(null);
    operacion.subscribe({
      next: (producto: ProductoCosto) => {
        this.aplicarProducto(producto);
        this.mensaje.set(mensaje);
        this.guardando.set(false);
        if (compra) {
          this.operacionPendiente = undefined;
          this.cantidad = this.costoCompra = null;
          this.referencia = '';
          this.cargarCatalogo();
        }
      },
      error: (error: unknown) => { this.guardando.set(false); this.mostrarError(error); },
    });
  }

  private aplicarProducto(producto: ProductoCosto): void {
    this.producto.set(producto);
    this.metodo = producto.metodo ?? (producto.maneja_stock ? 'promedio' : 'receta');
    this.costoInicial = producto.costo_unitario == null ? null : Number(producto.costo_unitario);
    this.receta = producto.receta.map(parte => ({ nombre: parte.nombre, costo: Number(parte.costo), porciones: Number(parte.porciones) }));
    if (!this.receta.length) this.agregarComponente();
    if (producto.metodo === 'opciones') this.seleccionarOpcion(this.opcionId);
  }

  private mostrarError(error: any): void {
    this.error.set(Object.values<string[]>(error?.error?.errors ?? {})[0]?.[0] ?? error?.error?.message ?? 'No se pudo completar la operación.');
  }
}
