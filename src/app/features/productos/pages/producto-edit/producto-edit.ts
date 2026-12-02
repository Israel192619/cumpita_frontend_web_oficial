import { Component, signal } from '@angular/core';
import { FormBuilder, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ProductoService } from '../../services/producto-service';
import { CategoriaService } from '../../../categorias/services/categoria-service';
import { ModificadorService, Modificador } from '../../../modificadores/services/modificador-service';
import { ToastrService } from 'ngx-toastr';
import { FormCard, InputForm, Select, ErrorMessage } from '../../../../shared/components';
import { CommonModule } from '@angular/common';
import { Categoria } from '../../../../core/models/categoria';
import { Producto } from '../../../../core/models/producto';
import { EstacionTrabajoService } from '../../../estaciones/services/estacion-trabajo-service';
import { AppCurrencyPipe } from '@app/shared/pipes/app-currency.pipe';
import { CURRENCY_CONFIG } from '@app/core/config/currency.config';
import { CosteoProductos } from '../costeo-productos/costeo-productos';

interface OpcionSeleccionada {
  id: number;
  nombre: string;
  precio_extra: number;
  predeterminado: boolean;
}

interface ModificadorSeleccionado {
  modificador_id: number;
  nombre: string;
  cantidad_requerida: number | null;
  cantidad_es_maxima: boolean;
  opciones: OpcionSeleccionada[];
}

interface CombinacionSeleccionada {
  id?: number;
  nombre: string;
  activo: boolean;
  predeterminada: boolean;
  opcion_ids: number[];
}

@Component({
  selector: 'app-producto-edit',
  imports: [
    FormCard, InputForm, Select, ErrorMessage, ReactiveFormsModule, CommonModule, AppCurrencyPipe, CosteoProductos
  ],
  templateUrl: './producto-edit.html',
  styleUrls: ['./producto-edit.css', '../producto-modifiers.css'],
})
export class ProductoEdit {
  readonly currencySymbol = CURRENCY_CONFIG.symbol;
  form: FormGroup;
  error = signal<string | null>(null);
  loading = signal(false);
  productId = signal<number | null>(null);
  costosAbiertos = signal(false);

  categorias = signal<{ label: string; value: number }[]>([]);
  subcategorias = signal<{ label: string; value: number }[]>([]);
  categoriaSeleccionada = signal<number | null>(null);
  modificadores = signal<Modificador[]>([]);
  producto = signal<Producto | null>(null);
  eliminarImagen = signal(false);
  modificadoresSeleccionados = signal<ModificadorSeleccionado[]>([]);
  combinaciones = signal<CombinacionSeleccionada[]>([]);
  estaciones = signal<{ label: string; value: number }[]>([]);

  constructor(
    private fb: FormBuilder,
    private productoService: ProductoService,
    private categoriaService: CategoriaService,
    private modificadorService: ModificadorService,
    private estacionTrabajoService: EstacionTrabajoService,
    private route: ActivatedRoute,
    private toastr: ToastrService,
    private router: Router
  ) {
    this.form = this.fb.group({
      categoria_principal: [null, Validators.required],
      categoria_id: [null, Validators.required],
      estacion_id: [null],
      nombre: ['', Validators.required],
      descripcion: [''],
      sku: ['', [Validators.maxLength(64), Validators.pattern(/^[A-Za-z0-9._-]*$/)]],
      precio: [0, [Validators.required, Validators.min(0)]],
      activo: [true],
      maneja_stock: [false],
      stock: [null],
      stock_minimo: [null],
      maneja_stock_preparado: [false],
      stock_preparado: [null],
      imagen: [null]
    });
  }

  ngOnInit() {
    this.error.set(null);
    this.loading.set(false);
    
    this.route.params.subscribe(params => {
      const id = parseInt(params['id']);
      if (id) {
        this.productId.set(id);
        this.cargarCategoriasPrincipales();
        this.cargarModificadores();
        this.cargarEstaciones();
      }
    });

    // Cuando se selecciona una categoría principal, cargar subcategorías
    this.form.get('categoria_principal')?.valueChanges.subscribe(val => {
      this.form.get('categoria_id')?.reset();
      if (val) {
        this.cargarSubcategorias(val);
      } else {
        this.subcategorias.set([]);
      }
    });

    // Validar stock cuando maneja_stock cambia
    this.form.get('maneja_stock')?.valueChanges.subscribe(val => {
      const stockCtrl = this.form.get('stock');
      const stockMinCtrl = this.form.get('stock_minimo');
      if (val) {
        stockCtrl?.setValidators([Validators.required, Validators.min(0)]);
        stockMinCtrl?.setValidators([Validators.required, Validators.min(0)]);
      } else {
        stockCtrl?.clearValidators();
        stockMinCtrl?.clearValidators();
      }
      stockCtrl?.updateValueAndValidity();
      stockMinCtrl?.updateValueAndValidity();
      if (!val) this.form.patchValue({ maneja_stock_preparado: false, stock_preparado: null });
    });
    this.form.get('maneja_stock_preparado')?.valueChanges.subscribe(val => {
      const control = this.form.get('stock_preparado');
      val ? control?.setValidators([Validators.required, Validators.min(0)]) : control?.clearValidators();
      control?.updateValueAndValidity();
    });
  }

