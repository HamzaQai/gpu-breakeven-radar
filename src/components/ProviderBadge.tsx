import type { GpuSlug, ProviderId } from '../lib/types';

interface ProviderProps {
  provider: ProviderId | 'api';
  size?: 'sm' | 'md';
}

interface GpuChipProps {
  gpuSlug: GpuSlug;
  compact?: boolean;
}

interface ParadigmProps {
  kind: 'api' | 'serverless' | 'dedicated';
}

const PROVIDER_LABELS: Record<ProviderId | 'api', { cls: string; label: string }> = {
  runpod: { cls: 'pbadge-runpod', label: 'RunPod' },
  modal: { cls: 'pbadge-modal', label: 'Modal' },
  digitalocean: { cls: 'pbadge-do', label: 'DigitalOcean' },
  vastai: { cls: 'pbadge-vast', label: 'Vast.ai' },
  lambda: { cls: 'pbadge-lambda', label: 'Lambda Labs' },
  vultr: { cls: 'pbadge-vultr', label: 'Vultr' },
  api: { cls: 'pbadge-api', label: 'Hosted LLM API' },
};

/**
 * Local vector brand marks (zero external hotlinks, crisp on Retina in Light & Dark modes).
 */
export default function ProviderBadge({ provider, size = 'sm' }: ProviderProps) {
  const m = PROVIDER_LABELS[provider] ?? PROVIDER_LABELS.api;
  const px = size === 'md' ? 15 : 13;

  return (
    <span
      class={`pbadge ${m.cls} ${size === 'md' ? 'pbadge-md' : ''}`}
      data-brand={provider}
      aria-hidden="true"
      title={m.label}
    >
      {provider === 'runpod' && (
        <svg width={px} height={px} viewBox="0 0 16 16" fill="none">
          <path
            d="M8 1.6L13.6 4.8V11.2L8 14.4L2.4 11.2V4.8L8 1.6Z"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linejoin="round"
          />
          <path d="M8 8L13.4 4.9M8 8L2.6 4.9M8 8V14.2" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" />
          <circle cx="8" cy="8" r="1.4" fill="currentColor" />
        </svg>
      )}
      {provider === 'modal' && (
        <svg width={px} height={px} viewBox="0 0 16 16" fill="none">
          <rect x="1.8" y="3" width="2.4" height="10" rx="0.7" fill="currentColor" />
          <path d="M5.4 3H7.4L9.2 9.4L11 3H13V13H11.1V6.8L9.6 12.2H8.4L6.9 6.8V13H5.4V3Z" fill="currentColor" />
        </svg>
      )}
      {provider === 'digitalocean' && (
        <svg width={px} height={px} viewBox="0 0 16 16" fill="none">
          <path
            d="M8 2.2A5.8 5.8 0 1 1 2.2 8H4.6A3.4 3.4 0 1 0 8 4.6V2.2Z"
            fill="currentColor"
          />
          <rect x="4.5" y="9.2" width="2.5" height="2.5" rx="0.4" fill="currentColor" />
          <rect x="2.5" y="11.7" width="2" height="2" rx="0.35" fill="currentColor" opacity="0.82" />
        </svg>
      )}
      {provider === 'vastai' && (
        <svg width={px} height={px} viewBox="0 0 16 16" fill="none">
          <path
            d="M2.2 3.2L8 13.4L13.8 3.2H11.2L8 9.1L4.8 3.2H2.2Z"
            fill="currentColor"
          />
          <circle cx="8" cy="4.2" r="1.2" fill="currentColor" opacity="0.75" />
        </svg>
      )}
      {provider === 'lambda' && (
        <svg width={px} height={px} viewBox="0 0 16 16" fill="none">
          <path
            d="M4.2 2.8H6.5L12 13.4H9.6L7.5 9.2L5.1 13.4H2.8L6.3 7.1L4.2 2.8Z"
            fill="currentColor"
          />
        </svg>
      )}
      {provider === 'vultr' && (
        <svg width={px} height={px} viewBox="0 0 16 16" fill="none">
          <path d="M1.8 3.4H5.2L8 9.2L10.8 3.4H14.2L8 13.6L1.8 3.4Z" fill="currentColor" opacity="0.28" />
          <path d="M3.2 3.4L8 12.6L12.8 3.4" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      )}
      {provider === 'api' && (
        <svg width={px} height={px} viewBox="0 0 16 16" fill="none">
          <path d="M5.2 4.5L2 8L5.2 11.5M10.8 4.5L14 8L10.8 11.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M9.1 3.4L6.9 12.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
        </svg>
      )}
    </span>
  );
}

