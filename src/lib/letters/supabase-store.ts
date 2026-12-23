/** Supabase letters. RPCs validate codes and permissions; provider errors never expose payloads. */
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { hasSupabaseLetterEnv, usesRemoteLetters } from './config';
import { createLetterSession, hasLetterSession } from './session';
export { hasSupabaseLetterEnv } from './config';

import {
  LetterNotFoundError,
  LetterStoreError,
  createLocalLetterStore,
  type LetterStore,
  type SaveLetterInput,
  type SavedLetter,
} from './store';
import {
  letterCodeSchema,
  letterContentSchema,
  letterSchema,
  type Letter,
} from './types';

export const LETTERS_TABLE = 'letters';

export const OPEN_LETTER_RPC = 'open_letter';

export const SAVE_LETTER_RPC = 'save_letter';

export const LETTER_COLUMNS = 'id, payload, created_at, updated_at';

export class LetterRemoteError extends LetterStoreError {
  readonly code: string | null;

  constructor(code: string | null = null) {
    super('편지를 서버와 주고받지 못했어요. 잠시 뒤에 다시 해 주시겠어요?');
    this.name = 'LetterRemoteError';
    this.code = code;
  }
}

export interface SupabaseErrorLike {
  message: string;
  code?: string | null;
}

export interface SupabaseResponse<T = unknown> {
  data: T;
  error: SupabaseErrorLike | null;
}

export interface LetterQueryBuilder extends PromiseLike<SupabaseResponse> {
  select(columns: string): LetterQueryBuilder;
  eq(column: string, value: string): LetterQueryBuilder;
  order(column: string, options: { ascending: boolean }): LetterQueryBuilder;
  maybeSingle(): PromiseLike<SupabaseResponse>;
}

export interface LetterTableClient {
  select(columns: string): LetterQueryBuilder;
  delete(): LetterQueryBuilder;
}

export interface SupabaseLetterClient {
  from(table: string): LetterTableClient;
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<SupabaseResponse>;
}

export function createSupabaseLetterClient(url: string, anonKey: string): SupabaseLetterClient {
  const client = createClient(url, anonKey);
  return client as unknown as SupabaseLetterClient;
}

const letterRowSchema = z.object({
  id: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
  created_at: z.string(),
  updated_at: z.string().nullish(),
});

/** `save_letter` 가 번호를 새로 만들었을 때만 채워 보내는 칸. */
const issuedCodeSchema = z.object({ code: letterCodeSchema.nullish() });

function toLetter(row: unknown): Letter | null {
  const parsedRow = letterRowSchema.safeParse(row);
  if (!parsedRow.success) return null;

  const { id, payload, created_at: createdAt, updated_at: updatedAt } = parsedRow.data;
  const parsed = letterSchema.safeParse({
    ...payload,
    id,
    createdAt,
    // open_letter 는 수정 시각을 돌려주지 않는다 — 그때는 쓴 시각으로 세운다.
    updatedAt: updatedAt ?? createdAt,
  });
  return parsed.success ? parsed.data : null;
}

function firstRow(data: unknown): unknown {
  if (Array.isArray(data)) return data.length > 0 ? data[0] : null;
  return data ?? null;
}

function toRows(data: unknown): unknown[] {
  return Array.isArray(data) ? data : [];
}

function raise(error: SupabaseErrorLike): never {
  throw new LetterRemoteError(error.code ?? null);
}

