import { BreakpointObserver } from '@angular/cdk/layout';
import { CdkConnectedOverlay, CdkOverlayOrigin, ConnectedPosition } from '@angular/cdk/overlay';
import { ThemeService } from '@app/core/services/theme-service';
import { PreorderClock } from '../preorder-clock/preorder-clock';
import { normalizePreorderTime, preorderDateLabel, preorderLocalTime } from '../preorder-clock/preorder-time';
import { AnimatedCount } from '@app/shared/directives/animated-count';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import { CdkDrag, CdkDragHandle, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { orderCreatorLabel } from '../../services/order-creator';
import { agruparCarrito } from '../../services/cart-groups';
import { esGrupoGuarniciones, getDefaultCartModifiers } from '../../services/cart-default-modifiers';
import { Component, computed, untracked, DestroyRef, effect, ElementRef, inject, input, output, signal } from '@angular/core';
import { ConfiguracionService } from '@app/core/services/configuracion-service';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { EMPTY, timer, exhaustMap, catchError, finalize, map, Subscription } from 'rxjs';
import { CommonModule } from '@angular/common';
import { CartItem, CartItemModificador, ClienteSearch, Mesa, Order, PosService } from '@app/features/pos/services/pos-service';
import { MesasModalComponent } from '../mesas-modal/mesas-modal';
import { ConfirmDialogService } from '@app/shared/services/confirm-dialog-service';
import { ModificadorEstructurado, ModificadorOpcion, Producto, ProductoCombinacion, ProductoOpcion } from '@app/core/models/producto';
import { createDateTimeString, getCurrentTimeString, getTodayDateString, normalizeDateTimeValue, normalizeOrderDateValue } from './date-time-utils';
import { DatePicker } from '@app/shared/components/date-picker/date-picker';
import { Button, ButtonColor, ButtonSize } from '@app/shared/components/button/button';
import { formatCurrency } from '@app/core/config/currency.config';
import { Modal } from '@app/shared/components/modal/modal';
import { ToastrService } from 'ngx-toastr';
import { Icon, IconName } from '@app/shared/components/icon/icon';
import { ProductoService } from '@app/features/productos/services/producto-service';
import { modifierColorStyle } from '@app/core/utils/modifier-color';

interface CartAction {
  label: string;
  ariaLabel?: string;
  icon: IconName;
  color: ButtonColor;
  size: ButtonSize;
  disabled: boolean;
  run: () => void;
}


@Component({
  selector: 'app-cart-panel',
  standalone: true,
  imports: [CdkConnectedOverlay, CdkOverlayOrigin, PreorderClock, CommonModule, MesasModalComponent, DatePicker, Button, Modal, Icon, AnimatedCount, CdkTrapFocus, CdkDrag, CdkDragHandle, CdkDropList],
  templateUrl: './cart-panel.html',
  styleUrls: ['./cart-panel.css', './cart-panel-items.css', './cart-panel-modifiers.css', './cart-panel-actions.css', './cart-panel-preorder-summary.css'],
})
export class CartPanelComponent {
  private readonly productoService = inject(ProductoService);

  modifierChipStyle(item: CartItem, modificador: CartItemModificador): Record<string, string> | null {
    const color = (item.producto.modificadores || []).find(group => group.id === modificador.modificador_id)?.color_fondo;
    return modifierColorStyle(color);
  }

  cartModifierChips(item: CartItem): CartItemModificador[] {
    const seleccionados = item.modificadores ?? [];
    const producto = item.producto;
    if (this.operationMode() !== 'pos' || !/\b(?:pescados?|pollos?)\b/i.test(
      `${producto.nombre} ${producto.categoria?.nombre ?? ''}`
    )) return seleccionados;

    const grupos = (producto.modificadores ?? []).filter(esGrupoGuarniciones);
    if (!grupos.length) return seleccionados;
    const idsGrupos = new Set(grupos.map(grupo => grupo.id));
    const idsOpciones = new Set(grupos.flatMap(grupo => (grupo.opciones ?? []).map(opcion => opcion.id)));
    const esGuarnicion = (mod: CartItemModificador) => idsGrupos.has(mod.modificador_id) || idsOpciones.has(mod.opcion_id);
    const guarniciones = seleccionados.filter(esGuarnicion);
    if (!guarniciones.length) return seleccionados;

    const normales = getDefaultCartModifiers(producto).filter(esGuarnicion);
    const idsElegidos = new Set(guarniciones.map(mod => mod.opcion_id));
    const coincide = (ids: number[]) => ids.length === guarniciones.length
      && new Set(ids).size === idsElegidos.size && ids.every(id => idsElegidos.has(id));
    const alternativa = (producto.combinaciones ?? []).find(combinacion => combinacion.activo
      && ['alternativo', 'alternativa'].includes(combinacion.nombre.trim().toLowerCase())
      && coincide((combinacion.opciones ?? []).map(opcion => opcion.id).filter(id => idsOpciones.has(id))));
    const esNormal = coincide(normales.map(mod => mod.opcion_id));
    if (!esNormal && !alternativa) return seleccionados;

    const nombre = alternativa && (!esNormal || alternativa.id === item.combinacion_id) ? 'Alternativo' : 'Normal';
    const primera = guarniciones[0];

    const etiqueta = {
      ...primera,
      modificador_id: grupos.find(grupo => grupo.opciones?.some(opcion => opcion.id === primera.opcion_id))?.id
        ?? primera.modificador_id,
      opcion_nombre: nombre,
      precio_extra: guarniciones.reduce((total, mod) => total + Number(mod.precio_extra), 0),
    };
    return seleccionados.flatMap(mod => mod === primera ? [etiqueta] : esGuarnicion(mod) ? [] : [mod]);
  }
  stockAdjusted = output<void>();
  restockOption = signal<ModificadorOpcion | null>(null);
  restockQuantity = signal('1');
  restockSaving = signal(false);
  restockError = signal<string | null>(null);

  openOptionRestock(option: ModificadorOpcion): void {
    if (this.restockSaving() || !option.maneja_stock || option.activo === false) return;
    this.restockOption.set(option);
    this.restockQuantity.set('1');
    this.restockError.set(null);
  }

  closeOptionRestock(): void {
    if (!this.restockSaving()) this.restockOption.set(null);
  }

  confirmOptionRestock(): void {
    const option = this.restockOption();
    const quantity = Number(this.restockQuantity());
    if (!option || this.restockSaving()) return;
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      this.restockError.set('Ingresa una cantidad entera mayor que cero.');
      return;
    }
    this.restockSaving.set(true);
    this.restockError.set(null);
    this.productoService.crearAjusteStock({
      modificador_opcion_id: option.id, tipo: 'ENTRADA', cantidad: quantity,
      motivo: `Reabastecimiento desde POS: ${option.nombre}`,
    }).subscribe({
      next: () => {
        this.restockSaving.set(false);
        this.restockOption.set(null);
        this.toastr.success(`Se agregaron ${quantity} unidades de ${option.nombre}.`);
        this.stockAdjusted.emit();
      },
      error: error => {
        this.restockSaving.set(false);
        this.restockError.set(error?.error?.message || 'No se pudo reabastecer. Intenta nuevamente.');
      },
    });
  }
  readonly configuracion = inject(ConfiguracionService);
  private readonly configuracionSync = timer(0, 15000).pipe(
    exhaustMap(() => this.configuracion.cargar().pipe(catchError(() => EMPTY))),
    takeUntilDestroyed(inject(DestroyRef))
  ).subscribe();
  private readonly toastr = inject(ToastrService);
  private readonly hostElement = inject<ElementRef<HTMLElement>>(ElementRef);
  items = input<CartItem[]>([]);
  unitDiscountByItemId = input<Record<number, number>>({});
  itemsVisuales = computed(() => agruparCarrito(this.items(), this.unitDiscountByItemId()));
  private readonly cantidadPorProducto = computed(() => this.items().reduce((cantidades, item) => {
    cantidades[item.producto.id] = (cantidades[item.producto.id] ?? 0) + item.cantidad;
    return cantidades;
  }, {} as Record<number, number>));
  private modifierGroupIds: number[] = [];

  private lineasDelGrupo(item: CartItem): CartItem[] {
    return this.itemsVisuales().find(grupo => grupo.id === item.id)?.lineas ?? [item];
  }
  getStockShortage(item: CartItem): string | null {
    const forzado = this.forcedStockShortages().find(nombre =>
      nombre === item.producto.nombre || (item.modificadores || []).some(modificador => modificador.opcion_nombre === nombre)
    );
    if (forzado) return `Stock insuficiente de ${forzado}. Cambia la opción, el producto o la cantidad.`;
    const problemaProducto = this.getProductStockProblem(item);
    if (problemaProducto) return problemaProducto;
    for (const modificador of item.modificadores || []) {
      const opcion = (item.producto.modificadores || []).flatMap(grupo => grupo.opciones || []).find(valor => valor.id === modificador.opcion_id);
      if (!opcion?.maneja_stock || opcion.stock_disponible == null) continue;
      const necesarias = this.itemsVisuales().reduce((total, linea) => total + (linea.modificadores || []).filter(valor => valor.opcion_id === opcion.id).length * linea.cantidad, 0);
      const disponibles = Number(opcion.stock_disponible) + (this.modifierStockCredits()[opcion.id] || 0);
      if (necesarias > disponibles) return `${opcion.nombre}: necesita ${necesarias}, hay ${disponibles}.`;
    }
    return null;
  }
  subtotal = input<number>(0);
  discount = input<number>(0);
  total = input<number>(0);
  isProcessing = input<boolean>(false);
  orderTypeInput = input<'dine-in' | 'to-go' | 'delivery'>('dine-in');
  selectedClienteInput = input<ClienteSearch | null>(null);
  selectedMesaInput = input<Mesa | null>(null);
  orderDateInput = input<string | null>(null);
  reservationDateInput = input<string | null>(null);
  orderCommentInput = input<string>('');
  stockByProductId = input<Record<number, number>>({});
  modifierStockCredits = input<Record<number, number>>({});
  forcedStockShortages = input<string[]>([]);
  isEditing = input<boolean>(false);
  paidAmount = input<number>(0);
  remainingAmount = input<number>(0);
  hasPaymentHistory = input<boolean>(false);
  showHistoryButton = input<boolean>(false);
  isFullyPaid = input<boolean>(false);
  editingOrderIdInput = input<number | null>(null);
  panelResetVersion = input<number>(0);
  orders = input<Order[]>([]);
  cashierUserId = input<number | null>(null);
  private readonly destroyRef = inject(DestroyRef);
  private clienteLookup?: Subscription;
  deletedItems = input<CartItem[]>([]);
  hasChanges = input<boolean>(false);
  operationMode = input<'pos' | 'preorden'>('pos');
  primaryActionLabelOverride = input<string | null>(null);
  allowReservationControls = input(true);
  reservationActivated = input(false);
  canCancelReservation = computed(() => this.allowReservationControls() && this.operationMode() === 'pos' && !this.reservationActivated());

  quantityChanged = output<{ itemId: number; cantidad: number }>();
  itemRemoved = output<number>();
  checkoutRequested = output<void>();
  payLaterRequested = output<void>();
  cartCleared = output<void>();
  orderTypeChanged = output<'dine-in' | 'to-go' | 'delivery'>();
  orderDateChanged = output<string | null>();
  reservationDateChanged = output<string | null>();
  orderCommentChanged = output<string>();
  clienteSelected = output<ClienteSearch | null>();
  mesaSelected = output<Mesa | null>();
  refundRequested = output<void>();
  undoChangesRequested = output<void>();
  viewHistoryRequested = output<void>();
  editRequested = output<void>();
  existingOrderSelected = output<number>();
  itemModifiersChanged = output<{ itemId: number; modificadores: CartItemModificador[]; combinacion_id?: number; combinacion_nombre?: string }>();
  modifierBatchApplied = output<{ itemId: number; quantity: number; modificadores: CartItemModificador[]; combinacion_id?: number; combinacion_nombre?: string }>();
  modifierModalClosed = output<{ itemId: number; completed: boolean }>();
  modifierDraftReservationChanged = output<{
    original: CartItemModificador[];
    draft: CartItemModificador[];
    quantity: number;
  } | null>();
  modifierReservationRequested = output<{
    reservation: { original: CartItemModificador[]; draft: CartItemModificador[]; quantity: number };
    accept: () => void;
    reject: (message: string) => void;
  }>();
  itemNoteChanged = output<{ itemId: number; nota: string }>();
  itemDestinationChanged = output<{ itemId: number; destino: 'mesa' | 'llevar' | 'delivery'; cantidad: number }>();
  itemDiscountChanged = output<{ itemId: number; tipo: 'porcentaje' | 'monto'; valor: number }>();

  // Estados locales para el carrito
  orderType = signal<'dine-in' | 'to-go' | 'delivery'>('dine-in');
  selectedCliente = signal<ClienteSearch | null>(null);
  selectedMesa = signal<Mesa | null>(null);
  orderDate = signal<string | null>(null);
  orderTime = signal<string | null>(null);
  reservationDate = signal<string | null>(null);
  reservationTime = signal<string | null>(null);
  reservationEditorOpen = signal(false);
  showMobileDetails = signal<boolean>(false);
  showMobileActions = signal<boolean>(false);
  readonly cartTheme = inject(ThemeService).theme;
  readonly useCartActionFan = toSignal(inject(BreakpointObserver)
    .observe('(max-width: 700px), (max-width: 1366px) and (pointer: coarse)')
    .pipe(map(result => result.matches)), { initialValue: false });
  readonly cartActionPositions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'bottom' },
  ];
  readonly secondaryCartActions = computed<CartAction[]>(() => {
    const actions: CartAction[] = [];
    const busy = this.isProcessing();
    if (this.shouldShowPayLater()) {
      actions.push({ label: 'Pagar después', ariaLabel: 'Crear orden como adeudado sin pago',
        icon: 'clock', color: 'secondary', size: 'medium', disabled: !this.items().length || busy, run: () => this.onPayLater() });
    }
    if (this.showExtraHistoryButton()) {
      actions.push({ label: 'Ver historial', icon: 'report', color: 'light', size: 'medium', disabled: busy, run: () => this.onViewHistory() });
    }
    if (!this.isEditing()) {
      actions.push({ label: 'Cancelar', ariaLabel: 'Limpiar carrito y empezar de nuevo',
        icon: 'trash', color: 'danger', size: 'small', disabled: busy, run: () => this.onCancelOrder() });
    } else if (this.hasChanges()) {
      actions.push({ label: 'Deshacer cambios', ariaLabel: 'Deshacer todos los cambios realizados en esta orden',
        icon: 'arrow-left', color: 'light', size: 'small', disabled: busy, run: () => this.onUndoChanges() });
    }
    return actions;
  });

  readonly cartActionNodes = computed(() => {
    const actions = this.secondaryCartActions();
    const arc = [{ x: 16, y: 65 }, { x: 36, y: 43 }, { x: 60, y: 27 }, { x: 84, y: 15 }];
    const slots = actions.length === 2 ? [arc[0], arc[3]]
      : actions.length === 3 ? [arc[0], arc[2], arc[3]]
      : arc;
    return actions.map((action, index) => ({ action, ...slots[index] }));
  });

  itemNotes = signal<Map<number, string>>(new Map());
  openItemNotes = signal<Set<number>>(new Set());
  recentlyAddedItemId = signal<number | null>(null);
  modifierCopySourceId = signal<number | null>(null);
  modifierCopyTargetId = signal<number | null>(null);
  modifierCopyActive = signal<boolean>(false);
  modifierCopyPosition = signal({ x: 0, y: 0 });
  private modifierCopyTimer: ReturnType<typeof setTimeout> | null = null;
  private modifierCopyPointerId: number | null = null;
  private modifierCopyOrigin = { x: 0, y: 0 };
  private modifierCopyCaptureElement: HTMLElement | null = null;

  // Cliente quick-select
  searchQuery = signal<string>('');
  clientesResults = signal<ClienteSearch[]>([]);
  selectedSearchResultIndex = signal(-1);
  isLoadingClientes = signal<boolean>(false);
  isCreatingCliente = signal<boolean>(false);
  private pendingClienteActions: Array<() => void> = [];

  // Mesas modal
  openMesasModal = signal<boolean>(false);
  mesas = signal<Mesa[]>([]);
  orderCommentExpanded = signal(false);

  // Modificadores por item
  modifierModalOpen = signal<boolean>(false);
  modifierModalItem = signal<CartItem | null>(null);
  draftModifiers = signal<CartItemModificador[]>([]);
  selectedCombinationId = signal<number | null>(null);
  modifierBatchSize = signal<number>(1);
  modifierRemainingUnits = signal<number>(0);
  modifierTotalUnits = signal<number>(0);
  modifierSelectionError = signal<string | null>(null);
  modifierProgressMessage = signal<string>('');
  modifierReservationPending = signal(false);
  private confirmedDraftModifiers: CartItemModificador[] = [];
  private queuedDraftModifiers: CartItemModificador[] | null = null;
  private modifierProgressTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly draftReservationEffect = effect(() => {
    const item = this.modifierModalItem();
    if (!this.modifierModalOpen() || !item) {
      this.modifierDraftReservationChanged.emit(null);
      return;
    }
    this.modifierDraftReservationChanged.emit({
      original: (item.modificadores || []).map(mod => ({ ...mod })),
      draft: this.draftModifiers().map(mod => ({ ...mod })),
      quantity: this.modifierBatchSize(),
    });
  });

  private requestDraftModifiers(next: CartItemModificador[]): void {
    const item = this.modifierModalItem();
    if (!item) return;

    const optimisticDraft = next.map(mod => ({ ...mod }));
    const previousDraft = this.draftModifiers();
    this.draftModifiers.set(optimisticDraft);
    this.selectClosestCombination(optimisticDraft);
    this.modifierSelectionError.set(null);

    // Las opciones sin inventario son elecciones normales: no necesitan tocar
    // el servidor ni esperar una reserva entre cajas.
    if (!this.hasStockModifierChange(item, previousDraft, optimisticDraft)) {
      this.confirmedDraftModifiers = this.mergeNonStockModifiers(
        item,
        this.confirmedDraftModifiers,
        optimisticDraft,
      );
      return;
    }

    if (this.modifierReservationPending()) {
      this.queuedDraftModifiers = optimisticDraft;
      return;
    }

    this.sendDraftReservation(optimisticDraft);
  }

  private sendDraftReservation(next: CartItemModificador[]): void {
    const item = this.modifierModalItem();
    if (!item) return;
    this.modifierReservationPending.set(true);
    this.modifierReservationRequested.emit({
      reservation: {
        original: (item.modificadores || []).map(mod => ({ ...mod })),
        draft: next.map(mod => ({ ...mod })),
        quantity: this.modifierBatchSize(),
      },
      accept: () => {
        this.confirmedDraftModifiers = this.mergeNonStockModifiers(
          item,
          next,
          this.draftModifiers(),
        );
        this.modifierReservationPending.set(false);
        this.modifierSelectionError.set(null);
        const queued = this.queuedDraftModifiers;
        this.queuedDraftModifiers = null;
        if (queued) this.sendDraftReservation(queued);
      },
      reject: message => {
        this.queuedDraftModifiers = null;
        this.draftModifiers.set(this.mergeNonStockModifiers(
          item,
          this.confirmedDraftModifiers,
          this.draftModifiers(),
        ));
        this.modifierReservationPending.set(false);
        this.modifierSelectionError.set(message);
      },
    });
  }

  private hasStockModifierChange(
    item: CartItem,
    previous: CartItemModificador[],
    next: CartItemModificador[],
  ): boolean {
    const countStockOptions = (modifiers: CartItemModificador[]) => modifiers.reduce((counts, modifier) => {
      if (!this.optionForItem(item, modifier.opcion_id)?.maneja_stock) return counts;
      counts.set(modifier.opcion_id, (counts.get(modifier.opcion_id) || 0) + 1);
      return counts;
    }, new Map<number, number>());
    const before = countStockOptions(previous);
    const after = countStockOptions(next);
    return [...new Set([...before.keys(), ...after.keys()])]
      .some(optionId => (before.get(optionId) || 0) !== (after.get(optionId) || 0));
  }

  private mergeNonStockModifiers(
    item: CartItem,
    stockSource: CartItemModificador[],
    nonStockSource: CartItemModificador[],
  ): CartItemModificador[] {
    return [
      ...stockSource.filter(modifier => this.optionForItem(item, modifier.opcion_id)?.maneja_stock),
      ...nonStockSource.filter(modifier => !this.optionForItem(item, modifier.opcion_id)?.maneja_stock),
    ].map(modifier => ({ ...modifier }));
  }

  // Snapshot para detectar cambios durante edición
  private initialSnapshot = signal<{
    total: number;
    itemsHash: string;
    clienteId: number | null;
    mesaId: number | null;
    orderType: 'dine-in' | 'to-go' | 'delivery';
    orderDate: string | null;
    reservationDate: string | null;
    reservationTime: string | null;
    notesHash: string;
  } | null>(null);

  hasEdits = computed<boolean>(() => {
    const snap = this.initialSnapshot();
    if (!this.isEditing() || !snap) return false;
    // La pantalla principal también detecta cambios del comentario general.
    if (this.hasChanges()) return true;
    // compare totals
    if (Number(this.total()) !== Number(snap.total)) return true;
    // compare items
    const currentItemsHash = JSON.stringify(this.items().map(i => ({ id: i.id, cantidad: i.cantidad, precio_unitario: i.precio_unitario, modificadores: (i.modificadores || []).map(m=>({ modificador_id: m.modificador_id, opcion_id: m.opcion_id })) })));
    if (currentItemsHash !== snap.itemsHash) return true;
    // cliente/mesa/type/date
    const clienteId = this.selectedCliente()?.id ?? null;
    if (clienteId !== snap.clienteId) return true;
    const mesaId = this.selectedMesa()?.id ?? null;
    if (mesaId !== snap.mesaId) return true;
    if (this.orderType() !== snap.orderType) return true;
    if ((this.orderDate() ?? null) !== snap.orderDate) return true;
    if ((this.reservationDate() ?? null) !== snap.reservationDate) return true;
    if ((this.reservationTime() ?? null) !== snap.reservationTime) return true;
    // notes
    const notesObj: Record<number,string> = {};
    Array.from(this.itemNotes().entries()).forEach(([k,v]) => notesObj[k] = v);
    const notesHash = JSON.stringify(notesObj);
    if (notesHash !== snap.notesHash) return true;
    return false;
  });

  shouldShowPrimaryAction = computed<boolean>(() => {
    // Always show primary when not editing
    if (!this.isEditing()) return true;

    // Una edición con cambios siempre necesita una acción para guardarlos,
    // aunque el total y el saldo monetario no hayan variado.
    if (this.hasEdits()) return true;

    // El saldo pendiente se muestra limitado a cero, por lo que no permite
    // distinguir una orden saldada de otra con dinero pendiente de devolver.
    // El balance real sí conserva ese excedente negativo.
    if (this.getCurrentBalance() < 0) return true;

    // When editing, compute delta vs snapshot
    const snap = this.initialSnapshot();
    const delta = snap ? Number(this.total()) - Number(snap.total) : 0;

    // If delta changes amount, show primary (charge/refund)
    if (delta > 0 || delta < 0) return true;

    // If there is still a remaining amount to collect, show primary
    if (Number(this.remainingAmount()) > 0) return true;

    // Otherwise, do not show primary action (history is shown via separate button)
    return false;
  });

  // Long-press handling
  longPressTimer: any = null;
  longPressTriggered = signal<boolean>(false);
  private previousSelectedClienteId: number | null | undefined = undefined;

  constructor(private posService: PosService, private confirmDialog: ConfirmDialogService) {
    let previousReservationInput: string | null | undefined;
    let previousItemIds = new Set<number>();
    let addedItemTimer: ReturnType<typeof setTimeout> | null = null;

    effect(() => {
      this.panelResetVersion();
      this.showMobileDetails.set(false);
      this.showMobileActions.set(false);
      this.reservationEditorOpen.set(false);
    });

    effect(() => {
      if (this.items().length === 0) {
        this.showMobileDetails.set(false);
        this.showMobileActions.set(false);
      }
    });

    effect(() => {
      const ids = this.items().map(item => item.id);
      const addedId = previousItemIds.size > 0
        ? ids.find(id => !previousItemIds.has(id))
        : undefined;
      previousItemIds = new Set(ids);

      if (addedId === undefined) return;
      this.recentlyAddedItemId.set(addedId);
      setTimeout(() => {
        const addedElement = this.hostElement.nativeElement
          .querySelector(`[data-cart-item-id="${addedId}"]`) as HTMLElement | null;
        addedElement?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
      if (addedItemTimer) clearTimeout(addedItemTimer);
      addedItemTimer = setTimeout(() => this.recentlyAddedItemId.set(null), 1200);
    });

    effect(() => {
      this.orderType.set(this.orderTypeInput());
      this.selectedCliente.set(this.selectedClienteInput());
      this.selectedMesa.set(this.selectedMesaInput());
      const incomingDate = this.orderDateInput();
      const normalized = normalizeDateTimeValue(incomingDate);
      this.orderDate.set(normalized?.date ?? getTodayDateString());
      this.orderTime.set(normalized?.time ?? (this.isEditing() ? null : getCurrentTimeString()));

      const incomingReservation = this.reservationDateInput();
      const reservationNormalized = normalizeDateTimeValue(normalizePreorderTime(incomingReservation));
      this.reservationDate.set(reservationNormalized?.date ?? null);
      this.reservationTime.set(reservationNormalized?.time ?? null);

      if (previousReservationInput !== undefined && previousReservationInput !== incomingReservation) {
        this.reservationEditorOpen.set(false);
      }
      previousReservationInput = incomingReservation;

      const nextNotes = new Map<number, string>();
      this.items().forEach((item) => {
        const note = item.nota?.trim();
        if (note) {
          nextNotes.set(item.id, note);
        }
      });
      this.itemNotes.set(nextNotes);

      // Leer el destino sin suscribir este efecto a sus propias escrituras.
      const modalItem = untracked(this.modifierModalItem);
      if (modalItem) {
        const refreshedModalItem = agruparCarrito(this.items().filter(item => this.modifierGroupIds.includes(item.id)), this.unitDiscountByItemId())[0];
        if (refreshedModalItem && JSON.stringify(refreshedModalItem) !== JSON.stringify(modalItem)) {
          this.modifierModalItem.set(refreshedModalItem);
        }
      }

      const currentCliente = this.selectedClienteInput();
      const currentClienteId = currentCliente?.id ?? null;
      if (this.previousSelectedClienteId !== undefined && this.previousSelectedClienteId !== null && currentClienteId === null) {
        this.searchQuery.set('');
        this.clientesResults.set([]);
      }
      this.previousSelectedClienteId = currentClienteId;
    });

    // Capturar snapshot inicial cuando entramos en modo edición
    let wasEditing = false;
    effect(() => {
      const editing = this.isEditing();
      const orderId = this.editingOrderIdInput();
      if (editing && !wasEditing) {
        // rising edge: capture snapshot
        const itemsHash = JSON.stringify(this.items().map(i => ({ id: i.id, cantidad: i.cantidad, precio_unitario: i.precio_unitario, modificadores: (i.modificadores || []).map(m=>({ modificador_id: m.modificador_id, opcion_id: m.opcion_id })) })));
        const notesObj: Record<number,string> = {};
        Array.from(this.itemNotes().entries()).forEach(([k,v]) => notesObj[k] = v);
        this.initialSnapshot.set({
          total: Number(this.total()),
          itemsHash,
          clienteId: this.selectedCliente()?.id ?? null,
          mesaId: this.selectedMesa()?.id ?? null,
          orderType: this.orderType(),
          orderDate: this.orderDate() ?? null,
          reservationDate: this.reservationDate() ?? null,
          reservationTime: this.reservationTime() ?? null,
          notesHash: JSON.stringify(notesObj),
        });
      }
      if (!editing) {
        this.initialSnapshot.set(null);
      }
      wasEditing = editing;
    });
  }

  onChangeOrderType(type: 'dine-in' | 'to-go' | 'delivery'): void {
    if (this.longPressTriggered()) {
      // Solo ignorar el click sintético que sigue a una pulsación larga del
      // propio botón Mesa. Nunca consumir el primer click sobre Llevar.
      this.longPressTriggered.set(false);
      if (type === 'dine-in') return;
    }
    this.orderType.set(type);
    this.orderTypeChanged.emit(type);
  }

  onIncreaseQuantity(item: CartItem): void {
    if (!this.canIncreaseQuantity(item)) {
      this.toastr.warning(this.getIncreaseStockProblem(item) || 'No hay stock suficiente para aumentar la cantidad.');
      return;
    }

    const lineas = this.lineasDelGrupo(item);
    const destino = lineas.find(linea => !linea.orden_detalle_id) ?? lineas[0];
    this.quantityChanged.emit({ itemId: destino.id, cantidad: destino.cantidad + 1 });
  }

  onDecreaseQuantity(item: CartItem): void {
    const lineas = [...this.lineasDelGrupo(item)].reverse();
    const destino = lineas.find(linea => !linea.orden_detalle_id) ?? lineas[0];
    if (destino.cantidad > 1) {
      this.quantityChanged.emit({ itemId: destino.id, cantidad: destino.cantidad - 1 });
    } else {
      this.itemRemoved.emit(destino.id);
    }
  }

  onRemoveItem(itemId: number): void {
    const grupo = this.itemsVisuales().find(item => item.id === itemId);
    for (const linea of grupo?.lineas ?? []) this.itemRemoved.emit(linea.id);
  }

  toggleItemDestination(item: CartItem): void {
    if (this.isProcessing()) return;
    const lineas = this.lineasDelGrupo(item);
    const origen = lineas.find(linea => !linea.orden_detalle_id) ?? lineas[0];
    if (!origen) return;
    const destinoActual = this.itemDestination(item);
    const destinoSiguiente = destinoActual === 'mesa' ? 'llevar' : destinoActual === 'llevar' ? 'delivery' : 'mesa';
    this.itemDestinationChanged.emit({
      itemId: origen.id,
      destino: destinoSiguiente,
      cantidad: 1,
    });
  }

  itemDestination(item: CartItem): NonNullable<CartItem['destino_entrega']> {
    return item.destino_entrega ?? (this.orderType() === 'dine-in' ? 'mesa' : this.orderType() === 'delivery' ? 'delivery' : 'llevar');
  }

  itemDestinationName(item: CartItem): string {
    return { mesa: 'Mesa', llevar: 'Para llevar', delivery: 'Delivery' }[this.itemDestination(item)];
  }

  itemDestinationStateLabel(item: CartItem): string {
    const destino = this.itemDestination(item);
    if (destino === 'delivery') return '\u{1F69A} DELIVERY';
    if (destino === 'llevar') return '\u{1F6CD} PARA LLEVAR';
    if (destino === 'mesa') return '🍽 MESA';
    if (this.orderType() === 'delivery') return '🚚 DELIVERY';
    if (this.orderType() === 'to-go') return '🛍 PARA LLEVAR';
    return (item.destino_entrega ?? 'mesa') === 'mesa' ? '🍽 MESA' : '🛍 PARA LLEVAR';
  }

  itemDestinationActionLabel(item: CartItem): string {
    const varias = item.cantidad > 1;
    const destino = this.itemDestination(item);
    if (destino === 'mesa') return `→ Llevar${varias ? ' 1' : ''}`;
    if (destino === 'llevar') return `→ Delivery${varias ? ' 1' : ''}`;
    if (destino === 'delivery') return `→ Mesa${varias ? ' 1' : ''}`;
    if (destino === 'mesa' && this.orderType() === 'delivery') return `→ Delivery${varias ? ' 1' : ''}`;
    return destino === 'mesa'
      ? `→ Llevar${varias ? ' 1' : ''}`
      : `→ Mesa${varias ? ' 1' : ''}`;
  }

  itemDestinationActionTitle(item: CartItem): string {
    const destino = this.itemDestination(item);
    if (destino === 'mesa') return 'Mover una unidad de este producto a Para llevar';
    if (destino === 'llevar') return 'Mover una unidad de este producto a Delivery';
    if (destino === 'delivery') return 'Mover una unidad de este producto a Mesa';
    if (destino === 'mesa' && this.orderType() === 'delivery') {
      return 'Mover una unidad de este producto a Delivery';
    }
    return destino === 'mesa'
      ? 'Mover una unidad de este producto a Para llevar'
      : 'Mover una unidad de este producto a Mesa';
  }

  private clearSearch(): void {
    this.searchQuery.set('');
    this.clientesResults.set([]);
    this.selectedSearchResultIndex.set(-1);
  }

  onCheckout(): void {
    this.continueWithCliente(() => this.checkoutRequested.emit());
  }

  onPrimaryAction(): void {
    if (!this.isEditing() && this.hasPastReservation()) return;
    const action = this.getPrimaryActionType();
    switch (action) {
      case 'checkout':
        this.onCheckout();
        break;
      case 'refund':
        this.onRefundRequested();
        break;
      case 'history':
        this.onViewHistory();
        break;
      case 'edit':
        this.onEditAction();
        break;
      default:
        this.onCheckout();
    }
  }

  onViewHistory(): void {
    this.viewHistoryRequested.emit();
  }

  onEditAction(): void {
    this.continueWithCliente(() => this.editRequested.emit());
  }

  onUndoChanges(): void {
    this.undoChangesRequested.emit();
  }

  toggleOrderComment(): void {
    if (this.orderCommentExpanded()) {
      this.orderCommentExpanded.set(false);
      this.focusProductSearch();
      return;
    }
    this.orderCommentExpanded.set(true);
    setTimeout(() => {
      const textarea = this.hostElement.nativeElement.querySelector<HTMLTextAreaElement>('.order-comment-field textarea');
      textarea?.focus({ preventScroll: true });
      textarea?.setSelectionRange(textarea.value.length, textarea.value.length);
    });
  }

  finishOrderComment(event?: Event): void {
    if (event instanceof FocusEvent && event.relatedTarget instanceof Element
      && event.relatedTarget.closest('.order-comment-toggle')) return;
    if (event instanceof KeyboardEvent) event.preventDefault();
    this.orderCommentExpanded.set(false);
    this.focusProductSearch();
  }

  hasOrderComment(): boolean {
    return this.orderCommentInput().trim().length > 0;
  }

  onRefundRequested(): void {
    this.refundRequested.emit();
  }

  onPayLater(): void {
    this.continueWithCliente(() => this.payLaterRequested.emit());
  }

  selectExistingOrder(order: Order): void {
    if (!order?.id) {
      return;
    }
    this.searchQuery.set('');
    this.clientesResults.set([]);
    this.existingOrderSelected.emit(order.id);
  }

  getPendingOrderRemainingAmount(order: Order): number {
    if (typeof order.saldo_pendiente === 'number') {
      return Math.max(0, order.saldo_pendiente);
    }
    const paid = (order.pagos || []).reduce((sum, pago) => sum + parseFloat(pago.monto_pagado.toString()), 0);
    return Math.max(0, Number(order.total) - paid);
  }

  private getCurrentBalance(): number {
    const total = Number(this.total());
    const paid = Number(this.paidAmount());
    const balance = total - paid;
    return Math.round((balance + Number.EPSILON) * 100) / 100;
  }

  getPrimaryActionLabel(): string {
    if (this.primaryActionLabelOverride()) return this.primaryActionLabelOverride()!;
    if (this.operationMode() === 'preorden') return this.isEditing() ? 'Guardar cambios' : 'Guardar preorden';
    if (!this.isEditing()) {
      return 'Cobrar · F9';
    }

    const balance = this.getCurrentBalance();
    if (balance > 0) {
      return `Cobrar ${this.formatPrice(balance)} · F9`;
    }
    if (balance < 0) {
      return `Devolver ${this.formatPrice(Math.abs(balance))}`;
    }

    if (Number(this.remainingAmount()) === 0 && !this.hasEdits()) return 'Ver historial';

    if (this.hasEdits()) return 'Guardar cambios';
    if (this.showHistoryButton()) return 'Ver historial';
    return 'Guardar cambios';
  }

  getPrimaryActionType(): 'checkout' | 'refund' | 'history' | 'edit' {
    if (!this.isEditing()) {
      return 'checkout';
    }
    // En el editor reutilizado por Servicio, el botón principal siempre debe
    // actualizar la orden existente. El saldo se cobra después desde el flujo
    // correspondiente; no debe convertir el guardado en una preorden nueva.
    if (this.operationMode() === 'preorden') return 'edit';

    const balance = this.getCurrentBalance();
    if (balance > 0) return 'checkout';
    if (balance < 0) return 'refund';

    if (Number(this.remainingAmount()) === 0 && !this.hasEdits()) return 'history';

    if (this.hasEdits()) return 'edit';
    if (this.showHistoryButton()) return 'history';
    return 'edit';
  }

  shouldShowPayLater(): boolean {
    return this.operationMode() === 'pos' && !this.isEditing();
  }

  showExtraHistoryButton(): boolean {
    // Show history button by default during edit mode
    return this.isEditing();
  }

  showSeparateSaveAction(): boolean {
    return this.isEditing() && this.hasEdits() && this.getPrimaryActionType() !== 'edit';
  }

  private hasMeaningfulOrderEdits(): boolean {
    return this.isEditing() && this.items().length > 0;
  }

  orderCreator(orden: Order) {
    return orderCreatorLabel(orden, this.cashierUserId());
  }

  private normalizarBusqueda(value: string): string {
    return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es').trim().replace(/\s+/g, ' ');
  }

  orderSuggestions = computed<Order[]>(() => {
    const query = this.normalizarBusqueda(this.searchQuery());
    if (!query || !Array.isArray(this.orders()) || this.orders().length === 0) {
      return [];
    }

    const workDate = this.getOrderDateValue();

    return this.orders().filter((orden) => {
      const fecha = normalizeOrderDateValue(orden.fecha_orden || orden.created_at);
      if (!fecha || fecha !== workDate) {
        return false;
      }

      const orderNumber = orden.numero_orden?.toString() || orden.id.toString();
      const clienteName = orden.cliente_nombre || '';
      const mesaNumber = orden.mesa?.numero?.toString() || '';
      const remaining = this.getPendingOrderRemainingAmount(orden).toString();

      return [orderNumber, clienteName, mesaNumber, remaining].some((value) =>
        this.normalizarBusqueda(value).includes(query)
      );
    });
  });

  onCancelOrder(): void {
    this.confirmDialog.confirm({
      title: 'Cancelar orden',
      message: '¿Estás seguro de cancelar esta orden? Esta acción no se puede deshacer.',
      confirmText: 'Cancelar orden',
      confirmColor: 'danger',
    }).subscribe((result) => {
      if (result) {
        this.itemNotes.set(new Map());
        this.orderType.set('dine-in');
        this.selectedCliente.set(null);
        this.selectedMesa.set(null);
        this.orderDate.set(null);
        this.orderTime.set(null);
        this.reservationDate.set(null);
        this.reservationTime.set(null);
        this.orderDateChanged.emit(null);
        this.reservationDateChanged.emit(null);
        this.searchQuery.set('');
        this.clientesResults.set([]);
        this.clienteSelected.emit(null);
        this.mesaSelected.emit(null);
        this.orderTypeChanged.emit('dine-in');
        this.cartCleared.emit();
      }
    });
  }

  getItemSubtotal(item: CartItem): number {
    const modificadoresExtra = (item.modificadores || []).reduce(
      (sum, mod) => sum + mod.precio_extra,
      0
    );
    return (item.precio_unitario + modificadoresExtra) * item.cantidad;
  }

  getDiscountConfig(item: CartItem) {
    return this.selectedCliente()?.descuentos?.find(descuento =>
      descuento.activo !== false && Number(descuento.producto_id) === Number(item.producto.id));
  }

  getItemDiscount(item: CartItem): number {
    const descuentoUnitario = this.unitDiscountByItemId()[item.id];
    if (descuentoUnitario != null) return descuentoUnitario * item.cantidad;
    const regla = this.getDiscountConfig(item);
    if (!regla) return 0;
    const tipo = item.descuento_tipo ?? regla.tipo;
    const valor = Number(item.descuento_valor ?? regla.valor);
    const precio = Number(item.precio_unitario);
    return Math.min(precio, tipo === 'porcentaje' ? Math.round(precio * Math.min(valor, 100)) / 100 : valor) * item.cantidad;
  }

  getItemUnitDiscount(item: CartItem): number {
    return item.cantidad > 0 ? this.getItemDiscount(item) / item.cantidad : 0;
  }

  getDiscountedUnitPrice(item: CartItem): number {
    return Math.max(0, Number(item.precio_unitario) - this.getItemUnitDiscount(item));
  }

  getItemTotalAfterDiscount(item: CartItem): number {
    return Math.max(0, this.getItemSubtotal(item) - this.getItemDiscount(item));
  }

  getDiscountValue(item: CartItem): number {
    return Number(item.descuento_valor ?? (this.unitDiscountByItemId()[item.id] === 0 ? 0 : this.getDiscountConfig(item)?.valor) ?? 0);
  }

  changeItemDiscount(item: CartItem, tipo: 'porcentaje' | 'monto', rawValue: string, input?: HTMLInputElement): void {
    const parsed = Number(rawValue);
    const valor = Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
    const limite = tipo === 'porcentaje' ? 100 : Number(item.precio_unitario);
    const valorLimitado = Math.min(limite, valor);
    if (input && valorLimitado !== parsed) input.value = valorLimitado.toString();
    this.itemDiscountChanged.emit({ itemId: item.id, tipo, valor: valorLimitado });
  }

  canIncreaseQuantity(item: CartItem): boolean {
    return !this.isProcessing() && !this.getIncreaseStockProblem(item);
  }

  private getProductStockProblem(item: CartItem, adicionales = 0): string | null {
    if (!item.producto.maneja_stock) return null;
    const disponibles = this.stockByProductId()[item.producto.id] ?? item.producto.stock_disponible ?? item.producto.stock;
    if (disponibles == null) return adicionales ? `No se pudo verificar el stock de ${item.producto.nombre}.` : null;
    const necesarias = (this.cantidadPorProducto()[item.producto.id] ?? item.cantidad) + adicionales;
    return necesarias > disponibles ? `Stock insuficiente: necesita ${necesarias}, hay ${disponibles}.` : null;
  }

  private productModifierOptions(producto: Producto): ModificadorOpcion[] {
    const groups = (producto.modificadores || (producto as any).modificadores_estructurados || []) as ModificadorEstructurado[];
    return groups.flatMap(group => group.opciones || []);
  }

  private optionForItem(item: CartItem, opcionId: number): ModificadorOpcion | undefined {
    return this.productModifierOptions(item.producto).find(option => option.id === opcionId);
  }

  getOptionCartUsage(opcionId: number): number {
    return this.items().reduce((total, item) => total + (item.modificadores || []).filter(mod => mod.opcion_id === opcionId).length * item.cantidad, 0);
  }

  private effectiveOptionStock(option: ModificadorOpcion): number | null {
    if (option.stock_disponible == null) return null;
    return Number(option.stock_disponible) + (this.modifierStockCredits()[option.id] || 0);
  }

  getOptionAvailabilityLabel(option: ModificadorOpcion): string | null {
    const remaining = this.getOptionRemaining(option);
    if (remaining === null) return null;
    if (remaining <= 0) return 'Agotada';
    if (remaining === 1) return 'Última disponible';
    return `${remaining} disponibles`;
  }

  shouldShowOptionImage(option: ModificadorOpcion): boolean {
    return option.mostrar_imagen === true && !!option.imagen_url;
  }

  getOptionRemaining(option: ModificadorOpcion): number | null {
    if (option.stock_disponible == null) return null;
    let projectedUsage = this.getOptionCartUsage(option.id);
    const item = this.modifierModalItem();
    if (item) {
      const batchSize = this.modifierBatchSize();
      const previousCount = (item.modificadores || []).filter(mod => mod.opcion_id === option.id).length;
      const draftCount = this.draftModifiers().filter(mod => mod.opcion_id === option.id).length;
      projectedUsage = projectedUsage - previousCount * batchSize + draftCount * batchSize;
    }
    return Math.max(0, this.effectiveOptionStock(option)! - projectedUsage);
  }

  getItemModifierStockWarning(item: CartItem): string | null {
    const messages = [...new Set((item.modificadores || []).map(mod => {
      const option = this.optionForItem(item, mod.opcion_id);
      if (!option || option.stock_disponible == null) return null;
      const used = this.getOptionCartUsage(option.id);
      const effectiveStock = this.effectiveOptionStock(option)!;
      return used > effectiveStock ? `${option.nombre}: faltan ${used - effectiveStock}` : null;
    }).filter((message): message is string => !!message))];
    return messages.length ? `Límite de stock: ${messages.join(' · ')}` : null;
  }

  private getModifierStockProblem(item: CartItem, nextQuantity: number): string | null {
    const currentCounts = new Map<number, number>();
    (item.modificadores || []).forEach(mod => currentCounts.set(mod.opcion_id, (currentCounts.get(mod.opcion_id) || 0) + 1));
    for (const [opcionId, count] of currentCounts) {
      const option = this.optionForItem(item, opcionId);
      if (!option || option.stock_disponible == null) continue;
      const projected = this.getOptionCartUsage(opcionId) - count * item.cantidad + count * nextQuantity;
      const effectiveStock = this.effectiveOptionStock(option)!;
      if (projected > effectiveStock) return `Esta orden puede usar hasta ${effectiveStock} unidades de ${option.nombre}; el carrito usaría ${projected}.`;
    }
    return null;
  }

  private getIncreaseStockProblem(item: CartItem): string | null {
    return this.getProductStockProblem(item, 1) ?? this.getModifierStockProblem(item, item.cantidad + 1);
  }

  hasProductModifiers(item: CartItem): boolean {
    const producto = item.producto as any;
    const modifiers = (producto?.modificadores || producto?.modificadores_estructurados || []) as ModificadorEstructurado[];
    return Array.isArray(modifiers) && modifiers.some((group) => (group.opciones || []).some((option) => option.activo !== false));
  }

  getOrderDateValue(): string {
    return this.orderDate() ?? getTodayDateString();
  }

  getOrderDateInputValue(): string {
    const dateValue = this.orderDate() ?? getTodayDateString();
    const timeValue = this.orderTime() ?? '';
    return timeValue ? `${dateValue}T${timeValue}` : dateValue;
  }

  getOrderTimeValue(): string {
    return this.orderTime() ?? '';
  }

  hasPastReservation(): boolean {
    const value = normalizePreorderTime(this.reservationValue());
    return !!value && value <= preorderLocalTime(new Date());
  }

  reservationValue(): string | null {
    const date = this.reservationDate();
    const time = this.reservationTime();
    return date && time ? createDateTimeString(date, time) : null;
  }

  clearOrderTime(): void {
    this.orderTime.set(null);
    this.emitOrderDateTime();
  }

  addMinutesToOrderDate(minutes: number): void {
    const now = new Date();
    const calculated = new Date(now.getTime() + minutes * 60000);
    const nextTime = this.formatTimeOnly(calculated);
    const dateValue = this.orderDate() ?? getTodayDateString();
    this.orderTime.set(nextTime);
    this.orderDate.set(dateValue);
    this.emitOrderDateTime();
  }

  openReservationEditor(): void {
    this.reservationEditorOpen.set(true);
  }

  applyReservationTime(value: string): void {
    const parsed = normalizeDateTimeValue(value);
    if (!parsed?.time) return;
    this.reservationDate.set(parsed.date);
    this.reservationTime.set(parsed.time);
    this.reservationEditorOpen.set(false);
    this.emitReservationDateTime();
  }

  confirmClearReservation(): void {
    if (!this.canCancelReservation() || this.isProcessing()) return;
    this.confirmDialog.confirm({
      title: 'Cancelar preorden',
      message: this.isEditing()
        ? 'Al guardar los cambios, este pedido dejará de estar programado.'
        : 'El pedido quedará en el carrito sin una hora programada.',
      cancelText: 'Conservar preorden',
      confirmText: 'Cancelar preorden',
      confirmColor: 'danger',
    }).subscribe(confirmed => {
      if (!confirmed) return;
      this.reservationEditorOpen.set(false);
      this.reservationDate.set(null);
      this.reservationTime.set(null);
      this.emitReservationDateTime();
    });
  }

  hasReservationSummary(): boolean {
    return Boolean(this.reservationDate() && this.reservationTime());
  }

  reservationArrivalTimeLabel(): string {
    const value=this.reservationTime();if(!value)return '';
    const [hours,minutes]=value.split(':');const hour=Number(hours);
    return (hour%12 || 12)+':'+minutes+' '+(hour<12 ? 'a. m.' : 'p. m.');
  }
  reservationArrivalDateLabel(): string {
    const value = this.reservationDate();
    return value ? preorderDateLabel(value) : '';
  }

  getReservationSummaryText(): string {
    const dateValue = this.reservationDate();
    const timeValue = this.reservationTime();
    if (!dateValue || !timeValue) {
      return '';
    }

    return this.formatDateTimeLabel(dateValue, timeValue) || `${dateValue} ${timeValue.substring(0, 5)}`;
  }

  private formatDateTimeLabel(dateValue: string, timeValue: string): string | null {
    const normalizedTime = timeValue.length === 5 ? `${timeValue}:00` : timeValue;
    const dateTimeValue = `${dateValue}T${normalizedTime}`;
    const parsed = new Date(dateTimeValue);
    if (Number.isNaN(parsed.getTime())) {
      return null;
    }

    return new Intl.DateTimeFormat('es-CO', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(parsed);
  }

  formatPrice(price: number): string {
    return formatCurrency(price);
  }

  toggleMobileDetails(): void {
    this.showMobileDetails.update(value => !value);
  }

  isItemNoteOpen(itemId: number): boolean {
    return this.openItemNotes().has(itemId);
  }

  toggleItemNote(itemId: number): void {
    const next = new Set(this.openItemNotes());
    if (next.has(itemId)) {
      next.delete(itemId);
      this.openItemNotes.set(next);
      this.focusProductSearch();
      return;
    }
    next.add(itemId);
    this.openItemNotes.set(next);
    setTimeout(() => {
      const input = this.hostElement.nativeElement.querySelector<HTMLInputElement>(`[data-item-note-id="${itemId}"]`);
      input?.focus({ preventScroll: true });
      input?.setSelectionRange(input.value.length, input.value.length);
    });
  }

  finishItemNote(itemId: number): void {
    const next = new Set(this.openItemNotes());
    next.delete(itemId);
    this.openItemNotes.set(next);
    this.focusProductSearch();
  }

  private focusProductSearch(): void {
    setTimeout(() => {
      if (this.hostElement.nativeElement.ownerDocument.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const container = this.hostElement.nativeElement.closest('.pos-container') ?? this.hostElement.nativeElement.ownerDocument;
      const candidates = container.querySelectorAll<HTMLInputElement>('[data-pos-search="product"]');
      const search = Array.from(candidates).find(input => !input.disabled && input.getClientRects().length > 0);
      search?.focus({ preventScroll: true });
    });
  }

  startModifierCopy(event: PointerEvent, item: CartItem): void {
    if (this.isProcessing() || !(item.modificadores || []).length) return;
    this.cancelModifierCopyTimer();
    this.modifierCopyPointerId = event.pointerId;
    this.modifierCopyOrigin = { x: event.clientX, y: event.clientY };
    this.modifierCopyPosition.set({ x: event.clientX, y: event.clientY });
    this.modifierCopyCaptureElement = event.currentTarget as HTMLElement;
    this.modifierCopyTimer = setTimeout(() => {
      this.modifierCopySourceId.set(item.id);
      this.modifierCopyActive.set(true);
      this.modifierCopyCaptureElement?.setPointerCapture(event.pointerId);
      if ('vibrate' in navigator) navigator.vibrate?.(35);
    }, 480);
  }

  moveModifierCopy(event: PointerEvent): void {
    if (event.pointerId !== this.modifierCopyPointerId) return;
    if (!this.modifierCopyActive()) {
      const distance = Math.hypot(
        event.clientX - this.modifierCopyOrigin.x,
        event.clientY - this.modifierCopyOrigin.y,
      );
      if (distance > 8) this.cancelModifierCopyTimer();
      return;
    }

    event.preventDefault();
    this.modifierCopyPosition.set({ x: event.clientX, y: event.clientY });
    const card = document.elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-cart-item-id]');
    const targetId = Number(card?.dataset['cartItemId']);
    const target = this.itemsVisuales().find(item => item.id === targetId);
    this.modifierCopyTargetId.set(target && this.isModifierCopyCompatible(target) ? target.id : null);
  }

  finishModifierCopy(event: PointerEvent): void {
    if (event.pointerId !== this.modifierCopyPointerId) return;
    this.cancelModifierCopyTimer();
    if (!this.modifierCopyActive()) {
      this.resetModifierCopy();
      return;
    }

    event.preventDefault();
    const source = this.itemsVisuales().find(item => item.id === this.modifierCopySourceId());
    const target = this.itemsVisuales().find(item => item.id === this.modifierCopyTargetId());
    this.resetModifierCopy();
    if (!source || !target) return;
    this.copyModifiers(source, target);
  }

  cancelModifierCopy(): void {
    this.cancelModifierCopyTimer();
    this.resetModifierCopy();
  }

  isModifierCopyCompatible(target: CartItem): boolean {
    const source = this.itemsVisuales().find(item => item.id === this.modifierCopySourceId());
    if (!source || target.id === source.id) return false;
    const copied = source.modificadores || [];
    if (!copied.length) return false;

    const groups = (target.producto.modificadores || (target.producto as any).modificadores_estructurados || []) as ModificadorEstructurado[];
    const groupById = new Map(groups.map(group => [group.id, group]));
    for (const modifier of copied) {
      const group = groupById.get(modifier.modificador_id);
      const option = group?.opciones?.find(option => option.id === modifier.opcion_id && option.activo !== false);
      if (!group || group.activo === false || !option) return false;
    }

    for (const group of groups.filter(group => group.activo !== false)) {
      const count = copied.filter(modifier => modifier.modificador_id === group.id).length;
      if (group.cantidad_requerida && (group.cantidad_es_maxima ? count > group.cantidad_requerida : count !== group.cantidad_requerida)) return false;
      if (!group.cantidad_requerida && group.requerido && count === 0) return false;
      if (group.tipo === 'unico' && count > 1) return false;
    }

    const oldCounts = this.modifierCounts(target.modificadores || []);
    const copiedCounts = this.modifierCounts(copied);
    for (const [optionId, count] of copiedCounts) {
      const option = this.optionForItem(target, optionId);
      if (!option || option.stock_disponible == null) continue;
      const projected = this.getOptionCartUsage(optionId)
        - (oldCounts.get(optionId) || 0) * target.cantidad
        + count * target.cantidad;
      if (projected > this.effectiveOptionStock(option)!) return false;
    }
    return true;
  }

  isModifierCopyDestination(item: CartItem): boolean {
    return this.modifierCopyActive() && this.isModifierCopyCompatible(item);
  }

  getModifierCopyLabel(): string {
    const source = this.itemsVisuales().find(item => item.id === this.modifierCopySourceId());
    const count = source?.modificadores?.length || 0;
    return `${count} modificador${count === 1 ? '' : 'es'}`;
  }

  private copyModifiers(source: CartItem, target: CartItem): void {
    if (!this.isCopyStillCompatible(source, target)) {
      this.toastr.warning('Ese producto no admite todos los modificadores seleccionados.');
      return;
    }
    const copied = (source.modificadores || []).map(modifier => ({ ...modifier }));
    const targetCombination = this.combinationForModifierCopy(source, target, copied);
    this.modifierReservationRequested.emit({
      reservation: {
        original: (target.modificadores || []).map(modifier => ({ ...modifier })),
        draft: copied,
        quantity: target.cantidad,
      },
      accept: () => {
        for (const linea of this.lineasDelGrupo(target)) this.itemModifiersChanged.emit({
          itemId: linea.id,
          modificadores: copied,
          combinacion_id: targetCombination?.id,
          combinacion_nombre: targetCombination?.nombre,
        });
        this.toastr.success(`Modificadores copiados a ${target.producto.nombre}.`);
      },
      reject: message => this.toastr.warning(message),
    });
  }

  private combinationForModifierCopy(
    source: CartItem,
    target: CartItem,
    copied: CartItemModificador[],
  ): ProductoCombinacion | undefined {
    const exact = this.findMatchingCombination(target.producto, copied);
    if (exact) return exact;

    const sourceName = source.combinacion_nombre?.trim().toLowerCase();
    if (!sourceName) return undefined;
    return (target.producto.combinaciones ?? []).find(combination =>
      combination.activo && combination.nombre.trim().toLowerCase() === sourceName
    );
  }

  private isCopyStillCompatible(source: CartItem, target: CartItem): boolean {
    this.modifierCopySourceId.set(source.id);
    const compatible = this.isModifierCopyCompatible(target);
    this.modifierCopySourceId.set(null);
    return compatible;
  }

  private modifierCounts(modifiers: CartItemModificador[]): Map<number, number> {
    const counts = new Map<number, number>();
    modifiers.forEach(modifier => counts.set(modifier.opcion_id, (counts.get(modifier.opcion_id) || 0) + 1));
    return counts;
  }

  private cancelModifierCopyTimer(): void {
    if (!this.modifierCopyTimer) return;
    clearTimeout(this.modifierCopyTimer);
    this.modifierCopyTimer = null;
  }

  private resetModifierCopy(): void {
    if (this.modifierCopyCaptureElement && this.modifierCopyPointerId !== null
      && this.modifierCopyCaptureElement.hasPointerCapture(this.modifierCopyPointerId)) {
      this.modifierCopyCaptureElement.releasePointerCapture(this.modifierCopyPointerId);
    }
    this.modifierCopyActive.set(false);
    this.modifierCopySourceId.set(null);
    this.modifierCopyTargetId.set(null);
    this.modifierCopyPointerId = null;
    this.modifierCopyCaptureElement = null;
  }

  openCartActions(trigger: HTMLButtonElement): void {
    trigger.focus({ preventScroll: true });
    this.showMobileActions.set(true);
  }

  closeCartActions(trigger: HTMLButtonElement): void {
    this.showMobileActions.set(false);
    trigger.focus({ preventScroll: true });
  }

  runCartAction(action: CartAction, trigger?: HTMLButtonElement): void {
    if (action.disabled || this.isProcessing()) return;
    if (trigger) this.closeCartActions(trigger);
    action.run();
  }

  getMobileOrderSummary(): string {
    const mesa = this.selectedMesa()?.numero;
    const cliente = this.selectedCliente()?.nombre;

    if (mesa && cliente) return `Mesa ${mesa} · ${cliente}`;
    if (mesa) return `Mesa ${mesa}`;
    if (cliente) return cliente;

    return this.orderType() === 'delivery'
      ? 'Delivery'
      : this.orderType() === 'to-go'
        ? 'Para llevar'
        : 'Sin cliente ni mesa';
  }

  // ================= CLIENTE =================
  onSearchCliente(query: string): void {
    const termino = query.toLocaleUpperCase('es').trim();
    this.clienteLookup?.unsubscribe();
    this.searchQuery.set(termino);
    this.clientesResults.set([]);
    this.selectedSearchResultIndex.set(this.orderSuggestions().length ? 0 : -1);
    if (!termino) return;

    this.isLoadingClientes.set(true);
    this.clienteLookup = this.posService.buscarClientes(termino).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.isLoadingClientes.set(false)),
    ).subscribe({
      next: (clientes) => {
        if (this.searchQuery() !== termino || this.selectedCliente()) return;
        this.clientesResults.set(clientes);
        if (this.selectedSearchResultIndex() < 0 && clientes.length) this.selectedSearchResultIndex.set(0);
      },
      error: () => this.clientesResults.set([]),
    });
  }

  onClienteSearchKeydown(event: KeyboardEvent): void {
    const total = this.clientesResults().length + this.orderSuggestions().length;
    if (!total || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    event.preventDefault();

    if (event.key === 'ArrowDown') {
      this.setSelectedSearchResult((this.selectedSearchResultIndex() + 1 + total) % total);
      return;
    }
    if (event.key === 'ArrowUp') {
      const current = this.selectedSearchResultIndex() < 0 ? 0 : this.selectedSearchResultIndex();
      this.setSelectedSearchResult((current - 1 + total) % total);
      return;
    }

    const selectedIndex = this.selectedSearchResultIndex() < 0 ? 0 : this.selectedSearchResultIndex();
    const ordenes = this.orderSuggestions();
    const orden = ordenes[selectedIndex];
    if (orden) {
      this.selectExistingOrder(orden);
      return;
    }
    const cliente = this.clientesResults()[selectedIndex - ordenes.length];
    if (cliente) this.selectCliente(cliente);
  }

  private setSelectedSearchResult(index: number): void {
    this.selectedSearchResultIndex.set(index);
    requestAnimationFrame(() => (this.hostElement.nativeElement as HTMLElement)
      .querySelector<HTMLElement>(`[data-search-result-index="${index}"]`)
      ?.scrollIntoView({ block: 'nearest' }));
  }

  selectCliente(cliente: ClienteSearch): void {
    this.selectedCliente.set(cliente);
    this.clearSearch();
    this.clienteSelected.emit(cliente);
  }

  removeCliente(): void {
    this.selectedCliente.set(null);
    this.searchQuery.set('');
    this.clientesResults.set([]);
    this.clienteSelected.emit(null);
  }

  onCreateCliente(): void {
    this.createOrReuseCliente();
  }

  private continueWithCliente(action: () => void): void {
    if (this.selectedCliente()) {
      this.clearSearch();
      action();
      return;
    }

    if (!this.searchQuery().trim()) {
      this.showMobileDetails.set(true);
      action();
      return;
    }

    this.createOrReuseCliente(action);
  }

  private createOrReuseCliente(action?: () => void): void {
    const nombre = this.searchQuery().trim();
    if (!nombre) return;

    if (action) this.pendingClienteActions.push(action);
    const existente = this.clientesResults().find(cliente =>
      cliente.nombre.trim().localeCompare(nombre, undefined, { sensitivity: 'accent' }) === 0
    );
    if (existente) {
      this.selectCliente(existente);
      this.runPendingClienteActions();
      return;
    }
    if (this.isCreatingCliente()) return;

    this.isCreatingCliente.set(true);
    this.posService.crearCliente(nombre).subscribe({
      next: (cliente) => {
        this.selectCliente(cliente);
        this.runPendingClienteActions();
      },
      error: (error) => {
        this.pendingClienteActions = [];
        this.isCreatingCliente.set(false);
        this.toastr.error(error?.error?.message || 'No se pudo crear el cliente.');
      },
      complete: () => this.isCreatingCliente.set(false),
    });
  }

  private runPendingClienteActions(): void {
    const actions = this.pendingClienteActions;
    this.pendingClienteActions = [];
    actions.forEach(action => action());
  }

  // ================= MESAS / LONG PRESS =================
  startLongPress(): void {
    this.longPressTimer = window.setTimeout(() => {
      this.longPressTriggered.set(true);
      if (this.orderType() !== 'dine-in') {
        this.orderType.set('dine-in');
        this.orderTypeChanged.emit('dine-in');
      }
      this.openMesasModal.set(true);
      // fetch mesas when opening
      this.posService.obtenerMesas().subscribe({
        next: (ms) => this.mesas.set(ms || []),
        error: () => this.mesas.set([]),
      });
    }, 300);
  }

  stopLongPress(): void {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  onMesaChosen(mesa: Mesa): void {
    this.longPressTriggered.set(false);
    this.selectedMesa.set(mesa);
    this.mesaSelected.emit(mesa);
    this.openMesasModal.set(false);
  }

  clearMesa(): void {
    this.selectedMesa.set(null);
    this.mesaSelected.emit(null);
  }

  openModifierModal(item: CartItem): void {
    const grupo = this.itemsVisuales().find(grupo => grupo.lineas.some(linea => linea.id === item.id));
    item = grupo ?? item;
    this.modifierGroupIds = (grupo?.lineas ?? [item]).map(linea => linea.id);
    this.modifierModalItem.set(item);
    this.reorderingModifierGroups.set(false);
    this.loadModifierGroupOrder(item.producto.id);
    this.selectedCombinationId.set(item.combinacion_id ?? this.findMatchingCombination(item.producto, item.modificadores || [])?.id ?? null);
    this.confirmedDraftModifiers = (item.modificadores || []).map(mod => ({ ...mod }));
    this.queuedDraftModifiers = null;
    this.modifierReservationPending.set(false);
    this.draftModifiers.set(this.confirmedDraftModifiers.map(mod => ({ ...mod })));
    this.selectClosestCombination(this.draftModifiers());
    this.modifierBatchSize.set(1);
    this.modifierRemainingUnits.set(Math.max(1, item.cantidad));
    this.modifierTotalUnits.set(Math.max(1, item.cantidad));
    this.modifierSelectionError.set(null);
    this.modifierProgressMessage.set('');
    this.modifierModalOpen.set(true);
    this.removeInactiveDraftOptions(item.producto);
  }

  refreshModifierModalProduct(producto: Producto): void {
    const item = this.modifierModalItem();
    if (!this.modifierModalOpen() || !item || item.producto.id !== producto.id) return;
    this.modifierModalItem.set({ ...item, producto: { ...item.producto, ...producto } });
    this.removeInactiveDraftOptions(producto);
  }

  private removeInactiveDraftOptions(producto: Producto): void {
    const activeIds = new Set((producto.modificadores || []).flatMap(group =>
      (group.opciones || []).filter(option => option.activo !== false).map(option => option.id)));
    const current = this.draftModifiers();
    const valid = current.filter(mod => activeIds.has(mod.opcion_id));
    if (valid.length === current.length) return;
    this.requestDraftModifiers(valid);
    this.modifierSelectionError.set('Una opción fue desactivada. Elige otra para completar este producto.');
  }

  closeModifierModal(completed = false): void {
    const itemId = this.modifierModalItem()?.id;
    if (this.modifierProgressTimer) {
      clearTimeout(this.modifierProgressTimer);
      this.modifierProgressTimer = null;
    }
    this.confirmedDraftModifiers = [];
    this.queuedDraftModifiers = null;
    this.modifierReservationPending.set(false);
    this.modifierModalOpen.set(false);
    this.modifierModalItem.set(null);
    this.selectedCombinationId.set(null);
    this.draftModifiers.set([]);
    this.modifierBatchSize.set(1);
    this.modifierRemainingUnits.set(0);
    this.modifierTotalUnits.set(0);
    this.modifierSelectionError.set(null);
    this.modifierProgressMessage.set('');
    if (itemId != null) this.modifierModalClosed.emit({ itemId, completed });
  }

  readonly reorderingModifierGroups = signal(false);
  private readonly modifierGroupOrder = signal<number[]>([]);

  modifierGroups = computed<ModificadorEstructurado[]>(() => {
    const item = this.modifierModalItem();
    const groups = ((item?.producto as any)?.modificadores || (item?.producto as any)?.modificadores_estructurados || []) as ModificadorEstructurado[];

    return groups
      .map((group) => ({
        ...group,
        opciones: (group.opciones || []).filter((option) => option.activo !== false),
      }))
      .filter((group) => (group.opciones || []).length > 0 || !!group.cantidad_requerida || group.requerido);
  });

  readonly displayedModifierGroups = computed(() => {
    const groups = this.modifierGroups();
    const order = this.modifierGroupOrder();
    if (!order.length) return groups;
    const rank = new Map(order.map((id, index) => [id, index]));
    return [...groups].sort((a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length));
  });

  // El catálogo puede reemplazar los objetos durante una reserva de stock.
  // Mantén las mismas filas y botones montados para no perder foco ni scroll.
  readonly trackModifierGroup = (_index: number, group: ModificadorEstructurado) => group.id;
  readonly trackModifierOption = (_index: number, option: ModificadorOpcion) => option.id;

  private loadModifierGroupOrder(productId: number): void {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(`tonito-pos-modifier-order-v1:${productId}`) ?? 'null');
      this.modifierGroupOrder.set(Array.isArray(stored) ? stored.filter(id => Number.isSafeInteger(id)) : []);
    } catch {
      this.modifierGroupOrder.set([]);
    }
  }

  moveModifierGroup(from: number, to: number): void {
    const product = this.modifierModalItem()?.producto;
    const ids = this.displayedModifierGroups().map(group => group.id);
    if (!product || from === to || from < 0 || to < 0 || from >= ids.length || to >= ids.length) return;
    moveItemInArray(ids, from, to);
    this.modifierGroupOrder.set(ids);
    try {
      localStorage.setItem(`tonito-pos-modifier-order-v1:${product.id}`, JSON.stringify(ids));
    } catch {
      this.toastr.warning('No se pudo guardar el orden para las próximas ventas.');
    }
  }

  modifierCombinations = computed<ProductoCombinacion[]>(() =>
    (this.modifierModalItem()?.producto.combinaciones ?? []).filter(combinacion => combinacion.activo)
  );

  isCombinationSelected(combinacion: ProductoCombinacion): boolean {
    return this.selectedCombinationId() === combinacion.id;
  }

  selectModifierCombination(combinacion: ProductoCombinacion): void {
    const grupos = this.modifierGroups();
    const seleccion = (combinacion.opciones ?? []).map(referencia => {
      const grupo = grupos.find(item => (item.opciones ?? []).some(opcion => opcion.id === referencia.id));
      const opcion = grupo?.opciones?.find(item => item.id === referencia.id);
      return grupo && opcion ? { grupo, opcion } : null;
    });
    if (seleccion.some(item => !item || !this.isModifierOptionAvailable(item.opcion))) {
      this.toastr.warning('Una opción de esta combinación no está disponible en este momento.');
      return;
    }
    const idsGruposCombinacion = new Set(seleccion.filter((item): item is NonNullable<typeof item> => !!item).map(item => item.grupo.id));
    const otrasSelecciones = this.draftModifiers().filter(mod => !idsGruposCombinacion.has(mod.modificador_id));
    this.selectedCombinationId.set(combinacion.id);
    this.requestDraftModifiers([...otrasSelecciones, ...seleccion.map(item => ({
      modificador_id: item!.grupo.id,
      opcion_id: item!.opcion.id,
      opcion_nombre: item!.opcion.nombre,
      precio_extra: item!.opcion.precio_extra,
    }))]);
  }

  private findMatchingCombination(producto: Producto, modificadores: CartItemModificador[]): ProductoCombinacion | undefined {
    return (producto.combinaciones ?? []).filter(item => item.activo).find(combinacion => {
      const idsEsperados = (combinacion.opciones ?? []).map(opcion => opcion.id).sort((a, b) => a - b);
      const grupos = new Set((producto.modificadores ?? [])
        .filter(grupo => (grupo.opciones ?? []).some(opcion => idsEsperados.includes(opcion.id)))
        .map(grupo => grupo.id));
      const idsActuales = modificadores.filter(mod => grupos.has(mod.modificador_id)).map(mod => mod.opcion_id).sort((a, b) => a - b);
      return idsActuales.length === idsEsperados.length && idsActuales.every((id, index) => id === idsEsperados[index]);
    });
  }

  private selectClosestCombination(modificadores: CartItemModificador[]): void {
    const item = this.modifierModalItem();
    const combinaciones = this.modifierCombinations();
    if (!item || combinaciones.length === 0) return;

    const gruposGuarniciones = new Set((item.producto.modificadores ?? [])
      .filter(esGrupoGuarniciones)
      .map(grupo => grupo.id));
    const seleccionadas = new Set(modificadores
      .filter(mod => gruposGuarniciones.has(mod.modificador_id))
      .map(mod => mod.opcion_id));
    if (seleccionadas.size === 0) return;

    const puntuadas = combinaciones.map(combinacion => {
      const esperadas = new Set((combinacion.opciones ?? []).map(opcion => opcion.id));
      const coincidencias = [...seleccionadas].filter(id => esperadas.has(id)).length;
      const distancia = [...seleccionadas].filter(id => !esperadas.has(id)).length
        + [...esperadas].filter(id => !seleccionadas.has(id)).length;
      return { combinacion, coincidencias, distancia };
    }).filter(item => item.coincidencias > 0);
    if (puntuadas.length === 0) return;

    const distanciaMinima = Math.min(...puntuadas.map(item => item.distancia));
    const masCercanas = puntuadas.filter(item => item.distancia === distanciaMinima);
    const actual = masCercanas.find(item => item.combinacion.id === this.selectedCombinationId());
    const elegida = actual?.combinacion ?? masCercanas.sort((a, b) =>
      b.coincidencias - a.coincidencias || a.combinacion.orden - b.combinacion.orden
    )[0].combinacion;
    this.selectedCombinationId.set(elegida.id);
  }

  getDefaultOptions(group: ModificadorEstructurado): ModificadorOpcion[] {
    return (group.opciones || []).filter((option) => option.predeterminado);
  }

  isModifierOptionAvailable(option: ModificadorOpcion): boolean {
    const remaining = this.getOptionRemaining(option);
    return remaining === null || remaining > 0 || this.draftModifiers().some(mod => mod.opcion_id === option.id);
  }

  getAdditionalOptions(group: ModificadorEstructurado): ModificadorOpcion[] {
    return (group.opciones || []).filter((option) => !option.predeterminado);
  }

  hasDefaultOptions(group: ModificadorEstructurado): boolean {
    return this.getDefaultOptions(group).length > 0;
  }

  hasAdditionalOptions(group: ModificadorEstructurado): boolean {
    return this.getAdditionalOptions(group).length > 0;
  }

  increaseModifierBatchSize(): void {
    const max = this.modifierRemainingUnits();
    this.modifierBatchSize.set(Math.min(max, this.modifierBatchSize() + 1));
  }

  decreaseModifierBatchSize(): void {
    this.modifierBatchSize.set(Math.max(1, this.modifierBatchSize() - 1));
  }

  applyModifierSelectionToAllRemaining(): void {
    if (this.modifierReservationPending() || this.modifierRemainingUnits() <= 1) return;
    this.modifierBatchSize.set(this.modifierRemainingUnits());
    this.saveModifierSelection();
  }

  getModifierActionLabel(): string {
    return this.modifierRemainingUnits() > this.modifierBatchSize() ? 'Siguiente' : 'Terminar';
  }

  restoreDefaultSelections(group: ModificadorEstructurado): void {
    const modifierId = group.id;
    const defaults = this.getDefaultOptions(group);
    const current = this.draftModifiers();
    const filtered = current.filter((mod) => mod.modificador_id !== modifierId);
    const restored = defaults.filter(option => this.isModifierOptionAvailable(option)).map((option) => ({
      modificador_id: modifierId,
      opcion_id: option.id,
      opcion_nombre: option.nombre,
      precio_extra: option.precio_extra,
    }));
    this.requestDraftModifiers([...filtered, ...restored]);
  }

  selectAllOptions(group: ModificadorEstructurado, options: ModificadorOpcion[], select: boolean): void {
    const modifierId = group.id;
    const current = this.draftModifiers();
    const selectionsForThisGroup = current.filter((mod) => mod.modificador_id === modifierId);
    const otherSelections = current.filter((mod) => mod.modificador_id !== modifierId);
    const optionIdsToAffect = new Set(options.map((option) => option.id));

    if (!select) {
      const remainingSelections = selectionsForThisGroup.filter((mod) => !optionIdsToAffect.has(mod.opcion_id));
      this.requestDraftModifiers([...otherSelections, ...remainingSelections]);
      return;
    }

    const selectedOptionIds = new Set(selectionsForThisGroup.map((mod) => mod.opcion_id));
    const selected = options
      .filter((option) => !selectedOptionIds.has(option.id) && this.isModifierOptionAvailable(option))
      .map((option) => ({
        modificador_id: modifierId,
        opcion_id: option.id,
        opcion_nombre: option.nombre,
        precio_extra: option.precio_extra,
      }));

    this.requestDraftModifiers([...otherSelections, ...selectionsForThisGroup, ...selected]);
  }

  areAllOptionsSelected(group: ModificadorEstructurado, options: ModificadorOpcion[]): boolean {
    return options.length > 0 && options.every((option) => this.isModifierSelected(group, option));
  }

  toggleAllOptions(group: ModificadorEstructurado, options: ModificadorOpcion[]): void {
    this.selectAllOptions(group, options, !this.areAllOptionsSelected(group, options));
  }

  isModifierSelected(group: ModificadorEstructurado, option: ModificadorOpcion): boolean {
    //const modifierId = group.modificador_id;
    //return this.draftModifiers().some((mod) => mod.modificador_id === modifierId && mod.opcion_id === option.id);
    return this.draftModifiers().some(
      (mod) => mod.modificador_id === group.id && mod.opcion_id === option.id
    );;
  }

  getModifierOptionQuantity(group: ModificadorEstructurado, option: ModificadorOpcion): number {
    return this.draftModifiers().filter(
      (mod) => mod.modificador_id === group.id && mod.opcion_id === option.id
    ).length;
  }

  getModifierGroupQuantity(group: ModificadorEstructurado): number {
    return this.draftModifiers().filter((mod) => mod.modificador_id === group.id).length;
  }

  toggleModifierOption(group: ModificadorEstructurado, option: ModificadorOpcion): void {
    //const modifierId = group.modificador_id;
    const modifierId = group.id;
    const newModifier: CartItemModificador = {
      modificador_id: modifierId,
      opcion_id: option.id,
      opcion_nombre: option.nombre,
      precio_extra: option.precio_extra,
    };

    const current = this.draftModifiers();
    //const isMultiple = group.modificador?.tipo === 'multiple';
    const isMultiple = group.tipo === 'multiple';
    const alreadySelected = current.some(
      (mod) => mod.modificador_id === modifierId && mod.opcion_id === option.id
    );

    if (!alreadySelected && !this.isModifierOptionAvailable(option)) {
      this.modifierSelectionError.set(`${option.nombre} no tiene stock disponible.`);
      return;
    }

    if (group.cantidad_requerida) {
      const cantidadGrupo = this.getModifierGroupQuantity(group);
      const cantidadOpcion = this.getModifierOptionQuantity(group, option);

      if (alreadySelected) {
        if (group.cantidad_es_maxima || group.cantidad_requerida > 2) {
          this.requestDraftModifiers(current.filter(
            (mod) => !(mod.modificador_id === modifierId && mod.opcion_id === option.id)
          ));
          return;
        }
        if (group.cantidad_requerida === 1 || cantidadOpcion >= group.cantidad_requerida) return;
      }

      const stockNecesario = (cantidadOpcion + 1) * this.modifierBatchSize();
      const effectiveStock = this.effectiveOptionStock(option);
      if (effectiveStock != null && stockNecesario > effectiveStock) {
        this.modifierSelectionError.set(`Esta orden puede usar hasta ${effectiveStock} unidades de ${option.nombre}.`);
        return;
      }

      if (cantidadGrupo < group.cantidad_requerida) {
        this.modifierSelectionError.set(null);
        this.requestDraftModifiers([...current, newModifier]);
        return;
      }

      if (group.cantidad_requerida <= 2) {
        // Al repetir una presa, se sustituye la otra; al elegir una nueva, sale la más antigua.
        const firstIndex = current.findIndex(mod =>
          mod.modificador_id === modifierId && (!alreadySelected || mod.opcion_id !== option.id)
        );
        if (firstIndex >= 0) {
          this.requestDraftModifiers([...current.filter((_, index) => index !== firstIndex), newModifier]);
          return;
        }
      }

      this.modifierSelectionError.set(
        `Ya elegiste ${group.cantidad_requerida} en “${group.nombre}”. Quita una opción para seleccionar otra.`
      );
      return;
    }

    if (alreadySelected) {
      this.requestDraftModifiers(current.filter((mod) => !(mod.modificador_id === modifierId && mod.opcion_id === option.id)));
      return;
    }

    if (!isMultiple) {
      const withoutGroup = current.filter((mod) => mod.modificador_id !== modifierId);
      this.requestDraftModifiers([...withoutGroup, newModifier]);
      return;
    }

    //const withoutGroup = current.filter((mod) => mod.modificador_id !== modifierId);
    //this.draftModifiers.set([...withoutGroup, newModifier]);
    this.requestDraftModifiers([...current, newModifier]);
  }

  saveModifierSelection(): void {
    const item = this.modifierModalItem();
    if (!item) {
      return;
    }

    const activeIds = new Set(this.modifierGroups().flatMap(group => group.opciones || []).map(option => option.id));
    if (this.draftModifiers().some(mod => !activeIds.has(mod.opcion_id))) {
      this.modifierSelectionError.set('Una opción fue desactivada. Elige otra opción disponible.');
      return;
    }

    const exactQuantityMismatch = this.modifierGroups().find(group => group.cantidad_requerida && !group.cantidad_es_maxima && this.getModifierGroupQuantity(group) !== group.cantidad_requerida);
    if (exactQuantityMismatch) {
      this.modifierSelectionError.set(`Debes elegir exactamente ${exactQuantityMismatch.cantidad_requerida} en “${exactQuantityMismatch.nombre}”.`);
      return;
    }

    const maximumQuantityExceeded = this.modifierGroups().find(group => group.cantidad_requerida && group.cantidad_es_maxima && this.getModifierGroupQuantity(group) > group.cantidad_requerida);
    if (maximumQuantityExceeded) {
      this.modifierSelectionError.set(`Puedes elegir hasta ${maximumQuantityExceeded.cantidad_requerida} en “${maximumQuantityExceeded.nombre}”.`);
      return;
    }

    const requiredWithoutSelection = this.modifierGroups().find(group => !group.cantidad_requerida && group.requerido && !this.draftModifiers().some(mod => mod.modificador_id === group.id));
    if (requiredWithoutSelection) {
      this.modifierSelectionError.set(`Debes elegir una opción en “${requiredWithoutSelection.nombre}”.`);
      return;
    }

    const selectedModifiers = this.draftModifiers().map((mod) => ({ ...mod }));
    const selectedCombination = this.modifierCombinations().find(combinacion => combinacion.id === this.selectedCombinationId());
    const currentBatchSize = this.modifierBatchSize();
    const itemCounts = new Map<number, number>();
    (item.modificadores || []).forEach(mod => itemCounts.set(mod.opcion_id, (itemCounts.get(mod.opcion_id) || 0) + 1));
    const selectedCounts = new Map<number, number>();
    selectedModifiers.forEach(mod => selectedCounts.set(mod.opcion_id, (selectedCounts.get(mod.opcion_id) || 0) + 1));
    for (const [opcionId, selectedCount] of selectedCounts) {
      const option = this.optionForItem(item, opcionId);
      if (!option || option.stock_disponible == null) continue;
      const projected = this.getOptionCartUsage(opcionId) - (itemCounts.get(opcionId) || 0) * currentBatchSize + selectedCount * currentBatchSize;
      const effectiveStock = this.effectiveOptionStock(option)!;
      if (projected > effectiveStock) {
        const message = `Esta orden puede usar hasta ${effectiveStock} unidades de ${option.nombre}; esta selección usaría ${projected}.`;
        this.modifierSelectionError.set(message); this.toastr.warning(message); return;
      }
    }
    const remainingUnits = this.modifierRemainingUnits() - currentBatchSize;

    const lineas = this.items().filter(linea => this.modifierGroupIds.includes(linea.id));
    let pendientes = currentBatchSize;
    for (const linea of lineas) {
      if (pendientes <= 0) break;
      const cantidad = Math.min(linea.cantidad, pendientes);
      if (cantidad === linea.cantidad) this.modifierGroupIds = this.modifierGroupIds.filter(id => id !== linea.id);
      this.modifierBatchApplied.emit({
        itemId: linea.id,
        quantity: cantidad,
        modificadores: selectedModifiers,
        combinacion_id: selectedCombination?.id,
        combinacion_nombre: selectedCombination?.nombre,
      });
      pendientes -= cantidad;
    }

    if (remainingUnits <= 0) {
      this.closeModifierModal(true);
      return;
    }

    const totalUnits = this.modifierTotalUnits();
    const firstSavedUnit = totalUnits - this.modifierRemainingUnits() + 1;
    const lastSavedUnit = firstSavedUnit + currentBatchSize - 1;
    const savedLabel = currentBatchSize === 1
      ? `Unidad ${firstSavedUnit} guardada`
      : `Unidades ${firstSavedUnit}–${lastSavedUnit} guardadas`;
    this.modifierProgressMessage.set(`✓ ${savedLabel}. Ahora configura la unidad ${lastSavedUnit + 1} de ${totalUnits}`);
    if (this.modifierProgressTimer) clearTimeout(this.modifierProgressTimer);
    this.modifierProgressTimer = setTimeout(() => {
      this.modifierProgressMessage.set('');
      this.modifierProgressTimer = null;
    }, 1800);
    this.modifierRemainingUnits.set(remainingUnits);
    this.modifierBatchSize.set(1);
  }

  getItemNote(itemId: number): string {
    return this.itemNotes().get(itemId) || '';
  }

  setItemNote(itemId: number, note: string): void {
    note = note.toLocaleUpperCase('es');
    const newNotes = new Map(this.itemNotes());
    if (note.trim()) {
      newNotes.set(itemId, note);
    } else {
      newNotes.delete(itemId);
    }
    this.itemNotes.set(newNotes);
    const grupo = this.itemsVisuales().find(item => item.id === itemId);
    for (const linea of grupo?.lineas ?? []) this.itemNoteChanged.emit({ itemId: linea.id, nota: note.trim() });
  }

  uppercaseCartInput(event: Event): string {
    const field = event.target as HTMLInputElement | HTMLTextAreaElement;
    // Esperar a que termine la composición para no interrumpir teclados con acentos.
    if ((event as InputEvent).isComposing) return field.value;
    const original = field.value;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const direction = field.selectionDirection ?? undefined;
    const uppercase = original.toLocaleUpperCase('es');
    if (uppercase !== original) {
      field.value = uppercase;
      if (start !== null && end !== null) {
        field.setSelectionRange(original.slice(0, start).toLocaleUpperCase('es').length,
          original.slice(0, end).toLocaleUpperCase('es').length, direction);
      }
    }
    return uppercase;
  }

  onOrderDateChange(value: string): void {
    const parsed = normalizeDateTimeValue(value || null);
    if (parsed) {
      this.orderDate.set(parsed.date);
      this.orderTime.set(parsed.time ?? this.orderTime() ?? (this.isEditing() ? null : getCurrentTimeString()));
    } else {
      this.orderDate.set(getTodayDateString());
      this.orderTime.set(this.isEditing() ? null : getCurrentTimeString());
    }
    this.emitOrderDateTime();
  }

  onOrderTimeChange(value: string): void {
    const timeValue = value ? value.trim() : null;
    this.orderTime.set(timeValue);
    this.emitOrderDateTime();
  }

  getProductImage(producto: any): string {
    return producto.imagen_url || '/images/no-image.png';
  }

  private emitOrderDateTime(): void {
    const dateValue = this.orderDate() ?? getTodayDateString();
    const timeValue = this.orderTime();
    const payload = createDateTimeString(dateValue, timeValue);
    this.orderDateChanged.emit(payload);
  }

  private emitReservationDateTime(): void {
    const dateValue = this.reservationDate();
    const timeValue = this.reservationTime();
    if (!dateValue || !timeValue) {
      this.reservationDateChanged.emit(null);
      return;
    }

    const payload = createDateTimeString(dateValue, timeValue);
    this.reservationDateChanged.emit(payload);
  }

  private formatTimeOnly(date: Date): string {
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return `${hours}:${minutes}:${seconds}`;
  }


  trackByItem = (index: number, item: CartItem) => item.id;
}
