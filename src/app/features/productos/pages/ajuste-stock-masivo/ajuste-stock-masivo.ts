import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import { Categoria } from '../../../../core/models/categoria';
import { CategoriaService } from '../../../categorias/services/categoria-service';
import { ItemAjusteStockMasivo, ProductoService, TipoAjusteStock } from '../../services/producto-service';

type CampoStock = 'stock' | 'stock_preparado';
type Cantidades = Partial<Record<CampoStock, string>>;

interface FilaStock {
  clave: string;
  elemento: ItemAjusteStockMasivo['elemento'];
  id: number;
  nombre: string;
  detalle: string;
  categorias: Set<number>;
  stock: number;
  cortados: number | null;
}

const MAX_STOCK = 2147483647;
const normalizar = (texto: string) => texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

@Component({
  selector: 'app-ajuste-stock-masivo',
  imports: [RouterLink],
  templateUrl: './ajuste-stock-masivo.html',
  styleUrl: './ajuste-stock-masivo.css',
})
export class AjusteStockMasivo {
  private readonly productos = inject(ProductoService);
  private readonly categoriasService = inject(CategoriaService);
  private readonly router = inject(Router);
  private readonly toastr = inject(ToastrService);
  readonly categorias = signal<Categoria[]>([]);
  readonly filas = signal<FilaStock[]>([]);
  readonly categoriaId = signal(0);
  readonly subcategoriaId = signal(0);
  readonly busqueda = signal('');
  readonly cantidades = signal<Record<string, Cantidades>>({});
  readonly tipo = signal<TipoAjusteStock>('ENTRADA');
  readonly motivo = signal('');
  readonly cargando = signal(false);
  readonly guardando = signal(false);
  readonly revisando = signal(false);
  readonly error = signal('');
  readonly stockDesactualizado = signal(false);
  readonly tipos = [
    { id: 'ENTRADA', nombre: 'Aumentar stock', cantidad: 'Cantidad a sumar', ayuda: 'Se suma la cantidad al stock actual de cada fila.' },
    { id: 'SALIDA', nombre: 'Disminuir stock', cantidad: 'Cantidad a restar', ayuda: 'Se resta la cantidad del stock actual de cada fila.' },
    { id: 'CORRECCION', nombre: 'Conteo físico', cantidad: 'Cantidad contada', ayuda: 'El stock final será igual a la cantidad que contaste. Puedes registrar cero.' },
  ] as const;
  readonly operacion = computed(() => this.tipos.find(tipo => tipo.id === this.tipo())!);
  readonly subcategorias = computed(() => this.categorias().find(c => c.id === this.categoriaId())?.children ?? []);
  readonly filtradas = computed(() => {
    const categoriaId = this.categoriaId();
    const subcategoriaId = this.subcategoriaId();
    const ids = subcategoriaId ? [subcategoriaId] : [categoriaId, ...this.subcategorias().map(c => c.id)];
    const busqueda = normalizar(this.busqueda().trim());
    return this.filas().filter(fila => (!categoriaId || ids.some(id => fila.categorias.has(id))) &&
      normalizar(fila.nombre + ' ' + fila.detalle).includes(busqueda));
  });
  readonly editadas = computed(() => this.filas().filter(fila => this.cantidades()[fila.clave] !== undefined));
  readonly cambios = computed(() => this.editadas().filter(fila => this.campos(fila).some(campo => this.cambio(fila, campo))));
  readonly movimientos = computed(() => this.cambios().reduce((total, fila) =>
    total + this.campos(fila).filter(campo => this.cambio(fila, campo)).length, 0));
  readonly invalidas = computed(() => this.editadas().some(fila => this.campos(fila).some(campo => this.errorCampo(fila, campo))));
  readonly visibles = computed(() => this.revisando() ? this.cambios() : this.filtradas());

  ngOnInit(): void { this.cargar(); }

