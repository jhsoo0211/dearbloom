import { LetterStoreError } from './store';

export interface LetterAuthClient {
  getSession(): Promise<{ data: { session: unknown }; error: unknown }>;
  signInAnonymously(): Promise<{ data: { session: unknown }; error: unknown }>;
}

/**
 * 세션이 이미 있는지만 본다 — **로그인을 만들지 않는다.**
 * 편지 화면을 구경만 한 사람에게까지 익명 사용자를 만들면, 같은 와이파이를 쓰는 사람들의
 * 시간당 로그인 한도를 다 써 버려 정작 편지를 열 사람이 막힌다.
 */
export async function hasLetterSession(auth: LetterAuthClient): Promise<boolean> {
  try {
    const current = await auth.getSession();
    if (current.error) throw new Error('session unavailable');
    return Boolean(current.data.session);
  } catch {
    throw new LetterStoreError('편지를 연결하지 못했어요. 잠시 뒤에 다시 시도해 주세요.');
  }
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
