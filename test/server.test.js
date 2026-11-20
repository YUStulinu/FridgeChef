// Tests the HTTP API with the Anthropic call replaced by a fake, so no key or network is needed.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.ANTHROPIC_API_KEY = 'test-key';
const { app } = require('../server');

const realFetch = globalThis.fetch;
let modelReply = null; // { status, text } answered by the fake Anthropic API
let lastRequest = null;

globalThis.fetch = async (url, init) => {
  if (String(url).startsWith('https://api.anthropic.com/')) {
    lastRequest = JSON.parse(init.body);
    const { status = 200, text } = modelReply;
    const body = status === 200 ? JSON.stringify({ content: [{ type: 'text', text }] }) : text;
    return new Response(body, { status });
  }
  return realFetch(url, init);
};

let server;
let base;
before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const recipes = {
  recipes: [{ name: 'Omelette', description: 'Eggs.', timeMinutes: 10, difficulty: 'easy', cuisine: 'French',
    ingredientsHave: ['eggs'], ingredientsMissing: [], substitutions: [], steps: ['Beat', 'Cook'] }],
};

async function ask(body) {
  const res = await realFetch(`${base}/api/recipes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

test('a request without ingredients is rejected before any AI call', async () => {
  lastRequest = null;
  assert.equal((await ask({})).status, 400);
  assert.equal((await ask({ ingredients: [] })).status, 400);
  assert.equal((await ask({ ingredients: 'eggs' })).status, 400);
  assert.equal(lastRequest, null);
});

test('ingredients and preferences reach the prompt and a fenced reply is parsed', async () => {
  modelReply = { text: '```json\n' + JSON.stringify(recipes) + '\n```' };
  const r = await ask({
    ingredients: ['eggs', 'cheese'],
    preferences: { mealType: 'breakfast', maxTime: 15, restrictions: ['vegetarian', 'no nuts'], cuisine: 'French' },
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, recipes);
  const prompt = lastRequest.messages[0].content;
  assert.match(prompt, /Available ingredients: eggs, cheese\./);
  assert.match(prompt, /Preferred meal type: breakfast\./);
  assert.match(prompt, /Maximum prep time: 15 minutes\./);
  assert.match(prompt, /Dietary restrictions: vegetarian, no nuts\./);
  assert.match(prompt, /Preferred cuisine: French\./);
});

test('missing preferences get neutral defaults', async () => {
  modelReply = { text: JSON.stringify(recipes) };
  await ask({ ingredients: ['rice'] });
  const prompt = lastRequest.messages[0].content;
  assert.match(prompt, /meal type: any\./);
  assert.match(prompt, /prep time: no limit minutes\./);
  assert.match(prompt, /restrictions: none\./);
  assert.match(prompt, /cuisine: any\./);
});

test('a reply that is not JSON and an API error both become 502', async () => {
  modelReply = { text: 'Here are some ideas!' };
  let r = await ask({ ingredients: ['rice'] });
  assert.equal(r.status, 502);
  assert.equal(r.json.raw, 'Here are some ideas!');
  modelReply = { status: 500, text: 'boom' };
  r = await ask({ ingredients: ['rice'] });
  assert.equal(r.status, 502);
  assert.equal(r.json.details, 'boom');
});

test('the health check reports whether a key is configured', async () => {
  const res = await realFetch(`${base}/api/health`);
  assert.deepEqual(await res.json(), { ok: true, hasApiKey: true });
});
