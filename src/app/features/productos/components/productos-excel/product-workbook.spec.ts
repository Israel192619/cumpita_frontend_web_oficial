import { describe, it, expect } from 'vitest';
import { Workbook } from 'exceljs';
import { writeProductWorkbook, readProductWorkbook, PRODUCT_COLUMNS } from './product-workbook';

function asFile(bytes: unknown, name = 'productos.xlsx'): File {
  return { name, size: (bytes as ArrayBuffer).byteLength, arrayBuffer: async () => bytes } as File;
}

describe('Excel de productos', () => {
  const products = [{ id: 12, sku: '0001', nombre: 'JUGO', precio: '5.50', categoria_id: 3, activo: true, maneja_stock: true, stock: 8, stock_minimo: 2, updated_at: '2026-10-30T12:00:00.000000Z' }];
  it('exporta y vuelve a leer conservando SKU con ceros, precio y versión', async () => {
    const bytes = await writeProductWorkbook('productos', products, [{ id: 3, nombre: 'BEBIDAS' }], []);
    const rows = await readProductWorkbook(asFile(bytes), 'productos');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sku: '0001', precio: 5.5, id: 12, activo: 'SI', stock: 8, updated_at: products[0].updated_at });
    const book = new Workbook(); await book.xlsx.load(bytes);
    expect(book.getWorksheet('Instrucciones')?.rowCount).toBeGreaterThan(10);
    expect(book.getWorksheet('Categorias')?.getCell('B2').value).toBe('BEBIDAS');
  });
  it('la plantilla vacía se abre, pero no se puede importar sin filas', async () => {
    const bytes = await writeProductWorkbook('productos', [], [], []);
    await expect(readProductWorkbook(asFile(bytes), 'productos')).rejects.toThrow('no contiene productos');
  });
  it('separa plantillas de precios y productos', async () => {
    const bytes = await writeProductWorkbook('precios', products, [], []);
    expect((await readProductWorkbook(asFile(bytes), 'precios'))[0]).toMatchObject({ id: 12, precio: 5.5 });
    await expect(readProductWorkbook(asFile(bytes), 'productos')).rejects.toThrow('no corresponde');
  });
  it('rechaza fórmulas, encabezados alterados y archivos inválidos', async () => {
    const book = new Workbook(); const sheet = book.addWorksheet('Productos'); sheet.addRow(PRODUCT_COLUMNS);
    sheet.addRow([12, '0001', 'JUGO', '', 3, '', { formula: '1+1', result: 2 }]);
    await expect(readProductWorkbook(asFile(await book.xlsx.writeBuffer()), 'productos')).rejects.toThrow('sin fórmulas');
    sheet.getCell('A1').value = 'cambiar';
    await expect(readProductWorkbook(asFile(await book.xlsx.writeBuffer()), 'productos')).rejects.toThrow('encabezados');
    await expect(readProductWorkbook(asFile(new ArrayBuffer(0), 'foto.jpg'), 'productos')).rejects.toThrow('.xlsx');
  });
});