const GPU_VENDOR_META: Record<GpuSlug, { vendor: 'amd' | 'nvidia'; arch: string }> = {
  mi300x: { vendor: 'amd', arch: 'CDNA 3' },
  b200: { vendor: 'nvidia', arch: 'Blackwell' },
  'h200-sxm': { vendor: 'nvidia', arch: 'Hopper' },
  'h100-sxm': { vendor: 'nvidia', arch: 'Hopper' },
  'h100-pcie': { vendor: 'nvidia', arch: 'Hopper' },
  'a100-80gb': { vendor: 'nvidia', arch: 'Ampere' },
  l40s: { vendor: 'nvidia', arch: 'Ada' },
  'rtx-5090': { vendor: 'nvidia', arch: 'Blackwell' },
  'rtx-4090': { vendor: 'nvidia', arch: 'Ada' },
};

/**
 * Silicon architecture pill badge (NVIDIA Green / AMD Crimson vector die icon).
 */
export function GpuChipBadge({ gpuSlug, compact = false }: GpuChipProps) {
  const meta = GPU_VENDOR_META[gpuSlug] ?? { vendor: 'nvidia', arch: 'GPU' };
  const isAmd = meta.vendor === 'amd';

  return (
    <span class={`chip-badge ${isAmd ? 'chip-amd' : 'chip-nvidia'}`} title={`${isAmd ? 'AMD' : 'NVIDIA'} ${meta.arch}`}>
      <svg width="11" height="11" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        {isAmd ? (
          <>
            <path d="M2.5 2.5H11.5V11.5L8.7 8.7V5.3H5.3L2.5 2.5Z" fill="currentColor" />
            <path d="M2.5 7.2L5.3 7.2V10.1L2.5 11.5V7.2Z" fill="currentColor" opacity="0.7" />
          </>
        ) : (
          <>
            <rect x="3.2" y="3.2" width="7.6" height="7.6" rx="1.4" stroke="currentColor" stroke-width="1.3" />
            <rect x="5.4" y="5.4" width="3.2" height="3.2" rx="0.5" fill="currentColor" />
            <path d="M5.2 1.2V3M8.8 1.2V3M5.2 11V12.8M8.8 11V12.8M1.2 5.2H3M1.2 8.8H3M11 5.2H12.8M11 8.8H12.8" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" />
          </>
        )}
      </svg>
      <span>{compact ? (isAmd ? 'AMD' : 'NV') : meta.arch}</span>
    </span>
  );
}

/**
 * Clean geometric icon for the 3-way paradigm comparator cards (API / Serverless / Dedicated).
 */
export function ParadigmIcon({ kind }: ParadigmProps) {
  return (
    <span class={`paradigm-icon paradigm-${kind}`} aria-hidden="true">
      {kind === 'api' && (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <path d="M4.8 4.4L1.8 8L4.8 11.6M11.2 4.4L14.2 8L11.2 11.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M9.2 3.2L6.8 12.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
        </svg>
      )}
      {kind === 'serverless' && (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <path d="M9.1 1.8L3.4 8.8H7.8L6.9 14.2L12.6 7.2H8.2L9.1 1.8Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" />
        </svg>
      )}
      {kind === 'dedicated' && (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <rect x="2.2" y="2.4" width="11.6" height="4.4" rx="1.2" stroke="currentColor" stroke-width="1.4" />
          <rect x="2.2" y="9.2" width="11.6" height="4.4" rx="1.2" stroke="currentColor" stroke-width="1.4" />
          <circle cx="4.8" cy="4.6" r="0.8" fill="currentColor" />
          <circle cx="4.8" cy="11.4" r="0.8" fill="currentColor" />
          <path d="M8.5 4.6H11.4M8.5 11.4H11.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
        </svg>
      )}
    </span>
  );
}

/**
 * Single crisp custom chevron inside .select-wrap (eliminates all native/CSS double arrows).
 */
export function SelectChevron() {
  return (
    <svg
      class="select-chevron"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}
