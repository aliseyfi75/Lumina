import { test, expect } from 'playwright/test';
import { generateJSON, parseFileContent } from '../services/fileService';
import { sanitizeMediaUrl } from '../utils/security';
import { mergeFlashcardDecks } from '../utils/cardMerge';
import { updateGistDeck, getGistDeck, clearGistSyncCacheForTests, LUMINA_GIST_FILENAME } from '../services/gistService';
import { Flashcard, FlashcardStatus } from '../types';
import '../lumina-extension/background.js';

const ext = (globalThis as any).__luminaExtension;

test.describe('PR 2: Security, Sync Integrity & Extension Safety', () => {
  test('generateJSON strips sensitive cloudConfig secrets and preserves dailyGoal on round-trip', () => {
    const json = generateJSON({
      cards: [
        {
          id: 'sec-1',
          word: 'Bastion',
          partOfSpeech: 'noun',
          mainDefinition: 'An institution or place strongly defending principles.',
          status: FlashcardStatus.New,
          lastReviewed: 0,
          createdAt: 1700000000000,
        },
      ],
      studyHistory: { '2026-12-01': 5 },
      longestStreak: 3,
      dailyGoal: 20,
      cloudConfig: {
        provider: 'gist',
        gistToken: 'ghp_SUPER_SECRET_TOKEN_DO_NOT_LEAK',
        gistId: 'abc123456789',
        pantryId: '11111111-2222-3333-4444-555555555555',
      },
    });

    expect(json).not.toContain('ghp_SUPER_SECRET_TOKEN_DO_NOT_LEAK');
    expect(json).not.toContain('cloudConfig');

    const parsed = parseFileContent(json);
    expect(parsed.dailyGoal).toBe(20);
    expect(parsed.cards.length).toBe(1);
  });

  test('sanitizeMediaUrl blocks backslash protocol-relative URLs', () => {
    expect(sanitizeMediaUrl('/\\evil.com/payload.png')).toBeUndefined();
    expect(sanitizeMediaUrl('//evil.com/payload.png')).toBeUndefined();
    expect(sanitizeMediaUrl('./icons/icon-192.png')).toBe('./icons/icon-192.png');
    expect(sanitizeMediaUrl('https://example.com/img.png')).toBe('https://example.com/img.png');
  });

  test('mergeFlashcardDecks preserves missCount and does not leak stale nextReviewDate onto cards reset to New', () => {
    const now = Date.now();
    const localCard: Flashcard = {
      id: 'merge-1',
      word: 'Tenacious',
      partOfSpeech: 'adjective',
      mainDefinition: 'Tending to keep a firm hold of something.',
      status: FlashcardStatus.New,
      repetition: 0,
      lastReviewed: 0,
      statusUpdatedAt: now + 5000,
      nextReviewDate: undefined,
      missCount: 3,
      createdAt: now - 10000,
      updatedAt: now + 5000,
    };

    const remoteCard: Flashcard = {
      id: 'merge-1',
      word: 'Tenacious',
      partOfSpeech: 'adjective',
      mainDefinition: 'Tending to keep a firm hold of something.',
      status: FlashcardStatus.Mastered,
      repetition: 5,
      lastReviewed: now,
      statusUpdatedAt: now,
      nextReviewDate: now + 365 * 86400 * 1000,
      missCount: 1,
      createdAt: now - 10000,
      updatedAt: now,
    };

    const merged = mergeFlashcardDecks([localCard], [remoteCard]);
    expect(merged).toHaveLength(1);
    expect(merged[0].status).toBe(FlashcardStatus.New);
    expect(merged[0].missCount).toBe(3);
    expect(merged[0].nextReviewDate).toBeUndefined();
  });

  test('gistService syncs dailyGoal and card missCount losslessly', async () => {
    clearGistSyncCacheForTests();
    let storedContent = '';
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'PATCH' && url.includes('/gists/goal-gist-id')) {
        const body = JSON.parse(String(init?.body || '{}'));
        storedContent = body.files?.[LUMINA_GIST_FILENAME]?.content || '{}';
        return new Response(
          JSON.stringify({
            id: 'goal-gist-id',
            files: { [LUMINA_GIST_FILENAME]: { filename: LUMINA_GIST_FILENAME, content: storedContent } },
          }),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('/gists/goal-gist-id')) {
        return new Response(
          JSON.stringify({
            id: 'goal-gist-id',
            files: { [LUMINA_GIST_FILENAME]: { filename: LUMINA_GIST_FILENAME, content: storedContent } },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    try {
      await updateGistDeck('ghp_test_goal', 'goal-gist-id', {
        cards: [
          {
            id: 'g-miss-1',
            word: 'Recalcitrant',
            partOfSpeech: 'adjective',
            mainDefinition: 'Having an obstinately uncooperative attitude.',
            status: FlashcardStatus.Learning,
            repetition: 0,
            missCount: 4,
            lastReviewed: 1700000000000,
            createdAt: 1700000000000,
          },
        ],
        studyHistory: { '2026-12-01': 12 },
        longestStreak: 4,
        dailyGoal: 30,
        deletedCards: {},
      });

      const pulled = await getGistDeck('ghp_test_goal', 'goal-gist-id', { forceRefresh: true });
      expect(pulled.dailyGoal).toBe(30);
      expect(pulled.cards[0].missCount).toBe(4);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('extension Gist sync aborts without PATCHing if truncated raw_url fetch fails, and reads PAT from chrome.storage.local', async () => {
    ext.setRateLimitDelayForTests(0);
    const notifications: Array<{ title: string; message: string }> = [];
    let patchAttempted = false;

    (globalThis as any).chrome = {
      storage: {
        local: {
          get: async () => ({ luminaGistToken: 'ghp_local_only_secret_token' }),
          set: async () => {},
        },
        sync: {
          get: async () => ({
            luminaSyncProvider: 'gist',
            luminaGistId: 'abcdef1234567890abcdef12',
          }),
          remove: async () => {},
        },
      },
      notifications: {
        create: (opts: { title: string; message: string }) => notifications.push(opts),
      },
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url.includes('api.dictionaryapi.dev/api/v2/entries/en/ephemeral')) {
        return new Response(
          JSON.stringify([
            {
              word: 'ephemeral',
              meanings: [{ partOfSpeech: 'adjective', definitions: [{ definition: 'Short-lived.' }] }],
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('api.github.com/gists/abcdef1234567890abcdef12')) {
        return new Response(
          JSON.stringify({
            id: 'abcdef1234567890abcdef12',
            files: {
              [LUMINA_GIST_FILENAME]: {
                filename: LUMINA_GIST_FILENAME,
                truncated: true,
                content: '{"cards": [{"id":"partial"',
                raw_url: 'https://gist.githubusercontent.com/raw/truncated.json',
              },
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('gist.githubusercontent.com/raw/truncated.json')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      if (method === 'PATCH') {
        patchAttempted = true;
        return new Response('{}', { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    try {
      await expect(ext.handleAddToLumina('ephemeral')).rejects.toThrow(/Failed to fetch full Gist file/i);
      expect(patchAttempted).toBe(false);
      expect(notifications.some((n) => n.title.toLowerCase().includes('error'))).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
