import { Categoria } from './categoria';
import { EstacionTrabajo } from './estacion-trabajo';

export interface ModificadorOpcion {
  id: number;
  nombre: string;
  precio_extra: number;
  activo: boolean;
  predeterminado: boolean;
  maneja_stock?: boolean;
  stock?: number | null;
  stock_minimo?: number | null;
  stock_disponible?: number | null;
  imagen_url?: string | null;
  mostrar_imagen?: boolean;
}

export interface ModificadorEstructurado {
  id: number;
  nombre: string;
  color_fondo?: string | null;
  tipo: 'unico' | 'multiple';
  requerido: boolean;
  cantidad_requerida?: number | null;
  cantidad_es_maxima?: boolean;
  activo: boolean;
  opciones?: ModificadorOpcion[];
}

export interface ProductoCombinacion {
  id: number;
  nombre: string;
  activo: boolean;
  predeterminada: boolean;
  orden: number;
  opciones: Array<{ id: number; nombre: string }>;
}

export interface Producto {
  id: number;
  categoria_id: number;
  estacion_id?: number | null;
  categoria?: Categoria;
  estacion?: EstacionTrabajo | null;
  nombre: string;
  descripcion?: string;
  precio: number;
  sku?: string | null;
  activo: boolean;
  maneja_stock: boolean;
  stock?: number;
  stock_disponible?: number | null;
  stock_minimo?: number;
  maneja_stock_preparado?: boolean;
  stock_preparado?: number | null;
  stock_pendiente_preparar?: number;
  imagen?: string;
  imagen_url?: string;
  modificadores?: ModificadorEstructurado[];
  combinaciones?: ProductoCombinacion[];
  //opciones?: ProductoOpcion[];
  created_at?: string;
  updated_at?: string;
}

export interface ProductoOpcion {
  id: number;
  modificador_opcion_id: number;
  predeterminado: boolean;
  opcion?: ModificadorOpcion;
}

export interface CreateProducto {
  categoria_id: number;
  estacion_id: number;
  nombre: string;
  descripcion?: string;
  precio: number;
  sku?: string | null;
  activo: boolean;
  maneja_stock: boolean;
  stock?: number;
  stock_minimo?: number;
  maneja_stock_preparado?: boolean;
  stock_preparado?: number | null;
  imagen?: File;
  // opciones?: Array<{
  //   id: number;
  //   predeterminado: boolean;
  // }>;
  opciones?: Array<{
    modificador_opcion_id: number;
    predeterminado: boolean;
  }>;
}

// export interface UpdateProducto extends CreateProducto {}
export interface UpdateProducto extends Partial<CreateProducto> {
  id: number; // Forzamos el ID para actualizaciones
}
