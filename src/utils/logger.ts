import { appendFileSync, existsSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';

const logFile = join(process.cwd(), 'logs', 'r8fb-clonner.log');

export function technicalLog(scope: string, error: unknown) {
  try {
    if (!existsSync(dirname(logFile))) mkdirSync(dirname(logFile), { recursive: true });
    const value = error as any;
    const message = value?.stack || value?.message || String(value);
    appendFileSync(logFile, `[${new Date().toISOString()}] [${scope}] ${message}\n\n`, 'utf8');
  } catch {
    // Nunca deixa falha de log afetar o clonner.
  }
}
