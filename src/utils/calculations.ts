import type { CuadroExperienciaData, ExperienciaRow } from '../types/experiencia';

export function createId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function toUpperEs(value: string | null | undefined): string {
  return (value ?? '').toLocaleUpperCase('es-PE');
}

export function normalizeCuadroUppercase(data: CuadroExperienciaData): CuadroExperienciaData {
  return {
    ...data,
    tituloPrincipal: toUpperEs(data.tituloPrincipal),
    areaUsuaria: toUpperEs(data.areaUsuaria),
    descripcionServicio: toUpperEs(data.descripcionServicio),
    numeroExpediente: toUpperEs(data.numeroExpediente),
    nombreProveedor: toUpperEs(data.nombreProveedor),
    rucProveedor: toUpperEs(data.rucProveedor),
    tdrExperienciaGeneral: toUpperEs(data.tdrExperienciaGeneral),
    experienciaGeneral: data.experienciaGeneral.map((row) => ({
      ...row,
      entidad: toUpperEs(row.entidad),
      nombrePuesto: toUpperEs(row.nombrePuesto),
      del: toUpperEs(row.del),
      al: toUpperEs(row.al),
      pagina: toUpperEs(row.pagina),
    })),
    tdrExperienciaEspecifica: toUpperEs(data.tdrExperienciaEspecifica),
    experienciaEspecifica: data.experienciaEspecifica.map((row) => ({
      ...row,
      entidad: toUpperEs(row.entidad),
      nombrePuesto: toUpperEs(row.nombrePuesto),
      del: toUpperEs(row.del),
      al: toUpperEs(row.al),
      pagina: toUpperEs(row.pagina),
    })),
    formacionAcademica: data.formacionAcademica.map((fa) => ({
      ...fa,
      terminoReferencia: toUpperEs(fa.terminoReferencia),
      acreditacion: toUpperEs(fa.acreditacion),
      pagina: toUpperEs(fa.pagina),
    })),
    propuesta: {
      montoPropuesta: /^(?:no especificado|no especifica|no indica|no figura|sin especificar)$/i.test(
        (data.propuesta.montoPropuesta || '').trim()
      )
        ? ''
        : toUpperEs(data.propuesta.montoPropuesta),
      plazoEjecucion: toUpperEs(data.propuesta.plazoEjecucion),
      formaPago: toUpperEs(data.propuesta.formaPago),
    },
    elaboradoPor:
      !data.elaboradoPor?.trim() ||
      /^(?:sistema\s*ia|ia|asistente\s*ia|sistema)$/i.test(data.elaboradoPor.trim())
        ? 'LEONARDO TRUJILLO VILCA'
        : toUpperEs(data.elaboradoPor),
  };
}

/**
 * Parses DD/MM/YYYY or D/M/YYYY or YYYY-MM-DD into a UTC timestamp (ms).
 * Returns null if invalid.
 */
export function parseSpanishDateToUtc(dateStr: string): number | null {
  if (!dateStr) return null;
  const clean = dateStr.trim();

  // Match D/M/YYYY or DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = clean.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    let year = Number(dmyMatch[3]);
    if (year < 100) {
      year += year >= 50 ? 1900 : 2000;
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const utc = Date.UTC(year, month - 1, day);
    const check = new Date(utc);
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      return null;
    }
    return utc;
  }

  // Match YYYY-MM-DD
  const ymdMatch = clean.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return Date.UTC(year, month - 1, day);
  }

  return null;
}

/**
 * Formats a date string into D/M/YYYY (like Excel standard es-PE short date in the reference PDF)
 * or preserves input if invalid.
 */
export function normalizeDateShort(dateStr: string): string {
  const utc = parseSpanishDateToUtc(dateStr);
  if (utc === null) return dateStr;
  const d = new Date(utc);
  return `${d.getUTCDate()}/${d.getUTCMonth() + 1}/${d.getUTCFullYear()}`;
}

/**
 * Computes exact day difference (AL - DEL) matching Excel date subtraction.
 * Example: 17/4/2006 to 6/5/2006 => 19 days.
 * Example: 1/1/2007 to 30/3/2008 => 454 days.
 */
export function calculateDaysBetween(del: string, al: string, inclusive = false): number {
  const start = parseSpanishDateToUtc(del);
  const end = parseSpanishDateToUtc(al);
  if (start === null || end === null) return 0;
  const diff = Math.round((end - start) / 86400000);
  if (diff < 0) return 0;
  return inclusive ? diff + 1 : diff;
}

