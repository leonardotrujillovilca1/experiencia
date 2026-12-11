import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { CuadroExperienciaData, ExperienciaRow } from '../types/experiencia';
import { computeTotals, normalizeCuadroUppercase } from './calculations';

interface AutoTableDoc extends jsPDF {
  lastAutoTable?: {
    finalY: number;
  };
}

interface DensityPreset {
  fontSize: number;
  titleFontSize: number;
  sectionFontSize: number;
  headFontSize: number;
  cellPadY: number;
  cellPadX: number;
  gapSm: number;
  gapMd: number;
}

const DENSITY_PRESETS: DensityPreset[] = [
  {
    fontSize: 7.4,
    titleFontSize: 10,
    sectionFontSize: 8.2,
    headFontSize: 7.3,
    cellPadY: 1.45,
    cellPadX: 1.8,
    gapSm: 1.8,
    gapMd: 3.4,
  },
  {
    fontSize: 6.8,
    titleFontSize: 9.2,
    sectionFontSize: 7.6,
    headFontSize: 6.8,
    cellPadY: 1.15,
    cellPadX: 1.6,
    gapSm: 1.4,
    gapMd: 2.6,
  },
  {
    fontSize: 6.3,
    titleFontSize: 8.6,
    sectionFontSize: 7.1,
    headFontSize: 6.3,
    cellPadY: 0.9,
    cellPadX: 1.4,
    gapSm: 1.1,
    gapMd: 2.0,
  },
  {
    fontSize: 5.8,
    titleFontSize: 8.0,
    sectionFontSize: 6.6,
    headFontSize: 5.8,
    cellPadY: 0.7,
    cellPadX: 1.2,
    gapSm: 0.85,
    gapMd: 1.6,
  },
  {
    fontSize: 5.3,
    titleFontSize: 7.5,
    sectionFontSize: 6.2,
    headFontSize: 5.4,
    cellPadY: 0.55,
    cellPadX: 1.1,
    gapSm: 0.7,
    gapMd: 1.3,
  },
  {
    fontSize: 4.8,
    titleFontSize: 7.0,
    sectionFontSize: 5.8,
    headFontSize: 4.9,
    cellPadY: 0.42,
    cellPadX: 1.0,
    gapSm: 0.55,
    gapMd: 1.05,
  },
];

// Institutional Navy & Steel Blue Palette
const COLOR_NAVY: [number, number, number] = [20, 52, 92];
const COLOR_STEEL: [number, number, number] = [31, 78, 121];
const COLOR_ICE: [number, number, number] = [232, 240, 249];
const COLOR_TOTAL: [number, number, number] = [216, 229, 243];
const COLOR_ZEBRA: [number, number, number] = [247, 250, 253];
const COLOR_BORDER: [number, number, number] = [140, 160, 185];
const COLOR_TEXT: [number, number, number] = [15, 23, 42];
const COLOR_WHITE: [number, number, number] = [255, 255, 255];

