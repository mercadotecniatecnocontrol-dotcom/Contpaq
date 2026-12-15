import type { Empresa, FiscalDatabaseState, RolEmpresa } from '../types/fiscal';
import type { AssistantAction, AssistantMessage } from './assistantEngine';
import { getPpdPendientesCobro } from './fiscalCalculations';
import { formatMoney, formatShortDate } from '../utils/format';

// =========================================================================
// AVISOS AUTOMÁTICOS AL ABRIR EL ASISTENTE
// =========================================================================
export function buildAssistantAlerts(
  state: FiscalDatabaseState,
  empresa: Empresa,
  rol: RolEmpresa,
  ocultarMontos: boolean,
): AssistantMessage | null {
  const avisos: string[] = [];
  const actions: AssistantAction[] = [];
  const hoy = Date.now();
  const DIA = 86400000;

  // 1. PPD emitidos sin complemento de pago con más de 60 días
  const ppdViejos = getPpdPendientesCobro(state, empresa.id).filter((p) => {
    const t = new Date(p.cfdi.fecha_fiscal).getTime();
    return p.pendiente > 0.01 && Number.isFinite(t) && hoy - t > 60 * DIA;
  });
  if (ppdViejos.length > 0) {
    const total = ppdViejos.reduce((s, p) => s + p.pendiente, 0);
    avisos.push(
      `**${ppdViejos.length} factura(s) PPD** con más de 60 días sin complemento de pago (saldo ${formatMoney(total, ocultarMontos)}).`,
    );
    actions.push({
      label: 'Ver PPD pendientes',
      route: 'emitidos',
      preset: { uuids: ppdViejos.map((p) => p.cfdi.uuid), tituloFiltro: 'PPD con más de 60 días sin complemento' },
    });
  }

  // 2. Proveedores en la lista 69-B (presunto o definitivo) con facturas recibidas vigentes
  const efos = new Map(
    state.lista_efos
      .filter((e) => e.situacion === 'Definitivo' || e.situacion === 'Presunto')
      .map((e) => [e.rfc.toUpperCase(), e]),
  );
  if (efos.size > 0) {
    const recibidosEfos = state.cfdis.filter(
      (c) => c.empresa_id === empresa.id && c.direccion === 'R' && c.estatus_sat === 'vigente' && efos.has(c.rfc_emisor.toUpperCase()),
    );
    const rfcs = [...new Set(recibidosEfos.map((c) => c.rfc_emisor.toUpperCase()))];
    if (rfcs.length > 0) {
      avisos.push(
        `**${rfcs.length} proveedor(es) en la lista 69-B** con ${recibidosEfos.length} factura(s) recibida(s): ${rfcs
          .slice(0, 3)
          .map((r) => `${efos.get(r)?.razon_social || r} (${efos.get(r)?.situacion})`)
          .join(', ')}${rfcs.length > 3 ? '…' : ''}.`,
      );
      actions.push({
        label: 'Ver facturas de proveedores 69-B',
        route: 'recibidos',
        preset: { uuids: recibidosEfos.map((c) => c.uuid), tituloFiltro: 'Proveedores en lista 69-B' },
      });
    }
  }

  // 3. CFDI en proceso de cancelación
  const enCanc = state.cfdis.filter((c) => c.empresa_id === empresa.id && c.estatus_sat === 'en_cancelacion');
  if (enCanc.length > 0) {
    avisos.push(`**${enCanc.length} CFDI en proceso de cancelación** pendientes de respuesta.`);
    actions.push({
      label: 'Ver CFDI en cancelación',
      route: 'emitidos',
      preset: { estatus: 'en_cancelacion', tituloFiltro: 'CFDI en proceso de cancelación' },
    });
  }

  // 4. e.firma por vencer o vencida (solo para quien la administra)
  if (rol === 'propietario' || rol === 'contador') {
    const ef = state.efirmas.find((e) => e.empresa_id === empresa.id);
    if (ef?.vigencia_hasta) {
      const dias = Math.ceil((new Date(ef.vigencia_hasta).getTime() - hoy) / DIA);
      if (dias < 0) {
        avisos.push(`**La e.firma está vencida** desde el ${formatShortDate(ef.vigencia_hasta)}.`);
      } else if (dias <= 30) {
        avisos.push(`**La e.firma vence en ${dias} día(s)** (${formatShortDate(ef.vigencia_hasta)}).`);
      }
      if (dias <= 30) actions.push({ label: 'Ir a e.firma', route: 'efirma' });
    }
  }

  if (avisos.length === 0) return null;
  return {
    id: `alerta-${Date.now()}`,
    sender: 'assistant',
    timestamp: new Date().toISOString(),
    esAlerta: true,
    vistaConsultada: 'Avisos automáticos',
    text: `Avisos de **${empresa.razon_social}** que requieren atención:\n\n${avisos.map((a) => `• ${a}`).join('\n')}`,
    actions,
  };
}
