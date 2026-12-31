import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import process from 'node:process';
import { aggregateFailuresByFingerprint, extractPlaywrightResults, extractQaWarnings, sanitizeLocalPaths, suggestFailureCategory } from './fingerprint.mjs';
import { formatHumanDiagnosis, formatShortError, renderReportHtml } from './renderer.mjs';
import { renderMindmap } from '../mindmap/index.mjs';
import { buildRemoteMediaKey, transcodeWebmToMp4, uploadMediaFile } from './media-upload.mjs';

export {
  aggregateFailuresByFingerprint,
  computeErrorFingerprint,
  extractPlaywrightResults,
  extractQaWarnings,
  normalizeFailureMessage,
  suggestFailureCategory,
} from './fingerprint.mjs';
export { renderReportHtml } from './renderer.mjs';
export { buildRemoteMediaKey, hasFfmpeg, transcodeWebmToMp4, uploadMediaFile } from './media-upload.mjs';

export async function buildQaReport({
  input,
  outDir,
  app = 'main-site',
  env = 'prod',
  branch = 'main',
  commit = 'unknown',
  dimensionsInput = null,
  mindmapInput = null,
  coverageInput = null,
  mindmapPng = true,
  transcodeMp4 = process.env.LILY_QA_TRANSCODE_MP4 !== '0',
  uploadMedia = undefined,
  mediaUploadUrl = process.env.QA_MEDIA_URL || '',
  mediaUploadSecret = process.env.QA_MEDIA_SECRET || '',
  mediaPrefix = process.env.QA_MEDIA_PREFIX || 'qa-videos',
  mediaTtlDays = Number(process.env.QA_MEDIA_TTL_DAYS || 30),
  omitLocalUploadedVideos = false,
  mediaFetch = fetch,
} = {}) {
  const pwJson = typeof input === 'string' ? JSON.parse(await fs.readFile(input, 'utf8')) : input;
  const tests = extractPlaywrightResults(pwJson);
  const { rawFailureCount, uniqueFingerprintCount, fingerprints } = aggregateFailuresByFingerprint(tests);
  const warnings = extractQaWarnings(tests);

  const total = tests.length;
  const passed = tests.filter((t) => t.status === 'passed').length;
  const skipped = tests.filter((t) => t.status === 'skipped').length;
  const failed = rawFailureCount;
  const passRate = total > 0 ? Number(((passed / total) * 100).toFixed(1)) : null;

  const p0Count = fingerprints.filter((f) => f.severity === 'P0').length;
  const p1Count = fingerprints.filter((f) => f.severity === 'P1').length;
  const p2Count = fingerprints.filter((f) => f.severity === 'P2').length;

  const dimensionAudit = dimensionsInput
    ? typeof dimensionsInput === 'string'
      ? JSON.parse(await fs.readFile(dimensionsInput, 'utf8'))
      : dimensionsInput
    : null;

  const coverage = coverageInput
    ? typeof coverageInput === 'string'
      ? JSON.parse(await fs.readFile(coverageInput, 'utf8'))
      : coverageInput
    : null;

  const absOut = path.resolve(outDir);
  await fs.mkdir(absOut, { recursive: true });

  const effectiveUploadMode =
    uploadMedia !== undefined
      ? String(uploadMedia).trim().toLowerCase()
      : mediaUploadUrl && mediaUploadSecret
        ? 'failed'
        : 'none';
  if (!['none', 'failed', 'all'].includes(effectiveUploadMode)) {
    throw new Error(`INVALID_UPLOAD_MEDIA_MODE: "${effectiveUploadMode}". Expected none|failed|all`);
  }

  // Copy existing video/screenshot/trace attachments into self-contained <outDir>/media/
  // Clear stale files from previous runs so <outDir>/media/ stays lean and publishable
  const mediaDir = path.join(absOut, 'media');
  await fs.rm(mediaDir, { recursive: true, force: true });
  const stagedPromises = new Map();
  const uploadPromises = new Map();
  const uploadedSuccessKeys = new Set();
  const uploadErrors = [];

  async function ensureStaged(absSrc, prefix, item, isVideo) {
    if (!stagedPromises.has(absSrc)) {
      stagedPromises.set(
        absSrc,
        (async () => {
          await fs.mkdir(mediaDir, { recursive: true });
          const ext = (path.extname(absSrc) || '.bin').toLowerCase();
          // Hash file content (not local path) so same-day reruns never overwrite historical R2 bug recordings
          const contentBuf = await fs.readFile(absSrc);
          const contentHash = crypto.createHash('sha1').update(contentBuf).digest('hex').slice(0, 10);
          let finalName = `${prefix}-${contentHash}${ext}`;
          let finalContentType =
            item.contentType ||
            (ext === '.mp4' ? 'video/mp4' : ext === '.webm' ? 'video/webm' : ext === '.png' ? 'image/png' : 'application/octet-stream');
          let finalAbsPath = path.join(mediaDir, finalName);

          if (isVideo && ext === '.webm' && transcodeMp4) {
            const mp4Name = `${prefix}-${contentHash}.mp4`;
            const mp4AbsPath = path.join(mediaDir, mp4Name);
            const conv = transcodeWebmToMp4(absSrc, mp4AbsPath);
            if (conv.ok) {
              finalName = mp4Name;
              finalContentType = 'video/mp4';
              finalAbsPath = mp4AbsPath;
            } else {
              await fs.copyFile(absSrc, finalAbsPath);
            }
          } else {
            await fs.copyFile(absSrc, finalAbsPath);
          }

          return {
            relPath: `media/${finalName}`,
            absPath: finalAbsPath,
            fileName: finalName,
            contentType: finalContentType,
          };
        })(),
      );
    }
    return stagedPromises.get(absSrc);
  }

  async function ensureUploaded(staged) {
    if (!uploadPromises.has(staged.absPath)) {
      uploadPromises.set(
        staged.absPath,
        (async () => {
          const key = buildRemoteMediaKey({
            prefix: mediaPrefix,
            app,
            env,
            fileName: staged.fileName,
          });
          const up = await uploadMediaFile({
            filePath: staged.absPath,
            key,
            contentType: staged.contentType,
            uploadUrl: mediaUploadUrl,
            secret: mediaUploadSecret,
            ttlDays: mediaTtlDays,
            fetchImpl: mediaFetch,
          });
          if (up.ok) {
            uploadedSuccessKeys.add(staged.absPath);
            return {
              remoteUrl: up.url,
              remoteKey: up.key,
              remoteExpiresAt: up.expiresAt,
            };
          }
          uploadErrors.push({ file: staged.fileName, error: up.error });
          return null;
        })(),
      );
    }
    return uploadPromises.get(staged.absPath);
  }

  async function stageMediaItem(item, prefix, { isVideo = false, shouldUpload = false } = {}) {
    if (!item || !item.path) return null;
    const rawPath = String(item.path);
    if (!fsSync.existsSync(rawPath)) {
      return null;
    }
    const absSrc = path.resolve(rawPath);
    const staged = await ensureStaged(absSrc, prefix, item, isVideo);
    let remote = null;
    if (shouldUpload && mediaUploadUrl && mediaUploadSecret) {
      remote = await ensureUploaded(staged);
    }

    const { path: _localAbsPath, ...safeItem } = item;
    const dropLocal = Boolean(omitLocalUploadedVideos && isVideo && remote?.remoteUrl);
    return {
      ...safeItem,
      contentType: staged.contentType,
      relPath: dropLocal ? null : staged.relPath,
      exists: true,
      ...(remote || {}),
    };
  }

  async function runPool(items, concurrency, workerFn) {
    const results = new Array(items.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        results[idx] = await workerFn(items[idx], idx);
      }
    });
    await Promise.all(workers);
    return results;
  }

  await runPool(fingerprints, 4, async (fp) => {
    fp.videos = (
      await Promise.all(
        (fp.videos || []).map((v, i) =>
          stageMediaItem(v, `${fp.fingerprint}-v${i}`, {
            isVideo: true,
            shouldUpload: effectiveUploadMode === 'failed' || effectiveUploadMode === 'all',
          }),
        ),
      )
    ).filter(Boolean);
    fp.screenshots = (await Promise.all((fp.screenshots || []).map((s, i) => stageMediaItem(s, `${fp.fingerprint}-s${i}`)))).filter(Boolean);
    fp.traces = omitLocalUploadedVideos
      ? []
      : (await Promise.all((fp.traces || []).map((tr, i) => stageMediaItem(tr, `${fp.fingerprint}-t${i}`)))).filter(Boolean);
  });

  const perTestResults = await runPool(tests, 4, async (t, i) => {
    const isFailed = t.status !== 'passed' && t.status !== 'skipped';
    const localRecs = [];
    let firstVideo = null;
    for (const v of t.videos || []) {
      const staged = await stageMediaItem(v, `run-${i}`, {
        isVideo: true,
        shouldUpload: effectiveUploadMode === 'all' || (effectiveUploadMode === 'failed' && isFailed),
      });
      if (staged && staged.exists) {
        const rec = {
          title: t.title,
          status: t.status,
          relPath: staged.relPath,
          contentType: staged.contentType,
          remoteUrl: staged.remoteUrl || null,
          remoteExpiresAt: staged.remoteExpiresAt || null,
        };
        localRecs.push(rec);
        if (!firstVideo) firstVideo = rec;
      }
    }
    const fullCleanMessage = isFailed ? sanitizeLocalPaths(String(t.message || '').replace(/\u001b\[[0-9;]*m/g, '')) : '';
    const testCategory = isFailed ? suggestFailureCategory({ message: fullCleanMessage, errorCode: t.errorCode }) : '';
    return {
      localRecs,
      entry: {
        id: `t-${i + 1}`,
        title: t.title || `Test #${i + 1}`,
        file: sanitizeLocalPaths(t.file || ''),
        status: t.status || 'unknown',
        durationMs: Number(t.durationMs || t.duration || 0),
        url: t.url || '',
        message: fullCleanMessage.slice(0, 260),
        shortMessage: isFailed ? formatShortError(fullCleanMessage, t.reproSteps, testCategory, t.urls) : '',
        videoRelPath: firstVideo?.relPath || null,
        remoteVideoUrl: firstVideo?.remoteUrl || null,
      },
    };
  });

  if (omitLocalUploadedVideos) {
    for (const stagedP of stagedPromises.values()) {
      const staged = await stagedP;
      if (staged?.absPath && uploadedSuccessKeys.has(staged.absPath)) {
        await fs.rm(staged.absPath, { force: true }).catch(() => {});
      }
    }
  }

  const recordings = [];
  const testEntries = [];
  for (const item of perTestResults) {
    if (!item) continue;
    recordings.push(...item.localRecs);
    testEntries.push(item.entry);
  }

  let mindmapMeta = null;
  if (mindmapInput) {
    const mmRes = await renderMindmap(mindmapInput, { outDir: absOut, png: mindmapPng });
    mindmapMeta = {
      layout: mmRes.layout,
      nodeCount: mmRes.nodeCount,
      html: 'mindmap.html',
      svg: 'mindmap.svg',
      png: mmRes.pngPath ? 'mindmap.png' : null,
    };
  }

  const mediaUploadSummary = {
    mode: effectiveUploadMode,
    uploadedCount: uploadedSuccessKeys.size,
    errorCount: uploadErrors.length,
    errors: uploadErrors.slice(0, 10),
  };

  const totalDurationMs = testEntries.reduce((sum, item) => sum + (item.durationMs || 0), 0);

  const reportData = {
    schemaVersion: 2,
    meta: {
      app,
      env,
      branch,
      commit,
      zeroLlm: true,
      generatedAt: new Date().toISOString(),
    },
    summary: {
      total,
      passed,
      failed,
      skipped,
      passRate,
      totalDurationMs,
      rawFailureCount,
      uniqueFingerprintCount,
      p0Count,
      p1Count,
      p2Count,
      warningCount: warnings.length,
    },
    fingerprints,
    warnings,
    coverage,
    tests: testEntries,
    recordings,
    mediaUpload: mediaUploadSummary,
    dimensionAudit,
    mindmap: mindmapMeta,
  };

  const triageSummary = {
    schemaVersion: 1,
    meta: reportData.meta,
    summary: reportData.summary,
    recordingCount: recordings.length,
    mediaUpload: mediaUploadSummary,
    topFingerprints: fingerprints.slice(0, 20).map((fp) => ({
      fingerprint: fp.fingerprint,
      severity: fp.severity,
      suggestedCategory: fp.suggestedCategory,
      count: fp.count,
      title: fp.title,
      humanSummary: formatHumanDiagnosis(fp).summary,
      normalizedMessage: fp.normalizedMessage,
      sampleUrls: fp.sampleUrls.slice(0, 3),
      reproSteps: (fp.reproSteps || []).slice(0, 10),
      videos: (fp.videos || []).map((v) => v.relPath),
      screenshots: (fp.screenshots || []).map((s) => s.relPath),
      remoteVideos: (fp.videos || [])
        .filter((v) => v.remoteUrl)
        .map((v) => ({ url: v.remoteUrl, key: v.remoteKey, expiresAt: v.remoteExpiresAt })),
      stackExcerpt: fp.stackExcerpt.slice(0, 400),
      file: fp.file,
    })),
    dimensionNewSchemas: dimensionAudit?.newSchemas || [],
    warnings,
    coverage: coverage
      ? {
          ok: Boolean(coverage.ok),
          sourceMode: coverage.sourceMode || 'unknown',
          summary: coverage.summary || {},
          missingTasks: (coverage.missingTasks || []).slice(0, 30),
          phantomDone: (coverage.phantomDone || []).slice(0, 30),
          packedTasks: (coverage.packedTasks || []).slice(0, 30),
          uncoveredRoutes: (coverage.uncoveredRoutes || []).slice(0, 30),
          incompleteFeatureTypes: (coverage.incompleteFeatureTypes || []).slice(0, 30),
          unexecutedTasks: (coverage.unexecutedTasks || []).slice(0, 30),
          duplicateNodeIds: (coverage.duplicateNodeIds || []).slice(0, 30),
        }
      : null,
    mindmap: mindmapMeta,
  };

  const htmlPath = path.join(absOut, 'index.html');
  const triagePath = path.join(absOut, 'triage-summary.json');
  await fs.writeFile(htmlPath, renderReportHtml(reportData), 'utf8');
  await fs.writeFile(triagePath, `${JSON.stringify(triageSummary, null, 2)}\n`, 'utf8');

  return {
    ok: true,
    htmlPath,
    triagePath,
    mindmap: mindmapMeta,
    mediaUpload: mediaUploadSummary,
    summary: reportData.summary,
  };
}