  cargarCategoriasPrincipales() {
    this.categoriaService.listarCategorias().subscribe({
      next: (todas) => {
        // Filtrar solo categorías sin parent_id (categorías principales)
        const principales = todas.filter(c => !c.parent_id);
        this.categorias.set(
          principales.map(c => ({ label: c.nombre, value: c.id }))
        );
      }
    });
  }

  cargarSubcategorias(categoriaPrincipalId: number) {
    this.categoriaService.getCategoriaPorId(categoriaPrincipalId).subscribe({
      next: (categoria) => {
        const subcategorias = (categoria.children ?? []).map(subcategoria => ({
          label: subcategoria.nombre,
          value: subcategoria.id
        }));

        this.subcategorias.set(subcategorias);
        const categoriaIdControl = this.getControl('categoria_id');
        if (subcategorias.length > 0) {

          categoriaIdControl.setValidators([
            Validators.required
          ]);

        } else {

          categoriaIdControl.clearValidators();
          categoriaIdControl.setValue(null);
        }
      }
    });
  }

  cargarModificadores() {
    this.modificadorService.listarModificadores().subscribe({
      next: (modificadores) => {
        this.modificadores.set(modificadores.filter(modificador => modificador.activo));
        const id = this.productId();
        if (id) this.cargarProducto(id);
      }
    });
  }

  cargarEstaciones() {
    this.estacionTrabajoService.listar().subscribe({
      next: (estaciones) => this.estaciones.set(
        estaciones.filter(estacion => estacion.activa)
          .map(estacion => ({ label: `${estacion.nombre} (${estacion.codigo})`, value: estacion.id }))
      ),
    });
  }

  cargarProducto(id: number) {
    this.loading.set(true);
    this.productoService.obtenerProducto(id).subscribe({
      next: (producto) => {
        this.producto.set(producto);
        // Cargar todas las categorías para encontrar la padre
        this.categoriaService.getCategoriaPorId(producto.categoria_id).subscribe({
          next: (categoria) => {
            // Encontrar la categoría del producto
            const categoriaPrincipalId = categoria.parent_id || categoria.id;

            if (categoria.parent_id) {
              this.cargarSubcategorias(categoriaPrincipalId);
            }

            // Patchear el formulario
            this.form.patchValue({
              categoria_principal: categoriaPrincipalId,
              categoria_id: producto.categoria_id,
              estacion_id: producto.estacion_id,
              nombre: producto.nombre,
              descripcion: producto.descripcion,
              sku: producto.sku || '',
              precio: producto.precio,
              activo: producto.activo,
              maneja_stock: producto.maneja_stock,
              stock: producto.stock,
              stock_minimo: producto.stock_minimo,
              maneja_stock_preparado: producto.maneja_stock_preparado ?? false,
              stock_preparado: producto.stock_preparado ?? null,
            });

            // Cargar modificadores seleccionados con opciones
            if (producto.modificadores && producto.modificadores.length > 0) {
              const modsSeleccionados: ModificadorSeleccionado[] = [];
              
              producto.modificadores.forEach(modProd => {
                const modificador = this.modificadores().find(m => m.id === modProd.id);
                if (modificador) {
                  const opcionesDelModificador: OpcionSeleccionada[] = (modificador.opciones || []).map(op => {
                    const estaPredeterminada = modProd.opciones?.some(
                      (o: any) => o.id === op.id && o.predeterminado
                    ) ?? false;
                    return {
                      id: op.id || 0,
                      nombre: op.nombre,
                      precio_extra: op.precio_extra,
                      predeterminado: estaPredeterminada
                    };
                  });

                  modsSeleccionados.push({
                    modificador_id: modificador.id,
                    nombre: modificador.nombre,
                    cantidad_requerida: modProd.cantidad_requerida ?? null,
                    cantidad_es_maxima: modificador.nombre.trim().toLowerCase() === 'guarniciones' || !!modProd.cantidad_es_maxima,
                    opciones: opcionesDelModificador
                  });
                }
              });

              this.modificadoresSeleccionados.set(modsSeleccionados);
            }
            const idsGuarniciones = new Set(this.modificadoresSeleccionados()
              .filter(mod => mod.nombre.trim().toLowerCase() === 'guarniciones')
              .flatMap(mod => mod.opciones.map(opcion => opcion.id)));
            this.combinaciones.set((producto.combinaciones ?? []).map(combinacion => ({
              id: combinacion.id,
              nombre: combinacion.nombre,
              activo: combinacion.activo,
              predeterminada: combinacion.predeterminada,
              opcion_ids: (combinacion.opciones ?? []).map(opcion => opcion.id).filter(id => idsGuarniciones.has(id)),
            })));

            this.loading.set(false);
          }
        });
      },
      error: () => {
        this.error.set('Error al cargar el producto');
        this.loading.set(false);
      }
    });
  }