function renderCuadroDocument(
  data: CuadroExperienciaData,
  preset: DensityPreset,
  allowPageBreaks: boolean
): { doc: AutoTableDoc; finalY: number } {
  // Full A4 Landscape: 297mm x 210mm with balanced 8mm margins -> 281mm usable width
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  }) as AutoTableDoc;

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 8;
  const contentWidth = pageWidth - marginX * 2; // 281mm
  let currentY = 8;

  const baseTableStyles = {
    font: 'helvetica',
    fontSize: preset.fontSize,
    textColor: COLOR_TEXT,
    lineColor: COLOR_BORDER,
    lineWidth: 0.2,
    cellPadding: {
      top: preset.cellPadY,
      right: preset.cellPadX,
      bottom: preset.cellPadY,
      left: preset.cellPadX,
    },
    valign: 'middle' as const,
    overflow: 'linebreak' as const,
  };

  const pageBreakMode = allowPageBreaks ? ('auto' as const) : ('avoid' as const);

  // 1. Main Title Banner
  autoTable(doc, {
    startY: currentY,
    margin: { left: marginX, right: marginX },
    tableWidth: contentWidth,
    pageBreak: pageBreakMode,
    body: [
      [
        {
          content:
            data.tituloPrincipal ||
            'CUADRO DETALLADO DEL TIEMPO LABORADO SEGÚN TDR SOLICITADO',
          styles: {
            halign: 'center',
            fontStyle: 'bold',
            fontSize: preset.titleFontSize,
            fillColor: COLOR_NAVY,
            textColor: COLOR_WHITE,
            lineColor: COLOR_NAVY,
            cellPadding: {
              top: preset.cellPadY + 0.65,
              right: 2.5,
              bottom: preset.cellPadY + 0.65,
              left: 2.5,
            },
          },
        },
      ],
    ],
    styles: baseTableStyles,
    theme: 'grid',
  });
  currentY = (doc.lastAutoTable?.finalY ?? currentY) + preset.gapSm;

  // 2. Compact Full-Width Metadata Grid (3 rows occupying full 281mm width)
  const rightMetaColLabel = 34;
  const rightMetaColVal = 66;
  const leftMetaColLabel = 52;
  const leftMetaColVal =
    contentWidth - leftMetaColLabel - rightMetaColLabel - rightMetaColVal;

  autoTable(doc, {
    startY: currentY,
    margin: { left: marginX, right: marginX },
    tableWidth: contentWidth,
    pageBreak: pageBreakMode,
    body: [
      [
        {
          content: 'ÁREA USUARIA:',
          styles: { fontStyle: 'bold', fillColor: COLOR_ICE, textColor: COLOR_NAVY },
        },
        {
          content: data.areaUsuaria || '',
          styles: { fontStyle: 'bold', fillColor: COLOR_WHITE },
        },
        {
          content: 'N° EXPEDIENTE:',
          styles: { fontStyle: 'bold', fillColor: COLOR_ICE, textColor: COLOR_NAVY },
        },
        {
          content: data.numeroExpediente || '',
          styles: { fontStyle: 'bold', fillColor: COLOR_WHITE, halign: 'center' },
        },
      ],
      [
        {
          content: 'DESCRIPCIÓN DEL SERVICIO:',
          styles: { fontStyle: 'bold', fillColor: COLOR_ICE, textColor: COLOR_NAVY },
        },
        {
          content: data.descripcionServicio || '',
          colSpan: 3,
          styles: { fontStyle: 'bold', fillColor: COLOR_WHITE },
        },
      ],
      [
        {
          content: 'NOMBRE DEL PROVEEDOR:',
          styles: { fontStyle: 'bold', fillColor: COLOR_ICE, textColor: COLOR_NAVY },
        },
        {
          content: data.nombreProveedor || '',
          styles: { fontStyle: 'bold', fillColor: COLOR_WHITE },
        },
        {
          content: 'RUC:',
          styles: { fontStyle: 'bold', fillColor: COLOR_ICE, textColor: COLOR_NAVY },
        },
        {
          content: data.rucProveedor || '',
          styles: { fontStyle: 'bold', fillColor: COLOR_WHITE, halign: 'center' },
        },
      ],
    ],
    columnStyles: {
      0: { cellWidth: leftMetaColLabel },
      1: { cellWidth: leftMetaColVal },
      2: { cellWidth: rightMetaColLabel },
      3: { cellWidth: rightMetaColVal },
    },
    styles: baseTableStyles,
    theme: 'grid',
  });
  currentY = (doc.lastAutoTable?.finalY ?? currentY) + preset.gapMd;

  const ensureSpace = (neededMm: number) => {
    if (allowPageBreaks && currentY + neededMm > pageHeight - 10) {
      doc.addPage();
      currentY = 8;
    }
  };

  const drawSectionHeading = (title: string, x: number, width: number) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(preset.sectionFontSize);
    doc.setTextColor(...COLOR_NAVY);
    doc.text(title, x, currentY + preset.sectionFontSize * 0.35);
    doc.setDrawColor(...COLOR_STEEL);
    doc.setLineWidth(0.35);
    const lineY = currentY + preset.sectionFontSize * 0.35 + 1.0;
    doc.line(x, lineY, x + width, lineY);
    currentY = lineY + preset.gapSm * 0.7;
  };

  const drawExperienceSection = (
    title: string,
    tdrText: string,
    rows: ExperienciaRow[]
  ) => {
    ensureSpace(22);
    drawSectionHeading(title, marginX, contentWidth);

    // TDR requirement bar
    autoTable(doc, {
      startY: currentY,
      margin: { left: marginX, right: marginX },
      tableWidth: contentWidth,
      pageBreak: pageBreakMode,
      body: [
        [
          {
            content: 'SEÑALAR LO QUE DETALLA EL TDR:',
            styles: {
              fontStyle: 'bold',
              halign: 'center',
              fillColor: COLOR_ICE,
              textColor: COLOR_NAVY,
              fontSize: Math.max(4.7, preset.fontSize - 0.2),
            },
          },
          {
            content: tdrText || '',
            styles: {
              fontStyle: 'bold',
              halign: 'left',
              fillColor: COLOR_WHITE,
              fontSize: Math.max(4.7, preset.fontSize - 0.2),
            },
          },
        ],
      ],
      columnStyles: {
        0: { cellWidth: 52 },
        1: { cellWidth: contentWidth - 52 },
      },
      styles: baseTableStyles,
      theme: 'grid',
    });
    currentY = (doc.lastAutoTable?.finalY ?? currentY) + preset.gapSm * 0.75;

    const activeRows = rows.filter((r) => r.activo !== false);
    const totals = computeTotals(activeRows);
    const bodyRows =
      activeRows.length > 0
        ? activeRows.map((row, idx) => [
            String(idx + 1),
            row.entidad,
            row.nombrePuesto,
            row.del,
            row.al,
            String(row.tiempo),
            row.totalAnos.toFixed(2),
            row.pagina,
          ])
        : [['', 'SIN REGISTROS', '', '', '', '0', '0.00', '']];

    bodyRows.push([
      {
        content: '',
        styles: { fillColor: COLOR_TOTAL, textColor: COLOR_NAVY },
      } as unknown as string,
      {
        content: 'TOTAL ACUMULADO',
        colSpan: 4,
        styles: {
          halign: 'center',
          fontStyle: 'bold',
          fillColor: COLOR_TOTAL,
          textColor: COLOR_NAVY,
        },
      } as unknown as string,
      {
        content: totals.totalDias.toFixed(1),
        styles: {
          halign: 'center',
          fontStyle: 'bold',
          fillColor: COLOR_TOTAL,
          textColor: COLOR_NAVY,
        },
      } as unknown as string,
      {
        content: totals.totalAnos.toFixed(2),
        styles: {
          halign: 'center',
          fontStyle: 'bold',
          fillColor: COLOR_TOTAL,
          textColor: COLOR_NAVY,
        },
      } as unknown as string,
      {
        content: '',
        styles: { fillColor: COLOR_TOTAL, textColor: COLOR_NAVY },
      } as unknown as string,
    ]);

    autoTable(doc, {
      startY: currentY,
      margin: { left: marginX, right: marginX },
      tableWidth: contentWidth,
      pageBreak: pageBreakMode,
      head: [
        [
          'N°',
          'ENTIDAD',
          'NOMBRE DEL PUESTO',
          'DEL',
          'AL',
          'TIEMPO',
          'TOTAL AÑOS',
          'PÁGINA',
        ],
      ],
      body: bodyRows,
      headStyles: {
        fillColor: COLOR_STEEL,
        textColor: COLOR_WHITE,
        fontStyle: 'bold',
        halign: 'center',
        fontSize: preset.headFontSize,
        lineColor: COLOR_STEEL,
      },
      alternateRowStyles: {
        fillColor: COLOR_ZEBRA,
      },
      columnStyles: {
        0: { cellWidth: 9, halign: 'center' },
        1: { cellWidth: 80, halign: 'left' },
        2: { cellWidth: 114, halign: 'left' },
        3: { cellWidth: 18, halign: 'center' },
        4: { cellWidth: 18, halign: 'center' },
        5: { cellWidth: 14, halign: 'center' },
        6: { cellWidth: 15, halign: 'center' },
        7: { cellWidth: 13, halign: 'center' },
      },
      styles: baseTableStyles,
      theme: 'grid',
    });

    currentY = (doc.lastAutoTable?.finalY ?? currentY) + preset.gapMd;
  };

  drawExperienceSection(
    'EXPERIENCIA GENERAL SEGÚN TÉRMINO DE REFERENCIA (TDR)',
    data.tdrExperienciaGeneral,
    data.experienciaGeneral
  );

  drawExperienceSection(
    'EXPERIENCIA ESPECÍFICA SEGÚN TÉRMINO DE REFERENCIA (TDR)',
    data.tdrExperienciaEspecifica,
    data.experienciaEspecifica
  );

  // 3. Bottom Two-Column Band: Formación Académica (left 162mm) + Propuesta (right 113mm)
  ensureSpace(24);
  const bottomStartY = currentY;
  const faWidth = 162;
  const colGap = 6;
  const propWidth = contentWidth - faWidth - colGap; // 113mm
  const propLeftX = marginX + faWidth + colGap;

  // Left: Formación Académica
  drawSectionHeading('FORMACIÓN ACADÉMICA', marginX, faWidth);
  const faTableStartY = currentY;

  const faBody =
    data.formacionAcademica.length > 0
      ? data.formacionAcademica.map((item) => [
          item.terminoReferencia,
          item.acreditacion,
          item.pagina,
        ])
      : [['', '', '']];

  autoTable(doc, {
    startY: faTableStartY,
    margin: { left: marginX, right: pageWidth - marginX - faWidth },
    tableWidth: faWidth,
    pageBreak: pageBreakMode,
    head: [['TÉRMINO DE REFERENCIA', 'ACREDITACIÓN', 'PÁGINA']],
    body: faBody,
    headStyles: {
      fillColor: COLOR_STEEL,
      textColor: COLOR_WHITE,
      fontStyle: 'bold',
      halign: 'center',
      fontSize: preset.headFontSize,
      lineColor: COLOR_STEEL,
    },
    columnStyles: {
      0: { cellWidth: 74, halign: 'left' },
      1: { cellWidth: 74, halign: 'left' },
      2: { cellWidth: 14, halign: 'center' },
    },
    styles: baseTableStyles,
    theme: 'grid',
  });
  const faEndY = doc.lastAutoTable?.finalY ?? faTableStartY;

  // Right: Propuesta (aligned at exact same top baseline)
  currentY = bottomStartY;
  drawSectionHeading('PROPUESTA ECONÓMICA Y PLAZO', propLeftX, propWidth);
  const propTableStartY = currentY;

  autoTable(doc, {
    startY: propTableStartY,
    margin: { left: propLeftX, right: marginX },
    tableWidth: propWidth,
    pageBreak: pageBreakMode,
    body: [
      [
        {
          content: 'MONTO DE PROPUESTA',
          styles: { fontStyle: 'bold', fillColor: COLOR_ICE, textColor: COLOR_NAVY },
        },
        {
          content: data.propuesta.montoPropuesta || '',
          styles: { halign: 'center', fontStyle: 'bold', fillColor: COLOR_WHITE },
        },
      ],
      [
        {
          content: 'PLAZO DE EJECUCIÓN',
          styles: { fontStyle: 'bold', fillColor: COLOR_ICE, textColor: COLOR_NAVY },
        },
        {
          content: data.propuesta.plazoEjecucion || '',
          styles: { halign: 'center', fillColor: COLOR_WHITE },
        },
      ],
      [
        {
          content: 'FORMA DE PAGO',
          styles: { fontStyle: 'bold', fillColor: COLOR_ICE, textColor: COLOR_NAVY },
        },
        {
          content: data.propuesta.formaPago || '',
          styles: { halign: 'center', fillColor: COLOR_WHITE },
        },
      ],
    ],
    columnStyles: {
      0: { cellWidth: 44 },
      1: { cellWidth: propWidth - 44 },
    },
    styles: baseTableStyles,
    theme: 'grid',
  });
  const propEndY = doc.lastAutoTable?.finalY ?? propTableStartY;

  currentY = Math.max(faEndY, propEndY) + preset.gapMd + 0.8;

  // 4. Footer Summary & Dedicated Blank Space for Signature
  const sigBlankSpace = Math.max(13, Math.min(18, preset.fontSize * 2.3));
  const sigBlockHeight = 6 + sigBlankSpace;
  ensureSpace(sigBlockHeight);

  doc.setDrawColor(...COLOR_BORDER);
  doc.setLineWidth(0.25);
  doc.line(marginX, currentY, pageWidth - marginX, currentY);
  currentY += 3.2;

  const genTotals = computeTotals(data.experienciaGeneral);
  const espTotals = computeTotals(data.experienciaEspecifica);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(Math.max(5.5, preset.fontSize));
  doc.setTextColor(...COLOR_NAVY);
  doc.text(
    `CUADRO DE EXPERIENCIA ELABORADO POR: ${data.elaboradoPor || 'LEONARDO TRUJILLO VILCA'}`,
    marginX,
    currentY
  );

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLOR_STEEL);
  doc.text(
    `RESUMEN: EXP. GENERAL ${genTotals.totalAnos.toFixed(2)} AÑOS (${genTotals.totalDias.toFixed(0)} DÍAS)  |  EXP. ESPECÍFICA ${espTotals.totalAnos.toFixed(2)} AÑOS (${espTotals.totalDias.toFixed(0)} DÍAS)`,
    pageWidth - marginX,
    currentY,
    { align: 'right' }
  );

  return { doc, finalY: currentY + sigBlankSpace };
}

export function exportCuadroToPdf(rawData: CuadroExperienciaData): void {
  const data = normalizeCuadroUppercase(rawData);

  let selectedDoc: AutoTableDoc | null = null;

  // Try progressively tighter density presets so the entire report stays on 1 A4 Landscape page
  for (const preset of DENSITY_PRESETS) {
    const attempt = renderCuadroDocument(data, preset, false);
    const pageHeight = attempt.doc.internal.pageSize.getHeight();
    if (attempt.doc.getNumberOfPages() === 1 && attempt.finalY <= pageHeight - 6) {
      selectedDoc = attempt.doc;
      break;
    }
  }

  // Fallback only if extraordinarily long (>35+ rows) where single-page readability is impossible
  if (!selectedDoc) {
    selectedDoc = renderCuadroDocument(data, DENSITY_PRESETS[2], true).doc;
  }

  const safeName = (data.nombreProveedor || 'CUADRO_EXPERIENCIA')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');

  selectedDoc.save(`EXPERIENCIA_${safeName}.pdf`);
}
