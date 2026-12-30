import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from '../../../../environments/environment';

export interface ResumenRentabilidad {
  unidades_vendidas: number;
  unidades_sin_costo: number;
  ganancia: number | null;
}

@Injectable({ providedIn: 'root' })
export class ReporteService {
  private readonly base = `${environment.apiUrl}/reportes`;
  constructor(private http: HttpClient) {}
  obtener<T = any>(tipo: 'ventas' | 'productos' | 'rentabilidad' | 'caja', filtros: Record<string, string | number | null>) {
    let params = new HttpParams();
    Object.entries(filtros).forEach(([key, value]) => { if (value !== null && value !== '') params = params.set(key, String(value)); });
    return this.http.get<T>(`${this.base}/${tipo}`, { params });
  }
}
