import ExcelJS from 'exceljs';
import type { CuadroExperienciaData } from '../types/experiencia';
import {
  computeTotals,
  normalizeCuadroUppercase,
  parseSpanishDateToUtc,
} from './calculations';

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF000000' } },
  left: { style: 'thin', color: { argb: 'FF000000' } },
  bottom: { style: 'thin', color: { argb: 'FF000000' } },
  right: { style: 'thin', color: { argb: 'FF000000' } },
};

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFEDEDED' },
};

const SUBHEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF5F5F5' },
};

function applyBorderToRange(
  ws: ExcelJS.Worksheet,
  row: number,
  startCol: number,
  endCol: number
) {
  for (let c = startCol; c <= endCol; c++) {
    ws.getCell(row, c).border = THIN_BORDER;
  }
}

function estimateLines(text: string, approxCharsPerLine: number): number {
  if (!text) return 1;
  const paragraphs = text.split('\n');
  let lines = 0;
  for (const p of paragraphs) {
    lines += Math.max(1, Math.ceil(p.length / approxCharsPerLine));
  }
  return lines;
}

function toExcelDateOrText(dateStr: string): Date | string {
  const utc = parseSpanishDateToUtc(dateStr);
  if (utc === null) return dateStr || '';
  return new Date(utc);
}

