import React from 'react';
import {
  LayoutDashboard,
  Building2,
  KeyRound,
  Users,
  RefreshCw,
  ArrowUpRight,
  ArrowDownLeft,
  Percent,
  Calculator,
  Scale,
  FileCheck2,
  ShieldAlert,
  BookOpenCheck,
  Link2,
  Gauge,
  Sparkles,
  PanelLeftClose,
  PanelLeftOpen,
  UserCircle2,
  HelpCircle,
  Wallet,
  X,
} from 'lucide-react';
import type { FiscalRoute } from '../../types/fiscal';
import { canAccessRoute, useFiscal } from '../../context/FiscalContext';

interface NavGroup {
  label: string;
  items: Array<{
    route: FiscalRoute;
    label: string;
    icon: React.FC<{ className?: string }>;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Panorama',
    items: [
      { route: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { route: 'asistente', label: 'Asistente Tecno', icon: Sparkles },
    ],
  },
  {
    label: 'Comprobantes SAT',
    items: [
      { route: 'sincronizacion', label: 'Sincronización', icon: RefreshCw },
      { route: 'emitidos', label: 'CFDIs emitidos', icon: ArrowUpRight },
      { route: 'recibidos', label: 'CFDIs recibidos', icon: ArrowDownLeft },
    ],
  },
  {
    label: 'Impuestos',
    items: [
      { route: 'iva', label: 'Impuestos IVA', icon: Percent },
      { route: 'isr', label: 'Impuestos ISR', icon: Calculator },
    ],
  },
  {
    label: 'Pagos',
    items: [{ route: 'control_pagos', label: 'Control de pagos', icon: Wallet }],
  },
  {
    label: 'Control y cumplimiento',
    items: [
      { route: 'visor', label: 'Conciliación SAT', icon: Scale },
      { route: 'indicadores', label: 'Indicadores', icon: ShieldAlert },
      { route: 'documentos', label: 'Datos fiscales', icon: FileCheck2 },
      { route: 'vinculaciones', label: 'Vinculaciones SAE', icon: Link2 },
      { route: 'contable', label: 'ADD y Bitácora', icon: BookOpenCheck },
      { route: 'consumo', label: 'Usos y consumos', icon: Gauge },
    ],
  },
  {
    label: 'Configuración',
    items: [
      { route: 'empresas', label: 'Empresas (RFC)', icon: Building2 },
      { route: 'efirma', label: 'e.firma (FIEL)', icon: KeyRound },
      { route: 'usuarios', label: 'Usuarios y roles', icon: Users },
    ],
  },
];

interface SidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onOpenProfile?: () => void;
  onOpenHelp?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  mobileOpen,
  onCloseMobile,
  collapsed = false,
  onToggleCollapse,
  onOpenProfile,
  onOpenHelp,
}) => {
  const { activeRoute, navigate, currentUser, db, activeEmpresa } = useFiscal();

  const enCancelacionCount = db.cfdis.filter(
    (c) => c.empresa_id === activeEmpresa.id && c.estatus_sat === 'en_cancelacion',
  ).length;

  const renderContent = (isCompact: boolean) => (
    <div className="flex h-full flex-col border-r border-slate-200/90 bg-white text-slate-700">
      {/* Cabecera e interruptor de colapso (estilo barra de íconos) */}
      <div
        className={`relative border-b border-slate-200/80 bg-gradient-to-b from-white to-slate-50/60 ${
          isCompact ? 'px-2 py-3' : 'px-4 py-3.5'
        }`}
      >
        {isCompact ? (
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={onToggleCollapse}
              title="Expandir menú lateral"
              aria-label="Expandir menú lateral"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-2xs hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 cursor-pointer"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => navigate(currentUser.rol === 'pagos' ? 'emitidos' : 'dashboard')}
              title="Tecnocontrol · Módulo Fiscal SAT"
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600/10 text-[11px] font-extrabold text-blue-800 cursor-pointer"
            >
              TC
            </button>
          </div>
        ) : (
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                navigate(currentUser.rol === 'pagos' ? 'emitidos' : 'dashboard');
                onCloseMobile();
              }}
              className="group flex flex-col items-start text-left cursor-pointer"
            >
              <img
                src="./logotecno.png"
                alt="Tecnocontrol"
                className="h-8 w-auto max-w-[168px] object-contain transition-transform duration-300 group-hover:scale-[1.02]"
              />
              <div className="mt-1.5 flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-600" />
                <span className="text-[11px] font-semibold tracking-wide text-blue-700">
                  Módulo Fiscal SAT
                </span>
              </div>
            </button>

            {onToggleCollapse && (
              <button
                type="button"
                onClick={onToggleCollapse}
                title="Contraer menú lateral para ampliar tablas"
                aria-label="Contraer menú lateral"
                className="hidden rounded-lg border border-slate-200/80 bg-white p-1.5 text-slate-500 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 lg:inline-flex cursor-pointer"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={onCloseMobile}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 lg:hidden cursor-pointer"
              aria-label="Cerrar menú"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        )}
      </div>

      {/* Navegación por secciones */}
      <nav
        className={`flex-1 overflow-y-auto ${
          isCompact ? 'space-y-3 px-2 py-3' : 'space-y-4 px-3 py-3.5'
        }`}
      >
        {NAV_GROUPS.map((group) => {
          const allowedItems = group.items.filter((it) => canAccessRoute(currentUser.rol, it.route));
          if (allowedItems.length === 0) return null;

          return (
            <div key={group.label}>
              {!isCompact ? (
                <p className="mb-1 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {group.label}
                </p>
              ) : (
                <div className="mx-auto mb-1.5 h-px w-7 bg-slate-200" />
              )}
              <div className="space-y-0.5">
                {allowedItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeRoute === item.route;
                  const showAlertDot =
                    enCancelacionCount > 0 &&
                    (item.route === 'emitidos' || item.route === 'recibidos');

                  return (
                    <button
                      key={item.route}
                      type="button"
                      title={isCompact ? item.label : undefined}
                      onClick={() => {
                        navigate(item.route);
                        onCloseMobile();
                      }}
                      className={`group relative flex w-full items-center rounded-xl text-xs font-medium transition-all duration-200 cursor-pointer ${
                        isCompact ? 'justify-center p-2.5' : 'justify-between px-2.5 py-2'
                      } ${
                        active
                          ? 'bg-blue-50 font-semibold text-blue-700 ring-1 ring-inset ring-blue-200/80 shadow-[0_1px_2px_rgba(14,75,133,0.06)]'
                          : 'text-slate-600 hover:bg-slate-100/80 hover:text-blue-700'
                      }`}
                    >
                      {active && (
                        <span className="absolute inset-y-1.5 left-0 w-1 rounded-r-full bg-blue-600" />
                      )}
                      <span className={`flex items-center ${isCompact ? '' : 'gap-2.5 truncate'}`}>
                        <Icon
                          className={`h-4 w-4 shrink-0 transition-transform duration-200 group-hover:scale-110 ${
                            active ? 'text-blue-600' : 'text-slate-400 group-hover:text-blue-600'
                          }`}
                        />
                        {!isCompact && <span className="truncate">{item.label}</span>}
                      </span>
                      {showAlertDot && (
                        <span
                          className={`${
                            isCompact ? 'absolute top-1.5 right-1.5' : 'relative'
                          } flex h-2 w-2`}
                          title="CFDI en proceso de cancelación"
                        >
                          <span className="absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75 animate-radar-ping" />
                          <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-600" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* Pie con accesos directos a Mi perfil y Centro de Ayuda */}
      <div className="border-t border-slate-200/80 bg-slate-50/70 p-2.5 space-y-1.5">
        <div className={`grid gap-1 ${isCompact ? 'grid-cols-1' : 'grid-cols-2'}`}>
          {onOpenProfile && (
            <button
              type="button"
              onClick={() => {
                onCloseMobile();
                onOpenProfile();
              }}
              title="Mi perfil y empresas"
              className={`flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 cursor-pointer ${
                isCompact ? 'p-2' : 'px-2.5 py-1.5'
              }`}
            >
              <UserCircle2 className="h-4 w-4 shrink-0 text-slate-500" />
              {!isCompact && <span className="truncate">Mi perfil</span>}
            </button>
          )}
          {onOpenHelp && (
            <button
              type="button"
              onClick={() => {
                onCloseMobile();
                onOpenHelp();
              }}
              title="Manual de referencia y Ayuda"
              className={`flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 cursor-pointer ${
                isCompact ? 'p-2' : 'px-2.5 py-1.5'
              }`}
            >
              <HelpCircle className="h-4 w-4 shrink-0 text-blue-600" />
              {!isCompact && <span className="truncate">Ayuda</span>}
            </button>
          )}
        </div>

        {!isCompact && (
          <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-[11px] text-slate-500 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700">Portal Tecnocontrol</span>
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75 animate-radar-ping" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-600" />
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Sidebar fijo desktop (colapsable entre w-64 y w-[76px]) */}
      <aside
        className={`no-print hidden transition-[width] duration-200 lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block ${
          collapsed ? 'lg:w-[76px]' : 'lg:w-64'
        }`}
      >
        {renderContent(collapsed)}
      </aside>

      {/* Drawer móvil (siempre expandido) */}
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="animate-modal-backdrop fixed inset-0 bg-slate-900/40 backdrop-blur-[2px]"
            onClick={onCloseMobile}
          />
          <div className="animate-drawer-left relative z-10 w-64 max-w-[82vw] shadow-2xl">
            {renderContent(false)}
          </div>
        </div>
      )}
    </>
  );
};
