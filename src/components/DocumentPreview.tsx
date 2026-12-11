import React from 'react';
import { FileSpreadsheet, FileDown } from 'lucide-react';
import type { CuadroExperienciaData, ExperienciaRow } from '../types/experiencia';
import { computeTotals, normalizeCuadroUppercase } from '../utils/calculations';

interface DocumentPreviewProps {
  data: CuadroExperienciaData;
  onDownloadExcel: () => void;
  onDownloadPdf: () => void;
  isExportingExcel: boolean;
}

const ExperiencePreviewBlock: React.FC<{
  heading: string;
  tdrDetail: string;
  rows: ExperienciaRow[];
}> = ({ heading, tdrDetail, rows: rawRows }) => {
  const rows = rawRows.filter((r) => r.activo !== false);
  const totals = computeTotals(rows);

  return (
    <div className="mt-3">
      <div className="text-[10.5px] font-bold uppercase tracking-tight text-[#14345C] border-b border-[#1F4E79] pb-0.5 mb-1">
        {heading}
      </div>

      <table className="w-full border-collapse text-[9.5px] text-slate-900">
        <tbody>
          <tr>
            <td className="w-[19%] border border-[#8CA0B9] bg-[#E8F0F9] text-[#14345C] px-2 py-1 text-center font-bold align-middle">
              SEÑALAR LO QUE DETALLA EL TDR:
            </td>
            <td className="w-[81%] border border-[#8CA0B9] bg-white px-2 py-1 text-left font-bold align-middle leading-snug">
              {tdrDetail || '—'}
            </td>
          </tr>
        </tbody>
      </table>

      <table className="w-full border-collapse text-[9.5px] text-slate-900 mt-1">
        <thead>
          <tr className="bg-[#1F4E79] text-white font-bold text-center">
            <th className="border border-[#1F4E79] px-1 py-1 w-[3.2%]">N°</th>
            <th className="border border-[#1F4E79] px-1.5 py-1 w-[28.5%]">ENTIDAD</th>
            <th className="border border-[#1F4E79] px-1.5 py-1 w-[40.5%]">
              NOMBRE DEL PUESTO
            </th>
            <th className="border border-[#1F4E79] px-1 py-1 w-[6.4%]">DEL</th>
            <th className="border border-[#1F4E79] px-1 py-1 w-[6.4%]">AL</th>
            <th className="border border-[#1F4E79] px-1 py-1 w-[5%]">TIEMPO</th>
            <th className="border border-[#1F4E79] px-1 py-1 w-[5.3%]">TOTAL AÑOS</th>
            <th className="border border-[#1F4E79] px-1 py-1 w-[4.7%]">PÁGINA</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={8}
                className="border border-[#8CA0B9] px-2 py-2 text-center text-slate-400"
              >
                SIN REGISTROS CARGADOS
              </td>
            </tr>
          ) : (
            rows.map((row, idx) => (
              <tr key={row.id} className={idx % 2 === 1 ? 'bg-[#F7FAFD]' : 'bg-white'}>
                <td className="border border-[#8CA0B9] px-1 py-0.5 text-center tabular-nums">
                  {idx + 1}
                </td>
                <td className="border border-[#8CA0B9] px-1.5 py-0.5 text-left leading-tight">
                  {row.entidad}
                </td>
                <td className="border border-[#8CA0B9] px-1.5 py-0.5 text-left leading-tight">
                  {row.nombrePuesto}
                </td>
                <td className="border border-[#8CA0B9] px-1 py-0.5 text-center tabular-nums">
                  {row.del}
                </td>
                <td className="border border-[#8CA0B9] px-1 py-0.5 text-center tabular-nums">
                  {row.al}
                </td>
                <td className="border border-[#8CA0B9] px-1 py-0.5 text-center tabular-nums">
                  {row.tiempo}
                </td>
                <td className="border border-[#8CA0B9] px-1 py-0.5 text-center tabular-nums">
                  {row.totalAnos.toFixed(2)}
                </td>
                <td className="border border-[#8CA0B9] px-1 py-0.5 text-center tabular-nums">
                  {row.pagina}
                </td>
              </tr>
            ))
          )}
          <tr className="font-bold bg-[#D8E5F3] text-[#14345C]">
            <td className="border border-[#8CA0B9] px-1 py-1"></td>
            <td colSpan={4} className="border border-[#8CA0B9] px-2 py-1 text-center">
              TOTAL ACUMULADO
            </td>
            <td className="border border-[#8CA0B9] px-1 py-1 text-center tabular-nums">
              {totals.totalDias.toFixed(1)}
            </td>
            <td className="border border-[#8CA0B9] px-1 py-1 text-center tabular-nums">
              {totals.totalAnos.toFixed(2)}
            </td>
            <td className="border border-[#8CA0B9] px-1 py-1"></td>
          </tr>
        </tbody>
      </table>
    </div>
  );
};

