/** Explicit opt-in: catalog credentials alone must not switch existing letters. */
export function usesRemoteLetters(): boolean {
  return process.env.NEXT_PUBLIC_LETTERS_STORAGE === 'supabase';
}

export function hasSupabaseLetterEnv(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim(),
  );
}

export const REMOTE_LETTER_CODE_MIN = 10;
