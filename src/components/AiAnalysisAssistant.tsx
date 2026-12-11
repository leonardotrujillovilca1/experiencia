import React, { useState } from 'react';
import {
  CheckCircle2,
  Send,
  Loader2,
  Plus,
  Trash2,
  ArrowDownWideNarrow,
  AlertTriangle,
  ArrowRight,
  FileSearch,
} from 'lucide-react';
import type {
  AssistantChatMessage,
  CandidateExperienceItem,
  CandidateFormacionItem,
  PreFillAnalysis,
} from '../types/experiencia';
import {
  calculateDaysBetween,
  calculateYearsFromDays,
  createId,
  sortExperiencesByDateDesc,
} from '../utils/calculations';

interface AiAnalysisAssistantProps {
  analysis: PreFillAnalysis | null;
  onChangeAnalysis: (next: PreFillAnalysis) => void;
  chatMessages: AssistantChatMessage[];
  onSendChatMessage: (message: string) => Promise<void>;
  isChatLoading: boolean;
  chatError: string | null;
  onApplyToCuadro: () => void;
  onGoToUpload: () => void;
}

const QUICK_PROMPTS = [
  'Verifica el título y descripción del servicio en el TDR',
  'Comprueba las fechas y folios impresos de cada constancia',
  'Revisa qué constancias cumplen la experiencia específica',
  'Verifica la página del título o grado académico en el CV',
];

