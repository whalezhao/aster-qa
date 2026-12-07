import { http } from './client';
import type { TestCase } from './types';

export interface OpenApiOperation {
  id: string;
  method: string;
  path: string;
  summary: string | null;
  feature: string;
  existing: boolean;
  changes: string[];
}

export interface OpenApiPreview {
  title: string;
  version: string | null;
  total: number;
  existing: number;
  operations: OpenApiOperation[];
}

export interface OpenApiImportResult {
  feature_id: string | null;
  feature_name: string | null;
  features_created: number;
  cases_created: number;
  cases_updated: number;
  cases_skipped: number;
}

export async function previewOpenApi(
  projectId: string,
  spec: string,
): Promise<OpenApiPreview> {
  const { data } = await http.post<OpenApiPreview>(
    `/api/projects/${projectId}/openapi/preview`,
    { spec },
  );
  return data;
}

export async function importOpenApi(
  projectId: string,
  spec: string,
  operationIds: string[],
  featureId?: string | null,
  generateNegative = false,
): Promise<OpenApiImportResult> {
  const { data } = await http.post<OpenApiImportResult>(
    `/api/projects/${projectId}/openapi/import`,
    {
      spec,
      operation_ids: operationIds,
      feature_id: featureId ?? null,
      generate_negative: generateNegative,
    },
  );
  return data;
}

export interface BindingTarget {
  step: number;
  target: string;
  current: string | null;
  source: string | null;
}

export interface BindingField {
  name: string;
  label: string;
  jsonpath: string | null;
  step: number;
  existing: boolean;
}

export interface BindingSource {
  case_id: string;
  project_id: string | null;
  case_name: string;
  variables: string[];
  fields: BindingField[];
  schema_missing: boolean;
}

export interface BindingContext {
  targets: BindingTarget[];
  sources: BindingSource[];
}

export interface BindingInput {
  step: number;
  target: string;
  source: string;
  prefix?: string;
  suffix?: string;
}

export interface BindingCapture {
  case_id: string;
  step: number;
  name: string;
  jsonpath: string;
}

export async function getBindingContext(
  flowId: string,
  caseId: string,
): Promise<BindingContext> {
  const { data } = await http.get<BindingContext>(
    `/api/case-flows/${flowId}/cases/${caseId}/binding-context`,
  );
  return data;
}

export async function getCaseBindingContext(
  caseId: string,
  upstreamIds: string[],
): Promise<BindingContext> {
  const query = upstreamIds
    .map((id) => `upstream_ids=${encodeURIComponent(id)}`)
    .join('&');
  const { data } = await http.get<BindingContext>(
    `/api/cases/${caseId}/binding-context${query ? `?${query}` : ''}`,
  );
  return data;
}

export async function saveBindings(
  caseId: string,
  bindings: BindingInput[],
  captures: BindingCapture[] = [],
): Promise<TestCase> {
  const { data } = await http.put<TestCase>(`/api/cases/${caseId}/bindings`, {
    bindings,
    captures,
  });
  return data;
}