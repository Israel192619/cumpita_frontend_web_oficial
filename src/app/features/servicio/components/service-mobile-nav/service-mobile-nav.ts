import { Component, ElementRef, HostListener, inject, input, model, output } from '@angular/core';
import { Icon } from '../../../../shared/components/icon/icon';

export type VistaServicioMovil = 'mis-fichas' | 'ayuda' | 'delivery' | 'entregadas' | 'todas' | 'perfil';
export type PestanaServicioMovil = VistaServicioMovil | 'pos';

export function vistaServicioMovil(valor: string | null): VistaServicioMovil {
  switch (valor) {
    case 'ayuda': case 'delivery': case 'entregadas': case 'todas': case 'perfil':
      return valor;
    default:
      return 'mis-fichas';
  }
}

@Component({
  selector: 'app-service-mobile-nav',
  imports: [Icon],
  templateUrl: './service-mobile-nav.html',
  styleUrl: './service-mobile-nav.css',
})
export class ServiceMobileNav {
  readonly activa = input.required<PestanaServicioMovil>();
  readonly bloqueada = input(false);
  readonly sesionActiva = input(true);
  readonly deliveryHabilitado = input(false);
  readonly menuAbierto = model(false);
  readonly destino = output<PestanaServicioMovil>();
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);

  seleccionar(destino: PestanaServicioMovil): void {
    if (this.bloqueada()) return;
    this.cerrarMenu(true);
    this.destino.emit(destino);
  }

  @HostListener('document:click', ['$event'])
  cerrarAlPulsarFuera(evento: MouseEvent): void {
    if (!this.elemento.nativeElement.querySelector('[data-menu-servicio]')?.contains(evento.target as Node)) {
      this.cerrarMenu(false);
    }
  }

  @HostListener('document:keydown.escape')
  cerrarConEscape(): void {
    this.cerrarMenu(!this.bloqueada());
  }

  protected cerrarAlPulsarPanel(evento: MouseEvent): void {
    const origen = evento.target;
    if (origen === evento.currentTarget || (origen instanceof Element && origen.closest('button[accion-servicio]'))) {
      this.cerrarMenu(true);
    }
  }

  protected cerrarMenu(enfocar: boolean): void {
    if (!this.menuAbierto()) return;
    this.menuAbierto.set(false);
    if (enfocar) this.elemento.nativeElement.querySelector<HTMLButtonElement>('[data-menu-servicio] > button')?.focus({ preventScroll: true });
  }
}
