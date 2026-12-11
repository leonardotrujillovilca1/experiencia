import React, { useRef } from 'react';
import {
  Upload,
  X,
  FileText,
  Loader2,
  ArrowRight,
  RotateCcw,
} from 'lucide-react';
import type { DocumentCategory, UploadedDocFile } from '../types/experiencia';

type UploadCategory = Exclude<DocumentCategory, 'todos'>;

interface SlotConfig {
  category: UploadCategory;
  title: string;
  subtitle: string;
  extracts: string;
  accept: string;
  optional?: boolean;
}

const SLOTS: SlotConfig[] = [
  {
    category: 'tdr',
    title: '01. Términos de Referencia (TDR)',
    subtitle: 'PDF, imagen o texto del requerimiento',
    extracts:
      'Área usuaria, descripción del servicio, requisitos de experiencia general/específica y formación.',
    accept: '.pdf,.png,.jpg,.jpeg,.webp,.txt',
  },
  {
    category: 'cv',
    title: '02. CV Documentado y Constancias',
    subtitle: 'PDF o imágenes de certificados, órdenes y títulos',
    extracts:
      'Lectura página por página de documentos con membrete y firmas (excluye CV descriptivo, constancias de participación, diplomados, CUL, RHE y O/S sin conformidad).',
    accept: '.pdf,.png,.jpg,.jpeg,.webp,.txt',
  },
  {
    category: 'ruc',
    title: '03. Consulta RUC (SUNAT)',
    subtitle: 'Ficha RUC o captura de Consulta RUC',
    extracts: 'Nombre completo o razón social del proveedor y número de RUC.',
    accept: '.pdf,.png,.jpg,.jpeg,.webp,.txt',
  },
  {
    category: 'formatos',
    title: '04. Formatos y Propuesta Económica',
    subtitle: 'Cotización, anexos o formatos en PDF, imagen o Excel',
    extracts: 'N° de expediente, monto de propuesta, plazo de ejecución y forma de pago.',
    accept: '.pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.xlsx',
  },
  {
    category: 'sunedu',
    title: '05. SUNEDU / MINEDU (Opcional)',
    subtitle: 'Reporte oficial de grados y títulos (solo complementario)',
    extracts:
      'Opcional para complementar información (Egresado, Bachiller y Titulado con sus fechas). El folio/página lo manda únicamente el CV documentado; no se toma nada del CUL ni del CV descriptivo.',
    accept: '.pdf,.png,.jpg,.jpeg,.webp,.txt',
    optional: true,
  },
];

