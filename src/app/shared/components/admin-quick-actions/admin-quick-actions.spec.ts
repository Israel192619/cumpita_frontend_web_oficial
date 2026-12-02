import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../../core/services/auth-service';
import { AdminQuickActions } from './admin-quick-actions';

describe('Acciones rápidas del administrador', () => {
  function setup(role = 'Administrador') {
    const user = signal<any>({ role: { nombre: role } });
    TestBed.configureTestingModule({ imports: [AdminQuickActions], providers: [provideRouter([]), { provide: AuthService, useValue: { usuarioActual: user, usuarioGuardado: () => user() } }] });
    const fixture = TestBed.createComponent(AdminQuickActions);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, user };
  }

  it('abre los accesos existentes de registro e historial sin modificar stock', () => {
    const { fixture } = setup();
    const trigger: HTMLButtonElement = fixture.nativeElement.querySelector('.quick-trigger');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    trigger.click(); fixture.detectChanges();
    const links = [...fixture.nativeElement.querySelectorAll('nav a')] as HTMLAnchorElement[];
    expect(links.map(link => link.getAttribute('href'))).toEqual(['/app/ajustes-stock/create', '/app/ajustes-stock']);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('oculta las acciones a usuarios sin permisos de administrador', () => {
    const { fixture, user } = setup('Mesero');
    expect(fixture.nativeElement.querySelector('.quick-trigger')).toBeNull();
    user.set({ role: { nombre: 'Administrador' } }); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.quick-trigger')).not.toBeNull();
  });

  it('cierra con Escape o al tocar el fondo', () => {
    const { fixture, component } = setup();
    component.open.set(true); fixture.detectChanges();
    fixture.nativeElement.querySelector('.quick-backdrop').click(); fixture.detectChanges();
    expect(component.open()).toBe(false);
    component.open.set(true); fixture.detectChanges();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(component.open()).toBe(false);
  });

  it('arrastrar mueve el botón sin abrir el panel', () => {
    const { fixture, component } = setup();
    const button = fixture.nativeElement.querySelector('.quick-trigger');
    const event = (y: number) => ({ pointerId: 1, pointerType: 'mouse', button: 0, clientY: y, currentTarget: button, preventDefault() {} }) as PointerEvent;
    const initial = component.position();
    component.startDrag(event(initial)); component.moveDrag(event(initial + 40)); component.endDrag(event(initial + 40));
    component.toggle({ currentTarget: button, detail: 1 } as unknown as MouseEvent);
    expect(component.position()).toBeGreaterThan(initial);
    expect(component.open()).toBe(false);
    component.toggle({ currentTarget: button, detail: 0 } as unknown as MouseEvent);
    expect(component.open()).toBe(true);
  });
});
