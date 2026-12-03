import { test, expect } from 'playwright/test';
import fs from 'fs';
import path from 'path';
import { isValidClozeAnswer } from '../utils/studyUtils';
import { playAudio, stopAudio } from '../utils/audio';

const APP_URL = 'http://localhost:5173';

test.describe('PR 3: Study Modes, Audio Race, PWA Caching & Boot Resilience', () => {
  test('isValidClozeAnswer accepts valid inflections and rejects arbitrary trailing characters', () => {
    expect(isValidClozeAnswer('apple', 'apple')).toBe(true);
    expect(isValidClozeAnswer('Apples', 'apple')).toBe(true);
    expect(isValidClozeAnswer('making', 'make')).toBe(true);
    expect(isValidClozeAnswer('stopped', 'stop')).toBe(true);
    expect(isValidClozeAnswer('carried', 'carry')).toBe(true);
    expect(isValidClozeAnswer('ephemerally', 'ephemeral')).toBe(true);
    expect(isValidClozeAnswer('went', 'go', 'went')).toBe(true);

    expect(isValidClozeAnswer('applezzzz', 'apple')).toBe(false);
    expect(isValidClozeAnswer('ephemeralxyz', 'ephemeral')).toBe(false);
    expect(isValidClozeAnswer('', 'apple')).toBe(false);
  });

  test('audio cancellation does not trigger speechSynthesis fallback for superseded playback', async () => {
    const spokenWords: string[] = [];
    let rejectPlay: ((reason?: unknown) => void) | null = null;

    const origWindow = (globalThis as any).window;
    const origAudio = (globalThis as any).Audio;
    const origUtterance = (globalThis as any).SpeechSynthesisUtterance;

    (globalThis as any).SpeechSynthesisUtterance = class {
      text: string;
      lang = '';
      constructor(text: string) {
        this.text = text;
      }
    };
    (globalThis as any).window = {
      speechSynthesis: {
        cancel: () => {},
        speak: (u: { text: string }) => spokenWords.push(u.text),
      },
    };
    (globalThis as any).Audio = class {
      onended: (() => void) | null = null;
      currentTime = 0;
      pause() {}
      play() {
        return new Promise<void>((_res, rej) => {
          rejectPlay = rej;
        });
      }
    };

    try {
      playAudio('staleword', 'https://example.invalid/stale.mp3');
      // Immediately cancel before the failed play promise rejects
      stopAudio();
      rejectPlay?.(new Error('AbortError'));
      await new Promise((r) => setTimeout(r, 15));

      expect(spokenWords).toEqual([]);
    } finally {
      (globalThis as any).window = origWindow;
      (globalThis as any).Audio = origAudio;
      (globalThis as any).SpeechSynthesisUtterance = origUtterance;
    }
  });

  test('Cloze mode rejects garbage suffix, advances on Enter, supports count slider, and does not double-count session completion', async ({ page }) => {
    const now = Date.now();
    const seedCards = [
      {
        id: 'cloze-1',
        word: 'ephemeral',
        mainDefinition: 'Lasting for a very short time.',
        example: 'Morning dew is ephemeral in the desert sun.',
        partOfSpeech: 'adjective',
        status: 'New',
        repetition: 0,
        lastReviewed: 0,
        createdAt: now - 3000,
        nextReviewDate: now - 1000,
      },
      {
        id: 'cloze-2',
        word: 'lucid',
        mainDefinition: 'Expressed clearly; easy to understand.',
        example: 'Her lucid explanation resolved all confusion.',
        partOfSpeech: 'adjective',
        status: 'New',
        repetition: 0,
        lastReviewed: 0,
        createdAt: now - 2000,
        nextReviewDate: now - 1000,
      },
      {
        id: 'cloze-3',
        word: 'serene',
        mainDefinition: 'Calm, peaceful, and untroubled.',
        example: 'The lake remained serene at dawn.',
        partOfSpeech: 'adjective',
        status: 'New',
        repetition: 0,
        lastReviewed: 0,
        createdAt: now - 1000,
        nextReviewDate: now - 1000,
      },
    ];

    await page.addInitScript(({ cards }) => {
      localStorage.setItem('lumina_daily_goal_v1', '5');
      localStorage.setItem('lumina_cards_v1', JSON.stringify(cards));
      localStorage.setItem('lumina_study_history_v1', JSON.stringify({}));
    }, { cards: seedCards });

    await page.goto(`${APP_URL}/#/flashcards`);
    await page.waitForSelector('text=ephemeral');

    // Open session config modal and select Cloze mode
    await page.getByRole('button', { name: /Start Study Session/i }).first().click();
    await page.getByTestId('session-mode-cloze').click();

    // Slider is available for Cloze mode; set count to 2
    const clozeSlider = page.getByLabel('Number of cloze cards');
    await expect(clozeSlider).toBeVisible();
    await clozeSlider.fill('2');
    await page.getByRole('button', { name: /Start Fill-in-the-Blank/i }).click();

    await expect(page.getByTestId('cloze-study-card')).toBeVisible();
    await expect(page.getByText('1 / 2')).toBeVisible();

    // Card 1: garbage suffix should be marked incorrect
    await page.getByTestId('cloze-answer-input').fill('ephemeralzzzz');
    await page.getByTestId('cloze-check-btn').click();
    await expect(page.getByTestId('cloze-feedback')).toContainText('Answer');

    // Pressing Enter advances to card 2
    await page.keyboard.press('Enter');
    await expect(page.getByText('2 / 2')).toBeVisible();

    // Card 2: exact match + Mark Mastered shouldn't double-count activity
    await page.getByTestId('cloze-answer-input').fill('lucid');
    await page.getByTestId('cloze-check-btn').click();
    await expect(page.getByTestId('cloze-feedback')).toContainText('Correct!');
    await page.getByRole('button', { name: /Mark Mastered/i }).click();

    await expect(page.getByText('Session Complete!')).toBeVisible();

    // Return to Dashboard and verify daily goal ring recorded exactly 2 reviews (not 4)
    await page.getByRole('button', { name: /Return to Dashboard/i }).click();
    await expect(page.getByTestId('daily-goal-ring')).toContainText('2 / 5');
  });

  test('PwaInstallBanner captures early beforeinstallprompt before user engagement and shows it once engaged', async ({ page }) => {
    const now = Date.now();
    // Single starter card and zero study history => unengaged initially
    const starter = [
      {
        id: 'welcome-card',
        word: 'Welcome',
        mainDefinition: 'An instance or manner of greeting someone.',
        partOfSpeech: 'noun',
        status: 'New',
        repetition: 0,
        lastReviewed: 0,
        createdAt: now,
        nextReviewDate: now,
      },
    ];

    await page.addInitScript(({ cards }) => {
      localStorage.setItem('lumina_cards_v1', JSON.stringify(cards));
      localStorage.setItem('lumina_study_history_v1', JSON.stringify({}));
      localStorage.removeItem('lumina_pwa_install_dismissed');
    }, { cards: starter });

    await page.goto(`${APP_URL}/#/flashcards`);
    await expect(page.getByText('Welcome')).toBeVisible();

    // Dispatch beforeinstallprompt early while user is still unengaged
    await page.evaluate(() => {
      const evt: any = new Event('beforeinstallprompt', { cancelable: true });
      evt.prompt = () => Promise.resolve();
      evt.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(evt);
    });

    // Still hidden while unengaged
    await expect(page.getByTestId('pwa-install-banner')).toHaveCount(0);

    // Engage user by creating a 2nd custom card
    await page.getByRole('button', { name: /Create Card/i }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByPlaceholder(/Perspicacious/i).fill('Serene');
    await dialog.getByPlaceholder(/Write a clear definition/i).fill('Calm and peaceful.');
    await dialog.getByRole('button', { name: /Create Card/i }).click();

    // Captured deferredPrompt should now surface the install banner
    await expect(page.getByTestId('pwa-install-banner')).toBeVisible();
  });

  test('Flashcards search filters deck by Persian translations', async ({ page }) => {
    const now = Date.now();
    const seedCards = [
      {
        id: 'fa-1',
        word: 'ephemeral',
        mainDefinition: 'Lasting for a very short time.',
        translations: { fa: 'زودگذر و ناپایدار' },
        partOfSpeech: 'adjective',
        status: 'New',
        repetition: 0,
        lastReviewed: 0,
        createdAt: now,
        nextReviewDate: now,
      },
      {
        id: 'fa-2',
        word: 'resilient',
        mainDefinition: 'Able to withstand or recover quickly.',
        translations: { fa: 'تاب‌آور و انعطاف‌پذیر' },
        partOfSpeech: 'adjective',
        status: 'New',
        repetition: 0,
        lastReviewed: 0,
        createdAt: now - 1000,
        nextReviewDate: now,
      },
    ];

    await page.addInitScript(({ cards }) => {
      localStorage.setItem('lumina_cards_v1', JSON.stringify(cards));
    }, { cards: seedCards });

    await page.goto(`${APP_URL}/#/flashcards`);
    await expect(page.getByText('ephemeral')).toBeVisible();
    await expect(page.getByText('resilient')).toBeVisible();

    const searchInput = page.getByLabel('Search flashcards');
    await searchInput.fill('زودگذر');

    await expect(page.getByText('ephemeral')).toBeVisible();
    await expect(page.getByText('resilient')).toHaveCount(0);
  });

  test('production build precaches sql-wasm.wasm, skips og-preview.png, and emits utils Tailwind classes', async () => {
    const distDir = path.resolve(process.cwd(), 'dist');
    const swPath = path.join(distDir, 'sw.js');
    test.skip(!fs.existsSync(swPath), 'Run npm run build before inspecting dist/sw.js');

    const swContent = fs.readFileSync(swPath, 'utf-8');
    expect(swContent).toContain('sql-wasm.wasm');
    expect(swContent).not.toContain('og-preview.png');
    expect(swContent).toContain('freedictionaryapi');
    expect(swContent).toContain('wiktionary');

    const assetsDir = path.join(distDir, 'assets');
    const cssFile = fs.readdirSync(assetsDir).find((f) => f.endsWith('.css'));
    expect(cssFile).toBeTruthy();
    const cssContent = fs.readFileSync(path.join(assetsDir, cssFile!), 'utf-8');
    expect(cssContent).toContain('2.75rem');
  });
});
