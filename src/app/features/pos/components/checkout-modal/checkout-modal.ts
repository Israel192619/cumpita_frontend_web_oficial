import { CdkTrapFocus } from '@angular/cdk/a11y';
import { AnimatedCount } from '@app/shared/directives/animated-count';
import { allocateSplitProducts, buildSplitProducts, checkoutLineTotal, ProductSelections, SplitProduct } from './split-product-calculator';
import { Component, input, output, signal, computed, OnChanges, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { CancelacionInfo, CartItem, PagoOrden } from '@app/features/pos/services/pos-service';
import { Button } from '@app/shared/components/button/button';
import { Icon, IconName } from '@app/shared/components/icon/icon';
import { Modal } from '@app/shared/components/modal/modal';
import { CURRENCY_CONFIG, formatCurrency } from '@app/core/config/currency.config';

export type PaymentMethodType = 'efectivo' | 'qr';
export type PaymentStatus = 'insufficient' | 'exact' | 'excess';
export interface SplitPaymentInput {
  metodoPago: PaymentMethodType;
  montoAplicado: number;
  montoRecibido: number;
}
interface SplitPaymentLine extends SplitPaymentInput { id: number; }

@Component({
  selector: 'app-checkout-modal',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, Modal, Button, Icon, AnimatedCount, CdkTrapFocus],
  templateUrl: './checkout-modal.html',
  styleUrls: ['./checkout-modal.css', './checkout-split-modern.css', './checkout-product-picker.css'],
})
export class CheckoutModalComponent implements OnChanges {
  readonly currencySymbol = CURRENCY_CONFIG.symbol;
  titulo = input<string | null>(null);
  anotacionDelivery = input<{ metodo: PaymentMethodType; monto: number | null }[]>([]);
  efectivoHabilitado = input(true);
  errorPago = input('');
  items = input<CartItem[]>([]);
  total = input<number>(0);
  remainingAmount = input<number>(0);
  refundAmount = input<number>(0);
  paymentHistory = input<PagoOrden[]>([]);
  isOpen = input<boolean>(false);
  isProcessing = input<boolean>(false);
  orderType = input<'dine-in' | 'to-go' | 'delivery'>('dine-in');
  isRefundMode = input<boolean>(false);
  deletedItems = input<CartItem[]>([]);
  cancelacionInfo = input<CancelacionInfo | null>(null);

  checkoutConfirmed = output<{
    metodoPago: PaymentMethodType;
    clienteNombre?: string;
    clienteTelefono?: string;
    clienteId?: number;
    mesaId?: number;
    montoRecibido?: number;
    tipoPago?: 'pago' | 'devolucion';
    pagosDivididos?: SplitPaymentInput[];
  }>();
  checkoutCancelled = output<void>();

  form: FormGroup;
  paymentMethods: Array<{ id: PaymentMethodType; nombre: string; icon: IconName }> = [
    { id: 'efectivo', nombre: 'Efectivo', icon: 'banknote' },
    { id: 'qr', nombre: 'Pago QR', icon: 'qrcode' },
  ];
  quickAmounts = [20, 50, 100, 200];

  selectedPaymentMethod = signal<PaymentMethodType | null>(null);
  showClientForm = signal<boolean>(false);
  showClientSearch = signal<boolean>(false);
  showCreateClient = signal<boolean>(false);

  // Exponer Math para usarlo en el template
  Math = Math;

  clienteId = input<number | null>(null);
  mesaId = input<number | null>(null);

