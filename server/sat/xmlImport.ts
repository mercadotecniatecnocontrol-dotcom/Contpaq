import fs from 'node:fs';
import path from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import type { Cfdi, CfdiConcepto, CfdiPago, CfdiRelacion, Empresa } from '../../src/types/fiscal';
import { parseCfdiXml, setXmlParserFactory } from '../../src/utils/xmlParser';
import { fetchRemoteXml, queueXmlDeleteEmpresa, queueXmlPush } from '../storage/supabaseSync';

/**
 * El servidor lee cada XML por su cuenta: nunca confía en importes ya "leídos" por el navegador.
 * También guarda el XML ORIGINAL timbrado (con sello del SAT) para poder descargarlo tal cual.
 */

import { DATA_DIR } from '../runtime';
const XML_DIR = path.join(DATA_DIR, 'xml');
const UUID_RE = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_XML_CHARS = 2 * 1024 * 1024;

setXmlParserFactory(
  () =>
    new DOMParser({
      errorHandler: {
        warning: () => undefined,
        error: (msg: string) => {
          throw new Error(msg);
        },
        fatalError: (msg: string) => {
          throw new Error(msg);
        },
      },
    }) as unknown as { parseFromString(text: string, type: string): Document },
);

export interface ServerParsedItem {
  cfdi: Cfdi;
  conceptos: CfdiConcepto[];
  relaciones: CfdiRelacion[];
  pagos: CfdiPago[];
  xml: string;
}

export interface ServerParseSummary {
  items: ServerParsedItem[];
  rechazados: Array<{ archivo: string; motivo: string }>;
}

export function parseXmlBatchOnServer(
  empresa: Empresa,
  existingUuids: Set<string>,
  entries: Array<{ name?: string; xml?: string }>,
): ServerParseSummary {
  const seen = new Set(Array.from(existingUuids, (u) => u.toUpperCase()));
  const items: ServerParsedItem[] = [];
  const rechazados: ServerParseSummary['rechazados'] = [];

  for (const entry of entries) {
    const archivo = String(entry?.name || 'archivo.xml').slice(0, 120);
    const xml = typeof entry?.xml === 'string' ? entry.xml : '';
    if (!xml || xml.length > MAX_XML_CHARS) {
      rechazados.push({ archivo, motivo: 'XML vacío o demasiado grande.' });
      continue;
    }
    const parsed = parseCfdiXml(xml, empresa, seen);
    if (!parsed.ok || !parsed.cfdi) {
      rechazados.push({ archivo, motivo: parsed.error || 'XML inválido.' });
      continue;
    }
    const uuid = parsed.cfdi.uuid.trim().toUpperCase();
    if (!UUID_RE.test(uuid)) {
      rechazados.push({ archivo, motivo: 'UUID con formato inválido.' });
      continue;
    }
    seen.add(uuid);
    items.push({
      cfdi: { ...parsed.cfdi, uuid, empresa_id: empresa.id, xml_path: xmlRelativePath(empresa.id, uuid) },
      conceptos: (parsed.conceptos || []).map((c) => ({ ...c, uuid })),
      relaciones: parsed.relaciones || [],
      pagos: parsed.pagos || [],
      xml,
    });
  }
  return { items, rechazados };
}

function xmlRelativePath(empresaId: string, uuid: string): string {
  return `xml/${empresaId}/${uuid}.xml`;
}

function xmlAbsolutePath(empresaId: string, uuid: string): string | null {
  const up = uuid.trim().toUpperCase();
  if (!SAFE_ID_RE.test(empresaId) || !UUID_RE.test(up)) return null;
  return path.join(XML_DIR, empresaId, `${up}.xml`);
}

/** Guarda el XML original tal como llegó (sin reformatear, para conservar la validez del sello). */
export function storeOriginalXml(empresaId: string, uuid: string, xml: string): void {
  const abs = xmlAbsolutePath(empresaId, uuid);
  if (!abs) return;
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (!fs.existsSync(abs)) {
    fs.writeFileSync(abs, xml, { encoding: 'utf-8', mode: 0o600 });
    queueXmlPush(empresaId, uuid.trim().toUpperCase(), xml);
  }
}

export function readOriginalXml(empresaId: string, uuid: string): string | null {
  const abs = xmlAbsolutePath(empresaId, uuid);
  if (!abs || !fs.existsSync(abs)) return null;
  return fs.readFileSync(abs, 'utf-8');
}

/** Igual que readOriginalXml, pero si no está en esta PC lo baja de Supabase y lo guarda. */
export async function readOriginalXmlAsync(empresaId: string, uuid: string): Promise<string | null> {
  const local = readOriginalXml(empresaId, uuid);
  if (local) return local;
  const abs = xmlAbsolutePath(empresaId, uuid);
  if (!abs) return null;
  const remote = await fetchRemoteXml(empresaId, uuid.trim().toUpperCase());
  if (remote) {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, remote, { encoding: 'utf-8', mode: 0o600 });
  }
  return remote;
}

export function deleteEmpresaXmls(empresaId: string): void {
  if (!SAFE_ID_RE.test(empresaId)) return;
  const dir = path.join(XML_DIR, empresaId);
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  queueXmlDeleteEmpresa(empresaId);
}
