import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AppUpdateService } from '../../../core/services/app-update.service';
import { AppUpdateNotice } from './app-update-notice';

describe('AppUpdateNotice', () => {
  it('permite posponer y exige confirmar antes de recargar', () => {
    const update = { available: signal(true), revision: signal('v2'), recovery: signal(false), reload: vi.fn() };
    TestBed.configureTestingModule({ imports: [AppUpdateNotice], providers: [{ provide: AppUpdateService, useValue: update }] });
    const fixture = TestBed.createComponent(AppUpdateNotice); fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const click = (label: string) => { const button = [...root.querySelectorAll('button')].find(e => e.textContent?.trim().startsWith(label))!; button.click(); fixture.detectChanges(); };
    click('Más tarde'); expect(root.querySelector('.update-pill')).toBeTruthy();
    expect(update.reload).not.toHaveBeenCalled();
    click('Actualización lista'); click('Actualizar');
    expect(root.textContent).toContain('Guarda cualquier pedido');
    expect(update.reload).not.toHaveBeenCalled();
    click('Volver'); expect(root.textContent).toContain('Nueva versión disponible');
    click('Actualizar'); click('Actualizar ahora'); expect(update.reload).toHaveBeenCalledOnce();
    fixture.destroy();
  });
  it('permanece oculto hasta que la versión está lista', () => {
    const update = { available: signal(false), revision: signal(''), recovery: signal(false), reload: vi.fn() };
    TestBed.configureTestingModule({ imports: [AppUpdateNotice], providers: [{ provide: AppUpdateService, useValue: update }] });
    const fixture = TestBed.createComponent(AppUpdateNotice); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('section')).toBeNull();
    update.available.set(true); update.revision.set('v2'); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('section')).toBeTruthy();
    fixture.componentInstance.later(); fixture.detectChanges();
    update.revision.set('v3'); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('section')).toBeTruthy();
    fixture.destroy();
  });
});
