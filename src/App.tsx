import { useEffect, useState } from 'react';
import {
  FileSpreadsheet,
  FileDown,
  Plus,
  Trash2,
  RotateCcw,
} from 'lucide-react';
import type {
  AssistantChatMessage,
  CuadroExperienciaData,
  DocumentCategory,
  ExperienciaRow,
  PreFillAnalysis,
  UploadedDocFile,
} from './types/experiencia';
import {
  computeTotals,
  createEmptyData,
  createId,
  createSampleModelData,
  normalizeCuadroUppercase,
  recalculateRow,
  sortExperiencesByDateDesc,
  toUpperEs,
} from './utils/calculations';
import { exportCuadroToExcel } from './utils/exportExcel';
import { exportCuadroToPdf } from './utils/exportPdf';
import { DocumentUploadPanel } from './components/DocumentUploadPanel';
import { AiAnalysisAssistant } from './components/AiAnalysisAssistant';
import { ExperienceTableEditor } from './components/ExperienceTableEditor';
import { DocumentPreview } from './components/DocumentPreview';

type ActiveTab = 'documentos' | 'analisis' | 'editor' | 'preview';

const STORAGE_KEY = 'cuadro_tdr_draft_v1';
const ANALYSIS_STORAGE_KEY = 'cuadro_tdr_analysis_v1';
const TAB_STORAGE_KEY = 'cuadro_tdr_tab_v1';

function loadInitialData(): CuadroExperienciaData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CuadroExperienciaData;
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.experienciaGeneral)) {
        return normalizeCuadroUppercase(parsed);
      }
    }
  } catch {
    // Ignore storage parse error
  }
  return createEmptyData();
}

function loadInitialAnalysis(): PreFillAnalysis | null {
  try {
    const raw = localStorage.getItem(ANALYSIS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PreFillAnalysis;
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.hallazgosExperiencia)) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage parse error
  }
  return null;
}

function loadInitialTab(hasAnalysis: boolean, hasDraftData: boolean): ActiveTab {
  try {
    const saved = localStorage.getItem(TAB_STORAGE_KEY) as ActiveTab | null;
    if (saved === 'analisis' && hasAnalysis) return 'analisis';
    if ((saved === 'editor' || saved === 'preview') && (hasAnalysis || hasDraftData)) {
      return saved;
    }
  } catch {
    // Ignore
  }
  return 'documentos';
}