  montoRecibido = signal<number>(0);
  modoPagoDividido = signal(false);
  pagosDivididos = signal<SplitPaymentLine[]>([]);
  private siguientePagoId = 1;
  readonly calculoProductos = signal(false);
  readonly seleccionProductos = signal<ProductSelections>({});
  readonly parteProductosAbierta = signal<number | null>(null);
  readonly buscarProducto = signal('');
  readonly borradorProductos = signal<Record<number, number>>({});
  readonly resumenBorrador = computed(() => {
    const id = this.parteProductosAbierta();
    if (id === null) return { cents: 0, cantidad: 0 };
    const selections = { ...this.seleccionProductos(), [id]: this.borradorProductos() };
    return allocateSplitProducts(this.productosReparto(), this.pagosDivididos().map(p => p.id), selections).find(p => p.id === id) ?? { cents: 0, cantidad: 0 };
  });
  readonly productosReparto = computed(() => buildSplitProducts(this.items(), this.getTargetAmount()));
  readonly productosFiltrados = computed(() => {
    const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const text = normalize(this.buscarProducto().trim());
    return this.productosReparto().filter(p => normalize(p.nombre + ' ' + p.detalle).includes(text));
  });
  readonly cantidadesSinAsignar = computed(() => this.productosReparto().reduce((sum, p) => sum + this.disponiblesProducto(p), 0));
  readonly cambioDividido = computed(() => this.roundCurrency(this.pagosDivididos().reduce((sum, p) => sum + this.cambioParte(p), 0)));
  readonly porcentajeAsignado = computed(() => this.getTargetAmount() > 0 ? Math.max(0, Math.min(100, this.totalDividido() / this.getTargetAmount() * 100)) : 0);
  readonly checkoutLineTotal = checkoutLineTotal;

  totalDividido = computed(() => this.roundCurrency(
    this.pagosDivididos().reduce((total, pago) => total + Number(pago.montoAplicado || 0), 0)
  ));
  saldoDividido = computed(() => this.roundCurrency(this.getTargetAmount() - this.totalDividido()));
  pagoDivididoValido = computed(() => this.pagosDivididos().length >= 2
    && this.pagosDivididos().every(pago => Number.isFinite(pago.montoAplicado) && Number.isFinite(pago.montoRecibido) && pago.montoAplicado > 0
      && (pago.metodoPago !== 'efectivo' || (this.efectivoHabilitado() && pago.montoRecibido >= pago.montoAplicado)))
    && this.totalDividido() > 0
    && this.totalDividido() <= this.getTargetAmount());

  cambio = computed(() => {
    const monto = this.montoRecibido();
    const totalAPagar = this.getTargetAmount();
    return Math.max(0, this.roundCurrency(monto - totalAPagar));
  });

  estadoPago = computed<PaymentStatus>(() => {
    const monto = this.montoRecibido();
    const totalAPagar = this.getTargetAmount();
    const diff = this.roundCurrency(monto - totalAPagar);

    if (diff < 0) {
      return 'insufficient';
    } else if (diff === 0) {
      return 'exact';
    }

    return 'excess';
  });

  constructor(private fb: FormBuilder) {
    this.form = this.fb.group({
      metodoPago: [null, Validators.required],
      mesaNumero: [''],
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['isOpen'] && !this.isOpen()) this.cerrarProductosParte();
    if (changes['isRefundMode'] && this.isRefundMode()) { this.modoPagoDividido.set(false); this.limpiarRepartoProductos(); }
    // When modal is opened or when relevant amounts change while open, set default received amount
    if (changes['isOpen'] && this.isOpen()) {
      this.limpiarRepartoProductos();
      this.selectedPaymentMethod.set(null);
      this.form.patchValue({ metodoPago: null });
      this.modoPagoDividido.set(false);
      this.pagosDivididos.set([]);
      const initialAmount = this.getTargetAmount();
      this.montoRecibido.set(initialAmount);
      const anotacion = this.anotacionDelivery();
      if (anotacion.length === 1) {
        this.onSelectPaymentMethod(anotacion[0].metodo);
        if (anotacion[0].monto !== null) this.montoRecibido.set(anotacion[0].monto);
      } else if (anotacion.length === 2) {
        this.modoPagoDividido.set(true);
        this.pagosDivididos.set(anotacion.map(parte => ({
          ...this.nuevaParte(parte.metodo),
          montoAplicado: parte.monto ?? 0,
          montoRecibido: parte.monto ?? 0,
        })));
      }
      return;
    }

    if (this.isOpen() && (changes['remainingAmount'] || changes['refundAmount'] || changes['total'] || changes['items'])) {
      if (this.calculoProductos()) { this.limpiarRepartoProductos(); this.pagosDivididos.set([]); this.modoPagoDividido.set(false); }
      const initialAmount = this.getTargetAmount();
      this.montoRecibido.set(initialAmount);
    }
  }

  onSelectPaymentMethod(method: PaymentMethodType): void {
    if (method === 'efectivo' && this.efectivoInsuficiente()) return;
    this.selectedPaymentMethod.set(method);
    this.form.patchValue({ metodoPago: method });

    if (this.montoRecibido() === 0) {
      this.montoRecibido.set(this.getTargetAmount());
    }
  }

  efectivoInsuficiente(): boolean {
    return !this.efectivoHabilitado() || (this.isRefundMode() && Number(this.cancelacionInfo()?.faltante_efectivo || 0) > 0);
  }

  onMontoChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = input.value;
    const monto = value ? parseFloat(value) : 0;
    this.montoRecibido.set(Math.max(0, monto));
  }

