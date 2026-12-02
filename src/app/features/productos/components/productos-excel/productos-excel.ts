import { Component, ElementRef, EventEmitter, Output, ViewChild, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../../../environments/environment';
import { readProductWorkbook, writeProductWorkbook, ImportMode } from './product-workbook';

@Component({
  selector: 'app-productos-excel',
  imports: [FormsModule],
  templateUrl: './productos-excel.html',
  styleUrl: './productos-excel.css',
})
export class ProductosExcel {
  @ViewChild('excelFile') excelFile?: ElementRef<HTMLInputElement>;
  @Output() imported = new EventEmitter<void>();
  private http = inject(HttpClient);
  private base = `${environment.apiUrl}/productos-excel`;
  open = signal(false);
  busy = signal(false);
  message = signal('');
  errors = signal<any[]>([]);
  preview = signal<any | null>(null);
  mode: ImportMode = 'productos';
  file: File | null = null;
  images: File[] = [];

  reset() { this.preview.set(null); this.errors.set([]); this.message.set(''); }
  changeMode() { this.reset(); this.file = null; this.images = []; if (this.excelFile) this.excelFile.nativeElement.value = ''; }
  selectFile(event: Event) { this.file = (event.target as HTMLInputElement).files?.[0] ?? null; this.reset(); }
  selectImages(event: Event) { this.images = Array.from((event.target as HTMLInputElement).files ?? []); this.reset(); }

  async download(existing: boolean) {
    this.busy.set(true); this.message.set('');
    try {
      const data = await firstValueFrom(this.http.get<any>(`${this.base}/catalogo`));
      const bytes = await writeProductWorkbook(this.mode, existing ? data.productos : [], data.categorias, data.estaciones);
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a'); a.href = url; a.download = `${existing ? 'exportar' : 'plantilla'}-${this.mode}.xlsx`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e: any) { this.message.set(e?.error?.message || e?.message || 'No se pudo descargar el archivo.'); }
    finally { this.busy.set(false); }
  }

  async validate() {
    if (!this.file) return;
    this.busy.set(true); this.reset();
    try {
      if (this.images.length > 20 || this.images.some(f => f.size > 2 * 1024 * 1024) || this.images.reduce((total, f) => total + f.size, 0) > 4 * 1024 * 1024) {
        throw new Error('Adjunte hasta 20 imágenes, máximo 2 MB por imagen y 4 MB en total por lote.');
      }
      const rows = await readProductWorkbook(this.file, this.mode);
      const form = new FormData(); form.append('modo', this.mode); form.append('filas', JSON.stringify(rows));
      for (const image of this.images) form.append('imagenes[]', image, image.name);
      this.preview.set(await firstValueFrom(this.http.post<any>(`${this.base}/preview`, form)));
    } catch (e: any) {
      this.message.set(e?.error?.message || e?.message || 'No se pudo validar el archivo.');
      this.errors.set(e?.error?.errores || (e?.error?.errors ? [{ fila: 'Archivo', errores: e.error.errors }] : []));
    } finally { this.busy.set(false); }
  }

  errorText(errors: Record<string, string[]>): string { return Object.values(errors).flat().join(' '); }
  changes(row: any): { field: string; before: string; after: string }[] {
    const labels: Record<string, string> = { nombre: 'Nombre', descripcion: 'Descripción', categoria_id: 'ID de categoría', estacion_id: 'ID de estación', precio: 'Precio (Bs)', activo: 'Activo', maneja_stock: 'Control de stock', stock: 'Stock inicial', stock_minimo: 'Stock mínimo', sku: 'SKU' };
    const format = (value: any) => value == null ? '—' : typeof value === 'boolean' ? (value ? 'SI' : 'NO') : String(value);
    return Object.entries(row.cambios).filter(([key, value]) => format(row.anterior?.[key]) !== format(value)).map(([key, value]) => ({ field: labels[key] || key, before: format(row.anterior?.[key]), after: format(value) }));
  }

  async confirm() {
    const token = this.preview()?.token;
    if (!token || this.busy()) return;
    this.busy.set(true);
    try {
      const result = await firstValueFrom(this.http.post<any>(`${this.base}/confirmar`, { token }));
      this.preview.set(null); this.message.set(`${result.cantidad} productos procesados correctamente.`); this.imported.emit();
    } catch (e: any) { this.preview.set(null); this.message.set(e?.error?.message || 'No se guardó la importación. Vuelva a validar.'); }
    finally { this.busy.set(false); }
  }
}
