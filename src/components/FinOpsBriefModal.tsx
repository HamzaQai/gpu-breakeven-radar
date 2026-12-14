import { useEffect, useRef } from 'preact/hooks';
import type { OutboundLinkSpec } from '../lib/affiliates';
import { getDisclosureText, getProviderFactualNote } from '../lib/affiliates';
import type { CalculationResult, StressTestSuite } from '../lib/types';

interface Props {
  open: boolean;
  onClose: () => void;
  result: CalculationResult;
  stressSuite: StressTestSuite;
  shareUrl: string;
  generatedAtUtc: string;
  winnerOutbound: OutboundLinkSpec | null;
  copiedState: string;
  onCopyMarkdown: () => void;
  onCopyUrl: () => void;
  onCopyYaml: (kind: 'docker' | 'skypilot') => void;
}

function fmtUsd(n: number): string {
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

const REGIME_LABEL: Record<'api' | 'serverless' | 'dedicated', string> = {
  api: 'API',
  serverless: 'Serverless',
  dedicated: 'Dedicated',
};

export default function FinOpsBriefModal({
  open,
  onClose,
  result,
  stressSuite,
  shareUrl,
  generatedAtUtc,
  winnerOutbound,
  copiedState,
  onCopyMarkdown,
  onCopyUrl,
  onCopyYaml,
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;

    prevFocusRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.setAttribute('data-printing-brief', 'true');

    // Move initial keyboard focus into the dialog (Close button)
    setTimeout(() => closeBtnRef.current?.focus(), 0);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = [...dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )].filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      document.documentElement.removeAttribute('data-printing-brief');
      prevFocusRef.current?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;

  const winCost = result.winningOffer ? result.winningOffer.monthlyCost : result.apiMonthlyCost;
  const winSavings = result.winningOffer ? Math.max(0, result.winningOffer.monthlySavingsVsApi) : 0;
  const annualSavings = Math.round(winSavings * 12);
  const factualNote = result.winningOffer ? getProviderFactualNote(result.winningOffer.offer.provider) : null;
  const shortUtc = generatedAtUtc.slice(0, 16).replace('T', ' ') + ' UTC';
  const verifyHrCost = result.verifyTestOffer
    ? (result.verifyTestOffer.tpSize * result.verifyTestOffer.offer.price_per_hour).toFixed(2)
    : null;
  const isNeutralWinner =
    result.winningOffer?.offer.provider === 'modal' || result.winningOffer?.offer.provider === 'lambda';
  const isVultrWinner = result.winningOffer?.offer.provider === 'vultr';

  // Outcome-driven CFO headline in tabular-nums
  const outcomeTitle =
    result.winningOffer && annualSavings > 0
      ? `Save ${fmtUsd(annualSavings)}/yr: run ${result.winnerLabel}`
      : result.bestDedicated
      ? `Stay on ${result.apiModel.display_name}: self-hosting costs +${fmtUsd(Math.abs(result.bestDedicated.monthlySavingsVsApi))}/mo more here`
      : `Stay on ${result.apiModel.display_name} (${fmtUsd(result.apiMonthlyCost)}/mo)`;

  const primaryCtaText = result.winningOffer
    ? isVultrWinner
      ? `View Vultr GPU pricing (${fmtUsd(winCost)}/mo)`
      : isNeutralWinner
      ? `View ${result.winningOffer.offer.provider_name} pricing (${fmtUsd(winCost)}/mo)`
      : `Deploy on ${result.winningOffer.offer.provider_name} at ${fmtUsd(winCost)}/mo`
    : null;

  return (
    <div
      class="finops-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="finops-brief-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div class="finops-dialog" ref={dialogRef}>
        <div class="finops-head">
          <div>
            <div class="eyebrow mono" style={{ marginBottom: '2px' }}>
              FINOPS DECISION BRIEF &middot; PRICES AS OF {shortUtc} &middot; LIST PRICE, ON-DEMAND
            </div>
            <h2 id="finops-brief-title" class="finops-title num">
              {outcomeTitle}
            </h2>
            <div class="finops-subtitle">
              {result.model.name} vs. {result.apiModel.display_name} &middot;{' '}
              <span class="mono">
                {result.input.dailyTokensM}M tok/day &middot; {result.input.utilizationPct}% duty &middot;{' '}
                {result.input.quantization.toUpperCase()} ({result.vram.totalRequiredGb} GB VRAM)
              </span>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            class="btn btn-sm finops-no-print"
            onClick={onClose}
            aria-label="Close CFO Brief"
          >
            Close &times;
          </button>
        </div>

        <div class="finops-body">
          {/* 4-Cell Board KPI Strip */}
          <div class="finops-kpi-grid">
            <div class="finops-kpi">
              <span class="kpi-label">Recommended Pick</span>
              <strong class="mono" style={{ fontSize: '0.84rem' }}>{result.winnerLabel}</strong>
            </div>
            <div class="finops-kpi">
              <span class="kpi-label">Est. Monthly Spend</span>
              <strong class="mono" style={{ fontSize: '0.95rem', color: 'var(--win-text)' }}>
                {fmtUsd(winCost)}/mo
              </strong>
            </div>
            <div class="finops-kpi">
              <span class="kpi-label">Annualized Savings</span>
              <strong class="mono" style={{ fontSize: '0.95rem', color: annualSavings > 0 ? 'var(--win-text)' : 'var(--text)' }}>
                {annualSavings > 0 ? `${fmtUsd(annualSavings)}/yr` : '$0 (API optimal)'}
              </strong>
            </div>
            <div class="finops-kpi">
              <span class="kpi-label">Stress Resilience</span>
              <strong class="mono" style={{ fontSize: '0.9rem' }}>
                {stressSuite.robustnessCount}/{stressSuite.totalScenarios} shocks hold
              </strong>
            </div>
          </div>

          {/* 3-Way Economics Table */}
          <div class="finops-section">
            <div class="finops-sec-label mono">3-WAY PRODUCTION ECONOMICS</div>
            <div class="table-wrap">
              <table class="data-table finops-table">
                <thead>
                  <tr>
                    <th>Architecture</th>
                    <th>Topology / Model</th>
                    <th class="num-col">Monthly</th>
                    <th class="num-col">Eff. $/1M</th>
                    <th class="num-col">vs. API</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong>1. Hosted API</strong></td>
                    <td>{result.apiModel.display_name}</td>
                    <td class="num-col">{fmtUsd(result.apiMonthlyCost)}/mo</td>
                    <td class="num-col">${result.apiBlendedCostPer1M.toFixed(3)}</td>
                    <td class="num-col">Baseline</td>
                  </tr>
                  {result.bestServerless && (
                    <tr>
                      <td><strong>2. Serverless GPU</strong></td>
                      <td>{result.bestServerless.totalGpus}x {result.bestServerless.gpuSpec.shortName} ({result.bestServerless.offer.provider_name})</td>
                      <td class="num-col">{fmtUsd(result.bestServerless.monthlyCost)}/mo</td>
                      <td class="num-col">${result.bestServerless.effectiveCostPer1MTokens.toFixed(3)}</td>
                      <td class="num-col">
                        {result.bestServerless.monthlySavingsVsApi >= 0
                          ? `-${fmtUsd(result.bestServerless.monthlySavingsVsApi)}`
                          : `+${fmtUsd(Math.abs(result.bestServerless.monthlySavingsVsApi))}`}
                      </td>
                    </tr>
                  )}
                  {result.bestDedicated && (
                    <tr>
                      <td><strong>3. Dedicated Pod</strong></td>
                      <td>{result.bestDedicated.totalGpus}x {result.bestDedicated.gpuSpec.shortName} ({result.bestDedicated.offer.provider_name})</td>
                      <td class="num-col">{fmtUsd(result.bestDedicated.monthlyCost)}/mo</td>
                      <td class="num-col">${result.bestDedicated.effectiveCostPer1MTokens.toFixed(3)}</td>
                      <td class="num-col">
                        {result.bestDedicated.monthlySavingsVsApi >= 0
                          ? `-${fmtUsd(result.bestDedicated.monthlySavingsVsApi)}`
                          : `+${fmtUsd(Math.abs(result.bestDedicated.monthlySavingsVsApi))}`}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Baseline + 3 Stress Shocks Audit */}
          <div class="finops-section">
            <div class="finops-sec-label mono">BASELINE + 3 STRESS SHOCKS ({stressSuite.robustnessCount}/{stressSuite.totalScenarios} SHOCKS HOLD)</div>
            <div class="finops-stress-rows">
              {stressSuite.scenarios.map((s) => (
                <div key={s.id} class="finops-stress-item">
                  <span>
                    <strong>{s.label}</strong>{' '}
                    <span style={{ color: 'var(--text-muted)' }}>({s.assumption})</span>
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span class="mono">
                      {s.winnerLabel} &middot; <strong>{fmtUsd(s.winnerMonthlyCost)}/mo</strong>
                    </span>
                    {s.id === 'baseline' ? (
                      <span class="finops-status-pill tone-base">Reference</span>
                    ) : s.flippedFromBaseline ? (
                      <span class="finops-status-pill tone-flips">
                        Changes winner &rarr; {REGIME_LABEL[s.overallWinner]}
                      </span>
                    ) : (
                      <span class="finops-status-pill tone-holds">Holds</span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Copy-ready 1-hour hardware check */}
          <div class="finops-section">
            <div class="finops-sec-label mono">
              VERIFY ON REAL HARDWARE IN 1 HOUR{verifyHrCost ? ` (~$${verifyHrCost} ON ${result.verifyTestOffer?.offer.provider_name.toUpperCase()})` : ''}
            </div>
            <pre class="finops-code mono">{result.vllmVerifyCommand}</pre>
          </div>

          {/* Print-only permalink & attribution */}
          <div class="finops-print-foot mono">
            Calculated on https://gpubreakeven.dev (list prices as of {shortUtc}) &middot; Permalink: {shareUrl}
          </div>
        </div>

        {/* Pinned Footer: Primary Revenue/Deployment Action FIRST, Export Tools Secondary */}
        <div class="finops-footer finops-no-print">
          <div class="finops-primary-row">
            {result.winningOffer && winnerOutbound && primaryCtaText && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                <a
                  href={winnerOutbound.href}
                  target="_blank"
                  rel={winnerOutbound.rel}
                  data-track-provider={result.winningOffer.offer.provider}
                  data-track-placement="finops_brief_modal"
                  data-track-item={result.winningOffer.offer.gpu_slug}
                  class={`btn btn-cta-primary ${isNeutralWinner ? 'btn-primary' : 'btn-win'}`}
                >
                  {primaryCtaText}&nbsp;&rarr;
                </a>
                {factualNote && (
                  <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                    {factualNote.shortPerk}
                    {winnerOutbound.isAffiliate ? ' · referral link' : ''}
                  </span>
                )}
              </div>
            )}
            <div class="action-bar" style={{ flexWrap: 'wrap', gap: '6px' }}>
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => {
                  if (typeof window !== 'undefined') window.print();
                }}
              >
                Save PDF
              </button>
              <button type="button" class="btn btn-sm" onClick={onCopyMarkdown}>
                {copiedState === 'md' ? 'Copied Markdown ✓' : 'Copy Markdown'}
              </button>
              <button type="button" class="btn btn-sm" onClick={onCopyUrl}>
                {copiedState === 'url' ? 'Copied Link ✓' : 'Copy Link'}
              </button>
              <button type="button" class="btn btn-xs" onClick={() => onCopyYaml('docker')}>
                {copiedState === 'docker' ? 'Docker ✓' : 'Docker'}
              </button>
              <button type="button" class="btn btn-xs" onClick={() => onCopyYaml('skypilot')}>
                {copiedState === 'skypilot' ? 'SkyPilot ✓' : 'SkyPilot'}
              </button>
            </div>
          </div>
        </div>
        <div class="finops-disclosure">
          {getDisclosureText()} Published by Hamza Qaissi — EI (IntelliaCore), SIREN 943 851 030.
        </div>
      </div>
    </div>
  );
}
