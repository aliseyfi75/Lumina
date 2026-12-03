import { test, expect } from 'playwright/test';

const APP_URL = 'http://localhost:5173';

test.describe('PR 4: Mobile Flashcards, Study Session & Modal UI/UX Polish', () => {
  test('mobile Flashcards renders 3-col semantic status buttons, roomy filter selects, singular "in 1 day", and "All Caught Up" CTA', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const now = Date.now();
    const tomorrow = now + 20 * 60 * 60 * 1000; // within 1 day -> Math.ceil = 1

    const seedCards = [
      {
        id: 'c-1',
        word: 'lucid',
        mainDefinition: 'Expressed clearly; easy to understand.',
        partOfSpeech: 'adjective',
        status: 'Learning',
        repetition: 1,
        lastReviewed: now - 1000,
        createdAt: now - 5000,
        nextReviewDate: tomorrow,
      },
      {
        id: 'c-2',
        word: 'serene',
        mainDefinition: 'Calm and peaceful.',
        partOfSpeech: 'adjective',
        status: 'Mastered',
        repetition: 4,
        lastReviewed: now - 2000,
        createdAt: now - 6000,
        nextReviewDate: now + 30 * 24 * 60 * 60 * 1000,
      },
    ];

    await page.addInitScript(({ cards }) => {
      localStorage.setItem('lumina_cards_v1', JSON.stringify(cards));
    }, { cards: seedCards });

    await page.goto(`${APP_URL}/#/flashcards`);
    await expect(page.getByText('lucid')).toBeVisible();

    // 1. Status tiles are semantic <button> elements with aria-pressed on a single horizontal 3-col row
    const newBtn = page.getByTestId('status-filter-new');
    const learningBtn = page.getByTestId('status-filter-learning');
    const masteredBtn = page.getByTestId('status-filter-mastered');

    expect(await newBtn.evaluate((el) => el.tagName)).toBe('BUTTON');
    expect(await learningBtn.getAttribute('aria-pressed')).toBe('false');

    const newBox = await newBtn.boundingBox();
    const learningBox = await learningBtn.boundingBox();
    const masteredBox = await masteredBtn.boundingBox();
    expect(newBox && learningBox && masteredBox).toBeTruthy();
    expect(Math.abs(newBox!.y - learningBox!.y)).toBeLessThan(6);
    expect(Math.abs(learningBox!.y - masteredBox!.y)).toBeLessThan(6);

    await learningBtn.click();
    expect(await learningBtn.getAttribute('aria-pressed')).toBe('true');
    await learningBtn.click();

    // 2. POS & Sort selects are wide enough not to crush into "All Pa" / "Sort: |"
    const posSelect = page.getByLabel('Filter by part of speech');
    const sortSelect = page.getByLabel('Sort flashcards');
    const posBox = await posSelect.boundingBox();
    const sortBox = await sortSelect.boundingBox();
    expect(posBox!.width).toBeGreaterThanOrEqual(140);
    expect(sortBox!.width).toBeGreaterThanOrEqual(140);

    // 3. Singular "in 1 day" (not "in 1 days")
    await expect(page.getByText('in 1 day', { exact: true })).toBeVisible();

    // 4. Disabled study CTA says "All Caught Up" (not "All Mastered") when Learning cards are scheduled later
    await expect(page.getByRole('button', { name: /All Caught Up/i })).toBeDisabled();
  });

  test('mobile StudySession provides >=44px Exit/Undo targets, POS on front, and word/phonetic/audio header on back', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const now = Date.now();
    const seedCards = [
      {
        id: 'study-1',
        word: 'ephemeral',
        phonetic: '/ɪˈfɛmərəl/',
        mainDefinition: 'Lasting for a very short time.',
        example: 'Autumn colors are ephemeral.',
        partOfSpeech: 'adjective',
        status: 'New',
        repetition: 0,
        lastReviewed: 0,
        createdAt: now - 1000,
        nextReviewDate: now - 500,
      },
    ];

    await page.addInitScript(({ cards }) => {
      localStorage.setItem('lumina_cards_v1', JSON.stringify(cards));
    }, { cards: seedCards });

    await page.goto(`${APP_URL}/#/study`);
    await expect(page.getByTestId('study-card-front')).toBeVisible();

    // Touch target verification
    const exitBox = await page.getByRole('button', { name: 'Exit study session' }).boundingBox();
    const undoBox = await page.getByRole('button', { name: 'Undo last review' }).boundingBox();
    expect(exitBox!.width).toBeGreaterThanOrEqual(44);
    expect(exitBox!.height).toBeGreaterThanOrEqual(44);
    expect(undoBox!.width).toBeGreaterThanOrEqual(44);
    expect(undoBox!.height).toBeGreaterThanOrEqual(44);

    // POS badge visible on card front
    await expect(page.getByTestId('study-card-front-pos')).toHaveText('adjective');

    // Flip card and verify word + phonetic + audio anchor on back
    await page.getByTestId('study-card-front').click();
    const backHeader = page.getByTestId('study-card-back-header');
    await expect(backHeader).toBeVisible();
    await expect(backHeader).toContainText('ephemeral');
    await expect(backHeader).toContainText('/ɪˈfɛmərəl/');
    await expect(backHeader.getByRole('button', { name: /Replay pronunciation of ephemeral/i })).toBeVisible();
  });

  test('desktop SessionConfigModal fits all 5 modes above the fold with singular copy, and DataManagerModal exposes explicit Gist form labels', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const now = Date.now();
    const seedCards = [
      {
        id: 'single-1',
        word: 'alacrity',
        mainDefinition: 'Brisk and cheerful readiness.',
        example: 'She accepted the invitation with alacrity.',
        partOfSpeech: 'noun',
        status: 'New',
        repetition: 0,
        lastReviewed: 0,
        createdAt: now - 1000,
        nextReviewDate: now - 500,
      },
    ];

    await page.addInitScript(({ cards }) => {
      localStorage.setItem('lumina_cards_v1', JSON.stringify(cards));
    }, { cards: seedCards });

    await page.goto(`${APP_URL}/#/flashcards`);
    await page.getByRole('button', { name: /Start Study Session/i }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    // Singular copy for 1 card & 1 sentence
    await expect(dialog).toContainText('Review all 1 card due today');
    await expect(dialog).toContainText('1 sentence');

    // All 5 modes + Start button fit within the 800px desktop viewport height
    const listeningBox = await page.getByTestId('session-mode-listening').boundingBox();
    const startBtnBox = await dialog.getByRole('button', { name: /Start Full Session/i }).boundingBox();
    expect(listeningBox).toBeTruthy();
    expect(startBtnBox).toBeTruthy();
    expect(listeningBox!.y + listeningBox!.height).toBeLessThanOrEqual(800);
    expect(startBtnBox!.y + startBtnBox!.height).toBeLessThanOrEqual(800);

    await page.keyboard.press('Escape');

    // Open DataManagerModal and verify explicit accessible labels for Gist token & Gist ID
    await page.getByRole('button', { name: 'Manage Data' }).click();
    await expect(page.getByLabel(/GitHub Personal Access Token/i)).toBeVisible();
    await expect(page.getByLabel(/Existing Gist ID/i)).toBeVisible();
  });
});
