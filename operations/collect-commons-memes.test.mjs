import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { collectCommons } from './collect-commons-memes.mjs';

const original = Buffer.from('89504e470d0a1a0a616263', 'hex');
const sha = createHash('sha1').update(original).digest('hex');
const file = (pageid, license = 'cc-by-sa-4.0') => ({
  pageid, lastrevid: 121,
  imageinfo: [{
    mime: 'image/png', size: original.length, width: 400, height: 200, sha1: sha,
    url: 'https://upload.wikimedia.org/wikipedia/commons/1/11/meme.png',
    descriptionurl: 'https://commons.wikimedia.org/wiki/File:meme.png',
    extmetadata: {
      License: { value: license },
      Artist: { value: '<a href="/wiki/User:Example">Example &amp; Co.</a>' },
      ImageDescription: { value: '<b>Two panels</b> about editing.' },
    },
  }],
});
const page = (pages, continuation) => Response.json({
  query: { pages }, continue: continuation,
});

test('admitted Commons originals are downloaded once and persisted until processing succeeds', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'wtm-commons-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests = [];
  const fetcher = async (input) => {
    const url = new URL(input);
    requests.push(url);
    if (url.hostname === 'upload.wikimedia.org') return new Response(original);
    assert.equal(url.searchParams.get('gcmtitle'), 'Category:Reaction images');
    if (!url.searchParams.has('gcmcontinue')) {
      return page([file(1), file(2, 'cc-by-nc-4.0')], { continue: '||', gcmcontinue: 'more' });
    }
    return page([file(3)]);
  };

  let batch = await collectCommons('Category:Reaction_images', directory, 2, fetcher);
  assert.equal(batch.stats.downloaded, 1);
  assert.equal(batch.stats.omitted, 1);
  const [firstKey, entry] = batch.entries[0];
  assert.equal(entry.attribution, 'Example & Co.');
  assert.equal(entry.sources[0].excerpt, 'Two panels about editing.');
  assert.match(entry.licenseNote, /creativecommons.org\/licenses\/by-sa\/4.0/);
  assert.deepEqual(await readFile(join(dirname(batch.manifest), entry.image)), original);

  batch = await collectCommons('Reaction images', directory, 2, fetcher);
  assert.equal(batch.entries[0][0], firstKey);
  assert.equal(batch.entries.length, 2);
  assert.equal(batch.stats.cached, 1);
  assert.equal(requests.filter((url) => url.hostname === 'upload.wikimedia.org').length, 1);
  assert.equal(requests[2].searchParams.get('gcmcontinue'), 'more');
  await batch.complete(firstKey, 'checkpoint-that-needs-human-evidence');
  await batch.complete(batch.entries[1][0]);
  const saved = JSON.parse(await readFile(batch.manifest, 'utf8'));
  assert.deepEqual(saved.review[firstKey], { entry, checkpoint: 'checkpoint-that-needs-human-evidence' });

  batch = await collectCommons('Reaction images', directory, 2, fetcher);
  assert.equal(batch.entries.length, 0);
  assert.equal(batch.stats.seen, 2);
});

test('a failed download is retried before its category cursor can advance', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'wtm-commons-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let downloads = 0;
  const fetcher = async (input) => {
    const url = new URL(input);
    if (url.hostname === 'upload.wikimedia.org') {
      downloads += 1;
      return new Response(downloads === 1 ? Buffer.alloc(original.length) : original);
    }
    assert.equal(url.searchParams.has('gcmcontinue'), false);
    return page([file(1)], { continue: '||', gcmcontinue: 'more' });
  };
  let batch = await collectCommons('Reaction images', directory, 1, fetcher);
  assert.equal(batch.stats.failed, 1);
  assert.equal(batch.entries.length, 0);
  batch = await collectCommons('Reaction images', directory, 1, fetcher);
  assert.equal(batch.stats.downloaded, 1);
  assert.equal(batch.entries.length, 1);
  assert.equal(downloads, 2);
});
