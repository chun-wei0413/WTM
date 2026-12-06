import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { digest, readState, saveState } from './meme-batch-files.mjs';

const API = 'https://commons.wikimedia.org/w/api.php';
const MAX_BYTES = 20 * 1024 * 1024;
const FORMATS = { 'image/jpeg': '.jpg', 'image/png': '.png' };
const METADATA = ['Artist', 'Attribution', 'ImageDescription', 'License', 'Restrictions'];
const USER_AGENT = 'WTM-MemeCollector/1.0 (open-source WTM personal meme library; Wikimedia Commons importer)';

function metadataText(field) {
  const html = String(field?.value ?? '');
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, entity) => {
      const value = entity.toLowerCase();
      if (!value.startsWith('#')) {
        return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[value];
      }
      const code = value.startsWith('#x') ? parseInt(value.slice(2), 16) : Number(value.slice(1));
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code) : whole;
    })
    .replace(/\s+/g, ' ').trim();
}

function commonsUrl(value, hostname, prefix) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.host === hostname && !url.username && !url.password
      && url.pathname.startsWith(prefix) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function recognizedLicense(metadata) {
  const code = metadataText(metadata.License).toLowerCase();
  if (metadataText(metadata.Restrictions)) return null;
  if (['pd', 'public domain', 'pdm', 'public-domain'].includes(code)) {
    return { label: '公有領域', url: 'https://creativecommons.org/publicdomain/mark/1.0/' };
  }
  if (['cc0', 'cc-zero', 'cc0-1.0'].includes(code)) {
    return { label: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' };
  }
  const cc = /^cc-(by(?:-sa)?)-(2\.0|2\.5|3\.0|4\.0)$/.exec(code);
  return cc ? { label: 'CC ' + cc[1].toUpperCase() + ' ' + cc[2],
    url: 'https://creativecommons.org/licenses/' + cc[1] + '/' + cc[2] + '/' } : null;
}

function admission(page) {
  const image = page.imageinfo?.[0];
  const metadata = image?.extmetadata ?? {};
  const license = recognizedLicense(metadata);
  const author = metadataText(metadata.Attribution) || metadataText(metadata.Artist);
  const pageUrl = commonsUrl(image?.descriptionurl, 'commons.wikimedia.org', '/wiki/File:');
  const sourceUrl = commonsUrl(image?.url, 'upload.wikimedia.org', '/wikipedia/commons/');
  const extension = FORMATS[image?.mime];
  const sha = image?.sha1?.toLowerCase();
  if (!license || !author || !pageUrl || !sourceUrl || !extension
      || !/^(?:[a-z\d]{31}|[a-f\d]{40})$/.test(sha ?? '')
      || !(image.size > 0 && image.size <= MAX_BYTES)
      || !(Math.min(image.width, image.height) >= 100)) return null;
  if (license.label.startsWith('CC BY') && /^(unknown|anonymous|own work|user)( author)?[.!]?$/i.test(author)) {
    return null;
  }
  const excerpt = metadataText(metadata.ImageDescription).slice(0, 1200);
  const licenseNote = license.label + '，' + license.url + '，保留原圖';
  return {
    sha, size: image.size, mime: image.mime,
    entry: {
      image: '../images/' + sha + extension, sourceUrl, pageUrl, attribution: author, licenseNote,
      sources: excerpt ? [{ url: pageUrl, sourceName: 'Wikimedia Commons', excerpt, license: licenseNote }] : [],
    },
  };
}

async function request(url, fetcher) {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetcher(url, {
      headers: { 'User-Agent': USER_AGENT, 'Api-User-Agent': USER_AGENT },
      redirect: 'error',
      signal: AbortSignal.timeout(45_000),
    });
    if (response.ok) return response;
    await response.body?.cancel();
    const retryAfter = response.headers.get('Retry-After');
    const wait = retryAfter === null ? 1000 * (attempt + 1)
      : /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
    if (attempt >= 2 || ![429, 502, 503, 504].includes(response.status) || !Number.isFinite(wait) || wait > 20_000) {
      throw Error('Wikimedia Commons HTTP ' + response.status);
    }
    await delay(Math.max(wait, 0));
  }
}

