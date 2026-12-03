import { test, expect } from 'playwright/test';

const BASE_URL = 'http://localhost:5173';

test.describe('PR 1: Typecheck & Critical Runtime Bug Fixes', () => {
  test('new cards with undefined repetition (and default Welcome card) show "1 day" on Learned button instead of "Master!"', async ({ page }) => {
    await page.addInitScript(() => {
      const now = Date.now();
      localStorage.setItem(
        'lumina_cards_v1',
        JSON.stringify([
          {
            id: 'no-rep-card',
            word: 'Novice',
            phonetic: '/ˈnɒvɪs/',
            partOfSpeech: 'noun',
            mainDefinition: 'A person new to or inexperienced in a field or situation.',
            status: 'New',
            lastReviewed: 0,
            createdAt: now - 5000,
            // intentionally omit `repetition`
          },
        ])
      );
    });

    await page.goto(`${BASE_URL}/#/`);
    await page.getByRole('button', { name: /Start Study Session/i }).click();
    await page.getByRole('button', { name: /Start Full Session/i }).click();
    await expect(page).toHaveURL(/#\/study$/);

    await page.getByTestId('study-card-front').click();
    await expect(page.getByTestId('study-learned-interval')).toHaveText('1 day');
  });

  test('DataManagerModal passes existing Gist ID and Pantry migration ID options to handleConnectGist', async ({ page }) => {
    const requestedUrls: string[] = [];
    let patchedGistCards: Array<{ id: string; word: string }> = [];

    await page.route('https://getpantry.cloud/apiv1/pantry/**', async (route) => {
      const url = route.request().url();
      requestedUrls.push(url);
      if (!url.includes('/basket/')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            name: 'Lumina',
            baskets: [{ name: 'Lumina', ttl: 999999 }],
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          cards: [
            {
              id: 'pantry-card-1',
              word: 'PantryWord',
              partOfSpeech: 'noun',
              mainDefinition: 'Migrated from Pantry.',
              status: 'New',
              repetition: 0,
              lastReviewed: 0,
              createdAt: 1700000001000,
            },
          ],
          studyHistory: { '2026-11-20': 4 },
          longestStreak: 2,
          chunkCount: 1,
        }),
      });
    });

    await page.route('https://api.github.com/gists**', async (route) => {
      const url = route.request().url();
      const method = route.request().method();
      requestedUrls.push(`${method} ${url}`);

      if (method === 'GET' && url.includes('/gists/a1b2c3d4e5f6a1b2c3d4')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'a1b2c3d4e5f6a1b2c3d4',
            files: {
              'lumina_flashcards_backup.json': {
                filename: 'lumina_flashcards_backup.json',
                content: JSON.stringify({
                  cards: [
                    {
                      id: 'existing-gist-card-1',
                      word: 'GistWord',
                      partOfSpeech: 'noun',
                      mainDefinition: 'Already in existing Gist.',
                      status: 'Learning',
                      repetition: 1,
                      lastReviewed: 1700000002000,
                      createdAt: 1700000002000,
                    },
                  ],
                  studyHistory: {},
                  longestStreak: 1,
                }),
              },
            },
          }),
        });
        return;
      }

      if (method === 'PATCH' && url.includes('/gists/a1b2c3d4e5f6a1b2c3d4')) {
        const body = JSON.parse(route.request().postData() || '{}');
        const content = JSON.parse(body.files?.['lumina_flashcards_backup.json']?.content || '{}');
        patchedGistCards = content.cards || [];
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'a1b2c3d4e5f6a1b2c3d4',
            files: body.files,
          }),
        });
        return;
      }

      await route.fulfill({ status: 404, body: JSON.stringify({ message: 'Unexpected Gist call: ' + url }) });
    });

    await page.goto(`${BASE_URL}/#/`);
    await page.getByRole('button', { name: 'Manage Data' }).click();

    await page.getByTestId('gist-token-input').fill('ghp_validtoken1234567890');
    await page.getByTestId('gist-id-input').fill('a1b2c3d4e5f6a1b2c3d4');
    await page.getByTestId('toggle-gist-pantry-migration').click();
    await page.getByTestId('gist-migrate-pantry-input').fill('11111111-2222-3333-4444-555555555555');

    await page.getByTestId('connect-gist-btn').click();
    await expect(page.getByTestId('gist-active-badge')).toBeVisible({ timeout: 10000 });

    // Confirm it directly targeted the specified existing Gist (never auto-created a new one)
    expect(requestedUrls.some((u) => u.includes('GET https://api.github.com/gists/a1b2c3d4e5f6a1b2c3d4'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('POST https://api.github.com/gists'))).toBe(false);
    // Confirm Pantry migration pulled PantryWord and merged with GistWord
    expect(patchedGistCards.some((c) => c.word === 'PantryWord')).toBe(true);
    expect(patchedGistCards.some((c) => c.word === 'GistWord')).toBe(true);
  });
});