  agregarModificador(modificadorId: any) {
    if (!modificadorId) return;
    
    const id = parseInt(modificadorId);
    const modificador = this.modificadores().find(m => m.id === id);
    if (!modificador) return;

    const yaExiste = this.modificadoresSeleccionados().some(m => m.modificador_id === id);
    if (yaExiste) {
      this.error.set('Este modificador ya está agregado');
      return;
    }

    const opcionesDelModificador: OpcionSeleccionada[] = (modificador.opciones || []).map(op => ({
      id: op.id || 0,
      nombre: op.nombre,
      precio_extra: op.precio_extra,
      predeterminado: false
    }));

    this.modificadoresSeleccionados.update(mods => [
      ...mods,
      {
        modificador_id: id,
        nombre: modificador.nombre,
        cantidad_requerida: null,
        cantidad_es_maxima: modificador.nombre.trim().toLowerCase() === 'guarniciones',
        opciones: opcionesDelModificador
      }
    ]);

    this.error.set(null);
  }

  eliminarModificador(modificadorId: number) {
    const idsEliminados = this.modificadoresSeleccionados().find(m => m.modificador_id === modificadorId)?.opciones.map(o => o.id) ?? [];
    this.modificadoresSeleccionados.update(mods =>
      mods.filter(m => m.modificador_id !== modificadorId)
    );
    this.combinaciones.update(items => items.map(item => ({ ...item, opcion_ids: item.opcion_ids.filter(id => !idsEliminados.includes(id)) })));
  }

  agregarCombinacion(): void {
    this.combinaciones.update(items => [...items, { nombre: `Opción ${items.length + 1}`, activo: true, predeterminada: items.length === 0, opcion_ids: [] }]);
  }

  trackByCombinationIndex(indice: number): number {
    return indice;
  }

  modificadoresDeCombinacion(): ModificadorSeleccionado[] {
    return this.modificadoresSeleccionados().filter(mod => mod.nombre.trim().toLowerCase() === 'guarniciones');
  }

  eliminarCombinacion(indice: number): void {
    this.combinaciones.update(items => items.filter((_, i) => i !== indice));
  }

  actualizarCombinacion(indice: number, campo: 'nombre' | 'activo' | 'predeterminada', valor: string | boolean): void {
    this.combinaciones.update(items => items.map((item, i) => i !== indice ? item : { ...item, [campo]: valor }));
    if (campo === 'predeterminada' && valor) {
      this.combinaciones.update(items => items.map((item, i) => ({ ...item, predeterminada: i === indice })));
    }
  }

  toggleOpcionCombinacion(indice: number, opcionId: number): void {
    this.combinaciones.update(items => items.map((item, i) => i !== indice ? item : {
      ...item,
      opcion_ids: item.opcion_ids.includes(opcionId) ? item.opcion_ids.filter(id => id !== opcionId) : [...item.opcion_ids, opcionId],
    }));
  }

  actualizarCantidadRequerida(modificadorId: number, valor: string) {
    const cantidad = valor === '' ? null : Math.max(1, Number(valor));
    this.modificadoresSeleccionados.update(mods => mods.map(mod => mod.modificador_id === modificadorId ? { ...mod, cantidad_requerida: cantidad } : mod));
  }

  actualizarCantidadEsMaxima(modificadorId: number, valor: boolean) {
    this.modificadoresSeleccionados.update(mods => mods.map(mod => mod.modificador_id === modificadorId ? { ...mod, cantidad_es_maxima: mod.nombre.trim().toLowerCase() === 'guarniciones' || valor } : mod));
  }

