import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import {
  acquireLock,
  fetchCatalog,
  loadConfig,
  loadState,
  publishNextThemePack,
  releaseLock,
  saveState,
} from '../features/publisher.ts';
import {
  FORCE_POST_NEXT_VALUE,
  parseQueueInput,
  resolveSelectedFormValue,
} from '../features/logic.ts';

export const forms = new Hono();

function extractValues(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object') {
    return {};
  }
  const obj = body as Record<string, unknown>;
  if (obj.values && typeof obj.values === 'object') {
    return obj.values as Record<string, unknown>;
  }
  return obj;
}

forms.post('/queue-themes-submit', async (c) => {
  let lockValue: string | null = null;
  try {
    lockValue = await acquireLock();
    if (!lockValue) {
      return c.json<UiResponse>(
        {
          showToast: {
            text: 'Bot is currently publishing; please retry saving the queue in a moment.',
          },
        },
        200
      );
    }
    const values = extractValues(await c.req.json());
    const rawInput = String(values.queueInput ?? '');
    const config = await loadConfig();
    const state = await loadState();
    const catalog = await fetchCatalog(config);
    const parsedQueue = parseQueueInput(rawInput, catalog.packs);

    await saveState({
      ...state,
      themeQueue: parsedQueue,
      lastSeenSettingsQueue: config.themeQueueRaw.trim(),
    });

    if (parsedQueue.length === 0) {
      return c.json<UiResponse>(
        {
          showToast: {
            text: `Theme queue cleared — bot will use the ${catalog.packs.length}-pack randomizer.`,
            appearance: 'success',
          },
        },
        200
      );
    }

    return c.json<UiResponse>(
      {
        showToast: {
          text: `Queued ${parsedQueue.length} theme pack(s): ${parsedQueue.slice(0, 4).join(', ')}${parsedQueue.length > 4 ? '…' : ''}`,
          appearance: 'success',
        },
      },
      200
    );
  } catch (error) {
    console.error('Failed to save theme queue:', error);
    return c.json<UiResponse>(
      {
        showToast: {
          text: `Failed to update queue: ${error instanceof Error ? error.message : 'error'}`,
        },
      },
      200
    );
  } finally {
    if (lockValue) {
      await releaseLock(lockValue);
    }
  }
});

forms.post('/force-post-theme-submit', async (c) => {
  try {
    const values = extractValues(await c.req.json());
    const selectedPackId = resolveSelectedFormValue(values.packId);
    const packId =
      selectedPackId && selectedPackId !== FORCE_POST_NEXT_VALUE ? selectedPackId : undefined;
    const outcome = await publishNextThemePack({
      force: true,
      ...(packId ? { packId } : {}),
    });
    if (outcome.posted) {
      const resetNote = outcome.cycleReset ? ' (pack cycle reset!)' : '';
      return c.json<UiResponse>(
        {
          showToast: {
            text: `Posted ${outcome.packName ?? outcome.packId}${resetNote}`,
            appearance: 'success',
          },
          ...(outcome.postUrl ? { navigateTo: outcome.postUrl } : {}),
        },
        200
      );
    }
    const detail = outcome.detail ? ` (${outcome.detail.slice(0, 120)})` : '';
    return c.json<UiResponse>(
      {
        showToast: {
          text: `Theme post skipped: ${outcome.reason ?? 'unknown'}${detail}`,
        },
      },
      200
    );
  } catch (error) {
    console.error('Manual theme post failed:', error);
    return c.json<UiResponse>(
      {
        showToast: {
          text: `Theme post failed: ${error instanceof Error ? error.message : 'error'}`,
        },
      },
      200
    );
  }
});
