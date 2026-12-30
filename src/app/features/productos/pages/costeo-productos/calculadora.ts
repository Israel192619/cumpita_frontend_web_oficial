import { Component, Input, OnInit, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DecimalPipe } from '@angular/common';
import { AppCurrencyPipe } from '../../../../shared/pipes/app-currency.pipe';

type Tipo = 'unidad' | 'plato' | 'bebida';
interface Parte {
  nombre: string;
  precio: number | null;
  compra: number | null;
  uso: number | null;
  unidad: string;
}
export interface Calculo {
  tipo: Tipo;
  rinde: number | null;
  merma: number | null;
  ml: number | null;
  envase: number | null;
  partes: Parte[];
}
const PLANTILLAS = [
  { nombre: 'Pescado', conceptos: ['Pescado', 'Guarniciones', 'Condimentos y carbón'] },
  { nombre: 'Pollo', conceptos: ['Pollo', 'Guarniciones', 'Condimentos y cocción'] },
  { nombre: 'Sopa', conceptos: ['Ingredientes de la sopa', 'Gas o cocción'] },
  { nombre: 'Extra', conceptos: ['Ingredientes del extra', 'Preparación'] },
] as const;

export type Accion = 'guardar' | 'aplicar' | 'quitar';

function parte(nombre = ''): Parte {
  return { nombre, precio: null, compra: 1, uso: 1, unidad: 'ud' };
}

function valido(n: number | null, minimo = 0, maximo = 10000000): n is number {
  return typeof n === 'number' && n >= minimo && n <= maximo && Number(n.toFixed(4)) === n && !String(n).includes('e');
}

export function subtotal(p: Parte): number | null {
  return valido(p.precio) && valido(p.compra, .0001) && valido(p.uso, .0001)
    ? p.precio * p.uso / p.compra : null;
}

export function calcular(c: Calculo) {
  const bebida = c.tipo === 'bebida';
  if (!valido(c.rinde, .0001, 1000000) || !valido(c.merma) || c.merma >= c.rinde ||
      !valido(c.envase) || !c.partes.length) return null;
  const rendimiento = Number((c.rinde - c.merma).toFixed(4));
  let factor = 1;
  if (bebida) {
    if (!valido(c.ml, 1, 1000000) || !Number.isInteger(c.ml) || c.ml > rendimiento * 1000 + .00001) return null;
    factor = c.ml / 1000;
  } else if (!Number.isInteger(c.rinde) || !Number.isInteger(c.merma)) return null;
  let total = 0;
  for (const p of c.partes) {
    const valor = subtotal(p);
    if (valor === null) return null;
    total += valor;
  }
  const base = total / rendimiento;
  const costo = Math.round((base * factor + c.envase + Number.EPSILON) * 10000) / 10000;
  return costo <= 10000000 ? { total, base, costo } : null;
}

@Component({
  selector: 'app-calculadora',
  imports: [FormsModule, DecimalPipe, AppCurrencyPipe],
  templateUrl: './calculadora.html',
  styleUrl: './calculadora.css',
})
export class Calculadora implements OnInit {
  @Input({ required: true }) producto!: {
    nombre: string; precio: string; costo_unitario: string | null; metodo: string | null;
    calculo: Calculo | null; receta: { nombre: string; costo: number | null; porciones: number | null }[];
  };
  @Input() guardando = false;
  readonly guardar = output<{accion: Accion; calculo: Calculo}>();
  readonly cerrar = output<void>();
  readonly tipos = [
    { id: 'unidad', nombre: 'Unidad o caja' },
    { id: 'plato', nombre: 'Platillo o extra' },
    { id: 'bebida', nombre: 'Bebida' },
  ] as const;
  readonly plantillas = PLANTILLAS;
  readonly subtotal = subtotal;
  private filaInicial?: Parte;
  datos!: Calculo;
  confirmar: Accion | null = null;

  ngOnInit(): void {
    const p = this.producto;
    this.datos = p.calculo ? structuredClone(p.calculo) : {
      tipo: p.receta.length ? 'plato' : 'unidad', rinde: 1, merma: 0, ml: 250, envase: 0,
      partes: p.receta.length ? p.receta.map(item => ({
        ...parte(item.nombre), precio: Number(item.costo), compra: Number(item.porciones), unidad: 'porción',
      })) : [parte(p.nombre.slice(0, 90))],
    };
    if (!p.calculo && !p.receta.length) this.filaInicial = this.datos.partes[0];
  }

  cambiar(tipo: Tipo): void {
    if (this.datos.tipo === tipo) return;
    this.datos.tipo = tipo;
    if (tipo !== 'bebida') this.datos.ml = 250;
    this.confirmar = null;
  }

  agregarPlantilla(plantilla: (typeof PLANTILLAS)[number]): void {
    const filas = this.datos.partes;
    const inicial = filas[0];
    if (filas.length === 1 && inicial === this.filaInicial && inicial.precio === null &&
        inicial.nombre === this.producto.nombre.slice(0, 90) &&
        inicial.compra === 1 && inicial.uso === 1 && inicial.unidad === 'ud') {
      filas.pop();
      this.filaInicial = undefined;
    }
    const nombres = new Set(filas.map(fila => fila.nombre.trim().toLowerCase()));
    const faltantes = plantilla.conceptos.filter(concepto => !nombres.has(concepto.toLowerCase()));
    filas.push(...faltantes.slice(0, 30 - filas.length).map(nombre => parte(nombre)));
    this.confirmar = null;
  }

  agregar(): void { this.datos.partes.push(parte()); }
  get resultado() { return calcular(this.datos); }
  get precio() { return Number(this.producto.precio); }
  get completo() { return this.datos.partes.every(p => p.nombre.trim().length > 0); }

  enviar(accion: Accion): void {
    if (this.guardando || (accion !== 'quitar' && (!this.resultado || !this.completo))) return;
    if (accion !== 'guardar' && this.confirmar !== accion) {
      this.confirmar = accion;
      return;
    }
    this.confirmar = null;
    this.guardar.emit({ accion, calculo: this.datos });
  }
}
