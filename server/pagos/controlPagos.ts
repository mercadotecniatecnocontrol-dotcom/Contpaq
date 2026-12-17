import crypto from 'node:crypto';
import type {
  Cfdi,
  ComprobantePagoArchivo,
  ControlPagoFactura,
  FiscalDatabaseState,
  ParcialidadPlan,
  PagoRegistrado,
} from '../../src/types/fiscal';

/**
 * Control de pagos por factura: plan de parcialidades, pagos registrados con comprobantes e
 * historial. Todo se valida y se firma con la identidad del servidor (no la manda el navegador).
 */

export const TOLERANCIA = 1; // diferencia aceptada por redondeo, en la moneda de la factura
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface ArchivoEntrante {
  nombre?: string;
  base64?: string;
}

export interface ArchivoValidado {
  meta: ComprobantePagoArchivo;
  base64: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const txt = (v: unknown, max: number) =>
  String(v ?? '')
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u001f]/g, ' ')
    .trim()
    .slice(0, max);

export function totalPagado(cp: ControlPagoFactura | undefined): number {
  return r2((cp?.pagos || []).reduce((s, p) => s + (Number(p.monto) || 0), 0));
}

export function estatusPago(total: number, pagado: number): 'pagado' | 'parcial' | 'pendiente' {
  if (pagado <= 0) return 'pendiente';
  if (pagado >= total - TOLERANCIA) return 'pagado';
  return 'parcial';
}

/** Detecta el tipo real del archivo por su contenido (no por la extensión). */
function tipoPorContenido(buf: Buffer): string | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  return null;
}

export function validarArchivos(
  archivos: ArchivoEntrante[] | undefined,
  maxTotalBytes: number,
): { ok: true; archivos: ArchivoValidado[] } | { ok: false; error: string } {
  const lista = Array.isArray(archivos) ? archivos : [];
  if (lista.length > 10) return { ok: false, error: 'Máximo 10 comprobantes por envío.' };
  let total = 0;
  const out: ArchivoValidado[] = [];
  for (const a of lista) {
    const b64 = String(a?.base64 || '');
    if (!b64) continue;
    const buf = Buffer.from(b64, 'base64');
    total += buf.length;
    if (total > maxTotalBytes) {
      return {
        ok: false,
        error: `Los comprobantes pesan más de ${Math.round(maxTotalBytes / (1024 * 1024))} MB en total. Súbelos en varios envíos.`,
      };
    }
    const tipo = tipoPorContenido(buf);
    if (!tipo) return { ok: false, error: `"${txt(a?.nombre, 80)}" no es PDF, JPG ni PNG válido.` };
    out.push({
      meta: {
        id: `comp-${crypto.randomBytes(10).toString('hex')}`,
        nombre: txt(a?.nombre, 120) || 'comprobante',
        tipo,
        tamano: buf.length,
      },
      base64: buf.toString('base64'),
    });
  }
  return { ok: true, archivos: out };
}

function obtener(state: FiscalDatabaseState, empresaId: string, uuid: string): ControlPagoFactura {
  const existente = (state.control_pagos || []).find((c) => c.empresa_id === empresaId && c.uuid === uuid);
  return existente
    ? JSON.parse(JSON.stringify(existente))
    : { id: `cp-${uuid}`, empresa_id: empresaId, uuid, plan: [], pagos: [], historial: [], actualizado: '' };
}

function guardar(state: FiscalDatabaseState, cp: ControlPagoFactura): FiscalDatabaseState {
  const resto = (state.control_pagos || []).filter((c) => !(c.empresa_id === cp.empresa_id && c.uuid === cp.uuid));
  return { ...state, control_pagos: [cp, ...resto] };
}

const fmt = (n: number, moneda: string) =>
  `${n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${moneda}`;

