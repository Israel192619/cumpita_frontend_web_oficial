import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { Proveedor, ProveedoresService } from './proveedores.service';

@Component({
  selector: 'app-proveedor-dialog',
  imports: [FormsModule, MatDialogModule],
  template: `
    <h2 mat-dialog-title>{{ proveedor ? 'Editar proveedor' : 'Nuevo proveedor' }}</h2>
    <form #form="ngForm" (ngSubmit)="guardar()">
      <mat-dialog-content>
        <fieldset [disabled]="guardando()">
          <label>Proveedor <input name="nombre" [(ngModel)]="nombre" required maxlength="120"></label>
          <label>Persona de contacto <input name="contacto" [(ngModel)]="contacto" maxlength="120"></label>
          <label>Teléfono <input name="telefono" type="tel" [(ngModel)]="telefono" maxlength="40"></label>
          <label>Correo <input name="correo" type="email" email [(ngModel)]="correo" maxlength="160"></label>
        </fieldset>
        @if (error()) { <p role="alert">{{ error() }}</p> }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button type="button" mat-dialog-close [disabled]="guardando()">Cancelar</button>
        <button class="primary" type="submit" [disabled]="guardando() || form.invalid || !nombre.trim()">
          {{ guardando() ? 'Guardando…' : 'Guardar proveedor' }}
        </button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    fieldset { display:grid; gap:14px; padding:0; margin:0; border:0; min-width:0; }
    label { display:grid; gap:5px; font-size:.9rem; color:var(--color-text); }
    input, button { padding:9px 12px; min-height:42px; border:1px solid var(--color-border); border-radius:9px; background:var(--color-bg); color:var(--color-text); font:inherit; }
    button { cursor:pointer; }
    button:disabled { opacity:.6; cursor:default; }
    .primary { background:var(--color-primary); color:var(--color-on-primary,#fff); }
    p { color:var(--color-danger); margin-bottom:0; }
    mat-dialog-actions { gap:8px; flex-wrap:wrap; }
  `,
})
export class ProveedorDialog {
  private readonly datos = inject<{ proveedor?: Proveedor | null; nombreInicial?: string } | null>(MAT_DIALOG_DATA);
  readonly proveedor = this.datos?.proveedor ?? null;
  private readonly ref = inject<MatDialogRef<ProveedorDialog, Proveedor>>(MatDialogRef);
  private readonly servicio = inject(ProveedoresService);

  nombre = this.proveedor?.nombre ?? this.datos?.nombreInicial ?? '';
  contacto = this.proveedor?.contacto ?? '';
  telefono = this.proveedor?.telefono ?? '';
  correo = this.proveedor?.correo ?? '';
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);

  guardar(): void {
    if (!this.nombre.trim() || this.guardando()) return;
    this.guardando.set(true);
    this.error.set(null);
    this.servicio.guardar({
      nombre: this.nombre.trim(), contacto: this.contacto.trim() || null,
      telefono: this.telefono.trim() || null, correo: this.correo.trim() || null,
    }, this.proveedor?.id).subscribe({
      next: proveedor => this.ref.close(proveedor),
      error: error => {
        this.guardando.set(false);
        this.error.set(Object.values<string[]>(error?.error?.errors ?? {})[0]?.[0] ?? 'No se pudo guardar el proveedor.');
      },
    });
  }
}
