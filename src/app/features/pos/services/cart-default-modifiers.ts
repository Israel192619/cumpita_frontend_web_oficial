import type { ModificadorEstructurado, Producto } from '@app/core/models/producto';
import type { CartItemModificador } from './pos-service';

export function esGrupoGuarniciones(grupo: ModificadorEstructurado): boolean {
  return grupo.nombre.trim().toLowerCase() === 'guarniciones';
}

export function getDefaultCartModifiers(producto: Producto): CartItemModificador[] {
  const combinacion = (producto.combinaciones ?? []).find(item => item.activo && item.predeterminada);
  const idsCombinacion = combinacion ? new Set((combinacion.opciones ?? []).map(opcion => opcion.id)) : null;

  return (producto.modificadores ?? []).flatMap(grupo => {
    const opciones = idsCombinacion && esGrupoGuarniciones(grupo) ? idsCombinacion : null;
    return (grupo.opciones ?? [])
      .filter(opcion => opcion.activo !== false && (opciones ? opciones.has(opcion.id) : opcion.predeterminado))
      .map(opcion => ({
        modificador_id: grupo.id,
        opcion_id: opcion.id,
        opcion_nombre: opcion.nombre,
        precio_extra: parseFloat(opcion.precio_extra.toString()),
      }));
  });
}
