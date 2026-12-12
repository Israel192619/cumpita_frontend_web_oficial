import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnChanges, OnDestroy, inject, input, output, signal, viewChild } from '@angular/core';
import * as L from 'leaflet';
import { ConfiguracionService } from '../../../../core/services/configuracion-service';
import type { PuntoRecorridoDelivery, UbicacionDelivery } from '../../services/servicio-service';

const MAX_PUNTOS = 200;

@Component({
  selector: 'app-delivery-route-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './delivery-route-map.html',
  styleUrl: './delivery-route-map.css',
})
export class DeliveryRouteMap implements AfterViewInit, OnChanges, OnDestroy {
  readonly puntos = input<PuntoRecorridoDelivery[] | null>(null);
  readonly ubicaciones = input<UbicacionDelivery[]>([]);
  readonly puntosChange = output<PuntoRecorridoDelivery[]>();
  readonly maxPuntos = MAX_PUNTOS;
  readonly enfocada = signal<UbicacionDelivery['id']>(null);
  readonly fondoNoDisponible = signal(false);
  readonly avisoUbicacion = signal('');
  private readonly contenedor = viewChild.required<ElementRef<HTMLDivElement>>('mapa');
  private readonly configuracion = inject(ConfiguracionService);
  private mapa?: L.Map;
  private capas?: L.LayerGroup;
  private fondo?: L.TileLayer;
  private redimension?: ResizeObserver;
  private imagenCargada = false;

  ngAfterViewInit(): void {
    const contenedor = this.contenedor().nativeElement;
    const restaurante = this.configuracion.ubicacionRestaurante();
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
    this.encuadrar(this.puntos() ?? this.ubicaciones().flatMap(item => item.recorrido?.puntos ?? []));
  }

  ngOnChanges(): void { this.dibujar(); }

  ngOnDestroy(): void {
    this.redimension?.disconnect();
    this.mapa?.remove();
    this.mapa = undefined;
  }

  enfocar(ubicacion: UbicacionDelivery): void {
    this.enfocada.set(ubicacion.id);
    this.encuadrar(ubicacion.recorrido?.puntos ?? []);
  }

  verTodos(): void {
    this.enfocada.set(null);
    this.encuadrar(this.ubicaciones().flatMap(item => item.recorrido?.puntos ?? []));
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
    if (!puntos || puntos.length >= MAX_PUNTOS) return;
    this.puntosChange.emit([...puntos, this.coordenadas(posicion)]);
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
      L.polyline(this.posiciones(puntos), { color: '#087c88', weight: 5, interactive: false }).addTo(capas);
      puntos.forEach((punto, indice) => {
        const marcador = L.marker([punto.latitud, punto.longitud], {
          icon: L.divIcon({ className: '', html: `<span class="delivery-route-point">${indice + 1}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] }),
          draggable: true, title: `Punto ${indice + 1}`, alt: `Punto ${indice + 1}`,
        }).addTo(capas);
        marcador.on('dragend', () => this.puntosChange.emit(puntos.map((item, orden) =>
          orden === indice ? this.coordenadas(marcador.getLatLng()) : item)));
      });
      return;
    }

    this.ubicaciones().forEach((ubicacion, indice) => {
      const linea = L.polyline(this.posiciones(ubicacion.recorrido?.puntos ?? []), {
        color: this.color(indice), weight: 6, opacity: .87,
      }).addTo(capas);
      const nombre = document.createElement('span');
      nombre.textContent = ubicacion.nombre;
      linea.bindTooltip(nombre, { permanent: true, direction: 'center' });
      linea.on('click', () => this.enfocar(ubicacion));
    });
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
