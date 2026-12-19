import { PreorderClock } from '../../components/preorder-clock/preorder-clock';
import { DEFAULT_PREORDER_DELAY, normalizePreorderTime, preorderInMinutes, preorderLocalTime, preorderTimeError } from '../../components/preorder-clock/preorder-time';
import { ServiceMobileNav, PestanaServicioMovil, VistaServicioMovil, vistaServicioMovil } from '../../../servicio/components/service-mobile-nav/service-mobile-nav';
import { ServiceOrderDraftBanner } from '../../../servicio/components/service-order-draft/service-order-draft-banner';
import { ServiceOrderDraft } from '../../../servicio/services/service-order-draft';
import { PreorderArrivalRibbon } from '../../components/preorder-arrival-ribbon/preorder-arrival-ribbon';
import { CambioProducto, sincronizarProductoCarrito } from '../../services/cart-catalog';
import { orderCreatorLabel } from '../../services/order-creator';
import { formatOrderElapsed } from '../../services/order-wait-time';
import { MesasModalComponent } from '../../components/mesas-modal/mesas-modal';
import { availableProductUnits } from '../../components/product-grid/product-availability';
import { Component, signal, computed, effect, OnInit, OnDestroy, ViewChild, HostListener, inject, afterNextRender, Injector, ElementRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize, Observable, shareReplay, Subscription } from 'rxjs';
import { AtomicSalePayload, CancelacionInfo, CartItem, CartItemModificador, DeliveryChangeState, InitialOrderPayment, OfflineSalesService, Order, PagoOrden, PaymentMethodOption, PosService, ClienteSearch, Mesa, Caja, CajaResumen, CajaUsuario, normalizeOrderComment } from '../../services';
import { Categoria } from '../../../../core/models/categoria';
import { Producto } from '../../../../core/models/producto';
import { CartPanelComponent, CategoryBarComponent, CheckoutModalComponent, PaymentMethodType, PosToolbarComponent, ProductGridComponent, SplitPaymentInput } from '../../components';
import { CategoriaService } from '../../../categorias/services/categoria-service';
import { ProductoService } from '../../../productos/services/producto-service';
import { ToastrService } from 'ngx-toastr';
import { Button } from '../../../../shared/components/button/button';
import { Modal } from '../../../../shared/components/modal/modal';
import { formatCurrency } from '@app/core/config/currency.config';
import { ConfirmDialogService } from '@app/shared/services/confirm-dialog-service';
import { ReverbService } from '../../../../core/services/reverb-service';
import { AuthService } from '../../../../core/services/auth-service';
import { normalizeAccessName } from '../../../../core/auth/role-access';
import { ThemeService } from '../../../../core/services/theme-service';
import { Icon } from '../../../../shared/components/icon/icon';
import { resolveProductoAssetUrls } from '../../../../core/utils/asset-url';
import { PosMobileKeyboard } from '../../directives/pos-mobile-keyboard';
import { PosSearchFocus } from '../../directives/pos-search-focus';

type MobilePosAction = 'pending' | 'delivery' | 'today' | 'preorders' | 'caja' | 'expense' | 'movement' | 'theme' | 'fullscreen';

interface SavedPosDraft {
  version: 1;
  savedAt: number;
  cart: CartItem[];
  client: ClienteSearch | null;
  table: Mesa | null;
  orderType: 'dine-in' | 'to-go' | 'delivery';
  orderDate: string | null;
  preorderDate: string | null;
  comment: string;
}

export function posErrorMessage(error: any, fallback: string): string {
  const validationMessages = Object.values(error?.error?.errors ?? {})
    .flatMap(value => Array.isArray(value) ? value : [value])
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  return error?.error?.message || validationMessages[0] || fallback;
}

@Component({
  selector: 'app-pos-home',
  standalone: true,
  imports: [PreorderArrivalRibbon, ServiceMobileNav, ServiceOrderDraftBanner,
    PosSearchFocus, PosMobileKeyboard,
    CommonModule,
    RouterLink,
    CategoryBarComponent,
    ProductGridComponent,
    CartPanelComponent,
    PreorderClock,
    CheckoutModalComponent,
    PosToolbarComponent,
    Button,
    Modal,
    Icon,
    MesasModalComponent,
  ],
  templateUrl: './pos-home.html',
  styleUrls: ['./pos-home.css', './pos-home-modals.css', './pos-home-refined.css', './pos-mobile-nav.css', './pos-mobile-actions.css'],
})
export class PosHome implements OnInit, OnDestroy {
  searchFocusTarget = signal<'product' | 'client'>('product');
  @ViewChild(CartPanelComponent) private cartPanel?: CartPanelComponent;
  @ViewChild('mobileProfile') private mobileProfile?: ElementRef<HTMLElement>;
  @ViewChild('mobileCart') private mobileCart?: ElementRef<HTMLElement>;
  @ViewChild('mobileProductsNav') private mobileProductsNav?: ElementRef<HTMLButtonElement>;
  @ViewChild('mobileActionsNav') private mobileActionsNav?: ElementRef<HTMLButtonElement>;
  @ViewChild('mobileCatalogSearch') private mobileCatalogSearch?: ElementRef<HTMLInputElement>;
  private readonly renderInjector = inject(Injector);
  readonly operationMode: 'pos' | 'preorden';
  readonly isPhoneOrderMode: boolean;
  readonly isServiceEditMode: boolean;
  private readonly borradoresServicio = inject(ServiceOrderDraft);
  readonly usuarioServicioPos = computed(() => {
    if (!this.isPhoneOrderMode && !this.isServiceEditMode) return null;
    const usuario = this.auth.usuarioActual();
    return normalizeAccessName(usuario?.role?.nombre ?? '') === 'mesero' ? usuario : null;
  });
  readonly deliveryServicioHabilitado = history.state?.deliveryHabilitado === true;
  readonly fichaServicioEditada: string | null;
  readonly navegacionPosServicioBloqueada = computed(() =>
    this.isProcessingCheckout() || this.isCheckoutModalOpen() || this.phoneOrderDecisionOpen());
  phoneOrderDecisionOpen = signal(false);
  phoneSchedulingSelected = signal(false);
  private routeSubscription?: Subscription;
  private orderUpdatesSubscription?: Subscription;
  private preorderUpdatesSubscription?: Subscription;
  private stockUpdatesSubscription?: Subscription;
  private reservationUpdatesSubscription?: Subscription;
  private cajaUpdatesSubscription?: Subscription;
  private offlineSalesSubscription?: Subscription;
  private reservationTimer?: ReturnType<typeof setTimeout>;
  private reservationKeepAliveTimer?: ReturnType<typeof setInterval>;

  @HostListener('window:keydown', ['$event'])
  onCheckoutShortcut(event: KeyboardEvent): void {
    if (event.key !== 'F9' || event.repeat || this.operationMode !== 'pos' || this.mobileProfileOpen()) return;
    if (this.isCheckoutModalOpen() || this.isProcessingCheckout()) return;
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
    if (!this.carrito().length || this.cartPanel?.getPrimaryActionType() !== 'checkout') return;
    event.preventDefault();
    this.cartPanel.onCheckout();
  }
  private reservationSyncing = false;
  private reservationDirty = false;
  private reservationHadDemand = false;
  private readonly reservationDemand = computed(() => this.reservationItems(), {
    equal: (anterior, actual) => JSON.stringify(anterior) === JSON.stringify(actual),
  });
  private reservationSessionId = this.createReservationSessionId();
  private reservationIdentityReady = signal(false);
  private reservationIdentityChannel?: BroadcastChannel;
  private reservationIdentityTimer?: ReturnType<typeof setTimeout>;
  private readonly reservationInstanceId = this.createClientUuid();
  private readonly draftMaxAgeMs = 24 * 60 * 60 * 1000;
  private readonly posDraftOwnerId: number | null;
  private draftPersistenceReady = signal(false);
  categorias = signal<Categoria[]>([]);
  productos = signal<Producto[]>([]);
  allProductos = signal<Producto[]>([]);
  private catalogUpdatesSubscription?: Subscription;
  carrito = signal<CartItem[]>([]);
  baseStockByProductId = signal<Record<number, number>>({});
  productSearchQuery = signal<string>('');
  isLoadingGlobalProducts = signal(false);
  private globalProductsLoaded = false;
  private globalProductLoadCallbacks: Array<() => void> = [];
  private productSearchTimer?: ReturnType<typeof setTimeout>;
  private productAddFrame?: number;
  private pendingProductAdds = new Map<number, { producto: Producto; cantidad: number }>();
  isLoadingOrderLists = signal(false);
  orderListsLoadError = signal(false);
  private orderListsRefreshQueued = false;
  private resetPendingSearchOnOrderLoad = false;
  private resetPreordersSearchOnOrderLoad = false;
  private leaveAlreadyConfirmed = false;
  private leaveConfirmation$?: Observable<boolean>;
  isLoadingCategorias = signal<boolean>(true);
  isLoadingProductos = signal<boolean>(false);
  isCheckoutModalOpen = signal<boolean>(false);
  isProcessingCheckout = signal<boolean>(false);
  isRefundMode = signal<boolean>(false);
  deletedItems = signal<any[]>([]);
  cancelacionInfo = signal<CancelacionInfo | null>(null);
  originalCarrito = signal<CartItem[]>([]);
  modifierDraftReservation = signal<{
    original: CartItemModificador[];
    draft: CartItemModificador[];
    quantity: number;
  } | null>(null);
  originalModifierStockCredits = computed<Record<number, number>>(() => {
    if (!this.isEditingOrder() || this.editingCustomerRequest()) return {};
    return this.originalCarrito().reduce((credits, item) => {
      (item.modificadores || []).forEach(mod => {
        credits[mod.opcion_id] = (credits[mod.opcion_id] || 0) + item.cantidad;
      });
      return credits;
    }, {} as Record<number, number>);
  });
  editingCustomerRequest = signal(false);
  customerRequestShortages = signal<string[]>([]);
  error = signal<string | null>(null);
  cajaActual = signal<Caja | null>(null);
  resumenCaja = signal<CajaResumen | null>(null);
  isCajaModalOpen = signal<boolean>(false);
  cajaModalMode = signal<'abrir' | 'cerrar' | 'gestionar' | 'salir'>('abrir');
  invitacionCaja = signal<Caja | null>(null);
  procesandoInvitacionCaja = signal(false);
  isProcessingCaja = signal<boolean>(false);
  montoCaja = signal<string>('');
  observacionCaja = signal<string>('');
  usuariosDisponiblesCaja = signal<CajaUsuario[]>([]);
  usuariosSeleccionadosCaja = signal<number[]>([]);

  // Calculado automáticamente: lo que pagó - lo que debe pagar ahora
  refundAmount = computed(() => {
    return Math.max(0, this.paidAmount() - this.total());
  });

  // Detecta si hay cambios en el carrito vs el original de BD
  hasChanges = computed(() => {
    return this.isEditingOrder() && this.originalCarrito().length > 0 && this.hasOrderEditsForUpdate();
  });
  isEditingOrder = signal<boolean>(false);
  editingOrderId = signal<number | null>(null);
  cartPanelResetVersion = signal(0);
  editingOrderSource = signal<'url' | 'pending' | 'internal' | null>(null);
  pendingOrderAction = signal<'edit' | 'pay' | null>(null);

  selectedCategoryId = signal<number | null>(null);
  selectedSubcategoryId = signal<number | null>(null);
  orderType = signal<'dine-in' | 'to-go' | 'delivery'>('dine-in');
  selectedCliente = signal<ClienteSearch | null>(null);
  selectedMesa = signal<Mesa | null>(null);
  orderDate = signal<string | null>(null);
  preorderDate = signal<string | null>(null);
  orderComment = signal('');
  editingOrder = signal<Order | null>(null);
  isFullyPaid = computed(() => this.isEditingOrder() && this.remainingAmount() === 0);
  showHistoryButton = computed(() => this.hasPaymentHistory() && this.isFullyPaid());
  orders = signal<Order[]>([]);
  pendingOrders = signal<Order[]>([]);
  preorders = signal<Order[]>([]);
  pendingOrdersSearch = signal<string>('');
  preordersSearch = signal<string>('');
  todayOrdersSearch = signal<string>('');
  readonly ordenMesaRapida = signal<Order | null>(null);
  readonly ordenDestinoRapido = signal<Order | null>(null);
  readonly tipoDestinoRapido = signal<'dine-in' | 'to-go' | 'delivery'>('dine-in');
  readonly guardandoDestinoRapido = signal(false);
  abrirDestinoRapido(orden: Order): void {
    if (['cancelado', 'entregado'].includes(orden.estado ?? '') || orden.estado_solicitud === 'rechazada') return;
    this.tipoDestinoRapido.set(orden.tipo_orden ?? 'dine-in');
    this.ordenDestinoRapido.set(orden);
  }
  guardarDestinoRapidoPos(): void {
    const orden = this.ordenDestinoRapido();
    if (!orden || this.guardandoDestinoRapido()) return;
    if (this.tipoDestinoRapido() === orden.tipo_orden) { this.ordenDestinoRapido.set(null); return; }
    this.guardandoDestinoRapido.set(true);
    this.posService.cambiarDestinoRapido(orden.id, this.tipoDestinoRapido(), orden.tipo_orden ?? 'dine-in').subscribe({
      next: result => {
        const actualizar = (o: Order): Order => o.id === orden.id ? { ...o, ...result.orden, mesa: result.mesa ?? undefined } : o;
        this.orders.update(lista => lista.map(actualizar));
        this.pendingOrders.update(lista => lista.map(actualizar));
        this.preorders.update(lista => lista.map(actualizar));
        this.todayOrderDetail.update(o => o ? actualizar(o) : null);
        this.guardandoDestinoRapido.set(false);
        this.ordenDestinoRapido.set(null);
        this.toastr.success('Destino actualizado.');
      },
      error: error => { this.guardandoDestinoRapido.set(false); this.toastr.error(error?.error?.message || 'No se pudo cambiar el destino.'); },
    });
  }
  readonly mesasRapidas = signal<Mesa[]>([]);
  readonly cargandoMesasRapidas = signal(false);
  readonly guardandoMesaOrdenId = signal<number | null>(null);
  etiquetaDestinoOrden(orden: Order): string {
    if (orden.tipo_orden === 'to-go') return 'Para llevar';
    if (orden.tipo_orden === 'delivery') return 'Delivery';
    return orden.mesa?.numero ? `Mesa ${orden.mesa.numero}` : 'Mesa sin asignar';
  }
  abrirMesaRapida(orden: Order): void {
    if (this.guardandoMesaOrdenId() || orden.tipo_orden !== 'dine-in' || ['entregado', 'cancelado'].includes(orden.estado ?? '')) return;
    this.ordenMesaRapida.set(orden);
    this.mesasRapidas.set([]);
    this.cargandoMesasRapidas.set(true);
    this.posService.obtenerMesas().subscribe({
      next: mesas => { this.mesasRapidas.set(mesas); this.cargandoMesasRapidas.set(false); },
      error: () => { this.cargandoMesasRapidas.set(false); this.ordenMesaRapida.set(null); this.toastr.error('No se pudieron cargar las mesas.'); },
    });
  }
  guardarMesaRapida(mesa: Mesa): void {
    const orden = this.ordenMesaRapida();
    if (!orden || this.guardandoMesaOrdenId()) return;
    this.guardandoMesaOrdenId.set(orden.id);
    this.posService.asignarMesaRapida(orden.id, mesa.id, orden.mesa_id ?? null).subscribe({
      next: result => {
        const actualizar = (o: Order) => o.id === orden.id ? { ...o, mesa_id: result.mesa_id, mesa: result.mesa } : o;
        this.orders.update(lista => lista.map(actualizar));
        this.pendingOrders.update(lista => lista.map(actualizar));
        this.preorders.update(lista => lista.map(actualizar));
        this.todayOrderDetail.update(o => o ? actualizar(o) : null);
        this.guardandoMesaOrdenId.set(null);
        this.ordenMesaRapida.set(null);
        this.toastr.success('Mesa actualizada.');
      },
      error: error => { this.guardandoMesaOrdenId.set(null); this.toastr.error(error?.error?.message || 'No se pudo asignar la mesa.'); },
    });
  }
  readonly relojEsperaOrdenes = signal(Date.now());
  private esperaOrdenesTimer?: ReturnType<typeof setInterval>;
  tiempoEsperaOrden(orden: Order): string | null {
    if (orden.estado === 'cancelado' || orden.estado_solicitud === 'rechazada') return null;
    const entregada = orden.estado === 'entregado';
    const fin = entregada ? Date.parse(orden.entregada_en ?? '') : this.relojEsperaOrdenes();
    const tiempo = formatOrderElapsed(orden.created_at, fin);
    if (!tiempo) return null;
    return `${entregada ? 'Tiempo hasta entrega' : orden.tipo_flujo === 'preorden' && orden.estado_preorden === 'programada' ? 'Creada hace' : 'Espera'}: ${tiempo}`;
  }
  isPendingOrdersModalOpen = signal<boolean>(false);
  isDeliveryCashModalOpen = signal(false);
  deliveryCashSearch = signal('');
  deliveryAmountDrafts = signal<Record<number, string>>({});
  deliveryProcessingId = signal<number | null>(null);
  isTodayOrdersModalOpen = signal<boolean>(false);
  todayOrderDetail = signal<Order | null>(null);
  todayOrderDetailLoading = signal(false);
  todayOrderRemovedItems = signal<Array<{ key: string; nombre: string; cantidad: number; subtotal: number }>>([]);
  isGastoModalOpen = signal(false);
  isProcessingGasto = signal(false);
  gastoCategoria = signal('INSUMOS');
  gastoConcepto = signal('');
  gastoMonto = signal('');
  isMovimientoModalOpen = signal(false);
  isProcessingMovimiento = signal(false);
  movimientoTipo = signal<'INGRESO' | 'RETIRO'>('INGRESO');
  movimientoMonto = signal('');
  movimientoMotivo = signal('');
  readonly categoriasGasto = ['INSUMOS', 'LIMPIEZA', 'GAS', 'CARBON', 'TRANSPORTE', 'MANTENIMIENTO', 'SERVICIOS', 'PERSONAL', 'OTROS'];
  isPreordersModalOpen = signal<boolean>(false);
  isHistoryModalOpen = signal<boolean>(false);
  paymentToCorrect = signal<PagoOrden | null>(null);
  correctedPaymentMethod = signal<'efectivo' | 'qr'>('efectivo');
  paymentCorrectionReason = signal('');
  isCorrectingPayment = signal(false);
  isProductSelectorOpen = signal<boolean>(false);
  readonly mobileProfileOpen = signal(false);
  readonly mobileAvatarFailed = signal<string | null>(null);
  readonly cajaUsuario = computed(() => this.auth.usuarioActual());
  isMobileActionsOpen = signal<boolean>(false);
  readonly mobileFullscreen = signal(!!document.fullscreenElement);
  readonly mobileNavBlocked = computed(() =>
    this.isProductSelectorOpen() || this.isCheckoutModalOpen() || this.isProcessingCheckout() ||
    this.isCajaModalOpen() || this.isPendingOrdersModalOpen() || this.isDeliveryCashModalOpen() ||
    this.isTodayOrdersModalOpen() || this.isGastoModalOpen() || this.isMovimientoModalOpen() ||
    this.isPreordersModalOpen() || this.isHistoryModalOpen()
  );
  readonly mobileCartCount = computed(() => this.carrito().reduce((count, item) => count + item.cantidad, 0));
  isCajero = signal(false);
  readonly cashierUserId = computed(() => this.operationMode === 'pos' && this.isCajero()
    ? this.cajaUsuario()?.id ?? null
    : null);

  orderCreator(orden: Order) {
    return orderCreatorLabel(orden, this.cashierUserId());
  }

