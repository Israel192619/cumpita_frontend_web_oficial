import { resolveApiAssetUrl } from '../../../../core/utils/asset-url';
import { calcularSubtotal, LineaCompra } from './linea-compra';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatDialog } from '@angular/material/dialog';
import { ProveedorDialog } from '../../../proveedores/proveedor-dialog';
import { Proveedor, ProveedoresService } from '../../../proveedores/proveedores.service';
import { Accion, Calculo, Calculadora, calcular } from './calculadora';
import {
  Component,
  computed,
  inject,
  input,
  OnChanges,
  OnInit,
  SimpleChanges,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ConfirmDialogService } from '../../../../shared/services/confirm-dialog-service';
import { firstValueFrom, Observable, Subscription } from 'rxjs';
import { environment } from '../../../../../environments/environment';
import { AppCurrencyPipe } from '../../../../shared/pipes/app-currency.pipe';
import { Select, SelectOption } from '../../../../shared/components/select/select';
import { Icon } from '../../../../shared/components/icon/icon';

type Metodo = 'promedio' | 'receta' | 'opciones';
interface ComponenteReceta {
  nombre: string;
  costo: number | null;
  porciones: number | null;
}
interface Opcion {
  id: number;
  nombre: string;
  grupo: string;
  stock: number;
  costo_unitario: string | null;
  hereda_costo?: boolean;
  costo_efectivo?: string | null;
}
interface ProductoCosto {
  precio: string;
  calculo: Calculo | null;
  version_costos: string;
  id: number;
  nombre: string;
  maneja_stock: boolean;
  stock: number | null;
  metodo: Metodo | null;
  imagen_url?: string | null;
  costo_unitario: string | null;
  receta: ComponenteReceta[];
  opciones?: Opcion[];
}
type ProductoCatalogo = Pick<
  ProductoCosto,
  'id' | 'nombre' | 'stock' | 'maneja_stock' | 'metodo' | 'imagen_url'
> & { sku?: string | null };
interface Compra {
  id: number;
  nombre: string;
  cantidad: number;
  costo: string;
  promedio: string;
  subtotal?: string | null;
  fecha: string;
  motivo: string;
}

interface LineaPedido {
  devueltos?: number;
  producto_id: number;
  opcion_id: number | null;
  cantidad: number;
  costo_unitario: number;
  subtotal?: number | null;
  nombre: string;
}
type EstadoPedido = 'pendiente' | 'recibido' | 'cancelado';
interface Cambio {
  nombre: string;
  stock: number;
  nuevo_stock: number;
  costo: number | null;
  nuevo_costo: number | null;
  ventas: unknown[];
}
interface VistaCompra {
  antes: LineaPedido[];
  despues: LineaPedido[];
  huella: string;
  cambios: Cambio[];
  total: number;
  favor: number;
  saldo: number;
}
interface EventoCompra {
  accion: string;
  usuario: string;
  fecha: string;
  metodo: string;
  motivo: string;
  monto: number;
  datos: {
    antes?: { lineas: LineaPedido[] };
    ahora?: LineaPedido[];
    cambios?: Cambio[];
    producto?: string;
    cantidad?: number;
    abono?: number;
  };
}
interface PedidoCompra {
  proveedor_id: number | null;
  version: number;
  total: number;
  pagado: number;
  saldo: number;
  favor: number;
  pago: string;
  editable: boolean;
  vence_en: string | null;
  recibido_en: string | null;
  id: string;
  estado: EstadoPedido;
  referencia: string | null;
  proveedor_nombre?: string | null;
  created_at: string;
  lineas: LineaPedido[];
}
interface PaginaPedidos {
  resumen?: { comprado: number; saldo: number; pendientes: number; recibidos: number };
  data: PedidoCompra[];
  current_page: number;
  last_page: number;
}

@Component({
  selector: 'app-costeo-productos',
  imports: [
    MatAutocompleteModule,
    Calculadora,
    FormsModule,
    RouterLink,
    AppCurrencyPipe,
    DatePipe,
    Select,
    Icon,
  ],
  templateUrl: './costeo-productos.html',
  styleUrls: ['./costeo-productos.css', './lista-compras.css'],
})
export class CosteoProductos implements OnInit, OnChanges {
  private readonly dialog = inject(ConfirmDialogService);
  private readonly modal = inject(MatDialog);
  private readonly proveedoresService = inject(ProveedoresService);
  private readonly proveedores = signal<Proveedor[]>([]);
  readonly proveedorTexto = signal('');
  readonly proveedorId = signal<number | null>(null);
  readonly coincidenciasProveedor = computed(() => {
    const texto = this.proveedorId() ? '' : this.normalizarProveedor(this.proveedorTexto());
    return this.proveedores().filter((proveedor) =>
      this.normalizarProveedor(proveedor.nombre).includes(texto),
    );
  });
  readonly proveedorPorElegir = computed(
    () => !this.proveedorId() && !!this.proveedorTexto().trim(),
  );
  readonly proveedorSinCoincidencias = computed(
    () =>
      this.proveedorPorElegir() &&
      !this.cargandoProveedores() &&
      !this.errorProveedores() &&
      this.coincidenciasProveedor().length === 0,
  );
  readonly mostrarProveedor = (proveedor: Proveedor | null): string => proveedor?.nombre ?? '';
  readonly cargandoProveedores = signal(false);
  readonly errorProveedores = signal(false);
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly base = `${environment.apiUrl}/costos-productos`;
  private readonly urlPedidos = `${environment.apiUrl}/pedidos-compra`;
  private pedidoPendiente?: { firma: string; id: string };

