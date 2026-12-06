import { spawn } from 'node:child_process';
import { closeSync, openSync, unlinkSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { collectCommons } from './collect-commons-memes.mjs';
import { digest, readState, saveState } from './meme-batch-files.mjs';
import { annotate, createSolReviewer } from './sol-meme-review.mjs';

const MODEL = 'gpt-6.2-sol';
const STATE_VERSION = 2;
const TYPES = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
};
function codexEnvironment() {
  const allowed = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|LOCALAPPDATA|APPDATA|TEMP|TMP|TMPDIR|CODEX_HOME|OPENAI_API_KEY|OPENAI_BASE_URL|XDG_CONFIG_HOME|XDG_DATA_HOME|LD_LIBRARY_PATH|HTTPS?_PROXY|NO_PROXY|SSL_CERT_FILE|NODE_EXTRA_CA_CERTS)$/i;
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => allowed.test(name)));
}

async function askCodex(schema, prompt, entry, model) {
  const scratch = await mkdtemp(join(tmpdir(), 'wtm-annotation-'));
  const schemaFile = join(scratch, 'schema.json');
  const output = join(scratch, 'result.json');
  try {
    await writeFile(schemaFile, JSON.stringify(schema));
    const args = ['exec', '--model', model, '--sandbox', 'read-only', '--skip-git-repo-check',
      '--ignore-user-config', '--ephemeral', '--output-schema', schemaFile, '--output-last-message', output];
    if (entry) {
      const attachment = join(scratch, `original${extname(entry.image).toLowerCase()}`);
      await writeFile(attachment, entry.bytes);
      args.push('--image', attachment);
      if (entry.supplemental) {
        const supplemental = join(scratch, 'supplemental' + extname(entry.supplemental.image).toLowerCase());
        await writeFile(supplemental, entry.supplemental.bytes);
        args.push('--image', supplemental);
      }
    }
    await new Promise((resolveRun, reject) => {
      const child = spawn('codex', [...args, '-'], {
        cwd: scratch, env: codexEnvironment(), stdio: ['pipe', 'ignore', 'ignore'],
        signal: AbortSignal.timeout(240_000), windowsHide: true,
      });
      child.once('error', () => reject(Error('Codex 無法啟動或執行逾時。請確認 CLI 已安裝且可登入。')));
      child.once('close', (status) => status === 0
        ? resolveRun() : reject(Error(`Codex 回傳狀態 ${status}。請確認已登入且可使用所選模型。`)));
      child.stdin.on('error', () => { /* The process exit reports a failed write. */ });
      child.stdin.end(prompt, 'utf8');
    });
    return JSON.parse(await readFile(output, 'utf8'));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

function publicUrl(value, field) {
  if (!value) return undefined;
  let url;
  try { url = new URL(value); } catch { throw Error(`${field} 須為公開來源網址。`); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw Error(`${field} 須為不含登入資訊的 HTTP 或 HTTPS 網址。`);
  }
  return url.href;
}

function readSources(records = [], offset = 0) {
  if (!Array.isArray(records)) throw Error('來源須為陣列。');
  return records.map((record, i) => {
    if (typeof record?.excerpt !== 'string' || !record.excerpt.trim() || record.excerpt.length > 1200 || !record.url) {
      throw Error('來源證據須填寫網址及不超過 1,200 字的引文。');
    }
    return {
      id: 'S' + (offset + i + 1), url: publicUrl(record.url, 'sources.url'), excerpt: record.excerpt.trim(),
      sourceName: record.sourceName ?? '', license: record.license ?? '',
    };
  });
}

async function readImage(value, manifest) {
  if (typeof value !== 'string' || !value.trim()) throw Error('批次清單的圖片路徑有誤。');
  const image = resolve(dirname(manifest), value);
  const mime = TYPES[extname(image).toLowerCase()];
  if (!mime) throw Error('批次標註僅支援 JPG 或 PNG。');
  return { image, mime, bytes: await readFile(image) };
}

async function loadEntry(row, manifest) {
  const original = await readImage(row?.image, manifest);
  const sources = readSources(row.sources);
  const retrySources = readSources(row.retrySources, sources.length).filter(({ excerpt }) =>
    !sources.some((source) => source.excerpt.includes(excerpt)));
  const retryImage = row.retryImage === undefined ? undefined : await readImage(row.retryImage, manifest);
  const isNewImage = retryImage && !retryImage.bytes.equals(original.bytes);
  const retry = (retrySources.length || isNewImage) ? {
    key: digest(JSON.stringify({ sources: retrySources, image: isNewImage ? digest(retryImage.bytes) : null })),
    sources: retrySources,
    image: isNewImage ? retryImage : undefined,
  } : undefined;
  return {
    ...original, sources, retry,
    sourceUrl: publicUrl(row.sourceUrl, 'sourceUrl'), pageUrl: publicUrl(row.pageUrl, 'pageUrl'),
    attribution: row.attribution, licenseNote: row.licenseNote,
  };
}

function importTarget(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw Error('WTM 匯入須使用本機 HTTP 或 HTTPS 網址。');
  }
  if (url.username || url.password) throw Error('請用 WTM_TOKEN 提供憑證。');
  return new URL('/api/admin/collection/annotated', url);
}

function imagePart(form, entry) {
  form.set('file', new Blob([entry.bytes], { type: entry.mime }), basename(entry.image));
}

async function preflight(target, entry) {
  const form = new FormData();
  imagePart(form, entry);
  const outcome = await adminRequest(target, '/api/admin/collection/preflight', 'POST', form);
  if (!['ELIGIBLE', 'DUPLICATE', 'REJECTED'].includes(outcome?.status)) {
    throw Error('WTM 傳回無法辨識的圖片檢查結果。');
  }
  return outcome;
}

async function upload(target, entry, annotation) {
  const { title, profile, evidence } = annotation;
  const { sourceUrl, pageUrl, attribution, licenseNote } = entry;
  const primary = evidence[0];
  const reference = primary && { text: primary.quote, url: primary.url,
    sourceName: primary.sourceName, license: primary.license };
  const form = new FormData();
  form.set('annotation', new Blob([JSON.stringify({
    title, profile, sourceUrl, pageUrl, attribution, licenseNote, reference,
  })], { type: 'application/json' }), 'annotation.json');
  imagePart(form, entry);
  const result = await adminRequest(target, target.pathname, 'POST', form);
  if (!['IMPORTED', 'DUPLICATE'].includes(result.status)) throw Error('WTM 拒絕匯入，請檢查圖片尺寸及格式。');
  return result;
}

async function adminRequest(target, path, method = 'GET', body) {
  const response = await fetch(new URL(path, target), {
    method, headers: { Authorization: 'Bearer ' + process.env.WTM_TOKEN },
    body, redirect: 'error', signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw Error(method + ' ' + path + ' 回傳 HTTP ' + response.status);
  return response.status === 204 ? undefined : response.json();
}

async function authenticate(target) {
  if (!process.env.WTM_TOKEN && ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
      && process.env.WTM_ADMIN_PASSWORD) {
    const response = await fetch(new URL('/api/auth/login', target), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        username: process.env.WTM_ADMIN_USERNAME || 'admin',
        password: process.env.WTM_ADMIN_PASSWORD,
      }),
    });
    if (!response.ok) throw Error('WTM 管理員登入失敗（HTTP ' + response.status + '）。');
    process.env.WTM_TOKEN = (await response.json()).token || '';
  }
  if (!process.env.WTM_TOKEN) throw Error('匯入前請提供 WTM_TOKEN，或使用本機 .env 的管理員設定。');
  await adminRequest(target, '/api/admin/collection/status');
}

