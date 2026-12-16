import type { Cfdi, EstatusSat, ListaEfosEntry } from '../../src/types/fiscal';

/**
 * Servicios PÚBLICOS del SAT (no requieren e.firma):
 *  1. Consulta de estatus de un CFDI (vigente / cancelado / en proceso de cancelación).
 *  2. Listado completo del artículo 69-B del CFF (EFOS).
 */

const CONSULTA_URL = 'https://consultaqr.facturaelectronica.sat.gob.mx/ConsultaCFDIService.svc';
const CONSULTA_ACTION = 'http://tempuri.org/IConsultaCFDIService/Consulta';
export const LISTA_69B_URL = 'http://omawww.sat.gob.mx/cifras_sat/Documents/Listado_Completo_69-B.csv';

export interface EstatusSatResultado {
  uuid: string;
  ok: boolean;
  estadoSat?: string; // Texto devuelto: "Vigente", "Cancelado", "No Encontrado"
  estatusCancelacion?: string;
  nuevoEstatus?: EstatusSat;
  error?: string;
}

function rfcParaExpresion(rfc: string): string {
  return rfc.trim().toUpperCase().replace(/&/g, '&amp;');
}

function leerEtiqueta(xml: string, tag: string): string {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${tag}>([^<]*)</(?:\\w+:)?${tag}>`));
  return m ? m[1].trim() : '';
}

/** Interpreta la respuesta SOAP del SAT. Exportada para pruebas. */
export function interpretarRespuestaEstatus(xml: string): {
  estado: string;
  estatusCancelacion: string;
  nuevoEstatus?: EstatusSat;
} {
  const estado = leerEtiqueta(xml, 'Estado');
  const estatusCancelacion = leerEtiqueta(xml, 'EstatusCancelacion');
  let nuevoEstatus: EstatusSat | undefined;
  if (/^cancelado/i.test(estado)) nuevoEstatus = 'cancelado';
  else if (/^vigente/i.test(estado)) nuevoEstatus = /en proceso/i.test(estatusCancelacion) ? 'en_cancelacion' : 'vigente';
  return { estado, estatusCancelacion, nuevoEstatus };
}

export async function consultarEstatusCfdi(c: Cfdi, timeoutMs = 15000): Promise<EstatusSatResultado> {
  const expresion =
    `?re=${rfcParaExpresion(c.rfc_emisor)}&rr=${rfcParaExpresion(c.rfc_receptor)}` +
    `&tt=${Number(c.total || 0).toFixed(6)}&id=${c.uuid.toUpperCase()}`;
  const body =
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:tem="http://tempuri.org/">' +
    '<soapenv:Header/><soapenv:Body><tem:Consulta>' +
    `<tem:expresionImpresa><![CDATA[${expresion}]]></tem:expresionImpresa>` +
    '</tem:Consulta></soapenv:Body></soapenv:Envelope>';

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(CONSULTA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: CONSULTA_ACTION },
      body,
      signal: ctrl.signal,
    });
    const txt = await res.text();
    if (!res.ok) return { uuid: c.uuid, ok: false, error: `HTTP ${res.status}` };
    const r = interpretarRespuestaEstatus(txt);
    return {
      uuid: c.uuid,
      ok: true,
      estadoSat: r.estado,
      estatusCancelacion: r.estatusCancelacion,
      nuevoEstatus: r.nuevoEstatus,
    };
  } catch (err) {
    return { uuid: c.uuid, ok: false, error: (err as Error).name === 'AbortError' ? 'Tiempo agotado' : (err as Error).message };
  } finally {
    clearTimeout(timer);
  }
}

/** Ejecuta consultas con un máximo de N en paralelo para no saturar al SAT. */
export async function consultarEstatusLote(cfdis: Cfdi[], paralelo = 4): Promise<EstatusSatResultado[]> {
  const out: EstatusSatResultado[] = new Array(cfdis.length);
  let i = 0;
  const worker = async () => {
    while (i < cfdis.length) {
      const idx = i++;
      out[idx] = await consultarEstatusCfdi(cfdis[idx]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(paralelo, cfdis.length) }, worker));
  return out;
}

// ---------------------------------------------------------------------------
// Lista 69-B
// ---------------------------------------------------------------------------
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (q && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else q = !q;
    } else if (ch === ',' && !q) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function normalizar(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Convierte el CSV oficial del SAT (Listado_Completo_69-B.csv) a la lista interna. */
export function parseLista69b(csv: string): ListaEfosEntry[] {
  const lines = csv.replace(/\r/g, '').split('\n');
  const headerIdx = lines.findIndex((l) => {
    const n = normalizar(l);
    return n.includes('rfc') && n.includes('situacion');
  });
  if (headerIdx < 0) throw new Error('El archivo no parece ser el listado 69-B del SAT (no se encontró la fila de encabezados).');
  const headers = parseCsvLine(lines[headerIdx]).map(normalizar);
  const iRfc = headers.findIndex((h) => h === 'rfc' || h.startsWith('rfc'));
  const iNombre = headers.findIndex((h) => h.includes('nombre'));
  const iSit = headers.findIndex((h) => h.includes('situacion'));
  const fechas = headers
    .map((h, i) => ({ h, i }))
    .filter((x) => x.h.includes('publicacion') && x.h.includes('dof'));

  const out = new Map<string, ListaEfosEntry>();
  for (const line of lines.slice(headerIdx + 1)) {
    if (!line.trim()) continue;
    const cols = parseCsvLine(line);
    const rfc = (cols[iRfc] || '').toUpperCase().replace(/\s/g, '');
    if (!/^[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}$/.test(rfc)) continue;
    const sit = normalizar(cols[iSit] || '');
    let situacion: ListaEfosEntry['situacion'];
    if (sit.includes('definitivo')) situacion = 'Definitivo';
    else if (sit.includes('presunto')) situacion = 'Presunto';
    else if (sit.includes('desvirtuado') || sit.includes('sentencia favorable')) situacion = 'Desvirtuado';
    else continue;
    // Fecha más reciente publicada en el DOF
    let fecha = '';
    for (const f of fechas) {
      const v = (cols[f.i] || '').trim();
      const m = v.match(/(\d{2})\/(\d{2})\/(\d{4})/);
      if (m) {
        const iso = `${m[3]}-${m[2]}-${m[1]}`;
        if (iso > fecha) fecha = iso;
      }
    }
    out.set(rfc, {
      rfc,
      razon_social: (cols[iNombre] || rfc).slice(0, 200),
      situacion,
      fecha_publicacion: fecha,
      supuesto: '69-B',
    });
  }
  return [...out.values()];
}

export async function descargarLista69b(timeoutMs = 60000): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(LISTA_69B_URL, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`El SAT respondió HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    // El SAT publica el archivo en Windows-1252
    return new TextDecoder('windows-1252').decode(buf);
  } finally {
    clearTimeout(timer);
  }
}