function matchesOriginal(bytes, candidate) {
  const hex = createHash('sha1').update(bytes).digest('hex');
  const sha = candidate.sha.length === 40 ? hex : BigInt('0x' + hex).toString(36).padStart(31, '0');
  const signature = candidate.mime === 'image/png' ? '89504e470d0a1a0a' : 'ffd8ff';
  return bytes.length === candidate.size && bytes.toString('hex', 0, signature.length / 2) === signature
    && sha === candidate.sha;
}

async function downloadOriginal(candidate, path, fetcher) {
  let cached;
  try { cached = await readFile(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (cached && matchesOriginal(cached, candidate)) return false;

  const response = await request(candidate.entry.sourceUrl, fetcher);
  const chunks = [];
  let bytesRead = 0;
  for await (const chunk of response.body) {
    bytesRead += chunk.length;
    if (bytesRead > candidate.size) throw Error('原圖超出 Commons 標示大小。');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (!matchesOriginal(bytes, candidate)) throw Error('原圖內容與 Wikimedia Commons 的指紋不符。');
  await writeFile(path, bytes, { mode: 0o600 });
  return true;
}

async function categoryPage(category, limit, continuation, fetcher) {
  const query = new URL(API);
  query.search = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', generator: 'categorymembers',
    gcmtitle: category, gcmtype: 'file', gcmsort: 'timestamp', gcmdir: 'desc', gcmlimit: String(limit),
    prop: 'info|imageinfo', iiprop: 'url|size|mime|sha1|extmetadata', iilimit: '1',
    iiextmetadatafilter: METADATA.join('|'), maxlag: '5',
    ...(continuation ? { continue: continuation.continue, gcmcontinue: continuation.gcmcontinue } : {}),
  });
  const result = await (await request(query, fetcher)).json();
  if (result.error) throw Error('Wikimedia Commons API ' + result.error.code);
  const pages = result.query?.pages ?? [];
  return {
    pages: pages.sort((left, right) => (left.index ?? 0) - (right.index ?? 0)),
    continuation: result.continue?.gcmcontinue ? result.continue : null,
  };
}

export async function collectCommons(categoryName, stateDir, limit, fetcher = fetch) {
  const name = categoryName.trim().replace(/^Category:/i, '').trim();
  if (!name || /[\u0000-\u001f|]/u.test(name)) throw Error('請提供 Wikimedia Commons 的分類名稱。');
  const category = 'Category:' + name.replaceAll('_', ' ');
  const commons = join(stateDir, 'commons');
  const directory = join(commons, digest(category).slice(0, 20));
  await mkdir(join(commons, 'images'), { recursive: true, mode: 0o700 });
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const queueFile = join(directory, 'queue.json');
  const queue = await readState(queueFile);
  queue.seen ??= {};
  queue.pending ??= {};
  const stats = { downloaded: 0, cached: 0, omitted: 0, seen: 0, failed: 0 };
  const pending = Object.keys(queue.pending).length;
  const available = limit - pending;
  if (available > 0) {
    let page;
    try {
      page = await categoryPage(category, available, queue.continuation, fetcher);
    } catch (error) {
      if (!pending) throw error;
      stats.failed += 1;
      console.error('Commons 分類掃描：' + error.message);
    }
    for (const file of page?.pages ?? []) {
      const key = file.pageid + ':' + file.lastrevid + ':' + (file.imageinfo?.[0]?.sha1 ?? '');
      if (Object.hasOwn(queue.seen, key)) {
        stats.seen += 1;
        continue;
      }
      const candidate = admission(file);
      if (candidate) {
        try {
          const downloaded = await downloadOriginal(candidate, join(directory, candidate.entry.image), fetcher);
          stats[downloaded ? 'downloaded' : 'cached'] += 1;
          queue.pending[key] = candidate.entry;
        } catch (error) {
          stats.failed += 1;
          console.error('Commons 檔案 ' + file.pageid + '：' + error.message);
          continue;
        }
      } else {
        stats.omitted += 1;
      }
      queue.seen[key] = true;
    }
    if (page) {
      if (!stats.failed) queue.continuation = page.continuation;
      await saveState(queueFile, queue);
    }
  }
  return {
    manifest: queueFile, entries: Object.entries(queue.pending).slice(0, limit), stats,
    async complete(key, review) {
      if (review) {
        queue.review ??= {};
        queue.review[key] = { entry: queue.pending[key], checkpoint: review };
      }
      delete queue.pending[key];
      await saveState(queueFile, queue);
    },
  };
}
