export function calcularSubtotal(cantidad: number, costo: number): number {
  const importeEnDiezMilesimas = BigInt(Math.round(costo * 10000)) * BigInt(cantidad);
  return Number((importeEnDiezMilesimas + 50n) / 100n) / 100;
}

export class LineaCompra {
  cantidad: number | null = 1;
  private importe: number | null = null;
  private importePor: 'unidad' | 'subtotal' = 'unidad';

  constructor(
    readonly productoId: number,
    readonly opcionId: number | null,
    readonly nombre: string,
    readonly imagenUrl: string | null,
    readonly stock: number | null,
    readonly costoEstimado: number | null,
    readonly requiereCostoInicial: boolean,
  ) {}

  get cantidadValida(): boolean {
    return this.cantidad !== null && Number.isInteger(this.cantidad) && this.cantidad >= 1 && this.cantidad <= 1000000;
  }

  get costo(): number | null {
    if (this.importePor === 'unidad') return this.importe;
    if (!this.cantidadValida || this.importe === null) return null;
    return Math.round(this.importe * 10000 / this.cantidad!) / 10000;
  }

  set costo(valor: number | null) {
    this.importePor = 'unidad';
    this.importe = valor;
  }

  get subtotal(): number | null {
    if (this.importePor === 'subtotal') return this.importe;
    if (!this.cantidadValida || this.importe === null || !Number.isFinite(this.importe) ||
        this.importe < 0 || this.importe > 10000000) return null;
    return calcularSubtotal(this.cantidad!, this.importe);
  }

  set subtotal(valor: number | null) {
    this.importePor = 'subtotal';
    this.importe = valor;
  }

  get valida(): boolean {
    const costo = this.costo;
    const subtotal = this.importePor === 'subtotal' ? this.subtotal : null;
    return this.cantidadValida && costo !== null && costo >= 0 && costo <= 10000000 &&
      Number(costo.toFixed(4)) === costo &&
      (subtotal === null || (subtotal >= 0 && subtotal <= 10000000 * this.cantidad! &&
        Number(subtotal.toFixed(2)) === subtotal));
  }

  datos() {
    return {
      producto_id: this.productoId,
      opcion_id: this.opcionId,
      cantidad: this.cantidad!,
      costo_unitario: this.costo!,
      subtotal: this.importePor === 'subtotal' ? this.subtotal : undefined,
    };
  }
}
