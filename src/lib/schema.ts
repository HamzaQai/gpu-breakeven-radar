import type { GpuSlug, PricesPayload } from './types';

const VALID_GPU_SLUGS = new Set<GpuSlug>([
  'b200',
  'mi300x',
  'h200-sxm',
  'h100-sxm',
  'h100-pcie',
  'a100-80gb',
  'l40s',
  'rtx-5090',
  'rtx-4090',
]);

const VALID_BILLING_MODES = new Set(['dedicated_hourly', 'serverless_per_sec']);
const VALID_SOURCE_TYPES = new Set(['live_api', 'verified_list']);

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function validatePricesPayload(payload: unknown): string[] {
  const errors: string[] = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return ['Root payload must be a JSON object'];
  }
  const obj = payload as Record<string, unknown>;
  for (const key of ['schema_version', 'generated_at_utc', 'sources', 'gpu_offers', 'api_models']) {
    if (!(key in obj)) {
      errors.push(`Missing required root key: ${key}`);
    }
  }
  if (errors.length > 0) return errors;

  const gpuOffers = obj.gpu_offers;
  const apiModels = obj.api_models;

  if (!Array.isArray(gpuOffers) || gpuOffers.length < 10) {
    errors.push('gpu_offers must contain at least 10 verified entries');
  }
  if (!Array.isArray(apiModels) || apiModels.length < 10) {
    errors.push('api_models must contain at least 10 verified entries');
  }

  const seenGpuIds = new Set<string>();
  const providers = new Set<string>();

  if (Array.isArray(gpuOffers)) {
    gpuOffers.forEach((item, idx) => {
      const prefix = `gpu_offers[${idx}]`;
      if (!item || typeof item !== 'object') {
        errors.push(`${prefix}: invalid object`);
        return;
      }
      const rec = item as Record<string, unknown>;
      const id = rec.id;
      if (typeof id !== 'string' || !id.trim()) {
        errors.push(`${prefix}: missing id`);
      } else if (seenGpuIds.has(id)) {
        errors.push(`${prefix}: duplicate id '${id}'`);
      } else {
        seenGpuIds.add(id);
      }

      if (typeof rec.gpu_slug !== 'string' || !VALID_GPU_SLUGS.has(rec.gpu_slug as GpuSlug)) {
        errors.push(`${prefix} (${String(id)}): invalid gpu_slug`);
      }
      if (!isFiniteNum(rec.price_per_hour) || rec.price_per_hour < 0.05 || rec.price_per_hour > 50) {
        errors.push(`${prefix} (${String(id)}): aberrant price_per_hour`);
      }
      if (!isFiniteNum(rec.vram_gb) || rec.vram_gb < 8 || rec.vram_gb > 512) {
        errors.push(`${prefix} (${String(id)}): invalid vram_gb`);
      }
      if (!Number.isInteger(rec.min_gpus) || (rec.min_gpus as number) < 1 || (rec.min_gpus as number) > 64) {
        errors.push(`${prefix} (${String(id)}): invalid min_gpus`);
      }
      if (typeof rec.billing_mode !== 'string' || !VALID_BILLING_MODES.has(rec.billing_mode)) {
        errors.push(`${prefix} (${String(id)}): invalid billing_mode`);
      }
      if (typeof rec.source_type !== 'string' || !VALID_SOURCE_TYPES.has(rec.source_type)) {
        errors.push(`${prefix} (${String(id)}): invalid source_type`);
      }
      if (typeof rec.source_url !== 'string' || !rec.source_url.startsWith('https://')) {
        errors.push(`${prefix} (${String(id)}): invalid source_url`);
      }
      if (typeof rec.last_verified_utc !== 'string' || !rec.last_verified_utc.includes('T')) {
        errors.push(`${prefix} (${String(id)}): missing ISO last_verified_utc`);
      }
      if (typeof rec.provider === 'string') {
        providers.add(rec.provider);
      }
    });
  }

  if (providers.size < 5) {
    errors.push(`Expected >= 5 distinct GPU providers, got ${providers.size}`);
  }

  const seenApiIds = new Set<string>();
  if (Array.isArray(apiModels)) {
    apiModels.forEach((item, idx) => {
      const prefix = `api_models[${idx}]`;
      if (!item || typeof item !== 'object') {
        errors.push(`${prefix}: invalid object`);
        return;
      }
      const rec = item as Record<string, unknown>;
      const id = rec.id;
      if (typeof id !== 'string' || !id.trim()) {
        errors.push(`${prefix}: missing id`);
      } else if (seenApiIds.has(id)) {
        errors.push(`${prefix}: duplicate id '${id}'`);
      } else {
        seenApiIds.add(id);
      }
      if (!isFiniteNum(rec.input_per_1m) || rec.input_per_1m < 0.005 || rec.input_per_1m > 250) {
        errors.push(`${prefix} (${String(id)}): aberrant input_per_1m`);
      }
      if (!isFiniteNum(rec.output_per_1m) || rec.output_per_1m < 0.005 || rec.output_per_1m > 500) {
        errors.push(`${prefix} (${String(id)}): aberrant output_per_1m`);
      }
      if (rec.cached_input_per_1m !== null && rec.cached_input_per_1m !== undefined) {
        if (
          !isFiniteNum(rec.cached_input_per_1m) ||
          rec.cached_input_per_1m < 0 ||
          (isFiniteNum(rec.input_per_1m) && rec.cached_input_per_1m > rec.input_per_1m * 1.05)
        ) {
          errors.push(`${prefix} (${String(id)}): aberrant cached_input_per_1m`);
        }
      }
      if (!Number.isInteger(rec.context_length) || (rec.context_length as number) < 4096) {
        errors.push(`${prefix} (${String(id)}): invalid context_length`);
      }
      if (typeof rec.source_type !== 'string' || !VALID_SOURCE_TYPES.has(rec.source_type)) {
        errors.push(`${prefix} (${String(id)}): invalid source_type`);
      }
      if (typeof rec.source_url !== 'string' || !rec.source_url.startsWith('https://')) {
        errors.push(`${prefix} (${String(id)}): invalid source_url`);
      }
      if (typeof rec.last_verified_utc !== 'string' || !rec.last_verified_utc.includes('T')) {
        errors.push(`${prefix} (${String(id)}): missing ISO last_verified_utc`);
      }
    });
  }

  return errors;
}

export function assertValidPricesPayload(payload: unknown): PricesPayload {
  const errors = validatePricesPayload(payload);
  if (errors.length > 0) {
    throw new Error(`Invalid prices.json schema:\n- ${errors.join('\n- ')}`);
  }
  return payload as PricesPayload;
}