export default function App() {
  const [data, setData] = useState<CuadroExperienciaData>(loadInitialData);
  const [analysis, setAnalysis] = useState<PreFillAnalysis | null>(loadInitialAnalysis);
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    const initData = loadInitialData();
    const initAnalysis = loadInitialAnalysis();
    const hasDraft =
      initData.experienciaGeneral.length > 0 ||
      initData.experienciaEspecifica.length > 0 ||
      Boolean(initData.nombreProveedor.trim());
    return loadInitialTab(initAnalysis !== null, hasDraft);
  });
  const [inclusiveDays, setInclusiveDays] = useState<boolean>(false);

  const [filesByCategory, setFilesByCategory] = useState<
    Record<DocumentCategory, UploadedDocFile[]>
  >({
    tdr: [],
    cv: [],
    ruc: [],
    formatos: [],
    sunedu: [],
    todos: [],
  });

  // Staged AI analysis UI state
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeProgress, setAnalyzeProgress] = useState<string | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  // Interactive AI chat state
  const [chatMessages, setChatMessages] = useState<AssistantChatMessage[]>([]);
  const [isChatLoading, setIsChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Ignore quota errors
    }
  }, [data]);

  useEffect(() => {
    try {
      if (analysis) {
        localStorage.setItem(ANALYSIS_STORAGE_KEY, JSON.stringify(analysis));
      } else {
        localStorage.removeItem(ANALYSIS_STORAGE_KEY);
      }
    } catch {
      // Ignore quota errors
    }
  }, [analysis]);

  useEffect(() => {
    try {
      localStorage.setItem(TAB_STORAGE_KEY, activeTab);
    } catch {
      // Ignore quota errors
    }
  }, [activeTab]);

  const handleToggleInclusiveDays = (nextInclusive: boolean) => {
    setInclusiveDays(nextInclusive);
    setData((prev) => ({
      ...prev,
      experienciaGeneral: prev.experienciaGeneral.map((row) =>
        recalculateRow(row, nextInclusive)
      ),
      experienciaEspecifica: prev.experienciaEspecifica.map((row) =>
        recalculateRow(row, nextInclusive)
      ),
    }));
  };

  const handleAddFiles = (category: DocumentCategory, fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).map((file) => ({
      id: createId(),
      category,
      file,
      name: file.name,
      size: file.size,
      mimeType: file.type,
    }));
    setFilesByCategory((prev) => ({
      ...prev,
      [category]: [...prev[category], ...incoming],
    }));
    setAnalyzeError(null);
  };

  const handleRemoveFile = (category: DocumentCategory, fileId: string) => {
    setFilesByCategory((prev) => ({
      ...prev,
      [category]: prev[category].filter((f) => f.id !== fileId),
    }));
  };

  const handleClearFiles = () => {
    setFilesByCategory({
      tdr: [],
      cv: [],
      ruc: [],
      formatos: [],
      sunedu: [],
      todos: [],
    });
    setAnalyzeError(null);
    setAnalysis(null);
    setChatMessages([]);
    setChatError(null);
  };

  const parseApiJson = async <T,>(response: Response): Promise<T> => {
    const rawText = await response.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      if (response.status === 413) {
        throw new Error(
          'Uno de los archivos supera el tamaño máximo permitido por el servidor (27 MB por archivo). Comprime el PDF o divídelo antes de subirlo.'
        );
      }
      if (response.status === 502 || response.status === 504) {
        throw new Error(
          'El servidor tardó demasiado en responder (tiempo de espera agotado). Vuelve a intentarlo.'
        );
      }
      throw new Error(
        `Respuesta inesperada del servidor (HTTP ${response.status}). Intenta nuevamente.`
      );
    }

    if (!response.ok) {
      const errMsg =
        typeof parsed?.error === 'string' && parsed.error
          ? parsed.error
          : `Error del servidor (HTTP ${response.status}).`;
      throw new Error(errMsg);
    }

    return parsed as T;
  };

  const fetchWithRetry = async (
    makeRequest: () => Promise<Response>,
    maxAttempts = 4,
    onRetry?: (attempt: number) => void
  ): Promise<Response> => {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const res = await makeRequest();
        if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < maxAttempts) {
          onRetry?.(attempt);
          await new Promise((r) => setTimeout(r, attempt * 1100));
          continue;
        }
        return res;
      } catch (err: unknown) {
        lastError = err;
        if (attempt < maxAttempts) {
          onRetry?.(attempt);
          await new Promise((r) => setTimeout(r, attempt * 1100));
          continue;
        }
      }
    }
    throw lastError;
  };

  const formatClientNetworkError = (err: unknown, fallback: string): string => {
    const raw = err instanceof Error ? err.message : String(err || '');
    if (/failed to fetch|networkerror|load failed|fetch/i.test(raw)) {
      return 'No se pudo conectar con el servidor de análisis (conexión interrumpida temporalmente). Recarga la página si persiste e intenta nuevamente.';
    }
    return raw || fallback;
  };

  const handleAnalyzeDocuments = async () => {
    setIsAnalyzing(true);
    setAnalyzeError(null);
    setAnalyzeProgress('Iniciando sesión de carga...');

    try {
      const queuedFiles: Array<{ category: DocumentCategory; file: File }> = [];
      (['tdr', 'ruc', 'formatos', 'sunedu', 'cv'] as const).forEach((cat) => {
        filesByCategory[cat].forEach((item) => {
          queuedFiles.push({ category: cat, file: item.file });
        });
      });

      if (queuedFiles.length === 0) {
        throw new Error('Adjunta al menos un archivo antes de analizar.');
      }

      const oversized = queuedFiles.find((q) => q.file.size > 27 * 1024 * 1024);
      if (oversized) {
        throw new Error(
          `El archivo "${oversized.file.name}" supera el límite de 27 MB. Comprímelo o divídelo en partes más pequeñas.`
        );
      }

      const sessionRes = await fetchWithRetry(
        () => fetch('/api/analysis-sessions', { method: 'POST', cache: 'no-store' }),
        4,
        () => setAnalyzeProgress('Reconectando sesión con el servidor...')
      );
      const { sessionId } = await parseApiJson<{ sessionId: string }>(sessionRes);

      let uploadedCount = 0;
      setAnalyzeProgress(`Subiendo ${queuedFiles.length} archivo(s) en paralelo...`);
      const uploadLimit = Math.min(3, queuedFiles.length);
      let nextFileIdx = 0;
      await Promise.all(
        Array.from({ length: uploadLimit }, async () => {
          while (true) {
            const idx = nextFileIdx++;
            if (idx >= queuedFiles.length) break;
            const entry = queuedFiles[idx];
            const upRes = await fetchWithRetry(
              () => {
                const fd = new FormData();
                fd.append('category', entry.category);
                fd.append('file', entry.file);
                return fetch(`/api/analysis-sessions/${sessionId}/files`, {
                  method: 'POST',
                  body: fd,
                });
              },
              4,
              () =>
                setAnalyzeProgress(
                  `Reintentando envío de ${entry.file.name}...`
                )
            );
            await parseApiJson<{ ok: boolean }>(upRes);
            uploadedCount++;
            setAnalyzeProgress(
              `Archivos cargados: ${uploadedCount} de ${queuedFiles.length}...`
            );
          }
        })
      );

      setAnalyzeProgress('Iniciando análisis inteligente con IA...');
      const startRes = await fetchWithRetry(
        () =>
          fetch(`/api/analysis-sessions/${sessionId}/start`, {
            method: 'POST',
            cache: 'no-store',
          }),
        4,
        () => setAnalyzeProgress('Reintentando inicio de análisis con el servidor...')
      );
      const { jobId } = await parseApiJson<{ jobId: string }>(startRes);

      let completedAnalysis: PreFillAnalysis | null = null;
      let consecutivePollErrors = 0;
      while (!completedAnalysis) {
        await new Promise((r) => setTimeout(r, 600));

        let pollRes: Response;
        try {
          pollRes = await fetch(`/api/analysis-jobs/${jobId}`, { cache: 'no-store' });
        } catch (netErr: unknown) {
          consecutivePollErrors++;
          if (consecutivePollErrors <= 8) {
            setAnalyzeProgress('Reconectando con el servidor de análisis...');
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
          throw netErr;
        }

        if (pollRes.status === 502 || pollRes.status === 503 || pollRes.status === 504) {
          consecutivePollErrors++;
          if (consecutivePollErrors <= 8) {
            setAnalyzeProgress('Servidor ocupado momentáneamente; manteniendo seguimiento...');
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
        }

        consecutivePollErrors = 0;
        const job = await parseApiJson<{
          status: 'running' | 'completed' | 'failed';
          progress?: string;
          analysis?: PreFillAnalysis;
          error?: string;
        }>(pollRes);

        if (job.progress) {
          setAnalyzeProgress(job.progress);
        }
        if (job.status === 'failed') {
          throw new Error(job.error || 'Error al analizar los documentos.');
        }
        if (job.status === 'completed' && job.analysis) {
          completedAnalysis = job.analysis;
        }
      }

      setAnalysis(completedAnalysis);
      setChatMessages([]);
      setChatError(null);
      setActiveTab('analisis');
    } catch (err: unknown) {
      setAnalyzeError(formatClientNetworkError(err, 'Error al procesar los documentos.'));
    } finally {
      setIsAnalyzing(false);
      setAnalyzeProgress(null);
    }
  };

  const handleSendChatMessage = async (message: string) => {
    if (!analysis) return;
    const userMsg: AssistantChatMessage = {
      id: createId(),
      role: 'user',
      content: message,
    };
    const nextHistory = [...chatMessages, userMsg];
    setChatMessages(nextHistory);
    setIsChatLoading(true);
    setChatError(null);

    try {
      const response = await fetchWithRetry(
        () =>
          fetch('/api/assistant-chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId: analysis.sessionId,
              message,
              history: nextHistory.map((m) => ({ role: m.role, content: m.content })),
              currentAnalysis: analysis,
            }),
          }),
        3
      );

      const payload = await parseApiJson<{
        reply?: string;
        hasUpdates?: boolean;
        updates?: {
          datosGenerales?: PreFillAnalysis['datosGenerales'];
          requisitosTdr?: PreFillAnalysis['requisitosTdr'];
          hallazgosExperiencia?: PreFillAnalysis['hallazgosExperiencia'];
          hallazgosFormacion?: PreFillAnalysis['hallazgosFormacion'];
          propuesta?: PreFillAnalysis['propuesta'];
        };
      }>(response);

      if (payload.hasUpdates && payload.updates) {
        const upd = payload.updates;
        setAnalysis((prev) => {
          if (!prev) return prev;
          const nextRequisitos = upd.requisitosTdr
            ? { ...prev.requisitosTdr, ...upd.requisitosTdr }
            : prev.requisitosTdr;
          const exactTdrForm = nextRequisitos.tdrFormacionAcademica.trim();
          const rawFormacion = Array.isArray(upd.hallazgosFormacion)
            ? upd.hallazgosFormacion
            : prev.hallazgosFormacion;
          const syncedFormacion = rawFormacion.map((fa) => ({
            ...fa,
            terminoReferencia: exactTdrForm || fa.terminoReferencia,
          }));
          return {
            ...prev,
            datosGenerales: upd.datosGenerales
              ? { ...prev.datosGenerales, ...upd.datosGenerales }
              : prev.datosGenerales,
            requisitosTdr: nextRequisitos,
            hallazgosExperiencia: Array.isArray(upd.hallazgosExperiencia)
              ? sortExperiencesByDateDesc(upd.hallazgosExperiencia)
              : prev.hallazgosExperiencia,
            hallazgosFormacion: syncedFormacion,
            propuesta: upd.propuesta
              ? { ...prev.propuesta, ...upd.propuesta }
              : prev.propuesta,
          };
        });
      }

      const assistantMsg: AssistantChatMessage = {
        id: createId(),
        role: 'assistant',
        content: payload.reply || 'Revisión completada.',
        updatedFields: Boolean(payload.hasUpdates),
      };
      setChatMessages((prev) => [...prev, assistantMsg]);
    } catch (err: unknown) {
      setChatError(formatClientNetworkError(err, 'No se pudo consultar al asistente IA.'));
    } finally {
      setIsChatLoading(false);
    }
  };

  const handleApplyAnalysisToCuadro = () => {
    if (!analysis) return;

    const toFinalRow = (item: PreFillAnalysis['hallazgosExperiencia'][number]): ExperienciaRow => {
      const chosenPage =
        item.usarFolio === 'impreso' && item.folioImpreso.trim()
          ? item.folioImpreso.trim()
          : item.paginaPdf.trim() || item.folioImpreso.trim();

      return recalculateRow(
        {
          id: createId(),
          entidad: item.entidad.trim(),
          nombrePuesto: item.nombrePuesto.trim(),
          del: item.del.trim(),
          al: item.al.trim(),
          tiempo: item.tiempo,
          totalAnos: item.totalAnos,
          pagina: chosenPage,
        },
        inclusiveDays
      );
    };

    const expGen = sortExperiencesByDateDesc(
      analysis.hallazgosExperiencia.filter((x) => x.incluirGeneral).map(toFinalRow)
    );

    const expEsp = sortExperiencesByDateDesc(
      analysis.hallazgosExperiencia.filter((x) => x.incluirEspecifica).map(toFinalRow)
    );

    const exactTdrFormacion = analysis.requisitosTdr.tdrFormacionAcademica.trim();
    const formacion =
      analysis.hallazgosFormacion.length > 0
        ? analysis.hallazgosFormacion.map((fa) => ({
            id: createId(),
            terminoReferencia: exactTdrFormacion || fa.terminoReferencia.trim(),
            acreditacion: fa.acreditacion.trim(),
            pagina:
              fa.usarFolio === 'impreso' && fa.folioImpreso.trim()
                ? fa.folioImpreso.trim()
                : fa.paginaPdf.trim() || fa.folioImpreso.trim(),
          }))
        : [
            {
              id: createId(),
              terminoReferencia: exactTdrFormacion,
              acreditacion: '',
              pagina: '',
            },
          ];

    setData((prev) =>
      normalizeCuadroUppercase({
        ...prev,
        tituloPrincipal:
          analysis.datosGenerales.tituloPrincipal || prev.tituloPrincipal,
        areaUsuaria: analysis.datosGenerales.areaUsuaria || prev.areaUsuaria,
        descripcionServicio:
          analysis.datosGenerales.descripcionServicio || prev.descripcionServicio,
        numeroExpediente:
          analysis.datosGenerales.numeroExpediente || prev.numeroExpediente,
        nombreProveedor:
          analysis.datosGenerales.nombreProveedor || prev.nombreProveedor,
        rucProveedor: analysis.datosGenerales.rucProveedor || prev.rucProveedor,
        elaboradoPor:
          !analysis.datosGenerales.elaboradoPor?.trim() ||
          /^(?:sistema\s*ia|ia|asistente\s*ia|sistema)$/i.test(
            analysis.datosGenerales.elaboradoPor.trim()
          )
            ? 'LEONARDO TRUJILLO VILCA'
            : analysis.datosGenerales.elaboradoPor,
        tdrExperienciaGeneral:
          analysis.requisitosTdr.tdrExperienciaGeneral || prev.tdrExperienciaGeneral,
        experienciaGeneralMinAnos:
          analysis.requisitosTdr.experienciaGeneralMinAnos ??
          prev.experienciaGeneralMinAnos,
        experienciaGeneral: expGen,
        tdrExperienciaEspecifica:
          analysis.requisitosTdr.tdrExperienciaEspecifica || prev.tdrExperienciaEspecifica,
        experienciaEspecificaMinAnos:
          analysis.requisitosTdr.experienciaEspecificaMinAnos ??
          prev.experienciaEspecificaMinAnos,
        experienciaEspecifica: expEsp,
        formacionAcademica: formacion,
        propuesta: {
          montoPropuesta:
            analysis.propuesta.montoPropuesta || prev.propuesta.montoPropuesta,
          plazoEjecucion:
            analysis.propuesta.plazoEjecucion || prev.propuesta.plazoEjecucion,
          formaPago:
            analysis.propuesta.formaPago ||
            prev.propuesta.formaPago ||
            'SEGÚN TERMINOS DE REFERENCIA',
        },
      })
    );

    setActiveTab('editor');
  };

  const handleLoadSample = () => {
    setData(createSampleModelData());
    setInclusiveDays(false);
    setAnalyzeError(null);
    setActiveTab('editor');
  };

  const handleResetAll = () => {
    setData(createEmptyData());
    setAnalyzeError(null);
  };

  const handleDownloadExcel = async () => {
    setIsExportingExcel(true);
    setExportError(null);
    try {
      await exportCuadroToExcel(data, inclusiveDays);
    } catch (err: unknown) {
      setExportError(
        err instanceof Error ? err.message : 'Error al generar el archivo Excel.'
      );
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleDownloadPdf = () => {
    setExportError(null);
    try {
      exportCuadroToPdf(data);
    } catch (err: unknown) {
      setExportError(
        err instanceof Error ? err.message : 'Error al generar el archivo PDF.'
      );
    }
  };

  const handleCopyRowToSpecific = (row: ExperienciaRow) => {
    setData((prev) => ({
      ...prev,
      experienciaEspecifica: [
        ...prev.experienciaEspecifica,
        { ...row, id: createId() },
      ],
    }));
  };

  const handleImportAllGeneralToSpecific = () => {
    setData((prev) => ({
      ...prev,
      experienciaEspecifica: prev.experienciaGeneral
        .filter((row) => row.activo !== false)
        .map((row) => ({
          ...row,
          id: createId(),
          activo: true,
        })),
    }));
  };

  const genTotals = computeTotals(data.experienciaGeneral);
  const espTotals = computeTotals(data.experienciaEspecifica);
  const genActiveCount = data.experienciaGeneral.filter((r) => r.activo !== false).length;
  const genInactiveCount = data.experienciaGeneral.length - genActiveCount;
  const espActiveCount = data.experienciaEspecifica.filter((r) => r.activo !== false).length;
  const espInactiveCount = data.experienciaEspecifica.length - espActiveCount;

  const hasWorkspaceData =
    analysis !== null ||
    data.experienciaGeneral.length > 0 ||
    data.experienciaEspecifica.length > 0 ||
    Boolean(data.nombreProveedor.trim());

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('documentos')}
            className="text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-display"
          >
            CuadroTDR
          </button>

          {/* Zone 2: Clean text nav links (extra views appear after analyzing real documents) */}
          <nav
            aria-label="Navegación principal"
            className="flex items-center gap-6 overflow-x-auto text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => setActiveTab('documentos')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'documentos'
                  ? 'border-blue-800 text-slate-950 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Documentos
            </button>
            {analysis !== null && (
              <button
                type="button"
                onClick={() => setActiveTab('analisis')}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                  activeTab === 'analisis'
                    ? 'border-blue-800 text-slate-950 font-semibold'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                Análisis IA
              </button>
            )}
            {hasWorkspaceData && (
              <>
                <button
                  type="button"
                  onClick={() => setActiveTab('editor')}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                    activeTab === 'editor'
                      ? 'border-blue-800 text-slate-950 font-semibold'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Editor
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('preview')}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                    activeTab === 'preview'
                      ? 'border-blue-800 text-slate-950 font-semibold'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Vista Previa
                </button>
                <button
                  type="button"
                  onClick={handleLoadSample}
                  className="py-1 text-slate-600 hover:text-blue-800 transition-colors whitespace-nowrap shrink-0 border-b-2 border-transparent"
                >
                  Cargar Ejemplo
                </button>
              </>
            )}
          </nav>

          {/* Zone 3: Primary CTA */}
          <div className="shrink-0">
            {hasWorkspaceData && (
              <button
                type="button"
                onClick={handleDownloadPdf}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 transition-colors whitespace-nowrap shrink-0"
              >
                <FileDown className="w-4 h-4" />
                Descargar PDF Final
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-8 py-7">
        {exportError && (
          <div
            role="alert"
            className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800"
          >
            {exportError}
          </div>
        )}

        {activeTab === 'documentos' && (
          <DocumentUploadPanel
            filesByCategory={filesByCategory}
            onAddFiles={handleAddFiles}
            onRemoveFile={handleRemoveFile}
            onClearFiles={handleClearFiles}
            onAnalyze={handleAnalyzeDocuments}
            isAnalyzing={isAnalyzing}
            progressMessage={analyzeProgress}
            errorMessage={analyzeError}
            hasAnalysis={analysis !== null}
            onGoToAnalysis={() => setActiveTab('analisis')}
          />
        )}

        {activeTab === 'analisis' && (
          <AiAnalysisAssistant
            analysis={analysis}
            onChangeAnalysis={setAnalysis}
            chatMessages={chatMessages}
            onSendChatMessage={handleSendChatMessage}
            isChatLoading={isChatLoading}
            chatError={chatError}
            onApplyToCuadro={handleApplyAnalysisToCuadro}
            onGoToUpload={() => setActiveTab('documentos')}
          />
        )}

        {activeTab === 'editor' && (
          <div className="space-y-6">
            {/* Workspace Toolbar */}
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between border-b border-slate-200 pb-5">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                  Editor del Cuadro de Experiencia
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  Completa o ajusta los datos verificados antes de descargar tu Excel y
                  PDF final.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={handleResetAll}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Limpiar campos
                </button>
                <button
                  type="button"
                  onClick={handleDownloadExcel}
                  disabled={isExportingExcel}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                  {isExportingExcel ? 'Generando...' : 'Descargar Excel (.xlsx)'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 transition-colors whitespace-nowrap shrink-0"
                >
                  <FileDown className="w-4 h-4" />
                  Descargar PDF Final (.pdf)
                </button>
              </div>
            </div>

            {/* Summary KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
              <div className="p-4">
                <p className="text-xs font-medium text-slate-500">
                  Experiencia General Acumulada
                </p>
                <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                  {genTotals.totalAnos.toFixed(2)} años
                </p>
                <p className="mt-0.5 text-xs text-slate-600 font-mono tabular-nums">
                  {genTotals.totalDias.toFixed(1)} días · {genActiveCount} activos
                  {genInactiveCount > 0 ? ` (${genInactiveCount} inact.)` : ''}
                </p>
              </div>

              <div className="p-4">
                <p className="text-xs font-medium text-slate-500">
                  Experiencia Específica Acumulada
                </p>
                <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                  {espTotals.totalAnos.toFixed(2)} años
                </p>
                <p className="mt-0.5 text-xs text-slate-600 font-mono tabular-nums">
                  {espTotals.totalDias.toFixed(1)} días · {espActiveCount} activos
                  {espInactiveCount > 0 ? ` (${espInactiveCount} inact.)` : ''}
                </p>
              </div>

              <div className="p-4">
                <p className="text-xs font-medium text-slate-500">
                  Formación Académica
                </p>
                <p className="mt-1 text-sm font-semibold text-slate-900 truncate">
                  {data.formacionAcademica[0]?.acreditacion || 'Pendiente de completar'}
                </p>
                <p className="mt-0.5 text-xs text-slate-600 font-mono tabular-nums">
                  Página: {data.formacionAcademica[0]?.pagina || '—'}
                </p>
              </div>

              <div className="p-4">
                <p className="text-xs font-medium text-slate-500">Propuesta Económica</p>
                <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                  {data.propuesta.montoPropuesta || 'S/ 0.00'}
                </p>
                <p className="mt-0.5 text-xs text-slate-600 truncate">
                  {data.propuesta.plazoEjecucion || 'Plazo sin definir'}
                </p>
              </div>
            </div>

            {/* Datos Generales */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-3">
                <h2 className="text-base font-bold text-slate-900">
                  Datos del Requerimiento y Proveedor
                </h2>

                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => handleToggleInclusiveDays(false)}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                      !inclusiveDays
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Resta Excel (AL - DEL)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleInclusiveDays(true)}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                      inclusiveDays
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Días inclusivos (+1)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Título del cuadro
                  </label>
                  <input
                    type="text"
                    value={data.tituloPrincipal}
                    onChange={(e) =>
                      setData({ ...data, tituloPrincipal: toUpperEs(e.target.value) })
                    }
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white uppercase"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Área Usuaria
                  </label>
                  <input
                    type="text"
                    value={data.areaUsuaria}
                    onChange={(e) =>
                      setData({ ...data, areaUsuaria: toUpperEs(e.target.value) })
                    }
                    placeholder="Ej. DIRECCION GENERAL DE ESTADÍSTICA..."
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white uppercase"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    N° Expediente
                  </label>
                  <input
                    type="text"
                    value={data.numeroExpediente}
                    onChange={(e) =>
                      setData({ ...data, numeroExpediente: toUpperEs(e.target.value) })
                    }
                    placeholder="Ej. DVPSDA-DGESEP20260000433"
                    className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white uppercase"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Descripción del Servicio
                  </label>
                  <textarea
                    rows={2}
                    value={data.descripcionServicio}
                    onChange={(e) =>
                      setData({
                        ...data,
                        descripcionServicio: toUpperEs(e.target.value),
                      })
                    }
                    placeholder="Objeto de la contratación según el TDR"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white uppercase"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nombre del Proveedor
                  </label>
                  <input
                    type="text"
                    value={data.nombreProveedor}
                    onChange={(e) =>
                      setData({ ...data, nombreProveedor: toUpperEs(e.target.value) })
                    }
                    placeholder="Apellidos y Nombres o Razón Social"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white uppercase"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      RUC (referencia interna)
                    </label>
                    <input
                      type="text"
                      value={data.rucProveedor}
                      onChange={(e) =>
                        setData({ ...data, rucProveedor: toUpperEs(e.target.value) })
                      }
                      placeholder="11 dígitos"
                      className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Elaborado por (firma final)
                    </label>
                    <input
                      type="text"
                      value={data.elaboradoPor}
                      onChange={(e) =>
                        setData({ ...data, elaboradoPor: toUpperEs(e.target.value) })
                      }
                      placeholder="Nombre del evaluador"
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white uppercase"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Experiencia General */}
            <ExperienceTableEditor
              title="Experiencia General según Término de Referencia (TDR)"
              tdrValue={data.tdrExperienciaGeneral}
              onChangeTdrValue={(val) =>
                setData({ ...data, tdrExperienciaGeneral: toUpperEs(val) })
              }
              minAnos={data.experienciaGeneralMinAnos}
              onChangeMinAnos={(val) =>
                setData({ ...data, experienciaGeneralMinAnos: val })
              }
              rows={data.experienciaGeneral}
              onChangeRows={(rows) => setData({ ...data, experienciaGeneral: rows })}
              inclusiveDays={inclusiveDays}
              onCopyRowToSpecific={handleCopyRowToSpecific}
            />

            {/* Experiencia Especifica */}
            <ExperienceTableEditor
              title="Experiencia Específica según Término de Referencia (TDR)"
              tdrValue={data.tdrExperienciaEspecifica}
              onChangeTdrValue={(val) =>
                setData({ ...data, tdrExperienciaEspecifica: toUpperEs(val) })
              }
              minAnos={data.experienciaEspecificaMinAnos}
              onChangeMinAnos={(val) =>
                setData({ ...data, experienciaEspecificaMinAnos: val })
              }
              rows={data.experienciaEspecifica}
              onChangeRows={(rows) =>
                setData({ ...data, experienciaEspecifica: rows })
              }
              inclusiveDays={inclusiveDays}
              onImportFromGeneral={handleImportAllGeneralToSpecific}
              canImportFromGeneral={data.experienciaGeneral.length > 0}
            />

            {/* Formación Académica + Propuesta */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h3 className="text-base font-bold text-slate-900">
                    Formación Académica
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setData({
                        ...data,
                        formacionAcademica: [
                          ...data.formacionAcademica,
                          {
                            id: createId(),
                            terminoReferencia: '',
                            acreditacion: '',
                            pagina: '',
                          },
                        ],
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Agregar fila
                  </button>
                </div>

                <div className="space-y-3">
                  {data.formacionAcademica.map((item) => (
                    <div
                      key={item.id}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-3 pb-3 border-b border-slate-100 last:border-b-0 last:pb-0"
                    >
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Término de Referencia
                        </label>
                        <textarea
                          rows={2}
                          value={item.terminoReferencia}
                          onChange={(e) =>
                            setData({
                              ...data,
                              formacionAcademica: data.formacionAcademica.map((f) =>
                                f.id === item.id
                                  ? { ...f, terminoReferencia: toUpperEs(e.target.value) }
                                  : f
                              ),
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white uppercase"
                        />
                      </div>
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Acreditación
                        </label>
                        <textarea
                          rows={2}
                          value={item.acreditacion}
                          onChange={(e) =>
                            setData({
                              ...data,
                              formacionAcademica: data.formacionAcademica.map((f) =>
                                f.id === item.id
                                  ? { ...f, acreditacion: toUpperEs(e.target.value) }
                                  : f
                              ),
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white uppercase"
                        />
                      </div>
                      <div className="sm:col-span-2 flex items-end gap-1.5">
                        <div className="flex-1">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Página
                          </label>
                          <input
                            type="text"
                            value={item.pagina}
                            onChange={(e) =>
                              setData({
                                ...data,
                                formacionAcademica: data.formacionAcademica.map((f) =>
                                  f.id === item.id
                                    ? { ...f, pagina: toUpperEs(e.target.value) }
                                    : f
                                ),
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs text-center font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white uppercase"
                          />
                        </div>
                        {data.formacionAcademica.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setData({
                                ...data,
                                formacionAcademica: data.formacionAcademica.filter(
                                  (f) => f.id !== item.id
                                ),
                              })
                            }
                            aria-label="Eliminar formación académica"
                            className="p-2 text-slate-400 hover:text-red-600 rounded transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <h3 className="text-base font-bold text-slate-900">Propuesta</h3>
                </div>
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Monto de propuesta
                    </label>
                    <input
                      type="text"
                      value={data.propuesta.montoPropuesta}
                      onChange={(e) =>
                        setData({
                          ...data,
                          propuesta: {
                            ...data.propuesta,
                            montoPropuesta: toUpperEs(e.target.value),
                          },
                        })
                      }
                      placeholder="Ej. S/ 3,800.00"
                      className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Plazo de Ejecución
                    </label>
                    <input
                      type="text"
                      value={data.propuesta.plazoEjecucion}
                      onChange={(e) =>
                        setData({
                          ...data,
                          propuesta: {
                            ...data.propuesta,
                            plazoEjecucion: toUpperEs(e.target.value),
                          },
                        })
                      }
                      placeholder="Ej. 32 DIAS CALENDARIOS"
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Forma de Pago
                    </label>
                    <input
                      type="text"
                      value={data.propuesta.formaPago}
                      onChange={(e) =>
                        setData({
                          ...data,
                          propuesta: {
                            ...data.propuesta,
                            formaPago: toUpperEs(e.target.value),
                          },
                        })
                      }
                      placeholder="Ej. SEGÚN TERMINOS DE REFERENCIA"
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white uppercase"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'preview' && (
          <DocumentPreview
            data={data}
            onDownloadExcel={handleDownloadExcel}
            onDownloadPdf={handleDownloadPdf}
            isExportingExcel={isExportingExcel}
          />
        )}
      </main>
    </div>
  );
}