  pendingOrdersCount = computed(() => this.pendingOrders().length);
  deliveryOrders = computed(() => {
    const query = this.deliveryCashSearch().trim().toLowerCase();
    const today = this.getTodayDateString();
    return this.orders().filter(orden => {
      if (orden.tipo_orden !== 'delivery' || orden.estado === 'cancelado' || this.getOrderLocalDateString(orden) !== today) return false;
      const text = [orden.numero_orden ?? orden.id, orden.cliente_nombre ?? '', orden.estado ?? '', orden.estado_pago ?? ''].join(' ').toLowerCase();
      return !query || text.includes(query);
    });
  });
  deliveryPendingCount = computed(() => this.deliveryOrders().filter(orden => this.getPendingOrderRemainingAmount(orden) > 0).length);
  todayPreorders = computed(() => {
    const today = this.getTodayDateString();
    return this.preorders().filter(orden => this.normalizeOrderDate(orden.fecha_programada)?.slice(0, 10) === today);
  });
  preordersCount = computed(() => this.todayPreorders().length);
  hasUnsavedChanges = computed(() => {
    const hasStartedOrder =
      this.carrito().length > 0 ||
      !!this.selectedCliente() ||
      !!this.selectedMesa() ||
      this.orderType() !== 'dine-in' ||
      this.isEditingOrder();

    const hasScheduledPreorder =
      this.operationMode === 'pos' && !!this.preorderDate();

    return (
      hasStartedOrder ||
      hasScheduledPreorder
    );
  });

