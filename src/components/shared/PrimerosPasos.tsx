import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, FileCheck2, KeyRound, UploadCloud, X } from 'lucide-react';
import type { FiscalRoute } from '../../types/fiscal';
import { canAccessRoute, useFiscal } from '../../context/FiscalContext';

/** Prefijo de las marcas "ya la cerré"; se borran al iniciar o cerrar sesión (FiscalContext). */
export const PREFIJO_PRIMEROS_PASOS = 'tc_primeros_pasos_';
const leer = (k: string) => {
  try {
    return sessionStorage.getItem(k) === '1';
  } catch {
    return false;
  }
};
const marcar = (k: string) => {
  try {
    sessionStorage.setItem(k, '1');
  } catch {
    // ignorar
  }
};

interface Paso {
  titulo: string;
  detalle: string;
  hecho: boolean;
  route: FiscalRoute;
  boton: string;
  icon: React.ElementType;
}

/**
 * Guía de 3 pasos encima del Dashboard. Aparece en CADA inicio de sesión mientras falte algún paso:
 *  1) primero como ventana sobre el tablero;
 *  2) al cerrarla, como franja azul arriba del tablero (también se puede cerrar).
 * Cuando los 3 pasos están completos deja de aparecer.
 */
export const PrimerosPasos: React.FC = () => {
  const { db, activeEmpresa, navigate, currentUser } = useFiscal();
  const claveVentana = `${PREFIJO_PRIMEROS_PASOS}ventana_${activeEmpresa.id}`;
  const claveAviso = `${PREFIJO_PRIMEROS_PASOS}aviso_${activeEmpresa.id}`;
  const [ventanaCerrada, setVentanaCerrada] = useState(() => leer(claveVentana));
  const [avisoCerrado, setAvisoCerrado] = useState(() => leer(claveAviso));

  const pasos: Paso[] = [
    {
      titulo: 'Carga tus facturas (CFDI)',
      detalle: 'Sube los XML o el ZIP descargado del portal del SAT. Con eso se calculan IVA, ISR, pagos e indicadores.',
      hecho: db.cfdis.some((c) => c.empresa_id === activeEmpresa.id && !c.solo_en_sat),
      route: 'sincronizacion' as FiscalRoute,
      boton: 'Ir a Sincronización',
      icon: UploadCloud,
    },
    {
      titulo: 'Sube la e.firma (FIEL)',
      detalle: 'El certificado .cer y la llave .key de la empresa. Se usa para la descarga automática desde el SAT.',
      hecho: db.efirmas.some((e) => e.empresa_id === activeEmpresa.id),
      route: 'efirma' as FiscalRoute,
      boton: 'Ir a e.firma',
      icon: KeyRound,
    },
    {
      titulo: 'Sube la opinión de cumplimiento (32-D)',
      detalle: 'El PDF que descargas del portal del SAT. Así el tablero muestra si la empresa está al corriente.',
      hecho: db.documentos.some((d) => d.empresa_id === activeEmpresa.id && d.tipo === 'opinion_sat'),
      route: 'documentos' as FiscalRoute,
      boton: 'Ir a Datos fiscales',
      icon: FileCheck2,
    },
  ].filter((p) => canAccessRoute(currentUser.rol, p.route));

  const faltan = pasos.filter((p) => !p.hecho);
  const sinFacturas = !pasos[0]?.hecho && pasos[0]?.route === 'sincronizacion';
  const ocultar = () => {
    setVentanaCerrada(true);
    marcar(claveVentana);
  };
  const cerrarAviso = () => {
    setAvisoCerrado(true);
    marcar(claveAviso);
  };
  const ir = (route: FiscalRoute) => {
    ocultar();
    navigate(route);
  };
  if (faltan.length === 0) return null;

  if (ventanaCerrada) {
    if (avisoCerrado) return null;
    return (
      <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-blue-200 bg-blue-50/70 p-4 sm:flex-row sm:items-center">
        <div className="flex-1">
          <p className="text-sm font-semibold text-blue-900">
            Te falta{faltan.length > 1 ? 'n' : ''} {faltan.length} paso{faltan.length > 1 ? 's' : ''} para completar la
            configuración
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {faltan.map((p) => (
              <button key={p.route} type="button" onClick={() => navigate(p.route)} className="btn btn-secondary btn-sm">
                <p.icon className="h-3.5 w-3.5" /> {p.titulo}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          aria-label="Ocultar aviso"
          className="btn btn-secondary btn-icon self-start"
          onClick={cerrarAviso}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <div
      className="no-print animate-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) ocultar();
      }}
    >
      <div className="animate-modal-pop max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-slate-50 p-5 shadow-2xl sm:p-7">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-600">Primeros pasos</p>
            <h2 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl">Configura {activeEmpresa.razon_social}</h2>
          </div>
          <button type="button" aria-label="Cerrar" onClick={ocultar} className="btn btn-secondary btn-icon">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-2 text-sm text-slate-500">
          {sinFacturas
            ? 'Todavía no hay facturas cargadas para esta empresa, por eso el tablero está en ceros. Completa estos pasos y el portal empezará a calcular todo automáticamente.'
            : `Te falta${faltan.length > 1 ? 'n' : ''} ${faltan.length} paso${faltan.length > 1 ? 's' : ''} para completar la configuración. Esta ventana aparecerá cada vez que inicies sesión hasta que todo esté listo.`}
        </p>
        <ol className="mt-5 space-y-3">
          {pasos.map((p, i) => (
            <li
              key={p.route}
              className={`flex flex-col gap-3 rounded-2xl border bg-white p-4 sm:flex-row sm:items-center ${
                p.hecho ? 'border-emerald-200' : 'border-slate-200'
              }`}
            >
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold ${
                  p.hecho ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-700'
                }`}
              >
                {p.hecho ? <CheckCircle2 className="h-5 w-5" /> : i + 1}
              </span>
              <div className="flex-1">
                <p className="font-semibold text-slate-900">{p.titulo}</p>
                <p className="text-sm text-slate-500">{p.hecho ? 'Listo.' : p.detalle}</p>
              </div>
              {!p.hecho && (
                <button type="button" onClick={() => ir(p.route)} className="btn btn-primary self-start sm:self-auto">
                  {p.boton} <ArrowRight className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ol>
        <div className="mt-5 flex justify-end">
          <button type="button" onClick={ocultar} className="btn btn-secondary">
            Ver el tablero
          </button>
        </div>
      </div>
    </div>
  );
};
