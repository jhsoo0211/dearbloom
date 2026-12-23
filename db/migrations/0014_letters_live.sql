-- Apply after 0009_letters.sql. No example or personal letters are inserted.
begin;

-- Existing bcrypt rows remain readable. New long codes use an indexed digest;
-- authenticated clients cannot read hashes or bypass the save RPC.
create unique index if not exists letters_code_unique on public.letters (code_hash);
revoke all on public.letters from anon, authenticated;
grant select (id, payload, created_at, updated_at), delete on public.letters to authenticated;

create table public.letter_open_limits (
  actor_uid uuid primary key references auth.users(id) on delete cascade,
  window_started timestamptz not null default now(),
  attempts integer not null default 0
);
alter table public.letter_open_limits enable row level security;
revoke all on public.letter_open_limits from anon, authenticated;

-- 31^10 (about 8.2e14) codes. Same alphabet as LETTER_CODE_ALPHABET in the app.
-- Bytes >= 248 are discarded so every letter is equally likely (248 = 31 * 8).
create or replace function public.new_letter_code()
returns text language plpgsql volatile set search_path = '' as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text := '';
  v_byte integer;
begin
  while length(v_code) < 10 loop
    v_byte := get_byte(extensions.gen_random_bytes(1), 0);
    if v_byte < 248 then
      v_code := v_code || substr(v_alphabet, v_byte % 31 + 1, 1);
    end if;
  end loop;
  return v_code;
end;
$$;
revoke all on function public.new_letter_code() from public, anon, authenticated;

-- The caller never supplies a code. If it could, "this code is taken" would tell
-- anyone which codes open someone else's letter. Collisions are retried here and
-- never reported. The plaintext code is returned once, only when it was issued.
--   p_id null                     new letter, new code
--   p_id set, p_new_code false    edit, code unchanged (code column is null)
--   p_id set, p_new_code true     edit, new code; the old one stops working
drop function if exists public.save_letter(uuid, text, jsonb);
create or replace function public.save_letter(p_id uuid, p_payload jsonb, p_new_code boolean default false)
returns table (id uuid, payload jsonb, created_at timestamptz, updated_at timestamptz, code text)
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_code text;
  v_hash text;
  v_id uuid;
  v_field text;
begin
  if v_owner is null then raise insufficient_privilege; end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid payload' using errcode = '22023';
  end if;
  foreach v_field in array array['recipientName','body','signature','flowerId','theme'] loop
    if jsonb_typeof(p_payload -> v_field) is distinct from 'string'
       or length(btrim(p_payload ->> v_field)) = 0 then
      raise exception 'invalid payload' using errcode = '22023';
    end if;
  end loop;
  if length(p_payload ->> 'recipientName') > 20
     or length(p_payload ->> 'signature') > 20
     or length(p_payload ->> 'body') > 1000
     or length(p_payload ->> 'flowerId') > 100
     or (p_payload ? 'title' and (jsonb_typeof(p_payload -> 'title') <> 'string'
         or length(p_payload ->> 'title') > 30))
     or p_payload ->> 'theme' not in ('forest','ivory','gold','wine','dusk') then
    raise exception 'invalid payload' using errcode = '22023';
  end if;
  -- Only the documented fields reach storage, even via a direct REST request.
  p_payload := jsonb_strip_nulls(jsonb_build_object(
    'recipientName', btrim(p_payload ->> 'recipientName'),
    'title', nullif(btrim(p_payload ->> 'title'), ''),
    'body', btrim(p_payload ->> 'body'), 'signature', btrim(p_payload ->> 'signature'),
    'flowerId', btrim(p_payload ->> 'flowerId'), 'theme', p_payload ->> 'theme'
  ));
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 14));
  if p_id is not null and not exists (
    select 1 from public.letters l where l.id = p_id and l.owner_uid = v_owner
  ) then return; end if;
  if p_id is null and (select count(*) from public.letters l where l.owner_uid = v_owner) >= 50 then
    raise exception 'letter limit' using errcode = 'P0001';
  end if;
  if p_id is not null and not coalesce(p_new_code, false) then
    update public.letters l set payload = p_payload
    where l.id = p_id and l.owner_uid = v_owner returning l.id into v_id;
  else
    for v_attempt in 1..5 loop
      v_code := public.new_letter_code();
      v_hash := encode(sha256(convert_to(v_code, 'UTF8')), 'hex');
      -- Legacy bcrypt codes were never indexed by their normalized value.
      continue when exists (select 1 from public.letters l
        where l.code_hash like '$2%' and l.code_hash = extensions.crypt(v_code, l.code_hash));
      begin
        if p_id is null then
          insert into public.letters (owner_uid, code_hash, payload)
          values (v_owner, v_hash, p_payload) returning letters.id into v_id;
        else
          update public.letters l set code_hash = v_hash, payload = p_payload
          where l.id = p_id and l.owner_uid = v_owner returning l.id into v_id;
        end if;
        exit;
      exception when unique_violation then
        v_id := null;
      end;
    end loop;
    if v_id is null then raise exception 'code unavailable' using errcode = '55000'; end if;
  end if;
  return query select l.id, l.payload, l.created_at, l.updated_at, v_code
    from public.letters l where l.id = v_id;
end;
$$;
revoke all on function public.save_letter(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.save_letter(uuid, jsonb, boolean) to authenticated;

-- Replace the previously unthrottled public entry point, including its grants.
drop function public.open_letter(text);
create function public.open_letter(p_code text)
returns table (id uuid, payload jsonb, created_at timestamptz, updated_at timestamptz, status text)
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_code text := upper(btrim(p_code));
  v_limit public.letter_open_limits%rowtype;
  v_row public.letters%rowtype;
begin
  if v_owner is null then raise insufficient_privilege; end if;
  insert into public.letter_open_limits (actor_uid) values (v_owner) on conflict do nothing;
  select * into v_limit from public.letter_open_limits where actor_uid = v_owner for update;
  if v_limit.window_started <= now() - interval '10 minutes' then
    update public.letter_open_limits set window_started = now(), attempts = 0 where actor_uid = v_owner;
    v_limit.attempts := 0;
  end if;
  if v_limit.attempts >= 10 then
    -- Return, do not raise: an exception would roll back the attempt counter.
    status := 'rate_limited'; return next; return;
  end if;
  update public.letter_open_limits set attempts = attempts + 1 where actor_uid = v_owner;
  if v_code is null or v_code !~ '^[A-Z0-9]{4,12}$' then return; end if;
  select * into v_row from public.letters l
    where l.code_hash = encode(sha256(convert_to(v_code, 'UTF8')), 'hex')
      and (l.expires_at is null or l.expires_at > now());
  if not found then
    select * into v_row from public.letters l
      where l.code_hash like '$2%' and l.code_hash = extensions.crypt(v_code, l.code_hash)
        and (l.expires_at is null or l.expires_at > now()) limit 1;
  end if;
  if not found then return; end if;
  update public.letters l set opened_at = coalesce(l.opened_at, now()) where l.id = v_row.id;
  id := v_row.id; payload := v_row.payload; created_at := v_row.created_at;
  updated_at := v_row.updated_at; status := 'opened'; return next;
end;
$$;
revoke all on function public.open_letter(text) from public, anon, authenticated;
grant execute on function public.open_letter(text) to authenticated;
commit;
