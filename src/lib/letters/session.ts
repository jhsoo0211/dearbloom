import { LetterStoreError } from './store';

export interface LetterAuthClient {
  getSession(): Promise<{ data: { session: unknown }; error: unknown }>;
  signInAnonymously(): Promise<{ data: { session: unknown }; error: unknown }>;
}

/** One in-flight sign-in per browser client; a failed request can be retried. */
export function createLetterSession(auth: LetterAuthClient) {
  let pending: Promise<void> | undefined;
  return function ensureSession(): Promise<void> {
    pending ??= (async () => {
      const current = await auth.getSession();
      if (current.error) throw new Error('session unavailable');
      if (current.data.session) return;
      const signedIn = await auth.signInAnonymously();
      if (signedIn.error || !signedIn.data.session) throw new Error('sign-in unavailable');
    })().catch(() => {
      throw new LetterStoreError('편지를 연결하지 못했어요. 잠시 뒤에 다시 시도해 주세요.');
    }).finally(() => { pending = undefined; });
    return pending;
  };
}
