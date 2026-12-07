import { http } from './client';

export interface ZentaoConfig {
  base_url: string | null;
  account: string | null;
  password_set: boolean;
  product_id: string | null;
  last_sync_at: string | null;
}

export interface ZentaoProduct {
  id: string;
  name: string;
  code: string | null;
  status: string | null;
}

export interface ZentaoModule {
  id: string;
  name: string;
  parent_id: string;
  path: string;
  grade: number;
  imported: boolean;
}

export interface ZentaoPreview {
  modules: number;
  cases: number;
  existing: number;
  new: number;
  sample: string[];
}

export interface ZentaoAiJob {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  total: number;
  converted: number;
  failed: number;
  error: string | null;
}

export interface ZentaoImportResult {
  features_created: number;
  cases_created: number;
  cases_updated: number;
  cases_skipped: number;
  cases_total: number;
  truncated: boolean;
  ai_job_id: string | null;
  ai_queued: number;
}

export async function getZentaoConfig(projectId: string): Promise<ZentaoConfig> {
  const { data } = await http.get<ZentaoConfig>(`/api/projects/${projectId}/zentao`);
  return data;
}

export async function saveZentaoConfig(
  projectId: string,
  input: {
    base_url: string;
    account: string;
    password?: string | null;
    product_id?: string | null;
  },
): Promise<ZentaoConfig> {
  const { data } = await http.put<ZentaoConfig>(`/api/projects/${projectId}/zentao`, input);
  return data;
}

export async function getZentaoProducts(projectId: string): Promise<ZentaoProduct[]> {
  const { data } = await http.get<ZentaoProduct[]>(
    `/api/projects/${projectId}/zentao/products`,
  );
  return data;
}

export async function getZentaoModules(
  projectId: string,
  productId: string,
): Promise<ZentaoModule[]> {
  const { data } = await http.get<ZentaoModule[]>(
    `/api/projects/${projectId}/zentao/modules`,
    { params: { product_id: productId } },
  );
  return data;
}

export async function previewZentao(
  projectId: string,
  productId: string,
  moduleIds: string[],
): Promise<ZentaoPreview> {
  const { data } = await http.post<ZentaoPreview>(
    `/api/projects/${projectId}/zentao/preview`,
    { product_id: productId, module_ids: moduleIds },
  );
  return data;
}

export async function importZentao(
  projectId: string,
  productId: string,
  moduleIds: string[],
  options: { maxCases?: number; useAi?: boolean } = {},
): Promise<ZentaoImportResult> {
  const { data } = await http.post<ZentaoImportResult>(
    `/api/projects/${projectId}/zentao/import`,
    {
      product_id: productId,
      module_ids: moduleIds,
      max_cases: options.maxCases ?? 5000,
      use_ai: options.useAi ?? false,
      skip_bug_cases: true,
    },
  );
  return data;
}

export async function getZentaoAiJob(
  projectId: string,
  jobId: string,
): Promise<ZentaoAiJob> {
  const { data } = await http.get<ZentaoAiJob>(
    `/api/projects/${projectId}/zentao/ai-jobs/${jobId}`,
  );
  return data;
}

export async function cancelZentaoAiJob(
  projectId: string,
  jobId: string,
): Promise<ZentaoAiJob> {
  const { data } = await http.post<ZentaoAiJob>(
    `/api/projects/${projectId}/zentao/ai-jobs/${jobId}/cancel`,
  );
  return data;
}
export interface ZentaoAiJobSummary extends ZentaoAiJob {
  project_id: string;
  project_name: string;
  product_id: string;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface ZentaoAiJobItem {
  external_id: string;
  case_id: string | null;
  case_name: string | null;
  feature_id: string | null;
  feature_name: string | null;
  ai_processed: boolean;
}

export async function getZentaoJobs(teamId: string): Promise<ZentaoAiJobSummary[]> {
  const { data } = await http.get<ZentaoAiJobSummary[]>(
    `/api/teams/${teamId}/zentao/jobs`,
  );
  return data;
}

export async function getZentaoJobItems(
  projectId: string,
  jobId: string,
): Promise<ZentaoAiJobItem[]> {
  const { data } = await http.get<ZentaoAiJobItem[]>(
    `/api/projects/${projectId}/zentao/ai-jobs/${jobId}/items`,
  );
  return data;
}

export async function resumeZentaoAiJob(
  projectId: string,
  jobId: string,
): Promise<ZentaoAiJob> {
  const { data } = await http.post<ZentaoAiJob>(
    `/api/projects/${projectId}/zentao/ai-jobs/${jobId}/resume`,
  );
  return data;
}
