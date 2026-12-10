import { Directive } from '@angular/core';

/** Deja el gesto de un campo o botón en el control, antes de que llegue a CdkDrag. */
@Directive({
  selector: '[deliveryDragControl]',
  host: {
    '(mousedown)': '$event.stopPropagation()',
    '(touchstart)': '$event.stopPropagation()',
  },
})
export class DeliveryDragControl {}
