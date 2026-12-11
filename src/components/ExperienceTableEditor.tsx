import React from 'react';
import {
  Plus,
  Trash2,
  RotateCcw,
  ArrowUp,
  ArrowDown,
  ArrowDownWideNarrow,
  CopyPlus,
} from 'lucide-react';
import type { ExperienciaRow } from '../types/experiencia';
import {
  computeTotals,
  createId,
  partitionActiveExperiences,
  recalculateRow,
  sortExperiencesByDateDesc,
  toUpperEs,
} from '../utils/calculations';

interface ExperienceTableEditorProps {
  title: string;
  tdrValue: string;
  onChangeTdrValue: (val: string) => void;
  minAnos: number | null;
  onChangeMinAnos: (val: number | null) => void;
  rows: ExperienciaRow[];
  onChangeRows: (rows: ExperienciaRow[]) => void;
  inclusiveDays: boolean;
  onCopyRowToSpecific?: (row: ExperienciaRow) => void;
  onImportFromGeneral?: () => void;
  canImportFromGeneral?: boolean;
}

export const ExperienceTableEditor: React.FC<ExperienceTableEditorProps> = ({
  title,
  tdrValue,
  onChangeTdrValue,
  minAnos,
  onChangeMinAnos,
  rows,
  onChangeRows,
  inclusiveDays,
  onCopyRowToSpecific,
  onImportFromGeneral,
  canImportFromGeneral,
}) => {
  const totals = computeTotals(rows);
  const inactiveCount = rows.filter((r) => r.activo === false).length;
  const meetsRequirement =
    minAnos !== null && minAnos > 0 ? totals.totalAnos >= minAnos : null;

  const updateRowField = (
    id: string,
    field: keyof ExperienciaRow,
    value: string | number
  ) => {
    const normalizedValue =
      typeof value === 'string' && field !== 'del' && field !== 'al'
        ? toUpperEs(value)
        : value;

    const updated = rows.map((row) => {
      if (row.id !== id) return row;
      const next: ExperienciaRow = {
        ...row,
        [field]: normalizedValue,
      };
      if (field === 'del' || field === 'al') {
        return recalculateRow(next, inclusiveDays);
      }
      if (field === 'tiempo') {
        const numeric = Number(value) || 0;
        return {
          ...next,
          tiempo: numeric,
          totalAnos: Math.round((numeric / 365) * 100) / 100,
        };
      }
      return next;
    });
    onChangeRows(updated);
  };

  const addRow = () => {
    const newRow: ExperienciaRow = {
      id: createId(),
      entidad: '',
      nombrePuesto: '',
      del: '',
      al: '',
      tiempo: 0,
      totalAnos: 0,
      pagina: '',
      activo: true,
    };
    onChangeRows(partitionActiveExperiences([...rows, newRow]));
  };

  const toggleRowActive = (id: string) => {
    const updated = rows.map((r) =>
      r.id === id ? { ...r, activo: r.activo === false ? true : false } : r
    );
    onChangeRows(partitionActiveExperiences(updated));
  };

  const moveRow = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= rows.length) return;
    const isCurActive = rows[index].activo !== false;
    const isTargetActive = rows[target].activo !== false;
    if (isCurActive !== isTargetActive) return;
    const copy = [...rows];
    const [removed] = copy.splice(index, 1);
    copy.splice(target, 0, removed);
    onChangeRows(copy);
  };

  let activeDisplayIndex = 0;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">{title}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className="font-mono tabular-nums font-medium text-slate-800">
              {totals.totalDias.toFixed(1)} días
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums font-semibold text-slate-900">
              {totals.totalAnos.toFixed(2)} años
            </span>
            {inactiveCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-700 font-medium">
                  {inactiveCount} inactivo(s) sin contabilizar
                </span>
              </>
            )}
            {meetsRequirement !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    meetsRequirement
                      ? 'font-semibold text-emerald-700'
                      : 'font-semibold text-amber-700'
                  }
                >
                  {meetsRequirement
                    ? `Cumple mínimo TDR (${minAnos} años)`
                    : `Por debajo del mínimo TDR (${minAnos} años)`}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {rows.length > 1 && (
            <button
              type="button"
              onClick={() => onChangeRows(sortExperiencesByDateDesc(rows))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowDownWideNarrow className="w-3.5 h-3.5" />
              Ordenar reciente → antiguo
            </button>
          )}
          {onImportFromGeneral && (
            <button
              type="button"
              onClick={onImportFromGeneral}
              disabled={!canImportFromGeneral}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <CopyPlus className="w-3.5 h-3.5" />
              Copiar filas de General
            </button>
          )}
          <button
            type="button"
            onClick={addRow}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Agregar registro
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-9">
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Señalar lo que detalla el TDR
          </label>
          <textarea
            rows={2}
            value={tdrValue}
            onChange={(e) => onChangeTdrValue(e.target.value)}
            placeholder="Ej. EXPERIENCIA GENERAL MÍNIMA DE UN AÑO Y MEDIO (1.5) AÑOS EN EL SECTOR PÚBLICO Y/O PRIVADO"
            className="w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
          />
        </div>
        <div className="lg:col-span-3">
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Mínimo exigido (años)
          </label>
          <input
            type="number"
            step="0.05"
            min="0"
            value={minAnos ?? ''}
            onChange={(e) =>
              onChangeMinAnos(e.target.value === '' ? null : Number(e.target.value))
            }
            placeholder="Ej. 1.5"
            className="w-full px-3 py-2 text-xs font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
          />
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="py-8 px-4 text-center border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
          <p className="text-sm font-medium text-slate-700">
            No hay registros en esta sección
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Adjunta un CV documentado en la pestaña Documentos o agrega una fila
            manualmente.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-semibold text-slate-700">
                <th className="py-2 px-2.5 text-center w-10">N°</th>
                <th className="py-2 px-2.5 min-w-[200px]">ENTIDAD</th>
                <th className="py-2 px-2.5 min-w-[280px]">NOMBRE DEL PUESTO</th>
                <th className="py-2 px-2.5 text-center w-28">DEL (D/M/A)</th>
                <th className="py-2 px-2.5 text-center w-28">AL (D/M/A)</th>
                <th className="py-2 px-2.5 text-center w-20">TIEMPO</th>
                <th className="py-2 px-2.5 text-center w-20">AÑOS</th>
                <th className="py-2 px-2.5 text-center w-20">PÁG.</th>
                <th className="py-2 px-2.5 text-right w-28">ACCIONES</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {rows.map((row, idx) => {
                const isInactive = row.activo === false;
                const displayOrder = isInactive ? null : ++activeDisplayIndex;
                const canMoveUp =
                  idx > 0 && (rows[idx - 1].activo !== false) === !isInactive;
                const canMoveDown =
                  idx < rows.length - 1 &&
                  (rows[idx + 1].activo !== false) === !isInactive;

                return (
                  <tr
                    key={row.id}
                    className={
                      isInactive
                        ? 'bg-slate-100/80 text-slate-400 transition-colors'
                        : 'hover:bg-slate-50/80 transition-colors'
                    }
                  >
                    <td className="py-1.5 px-2 text-center font-mono tabular-nums">
                      {displayOrder !== null ? (
                        <span className="text-slate-500">{displayOrder}</span>
                      ) : (
                        <span
                          title="Registro inactivo: no se elimina ni se contabiliza"
                          className="inline-block text-[9px] font-sans font-bold uppercase tracking-tight text-amber-700"
                        >
                          INACTIVO
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 px-1.5">
                      <input
                        type="text"
                        value={row.entidad}
                        onChange={(e) => updateRowField(row.id, 'entidad', e.target.value)}
                        placeholder="Nombre de la entidad"
                        className={`w-full px-2 py-1.5 text-xs bg-transparent border border-transparent hover:border-slate-200 focus:border-blue-600 focus:bg-white rounded focus:outline-none ${
                          isInactive ? 'text-slate-400 line-through' : 'text-slate-900'
                        }`}
                      />
                    </td>
                    <td className="py-1.5 px-1.5 align-top">
                      <textarea
                        rows={2}
                        value={row.nombrePuesto}
                        onChange={(e) =>
                          updateRowField(row.id, 'nombrePuesto', e.target.value)
                        }
                        placeholder="Cargo, proyecto o detalles del servicio"
                        className={`w-full px-2 py-1.5 text-xs bg-transparent border border-transparent hover:border-slate-200 focus:border-blue-600 focus:bg-white rounded focus:outline-none resize-y leading-snug ${
                          isInactive ? 'text-slate-400 line-through' : 'text-slate-900'
                        }`}
                      />
                    </td>
                    <td className="py-1.5 px-1.5">
                      <input
                        type="text"
                        value={row.del}
                        onChange={(e) => updateRowField(row.id, 'del', e.target.value)}
                        placeholder="17/4/2006"
                        className={`w-full px-2 py-1.5 text-xs text-center font-mono tabular-nums bg-transparent border border-transparent hover:border-slate-200 focus:border-blue-600 focus:bg-white rounded focus:outline-none ${
                          isInactive ? 'text-slate-400' : 'text-slate-900'
                        }`}
                      />
                    </td>
                    <td className="py-1.5 px-1.5">
                      <input
                        type="text"
                        value={row.al}
                        onChange={(e) => updateRowField(row.id, 'al', e.target.value)}
                        placeholder="6/5/2006"
                        className={`w-full px-2 py-1.5 text-xs text-center font-mono tabular-nums bg-transparent border border-transparent hover:border-slate-200 focus:border-blue-600 focus:bg-white rounded focus:outline-none ${
                          isInactive ? 'text-slate-400' : 'text-slate-900'
                        }`}
                      />
                    </td>
                    <td className="py-1.5 px-1.5">
                      <input
                        type="number"
                        value={row.tiempo}
                        onChange={(e) => updateRowField(row.id, 'tiempo', e.target.value)}
                        className={`w-full px-2 py-1.5 text-xs text-center font-mono tabular-nums bg-transparent border border-transparent hover:border-slate-200 focus:border-blue-600 focus:bg-white rounded focus:outline-none ${
                          isInactive ? 'text-slate-400 line-through' : 'text-slate-900'
                        }`}
                      />
                    </td>
                    <td
                      className={`py-1.5 px-2 text-center font-mono tabular-nums font-medium ${
                        isInactive ? 'text-slate-400 line-through' : 'text-slate-800'
                      }`}
                    >
                      {row.totalAnos.toFixed(2)}
                    </td>
                    <td className="py-1.5 px-1.5">
                      <input
                        type="text"
                        value={row.pagina}
                        onChange={(e) => updateRowField(row.id, 'pagina', e.target.value)}
                        placeholder="30"
                        className={`w-full px-2 py-1.5 text-xs text-center font-mono tabular-nums bg-transparent border border-transparent hover:border-slate-200 focus:border-blue-600 focus:bg-white rounded focus:outline-none ${
                          isInactive ? 'text-slate-400' : 'text-slate-900'
                        }`}
                      />
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      <div className="inline-flex items-center gap-0.5">
                        {onCopyRowToSpecific && !isInactive && (
                          <button
                            type="button"
                            onClick={() => onCopyRowToSpecific(row)}
                            title="Copiar a Experiencia Específica"
                            aria-label="Copiar a Experiencia Específica"
                            className="p-1 text-slate-500 hover:text-blue-700 rounded transition-colors"
                          >
                            <CopyPlus className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => moveRow(idx, -1)}
                          disabled={!canMoveUp}
                          title="Subir fila"
                          aria-label="Subir fila"
                          className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 rounded transition-colors"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveRow(idx, 1)}
                          disabled={!canMoveDown}
                          title="Bajar fila"
                          aria-label="Bajar fila"
                          className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 rounded transition-colors"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleRowActive(row.id)}
                          title={
                            isInactive
                              ? 'Activar registro y volver a contabilizar'
                              : 'Poner inactivo (no elimina ni contabiliza)'
                          }
                          aria-label={
                            isInactive ? 'Activar registro' : 'Poner inactivo'
                          }
                          className={
                            isInactive
                              ? 'p-1 text-emerald-600 hover:text-emerald-800 rounded transition-colors'
                              : 'p-1 text-slate-400 hover:text-amber-600 rounded transition-colors'
                          }
                        >
                          {isInactive ? (
                            <RotateCcw className="w-3.5 h-3.5" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 border-t border-slate-300 text-xs font-bold text-slate-900">
                <td className="py-2 px-2"></td>
                <td colSpan={4} className="py-2 px-3 text-center">
                  TOTAL ACUMULADO
                </td>
                <td className="py-2 px-2 text-center font-mono tabular-nums">
                  {totals.totalDias.toFixed(1)}
                </td>
                <td className="py-2 px-2 text-center font-mono tabular-nums">
                  {totals.totalAnos.toFixed(2)}
                </td>
                <td colSpan={2}></td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
};
