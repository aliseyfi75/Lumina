import { test, expect } from 'playwright/test';

const APP_URL = 'http://localhost:5173';

test.describe('PR 5: Home, Dictionary, Statistics & Keyboard A11y Polish', () => {
  test('Home reduces FTUE clutter and supports ArrowDown/ArrowUp/Enter keyboard navigation in search autocomplete', async ({ page }) => {
    await page.route('https://api.datamuse.com/sug*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { word: 'ephemeral', score: 1000 },
          { word: 'ephemera', score: 900 },
          { word: 'ephemeris', score: 800 },
        ]),
      });
    });

    await page.route('https://api.dictionaryapi.dev/api/v2/entries/en/*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            word: 'ephemera',
            phonetic: '/ɪˈfɛmərə/',
            meanings: [
              {
                partOfSpeech: 'noun',
                definitions: [{ definition: 'Things that exist or are used for only a short time.' }],
              },
            ],
          },
        ]),
      });
    });

    await page.goto(`${APP_URL}/#/`);
    await expect(page.getByTestId('ftue-onboarding-card')).toBeVisible();
    // Starter-only FTUE should not show redundant Categories & Books or Recently Added sections
    await expect(page.getByTestId('home-categories-section')).toHaveCount(0);
    await expect(page.getByTestId('home-recent-section')).toHaveCount(0);

    const searchInput = page.getByRole('combobox', { name: 'Look up a word' });
    await searchInput.fill('ephe');

    const listbox = page.locator('#dashboard-search-suggestions');
    await expect(listbox).toBeVisible();

    // Navigate down twice (index 0 -> index 1), verify aria-activedescendant and aria-selected
    await searchInput.press('ArrowDown');
    await expect(searchInput).toHaveAttribute('aria-activedescendant', 'dashboard-suggestion-0');
    await searchInput.press('ArrowDown');
    await expect(searchInput).toHaveAttribute('aria-activedescendant', 'dashboard-suggestion-1');
    await expect(page.locator('#dashboard-suggestion-1')).toHaveAttribute('aria-selected', 'true');

    // Press Enter to submit highlighted suggestion -> navigates to Dictionary with "ephemera"
    await searchInput.press('Enter');
    await expect(page).toHaveURL(/#\/dictionary/);
    await expect(page.getByRole('heading', { name: 'ephemera' })).toBeVisible();
  });

  test('Dictionary supports keyboard autocomplete, keeps first definition above the fold with visual thumbnail, and explains tags', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.route('https://api.datamuse.com/sug*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { word: 'aurora', score: 1000 },
          { word: 'auroral', score: 900 },
        ]),
      });
    });

    await page.route('https://api.dictionaryapi.dev/api/v2/entries/en/aurora*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            word: 'aurora',
            phonetic: '/ɔːˈrɔːrə/',
            meanings: [
              {
                partOfSpeech: 'noun',
                definitions: [
                  {
                    definition: 'A natural electrical phenomenon characterized by streamers of reddish or greenish light in the sky.',
                    example: 'We watched the aurora dance across the Arctic sky.',
                  },
                ],
              },
            ],
          },
        ]),
      });
    });

    // Mock Wikipedia thumbnail image response
    await page.route('https://en.wikipedia.org/api/rest_v1/page/summary/*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          thumbnail: {
            source: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="%2316a34a"/></svg>',
          },
        }),
      });
    });

    await page.goto(`${APP_URL}/#/dictionary`);
    const dictInput = page.getByRole('combobox', { name: 'Lookup a word' });
    await dictInput.fill('aur');
    await expect(page.locator('#dictionary-search-suggestions')).toBeVisible();

    await dictInput.press('ArrowDown');
    await expect(dictInput).toHaveAttribute('aria-activedescendant', 'dictionary-suggestion-0');
    await dictInput.press('Enter');

    const firstDef = page.getByText(/A natural electrical phenomenon/i);
    await expect(firstDef).toBeVisible();
    await expect(page.getByTestId('dictionary-visual-thumbnail')).toBeVisible();
    await expect(page.getByText(/Tags selected here are applied automatically/i)).toBeVisible();

    // Verify first definition is visible above the 800px desktop fold
    const defBox = await firstDef.boundingBox();
    expect(defBox).toBeTruthy();
    expect(defBox!.y + defBox!.height).toBeLessThanOrEqual(800);
  });

  test('Statistics renders single-row mobile tabs, integer YAxis ticks, and heatmap month/weekday labels', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const now = Date.now();
    const tomorrow = now + 24 * 60 * 60 * 1000;

    const seedCards = [
      {
        id: 'st-1',
        word: 'lucid',
        mainDefinition: 'Clear.',
        partOfSpeech: 'adjective',
        status: 'Learning',
        repetition: 1,
        lastReviewed: now - 1000,
        createdAt: now - 3 * 24 * 60 * 60 * 1000,
        nextReviewDate: tomorrow,
      },
      {
        id: 'st-2',
        word: 'serene',
        mainDefinition: 'Calm.',
        partOfSpeech: 'adjective',
        status: 'Mastered',
        repetition: 4,
        lastReviewed: now - 2000,
        createdAt: now - 5 * 24 * 60 * 60 * 1000,
        nextReviewDate: now + 30 * 24 * 60 * 60 * 1000,
      },
    ];

    await page.addInitScript(({ cards }) => {
      localStorage.setItem('lumina_cards_v1', JSON.stringify(cards));
    }, { cards: seedCards });

    await page.goto(`${APP_URL}/#/statistics`);
    await expect(page.getByRole('heading', { name: 'Statistics' })).toBeVisible();

    // 1. All 4 Progress Charts tabs remain on a single horizontal row at 390px
    const tabButtons = page.getByTestId('progress-chart-tabs').locator('button');
    expect(await tabButtons.count()).toBe(4);
    const ys: number[] = [];
    for (let i = 0; i < 4; i++) {
      const box = await tabButtons.nth(i).boundingBox();
      expect(box).toBeTruthy();
      ys.push(box!.y);
    }
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(4);

    // 2. Integer Y-axis ticks on LineChart and Reminders BarChart (no decimals like 0.25, 0.5)
    const checkIntegerYTicks = async () => {
      const axisTexts = page.locator('[role="application"] text');
      await expect(axisTexts.first()).toBeVisible();
      const allTexts = (await axisTexts.allTextContents()).map((t) => t.trim()).filter(Boolean);
      const numericTicks = allTexts.filter((t) => /^[0-9.]+$/.test(t));
      expect(numericTicks.length).toBeGreaterThan(0);
      for (const t of numericTicks) {
        expect(t).toMatch(/^\d+$/);
      }
    };
    await checkIntegerYTicks();

    await tabButtons.nth(3).click(); // Reminders
    await checkIntegerYTicks();

    // 3. Heatmap exposes month labels & weekday labels
    const monthText = await page.getByTestId('heatmap-month-labels').innerText();
    expect(monthText.trim().length).toBeGreaterThanOrEqual(3);
    const weekdayText = await page.getByTestId('heatmap-weekday-labels').innerText();
    expect(weekdayText.trim().length).toBeGreaterThanOrEqual(3);
  });
});