export type AccionControlPago =
  | { accion: 'plan'; plan: Array<{ porcentaje?: number; monto?: number; fecha_programada?: string }> }
  | {
      accion: 'pago';
      pago: { fecha?: string; monto?: number; referencia?: string; cuenta?: string; comentario?: string };
      archivos: ArchivoValidado[];
    }
  | { accion: 'comprobantes'; pagoId: string; archivos: ArchivoValidado[] }
  | { accion: 'eliminar_pago'; pagoId: string; motivo: string };

export function aplicarAccion(
  state: FiscalDatabaseState,
  cfdi: Cfdi,
  usuario: string,
  a: AccionControlPago,
): { ok: true; state: FiscalDatabaseState; control: ControlPagoFactura } | { ok: false; error: string } {
  const cp = obtener(state, cfdi.empresa_id, cfdi.uuid);
  const total = r2(cfdi.total);
  const moneda = cfdi.moneda || 'MXN';
  const ahora = new Date().toISOString();
  const hist = (accion: string, detalle: string) =>
    cp.historial.unshift({ fecha: ahora, usuario, accion, detalle: txt(detalle, 500) });

  if (a.accion === 'plan') {
    const partes = Array.isArray(a.plan) ? a.plan.slice(0, 60) : [];
    if (partes.length === 0) {
      cp.plan = [];
      hist('Plan eliminado', 'Se quitó el plan de parcialidades.');
    } else {
      const plan: ParcialidadPlan[] = [];
      for (let i = 0; i < partes.length; i++) {
        const p = partes[i];
        let monto = Number(p.monto);
        const pct = Number(p.porcentaje);
        if (!(monto > 0) && pct > 0) monto = (total * pct) / 100;
        monto = r2(monto);
        if (!(monto > 0)) return { ok: false, error: `La parcialidad ${i + 1} no tiene monto válido.` };
        const fecha = String(p.fecha_programada || '');
        if (fecha && !FECHA_RE.test(fecha)) return { ok: false, error: `Fecha inválida en la parcialidad ${i + 1}.` };
        plan.push({
          id: `par-${crypto.randomBytes(5).toString('hex')}`,
          numero: i + 1,
          monto,
          porcentaje: total > 0 ? r2((monto / total) * 100) : 0,
          fecha_programada: fecha,
        });
      }
      const suma = r2(plan.reduce((s, p) => s + p.monto, 0));
      if (Math.abs(suma - total) > TOLERANCIA) {
        return {
          ok: false,
          error: `Las parcialidades suman ${fmt(suma, moneda)} y la factura es de ${fmt(total, moneda)}. Deben coincidir.`,
        };
      }
      // Ajuste del centavo final para que cuadre exacto
      plan[plan.length - 1].monto = r2(plan[plan.length - 1].monto + (total - suma));
      cp.plan = plan;
      hist('Plan de pagos', `${plan.length} parcialidad(es): ${plan.map((p) => `${p.porcentaje}%`).join(', ')}.`);
    }
  } else if (a.accion === 'pago') {
    const fecha = String(a.pago.fecha || '');
    const monto = r2(Number(a.pago.monto));
    if (!FECHA_RE.test(fecha)) return { ok: false, error: 'Indica la fecha del pago.' };
    if (!(monto > 0)) return { ok: false, error: 'El monto del pago debe ser mayor a cero.' };
    const yaPagado = totalPagado(cp);
    if (yaPagado + monto > total + TOLERANCIA) {
      return {
        ok: false,
        error: `Con este pago se pagarían ${fmt(yaPagado + monto, moneda)} y la factura es de ${fmt(total, moneda)}. Saldo pendiente: ${fmt(r2(total - yaPagado), moneda)}.`,
      };
    }
    const pago: PagoRegistrado = {
      id: `pag-${crypto.randomBytes(6).toString('hex')}`,
      fecha,
      monto,
      referencia: txt(a.pago.referencia, 120),
      cuenta: txt(a.pago.cuenta, 120),
      comentario: txt(a.pago.comentario, 500),
      comprobantes: a.archivos.map((x) => x.meta),
      registrado_por: usuario,
      registrado_en: ahora,
    };
    cp.pagos.push(pago);
    cp.pagos.sort((x, y) => x.fecha.localeCompare(y.fecha));
    const nuevoSaldo = r2(total - totalPagado(cp));
    hist(
      'Pago registrado',
      `${fmt(monto, moneda)} el ${fecha}${pago.referencia ? ` (ref. ${pago.referencia})` : ''}${
        a.archivos.length ? ` con ${a.archivos.length} comprobante(s)` : ''
      }. Saldo: ${fmt(Math.max(nuevoSaldo, 0), moneda)}.`,
    );
  } else if (a.accion === 'comprobantes') {
    const pago = cp.pagos.find((p) => p.id === a.pagoId);
    if (!pago) return { ok: false, error: 'No se encontró ese pago.' };
    if (a.archivos.length === 0) return { ok: false, error: 'Selecciona al menos un comprobante.' };
    if (pago.comprobantes.length + a.archivos.length > 20) return { ok: false, error: 'Máximo 20 comprobantes por pago.' };
    pago.comprobantes.push(...a.archivos.map((x) => x.meta));
    hist('Comprobantes agregados', `${a.archivos.length} archivo(s) al pago del ${pago.fecha} por ${fmt(pago.monto, moneda)}.`);
  } else if (a.accion === 'eliminar_pago') {
    const idx = cp.pagos.findIndex((p) => p.id === a.pagoId);
    if (idx < 0) return { ok: false, error: 'No se encontró ese pago.' };
    const motivo = txt(a.motivo, 300);
    if (motivo.length < 5) return { ok: false, error: 'Escribe el motivo para eliminar el pago.' };
    const [quitado] = cp.pagos.splice(idx, 1);
    hist('Pago eliminado', `${fmt(quitado.monto, moneda)} del ${quitado.fecha}. Motivo: ${motivo}`);
  }

  cp.historial = cp.historial.slice(0, 300);
  cp.actualizado = ahora;
  return { ok: true, state: guardar(state, cp), control: cp };
}

