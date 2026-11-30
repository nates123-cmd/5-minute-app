// Work it out (2026-11-30): he says how he thinks something works, the reply
// checks it. Offered on the Five's ending card and on a library row; closes
// with what he would say he learned and cards that are offered, never saved
// on their own. Wrong models he held become wrong answers in a later game.
import { test, expect } from '@playwright/test';
import { boot, seedSession } from './helper.js';
import { stubFive, reachEnd } from './five-stub.js';

test.beforeEach(async ({ page }) => { await seedSession(page); });

const patches = page => page.evaluate(() => window.__sb
  .filter(c => c.path.startsWith('card_threads') && c.method !== 'GET')
  .map(c => ({ method: c.method, body: JSON.parse(c.body) })));

test('the ending card offers something to work out, phrased from something you can see', async ({ page }) => {
  await stubFive(page, { claude: true });
  await boot(page, '/');
  await reachEnd(page);
  const offer = page.locator('.five-end [data-work-offer]');
  await expect(offer).toBeVisible();
  await expect(offer.locator('.work-q')).toHaveText('Do you understand how a kettle whistles?');
  await expect(offer.locator('[data-work-go]')).toHaveText(['Chart it', 'Not yet, show me']);
  // "A different one" turns to the next of today's topics without another call.
  const calls = await page.evaluate(() => window.__ai.length);
  await page.evaluate(() => document.querySelector('[data-work-other]').click());
  await expect(offer.locator('.work-q')).toHaveText('Do you understand why a contrail forms?');
  expect(await page.evaluate(() => window.__ai.length)).toBe(calls);
  // The ending is still an ending: nothing is mounted after it.
  expect(await page.evaluate(() => feedMounted[feedMounted.length - 1])).toBe('flow-mark');
});

test('with no topics the ending card shows no offer at all', async ({ page }) => {
  await stubFive(page);
  await boot(page, '/');
  await reachEnd(page);
  await expect(page.locator('.five-end [data-work-offer]')).toBeHidden();
});

test('Chart it: he goes first, the reply is checked against the rules, the thread is kept', async ({ page }) => {
  await stubFive(page, { claude: true });
  await boot(page, '/');
  await reachEnd(page);
  await page.evaluate(() => document.querySelector('[data-work-go="chart"]').click());
  await expect(page.locator('#screen-work')).toHaveClass(/active/);
  await expect(page.locator('.work-topic')).toHaveText('Do you understand how a kettle whistles?');
  await expect(page.locator('.deeper-msg')).toHaveCount(0);            // nothing said for him
  await page.locator('#work-input').fill('The water boils and steam escaping makes the noise.');
  await page.locator('#work-send').click();
  await expect(page.locator('.deeper-msg.is-a')).toContainText('Half right.');
  await expect(page.locator('.deeper-msg.is-q')).toHaveText('The water boils and steam escaping makes the noise.');
  const ai = await page.evaluate(() => window.__ai.filter(c => c.system.includes('work out how something works')));
  expect(ai.length).toBe(1);
  expect(ai[0].system).toContain('Never ask him a question');
  expect(ai[0].system).toContain('ONE analogy');
  expect(ai[0].system).toContain('Do you understand how a kettle whistles?');
  const saved = await patches(page);
  expect(saved[0].method).toBe('POST');
  expect(saved[0].body).toMatchObject({ card_slug: 'work-out', topic: 'Do you understand how a kettle whistles?', card_text: 'why a kettle whistles', closed_at: null });
  expect(saved[0].body.wrong_models).toEqual(['The whistle is the sound of the water boiling.']);
  // A second turn patches the same row, and the model sees its own earlier turn in the shape it answers in.
  await page.locator('#work-input').fill('So it is the gap that sets the pitch.');
  await page.locator('#work-send').click();
  await expect(page.locator('.deeper-msg.is-a')).toHaveCount(2);
  const again = await page.evaluate(() => window.__ai.filter(c => c.system.includes('work out how something works'))[1].messages);
  expect(again.length).toBe(3);
  expect(JSON.parse(again[1].content)).toMatchObject({ verdict: 'half' });
  expect((await patches(page)).map(c => c.method)).toEqual(['POST', 'PATCH']);
});

test('Not yet, show me: it goes first, and the nudge that asked is not shown as his words', async ({ page }) => {
  await stubFive(page, { claude: true });
  await boot(page, '/');
  await reachEnd(page);
  await page.evaluate(() => document.querySelector('[data-work-go="show"]').click());
  await expect(page.locator('.deeper-msg.is-a')).toContainText('blowing across a bottle');
  await expect(page.locator('.deeper-msg.is-q')).toHaveCount(0);
  // Done after only reading writes nothing up: there are no words of his to use.
  await page.evaluate(() => document.querySelector('[data-work-act="done"]').click());
  await expect(page.locator('#work-past')).toBeVisible();
  expect(await page.evaluate(() => window.__ai.some(c => String(c.messages.slice(-1)[0].content).includes('Write up the close')))).toBe(false);
});