export const DocumentPreview: React.FC<DocumentPreviewProps> = ({
  data: rawData,
  onDownloadExcel,
  onDownloadPdf,
  isExportingExcel,
}) => {
  const data = normalizeCuadroUppercase(rawData);
  const genTotals = computeTotals(data.experienciaGeneral);
  const espTotals = computeTotals(data.experienciaEspecifica);

  return (
    <section aria-labelledby="preview-heading" className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between bg-white border border-slate-200 rounded-xl p-4">
        <div>
          <h2 id="preview-heading" className="text-base font-bold text-slate-900">
            Vista Previa del Modelo Final (A4 Horizontal · 1 Hoja)
          </h2>
          <p className="text-xs text-slate-600">
            Formato A4 apaisado a ancho completo con presentación ejecutiva a color y ajuste
            automático a una sola hoja en PDF y Excel.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onDownloadExcel}
            disabled={isExportingExcel}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-emerald-900 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
            {isExportingExcel ? 'Generando Excel...' : 'Descargar Excel (.xlsx)'}
          </button>
          <button
            type="button"
            onClick={onDownloadPdf}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 transition-colors whitespace-nowrap shrink-0"
          >
            <FileDown className="w-4 h-4" />
            Descargar PDF Final (.pdf)
          </button>
        </div>
      </div>

      {/* A4 Landscape Paper Sheet Container (297:210 aspect ratio at 1120px width) */}
      <div className="overflow-x-auto pb-4">
        <div
          className="mx-auto bg-white border border-slate-300 shadow-sm text-slate-900"
          style={{
            width: '1120px',
            minHeight: '790px',
            padding: '28px 30px',
            fontFamily: 'Arial, Helvetica, sans-serif',
          }}
        >
          {/* Main Title Banner */}
          <div className="bg-[#14345C] text-white border border-[#14345C] text-center font-bold text-[12px] py-1.5 px-3 tracking-wide">
            {data.tituloPrincipal ||
              'CUADRO DETALLADO DEL TIEMPO LABORADO SEGÚN TDR SOLICITADO'}
          </div>

          {/* Metadata Grid (full width, 3 compact rows) */}
          <table className="w-full border-collapse text-[9.5px] mt-1.5">
            <tbody>
              <tr>
                <td className="w-[18.5%] border border-[#8CA0B9] bg-[#E8F0F9] text-[#14345C] px-2 py-1 font-bold">
                  ÁREA USUARIA:
                </td>
                <td className="w-[46%] border border-[#8CA0B9] bg-white px-2 py-1 font-bold leading-snug">
                  {data.areaUsuaria || ''}
                </td>
                <td className="w-[12%] border border-[#8CA0B9] bg-[#E8F0F9] text-[#14345C] px-2 py-1 font-bold">
                  N° EXPEDIENTE:
                </td>
                <td className="w-[23.5%] border border-[#8CA0B9] bg-white px-2 py-1 font-bold text-center tabular-nums">
                  {data.numeroExpediente || ''}
                </td>
              </tr>
              <tr>
                <td className="border border-[#8CA0B9] bg-[#E8F0F9] text-[#14345C] px-2 py-1 font-bold">
                  DESCRIPCIÓN DEL SERVICIO:
                </td>
                <td
                  colSpan={3}
                  className="border border-[#8CA0B9] bg-white px-2 py-1 font-bold leading-snug"
                >
                  {data.descripcionServicio || ''}
                </td>
              </tr>
              <tr>
                <td className="border border-[#8CA0B9] bg-[#E8F0F9] text-[#14345C] px-2 py-1 font-bold">
                  NOMBRE DEL PROVEEDOR:
                </td>
                <td className="border border-[#8CA0B9] bg-white px-2 py-1 font-bold leading-snug">
                  {data.nombreProveedor || ''}
                </td>
                <td className="border border-[#8CA0B9] bg-[#E8F0F9] text-[#14345C] px-2 py-1 font-bold">
                  RUC:
                </td>
                <td className="border border-[#8CA0B9] bg-white px-2 py-1 font-bold text-center tabular-nums">
                  {data.rucProveedor || ''}
                </td>
              </tr>
            </tbody>
          </table>

          {/* General Experience */}
          <ExperiencePreviewBlock
            heading="EXPERIENCIA GENERAL SEGÚN TÉRMINO DE REFERENCIA (TDR)"
            tdrDetail={data.tdrExperienciaGeneral}
            rows={data.experienciaGeneral}
          />

          {/* Specific Experience */}
          <ExperiencePreviewBlock
            heading="EXPERIENCIA ESPECÍFICA SEGÚN TÉRMINO DE REFERENCIA (TDR)"
            tdrDetail={data.tdrExperienciaEspecifica}
            rows={data.experienciaEspecifica}
          />

          {/* Bottom 2-Column Band: Formación Académica + Propuesta */}
          <div className="mt-4 grid grid-cols-12 gap-5 items-start">
            <div className="col-span-7">
              <div className="text-[10.5px] font-bold uppercase text-[#14345C] border-b border-[#1F4E79] pb-0.5 mb-1.5">
                FORMACIÓN ACADÉMICA
              </div>
              <table className="w-full border-collapse text-[9.5px] text-slate-900">
                <thead>
                  <tr className="bg-[#1F4E79] text-white font-bold text-center">
                    <th className="border border-[#1F4E79] px-2 py-1 w-[46%]">
                      TÉRMINO DE REFERENCIA
                    </th>
                    <th className="border border-[#1F4E79] px-2 py-1 w-[44%]">
                      ACREDITACIÓN
                    </th>
                    <th className="border border-[#1F4E79] px-1.5 py-1 w-[10%]">
                      PÁGINA
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.formacionAcademica.map((fa) => (
                    <tr key={fa.id} className="bg-white">
                      <td className="border border-[#8CA0B9] px-2 py-1.5 text-left leading-snug whitespace-pre-line">
                        {fa.terminoReferencia}
                      </td>
                      <td className="border border-[#8CA0B9] px-2 py-1.5 text-left leading-snug whitespace-pre-line">
                        {fa.acreditacion}
                      </td>
                      <td className="border border-[#8CA0B9] px-1.5 py-1.5 text-center tabular-nums">
                        {fa.pagina}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="col-span-5">
              <div className="text-[10.5px] font-bold uppercase text-[#14345C] border-b border-[#1F4E79] pb-0.5 mb-1.5">
                PROPUESTA ECONÓMICA Y PLAZO
              </div>
              <table className="w-full border-collapse text-[9.5px] text-slate-900">
                <tbody>
                  <tr>
                    <td className="w-[42%] border border-[#8CA0B9] bg-[#E8F0F9] text-[#14345C] px-2 py-1.5 font-bold">
                      MONTO DE PROPUESTA
                    </td>
                    <td className="w-[58%] border border-[#8CA0B9] px-2 py-1.5 text-center font-bold tabular-nums">
                      {data.propuesta.montoPropuesta}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#8CA0B9] bg-[#E8F0F9] text-[#14345C] px-2 py-1.5 font-bold">
                      PLAZO DE EJECUCIÓN
                    </td>
                    <td className="border border-[#8CA0B9] px-2 py-1.5 text-center">
                      {data.propuesta.plazoEjecucion}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#8CA0B9] bg-[#E8F0F9] text-[#14345C] px-2 py-1.5 font-bold">
                      FORMA DE PAGO
                    </td>
                    <td className="border border-[#8CA0B9] px-2 py-1.5 text-center">
                      {data.propuesta.formaPago}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Footer Summary & Signature Space */}
          <div className="mt-4 pt-2 border-t border-[#8CA0B9] flex items-center justify-between text-[9.5px] font-bold">
            <span className="text-[#14345C]">
              CUADRO DE EXPERIENCIA ELABORADO POR: {data.elaboradoPor || 'LEONARDO TRUJILLO VILCA'}
            </span>
            <span className="text-[#1F4E79] tabular-nums">
              RESUMEN: EXP. GENERAL {genTotals.totalAnos.toFixed(2)} AÑOS (
              {genTotals.totalDias.toFixed(0)} DÍAS) | EXP. ESPECÍFICA{' '}
              {espTotals.totalAnos.toFixed(2)} AÑOS ({espTotals.totalDias.toFixed(0)} DÍAS)
            </span>
          </div>

          {/* Blank Space for Signature */}
          <div className="h-20 w-full" aria-hidden="true" />
        </div>
      </div>
    </section>
  );
};
