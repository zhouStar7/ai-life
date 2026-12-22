import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';

// Run against a seeded local dev:demo with AI_LIFE_WEB_PORT and a dedicated AI_LIFE_CDP.
const { AI_LIFE_CDP, AI_LIFE_WEB_PORT } = process.env;
test('pending outfit changes invalidate both save actions', {
  skip: !AI_LIFE_CDP || !AI_LIFE_WEB_PORT,
}, async () => {
  const browser = await chromium.connectOverCDP(AI_LIFE_CDP);
  const origin = 'http://127.0.0.1:' + Number(AI_LIFE_WEB_PORT);
  try {
    for (const change of ['exclude', 'weather', 'anchor', 'tweak', 'advisor']) {
      const weather = change === 'weather';
      const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
      page.setDefaultTimeout(6000);
      const writes = [];
      let snapshot;
      let pending = false;
      const gate = Promise.withResolvers();
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/api/snapshot') {
          snapshot = await (await route.fetch()).json();
          return route.fulfill({ json: { ...snapshot, weatherOn: !weather } });
        }
        if (url.pathname === '/api/session/weather') {
          return route.fulfill({ json: { snapshot: { ...snapshot, weatherOn: true, weatherLabel: '22°C 多云' } } });
        }
        if (change === 'advisor' && url.pathname.endsWith('/advise')) await gate.promise;
        if (pending && url.pathname.endsWith('/suggestions')) await gate.promise;
        if (route.request().method() === 'POST' && /\/(plans|outfits)$/.test(url.pathname)) {
          writes.push(route.request().postDataJSON());
          return route.abort();
        }
        return route.continue();
      });
      try {
        await page.goto(origin + '/wardrobe');
        const first = page.getByTestId('candidate-card-0');
        await first.waitFor();
        if (weather) await page.getByTestId('candidate-card-1').click();
        else await page.locator('button.collage-zone-shoe').click();
        if (change === 'advisor') {
          const advisor = page.getByTestId('request-advisor');
          const delayed = page.waitForRequest('**/advise');
          await advisor.click();
          assert.deepEqual((await delayed).postDataJSON().itemIds, ['w1', 'w2', 'w5']);
          await page.getByTestId('swap-option-w4').click();
          gate.resolve();
          await page.locator('[data-testid="request-advisor"]:enabled').waitFor();
          assert.equal(await page.locator('[data-testid^="preview-swap-"]:enabled').count(), 0);
          const fresh = page.waitForResponse('**/advise');
          await advisor.click();
          const response = await fresh;
          const edited = response.request().postDataJSON().itemIds;
          assert.deepEqual(edited, ['w1', 'w2', 'w4']);
          const swap = (await response.json()).swaps.find(option => option.replacementItemId !== 'w5');
          assert.ok(swap);
          await page.getByTestId('preview-swap-' + swap.id).click();
          await page.getByTestId('confirm-advisor-swap').click();
          assert.deepEqual(writes, []);
          const save = page.waitForRequest('**/plans');
          await page.getByTestId('save-outfit-plan').click();
          assert.deepEqual((await save).postDataJSON().itemIds,
            edited.map(id => id === swap.replaceItemId ? swap.replacementItemId : id));
          assert.equal(writes.length, 1);
          continue;
        }
        pending = true;
        const request = page.waitForRequest(req => req.url().endsWith('/suggestions'));
        if (weather) await page.locator('.workbench-weather-pill').click();
        else if (change === 'tweak') {
          await page.getByTestId('nl-refine-input').fill('更休闲');
          await page.getByTestId('nl-refine-submit').click();
        } else await page.getByTestId('action-' + change + '-selected').click();
        const query = (await request).postDataJSON();
        if (weather) assert.equal(query.weatherLabel, '22°C 多云');
        else if (change === 'anchor') assert.equal(query.anchorItemId, 'w5');
        else if (change === 'tweak') assert.equal(query.prompt, '更休闲');
        else assert.deepEqual(query.excludeItemIds, ['w5']);
        assert.equal(await first.count(), 0);
        assert.equal(await page.getByTestId('save-outfit-plan').count(), 0);
        assert.equal(await page.getByText('收藏为模板', { exact: true }).count(), 0);
        gate.resolve();
        await first.waitFor();
        await page.getByTestId('save-outfit-plan').waitFor();
        assert.deepEqual(writes, []);
      } finally {
        gate.resolve();
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});
