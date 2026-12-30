import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { ProveedorDialog } from './proveedor-dialog';
import { Proveedor, ProveedoresService } from './proveedores.service';

@Component({
  selector: 'app-proveedores',
  imports: [FormsModule],
  template: `
    <section class="proveedores">
      <header>
        <h1>Proveedores</h1>
        <button class="primary" type="button" (click)="editar()">+ Nuevo proveedor</button>
      </header>
      <label>Buscar proveedor
        <input type="search" [(ngModel)]="busqueda" placeholder="Nombre, contacto o teléfono">
      </label>
      @if (error()) {
        <p role="alert">No se pudieron cargar los proveedores.</p>
        <button type="button" (click)="cargar()">Reintentar</button>
      } @else if (cargando()) {
        <p role="status">Cargando proveedores…</p>
      } @else {
        <ul>
          @for (proveedor of filtrados(); track proveedor.id) {
            <li>
              <div>
                <strong>{{ proveedor.nombre }}</strong>
                @if (proveedor.contacto || proveedor.telefono || proveedor.correo) {
                  <small>{{ detalles(proveedor) }}</small>
                }
              </div>
              <button type="button" [attr.aria-label]="'Editar ' + proveedor.nombre" (click)="editar(proveedor)">Editar</button>
            </li>
          } @empty {
            <li>{{ busqueda() ? 'No hay coincidencias.' : 'Aún no hay proveedores registrados.' }}</li>
          }
        </ul>
      }
    </section>
  `,
  styles: `
    .proveedores { max-width:960px; margin:auto; padding:16px; color:var(--color-text); }
    header, li { display:flex; justify-content:space-between; align-items:center; gap:12px; }
    header { flex-wrap:wrap; margin-bottom:18px; }
    h1 { margin:0; }
    label { display:grid; gap:6px; max-width:440px; }
    input, button { padding:9px 12px; min-height:42px; border:1px solid var(--color-border); border-radius:9px; background:var(--color-bg); color:var(--color-text); font:inherit; }
    button { cursor:pointer; }
    .primary { background:var(--color-primary); color:var(--color-on-primary,#fff); }
    ul { list-style:none; margin:16px 0; padding:0; background:var(--color-surface); border:1px solid var(--color-border); border-radius:14px; }
    li { padding:12px; border-bottom:1px solid var(--color-border); }
    li:last-child { border-bottom:0; }
    li div { min-width:0; overflow-wrap:anywhere; }
    small { display:block; margin-top:4px; color:var(--color-text-secondary); }
  `,
})
export class Proveedores implements OnInit {
  private readonly servicio = inject(ProveedoresService);
  private readonly dialog = inject(MatDialog);
  private readonly proveedores = signal<Proveedor[]>([]);
  readonly busqueda = signal('');
  readonly cargando = signal(true);
  readonly error = signal(false);
  readonly filtrados = computed(() => {
    const texto = this.busqueda().trim().toLocaleLowerCase('es');
    return this.proveedores().filter(proveedor =>
      [proveedor.nombre, proveedor.contacto, proveedor.telefono, proveedor.correo]
        .some(valor => valor?.toLocaleLowerCase('es').includes(texto)));
  });

  ngOnInit(): void { this.cargar(); }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(false);
    this.servicio.listar().subscribe({
      next: datos => { this.proveedores.set(datos); this.cargando.set(false); },
      error: () => { this.error.set(true); this.cargando.set(false); },
    });
  }

  detalles(proveedor: Proveedor): string {
    return [proveedor.contacto, proveedor.telefono, proveedor.correo].filter(Boolean).join(' · ');
  }

  editar(proveedor: Proveedor | null = null): void {
    this.dialog.open<ProveedorDialog, { proveedor: Proveedor | null }, Proveedor>(ProveedorDialog, {
      data: { proveedor }, width: '440px', maxWidth: 'calc(100vw - 24px)', disableClose: true,
    }).afterClosed().subscribe(resultado => {
      if (resultado) { this.busqueda.set(''); this.cargar(); }
    });
  }
}