  readonly productoFijo = input<number | null>(null);
  readonly esCompras = this.route.snapshot.data['seccionCosteo'] === 'compras';
  private readonly catalogo = signal<ProductoCatalogo[]>([]);
  readonly buscarCosto = signal('');
  readonly productos = computed<SelectOption[]>(() => {
    const texto = this.normalizarProveedor(this.buscarCosto().trim());
    const elegido = this.seleccionado();
    return this.catalogo()
      .filter(
        (p) =>
          p.id === elegido ||
          this.normalizarProveedor(`${p.sku ?? ''} ${p.nombre}`).includes(texto),
      )
      .map((p) => ({ value: p.id, label: p.nombre }));
  });
  readonly buscando = signal(false);
  readonly busqueda = signal('');
  readonly estadosPedido: { id: EstadoPedido | 'todos'; nombre: string }[] = [
    { id: 'todos', nombre: 'Todos' },
    { id: 'pendiente', nombre: 'Pendientes' },
    { id: 'recibido', nombre: 'Recibidos' },
    { id: 'cancelado', nombre: 'Anulados' },
  ];
  readonly estadoPedido = signal<EstadoPedido | 'todos'>('todos');
  readonly pedidos = signal<PaginaPedidos | null>(null);
  readonly cargandoPedidos = signal(false);
  readonly lineasPedido = signal<LineaCompra[]>([]);
  readonly calcularSubtotal = calcularSubtotal;
  readonly imagenProducto = resolveApiAssetUrl;
  get totalPedido(): number {
    return this.lineasPedido().reduce(
      (total, linea) => total + (linea.valida ? (linea.subtotal ?? 0) : 0),
      0,
    );
  }
  get pedidoValido(): boolean {
    return this.lineasPedido().length > 0 && this.lineasPedido().every((linea) => linea.valida);
  }
  referenciaPedido = '';
  readonly compras = signal<Compra[]>([]);
  readonly seleccionado = signal<number | null>(null);
  readonly producto = signal<ProductoCosto | null>(null);
  readonly nombreSeleccionado = computed(
    () =>
      this.catalogo().find((p) => p.id === this.seleccionado())?.nombre ??
      this.producto()?.nombre ??
      '',
  );
  private readonly habituales = signal<ReadonlySet<number>>(new Set());
  private consultaHabituales?: Subscription;
  private consultaProducto?: Subscription;
  readonly verTodosProductos = signal(false);
  readonly hayHabituales = computed(() => this.catalogo().some((p) => this.habituales().has(p.id)));
  readonly coincidencias = computed(() => {
    const texto = this.normalizarProveedor(this.busqueda());
    const restringir = this.hayHabituales() && !this.verTodosProductos();
    return this.catalogo().filter(
      (p) =>
        (!restringir || this.habituales().has(p.id)) &&
        this.normalizarProveedor(`${p.sku ?? ''} ${p.nombre}`).includes(texto),
    );
  });
  readonly calculadoraAbierta = signal(false);
  readonly calculado = computed(() => {
    const datos = this.producto()?.calculo;
    return datos ? (calcular(datos)?.costo ?? null) : null;
  });
  readonly guardando = signal(false);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly mensaje = signal<string | null>(null);
  metodo: Metodo = 'receta';
  costoInicial: number | null = null;
  costoBase: number | null = null;
  heredaCosto = true;
  receta: ComponenteReceta[] = [];
  opcionId: number | null = null;
  lineaPorValorar: LineaCompra | null = null;
  readonly faltanCostosIniciales = computed(() =>
    this.lineasPedido().filter((linea) => linea.requiereCostoInicial),
  );
  readonly costoInicialValido = () =>
    this.costoInicial !== null &&
    Number.isFinite(this.costoInicial) &&
    this.costoInicial >= 0 &&
    this.costoInicial <= 10_000_000 &&
    Number(this.costoInicial.toFixed(4)) === this.costoInicial;