interface DocumentUploadPanelProps {
  filesByCategory: Record<DocumentCategory, UploadedDocFile[]>;
  onAddFiles: (category: DocumentCategory, files: FileList | File[]) => void;
  onRemoveFile: (category: DocumentCategory, fileId: string) => void;
  onClearFiles: () => void;
  onAnalyze: () => void;
  isAnalyzing: boolean;
  progressMessage?: string | null;
  errorMessage: string | null;
  hasAnalysis: boolean;
  onGoToAnalysis: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const DocumentUploadPanel: React.FC<DocumentUploadPanelProps> = ({
  filesByCategory,
  onAddFiles,
  onRemoveFile,
  onClearFiles,
  onAnalyze,
  isAnalyzing,
  progressMessage,
  errorMessage,
  hasAnalysis,
  onGoToAnalysis,
}) => {
  const inputRefs = useRef<Record<UploadCategory, HTMLInputElement | null>>({
    tdr: null,
    cv: null,
    ruc: null,
    formatos: null,
    sunedu: null,
  });

  const totalFiles =
    filesByCategory.tdr.length +
    filesByCategory.cv.length +
    filesByCategory.ruc.length +
    filesByCategory.formatos.length +
    filesByCategory.sunedu.length;

  const handleDrop = (e: React.DragEvent, category: UploadCategory) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onAddFiles(category, e.dataTransfer.files);
    }
  };

  return (
    <section aria-labelledby="upload-section-heading" className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 pb-5">
        <div className="max-w-2xl">
          <h1
            id="upload-section-heading"
            className="text-2xl font-bold tracking-tight text-slate-900"
          >
            Carga de Expediente para Análisis Asistido por IA
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
            Carga cada documento en su sección correspondiente (TDR, CV Documentado,
            Consulta RUC, Formatos y opcionalmente SUNEDU / MINEDU). La IA leerá las hojas
            sustentatorias y habilitará el análisis, editor y vista previa con datos reales.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {totalFiles > 0 && (
            <button
              type="button"
              onClick={onClearFiles}
              disabled={isAnalyzing}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-4 h-4" />
              Limpiar archivos
            </button>
          )}
          <button
            type="button"
            onClick={onAnalyze}
            disabled={isAnalyzing || totalFiles === 0}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Analizando páginas con IA...
              </>
            ) : (
              <>Analizar con IA ({totalFiles})</>
            )}
          </button>
        </div>
      </div>

      {isAnalyzing && progressMessage && (
        <div
          role="status"
          className="flex items-center gap-3 p-4 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-900"
        >
          <Loader2 className="w-4 h-4 animate-spin shrink-0 text-blue-700" />
          <span className="font-medium">{progressMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800"
        >
          <p className="font-semibold">No se pudo completar el análisis</p>
          <p className="mt-1">{errorMessage}</p>
        </div>
      )}

      {hasAnalysis && !errorMessage && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between p-4 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-950">
          <div>
            <p className="font-semibold">Análisis previo disponible</p>
            <p className="mt-0.5 text-blue-800">
              Puedes revisar los folios, fechas, montos y títulos detectados con el
              Asistente IA antes de confirmarlos en el cuadro final.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToAnalysis}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-blue-900 bg-white border border-blue-300 rounded-lg hover:bg-blue-100/60 transition-colors whitespace-nowrap shrink-0"
          >
            Ir a Revisión con IA
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {SLOTS.map((slot) => {
          const files = filesByCategory[slot.category];
          return (
            <div
              key={slot.category}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => handleDrop(e, slot.category)}
              className={`flex flex-col justify-between bg-white border rounded-xl p-5 transition-colors hover:border-slate-300 ${
                slot.optional
                  ? 'md:col-span-2 border-dashed border-blue-300 bg-blue-50/20'
                  : 'border-slate-200'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      {slot.title}
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">{slot.subtitle}</p>
                  </div>
                  <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                    {files.length} {files.length === 1 ? 'archivo' : 'archivos'}
                  </span>
                </div>

                <p className="mt-3 text-xs text-slate-600 leading-relaxed">
                  {slot.extracts}
                </p>

                {files.length > 0 && (
                  <ul className="mt-4 divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
                    {files.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                          <span className="font-medium text-slate-800 truncate">
                            {item.name}
                          </span>
                          <span className="text-slate-400 font-mono shrink-0">
                            {formatBytes(item.size)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemoveFile(slot.category, item.id)}
                          aria-label={`Quitar ${item.name}`}
                          className="p-1 text-slate-400 hover:text-red-600 rounded transition-colors shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100">
                <input
                  ref={(el) => {
                    inputRefs.current[slot.category] = el;
                  }}
                  type="file"
                  multiple
                  accept={slot.accept}
                  className="sr-only"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      onAddFiles(slot.category, e.target.files);
                      e.target.value = '';
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => inputRefs.current[slot.category]?.click()}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-slate-50 border border-dashed border-slate-300 rounded-lg hover:bg-slate-100 hover:border-slate-400 transition-colors"
                >
                  <Upload className="w-4 h-4 text-slate-500" />
                  {slot.optional
                    ? 'Cargar constancia SUNEDU / MINEDU (Opcional)'
                    : 'Seleccionar o arrastrar archivos'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
