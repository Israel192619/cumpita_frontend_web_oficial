import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnChanges, OnDestroy, computed, input, output, signal, viewChild } from '@angular/core';
import * as L from 'leaflet';
import { MAX_PUNTOS_RECORRIDO, mismaPosicion, separarOrigen, trazarRecorrido } from '../../services/delivery-route';
import type { PuntoRecorridoDelivery, UbicacionDelivery } from '../../services/servicio-service';

@Component({
  selector: 'app-delivery-route-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './delivery-route-map.html',
  styleUrl: './delivery-route-map.css',
})
export class DeliveryRouteMap implements AfterViewInit, OnChanges, OnDestroy {
  readonly origen = input<PuntoRecorridoDelivery | null>(null);
  readonly puntos = input<PuntoRecorridoDelivery[] | null>(null);
  readonly ubicaciones = input<UbicacionDelivery[]>([]);
  readonly puntosChange = output<PuntoRecorridoDelivery[]>();
  readonly maxParadas = computed(() => MAX_PUNTOS_RECORRIDO - (this.origen() ? 1 : 0));
  readonly enfocada = signal<UbicacionDelivery['id']>(null);
  readonly fondoNoDisponible = signal(false);
  readonly avisoUbicacion = signal('');
  private readonly contenedor = viewChild.required<ElementRef<HTMLDivElement>>('mapa');
  private mapa?: L.Map;
  private capas?: L.LayerGroup;
  private fondo?: L.TileLayer;
  private redimension?: ResizeObserver;
  private imagenCargada = false;