  selectQuickAmount(amount: number): void {
    this.montoRecibido.set(amount);
  }

  selectExactAmount(): void {
    this.montoRecibido.set(this.getTargetAmount());
  }

  onConfirm(): void {
    if (this.isProcessing() || this.parteProductosAbierta() !== null) return;
    if (this.modoPagoDividido()) {
      if (!this.pagoDivididoValido()) return;
      const pagos = this.pagosDivididos().map(({ metodoPago, montoAplicado, montoRecibido }) => ({
        metodoPago,
        montoAplicado: this.roundCurrency(montoAplicado),
        montoRecibido: this.roundCurrency(metodoPago === 'qr' ? montoAplicado : montoRecibido),
      }));
      this.checkoutConfirmed.emit({
        metodoPago: pagos[0].metodoPago,
        clienteId: this.clienteId?.() || undefined,
        mesaId: this.mesaId?.() || undefined,
        montoRecibido: this.roundCurrency(pagos.reduce((total, pago) => total + pago.montoRecibido, 0)),
        pagosDivididos: pagos,
      });
      return;
    }
    if (!this.selectedPaymentMethod()) {
      return;
    }

    const metodoPago = this.selectedPaymentMethod();
    if (!metodoPago || (metodoPago === 'efectivo' && this.efectivoInsuficiente())) {
      return;
    }

    this.checkoutConfirmed.emit({
      metodoPago,
      clienteId: this.clienteId?.() || undefined,
      mesaId: this.mesaId?.() || undefined,
      montoRecibido: this.montoRecibido(),
      tipoPago: this.isRefundMode() ? 'devolucion' : undefined,
    });
  }

  onCancel(): void {
    this.checkoutCancelled.emit();
    this.resetForm();
  }

  private resetForm(): void {
    this.limpiarRepartoProductos();
    this.form.reset({ metodoPago: null });
    this.selectedPaymentMethod.set(null);
    this.showClientForm.set(false);
    this.showClientSearch.set(false);
    this.showCreateClient.set(false);
    this.montoRecibido.set(0);
    this.modoPagoDividido.set(false);
    this.pagosDivididos.set([]);
  }

  activarPagoDividido(dividido: boolean): void {
    if (this.isProcessing() || this.isRefundMode()) return;
    this.modoPagoDividido.set(dividido);
    if (dividido && this.pagosDivididos().length === 0) {
      this.pagosDivididos.set([
        this.nuevaParte('qr'),
        this.nuevaParte(this.efectivoHabilitado() ? 'efectivo' : 'qr'),
      ]);
      this.repartirIgual();
    }
  }

  agregarParte(): void {
    if (this.isProcessing() || this.pagosDivididos().length >= 6) return;
    const ultimo = this.pagosDivididos().at(-1)?.metodoPago;
    this.pagosDivididos.update(pagos => [...pagos, this.nuevaParte(ultimo === 'qr' && this.efectivoHabilitado() ? 'efectivo' : 'qr')]);
  }

