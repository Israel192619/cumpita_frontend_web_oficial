export type ImportMode = 'productos' | 'precios';
export const PRODUCT_COLUMNS = ['id', 'sku', 'nombre', 'descripcion', 'categoria_id', 'estacion_id', 'precio', 'activo', 'maneja_stock', 'stock', 'stock_minimo', 'updated_at', 'imagen_archivo'];
export const PRICE_COLUMNS = ['id', 'sku', 'nombre', 'precio', 'updated_at'];

async function workbookConstructor() {
  const excel = await import('exceljs');
  // Angular's browser bundle exposes CommonJS exports under default.
  return excel.Workbook ?? (excel as unknown as { default: typeof excel }).default.Workbook;
}

export async function writeProductWorkbook(mode: ImportMode, products: any[], categories: any[], stations: any[]) {
  const Workbook = await workbookConstructor();
  const book = new Workbook();
  const sheet = book.addWorksheet(mode === 'productos' ? 'Productos' : 'Precios');
  const columns = mode === 'productos' ? PRODUCT_COLUMNS : PRICE_COLUMNS;
  sheet.columns = columns.map(key => ({ key, header: key, width: key === 'nombre' || key === 'descripcion' ? 36 : key === 'updated_at' ? 30 : 20 }));
  for (const p of products) sheet.addRow({ ...p, precio: Number(p.precio), activo: p.activo ? 'SI' : 'NO', maneja_stock: p.maneja_stock ? 'SI' : 'NO' });
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = { from: 'A1', to: `${String.fromCharCode(64 + columns.length)}${Math.max(1, sheet.rowCount)}` };
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDC4500' } };
  sheet.getRow(1).height = 25;
  for (let r = 2; r <= Math.max(501, products.length + 1); r++) {
    sheet.getCell(r, columns.indexOf('sku') + 1).numFmt = '@';
    sheet.getCell(r, columns.indexOf('precio') + 1).numFmt = '0.00';
    sheet.getCell(r, columns.indexOf('precio') + 1).dataValidation = { type: 'decimal', operator: 'between', formulae: [0, 99999999.99], allowBlank: true, showErrorMessage: true, error: 'Precio entre 0 y 99999999.99, máximo dos decimales.' };
    if (mode === 'productos') {
      for (const key of ['activo', 'maneja_stock']) sheet.getCell(r, columns.indexOf(key) + 1).dataValidation = { type: 'list', formulae: ['"SI,NO"'], allowBlank: true, showErrorMessage: true };
      for (const key of ['stock', 'stock_minimo', 'categoria_id', 'estacion_id']) sheet.getCell(r, columns.indexOf(key) + 1).dataValidation = { type: 'whole', operator: 'between', formulae: [0, 2147483647], allowBlank: true, showErrorMessage: true };
    }
  }
  const guide = book.addWorksheet('Instrucciones');
  guide.columns = [{ width: 110 }];
  for (const text of [
    'IMPORTACIÓN DE PRODUCTOS — TOÑITO',
    'Edite únicamente la hoja Productos o Precios. No cambie los encabezados. Máximo 500 productos por importación.',
    'ID: no modificar en productos existentes. Para crear, deje ID y updated_at vacíos y asigne un SKU nuevo.',
    'SKU: texto, máximo 64 caracteres; letras, números, punto, guion y guion bajo. Conserve los ceros iniciales.',
    mode === 'precios' ? 'Solo se actualiza precio. Nombre es de referencia; no se crean productos.' : 'Nuevos: SKU, nombre, categoria_id y precio obligatorios. Existentes: ID o SKU. Las celdas vacías conservan el valor actual.',
    'Precio: número positivo o cero, máximo dos decimales. No incluya Bs, separadores de miles ni fórmulas.',
    'Categoría y estación: use los ID de las hojas de referencia. No se crean categorías automáticamente.',
    'Activo y maneja_stock: SI o NO. El tipo de inventario existente se cambia desde la edición individual.',
    'Stock: entero >= 0. Solo inicializa productos NUEVOS. En existentes es de referencia y NO se importa: use Ajustes de stock.',
    'Los productos nuevos no incluyen modificadores, combinaciones ni control de stock preparado: configúrelos en la edición individual.',
    'Las guarniciones, combinaciones e imágenes actuales se conservan. Vacío no elimina información.',
    'Imágenes: imagen_archivo debe coincidir exactamente con una foto adjunta (ejemplo: coca.jpg). JPG, PNG o WEBP, máximo 2 MB cada una, 20 fotos y 4 MB en total.',
    'No se importan imágenes pegadas en las celdas ni enlaces externos. La plantilla no contiene un campo de costo porque el catálogo actual no lo maneja.',
    'updated_at permite detectar ediciones posteriores a la exportación. Conserve esa columna sin modificar.',
    'Primero valide y revise la vista previa; luego confirme. Si hay errores no se guarda ninguna fila. La vista previa caduca en 15 minutos.',
  ]) guide.addRow([text]);
  guide.getRow(1).font = { bold: true, size: 16 };
  guide.eachRow(row => { row.alignment = { wrapText: true, vertical: 'middle' }; row.height = 42; });
  for (const [name, entries] of [['Categorias', categories], ['Estaciones', stations]] as const) {
    const ref = book.addWorksheet(name); ref.columns = [{ header: 'id', key: 'id', width: 12 }, { header: 'nombre', key: 'nombre', width: 55 }];
    entries.forEach((item: any) => ref.addRow(item)); ref.getRow(1).font = { bold: true };
  }
  return book.xlsx.writeBuffer();
}

export async function readProductWorkbook(file: File, mode: ImportMode): Promise<Record<string, unknown>[]> {
  if (!file.name.toLowerCase().endsWith('.xlsx') || file.size > 5 * 1024 * 1024) throw new Error('Seleccione un archivo .xlsx de máximo 5 MB.');
  const Workbook = await workbookConstructor();
  const book = new Workbook();
  // Imported formulas, embedded pictures, links and validation rules are not executed.
  await book.xlsx.load(await file.arrayBuffer(), { ignoreNodes: ['dataValidations', 'drawing', 'extLst', 'conditionalFormatting'] });
  const sheet = book.getWorksheet(mode === 'productos' ? 'Productos' : 'Precios');
  if (!sheet) throw new Error('La hoja no corresponde al tipo seleccionado. Descargue la plantilla.');
  const columns = mode === 'productos' ? PRODUCT_COLUMNS : PRICE_COLUMNS;
  if (sheet.columnCount !== columns.length || columns.some((key, i) => sheet.getCell(1, i + 1).value !== key)) throw new Error('Los encabezados no coinciden. Descargue una plantilla actual.');
  const rows: Record<string, unknown>[] = [];
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    const values: Record<string, unknown> = {};
    for (const [i, key] of columns.entries()) {
      const value = row.getCell(i + 1).value;
      if (value == null || value === '') continue;
      if (!['string', 'number', 'boolean'].includes(typeof value)) throw new Error(`Fila ${index}, ${key}: use texto o números, sin fórmulas, fechas ni enlaces.`);
      values[key] = typeof value === 'string' ? value.trim() : value;
    }
    if (!Object.keys(values).length) return;
    // Retain physical row numbers in the preview by rejecting blank gaps.
    if (index !== rows.length + 2) throw new Error(`Hay una fila vacía antes de la fila ${index}. Quite las filas vacías intermedias.`);
    rows.push(values);
    if (rows.length > 500) throw new Error('El máximo es 500 productos por archivo.');
  });
  if (!rows.length) throw new Error('El archivo no contiene productos.');
  return rows;
}
