import crypto from 'node:crypto';

const ORPHAN_NUMERIC_KEY_RE = /^\d{8,}$/;
const EXTREME_NUMBER_THRESHOLD = 1e6;

export function computeDimensionSchemaHash(dimensions) {
  if (!dimensions || typeof dimensions !== 'object') {
    return 'sh_00empty';
  }
  const keys = Array.isArray(dimensions)
    ? dimensions
        .map((d) => String(d?.key || d?.name || '').trim())
        .filter(Boolean)
        .sort()
    : Object.keys(dimensions)
        .map((k) => String(k).trim())
        .filter(Boolean)
        .sort();

  if (keys.length === 0) return 'sh_00empty';
  const digest = crypto.createHash('sha1').update(keys.join('|'), 'utf8').digest('hex').slice(0, 6);
  return `sh_${digest}`;
}

/**
 * Detect 6 dimension data anomaly shapes across 400k+ SKU catalog:
 * dim_orphan_key, dim_empty, dim_partial, dim_type_mix, dim_unit_special, dim_extreme
 */
export function detectDimensionAnomalies(sku, { expectedKeys = [] } = {}) {
  const anomalies = [];
  const dims = sku?.dimensions;

  if (!dims || (Array.isArray(dims) && dims.length === 0) || (typeof dims === 'object' && Object.keys(dims).length === 0)) {
    return [{ type: 'dim_empty', sku: sku?.sku || 'unknown', detail: 'SKU has empty dimensions' }];
  }

  const entries = Array.isArray(dims)
    ? dims.map((d) => [String(d?.key || d?.name || '').trim(), d?.value])
    : Object.entries(dims);

  const presentKeys = new Set();
  for (const [key, val] of entries) {
    presentKeys.add(key);
    if (ORPHAN_NUMERIC_KEY_RE.test(key)) {
      anomalies.push({
        type: 'dim_orphan_key',
        sku: sku?.sku || 'unknown',
        key,
        detail: `Suspicious dirty numeric dimension key "${key}"`,
      });
    }
    if (val === null || val === undefined || String(val).trim() === '') {
      anomalies.push({
        type: 'dim_partial',
        sku: sku?.sku || 'unknown',
        key,
        detail: `Dimension "${key}" has empty value`,
      });
      continue;
    }
    const strVal = String(val).trim();
    if (/\bNaN\b|\bundefined\b|\bnull\b/i.test(strVal)) {
      anomalies.push({
        type: 'dim_type_mix',
        sku: sku?.sku || 'unknown',
        key,
        detail: `Dirty literal value "${strVal}" in dimension "${key}"`,
      });
    }
    if (/(?:mm|in|inch).*(?:mm|in|inch)/i.test(strVal) && /mm/i.test(strVal) && /in(?:ch)?/i.test(strVal)) {
      anomalies.push({
        type: 'dim_unit_special',
        sku: sku?.sku || 'unknown',
        key,
        detail: `Mixed metric/imperial unit string "${strVal}"`,
      });
    }
    const numMatch = /^-?\d+(?:\.\d+)?$/.exec(strVal);
    if (numMatch) {
      const num = Number(strVal);
      if (num < 0 || num > EXTREME_NUMBER_THRESHOLD) {
        anomalies.push({
          type: 'dim_extreme',
          sku: sku?.sku || 'unknown',
          key,
          detail: `Extreme numeric value ${num} in dimension "${key}"`,
        });
      }
    }
  }

  if (expectedKeys.length > 0) {
    const missing = expectedKeys.filter((k) => !presentKeys.has(k));
    if (missing.length > 0) {
      anomalies.push({
        type: 'dim_partial',
        sku: sku?.sku || 'unknown',
        detail: `Missing expected category keys: ${missing.join(', ')}`,
      });
    }
  }

  return anomalies;
}

/**
 * Compare current category schema observations against historical baseline snapshot.
 * Automatically flags newly introduced schema hashes as status="NEW".
 */
export function diffCategorySchemas(currentCategories, baselineMap = {}) {
  const results = [];
  const newSchemas = [];
  let totalAnomalies = 0;

  for (const cat of currentCategories || []) {
    const schemaHash = cat.schemaHash || computeDimensionSchemaHash(cat.sampleDimensions);
    const baselineHashes = baselineMap[cat.slug]
      ? Array.isArray(baselineMap[cat.slug])
        ? baselineMap[cat.slug]
        : [baselineMap[cat.slug]]
      : [];
    const isNew = baselineHashes.length === 0 || !baselineHashes.includes(schemaHash);

    const anomalies = [];
    for (const sku of cat.sampleSkus || []) {
      anomalies.push(...detectDimensionAnomalies(sku, { expectedKeys: cat.expectedKeys || [] }));
    }
    totalAnomalies += anomalies.length;

    const status = anomalies.length > 0 ? 'FAIL' : isNew ? 'NEW' : 'PASS';
    const row = {
      slug: cat.slug,
      name: cat.name || cat.slug,
      skuCount: cat.skuCount ?? 0,
      schemaHash,
      isNew,
      status,
      anomalyCount: anomalies.length,
      anomalies,
    };
    results.push(row);
    if (isNew) {
      newSchemas.push({ slug: cat.slug, name: row.name, schemaHash, skuCount: row.skuCount });
    }
  }

  return {
    totalCategories: results.length,
    newSchemaCount: newSchemas.length,
    totalAnomalies,
    newSchemas,
    categories: results,
  };
}
