/**
 * 视觉定位基准评测的静态报告数据。
 *
 * 数据是从官方报告页的 benchmark-data 里抽出来的精简版：只保留概览、
 * 测试用例矩阵和逐模型明细，截图仍指向原报告，不随前端打包。
 */

export interface BenchmarkUsage {
  count: number;
  average: number;
  total: number;
}

export interface BenchmarkModel {
  model: string;
  modelId: string;
  snapshotIds: string[];
  startTimeRange: [number, number] | null;
  family: string;
  color: string;
  icon: string;
  reference?: {
    source?: string;
    url?: string;
    note?: string;
    pricing?: { inputPerToken: number; outputPerToken: number };
  };
  total: number;
  count: number;
  missing: number;
  passed: number;
  errors: number;
  accuracy: number;
  duration: BenchmarkUsage;
  inputTokens: BenchmarkUsage;
  outputTokens: BenchmarkUsage;
  totalTokens: BenchmarkUsage;
  performance: BenchmarkUsage;
  economy: number;
  economyCount: number;
  casesPerMinute: number;
  usage: { complete: number; partial: number; missing: number };
}

export interface BenchmarkTestcase {
  name: string;
  platform: string;
  category: { item: string; reason: string };
  instruction: { en: string; zh: string };
  instructionLanguage: string;
  /** [top, right, bottom, left]，物理像素 */
  groundTruth: [number, number, number, number];
  image: string;
}

export type BenchmarkCell = 'passed' | 'failed' | 'error' | 'missing';

export interface BenchmarkMatrixRow {
  name: string;
  cells: BenchmarkCell[];
  passed: number;
  status: string;
}

/** [测试用例下标, 模型下标, 1 通过 / 0 失败 / -1 无结果, 耗时 ms, tokens, x, y] */
export type BenchmarkResult = [
  number,
  number,
  number,
  number,
  number,
  number | null,
  number | null,
];

export interface BenchmarkScatterPoint {
  model: string;
  performance: number;
  accuracy: number;
  economy: number;
  balance: number;
  badges: string[];
  color: string;
  icon: string;
}

export interface BenchmarkData {
  evaluationId: string;
  models: BenchmarkModel[];
  families: Record<string, { color: string; logo: string }>;
  chart: {
    scatter: {
      points: BenchmarkScatterPoint[];
      performanceP50: number;
      accuracyP50: number;
      accuracyDomain: [number, number];
    };
    families: string[];
    familyWinners: string[];
    budgetBounds: [number, number];
  };
  matrix: {
    models: string[];
    rows: BenchmarkMatrixRow[];
    counts: Record<string, number>;
    accuracyDeviation: number;
  };
  testcases: BenchmarkTestcase[];
  results: BenchmarkResult[];
}

export async function loadBenchmarkData(): Promise<BenchmarkData> {
  const res = await fetch(
    `${import.meta.env.BASE_URL}benchmark/grounding-benchmark.json`,
  );
  if (!res.ok) throw new Error(`评测数据加载失败：HTTP ${res.status}`);
  return res.json();
}

/**
 * 原报告的散点图原样搬过来，内联到页面里，好让厂商/模型筛选能按
 * `data-model` 隐藏对应标签（每个模型是一个 <a> 组）。
 */
export async function loadBenchmarkChartSvg(): Promise<string> {
  const res = await fetch(
    `${import.meta.env.BASE_URL}benchmark/performance-overview.svg`,
  );
  if (!res.ok) throw new Error(`评测图表加载失败：HTTP ${res.status}`);
  const doc = new DOMParser().parseFromString(await res.text(), 'image/svg+xml');
  const svg = doc.documentElement;
  // 原图里的帮助气泡是 foreignObject，静态展示用不到，留着还会露出残影
  svg.querySelectorAll('foreignObject').forEach((node) => node.remove());
  // 模型标签原本链到原报告的路由，点一下会改我们的 hash
  svg.querySelectorAll('a').forEach((node) => {
    node.removeAttribute('href');
    node.removeAttribute('xlink:href');
    node.removeAttribute('tabindex');
    node.removeAttribute('data-discover');
  });
  svg.setAttribute('style', 'width:100%;height:auto;display:block');
  return new XMLSerializer().serializeToString(svg);
}

export function fmtAccuracy(value: number | null | undefined): string {
  if (value == null) return '-';
  return `${value.toFixed(1)}%`;
}