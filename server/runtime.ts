import os from 'node:os';
import path from 'node:path';

/**
 * Dónde corre el servidor.
 *  - PC (vite preview / npm run start:lan): datos en server/data, como siempre.
 *  - Vercel (variable VERCEL=1): el disco es de solo lectura salvo /tmp y se borra en cada arranque,
 *    así que server/data vive en /tmp como caché y la fuente de verdad es Supabase (obligatorio).
 */
export const IS_SERVERLESS = Boolean(process.env.VERCEL);

export const DATA_DIR = IS_SERVERLESS
  ? path.join(os.tmpdir(), 'fiscal-data')
  : path.resolve(process.cwd(), 'server', 'data');
