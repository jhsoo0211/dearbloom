import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// Runs the actual migrations in local PostgreSQL WASM. Auth identity is simulated;
// this does not verify hosted Supabase Auth, PostgREST or provider configuration.
const db = new PGlite({ extensions: { pgcrypto } });
const owner = '00000000-0000-4000-8000-000000000001';
const reader = '00000000-0000-4000-8000-000000000002';
const content = { recipientName: '친구', body: '고마워요.', signature: '보낸이', flowerId: 'freesia', theme: 'gold' };
const code = 'FLOWER2345';

async function identity(uid: string) {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid]);
  await db.exec('set role authenticated');
}
async function save(id: string | null = null, number = code, payload = content) {
  return db.query<{ id: string }>('select * from public.save_letter($1, $2, $3::jsonb)', [id, number, JSON.stringify(payload)]);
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
    const saved = await save();
    await identity(reader);
    expect((await db.query('select id, payload from public.letters')).rows).toEqual([]);
    await expect(db.query('select code_hash from public.letters')).rejects.toMatchObject({ code: '42501' });
    expect((await open(` ${code.toLowerCase()} `)).rows[0]).toMatchObject({
      id: saved.rows[0].id, payload: content, status: 'opened',
    });
    expect((await open('WRONG23456')).rows).toEqual([]);
  });

  it('blocks raw writes and allows only the owner to update or delete', async () => {
    const saved = await save();
    const id = saved.rows[0].id;
    await expect(db.query("update public.letters set payload = '{}'::jsonb")).rejects.toMatchObject({ code: '42501' });
    await identity(reader);
    expect((await save(id, 'OTHER23456')).rows).toEqual([]);
    expect((await db.query('delete from public.letters where id = $1 returning id', [id])).rows).toEqual([]);
    await identity(owner);
    expect((await save(id, 'CHANGE2345', { ...content, body: '수정했어요.' })).rows).toHaveLength(1);
    expect((await open(code)).rows).toEqual([]);
    expect((await open('CHANGE2345')).rows[0].payload.body).toBe('수정했어요.');
    await db.query('delete from public.letters where id = $1', [id]);
    expect((await open('CHANGE2345')).rows).toEqual([]);
  });

  it('rejects duplicate numbers, short numbers and invalid payloads at the DB boundary', async () => {
    await save();
    await identity(reader);
    await expect(save()).rejects.toMatchObject({ code: '23505' });
    await expect(save(null, '1234')).rejects.toMatchObject({ code: '22023' });
    await expect(save(null, 'OTHER23456', { ...content, body: 'x'.repeat(1001) })).rejects.toMatchObject({ code: '22023' });
  });

  it('persists failed attempts, throttles subsequent calls and resets after the window', async () => {
    await save();
    await identity(reader);
    for (let i = 0; i < 10; i++) expect((await open('WRONG23456')).rows).toEqual([]);
    expect((await open(code)).rows[0]).toMatchObject({ status: 'rate_limited', payload: null });
    await db.exec("reset role; update public.letter_open_limits set window_started = now() - interval '11 minutes'");
    await identity(reader);
    expect((await open(code)).rows[0].status).toBe('opened');
  });

  it('does not expose expired letters or allow unauthenticated RPC access', async () => {
    await save();
    await db.exec("reset role; update public.letters set expires_at = now() - interval '1 minute'");
    await identity(reader);
    expect((await open(code)).rows).toEqual([]);
    await db.exec('set role anon');
    await expect(open(code)).rejects.toMatchObject({ code: '42501' });
    await expect(save()).rejects.toMatchObject({ code: '42501' });
  });

  it('keeps legacy bcrypt letters readable and rejects reusing their number', async () => {
    await db.exec('reset role');
    await db.query(`insert into public.letters (owner_uid, code_hash, payload)
      values ($1, extensions.crypt($2, extensions.gen_salt('bf')), $3::jsonb)`, [owner, code, JSON.stringify(content)]);
    await identity(reader);
    expect((await open(code)).rows[0].payload).toEqual(content);
    await expect(save()).rejects.toMatchObject({ code: '23505' });
  });
});