export function calculateYearsFromDays(days: number): number {
  if (!Number.isFinite(days) || days <= 0) return 0;
  return Math.round((days / 365) * 100) / 100;
}

export function recalculateRow(row: ExperienciaRow, inclusive = false): ExperienciaRow {
  const hasValidDates =
    parseSpanishDateToUtc(row.del) !== null && parseSpanishDateToUtc(row.al) !== null;
  const tiempo = hasValidDates ? calculateDaysBetween(row.del, row.al, inclusive) : row.tiempo || 0;
  const totalAnos = calculateYearsFromDays(tiempo);
  return {
    ...row,
    tiempo,
    totalAnos,
  };
}

export function partitionActiveExperiences<T extends { activo?: boolean }>(
  rows: T[]
): T[] {
  const active = rows.filter((r) => r.activo !== false);
  const inactive = rows.filter((r) => r.activo === false);
  return [...active, ...inactive];
}

export function sortExperiencesByDateDesc<
  T extends { del: string; al: string; activo?: boolean },
>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const aActive = a.activo !== false ? 0 : 1;
    const bActive = b.activo !== false ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;

    const aAl = parseSpanishDateToUtc(a.al);
    const bAl = parseSpanishDateToUtc(b.al);
    const aDel = parseSpanishDateToUtc(a.del);
    const bDel = parseSpanishDateToUtc(b.del);
    const aPrimary = aAl ?? aDel;
    const bPrimary = bAl ?? bDel;

    if (aPrimary !== null && bPrimary !== null && bPrimary !== aPrimary) {
      return bPrimary - aPrimary;
    }
    if (aPrimary !== null && bPrimary === null) return -1;
    if (aPrimary === null && bPrimary !== null) return 1;
    if (aDel !== null && bDel !== null && bDel !== aDel) {
      return bDel - aDel;
    }
    return 0;
  });
}

export function computeTotals(rows: ExperienciaRow[]): {
  totalDias: number;
  totalAnos: number;
} {
  const totalDias = rows.reduce(
    (sum, r) => (r.activo === false ? sum : sum + (Number(r.tiempo) || 0)),
    0
  );
  const totalAnos = Math.round((totalDias / 365) * 100) / 100;
  return { totalDias, totalAnos };
}

export function createEmptyData(): CuadroExperienciaData {
  return {
    tituloPrincipal: 'CUADRO DETALLADO DEL TIEMPO LABORADO SEGÚN TDR SOLICITADO',
    areaUsuaria: '',
    descripcionServicio: '',
    numeroExpediente: '',
    nombreProveedor: '',
    rucProveedor: '',
    tdrExperienciaGeneral: '',
    experienciaGeneralMinAnos: null,
    experienciaGeneral: [],
    tdrExperienciaEspecifica: '',
    experienciaEspecificaMinAnos: null,
    experienciaEspecifica: [],
    formacionAcademica: [
      {
        id: createId(),
        terminoReferencia: '',
        acreditacion: '',
        pagina: '',
      },
    ],
    propuesta: {
      montoPropuesta: '',
      plazoEjecucion: '',
      formaPago: 'SEGÚN TERMINOS DE REFERENCIA',
    },
    elaboradoPor: 'LEONARDO TRUJILLO VILCA',
  };
}

