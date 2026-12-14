import type { ProviderId } from '../lib/types';

interface Props {
  provider: ProviderId | 'api';
  size?: 'sm' | 'md';
}

const META: Record<ProviderId | 'api', { code: string; cls: string; label: string }> = {
  runpod: { code: 'RP', cls: 'pbadge-runpod', label: 'RunPod' },
  modal: { code: 'MO', cls: 'pbadge-modal', label: 'Modal' },
  digitalocean: { code: 'DO', cls: 'pbadge-do', label: 'DigitalOcean' },
  vastai: { code: 'VA', cls: 'pbadge-vast', label: 'Vast.ai' },
  lambda: { code: 'LA', cls: 'pbadge-lambda', label: 'Lambda Labs' },
  vultr: { code: 'VU', cls: 'pbadge-vultr', label: 'Vultr' },
  api: { code: 'API', cls: 'pbadge-api', label: 'Hosted API' },
};

export default function ProviderBadge({ provider, size = 'sm' }: Props) {
  const m = META[provider] ?? META.api;
  return (
    <span
      class={`pbadge ${m.cls} ${size === 'md' ? 'pbadge-md' : ''}`}
      aria-hidden="true"
      title={m.label}
    >
      {m.code}
    </span>
  );
}
