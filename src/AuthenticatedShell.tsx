import React, { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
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

import { EmpresasPage } from './pages/EmpresasPage';
import { EfirmaPage } from './pages/EfirmaPage';
import { UsuariosPage } from './pages/UsuariosPage';
import { SincronizacionPage } from './pages/SincronizacionPage';
import { CfdisPage } from './pages/CfdisPage';
import { DashboardPage } from './pages/DashboardPage';
import { IvaPage } from './pages/IvaPage';
import { IsrPage } from './pages/IsrPage';
import { VisorSatPage } from './pages/VisorSatPage';
import { DocumentosPage } from './pages/DocumentosPage';
import { IndicadoresPage } from './pages/IndicadoresPage';
import { ContablePage } from './pages/ContablePage';
import { VinculacionesPage } from './pages/VinculacionesPage';
import { ConsumoPage } from './pages/ConsumoPage';
import { AsistentePage } from './pages/AsistentePage';
import { ControlPagosPage } from './pages/ControlPagosPage';

const SIDEBAR_STORAGE_KEY = 'tecnocontrol_sidebar_collapsed';

const AuthenticatedShell: React.FC = () => {
  const { activeRoute, activeEmpresa, toastMessage, pdfCfdiUuid } = useFiscal();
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
            {renderPage()}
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

export default AuthenticatedShell;
