import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SwPush } from '@angular/service-worker';
import { EMPTY } from 'rxjs';
import { AuthService } from '../../core/services/auth-service';
import { Diagnostico } from './diagnostico';

describe('Diagnóstico de presas de pollo', () => {
  it('muestra las presas sin pagar y el stock cero en el reporte de la fecha elegida', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: AuthService, useValue: { me: () => EMPTY } },
        { provide: SwPush, useValue: { isEnabled: false } },
      ],
    });
    const fixture = TestBed.createComponent(Diagnostico);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(req => req.params.get('seccion') === 'incidencias').flush({ registros: [], limitado: false });

    const boton = [...fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>]
      .find(elemento => elemento.textContent.trim() === 'Presas de pollo')!;
    boton.click();
    const inicial = http.expectOne(req => req.params.get('seccion') === 'presas');
    expect(inicial.request.params.get('fecha')).toBe(fixture.componentInstance.hoy);

    fixture.componentInstance.seleccionarFecha('2026-12-09');
    const consultada = http.expectOne(req => req.params.get('fecha') === '2026-12-09');
    const conteo = { vendidas: 6, sin_pago: 4, pago_parcial: 1, programadas: 2 };
    consultada.flush({ reporte: { totales: conteo, presas: [{ presa: 'Pierna', stock_actual: 0, ...conteo }] } });
    inicial.flush({ reporte: { totales: {}, presas: [] } });
    await fixture.whenStable();
    fixture.detectChanges();

    const reporte: HTMLElement = fixture.nativeElement.querySelector('.reporte-presas');
    expect(reporte.textContent).toContain('6 en total');
    expect(reporte.textContent).toContain('4 sin pagar');
    expect(reporte.textContent).toContain('1 con pago parcial');
    expect(reporte.querySelector('h3')?.textContent).toBe('Pierna');
    expect([...reporte.querySelectorAll('dd')].map(fila => fila.textContent)).toEqual(['6', '0', '4', '1', '2']);
    http.verify();
  });
});
