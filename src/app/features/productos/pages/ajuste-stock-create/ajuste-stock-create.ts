import { Component, ElementRef, ViewChild, computed, signal } from '@angular/core';
import { FormBuilder, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { ErrorMessage, FormCard, InputForm } from '../../../../shared/components';
import { Producto } from '../../../../core/models/producto';
import { ProductoService, TipoAjusteStock } from '../../services/producto-service';
import { ModificadorService, ModificadorOpcion } from '../../../modificadores/services/modificador-service';
import { MatSelectModule } from '@angular/material/select';

@Component({
  selector: 'app-ajuste-stock-create',
  imports: [ReactiveFormsModule, InputForm, ErrorMessage, MatSelectModule],
  templateUrl: './ajuste-stock-create.html',
  styleUrl: './ajuste-stock-create.css',
})
export class AjusteStockCreate {
  @ViewChild('inventorySearch') inventorySearch?: ElementRef<HTMLInputElement>;
  readonly busqueda = signal('');
  private coincide(texto: string): boolean {
    const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
    const textoNormalizado = normalizar(texto);
    return normalizar(this.busqueda()).trim().split(/\s+/).every(palabra => textoNormalizado.includes(palabra));
  }
  readonly productosFiltrados = computed(() => this.productos().filter(p => this.coincide(`${p.nombre} ${p.sku ?? ''}`)));
  readonly opcionesFiltradas = computed(() => this.opciones().filter(o => this.coincide(`${o.grupo} ${o.nombre}`)));
  abrirBusqueda(abierto: boolean): void {
    if (abierto) { this.busqueda.set(''); setTimeout(() => this.inventorySearch?.nativeElement.focus()); }
  }
  buscar(event: Event): void { this.busqueda.set((event.target as HTMLInputElement).value); }
  teclaBusqueda(event: KeyboardEvent): void {
    if (['Escape', 'Tab'].includes(event.key)) return;
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); return; }
    event.stopPropagation();
    if (event.key === 'Enter') event.preventDefault();
  }
  seleccionFueraDelFiltro(): boolean {
    const value = this.control('destino').value;
    return !!value && !this.productosFiltrados().some(p => value === `producto:${p.id}`) && !this.opcionesFiltradas().some(o => value === `opcion:${o.id}`);
  }
  productos = signal<Producto[]>([]);
  opciones = signal<Array<ModificadorOpcion & { grupo: string }>>([]);
  loading = signal(false);
  loadingProducts = signal(true);
  error = signal<string | null>(null);
  form: FormGroup;
  readonly tipo = () => this.form.get('tipo')?.value as TipoAjusteStock;
  readonly preparado = signal(false);
  private preparadoEsperado = 0;

  constructor(private fb: FormBuilder, private service: ProductoService, private modificadorService: ModificadorService, private router: Router, private toastr: ToastrService) {
    this.form = this.fb.group({
      destino: [null as string | null, Validators.required],
      tipo: ['ENTRADA' as TipoAjusteStock, Validators.required],
      cantidad: [1, [Validators.required, Validators.min(1), Validators.pattern(/^\d+$/)]],
      motivo: ['', [Validators.maxLength(255)]],
      stock_preparado_final: [null],
    });
  }

  ngOnInit(): void {
    this.control('destino').valueChanges.subscribe(destino => {
      const [destinoTipo, id] = String(destino).split(':');
      const producto = destinoTipo === 'producto' ? this.productos().find(p => p.id === Number(id)) : undefined;
      const preparado = !!producto?.maneja_stock_preparado;
      this.preparado.set(preparado);
      this.preparadoEsperado = producto?.stock_preparado ?? 0;
      const cortados = this.control('stock_preparado_final');
      cortados.setValue(preparado ? this.preparadoEsperado : null);
      cortados.setValidators(preparado ? [Validators.required, Validators.min(0), Validators.pattern(/^\d+$/)] : []);
      cortados.updateValueAndValidity();
    });
    this.service.listarProductos().subscribe({
      next: productos => { this.productos.set(productos.filter(producto => producto.maneja_stock && producto.stock != null)); this.loadingProducts.set(false); },
      error: () => { this.error.set('No se pudieron cargar los productos con stock.'); this.loadingProducts.set(false); },
    });
    this.modificadorService.listarModificadores().subscribe(modificadores => this.opciones.set(
      modificadores.filter(mod => mod.activo).flatMap(mod => (mod.opciones ?? []).filter(op => op.activo !== false && op.maneja_stock && op.stock != null).map(op => ({ ...op, grupo: mod.nombre })))
    ));
    this.control('tipo').valueChanges.subscribe(tipo => {
      const quantity = this.control('cantidad');
      quantity.setValidators([Validators.required, Validators.min(tipo === 'CORRECCION' ? 0 : 1), Validators.pattern(/^\d+$/)]);
      quantity.updateValueAndValidity();
    });
  }

  control(name: string): FormControl { return this.form.get(name) as FormControl; }
  nombreSeleccionado(): string {
    const [tipo, id] = String(this.control('destino').value).split(':');
    if (tipo === 'producto') {
      const p = this.productos().find(p => p.id === Number(id));
      return p ? `${p.nombre} — Stock: ${p.stock}${p.maneja_stock_preparado ? ' · Cortados: ' + (p.stock_preparado ?? 0) : ''}` : '';
    }
    const o = this.opciones().find(o => o.id === Number(id));
    return o ? `${o.grupo} / ${o.nombre} — Stock: ${o.stock}` : '';
  }
  labelCantidad(): string { return this.tipo() === 'CORRECCION' ? 'Stock total final contado' : 'Cantidad de stock total'; }
  ayudaCantidad(): string {
    if (this.tipo() === 'CORRECCION') return 'Indica el stock final que realmente contaste.';
    return this.tipo() === 'SALIDA' ? 'Se descontará del stock disponible.' : 'Se sumará al stock disponible.';
  }

  guardar(): void {
    if (this.form.invalid || this.loading()) { this.form.markAllAsTouched(); return; }
    this.loading.set(true);
    this.error.set(null);
    const { destino, stock_preparado_final, ...resto } = this.form.getRawValue();
    const [tipoDestino, id] = String(destino).split(':');
    const payload = { ...resto, campo_stock: 'stock', ...(this.preparado() ? { stock_preparado_final, stock_preparado_esperado: this.preparadoEsperado } : {}), ...(tipoDestino === 'producto' ? { producto_id: Number(id) } : { modificador_opcion_id: Number(id) }) };
    this.service.crearAjusteStock(payload).subscribe({
      next: () => { this.toastr.success('Ajuste de stock registrado.'); this.router.navigate(['/app/ajustes-stock']); },
      error: err => { this.error.set(err?.error?.message || Object.values(err?.error?.errors ?? {}).flat().join(' ') || 'No se pudo registrar el ajuste.'); this.loading.set(false); },
    });
  }

  cancelar(): void { this.router.navigate(['/app/ajustes-stock']); }
}
