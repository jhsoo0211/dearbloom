import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLetterSession, hasLetterSession } from '@/lib/letters/session';
import { createLetterStore } from '@/lib/letters/supabase-store';

afterEach(() => vi.unstubAllEnvs());

describe('remote letter sessions', () => {
  it('reuses the owner session without creating a new identity', async () => {
    const auth = {
      getSession: vi.fn().mockResolvedValue({ data: { session: { user: 'owner' } }, error: null }),
      signInAnonymously: vi.fn(),
    };
    await createLetterSession(auth)();
    expect(auth.signInAnonymously).not.toHaveBeenCalled();
  });

  it('coalesces simultaneous reads into one sign-in', async () => {
    const auth = {
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      signInAnonymously: vi.fn().mockResolvedValue({ data: { session: { user: 'owner' } }, error: null }),
    };
    const ensure = createLetterSession(auth);
    await Promise.all([ensure(), ensure(), ensure()]);
    expect(auth.signInAnonymously).toHaveBeenCalledTimes(1);
  });

  it('checks for a session without ever creating one', async () => {
    const auth = {
      getSession: vi.fn()
        .mockResolvedValueOnce({ data: { session: null }, error: null })
        .mockResolvedValueOnce({ data: { session: { user: 'owner' } }, error: null })
        .mockRejectedValueOnce(new Error('private provider error')),
      signInAnonymously: vi.fn(),
    };
    expect(await hasLetterSession(auth)).toBe(false);
    expect(await hasLetterSession(auth)).toBe(true);
    await expect(hasLetterSession(auth)).rejects.toThrow('편지를 연결하지 못했어요');
    expect(auth.signInAnonymously).not.toHaveBeenCalled();
  });

  it('sanitizes failures and permits retry', async () => {
    const auth = {
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      signInAnonymously: vi.fn()
        .mockRejectedValueOnce(new Error('private provider error'))
        .mockResolvedValueOnce({ data: { session: { user: 'owner' } }, error: null }),
    };
    const ensure = createLetterSession(auth);
    await expect(ensure()).rejects.toThrow('편지를 연결하지 못했어요');
    await expect(ensure()).resolves.toBeUndefined();
  });

  it('does not silently save locally when remote mode lacks credentials', async () => {
    vi.stubEnv('NEXT_PUBLIC_LETTERS_STORAGE', 'supabase');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
    const store = createLetterStore();
    expect(store.revealCode).toBeUndefined();
    await expect(store.findByCode('ABCD234567')).rejects.toThrow('연결하는 중');
    await expect(store.list()).rejects.toThrow('연결하는 중');
  });
});
