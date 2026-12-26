import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { testPorts } from '../../scripts/testPorts.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

test('personal workspace daily use in Chrome', async (t) => {
  const { webPort, apiPort } = await testPorts();
  const origin = `http://127.0.0.1:${webPort}`;
  const dir = await mkdtemp(join(tmpdir(), 'ai-life-browser-'));
  const shortcutToken = randomBytes(32).toString('base64url');
  const child = spawn('npm', ['run', 'dev'], {
    cwd: new URL('../../', import.meta.url), detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, DATABASE_URL: `file:${join(dir, 'browser.sqlite')}`, AI_LIFE_MEDIA_DIR: join(dir, 'media'),
      AI_LIFE_WEB_PORT: String(webPort), AI_LIFE_API_PORT: String(apiPort),
      AI_LIFE_SHORTCUT_TOKEN: shortcutToken, TZ: 'Asia/Shanghai',
    },
  });
  const stopped = once(child, 'exit');
  let log = '';
  child.stdout.on('data', (data) => { log += data; });
  child.stderr.on('data', (data) => { log += data; });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) process.kill(-child.pid, 'SIGTERM');
    await stopped;
    await rm(dir, { recursive: true, force: true });
  });
  const deadline = Date.now() + 60000;
  // Wait for this launcher before contacting a port another instance may already own.
  while (!log.includes('Local:') || !await fetch(origin).then((r) => r.ok, () => false)) {
    assert.equal(child.exitCode, null, log);
    assert.ok(Date.now() < deadline, log);
    await delay(100);
  }
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, timezoneId: 'Asia/Shanghai' });
  await page.route('https://fonts.googleapis.com/**', (route) => route.abort());
  page.setDefaultTimeout(8000);
  assert.equal((await fetch(`${origin}/api/snapshot`)).status, 401);
  await page.goto(origin);
  await page.getByLabel('显示名').fill('回归测试');
  await page.getByLabel('用户名').fill('browser-owner');
  await page.getByLabel('密码', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: '注册并进入' }).click();
  await page.getByRole('heading', { name: '今日概览' }).waitFor();
  const snapshot = async () => (await page.request.get(`${origin}/api/snapshot`)).json();
  await t.test('command palette searches and account menu dismisses', async () => {
    const search = page.getByRole('button', { name: '搜索页面、操作或生活记录' });
    const dialog = page.getByRole('dialog', { name: '搜索与快速操作' });
    await search.click();
    await dialog.waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await search.evaluate(node => node === document.activeElement), true);
    await page.keyboard.press('Control+k');
    await dialog.getByLabel('搜索页面、操作或生活记录').fill('衣橱');
    await dialog.getByRole('button', { name: /衣橱/ }).first().click();
    assert.match(page.url(), /wardrobe/);
    await page.goto(origin);
    const account = page.getByRole('button', { name: /账号菜单/ }).first();
    await account.click();
    assert.equal(await account.getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('Escape');
    assert.equal(await account.getAttribute('aria-expanded'), 'false');
  });
  await t.test('every module shares the desktop and mobile navigation', async () => {
    const mobileViewport = page.viewportSize();
    const desktopViewport = { width: 1440, height: 900 };
    const top = page.locator('.top');
    const rail = page.locator('.side');
    const mobileNav = page.locator('.tabbar');
    const fits = () => page.locator('.viewport').evaluate(node => node.scrollWidth <= node.clientWidth + 1);
    try {
      for (const [label, heading] of [
        ['今日概览', '今日概览'], ['衣橱', '我的衣橱'], ['饮食', '饮食'], ['家居', '家居'],
        ['出行', '出行'], ['支出统计', '支出统计'], ['设置', '设置'],
      ]) {
        await page.setViewportSize(desktopViewport);
        const link = rail.getByRole('link', { name: label, exact: true });
        await link.click();
        await page.getByRole('heading', { name: heading, level: 1, exact: true }).waitFor();
        assert.equal(await link.getAttribute('aria-current'), 'page');
        assert.equal(Math.round((await rail.boundingBox()).width), 80);
        assert.equal(Math.round((await top.boundingBox()).height), 63);
        const search = label === '衣橱'
          ? top.getByRole('searchbox', { name: '搜索衣橱' })
          : top.getByRole('button', { name: '搜索页面、操作或生活记录' });
        assert.equal(await search.isVisible(), true);
        assert.equal(await top.getByRole('button', { name: '今天想安排什么？' }).isVisible(), true);
        assert.ok(await fits(), `${label} fits the desktop viewport`);

        await page.setViewportSize(mobileViewport);
        assert.equal(await rail.isVisible(), false);
        assert.equal(await search.isVisible(), true);
        assert.equal(await top.getByRole('button', { name: /账号菜单/ }).isVisible(), true);
        assert.equal(await mobileNav.getByRole('button', { name: 'AI 安排' }).isVisible(), true);
        assert.ok(await fits(), `${label} fits the mobile viewport`);
      }
    } finally {
      await page.setViewportSize(mobileViewport);
      await page.goto(origin);
    }
  });
  await t.test('the desktop account menu opens beside the sidebar footer', async () => {
    const mobileViewport = page.viewportSize();
    await page.setViewportSize({ width: 1024, height: 360 });
    try {
      const sidebar = page.locator('.side');
      await sidebar.getByRole('button', { name: /账号菜单/ }).click();
      const menu = sidebar.locator('.account-popover');
      assert.ok(await menu.evaluate(node => {
        const { left, right, top, bottom } = node.getBoundingClientRect();
        const footer = node.closest('.user');
        const { right: footerRight } = footer.getBoundingClientRect();
        return left >= footerRight && right <= innerWidth && top >= 0 && bottom <= innerHeight
          && node.contains(document.elementFromPoint(right - 4, (top + bottom) / 2));
      }), 'the account popover stays beside the rail and above the workspace');
      const navigation = sidebar.getByRole('navigation', { name: '主导航' });
      await navigation.getByRole('link', { name: '支出统计' }).scrollIntoViewIfNeeded();
      await menu.getByRole('link', { name: '设置' }).click();
      await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
      await menu.waitFor({ state: 'hidden' });
    } finally {
      await page.setViewportSize(mobileViewport);
      await page.goto(origin);
    }
  });
  await t.test('appearance previews switch the whole app and persist after reload', async () => {
    const root = page.locator('html');
    const theme = () => root.getAttribute('data-theme');
    const app = page.locator('.app');
    const background = () => app.evaluate((node) => getComputedStyle(node).backgroundColor);
    assert.equal(await theme(), 'apple');
    const defaultBackground = await background();

    await page.getByRole('link', { name: '我的', exact: true }).click();
    const openAppearance = () => page.getByRole('button', { name: '外观', exact: true }).click();
    await openAppearance();
    const choices = page.getByRole('region', { name: '外观主题' });
    const dark = choices.getByRole('button', { name: /暗夜微光/ });
    await dark.waitFor();
    assert.equal(await choices.getByRole('button').count(), 5);
    assert.equal(await choices.getByRole('switch').isChecked(), true);
    await dark.press('Enter');
    assert.equal(await choices.getByRole('switch').isChecked(), false);
    assert.equal(await theme(), 'obsidian');
    assert.equal(await root.evaluate(node => getComputedStyle(node).colorScheme), 'dark');
    const darkBackground = await background();
    assert.notEqual(darkBackground, defaultBackground);
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#111215');

    await page.getByRole('button', { name: '生活', exact: true }).click();
    const menu = page.getByRole('dialog', { name: '我的生活' });
    assert.equal(await menu.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(26, 28, 33)');
    await menu.getByRole('link', { name: /饮食/ }).click();
    await page.getByTestId('add-meal').waitFor();
    assert.equal(await theme(), 'obsidian');
    assert.equal(await background(), darkBackground);
    await page.reload();
    await page.getByTestId('add-meal').waitFor();
    assert.equal(await theme(), 'obsidian');
    assert.equal(await background(), darkBackground);

    await page.getByRole('link', { name: '我的', exact: true }).click();
    await openAppearance();
    assert.equal(await dark.getAttribute('aria-pressed'), 'true');
    for (const [name, id, scheme] of [
      ['精致瑞士', 'swiss', 'light'],
      ['森林自然', 'forest', 'light'],
      ['温润纸感', 'warm', 'light'],
      ['苹果通透', 'apple', 'light'],
    ]) {
      const preview = choices.locator(`[data-theme="${id}"]`);
      const previewBackground = await preview.evaluate(node => getComputedStyle(node).backgroundColor);
      await choices.getByRole('button', { name }).click();
      assert.equal(await theme(), id);
      assert.equal(await root.evaluate(node => getComputedStyle(node).colorScheme), scheme);
      assert.equal(await background(), previewBackground);
    }
    assert.equal(await choices.getByRole('switch').isChecked(), false);
    assert.equal(await background(), defaultBackground);
    await page.getByRole('link', { name: '今日', exact: true }).click();
    await page.getByRole('heading', { name: '今日概览' }).waitFor();
  });
  await t.test('offline appearance stays member-scoped, persists across reload, syncs on reconnect, and isolates demo', async () => {
    const ownerSession = await (await page.request.get(`${origin}/api/auth/session`)).json();
    const ownerId = ownerSession.member.id;
    const ownerKey = `ai_life_appearance:${ownerId}`;
    const ownerPendingKey = `${ownerKey}:pending`;
    const publicKey = 'ai_life_appearance';
    const demoPreset = JSON.stringify({ lightTheme: 'warm', followSystem: true, darkLocked: false });
    const readStorage = (key) => page.evaluate((k) => localStorage.getItem(k), key);
    const root = page.locator('html');
    const openAppearance = async () => {
      await page.getByRole('link', { name: '我的', exact: true }).click();
      await page.getByRole('button', { name: '外观', exact: true }).click();
      await page.getByRole('region', { name: '外观主题' }).waitFor();
    };

    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [publicKey, demoPreset]);
    await openAppearance();
    const choices = page.getByRole('region', { name: '外观主题' });

    // 1. Offline change for owner while appearance endpoint is unreachable
    const abortAppearance = (route) => route.abort('failed');
    const abortSession = (route) => route.abort('failed');
    await page.route('**/api/settings/appearance', abortAppearance);
    await choices.getByRole('button', { name: /暗夜微光/ }).click();
    assert.equal(await root.getAttribute('data-theme'), 'obsidian');
    assert.equal(await choices.getByRole('switch').isChecked(), false);
    assert.equal(await readStorage(ownerPendingKey), '1');
    assert.deepEqual(JSON.parse(await readStorage(ownerKey)), { lightTheme: 'apple', followSystem: false, darkLocked: true });
    assert.equal(await readStorage(publicKey), demoPreset);

    // 2. Reload while fully offline (enters offlineAccount mode; check first paint & theme-color)
    await page.route('**/api/auth/session', abortSession);
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        const r = document.documentElement;
        window.__firstPaint = {
          theme: r.dataset.theme,
          dark: r.classList.contains('dark'),
          computedBg: getComputedStyle(r).backgroundColor,
          meta: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
        };
      });
    });
    await page.reload();
    await page.getByRole('button', { name: '退出登录' }).waitFor();
    const offlineFirstPaint = await page.evaluate(() => window.__firstPaint);
    assert.equal(offlineFirstPaint.theme, 'obsidian');
    assert.equal(offlineFirstPaint.dark, true);
    assert.equal(offlineFirstPaint.computedBg, 'rgb(17, 18, 21)');
    assert.equal(offlineFirstPaint.meta, '#111215');
    assert.equal(await root.getAttribute('data-theme'), 'obsidian');
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#111215');
    assert.equal(await readStorage(ownerPendingKey), '1');
    assert.equal(await readStorage(publicKey), demoPreset);

    // 3. Same member reconnects -> pending change uploads and clears pending flag
    await page.unroute('**/api/auth/session', abortSession);
    await page.unroute('**/api/settings/appearance', abortAppearance);
    const [uploadRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/settings/appearance') && r.request().method() === 'PUT'),
      page.reload(),
    ]);
    assert.equal(uploadRes.status(), 200);
    assert.equal(await readStorage(ownerPendingKey), '');
    await openAppearance();
    assert.equal(await root.getAttribute('data-theme'), 'obsidian');
    assert.equal(await choices.getByRole('switch').isChecked(), false);

    // 4. Create a second pending change for owner, switch to member B, verify full isolation
    const createMemberB = await page.request.post(`${origin}/api/auth/members`, {
      data: { username: 'browser-member-b', name: '成员B', password: 'test-password' },
    });
    assert.ok(createMemberB.ok(), `create member B failed: ${createMemberB.status()}`);
    await page.route('**/api/settings/appearance', abortAppearance);
    await choices.getByRole('button', { name: /森林自然/ }).click();
    assert.equal(await root.getAttribute('data-theme'), 'forest');
    assert.equal(await readStorage(ownerPendingKey), '1');
    assert.equal(await readStorage(publicKey), demoPreset);
    await page.unroute('**/api/settings/appearance', abortAppearance);

    await page.getByRole('button', { name: /账号菜单/ }).first().click();
    await page.getByRole('button', { name: '退出登录' }).click();
    await page.getByLabel('用户名').waitFor();
    await page.getByLabel('用户名').fill('browser-member-b');
    await page.getByLabel('密码', { exact: true }).fill('test-password');
    await page.getByRole('button', { name: '登录' }).click();
    await page.getByRole('link', { name: '今日', exact: true }).waitFor();
    assert.equal(await root.getAttribute('data-theme'), 'apple');
    assert.equal(await readStorage(ownerPendingKey), '1');
    assert.equal(await readStorage(publicKey), demoPreset);

    // 5. Log back in as owner -> owner's pending forest uploads and clears pending flag
    await page.getByRole('button', { name: /账号菜单/ }).first().click();
    await page.getByRole('button', { name: '退出登录' }).click();
    await page.getByLabel('用户名').waitFor();
    await page.getByLabel('用户名').fill('browser-owner');
    await page.getByLabel('密码', { exact: true }).fill('test-password');
    const [ownerUpload] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/settings/appearance') && r.request().method() === 'PUT'),
      page.getByRole('button', { name: '登录' }).click(),
    ]);
    assert.equal(ownerUpload.status(), 200);
    await page.getByRole('link', { name: '今日', exact: true }).waitFor();
    assert.equal(await root.getAttribute('data-theme'), 'forest');
    assert.equal(await readStorage(ownerPendingKey), '');
    assert.equal(await readStorage(publicKey), demoPreset);

    // Restore owner default appearance for subsequent tests
    await openAppearance();
    await choices.getByRole('switch').click();
    await choices.getByRole('button', { name: /苹果通透/ }).click();
    assert.equal(await choices.getByRole('switch').isChecked(), true);

    // 6. Same-origin demo first-frame isolation: member A active key is dark, public key is warm (light)
    const darkMemberPreset = JSON.stringify({ lightTheme: 'apple', followSystem: false, darkLocked: true });
    const demoViewport = page.viewportSize() ?? { width: 375, height: 812 };
    const matchHint = 'b'.repeat(64);
    const { createServer } = await import('vite');
    const previousMode = process.env.VITE_AI_LIFE_MODE;
    process.env.VITE_AI_LIFE_MODE = 'demo';
    const demo = await createServer({
      root: new URL('../', import.meta.url).pathname, cacheDir: join(dir, 'demo-vite'),
      server: { port: (await testPorts()).webPort, hmr: false },
    }).finally(() => {
      if (previousMode === undefined) delete process.env.VITE_AI_LIFE_MODE;
      else process.env.VITE_AI_LIFE_MODE = previousMode;
    });
    const demoPage = await browser.newPage({ viewport: demoViewport, timezoneId: 'Asia/Shanghai', colorScheme: 'light' });
    try {
      await demo.listen();
      // Serve Vite's demo modules at the personal origin. Hold React startup until both checks finish.
      await demoPage.context().addCookies([{ name: 'ailife-context', value: matchHint, url: origin }]);
      await demoPage.addInitScript(([memberId, hint, key, value, pub, preset]) => {
        localStorage.setItem('ai-life-active-account', JSON.stringify({ memberId, hint }));
        localStorage.setItem('ai_life_appearance_active', key);
        localStorage.setItem(key, value);
        localStorage.setItem(pub, preset);
      }, [ownerId, matchHint, ownerKey, darkMemberPreset, publicKey, demoPreset]);
      const sessions = [];
      await demoPage.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/api/auth/session') sessions.push(url.pathname);
        if (url.origin !== origin || url.pathname.startsWith('/api/')) return route.abort();
        const response = await route.fetch({ url: new URL(url.pathname + url.search, demo.resolvedUrls.local[0]).href });
        if (!route.request().isNavigationRequest()) return route.fulfill({ response });
        const body = (await response.text()).replace(/<script type="module" src="\/src\/main.tsx[^"]*"><\/script>/, '');
        await route.fulfill({ response, body });
      });
      await demoPage.goto(origin);
      const result = await demoPage.evaluate(async () => {
        const root = document.documentElement;
        const read = () => [root.dataset.theme, root.classList.contains('dark'), getComputedStyle(root).backgroundColor,
          document.querySelector('meta[name="theme-color"]').content];
        const head = read();
        await import('/src/index.css');
        const { demoMode, readSessionHint } = await import('/src/api/snapshot.ts');
        const account = JSON.parse(localStorage.getItem('ai-life-active-account'));
        const active = localStorage.getItem('ai_life_appearance_active');
        const matched = account.hint === readSessionHint() && active === 'ai_life_appearance:' + account.memberId;
        const dark = JSON.parse(localStorage.getItem(active)).darkLocked;
        const { restoreTheme } = await import('/src/theme.ts');
        root.dataset.theme = 'apple';
        restoreTheme();
        return { demoMode, matched, dark, head, restored: read() };
      });
      const warm = ['warm', false, 'rgb(246, 242, 234)', '#F6F2EA'];
      assert.deepEqual(result, { demoMode: true, matched: true, dark: true, head: warm, restored: warm });
      assert.deepEqual(sessions, []);
      console.log('demo pre-session', JSON.stringify(result), 'session requests', sessions.length);
    } finally {
      await demoPage.close();
      await demo.close();
    }

    // 7. Matching account + cookie in personal mode keeps dark member first-paint (no flash)
    const memberCtx = await browser.newContext({ viewport: demoViewport, timezoneId: 'Asia/Shanghai' });
    await memberCtx.addCookies([{ name: 'ailife-context', value: matchHint, url: origin, sameSite: 'Lax' }]);
    const memberPage = await memberCtx.newPage();
    await memberPage.route('https://fonts.googleapis.com/**', (route) => route.abort());
    await memberPage.addInitScript(([mId, mKey, mVal, pubKey, pubVal, h]) => {
      localStorage.setItem('ai-life-active-account', JSON.stringify({ memberId: mId, hint: h }));
      localStorage.setItem(mKey, mVal);
      localStorage.setItem(pubKey, pubVal);
      document.addEventListener('DOMContentLoaded', () => {
        const r = document.documentElement;
        window.__memberFirstPaint = {
          theme: r.dataset.theme,
          dark: r.classList.contains('dark'),
          computedBg: getComputedStyle(r).backgroundColor,
          meta: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
        };
      });
    }, [ownerId, ownerKey, darkMemberPreset, publicKey, demoPreset, matchHint]);
    await memberPage.route('**/api/auth/session', (route) => route.abort('failed'));
    await memberPage.goto(origin);
    const memberFirstPaint = await memberPage.evaluate(() => window.__memberFirstPaint);
    assert.equal(memberFirstPaint.theme, 'obsidian');
    assert.equal(memberFirstPaint.dark, true);
    assert.equal(memberFirstPaint.computedBg, 'rgb(17, 18, 21)');
    assert.equal(memberFirstPaint.meta, '#111215');
    await memberCtx.close();

    await page.getByRole('link', { name: '今日', exact: true }).click();
    await page.getByRole('heading', { name: '今日概览' }).waitFor();
  });
  await t.test('overview month selection and arrangement sheet remain accessible', async () => {
    const month = page.getByLabel('选择账本月份');
    await month.fill('2025-03');
    await page.getByText('2025 年 03 月累计支出').waitFor();
    await page.getByRole('button', { name: /查看完整账本/ }).click();
    assert.match(page.url(), /month=2025-03/);
    await page.goto(origin);
    const trigger = page.getByRole('button', { name: /帮我安排今天/ });
    await trigger.click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await page.waitForFunction(() => {
      const box = document.querySelector('[role="dialog"]')?.getBoundingClientRect();
      return box && Math.abs(box.right - window.innerWidth) < 2;
    });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await trigger.evaluate((node) => node === document.activeElement), true);
  });
  await t.test('arrangement opens from the mobile tabs, desktop header and overview cat', async () => {
    const cat = page.locator('.arrange-cat');
    const mobile = page.getByRole('button', { name: 'AI 安排', exact: true });
    const headerArrange = page.locator('.top').getByRole('button', { name: '今天想安排什么？', exact: true });
    const portrait = cat.locator('.arrange-cat-portrait');
    const dialog = page.getByRole('dialog', { name: '今天想安排什么？' });
    try {
      assert.equal(await headerArrange.isVisible(), false);
      assert.equal(await cat.isVisible(), false);
      await mobile.click();
      await dialog.waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });

      await page.setViewportSize({ width: 1279, height: 900 });
      assert.equal(await mobile.isVisible(), false);
      assert.equal(await cat.isVisible(), false);
      await headerArrange.click();
      await dialog.waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });

      await page.setViewportSize({ width: 1280, height: 900 });
      assert.equal(await headerArrange.isVisible(), true);
      assert.equal(await page.getByRole('button', { name: /帮我安排今天/ }).count(), 0);
      assert.equal(await cat.evaluate((button) => getComputedStyle(button).position), 'fixed');
      assert.ok(await portrait.evaluate(async (element) => {
        const source = getComputedStyle(element).backgroundImage.match(/^url\("(.+)"\)$/)?.[1];
        if (!source) return false;
        const image = new Image();
        image.src = source;
        await image.decode();
        return image.naturalWidth > 0;
      }));
      await page.keyboard.press('Tab');
      await cat.focus();
      await page.waitForFunction(() => {
        const portrait = document.querySelector('.arrange-cat:focus-visible .arrange-cat-portrait');
        return portrait && getComputedStyle(portrait).transform !== 'none';
      });
      await page.keyboard.press('Enter');
      await dialog.waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await cat.evaluate((button) => button === document.activeElement), true);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.equal(await portrait.evaluate((element) => getComputedStyle(element).transform), 'none');
      await cat.click();
      await dialog.waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
    } finally {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.setViewportSize({ width: 375, height: 812 });
    }
  });
  await t.test('a failed meal write preserves input and a retry persists once', async () => {
    await page.goto(`${origin}/diet`);
    await page.getByTestId('add-meal').click();
    const editor = page.getByRole('dialog', { name: '确认餐次' });
    const mealName = editor.getByLabel('吃了什么', { exact: true });
    await mealName.fill('自动回归青菜面');
    const path = '**/api/meals';
    await page.route(path, (route) => route.abort());
    const submit = editor.getByRole('button', { name: '确认入账' });
    await Promise.all([page.waitForEvent('requestfailed', (req) => req.url().endsWith('/api/meals')), submit.click()]);
    assert.equal(await mealName.inputValue(), '自动回归青菜面');
    assert.equal((await snapshot()).meals.length, 0);
    await page.unroute(path);
    await editor.getByRole('button', { name: '重新连接并刷新记录' }).click();
    await editor.getByText(/已刷新记录/).waitFor();
    await submit.click();
    await submit.waitFor({ state: 'detached' });
    await page.reload();
    await page.getByText('午餐 · 自动回归青菜面', { exact: true }).waitFor();
    assert.equal((await snapshot()).meals.length, 1);
  });
  await t.test('a shortcut queues one editable draft and the browser explicitly saves it', async () => {
    const url = `${origin}/api/shortcuts/meal-drafts`;
    const headers = {
      'content-type': 'application/json', authorization: `Bearer ${shortcutToken}`,
      'idempotency-key': 'shortcut-smoke-001',
    };
    const body = JSON.stringify({ text: '午餐一碗牛肉面', date: '2026-01-31' });
    const submitDraft = () => fetch(url, { method: 'POST', headers, body });
    assert.equal((await fetch(url, { method: 'POST', body })).status, 401);
    const first = await submitDraft();
    assert.equal(first.status, 200);
    const draft = await first.json();
    assert.deepEqual(await (await submitDraft()).json(), draft);
    assert.equal((await snapshot()).meals.length, 1);

    await page.goto(`${origin}/diet`);
    await page.getByRole('button', { name: '核对餐次' }).click();
    const editor = page.getByRole('dialog', { name: '确认餐次' });
    await editor.getByLabel('吃了什么', { exact: true }).fill('快捷指令牛肉面');
    await editor.getByRole('button', { name: '确认入账' }).click();
    await page.getByText('午餐 · 快捷指令牛肉面', { exact: true }).waitFor();
    const saved = (await snapshot()).meals.filter((meal) => meal.name === '快捷指令牛肉面');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].date, '2026-01-31');
    assert.deepEqual(await (await submitDraft()).json(), { id: draft.id, status: 'saved' });
  });
  await t.test('a CSV preserves the transaction date and cents', async () => {
    await page.goto(`${origin}/spending?month=2026-01`);
    const csv = '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号\n2026-01-31 12:20:00,商户消费,面馆,午餐,支出,12.34,零钱,支付成功,SMOKE01';
    const receipt = page.getByRole('dialog', { name: '导入回执' });
    async function importFile() {
      await page.getByTestId('import-bills').click();
      await page.locator('input[type=file][accept*="csv"]').setInputFiles({ name: 'sample.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
      await page.getByTestId('confirm-import').click();
    }
    await importFile();
    await receipt.getByText(/新增 1 笔/).waitFor();
    await receipt.getByRole('button', { name: '完成' }).click();
    await importFile();
    await receipt.getByText(/新增 0 笔/).waitFor();
    await receipt.getByText(/重复 1 笔/).waitFor();
    await page.reload();
    await page.getByText('面馆', { exact: true }).first().waitFor();
    const [row] = (await snapshot()).expenses;
    assert.equal(row.amount, 12.34);
    assert.equal(row.date, '2026-01-31');
  });
  await t.test('a train message is previewed before saving a packing list', async () => {
    await page.goto(`${origin}/travel`);
    await page.getByRole('button', { name: '粘贴行程' }).first().click();
    await page.locator('textarea').fill('【铁路12306】您已购2026年12月2日08:00上海虹桥至北京南G12次列车车票。');
    await page.getByRole('button', { name: '生成', exact: true }).click();
    assert.equal((await snapshot()).trips.length, 0);
    await page.getByRole('button', { name: '写入行程' }).click();
    await page.getByRole('heading', { name: '行李清单' }).waitFor();
    await page.reload();
    await page.getByRole('heading', { name: '行李清单' }).waitFor();
    const [trip] = (await snapshot()).trips;
    assert.ok(trip.timeline.length && trip.packing.length);
  });
  await t.test('wardrobe upload preserves transparent pixels and the original file', async () => {
    const results = await page.evaluate(async () => {
      const { itemPhotosFromFile } = await import('/src/wardrobePhotos.ts');
      const canvas = document.createElement('canvas');
      canvas.width = 32;
      canvas.height = 16;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'blue';
      ctx.fillRect(16, 0, 16, 16);
      const values = [];
      for (const type of ['image/png', 'image/webp']) {
        const input = canvas.toDataURL(type);
        const blob = await (await fetch(input)).blob();
        const { cover, originalCover } = await itemPhotosFromFile(new File([blob], 'shirt', { type }));
        const image = new Image();
        image.src = cover;
        await image.decode();
        ctx.clearRect(0, 0, 32, 16);
        ctx.drawImage(image, 0, 0);
        values.push([input === originalCover, ctx.getImageData(2, 2, 1, 1).data[3], ctx.getImageData(25, 2, 1, 1).data[3]]);
      }
      return values;
    });
    assert.deepEqual(results, [[true, 0, 255], [true, 0, 255]]);
  });
  await t.test('Taobao share text, clipboard cover and order bookmark become editable drafts', async (t) => {
    await page.goto(`${origin}/wardrobe`);
    await page.getByRole('button', { name: '粘贴订单' }).click();
    const order = page.getByRole('dialog', { name: '粘贴订单' });
    const text = order.getByLabel('订单商品');
    await text.fill('【淘宝】「白色亚麻衬衫」复制后打开淘宝');
    await text.evaluate((element) => {
      const png = atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4hQAAAAASUVORK5CYII=');
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([Uint8Array.from(png, (char) => char.charCodeAt(0))], 'cover.png', { type: 'image/png' }));
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    await order.getByAltText('待导入照片').waitFor();
    await order.getByText('设置淘宝收藏夹书签').click();
    const bookmark = await order.getByRole('link', { name: '导入到衣橱' }).getAttribute('href');
    assert.match(bookmark, /^javascript:/);
    await order.getByRole('button', { name: '生成草稿' }).click();
    const batch = page.getByRole('dialog', { name: '批量入库' });
    const name = batch.getByLabel('名称', { exact: true });
    assert.equal(await name.inputValue(), '白色亚麻衬衫');
    await batch.getByAltText('第 1 件单品照片').waitFor();
    assert.equal((await snapshot()).items.length, 0);
    assert.ok(await batch.evaluate((modal) => modal.scrollWidth <= modal.clientWidth));
    await name.fill('白色亚麻衬衫 · 夏季款');
    await batch.getByRole('button', { name: '确认入库' }).click();
    await page.locator('.item-card').getByRole('heading', { name: '白色亚麻衬衫 · 夏季款' }).waitFor();

    const orders = 'https://buyertrade.taobao.com/trade/itemlist/list_bought_items.htm';
    await page.route(orders, (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<div data-order-item>
        <div data-order-item-title>黑色直筒裤</div><div data-order-item-variant>M 码</div><div data-paid-unit-price>¥ 89.50</div>
      </div><div data-order-item>
        <div data-order-item-title>白色运动鞋</div><div data-order-item-variant>42 码</div><div data-listing-price>¥ 129</div>
      </div>`,
    }));
    t.after(() => page.unroute(orders));
    await page.goto(orders);
    await Promise.all([page.waitForURL(`${origin}/wardrobe*`, { waitUntil: 'domcontentloaded' }), page.evaluate((href) => {
      const link = document.createElement('a');
      link.href = href;
      document.body.append(link);
      link.click();
    }, bookmark)]);
    const imported = page.getByRole('dialog', { name: '淘宝书签导入' });
    await imported.getByText('黑色直筒裤 · M 码').waitFor();
    assert.equal(new URL(page.url()).hash, '');
    assert.equal((await snapshot()).items.length, 1);
    await imported.getByRole('button', { name: '生成草稿' }).click();
    const prices = batch.getByLabel('购入价格（元，选填）');
    assert.equal(await prices.nth(0).inputValue(), '89.5');
    assert.equal(await prices.nth(1).inputValue(), '');
    await batch.getByText('页面参考价 ¥129.00', { exact: true }).waitFor();
    await batch.getByRole('button', { name: '确认入库' }).click();
    await batch.waitFor({ state: 'detached' });
    await page.reload();
    await page.locator('.item-card').getByRole('heading', { name: '白色运动鞋 · 42 码' }).waitFor();
    const items = (await snapshot()).items;
    assert.equal(items.find((item) => item.name === '黑色直筒裤 · M 码').price, 89.5);
    assert.equal(items.find((item) => item.name === '白色运动鞋 · 42 码').price, null);
    const cover = items.find((item) => item.name === '白色亚麻衬衫 · 夏季款').cover;
    assert.equal((await page.request.get(`${origin}${cover}`)).status(), 200);

    const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4hQAAAAASUVORK5CYII=', 'base64');
    await page.route('https://img.alicdn.com/**', (route) => route.fulfill({ contentType: 'image/png', body: pngBytes }));
    t.after(() => page.unroute('https://img.alicdn.com/**'));

    const tmallDivDetail = 'https://trade.tmall.com/detail/orderDetail.htm?bizOrderId=1001';
    await page.route(tmallDivDetail, (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<div class="orderWrapper--a1">
        <div class="rowCard--b2">
          <a href="//detail.tmall.com/item.htm?id=712345678901"><img src="https://img.alicdn.com/bao/uploaded/i1/knit.png" style="width:80px;height:80px;display:block"></a>
          <div class="infoCol--c3">
            <a href="//detail.tmall.com/item.htm?id=712345678901">美利奴羊毛圆领针织衫<span style="opacity:0">复制标题</span></a>
            <a href="//trade.tmall.com/detail/orderSnap.htm?tradeID=1001">[交易快照]</a>
            <a href="//detail.tmall.com/item.htm?id=712345678901">再次购买</a>
            <div class="meta--d4">颜色分类：燕麦灰；尺码：L</div>
          </div>
          <div class="price--e5">¥ 299.00</div>
        </div>
        <section class="tb-recommend-list">
          <h2>猜你喜欢</h2>
          <div class="recCard--f6">
            <a href="//detail.tmall.com/item.htm?id=999999999999"><img src="https://img.alicdn.com/bao/uploaded/i1/ad.png" style="width:80px;height:80px;display:block"></a>
            <a href="//detail.tmall.com/item.htm?id=999999999999">推荐广告拖鞋</a>
          </div>
        </section>
      </div>`,
    }));
    t.after(() => page.unroute(tmallDivDetail));
    await page.goto(tmallDivDetail);
    await Promise.all([page.waitForURL(`${origin}/wardrobe*`, { waitUntil: 'domcontentloaded' }), page.evaluate((href) => {
      const link = document.createElement('a');
      link.href = href;
      document.body.append(link);
      link.click();
    }, bookmark)]);
    await imported.getByText('美利奴羊毛圆领针织衫 · 颜色分类：燕麦灰；尺码：L').waitFor();
    assert.equal(await imported.getByText(/推荐广告拖鞋/).count(), 0);
    assert.equal(await imported.getByText(/复制标题/).count(), 0);
    await imported.getByRole('button', { name: '取消' }).click();

    const tmallSpaDetail = 'https://trade.tmall.com/detail/orderDetail.htm?bizOrderId=1002';
    await page.route(tmallSpaDetail, (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<div class="page--x0">
        <div class="left--x1">
          <div class="status--s1">交易成功</div>
          <div class="actions--s2"><button>再买一单</button><button>加入购物车</button></div>
          <div class="shopBlock--s3">
            <div class="shopHeader--s4">
              <span>天猫</span><span>影视飓风官方旗舰店</span>
              <a href="//trade.tmall.com/detail/orderSnap.htm?tradeID=1002">查看交易快照 &gt;</a>
            </div>
            <div class="card--x2">
              <img src="https://img.alicdn.com/imgextra/i2/tshirt.png" style="width:88px;height:88px;display:block">
              <div class="text--x3">
                <div class="heading--x4">影视飓风"凉伴"二代抗菌短袖STORMCREW凉感速干T恤26夏季新款男女</div>
                <div class="meta--x5">清雾绿;M</div>
                <div class="tags--x6">退货宝 大促价保 不符包赔 假一赔四 极速退款 7天无理由退换</div>
                <div class="btns--x7"><button>加入购物车</button><button>申请售后</button><button>换货完成</button></div>
                <div class="banner--x8">换货成功 您已确认收货</div>
              </div>
              <div class="amountCol--x9">
                <div class="now--x10"><span>¥</span><span>63.20</span></div>
                <div class="old--x11" style="text-decoration:line-through"><span>¥ 99.00</span></div>
                <div class="qty--x12">x1</div>
              </div>
            </div>
          </div>
        </div>
        <aside class="right--r1">
          <div>付款详情</div>
          <div>商品总价 ¥ 99.00</div>
          <div>实付款 ¥ 63.20</div>
          <div>订单信息</div>
          <a href="//trade.tmall.com/detail/orderSnap.htm?tradeID=1002">发生交易争议时，可作为判断依据 &gt;</a>
        </aside>
      </div>`,
    }));
    t.after(() => page.unroute(tmallSpaDetail));
    await page.goto(tmallSpaDetail);
    await Promise.all([page.waitForURL(`${origin}/wardrobe*`, { waitUntil: 'domcontentloaded' }), page.evaluate((href) => {
      const link = document.createElement('a');
      link.href = href;
      document.body.append(link);
      link.click();
    }, bookmark)]);
    await imported.getByText('影视飓风"凉伴"二代抗菌短袖STORMCREW凉感速干T恤26夏季新款男女 · 清雾绿;M').waitFor();
    assert.equal(await imported.getByText(/查看交易快照|退货宝/).count(), 0);
    await imported.getByRole('button', { name: '生成草稿' }).click();
    await batch.getByText('页面参考价 ¥63.20', { exact: true }).waitFor();
    await batch.getByRole('button', { name: '关闭' }).click();
    await batch.waitFor({ state: 'detached' });
  });
  await t.test('wardrobe filters, item drawer and outfit actions work together', async () => {
    await page.goto(`${origin}/wardrobe`);
    const search = page.getByRole('searchbox', { name: '搜索衣橱' });
    const categories = page.getByRole('group', { name: '单品分类' });
    const cards = page.locator('.item-card');
    const fits = () => page.evaluate(() => [document.documentElement, ...document.querySelectorAll('.viewport,.modal')]
      .every((node) => node.scrollWidth <= node.clientWidth + 1));
    await page.setViewportSize({ width: 1440, height: 900 });
    try {
      const top = page.locator('.top');
      const rail = page.locator('.side');
      await top.getByRole('searchbox', { name: '搜索衣橱' }).waitFor();
      assert.equal(Math.round((await rail.boundingBox()).width), 80);
      assert.equal(await rail.getByRole('link', { name: '衣橱' }).getAttribute('aria-current'), 'page');
      assert.match(await top.locator('time').getAttribute('datetime'), /^\d{4}-\d{2}-\d{2}$/);
      const arrange = top.getByRole('button', { name: '今天想安排什么？' });
      await arrange.click();
      const arrangement = page.getByRole('dialog', { name: '今天想安排什么？' });
      await arrangement.waitFor();
      await page.keyboard.press('Escape');
      await arrangement.waitFor({ state: 'detached' });
      assert.equal(await arrange.evaluate((node) => node === document.activeElement), true);

      await page.setViewportSize({ width: 1024, height: 360 });
      const account = rail.getByRole('button', { name: /账号菜单/ });
      await account.click();
      assert.ok(await rail.locator('.account-popover').evaluate((node) => {
        const { left, right, top, bottom } = node.getBoundingClientRect();
        return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight
          && node.contains(document.elementFromPoint(right - 4, (top + bottom) / 2));
      }), 'the rail account menu fits and stays above the workspace');
      await page.keyboard.press('Escape');
      assert.equal(await account.evaluate((node) => node === document.activeElement), true);
      await page.setViewportSize({ width: 1440, height: 900 });

      await categories.getByRole('button', { name: '裤装' }).click();
      await search.fill('白色 通勤');
      await page.getByText('没有符合条件的单品').waitFor();
      await page.getByTestId('add-item').click();
      const create = page.getByRole('dialog', { name: '添加单品' });
      await create.getByLabel('名称').fill('青色针织衫');
      await create.getByLabel('颜色').fill('青色');
      await create.getByRole('button', { name: '保存', exact: true }).click();
      await cards.getByRole('heading', { name: '青色针织衫' }).waitFor();
      assert.equal(await search.inputValue(), '');
      assert.equal(await categories.getByRole('button', { name: '全部', exact: true }).getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('.wardrobe-grid').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length), 3);
      assert.ok(await fits());

      await categories.getByRole('button', { name: '上衣' }).click();
      await search.fill('通勤 青色');
      assert.equal(await cards.count(), 1);
      const trigger = cards.getByRole('button', { name: '查看 青色针织衫' });
      await trigger.focus();
      await page.keyboard.press('Enter');
      const detail = page.getByRole('dialog', { name: '单品详情' });
      await detail.getByRole('heading', { name: '青色针织衫' }).waitFor();
      await detail.getByRole('button', { name: '编辑单品' }).click();
      const edit = page.getByRole('dialog', { name: '编辑单品' });
      await edit.getByLabel('名称').fill('青色棉针织衫');
      await edit.getByRole('button', { name: '保存', exact: true }).click();
      await detail.getByRole('heading', { name: '青色棉针织衫' }).waitFor();
      await page.keyboard.press('Escape');
      await detail.waitFor({ state: 'detached' });
      assert.equal(await cards.getByRole('button', { name: '查看 青色棉针织衫' }).evaluate((node) => node === document.activeElement), true);
      assert.equal(await search.inputValue(), '通勤 青色');
      await page.getByRole('button', { name: '清空搜索' }).click();
      await categories.getByRole('button', { name: '全部', exact: true }).click();

      const preview = page.getByRole('list', { name: '推荐穿搭中的单品' });
      const before = await preview.getByRole('button').allTextContents();
      await page.getByTestId('adopt-outfit').click();
      await page.getByRole('button', { name: '已采纳' }).waitFor();
      assert.deepEqual(await preview.getByRole('button').allTextContents(), before);
      await page.getByRole('group', { name: '排序' }).getByRole('button', { name: '穿着频次', exact: true }).click();
      const counts = await cards.locator('.wardrobe-wear strong').allTextContents();
      assert.deepEqual(counts.map((label) => Number(label.match(/\d+/)[0])), [1, 1, 1, 0]);
      await page.getByRole('button', { name: '保存到穿搭集', exact: true }).click();
      await page.getByRole('button', { name: '已保存到穿搭集' }).waitFor();
      const calendarGrid = page.getByRole('grid', { name: /每日穿搭日历/ });
      await calendarGrid.waitFor();
      await calendarGrid.locator('.outfit-day.has-outfit').first().waitFor();
      const favorite = page.getByRole('button', { name: /收藏 今日推荐/ });
      await favorite.click();
      await page.getByRole('button', { name: /收藏 今日推荐/, pressed: true }).waitFor();
      await page.getByRole('button', { name: /套用 今日推荐/ }).click();
      await page.getByText('最近套用', { exact: true }).waitFor();
      await page.getByTestId('add-outfit').click();
      const outfitDialog = page.getByRole('dialog', { name: '记录每日穿搭' });
      const outfitPhotoPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4hQAAAAASUVORK5CYII=',
        'base64',
      );
      const todayStr = await top.locator('time').getAttribute('datetime');
      const sampleOutfitDate = `${todayStr.slice(0, 8)}${todayStr.endsWith('-03') ? '04' : '03'}`;
      await outfitDialog.getByLabel('穿搭日期').fill(sampleOutfitDate);
      await outfitDialog.getByLabel('穿搭名称').fill('周四通勤 OOTD');
      await outfitDialog.locator('input[type="file"]').setInputFiles({
        name: 'ootd.png',
        mimeType: 'image/png',
        buffer: outfitPhotoPng,
      });
      await outfitDialog.getByAltText('穿搭配图预览').waitFor();
      await outfitDialog.getByRole('button', { name: '保存到日历' }).click();
      await outfitDialog.waitFor({ state: 'detached' });
      const dayCell = calendarGrid.getByRole('button', { name: new RegExp(`${sampleOutfitDate}，周四通勤 OOTD`) });
      await dayCell.waitFor();
      assert.equal(await dayCell.locator('img').count(), 1);
      await page.getByRole('button', { name: '今天', exact: true }).click();
      await page.getByRole('button', { name: '换一换' }).click();
      await page.getByRole('button', { name: '采纳穿搭' }).waitFor();
      assert.notDeepEqual(await preview.getByRole('button').allTextContents(), before);

      await page.setViewportSize({ width: 375, height: 812 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.ok(await fits(), 'wardrobe fits a narrow mobile screen');
      assert.equal(await rail.isVisible(), false);
      assert.equal(await top.getByRole('searchbox', { name: '搜索衣橱' }).isVisible(), true);
      assert.equal(await page.getByRole('button', { name: 'AI 安排', exact: true }).isVisible(), true);
      await page.getByRole('link', { name: '查看今日穿搭' }).click();
      assert.equal(await page.getByRole('heading', { name: '今日穿搭' }).evaluate((node) => node === document.activeElement), true);
      await cards.getByRole('button', { name: '查看 青色棉针织衫' }).click();
      await detail.waitFor();
      assert.ok(await fits(), 'the item drawer fits a narrow mobile screen');
      await detail.getByRole('button', { name: '删除单品', exact: true }).click();
      const confirm = page.getByRole('dialog', { name: '删除单品' });
      await confirm.getByRole('button', { name: '取消' }).click();
      await detail.getByRole('heading', { name: '青色棉针织衫' }).waitFor();
      await detail.getByRole('button', { name: '删除单品', exact: true }).click();
      await confirm.getByRole('button', { name: '确认删除' }).click();
      await confirm.waitFor({ state: 'detached' });
      assert.ok(!(await snapshot()).items.some((item) => item.name === '青色棉针织衫'));
      await page.getByRole('link', { name: '查看账单' }).click();
      assert.equal(new URL(page.url()).searchParams.get('tag'), '衣');
    } finally {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.setViewportSize({ width: 375, height: 812 });
    }
  });
  await t.test('model discovery, capability tests and saving are independent', async (t) => {
    const path = '**/api/model/check';
    const gateway = 'http://127.0.0.1:3425';
    const imageModel = 'antigravity-bridge/gemini-4-neon';
    const requests = [];
    let legacy = false;
    await page.route(path, async (route) => {
      const { capability, model } = route.request().postDataJSON();
      requests.push(capability);
      if (capability === 'list') {
        const models = [imageModel, 'text-only', 'unknown'];
        const entries = [
          { id: imageModel, label: 'Gemini Neon', provider: 'Antigravity', inputs: ['text', 'image'] },
          { id: 'text-only', inputs: ['text'] },
          { id: 'unknown' },
        ];
        await route.fulfill({ json: legacy ? { models } : { models, entries } });
      } else if (capability === 'image') {
        await route.fulfill({ status: 502, json: { error: '上游模型额度已用尽，请检查额度。', code: 'quota_exhausted', upstreamStatus: 429 } });
      } else {
        await route.fulfill({ json: { model, capability } });
      }
    });
    t.after(() => page.unroute(path));
    await page.goto(`${origin}/settings`);
    const panel = page.getByRole('article', { name: '模型连接' });
    const address = panel.getByLabel('接口地址');
    const discover = panel.getByRole('button', { name: '获取模型列表' });
    const save = panel.getByRole('button', { name: '保存连接' });
    await address.fill(gateway);
    await discover.click();
    await panel.getByText('找到 3 个模型。').waitFor();
    assert.deepEqual(requests, ['list']);
    assert.equal((await snapshot()).model.configured, false);

    const search = panel.getByRole('searchbox', { name: '搜索模型' });
    const picker = panel.getByLabel('可用模型');
    await search.fill('antigravity');
    await panel.getByText('1 个匹配模型').waitFor();
    await search.clear();
    await panel.getByRole('checkbox', { name: '仅标注支持图片' }).check();
    await panel.getByText('1 个匹配模型').waitFor();
    await picker.selectOption(imageModel);
    await panel.getByText(/当前模型.*Gemini Neon.*Antigravity.*标注支持图片/).waitFor();
    assert.ok(await picker.evaluate(element => element.getBoundingClientRect().height >= 44));
    assert.ok(await panel.evaluate(element => element.scrollWidth <= element.clientWidth));
    assert.deepEqual(requests, ['list']);

    await panel.getByRole('button', { name: '测试文本能力' }).click();
    await panel.getByText('文本测试通过').waitFor();
    await panel.getByRole('button', { name: '测试识图能力' }).click();
    await panel.getByText(/识图测试失败.*额度/).waitFor();
    assert.equal(await panel.getByText('文本测试通过').count(), 1);
    assert.equal((await snapshot()).model.configured, false);

    await panel.getByRole('button', { name: '手动输入模型 ID' }).click();
    const manualId = panel.getByLabel('模型 ID', { exact: true });
    await manualId.fill('custom/model');
    await panel.getByText('文本未测试').waitFor();
    await panel.getByText('识图未测试').waitFor();
    await panel.getByLabel('API Key（选填）').fill('browser-test-key');
    await panel.getByText('当前修改尚未保存。').waitFor();
    await save.click();
    await panel.getByText('连接已保存。', { exact: true }).waitFor();
    assert.deepEqual((await snapshot()).model, { configured: true, baseUrl: gateway, model: 'custom/model' });
    assert.equal(await panel.getByLabel('API Key（选填）').inputValue(), '');

    await page.reload();
    assert.equal(await manualId.inputValue(), 'custom/model');
    await address.fill(`${gateway}/models`);
    await panel.getByText(/留空会沿用此地址已保存的凭据/).waitFor();
    legacy = true;
    await discover.click();
    await panel.getByText('找到 3 个模型。').waitFor();
    await picker.selectOption('unknown');
    await panel.getByText(/当前模型.*unknown.*图片能力未知/).waitFor();
    assert.deepEqual(requests, ['list', 'text', 'image', 'list']);
    assert.equal((await snapshot()).model.model, 'custom/model');

    const imageId = panel.getByLabel('生图模型 ID', { exact: true });
    await imageId.fill('image-test');
    await panel.getByRole('button', { name: '测试生图能力' }).click();
    await panel.getByText(/生图测试通过 · \d+ ms/).waitFor();
    await panel.getByRole('checkbox', { name: '复用文本模型的地址与密钥' }).uncheck();
    await panel.getByLabel('生图接口地址').fill('https://image.invalid/v1');
    const key = panel.getByLabel('生图 API Key（选填）');
    await key.fill(randomBytes(12).toString('hex'));
    await panel.getByRole('button', { name: '测试编辑能力' }).click();
    await panel.getByText(/编辑测试通过 · \d+ ms/).waitFor();
    assert.deepEqual(requests.slice(-2), ['image_gen', 'image_edit']);
    await save.click();
    await panel.getByText('连接已保存。', { exact: true }).waitFor();
    assert.equal(await key.inputValue(), '');
    await page.reload();
    assert.equal(await imageId.inputValue(), 'image-test');
    assert.equal(await key.inputValue(), '');
    assert.deepEqual((await snapshot()).imageModel, {
      baseUrl: 'https://image.invalid/v1', configured: true, model: 'image-test', useSameEndpoint: false,
    });
    assert.ok(await panel.evaluate(element => element.scrollWidth <= element.clientWidth));
  });

  await t.test('weather settings save and clear credentials without returning them', async () => {
    await page.goto(origin + '/settings');
    const weather = page.getByRole('article', { name: '天气', exact: true });
    await weather.getByLabel('天气城市').fill('三亚');
    await weather.getByLabel('和风天气 API Host').fill('demo.re.qweatherapi.com');
    const key = weather.getByLabel('和风天气 API Key');
    await key.fill(randomBytes(12).toString('hex'));
    const save = weather.getByRole('button', { name: '保存天气设置' });
    await save.click();
    await weather.getByText('和风天气', { exact: true }).waitFor();
    assert.equal(await key.inputValue(), '');
    await page.reload();
    assert.equal(await key.inputValue(), '');
    assert.equal(await weather.getByLabel('天气城市').inputValue(), '三亚');
    assert.deepEqual((await snapshot()).weatherSettings, {
      provider: 'qweather', configured: true, apiHost: 'demo.re.qweatherapi.com',
    });
    await weather.getByRole('button', { name: '清空和风配置' }).click();
    await save.click();
    await weather.getByText('Open-Meteo', { exact: true }).waitFor();
    assert.ok(await weather.evaluate(element => element.scrollWidth <= element.clientWidth));
  });
});
