import React, { Suspense, useEffect, useState } from 'react';
import { CheckCircle2, Clock3 } from 'lucide-react';
import { useFiscal } from './context/FiscalContext';
import { Sidebar } from './components/layout/Sidebar';
import { TopBar } from './components/layout/TopBar';
import { FloatingAssistant } from './components/layout/FloatingAssistant';
import {
  AyudaDrawer,
  NotificationsCenterModal,
  ProfileModal,
} from './components/layout/AyudaProfileModals';
import { CfdiDetailModal } from './components/shared/CfdiDetailModal';
import { PdfRepresentationModal } from './components/shared/PdfRepresentationModal';
import { PrimerosPasos, rutaNecesitaDatos } from './components/shared/PrimerosPasos';
import { useTablasResponsivas } from './components/shared/useTablasResponsivas';

// Cada sección se descarga solo cuando se abre (carga inicial más ligera)
const EmpresasPage = React.lazy(() => import('./pages/EmpresasPage').then((m) => ({ default: m.EmpresasPage })));
const EfirmaPage = React.lazy(() => import('./pages/EfirmaPage').then((m) => ({ default: m.EfirmaPage })));
const UsuariosPage = React.lazy(() => import('./pages/UsuariosPage').then((m) => ({ default: m.UsuariosPage })));
const SincronizacionPage = React.lazy(() => import('./pages/SincronizacionPage').then((m) => ({ default: m.SincronizacionPage })));
const CfdisPage = React.lazy(() => import('./pages/CfdisPage').then((m) => ({ default: m.CfdisPage })));
const DashboardPage = React.lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const IvaPage = React.lazy(() => import('./pages/IvaPage').then((m) => ({ default: m.IvaPage })));
const IsrPage = React.lazy(() => import('./pages/IsrPage').then((m) => ({ default: m.IsrPage })));
const VisorSatPage = React.lazy(() => import('./pages/VisorSatPage').then((m) => ({ default: m.VisorSatPage })));
const DocumentosPage = React.lazy(() => import('./pages/DocumentosPage').then((m) => ({ default: m.DocumentosPage })));
const IndicadoresPage = React.lazy(() => import('./pages/IndicadoresPage').then((m) => ({ default: m.IndicadoresPage })));
const ContablePage = React.lazy(() => import('./pages/ContablePage').then((m) => ({ default: m.ContablePage })));
const VinculacionesPage = React.lazy(() => import('./pages/VinculacionesPage').then((m) => ({ default: m.VinculacionesPage })));
const ConsumoPage = React.lazy(() => import('./pages/ConsumoPage').then((m) => ({ default: m.ConsumoPage })));
const AsistentePage = React.lazy(() => import('./pages/AsistentePage').then((m) => ({ default: m.AsistentePage })));
const ControlPagosPage = React.lazy(() => import('./pages/ControlPagosPage').then((m) => ({ default: m.ControlPagosPage })));
const ResumenProyectosPage = React.lazy(() => import('./pages/ResumenProyectosPage').then((m) => ({ default: m.ResumenProyectosPage })));

const SIDEBAR_STORAGE_KEY = 'tecnocontrol_sidebar_collapsed';

