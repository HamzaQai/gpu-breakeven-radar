export { GPU_PAGES } from './seo-gpus';
export type { GpuPageConfig } from './seo-gpus';
export { BREAKEVEN_PAGES } from './seo-breakeven';
export type { BreakEvenPageConfig } from './seo-breakeven';
export { COMPARE_PAGES } from './seo-compare';
export type { ComparePageConfig } from './seo-compare';

import { BREAKEVEN_PAGES } from './seo-breakeven';
import { COMPARE_PAGES } from './seo-compare';
import { GPU_PAGES } from './seo-gpus';
import { getAllInsights } from './insights';

export function getAllStaticRoutes(): string[] {
  return [
    '/',
    '/vram-calculator',
    '/prices',
    '/insights',
    '/methodology',
    '/legal',
    ...GPU_PAGES.map((p) => `/gpu/${p.slug}`),
    ...BREAKEVEN_PAGES.map((p) => `/breakeven/${p.slug}`),
    ...COMPARE_PAGES.map((p) => `/compare/${p.slug}`),
    ...getAllInsights().map((a) => `/insights/${a.slug}`),
  ];
}