  ngAfterViewInit(): void {
    const contenedor = this.contenedor().nativeElement;
    const restaurante = this.origen();
    const centro: L.LatLngExpression = restaurante ? [restaurante.latitud, restaurante.longitud] : [-16.5, -64.5];
    const mapa = L.map(contenedor, { maxZoom: 19 }).setView(centro, restaurante ? 16 : 6);
    this.mapa = mapa;
    this.fondo = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).on('loading', () => { this.imagenCargada = false; }).on('tileload', () => {
      this.imagenCargada = true;
      this.fondoNoDisponible.set(false);
    }).on('load', () => this.fondoNoDisponible.set(!this.imagenCargada)).addTo(mapa);
    this.capas = L.layerGroup().addTo(mapa);
    mapa.on('click', (evento: L.LeafletMouseEvent) => this.agregarPunto(evento.latlng));
    if (typeof ResizeObserver !== 'undefined') {
      this.redimension = new ResizeObserver(() => mapa.invalidateSize({ pan: false, debounceMoveend: true }));
      this.redimension.observe(contenedor);
    }
    this.dibujar();
    const paradas = this.puntos();
    this.encuadrar(paradas ? trazarRecorrido(paradas, restaurante) : this.ubicaciones().flatMap(item => this.trazado(item)));
  }

  ngOnChanges(): void { this.dibujar(); }

  ngOnDestroy(): void {
    this.redimension?.disconnect();
    this.mapa?.remove();
    this.mapa = undefined;
  }

  enfocar(ubicacion: UbicacionDelivery): void {
    this.enfocada.set(ubicacion.id);
    this.encuadrar(this.trazado(ubicacion));
  }

  verTodos(): void {
    this.enfocada.set(null);
    this.encuadrar(this.ubicaciones().flatMap(item => this.trazado(item)));
  }

  centrarSalida(): void {
    const origen = this.origen();
    if (origen) this.mapa?.setView([origen.latitud, origen.longitud], 17);
  }

  centrarMiUbicacion(): void {
    if (!navigator.geolocation) {
      this.avisoUbicacion.set('El navegador no tiene acceso a tu ubicación.');
      return;
    }
    this.avisoUbicacion.set('Buscando tu ubicación…');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      this.mapa?.setView([coords.latitude, coords.longitude], 17);
      this.avisoUbicacion.set('');
    }, () => this.avisoUbicacion.set('No se pudo obtener tu ubicación. Puedes mover el mapa con el dedo.'), { timeout: 10000 });
  }

  agregarAlCentro(): void {
    if (this.mapa) this.agregarPunto(this.mapa.getCenter());
  }

  deshacer(): void {
    this.puntosChange.emit(this.puntos()?.slice(0, -1) ?? []);
  }

  reintentarMapa(): void {
    this.imagenCargada = false;
    this.fondo?.redraw();
  }

  color(indice: number): string {
    const colores = ['#087c88', '#7548bb', '#b74f1e', '#147a4d', '#b33763', '#235ab7'];
    return colores[indice] ?? `hsl(${Math.round((indice * 137.508) % 360)} 72% 37%)`;
  }

  private agregarPunto(posicion: L.LatLng): void {
    const puntos = this.puntos();
    if (!puntos || puntos.length >= this.maxParadas()) return;
    const punto = this.coordenadas(posicion);
    const origen = this.origen();
    if (!puntos.length && origen && mismaPosicion(punto, origen)) return;
    this.puntosChange.emit([...puntos, punto]);
  }

  private coordenadas(posicion: L.LatLng): PuntoRecorridoDelivery {
    const punto = posicion.wrap();
    return {
      latitud: Math.max(-85.051128, Math.min(85.051128, Number(punto.lat.toFixed(6)))),
      longitud: Number(punto.lng.toFixed(6)),
    };
  }

  private dibujar(): void {
    const capas = this.capas;
    if (!capas) return;
    capas.clearLayers();
    const puntos = this.puntos();
    if (puntos) {
      const origen = this.origen();
      if (origen) this.marcarSalida(origen, capas);
      L.polyline(this.posiciones(trazarRecorrido(puntos, origen)), { color: '#087c88', weight: 5, interactive: false }).addTo(capas);
      puntos.forEach((punto, indice) => {
        const marcador = L.marker([punto.latitud, punto.longitud], {
          icon: L.divIcon({ className: '', html: `<span class="delivery-route-point">${indice + 1}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] }),
          draggable: true, title: `Punto ${indice + 1}`, alt: `Punto ${indice + 1}`,
        }).addTo(capas);
        marcador.on('dragend', () => {
          const nuevo = this.coordenadas(marcador.getLatLng());
          if (indice === 0 && origen && mismaPosicion(nuevo, origen)) {
            marcador.setLatLng([punto.latitud, punto.longitud]);
            return;
          }
          this.puntosChange.emit(puntos.map((item, orden) => orden === indice ? nuevo : item));
        });
      });
      return;
    }

    const salidas: PuntoRecorridoDelivery[] = [];
    this.ubicaciones().forEach((ubicacion, indice) => {
      const trazado = this.trazado(ubicacion);
      const salida = trazado[0];
      if (salida?.es_origen_restaurante && !salidas.some(item => mismaPosicion(item, salida))) salidas.push(salida);
      const linea = L.polyline(this.posiciones(trazado), {
        color: this.color(indice), weight: 6, opacity: .87,
      }).addTo(capas);
      const nombre = document.createElement('span');
      nombre.textContent = ubicacion.nombre;
      linea.bindTooltip(nombre, { permanent: true, direction: 'center' });
      linea.on('click', () => this.enfocar(ubicacion));
    });
    const restaurante = this.origen();
    if (!salidas.length && restaurante) salidas.push(restaurante);
    salidas.forEach(salida => this.marcarSalida(salida, capas));
  }

  private trazado(ubicacion: UbicacionDelivery): PuntoRecorridoDelivery[] {
    const { origen, paradas } = separarOrigen(ubicacion.recorrido?.puntos ?? [], this.origen());
    return trazarRecorrido(paradas, origen);
  }

  private marcarSalida(origen: PuntoRecorridoDelivery, capas: L.LayerGroup): void {
    L.marker([origen.latitud, origen.longitud], {
      icon: L.divIcon({
        className: '',
        html: '<span class="delivery-route-origin">Restaurante</span>',
        iconSize: [90, 32],
        iconAnchor: [45, 32],
      }),
      title: 'Salida del restaurante',
      alt: 'Salida del restaurante',
      zIndexOffset: 500,
    }).addTo(capas);
  }

  private encuadrar(puntos: PuntoRecorridoDelivery[]): void {
    if (puntos.length) {
      this.mapa?.fitBounds(L.latLngBounds(this.posiciones(puntos)), { padding: [24, 24], maxZoom: 17 });
    }
  }

  private posiciones(puntos: PuntoRecorridoDelivery[]): L.LatLngTuple[] {
    return puntos.map(punto => [punto.latitud, punto.longitud]);
  }
}
