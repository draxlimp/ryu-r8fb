export type CloneStage = 'reading' | 'cleaning' | 'config' | 'roles' | 'channels' | 'emojis' | 'final';

export type ProgressEvent =
  | { type: 'stage'; stage: CloneStage; total?: number; label?: string }
  | { type: 'item'; stage: CloneStage; name: string; ok?: boolean; current?: number; total?: number }
  | { type: 'retry'; stage?: CloneStage; name?: string }
  | { type: 'stageComplete'; stage: CloneStage }
  | { type: 'status'; stage?: CloneStage; label: string };

type Handler = (event: ProgressEvent) => void;
let handler: Handler | null = null;

export function setProgressHandler(next: Handler | null) {
  handler = next;
}

export function emitProgress(event: ProgressEvent) {
  try {
    handler?.(event);
  } catch {
    // A interface nunca pode interromper a clonagem.
  }
}