export async function exportCuadroToExcel(
  rawData: CuadroExperienciaData,
  inclusiveDays = false
): Promise<void> {
  const data = normalizeCuadroUppercase(rawData);

  const wb = new ExcelJS.Workbook();
  wb.creator = data.elaboradoPor || 'LEONARDO TRUJILLO VILCA';
  wb.created = new Date();

  const ws = wb.addWorksheet('CUADRO DE EXPERIENCIA', {
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1,
      horizontalCentered: true,
      verticalCentered: false,
      showGridLines: false,
      margins: {
        left: 0.25,
        right: 0.25,
        top: 0.25,
        bottom: 0.25,
        header: 0.15,
        footer: 0.15,
      },
    },
    views: [{ showGridLines: true }],
  });

  // Explicit sheetPr fitToPage for maximum compatibility across Excel / LibreOffice
  ws.properties.defaultRowHeight = 14;

  // 8 columns sized cleanly for A4 Landscape single-page fit
  ws.columns = [
    { key: 'n', width: 5 },
    { key: 'entidad', width: 42 },
    { key: 'puesto', width: 46 },
    { key: 'del', width: 12 },
    { key: 'al', width: 12 },
    { key: 'tiempo', width: 10.5 },
    { key: 'anos', width: 11.5 },
    { key: 'pagina', width: 9.5 },
  ];

  let r = 1;

  // Title Row
  ws.mergeCells(r, 1, r, 8);
  const titleCell = ws.getCell(r, 1);
  titleCell.value =
    data.tituloPrincipal || 'CUADRO DETALLADO DEL TIEMPO LABORADO SEGÚN TDR SOLICITADO';
  titleCell.font = { name: 'Arial', size: 9.5, bold: true };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  titleCell.fill = HEADER_FILL;
  applyBorderToRange(ws, r, 1, 8);
  ws.getRow(r).height = 19;
  r++;

  // Compact spacer
  ws.getRow(r).height = 4;
  r++;

  // Metadata boxes
  const metaRows: Array<[string, string]> = [
    ['AREA USUARIA:', data.areaUsuaria],
    ['DESCRIPCIÓN DEL SERVICIO:', data.descripcionServicio],
    ['N° EXPEDIENTE:', data.numeroExpediente],
    ['NOMBRE DEL PROVEEDOR:', data.nombreProveedor],
  ];

  for (const [label, value] of metaRows) {
    ws.mergeCells(r, 1, r, 2);
    ws.mergeCells(r, 3, r, 8);

    const lblCell = ws.getCell(r, 1);
    lblCell.value = label;
    lblCell.font = { name: 'Arial', size: 8, bold: true };
    lblCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    lblCell.fill = SUBHEADER_FILL;

    const valCell = ws.getCell(r, 3);
    valCell.value = value || '';
    valCell.font = { name: 'Arial', size: 8, bold: true };
    valCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

    applyBorderToRange(ws, r, 1, 8);
    const lines = estimateLines(value || '', 102);
    ws.getRow(r).height = Math.max(15, lines * 11.5 + 3);
    r++;

    ws.getRow(r).height = 3.5;
    r++;
  }

  // Helper to render experience section
  const renderExperienceSection = (
    sectionTitle: string,
    tdrText: string,
    rows: CuadroExperienciaData['experienciaGeneral']
  ) => {
    ws.mergeCells(r, 1, r, 8);
    const secCell = ws.getCell(r, 1);
    secCell.value = sectionTitle;
    secCell.font = { name: 'Arial', size: 8.5, bold: true, underline: true };
    secCell.alignment = { horizontal: 'left', vertical: 'middle' };
    ws.getRow(r).height = 15;
    r++;

    // TDR requirement row
    ws.mergeCells(r, 1, r, 2);
    ws.mergeCells(r, 3, r, 8);
    const tdrLabel = ws.getCell(r, 1);
    tdrLabel.value = 'SEÑALAR LO QUE DETALLA EL TDR:';
    tdrLabel.font = { name: 'Arial', size: 7.5, bold: true };
    tdrLabel.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    tdrLabel.fill = SUBHEADER_FILL;

    const tdrVal = ws.getCell(r, 3);
    tdrVal.value = tdrText || '';
    tdrVal.font = { name: 'Arial', size: 7.5, bold: true };
    tdrVal.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

    applyBorderToRange(ws, r, 1, 8);
    const tdrLines = estimateLines(tdrText || '', 104);
    ws.getRow(r).height = Math.max(16, tdrLines * 11 + 4);
    r++;

    ws.getRow(r).height = 3.5;
    r++;

    // Table header
    const headers = [
      'N°',
      'ENTIDAD',
      'NOMBRE DEL PUESTO',
      'DEL',
      'AL',
      'TIEMPO',
      'TOTAL AÑOS',
      'PÁGINA',
    ];
    headers.forEach((h, idx) => {
      const cell = ws.getCell(r, idx + 1);
      cell.value = h;
      cell.font = { name: 'Arial', size: 8, bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = HEADER_FILL;
      cell.border = THIN_BORDER;
    });
    ws.getRow(r).height = 15.5;
    r++;

    const activeRows = rows.filter((r) => r.activo !== false);
    const firstDataRow = r;
    const rowsToRender =
      activeRows.length > 0
        ? activeRows
        : [
            {
              id: 'empty',
              entidad: '',
              nombrePuesto: '',
              del: '',
              al: '',
              tiempo: 0,
              totalAnos: 0,
              pagina: '',
            },
          ];

    rowsToRender.forEach((item, idx) => {
      const nCell = ws.getCell(r, 1);
      nCell.value = activeRows.length > 0 ? idx + 1 : '';
      nCell.font = { name: 'Arial', size: 7.5 };
      nCell.alignment = { horizontal: 'center', vertical: 'middle' };

      const entCell = ws.getCell(r, 2);
      entCell.value = item.entidad;
      entCell.font = { name: 'Arial', size: 7.5 };
      entCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

      const pueCell = ws.getCell(r, 3);
      pueCell.value = item.nombrePuesto;
      pueCell.font = { name: 'Arial', size: 7.5 };
      pueCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

      const delVal = toExcelDateOrText(item.del);
      const delCell = ws.getCell(r, 4);
      delCell.value = delVal;
      delCell.font = { name: 'Arial', size: 7.5 };
      delCell.alignment = { horizontal: 'center', vertical: 'middle' };
      if (delVal instanceof Date) {
        delCell.numFmt = 'd/m/yyyy';
      }

      const alVal = toExcelDateOrText(item.al);
      const alCell = ws.getCell(r, 5);
      alCell.value = alVal;
      alCell.font = { name: 'Arial', size: 7.5 };
      alCell.alignment = { horizontal: 'center', vertical: 'middle' };
      if (alVal instanceof Date) {
        alCell.numFmt = 'd/m/yyyy';
      }

      const tiempoCell = ws.getCell(r, 6);
      if (delVal instanceof Date && alVal instanceof Date) {
        const offset = inclusiveDays ? '+1' : '';
        tiempoCell.value = {
          formula: `MAX(0,E${r}-D${r}${offset})`,
          result: item.tiempo,
        };
      } else {
        tiempoCell.value = Number(item.tiempo) || 0;
      }
      tiempoCell.font = { name: 'Arial', size: 7.5 };
      tiempoCell.alignment = { horizontal: 'center', vertical: 'middle' };
      tiempoCell.numFmt = '0';

      const anosCell = ws.getCell(r, 7);
      anosCell.value = {
        formula: `ROUND(F${r}/365,2)`,
        result: item.totalAnos,
      };
      anosCell.font = { name: 'Arial', size: 7.5 };
      anosCell.alignment = { horizontal: 'center', vertical: 'middle' };
      anosCell.numFmt = '0.00';

      const pagCell = ws.getCell(r, 8);
      pagCell.value = item.pagina;
      pagCell.font = { name: 'Arial', size: 7.5 };
      pagCell.alignment = { horizontal: 'center', vertical: 'middle' };

      applyBorderToRange(ws, r, 1, 8);

      const entLines = estimateLines(item.entidad, 40);
      const pueLines = estimateLines(item.nombrePuesto, 44);
      ws.getRow(r).height = Math.max(14, Math.max(entLines, pueLines) * 10.5 + 2.5);
      r++;
    });

    const lastDataRow = r - 1;
    const totals = computeTotals(rows);

    // Total Acumulado row
    ws.getCell(r, 1).value = '';
    ws.mergeCells(r, 2, r, 5);
    const totLabel = ws.getCell(r, 2);
    totLabel.value = 'TOTAL ACUMULADO';
    totLabel.font = { name: 'Arial', size: 8, bold: true };
    totLabel.alignment = { horizontal: 'center', vertical: 'middle' };

    const totDiasCell = ws.getCell(r, 6);
    totDiasCell.value = {
      formula: `SUM(F${firstDataRow}:F${lastDataRow})`,
      result: totals.totalDias,
    };
    totDiasCell.font = { name: 'Arial', size: 8, bold: true };
    totDiasCell.alignment = { horizontal: 'center', vertical: 'middle' };
    totDiasCell.numFmt = '0.0';

    const totAnosCell = ws.getCell(r, 7);
    totAnosCell.value = {
      formula: `ROUND(F${r}/365,2)`,
      result: totals.totalAnos,
    };
    totAnosCell.font = { name: 'Arial', size: 8, bold: true };
    totAnosCell.alignment = { horizontal: 'center', vertical: 'middle' };
    totAnosCell.numFmt = '0.00';

    ws.getCell(r, 8).value = '';
    applyBorderToRange(ws, r, 1, 8);
    ws.getRow(r).height = 15.5;
    r++;

    ws.getRow(r).height = 6;
    r++;
  };

  renderExperienceSection(
    'EXPERIENCIA GENERAL SEGÚN TERMINO DE REFERENCIA (TDR)',
    data.tdrExperienciaGeneral,
    data.experienciaGeneral
  );

  renderExperienceSection(
    'EXPERIENCIA ESPECÍFICA SEGÚN TERMINO DE REFERENCIA (TDR)',
    data.tdrExperienciaEspecifica,
    data.experienciaEspecifica
  );

  // Formación Académica (spans A:B, C:E, F for wide readable layout on A4 landscape)
  ws.mergeCells(r, 1, r, 6);
  const faTitle = ws.getCell(r, 1);
  faTitle.value = 'FORMACIÓN ACADÉMICA:';
  faTitle.font = { name: 'Arial', size: 8.5, bold: true, underline: true };
  faTitle.alignment = { horizontal: 'left', vertical: 'middle' };
  ws.getRow(r).height = 15;
  r++;

  ws.mergeCells(r, 1, r, 2);
  ws.mergeCells(r, 3, r, 5);
  ws.getCell(r, 1).value = 'TERMINO DE REFERENCIA';
  ws.getCell(r, 1).font = { name: 'Arial', size: 8, bold: true };
  ws.getCell(r, 1).alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getCell(r, 1).fill = HEADER_FILL;

  ws.getCell(r, 3).value = 'ACREDITACIÓN';
  ws.getCell(r, 3).font = { name: 'Arial', size: 8, bold: true };
  ws.getCell(r, 3).alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getCell(r, 3).fill = HEADER_FILL;

  ws.getCell(r, 6).value = 'PÁGINA';
  ws.getCell(r, 6).font = { name: 'Arial', size: 8, bold: true };
  ws.getCell(r, 6).alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getCell(r, 6).fill = HEADER_FILL;

  applyBorderToRange(ws, r, 1, 6);
  ws.getRow(r).height = 15.5;
  r++;

  const faRows =
    data.formacionAcademica.length > 0
      ? data.formacionAcademica
      : [{ id: 'empty', terminoReferencia: '', acreditacion: '', pagina: '' }];

  for (const fa of faRows) {
    ws.mergeCells(r, 1, r, 2);
    ws.mergeCells(r, 3, r, 5);

    const tdrCell = ws.getCell(r, 1);
    tdrCell.value = fa.terminoReferencia;
    tdrCell.font = { name: 'Arial', size: 7.5 };
    tdrCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

    const acrCell = ws.getCell(r, 3);
    acrCell.value = fa.acreditacion;
    acrCell.font = { name: 'Arial', size: 7.5 };
    acrCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

    const pgCell = ws.getCell(r, 6);
    pgCell.value = fa.pagina;
    pgCell.font = { name: 'Arial', size: 7.5 };
    pgCell.alignment = { horizontal: 'center', vertical: 'middle' };

    applyBorderToRange(ws, r, 1, 6);
    const l1 = estimateLines(fa.terminoReferencia, 45);
    const l2 = estimateLines(fa.acreditacion, 65);
    ws.getRow(r).height = Math.max(16, Math.max(l1, l2) * 11 + 3);
    r++;
  }

  ws.getRow(r).height = 6;
  r++;

  // Propuesta
  ws.mergeCells(r, 1, r, 6);
  const propTitle = ws.getCell(r, 1);
  propTitle.value = 'PROPUESTA';
  propTitle.font = { name: 'Arial', size: 8.5, bold: true, underline: true };
  propTitle.alignment = { horizontal: 'left', vertical: 'middle' };
  ws.getRow(r).height = 15;
  r++;

  const propRows: Array<[string, string]> = [
    ['MONTO DE PROPUESTA', data.propuesta.montoPropuesta],
    ['PLAZO DE EJECUCION', data.propuesta.plazoEjecucion],
    ['FORMA DE PAGO', data.propuesta.formaPago],
  ];

  for (const [label, val] of propRows) {
    ws.getCell(r, 2).value = label;
    ws.getCell(r, 2).font = { name: 'Arial', size: 8, bold: true };
    ws.getCell(r, 2).alignment = { horizontal: 'left', vertical: 'middle' };
    ws.getCell(r, 2).fill = SUBHEADER_FILL;

    ws.mergeCells(r, 3, r, 5);
    ws.getCell(r, 3).value = val || '';
    ws.getCell(r, 3).font = { name: 'Arial', size: 8 };
    ws.getCell(r, 3).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };

    applyBorderToRange(ws, r, 2, 5);
    ws.getRow(r).height = 15;
    r++;
  }

  ws.getRow(r).height = 8;
  r++;

  // Footer Elaborado Por + Dedicated Signature Space
  ws.mergeCells(r, 1, r, 8);
  const sigCell = ws.getCell(r, 1);
  sigCell.value = `CUADRO DE EXPERIENCIA ELABORADO POR: ${data.elaboradoPor || 'LEONARDO TRUJILLO VILCA'}`;
  sigCell.font = { name: 'Arial', size: 8, bold: false };
  sigCell.alignment = { horizontal: 'left', vertical: 'middle' };
  ws.getRow(r).height = 15;
  r++;

  // Blank space for physical or digital signature
  ws.mergeCells(r, 1, r, 8);
  ws.getCell(r, 1).value = '';
  ws.getRow(r).height = 56;

  // Lock print area tightly so it fits cleanly on 1 A4 Landscape sheet
  ws.pageSetup.printArea = `A1:H${r}`;

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const safeName = (data.nombreProveedor || 'CUADRO_EXPERIENCIA')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');

  const link = document.createElement('a');
  link.href = url;
  link.download = `EXPERIENCIA_${safeName}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
