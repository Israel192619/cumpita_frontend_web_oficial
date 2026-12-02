import { ServicioHome } from './servicio-home';
import { TestBed } from '@angular/core/testing';
import { ServiceProductImage } from '../../components/service-product-image/service-product-image';

describe('Imágenes e identidad de productos en Servicio', () => {
 it('intenta la miniatura y usa la foto original si la miniatura no está disponible', () => {
  const fixture = TestBed.createComponent(ServiceProductImage);
  fixture.componentRef.setInput('url', '/storage/productos/pescado.jpg');
  const component = fixture.componentInstance;
  expect(component.source()).toContain('/api/servicio/miniaturas/pescado.jpg');
  component.registrarError(component.source()!);
  expect(component.source()).toContain('/storage/productos/pescado.jpg');
  component.registrarError(component.source()!);
  expect(component.source()).toBeNull();
 });

 it('separa productos distintos con el mismo nombre y conserva la suma de unidades del mismo producto', () => {
  const component = Object.create(ServicioHome.prototype) as ServicioHome;
  const base = { producto: 'Pescado', categoria: 'Platillos', cantidad: 1, precio_unitario: 50, opciones: [], listo: false };
  const groups = component.agruparDetallesOrden([
   { ...base, id: 1, producto_id: 10, imagen_url: '/storage/uno.jpg' },
   { ...base, id: 2, producto_id: 20, imagen_url: '/storage/dos.jpg' },
   { ...base, id: 3, producto_id: 10, cantidad: 2, imagen_url: '/storage/uno.jpg' },
  ]);
  expect(groups).toHaveLength(2);
  expect(groups.map(group => [group.imagenUrl, group.cantidad])).toEqual([
   ['/storage/uno.jpg', 3], ['/storage/dos.jpg', 1],
  ]);
 });
});