export function createSupabaseLetterStore(
  client: SupabaseLetterClient,
  ensureSession: () => Promise<void> = async () => {},
  hasSession: () => Promise<boolean> = async () => true,
): LetterStore {
  return {
    async list(): Promise<Letter[]> {
      // 세션이 없으면 내 편지도 없다. 목록을 보려고 로그인을 만들지 않는다.
      if (!(await hasSession())) return [];
      // RLS 가 소유자 행으로 좁힌다(0009 §1).
      const { data, error } = await client
        .from(LETTERS_TABLE)
        .select(LETTER_COLUMNS)
        .order('updated_at', { ascending: false })
        .order('created_at', { ascending: false });
      if (error) raise(error);

      const letters: Letter[] = [];
      for (const row of toRows(data)) {
        const letter = toLetter(row);
        if (letter) letters.push(letter);
      }
      return letters;
    },

    async get(id: string): Promise<Letter | null> {
      if (!(await hasSession())) return null;
      const { data, error } = await client
        .from(LETTERS_TABLE)
        .select(LETTER_COLUMNS)
        .eq('id', id)
        .maybeSingle();
      if (error) raise(error);
      return data ? toLetter(data) : null;
    },

    async save(input: SaveLetterInput): Promise<SavedLetter> {
      // 화면이 이미 한 번 검증하지만 여기서도 한다 — 저장소를 지난 값은 다음에 그대로
      // 화면으로 돌아 나온다(localStorage 어댑터와 같은 이유).
      const content = letterContentSchema.parse({
        recipientName: input.recipientName,
        title: input.title,
        body: input.body,
        flowerId: input.flowerId,
        theme: input.theme,
        signature: input.signature,
      });
      // 번호는 넘기지 않는다. **서버가 만들고**, 새로 만든 때에만 한 번 돌려준다.
      await ensureSession();
      const { data, error } = await client.rpc(SAVE_LETTER_RPC, {
        p_id: input.id ?? null,
        p_payload: content,
        p_new_code: input.newCode ?? false,
      });

      if (error) {
        if (error.code === 'P0001') throw new LetterStoreError('간직할 수 있는 편지가 가득 찼어요. 이전 편지를 정리해 주세요.');
        raise(error);
      }

      const row = firstRow(data);
      // 0행 = 고쳐 쓰려던 편지가 없거나 내 것이 아니다(RLS 가 남의 편지를 안 보여 준다).
      if (!row) {
        if (input.id) throw new LetterNotFoundError();
        throw new LetterRemoteError(null);
      }

      const letter = toLetter(row);
      const issued = issuedCodeSchema.safeParse(row);
      if (!letter || !issued.success) throw new LetterRemoteError(null);
      const { code } = issued.data;
      // 새 편지인데 번호가 오지 않았다면 열 길이 없는 편지다 — 성공이라고 말하지 않는다.
      if (!code && (!input.id || input.newCode)) throw new LetterRemoteError(null);
      return code ? { ...letter, code } : letter;
    },

    async remove(id: string): Promise<boolean> {
      if (!(await hasSession())) return false;
      // `select('id')` 를 붙여야 "정말 지워졌는지" 를 알 수 있다 — 붙이지 않으면
      // 남의 편지를 지우려다 RLS 에 막힌 것과 성공이 같은 응답으로 온다.
      const { data, error } = await client
        .from(LETTERS_TABLE)
        .delete()
        .eq('id', id)
        .select('id');
      if (error) raise(error);
      return toRows(data).length > 0;
    },

    async findByCode(code: string): Promise<Letter | null> {
      // 형식이 어긋난 번호는 **던지지 않고 못 찾은 것으로 답한다**(로컬 어댑터와 같은
      // 규칙). 서버를 부르지도 않는다 — 틀린 모양에 서버 CPU 를 쓰지 않는다.
      const parsed = letterCodeSchema.safeParse(code);
      if (!parsed.success) return null;

      await ensureSession();
      const { data, error } = await client.rpc(OPEN_LETTER_RPC, { p_code: parsed.data });
      if (error) raise(error);

      const row = firstRow(data);
      if (row && typeof row === 'object' && 'status' in row && row.status === 'rate_limited') {
        throw new LetterStoreError('편지 번호를 여러 번 확인했어요. 10분 뒤에 다시 시도해 주세요.');
      }
      return row ? toLetter(row) : null;
    },
  };
}

let remoteStore: LetterStore | undefined;

export function createLetterStore(): LetterStore {
  if (!usesRemoteLetters()) return createLocalLetterStore();
  if (!hasSupabaseLetterEnv()) {
    const unavailable = async (): Promise<never> => {
      throw new LetterStoreError('편지를 연결하는 중이에요. 잠시 뒤에 다시 찾아와 주세요.');
    };
    return { list: unavailable, get: unavailable, save: unavailable, remove: unavailable, findByCode: unavailable };
  }
  if (!remoteStore) {
    const client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!.trim(),
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim(),
    );
    remoteStore = createSupabaseLetterStore(
      client as unknown as SupabaseLetterClient,
      createLetterSession(client.auth),
      () => hasLetterSession(client.auth),
    );
  }
  return remoteStore;
}
