// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, 52b2); living-docs-exempt — a pure helper of the Features screen, described in the plan
//
// A feature declares its own words: `name`, `plain` and `jobs` in Vietnamese, and, when the author wrote them, `name_en`, `plain_en` and `jobs_en`. These words are data of the feature, not
// texts of the interface, so they do not go through t(): the page shows the English ones when it is in English and the feature has them, and the Vietnamese ones otherwise.
import { getLang } from './i18n/core.ts';

export interface FeatureWords {
  name: string;
  name_en?: string;
  plain: string;
  plain_en?: string;
  jobs: string[];
  jobs_en?: string[];
}

export const featureName = (f: FeatureWords): string => (getLang() === 'en' && f.name_en ? f.name_en : f.name);
export const featurePlain = (f: FeatureWords): string => (getLang() === 'en' && f.plain_en ? f.plain_en : f.plain);

/** The jobs in the language of the page; the English list is used only when it has a line for every job. */
export function featureJobs(f: FeatureWords): string[] {
  return getLang() === 'en' && f.jobs_en && f.jobs_en.length === f.jobs.length ? f.jobs_en : f.jobs;
}
