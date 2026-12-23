import type { Metadata } from 'next';
import Link from 'next/link';

import LetterStudio from '@/components/letter/LetterStudio';
import { LETTER_DEVICE_NOTICE_TEXT } from '@/components/letter/copy';
import { buildLetterFlowers } from '@/components/letter/data';
import styles from '@/components/letter/letter.module.css';
import { loadCatalog } from '@/lib/data/catalog';
import { DEFAULT_LETTER_THEME } from '@/lib/letters/types';

/** Public shells contain no private letters. Browser sessions load letters after mounting. */

export const revalidate = 3600;

export const metadata: Metadata = {
  title: '편지 쓰기 — dearbloom',
  description:
    '받는 분과 하고 싶었던 말, 함께 보낼 꽃 한 송이와 색감을 고르면 번호로 잠긴 편지 한 통이 돼요.',
};

export default async function LetterStudioPage() {
  const catalog = await loadCatalog();
  const flowers = buildLetterFlowers(catalog);

  return (
    <div className={styles.page}>
      <span className={styles.grain} aria-hidden="true" />

      <header className={styles.siteHead}>
        <div className={`${styles.wrap} ${styles.siteHeadRow}`}>
          <Link className={styles.logo} href="/">
            dearbloom
          </Link>
          <span className={styles.eyebrow}>Letter studio</span>
        </div>
      </header>

      {/* ── 1. 인트로 ───────────────────────────────────────────── */}
      <section className={styles.intro}>
        <div className={styles.introBg} aria-hidden="true" />
        <div className={styles.wrap}>
          <h1 className={styles.title}>편지 쓰기</h1>
          <p className={`${styles.lead} ${styles.sub}`}>
            적는 대로 편지지에 그대로 앉아요. 다 쓰면 편지 번호가 하나 붙고, 그 번호를 전할
            분께만 알려 주세요.
          </p>
        </div>
      </section>

      {/* ── 2. 폼 · 미리보기 ───────────────────────────────────── */}
      <main>
        <div className={styles.wrap}>
          <LetterStudio flowers={flowers} defaultTheme={DEFAULT_LETTER_THEME} />
        </div>
      </main>

      {/* ── 3. 푸터 ─────────────────────────────────────────────── */}
      <footer className={styles.siteFoot}>
        <div className={styles.wrap}>
          <p className={styles.footSay}>
            편지는 남기려고 쓰는 글이라 저장해요. {LETTER_DEVICE_NOTICE_TEXT}
          </p>
          <nav className={styles.footNav} aria-label="보조 메뉴">
            <Link href="/letter">편지 입구</Link>
            <Link href="/">홈으로</Link>
            <Link href="/flowers">꽃 도감</Link>
            <Link href="/stories">꽃에 얽힌 이야기</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
