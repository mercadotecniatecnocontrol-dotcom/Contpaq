// Motor de consultas estructuradas del Asistente Tecno (sin IA, 100 % local).
// Convierte preguntas como "top 5 proveedores de octubre en USD", "facturas PPD de Oxxo con más de
// 60 días" o "¿cuánto le debemos a Dover?" en un filtro sobre los datos y responde con cifras reales.
// También entiende seguimientos ("¿y el mes pasado?", "ahora los clientes", "solo en dólares") y
// explica variaciones ("¿por qué subió el IVA?").

import type { Cfdi, ControlPagoFactura, FiscalDatabaseState, Empresa } from '../types/fiscal';
import { getIvaFlujoPeriodo, getResumenMensual } from './fiscalCalculations';
import { basicNormalize, type AnalyzedIntent } from './nluEngine';
import { formatMoney, formatShortDate } from '../utils/format';

export interface ConsultaSpec {
  dominio: 'cfdi' | 'pagos';
  direccion?: 'E' | 'R';
  metodo?: 'PUE' | 'PPD';
  moneda?: 'USD' | 'MXN';
  efectivo?: boolean;
  tipo?: 'I' | 'E' | 'P' | 'N';
  estatus?: 'vigente' | 'cancelado' | 'en_cancelacion';
  contraparte?: { rfc: string; nombre: string };
  montoMin?: number;
  montoMax?: number;
  desde?: string;
  hasta?: string;
  rangoLabel?: string;
  agrupar?: 'contraparte' | 'mes';
  top?: number;
  saldo?: boolean;
  antiguedadMin?: number;
  vencenDias?: number;
  atrasadas?: boolean;
}