export function createSampleModelData(): CuadroExperienciaData {
  const expGeneralRaw: Array<Omit<ExperienciaRow, 'id' | 'tiempo' | 'totalAnos'>> = [
    {
      entidad: 'DIRECCION GENERAL DE INFORMACION AGRARIA DIRECCION DE ESTADISTICA',
      nombrePuesto: 'ENCUESTADOR',
      del: '17/4/2006',
      al: '6/5/2006',
      pagina: '30',
    },
    {
      entidad: 'DIRECCION GENERAL DE INFORMACION AGRARIA DIRECCION DE ESTADISTICA',
      nombrePuesto: 'ENCUESTADOR',
      del: '14/5/2006',
      al: '2/6/2006',
      pagina: '51',
    },
    {
      entidad: 'DIRECCION GENERAL DE INFORMACION AGRARIA DIRECCION DE ESTADISTICA',
      nombrePuesto: 'ENCUESTADOR',
      del: '14/6/2006',
      al: '1/7/2006',
      pagina: '51',
    },
    {
      entidad: 'DIRECCION GENERAL DE INFORMACION AGRARIA DIRECCION DE ESTADISTICA',
      nombrePuesto: 'ENCUESTADOR',
      del: '9/8/2006',
      al: '27/8/2006',
      pagina: '51',
    },
    {
      entidad: 'DIRECCION GENERAL DE INFORMACION AGRARIA DIRECCION DE ESTADISTICA',
      nombrePuesto: 'SERVICIO DE REVELAMIENTO DE INFORMACION PARA LA ENCUESTA',
      del: '14/10/2005',
      al: '28/10/2005',
      pagina: '52',
    },
    {
      entidad: 'MUNICIPALIDAD DISTRITAL DE RINCONADA LLICUAR',
      nombrePuesto: 'ASISTENTE DE PROYECTOS',
      del: '1/1/2007',
      al: '30/3/2008',
      pagina: '50',
    },
    {
      entidad: 'CAROLINA M. NUÑEZ RICALDE',
      nombrePuesto: 'LABORES DE PROCURADOR',
      del: '1/1/2013',
      al: '5/9/2015',
      pagina: '44',
    },
  ];

  const expEspecificaRaw = expGeneralRaw.slice(0, 6);

  return {
    tituloPrincipal: 'CUADRO DETALLADO DEL TIEMPO LABORADO SEGÚN TDR SOLICITADO',
    areaUsuaria: 'DIRECCION GENERAL DE ESTADÍSTICA SEGUIMIENTO Y EVALUACIÓN DE POLÍTICAS (DGESEP)',
    descripcionServicio:
      'REQUERIMIENTO DEL SERVICIO PARA EL REGISTRO Y ACTUALIZACION DE PRODUCTORES AGRARIOS EN EL PADRON DE PRODUCTORES AGRARIOS (PPA), DE (LOS) DISTRITOS: SECHURA DE LA PROVINCIA DE SECHURA - REGIÓN PIURA- CODIGO: 20E40',
    numeroExpediente: 'DVPSDA-DGESEP20260000433',
    nombreProveedor: 'JUAREZ PERALTA ANGELLO',
    rucProveedor: '',
    tdrExperienciaGeneral:
      'EXPERIENCIA GENERAL MÍNIMA DE UN AÑO Y MEDIO (1.5) AÑOS EN EL SECTOR PÚBLICO Y/O PRIVADO',
    experienciaGeneralMinAnos: 1.5,
    experienciaGeneral: sortExperiencesByDateDesc(
      expGeneralRaw.map((r) => recalculateRow({ ...r, id: createId(), tiempo: 0, totalAnos: 0 }))
    ),
    tdrExperienciaEspecifica:
      'EXPERIENCIA ESPECIFICA MÍNIMA DE SEIS (06) MESES COMO: EMPADRONADOR Y/O ENCUESTADOR Y/O PARTICIPACIÓN EN OPERACIONES ESTADÍSTICAS Y/O ASISTENTE DE OPERACIONES AGRÍCOLAS Y/O EN ACTIVIDADES AGROPECUARIAS Y/O ASISTENCIA TÉCNICA Y/O EN SANIDAD AGRARIA Y/O EN PROYECTOS PRODUCTIVOS, EN EL SECTOR PÚBLICO Y/O PRIVADO.',
    experienciaEspecificaMinAnos: 0.5,
    experienciaEspecifica: sortExperiencesByDateDesc(
      expEspecificaRaw.map((r) => recalculateRow({ ...r, id: createId(), tiempo: 0, totalAnos: 0 }))
    ),
    formacionAcademica: [
      {
        id: createId(),
        terminoReferencia:
          'PROFESIONAL O BACHILLER O TÉCNICO O EGRESADO EN: AGROPECUARIO O CIENCIAS AGRARIAS O CIENCIAS AMBIENTALES O CIENCIAS ECONÓMICAS O INGENIERÍA O FORESTALES O CIENCIAS SOCIALES O ADMINISTRACIÓN.',
        acreditacion: 'TITULO PROFESIONAL DE INGENIERO AGRONOMO',
        pagina: '23',
      },
    ],
    propuesta: {
      montoPropuesta: 'S/ 3,800.00',
      plazoEjecucion: '32 DIAS CALENDARIOS',
      formaPago: 'SEGÚN TERMINOS DE REFERENCIA',
    },
    elaboradoPor: 'LEONARDO TRUJILLO VILCA',
  };
}
