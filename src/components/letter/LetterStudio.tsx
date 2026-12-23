'use client';

/** 편지 번호로 열고 저장한다. 저장 위치 안내는 선택된 저장소에 맞춘다. */

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';

import {
  LETTER_LIMITS,
  createLetterCode,
  letterCodeSchema,
  letterContentSchema,
  type Letter,
  type LetterTheme,
} from '@/lib/letters/types';
import { LetterStoreError } from '@/lib/letters/store';
import { createLetterStore } from '@/lib/letters/supabase-store';
import { usesRemoteLetters } from '@/lib/letters/config';
import {
  LETTER_CODE_AUTO_HINT,
  LETTER_CODE_KEEP_HINT,
  LETTER_CODE_RENEW_HINT,
  LETTER_DEVICE_NOTICE,
  LETTER_SAVED_KEPT_CODE,
  LETTER_SAVED_LEAD,
  LETTER_SAVED_NOTE,
  LETTER_STUDIO_NOTICE,
  letterCodeHint,
} from './copy';
import FlowerChoice from './FlowerChoice';
import LetterReveal from './LetterReveal';
import LetterSheet from './LetterSheet';
import { LETTER_THEME_OPTIONS } from './themes';
import styles from './letter.module.css';
import type { LetterFlowerOption } from './types';

export interface LetterStudioProps {
  flowers: readonly LetterFlowerOption[];
  /** 색감을 고르지 않았을 때의 기본값(서버가 정해 내려보낸다). */
  defaultTheme: LetterTheme;
}

/** 폼 한 벌. 필드 이름은 스키마의 키와 같게 두어 오류를 그대로 옮겨 붙인다. */
interface FormState {
  recipientName: string;
  title: string;
  body: string;
  flowerId: string;
  theme: LetterTheme;
  signature: string;
  code: string;
}

type FieldErrors = Partial<Record<keyof FormState, string>>;