  cargar(): void {
    if (this.cargando() || this.guardando()) return;
    this.cargando.set(true);
    this.error.set('');
    this.revisando.set(false);
    forkJoin([this.productos.listarProductos(), this.categoriasService.listarCategorias()]).subscribe({
      next: ([productos, categorias]) => {
        const filas = new Map<string, FilaStock>();
        for (const producto of productos) {
          const categoria = producto.categoria_id;
          if (producto.maneja_stock && producto.stock != null) {
            const clave = 'producto:' + producto.id;
            filas.set(clave, {
              clave, elemento: 'producto', id: producto.id, nombre: producto.nombre,
              detalle: [producto.categoria?.nombre, producto.sku].filter(Boolean).join(' · '),
              categorias: new Set([categoria]), stock: producto.stock,
              cortados: producto.maneja_stock_preparado ? producto.stock_preparado ?? 0 : null,
            });
          }
          for (const grupo of producto.modificadores ?? []) {
            // El catálogo ya omite los grupos inactivos y puede omitir su indicador.
            if (grupo.activo === false) continue;
            for (const opcion of grupo.opciones ?? []) {
              if (!opcion.activo || !opcion.maneja_stock || opcion.stock == null) continue;
              const clave = 'opcion:' + opcion.id;
              const existente = filas.get(clave);
              if (existente) {
                existente.categorias.add(categoria);
                existente.detalle += ' · ' + producto.nombre;
                continue;
              }
              filas.set(clave, {
                clave, elemento: 'opcion', id: opcion.id, nombre: grupo.nombre + ' / ' + opcion.nombre,
                detalle: 'Opción de ' + producto.nombre, categorias: new Set([categoria]), stock: opcion.stock, cortados: null,
              });
            }
          }
        }
        this.categorias.set(categorias);
        this.filas.set([...filas.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')));
        this.cantidades.update(valores => {
          const vigentes: Record<string, Cantidades> = {};
          for (const [clave, cantidades] of Object.entries(valores)) {
            const fila = filas.get(clave);
            if (!fila) continue;
            const validas = Object.fromEntries(this.campos(fila)
              .filter(campo => cantidades[campo] !== undefined).map(campo => [campo, cantidades[campo]]));
            if (Object.keys(validas).length) vigentes[clave] = validas;
          }
          return vigentes;
        });
        this.stockDesactualizado.set(false);
        this.cargando.set(false);
      },
      error: () => {
        this.error.set('No se pudo cargar el inventario. Vuelve a intentar.');
        this.stockDesactualizado.set(true);
        this.cargando.set(false);
      },
    });
  }

  elegirCategoria(id: number): void {
    this.categoriaId.set(id);
    this.subcategoriaId.set(0);
  }

  campos(fila: FilaStock): CampoStock[] {
    return fila.cortados === null ? ['stock'] : ['stock', 'stock_preparado'];
  }

  actual(fila: FilaStock, campo: CampoStock): number {
    return campo === 'stock' ? fila.stock : fila.cortados ?? 0;
  }

  cantidad(fila: FilaStock, campo: CampoStock): string | undefined {
    return this.cantidades()[fila.clave]?.[campo];
  }

  editar(clave: string, campo: CampoStock, valor: string): void {
    this.cantidades.update(actual => {
      const siguiente = { ...actual };
      const cantidades = { ...actual[clave] };
      if (valor === '') delete cantidades[campo];
      else cantidades[campo] = valor;
      if (Object.keys(cantidades).length) siguiente[clave] = cantidades;
      else delete siguiente[clave];
      return siguiente;
    });
  }

  stockFinal(fila: FilaStock, campo: CampoStock): number | null {
    const valor = this.cantidad(fila, campo);
    if (valor === undefined) return null;
    const cantidad = Number(valor);
    if (this.tipo() === 'ENTRADA') return this.actual(fila, campo) + cantidad;
    if (this.tipo() === 'SALIDA') return this.actual(fila, campo) - cantidad;
    return cantidad;
  }

  cambio(fila: FilaStock, campo: CampoStock): boolean {
    const final = this.stockFinal(fila, campo);
    return final !== null && final !== this.actual(fila, campo);
  }

  errorCampo(fila: FilaStock, campo: CampoStock): string {
    const valor = this.cantidad(fila, campo);
    if (valor === undefined) return '';
    const cantidad = Number(valor);
    const minimo = this.tipo() === 'CORRECCION' ? 0 : 1;
    if (!Number.isInteger(cantidad) || cantidad < minimo || cantidad > MAX_STOCK) {
      return minimo ? 'Ingresa una cantidad entera mayor que cero.' : 'Ingresa un conteo entero de cero o más.';
    }
    const final = this.stockFinal(fila, campo)!;
    if (final < 0) return 'El stock final no puede ser negativo.';
    if (final > MAX_STOCK) return 'El stock final supera el máximo permitido.';
    if (fila.cortados !== null && (campo === 'stock_preparado' || this.cantidad(fila, 'stock_preparado') === undefined)) {
      const totalFinal = this.stockFinal(fila, 'stock') ?? fila.stock;
      const cortadosFinal = this.stockFinal(fila, 'stock_preparado') ?? fila.cortados;
      if (cortadosFinal > totalFinal) return 'Los pescados cortados no pueden superar el stock total.';
    }
    return '';
  }

  puedeRevisar(): boolean {
    return !this.cargando() && !this.guardando() && !this.stockDesactualizado() &&
      !this.invalidas() && this.cambios().length > 0 && this.cambios().length <= 500;
  }

  guardar(): void {
    if (!this.revisando() || !this.puedeRevisar()) return;
    this.guardando.set(true);
    this.error.set('');
    const items = this.cambios().map((fila): ItemAjusteStockMasivo => ({
      id: fila.id, elemento: fila.elemento, stock_esperado: fila.stock,
      ...(this.cambio(fila, 'stock') ? { cantidad: Number(this.cantidad(fila, 'stock')) } : {}),
      ...(fila.cortados !== null && this.cambio(fila, 'stock_preparado') ? {
        cantidad_preparada: Number(this.cantidad(fila, 'stock_preparado')),
        stock_preparado_esperado: fila.cortados,
      } : {}),
    }));
    this.productos.crearAjusteStockMasivo(this.tipo(), this.motivo().trim(), items).subscribe({
      next: ({ ajustados }) => {
        this.toastr.success(ajustados === 1 ? 'Se registró 1 ajuste de stock.' : `Se registraron ${ajustados} ajustes de stock.`);
        void this.router.navigateByUrl('/app/ajustes-stock');
      },
      error: err => {
        const respuestaIncierta = ![409, 422].includes(err?.status);
        if (respuestaIncierta) {
          this.cantidades.set({});
          this.revisando.set(false);
        }
        this.error.set(Object.values(err?.error?.errors ?? {}).flat().join(' ') ||
          (respuestaIncierta
            ? 'No se pudo confirmar el resultado. Revisa el historial antes de volver a registrar el lote.'
            : err?.error?.message || 'No se pudo aplicar el ajuste.'));
        this.guardando.set(false);
        this.stockDesactualizado.set(true);
      },
    });
  }
}
