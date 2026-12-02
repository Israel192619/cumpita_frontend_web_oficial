import { Component, signal } from '@angular/core';
import { FormBuilder, FormControl, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { ClienteService } from '../../services/cliente-service';
import { ActivatedRoute, Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { Cliente, ClienteProductoDescuento } from '../../../../core/models/cliente';
import { Producto } from '../../../../core/models/producto';
import { ProductoService } from '../../../productos/services/producto-service';
import { FormCard, InputForm, ErrorMessage } from '../../../../shared/components';
import { LocationMap, MapLocation } from '../../../../shared/components/location-map/location-map';

@Component({
  selector: 'app-cliente-edit',
  imports: [
    FormCard, InputForm, ErrorMessage, ReactiveFormsModule, LocationMap
  ],
  templateUrl: './cliente-edit.html',
  styleUrl: './cliente-edit.css',
})
export class ClienteEdit {
  form: FormGroup;
  error = signal<string | null>(null);
  cliente = signal<Cliente | null>(null);
  loading = signal(false);
  productos = signal<Producto[]>([]);
  descuentos = signal<ClienteProductoDescuento[]>([]);

  constructor(private fb: FormBuilder, private clienteService: ClienteService, private productoService: ProductoService, private router: Router, private route: ActivatedRoute, private toastr: ToastrService) {
    this.form = this.fb.group({
      nombre: ['', Validators.required],
      telefono: ['', []],
      direccion: [''],
      referencia_ubicacion: [''],
      latitud: [null],
      longitud: [null],
      foto_local: [null],
    });
  }

  ngOnInit(): void {
    this.error.set(null);
    this.productoService.listarProductos().subscribe({
      next: productos => this.productos.set(productos.filter(producto => producto.activo)),
      error: () => this.error.set('No se pudo cargar el catálogo de productos'),
    });
    const id = parseInt(this.route.snapshot.paramMap.get('id')!);
    
    if (id) {
      this.clienteService.getClientePorId(id).subscribe({
        next: (cliente) => {
          this.cliente.set(cliente);
          this.descuentos.set((cliente.descuentos ?? []).map(descuento => ({
            ...descuento,
            producto_id: Number(descuento.producto_id),
            valor: Number(descuento.valor),
          })));
          this.form.patchValue({
            nombre: cliente.nombre,
            telefono: cliente.telefono || '',
            direccion: cliente.direccion || '',
            referencia_ubicacion: cliente.referencia_ubicacion || '',
            latitud: cliente.latitud ?? null,
            longitud: cliente.longitud ?? null,
          });
        },
        error: () => {
          this.error.set('Error al cargar el cliente');
        }
      });
    }
  }

  actualizarUbicacion(ubicacion: MapLocation): void { this.form.patchValue(ubicacion); }

  getControl(names: string): FormControl {
    return this.form.get(names) as FormControl;
  }

  agregarDescuento(): void {
    const usados = new Set(this.descuentos().map(descuento => Number(descuento.producto_id)));
    const producto = this.productos().find(item => !usados.has(item.id));
    if (!producto) {
      this.toastr.info('Todos los productos activos ya tienen una regla de descuento.');
      return;
    }
    this.descuentos.update(items => [...items, { producto_id: producto.id, tipo: 'porcentaje', valor: 10 }]);
  }

  actualizarDescuento(index: number, campo: 'producto_id' | 'tipo' | 'valor', valor: string): void {
    this.descuentos.update(items => items.map((item, position) => position === index ? {
      ...item,
      [campo]: campo === 'tipo' ? valor : Number(valor),
    } as ClienteProductoDescuento : item));
  }

  quitarDescuento(index: number): void {
    this.descuentos.update(items => items.filter((_, position) => position !== index));
  }

  precioProducto(productoId: number): number {
    return Number(this.productos().find(producto => producto.id === Number(productoId))?.precio ?? 0);
  }

  editarCliente() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const idParam = this.route.snapshot.paramMap.get('id');
    if (!idParam) return;
    const id = Number(idParam);
    if (isNaN(id)) return;

    this.error.set(null);
    this.loading.set(true);

    const descuentos = this.descuentos();
    if (descuentos.some(item => !item.producto_id
      || item.valor <= 0
      || (item.tipo === 'porcentaje' && item.valor > 100)
      || (item.tipo === 'monto' && item.valor > this.precioProducto(item.producto_id)))) {
      this.loading.set(false);
      this.error.set('Revisa los productos y valores de descuento.');
      return;
    }
    this.clienteService.editarCliente(id, { ...this.form.value, descuentos }).subscribe({
      next: () => {
        this.toastr.success('Cliente editado correctamente');
        this.router.navigate(['/app/clientes']);
      },
      error: () => {
        this.loading.set(false);
        this.error.set('Error al editar el cliente');
      }
    });
  }

  cancelar() {
    this.router.navigate(['/app/clientes']);
  }
}

