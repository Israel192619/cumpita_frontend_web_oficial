import type { Order } from './pos-service';

export interface OrderCreatorLabel {
  text: string;
  other: boolean;
}

export function orderCreatorLabel(
  order: Pick<Order, 'creado_por_id' | 'creado_por_nombre'>,
  cashierId: number | null
): OrderCreatorLabel | null {
  if (cashierId == null) return null;

  const creatorId = order.creado_por_id;
  if (creatorId === cashierId) return { text: 'Creado por mí', other: false };

  const name = order.creado_por_nombre?.trim();
  if (creatorId == null || !name) return { text: 'Creador no disponible', other: false };

  return { text: `Creado por ${name}`, other: true };
}