function lockBatch(directory) {
  const path = join(directory, 'batch.lock');
  try {
    closeSync(openSync(path, 'wx', 0o600));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw Error('此批次目錄正在使用。若上次遭強制結束，確認批次程式已停止後可移除 ' + path);
  }
  const cleanup = () => { try { unlinkSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; } };
  const interrupt = () => process.exit(130);
  const terminate = () => process.exit(143);
  process.once('exit', cleanup);
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', terminate);
  return () => {
    process.off('exit', cleanup);
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
    cleanup();
  };
}

async function approve(target, id) {
  if (!/^[\da-f-]{36}$/i.test(id)) throw Error('WTM 回傳無效的圖片 ID。');
  const path = '/api/admin/templates/' + id;
  const template = await adminRequest(target, path);
  if (template.status === 'APPROVED') return;
  if (template.status !== 'DRAFT') throw Error('WTM 圖片狀態不是待發布。');
  await adminRequest(target, path + '/approve', 'POST');
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'state-dir': { type: 'string', default: '.wtm-annotations' },
      'sol-model': { type: 'string', default: MODEL },
      'commons-category': { type: 'string' },
      limit: { type: 'string', default: '10' },
      'stage-only': { type: 'boolean' },
      'import-url': { type: 'string' },
      publish: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log('node operations/annotate-memes.mjs MANIFEST.json | --commons-category CATEGORY [--limit 10]');
    console.log('  [--state-dir PATH] [--stage-only] [--import-url WTM_URL [--publish]]');
    return;
  }
  const category = values['commons-category'];
  if ((category === undefined && positionals.length !== 1) || (category !== undefined && positionals.length)) {
    throw Error('請提供一個批次清單或 Wikimedia Commons 分類（使用 --help 查看用法）。');
  }
  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw Error('--limit 須介於 1 到 50。');
  const target = values['import-url'] ? importTarget(values['import-url']) : null;
  if (values.publish && !target) throw Error('--publish 須搭配 --import-url。');
  if (values.publish && values['stage-only']) throw Error('--publish 與 --stage-only 請擇一使用。');
  if (category && !target && !values['stage-only']) throw Error('Commons 批次請指定 --import-url 或 --stage-only。');
  if (target) await authenticate(target);
  const stateDir = resolve(values['state-dir']);
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const unlock = lockBatch(stateDir);
  try {
    await runBatch({ category, manifestPath: positionals[0], values, stateDir, target, limit });
  } finally {
    unlock();
  }
}

