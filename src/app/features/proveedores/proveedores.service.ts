import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { environment } from '../../../environments/environment';

export interface DatosProveedor {
  nombre: string;
  contacto: string | null;
  telefono: string | null;
  correo: string | null;
}

export interface Proveedor extends DatosProveedor { id: number; }

@Injectable({ providedIn: 'root' })
export class ProveedoresService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}/proveedores`;

  listar() {
    return this.http.get<Proveedor[]>(this.url);
  }

  productosHabituales(id: number) {
    return this.http.get<number[]>(`${this.url}/${id}/productos`);
  }

  guardar(datos: DatosProveedor, id?: number) {
    return id === undefined
      ? this.http.post<Proveedor>(this.url, datos)
      : this.http.put<Proveedor>(`${this.url}/${id}`, datos);
  }
}