export interface RespuestaConsulta {
  text: string;
  table?: { headers: string[]; rows: string[][]; exportName?: string };
  chart?: { title: string; data: Array<{ label: string; valor: number; valor2?: number }>; series1Label: string; series2Label?: string };
  actions?: Array<{ label: string; route?: 'emitidos' | 'recibidos' | 'control_pagos' | 'iva' | 'dashboard'; preset?: { uuids?: string[]; tituloFiltro?: string; search?: string; periodo?: string } }>;
  fuente: string;
  followUps?: string[];
  vistaConsultada: string;
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MES_ALIAS: Record<string, number> = {
  enero: 1, ene: 1, febrero: 2, feb: 2, marzo: 3, abril: 4, abr: 4, mayo: 5, junio: 6, jun: 6, julio: 7, jul: 7,
  agosto: 8, septiembre: 9, setiembre: 9, sep: 9, sept: 9, octubre: 10, oct: 10, noviembre: 11, nov: 11, diciembre: 12, dic: 12,
};

// Palabras que no identifican a un cliente o proveedor
const GENERICAS = new Set([
  'sa', 'de', 'cv', 'rl', 's', 'a', 'c', 'v', 'sapi', 'sab', 'sc', 'srl', 'del', 'la', 'las', 'los', 'el', 'y', 'e',
  'mexico', 'mexicana', 'mexicano', 'comercial', 'comercializadora', 'servicios', 'servicio', 'grupo', 'corporativo',
  'industrial', 'industrias', 'distribuidora', 'internacional', 'nacional', 'compania', 'cia', 'empresa', 'soluciones',
  'sistemas', 'tecnologia', 'cadena', 'del', 'norte', 'sur', 'centro', 'gasolinera', 'estacion', 'combustibles',
  'factura', 'facturas', 'cliente', 'clientes', 'proveedor', 'proveedores', 'pagos', 'pago', 'total', 'mes', 'hedma', 'tecnocontrol',
  'control', 'datos', 'fiscal', 'fiscales', 'impuestos', 'iva', 'isr', 'ventas', 'compras', 'gastos', 'ingresos', 'cuanto', 'cuantos',
  'cuantas', 'debe', 'deben', 'debemos', 'sat', 'reporte', 'resumen', 'saldo', 'saldos', 'pendiente', 'pendientes', 'dolares', 'pesos',
  'octubre', 'noviembre', 'diciembre', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre',
  'pasado', 'este', 'esta', 'todos', 'todas', 'top', 'principales', 'mayores', 'dias', 'vencidas', 'vencidos', 'cobrar', 'pagar',
  'credito', 'contado', 'efectivo', 'canceladas', 'emitidas', 'recibidas', 'semana', 'trimestre', 'quien', 'quienes', 'para', 'con',
  'por', 'que', 'mas', 'menos', 'entre', 'solo', 'ahora', 'tambien', 'nos', 'les', 'muestrame', 'dame', 'ver', 'lista', 'cuales',
]);

const r2 = (n: number) => Math.round(n * 100) / 100;
const isoDia = (d: Date) => d.toISOString().slice(0, 10);
const ultimoDia = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const pad = (n: number) => String(n).padStart(2, '0');

function totalMxn(c: Cfdi): number {
  if (c.total_mxn && c.total_mxn > 0) return c.total_mxn;
  return c.moneda === 'MXN' ? c.total : r2(c.total * (c.tipo_cambio || 1));
}
function subtotalMxn(c: Cfdi): number {
  const base = c.subtotal - (c.descuento || 0);
  return c.moneda === 'MXN' ? base : r2(base * (c.tipo_cambio || 1));
}
const contraparteDe = (c: Cfdi) =>
  c.direccion === 'E' ? { rfc: c.rfc_receptor, nombre: c.nombre_receptor } : { rfc: c.rfc_emisor, nombre: c.nombre_emisor };
const folio = (c: Cfdi) => [c.serie, c.folio].filter(Boolean).join('-') || c.uuid.slice(0, 8);

function parseNumero(txt: string, escala?: string): number {
  let n = Number(txt.replace(/,/g, ''));
  if (!Number.isFinite(n)) return NaN;
  if (escala && /^(mil|k)$/.test(escala)) n *= 1000;
  if (escala && /^millon/.test(escala)) n *= 1_000_000;
  return n;
}

// ---------------------------------------------------------------------------
// Clientes y proveedores conocidos (para reconocerlos por nombre o RFC)
// ---------------------------------------------------------------------------
interface Contraparte {
  rfc: string;
  nombre: string;
  palabras: string[];
  direcciones: Set<'E' | 'R'>;
}

function contrapartesConocidas(cfdis: Cfdi[]): Contraparte[] {
  const m = new Map<string, Contraparte>();
  for (const c of cfdis) {
    const cp = contraparteDe(c);
    if (!cp.rfc) continue;
    let e = m.get(cp.rfc);
    if (!e) {
      const palabras = basicNormalize(cp.nombre)
        .replace(/[^a-z0-9 ]/g, ' ')
        .split(' ')
        .filter((w) => w.length >= 3 && !GENERICAS.has(w));
      e = { rfc: cp.rfc, nombre: cp.nombre, palabras, direcciones: new Set() };
      m.set(cp.rfc, e);
    }
    e.direcciones.add(c.direccion);
  }
  return [...m.values()];
}

function distancia(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

/** Devuelve la(s) contraparte(s) mencionadas. Varias = ambiguo. */
export function buscarContraparte(
  raw: string,
  conocidas: Contraparte[],
): { match?: Contraparte; ambiguas?: Contraparte[] } {
  const rfc = raw.toUpperCase().match(/\b[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}\b/);
  if (rfc) {
    const m = conocidas.find((c) => c.rfc === rfc[0]);
    if (m) return { match: m };
  }
  const tokens = basicNormalize(raw).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter((t) => t.length >= 3 && !GENERICAS.has(t));
  const puntos = conocidas
    .map((c) => {
      let s = 0;
      for (const w of c.palabras) {
        if (tokens.includes(w)) s += w.length >= 4 ? 3 : 2;
        else if (w.length >= 5 && tokens.some((t) => t.length >= 5 && distancia(t, w) <= 1)) s += 2;
      }
      return { c, s };
    })
    .filter((x) => x.s >= 2)
    .sort((a, b) => b.s - a.s);
  if (puntos.length === 0) return {};
  const empatados = puntos.filter((p) => p.s === puntos[0].s);
  if (empatados.length > 1) return { ambiguas: empatados.slice(0, 5).map((p) => p.c) };
  return { match: puntos[0].c };
}

// ---------------------------------------------------------------------------
// Periodos: "de agosto a octubre", "trimestre pasado", "últimos 3 meses", "octubre", "este año"…
// ---------------------------------------------------------------------------
export function parseRango(q: string, hoy: Date, anioDefecto: number): { desde: string; hasta: string; label: string } | null {
  const y = /\b(20\d{2})\b/.exec(q) ? Number(/\b(20\d{2})\b/.exec(q)![1]) : anioDefecto;
  const mesesEn: number[] = [];
  for (const tok of q.split(' ')) if (MES_ALIAS[tok] && !mesesEn.includes(MES_ALIAS[tok])) mesesEn.push(MES_ALIAS[tok]);
  const mesRango = (a: number, b: number, yy = y) => ({
    desde: `${yy}-${pad(a)}-01`,
    hasta: `${yy}-${pad(b)}-${pad(ultimoDia(yy, b))}`,
    label: a === b ? `${MESES[a - 1]} de ${yy}` : `${MESES[a - 1]} a ${MESES[b - 1]} de ${yy}`,
  });

  // Rango explícito entre dos meses
  if (mesesEn.length >= 2 && /\b(de|desde|entre)\b.*\b(a|hasta|y|al)\b/.test(q) && !/\b(compara|contra|vs)\b/.test(q)) {
    const a = Math.min(...mesesEn.slice(0, 2));
    const b = Math.max(...mesesEn.slice(0, 2));
    return mesRango(a, b);
  }
  const hm = hoy.getUTCMonth() + 1;
  const hy = hoy.getUTCFullYear();
  const tri = (n: number, yy: number) => ({ ...mesRango(n * 3 - 2, n * 3, yy), label: `${n}er trimestre de ${yy}`.replace('2er', '2do').replace('4er', '4to') });
  const ordinal: Record<string, number> = { primer: 1, primero: 1, '1er': 1, segundo: 2, '2do': 2, tercer: 3, tercero: 3, '3er': 3, cuarto: 4, '4to': 4 };
  const mt = /\b(primer|primero|1er|segundo|2do|tercer|tercero|3er|cuarto|4to)\s+trimestre\b/.exec(q);
  if (mt) return tri(ordinal[mt[1]], y);
  const tActual = Math.ceil(hm / 3);
  if (/\btrimestre (pasado|anterior)\b/.test(q)) return tActual === 1 ? tri(4, hy - 1) : tri(tActual - 1, hy);
  if (/\b(este|actual) trimestre\b|\btrimestre actual\b/.test(q)) return tri(tActual, hy);
  const ult = /\bultim[oa]s?\s+(\d{1,2}|dos|tres|cuatro|seis|doce)\s+(mes|meses|semana|semanas|dia|dias)\b/.exec(q);
  if (ult) {
    const num: Record<string, number> = { dos: 2, tres: 3, cuatro: 4, seis: 6, doce: 12 };
    const n = Number(ult[1]) || num[ult[1]] || 1;
    const d = new Date(hoy);
    if (ult[2].startsWith('mes')) d.setUTCMonth(d.getUTCMonth() - n);
    else if (ult[2].startsWith('semana')) d.setUTCDate(d.getUTCDate() - n * 7);
    else d.setUTCDate(d.getUTCDate() - n);
    return { desde: isoDia(d), hasta: isoDia(hoy), label: `últimos ${n} ${ult[2]}` };
  }
  if (/\besta semana\b/.test(q)) {
    const d = new Date(hoy);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return { desde: isoDia(d), hasta: isoDia(hoy), label: 'esta semana' };
  }
  if (/\b(mes pasado|mes anterior)\b/.test(q)) return hm === 1 ? mesRango(12, 12, hy - 1) : mesRango(hm - 1, hm - 1, hy);
  if (/\b(este mes|mes actual)\b/.test(q)) return mesRango(hm, hm, hy);
  if (/\b(ano pasado|ejercicio pasado|ano anterior)\b/.test(q)) return { ...mesRango(1, 12, hy - 1), label: `todo ${hy - 1}` };
  if (/\b(este ano|ejercicio actual|en el ano|del ano|acumulado)\b/.test(q)) return { ...mesRango(1, 12, y), label: `todo ${y}` };
  if (mesesEn.length === 1) return mesRango(mesesEn[0], mesesEn[0]);
  if (/\b20\d{2}\b/.test(q)) return { ...mesRango(1, 12, y), label: `todo ${y}` };
  return null;
}

// ---------------------------------------------------------------------------
// Lectura de la pregunta
// ---------------------------------------------------------------------------
export interface LecturaConsulta {
  spec: ConsultaSpec;
  /** Cuántas pistas estructuradas se encontraron (para decidir si atender aquí) */
  pistas: number;
  ambiguas?: Array<{ rfc: string; nombre: string }>;
  esSeguimiento: boolean;
}

export function leerConsulta(
  prompt: string,
  intent: AnalyzedIntent,
  state: FiscalDatabaseState,
  empresa: Empresa,
  hoy = new Date(),
  anioDatos?: number,
): LecturaConsulta {
  const q = intent.normalized || basicNormalize(prompt);
  // Para montos se conservan comas y puntos ("$50,000")
  const qMonto = prompt.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[¿?¡!]/g, ' ').replace(/\s+/g, ' ');
  const cfdis = state.cfdis.filter((c) => c.empresa_id === empresa.id && !c.solo_en_sat);
  const spec: ConsultaSpec = { dominio: 'cfdi' };
  let pistas = 0;

  if (/\b(parcialidad|parcialidades|plan de pagos?|control de pagos|comprobantes? de pago|por vencer|vencen|vence|atrasad[ao]s?)\b/.test(q)) {
    spec.dominio = 'pagos';
    pistas += 2;
  }

  // Dirección
  if (/\b(nos debe|nos deben|cliente|clientes|emitid[ao]s?|ventas|vendimos|vendido|facturamos|por cobrar|cobrar|cobranza)\b/.test(q)) spec.direccion = 'E';
  if (/\b(le debemos|les debemos|debemos|le debo|les debo|debo|proveedor|proveedores|recibid[ao]s?|compras|compramos|gastos?|por pagar|pagarle|pagarles)\b/.test(q)) {
    spec.direccion = spec.direccion && /\b(proveedor|proveedores|debemos|debo|por pagar)\b/.test(q) ? 'R' : spec.direccion || 'R';
  }

  if (/\bppd\b|\ba credito\b|\bparcialidades\b/.test(q) && spec.dominio === 'cfdi') spec.metodo = 'PPD';
  if (/\bpue\b|\bde contado\b|\buna sola exhibicion\b/.test(q)) spec.metodo = 'PUE';
  if (/\b(dolar|dolares|usd)\b/.test(q)) spec.moneda = 'USD';
  else if (/\b(pesos|mxn|moneda nacional)\b/.test(q)) spec.moneda = 'MXN';
  if (/\befectivo\b/.test(q)) spec.efectivo = true;
  if (/\bnotas? de credito\b|\begresos?\b/.test(q)) spec.tipo = 'E';
  else if (/\bnominas?\b|\brecibos? de nomina\b/.test(q)) spec.tipo = 'N';
  else if (/\bcomplementos?\b|\brep\b/.test(q)) spec.tipo = 'P';
  if (/\bcancelad[ao]s?\b/.test(q)) spec.estatus = 'cancelado';
  else if (/\b(en cancelacion|proceso de cancelacion)\b/.test(q)) spec.estatus = 'en_cancelacion';

  for (const k of ['direccion', 'metodo', 'moneda', 'efectivo', 'tipo', 'estatus'] as const) if (spec[k] !== undefined) pistas += 1;

  // Contraparte
  const encontrada = buscarContraparte(prompt, contrapartesConocidas(cfdis));
  let ambiguas: LecturaConsulta['ambiguas'];
  if (encontrada.match) {
    spec.contraparte = { rfc: encontrada.match.rfc, nombre: encontrada.match.nombre };
    if (!spec.direccion && encontrada.match.direcciones.size === 1) spec.direccion = [...encontrada.match.direcciones][0];
    pistas += 3;
  } else if (encontrada.ambiguas) {
    ambiguas = encontrada.ambiguas.map((a) => ({ rfc: a.rfc, nombre: a.nombre }));
    pistas += 2;
  }

  // Montos
  const NUM = '\\$?\\s*([\\d][\\d.,]*)\\s*(mil|k|millon(?:es)?)?';
  const entre = new RegExp(`\\bentre\\s+${NUM}\\s+y\\s+${NUM}`).exec(qMonto);
  if (entre) {
    spec.montoMin = parseNumero(entre[1], entre[2]);
    spec.montoMax = parseNumero(entre[3], entre[4]);
  } else {
    const may = new RegExp(`\\b(mayor(?:es)?\\s+(?:a|de|que)|mas\\s+de|arriba\\s+de|superior(?:es)?\\s+a|por\\s+encima\\s+de|>)\\s*${NUM}`)
      .exec(qMonto);
    const men = new RegExp(`\\b(menor(?:es)?\\s+(?:a|de|que)|menos\\s+de|debajo\\s+de|inferior(?:es)?\\s+a|<)\\s*${NUM}`).exec(qMonto);
    const esDias = (mm: RegExpExecArray) => /^\s*d[ií]as?\b/.test(qMonto.slice(mm.index + mm[0].length));
    if (may && !esDias(may)) spec.montoMin = parseNumero(may[2], may[3]);
    if (men && !esDias(men)) spec.montoMax = parseNumero(men[2], men[3]);
  }
  if (spec.montoMin !== undefined || spec.montoMax !== undefined) pistas += 2;

  // Antigüedad y vencimientos
  const dias = /\b(?:mas de|mayor a|arriba de|con)\s+(\d{1,3})\s+dias\b/.exec(q);
  if (dias) {
    spec.antiguedadMin = Number(dias[1]);
    pistas += 2;
  } else if (/\bvencid[ao]s?\b/.test(q) && spec.dominio === 'cfdi') {
    spec.antiguedadMin = 30;
    pistas += 1;
  }
  if (spec.dominio === 'pagos') {
    if (/\batrasad[ao]s?\b|\bvencid[ao]s?\b/.test(q)) spec.atrasadas = true;
    const prox = /\bproxim[oa]s?\s+(\d{1,3})\s+dias\b/.exec(q);
    if (prox) spec.vencenDias = Number(prox[1]);
    else if (/\besta semana\b/.test(q)) spec.vencenDias = 7;
    else if (/\beste mes\b/.test(q)) spec.vencenDias = ultimoDia(hoy.getUTCFullYear(), hoy.getUTCMonth() + 1) - hoy.getUTCDate();
    else if (/\b(vencen|vence|por vencer)\b/.test(q)) spec.vencenDias = 15;
  }

  // Saldo / adeudo
  if (/\b(debe|deben|debemos|debo|adeudo|adeudan|saldo|saldos|pendientes? de (?:cobro|pago)|por cobrar|por pagar|sin pagar|no (?:han )?pagad[ao]s?|no nos han pagado|falta(?:n)? de pagar)\b/.test(q)) {
    spec.saldo = true;
    pistas += 1;
  }

  // Top / agrupación
  const top =
    /\btop\s*(\d{1,2})\b/.exec(q) ||
    /\b(\d{1,2})\s+(?:(?:facturas|comprobantes|clientes|proveedores)\s+)?(?:principales|mayores|mas grandes|mas altas|primeros|mejores|con mas)\b/.exec(q);
  if (top) {
    spec.top = Math.min(50, Number(top[1]));
    pistas += 3;
  } else if (/\b(principales|mejores|mas importantes|quienes mas|quien mas|top)\b/.test(q)) {
    spec.top = 5;
    pistas += 1;
  } else if (/\b(el|la) (?:(?:factura|comprobante|cfdi) )?(mayor|mas grande|mas alta)\b/.test(q)) {
    spec.top = 1;
    pistas += 2;
  }
  if (/\bpor (cliente|clientes|proveedor|proveedores|contraparte|rfc)\b/.test(q) || (spec.top && spec.top > 1 && !spec.contraparte && /\b(cliente|clientes|proveedor|proveedores|quien|quienes)\b/.test(q))) {
    spec.agrupar = 'contraparte';
    pistas += 1;
  } else if (/\bpor mes\b|\bmensual(es)?\b|\bmes a mes\b/.test(q)) {
    spec.agrupar = 'mes';
    pistas += 1;
  }

  // Periodo
  const anioDefecto = Number(intent.year) || anioDatos || hoy.getUTCFullYear();
  const rango = parseRango(q, hoy, anioDefecto);
  if (rango) {
    spec.desde = rango.desde;
    spec.hasta = rango.hasta;
    spec.rangoLabel = rango.label;
    if (!/^(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre) de /.test(rango.label)) pistas += 1;
  }

  const conConector = /^(y|e|ahora|solo|solamente|nada mas|tambien|pero|mejor|ok y)\b/.test(q);
  const esSeguimiento =
    conConector ||
    (q.split(' ').length <= 3 && pistas > 0 && !spec.contraparte && !spec.top && !spec.direccion && spec.dominio === 'cfdi');

  return { spec, pistas, ambiguas, esSeguimiento };
}

/** Combina un seguimiento con la consulta anterior. */
export function combinarConAnterior(anterior: ConsultaSpec, nueva: ConsultaSpec, prompt: string): ConsultaSpec {
  const q = basicNormalize(prompt);
  const out: ConsultaSpec = { ...anterior };
  if (/\bahora (los |las )?(clientes|proveedores|emitid|recibid)/.test(q) || (nueva.direccion && nueva.direccion !== anterior.direccion && !nueva.contraparte)) {
    out.direccion = nueva.direccion;
    delete out.contraparte;
  }
  for (const [k, v] of Object.entries(nueva) as Array<[keyof ConsultaSpec, unknown]>) {
    if (v === undefined || k === 'dominio') continue;
    (out as unknown as Record<string, unknown>)[k] = v;
  }
  if (nueva.dominio === 'pagos') out.dominio = 'pagos';
  if (/\b(todos|todas|sin filtro|quita (el|los) filtros?)\b/.test(q)) {
    delete out.metodo;
    delete out.moneda;
    delete out.efectivo;
    delete out.montoMin;
    delete out.montoMax;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Ejecución
// ---------------------------------------------------------------------------
function saldoDe(c: Cfdi, state: FiscalDatabaseState, cps: Map<string, ControlPagoFactura>): { pagado: number; saldo: number } {
  // PUE = pagada en una sola exhibición, salvo que en Control de pagos tenga un plan o pagos registrados
  const cp = cps.get(c.uuid);
  if (c.metodo_pago !== 'PPD' && !(cp && (cp.plan.length > 0 || cp.pagos.length > 0))) return { pagado: c.total, saldo: 0 };
  const pagadoCp = (cps.get(c.uuid)?.pagos || []).reduce((s, p) => s + p.monto, 0);
  const pagadoRep = state.pagos.filter((p) => p.uuid_documento === c.uuid).reduce((s, p) => s + p.importe_pagado, 0);
  const pagado = r2(Math.max(pagadoCp, pagadoRep));
  return { pagado, saldo: Math.max(0, r2(c.total - pagado)) };
}

function describir(spec: ConsultaSpec): string {
  const p: string[] = [];
  if (spec.tipo === 'E') p.push('notas de crédito');
  else if (spec.tipo === 'N') p.push('recibos de nómina');
  else if (spec.tipo === 'P') p.push('complementos de pago');
  else p.push(spec.direccion === 'E' ? 'facturas a clientes' : spec.direccion === 'R' ? 'facturas de proveedores' : 'facturas');
  if (spec.contraparte) p.push(`de **${spec.contraparte.nombre}**`);
  if (spec.metodo) p.push(spec.metodo);
  if (spec.moneda) p.push(`en ${spec.moneda === 'USD' ? 'dólares' : 'pesos'}`);
  if (spec.efectivo) p.push('pagadas en efectivo');
  if (spec.estatus === 'cancelado') p.push('canceladas');
  if (spec.estatus === 'en_cancelacion') p.push('en proceso de cancelación');
  if (spec.montoMin !== undefined) p.push(`mayores a ${formatMoney(spec.montoMin)}`);
  if (spec.montoMax !== undefined) p.push(`menores a ${formatMoney(spec.montoMax)}`);
  if (spec.saldo) p.push('con saldo pendiente');
  if (spec.antiguedadMin) p.push(`con más de ${spec.antiguedadMin} días`);
  if (spec.rangoLabel) p.push(`(${spec.rangoLabel})`);
  return p.join(' ');
}

export function ejecutarConsulta(
  spec: ConsultaSpec,
  state: FiscalDatabaseState,
  empresa: Empresa,
  ocultarMontos: boolean,
  hoy = new Date(),
): RespuestaConsulta {
  const m = (n: number, mon = 'MXN') => formatMoney(n, ocultarMontos, mon);
  const cps = new Map((state.control_pagos || []).filter((c) => c.empresa_id === empresa.id).map((c) => [c.uuid, c]));
  const hoyIso = isoDia(hoy);

  // -------------------- Parcialidades (Control de pagos) --------------------
  if (spec.dominio === 'pagos') {
    const limite = new Date(hoy);
    limite.setUTCDate(limite.getUTCDate() + (spec.vencenDias ?? 15));
    const limIso = isoDia(limite);
    const filas: Array<{ c: Cfdi; num: number; de: number; fecha: string; monto: number; atrasada: boolean }> = [];
    for (const cfdi of state.cfdis.filter((c) => c.empresa_id === empresa.id)) {
      const cp = cps.get(cfdi.uuid);
      if (!cp || cp.plan.length === 0) continue;
      if (spec.direccion && cfdi.direccion !== spec.direccion) continue;
      if (spec.contraparte && contraparteDe(cfdi).rfc !== spec.contraparte.rfc) continue;
      const pagado = cp.pagos.reduce((s, p) => s + p.monto, 0);
      let acum = 0;
      for (const p of cp.plan) {
        acum += p.monto;
        if (acum <= pagado + 1) continue; // ya cubierta
        if (!p.fecha_programada) continue;
        const atrasada = p.fecha_programada < hoyIso;
        if (spec.atrasadas ? atrasada : atrasada || p.fecha_programada <= limIso) {
          filas.push({ c: cfdi, num: p.numero, de: cp.plan.length, fecha: p.fecha_programada, monto: p.monto, atrasada });
        }
      }
    }
    filas.sort((a, b) => a.fecha.localeCompare(b.fecha));
    const total = filas.reduce((s, f) => s + f.monto * (f.c.moneda === 'MXN' ? 1 : f.c.tipo_cambio || 1), 0);
    const atrasadas = filas.filter((f) => f.atrasada).length;
    const ventana = spec.atrasadas ? 'atrasadas' : `que vencen en los próximos ${spec.vencenDias ?? 15} días (incluye atrasadas)`;
    return {
      vistaConsultada: 'Control de pagos · parcialidades',
      fuente: 'Plan de parcialidades y pagos registrados en Control de pagos.',
      text:
        filas.length === 0
          ? `No hay parcialidades ${ventana}${spec.contraparte ? ` de **${spec.contraparte.nombre}**` : ''}. Solo se consideran facturas con plan de parcialidades y fecha programada.`
          : `Hay **${filas.length} parcialidad(es)** ${ventana} por **${m(total)}** (equivalente MXN)${atrasadas && !spec.atrasadas ? `; **${atrasadas} ya están atrasadas**` : ''}.`,
      table: filas.length
        ? {
            headers: ['Fecha', 'Parcialidad', spec.direccion === 'E' ? 'Cliente' : 'Contraparte', 'Folio', 'Monto', 'Estado'],
            rows: filas.map((f) => [
              formatShortDate(f.fecha),
              `${f.num} de ${f.de}`,
              contraparteDe(f.c).nombre,
              folio(f.c),
              m(f.monto, f.c.moneda),
              f.atrasada ? 'Atrasada' : 'Por vencer',
            ]),
            exportName: `Parcialidades_${empresa.rfc}_${hoyIso}`,
          }
        : undefined,
      actions: [{ label: 'Abrir Control de pagos', route: 'control_pagos' }],
      followUps: ['¿Cuáles están atrasadas?', '¿Qué facturas de proveedores tienen saldo?', 'Top 5 proveedores con saldo pendiente'],
    };
  }

  // -------------------- Comprobantes --------------------
  let lista = state.cfdis.filter((c) => c.empresa_id === empresa.id && !c.solo_en_sat);
  const tipo = spec.tipo || 'I';
  lista = lista.filter((c) => c.tipo === tipo);
  if (spec.direccion) lista = lista.filter((c) => c.direccion === spec.direccion);
  if (spec.estatus) lista = lista.filter((c) => c.estatus_sat === spec.estatus);
  else lista = lista.filter((c) => c.estatus_sat !== 'cancelado');
  if (spec.contraparte) lista = lista.filter((c) => contraparteDe(c).rfc === spec.contraparte!.rfc);
  if (spec.metodo) lista = lista.filter((c) => c.metodo_pago === spec.metodo);
  if (spec.moneda) lista = lista.filter((c) => (c.moneda || 'MXN') === spec.moneda);
  if (spec.efectivo) lista = lista.filter((c) => c.forma_pago === '01');
  if (spec.desde) lista = lista.filter((c) => c.fecha_fiscal >= spec.desde!);
  if (spec.hasta) lista = lista.filter((c) => c.fecha_fiscal <= spec.hasta!);
  if (spec.montoMin !== undefined) lista = lista.filter((c) => totalMxn(c) >= spec.montoMin!);
  if (spec.montoMax !== undefined) lista = lista.filter((c) => totalMxn(c) <= spec.montoMax!);
  if (spec.antiguedadMin) {
    const lim = new Date(hoy);
    lim.setUTCDate(lim.getUTCDate() - spec.antiguedadMin);
    lista = lista.filter((c) => c.fecha_fiscal <= isoDia(lim));
  }

  const conSaldo = lista.map((c) => ({ c, ...saldoDe(c, state, cps) }));
  const base = spec.saldo ? conSaldo.filter((x) => x.saldo > 1) : conSaldo;
  const valor = (x: { c: Cfdi; saldo: number }) => (spec.saldo ? x.saldo * (x.c.moneda === 'MXN' ? 1 : x.c.tipo_cambio || 1) : totalMxn(x.c));
  const desc = describir(spec);
  const ruta = spec.direccion === 'R' ? 'recibidos' : 'emitidos';
  const fuente = spec.saldo
    ? 'Saldo = total de la factura menos lo pagado (pagos registrados en Control de pagos o complementos de pago del SAT, el mayor). Montos en MXN.'
    : 'Facturas vigentes cargadas en la plataforma, total con IVA convertido a MXN.';

  if (base.length === 0) {
    return {
      vistaConsultada: 'Consulta de comprobantes',
      fuente,
      text:
        spec.saldo && spec.contraparte && conSaldo.length > 0
          ? `No hay saldo pendiente con **${spec.contraparte.nombre}**${spec.rangoLabel ? ` (${spec.rangoLabel})` : ''}: sus ${conSaldo.length} factura(s) están pagadas (PUE, o PPD con pagos o complementos registrados).`
          : `No encontré ${desc}. Revisa el periodo o quita algún filtro (por ejemplo, escribe "y en todo el año").`,
      followUps: ['Y en todo el año', 'Ahora los clientes', 'Ahora los proveedores'],
    };
  }

  const totalGeneral = r2(base.reduce((s, x) => s + valor(x), 0));

  // Agrupado por contraparte (top N)
  if (spec.agrupar === 'contraparte') {
    const g = new Map<string, { nombre: string; rfc: string; total: number; n: number; uuids: string[] }>();
    for (const x of base) {
      const cp = contraparteDe(x.c);
      const e = g.get(cp.rfc) || { nombre: cp.nombre, rfc: cp.rfc, total: 0, n: 0, uuids: [] };
      e.total += valor(x);
      e.n += 1;
      e.uuids.push(x.c.uuid);
      g.set(cp.rfc, e);
    }
    const orden = [...g.values()].sort((a, b) => b.total - a.total);
    const top = spec.top ? orden.slice(0, spec.top) : orden;
    const quien = spec.direccion === 'R' ? 'proveedor' : 'cliente';
    return {
      vistaConsultada: 'Consulta por contraparte',
      fuente,
      text: `${spec.top ? `Top ${top.length} por ${quien}` : `Por ${quien}`} — ${desc}: **${m(totalGeneral)}** en total entre ${orden.length} ${orden.length === 1 ? quien : quien === 'cliente' ? 'clientes' : 'proveedores'}. El primero es **${top[0].nombre}** con **${m(top[0].total)}** (${Math.round((top[0].total / (totalGeneral || 1)) * 100)} %).`,
      table: {
        headers: ['#', quien === 'cliente' ? 'Cliente' : 'Proveedor', 'RFC', 'Facturas', spec.saldo ? 'Saldo MXN' : 'Total MXN', '% del total'],
        rows: top.map((e, i) => [String(i + 1), e.nombre, e.rfc, String(e.n), m(e.total), `${Math.round((e.total / (totalGeneral || 1)) * 100)} %`]),
        exportName: `Top_${quien}s_${empresa.rfc}`,
      },
      chart: top.length > 1 ? { title: `${spec.saldo ? 'Saldo' : 'Total'} por ${quien} (MXN)`, series1Label: 'MXN', data: top.map((e) => ({ label: e.nombre.slice(0, 18), valor: r2(e.total) })) } : undefined,
      actions: [{ label: `Ver en CFDIs ${ruta}`, route: ruta, preset: { uuids: top.flatMap((e) => e.uuids).slice(0, 500), tituloFiltro: `Asistente: ${desc.replace(/\*/g, '')}` } }],
      followUps: [spec.saldo ? 'Y con más de 60 días' : 'Y con saldo pendiente', spec.direccion === 'R' ? 'Ahora los clientes' : 'Ahora los proveedores', 'Y el mes pasado'],
    };
  }

  // Agrupado por mes
  if (spec.agrupar === 'mes') {
    const g = new Map<string, number>();
    for (const x of base) g.set(x.c.fecha_fiscal.slice(0, 7), (g.get(x.c.fecha_fiscal.slice(0, 7)) || 0) + valor(x));
    const meses = [...g.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    return {
      vistaConsultada: 'Consulta por mes',
      fuente,
      text: `${desc[0].toUpperCase()}${desc.slice(1)} por mes: **${m(totalGeneral)}** en total.`,
      table: { headers: ['Mes', 'Total MXN'], rows: meses.map(([k, v]) => [`${MESES[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}`, m(v)]), exportName: `Por_mes_${empresa.rfc}` },
      chart: { title: 'Total por mes (MXN)', series1Label: 'MXN', data: meses.map(([k, v]) => ({ label: MESES[Number(k.slice(5)) - 1].slice(0, 3), valor: r2(v) })) },
      actions: [{ label: `Ver en CFDIs ${ruta}`, route: ruta, preset: { uuids: base.map((x) => x.c.uuid).slice(0, 500), tituloFiltro: `Asistente: ${desc.replace(/\*/g, '')}` } }],
    };
  }

  // Lista de facturas
  const orden = [...base].sort((a, b) => (spec.top || spec.montoMin !== undefined ? valor(b) - valor(a) : b.c.fecha_fiscal.localeCompare(a.c.fecha_fiscal)));
  const mostrar = spec.top ? orden.slice(0, spec.top) : orden.slice(0, 50);
  const dias = (f: string) => Math.max(0, Math.round((hoy.getTime() - Date.parse(f)) / 86400000));
  const encabezadoDeuda =
    spec.saldo && spec.contraparte
      ? spec.direccion === 'R'
        ? `Le debemos a **${spec.contraparte.nombre}** **${m(totalGeneral)}**`
        : `**${spec.contraparte.nombre}** nos debe **${m(totalGeneral)}**`
      : null;
  return {
    vistaConsultada: 'Consulta de comprobantes',
    fuente,
    text: spec.top === 1 && !encabezadoDeuda
      ? `La factura más grande (${desc}) es **${folio(mostrar[0].c)}** de **${contraparteDe(mostrar[0].c).nombre}** por **${m(totalMxn(mostrar[0].c))}**${mostrar[0].c.moneda !== 'MXN' ? ` (${m(mostrar[0].c.total, mostrar[0].c.moneda)})` : ''}, del ${formatShortDate(mostrar[0].c.fecha_fiscal)}.`
      : spec.top && spec.top > 1 && !encabezadoDeuda
      ? `Las ${mostrar.length} facturas más grandes (${desc}) suman **${m(mostrar.reduce((t, x) => t + valor(x), 0))}** de un total de **${m(totalGeneral)}** en ${base.length} factura(s).`
      : `${encabezadoDeuda ? `${encabezadoDeuda} en ${base.length} factura(s)` : `Encontré **${base.length}** ${desc}, por **${m(totalGeneral)}**`}.${base.length > mostrar.length ? ` Muestro ${mostrar.length}; descarga el Excel o abre la lista completa con el botón.` : ''}`,
    table: {
      headers: ['Fecha', 'Folio', spec.direccion === 'R' ? 'Proveedor' : spec.direccion === 'E' ? 'Cliente' : 'Contraparte', 'Método', 'Total', ...(spec.saldo ? ['Saldo', 'Días'] : [])],
      rows: mostrar.map((x) => [
        formatShortDate(x.c.fecha_fiscal),
        folio(x.c),
        contraparteDe(x.c).nombre,
        x.c.metodo_pago || '—',
        m(x.c.total, x.c.moneda),
        ...(spec.saldo ? [m(x.saldo, x.c.moneda), String(dias(x.c.fecha_fiscal))] : []),
      ]),
      exportName: `Consulta_${empresa.rfc}_${hoyIso}`,
    },
    actions: [
      { label: `Ver en CFDIs ${ruta}`, route: ruta, preset: { uuids: base.map((x) => x.c.uuid).slice(0, 500), tituloFiltro: `Asistente: ${desc.replace(/\*/g, '')}` } },
      ...(spec.saldo ? [{ label: 'Abrir Control de pagos', route: 'control_pagos' as const }] : []),
    ],
    followUps: spec.contraparte
      ? ['Y en todo el año', 'Solo las PPD', spec.saldo ? 'Y sus parcialidades por vencer' : 'Y con saldo pendiente']
      : ['Top 5 por cliente', 'Solo en dólares', 'Y con más de 60 días'],
  };
}

// ---------------------------------------------------------------------------
// Explicación de variaciones: "¿por qué subió el IVA / bajaron las ventas?"
// ---------------------------------------------------------------------------
export function detectarVariacion(prompt: string): 'iva' | 'ingresos' | 'gastos' | null {
  const q = basicNormalize(prompt);
  if (!/\b(por que|porque|a que se debe|que causo|explica|explicame|de donde sale|que paso con)\b/.test(q)) return null;
  if (!/\b(subio|subieron|bajo|bajaron|aumento|aumentaron|disminuyo|disminuyeron|cambio|cambiaron|vario|crecio|crecieron|cayo|cayeron|diferencia|mas alto|mas bajo|tanto)\b/.test(q)) return null;
  if (/\biva\b/.test(q)) return 'iva';
  if (/\b(ingresos?|ventas?|facturacion|vendimos)\b/.test(q)) return 'ingresos';
  if (/\b(gastos?|compras?|egresos)\b/.test(q)) return 'gastos';
  return null;
}

export function explicarVariacion(
  metrica: 'iva' | 'ingresos' | 'gastos',
  periodo: string,
  state: FiscalDatabaseState,
  empresa: Empresa,
  ocultarMontos: boolean,
): RespuestaConsulta {
  const m = (n: number) => formatMoney(n, ocultarMontos);
  const [yy, mm] = periodo.split('-').map(Number);
  const prev = mm === 1 ? `${yy - 1}-12` : `${yy}-${pad(mm - 1)}`;
  const lbl = (p: string) => `${MESES[Number(p.slice(5)) - 1]} ${p.slice(0, 4)}`;
  const signo = (n: number) => `${n >= 0 ? '+' : '−'}${m(Math.abs(n))}`;

  if (metrica === 'iva') {
    const a = getIvaFlujoPeriodo(state, empresa.id, prev);
    const b = getIvaFlujoPeriodo(state, empresa.id, periodo);
    const dT = r2(b.ivaTrasladado - a.ivaTrasladado);
    const dA = r2(b.ivaAcreditable - a.ivaAcreditable);
    const dR = r2(b.ivaRetenido - a.ivaRetenido);
    const dTot = r2(b.ivaACargo - a.ivaACargo);
    const causas: string[] = [];
    if (Math.abs(dT) >= 1) causas.push(`el IVA cobrado a clientes ${dT > 0 ? 'subió' : 'bajó'} ${m(Math.abs(dT))}`);
    if (Math.abs(dA) >= 1) causas.push(`el IVA acreditable (pagado a proveedores) ${dA > 0 ? 'subió' : 'bajó'} ${m(Math.abs(dA))}${dA > 0 ? ', lo que reduce el saldo' : ', lo que aumenta el saldo'}`);
    if (Math.abs(dR) >= 1) causas.push(`las retenciones cambiaron ${signo(dR)}`);
    const peso = (rows: typeof b.trasladadoRows) =>
      [...rows].filter((r) => r.activo).sort((x, y) => y.iva - x.iva).slice(0, 3);
    const filas = [
      ...peso(b.trasladadoRows).map((r) => ['Trasladado', r.cfdi.nombre_receptor, folio(r.cfdi), m(r.iva)]),
      ...peso(b.acreditableRows).map((r) => ['Acreditable', r.cfdi.nombre_emisor, folio(r.cfdi), m(r.iva)]),
    ];
    return {
      vistaConsultada: `Variación de IVA ${lbl(prev)} → ${lbl(periodo)}`,
      fuente: 'Pre-cálculo de IVA en flujo de efectivo de ambos meses (PUE por emisión y PPD por complemento de pago).',
      text: `El IVA ${b.ivaACargo >= 0 ? 'a cargo' : 'a favor'} pasó de **${m(a.ivaACargo)}** en ${lbl(prev)} a **${m(b.ivaACargo)}** en ${lbl(periodo)} (**${signo(dTot)}**).${causas.length ? ` Se explica porque ${causas.join('; ')}.` : ' Los componentes no cambiaron de forma relevante.'} Abajo están las facturas que más pesan este mes.`,
      table: {
        headers: ['Concepto', `${lbl(prev)}`, `${lbl(periodo)}`, 'Diferencia'],
        rows: [
          ['IVA trasladado (cobrado)', m(a.ivaTrasladado), m(b.ivaTrasladado), signo(dT)],
          ['IVA acreditable (pagado)', m(a.ivaAcreditable), m(b.ivaAcreditable), signo(dA)],
          ['IVA retenido', m(a.ivaRetenido), m(b.ivaRetenido), signo(dR)],
          ['Resultado (a cargo / a favor)', m(a.ivaACargo), m(b.ivaACargo), signo(dTot)],
          ...filas.map((f) => [`Mayor ${f[0].toLowerCase()}: ${f[1]} (${f[2]})`, '', f[3], '']),
        ],
        exportName: `Variacion_IVA_${periodo}`,
      },
      actions: [{ label: 'Abrir Impuestos IVA', route: 'iva', preset: { periodo } }],
      followUps: ['¿Qué facturas PPD no tienen complemento de pago?', 'Top 5 clientes de este mes', 'Top 5 proveedores de este mes'],
    };
  }

  const dir: 'E' | 'R' = metrica === 'ingresos' ? 'E' : 'R';
  const res = getResumenMensual(state, empresa.id, String(yy));
  const resPrev = prev.slice(0, 4) === String(yy) ? res : getResumenMensual(state, empresa.id, prev.slice(0, 4));
  const valMes = (rows: typeof res, p: string) => {
    const r = rows.find((x) => x.periodo === p);
    return r ? (dir === 'E' ? r.ingresosNetos : r.gastos) : 0;
  };
  const vA = valMes(resPrev, prev);
  const vB = valMes(res, periodo);
  const porCp = (p: string) => {
    const g = new Map<string, { nombre: string; v: number }>();
    for (const c of state.cfdis) {
      if (c.empresa_id !== empresa.id || c.solo_en_sat || c.tipo !== 'I' || c.direccion !== dir || c.estatus_sat === 'cancelado' || !c.fecha_fiscal.startsWith(p)) continue;
      const cp = contraparteDe(c);
      const e = g.get(cp.rfc) || { nombre: cp.nombre, v: 0 };
      e.v += subtotalMxn(c);
      g.set(cp.rfc, e);
    }
    return g;
  };
  const ga = porCp(prev);
  const gb = porCp(periodo);
  const rfcs = new Set([...ga.keys(), ...gb.keys()]);
  const deltas = [...rfcs]
    .map((rfc) => ({ nombre: (gb.get(rfc) || ga.get(rfc))!.nombre, a: ga.get(rfc)?.v || 0, b: gb.get(rfc)?.v || 0 }))
    .map((x) => ({ ...x, d: r2(x.b - x.a) }))
    .sort((x, y) => Math.abs(y.d) - Math.abs(x.d))
    .slice(0, 6);
  const quien = dir === 'E' ? 'cliente' : 'proveedor';
  const nombre = dir === 'E' ? 'Los ingresos' : 'Los gastos';
  const dTot = r2(vB - vA);
  const principal = deltas[0];
  return {
    vistaConsultada: `Variación de ${metrica} ${lbl(prev)} → ${lbl(periodo)}`,
    fuente: 'Facturas vigentes de ambos meses, subtotal antes de IVA en MXN, agrupadas por contraparte.',
    text: `${nombre} pasaron de **${m(vA)}** en ${lbl(prev)} a **${m(vB)}** en ${lbl(periodo)} (**${signo(dTot)}**).${principal && Math.abs(principal.d) >= 1 ? ` El cambio más grande viene de **${principal.nombre}** (${signo(principal.d)})${principal.a === 0 ? ', que no tuvo facturas el mes anterior' : principal.b === 0 ? ', que no tuvo facturas este mes' : ''}.` : ''} Abajo está el detalle por ${quien}.`,
    table: {
      headers: [quien === 'cliente' ? 'Cliente' : 'Proveedor', lbl(prev), lbl(periodo), 'Diferencia'],
      rows: deltas.map((x) => [x.nombre, m(x.a), m(x.b), signo(x.d)]),
      exportName: `Variacion_${metrica}_${periodo}`,
    },
    chart: deltas.length > 1 ? { title: `${lbl(prev)} vs ${lbl(periodo)} por ${quien} (MXN)`, series1Label: lbl(prev), series2Label: lbl(periodo), data: deltas.map((x) => ({ label: x.nombre.slice(0, 16), valor: r2(x.a), valor2: r2(x.b) })) } : undefined,
    actions: [{ label: 'Abrir Dashboard', route: 'dashboard', preset: { periodo } }],
    followUps: [`Top 5 ${quien === 'cliente' ? 'clientes' : 'proveedores'} de ${MESES[mm - 1]}`, '¿Por qué subió el IVA?', 'Compara contra el mes anterior'],
  };
}