/** Asigna (o quita, con nombre vacío) el proyecto de varias facturas a la vez. */
export function asignarProyecto(
  state: FiscalDatabaseState,
  cfdis: Cfdi[],
  usuario: string,
  nombre: unknown,
): { ok: true; state: FiscalDatabaseState; cambiadas: number } | { ok: false; error: string } {
  const proyecto = txt(nombre, 80);
  if (cfdis.length === 0) return { ok: false, error: 'Selecciona al menos una factura.' };
  if (cfdis.length > 500) return { ok: false, error: 'Máximo 500 facturas por operación.' };
  let s = state;
  let cambiadas = 0;
  const ahora = new Date().toISOString();
  for (const cfdi of cfdis) {
    const cp = obtener(s, cfdi.empresa_id, cfdi.uuid);
    const previo = cp.proyecto || '';
    if (previo === proyecto) continue;
    if (proyecto) cp.proyecto = proyecto;
    else delete cp.proyecto;
    cp.historial.unshift({
      fecha: ahora,
      usuario,
      accion: proyecto ? 'Proyecto asignado' : 'Proyecto retirado',
      detalle: proyecto ? `${previo ? `De "${previo}" a ` : ''}"${proyecto}"` : `Se quitó "${previo}"`,
    });
    cp.historial = cp.historial.slice(0, 300);
    cp.actualizado = ahora;
    s = guardar(s, cp);
    cambiadas += 1;
  }
  return { ok: true, state: s, cambiadas };
}

/** ¿Este archivo pertenece a algún pago de la empresa? (para no servir archivos ajenos) */
export function buscarComprobante(
  state: FiscalDatabaseState,
  empresaId: string,
  archivoId: string,
): ComprobantePagoArchivo | null {
  for (const cp of state.control_pagos || []) {
    if (cp.empresa_id !== empresaId) continue;
    for (const p of cp.pagos) {
      const c = p.comprobantes.find((x) => x.id === archivoId);
      if (c) return c;
    }
  }
  return null;
}
