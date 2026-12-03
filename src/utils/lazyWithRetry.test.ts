import assert from 'node:assert/strict';
import test from 'node:test';
import { importWithRetry, isDynamicImportError } from './lazyWithRetry.ts';

test('isDynamicImportError detects Vite/browser chunk fetch failures', () => {
  assert.equal(
    isDynamicImportError(
      new TypeError('Failed to fetch dynamically imported module: https://example.com/DailyDisbursementSheet.tsx'),
    ),
    true,
  );
  assert.equal(isDynamicImportError(new Error('Importing a module script failed.')), true);
  assert.equal(isDynamicImportError(new Error('ChunkLoadError: Loading chunk 4 failed')), true);
  assert.equal(isDynamicImportError(new Error('Regular runtime error')), false);
});

test('importWithRetry recovers on transient dynamic import error', async () => {
  let attempts = 0;
  const result = await importWithRetry(
    async () => {
      attempts++;
      if (attempts < 2) {
        throw new TypeError('Failed to fetch dynamically imported module: /src/components/DailyDisbursementSheet.tsx');
      }
      return { default: 'RecoveredComponent' };
    },
    { retries: 2, sleep: async () => undefined },
  );

  assert.equal(attempts, 2);
  assert.deepEqual(result, { default: 'RecoveredComponent' });
});

test('importWithRetry does not retry non-chunk errors', async () => {
  let attempts = 0;
  await assert.rejects(
    () =>
      importWithRetry(
        async () => {
          attempts++;
          throw new Error('Syntax error inside component');
        },
        { retries: 2, sleep: async () => undefined },
      ),
    /Syntax error inside component/,
  );
  assert.equal(attempts, 1);
});

test('importWithRetry rethrows after retries when reload callback declines', async () => {
  let attempts = 0;
  let reloadCalled = false;
  await assert.rejects(
    () =>
      importWithRetry(
        async () => {
          attempts++;
          throw new TypeError('Failed to fetch dynamically imported module: /src/components/DailyDisbursementSheet.tsx');
        },
        {
          retries: 2,
          sleep: async () => undefined,
          onUnrecoverableChunkError: () => {
            reloadCalled = true;
            return false;
          },
        },
      ),
    /Failed to fetch dynamically imported module/,
  );
  assert.equal(attempts, 3);
  assert.equal(reloadCalled, true);
});
