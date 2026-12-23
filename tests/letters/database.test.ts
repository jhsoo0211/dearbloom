import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LETTER_CODE_ALPHABET, letterCodeSchema } from '@/lib/letters/types';

// Runs the actual migrations in local PostgreSQL WASM. Auth identity is simulated;
// this does not verify hosted Supabase Auth, PostgREST or provider configuration.
const db = new PGlite({ extensions: { pgcrypto } });
const owner = '00000000-0000-4000-8000-000000000001';
const reader = '00000000-0000-4000-8000-000000000002';
const content = { recipientName: '친구', body: '고마워요.', signature: '보낸이', flowerId: 'freesia', theme: 'gold' };
const legacyCode = 'FLOWER2345';

async function identity(uid: string) {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid]);
  await db.exec('set role authenticated');
}
async function save(id: string | null = null, payload: Record<string, string> = content, newCode = false) {
  return db.query<{ id: string; code: string | null }>(
    'select * from public.save_letter($1, $2::jsonb, $3)', [id, JSON.stringify(payload), newCode],
  );
}
/** 새 편지 한 통 — 서버가 만든 번호까지 받아 온다. */
async function create() {
  const { id, code } = (await save()).rows[0];
  if (!code) throw new Error('새 편지에 번호가 없다');
  return { id, code };
}
async function open(number: string) {
  return db.query<{ id: string; payload: typeof content; status: string }>('select * from public.open_letter($1)', [number]);
}

beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema extensions;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema public, auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
  `);
  for (const name of ['0009_letters.sql', '0014_letters_live.sql']) {
    await db.exec(readFileSync(`db/migrations/${name}`, 'utf8'));
  }
  await db.query('insert into auth.users values ($1), ($2)', [owner, reader]);
}, 30_000);

beforeEach(async () => {
  await db.exec('reset role; truncate public.letters, public.letter_open_limits');
  await identity(owner);
});
afterAll(async () => { await db.close(); });

describe('letter database access', () => {
  it('opens a saved letter from another identity, without listing it or its hash', async () => {
    const { id, code } = await create();
    await identity(reader);
    expect((await db.query('select id, payload from public.letters')).rows).toEqual([]);
    await expect(db.query('select code_hash from public.letters')).rejects.toMatchObject({ code: '42501' });
    expect((await open(` ${code.toLowerCase()} `)).rows[0]).toMatchObject({ id, payload: content, status: 'opened' });
    expect((await open('WRONG23456')).rows).toEqual([]);
  });

  it('issues codes on the server in the app format, and never the same one twice', async () => {
    const codes = [];
    for (let i = 0; i < 40; i++) codes.push((await create()).code);
    for (const code of codes) {
      expect(code).toMatch(new RegExp(`^[${LETTER_CODE_ALPHABET}]{10}$`));
      expect(letterCodeSchema.parse(code)).toBe(code);
    }
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('gives callers no way to probe a code while saving', async () => {
    const { id, code } = await create();
    // 번호를 받는 옛 모양의 함수가 남아 있으면 "이미 쓰는 번호" 답이 그대로 새어 나온다.
    const doors = await db.query<{ args: string }>(
      "select pg_get_function_identity_arguments(oid) as args from pg_proc where proname = 'save_letter'",
    );
    expect(doors.rows).toEqual([{ args: 'p_id uuid, p_payload jsonb, p_new_code boolean' }]);
    await expect(db.query('select public.new_letter_code()')).rejects.toMatchObject({ code: '42501' });
    // 본문에 번호를 끼워 보내도 저장되지 않고, 답에도 나오지 않는다.
    const edited = (await save(id, { ...content, code: 'MYCHOICE22' })).rows[0];
    expect(edited).toMatchObject({ code: null, payload: content });
    expect((await open('MYCHOICE22')).rows).toEqual([]);
    expect((await open(code)).rows[0].id).toBe(id);
  });

  it('keeps the code when editing and replaces it only when asked', async () => {
    const { id, code } = await create();
    expect((await save(id, { ...content, body: '수정했어요.' })).rows[0].code).toBeNull();
    expect((await open(code)).rows[0].payload.body).toBe('수정했어요.');

    const renewed = (await save(id, content, true)).rows[0].code;
    expect(renewed).toMatch(/^[A-Z0-9]{10}$/);
    expect(renewed).not.toBe(code);
    expect((await open(code)).rows).toEqual([]);
    expect((await open(renewed ?? '')).rows[0].id).toBe(id);
  });

  it('blocks raw writes and allows only the owner to update or delete', async () => {
    const { id, code } = await create();
    await expect(db.query("update public.letters set payload = '{}'::jsonb")).rejects.toMatchObject({ code: '42501' });
    await identity(reader);
    expect((await save(id, { ...content, body: '남의 편지' })).rows).toEqual([]);
    expect((await save(id, content, true)).rows).toEqual([]);
    expect((await db.query('delete from public.letters where id = $1 returning id', [id])).rows).toEqual([]);
    expect((await open(code)).rows[0].payload).toEqual(content);
    await identity(owner);
    await db.query('delete from public.letters where id = $1', [id]);
    expect((await open(code)).rows).toEqual([]);
  });

  it('rejects invalid payloads at the DB boundary', async () => {
    await expect(save(null, { ...content, body: 'x'.repeat(1001) })).rejects.toMatchObject({ code: '22023' });
    await expect(save(null, { ...content, signature: ' ' })).rejects.toMatchObject({ code: '22023' });
  });

  it('persists failed attempts, throttles subsequent calls and resets after the window', async () => {
    const { code } = await create();
    await identity(reader);
    for (let i = 0; i < 10; i++) expect((await open('WRONG23456')).rows).toEqual([]);
    expect((await open(code)).rows[0]).toMatchObject({ status: 'rate_limited', payload: null });
    await db.exec("reset role; update public.letter_open_limits set window_started = now() - interval '11 minutes'");
    await identity(reader);
    expect((await open(code)).rows[0].status).toBe('opened');
  });

  it('does not expose expired letters or allow unauthenticated RPC access', async () => {
    const { code } = await create();
    await db.exec("reset role; update public.letters set expires_at = now() - interval '1 minute'");
    await identity(reader);
    expect((await open(code)).rows).toEqual([]);
    await db.exec('set role anon');
    await expect(open(code)).rejects.toMatchObject({ code: '42501' });
    await expect(save()).rejects.toMatchObject({ code: '42501' });
  });

  it('keeps legacy bcrypt letters readable', async () => {
    await db.exec('reset role');
    await db.query(`insert into public.letters (owner_uid, code_hash, payload)
      values ($1, extensions.crypt($2, extensions.gen_salt('bf')), $3::jsonb)`, [owner, legacyCode, JSON.stringify(content)]);
    await identity(reader);
    expect((await open(legacyCode)).rows[0].payload).toEqual(content);
  });
});