export const AiAnalysisAssistant: React.FC<AiAnalysisAssistantProps> = ({
  analysis,
  onChangeAnalysis,
  chatMessages,
  onSendChatMessage,
  isChatLoading,
  chatError,
  onApplyToCuadro,
  onGoToUpload,
}) => {
  const [inputMsg, setInputMsg] = useState('');

  if (!analysis) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-2xl mx-auto">
        <FileSearch className="w-8 h-8 text-slate-400 mx-auto" />
        <h2 className="mt-3 text-lg font-bold text-slate-900">
          Aún no has analizado documentos en esta sesión
        </h2>
        <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
          Primero sube tus archivos (TDR, CV Documentado, Consulta RUC y Formatos) y
          haz clic en <strong>Analizar Documentos con IA</strong>. Aquí podrás verificar
          página por página los folios, fechas, títulos y criterios antes de llenar el
          cuadro final.
        </p>
        <button
          type="button"
          onClick={onGoToUpload}
          className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 transition-colors"
        >
          Ir a Carga de Documentos
          <ArrowRight className="w-4 h-4" />
        </button>
      </section>
    );
  }

  const updateExperienceItem = (
    id: string,
    patch: Partial<CandidateExperienceItem>
  ) => {
    const nextList = analysis.hallazgosExperiencia.map((item) => {
      if (item.id !== id) return item;
      const merged = { ...item, ...patch };
      if (patch.del !== undefined || patch.al !== undefined) {
        const dias = calculateDaysBetween(merged.del, merged.al, false);
        merged.tiempo = dias;
        merged.totalAnos = calculateYearsFromDays(dias);
      }
      return merged;
    });
    onChangeAnalysis({ ...analysis, hallazgosExperiencia: nextList });
  };

  const updateFormacionItem = (
    id: string,
    patch: Partial<CandidateFormacionItem>
  ) => {
    const nextList = analysis.hallazgosFormacion.map((item) =>
      item.id === id ? { ...item, ...patch } : item
    );
    onChangeAnalysis({ ...analysis, hallazgosFormacion: nextList });
  };

  const setGlobalFolioMode = (mode: 'pdf' | 'impreso') => {
    onChangeAnalysis({
      ...analysis,
      hallazgosExperiencia: analysis.hallazgosExperiencia.map((item) => ({
        ...item,
        usarFolio:
          mode === 'impreso' && item.folioImpreso.trim() ? 'impreso' : 'pdf',
      })),
      hallazgosFormacion: analysis.hallazgosFormacion.map((fa) => ({
        ...fa,
        usarFolio:
          mode === 'impreso' && fa.folioImpreso.trim() ? 'impreso' : 'pdf',
      })),
    });
  };

  const handleSubmitChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputMsg.trim() || isChatLoading) return;
    const msg = inputMsg.trim();
    setInputMsg('');
    await onSendChatMessage(msg);
  };

  const selectedGenItems = analysis.hallazgosExperiencia.filter(
    (x) => x.incluirGeneral
  );
  const selectedEspItems = analysis.hallazgosExperiencia.filter(
    (x) => x.incluirEspecifica
  );
  const selectedGenCount = selectedGenItems.length;
  const selectedEspCount = selectedEspItems.length;
  const selectedGenYears = selectedGenItems.reduce((s, x) => s + x.totalAnos, 0);
  const selectedEspYears = selectedEspItems.reduce((s, x) => s + x.totalAnos, 0);

  return (
    <section aria-labelledby="ai-review-heading" className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between border-b border-slate-200 pb-5">
        <div className="max-w-2xl">
          <h1
            id="ai-review-heading"
            className="text-2xl font-bold tracking-tight text-slate-900"
          >
            Revisión y Análisis Asistido por IA (Antes de Llenar)
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Verifica folios (página PDF vs folio impreso), fechas, título del servicio y
            títulos académicos. Pide correcciones al asistente si algo no coincide antes
            de pasarlo al cuadro final.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setGlobalFolioMode('pdf')}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            Usar Pág. PDF
          </button>
          <button
            type="button"
            onClick={() => setGlobalFolioMode('impreso')}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            Usar Folio Impreso
          </button>
          <button
            type="button"
            onClick={onApplyToCuadro}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0"
          >
            <CheckCircle2 className="w-4 h-4" />
            Confirmar y Llenar Cuadro Final
          </button>
        </div>
      </div>

      {/* Main Grid: Review Left (8 cols) + AI Chat Assistant Right (4 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Staging Review Panels */}
        <div className="xl:col-span-8 space-y-5">
          {/* Diagnostic Summary */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <h2 className="text-sm font-bold text-slate-900">
                Diagnóstico del Expediente Leído
              </h2>
              <span className="text-xs font-mono text-slate-500">
                {analysis.documentosLeidos
                  .map((d) => `${d.categoria}: ${d.nombreArchivo} (${d.paginasPdf} pág.)`)
                  .join(' · ')}
              </span>
            </div>
            <p className="text-sm text-slate-700 leading-relaxed">
              {analysis.diagnosticoGeneral ||
                'Revisa los campos detectados debajo antes de confirmar.'}
            </p>
            {analysis.observaciones.length > 0 && (
              <ul className="pt-2 border-t border-slate-100 space-y-1 text-xs text-amber-800">
                {analysis.observaciones.map((obs, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-600" />
                    <span>{obs}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Datos Generales & Título del Servicio */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-bold text-slate-900">
                1. Título del Cuadro, Servicio, Proveedor y RUC
              </h2>
              {analysis.datosGenerales.fuentes && (
                <span className="text-xs text-slate-500">
                  Fuente: {analysis.datosGenerales.fuentes}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="md:col-span-2">
                <label className="block font-medium text-slate-600 mb-1">
                  Descripción del Servicio (TDR)
                </label>
                <textarea
                  rows={2}
                  value={analysis.datosGenerales.descripcionServicio}
                  onChange={(e) =>
                    onChangeAnalysis({
                      ...analysis,
                      datosGenerales: {
                        ...analysis.datosGenerales,
                        descripcionServicio: e.target.value,
                      },
                    })
                  }
                  className="w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-600 mb-1">
                  Área Usuaria
                </label>
                <input
                  type="text"
                  value={analysis.datosGenerales.areaUsuaria}
                  onChange={(e) =>
                    onChangeAnalysis({
                      ...analysis,
                      datosGenerales: {
                        ...analysis.datosGenerales,
                        areaUsuaria: e.target.value,
                      },
                    })
                  }
                  className="w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-600 mb-1">
                  N° Expediente
                </label>
                <input
                  type="text"
                  value={analysis.datosGenerales.numeroExpediente}
                  onChange={(e) =>
                    onChangeAnalysis({
                      ...analysis,
                      datosGenerales: {
                        ...analysis.datosGenerales,
                        numeroExpediente: e.target.value,
                      },
                    })
                  }
                  className="w-full px-3 py-2 text-xs font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-600 mb-1">
                  Nombre del Proveedor
                </label>
                <input
                  type="text"
                  value={analysis.datosGenerales.nombreProveedor}
                  onChange={(e) =>
                    onChangeAnalysis({
                      ...analysis,
                      datosGenerales: {
                        ...analysis.datosGenerales,
                        nombreProveedor: e.target.value,
                      },
                    })
                  }
                  className="w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-600 mb-1">
                  RUC
                </label>
                <input
                  type="text"
                  value={analysis.datosGenerales.rucProveedor}
                  onChange={(e) =>
                    onChangeAnalysis({
                      ...analysis,
                      datosGenerales: {
                        ...analysis.datosGenerales,
                        rucProveedor: e.target.value,
                      },
                    })
                  }
                  className="w-full px-3 py-2 text-xs font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                />
              </div>

              <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">
                    Monto Propuesta (Formatos)
                  </label>
                  <input
                    type="text"
                    value={analysis.propuesta.montoPropuesta}
                    onChange={(e) =>
                      onChangeAnalysis({
                        ...analysis,
                        propuesta: {
                          ...analysis.propuesta,
                          montoPropuesta: e.target.value,
                        },
                      })
                    }
                    placeholder="Ej. S/ 3,800.00"
                    className="w-full px-3 py-2 text-xs font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">
                    Plazo de Ejecución (según Formatos)
                  </label>
                  <input
                    type="text"
                    value={analysis.propuesta.plazoEjecucion}
                    onChange={(e) =>
                      onChangeAnalysis({
                        ...analysis,
                        propuesta: {
                          ...analysis.propuesta,
                          plazoEjecucion: e.target.value,
                        },
                      })
                    }
                    placeholder="Ej. 30 DÍAS CALENDARIO"
                    className="w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">
                    Forma de Pago (según Formatos)
                  </label>
                  <input
                    type="text"
                    value={analysis.propuesta.formaPago}
                    onChange={(e) =>
                      onChangeAnalysis({
                        ...analysis,
                        propuesta: {
                          ...analysis.propuesta,
                          formaPago: e.target.value,
                        },
                      })
                    }
                    placeholder="Ej. EN UN SOLO PAGO / ARMADAS"
                    className="w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Formación Académica & Propuesta */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-bold text-slate-900">
                2. Formación Académica (Título / Grado) y Folios
              </h2>
              <button
                type="button"
                onClick={() =>
                  onChangeAnalysis({
                    ...analysis,
                    hallazgosFormacion: [
                      ...analysis.hallazgosFormacion,
                      {
                        id: createId(),
                        terminoReferencia:
                          analysis.requisitosTdr.tdrFormacionAcademica || '',
                        acreditacion: '',
                        paginaPdf: '',
                        folioImpreso: '',
                        usarFolio: 'pdf',
                        cumpleTdr: true,
                        detalleIa: 'Agregado manualmente',
                      },
                    ],
                  })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Agregar título
              </button>
            </div>

            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs">
              <label className="block font-semibold text-slate-700 mb-1">
                Término de Referencia — Formación Académica (copia exacta del TDR)
              </label>
              <textarea
                rows={2}
                value={analysis.requisitosTdr.tdrFormacionAcademica}
                onChange={(e) => {
                  const nextTdr = e.target.value;
                  onChangeAnalysis({
                    ...analysis,
                    requisitosTdr: {
                      ...analysis.requisitosTdr,
                      tdrFormacionAcademica: nextTdr,
                    },
                    hallazgosFormacion: analysis.hallazgosFormacion.map((item) => ({
                      ...item,
                      terminoReferencia: nextTdr,
                    })),
                  });
                }}
                placeholder="Ej. TÍTULO PROFESIONAL O BACHILLER EN CONTABILIDAD, ADMINISTRACIÓN O ECONOMÍA"
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded text-slate-800 leading-snug"
              />
            </div>

            {analysis.hallazgosFormacion.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No se detectó título o grado académico en el CV. Puedes pedirle al asistente
                IA que revise una página específica o agregar la documentación aquí.
              </p>
            ) : (
              <div className="space-y-3">
                {analysis.hallazgosFormacion.map((fa) => (
                  <div
                    key={fa.id}
                    className="p-3 border border-slate-200 rounded-lg bg-slate-50/50 space-y-2.5 text-xs"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                      <div className="md:col-span-5">
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Término de Referencia (igual al TDR)
                        </label>
                        <textarea
                          rows={2}
                          value={fa.terminoReferencia}
                          onChange={(e) =>
                            updateFormacionItem(fa.id, {
                              terminoReferencia: e.target.value,
                            })
                          }
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded leading-snug"
                        />
                      </div>
                      <div className="md:col-span-4">
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Acreditación (CV documentado; SUNEDU/MINEDU complementa)
                        </label>
                        <textarea
                          rows={2}
                          value={fa.acreditacion}
                          onChange={(e) =>
                            updateFormacionItem(fa.id, {
                              acreditacion: e.target.value,
                            })
                          }
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded font-medium leading-snug"
                        />
                      </div>
                      <div className="md:col-span-3 flex items-end gap-1.5">
                        <div className="flex-1">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Pág. PDF (CV)
                          </label>
                          <input
                            type="text"
                            value={fa.paginaPdf}
                            onChange={(e) =>
                              updateFormacionItem(fa.id, { paginaPdf: e.target.value })
                            }
                            className="w-full px-2 py-1.5 text-center font-mono bg-white border border-slate-200 rounded"
                          />
                        </div>
                        <div className="flex-1">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Folio imp.
                          </label>
                          <input
                            type="text"
                            value={fa.folioImpreso}
                            onChange={(e) =>
                              updateFormacionItem(fa.id, {
                                folioImpreso: e.target.value,
                              })
                            }
                            className="w-full px-2 py-1.5 text-center font-mono bg-white border border-slate-200 rounded"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onChangeAnalysis({
                              ...analysis,
                              hallazgosFormacion: analysis.hallazgosFormacion.filter(
                                (x) => x.id !== fa.id
                              ),
                            })
                          }
                          aria-label="Eliminar título"
                          className="p-1.5 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                      <span>{fa.detalleIa}</span>
                      <div className="flex items-center gap-2">
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="radio"
                            checked={fa.usarFolio === 'pdf'}
                            onChange={() =>
                              updateFormacionItem(fa.id, { usarFolio: 'pdf' })
                            }
                          />
                          Usar Pág. PDF ({fa.paginaPdf || '—'})
                        </label>
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="radio"
                            checked={fa.usarFolio === 'impreso'}
                            onChange={() =>
                              updateFormacionItem(fa.id, { usarFolio: 'impreso' })
                            }
                          />
                          Usar Folio Impreso ({fa.folioImpreso || '—'})
                        </label>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Hallazgos de Experiencia (página por página) */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  3. Clasificación IA: Experiencia General vs Específica ({analysis.hallazgosExperiencia.length})
                </h2>
                <p className="text-xs text-slate-500 font-mono tabular-nums">
                  General: {selectedGenCount} reg. ({selectedGenYears.toFixed(2)} años) · Específica: {selectedEspCount} reg. ({selectedEspYears.toFixed(2)} años)
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {analysis.hallazgosExperiencia.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      onChangeAnalysis({
                        ...analysis,
                        hallazgosExperiencia: sortExperiencesByDateDesc(
                          analysis.hallazgosExperiencia
                        ),
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors"
                  >
                    <ArrowDownWideNarrow className="w-3.5 h-3.5" />
                    Ordenar reciente → antiguo
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    onChangeAnalysis({
                      ...analysis,
                      hallazgosExperiencia: [
                        ...analysis.hallazgosExperiencia,
                        {
                          id: createId(),
                          entidad: '',
                          nombrePuesto: '',
                          del: '',
                          al: '',
                          tiempo: 0,
                          totalAnos: 0,
                          paginaPdf: '',
                          folioImpreso: '',
                          usarFolio: 'pdf',
                          incluirGeneral: true,
                          incluirEspecifica: false,
                          justificacionIa: 'Agregado manualmente en revisión previa',
                          alerta: '',
                        },
                      ],
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Agregar constancia
                </button>
              </div>
            </div>

            {/* TDR Criteria used by AI for decision */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Criterio TDR — Experiencia General
                </label>
                <textarea
                  rows={2}
                  value={analysis.requisitosTdr.tdrExperienciaGeneral}
                  onChange={(e) =>
                    onChangeAnalysis({
                      ...analysis,
                      requisitosTdr: {
                        ...analysis.requisitosTdr,
                        tdrExperienciaGeneral: e.target.value,
                      },
                    })
                  }
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded text-slate-800 leading-snug"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Criterio TDR — Experiencia Específica
                </label>
                <textarea
                  rows={2}
                  value={analysis.requisitosTdr.tdrExperienciaEspecifica}
                  onChange={(e) =>
                    onChangeAnalysis({
                      ...analysis,
                      requisitosTdr: {
                        ...analysis.requisitosTdr,
                        tdrExperienciaEspecifica: e.target.value,
                      },
                    })
                  }
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded text-slate-800 leading-snug"
                />
              </div>
            </div>

            {analysis.hallazgosExperiencia.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No se detectaron constancias de trabajo. Pregunta al asistente IA para
                inspeccionar páginas concretas del CV.
              </p>
            ) : (
              <div className="space-y-3">
                {analysis.hallazgosExperiencia.map((item, idx) => (
                  <div
                    key={item.id}
                    className="p-3.5 border border-slate-200 rounded-lg space-y-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-4">
                        <span className="font-mono font-bold text-slate-500">
                          #{idx + 1}
                        </span>
                        <span className="text-[11px] font-semibold text-blue-900">
                          {item.incluirEspecifica && item.incluirGeneral
                            ? 'Decisión IA: General y Específica'
                            : item.incluirEspecifica
                              ? 'Decisión IA: Específica'
                              : item.incluirGeneral
                                ? 'Decisión IA: Solo General'
                                : 'Decisión IA: No califica según TDR'}
                        </span>
                        <label className="inline-flex items-center gap-1.5 font-medium text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={item.incluirGeneral}
                            onChange={(e) =>
                              updateExperienceItem(item.id, {
                                incluirGeneral: e.target.checked,
                              })
                            }
                            className="rounded border-slate-300 text-blue-800"
                          />
                          Incluir en Exp. General
                        </label>
                        <label className="inline-flex items-center gap-1.5 font-medium text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={item.incluirEspecifica}
                            onChange={(e) =>
                              updateExperienceItem(item.id, {
                                incluirEspecifica: e.target.checked,
                              })
                            }
                            className="rounded border-slate-300 text-blue-800"
                          />
                          Incluir en Exp. Específica
                        </label>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="font-mono tabular-nums font-semibold text-slate-800">
                          {item.tiempo} días · {item.totalAnos.toFixed(2)} años
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onChangeAnalysis({
                              ...analysis,
                              hallazgosExperiencia: analysis.hallazgosExperiencia.filter(
                                (x) => x.id !== item.id
                              ),
                            })
                          }
                          aria-label="Eliminar registro"
                          className="p-1 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
                      <div className="md:col-span-4">
                        <label className="block text-[11px] text-slate-500 mb-0.5">
                          Entidad
                        </label>
                        <input
                          type="text"
                          value={item.entidad}
                          onChange={(e) =>
                            updateExperienceItem(item.id, { entidad: e.target.value })
                          }
                          className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded focus:bg-white"
                        />
                      </div>
                      <div className="md:col-span-4">
                        <label className="block text-[11px] text-slate-500 mb-0.5">
                          Nombre del Puesto (completo con proyecto/detalles)
                        </label>
                        <textarea
                          rows={2}
                          value={item.nombrePuesto}
                          onChange={(e) =>
                            updateExperienceItem(item.id, {
                              nombrePuesto: e.target.value,
                            })
                          }
                          className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded focus:bg-white resize-y leading-snug"
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="block text-[11px] text-slate-500 mb-0.5">
                          Del
                        </label>
                        <input
                          type="text"
                          value={item.del}
                          onChange={(e) =>
                            updateExperienceItem(item.id, { del: e.target.value })
                          }
                          className="w-full px-2 py-1.5 text-center font-mono bg-slate-50 border border-slate-200 rounded focus:bg-white"
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="block text-[11px] text-slate-500 mb-0.5">
                          Al
                        </label>
                        <input
                          type="text"
                          value={item.al}
                          onChange={(e) =>
                            updateExperienceItem(item.id, { al: e.target.value })
                          }
                          className="w-full px-2 py-1.5 text-center font-mono bg-slate-50 border border-slate-200 rounded focus:bg-white"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 text-[11px]">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="text-slate-600">
                          Pág. PDF:{' '}
                          <input
                            type="text"
                            value={item.paginaPdf}
                            onChange={(e) =>
                              updateExperienceItem(item.id, {
                                paginaPdf: e.target.value,
                              })
                            }
                            className="w-12 px-1 py-0.5 text-center font-mono border border-slate-200 rounded"
                          />
                        </span>
                        <span className="text-slate-600">
                          Folio impreso:{' '}
                          <input
                            type="text"
                            value={item.folioImpreso}
                            onChange={(e) =>
                              updateExperienceItem(item.id, {
                                folioImpreso: e.target.value,
                              })
                            }
                            className="w-12 px-1 py-0.5 text-center font-mono border border-slate-200 rounded"
                          />
                        </span>
                        <label className="inline-flex items-center gap-1 cursor-pointer text-slate-700">
                          <input
                            type="radio"
                            checked={item.usarFolio === 'pdf'}
                            onChange={() =>
                              updateExperienceItem(item.id, { usarFolio: 'pdf' })
                            }
                          />
                          Usar Pág. PDF
                        </label>
                        <label className="inline-flex items-center gap-1 cursor-pointer text-slate-700">
                          <input
                            type="radio"
                            checked={item.usarFolio === 'impreso'}
                            onChange={() =>
                              updateExperienceItem(item.id, { usarFolio: 'impreso' })
                            }
                          />
                          Usar Folio impreso
                        </label>
                      </div>
                    </div>

                    {item.justificacionIa && (
                      <p className="text-[11px] text-slate-600 leading-snug">
                        <strong>Lectura IA:</strong> {item.justificacionIa}
                      </p>
                    )}
                    {item.alerta && (
                      <p className="text-[11px] text-amber-800 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                        <span>{item.alerta}</span>
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Interactive AI Assistant Chat */}
        <aside className="xl:col-span-4 xl:sticky xl:top-20 bg-white border border-slate-200 rounded-xl flex flex-col h-[640px]">
          <div className="p-4 border-b border-slate-200">
            <h2 className="text-sm font-bold text-slate-900">
              Asistente IA de Verificación
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Pídele que revise páginas concretas de tus PDFs (ej. &ldquo;revisa la
              página 23&rdquo;) o corrija fechas, folios y títulos antes de llenar el
              cuadro.
            </p>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
            {chatMessages.length === 0 ? (
              <div className="space-y-2.5">
                <p className="text-slate-600 leading-relaxed">
                  Pregúntame cualquier duda o indícame qué página o dato debemos
                  corregir:
                </p>
                <div className="space-y-1.5">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={isChatLoading}
                      onClick={() => onSendChatMessage(q)}
                      className="w-full text-left px-3 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`p-3 rounded-lg leading-relaxed whitespace-pre-wrap ${
                    msg.role === 'user'
                      ? 'bg-blue-800 text-white ml-6'
                      : 'bg-slate-100 text-slate-900 mr-4'
                  }`}
                >
                  {msg.content}
                  {msg.updatedFields && (
                    <div className="mt-1.5 pt-1.5 border-t border-slate-200/70 text-[11px] font-semibold text-emerald-700">
                      Tabla de revisión actualizada automáticamente.
                    </div>
                  )}
                </div>
              ))
            )}

            {isChatLoading && (
              <div className="flex items-center gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg text-slate-600">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Inspeccionando páginas y verificando datos...
              </div>
            )}

            {chatError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-800">
                {chatError}
              </div>
            )}
          </div>

          <form
            onSubmit={handleSubmitChat}
            className="p-3 border-t border-slate-200 flex items-center gap-2"
          >
            <input
              type="text"
              value={inputMsg}
              onChange={(e) => setInputMsg(e.target.value)}
              placeholder="Ej. Revisa la página 23 y corrige el título..."
              disabled={isChatLoading}
              className="flex-1 px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
            />
            <button
              type="submit"
              disabled={isChatLoading || !inputMsg.trim()}
              aria-label="Enviar mensaje al asistente"
              className="p-2 text-white bg-blue-800 rounded-lg hover:bg-blue-900 transition-colors disabled:opacity-40 shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </aside>
      </div>
    </section>
  );
};
