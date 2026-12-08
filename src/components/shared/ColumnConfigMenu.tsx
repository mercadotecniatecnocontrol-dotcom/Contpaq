import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckSquare,
  GripVertical,
  RotateCcw,
  Search,
  Settings2,
  Square,
  X,
} from 'lucide-react';

export interface ColumnOption {
  key: string;
  label: string;
  locked?: boolean;
  group?: string;
}

interface ColumnConfigMenuProps {
  columns: ColumnOption[];
  visibleKeys: string[];
  onChange: (next: string[]) => void;
  onReset: () => void;
}

export const ColumnConfigMenu: React.FC<ColumnConfigMenuProps> = ({
  columns,
  visibleKeys,
  onChange,
  onReset,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [dragKey, setDragKey] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const colByKey = useMemo(() => new Map(columns.map((c) => [c.key, c])), [columns]);

  // Ordenar: primero las columnas visibles en el orden elegido por el usuario, luego las ocultas
  const visibleOrdered = useMemo(
    () =>
      visibleKeys
        .map((k) => colByKey.get(k))
        .filter((c): c is ColumnOption => Boolean(c)),
    [visibleKeys, colByKey],
  );

  const hiddenCols = useMemo(
    () => columns.filter((c) => !visibleKeys.includes(c.key)),
    [columns, visibleKeys],
  );

  const q = query.trim().toLowerCase();
  const filteredVisible = useMemo(
    () => (q ? visibleOrdered.filter((c) => c.label.toLowerCase().includes(q)) : visibleOrdered),
    [visibleOrdered, q],
  );
  const filteredHidden = useMemo(
    () => (q ? hiddenCols.filter((c) => c.label.toLowerCase().includes(q)) : hiddenCols),
    [hiddenCols, q],
  );

  const toggle = (key: string) => {
    const col = colByKey.get(key);
    if (col?.locked) return;
    if (visibleKeys.includes(key)) {
      onChange(visibleKeys.filter((k) => k !== key));
    } else {
      onChange([...visibleKeys, key]);
    }
  };

  const moveColumn = (key: string, dir: -1 | 1) => {
    const idx = visibleKeys.indexOf(key);
    if (idx < 0) return;
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= visibleKeys.length) return;
    if (colByKey.get(visibleKeys[targetIdx])?.locked && dir === -1 && targetIdx === 0) return;
    const copy = [...visibleKeys];
    const [item] = copy.splice(idx, 1);
    copy.splice(targetIdx, 0, item);
    onChange(copy);
  };

  const handleDropOn = (targetKey: string) => {
    if (!dragKey || dragKey === targetKey) return;
    const fromIdx = visibleKeys.indexOf(dragKey);
    const toIdx = visibleKeys.indexOf(targetKey);
    if (fromIdx < 0 || toIdx < 0) return;
    const copy = [...visibleKeys];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    onChange(copy);
    setDragKey(null);
  };

  const handleSelectAll = () => {
    const allKeys = [
      ...visibleKeys.filter((k) => colByKey.has(k)),
      ...columns.filter((c) => !visibleKeys.includes(c.key)).map((c) => c.key),
    ];
    onChange(allKeys);
  };

  const handleClearOptional = () => {
    const lockedKeys = columns.filter((c) => c.locked).map((c) => c.key);
    onChange(lockedKeys.length > 0 ? lockedKeys : [columns[0]?.key].filter(Boolean));
  };

  const isLargeCatalog = columns.length > 20;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title="Configurar y ordenar columnas visibles"
        className="btn-tactile group inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
      >
        <Settings2
          className={`h-3.5 w-3.5 text-slate-500 transition-transform duration-300 ${
            open ? 'rotate-90 text-blue-600' : 'group-hover:rotate-45'
          }`}
        />
        <span className="hidden sm:inline">
          Columnas ({visibleOrdered.length}/{columns.length})
        </span>
      </button>

      {open && (
        <div
          className={`animate-popover absolute right-0 z-40 mt-1.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xl ${
            isLargeCatalog ? 'w-80 sm:w-96 max-w-[92vw]' : 'w-72 max-w-[90vw]'
          }`}
        >
          <div className="mb-2.5 flex items-center justify-between border-b border-slate-100 pb-2">
            <div>
              <span className="text-xs font-bold text-slate-900">Configuración de tabla</span>
              <p className="text-[10px] text-slate-500">
                {visibleOrdered.length} visibles · {hiddenCols.length} ocultas
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onReset}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-800 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                Restablecer
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                aria-label="Cerrar selector de columnas"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Buscador de columnas y acciones rápidas */}
          <div className="mb-2.5 space-y-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Busca por columna..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-7 pl-8 text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={handleSelectAll}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <CheckSquare className="h-3 w-3 text-blue-600" />
                Agregar todas
              </button>
              <button
                type="button"
                onClick={handleClearOptional}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <Square className="h-3 w-3 text-slate-500" />
                Quitar opcionales
              </button>
            </div>
          </div>

          <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
            {/* Sección 1: Columnas visibles (reordenables) */}
            <div>
              <p className="mb-1 px-1 text-[10px] font-bold uppercase tracking-wider text-blue-700">
                Columnas visibles ({filteredVisible.length}) · Arrastra para ordenar
              </p>
              <div className="space-y-1">
                {filteredVisible.map((col) => (
                  <div
                    key={col.key}
                    draggable={!col.locked && !q}
                    onDragStart={() => setDragKey(col.key)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => handleDropOn(col.key)}
                    className={`flex items-center justify-between gap-1.5 rounded-lg border px-2 py-1 text-xs ${
                      dragKey === col.key
                        ? 'border-blue-400 bg-blue-50/70'
                        : 'border-slate-100 bg-blue-50/25 hover:bg-slate-50'
                    }`}
                  >
                    <label
                      className={`flex min-w-0 flex-1 items-center gap-2 ${
                        col.locked ? 'text-slate-500 cursor-not-allowed' : 'text-slate-800 cursor-pointer'
                      }`}
                    >
                      {!col.locked && !q && (
                        <GripVertical className="h-3.5 w-3.5 shrink-0 text-slate-400 cursor-grab" />
                      )}
                      <input
                        type="checkbox"
                        disabled={col.locked}
                        checked
                        onChange={() => !col.locked && toggle(col.key)}
                        className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="truncate font-medium">{col.label}</span>
                    </label>

                    {!col.locked && !q && (
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => moveColumn(col.key, -1)}
                          title="Subir columna"
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveColumn(col.key, 1)}
                          title="Bajar columna"
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Sección 2: Columnas ocultas */}
            {filteredHidden.length > 0 && (
              <div>
                <p className="mb-1 px-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Columnas ocultas ({filteredHidden.length})
                </p>
                <div className="space-y-1">
                  {filteredHidden.map((col) => (
                    <label
                      key={col.key}
                      className="flex items-center gap-2 rounded-lg px-2 py-1 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={false}
                        onChange={() => toggle(col.key)}
                        className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="truncate">{col.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
