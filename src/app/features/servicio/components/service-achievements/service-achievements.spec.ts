import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ServiceAchievements } from './service-achievements';
import { ConnectionState } from '../../../../core/services/connection-state';
import { ThemeService } from '../../../../core/services/theme-service';
const goals=[{cantidad:5,nombre:'Brújula de Jack Sparrow'},{cantidad:10,nombre:'Sable de luz'},{cantidad:15,nombre:'Anillo Único'},{cantidad:20,nombre:'DeLorean'},{cantidad:25,nombre:'Stormbreaker'},{cantidad:30,nombre:'Guantelete del Infinito'},{cantidad:35,nombre:'TemPad de Aquel que Permanece'},{cantidad:40,nombre:'Trono de Yggdrasil (Dios Loki)'},{cantidad:45,nombre:'Máscara de Doctor Doom'},{cantidad:50,nombre:'Las Pastillas Roja y Azul'},{cantidad:55,nombre:'Bombilla de Thomas Edison'},{cantidad:60,nombre:'Un gran salto · La Luna'}];
describe('Insignias personales de Servicio',()=>{
 const unavailable=signal(false);
 beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-18T16:00:00Z'));localStorage.clear();unavailable.set(false);vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');TestBed.configureTestingModule({imports:[ServiceAchievements],providers:[{provide:ConnectionState,useValue:{unavailable}}]});});
 afterEach(()=>{TestBed.resetTestingModule();vi.useRealTimers();vi.restoreAllMocks();localStorage.clear();delete document.documentElement.dataset['theme'];delete document.body.dataset['pcTheme'];document.documentElement.style.removeProperty('color-scheme');});
 function create(total=0,user=1,date='2026-11-18'){
  const fixture=TestBed.createComponent(ServiceAchievements);
  const update=(n:number,u=user,d=date)=>{fixture.componentRef.setInput('summary',{usuario_id:u,fecha:d,fichas_cerradas:n,metas:goals});fixture.detectChanges();};
  update(total);return {fixture,component:fixture.componentInstance,update};
 }
 it('usa los límites 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55 y 60 y completa las doce metas',()=>{
  const {component,update}=create();
  for(const [count,level]of [[4,0],[5,1],[9,1],[10,2],[14,2],[15,3],[19,3],[20,4],[24,4],[25,5],[29,5],[30,6],[34,6],[35,7],[39,7],[40,8],[44,8],[45,9],[49,9],[50,10],[54,10],[55,11],[59,11],[60,12],[61,12]]){update(count);expect(component.level()).toBe(level);}
  expect(component.next()).toBeUndefined();expect(component.progress()).toBe(100);
 });
 it('celebra solo un nuevo logro durante el uso y no lo repite al recargar o bajar y subir el contador',()=>{
  const {component,fixture,update}=create(4);expect(component.celebration()).toBeNull();update(5);expect(component.celebration()?.name).toBe('Brújula de Jack Sparrow');
  const award=component.celebration();update(4);update(5);expect(component.celebration()).toBe(award);
  fixture.destroy();expect(create(5).component.celebration()).toBeNull();
 });
 it('separa personas y fechas, y no celebra un historial ni una copia sin conexión',()=>{
  const {component,update}=create(4);update(30,2);expect(component.celebration()?.cantidad).toBe(30);update(30,1,'2026-11-17');expect(component.celebration()).toBeNull();
  update(4,1);unavailable.set(true);update(5,1);expect(component.celebration()).toBeNull();
  update(0,1,'2026-11-19');expect(component.level()).toBe(0);expect(component.celebration()).toBeNull();
 });
 it('muestra la brújula al abrir durante 2,8 segundos, sin repetirla al recargar',()=>{
  localStorage.setItem('servicio_logros_vistos_v1',JSON.stringify({'1:2026-11-18':1}));
  const {component,fixture}=create(5);expect(component.celebration()?.cantidad).toBe(5);
  vi.advanceTimersByTime(2799);expect(component.celebration()).not.toBeNull();
  vi.advanceTimersByTime(1);expect(component.celebration()).toBeNull();
  fixture.destroy();expect(create(5).component.celebration()).toBeNull();
 });
 it('espera a que la pestaña sea visible antes de mostrar y registrar el aviso',()=>{
  const {component,update}=create(4);const visibility=vi.spyOn(document,'visibilityState','get');visibility.mockReturnValue('hidden');update(5);
  expect(component.celebration()).toBeNull();visibility.mockReturnValue('visible');document.dispatchEvent(new Event('visibilitychange'));
  expect(component.celebration()?.cantidad).toBe(5);
 });
 it('no repite un aviso que ya se mostró en otra pestaña del mismo navegador',()=>{
  const {component,update}=create(4);localStorage.setItem('servicio_logros_avisados_v2',JSON.stringify({'1:2026-11-18':1}));update(5);expect(component.celebration()).toBeNull();
 });
 it('muestra el objeto actual y el progreso sin listar las otras metas',()=>{
  const {fixture}=create(23);const text=fixture.nativeElement.textContent;expect(text).toContain('23');expect(text).toContain('Tu progreso');
  for(const goal of goals.filter(goal => goal.cantidad !== 20))expect(text).not.toContain(goal.nombre);
  expect(text).toContain('DeLorean');expect(fixture.nativeElement.querySelector('details')).toBeNull();
 });
 it('mantiene el progreso si el navegador impide guardar preferencias',()=>{
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('blocked');});
  const {component,update}=create(4);update(5);expect(component.level()).toBe(1);
 });
 it('activa oscuro una vez al llegar a Stormbreaker y conserva la elección manual al recargar',()=>{
  const {fixture, update} = create(24);
  const theme = TestBed.inject(ThemeService);
  expect(theme.theme()).toBe('light');
  update(25);
  expect(theme.theme()).toBe('dark');
  expect(localStorage.getItem('tonito_theme')).toBe('dark');
  theme.toggle();
  update(26);
  expect(theme.theme()).toBe('light');
  fixture.destroy();
  create(25);
  expect(theme.theme()).toBe('light');
  expect(localStorage.getItem('tonito_theme')).toBe('light');
 });
 it('conserva el tema al consultar un día pasado o un logro sin conexión',()=>{
  const {update} = create(30, 1, '2026-11-17');
  const theme = TestBed.inject(ThemeService);
  expect(theme.theme()).toBe('light');
  unavailable.set(true);
  update(30, 1, '2026-11-18');
  expect(theme.theme()).toBe('light');
 });
 it('activa oscuro también al desbloquear el Guantelete y conserva el cambio manual posterior',()=>{
  localStorage.setItem('servicio_logros_avisados_v2',JSON.stringify({'1:2026-11-18':5}));
  const {component,fixture,update} = create(29);
  const theme = TestBed.inject(ThemeService);
  expect(theme.theme()).toBe('light');
  expect(component.next()?.cantidad).toBe(30);
  update(30);
  expect(component.material()).toBe('Guantelete del Infinito');
  expect(component.celebration()?.cantidad).toBe(30);
  expect(theme.theme()).toBe('dark');
  theme.toggle();
  fixture.destroy();
  create(31);
  expect(theme.theme()).toBe('light');
 });
 it('oculta los logros anteriores al inicio aunque existan fichas y metas en una copia antigua',()=>{
  const {fixture,component}=create(60,1,'2026-11-17');
  expect(component.available()).toBe(false);expect(component.goals()).toEqual([]);
  expect(fixture.nativeElement.querySelector('.service-achievements')).toBeNull();
 });
 it('en historial solo muestra lo alcanzado y no anticipa la próxima sorpresa',()=>{
  vi.setSystemTime(new Date('2026-11-20T16:00:00Z'));
  const {fixture,component}=create(10,1,'2026-11-18');
  expect(component.isHistory()).toBe(true);expect(component.level()).toBe(2);
  expect(component.goals().map(goal=>goal.cantidad)).toEqual([5,10]);
  const text=fixture.nativeElement.textContent;
  expect(text).toContain('Brújula de Jack Sparrow');expect(text).toContain('Sable de luz');
  expect(text).not.toContain('Anillo Único');expect(text).not.toContain('próxima meta');
  expect(text).not.toContain('Completaste');expect(fixture.nativeElement.querySelector('[role=progressbar]')).toBeNull();
  expect(component.celebration()).toBeNull();
 });
 it('indica un día sin logros sin revelar metas futuras',()=>{
  vi.setSystemTime(new Date('2026-11-20T16:00:00Z'));
  const {fixture}=create(4,1,'2026-11-18');const text=fixture.nativeElement.textContent;
  expect(text).toContain('Sin logros alcanzados ese día');
  for(const goal of goals)expect(text).not.toContain(goal.nombre);
 });


 it('conserva objetos, marcos y avisos al rotar las nueve metas',()=>{
  vi.setSystemTime(new Date('2026-11-26T16:00:00Z'));
  const metas=["Guantelete del Infinito","TemPad de Aquel que Permanece","Trono de Yggdrasil (Dios Loki)","Máscara de Doctor Doom","Las Pastillas Roja y Azul","Bombilla de Thomas Edison","Un gran salto · La Luna","Estación Espacial Internacional","Voyager 1"].map((nombre,i)=>({nombre,cantidad:(i+1)*5}));
  const fixture=TestBed.createComponent(ServiceAchievements),component=fixture.componentInstance;
  const paths=['guantelete.png','tempad-muneca.png','yggdrasil.png','doctor-doom.png','matrix.png','edison.png','luna.png','estacion-espacial.svg','voyager-1.svg'];
  for(let i=0;i<metas.length;i++){
   fixture.componentRef.setInput('summary',{usuario_id:1,fecha:'2026-11-26',es_historial:false,fichas_cerradas:(i+1)*5,metas});fixture.detectChanges();
   expect(component.level()).toBe(i+1);expect(component.visualLevel()).toBe(i+6);expect(component.material()).toBe(metas[i].nombre);
   expect(fixture.nativeElement.querySelector('.material-emblem img').getAttribute('src')).toBe('/images/logros/'+paths[i]);
   expect(fixture.nativeElement.querySelector('app-service-fortress-frame').getAttribute('data-tier')).toBe(String(i+6));
   expect(component.celebration()?.name).toBe(metas[i].nombre);
  }
  expect(component.celebration()?.voyager).toBe(true);expect(component.next()).toBeUndefined();
 });
 it('Guantelete a cinco puntos conserva su identidad y las ayudas de medio punto',()=>{
  vi.setSystemTime(new Date('2026-11-26T16:00:00Z'));const fixture=TestBed.createComponent(ServiceAchievements),component=fixture.componentInstance;
  fixture.componentRef.setInput('summary',{usuario_id:1,fecha:'2026-11-26',fichas_cerradas:4,puntos:5,fichas_ayudadas:2,metas:[{cantidad:5,nombre:'Guantelete del Infinito'},{cantidad:10,nombre:'TemPad de Aquel que Permanece'}]});fixture.detectChanges();
  expect(component.level()).toBe(1);expect(component.visualLevel()).toBe(6);expect(component.celebration()?.guantelete).toBe(true);expect(component.celebration()?.compass).toBe(false);expect(component.total()).toBe(5);expect(component.next()?.cantidad).toBe(10);
  vi.advanceTimersByTime(2800);expect(component.celebration()).toBeNull();fixture.detectChanges();expect(component.celebration()).toBeNull();
 });

 it('revela los nueve logros de cine con su imagen y su nivel sin revelar las metas futuras', () => {
  vi.setSystemTime(new Date('2026-12-04T16:00:00Z'));
  const cinema = [
   ['Wilson', 'wilson', 'suave'],
   ['El boleto dorado', 'boleto', 'suave'],
   ['La bicicleta voladora', 'bicicleta', 'vuelo'],
   ['La capa de invisibilidad', 'capa', 'velo'],
   ['El neuralizador', 'neuralizador', 'destello'],
   ['La mochila de protones', 'protones', 'energia'],
   ['El tablero de Jumanji', 'jumanji', 'energia'],
   ['El control remoto universal', 'control', 'tiempo'],
   ['La lámpara del Genio', 'lampara', 'humo'],
  ];
  const metas = cinema.map(([nombre], index) => ({ nombre, cantidad: (index + 1) * 5 }));
  const fixture = TestBed.createComponent(ServiceAchievements);
  const component = fixture.componentInstance;
  const panel: HTMLElement = fixture.nativeElement;

  for (const [index, [name, file, effect]] of cinema.entries()) {
   fixture.componentRef.setInput('summary', {
    usuario_id: 1, fecha: '2026-12-04', es_historial: false,
    fichas_cerradas: (index + 1) * 5, metas,
   });
   fixture.detectChanges();

   const image = '/images/logros/cine/' + file + '.webp';
   const banner = 'url("/images/logros/cine/' + file + '-banner.webp")';
   expect(component.level()).toBe(index + 1);
   expect(panel.querySelector('.material-emblem img')?.getAttribute('src')).toBe(image);
   expect(panel.querySelector<HTMLElement>('.service-achievements')?.style.getPropertyValue('--cine-banner')).toBe(banner);
   expect(panel.querySelector('app-service-fortress-frame')?.getAttribute('data-tier')).toBe(String(15 + index));
   expect(panel.querySelector('.cine-reveal img')?.getAttribute('src')).toBe(image);
   expect(panel.querySelector('.cine-reveal')?.getAttribute('data-efecto')).toBe(effect);
   expect(panel.querySelector<HTMLElement>('[role=status]')?.style.getPropertyValue('--cine-banner')).toBe(banner);
   expect(panel.querySelector('[role=status]')?.textContent).toContain(name);
   for (const [upcoming] of cinema.slice(index + 1)) {
    expect(panel.textContent).not.toContain(upcoming);
   }
  }

  expect(component.next()).toBeUndefined();
  component.dismissCelebration();
  fixture.detectChanges();
  expect(panel.querySelector('[role=status]')).toBeNull();
 });

 it.each([
  ['2026-12-10', [
   ['El látigo de Indiana Jones', 'latigo-indiana', 'suave'],
   ['El paraguas volador de Mary Poppins', 'paraguas-poppins', 'vuelo'],
   ['El Sombrero Seleccionador', 'sombrero-seleccionador', 'velo'],
   ['La kryptonita de Superman', 'kryptonita-superman', 'energia'],
   ['La Máscara', 'mascara-stanley', 'destello'],
  ]],
  ['2026-12-17', [
   ['Los guantes de Rocky', 'guantes-rocky', 'suave'],
   ['El ámbar del dinosaurio', 'ambar-dinosaurio', 'energia'],
   ['El escudo del Capitán América', 'escudo-capitan-america', 'vuelo'],
   ['El tridente de Aquaman', 'tridente-aquaman', 'velo'],
   ['La Daga del Tiempo', 'daga-tiempo', 'tiempo'],
   ['TARS', 'tars', 'tars'],
   ['La Varita de Saúco', 'varita-sauco', 'varita'],
   ['El anillo de portales', 'anillo-portales', 'energia'],
   ['La Estrella de la Muerte', 'estrella-muerte', 'vuelo'],
  ]],
  ['2026-12-24', [
   ['La casa voladora de Up', 'casa-up', 'vuelo'],
   ['La máquina de escribir de El resplandor', 'maquina-resplandor', 'velo'],
   ['El Corazón del Océano', 'corazon-oceano', 'destello'],
   ['El huevo de Alien', 'huevo-alien', 'humo'],
   ['El casco de Iron Man', 'casco-iron-man', 'energia'],
   ['La máscara del Depredador', 'mascara-depredador', 'termica'],
   ['El casco de Darth Vader', 'casco-darth-vader', 'velo'],
   ['El endoesqueleto T-800', 'endoesqueleto-t800', 'destello'],
   ['El monolito de 2001', 'monolito-2001', 'tiempo'],
  ]],
  ['2026-12-31', [
   ['Teléfono satelital', 'telefono-espinosaurio', 'destello'],
   ['Tótem de El origen', 'peonza-origen', 'tiempo'],
   ['Jar Jar Binks', 'jar-jar-binks', 'vuelo'],
   ['La máquina FLDSMDFR', 'fldsmdfr', 'energia'],
   ['Isidorito Cañones', 'isidorito-canones', 'suave'],
   ['Pistola trofeo', 'pistola-depredador', 'termica'],
   ['El brazo de Cobra', 'brazo-cobra', 'energia'],
   ['El disco de identidad de Tron', 'disco-tron', 'tiempo'],
   ['La mano del Terminator', 'mano-terminator', 'humo'],
  ]],
 ] as const)('usa los objetos y fondos del %s en la ficha y la celebración', (fecha, cinema) => {
  vi.setSystemTime(new Date(fecha + 'T16:00:00Z'));
  const metas = cinema.map(([nombre], index) => ({ nombre, cantidad: (index + 1) * 5 }));
  const fixture = TestBed.createComponent(ServiceAchievements);
  const panel: HTMLElement = fixture.nativeElement;

  for (const [index, [name, file, effect]] of cinema.entries()) {
   fixture.componentRef.setInput('summary', {
    usuario_id: 1, fecha, es_historial: false,
    fichas_cerradas: (index + 1) * 5, metas,
   });
   fixture.detectChanges();

   const image = '/images/logros/cine/' + file + '.webp';
   const banner = 'url("/images/logros/cine/' + file + '-banner.webp")';
   expect(panel.querySelector('.material-emblem img')?.getAttribute('src')).toBe(image);
   expect(panel.querySelector<HTMLElement>('.service-achievements')?.style.getPropertyValue('--cine-banner')).toBe(banner);
   expect(panel.querySelector('app-service-fortress-frame')?.getAttribute('data-tier')).toBe(String(15 + index));
   expect(panel.querySelector('.cine-reveal img')?.getAttribute('src')).toBe(image);
   expect(panel.querySelector('.cine-reveal')?.getAttribute('data-efecto')).toBe(effect);
   expect(panel.querySelector<HTMLElement>('[role=status]')?.style.getPropertyValue('--cine-banner')).toBe(banner);
   const visibleName = file === 'anillo-portales' ? 'El anillo de Doctor Strange' : name;
   expect(panel.querySelector('[role=status]')?.textContent).toContain(visibleName);
   expect(panel.textContent).toContain(visibleName);
   if (file === 'anillo-portales') {
    expect(panel.textContent).not.toContain(name);
    expect(fixture.componentInstance.current()?.cantidad).toBe(40);
   }
   if (file === 'telefono-espinosaurio') {
    expect(panel.querySelector('.material-subtitle')?.textContent?.trim()).toBe('Jurassic Park III');
    expect(panel.querySelector('.celebration-subtitle')?.textContent?.trim()).toBe('Jurassic Park III');
   }
   if (file === 'pistola-depredador') {
    expect(panel.querySelector('.material-subtitle')?.textContent?.trim()).toBe('(Predator 1990)');
    expect(panel.querySelector('.celebration-subtitle')?.textContent?.trim()).toBe('(Predator 1990)');
   }
   if (file === 'tars') expect(fixture.componentInstance.current()?.cantidad).toBe(30);
   if (file === 'estrella-muerte') {
    expect(fixture.componentInstance.current()?.cantidad).toBe(45);
    expect(fixture.componentInstance.next()).toBeUndefined();
   }
   if (file === 'daga-tiempo') {
    expect(fixture.componentInstance.current()?.cantidad).toBe(25);
   }
  }
 });
});
