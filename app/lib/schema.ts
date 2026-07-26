// app/lib/schema.ts
export interface BriefingSource {
  id: string;
  name: string;
  url: string;
}

export interface ArticleSource {
  title: string;
  url: string;
  sourceName: string;
  publishedAt: string | null;
}

export interface SummaryBullet {
  text: string;
  sources: ArticleSource[];
}

export interface BriefingCategory {
  id: string;
  name: string;
  summary: SummaryBullet[];
}

export interface BriefingStats {
  articlesFetched: number;
  articlesAfterDedup: number;
  categoriesWithContent: number;
  failedSources: string[];
}

export interface Briefing {
  schemaVersion: '1.0';
  title: string;
  generatedAt: string;
  lastUpdated: string;
  timezone: 'Asia/Kolkata';
  runId: string;
  sourcesUsed: BriefingSource[];
  stats: BriefingStats;
  categories: BriefingCategory[];
}

export const CATEGORY_DISPLAY_ORDER = [
  'politics',
  'world',
  'business',
  'technology',
  'sports',
  'entertainment',
  'health',
  'education',
  'crime',
  'weather',
] as const;