  get bloquearRecepcion(): boolean {
    return (
      this.destino === 'recibido' &&
      this.editando?.estado !== 'recibido' &&
      this.faltanCostosIniciales().length > 0
    );
  }
  ngOnInit(): void {
    if (this.productoFijo() !== null) return;
    this.cargarCatalogo();
    if (this.esCompras) {
      this.cargarPedidos();
      this.cargarProveedores();
    }
    const id = Number(this.route.snapshot.queryParamMap.get('producto'));
    if (Number.isSafeInteger(id) && id > 0) {
      if (this.esCompras) {
        this.formularioAbierto.set(true);
        this.elegirProducto(id);
      } else this.seleccionar(id);
    }
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['productoFijo'] && this.productoFijo() !== null)
      this.seleccionar(this.productoFijo());
  }

  abrirBusqueda(input: HTMLInputElement): void {
    if (!this.buscando()) this.busqueda.set(this.nombreSeleccionado());
    this.buscando.set(true);
    input.select();
  }

  cambiarCatalogoCompra(verTodos: boolean): void {
    if (!this.buscando()) this.busqueda.set('');
    this.verTodosProductos.set(verTodos);
    this.buscando.set(true);
  }

  cerrarBusquedaAlSalir(event: FocusEvent): void {
    if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null))
      this.buscando.set(false);
  }

  confirmarBusqueda(): void {
    if (!this.buscando()) return;
    const texto = this.busqueda().trim().toLowerCase();
    if (!texto) return;
    const resultados = this.coincidencias();
    const coincidencia =
      resultados.find((p) => p.sku?.trim().toLowerCase() === texto) ??
      (resultados.length === 1 ? resultados[0] : undefined);
    if (coincidencia) this.elegirProducto(coincidencia.id);
  }

  elegirProducto(id: number): void {
    this.buscando.set(false);
    if (this.guardando() || this.cargando()) return;
    const existente = this.lineasPedido().find(
      (linea) => linea.productoId === id && linea.opcionId === null,
    );
    if (existente) {
      this.cambiarCantidad(existente, 1);
      this.seleccionar(null);
      return;
    }
    this.seleccionar(id, true);
  }

  limpiarBusqueda(input: HTMLInputElement): void {
    if (this.seleccionado() !== null) this.seleccionar(null);
    input.focus();
    this.busqueda.set('');
    this.buscando.set(true);
  }

  seleccionar(value: unknown, agregarSiEsUnidad = false, linea?: LineaCompra): void {
    this.lineaPorValorar = linea ?? null;
    this.consultaProducto?.unsubscribe();
    const id = typeof value === 'number' ? value : null;
    this.seleccionado.set(id);
    this.calculadoraAbierta.set(false);
    this.producto.set(null);
    this.mensaje.set(null);
    this.error.set(null);
    this.opcionId = null;
    this.cargando.set(id !== null);
    if (id === null) return;
    this.consultaProducto = this.http.get<ProductoCosto>(`${this.base}/${id}`).subscribe({
      next: (producto) => {
        if (this.seleccionado() !== id) return;
        this.aplicarProducto(producto);
        if (linea) {
          if (linea.opcionId !== null) this.seleccionarOpcion(linea.opcionId);
          if (
            this.costoParaInventario(producto, this.opcion) != null &&
            this.puedeValorarLinea(producto, linea)
          ) {
            this.marcarCostoListo();
          }
        } else if (
          this.esCompras &&
          producto.metodo === 'opciones' &&
          producto.opciones?.length === 1
        ) {
          this.seleccionarOpcion(producto.opciones[0].id);
        }
        this.cargando.set(false);
        if (
          agregarSiEsUnidad &&
          producto.metodo === 'promedio' &&
          producto.maneja_stock &&
          producto.stock !== null
        ) {
          this.anadirLinea();
        }
      },
      error: (error) => {
        if (this.seleccionado() === id) {
          this.cargando.set(false);
          this.mostrarError(error);
        }
      },
    });
  }

  private cargarCatalogo(): void {
    this.http.get<{ productos: ProductoCatalogo[]; compras: Compra[] }>(this.base).subscribe({
      next: (data) => {
        this.catalogo.set(data.productos);
        this.compras.set(data.compras);
      },
      error: (error) => this.mostrarError(error),
    });
  }

  get opciones(): SelectOption[] {
    return (this.producto()?.opciones ?? []).map((opcion) => ({
      value: opcion.id,
      label: `${opcion.grupo} · ${opcion.nombre}`,
    }));
  }

  get opcion(): Opcion | undefined {
    return this.producto()?.opciones?.find((opcion) => opcion.id === this.opcionId);
  }
  get costoReceta(): number {
    return this.receta.reduce(
      (total, parte) =>
        total + ((parte.porciones ?? 0) > 0 ? (parte.costo ?? 0) / parte.porciones! : 0),
      0,
    );
  }

  seleccionarOpcion(value: unknown): void {
    this.opcionId = typeof value === 'number' ? value : null;
    this.heredaCosto = this.opcion?.hereda_costo ?? this.opcion?.costo_unitario == null;
    this.costoInicial =
      this.opcion?.costo_unitario != null ? Number(this.opcion.costo_unitario) : null;
  }

  agregarComponente(): void {
    this.receta.push({ nombre: '', costo: null, porciones: 1 });
  }

  guardarCalculo({ accion, calculo }: { accion: Accion; calculo: Calculo }): void {
    const producto = this.producto();
    if (!producto || this.guardando()) return;
    const datos = {
      accion,
      version: producto.version_costos,
      calculo: accion === 'quitar' ? undefined : calculo,
    };
    const mensajes = {
      guardar: 'Cálculo guardado. Se conserva el costo vigente.',
      quitar: 'Cálculo eliminado. Se conserva el costo vigente.',
      aplicar: 'Costo aplicado a ventas futuras.',
    };
    this.guardar(
      this.http.put<ProductoCosto>(`${this.base}/${producto.id}/calculo`, datos),
      mensajes[accion],
      accion !== 'aplicar',
    );
  }

  async guardarConfiguracion(): Promise<void> {
    const producto = this.producto();
    if (!producto || this.guardando()) return;
    if (producto.metodo && this.metodo !== producto.metodo) {
      const confirmado = await firstValueFrom(
        this.dialog.confirm({
          title: '¿Cambiar el método de costeo?',
          message: 'Se reemplazará la configuración vigente para las próximas ventas.',
          confirmText: 'Cambiar método',
          confirmColor: 'warning',
        }),
      );
      if (!confirmado || this.producto() !== producto || this.guardando()) return;
    }
    const datos =
      this.metodo === 'receta'
        ? { metodo: this.metodo, receta: this.receta }
        : {
            metodo: this.metodo,
            costo_unitario: this.metodo === 'promedio' ? this.costoInicial : this.costoBase,
          };
    this.guardar(
      this.http.put<ProductoCosto>(`${this.base}/${producto.id}`, {
        ...datos,
        version: producto.version_costos,
      }),
      'Configuración guardada.',
    );
  }

  prepararProductoParaCompra(metodo: 'promedio' | 'opciones'): void {
    const producto = this.producto();
    if (!producto || producto.metodo !== null || this.guardando()) return;
    if (
      metodo === 'opciones'
        ? !this.opciones.length
        : !producto.maneja_stock || producto.stock === null
    )
      return;
    this.guardar(
      this.http.put<ProductoCosto>(`${this.base}/${producto.id}`, {
        metodo,
        version: producto.version_costos,
      }),
      'Control de costo activado.',
      false,
      () => {
        if (metodo === 'promedio') this.anadirLinea();
        else if (this.opciones.length === 1) this.seleccionarOpcion(this.opciones[0].value);
      },
    );
  }

  irAlCarrito(): void {
    document.getElementById('purchase-cart-title')?.scrollIntoView({ block: 'start' });
  }

  abrirCostoInicial(linea: LineaCompra): void {
    this.seleccionar(linea.productoId, false, linea);
    document.getElementById('editor-compra')?.scrollIntoView({ block: 'start' });
  }

  private marcarCostoListo(): void {
    const linea = this.lineaPorValorar;
    if (!linea) return;
    linea.requiereCostoInicial = false;
    this.lineasPedido.update((lineas) => [...lineas]);
    this.lineaPorValorar = null;
    this.seleccionar(null);
    this.mensaje.set('Costo del stock guardado. Puedes continuar con tu compra.');
    this.irAlCarrito();
  }

  costoVisibleOpcion(opcion: Opcion): string | null {
    return opcion.costo_efectivo === undefined ? opcion.costo_unitario : opcion.costo_efectivo;
  }

  puedeValorarLinea(producto: ProductoCosto, linea: LineaCompra): boolean {
    return linea.opcionId === null
      ? producto.metodo === 'promedio' && producto.maneja_stock && producto.stock !== null
      : producto.metodo === 'opciones' && this.opcion?.id === linea.opcionId;
  }

  guardarCostoInicialCompra(): void {
    const producto = this.producto();
    const linea = this.lineaPorValorar;
    if (!producto || !linea || !this.costoInicialValido() || this.guardando()) return;
    if (!this.puedeValorarLinea(producto, linea)) return;
    const url = `${this.base}/${producto.id}`;
    const operacion =
      linea.opcionId === null
        ? this.http.put<ProductoCosto>(url, {
            metodo: 'promedio',
            costo_unitario: this.costoInicial,
            version: producto.version_costos,
          })
        : this.http.put<ProductoCosto>(`${url}/opciones/${linea.opcionId}`, {
            costo_unitario: this.costoInicial,
          });
    this.guardar(operacion, 'Costo guardado.', false, () => this.marcarCostoListo());
  }

  guardarCostoOpcion(): void {
    const producto = this.producto();
    if (
      !producto ||
      !this.opcion ||
      (!this.heredaCosto && !this.costoInicialValido()) ||
      this.guardando()
    )
      return;
    this.guardar(
      this.http.put<ProductoCosto>(`${this.base}/${producto.id}/opciones/${this.opcion.id}`, {
        hereda_costo: this.heredaCosto,
        costo_unitario: this.heredaCosto ? null : this.costoInicial,
      }),
      'Costo de la opción guardado.',
    );
  }

  cargarProveedores(): void {
    this.cargandoProveedores.set(true);
    this.errorProveedores.set(false);
    this.proveedoresService.listar().subscribe({
      next: (proveedores) => {
        this.proveedores.set(proveedores);
        this.cargandoProveedores.set(false);
      },
      error: () => {
        this.errorProveedores.set(true);
        this.cargandoProveedores.set(false);
      },
    });
  }

  private normalizarProveedor(nombre: string): string {
    return nombre.trim().toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '');
  }

  buscarProveedor(texto: string): void {
    if (this.proveedorId() !== null) this.cargarHabituales(null);
    this.proveedorId.set(null);
    this.proveedorTexto.set(texto);
  }

  seleccionarProveedor(proveedor: Proveedor): void {
    this.proveedorId.set(proveedor.id);
    this.proveedorTexto.set(proveedor.nombre);
    this.cargarHabituales(proveedor.id);
  }

  private cargarHabituales(proveedorId: number | null): void {
    this.consultaHabituales?.unsubscribe();
    this.habituales.set(new Set());
    this.verTodosProductos.set(false);
    if (proveedorId === null) return;
    this.consultaHabituales = this.proveedoresService.productosHabituales(proveedorId).subscribe({
      next: (ids) => this.habituales.set(new Set(ids)),
      error: () => this.verTodosProductos.set(true),
    });
  }

  crearProveedor(): void {
    if (this.guardando() || this.cargandoProveedores()) return;
    const texto = this.proveedorTexto().trim();
    const nombreRegistrado = this.proveedores().some(
      (proveedor) => this.normalizarProveedor(proveedor.nombre) === this.normalizarProveedor(texto),
    );
    const nombreInicial = this.proveedorPorElegir() && !nombreRegistrado ? texto : '';
    this.modal
      .open<ProveedorDialog, { nombreInicial: string }, Proveedor>(ProveedorDialog, {
        data: { nombreInicial },
        width: '440px',
        maxWidth: 'calc(100vw - 24px)',
        disableClose: true,
      })
      .afterClosed()
      .subscribe((proveedor) => {
        if (!proveedor) return;
        this.proveedores.update((lista) =>
          [...lista.filter((item) => item.id !== proveedor.id), proveedor].sort((a, b) =>
            a.nombre.localeCompare(b.nombre, 'es'),
          ),
        );
        this.seleccionarProveedor(proveedor);
      });
  }

  private nuevaOperacion(): string {
    return (
      globalThis.crypto?.randomUUID?.() ??
      'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const n = globalThis.crypto.getRandomValues(new Uint8Array(1))[0] & 15;
        return (c === 'x' ? n : (n & 3) | 8).toString(16);
      })
    );
  }

  anadirLinea(): void {
    const producto = this.producto();
    if (!producto || this.guardando()) return;
    const opcion = producto.metodo === 'opciones' ? this.opcion : undefined;
    if (
      !opcion &&
      (producto.metodo !== 'promedio' || !producto.maneja_stock || producto.stock === null)
    )
      return;
    const idOpcion = opcion?.id ?? null;
    const existente = this.lineasPedido().find(
      (linea) => linea.productoId === producto.id && linea.opcionId === idOpcion,
    );
    if (existente) {
      this.cambiarCantidad(existente, 1);
    } else if (this.lineasPedido().length < 50) {
      const stock = opcion ? opcion.stock : producto.stock;
      const costo = this.costoParaInventario(producto, opcion);
      const linea = new LineaCompra(
        producto.id,
        idOpcion,
        opcion ? `${producto.nombre} · ${opcion.nombre}` : producto.nombre,
        this.imagenProducto(producto.imagen_url),
        stock,
        this.calculado(),
        (stock ?? 0) > 0 && costo == null,
      );
      this.lineasPedido.update((filas) => [...filas, linea]);
    } else {
      this.error.set('El pedido admite hasta 50 líneas.');
      return;
    }
    this.seleccionado.set(null);
    this.producto.set(null);
    this.opcionId = null;
    this.error.set(null);
    this.busqueda.set('');
  }

  private costoParaInventario(producto: ProductoCosto, opcion?: Opcion): string | null | undefined {
    return opcion
      ? (opcion.costo_unitario ?? (opcion.hereda_costo ? opcion.costo_efectivo : null))
      : producto.costo_unitario;
  }

  stockLinea(linea: LineaCompra): number | null {
    return linea.opcionId === null
      ? (this.catalogo().find((p) => p.id === linea.productoId)?.stock ?? linea.stock)
      : linea.stock;
  }

  usarImagenDeRespaldo(evento: Event): void {
    const imagen = evento.target as HTMLImageElement;
    if (!imagen.src.endsWith('/images/no-image.png')) imagen.src = '/images/no-image.png';
  }

  cambiarCantidad(linea: LineaCompra, cambio: number): void {
    linea.cantidad = Math.min(1000000, Math.max(1, (linea.cantidad ?? 0) + cambio));
  }

  quitarLinea(indice: number): void {
    this.lineasPedido.update((filas) => filas.filter((_, posicion) => posicion !== indice));
  }

  readonly formularioAbierto = signal(false);
  readonly expandido = signal<string | null>(null);
  mostrarFechas = false;

  nuevaCompra(): void {
    this.error.set(null);
    this.mensaje.set(null);
    this.formularioAbierto.set(true);
  }

  async volverALista(): Promise<void> {
    if (this.guardando()) return;
    if (this.lineasPedido().length || this.proveedorTexto() || this.referenciaPedido) {
      const salir = await firstValueFrom(
        this.dialog.confirm({
          title: '¿Salir sin guardar?',
          message: 'Se perderán los cambios del carrito.',
          confirmText: 'Descartar',
          confirmColor: 'danger',
        }),
      );
      if (!salir) return;
    }
    this.limpiar();
  }

  editando: PedidoCompra | null = null;
  destino: 'pendiente' | 'recibido' = 'pendiente';
  filtros = { q: '', pago: '', desde: '', hasta: '' };
  etiquetas: Record<string, string> = {
    pendiente: 'Pendiente',
    recibido: 'Recibido',
    cancelado: 'Anulado',
    sin_pagar: 'Sin pagar',
    parcial: 'Pago parcial',
    credito: 'Crédito del proveedor',
    pagado: 'Pagado',
    favor: 'Saldo a favor',
    reembolso_pendiente: 'Reembolso pendiente',
    anulado: 'Anulado',
    externo: 'Efectivo externo',
    caja: 'Efectivo de caja',
    transferencia: 'Transferencia',
    qr: 'QR',
  };
  panel = signal<PedidoCompra | null>(null);
  accion: 'pago' | 'reembolso' | 'historial' | 'cancelado' | 'recibido' | 'editar' | 'devolver' =
    'historial';
  historial = signal<EventoCompra[]>([]);
  cajas = signal<{ id: number; nombre: string }[]>([]);
  vista = signal<VistaCompra | null>(null);
  motivo = '';
  monto: number | null = null;
  creditos = signal<{ id: string; favor: number }[]>([]);
  origen = '';
  metodoPago = '';
  caja: number | null = null;
  indice = 0;
  cantidadDevolver = 1;
  resolucion = 'reembolso_pendiente';
  private operacion = '';
  private consultaPedidos?: Subscription;
  private consultaPanel?: Subscription;
  private datosRevision: Record<string, unknown> = {};

  tieneDevoluciones(p: PedidoCompra): boolean {
    return p.lineas.some((l) => !!l.devueltos);
  }

  unidades(p: PedidoCompra): number {
    return p.lineas.reduce((n, l) => n + l.cantidad - (l.devueltos || 0), 0);
  }

  costoTexto(n: number | string | null): string {
    return n === null
      ? '—'
      : 'Bs ' +
          Number(n).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  }

  foto(l: LineaPedido) {
    return (
      this.imagenProducto(this.catalogo().find((p) => p.id === l.producto_id)?.imagen_url) ||
      '/images/no-image.png'
    );
  }

  editar(p: PedidoCompra): void {
    if (this.guardando() || !p.editable) return;
    this.nuevaCompra();
    this.editando = p;
    this.destino = p.estado === 'recibido' ? 'recibido' : 'pendiente';
    this.proveedorId.set(p.proveedor_id);
    this.proveedorTexto.set(p.proveedor_nombre ?? '');
    this.cargarHabituales(p.proveedor_id);
    this.referenciaPedido = p.referencia ?? '';
    this.lineasPedido.set(
      p.lineas.map((l) => {
        const item = new LineaCompra(
          l.producto_id,
          l.opcion_id,
          l.nombre,
          this.foto(l),
          null,
          null,
          false,
        );
        item.cantidad = l.cantidad;
        if (l.subtotal != null) item.subtotal = l.subtotal;
        else item.costo = l.costo_unitario;
        return item;
      }),
    );
    document.getElementById('titulo-compras')?.scrollIntoView({ block: 'start' });
  }

  limpiar(): void {
    this.formularioAbierto.set(false);
    this.lineaPorValorar = null;
    this.buscando.set(false);
    this.cargando.set(false);
    this.opcionId = null;
    this.editando = null;
    this.pedidoPendiente = undefined;
    this.destino = 'pendiente';
    this.lineasPedido.set([]);
    this.referenciaPedido = '';
    this.buscarProveedor('');
    this.producto.set(null);
    this.seleccionado.set(null);
    this.busqueda.set('');
    this.error.set(null);
  }

  private datosCarrito() {
    return {
      proveedor_id: this.proveedorId(),
      referencia: this.referenciaPedido.trim() || null,
      lineas: this.lineasPedido().map((l) => l.datos()),
      estado: this.destino,
    };
  }

  async guardarPedido(): Promise<void> {
    if (
      this.guardando() ||
      !this.pedidoValido ||
      this.proveedorPorElegir() ||
      this.bloquearRecepcion
    )
      return;
    if (this.editando) {
      this.abrir(this.editando, 'editar');
      return;
    }
    const datos = this.datosCarrito();
    const firma = JSON.stringify(datos);
    if (
      datos.estado === 'recibido' &&
      !(await firstValueFrom(
        this.dialog.confirm({
          title: '¿Recibir la compra?',
          message: 'Se actualizarán las existencias y los costos de los productos del carrito.',
          confirmText: 'Recibir compra',
        }),
      ))
    )
      return;
    if (this.guardando() || firma !== JSON.stringify(this.datosCarrito())) return;
    if (this.pedidoPendiente?.firma !== firma)
      this.pedidoPendiente = { firma, id: this.nuevaOperacion() };
    this.actualizarCompras(
      this.http.post(this.urlPedidos, { ...datos, id: this.pedidoPendiente.id }),
      () => {
        this.limpiar();
        this.cargarCatalogo();
        this.estadoPedido.set(datos.estado);
        this.filtros = { q: '', pago: '', desde: '', hasta: '' };
        this.mensaje.set(
          datos.estado === 'recibido'
            ? 'Compra recibida. Inventario actualizado.'
            : 'Pedido guardado como pendiente de recepción.',
        );
      },
    );
  }

  cargarPedidos(estado = this.estadoPedido(), pagina = 1): void {
    this.consultaPedidos?.unsubscribe();
    this.estadoPedido.set(estado);
    this.cargandoPedidos.set(true);
    this.consultaPedidos = this.http
      .get<PaginaPedidos>(this.urlPedidos, { params: { estado, page: pagina, ...this.filtros } })
      .subscribe({
        next: (resultado) => {
          this.pedidos.set(resultado);
          this.cargandoPedidos.set(false);
        },
        error: (error) => {
          this.pedidos.set(null);
          this.cargandoPedidos.set(false);
          this.mostrarError(error);
        },
      });
  }

  abrir(p: PedidoCompra, accion: typeof this.accion): void {
    if (this.guardando()) return;
    this.accion = accion;
    this.motivo = '';
    this.resolucion = 'reembolso_pendiente';
    this.indice = 0;
    this.cantidadDevolver = 1;
    this.operacion = this.nuevaOperacion();
    this.metodoPago = '';
    this.caja = null;
    this.monto = accion === 'reembolso' ? p.favor : p.saldo;
    this.error.set(null);
    this.mensaje.set(null);
    this.cajas.set([]);
    this.creditos.set([]);
    this.origen = '';
    this.historial.set([]);
    this.vista.set(null);
    this.panel.set(p);
    (document.getElementById('dialogo-compra') as HTMLDialogElement).showModal();
    if (accion === 'historial') {
      this.consultaPanel = this.http
        .get<EventoCompra[]>(this.urlPedidos + '/' + p.id + '/historial')
        .subscribe({
          next: (h) => this.historial.set(h),
          error: (e) => this.mostrarError(e),
        });
    } else if (accion === 'pago' || accion === 'reembolso') {
      this.consultaPanel = this.http
        .get<{ id: number; nombre: string }[]>(this.urlPedidos + '/cajas')
        .subscribe({
          next: (c) => {
            this.cajas.set(c);
            if (c.length === 1) this.caja = c[0].id;
          },
          error: (e) => this.mostrarError(e),
        });
      if (accion === 'pago' && p.proveedor_id)
        this.consultaPanel.add(
          this.http
            .get<{ id: string; favor: number }[]>(this.urlPedidos + '/' + p.id + '/creditos')
            .subscribe({
              next: (c) => this.creditos.set(c),
              error: (e) => this.mostrarError(e),
            }),
        );
    }
  }

  cerrarPanel(): void {
    if (this.guardando()) return;
    this.consultaPanel?.unsubscribe();
    (document.getElementById('dialogo-compra') as HTMLDialogElement).close();
    this.panel.set(null);
    this.error.set(null);
  }

  procesar(p: PedidoCompra): void {
    if (this.guardando()) return;
    const ruta = this.urlPedidos + '/' + p.id;
    const base = {
      version: p.version,
      operacion: this.operacion,
      motivo: this.motivo.trim() || null,
    };
    const accion = this.accion;
    const vista = this.vista();
    let peticion: Observable<unknown>;
    if (accion === 'pago' || accion === 'reembolso') {
      peticion = this.http.post(ruta + '/pagos', {
        ...base,
        tipo: accion,
        origen: this.metodoPago === 'credito' ? this.origen : null,
        metodo: this.metodoPago,
        monto: this.monto,
        caja_id: this.metodoPago === 'caja' ? this.caja : null,
      });
    } else if (accion === 'devolver') {
      peticion = this.http.post(ruta + '/devoluciones', {
        ...base,
        indice: this.indice,
        cantidad: this.cantidadDevolver,
        resolucion: this.resolucion,
      });
    } else if (!vista) {
      this.datosRevision = {
        ...base,
        resolucion: this.resolucion,
        ...(accion === 'editar' ? this.datosCarrito() : { estado: accion }),
      };
      this.guardando.set(true);
      this.error.set(null);
      this.http.post<VistaCompra>(ruta + '/simular', this.datosRevision).subscribe({
        next: (v) => {
          this.vista.set(v);
          this.guardando.set(false);
        },
        error: (e) => {
          this.mostrarError(e);
          this.guardando.set(false);
        },
      });
      return;
    } else {
      peticion = this.http.patch(ruta, { ...this.datosRevision, huella: vista.huella });
    }
    this.actualizarCompras(peticion, () => {
      if (accion === 'editar') this.limpiar();
      this.cerrarPanel();
      this.cargarCatalogo();
      this.cargarHabituales(this.proveedorId());
      this.estadoPedido.set('todos');
      this.filtros.pago = '';
      this.mensaje.set('Movimiento registrado. Puedes consultarlo en el historial.');
    });
  }

  private actualizarCompras(peticion: Observable<unknown>, completado: () => void): void {
    this.guardando.set(true);
    this.error.set(null);
    this.mensaje.set(null);
    peticion.subscribe({
      next: () => {
        this.guardando.set(false);
        completado();
        this.cargarPedidos();
      },
      error: (error) => {
        this.guardando.set(false);
        this.mostrarError(error);
      },
    });
  }

  private guardar(
    operacion: Observable<ProductoCosto>,
    mensaje: string,
    conservarEdicion = false,
    alGuardar?: () => void,
  ): void {
    this.guardando.set(true);
    this.error.set(null);
    this.mensaje.set(null);
    operacion.subscribe({
      next: (producto) => {
        this.guardando.set(false);
        if (producto.id !== this.seleccionado()) return;
        this.calculadoraAbierta.set(false);
        if (conservarEdicion) this.producto.set(producto);
        else this.aplicarProducto(producto);
        this.mensaje.set(mensaje);
        alGuardar?.();
      },
      error: (error) => {
        this.guardando.set(false);
        this.mostrarError(error);
      },
    });
  }

  private aplicarProducto(producto: ProductoCosto): void {
    this.producto.set(producto);
    this.metodo = producto.metodo ?? (producto.maneja_stock ? 'promedio' : producto.opciones?.length ? 'opciones' : 'receta');
    this.costoInicial = producto.costo_unitario == null ? null : Number(producto.costo_unitario);
    this.costoBase = producto.metodo === 'opciones' ? this.costoInicial : null;
    this.receta = producto.receta.map((parte) => ({
      nombre: parte.nombre,
      costo: Number(parte.costo),
      porciones: Number(parte.porciones),
    }));
    if (!this.receta.length) this.agregarComponente();
    if (producto.metodo === 'opciones') this.seleccionarOpcion(this.opcionId);
  }

  private mostrarError(error: any): void {
    this.error.set(
      Object.values<string[]>(error?.error?.errors ?? {})[0]?.[0] ??
        error?.error?.message ??
        'No se pudo completar la operación.',
    );
  }
}