test('Done writes up what he learned and offers cards; nothing is saved without a tap', async ({ page }) => {
  await stubFive(page, { claude: true });
  await boot(page, '/');
  await reachEnd(page);
  await page.evaluate(() => document.querySelector('[data-work-go="chart"]').click());
  await page.locator('#work-input').fill('Steam escaping makes the noise.');
  await page.locator('#work-send').click();
  await expect(page.locator('.deeper-msg.is-a')).toHaveCount(1);
  await page.evaluate(() => document.querySelector('[data-work-act="done"]').click());
  await expect(page.locator('.work-learned')).toHaveText('Steam squeezing through the small hole makes the sound, not the boiling.');
  await expect(page.locator('.work-started')).toHaveText(['The whistle is the sound of the water boiling.', 'The bubbles popping are what you hear.']);
  await expect(page.locator('#work-ask')).toBeHidden();
  const cardWrites = () => page.evaluate(() => window.__sb.filter(c => c.path.startsWith('flashcards') && c.method === 'POST').length);
  expect(await cardWrites()).toBe(0);
  await expect(page.locator('.work-card [data-work-card-act]')).toHaveText(['Keep', 'Edit', 'Skip']);
  await page.evaluate(() => document.querySelector('[data-work-card-act="keep"]').click());
  await expect(page.locator('.work-card .due-prov')).toHaveText('Kept');
  expect(await cardWrites()).toBe(1);
  const card = await page.evaluate(() => JSON.parse(window.__sb.find(c => c.path.startsWith('flashcards') && c.method === 'POST').body));
  expect(card).toMatchObject({ front: 'What makes a kettle whistle?', source: 'Worked out: why a kettle whistles' });
  const closed = (await patches(page)).pop().body;
  expect(closed.closed_at).toBeTruthy();
  expect(closed.learned.length).toBe(1);
  expect(closed.wrong_models.length).toBe(2);
});

test('Park it for later files the question in Look-ups and leaves the thread', async ({ page }) => {
  await stubFive(page, { claude: true });
  await boot(page, '/');
  await reachEnd(page);
  await page.evaluate(() => document.querySelector('[data-work-go="chart"]').click());
  await page.evaluate(() => document.querySelector('[data-work-act="park"]').click());
  await page.waitForFunction(() => window.__sb.some(c => c.path.startsWith('look_up_later') && c.method === 'POST'));
  const body = await page.evaluate(() => JSON.parse(window.__sb.find(c => c.path.startsWith('look_up_later') && c.method === 'POST').body));
  expect(body.question).toBe('Do you understand how a kettle whistles?');
  await expect(page.locator('#work-past')).toBeVisible();
});

test('a closed thread becomes a game question whose wrong answers are the models he held', async ({ page }) => {
  await stubFive(page, { journey: false, threads: [{
    id: 't1', topic: 'Do you understand how a kettle whistles?', card_text: 'why a kettle whistles', closed_at: '2026-11-29T10:00:00Z',
    updated_at: '2026-11-29T10:00:00Z', messages: [],
    learned: ['Steam squeezing through the small hole makes the sound.'],
    wrong_models: ['The bubbles popping are what you hear.', 'The whistle is the water boiling.'] }] });
  await boot(page, '/');
  await reachEnd(page);
  const game = await page.evaluate(() => feedItems().map(n => n._item).find(it => it && it.slug === 'game').data);
  expect(game.set).toBe('worked');
  expect(game.q).toBe('You worked out why a kettle whistles. Which of these is where you ended up?');
  expect(game.options.slice().sort()).toEqual(['Steam squeezing through the small hole makes the sound.', 'The bubbles popping are what you hear.', 'The whistle is the water boiling.'].sort());
  expect(game.options[game.answer]).toBe('Steam squeezing through the small hole makes the sound.');
});

test('the library row lists threads, reopens one, and counts only what is worked out', async ({ page }) => {
  await stubFive(page, { claude: true, wander: '0', threads: [{
    id: 't1', topic: 'Do you understand how a kettle whistles?', card_text: 'why a kettle whistles', closed_at: '2026-11-29T10:00:00Z',
    updated_at: '2026-11-29T10:00:00Z', learned: ['Steam through the gap.'], wrong_models: [],
    messages: [{ role: 'user', content: 'Steam.' }, { role: 'assistant', content: 'Right. Steam.', verdict: 'right', wrong: '' }] }] });
  await boot(page);
  await page.locator('#lib-work').click();
  await expect(page.locator('#screen-work')).toHaveClass(/active/);
  await expect(page.locator('#work-past .lib-row')).toHaveText(/Do you understand how a kettle whistles\?\s*Nov 29/);
  await expect(page.locator('#work-body [data-work-offer]')).toBeVisible();
  await page.locator('#work-past .lib-row').click();
  await expect(page.locator('.deeper-msg')).toHaveCount(2);
  await expect(page.locator('.work-learned')).toHaveText('Steam through the gap.');
  await expect(page.locator('#work-ask')).toBeHidden();
});

test('an unanswered look-up is researched behind a sitting, once a day', async ({ page }) => {
  await stubFive(page, { lul: [{ id: 'q1', question: 'What is mise en place', status: 'pending', answer: null, tl_dr: null },
    { id: 'q2', question: 'Sevastopol', status: 'pending', answer: 'A port.', tl_dr: 'A port.' }] });
  await page.addInitScript(() => { window.__research = []; });
  await boot(page, '/');
  await page.evaluate(() => { const real = lulResearch; lulResearch = async (id, q) => { window.__research.push(id); }; });
  await page.evaluate(() => { localStorage.removeItem('break_lul_backfill'); lulBackfill(); });
  await page.waitForFunction(() => window.__research.length > 0);
  expect(await page.evaluate(() => window.__research)).toEqual(['q1']);
  await page.evaluate(() => lulBackfill());
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.__research)).toEqual(['q1']);
});
