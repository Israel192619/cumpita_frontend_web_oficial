export interface Cliente {
  id: number;
  nombre: string;
  telefono?: string;
  direccion?: string | null;
  referencia_ubicacion?: string | null;
  latitud?: number | null;
  longitud?: number | null;
  foto_local?: string | null;
  foto_local_url?: string | null;
  descuentos?: ClienteProductoDescuento[];
  created_at?: string;
  updated_at?: string;
}

export interface ClienteProductoDescuento {
  id?: number;
  producto_id: number;
  tipo: 'porcentaje' | 'monto';
  valor: number;
  activo?: boolean;
}

export type CreateCliente = {
  nombre: string;
  telefono?: string;
  direccion?: string | null;
  referencia_ubicacion?: string | null;
  latitud?: number | null;
  longitud?: number | null;
  foto_local?: File | null;
  descuentos?: ClienteProductoDescuento[];
};

export type UpdateCliente = Partial<CreateCliente>;
