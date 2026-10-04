import { HttpClient } from '@angular/common/http';
import { Order, PosService } from './pos-service';

describe('PosService', () => {
  it('conserva el comentario general al preparar el pedido', () => {
    const service = new PosService({} as HttpClient);
    const order: Order = {
      id: 1,
      cliente_nombre: 'Ana',
      observaciones: '  Entregar todo junto  ',
      items: [{
        id: 1,
        producto: { id: 10, nombre: 'Pescado', precio: 45 } as any,
        cantidad: 1,
        precio_unitario: 45,
        subtotal: 45,
      }],
      subtotal: 45,
      total: 45,
    };

    expect(service.mapOrderToPayload(order).observaciones).toBe('Entregar todo junto');
  });

  it('no reutiliza el texto automático antiguo del cliente como comentario', () => {
    const service = new PosService({} as HttpClient);
    const order: Order = {
      id: 1,
      cliente_nombre: 'Prueba',
      observaciones: 'Cliente: Prueba',
      items: [{
        id: 1,
        producto: { id: 10, nombre: 'Pescado', precio: 45 } as any,
        cantidad: 1,
        precio_unitario: 45,
        subtotal: 45,
      }],
      subtotal: 45,
      total: 45,
    };

    expect(service.mapOrderToPayload(order).observaciones).toBeUndefined();
  });

  it('conserva los destinos separados únicamente en un pedido de mesa', () => {
    const service = new PosService({} as HttpClient);
    const base = {
      id: 1,
      cliente_nombre: 'Ana',
      subtotal: 120,
      total: 120,
      items: [
        { id: 1, producto: { id: 10, nombre: 'Pescado', precio: 60 } as any, cantidad: 1, precio_unitario: 60, subtotal: 60, destino_entrega: 'mesa' as const },
        { id: 2, producto: { id: 10, nombre: 'Pescado', precio: 60 } as any, cantidad: 1, precio_unitario: 60, subtotal: 60, destino_entrega: 'llevar' as const },
      ],
    };

    const payload = service.mapOrderToPayload({ ...base, tipo_orden: 'dine-in' });

    expect(payload.tipo_orden).toBe('dine-in');
    expect(payload.items.map(item => item.destino_entrega)).toEqual(['mesa', 'llevar']);
  });

  it('fuerza todos los productos a llevar en pedidos Llevar y Delivery', () => {
    const service = new PosService({} as HttpClient);
    const base: Order = {
      id: 1,
      cliente_nombre: 'Ana',
      subtotal: 60,
      total: 60,
      items: [{
        id: 1, producto: { id: 10, nombre: 'Pescado', precio: 60 } as any,
        cantidad: 1, precio_unitario: 60, subtotal: 60, destino_entrega: 'mesa',
      }],
    };

    expect(service.mapOrderToPayload({ ...base, tipo_orden: 'to-go' }).items[0].destino_entrega).toBe('llevar');
    expect(service.mapOrderToPayload({ ...base, tipo_orden: 'delivery' }).items[0].destino_entrega).toBe('llevar');
  });
});