  toggleOpcion(modificadorId: number, opcionId: number) {
    this.modificadoresSeleccionados.update(mods =>
      mods.map(m => {
        if (m.modificador_id === modificadorId) {
          return {
            ...m,
            opciones: m.opciones.map(o => 
              o.id === opcionId ? { ...o, predeterminado: !o.predeterminado } : o
            )
          };
        }
        return m;
      })
    );
  }

  private guardarProductoLogic(onSuccess: () => void) {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const productId = this.productId();
    if (!productId) return;

    this.error.set(null);
    this.loading.set(true);

    const formData = new FormData();
    formData.append('combinaciones_configuradas', '1');
    const formValue = this.form.value;

    const categoriaIdFinal =
    this.subcategorias().length > 0
      ? formValue.categoria_id
      : formValue.categoria_principal;
    formData.append('categoria_id', categoriaIdFinal);
    formData.append('estacion_id', formValue.estacion_id);
    formData.append('nombre', formValue.nombre);
    formData.append('descripcion', formValue.descripcion || '');
    formData.append('sku', (formValue.sku || '').trim());
    formData.append('precio', formValue.precio);
    formData.append('activo', formValue.activo ? '1' : '0');
    formData.append('maneja_stock', formValue.maneja_stock ? '1' : '0');
    
    if (formValue.maneja_stock) {
      formData.append('stock', formValue.stock || 0);
      formData.append('stock_minimo', formValue.stock_minimo || 0);
      formData.append('maneja_stock_preparado', formValue.maneja_stock_preparado ? '1' : '0');
      if (formValue.maneja_stock_preparado) formData.append('stock_preparado', formValue.stock_preparado || 0);
    }

    if (formValue.imagen instanceof File) {
      formData.append('imagen', formValue.imagen);
    }
    if (this.combinaciones().some(item => !item.nombre.trim() || item.opcion_ids.length === 0)) {
      this.error.set('Cada combinación necesita un nombre y al menos una opción.');
      return;
    }
    if (this.eliminarImagen()) {
      formData.append('eliminar_imagen', '1');
    }

    // Agregar opciones seleccionadas
    const opciones: any[] = [];
    this.modificadoresSeleccionados().forEach(mod => {
      mod.opciones.forEach(opcion => {
        opciones.push({
          id: opcion.id,
          predeterminado: opcion.predeterminado
        });
      });
    });

    if (opciones.length > 0) {
      opciones.forEach((op, index) => {
        formData.append(`opciones[${index}][id]`, String(op.id));
        formData.append(`opciones[${index}][predeterminado]`, op.predeterminado ? '1' : '0');
      });
    }
    this.modificadoresSeleccionados().forEach((mod, index) => {
      formData.append(`modificadores[${index}][id]`, String(mod.modificador_id));
      if (mod.cantidad_requerida != null) formData.append(`modificadores[${index}][cantidad_requerida]`, String(mod.cantidad_requerida));
      formData.append(`modificadores[${index}][cantidad_es_maxima]`, mod.cantidad_es_maxima ? '1' : '0');
    });
    this.combinaciones().forEach((combinacion, index) => {
      if (combinacion.id) formData.append(`combinaciones[${index}][id]`, String(combinacion.id));
      formData.append(`combinaciones[${index}][nombre]`, combinacion.nombre.trim());
      formData.append(`combinaciones[${index}][activo]`, combinacion.activo ? '1' : '0');
      formData.append(`combinaciones[${index}][predeterminada]`, combinacion.predeterminada ? '1' : '0');
      formData.append(`combinaciones[${index}][orden]`, String(index));
      combinacion.opcion_ids.forEach((id, optionIndex) => formData.append(`combinaciones[${index}][opcion_ids][${optionIndex}]`, String(id)));
    });

    formData.append('_method', 'PUT');

    this.productoService.actualizarProducto(productId, formData).subscribe({
      next: () => {
        this.toastr.success('Producto actualizado correctamente');
        this.error.set(null);
        this.loading.set(false);
        onSuccess();
      }
    });
  }

  guardarProducto() {
    this.guardarProductoLogic(() => {
      this.router.navigate(['/app/productos']);
    });
  }

  quitarImagen(): void {
    this.eliminarImagen.set(true);
  }

  seleccionarImagen(): void {
    this.eliminarImagen.set(false);
  }

  cancelar() {
    this.router.navigate(['/app/productos']);
  }

  getControl(name: string): FormControl {
    return this.form.get(name) as FormControl;
  }
}
