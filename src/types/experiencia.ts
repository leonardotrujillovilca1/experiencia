export type DocumentCategory = 'cv' | 'ruc' | 'formatos' | 'tdr' | 'sunedu' | 'todos';

export interface UploadedDocFile {
  id: string;
  category: DocumentCategory;
  file: File;
  name: string;
  size: number;
  mimeType: string;
}

export interface ExperienciaRow {
  id: string;
  entidad: string;
  nombrePuesto: string;
  del: string;
  al: string;
  tiempo: number;
  totalAnos: number;
  pagina: string;
  activo?: boolean;
}

export interface FormacionAcademicaRow {
  id: string;
  terminoReferencia: string;
  acreditacion: string;
  pagina: string;
}

export interface PropuestaData {
  montoPropuesta: string;
  plazoEjecucion: string;
  formaPago: string;
}

export interface CuadroExperienciaData {
  tituloPrincipal: string;
  areaUsuaria: string;
  descripcionServicio: string;
  numeroExpediente: string;
  nombreProveedor: string;
  rucProveedor: string;
  tdrExperienciaGeneral: string;
  experienciaGeneralMinAnos: number | null;
  experienciaGeneral: ExperienciaRow[];
  tdrExperienciaEspecifica: string;
  experienciaEspecificaMinAnos: number | null;
  experienciaEspecifica: ExperienciaRow[];
  formacionAcademica: FormacionAcademicaRow[];
  propuesta: PropuestaData;
  elaboradoPor: string;
}

export interface CandidateExperienceItem {
  id: string;
  entidad: string;
  nombrePuesto: string;
  del: string;
  al: string;
  tiempo: number;
  totalAnos: number;
  paginaPdf: string;
  folioImpreso: string;
  usarFolio: 'pdf' | 'impreso';
  incluirGeneral: boolean;
  incluirEspecifica: boolean;
  justificacionIa: string;
  alerta: string;
}

export interface CandidateFormacionItem {
  id: string;
  terminoReferencia: string;
  acreditacion: string;
  paginaPdf: string;
  folioImpreso: string;
  usarFolio: 'pdf' | 'impreso';
  cumpleTdr: boolean;
  detalleIa: string;
}

export interface AnalyzedDocumentInfo {
  categoria: string;
  nombreArchivo: string;
  paginasPdf: number;
  resumen: string;
}

export interface PreFillAnalysis {
  sessionId: string;
  documentosLeidos: AnalyzedDocumentInfo[];
  datosGenerales: {
    tituloPrincipal: string;
    areaUsuaria: string;
    descripcionServicio: string;
    numeroExpediente: string;
    nombreProveedor: string;
    rucProveedor: string;
    elaboradoPor: string;
    fuentes: string;
  };
  requisitosTdr: {
    tdrExperienciaGeneral: string;
    experienciaGeneralMinAnos: number | null;
    tdrExperienciaEspecifica: string;
    experienciaEspecificaMinAnos: number | null;
    tdrFormacionAcademica: string;
  };
  hallazgosExperiencia: CandidateExperienceItem[];
  hallazgosFormacion: CandidateFormacionItem[];
  propuesta: PropuestaData & { fuente: string };
  diagnosticoGeneral: string;
  observaciones: string[];
}

export interface AssistantChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  updatedFields?: boolean;
}