export default function LetterStudio({ flowers, defaultTheme }: LetterStudioProps) {
  const store = useMemo(() => createLetterStore(), []);
  /** 서버 저장에서는 번호를 서버가 만든다 — 번호 칸도, 번호 검사도 없다. */
  const autoCode = usesRemoteLetters();

  const [form, setForm] = useState<FormState>({
    recipientName: '',
    title: '',
    body: '',
    flowerId: '',
    theme: defaultTheme,
    signature: '',
    code: '',
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [renewCode, setRenewCode] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string>('');
  const [saved, setSaved] = useState<{ letter: Letter; code: string | null } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [busy, setBusy] = useState(false);

  const flower = flowers.find((row) => row.flowerId === form.flowerId);

  /* 고쳐 쓰기 — 주소에 id 가 있으면 그 편지를 불러 폼을 채운다. */
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('id');
    if (!id) return;

    let alive = true;
    void (async () => {
      const [letter, code] = await Promise.all([
        store.get(id),
        store.revealCode ? store.revealCode(id) : Promise.resolve(null),
      ]);
      if (!alive) return;
      if (!letter) {
        setFormError('고쳐 쓰려던 편지를 찾지 못했어요. 목록에서 다시 골라 주시겠어요?');
        return;
      }
      setEditingId(letter.id);
      setForm({
        recipientName: letter.recipientName,
        title: letter.title ?? '',
        body: letter.body,
        flowerId: letter.flowerId,
        theme: letter.theme,
        signature: letter.signature,
        code: code ?? '',
      });
    })().catch(() => {
      if (alive) setFormError('편지를 불러오지 못했어요. 페이지를 새로고침해 주세요.');
    });

    return () => {
      alive = false;
    };
  }, [store]);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
    setFieldErrors((previous) => ({ ...previous, [key]: undefined }));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setFormError('');
    setBusy(true);

    try {
      // 검증은 저장소도 다시 하지만(방어), 화면은 **어느 칸이 걸렸는지** 말해야 해서
      // 여기서 한 번 더 돌려 오류를 칸에 붙인다.
      const content = letterContentSchema.safeParse({
        recipientName: form.recipientName,
        title: form.title,
        body: form.body,
        flowerId: form.flowerId,
        theme: form.theme,
        signature: form.signature,
      });
      const code = autoCode ? null : letterCodeSchema.safeParse(form.code);

      if (!content.success || (code && !code.success)) {
        const next: FieldErrors = {};
        if (!content.success) {
          for (const issue of content.error.issues) {
            const key = issue.path[0];
            if (typeof key === 'string' && !(key in next)) {
              next[key as keyof FormState] = issue.message;
            }
          }
        }
        if (code && !code.success) next.code = code.error.issues[0]?.message ?? '편지 번호를 다시 봐 주세요.';
        setFieldErrors(next);
        return;
      }

      const letter = await store.save({
        ...(editingId ? { id: editingId } : {}),
        ...content.data,
        ...(code ? { code: code.data } : { newCode: renewCode }),
      });

      setEditingId(letter.id);
      setRenewCode(false);
      if (code) setForm((previous) => ({ ...previous, code: code.data }));
      setSaved({ letter, code: code ? code.data : (letter.code ?? null) });
    } catch (error) {
      // 저장소가 말해 주는 문장은 이미 해요체다(`LetterStoreError`). 그대로 옮긴다.
      setFormError(
        error instanceof LetterStoreError
          ? error.message
          : '편지를 간직해 두지 못했어요. 잠시 뒤에 다시 눌러 주시겠어요?',
      );
    } finally {
      setBusy(false);
    }
  }

  const bodyLength = form.body.length;
  const bodyOver = bodyLength > LETTER_LIMITS.body;

  /* ── 저장 뒤 — 번호를 크게 한 번 보여 주는 자리 ──────────────────── */
  if (saved) {
    return (
      <>
        <section className={styles.saved} aria-labelledby="letter-saved-title">
          <span className={styles.eyebrow}>Saved</span>
          <h2 className={styles.panelTitle} id="letter-saved-title">
            편지를 간직해 두었어요
          </h2>
          {saved.code !== null ? (
            <>
              <p className={styles.panelLead}>{LETTER_SAVED_LEAD}</p>

              <strong className={styles.savedCode} data-testid="saved-code">
                {saved.code}
              </strong>
            </>
          ) : (
            <p className={styles.panelLead} data-testid="saved-code-kept">
              {LETTER_SAVED_KEPT_CODE}
            </p>
          )}

          {/*
            번호를 건네기 직전의 자리다. 기기 제약을 여기서 말하지 않으면, 만든 사람은
            열리지 않을 번호를 건네고 받는 사람은 없는 문을 두드리게 된다(§1.5o).
          */}
          <p className={styles.notice} data-testid="device-notice">
            <span className={styles.noticeStrong}>{LETTER_DEVICE_NOTICE.lead}</span>{' '}
            {LETTER_DEVICE_NOTICE.body}
          </p>

          {saved.code !== null ? <p className={styles.note}>{LETTER_SAVED_NOTE}</p> : null}

          <div className={styles.savedActions}>
            <button type="button" className={styles.btn} onClick={() => setPreviewing(true)}>
              미리 열어보기
            </button>
            <button type="button" className={styles.ghost} onClick={() => setSaved(null)}>
              이어서 고치기
            </button>
            <Link className={styles.ghost} href="/letter">
              편지 입구로
            </Link>
          </div>
        </section>

        {previewing ? (
          <LetterReveal
            letter={saved.letter}
            {...(flower ? { flower } : {})}
            ownPreview
            onClose={() => setPreviewing(false)}
          />
        ) : null}
      </>
    );
  }

  /* ── 폼 ──────────────────────────────────────────────────────────── */
  return (
    <div className={styles.studio}>
      <form className={styles.panel} onSubmit={onSubmit} noValidate>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>{editingId ? '편지 고쳐 쓰기' : '편지 쓰기'}</h2>
        </div>

        {/* 정직한 한 줄 — 저장한다는 사실과, 지금 어디까지 사실인지. */}
        <p className={styles.notice} data-testid="device-notice">
          <span className={styles.noticeStrong}>{LETTER_STUDIO_NOTICE.strong}</span>{' '}
          {LETTER_STUDIO_NOTICE.body} <b>{LETTER_DEVICE_NOTICE.lead}</b> {LETTER_DEVICE_NOTICE.body}
        </p>

        {formError !== '' ? (
          <p className={styles.formError} role="alert">
            {formError}
          </p>
        ) : null}

        {/* 받는 분 */}
        <div className={styles.field}>
          <div className={styles.fieldHead}>
            <label className={styles.label} htmlFor="letter-recipient">
              받는 분 이름
            </label>
          </div>
          <input
            id="letter-recipient"
            className={styles.input}
            type="text"
            autoComplete="off"
            maxLength={LETTER_LIMITS.recipientName}
            placeholder="편지지 첫 줄에 이 이름이 앉아요"
            value={form.recipientName}
            onChange={(event) => update('recipientName', event.target.value)}
          />
          {fieldErrors.recipientName ? (
            <p className={styles.fieldError}>{fieldErrors.recipientName}</p>
          ) : null}
        </div>

        {/* 제목(선택) */}
        <div className={styles.field}>
          <div className={styles.fieldHead}>
            <label className={styles.label} htmlFor="letter-title">
              편지 제목
            </label>
            <span className={styles.optional}>적지 않아도 괜찮아요</span>
          </div>
          <input
            id="letter-title"
            className={styles.input}
            type="text"
            autoComplete="off"
            maxLength={LETTER_LIMITS.title}
            placeholder="예: 오래 미뤄 둔 말"
            value={form.title}
            onChange={(event) => update('title', event.target.value)}
          />
          {fieldErrors.title ? <p className={styles.fieldError}>{fieldErrors.title}</p> : null}
        </div>

        {/* 본문 */}
        <div className={styles.field}>
          <div className={styles.fieldHead}>
            <label className={styles.label} htmlFor="letter-body">
              편지 내용
            </label>
          </div>
          <textarea
            id="letter-body"
            className={styles.textarea}
            maxLength={LETTER_LIMITS.body}
            placeholder="하고 싶었던 말을 천천히 적어 보세요."
            value={form.body}
            onChange={(event) => update('body', event.target.value)}
          />
          <p className={`${styles.counter} ${bodyOver ? styles.counterOver : ''}`}>
            {bodyLength} / {LETTER_LIMITS.body}
          </p>
          {fieldErrors.body ? <p className={styles.fieldError}>{fieldErrors.body}</p> : null}
        </div>

        {/* 꽃 */}
        <div className={styles.field}>
          <div className={styles.fieldHead}>
            <span className={styles.label}>함께 보낼 꽃</span>
          </div>
          <p className={styles.hint}>고른 꽃의 꽃말이 편지 아래에 한 줄로 함께 실려요.</p>
          <FlowerChoice
            flowers={flowers}
            value={form.flowerId}
            onChange={(flowerId) => update('flowerId', flowerId)}
          />
          {fieldErrors.flowerId ? (
            <p className={styles.fieldError}>{fieldErrors.flowerId}</p>
          ) : null}
        </div>

        {/* 색감 */}
        <div className={styles.field}>
          <div className={styles.fieldHead}>
            <span className={styles.label}>편지의 색감</span>
          </div>
          <p className={styles.hint}>종이는 그대로 두고, 이름과 선의 색이 이 계열을 따라가요.</p>
          <div className={styles.chips} role="group" aria-label="편지의 색감">
            {LETTER_THEME_OPTIONS.map((option) => {
              const on = option.key === form.theme;
              return (
                <button
                  type="button"
                  className={`${styles.chip} ${on ? styles.chipOn : ''}`}
                  key={option.key}
                  data-theme={option.key}
                  aria-pressed={on}
                  title={option.hint}
                  onClick={() => update('theme', option.key)}
                >
                  {/* 계열색 점 — 도감 계열 칩과 같은 문법(점검 P1-6). 색은 CSS 가 data-theme 으로 정한다. */}
                  <span className={styles.chipDot} aria-hidden="true" />
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 서명 */}
        <div className={styles.field}>
          <div className={styles.fieldHead}>
            <label className={styles.label} htmlFor="letter-signature">
              보내는 분 이름
            </label>
          </div>
          <input
            id="letter-signature"
            className={styles.input}
            type="text"
            autoComplete="off"
            maxLength={LETTER_LIMITS.signature}
            placeholder="편지 끝에 남길 이름이에요"
            value={form.signature}
            onChange={(event) => update('signature', event.target.value)}
          />
          {fieldErrors.signature ? (
            <p className={styles.fieldError}>{fieldErrors.signature}</p>
          ) : null}
        </div>

        {/* 편지 번호 — 서버 저장에서는 서버가 만들고, 기기 저장에서만 직접 정한다. */}
        {autoCode ? (
          <div className={styles.field}>
            <div className={styles.fieldHead}>
              <span className={styles.label}>편지 번호</span>
            </div>
            <p className={styles.hint} data-testid="auto-code-hint">
              {!editingId
                ? LETTER_CODE_AUTO_HINT
                : renewCode
                  ? LETTER_CODE_RENEW_HINT
                  : LETTER_CODE_KEEP_HINT}
            </p>
            {editingId ? (
              <button
                type="button"
                className={styles.ghost}
                aria-pressed={renewCode}
                onClick={() => setRenewCode((previous) => !previous)}
              >
                {renewCode ? '번호 그대로 두기' : '새 번호 받기'}
              </button>
            ) : null}
          </div>
        ) : (
          <div className={styles.field}>
            <div className={styles.fieldHead}>
              <label className={styles.label} htmlFor="letter-code">
                편지 번호
              </label>
            </div>
            <p className={styles.hint}>
              {letterCodeHint(LETTER_LIMITS.codeMin, LETTER_LIMITS.codeMax)}
            </p>
            <div className={styles.codeRow}>
              <input
                id="letter-code"
                className={styles.codeInput}
                type="text"
                inputMode="text"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={LETTER_LIMITS.codeMax}
                placeholder="예: HANBIT"
                value={form.code}
                onChange={(event) => update('code', event.target.value.toUpperCase())}
              />
              <button
                type="button"
                className={styles.ghost}
                onClick={() => update('code', createLetterCode())}
              >
                만들어 줘
              </button>
            </div>
            {fieldErrors.code ? <p className={styles.fieldError}>{fieldErrors.code}</p> : null}
          </div>
        )}

        <div className={styles.formActions}>
          <button type="submit" className={styles.btn} disabled={busy}>
            {editingId ? '고쳐 쓴 편지 간직하기' : '이 편지 간직하기'}
          </button>
          <Link className={styles.ghost} href="/letter">
            그만두고 돌아가기
          </Link>
        </div>
      </form>

      {/* 미리보기 — 받는 사람이 열게 될 그 편지지다(같은 컴포넌트). */}
      <aside className={styles.previewCol} aria-label="편지 미리보기">
        <LetterSheet
          recipientName={form.recipientName}
          {...(form.title.trim() !== '' ? { title: form.title } : {})}
          body={form.body}
          signature={form.signature}
          theme={form.theme}
          {...(flower ? { flower } : {})}
          preview
        />
        <p className={`${styles.note} ${styles.previewNote}`}>
          받는 분은 봉투가 열리는 연출을 지나 이 편지를 만나요.
        </p>
      </aside>
    </div>
  );
}
