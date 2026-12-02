import { TestBed } from '@angular/core/testing';
import { SwUpdate } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { AppUpdateService, UPDATE_WINDOW } from './app-update.service';

describe('AppUpdateService', () => {
  let versions: Subject<any>, recovery: Subject<any>, updates: any, browser: any, service: AppUpdateService;
  const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    versions = new Subject(); recovery = new Subject();
    updates = { isEnabled: true, versionUpdates: versions, unrecoverable: recovery, checkForUpdate: vi.fn().mockResolvedValue(false) };
    browser = Object.assign(new EventTarget(), { navigator: { onLine: true, serviceWorker: { ready: Promise.resolve({}) } }, location: { reload: vi.fn() } });
    TestBed.configureTestingModule({ providers: [{ provide: SwUpdate, useValue: updates }, { provide: UPDATE_WINDOW, useValue: browser }] });
  });
  afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); vi.restoreAllMocks(); });
  const ready = () => versions.next({ type: 'VERSION_READY', latestVersion: { hash: 'new' } });

  it('espera al registro del worker y revisa al abrir sin recargar', async () => {
    let resolve!: (v: any) => void;
    browser.navigator.serviceWorker.ready = new Promise(r => resolve = r);
    service = TestBed.inject(AppUpdateService);
    expect(updates.checkForUpdate).not.toHaveBeenCalled();
    resolve({}); await flush();
    expect(updates.checkForUpdate).toHaveBeenCalledOnce();
    expect(browser.location.reload).not.toHaveBeenCalled();
  });
  it('solo ofrece una versión descargada y solo recarga por acción explícita', async () => {
    service = TestBed.inject(AppUpdateService); await flush();
    versions.next({ type: 'VERSION_DETECTED' });
    service.reload(); expect(service.available()).toBe(false);
    expect(browser.location.reload).not.toHaveBeenCalled();
    ready(); expect(service.available()).toBe(true);
    await vi.advanceTimersByTimeAsync(120000);
    expect(browser.location.reload).not.toHaveBeenCalled();
    service.reload(); expect(browser.location.reload).toHaveBeenCalledOnce();
  });
  it('limita consultas al volver a la app y vuelve a revisar cada minuto', async () => {
    service = TestBed.inject(AppUpdateService); await flush();
    browser.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); await flush();
    expect(updates.checkForUpdate).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(31000);
    browser.dispatchEvent(new Event('focus')); await flush();
    expect(updates.checkForUpdate).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(90000);
    expect(updates.checkForUpdate.mock.calls.length).toBeGreaterThanOrEqual(3);
  });
  it('omite consultas ocultas o sin conexión y reintenta cuando vuelve internet', async () => {
    service = TestBed.inject(AppUpdateService); await flush();
    browser.navigator.onLine = false; await vi.advanceTimersByTimeAsync(60000);
    expect(updates.checkForUpdate).toHaveBeenCalledTimes(1);
    browser.navigator.onLine = true; updates.checkForUpdate.mockRejectedValueOnce(new Error('network'));
    browser.dispatchEvent(new Event('online')); await flush();
    expect(updates.checkForUpdate).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60000);
    expect(updates.checkForUpdate).toHaveBeenCalledTimes(3);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await vi.advanceTimersByTimeAsync(60000);
    expect(updates.checkForUpdate).toHaveBeenCalledTimes(3);
  });
  it('no acumula comprobaciones mientras la descarga está en curso y limpia al destruir', async () => {
    updates.checkForUpdate.mockReturnValue(new Promise(() => {}));
    service = TestBed.inject(AppUpdateService); await flush();
    await vi.advanceTimersByTimeAsync(180000);
    expect(updates.checkForUpdate).toHaveBeenCalledOnce();
    TestBed.resetTestingModule(); ready();
    expect(service.available()).toBe(false);
  });
  it('ofrece recuperación sin recargar a la fuerza', () => {
    service = TestBed.inject(AppUpdateService); recovery.next({ reason: 'missing file' });
    expect(service.recovery()).toBe(true); expect(service.available()).toBe(true);
    expect(browser.location.reload).not.toHaveBeenCalled();
  });
  it('en desarrollo no comprueba versiones ni instala temporizadores', async () => {
    updates.isEnabled = false; service = TestBed.inject(AppUpdateService); await flush();
    await vi.advanceTimersByTimeAsync(120000);
    expect(updates.checkForUpdate).not.toHaveBeenCalled();
  });
});