  quitarParte(id: number): void {
    if (this.isProcessing() || this.pagosDivididos().length <= 2) return;
    this.pagosDivididos.update(pagos => pagos.filter(pago => pago.id !== id));
    this.seleccionProductos.update(s => { const next = { ...s }; delete next[id]; return next; });
    if (this.parteProductosAbierta() === id) this.cerrarProductosParte();
    if (this.calculoProductos()) this.sincronizarProductos();
  }

  cambiarMetodoParte(id: number, metodoPago: PaymentMethodType): void {
    if (this.isProcessing() || (metodoPago === 'efectivo' && this.efectivoInsuficiente())) return;
    this.pagosDivididos.update(pagos => pagos.map(pago => pago.id !== id ? pago : {
      ...pago,
      metodoPago,
      montoRecibido: metodoPago === 'qr' ? pago.montoAplicado : Math.max(pago.montoAplicado, pago.montoRecibido),
    }));
  }

  cambiarMontoParte(id: number, valor: string): void {
    if (this.isProcessing() || this.calculoProductos()) return;
    const montoAplicado = this.roundCurrency(Math.max(0, Number.isFinite(Number(valor)) ? Number(valor) : 0));
    this.pagosDivididos.update(pagos => pagos.map(pago => pago.id !== id ? pago : {
      ...pago,
      montoAplicado,
      montoRecibido: pago.metodoPago === 'qr' || pago.montoRecibido === pago.montoAplicado ? montoAplicado : Math.max(montoAplicado, pago.montoRecibido),
    }));
  }

  cambiarRecibidoParte(id: number, valor: string): void {
    if (this.isProcessing()) return;
    const montoRecibido = this.roundCurrency(Math.max(0, Number.isFinite(Number(valor)) ? Number(valor) : 0));
    this.pagosDivididos.update(pagos => pagos.map(pago => pago.id === id ? { ...pago, montoRecibido } : pago));
  }

  completarRestante(id: number): void {
    const otrasPartes = this.pagosDivididos()
      .filter(pago => pago.id !== id)
      .reduce((total, pago) => total + Number(pago.montoAplicado || 0), 0);
    this.cambiarMontoParte(id, String(Math.max(0, this.roundCurrency(this.getTargetAmount() - otrasPartes))));
  }

  repartirIgual(): void {
    if (this.isProcessing() || this.calculoProductos()) return;
    const total = Math.round(this.getTargetAmount() * 100), count = this.pagosDivididos().length;
    if (!count) return;
    this.pagosDivididos.update(pagos => pagos.map((p, i) => {
      const amount = (Math.floor(total / count) + (i < total % count ? 1 : 0)) / 100;
      return { ...p, montoAplicado: amount, montoRecibido: p.metodoPago === 'qr' || p.montoRecibido === p.montoAplicado ? amount : Math.max(amount, p.montoRecibido) };
    }));
  }

  cambiarCalculoProductos(enabled: boolean): void {
    if (this.isProcessing() || enabled && !this.productosReparto().length) return;
    this.calculoProductos.set(enabled);
    if (enabled) {
      this.sincronizarProductos();
      this.abrirProductosParte(this.pagosDivididos()[0]?.id ?? null);
    } else this.cerrarProductosParte();
  }