  filteredPendingOrders = computed(() => {
    const query = this.pendingOrdersSearch().trim().toLowerCase();
    return this.pendingOrders().filter((orden) => {
      const haystack = [
        orden.numero_orden?.toString() || orden.id.toString(),
        orden.cliente_nombre || '',
        orden.cliente_telefono || '',
        orden.mesa?.numero || '',
        orden.estado || '',
        orden.estado_pago || '',
        typeof orden.saldo_pendiente === 'number' ? orden.saldo_pendiente.toString() : '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return !query || haystack.includes(query);
    });
  });

  paidAmount = computed(() => {
    const orden = this.editingOrder();
    if (!orden) {
      return 0;
    }

    const pagos = orden.pagos || [];
    if (pagos.length > 0) {
      return pagos.reduce((sum, pago) => sum + Number(pago.monto_pagado || 0), 0);
    }

    // Respaldo para órdenes parciales: el API también expone el saldo pendiente.
    // Así el POS no pierde el monto ya cobrado si la relación de pagos llega vacía.
    const totalOriginal = Number(orden.total || 0);
    const saldoPendiente = Number(orden.saldo_pendiente);
    if (Number.isFinite(saldoPendiente)) {
      return Math.max(0, totalOriginal - saldoPendiente);
    }

    return 0;
  });

  remainingAmount = computed(() => {
    const orden = this.editingOrder();
    if (!orden) {
      return 0;
    }

    // Use current cart total, not order.total from DB
    // This ensures remainingAmount updates when editing items
    return Math.max(0, this.total() - this.paidAmount());
  });

  hasPaymentHistory = computed(() => {
    return (this.editingOrder()?.pagos?.length ?? 0) > 0;
  });

  subtotal = computed(() => {
    return this.carrito().reduce((sum, item) => {
      const precioBase = parseFloat(item.precio_unitario.toString());
      const modificadoresExtra = (item.modificadores || []).reduce(
        (modSum, mod) => modSum +  parseFloat(mod.precio_extra.toString()),
        0
      );
      return sum + (precioBase + modificadoresExtra) * item.cantidad;
    }, 0);
  });

  descuento = computed(() => this.carrito().reduce((sum, item) =>
    sum + this.descuentosUnitarios()[item.id] * item.cantidad, 0));

  total = computed(() => {
    return Math.max(0, this.subtotal() - this.descuento());
  });

  readonly descuentosUnitarios = computed(() => {
    const cliente = this.selectedCliente();
    const conservar = this.isEditingOrder() && !this.editingCustomerRequest()
      && (cliente?.id ?? null) === (this.editingOrder()?.cliente_id ?? null);
    const originales = new Map(conservar ? this.originalCarrito().map(item => [item.orden_detalle_id, item]) : []);
    return Object.fromEntries(this.carrito().map(item => [
      item.id, this.descuentoUnitario(item, item.orden_detalle_id ? originales.get(item.orden_detalle_id) : undefined),
    ]));
  });

  readonly checkoutItems = computed(() => this.carrito().map(item => ({ ...item, descuento_unitario: this.descuentosUnitarios()[item.id] })));

  private descuentoUnitario(item: CartItem, original?: CartItem): number {
    if (original && original.producto.id === item.producto.id
      && (original.descuento_tipo ?? null) === (item.descuento_tipo ?? null)
      && (original.descuento_valor ?? null) === (item.descuento_valor ?? null)) {
      return Number(original.descuento_unitario ?? 0);
    }
    const regla = this.selectedCliente()?.descuentos?.find(descuento =>
      descuento.activo !== false && Number(descuento.producto_id) === Number(item.producto.id));
    if (!regla) return 0;
    const tipo = item.descuento_tipo ?? regla.tipo;
    const valor = Number(item.descuento_valor ?? regla.valor);
    const precio = Number(item.precio_unitario);
    if (!Number.isFinite(valor) || valor <= 0) return 0;
    return Math.min(precio, tipo === 'porcentaje' ? Math.round(precio * Math.min(valor, 100)) / 100 : valor);
  }

  visibleProductos = computed(() => {
    const query = this.productSearchQuery().trim().toLowerCase();
    const productos = query ? this.allProductos() : this.productos();

    if (!query) {
      return productos;
    }

    return productos.filter((producto) => {
      const haystack = `${producto.sku || ''} ${producto.nombre || ''} ${producto.descripcion || ''}`.toLowerCase();
      return haystack.includes(query);
    });
  });

  filteredTodayOrders = computed(() => {
    const query = this.todayOrdersSearch().trim().toLowerCase();
    const today = this.getTodayDateString();
    return this.orders().filter(orden => {
      if (this.getOrderLocalDateString(orden) !== today) return false;
      const searchable = [orden.numero_orden ?? orden.id, orden.cliente_nombre ?? '', orden.mesa?.numero ?? '', orden.estado_pago ?? '', orden.estado ?? '']
        .join(' ').toLowerCase();
      return !query || searchable.includes(query);
    });
  });

  filteredPreorders = computed(() => {
    const query = this.preordersSearch().trim().toLowerCase();
    return this.todayPreorders().filter((orden) => {
      const haystack = [
        orden.numero_orden?.toString() || orden.id.toString(),
        orden.cliente_nombre || '',
        orden.cliente_telefono || '',
        orden.mesa?.numero || '',
        orden.tipo_orden || '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return !query || haystack.includes(query);
    });
  });
  globalSearchResults = computed(() => this.productSearchQuery().trim() ? this.visibleProductos() : []);

  availableUnits(producto: Producto): number | null {
    return availableProductUnits(producto, this.modifierUsageByOption());
  }

  cartQuantityByProduct = computed(() => this.carrito().reduce((counts, item) => {
    counts[item.producto.id] = (counts[item.producto.id] || 0) + item.cantidad;
    return counts;
  }, {} as Record<number, number>));

  cartItemCount = computed(() => {
    return this.carrito().reduce((sum, item) => sum + item.cantidad, 0);
  });

  productStockById = computed<Record<number, number>>(() => {
    const stockLibre = this.baseStockByProductId();
    if (!this.isEditingOrder() || this.editingCustomerRequest()) return stockLibre;

    // El inventario de una orden registrada ya descontó sus unidades originales.
    const stockParaOrden = { ...stockLibre };
    for (const { producto, cantidad, orden_detalle_id } of this.originalCarrito()) {
      if (!orden_detalle_id || !producto.maneja_stock) continue;
      const disponible = stockParaOrden[producto.id] ?? producto.stock_disponible ?? producto.stock ?? 0;
      stockParaOrden[producto.id] = Number(disponible) + cantidad;
    }
    return stockParaOrden;
  });
  modifierUsageByOption = computed<Record<number, number>>(() => {
    return this.carrito().reduce((usage, item) => {
      (item.modificadores || []).forEach(mod => {
        usage[mod.opcion_id] = (usage[mod.opcion_id] || 0) + item.cantidad;
      });
      return usage;
    }, {} as Record<number, number>);
  });

  constructor(
    private posService: PosService, 
    private categoriaService: CategoriaService, 
    private productoService: ProductoService,
    private toastr: ToastrService,
    private route: ActivatedRoute,
    private router: Router,
    private confirmDialog: ConfirmDialogService,
    private reverb: ReverbService,
    private auth: AuthService,
    private offlineSales: OfflineSalesService,
    readonly themeService: ThemeService
  ) {
    this.fichaServicioEditada = this.route.snapshot.queryParamMap.get('numeroFicha');
    this.operationMode = this.route.snapshot.data['mode'] === 'preorden' ? 'preorden' : 'pos';
    this.posDraftOwnerId = this.operationMode === 'pos' ? this.auth.usuarioActual()?.id ?? null : null;
    this.isPhoneOrderMode = this.operationMode === 'preorden' && this.route.snapshot.queryParamMap.get('origen') === 'llamada';
    this.isServiceEditMode = this.operationMode === 'preorden' && this.route.snapshot.queryParamMap.get('origen') === 'servicio';
    effect(() => {
      const reservation = this.reservationDemand();
      const hasDemand = reservation.items.length > 0 || reservation.opciones.length > 0;
      if (this.reservationIdentityReady() && !this.isEditingOrder() && (hasDemand || this.reservationHadDemand)) {
        this.scheduleReservationSync(reservation);
      }
      this.reservationHadDemand = hasDemand;
    });
    effect(() => {
      if (!this.draftPersistenceReady() || this.isServiceEditMode || this.isEditingOrder()) return;
      this.persistCurrentDraft();
    });
  }

  private beforeUnloadHandler = (event: BeforeUnloadEvent) => {
    if (this.hasUnsavedChanges()) {
      event.preventDefault();
      event.returnValue = 'El pedido en proceso quedará guardado en este dispositivo.';
      return event.returnValue;
    }
    return undefined;
  };

  private readonly reconnectBoard = () => { this.loadOrders(); };

  ngOnInit(): void {
    window.addEventListener('tonito:reconnected', this.reconnectBoard);
    this.themeService.initialize();
    window.addEventListener('beforeunload', this.beforeUnloadHandler);
    this.initializeReservationTabIdentity();
    const usuario = this.usuarioServicioPos();
    if (this.isPhoneOrderMode && usuario) this.borradoresServicio.migrate(usuario.id);
    this.restoreSavedDraft();
    this.draftPersistenceReady.set(true);
    if (this.operationMode === 'pos') {
      void this.offlineSales.start();
      this.offlineSalesSubscription = this.offlineSales.synced.subscribe(cantidad => {
        this.toastr.success(`${cantidad} ${cantidad === 1 ? 'venta pendiente sincronizada' : 'ventas pendientes sincronizadas'}.`);
        this.refreshOrderLists(true, true);
        this.cargarCajaActual();
      });
    }
    this.reservationKeepAliveTimer = setInterval(() => {
      if (!this.reservationIdentityReady() || this.isEditingOrder()) return;
      const reservation = this.reservationItems();
      if (reservation.items.length || reservation.opciones.length) this.scheduleReservationSync(reservation);
    }, 2 * 60 * 1000);
    this.catalogUpdatesSubscription = this.reverb.escucharCanal('canal-inventario', '.ProductoActualizado').subscribe((evento: { producto?: CambioProducto }) => {
      if (evento.producto) this.aplicarCambioProducto(resolveProductoAssetUrls(evento.producto as Producto));
      const categoryId = this.selectedSubcategoryId() ?? this.selectedCategoryId() ?? undefined;
      this.cargarProductos(categoryId, true);
      if (this.globalProductsLoaded && categoryId !== undefined) this.cargarCatalogoGlobal(true);
    });
    this.stockUpdatesSubscription = this.reverb.escucharCanal('canal-inventario', '.StockActualizado').subscribe((event: { producto_id?: number | null; modificador_opcion_id?: number | null; stock?: number }) => {
      if (event.stock == null) return;
      if (event.producto_id != null) this.applyRemoteStock(event.producto_id, event.stock);
      if (event.modificador_opcion_id != null) {
        this.applyRemoteModifierStock(event.modificador_opcion_id, event.stock);
        const categoryId = this.selectedSubcategoryId() ?? this.selectedCategoryId() ?? undefined;
        this.cargarProductos(categoryId, true);
        if (this.globalProductsLoaded && categoryId !== undefined) this.cargarCatalogoGlobal(true);
      }
    });
    this.reservationUpdatesSubscription = this.reverb.escucharCanal('canal-inventario', '.ReservaStockActualizada').subscribe(() => {
      const categoryId = this.selectedSubcategoryId() ?? this.selectedCategoryId() ?? undefined;
      this.cargarProductos(categoryId, true);
      if (this.globalProductsLoaded && categoryId !== undefined) this.cargarCatalogoGlobal(true);
    });
    this.cargarCategorias();
    this.auth.me().subscribe({
      next: user => this.isCajero.set(['cajero', 'caja'].includes(normalizeAccessName(user.role?.nombre))),
    });
    if (this.operationMode === 'preorden') {
      if (!this.isPhoneOrderMode && !this.preorderDate() && !this.route.snapshot.queryParamMap.get('orderId')) {
        this.preorderDate.set(this.defaultPreorderDate());
      }
    } else {
      this.refreshOrderLists(true, true);
      this.cargarCajaActual();
      this.orderUpdatesSubscription = this.reverb.escucharCanal('canal-ordenes', '.OrdenCocinaActualizada').subscribe(() => {
        this.refreshOrderLists();
      });
      this.preorderUpdatesSubscription = this.reverb.escucharCanal('canal-ordenes', '.PreordenActualizada').subscribe(() => {
        this.refreshOrderLists();
      });
      this.cajaUpdatesSubscription = this.reverb.escucharCanal('canal-caja', '.CajaActualizada').subscribe((evento: { caja_id?: number; accion?: string }) => {
        const cajaAntes = this.cajaActual();
        this.cargarCajaActual();
        this.cargarInvitacionCaja();
        if (this.cajaModalMode() === 'gestionar' && this.isCajaModalOpen()) this.cargarUsuariosGestionCaja();
        if (cajaAntes?.puede_cerrar && cajaAntes.id === evento.caja_id && evento.accion === 'invitacion_aceptada') this.toastr.info('La solicitud de caja compartida fue aceptada.');
        if (cajaAntes?.puede_cerrar && cajaAntes.id === evento.caja_id && evento.accion === 'invitacion_rechazada') this.toastr.info('La solicitud de caja compartida fue rechazada.');
        if (cajaAntes?.puede_cerrar && cajaAntes.id === evento.caja_id && evento.accion === 'cajero_salio') this.toastr.info('Un cajero dejó la caja compartida.');
      });
      this.cargarInvitacionCaja();
    }
    
    // Verificar si viene un ID de orden para editar
    this.routeSubscription = this.route.queryParams.subscribe(params => {
      const orderId = params['orderId'];
      const isEdit = params['edit'] === 'true';
      
      if (orderId && isEdit) {
        // El producto incluido en una solicitud trae el stock físico total. No se
        // debe volver a sumar como crédito la reserva que ya pertenece a esa misma
        // solicitud, esté vencida o todavía pendiente.
        this.editingCustomerRequest.set(params['solicitudCliente'] === 'true');
        this.customerRequestShortages.set(String(params['faltantes'] || '').split('|').filter(Boolean));
        this.editingOrderSource.set('url');
        this.pendingOrderAction.set('edit');
        this.cargarOrdenExistente(parseInt(orderId));
      }
    });
  }

  ngOnDestroy(): void {
    window.removeEventListener('tonito:reconnected', this.reconnectBoard);
    if (this.esperaOrdenesTimer) clearInterval(this.esperaOrdenesTimer);
    window.removeEventListener('beforeunload', this.beforeUnloadHandler);
    this.routeSubscription?.unsubscribe();
    if (this.isServiceEditMode) this.limpiarSesionEdicionServicio();
    this.orderUpdatesSubscription?.unsubscribe();
    this.preorderUpdatesSubscription?.unsubscribe();
    this.catalogUpdatesSubscription?.unsubscribe();
    this.stockUpdatesSubscription?.unsubscribe();
    this.reservationUpdatesSubscription?.unsubscribe();
    this.cajaUpdatesSubscription?.unsubscribe();
    this.offlineSalesSubscription?.unsubscribe();
    if (this.operationMode === 'pos') this.offlineSales.stop();
    if (this.reservationTimer) clearTimeout(this.reservationTimer);
    if (this.reservationKeepAliveTimer) clearInterval(this.reservationKeepAliveTimer);
    if (this.reservationIdentityTimer) clearTimeout(this.reservationIdentityTimer);
    this.reservationIdentityChannel?.close();
    this.liberarReservas();
    if (this.productSearchTimer) clearTimeout(this.productSearchTimer);
    if (this.productAddFrame !== undefined) cancelAnimationFrame(this.productAddFrame);
  }

  cargarCajaActual(): void {
    this.posService.obtenerCajaActual().subscribe({
      next: (response) => {
        this.cajaActual.set(response.caja);
        this.resumenCaja.set(response.resumen ?? null);
      },
      error: () => {
        this.cajaActual.set(null);
        this.resumenCaja.set(null);
      },
    });
  }

  abrirModalCaja(mode: 'abrir' | 'cerrar' | 'salir'): void {
    if ((mode === 'cerrar' || mode === 'salir') && this.offlinePendingCount() > 0) {
      this.toastr.warning('Sincroniza las ventas guardadas antes de cerrar o dejar la caja.');
      this.retryOfflineSales();
      return;
    }
    this.cajaModalMode.set(mode);
    this.montoCaja.set(mode === 'cerrar' ? this.resumenCaja()?.monto_esperado?.toString() ?? '' : '');
    this.observacionCaja.set('');
    this.isCajaModalOpen.set(true);
  }

  abrirGestionCajeros(): void {
    const caja = this.cajaActual();
    if (!caja?.puede_cerrar) return;

    this.cajaModalMode.set('gestionar');
    this.isCajaModalOpen.set(true);
    this.cargarUsuariosGestionCaja();
  }

  private cargarUsuariosGestionCaja(): void {
    const caja = this.cajaActual();
    if (!caja?.puede_cerrar) return;
    this.isProcessingCaja.set(true);
    this.posService.obtenerUsuariosDisponiblesCaja(caja.id).subscribe({
      next: ({ usuarios }) => {
        this.usuariosDisponiblesCaja.set(usuarios);
        this.usuariosSeleccionadosCaja.set(usuarios.filter(usuario => ['pendiente', 'aceptada'].includes(usuario.estado_invitacion ?? '')).map(usuario => usuario.id));
        this.isProcessingCaja.set(false);
      },
      error: (err) => {
        this.isProcessingCaja.set(false);
        this.isCajaModalOpen.set(false);
        this.toastr.error(err?.error?.message || 'No se pudo cargar la lista de cajeros.');
      },
    });
  }

  alternarCajeroAutorizado(usuarioId: number, seleccionado: boolean): void {
    this.usuariosSeleccionadosCaja.update(usuarios => seleccionado
      ? [...new Set([...usuarios, usuarioId])]
      : usuarios.filter(id => id !== usuarioId));
  }

  cerrarModalCaja(): void {
    if (!this.isProcessingCaja()) {
      this.isCajaModalOpen.set(false);
    }
  }

  confirmarCaja(): void {
    if (this.cajaModalMode() === 'gestionar') {
      const caja = this.cajaActual();
      if (!caja) return;
      this.isProcessingCaja.set(true);
      this.posService.actualizarUsuariosCaja(caja.id, this.usuariosSeleccionadosCaja()).subscribe({
        next: ({ caja: cajaActualizada }) => {
          this.cajaActual.set({ ...this.cajaActual()!, ...cajaActualizada });
          this.isProcessingCaja.set(false);
          this.isCajaModalOpen.set(false);
          this.toastr.success('Accesos a la caja actualizados.');
        },
        error: (err) => {
          this.isProcessingCaja.set(false);
          this.toastr.error(err?.error?.message || 'No se pudieron actualizar los cajeros.');
        },
      });
      return;
    }

    if (this.cajaModalMode() === 'salir') {
      const caja = this.cajaActual();
      if (!caja) return;
      this.isProcessingCaja.set(true);
      this.posService.salirCajaCompartida(caja.id).subscribe({
        next: () => {
          this.isProcessingCaja.set(false);
          this.isCajaModalOpen.set(false);
          this.cargarCajaActual();
          this.toastr.success('Dejaste la caja compartida.');
        },
        error: err => { this.isProcessingCaja.set(false); this.toastr.error(err?.error?.message || 'No se pudo abandonar la caja compartida.'); },
      });
      return;
    }

    const monto = Number(this.montoCaja());
    if (!Number.isFinite(monto) || monto < 0) {
      this.toastr.error('Ingresa un monto válido para la caja.');
      return;
    }

    this.isProcessingCaja.set(true);
    const observacion = this.observacionCaja().trim();

    if (this.cajaModalMode() === 'abrir') {
      this.posService.abrirCaja({ monto_apertura: monto, observacion_apertura: observacion || undefined }).subscribe({
        next: () => {
          this.isProcessingCaja.set(false);
          this.isCajaModalOpen.set(false);
          this.cargarCajaActual();
          this.toastr.success('Caja abierta correctamente.');
        },
        error: (err) => {
          this.isProcessingCaja.set(false);
          this.toastr.error(err?.error?.message || 'No se pudo abrir la caja.');
        },
      });
      return;
    }

    const caja = this.cajaActual();
    if (!caja) {
      this.isProcessingCaja.set(false);
      this.isCajaModalOpen.set(false);
      return;
    }

    this.posService.cerrarCaja(caja.id, { monto_cierre: monto, observacion_cierre: observacion || undefined }).subscribe({
      next: (response) => {
        this.isProcessingCaja.set(false);
        this.isCajaModalOpen.set(false);
        this.cajaActual.set(null);
        this.resumenCaja.set(null);
        const diferencia = Number(response.caja.diferencia || 0);
        this.toastr.success(
          diferencia === 0 ? 'Caja cerrada sin diferencias.' : `Caja cerrada con diferencia de ${this.formatearMonto(diferencia)}.`
        );
      },
      error: (err) => {
        this.isProcessingCaja.set(false);
        this.toastr.error(err?.error?.message || 'No se pudo cerrar la caja.');
      },
    });
  }

  formatearMonto(monto: number): string {
    return formatCurrency(monto);
  }

  onBackRequested(confirmarCierreMovil = false): void {
    if (this.leaveConfirmation$ || (confirmarCierreMovil && this.mobileNavBlocked())) return;
    if (this.ventasPendientesAlSalir()) return;
    const leaveDecision = this.confirmLeave(confirmarCierreMovil);
    if (typeof leaveDecision === 'boolean') {
      if (leaveDecision) this.leavePos();
      return;
    }
    leaveDecision.subscribe(confirmed => {
      if (confirmed && !this.ventasPendientesAlSalir()) this.leavePos();
    });
  }

  private ventasPendientesAlSalir(): boolean {
    if (this.offlinePendingCount() > 0) {
      this.toastr.warning('Hay ventas guardadas pendientes. Sincronízalas antes de cerrar sesión.');
      this.retryOfflineSales();
      return true;
    }
    return false;
  }

  private cargarInvitacionCaja(): void {
    this.posService.obtenerInvitacionCaja().subscribe({ next: ({ invitacion }) => this.invitacionCaja.set(invitacion), error: () => undefined });
  }

  responderInvitacionCaja(respuesta: 'aceptar' | 'rechazar'): void {
    const invitacion = this.invitacionCaja();
    if (!invitacion) return;
    this.procesandoInvitacionCaja.set(true);
    this.posService.responderInvitacionCaja(invitacion.id, respuesta).subscribe({
      next: ({ message }) => {
        this.procesandoInvitacionCaja.set(false);
        this.invitacionCaja.set(null);
        if (respuesta === 'aceptar') {
          this.isCajaModalOpen.set(false);
          this.cargarCajaActual();
          this.toastr.success(message || 'Ahora trabajas con la caja compartida.');
        } else this.toastr.info(message || 'Solicitud rechazada.');
      },
      error: err => { this.procesandoInvitacionCaja.set(false); this.toastr.error(err?.error?.message || 'No se pudo responder la solicitud.'); },
    });
  }

  private leavePos(): void {
    if (this.isCajero()) {
      this.leaveAlreadyConfirmed = true;
      this.draftPersistenceReady.set(false);
      if (this.operationMode === 'pos' && !this.isEditingOrder() && !this.route.snapshot.queryParamMap.get('orderId')) {
        this.discardSavedDraft();
      }
      this.liberarReservas();
      this.auth.logout().subscribe({ error: () => undefined });
      return;
    }
    this.navigateBack();
  }

  navegarDesdePosServicio(destino: PestanaServicioMovil): void {
    if (this.navegacionPosServicioBloqueada()) return;
    if (destino === 'pos') {
      if (this.isServiceEditMode) this.retomarBorradorServicio();
      return;
    }
    void this.router.navigate(['/servicio'], { queryParams: this.parametrosVueltaServicio(destino) });
  }

  retomarBorradorServicio(): void {
    if (this.navegacionPosServicioBloqueada() || this.isPhoneOrderMode) return;
    void this.router.navigate(['/preordenes/nueva'], {
      queryParams: { origen: 'llamada' },
      state: { deliveryHabilitado: this.deliveryServicioHabilitado },
    });
  }

  private parametrosVueltaServicio(destino?: VistaServicioMovil) {
    const params = this.route.snapshot.queryParamMap;
    const vista = destino ?? vistaServicioMovil(params.get('volver'));
    return {
      vista: vista === 'mis-fichas' ? null : vista,
      fecha: params.get('fecha'),
      fichaEditada: this.isServiceEditMode && (!destino || vista === vistaServicioMovil(params.get('volver'))) ? params.get('ficha') : null,
    };
  }

  confirmLeave(cerrarSesion = false) {
    if (this.leaveAlreadyConfirmed) return true;
    if (this.isServiceEditMode || (this.isPhoneOrderMode && this.usuarioServicioPos())) {
      if (this.navegacionPosServicioBloqueada()) return false;
      if (this.isPhoneOrderMode) {
        this.persistCurrentDraft();
        return true;
      }
      if (!this.isEditingOrder() || !this.hasOrderEditsForUpdate()) return true;
    } else if (!cerrarSesion && !this.hasUnsavedChanges()) return true;

    if (this.leaveConfirmation$) return this.leaveConfirmation$;
    this.leaveConfirmation$ = this.confirmDialog.confirm({
      title: cerrarSesion ? '¿Cerrar sesión?' : this.isServiceEditMode ? '¿Descartar cambios en la ficha?' : '¿Abandonar pedido?',
      message: this.isServiceEditMode ? 'Se descartan los cambios de esta edición.'
        : cerrarSesion && !this.hasUnsavedChanges() ? 'Saldrás de tu cuenta. Esto no cierra el turno de Caja.'
        : 'Tienes un pedido en proceso. Si sales ahora, se perderán todos los productos y cambios sin guardar.',
      confirmText: cerrarSesion ? 'Cerrar sesión' : this.isServiceEditMode ? 'Descartar cambios' : 'Abandonar pedido',
      cancelText: this.isServiceEditMode ? 'Seguir editando' : undefined,
      confirmColor: 'danger',
    }).pipe(
      finalize(() => { this.leaveConfirmation$ = undefined; }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.leaveConfirmation$;
  }

  private navigateBack(): void {
    // El guard de la ruta se ejecuta también en esta navegación. Conservamos la
    // decisión ya aprobada para no mostrar el mismo diálogo una segunda vez.
    this.leaveAlreadyConfirmed = true;
    this.liberarReservas();
    if (this.isServiceEditMode) this.limpiarSesionEdicionServicio();
    this.router.navigate([this.operationMode === 'preorden' ? '/servicio' : '/app/pedidos'],
      { queryParams: this.isServiceEditMode ? this.parametrosVueltaServicio() : undefined })
      .then(navigated => {
        if (!navigated) this.leaveAlreadyConfirmed = false;
      });
  }

  onSaveOrderEditsRequested(): void {
    if (this.stopIfInactiveProducts()) return;
    const orderId = this.editingOrderId();
    const volverASolicitudes = this.route.snapshot.queryParamMap.get('solicitudCliente') === 'true';
    const volverAServicio = this.isServiceEditMode;
    if (!this.isEditingOrder() || !orderId) {
      return;
    }

    if (!this.selectedCliente() && !volverAServicio) {
      const message = 'Asigna un cliente antes de guardar los cambios de la orden.';
      this.error.set(message);
      this.toastr.error(message);
      this.searchFocusTarget.set('client');
      return;
    }

    // Construir payload según OrderPayload
    const itemsPayload = this.carrito().map((item) => ({
      producto_id: item.producto.id,
      combinacion_id: item.combinacion_id,
      cantidad: item.cantidad,
      precio_unitario: item.precio_unitario,
      nota: item.nota?.trim() || null,
      modificadores: (item.modificadores || []).map((m: CartItemModificador) => ({
        modificador_opcion_id: m.opcion_id,
        precio_extra: m.precio_extra,
      })),
    }));

    const order: Order = {
      id: orderId,
      items: this.carrito(),
      subtotal: this.subtotal(),
      total: this.total(),
      cliente_id: this.selectedCliente()?.id ?? null,
      cliente_nombre: this.selectedCliente()?.nombre ?? null,
      cliente_telefono: this.selectedCliente()?.telefono ?? null,
      tipo_orden: this.orderType(),
      mesa_id: this.selectedMesa()?.id ?? null,
      fecha_orden: this.orderDate() ?? null,
      fecha_programada: this.preorderDate() ?? null,
      tipo_flujo: this.preorderDate() ? 'preorden' : 'normal',
      observaciones: this.orderComment().trim() || null,
    };

    const payload = this.posService.mapOrderToPayload(order);

    this.isProcessingCheckout.set(true);
    this.posService.actualizarOrden(orderId, payload, this.expectedOrderVersion()).subscribe({
      next: () => {
        this.toastr.success('Orden actualizada correctamente');
        if (volverAServicio) {
          this.leaveAlreadyConfirmed = true;
          this.finalizarVenta(false);
          this.limpiarSesionEdicionServicio();
          this.router.navigate(['/servicio'], { queryParams: this.parametrosVueltaServicio() })
            .then(navigated => {
              if (!navigated) this.leaveAlreadyConfirmed = false;
            });
          return;
        }
        if (volverASolicitudes) {
          this.leaveAlreadyConfirmed = true;
          this.finalizarVenta(false);
          this.router.navigate(['/servicio'], { queryParams: { solicitudes: 'true' } })
            .then(navigated => {
              if (!navigated) this.leaveAlreadyConfirmed = false;
            });
          return;
        }
        this.finalizarVenta();
      },
      error: (err) => {
        if (this.handleOrderVersionConflict(err, orderId)) return;
        const message = err?.error?.message || err?.error?.error || 'No se pudo guardar los cambios de la orden';
        this.error.set(message);
        this.toastr.error(message);
        this.isProcessingCheckout.set(false);
      },
      complete: () => {
        this.isProcessingCheckout.set(false);
      },
    });
  }

  private cargarOrdenExistente(orderId: number, afterLoaded?: () => void): void {
  this.posService.obtenerOrdenPorId(orderId).subscribe({
    next: (response: any) => {
      const orden = response?.orden;
      if (!orden) {
        this.toastr.error('No se encontró la información de la orden');
        return;
      }
      const editandoSolicitudCliente = this.route.snapshot.queryParamMap.get('solicitudCliente') === 'true';
      if (orden.estado === 'cancelado' && !editandoSolicitudCliente) {
        this.toastr.warning('Esta orden fue cancelada y no puede editarse ni cobrarse nuevamente.');
        return;
      }

      this.editingOrder.set(orden);
      this.cartPanelResetVersion.update(version => version + 1);
      this.editingOrderId.set(orderId);
      this.isEditingOrder.set(true);
      this.orderType.set((orden.tipo_orden as any) || 'dine-in');
      this.orderDate.set(this.normalizeOrderDate(orden.fecha_orden));
      this.preorderDate.set(normalizePreorderTime(orden.fecha_programada));
      this.orderComment.set(normalizeOrderComment(orden.observaciones, orden.cliente_nombre ?? orden.cliente?.nombre));
      
      // Cargar cliente y mesa si existen
      const clienteSeleccionado: ClienteSearch | null = orden.cliente
        ? { id: orden.cliente_id, nombre: orden.cliente?.nombre || orden.cliente_nombre || '', telefono: orden.cliente?.telefono, descuentos: orden.cliente?.descuentos ?? [] }
        : orden.cliente_id
        ? { id: orden.cliente_id, nombre: orden.cliente_nombre || '', descuentos: [] }
        : null;
      this.selectedCliente.set(clienteSeleccionado);

      if (orden.mesa) {
        this.selectedMesa.set({
          id: orden.mesa.id,
          numero: orden.mesa.numero || '',
          capacidad: orden.mesa.capacidad || 0,
          estado: orden.mesa.estado || 'ocupada',
        });
      } else if (orden.mesa_id) {
        this.selectedMesa.set({ id: orden.mesa_id, numero: '', capacidad: 0, estado: 'ocupada' });
      }

      // CORRECCIÓN 1: Cambiamos 'orden.items' por 'orden.detalles' que es el nombre real en tu JSON
      const detallesOriginales = orden.detalles || [];

      // Reconstruir carrito desde los detalles de la orden
      const items: CartItem[] = detallesOriginales.map((item: any, index: number) => {
        // Aseguramos que el precio base sea numérico
        const precioUnitarioNum = parseFloat(item.precio_unitario || '0');
        
        // CORRECCIÓN 2: Cambiamos 'item.modificadores' por 'item.opciones' que viene de Laravel
        const opcionesModificadores = item.opciones || [];

        const modificadoresMapeados = opcionesModificadores.map((opc: any) => {
          // Buscamos el objeto de la opción real que viene anidado en tu relación
          const opcionCatalogo = opc.modificador_opcion || opc.modificador_o_pcion || {};
          
          return {
            // Buscamos el id del grupo, si no viene de Laravel lo dejamos en 0 o el valor del catálogo
            modificador_id: opcionCatalogo.modificador_id || 0, 
            opcion_id: opc.modificador_opcion_id,
            opcion_nombre: opcionCatalogo.nombre || 'Adicional',
            precio_extra: parseFloat(opc.precio_extra || '0')
          };
        });

        // Calculamos el subtotal real de esta línea del carrito de forma matemática limpia
        const totalExtras = modificadoresMapeados.reduce((sum: number, m: any) => sum + m.precio_extra, 0);
        const subtotalLinea = (precioUnitarioNum + totalExtras) * item.cantidad;

        const producto = item.producto || {};
        const productoConModificadores = {
          ...producto,
          modificadores: producto.modificadores || producto.modificadores_estructurados || []
        };

        return {
          id: Date.now() + index, // ID único para el control de listas de Angular
          producto: productoConModificadores,
          cantidad: item.cantidad,
          precio_unitario: precioUnitarioNum,
          descuento_tipo: item.descuento_tipo ?? null,
          descuento_valor: item.descuento_valor != null ? Number(item.descuento_valor) : null,
          descuento_unitario: Number(item.descuento_unitario || 0),
          subtotal: subtotalLinea,
          modificadores: modificadoresMapeados,
          orden_detalle_id: item.id,
          combinacion_id: item.producto_combinacion_id ?? undefined,
          combinacion_nombre: item.combinacion_nombre ?? undefined,
          nota: item.nota || '',
          destino_entrega: item.destino_entrega || (orden.tipo_orden === 'dine-in' ? 'mesa' : orden.tipo_orden === 'delivery' ? 'delivery' : 'llevar'),
        };
      });

      // Inyectamos los platos reconstruidos directamente en el Signal del carrito
      const itemsUnidos = this.mergeDuplicateCartItems(items);
      this.carrito.set(itemsUnidos);
      // Guardar copia del carrito original para poder deshacer cambios
      this.originalCarrito.set(JSON.parse(JSON.stringify(itemsUnidos)));
      this.deletedItems.set([]);
      this.isRefundMode.set(false);
      this.productos.set(this.syncProductosConCarrito(this.productos()));
      this.allProductos.set(this.syncProductosConCarrito(this.allProductos()));
      if (this.pendingOrderAction() === 'pay') {
        this.isCheckoutModalOpen.set(true);
      }
      this.pendingOrderAction.set(null);
      afterLoaded?.();
    },
    error: (err) => {
      this.toastr.error('Error al cargar la orden');
      this.isEditingOrder.set(false);
      this.editingOrderId.set(null);
    }
  });
}

  private cargarCategorias(): void {
    this.isLoadingCategorias.set(true);
    this.categoriaService.listarCategorias().subscribe({
      next: (categorias) => {
        this.categorias.set(categorias);
        this.isLoadingCategorias.set(false);
      },
      error: (err) => {
        this.error.set('Error al cargar categorías');
        this.toastr.error('Error al cargar categorías');
        this.isLoadingCategorias.set(false);
      },
    });
  }
  
  private cargarProductos(categoriaId?: number, silenciosa = false): void {
    if (!silenciosa) this.isLoadingProductos.set(true);
    this.productoService.listarProductos(categoriaId, this.reservationSessionId).subscribe({
      next: (productos) => {
        this.refreshCartProductCatalog(productos);
        const baseStocks = productos.reduce<Record<number, number>>((acc, producto) => {
          acc[producto.id] = producto.maneja_stock ? Math.max(0, producto.stock_disponible ?? producto.stock ?? 0) : Number.MAX_SAFE_INTEGER;
          return acc;
        }, {});

        const mergedStocks = { ...this.baseStockByProductId(), ...baseStocks };
        this.baseStockByProductId.set(mergedStocks);
        this.productos.set(this.syncProductosConCarrito(productos));
        // La carga inicial ya contiene el catálogo completo. Reutilizarla evita
        // una segunda solicitud idéntica sólo para el buscador global.
        if (categoriaId === undefined) {
          this.allProductos.set(this.syncProductosConCarrito(productos));
          this.globalProductsLoaded = true;
          this.globalProductLoadCallbacks.splice(0).forEach(callback => callback());
        }
        if (!silenciosa) this.isLoadingProductos.set(false);
        this.error.set(null);
      },
      error: (err) => {
        if (!silenciosa) {
          this.error.set('Error al cargar productos');
          this.toastr.error('Error al cargar productos');
          this.isLoadingProductos.set(false);
        }
      },
    });
  }

  onCategorySelected(categoryId: number | null): void {
    this.selectedCategoryId.set(categoryId);
    this.selectedSubcategoryId.set(null);
    this.cargarProductos(categoryId || undefined);
  }

  onSubcategorySelected(subcategoryId: number | null): void {
    this.selectedSubcategoryId.set(subcategoryId);
    if (subcategoryId === null) {
      return;
    }
    this.cargarProductos(subcategoryId || undefined);
  }

  onProductAdded(producto: Producto): void {
    if (!producto.activo) { this.toastr.warning(producto.nombre + ' está desactivado.'); return; }
    const cantidadEnCarrito = this.carrito()
      .filter(item => item.producto.id === producto.id)
      .reduce((total, item) => total + item.cantidad, 0);
    const pendiente = this.pendingProductAdds.get(producto.id)?.cantidad ?? 0;
    const stockBase = this.productStockById()[producto.id] ?? producto.stock ?? 0;
    // Reservamos el stock antes del siguiente cuadro para que una ráfaga de clics
    // no pueda agregar más unidades de las disponibles.
    if (producto.maneja_stock && cantidadEnCarrito + pendiente >= stockBase) return;

    this.pendingProductAdds.set(producto.id, { producto, cantidad: pendiente + 1 });
    if (this.productAddFrame !== undefined) return;

    this.productAddFrame = requestAnimationFrame(() => this.flushPendingProductAdds());
  }

  private flushPendingProductAdds(): void {
    this.productAddFrame = undefined;
    const additions = [...this.pendingProductAdds.values()];
    this.pendingProductAdds.clear();
    if (!additions.length) return;

    const carrito = [...this.carrito()];
    const stockDeltas = new Map<number, number>();
    let itemPendingModifierSelection: CartItem | null = null;
    let pendingModifierMessage: string | null = null;

    for (const { producto, cantidad } of additions) {
      if (!producto.activo) continue;
      const modifierProblem = this.getDefaultModifierStockProblem(producto, cantidad);
      const existingItem = !modifierProblem
        ? carrito.find(item => item.producto.id === producto.id && !item.isModifierVariant && !item.orden_detalle_id)
        : undefined;
      if (existingItem) {
        existingItem.cantidad += cantidad;
        const extras = (existingItem.modificadores || []).reduce(
          (sum, mod) => sum + parseFloat(mod.precio_extra.toString()), 0
        );
        existingItem.subtotal = existingItem.cantidad * (existingItem.precio_unitario + extras);
      } else {
        const modificadores = modifierProblem
          ? this.getAvailableDefaultModifiers(producto, cantidad)
          : this.getDefaultModifiers(producto);
        const precio = parseFloat(producto.precio.toString());
        const extras = modificadores.reduce((sum, mod) => sum + parseFloat(mod.precio_extra.toString()), 0);
        const newItem: CartItem = {
          id: Date.now() + Math.floor(Math.random() * 100000),
          producto,
          cantidad,
          precio_unitario: precio,
          subtotal: (precio + extras) * cantidad,
          modificadores,
          ...this.combinationFields(producto, modificadores),
          isModifierVariant: !!modifierProblem,
          requiresModifierSelection: !!modifierProblem,
          destino_entrega: this.orderType() === 'dine-in' ? 'mesa' : this.orderType() === 'delivery' ? 'delivery' : 'llevar',
        };
        carrito.push(newItem);
        if (modifierProblem && !itemPendingModifierSelection) {
          itemPendingModifierSelection = newItem;
          pendingModifierMessage = modifierProblem;
        }
      }

      if (producto.maneja_stock) {
        stockDeltas.set(producto.id, (stockDeltas.get(producto.id) ?? 0) - cantidad);
      }
    }

    this.carrito.set(this.mergeDuplicateCartItems(carrito));
    this.updateProductStocks(stockDeltas);
    if (itemPendingModifierSelection) {
      const pendingId = itemPendingModifierSelection.id;
      this.toastr.info(pendingModifierMessage || 'Elige las opciones disponibles para completar el producto.');
      requestAnimationFrame(() => {
        const item = this.carrito().find(cartItem => cartItem.id === pendingId);
        if (item) this.cartPanel?.openModifierModal(item);
      });
    }
  }

  private getDefaultModifiers(producto: Producto): CartItemModificador[] {
    const modificadores: CartItemModificador[] = [];
    const combinacionPredeterminada = (producto.combinaciones ?? []).find(combinacion => combinacion.activo && combinacion.predeterminada);
    const idsCombinacion = combinacionPredeterminada
      ? new Set((combinacionPredeterminada.opciones ?? []).map(opcion => opcion.id))
      : null;
    (producto.modificadores || []).forEach(grupo => {
      const usaCombinacion = idsCombinacion && grupo.nombre.trim().toLowerCase() === 'guarniciones';
      grupo.opciones?.forEach(opcion => {
        if ((usaCombinacion ? idsCombinacion.has(opcion.id) : opcion.predeterminado) && opcion.activo !== false) {
          modificadores.push({
            modificador_id: grupo.id,
            opcion_id: opcion.id,
            opcion_nombre: opcion.nombre,
            precio_extra: parseFloat(opcion.precio_extra.toString()),
          });
        }
      });
    });
    return modificadores;
  }

  private getAvailableDefaultModifiers(producto: Producto, quantity: number): CartItemModificador[] {
    return this.getDefaultModifiers(producto).filter(mod => {
      const option = this.modifierOption(producto, mod.opcion_id);
      if (!option || option.stock_disponible == null) return true;
      const capacity = this.effectiveModifierStock(mod.opcion_id, Number(option.stock_disponible));
      return this.cartModifierUsage(mod.opcion_id) + quantity <= capacity;
    });
  }

  private modifierOption(producto: Producto, opcionId: number): any | undefined {
    return (producto.modificadores || []).flatMap(group => group.opciones || []).find(option => option.id === opcionId);
  }

  private cartModifierUsage(opcionId: number): number {
    return this.carrito().reduce((total, item) => total + (item.modificadores || []).filter(mod => mod.opcion_id === opcionId).length * item.cantidad, 0);
  }

  private effectiveModifierStock(opcionId: number, available: number): number {
    return available + (this.originalModifierStockCredits()[opcionId] || 0);
  }

  private getDefaultModifierStockProblem(producto: Producto, pendingQuantity: number): string | null {
    const counts = new Map<number, number>();
    const predeterminados = this.getDefaultModifiers(producto);
    predeterminados.forEach(mod => counts.set(mod.opcion_id, (counts.get(mod.opcion_id) || 0) + 1));
    for (const [opcionId, count] of counts) {
      const option = this.modifierOption(producto, opcionId);
      if (!option || option.stock_disponible == null) continue;
      const projected = this.cartModifierUsage(opcionId) + count * pendingQuantity;
      const effectiveStock = this.effectiveModifierStock(opcionId, Number(option.stock_disponible));
      if (projected > effectiveStock) return `No puedes agregar más ${producto.nombre}: esta orden puede usar hasta ${effectiveStock} unidades de ${option.nombre} y el carrito usaría ${projected}.`;
    }
    for (const group of producto.modificadores || []) {
      const defaults = predeterminados.filter(mod => mod.modificador_id === group.id);
      if (group.cantidad_requerida != null && !group.cantidad_es_maxima && defaults.length !== Number(group.cantidad_requerida)) {
        return `${producto.nombre} necesita exactamente ${group.cantidad_requerida} en “${group.nombre}”. Elige las opciones disponibles.`;
      }
      if (group.cantidad_requerida == null && group.requerido && defaults.length === 0) {
        return `${producto.nombre} necesita una opción en “${group.nombre}”. Elige una disponible.`;
      }
    }
    return null;
  }

  private getItemModifierStockProblem(item: CartItem, nextQuantity: number): string | null {
    const counts = new Map<number, number>();
    (item.modificadores || []).forEach(mod => counts.set(mod.opcion_id, (counts.get(mod.opcion_id) || 0) + 1));
    for (const [opcionId, count] of counts) {
      const option = this.modifierOption(item.producto, opcionId);
      if (!option || option.stock_disponible == null) continue;
      const projected = this.cartModifierUsage(opcionId) - count * item.cantidad + count * nextQuantity;
      const effectiveStock = this.effectiveModifierStock(opcionId, Number(option.stock_disponible));
      if (projected > effectiveStock) return `Esta orden puede usar hasta ${effectiveStock} unidades de ${option.nombre}; el carrito usaría ${projected}.`;
    }
    return null;
  }

  private getCartModifierStockProblem(items: CartItem[] = this.carrito()): string | null {
    const usage = new Map<number, { name: string; available: number; required: number }>();

    items.forEach(item => {
      (item.modificadores || []).forEach(modifier => {
        const option = this.modifierOption(item.producto, modifier.opcion_id);
        if (!option || option.stock_disponible == null) return;

        const current = usage.get(modifier.opcion_id) || {
          name: option.nombre,
          available: this.effectiveModifierStock(modifier.opcion_id, Number(option.stock_disponible)),
          required: 0,
        };
        current.required += item.cantidad;
        usage.set(modifier.opcion_id, current);
      });
    });

    for (const stock of usage.values()) {
      if (stock.required > stock.available) {
        return `Stock insuficiente de ${stock.name}: hay ${stock.available} disponibles y el carrito necesita ${stock.required}.`;
      }
    }

    return null;
  }

  private stopIfModifierStockIsInsufficient(): boolean {
    if (this.stopIfInactiveProducts()) return true;
    const selectionProblem = this.carrito().filter(item => !item.orden_detalle_id).map(item => {
      const groups = item.producto.modificadores || [];
      const activeProductOptions = new Set(groups.flatMap(group => (group.opciones || []).filter(option => option.activo !== false).map(option => option.id)));
      if ((item.modificadores || []).some(mod => !activeProductOptions.has(mod.opcion_id))) {
        return `${item.producto.nombre}: una opción fue desactivada. Elige otra antes de continuar.`;
      }
      for (const group of groups) {
        const activeIds = new Set((group.opciones || []).filter(option => option.activo !== false).map(option => option.id));
        const selected = (item.modificadores || []).filter(mod => mod.modificador_id === group.id);
        if (selected.some(mod => !activeIds.has(mod.opcion_id))) return `${item.producto.nombre}: una opción de “${group.nombre}” fue desactivada. Elige otra.`;
        if (group.cantidad_requerida != null) {
          const limit = Number(group.cantidad_requerida);
          if (group.cantidad_es_maxima ? selected.length > limit : selected.length !== limit) {
            return `${item.producto.nombre}: debes elegir ${group.cantidad_es_maxima ? 'hasta' : 'exactamente'} ${limit} en “${group.nombre}”.`;
          }
        } else if (group.requerido && selected.length === 0) return `${item.producto.nombre}: elige una opción en “${group.nombre}”.`;
      }
      return null;
    }).find((problem): problem is string => !!problem);
    const problem = selectionProblem || this.getCartModifierStockProblem();
    if (!problem) return false;

    this.error.set(problem);
    this.toastr.error(problem, 'Revisa las presas seleccionadas');
    return true;
  }

  onQuantityChanged(data: { itemId: number; cantidad: number }): void {
    const carrito = this.carrito();
    const item = carrito.find((i) => i.id === data.itemId);
    if (item) {
      if (item.orden_detalle_id && data.cantidad > item.cantidad) {
        const problema = this.getItemModifierStockProblem(item, data.cantidad);
        if (problema) { this.toastr.warning(problema); return; }
        if (!item.producto.activo) { this.toastr.warning(item.producto.nombre + ' está desactivado.'); return; }
        const cantidad = data.cantidad - item.cantidad;
        const nuevo = {
          ...item, id: Date.now(), orden_detalle_id: undefined, cantidad, precio_unitario: Number(item.producto.precio),
          descuento_tipo: null, descuento_valor: null, descuento_unitario: 0,
        };
        this.carrito.set(this.mergeDuplicateCartItems([...carrito, ...sincronizarProductoCarrito([nuevo], item.producto)]));
        if (item.producto.maneja_stock) this.updateProductStock(item.producto.id, -cantidad);
        return;
      }
      const previousQuantity = item.cantidad;
      const nextQuantity = data.cantidad;
      if (nextQuantity > previousQuantity) {
        const problem = this.getItemModifierStockProblem(item, nextQuantity);
        if (problem) { this.toastr.warning(problem); return; }
      }
      const delta = previousQuantity - nextQuantity;
      item.cantidad = nextQuantity;

      if (item.producto?.maneja_stock) {
        this.updateProductStock(item.producto.id, delta);
      }

      const modificadoresExtra = (item.modificadores || []).reduce(
        (sum, mod) => sum + parseFloat(mod.precio_extra.toString()),
        0
      );
      item.subtotal = item.cantidad * (item.precio_unitario + modificadoresExtra);
      this.carrito.set(this.mergeDuplicateCartItems(carrito));

      // En modo edición, si se disminuye cantidad, registrar las unidades removidas para devolución
      // SOLO si el item viene de la BD (tiene orden_detalle_id)
      if (this.isEditingOrder() && this.editingOrderId() && delta > 0 && item.orden_detalle_id) {
        // Crear un item parcial con la cantidad removida
        const removedItem: CartItem = {
          ...item,
          id: item.orden_detalle_id || Date.now(), // Usar orden_detalle_id como ID
          cantidad: delta,
          subtotal: (item.precio_unitario + modificadoresExtra) * delta,
        };
        
        this.deletedItems.set([...(this.deletedItems() || []), removedItem]);
        // refundAmount se actualiza automáticamente via computed
      }
    }
  }

  onItemRemoved(itemId: number): void {
    const carrito = this.carrito();
    const item = carrito.find((currentItem) => currentItem.id === itemId);
    if (!item) return;

    if (item?.producto?.maneja_stock) {
      this.updateProductStock(item.producto.id, item.cantidad);
    }

    const nextCarrito = carrito.filter((c) => c.id !== itemId);
    this.carrito.set(nextCarrito);

    // En modo edición, registrar item para devolución SOLO si viene de la BD (tiene orden_detalle_id)
    if (this.isEditingOrder() && this.editingOrderId() && item.orden_detalle_id) {
      this.deletedItems.set([...(this.deletedItems() || []), item]);
      // refundAmount se actualiza automáticamente via computed
    }
  }

  onItemModifiersChanged(data: { itemId: number; modificadores: CartItemModificador[]; combinacion_id?: number; combinacion_nombre?: string }): void {
    const carrito = this.carrito();
    const item = carrito.find((i) => i.id === data.itemId);

    if (item) {
      const modificadoresExtra = data.modificadores.reduce(
      (sum, mod) => sum + parseFloat(mod.precio_extra.toString()), 
      0
    );
      item.modificadores = data.modificadores.map(mod => ({
        ...mod,
        precio_extra: parseFloat(mod.precio_extra.toString())
      }));
      item.combinacion_id = data.combinacion_id;
      item.combinacion_nombre = data.combinacion_nombre;
      const precioBase = parseFloat(item.precio_unitario.toString());
      item.subtotal = (precioBase + modificadoresExtra) * item.cantidad;
      this.carrito.set(this.mergeDuplicateCartItems(carrito));
    }
  }

  onModifierBatchApplied(data: { itemId: number; quantity: number; modificadores: CartItemModificador[]; combinacion_id?: number; combinacion_nombre?: string }): void {
    const carrito = this.carrito();
    const parentItem = carrito.find((item) => item.id === data.itemId);

    if (!parentItem || data.quantity <= 0) {
      return;
    }

    const precioBase = parseFloat(parentItem.precio_unitario.toString());
    const parentExtras = (parentItem.modificadores || []).reduce(
      (sum, mod) => sum + parseFloat(mod.precio_extra.toString()),
      0
    );
    const modificadoresExtra = data.modificadores.reduce(
      (sum, mod) => sum + parseFloat(mod.precio_extra.toString()),
      0
    );
    const remainingQuantity = Math.max(0, parentItem.cantidad - data.quantity);

    this.updateProductStock(parentItem.producto.id, -data.quantity);

    const variantItem: CartItem = {
      id: Date.now() + Math.floor(Math.random() * 100000),
      producto: parentItem.producto,
      cantidad: data.quantity,
      precio_unitario: precioBase,
      subtotal: (precioBase + modificadoresExtra) * data.quantity,
      modificadores: data.modificadores.map((mod) => ({
        ...mod,
        precio_extra: parseFloat(mod.precio_extra.toString()),
      })),
      combinacion_id: data.combinacion_id,
      combinacion_nombre: data.combinacion_nombre,
      nota: parentItem.nota || '',
      isModifierVariant: true,
      parentItemId: parentItem.id,
    };

    const nextCarrito = [...carrito];
    const parentIndex = nextCarrito.findIndex((item) => item.id === parentItem.id);

    if (parentIndex >= 0) {
      if (remainingQuantity <= 0) {
        nextCarrito.splice(parentIndex, 1);
      } else {
        nextCarrito[parentIndex] = {
          ...parentItem,
          cantidad: remainingQuantity,
          subtotal: (precioBase + parentExtras) * remainingQuantity,
        };
      }
    }

    const insertIndex = parentIndex >= 0 ? parentIndex + (remainingQuantity > 0 ? 1 : 0) : nextCarrito.length;
    nextCarrito.splice(insertIndex, 0, variantItem);

    this.carrito.set(this.mergeDuplicateCartItems(nextCarrito));
  }

  onModifierModalClosed(event?: { itemId: number; completed: boolean }): void {
    if (event && !event.completed) {
      this.carrito.update(items => items.filter(item => item.id !== event.itemId || !item.requiresModifierSelection));
    }
    this.carrito.set(this.mergeDuplicateCartItems(this.carrito()));
  }

  private mergeDuplicateCartItems(items: CartItem[]): CartItem[] {
    const merged: CartItem[] = [];
    const seen = new Map<string, CartItem>();

    items.forEach((item) => {
      const key = [
        item.orden_detalle_id ?? 'nuevo',
        item.producto?.id,
        Number(item.precio_unitario ?? 0).toFixed(2),
        item.descuento_tipo ?? '',
        Number(item.descuento_valor ?? 0).toFixed(2),
        item.nota?.trim() || '',
        item.combinacion_id ?? '',
        item.combinacion_nombre ?? '',
        item.destino_entrega ?? 'mesa',
        (item.modificadores || [])
          .map((mod) => `${mod.modificador_id}:${mod.opcion_id}:${Number(mod.precio_extra ?? 0).toFixed(2)}`)
          .sort()
          .join('|'),
      ].join('::');

      const existing = seen.get(key);
      if (existing) {
        existing.cantidad += item.cantidad;
        if (!existing.orden_detalle_id && item.orden_detalle_id) {
          existing.orden_detalle_id = item.orden_detalle_id;
        }
        existing.isModifierVariant = !!existing.isModifierVariant && !!item.isModifierVariant;
        if (!existing.isModifierVariant) {
          existing.parentItemId = undefined;
        }
        const extras = (existing.modificadores || []).reduce(
          (sum, mod) => sum + Number(mod.precio_extra ?? 0),
          0,
        );
        existing.subtotal = existing.cantidad * (Number(existing.precio_unitario) + extras);
        return;
      }

      const clonedItem: CartItem = {
        ...item,
        modificadores: (item.modificadores || []).map((mod) => ({ ...mod })),
      };
      const extras = (clonedItem.modificadores || []).reduce((sum, mod) => sum + Number(mod.precio_extra ?? 0), 0);
      clonedItem.subtotal = clonedItem.cantidad * (Number(clonedItem.precio_unitario) + extras);
      seen.set(key, clonedItem);
      merged.push(clonedItem);
    });

    return merged;
  }

  onOrderTypeChanged(tipoOrden: 'dine-in' | 'to-go' | 'delivery'): void {
    this.orderType.set(tipoOrden);
    if (tipoOrden !== 'dine-in') {
      this.selectedMesa.set(null);
      const destino = tipoOrden === 'delivery' ? 'delivery' : 'llevar';
      this.carrito.update(items => items.map(item => ({ ...item, destino_entrega: destino })));
    } else {
      this.carrito.update(items => items.map(item => ({ ...item, destino_entrega: 'mesa' })));
    }
  }

  onItemDestinationChanged(data: { itemId: number; destino: 'mesa' | 'llevar' | 'delivery'; cantidad: number }): void {
    this.carrito.update(items => {
      const sourceIndex = items.findIndex(item => item.id === data.itemId);
      if (sourceIndex < 0) return items;

      const source = items[sourceIndex];
      const cantidad = Math.min(Math.max(1, data.cantidad), source.cantidad);
      const unitPrice = Number(source.precio_unitario)
        + (source.modificadores || []).reduce((total, mod) => total + Number(mod.precio_extra || 0), 0);
      const next = [...items];

      if (cantidad === source.cantidad) {
        next[sourceIndex] = { ...source, destino_entrega: data.destino };
      } else {
        next[sourceIndex] = {
          ...source,
          cantidad: source.cantidad - cantidad,
          subtotal: unitPrice * (source.cantidad - cantidad),
        };
        next.splice(sourceIndex + 1, 0, {
          ...source,
          id: Date.now() + Math.floor(Math.random() * 100000),
          orden_detalle_id: undefined,
          cantidad,
          subtotal: unitPrice * cantidad,
          destino_entrega: data.destino,
          modificadores: (source.modificadores || []).map(mod => ({ ...mod })),
        });
      }

      return this.mergeDuplicateCartItems(next);
    });
    this.sincronizarTipoDesdeCarrito();
  }

  private sincronizarTipoDesdeCarrito(): void {
    const items = this.carrito();
    if (!items.length) return;
    const predeterminado = this.orderType() === 'delivery' ? 'delivery'
      : this.orderType() === 'to-go' ? 'llevar' : 'mesa';
    const destinos = new Set(items.map(item => item.destino_entrega ?? predeterminado));
    if (destinos.size !== 1) return;
    const destino = [...destinos][0];
    const tipo = destino === 'mesa' ? 'dine-in' : destino === 'llevar' ? 'to-go' : 'delivery';
    this.orderType.set(tipo);
    if (tipo !== 'dine-in') this.selectedMesa.set(null);
  }

  private resetCurrentOrderState(): void {
    this.discardSavedDraft();
    this.carrito.set([]);
    this.selectedMesa.set(null);
    this.orderDate.set(null);
    this.preorderDate.set(null);
    this.orderComment.set('');
    this.orderType.set('dine-in');
    this.isEditingOrder.set(false);
    this.editingOrderId.set(null);
    this.editingOrderSource.set(null);
    this.pendingOrderAction.set(null);
    this.editingOrder.set(null);
  }

  onClienteSelected(cliente: ClienteSearch | null): void {
    const currentClienteId = this.selectedCliente()?.id ?? null;
    const newClienteId = cliente?.id ?? null;
    
    // "Cambiar" solo debe liberar el cliente para elegir otro;
    // una edición de orden conserva sus productos y el resto de cambios.
    if (cliente === null) {
      this.selectedCliente.set(null);
      this.carrito.update(items => items.map(item => ({ ...item, descuento_tipo: null, descuento_valor: null, descuento_unitario: 0 })));
      this.searchFocusTarget.set('client');
      return;
    }

    this.selectedCliente.set(cliente);
    if (currentClienteId !== newClienteId) {
      this.carrito.update(items => items.map(item => {
        const regla = cliente.descuentos?.find(descuento => Number(descuento.producto_id) === Number(item.producto.id) && descuento.activo !== false);
        return { ...item, descuento_tipo: regla?.tipo ?? null, descuento_valor: regla ? Number(regla.valor) : null };
      }));
    }
    this.searchFocusTarget.set('product');
  }

  onItemDiscountChanged(event: { itemId: number; tipo: 'porcentaje' | 'monto'; valor: number }): void {
    this.carrito.update(items => items.map(item => item.id === event.itemId
      ? { ...item, descuento_tipo: event.tipo, descuento_valor: event.valor }
      : item));
  }

  onOrderDateChanged(value: string | null): void {
    this.orderDate.set(this.normalizeOrderDate(value));
  }

  onReservationDateChanged(value: string | null): void {
    this.preorderDate.set(normalizePreorderTime(value));
  }

  onItemNoteChanged(data: { itemId: number; nota: string }): void {
    const carrito = this.carrito();
    const item = carrito.find((i) => i.id === data.itemId);
    if (item) {
      item.nota = data.nota;
      this.carrito.set(this.mergeDuplicateCartItems(carrito));
    }
  }

  private hasOrderEditsForUpdate(): boolean {
    const original = this.editingOrder();
    if (!original) return true;

    const originalClientId = original.cliente_id ?? null;
    const originalMesaId = original.mesa_id ?? original.mesa?.id ?? null;

    return this.orderType() !== original.tipo_orden
      || (this.selectedCliente()?.id ?? null) !== originalClientId
      || (this.selectedMesa()?.id ?? null) !== originalMesaId
      || this.orderDate() !== this.normalizeOrderDate(original.fecha_orden)
      || this.preorderDate() !== normalizePreorderTime(original.fecha_programada)
      || this.orderComment().trim() !== normalizeOrderComment(original.observaciones, original.cliente_nombre)
      || this.cartFingerprint(this.carrito()) !== this.cartFingerprint(this.originalCarrito());
  }

  private cartFingerprint(items: CartItem[]): string {
    return JSON.stringify(items.map(item => ({
      producto: item.producto.id,
      cantidad: item.cantidad,
      precio: Number(item.precio_unitario),
      descuentoTipo: item.descuento_tipo ?? null,
      descuentoValor: item.descuento_valor ?? null,
      nota: item.nota?.trim() || '',
      destino: item.destino_entrega ?? 'mesa',
      combinacion: item.combinacion_id ?? null,
      modificadores: (item.modificadores || [])
        .map(mod => [mod.modificador_id, mod.opcion_id, Number(mod.precio_extra)])
        .sort((a, b) => a.join(':').localeCompare(b.join(':'))),
    })));
  }

  private combinationFields(producto: Producto, modificadores: CartItemModificador[]): Pick<CartItem, 'combinacion_id' | 'combinacion_nombre'> {
    const combinacion = (producto.combinaciones ?? []).find(item => {
      if (!item.activo) return false;
      const esperadas = (item.opciones ?? []).map(opcion => opcion.id).sort((a, b) => a - b);
      const grupos = new Set((producto.modificadores ?? [])
        .filter(grupo => (grupo.opciones ?? []).some(opcion => esperadas.includes(opcion.id)))
        .map(grupo => grupo.id));
      const seleccionadas = modificadores.filter(mod => grupos.has(mod.modificador_id)).map(mod => mod.opcion_id).sort((a, b) => a - b);
      return esperadas.length === seleccionadas.length && esperadas.every((id, index) => id === seleccionadas[index]);
    });
    return combinacion
      ? { combinacion_id: combinacion.id, combinacion_nombre: combinacion.nombre }
      : { combinacion_id: undefined, combinacion_nombre: undefined };
  }

  onCheckoutRequested(): void {
    if (this.stopIfModifierStockIsInsufficient()) return;

    if (this.operationMode === 'preorden') {
      if (this.isPhoneOrderMode) {
        if (!this.validarPedidoLlamada()) return;
        this.phoneSchedulingSelected.set(false);
        this.phoneOrderDecisionOpen.set(true);
        return;
      }
      this.saveProgrammedPreorder();
      return;
    }
    if (!this.selectedCliente()) {
      this.error.set('Selecciona un cliente para continuar con la venta.');
      this.toastr.error('Selecciona un cliente para continuar con la venta.');
      this.searchFocusTarget.set('client');
      return;
    }
    this.isCheckoutModalOpen.set(true);
  }

  onPayLaterRequested(): void {
    if (this.stopIfModifierStockIsInsufficient()) return;

    if (!this.selectedCliente()) {
      this.error.set('Selecciona un cliente para continuar con la orden.');
      this.toastr.error('Selecciona un cliente para continuar con la orden.');
      this.searchFocusTarget.set('client');
      return;
    }
    this.isProcessingCheckout.set(true);
    const order: Order = {
      id: this.editingOrderId() || 0,
      items: this.carrito(),
      subtotal: this.subtotal(),
      total: this.total(),
      metodo_pago: 'efectivo',
      estado: 'adeudado',
      cliente_id: this.selectedCliente()?.id,
      cliente_nombre: this.selectedCliente()?.nombre,
      cliente_telefono: this.selectedCliente()?.telefono,
      tipo_orden: this.orderType(),
      mesa_id: this.selectedMesa()?.id,
      fecha_orden: this.orderDate() ?? null,
      fecha_programada: this.preorderDate() ?? null,
      tipo_flujo: this.preorderDate() ? 'preorden' : 'normal',
      observaciones: this.orderComment().trim() || null,
    };

    if (this.isEditingOrder() && this.editingOrderId()) {
      const orderId = this.editingOrderId()!;
      this.posService.actualizarOrden(orderId, this.posService.mapOrderToPayload(order), this.expectedOrderVersion()).subscribe({
        next: () => {
          this.finalizarVenta();
          this.isProcessingCheckout.set(false);
          this.isEditingOrder.set(false);
          this.editingOrderId.set(null);
          this.mostrarExito('Orden adeudada actualizada exitosamente');
        },
        error: (err) => {
          if (this.handleCatalogConflict(err)) return;
          if (this.handleOrderVersionConflict(err, orderId)) return;
          this.error.set('Error al actualizar la orden adeudada');
          this.toastr.error('Error al actualizar la orden adeudada');
          this.isProcessingCheckout.set(false);
        },
      });
    } else {
      this.registrarNuevaVentaProtegida(order, [], 'Orden adeudada creada exitosamente');
    }
  }

  onCartCleared(): void {
    this.discardSavedDraft();
    this.carrito.set([]);
    this.selectedCliente.set(null);
    this.selectedMesa.set(null);
    this.orderDate.set(null);
    this.preorderDate.set(this.operationMode === 'preorden' && !this.isPhoneOrderMode ? this.defaultPreorderDate() : null);
    this.orderComment.set('');
    this.editingOrder.set(null);
    this.isEditingOrder.set(false);
    this.editingOrderId.set(null);
    this.editingOrderSource.set(null);
    this.pendingOrderAction.set(null);
    this.productos.update(productos => this.syncProductosConCarrito(productos));
    this.allProductos.update(productos => this.syncProductosConCarrito(productos));
  }

  onCheckoutConfirmed(data: {
    metodoPago: PaymentMethodType;
    clienteId?: number;
    mesaId?: number;
    montoRecibido?: number;
    tipoPago?: 'pago' | 'devolucion';
    pagosDivididos?: SplitPaymentInput[];
  }): void {
    this.isProcessingCheckout.set(true);

    if (this.stopIfModifierStockIsInsufficient()) {
      this.isProcessingCheckout.set(false);
      return;
    }

    const usaEfectivo = data.metodoPago === 'efectivo'
      || !!data.pagosDivididos?.some(pago => pago.metodoPago === 'efectivo');
    if (usaEfectivo && !this.cajaActual()) {
      const mensaje = 'Abre una caja antes de registrar pagos o devoluciones en efectivo.';
      this.error.set(mensaje);
      this.toastr.info('Abre la caja para continuar con el pago en efectivo.');
      this.isProcessingCheckout.set(false);
      this.abrirModalCaja('abrir');
      return;
    }

    if (!this.selectedCliente() && !data.clienteId) {
      this.error.set('Selecciona un cliente para continuar con la venta.');
      this.toastr.error('Selecciona un cliente para continuar con la venta.');
      this.isProcessingCheckout.set(false);
      return;
    }

    const montoRecibido = data.montoRecibido ?? 0;
    const tipoPago = data.tipoPago ?? 'pago';
    const registrarPagos = (ordenId: number) => data.pagosDivididos?.length
      ? this.posService.crearPagosDivididos(ordenId, data.pagosDivididos)
      : this.posService.crearPagoOrden({
          id_orden: ordenId,
          monto_recibido: montoRecibido,
          metodo_pago: data.metodoPago,
          tipo_pago: tipoPago,
        });

    // Si es modo refund, SOLO registrar el pago, NO actualizar la orden
    if (this.isRefundMode() && this.isEditingOrder() && this.editingOrderId()) {
      // const orderId = this.editingOrderId()!;
      
      // // Calcular el cambio: si el cliente trae más de lo necesario para devolver
      // const cambio = Math.max(0, montoRecibido - this.refundAmount());
      
      // this.posService.crearPagoOrden({
      //   id_orden: orderId,
      //   monto_recibido: montoRecibido,
      //   metodo_pago: data.metodoPago,
      //   tipo_pago: 'devolucion',
      //   monto_pagado: this.refundAmount(), // El monto que se debe devolver
      //   cambio_devuelto: cambio, // El cambio que el cliente me da
      // }).subscribe({
      //   next: () => {
      //     this.finalizarVenta();
      //     this.isCheckoutModalOpen.set(false);
      //     this.isProcessingCheckout.set(false);
      //     this.isEditingOrder.set(false);
      //     this.editingOrderId.set(null);
      //     this.isRefundMode.set(false);
      //     this.deletedItems.set([]);
      //     this.mostrarExito('Devolución registrada exitosamente');
      //   },
      //   error: (err) => {
      //     console.log('Error al registrar la devolución:', err);
      //     this.error.set('Error al registrar la devolución');
      //     this.isProcessingCheckout.set(false);
      //   },
      // });
      // return;
      const orderId = this.editingOrderId()!;

      // Una orden sin productos no se "edita": se cancela conservando el historial
      // y registrando la devolución en una sola operación del servidor.
      if (this.carrito().length === 0) {
        const montoEsperado = Math.round((this.refundAmount() + Number.EPSILON) * 100) / 100;
        const montoIngresado = Math.round((montoRecibido + Number.EPSILON) * 100) / 100;
        if (montoIngresado !== montoEsperado) {
          const mensaje = `Para cancelar la venta debes devolver ${formatCurrency(montoEsperado)}.`;
          this.error.set(mensaje);
          this.toastr.warning(mensaje);
          this.isProcessingCheckout.set(false);
          return;
        }
        this.cancelarOrdenCompleta(data.metodoPago);
        return;
      }

      const order: Order = {
        id: orderId,
        items: this.carrito(),
        subtotal: this.subtotal(),
        total: this.total(),
        metodo_pago: data.metodoPago,
        cliente_id: data.clienteId ?? this.selectedCliente()?.id,
        cliente_nombre: this.selectedCliente()?.nombre,
        cliente_telefono: this.selectedCliente()?.telefono,
        tipo_orden: this.orderType(),
        mesa_id: data.mesaId ?? this.selectedMesa()?.id,
        fecha_orden: this.orderDate() ?? null,
        fecha_programada: this.preorderDate() ?? null,
        tipo_flujo: this.preorderDate() ? 'preorden' : 'normal',
        observaciones: this.orderComment().trim() || null,
      };

      const payload = this.posService.mapOrderToPayload(order);

      const montoDevolucion = this.refundAmount();
      const cambio = Math.max(0, montoRecibido - montoDevolucion);

      // El servidor actualiza la orden y registra la devolución en una sola
      // transacción para impedir que una de las dos operaciones quede aislada.
      this.posService.actualizarOrden(orderId, payload, this.expectedOrderVersion(), {
        metodo_pago: data.metodoPago,
        monto_recibido: montoRecibido,
        monto_pagado: montoDevolucion,
        cambio_devuelto: cambio,
      }).subscribe({
        next: () => {
          this.finalizarVenta();
          this.isCheckoutModalOpen.set(false);
          this.isProcessingCheckout.set(false);
          this.isEditingOrder.set(false);
          this.editingOrderId.set(null);
          this.isRefundMode.set(false);
          this.deletedItems.set([]);

          this.mostrarExito(
            'Orden actualizada y devolución registrada exitosamente'
          );
        },
        error: (err) => {
          if (this.handleCatalogConflict(err)) return;
          if (this.handleOrderVersionConflict(err, orderId)) return;
          console.error('Error al actualizar la orden:', err);
          const mensaje = err?.error?.message || err?.error?.error || 'Error al actualizar la orden y registrar la devolución';
          this.error.set(mensaje);
          this.toastr.error(mensaje);
          this.isProcessingCheckout.set(false);
        },
      });

      return;
    }

    // Modo normal: actualizar orden y luego registrar pago
    const order: Order = {
      id: this.editingOrderId() || 0,
      items: this.carrito(),
      subtotal: this.subtotal(),
      total: this.total(),
      metodo_pago: data.metodoPago,
      cliente_id: data.clienteId ?? this.selectedCliente()?.id,
      cliente_nombre: this.selectedCliente()?.nombre,
      cliente_telefono: this.selectedCliente()?.telefono,
      tipo_orden: this.orderType(),
      mesa_id: data.mesaId ?? this.selectedMesa()?.id,
      fecha_orden: this.orderDate() ?? null,
      fecha_programada: this.preorderDate() ?? null,
      tipo_flujo: this.preorderDate() ? 'preorden' : 'normal',
      observaciones: this.orderComment().trim() || null,
    };

    if (this.isEditingOrder() && this.editingOrderId()) {
      const orderId = this.editingOrderId()!;
      const registrarPago = () => registrarPagos(orderId).subscribe({
        next: () => {
          this.finalizarVenta();
          this.isCheckoutModalOpen.set(false);
          this.isProcessingCheckout.set(false);
          this.isEditingOrder.set(false);
          this.editingOrderId.set(null);
          this.isRefundMode.set(false);
          this.deletedItems.set([]);
          this.mostrarExito('Pago registrado exitosamente');
        },
        error: (err) => {
          if (this.handleCatalogConflict(err)) return;
          const message = err?.error?.error || err?.error?.message || 'Error al registrar el pago';
          this.error.set(message);
          this.toastr.error(message);
          this.isProcessingCheckout.set(false);
        },
      });

      // Un abono de deuda no modifica la orden. Evitamos un PUT innecesario que
      // podría bloquear el pago por validaciones ajenas al importe recibido.
      if (!this.hasOrderEditsForUpdate()) {
        registrarPago();
        return;
      }

      this.posService.actualizarOrden(orderId, this.posService.mapOrderToPayload(order), this.expectedOrderVersion()).subscribe({
        next: registrarPago,
        error: err => {
          if (this.handleOrderVersionConflict(err, orderId)) return;
          const message = err?.error?.error || err?.error?.message || 'Error al actualizar la orden';
          this.error.set(message);
          this.toastr.error(message);
          this.isProcessingCheckout.set(false);
        },
      });
    } else {
      const pagos: InitialOrderPayment[] = data.pagosDivididos?.length
        ? data.pagosDivididos.map(pago => ({
            metodo_pago: pago.metodoPago,
            monto_aplicado: pago.montoAplicado,
            monto_recibido: pago.metodoPago === 'qr' ? pago.montoAplicado : pago.montoRecibido,
          }))
        : montoRecibido > 0
          ? [{
              metodo_pago: data.metodoPago,
              monto_aplicado: Math.min(this.total(), montoRecibido),
              monto_recibido: data.metodoPago === 'qr' ? Math.min(this.total(), montoRecibido) : montoRecibido,
            }]
          : [];
      this.registrarNuevaVentaProtegida(order, pagos, 'Venta completada exitosamente', true);
    }
  }

  offlinePendingCount(): number { return this.offlineSales.pendingCount(); }
  offlineSyncing(): boolean { return this.offlineSales.syncing(); }
  offlineNeedsAttention(): number { return this.offlineSales.needsAttention(); }
  offlineConnected(): boolean { return this.offlineSales.connected(); }

  retryOfflineSales(): void {
    void this.offlineSales.syncPending().then(resultado => {
      if (resultado.synced === 0 && resultado.pending > 0) {
        this.toastr.info(resultado.needsAttention > 0
          ? 'Hay ventas que necesitan revisión antes de sincronizar.'
          : 'Todavía no hay conexión con el servidor. Las ventas siguen guardadas.');
      }
    });
  }

  private registrarNuevaVentaProtegida(order: Order, pagos: InitialOrderPayment[], mensajeExito: string, cerrarPago = false): void {
    const usuarioId = this.auth.usuarioActual()?.id;
    if (!usuarioId) {
      this.isProcessingCheckout.set(false);
      this.toastr.error('No se pudo identificar al cajero. Vuelve a iniciar sesión.');
      return;
    }
    const payload: AtomicSalePayload = {
      ...this.posService.mapOrderToPayload(order),
      reserva_sesion_id: this.orderReservationSession(),
      operacion_cliente_id: this.createClientUuid(),
      usuario_origen_id: usuarioId,
      caja_id: pagos.some(pago => pago.metodo_pago === 'efectivo') ? this.cajaActual()?.id : null,
      venta_sin_conexion: false,
      pagos,
    };

    if (payload.tipo_flujo === 'preorden' && payload.fecha_programada) {
      const fechaProgramada = new Date(payload.fecha_programada).getTime();
      if (!Number.isFinite(fechaProgramada) || fechaProgramada <= Date.now()) {
        const mensaje = 'La fecha y hora de la preorden ya pasó. Elige una hora futura.';
        this.error.set(mensaje);
        this.toastr.error(mensaje);
        this.isProcessingCheckout.set(false);
        return;
      }
    }

    this.posService.crearVentaAtomica(payload).subscribe({
      next: () => {
        this.finalizarVenta();
        this.terminarRegistroNuevaVenta(cerrarPago);
        this.mostrarExito(mensajeExito);
      },
      error: err => {
        if (!this.offlineSales.isConnectivityError(err)) {
          if (this.handleCatalogConflict(err)) return;
          const mensaje = posErrorMessage(err, 'Error al procesar la venta');
          this.error.set(mensaje);
          this.toastr.error(mensaje);
          this.isProcessingCheckout.set(false);
          return;
        }
        void this.offlineSales.enqueue({ ...payload, venta_sin_conexion: true })
          .then(() => {
            this.finalizarVenta(false);
            this.terminarRegistroNuevaVenta(cerrarPago);
            this.toastr.warning('Venta guardada en este dispositivo. Se enviará cuando vuelva la conexión.', 'Pendiente de sincronizar', { timeOut: 7000 });
          })
          .catch(() => {
            this.isProcessingCheckout.set(false);
            this.toastr.error('No se pudo guardar la venta sin conexión. El pedido continúa abierto para no perderlo.');
          });
      },
    });
  }

  private terminarRegistroNuevaVenta(cerrarPago: boolean): void {
    if (cerrarPago) this.isCheckoutModalOpen.set(false);
    this.isProcessingCheckout.set(false);
    this.isRefundMode.set(false);
    this.deletedItems.set([]);
  }

  onCheckoutCancelled(): void {
    this.isCheckoutModalOpen.set(false);
    this.isRefundMode.set(false);
    this.cancelacionInfo.set(null);
  }

  onUndoChanges(): void {
    if (!this.isEditingOrder() || this.originalCarrito().length === 0) {
      this.toastr.warning('No hay cambios para deshacer');
      return;
    }
    
    // Restaurar el carrito al estado original
    this.carrito.set(JSON.parse(JSON.stringify(this.originalCarrito())));
    this.productos.update(productos => this.syncProductosConCarrito(productos));
    this.allProductos.update(productos => this.syncProductosConCarrito(productos));
    const original = this.editingOrder();
    this.orderComment.set(normalizeOrderComment(original?.observaciones, original?.cliente_nombre));
    this.refreshCartProductCatalog([...this.allProductos(), ...this.productos()]);
    this.deletedItems.set([]);
    this.isRefundMode.set(false);
    this.toastr.success('Cambios deshhechos');
  }

  onRefundActionRequested(): void {
    if (this.refundAmount() <= 0) {
      this.toastr.warning('No hay monto para devolver.');
      return;
    }

    this.isRefundMode.set(true);
    this.isCheckoutModalOpen.set(true);
  }

  onStockAdjusted(): void {
    const categoryId = this.selectedSubcategoryId() ?? this.selectedCategoryId() ?? undefined;
    this.cargarProductos(categoryId, true);
    if (this.globalProductsLoaded && categoryId !== undefined) this.cargarCatalogoGlobal(true);
  }

  onCancelTodayOrder(orderId: number): void {
    this.confirmOrderReplacement(() => {
      this.confirmDialog.confirm({
        title: '¿Cancelar orden?',
        message: 'La orden conservará su historial. Si tiene pagos, se registrará una devolución antes de cancelarla.',
        confirmText: 'Continuar',
        confirmColor: 'danger',
      }).subscribe(confirmed => {
        if (!confirmed) return;

        this.prepareOrderSelection('pending', 'edit');
        this.closeTodayOrdersModal();
        this.closeTodayOrderDetail();
        this.cargarOrdenExistente(orderId, () => {
          // Mostrar los productos como devolución en el modal sin borrar evidencia de la orden.
          this.deletedItems.set(JSON.parse(JSON.stringify(this.originalCarrito())));
          this.carrito.set([]);

          if (this.paidAmount() > 0) {
            this.isRefundMode.set(true);
            this.posService.obtenerInformacionCancelacion(orderId).subscribe({
              next: info => {
                this.cancelacionInfo.set(info);
                this.isCheckoutModalOpen.set(true);
              },
              error: err => {
                const mensaje = err?.error?.message || 'No se pudo comprobar la caja para la devolución.';
                this.toastr.error(mensaje);
              },
            });
            return;
          }

          this.cancelarOrdenCompleta();
        });
      });
    });
  }

  private cancelarOrdenCompleta(metodoPago?: PaymentMethodType): void {
    const orderId = this.editingOrderId();
    if (!orderId) return;

    this.isProcessingCheckout.set(true);
    this.posService.cancelarVenta(orderId, this.expectedOrderVersion(), metodoPago).subscribe({
      next: () => {
        this.finalizarVenta();
        this.isCheckoutModalOpen.set(false);
        this.isProcessingCheckout.set(false);
        this.cancelacionInfo.set(null);
        this.mostrarExito('Orden cancelada correctamente.');
      },
      error: err => {
        if (this.handleOrderVersionConflict(err, orderId)) return;
        const mensaje = err?.error?.message || err?.error?.error || 'No se pudo cancelar la orden.';
        this.error.set(mensaje);
        this.toastr.error(mensaje);
        this.isProcessingCheckout.set(false);
      },
    });
  }

  private applyRemoteStock(productId: number, stock: number): void {
    const baseStocks = { ...this.baseStockByProductId(), [productId]: Math.max(0, stock) };
    this.baseStockByProductId.set(baseStocks);
    const actualizar = (productos: Producto[]) => productos.map(producto => producto.id === productId
      ? { ...producto, stock: Math.max(0, stock) }
      : producto);
    this.productos.set(this.syncProductosConCarrito(actualizar(this.productos())));
    this.allProductos.set(this.syncProductosConCarrito(actualizar(this.allProductos())));
  }

  private applyRemoteModifierStock(optionId: number, stock: number): void {
    const nextStock = Math.max(0, stock);
    const actualizarProducto = (producto: Producto): Producto => ({
      ...producto,
      modificadores: (producto.modificadores || []).map(group => ({
        ...group,
        opciones: (group.opciones || []).map(option => option.id === optionId
          ? { ...option, stock: nextStock, stock_disponible: nextStock }
          : option),
      })),
    });

    this.productos.set(this.productos().map(actualizarProducto));
    this.allProductos.set(this.allProductos().map(actualizarProducto));
    this.carrito.set(this.carrito().map(item => ({ ...item, producto: actualizarProducto(item.producto) })));
  }

  private expectedOrderVersion(): number {
    return this.editingOrder()?.version ?? 1;
  }

  private handleCatalogConflict(error: any): boolean {
    const mensaje = error?.error?.message ?? '';
    if (error?.status !== 422 || !/desactivado|precio.*cambió/i.test(mensaje)) return false;
    this.isProcessingCheckout.set(false);
    this.toastr.warning(mensaje);
    this.cargarProductos(undefined, true);
    return true;
  }

  private handleOrderVersionConflict(error: any, orderId: number): boolean {
    if (this.handleCatalogConflict(error)) return true;
    if (error?.status !== 409) return false;
    this.isProcessingCheckout.set(false);
    this.confirmDialog.confirm({
      title: 'Orden modificada',
      message: 'Otro cajero guardó cambios en esta orden. Actualízala para revisarlos antes de volver a guardar.',
      confirmText: 'Actualizar orden',
      cancelText: 'Seguir revisando',
    }).subscribe(actualizar => {
      if (actualizar) this.cargarOrdenExistente(orderId);
    });
    return true;
  }

  private createReservationSessionId(reset = false): string {
    const key = 'pos-reservation-session-id';
    const existing = !reset ? sessionStorage.getItem(key) : null;
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    // Una pestaña duplicada hereda sessionStorage. Sólo reutilizamos la sesión
    // durante una recarga real; una ventana nueva debe competir como otro POS.
    const canReuse = navigation?.type === 'reload';
    if (canReuse && existing && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(existing)) return existing;
    const id = this.createClientUuid();
    sessionStorage.setItem(key, id);
    return id;
  }

  private createClientUuid(): string {
    const nativeUuid = globalThis.crypto?.randomUUID?.();
    if (nativeUuid) return nativeUuid;
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, character => {
      const value = Math.floor(Math.random() * 16);
      return (character === 'x' ? value : (value & 0x3) | 0x8).toString(16);
    });
  }

  private initializeReservationTabIdentity(): void {
    const finish = () => {
      if (this.reservationIdentityReady()) return;
      this.reservationIdentityReady.set(true);
      this.cargarProductos();
    };

    if (typeof BroadcastChannel === 'undefined' || this.operationMode !== 'pos') {
      finish();
      return;
    }

    this.reservationIdentityChannel = new BroadcastChannel('tonito-pos-reservation-sessions');
    this.reservationIdentityChannel.onmessage = ({ data }) => {
      if (!data || data.instanceId === this.reservationInstanceId) return;
      if (data.type === 'claim' && data.sessionId === this.reservationSessionId) {
        this.reservationIdentityChannel?.postMessage({
          type: 'conflict',
          target: data.instanceId,
          instanceId: this.reservationInstanceId,
        });
        return;
      }
      if (data.type !== 'conflict' || data.target !== this.reservationInstanceId) return;

      this.reservationSessionId = this.createReservationSessionId(true);
      this.reservationIdentityChannel?.postMessage({
        type: 'claim',
        sessionId: this.reservationSessionId,
        instanceId: this.reservationInstanceId,
      });
      if (this.reservationIdentityReady()) {
        this.scheduleReservationSync(this.reservationItems());
        this.cargarProductos(this.selectedSubcategoryId() ?? this.selectedCategoryId() ?? undefined, true);
      }
    };
    this.reservationIdentityChannel.postMessage({
      type: 'claim',
      sessionId: this.reservationSessionId,
      instanceId: this.reservationInstanceId,
    });
    this.reservationIdentityTimer = setTimeout(finish, 120);
  }

  private reservationItems(draftOverride = this.modifierDraftReservation()): {
    items: Array<{ producto_id: number; cantidad: number }>;
    opciones: Array<{ modificador_opcion_id: number; cantidad: number }>;
  } {
    const quantities = new Map<number, number>();
    const optionQuantities = new Map<number, number>();
    this.carrito().forEach(item => {
      if (item.producto?.maneja_stock) {
        quantities.set(item.producto.id, (quantities.get(item.producto.id) ?? 0) + item.cantidad);
      }
      (item.modificadores || []).forEach(mod => {
        const option = this.modifierOption(item.producto, mod.opcion_id);
        if (!option?.maneja_stock) return;
        optionQuantities.set(mod.opcion_id, (optionQuantities.get(mod.opcion_id) ?? 0) + item.cantidad);
      });
    });
    const draftReservation = draftOverride;
    if (draftReservation) {
      draftReservation.original.forEach(mod => {
        optionQuantities.set(mod.opcion_id, Math.max(0, (optionQuantities.get(mod.opcion_id) ?? 0) - draftReservation.quantity));
      });
      draftReservation.draft.forEach(mod => {
        optionQuantities.set(mod.opcion_id, (optionQuantities.get(mod.opcion_id) ?? 0) + draftReservation.quantity);
      });
    }
    return {
      items: [...quantities].sort(([a], [b]) => a - b).map(([producto_id, cantidad]) => ({ producto_id, cantidad })),
      opciones: [...optionQuantities]
        .sort(([a], [b]) => a - b)
        .filter(([, cantidad]) => cantidad > 0)
        .map(([modificador_opcion_id, cantidad]) => ({ modificador_opcion_id, cantidad })),
    };
  }

  onModifierDraftReservationChanged(reservation: {
    original: CartItemModificador[];
    draft: CartItemModificador[];
    quantity: number;
  } | null): void {
    this.modifierDraftReservation.set(reservation);
  }

  onModifierReservationRequested(event: {
    reservation: { original: CartItemModificador[]; draft: CartItemModificador[]; quantity: number };
    accept: () => void;
    reject: (message: string) => void;
  }): void {
    // Una orden ya registrada descontó sus existencias. El catálogo devuelve
    // créditos por sus opciones originales para poder intercambiarlas, pero una
    // reserva temporal volvería a exigir esas mismas unidades como si se tratara
    // de una venta nueva. La actualización final se valida y ajusta de forma
    // atómica en el backend.
    if (this.isEditingOrder()) {
      event.accept();
      return;
    }
    const reservation = this.reservationItems(event.reservation);
    this.productoService.sincronizarReservasStock(this.reservationSessionId, reservation.items, reservation.opciones).subscribe({
      next: () => event.accept(),
      error: error => {
        const message = error?.error?.message || 'Otra caja reservó esta opción. Elige una diferente.';
        event.reject(message);
        this.cargarProductos(this.selectedSubcategoryId() ?? this.selectedCategoryId() ?? undefined, true);
      },
    });
  }

  private scheduleReservationSync(reservation: ReturnType<PosHome['reservationItems']>): void {
    this.reservationDirty = true;
    if (this.reservationTimer) clearTimeout(this.reservationTimer);
    this.reservationTimer = setTimeout(() => this.syncReservations(reservation), 40);
  }

  private syncReservations(reservation: ReturnType<PosHome['reservationItems']>): void {
    if (this.isEditingOrder()) return;
    if (this.reservationSyncing) return;
    this.reservationSyncing = true;
    this.reservationDirty = false;
    this.productoService.sincronizarReservasStock(this.reservationSessionId, reservation.items, reservation.opciones).subscribe({
      next: () => {
        this.reservationSyncing = false;
        if (this.reservationDirty) this.scheduleReservationSync(this.reservationItems());
      },
      error: err => {
        this.reservationSyncing = false;
        const productId = Number(err?.error?.producto_id);
        const optionId = Number(err?.error?.modificador_opcion_id);
        if (productId) this.capReservedProduct(productId, Number(err?.error?.cantidad_reservada ?? 0));
        if (optionId) this.capReservedModifier(optionId, Number(err?.error?.cantidad_reservada ?? 0));
        if (productId || optionId) this.toastr.warning(err?.error?.message || 'No se pudo reservar el stock seleccionado.');
        this.cargarProductos(this.selectedSubcategoryId() ?? this.selectedCategoryId() ?? undefined);
        if (this.reservationDirty) this.scheduleReservationSync(this.reservationItems());
      },
    });
  }

  private capReservedProduct(productId: number, permitted: number): void {
    let remaining = Math.max(0, permitted);
    const items = this.carrito().map(item => {
      if (item.producto.id !== productId) return item;
      const cantidad = Math.min(item.cantidad, remaining);
      remaining -= cantidad;
      const extras = (item.modificadores || []).reduce((sum, mod) => sum + Number(mod.precio_extra), 0);
      return { ...item, cantidad, subtotal: cantidad * (Number(item.precio_unitario) + extras) };
    }).filter(item => item.cantidad > 0);
    this.carrito.set(this.mergeDuplicateCartItems(items));
  }

  private capReservedModifier(optionId: number, permitted: number): void {
    let usage = this.cartModifierUsage(optionId);
    if (usage <= permitted) return;
    const items = [...this.carrito()];
    for (let index = items.length - 1; index >= 0 && usage > permitted; index--) {
      const item = items[index];
      if (!(item.modificadores || []).some(mod => mod.opcion_id === optionId)) continue;
      const modificadores = (item.modificadores || []).filter(mod => mod.opcion_id !== optionId);
      const extras = modificadores.reduce((sum, mod) => sum + Number(mod.precio_extra), 0);
      items[index] = { ...item, modificadores, subtotal: item.cantidad * (Number(item.precio_unitario) + extras) };
      usage -= item.cantidad;
    }
    this.carrito.set(this.mergeDuplicateCartItems(items));
  }

  private liberarReservas(): void {
    const sessionId = this.reservationSessionId;
    this.reservationSessionId = this.createReservationSessionId(true);
    this.productoService.liberarReservasStock(sessionId).subscribe({ error: () => undefined });
  }

  private orderReservationSession(): string | undefined {
    return this.reservationSessionId;
  }

  private draftStorageKey(): string | null {
    if (this.operationMode === 'pos') {
      return this.posDraftOwnerId === null ? null : `tonito-order-draft-v2:pos:${this.posDraftOwnerId}`;
    }
    return `tonito-order-draft-v2:${this.isPhoneOrderMode ? 'phone' : this.operationMode}`;
  }

  private legacyDraftStorageKeys(): string[] {
    if (this.operationMode === 'pos') {
      // Las copias compartidas del dispositivo no tienen un titular verificable.
      return this.posDraftOwnerId === null ? [] : [`tonito-order-draft-v1:${this.posDraftOwnerId}:pos`];
    }
    const prefix = 'tonito-order-draft-v1:';
    const suffix = `:${this.isPhoneOrderMode ? 'phone' : this.operationMode}`;
    return Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
      .filter((key): key is string => !!key && key.startsWith(prefix) && key.endsWith(suffix));
  }

  private hasDraftContent(): boolean {
    return this.carrito().length > 0
      || !!this.selectedCliente()
      || !!this.selectedMesa()
      || this.orderType() !== 'dine-in'
      || !!this.orderDate()
      || (this.operationMode === 'pos' && !!this.preorderDate())
      || this.orderComment().trim().length > 0;
  }

  private persistCurrentDraft(): void {
    const storageKey = this.draftStorageKey();
    if (!storageKey) return;
    if (!this.hasDraftContent()) {
      this.discardSavedDraft();
      return;
    }

    const draft: SavedPosDraft = {
      version: 1,
      savedAt: Date.now(),
      cart: this.carrito(),
      client: this.selectedCliente(),
      table: this.selectedMesa(),
      orderType: this.orderType(),
      orderDate: this.orderDate(),
      preorderDate: this.preorderDate(),
      comment: this.orderComment(),
    };

    try {
      const usuario = this.isPhoneOrderMode ? this.usuarioServicioPos() : null;
      if (usuario) {
        this.borradoresServicio.write(usuario.id, draft);
        return;
      }
      localStorage.setItem(storageKey, JSON.stringify(draft));
      this.legacyDraftStorageKeys().forEach(key => localStorage.removeItem(key));
    } catch {
      // La venta sigue funcionando aunque el navegador bloquee el almacenamiento.
    }
  }

  private restoreSavedDraft(): void {
    // Una orden existente siempre se reconstruye desde el servidor.
    if (this.route.snapshot.queryParamMap?.get('orderId')) return;

    try {
      const usuario = this.isPhoneOrderMode ? this.usuarioServicioPos() : null;
      const currentKey = this.draftStorageKey();
      if (!currentKey) return;
      const storageKey = usuario ? null : [currentKey, ...this.legacyDraftStorageKeys()]
        .find(key => localStorage.getItem(key) !== null);
      const draft = usuario ? this.borradoresServicio.read<SavedPosDraft>(usuario.id)
        : storageKey ? JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Partial<SavedPosDraft> : null;
      if (!draft) return;
      if (draft.version !== 1 || !draft.savedAt || Date.now() - draft.savedAt > this.draftMaxAgeMs || !Array.isArray(draft.cart)) {
        this.discardSavedDraft();
        return;
      }

      this.carrito.set(this.mergeDuplicateCartItems(draft.cart));
      this.selectedCliente.set(draft.client ?? null);
      this.selectedMesa.set(draft.table ?? null);
      this.orderType.set(draft.orderType ?? 'dine-in');
      this.orderDate.set(this.normalizeOrderDate(draft.orderDate ?? null));
      this.preorderDate.set(normalizePreorderTime(draft.preorderDate));
      this.orderComment.set(draft.comment ?? '');
      if (!usuario) {
        if (this.operationMode !== 'pos') this.legacyDraftStorageKeys().forEach(key => localStorage.removeItem(key));
        this.toastr.info('Se recuperó el pedido que estaba en proceso.');
      }
    } catch {
      this.discardSavedDraft();
    }
  }

  private discardSavedDraft(): void {
    if (this.isServiceEditMode) return;
    const usuario = this.isPhoneOrderMode ? this.usuarioServicioPos() : null;
    if (usuario) {
      this.borradoresServicio.write(usuario.id, null);
      return;
    }
    try {
      const key = this.draftStorageKey();
      if (!key) return;
      for (const draftKey of [key, ...this.legacyDraftStorageKeys()]) localStorage.removeItem(draftKey);
    } catch {
      // No se debe bloquear el cierre de una venta por almacenamiento local.
    }
  }

  private finalizarVenta(refrescarDatosOperativos = true): void {
    this.discardSavedDraft();
    this.liberarReservas();
    this.carrito.set([]);
    this.originalCarrito.set([]);
    this.deletedItems.set([]);
    this.isRefundMode.set(false);
    this.selectedCategoryId.set(null);
    this.selectedSubcategoryId.set(null);
    this.selectedCliente.set(null);
    this.selectedMesa.set(null);
    this.orderType.set('dine-in');
    this.orderDate.set(null);
    this.preorderDate.set(null);
    this.orderComment.set('');
    this.isEditingOrder.set(false);
    this.editingCustomerRequest.set(false);
    this.editingOrderId.set(null);
    this.editingOrder.set(null);
    this.editingOrderSource.set(null);
    this.pendingOrderAction.set(null);
    if (refrescarDatosOperativos) {
      this.cargarProductos();
      this.refreshOrderLists(true, true);
      this.cargarCajaActual();
    }
  }

  private saveProgrammedPreorder(): void {
    if (this.stopIfModifierStockIsInsufficient()) return;

    if (!this.selectedCliente()) {
      this.toastr.error('Selecciona un cliente para guardar la preorden.');
      return;
    }
    const programmed = this.preorderDate();
    const timeError = programmed ? preorderTimeError(programmed, preorderLocalTime(new Date())) : 'Selecciona la fecha y hora programadas.';
    if (timeError) {
      this.toastr.error(timeError);
      return;
    }
    if (this.carrito().length === 0) {
      this.toastr.error('Agrega al menos un producto.');
      return;
    }

    const order: Order = {
      id: 0,
      items: this.carrito(),
      subtotal: this.subtotal(),
      total: this.total(),
      metodo_pago: 'efectivo',
      estado: 'adeudado',
      cliente_id: this.selectedCliente()!.id,
      cliente_nombre: this.selectedCliente()!.nombre,
      cliente_telefono: this.selectedCliente()!.telefono,
      tipo_orden: this.orderType(),
      mesa_id: this.selectedMesa()?.id,
      fecha_orden: this.orderDate() ?? null,
      fecha_programada: this.preorderDate(),
      tipo_flujo: 'preorden',
      observaciones: this.orderComment().trim() || null,
    };

    this.isProcessingCheckout.set(true);
    this.posService.crearOrden(order, this.orderReservationSession()).subscribe({
      next: () => {
        this.isProcessingCheckout.set(false);
        this.phoneOrderDecisionOpen.set(false);
        this.phoneSchedulingSelected.set(false);
        this.finalizarVenta(false);
        this.toastr.success('Preorden programada correctamente.');
        this.router.navigate(['/servicio']);
      },
      error: error => {
        if (this.handleCatalogConflict(error)) return;
        this.isProcessingCheckout.set(false);
        this.toastr.error(error?.error?.message || 'No se pudo guardar la preorden.');
      },
    });
  }

  seleccionarProgramacionPedidoLlamada(): void {
    this.phoneSchedulingSelected.set(true);
  }

  guardarPedidoLlamadaProgramado(value: string): void {
    if (this.isProcessingCheckout() || !this.validarPedidoLlamada()) return;
    this.preorderDate.set(value);
    this.saveProgrammedPreorder();
  }

  guardarPedidoLlamadaAhora(): void {
    if (!this.validarPedidoLlamada() || this.isProcessingCheckout()) return;
    this.preorderDate.set(null);
    const cliente = this.selectedCliente()!;
    const order: Order = {
      id: 0,
      items: this.carrito(),
      subtotal: this.subtotal(),
      total: this.total(),
      metodo_pago: 'efectivo',
      estado: 'adeudado',
      cliente_id: cliente.id,
      cliente_nombre: cliente.nombre,
      cliente_telefono: cliente.telefono,
      tipo_orden: this.orderType(),
      mesa_id: this.selectedMesa()?.id,
      fecha_orden: this.orderDate() ?? null,
      fecha_programada: null,
      tipo_flujo: 'normal',
      pedido_llamada_inmediato: true,
      observaciones: this.orderComment().trim() || null,
    };
    this.phoneOrderDecisionOpen.set(false);
    this.isProcessingCheckout.set(true);
    this.posService.crearOrden(order, this.orderReservationSession()).subscribe({
      next: () => {
        this.isProcessingCheckout.set(false);
        this.finalizarVenta(false);
        this.toastr.success('Pedido enviado inmediatamente a producción y servicio.');
        this.router.navigate(['/servicio']);
      },
      error: error => {
        if (this.handleCatalogConflict(error)) return;
        this.isProcessingCheckout.set(false);
        this.toastr.error(error?.error?.message || 'No se pudo guardar el pedido inmediato.');
      },
    });
  }

  private validarPedidoLlamada(): boolean {
    if (this.stopIfModifierStockIsInsufficient()) return false;
    if (!this.selectedCliente()) {
      this.toastr.error('Selecciona un cliente para continuar.');
      this.searchFocusTarget.set('client');
      return false;
    }
    if (!this.carrito().length) {
      this.toastr.error('Agrega al menos un producto.');
      return false;
    }
    return true;
  }

  private defaultPreorderDate(): string {
    return preorderInMinutes(DEFAULT_PREORDER_DELAY);
  }

  private mostrarExito(mensaje: string): void {
    this.toastr.success(mensaje, 'Éxito');
  }

  onCancelEditMode(): void {
    if (this.isServiceEditMode) {
      if (!this.navegacionPosServicioBloqueada()) {
        void this.router.navigate(['/servicio'], { queryParams: this.parametrosVueltaServicio() });
      }
      return;
    }
    const source = this.editingOrderSource();
    this.resetOrderSelection();
    if (source === 'url') {
      this.router.navigate(['/app/pedidos']);
    }
  }

  private limpiarSesionEdicionServicio(): void {
    sessionStorage.removeItem('servicio_edicion_token');
    sessionStorage.removeItem('servicio_edicion_orden_id');
  }

  onViewHistoryRequested(): void {
    // Abrir modal de historial para la orden en edición
    if (!this.isEditingOrder() || !this.editingOrderId()) {
      // nada que mostrar
      return;
    }
    this.isHistoryModalOpen.set(true);
  }

  closeHistoryModal(): void {
    this.isHistoryModalOpen.set(false);
  }

  openPaymentMethodCorrection(pago: PagoOrden): void {
    if (!this.isCajero() || pago.tipo_pago !== 'pago') return;
    this.paymentToCorrect.set(pago);
    this.correctedPaymentMethod.set(pago.metodo_pago === 'efectivo' ? 'qr' : 'efectivo');
    this.paymentCorrectionReason.set('');
    this.isHistoryModalOpen.set(false);
  }

  closePaymentMethodCorrection(): void {
    if (this.isCorrectingPayment()) return;
    this.paymentToCorrect.set(null);
    this.isHistoryModalOpen.set(true);
  }

  confirmPaymentMethodCorrection(): void {
    const pago = this.paymentToCorrect();
    const motivo = this.paymentCorrectionReason().trim();
    if (!pago || this.isCorrectingPayment()) return;
    if (motivo.length < 4) {
      this.toastr.warning('Escribe un motivo de al menos 4 caracteres.');
      return;
    }

    this.isCorrectingPayment.set(true);
    this.posService.corregirMetodoPago(pago.id, this.correctedPaymentMethod(), motivo).subscribe({
      next: response => {
        this.editingOrder.update(orden => orden ? {
          ...orden,
          pagos: (orden.pagos || []).map(item => item.id === response.pago.id ? response.pago : item),
        } : orden);
        this.paymentToCorrect.set(null);
        this.isHistoryModalOpen.set(true);
        this.cargarCajaActual();
        this.mostrarExito(response.message);
      },
      error: error => {
        this.isCorrectingPayment.set(false);
        this.toastr.error(posErrorMessage(error, 'No se pudo corregir el método de pago.'));
      },
      complete: () => this.isCorrectingPayment.set(false),
    });
  }

  onProductSearchChanged(query: string): void {
    this.productSearchQuery.set(query);
    if (this.productSearchTimer) clearTimeout(this.productSearchTimer);
    if (!query.trim()) return;
    if (!this.globalProductsLoaded) {
      this.cargarCatalogoGlobal(false, () => this.programarAutoSeleccion(query));
      return;
    }
    this.programarAutoSeleccion(query);
  }

  onProductSearchSubmitted(): void {
    const seleccionar = () => {
      const query = this.productSearchQuery().trim().toLowerCase();
      if (!query) return;

      const productoPorSku = this.allProductos().find(producto => producto.sku?.trim().toLowerCase() === query);
      const producto = productoPorSku ?? (this.globalSearchResults().length === 1 ? this.globalSearchResults()[0] : null);
      if (!producto) {
        this.toastr.info('No se encontró un producto con ese código.');
        return;
      }
      this.selectGlobalProduct(producto);
    };

    if (!this.globalProductsLoaded) {
      this.cargarCatalogoGlobal(false, seleccionar);
      return;
    }
    seleccionar();
  }

  selectGlobalProduct(producto: Producto): void {
    if (!producto.activo || (producto.maneja_stock && (producto.stock ?? 0) <= 0)) return;
    this.onProductAdded(producto);
    this.productSearchQuery.set('');
    if (this.operationMode === 'pos' && this.isProductSelectorOpen()) this.closeProductSelector();
  }

  openProductSelector(): void {
    if (this.isProcessingCheckout() || this.isCheckoutModalOpen()) return;
    this.isMobileActionsOpen.set(false);
    this.mobileProfileOpen.set(false);
    this.isProductSelectorOpen.set(true);
    if (this.operationMode !== 'pos') return;
    afterNextRender(() => {
      if (this.isProductSelectorOpen()) {
        // Focus the dialog's close button so opening the catalog on touch does not summon the keyboard.
        this.mobileCatalogSearch?.nativeElement.closest('[role="dialog"]')
          ?.querySelector<HTMLButtonElement>('.modal-close')?.focus({ preventScroll: true });
      }
    }, { injector: this.renderInjector });
  }

  openMobileProfile(): void {
    if (!this.isCajero() || this.operationMode !== 'pos' || this.mobileNavBlocked() || this.mobileProfileOpen()) return;
    this.isMobileActionsOpen.set(false);
    this.mobileProfileOpen.set(true);
    afterNextRender(() => this.mobileProfile?.nativeElement.focus({ preventScroll: true }), { injector: this.renderInjector });
  }

  focusMobileCart(): void {
    this.isMobileActionsOpen.set(false);
    if (this.mobileProfileOpen()) {
      this.mobileProfileOpen.set(false);
      afterNextRender(() => this.mobileCart?.nativeElement.focus({ preventScroll: true }), { injector: this.renderInjector });
    } else {
      this.mobileCart?.nativeElement.focus({ preventScroll: true });
    }
  }

  toggleMobileActions(): void {
    if (this.operationMode === 'pos' && this.mobileNavBlocked()) return;
    this.mobileProfileOpen.set(false);
    this.isMobileActionsOpen.update(open => !open);
  }

  runMobileAction(action: MobilePosAction): void {
    if (this.operationMode !== 'pos' || !this.isMobileActionsOpen() || this.mobileNavBlocked()) return;
    if (action === 'expense' && !this.cajaActual()?.puede_cerrar) return;
    if (action === 'movement' && !this.cajaActual()) return;
    this.closeMobileActionsOnEscape();
    switch (action) {
      case 'pending': this.openMobilePendingOrders(); break;
      case 'delivery': this.onDeliveriesRequested(); break;
      case 'today': this.onTodayOrdersRequested(); break;
      case 'preorders': this.openMobilePreorders(); break;
      case 'caja': this.openMobileCaja(); break;
      case 'expense': this.abrirModalGasto(); break;
      case 'movement': this.abrirModalMovimiento(); break;
      case 'theme': this.themeService.toggle(); break;
      case 'fullscreen': void this.toggleMobileFullscreen(); break;
    }
  }

  @HostListener('document:fullscreenchange')
  actualizarPantallaCompletaMovil(): void {
    this.mobileFullscreen.set(!!document.fullscreenElement);
  }

  @HostListener('document:pointerdown', ['$event'])
  closeMobileActionsOutside(event: PointerEvent): void {
    if (this.isMobileActionsOpen() && event.target instanceof Element && !event.target.closest('.mobile-pos-menu, .pos-action-fan, .mobile-pos-more, .pos-action-backdrop')) {
      this.isMobileActionsOpen.set(false);
    }
  }

  @HostListener('document:keydown.escape')
  closeMobileActionsOnEscape(): void {
    if (!this.isMobileActionsOpen()) return;
    this.isMobileActionsOpen.set(false);
    this.mobileActionsNav?.nativeElement.focus({ preventScroll: true });
  }

  openMobilePendingOrders(): void {
    this.isMobileActionsOpen.set(false);
    this.onPendingOrdersRequested();
  }

  openMobilePreorders(): void {
    this.isMobileActionsOpen.set(false);
    this.onPreordersRequested();
  }

  openMobileCaja(): void {
    this.isMobileActionsOpen.set(false);
    const caja = this.cajaActual();
    if (caja && !caja.puede_cerrar) {
      this.abrirModalCaja('salir');
      return;
    }
    this.abrirModalCaja(caja ? 'cerrar' : 'abrir');
  }

  async toggleMobileFullscreen(): Promise<void> {
    this.isMobileActionsOpen.set(false);
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      this.toastr.info('El navegador no permitió cambiar la pantalla completa.');
    }
  }

  closeProductSelector(restoreFocus = false): void {
    this.isProductSelectorOpen.set(false);
    if (this.operationMode !== 'pos') return;
    if (this.productSearchTimer) clearTimeout(this.productSearchTimer);
    if (restoreFocus) {
      afterNextRender(() => this.mobileProductsNav?.nativeElement.focus({ preventScroll: true }),
        { injector: this.renderInjector });
    }
  }

  onMobileProductAdded(product: Producto): void {
    this.onProductAdded(product);
    if (this.operationMode === 'pos') this.productSearchQuery.set('');
    this.closeProductSelector();
  }

  onPendingOrdersRequested(): void {
    this.loadPendingOrders();
    this.isPendingOrdersModalOpen.set(true);
  }

  onDeliveriesRequested(): void {
    this.loadOrders();
    this.deliveryCashSearch.set('');
    this.isDeliveryCashModalOpen.set(true);
  }

  closeDeliveryCashModal(): void {
    this.isDeliveryCashModalOpen.set(false);
    this.deliveryCashSearch.set('');
  }

  deliveryAmount(order: Order): string {
    return this.deliveryAmountDrafts()[order.id]
      ?? (order.delivery_monto_esperado != null ? String(Number(order.delivery_monto_esperado)) : '');
  }

  setDeliveryAmount(orderId: number, amount: number | string): void {
    this.deliveryAmountDrafts.update(values => ({ ...values, [orderId]: String(amount) }));
  }

  deliveryChange(order: Order): number {
    const amount = Number(this.deliveryAmount(order));
    return Math.max(0, amount - this.getPendingOrderRemainingAmount(order));
  }

  prepareDeliveryChange(order: Order): void {
    const amount = Number(this.deliveryAmount(order));
    const saldo = this.getPendingOrderRemainingAmount(order);
    if (!Number.isFinite(amount) || amount < saldo) {
      this.toastr.warning('El monto recibido debe cubrir el saldo por cobrar.');
      return;
    }
    this.deliveryProcessingId.set(order.id);
    this.posService.prepararCambioDelivery(order.id, true, amount).pipe(finalize(() => this.deliveryProcessingId.set(null))).subscribe({
      next: state => {
        this.applyDeliveryChangeState(state);
        this.toastr.success('Cambio preparado para el delivery.');
      },
      error: error => this.toastr.error(error?.error?.message || 'No se pudo guardar el cambio preparado.'),
    });
  }

  clearDeliveryChange(order: Order): void {
    this.deliveryProcessingId.set(order.id);
    this.posService.prepararCambioDelivery(order.id, false).pipe(finalize(() => this.deliveryProcessingId.set(null))).subscribe({
      next: state => {
        this.applyDeliveryChangeState(state);
        this.deliveryAmountDrafts.update(values => { const next = { ...values }; delete next[order.id]; return next; });
      },
      error: error => this.toastr.error(error?.error?.message || 'No se pudo anular el cambio preparado.'),
    });
  }

  onPayDeliveryOrder(orderId: number): void {
    this.closeDeliveryCashModal();
    this.onPayPendingOrder(orderId);
  }

  private applyDeliveryChangeState(state: DeliveryChangeState): void {
    const update = (orden: Order): Order => orden.id === state.orden_id ? { ...orden, ...state } : orden;
    this.orders.update(orders => orders.map(update));
    this.pendingOrders.update(orders => orders.map(update));
  }

  onTodayOrdersRequested(): void {
    this.relojEsperaOrdenes.set(Date.now());
    if (this.esperaOrdenesTimer) clearInterval(this.esperaOrdenesTimer);
    this.esperaOrdenesTimer = setInterval(() => this.relojEsperaOrdenes.set(Date.now()), 1000);
    this.loadOrders();
    this.todayOrdersSearch.set('');
    this.isTodayOrdersModalOpen.set(true);
  }

  closeTodayOrdersModal(): void {
    if (this.esperaOrdenesTimer) clearInterval(this.esperaOrdenesTimer);
    this.esperaOrdenesTimer = undefined;
    this.isTodayOrdersModalOpen.set(false);
    this.todayOrdersSearch.set('');
  }

  openTodayOrderDetail(orden: Order): void {
    this.todayOrderDetail.set(orden);
    this.todayOrderDetailLoading.set(true);
    this.todayOrderRemovedItems.set([]);
    this.posService.obtenerOrdenPorId(orden.id).subscribe({
      next: response => this.todayOrderDetail.set(response.orden),
      complete: () => this.todayOrderDetailLoading.set(false),
      error: () => this.todayOrderDetailLoading.set(false),
    });
    this.posService.obtenerHistorialOrden(orden.id).subscribe({
      next: historial => {
        const agrupados = new Map<string, { key: string; nombre: string; cantidad: number; subtotal: number }>();
        historial.filter(cambio => cambio.tipo_cambio === 'detalle_eliminado').forEach(cambio => {
          const datos = cambio.datos_anterior ?? {};
          const nombre = cambio.producto?.nombre ?? datos.producto_nombre ?? 'Producto';
          const cantidad = Number(cambio.cantidad_anterior ?? datos.cantidad ?? 0);
          const precio = Number(datos.precio_unitario ?? 0);
          const key = `${cambio.producto_id ?? datos.producto_id ?? nombre}::${precio}`;
          const existente = agrupados.get(key);
          if (existente) { existente.cantidad += cantidad; existente.subtotal += precio * cantidad; return; }
          agrupados.set(key, { key, nombre, cantidad, subtotal: precio * cantidad });
        });
        this.todayOrderRemovedItems.set([...agrupados.values()]);
      },
    });
  }

  closeTodayOrderDetail(): void {
    this.todayOrderDetail.set(null);
    this.todayOrderDetailLoading.set(false);
    this.todayOrderRemovedItems.set([]);
  }

  abrirModalGasto(): void {
    if (!this.cajaActual()?.puede_cerrar) return;
    this.gastoCategoria.set('INSUMOS');
    this.gastoConcepto.set('');
    this.gastoMonto.set('');
    this.isGastoModalOpen.set(true);
  }

  cerrarModalGasto(): void {
    if (!this.isProcessingGasto()) this.isGastoModalOpen.set(false);
  }

  confirmarGasto(): void {
    const monto = Number(this.gastoMonto());
    const concepto = this.gastoConcepto().trim();
    if (!Number.isFinite(monto) || monto <= 0) {
      this.toastr.error('Ingresa un monto válido.');
      return;
    }
    this.isProcessingGasto.set(true);
    this.posService.registrarGastoCaja({ categoria: this.gastoCategoria(), concepto: concepto || null, monto }).subscribe({
      next: () => {
        this.isProcessingGasto.set(false);
        this.isGastoModalOpen.set(false);
        this.cargarCajaActual();
        this.toastr.success('Gasto registrado y descontado de la caja.');
      },
      error: (err) => {
        this.isProcessingGasto.set(false);
        this.toastr.error(err?.error?.message || Object.values(err?.error?.errors ?? {}).flat().join(' ') || 'No se pudo registrar el gasto.');
      },
    });
  }

  abrirModalMovimiento(): void {
    if (!this.cajaActual()) {
      this.toastr.info('Abre una caja para registrar el movimiento.');
      return;
    }
    this.isCajaModalOpen.set(false);
    this.movimientoTipo.set('INGRESO');
    this.movimientoMonto.set('');
    this.movimientoMotivo.set('');
    this.isMovimientoModalOpen.set(true);
  }

  cerrarModalMovimiento(): void {
    if (!this.isProcessingMovimiento()) this.isMovimientoModalOpen.set(false);
  }

  confirmarMovimiento(): void {
    const monto = Number(this.movimientoMonto());
    if (!Number.isFinite(monto) || monto <= 0) {
      this.toastr.error('Ingresa un monto válido.');
      return;
    }

    this.isProcessingMovimiento.set(true);
    this.posService.registrarMovimientoCaja({
      tipo: this.movimientoTipo(),
      monto,
      motivo: this.movimientoMotivo().trim() || null,
    }).subscribe({
      next: () => {
        const tipo = this.movimientoTipo() === 'INGRESO' ? 'Ingreso' : 'Retiro';
        this.isProcessingMovimiento.set(false);
        this.isMovimientoModalOpen.set(false);
        this.cargarCajaActual();
        this.toastr.success(`${tipo} registrado correctamente.`);
      },
      error: err => {
        this.isProcessingMovimiento.set(false);
        this.toastr.error(err?.error?.message || Object.values(err?.error?.errors ?? {}).flat().join(' ') || 'No se pudo registrar el movimiento.');
      },
    });
  }

  onEditTodayOrder(orderId: number): void {
    this.confirmOrderReplacement(() => {
      this.prepareOrderSelection('pending', 'edit');
      this.closeTodayOrdersModal();
      this.closeTodayOrderDetail();
      this.cargarOrdenExistente(orderId);
    });
  }

  onPayTodayOrder(orderId: number): void {
    this.confirmOrderReplacement(() => {
      this.prepareOrderSelection('pending', 'pay');
      this.closeTodayOrdersModal();
      this.closeTodayOrderDetail();
      this.cargarOrdenExistente(orderId);
    });
  }

  closePendingOrdersModal(): void {
    this.isPendingOrdersModalOpen.set(false);
  }

  onPreordersRequested(): void {
    this.loadPreorders();
    this.isPreordersModalOpen.set(true);
  }

  closePreordersModal(): void {
    this.isPreordersModalOpen.set(false);
    this.preordersSearch.set('');
  }

  onEditPreorder(orderId: number): void {
    this.confirmOrderReplacement(() => {
      this.prepareOrderSelection('pending', 'edit');
      this.closePreordersModal();
      this.cargarOrdenExistente(orderId);
    });
  }

  readonly arrivalRibbonMobile=signal(window.innerWidth<=700);
  @HostListener('window:resize') updateArrivalRibbonViewport():void {
    this.arrivalRibbonMobile.set(window.innerWidth <= 700);
    if (window.innerWidth > 700) {
      this.isMobileActionsOpen.set(false);
      this.mobileProfileOpen.set(false);
    }
  }
  refreshPreorderArrivals(): void {this.refreshOrderLists();}
  preorderArrivalProcessingId = signal<number | null>(null);
  onActivatePreorder(order: Order): void {
    if(this.preorderArrivalProcessingId()!==null) return;
    this.preorderArrivalProcessingId.set(order.id);
    this.confirmDialog.confirm({
      title: 'Confirmar llegada',
      message: `¿Confirmar que ya llegó el cliente de la preorden #${order.numero_orden || order.id}? Entrará inmediatamente a Cocina, Parrilla y Servicio.`,
      confirmText: '¡YA LLEGÓ!',
      confirmColor: 'primary',
    }).subscribe(confirmed => {
      if (!confirmed) {this.preorderArrivalProcessingId.set(null);return;}
      this.posService.activarPreorden(order.id).pipe(finalize(()=>this.preorderArrivalProcessingId.set(null))).subscribe({
        next: () => {
          this.toastr.success('Llegada confirmada. La preorden ya está activa.');
          this.refreshOrderLists();
        },
        error: error => {this.toastr.error(error?.error?.message || 'No se pudo activar la preorden.');if(error?.status===409)this.refreshOrderLists();},
      });
    });
  }

  onCorrectPreorderArrival(order: Order): void {
    if(this.preorderArrivalProcessingId()!==null) return;
    this.preorderArrivalProcessingId.set(order.id);
    this.confirmDialog.confirm({title:'Corregir llegada',message:'¿El cliente de la preorden #'+(order.numero_orden || order.id)+' todavía no llegó? Volverá a esperar su llegada. No se deshacen la preparación, el stock ni los pagos.',confirmText:'El cliente no llegó',confirmColor:'warning'}).subscribe(confirmed=>{
      if(!confirmed){this.preorderArrivalProcessingId.set(null);return;}
      this.posService.corregirLlegadaPreorden(order.id).pipe(finalize(()=>this.preorderArrivalProcessingId.set(null))).subscribe({next:()=>{this.toastr.success('Llegada corregida. La preorden vuelve a esperar al cliente.');this.refreshOrderLists();this.todayOrderDetail.set(null);},error:error=>{this.toastr.error(error?.error?.message || 'No se pudo corregir la llegada.');if(error?.status===409)this.refreshOrderLists();}});
    });
  }

  onExistingOrderSelected(orderId: number): void {
    this.confirmOrderReplacement(() => {
      this.prepareOrderSelection('internal', 'edit');
      this.cargarOrdenExistente(orderId);
    });
  }

  onEditPendingOrder(orderId: number): void {
    this.confirmOrderReplacement(() => {
      this.prepareOrderSelection('pending', 'edit');
      this.closePendingOrdersModal();
      this.cargarOrdenExistente(orderId);
    });
  }

  onPayPendingOrder(orderId: number): void {
    this.confirmOrderReplacement(() => {
      this.prepareOrderSelection('pending', 'pay');
      this.closePendingOrdersModal();
      this.cargarOrdenExistente(orderId);
    });
  }

  private confirmOrderReplacement(onConfirmed: () => void): void {
    if (!this.hasUnsavedChanges()) {
      onConfirmed();
      return;
    }

    this.confirmDialog.confirm({
      title: '¿Cambiar de pedido?',
      message: 'Tienes un pedido en proceso. Al abrir otra orden se perderán los productos y cambios sin guardar.',
      confirmText: 'Abrir otra orden',
      confirmColor: 'danger',
    }).subscribe(confirmed => {
      if (confirmed) onConfirmed();
    });
  }

  private prepareOrderSelection(source: 'pending' | 'internal', action: 'edit' | 'pay'): void {
    if (this.isEditingOrder()) this.resetOrderSelection();
    this.editingOrderSource.set(source);
    this.pendingOrderAction.set(action);
  }

  private resetOrderSelection(): void {
    this.discardSavedDraft();
    this.liberarReservas();
    this.isEditingOrder.set(false);
    this.editingCustomerRequest.set(false);
    this.editingOrderId.set(null);
    this.editingOrder.set(null);
    this.editingOrderSource.set(null);
    this.pendingOrderAction.set(null);
    this.carrito.set([]);
    this.originalCarrito.set([]);
    this.productos.update(productos => this.syncProductosConCarrito(productos));
    this.allProductos.update(productos => this.syncProductosConCarrito(productos));
    this.selectedCliente.set(null);
    this.selectedMesa.set(null);
    this.orderType.set('dine-in');
    this.orderDate.set(null);
    this.preorderDate.set(this.operationMode === 'preorden' && !this.isPhoneOrderMode ? this.defaultPreorderDate() : null);
    this.orderComment.set('');
    this.deletedItems.set([]);
    this.cancelacionInfo.set(null);
    this.isRefundMode.set(false);
  }

  loadPendingOrders(resetSearch = true): void {
    this.refreshOrderLists(resetSearch, false);
  }

  private loadOrders(): void {
    this.refreshOrderLists();
  }

  private isPendingOrder(orden: Order): boolean {
    if (orden.estado === 'cancelado') {
      return false;
    }
    if (this.getOrderLocalDateString(orden) !== this.getTodayDateString()) {
      return false;
    }
    if (orden.tipo_flujo === 'preorden' && orden.estado_preorden === 'programada') {
      return false;
    }
    return (
      orden.estado_pago === 'pendiente' ||
      orden.estado_pago === 'parcial' ||
      orden.estado === 'adeudado' ||
      (typeof orden.saldo_pendiente === 'number' && orden.saldo_pendiente > 0)
    );
  }

  getPendingOrderRemainingAmount(order: Order): number {
    if (typeof order.saldo_pendiente === 'number') {
      return Math.max(0, order.saldo_pendiente);
    }

    const paid = (order.pagos || []).reduce((sum, pago) => sum + parseFloat(pago.monto_pagado.toString()), 0);
    return Math.max(0, Number(order.total) - paid);
  }

  formatPrice(amount: number): string {
    return formatCurrency(amount);
  }

  formatAbsolutePrice(amount: number | string): string {
    return formatCurrency(Math.abs(Number(amount) || 0));
  }

  private loadPreorders(): void {
    this.refreshOrderLists(false, true);
  }

  /**
   * POS necesita las mismas órdenes para el carrito, pendientes y preórdenes.
   * Se consulta una sola vez y se reparten localmente, incluso si varias acciones
   * piden actualizar las listas al mismo tiempo.
   */
  private refreshOrderLists(resetPendingSearch = false, resetPreordersSearch = false): void {
    this.resetPendingSearchOnOrderLoad ||= resetPendingSearch;
    this.resetPreordersSearchOnOrderLoad ||= resetPreordersSearch;
    if (this.isLoadingOrderLists()) {
      this.orderListsRefreshQueued = true;
      return;
    }

    this.isLoadingOrderLists.set(true);
    this.orderListsLoadError.set(false);
    this.posService.obtenerResumenOrdenesPos().pipe(finalize(() => {
      this.isLoadingOrderLists.set(false);
      if (this.orderListsRefreshQueued) {
        this.orderListsRefreshQueued = false;
        this.refreshOrderLists();
      }
    })).subscribe({
      next: (ordenes) => {
        this.orders.set(ordenes);
        this.pendingOrders.set(ordenes.filter((orden) => this.isPendingOrder(orden)));
        this.preorders.set(ordenes.filter((orden) =>
          orden.tipo_flujo === 'preorden' && orden.estado_preorden === 'programada'
        ));
        if (this.resetPendingSearchOnOrderLoad) this.pendingOrdersSearch.set('');
        if (this.resetPreordersSearchOnOrderLoad) this.preordersSearch.set('');
      },
      error: () => this.orderListsLoadError.set(true),
      complete: () => {
        this.resetPendingSearchOnOrderLoad = false;
        this.resetPreordersSearchOnOrderLoad = false;
      },
    });
  }

  private updateProductStock(productId: number, delta: number): void {
    this.updateProductStocks(new Map([[productId, delta]]));
  }

  private updateProductStocks(deltas: Map<number, number>): void {
    if (!deltas.size) return;
    const actualizar = (productos: Producto[]) => productos.map(producto => {
      const delta = deltas.get(producto.id);
      return delta !== undefined && producto.maneja_stock
        ? { ...producto, stock: Math.max(0, (producto.stock ?? 0) + delta) }
        : producto;
    });
    this.productos.set(actualizar(this.productos()));
    this.allProductos.set(actualizar(this.allProductos()));
  }

  private cargarCatalogoGlobal(force = false, onLoaded?: () => void): void {
    if (this.globalProductsLoaded && !force) { onLoaded?.(); return; }
    if (onLoaded) this.globalProductLoadCallbacks.push(onLoaded);
    if (this.isLoadingGlobalProducts()) return;
    this.isLoadingGlobalProducts.set(true);
    this.productoService.listarProductos(undefined, this.reservationSessionId).subscribe({
      next: productos => {
        this.refreshCartProductCatalog(productos);
        const stocks = productos.reduce<Record<number, number>>((acc, producto) => {
          acc[producto.id] = producto.maneja_stock ? Math.max(0, producto.stock_disponible ?? producto.stock ?? 0) : Number.MAX_SAFE_INTEGER;
          return acc;
        }, {});
        const mergedStocks = { ...this.baseStockByProductId(), ...stocks };
        this.baseStockByProductId.set(mergedStocks);
        this.allProductos.set(this.syncProductosConCarrito(productos));
        this.globalProductsLoaded = true;
        this.isLoadingGlobalProducts.set(false);
        this.globalProductLoadCallbacks.splice(0).forEach(callback => callback());
      },
      error: () => {
        this.isLoadingGlobalProducts.set(false);
        this.globalProductLoadCallbacks = [];
      },
    });
  }

  private programarAutoSeleccion(query: string): void {
    this.productSearchTimer = setTimeout(() => {
      if (this.productSearchQuery().trim().toLowerCase() !== query.trim().toLowerCase()) return;
      const resultados = this.globalSearchResults();
      if (resultados.length === 1) this.selectGlobalProduct(resultados[0]);
    }, 350);
  }

  private syncProductosConCarrito(productosBase: Producto[]): Producto[] {
    const cartCounts = this.cartQuantityByProduct();
    const stockParaOrden = this.productStockById();

    return productosBase.map((producto) => {
      if (!producto.maneja_stock) {
        return producto;
      }

      const baseStock = stockParaOrden[producto.id] ?? producto.stock_disponible ?? producto.stock ?? 0;
      const reservedStock = cartCounts[producto.id] ?? 0;

      return {
        ...producto,
        stock: Math.max(0, baseStock - reservedStock),
      };
    });
  }

  private stopIfInactiveProducts(): boolean {
    const item = this.carrito().find(item => !item.orden_detalle_id && !item.producto.activo);
    if (!item) return false;
    this.toastr.error(item.producto.nombre + ' está desactivado. Retíralo del carrito para continuar.');
    return true;
  }

  private aplicarCambioProducto(producto: CambioProducto): void {
    const pendientes = this.carrito().filter(item => item.producto.id === producto.id && !item.orden_detalle_id);
    if (pendientes.some(item => Number(item.precio_unitario) !== Number(producto.precio))) {
      this.toastr.info(producto.nombre + ': el precio cambió a ' + formatCurrency(producto.precio) + '. Carrito actualizado.');
    }
    if (pendientes.some(item => item.producto.activo !== producto.activo)) {
      this.toastr.warning(producto.nombre + (producto.activo ? ' volvió a estar activo.' : ' fue desactivado. Retíralo del carrito.'));
    }
    this.carrito.update(items => sincronizarProductoCarrito(items, producto));
    if (producto.modificadores) this.cartPanel?.refreshModifierModalProduct(producto as Producto);
    const actualizar = (items: Producto[]) => items.map(item => item.id === producto.id ? { ...item, ...producto } : item);
    this.productos.update(actualizar);
    this.allProductos.update(actualizar);
    const pendiente = this.pendingProductAdds.get(producto.id);
    if (pendiente) this.pendingProductAdds.set(producto.id, { ...pendiente, producto: { ...pendiente.producto, ...producto } });
  }

  private refreshCartProductCatalog(products: Producto[]): void {
    products.forEach(product => this.aplicarCambioProducto(product));
    const byId = new Map(products.map(product => [product.id, product]));
    const current = this.carrito();
    let changed = false;
    const refreshed = current.map(item => {
      const catalogProduct = byId.get(item.producto?.id);
      if (!catalogProduct) return item;
      if (this.productInventoryFingerprint(item.producto) === this.productInventoryFingerprint(catalogProduct)) return item;
      changed = true;
      return { ...item, producto: { ...item.producto, ...catalogProduct } };
    });
    if (changed) this.carrito.set(refreshed);
  }

  private productInventoryFingerprint(product: Producto): string {
    return JSON.stringify({
      stock: product.stock_disponible ?? product.stock ?? null,
      options: (product.modificadores || []).flatMap(group => (group.opciones || []).map(option => [
        option.id,
        option.stock_disponible ?? option.stock ?? null,
      ])),
    });
  }

  private getTodayDateString(): string {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  private getOrderLocalDateString(orden: Order): string | null {
    const value = orden.fecha_orden || orden.created_at;
    if (!value) return null;

    // Las fechas con zona horaria deben convertirse primero a la hora local.
    if (/Z$|[+-]\d{2}:?\d{2}$/.test(value)) {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return null;
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }

    return value.slice(0, 10);
  }

  private normalizeOrderDate(value?: string | null): string | null {
    if (!value || !value.trim()) {
      return null;
    }

    const normalized = value.trim();

    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(normalized)) {
      return normalized.replace(' ', 'T');
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
      return `${normalized}T00:00:00`;
    }

    if (/^\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}(:\d{2})?$/.test(normalized)) {
      const cleaned = normalized.replace(' ', 'T');
      return cleaned.includes(':') && cleaned.split(':').length === 2 ? `${cleaned}:00` : cleaned;
    }

    if (/^\d{4}-\d{2}-\d{2}T\d{1,2}:\d{2}(?::\d{2})?$/.test(normalized)) {
      const dateTime = normalized.replace(' ', 'T');
      return dateTime.includes(':') && dateTime.split(':').length === 2 ? `${dateTime}:00` : dateTime;
    }

    const parsed = new Date(normalized);
    if (!Number.isNaN(parsed.getTime())) {
      const year = parsed.getFullYear();
      const month = String(parsed.getMonth() + 1).padStart(2, '0');
      const day = String(parsed.getDate()).padStart(2, '0');
      const hours = String(parsed.getHours()).padStart(2, '0');
      const minutes = String(parsed.getMinutes()).padStart(2, '0');
      const seconds = String(parsed.getSeconds()).padStart(2, '0');
      return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}`;
    }

    return null;
  }

  // ==================== HELPERS ====================
  trackByCategoria = (index: number, cat: Categoria) => cat.id;
}

