export class FirestoreOfflineError extends Error {
  readonly isOffline = true;
  constructor(message = 'Failed to get document because the client is offline.') {
    super(message);
    this.name = 'FirestoreOfflineError';
  }
}

export function isFirestoreOfflineError(error: unknown): boolean {
  if (error instanceof FirestoreOfflineError) return true;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '').toLowerCase()
      : '';
  if (code === 'unavailable') return true;
  const message = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  if (message.includes('missing or insufficient permissions') || code === 'permission-denied') {
    return false;
  }
  return (
    message.includes('the client is offline') ||
    message.includes('client is offline') ||
    message.includes('failed to get document because the client is offline') ||
    message.includes('network-request-failed')
  );
}