const AuthenticatedShell: React.FC = () => {
  const { activeRoute, activeEmpresa, toastMessage, pdfCfdiUuid, db, avisoInactividad, seguirConectado, logout } =
    useFiscal();
  // En celular las tablas se muestran como tarjetas
  useTablasResponsivas();
  const sinCfdis = !db.cfdis.some((c) => c.empresa_id === activeEmpresa.id && !c.solo_en_sat);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [profileOpen, setProfileOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [allNotifsOpen, setAllNotifsOpen] = useState(false);

  // Solo una ventana a la vez: abrir una cierra las demás
  const abrirPerfil = () => {
    setHelpOpen(false);
    setAllNotifsOpen(false);
    setProfileOpen(true);
  };
  const abrirAyuda = () => {
    setProfileOpen(false);
    setAllNotifsOpen(false);
    setHelpOpen(true);
  };
  const abrirNotificaciones = () => {
    setProfileOpen(false);
    setHelpOpen(false);
    setAllNotifsOpen(true);
  };
  // Al cambiar de sección se cierran
  useEffect(() => {
    setProfileOpen(false);
    setHelpOpen(false);
    setAllNotifsOpen(false);
  }, [activeRoute]);

  const handleToggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignorar si localStorage no está disponible
      }
      return next;
    });
  };

  const renderPage = () => {
    switch (activeRoute) {
      case 'empresas':
        return <EmpresasPage />;
      case 'efirma':
        return <EfirmaPage />;
      case 'usuarios':
        return <UsuariosPage />;
      case 'control_pagos':
        return <ControlPagosPage />;
      case 'resumen_proyectos':
        return <ResumenProyectosPage />;
      case 'sincronizacion':
        return <SincronizacionPage />;
      case 'emitidos':
        return <CfdisPage direccion="E" />;
      case 'recibidos':
        return <CfdisPage direccion="R" />;
      case 'dashboard':
        return <DashboardPage />;
      case 'iva':
        return <IvaPage />;
      case 'isr':
        return <IsrPage />;
      case 'visor':
        return <VisorSatPage />;
      case 'documentos':
        return <DocumentosPage />;
      case 'indicadores':
        return <IndicadoresPage />;
      case 'contable':
        return <ContablePage />;
      case 'vinculaciones':
        return <VinculacionesPage />;
      case 'consumo':
        return <ConsumoPage />;
      case 'asistente':
        return <AsistentePage />;
      default:
        return <DashboardPage />;
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 print:min-h-0 print:bg-white">
      <Sidebar
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        collapsed={sidebarCollapsed}
        onToggleCollapse={handleToggleSidebar}
        onOpenProfile={abrirPerfil}
        onOpenHelp={abrirAyuda}
      />

      <div
        className={`flex min-h-screen flex-col transition-[padding] duration-200 ${
          sidebarCollapsed ? 'lg:pl-[76px]' : 'lg:pl-64'
        } print:min-h-0 print:pl-0 ${pdfCfdiUuid ? 'no-print' : ''}`}
      >
        <TopBar
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenProfile={abrirPerfil}
          onOpenHelp={abrirAyuda}
          onOpenAllNotifications={abrirNotificaciones}
        />

        <main className="mx-auto w-full max-w-[1600px] flex-1 px-3.5 py-5 sm:px-6 sm:py-6 print:max-w-none print:p-0">
          <div key={`${activeRoute}-${activeEmpresa.id}`} className="animate-page-enter">
            {sinCfdis && rutaNecesitaDatos(activeRoute) ? (
              <PrimerosPasos modo="completo" />
            ) : (
              <>
                {activeRoute === 'dashboard' && <PrimerosPasos modo="aviso" />}
                <Suspense fallback={<CargandoSeccion />}>{renderPage()}</Suspense>
              </>
            )}
          </div>
        </main>
      </div>

      {/* Modales globales y asistente flotante */}
      <CfdiDetailModal />
      <PdfRepresentationModal />
      <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
      <AyudaDrawer open={helpOpen} onClose={() => setHelpOpen(false)} />
      <NotificationsCenterModal open={allNotifsOpen} onClose={() => setAllNotifsOpen(false)} />
      <FloatingAssistant />

      {/* Aviso antes de cerrar la sesión por inactividad */}
      {avisoInactividad !== null && (
        <div
          className="no-print animate-modal-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) seguirConectado();
          }}
        >
          <div className="animate-modal-pop w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-2xl">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-600">
              <Clock3 className="h-6 w-6" />
            </span>
            <h2 className="mt-3 text-base font-bold text-slate-900">¿Sigues ahí?</h2>
            <p className="mt-1 text-sm text-slate-500">
              Por seguridad, tu sesión se cerrará en <strong className="text-slate-900">{avisoInactividad} s</strong> por
              inactividad.
            </p>
            <div className="mt-5 flex justify-center gap-2">
              <button type="button" className="btn btn-secondary" onClick={() => void logout()}>
                Cerrar sesión
              </button>
              <button type="button" className="btn btn-primary" autoFocus onClick={seguirConectado}>
                Seguir conectado
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast feedback */}
      {toastMessage && (
        <div className="no-print animate-toast fixed bottom-5 left-1/2 z-[70] flex items-center gap-2 rounded-full bg-blue-900 px-4 py-2.5 text-xs font-medium text-white shadow-xl ring-1 ring-blue-700/60">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
};

const CargandoSeccion: React.FC = () => (
  <div className="space-y-4" aria-busy="true" aria-label="Cargando sección">
    <div className="h-8 w-64 animate-pulse rounded-lg bg-slate-200/70" />
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-24 animate-pulse rounded-2xl bg-slate-200/60" />
      ))}
    </div>
    <div className="h-72 animate-pulse rounded-2xl bg-slate-200/50" />
  </div>
);

export default AuthenticatedShell;
