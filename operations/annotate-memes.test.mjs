import assert from 'node:assert/strict';
import { test } from 'node:test';
import { annotate, createSolReviewer, finishProfile } from './sol-meme-review.mjs';

const image = { image: 'reaction.png', bytes: Buffer.from('fixture'), sources: [] };
const profile = {
  isMeme: true, title: '文件送出後才看到錯字', meaning: '發現錯誤時已經來不及',
  usageExamples: ['按下送出才發現有錯字'], emotions: ['懊惱'],
  aliases: [], imageText: 'OOPS', tags: ['手滑'],
};
const result = { ...profile, needsReview: false, unresolved: [], contextFacts: [] };
const passed = { accepted: true, confirmedContextFacts: [], issues: [] };
const rejected = { accepted: false, confirmedContextFacts: [], issues: [{ area: 'text', reason: '字很模糊' }] };
const evidence = { id: 'S1', url: 'https://example.com/meme', excerpt: 'The illustration was created by Chen.' };
const observations = (questions) => questions.map(({ area }) => ({
  area, status: 'observed', observation: '可確認', location: '圖中央',
}));
const steps = () => ({
  draft: async () => ({ ...profile, areas: ['text'] }),
  verify: async (questions) => observations(questions),
  revise: async () => result,
  accept: async () => passed,
});

test('independent verification receives the original and neutral questions without the draft', async () => {
  let call = 0;
  const reviewer = createSolReviewer(async (_schema, prompt, entry) => {
    assert.equal(entry, image);
    const data = JSON.parse(prompt.split('資料（JSON）\n')[1]);
    if (call++ === 0) return { ...profile, areas: ['text'] };
    if (call === 2) {
      assert.deepEqual(Object.keys(data), ['questions', 'sources']);
      assert.deepEqual(data.questions.map(({ area }) => area), ['text', 'subjects', 'actions', 'relation']);
      assert.ok(!prompt.includes(profile.title));
      return { answers: observations(data.questions) };
    }
    if (call === 3) return result;
    assert.deepEqual(Object.keys(data), ['result', 'sources']);
    return passed;
  });
  assert.equal(await annotate(image, {}, reviewer, async () => {}), 'ready');
  assert.equal(call, 4);
});

test('a copied quote does not allow background facts without explicit verification', () => {
  const withSource = { ...result, contextFacts: [{
    statement: '作者是陳姓插畫家。', sourceId: 'S1', quote: evidence.excerpt,
  }] };
  assert.equal(finishProfile(withSource, [evidence], passed), null);
  assert.equal(finishProfile(withSource, [{ ...evidence, excerpt: 'unrelated' }],
    { ...passed, confirmedContextFacts: [0] }), null);
  assert.match(finishProfile(withSource, [evidence],
    { ...passed, confirmedContextFacts: [0] }).profile.meaning, /陳姓插畫家/);
});

test('a supplemental round checks only flagged areas and applies whole-annotation acceptance again', async () => {
  const state = {};
  const checks = [];
  const services = {
    ...steps(),
    verify: async (questions, input) => {
      checks.push({ questions, input });
      return observations(questions);
    },
    planRetry: async (_draft, _issues, input) => {
      assert.equal(input.supplemental, image);
      return ['text', 'subjects'];
    },
    accept: async () => rejected,
  };
  assert.equal(await annotate(image, state, services, async () => {}), 'review');
  const supplement = { ...image, retry: { key: 'one', image, sources: [] } };
  assert.equal(await annotate(supplement, state, services, async () => {}), 'review');
  assert.equal(await annotate(supplement, state, services, async () => {}), 'review');
  assert.equal(await annotate({ ...supplement, retry: { ...supplement.retry, key: 'two' } },
    state, services, async () => {}), 'review');
  assert.equal(checks.length, 2);
  assert.deepEqual(checks[1].questions.map(({ area }) => area), ['text']);
  assert.equal(checks[1].input.supplemental, image);
  assert.equal(state.retry.acceptance, rejected);
});

test('resuming after a service error reuses the saved draft and independent observations', async () => {
  const state = {};
  const services = steps();
  await assert.rejects(annotate(image, state, { ...services, revise: async () => { throw Error('offline'); } },
    async () => {}), /offline/);
  const repeated = async () => { throw Error('unexpected re-run'); };
  assert.equal(await annotate(image, state, { ...services, draft: repeated, verify: repeated },
    async () => {}), 'ready');
});