  abrirProductosParte(id: number | null): void {
    if (this.isProcessing() || id === null || !this.pagosDivididos().some(p => p.id === id)) return;
    this.borradorProductos.set({ ...this.seleccionProductos()[id] });
    this.buscarProducto.set('');
    this.parteProductosAbierta.set(id);
  }
  cerrarProductosParte(): void {
    this.parteProductosAbierta.set(null);
    this.borradorProductos.set({});
    this.buscarProducto.set('');
  }
  aplicarProductosParte(): void {
    const id = this.parteProductosAbierta();
    if (id === null || this.isProcessing() || !this.calculoProductos() || !this.pagosDivididos().some(p => p.id === id)) return;
    const safe: Record<number, number> = {};
    for (const p of this.productosReparto()) safe[p.id] = Math.min(this.disponiblesProducto(p, id), Math.max(0, Math.floor(this.borradorProductos()[p.id] ?? 0)));
    this.seleccionProductos.update(s => ({ ...s, [id]: safe }));
    this.sincronizarProductos();
    this.cerrarProductosParte();
  }
  respaldoImagenProducto(event: Event): void {
    const image = event.target as HTMLImageElement;
    if (image.getAttribute('src') !== '/images/no-image.png') image.src = '/images/no-image.png';
    else image.style.visibility = 'hidden';
  }
  cantidadBorrador(productId: number): number { return this.borradorProductos()[productId] ?? 0; }
  editarCantidadBorrador(p: SplitProduct, value: string | number, input?: HTMLInputElement): void {
    const id = this.parteProductosAbierta();
    if (id === null || this.isProcessing()) return;
    const n = Number(value);
    const qty = Math.min(this.disponiblesProducto(p, id), Math.max(0, Number.isFinite(n) ? Math.floor(n) : 0));
    if (input) input.value = String(qty);
    this.borradorProductos.update(s => ({ ...s, [p.id]: qty }));
  }
  seleccionarDisponiblesBorrador(): void {
    const id = this.parteProductosAbierta();
    if (id === null || this.isProcessing()) return;
    this.borradorProductos.set(Object.fromEntries(this.productosReparto().map(p => [p.id, this.disponiblesProducto(p, id)])));
  }
  quitarSeleccionBorrador(): void { if (!this.isProcessing()) this.borradorProductos.set({}); }
  importeProductoBorrador(product: SplitProduct): number {
    const id = this.parteProductosAbierta();
    if (id === null) return 0;
    return (allocateSplitProducts([product], this.pagosDivididos().map(p => p.id), { ...this.seleccionProductos(), [id]: this.borradorProductos() }).find(p => p.id === id)?.cents ?? 0) / 100;
  }
  numeroParte(id: number): number { return this.pagosDivididos().findIndex(p => p.id === id) + 1; }
  cantidadProducto(id: number, productId: number): number { return this.seleccionProductos()[id]?.[productId] ?? 0; }
  disponiblesProducto(p: SplitProduct, excluding?: number): number {
    const used = Object.entries(this.seleccionProductos()).reduce((sum, [id, selected]) => Number(id) === excluding ? sum : sum + (selected[p.id] ?? 0), 0);
    return Math.max(0, p.cantidad - used);
  }
  asignarProducto(id: number, p: SplitProduct, value: string | number, input?: HTMLInputElement): void {
    if (this.isProcessing() || !this.calculoProductos() || !this.pagosDivididos().some(part => part.id === id)) return;
    const number = Number(value);
    const qty = Math.min(this.disponiblesProducto(p, id), Math.max(0, Number.isFinite(number) ? Math.floor(number) : 0));
    if (input) input.value = String(qty);
    this.seleccionProductos.update(s => ({ ...s, [id]: { ...s[id], [p.id]: qty } }));
    this.sincronizarProductos();
  }
  asignarRestantes(id: number): void {
    if (this.isProcessing()) return;
    for (const p of this.productosReparto()) this.asignarProducto(id, p, this.disponiblesProducto(p, id));
  }
  resumenProductos(id: number): string {
    return this.productosReparto().filter(p => this.cantidadProducto(id, p.id) > 0)
      .map(p => this.cantidadProducto(id, p.id) + '× ' + p.nombre).join(' · ');
  }
  private sincronizarProductos(): void {
    const calculated = new Map(allocateSplitProducts(this.productosReparto(), this.pagosDivididos().map(p => p.id), this.seleccionProductos()).map(p => [p.id, p.cents / 100]));
    this.pagosDivididos.update(pagos => pagos.map(p => {
      const amount = calculated.get(p.id) ?? 0;
      return { ...p, montoAplicado: amount, montoRecibido: p.metodoPago === 'qr' || p.montoRecibido === p.montoAplicado ? amount : Math.max(amount, p.montoRecibido) };
    }));
  }
  private limpiarRepartoProductos(): void {
    this.calculoProductos.set(false); this.seleccionProductos.set({}); this.cerrarProductosParte();
  }

  cambioParte(pago: SplitPaymentLine): number {
    return pago.metodoPago === 'efectivo'
      ? Math.max(0, this.roundCurrency(pago.montoRecibido - pago.montoAplicado))
      : 0;
  }