async function runBatch({ category, manifestPath, values, stateDir, target, limit }) {
  let batch;
  if (category !== undefined) {
    batch = await collectCommons(category, stateDir, limit);
    const { downloaded, cached, omitted, seen, failed } = batch.stats;
    console.log('Commons：新下載 ' + downloaded + '、快取 ' + cached + '、略過 ' + omitted
      + '、已掃描 ' + seen + '、取得失敗 ' + failed + '、待處理 ' + batch.entries.length);
    if (failed) process.exitCode = 1;
  } else {
    const manifest = resolve(manifestPath);
    const entries = JSON.parse((await readFile(manifest, 'utf8')).replace(/^\uFEFF/, ''));
    if (!Array.isArray(entries) || !entries.length) throw Error('批次清單須為非空 JSON 陣列。');
    batch = { manifest, entries: entries.map((row, index) => [index, row]), complete: async () => {} };
  }
  const stageOnly = values['stage-only'];
  const model = values['sol-model'];
  let modelCalls = 0;
  const services = createSolReviewer((schema, prompt, entry) => {
    modelCalls += 1;
    return askCodex(schema, prompt, entry, model);
  });
  const seen = new Set();
  const pendingIndex = [];

  for (const [i, [queueKey, row]] of batch.entries.entries()) {
    const label = '[' + (i + 1) + '] ';
    try {
      const entry = await loadEntry(row, batch.manifest);
      const imageHash = digest(entry.bytes);
      if (seen.has(imageHash)) {
        console.log(label + 'SAME_BATCH');
        if (!stageOnly) await batch.complete(queueKey);
        continue;
      }
      const stateKey = digest(JSON.stringify({
        version: STATE_VERSION, model, image: imageHash, sources: entry.sources,
      }));
      const stateFile = join(stateDir, stateKey + '.json');
      const state = await readState(stateFile);
      const save = () => saveState(stateFile, state);
      const key = target?.href;
      const recordedImport = state.imports?.[key];
      if (target && (stageOnly || !recordedImport)) {
        const result = await preflight(target, entry);
        if (stageOnly || result.status !== 'ELIGIBLE') {
          console.log(label + result.status + (result.templateId ? ' ' + result.templateId : ''));
          seen.add(imageHash);
          if (!stageOnly) await batch.complete(queueKey);
          continue;
        }
      }
      if (stageOnly) {
        console.log(label + 'STAGED');
        seen.add(imageHash);
        continue;
      }
      const outcome = await annotate(entry, state, services, save);
      state.outcome = outcome;
      await save();
      seen.add(imageHash);
      if (outcome === 'ready' && target) {
        state.imports ??= {};
        if (!state.imports[key]) {
          state.imports[key] = await upload(target, entry, state.annotation);
          await save();
        }
        const imported = state.imports[key];
        if (values.publish && imported.status === 'IMPORTED') {
          if (!imported.synchronized) {
            await approve(target, imported.templateId);
            pendingIndex.push({ key: queueKey, imported, save });
          }
          console.log(label + 'APPROVED ' + imported.templateId + ' ' + state.annotation.title);
          if (!imported.synchronized) continue;
        } else {
          console.log(label + imported.status + ' ' + (imported.templateId ?? ''));
          if (category !== undefined && imported.status === 'IMPORTED') continue;
        }
      } else {
        console.log(label + outcome + ' ' + stateKey.slice(0, 12));
      }
      await batch.complete(queueKey, outcome === 'review' ? stateKey : undefined);
    } catch (error) {
      console.error(label + error.message);
      process.exitCode = 1;
    }
  }
  console.log('Sol 模型呼叫 ' + modelCalls + ' 次。');
  if (pendingIndex.length) {
    const { indexed, removed, failed } = await adminRequest(target, '/api/admin/index/sync', 'POST');
    console.log('WTM 索引同步：更新 ' + indexed + '、移除 ' + removed + '、失敗 ' + failed);
    if (failed) process.exitCode = 1;
    else {
      for (const row of pendingIndex) {
        row.imported.synchronized = true;
        await row.save();
        await batch.complete(row.key);
      }
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