  getSplitConfirmButtonLabel(): string {
    if (this.isProcessing()) return 'Procesando...';
    if (!this.pagoDivididoValido()) {
      return this.saldoDividido() < 0
        ? `Excede por ${formatCurrency(Math.abs(this.saldoDividido()))}`
        : 'Completa los montos';
    }
    return this.saldoDividido() > 0
      ? `Registrar abonos · quedan ${formatCurrency(this.saldoDividido())}`
      : 'Completar pago dividido';
  }

  private nuevaParte(metodoPago: PaymentMethodType): SplitPaymentLine {
    return { id: this.siguientePagoId++, metodoPago, montoAplicado: 0, montoRecibido: 0 };
  }

  private roundCurrency(value: number): number {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  formatPrice(price: number): string {
    return formatCurrency(price);
  }

  getTargetAmount(): number {
    if (this.isRefundMode()) {
      return this.roundCurrency(this.refundAmount());
    }

    // If there is a remaining amount, prefer that.
    if (this.remainingAmount() > 0) {
      return this.roundCurrency(this.remainingAmount());
    }

    // If order has payment history and remaining is zero, target should be 0 (already paid).
    const payments = this.paymentHistory() || [];
    if (payments.length > 0 && this.remainingAmount() === 0) {
      return 0;
    }

    // Fallback to total when there's no payment history (new order)
    return this.roundCurrency(this.total());
  }

  getPaymentStatusClass(): string {
    const estado = this.estadoPago();
    switch (estado) {
      case 'insufficient':
        return 'status-insufficient';
      case 'exact':
        return 'status-exact';
      case 'excess':
        return 'status-excess';
      default:
        return '';
    }
  }

  getPaymentStatusText(): string {
    const estado = this.estadoPago();
    const diferencia = Math.abs(this.montoRecibido() - this.getTargetAmount());

    if (this.isRefundMode()) {
      switch (estado) {
        case 'insufficient':
          return 'Falta por devolver';
        case 'exact':
          return 'Devolución completa';
        case 'excess':
          return 'Cambio por parte del cliente';
        default:
          return '';
      }
    }

    switch (estado) {
      case 'insufficient':
        return 'Falta por cobrar';
      case 'exact':
        return 'Pago completo';
      case 'excess':
        return 'Cambio';
      default:
        return '';
    }
  }

  getConfirmButtonLabel(): string {
    if (this.isProcessing()) {
      return 'Procesando...';
    }

    if (!this.selectedPaymentMethod()) {
      return 'Seleccionar método';
    }

    const targetAmount = this.getTargetAmount();
    const remainingToPay = this.roundCurrency(Math.max(0, targetAmount - this.montoRecibido()));

    if (this.isRefundMode()) {
      if (this.estadoPago() === 'insufficient') {
        return `Falta devolver ${formatCurrency(remainingToPay)}`;
      }
      return this.estadoPago() === 'excess'
        ? `Completar pago y devolver ${formatCurrency(this.cambio())}`
        : 'Registrar devolución';
    }

    if (this.estadoPago() === 'insufficient') {
      return `Continuar con la deuda de ${formatCurrency(remainingToPay)}`;
    }

    if (this.estadoPago() === 'excess') {
      return `Completar pago y devolver ${formatCurrency(this.cambio())}`;
    }

    return 'Completar pago';
  }

  getConfirmButtonClass(): string {
    if (this.isRefundMode() && this.estadoPago() === 'excess') {
      return 'btn-confirm btn-confirm-change';
    }

    if (!this.isRefundMode() && this.estadoPago() === 'insufficient') {
      return 'btn-confirm btn-confirm-debt';
    }

    return 'btn-confirm';
  }

  getRecentPayments(): PagoOrden[] {
    return (this.paymentHistory() || []).slice(0, 3);
  }

  trackBySplitProduct = (_index: number, item: SplitProduct) => item.id;
  trackByItem = (index: number, item: CartItem) => item.id;
  trackBySplitPayment = (_index: number, pago: SplitPaymentLine) => pago.id;
}
