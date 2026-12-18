import { http } from './client';
import type { Environment, EnvironmentVariableInput, ProxyOption } from './types';

/** 环境可选的网络出口（部署配置决定），只有名称。 */
export async function getProxyOptions(): Promise<ProxyOption[]> {
  const { data } = await http.get<ProxyOption[]>('/api/proxy-options');
  return data;
}

export async function getProjectEnvironments(projectId: string): Promise<Environment[]> {
  const { data } = await http.get<Environment[]>(`/api/projects/${projectId}/environments`);
  return data;
}

/** 测试团队下的环境；传 projectId 只取该系统的（新建/编辑任务时选环境名用）。 */
export async function getTeamEnvironments(
  teamId: string,
  projectId?: string,
): Promise<Environment[]> {
  const { data } = await http.get<Environment[]>(`/api/teams/${teamId}/environments`, {
    params: projectId ? { project_id: projectId } : undefined,
  });
  return data;
}

export async function createEnvironment(
  projectId: string,
  input: {
    name: string;
    base_url?: string | null;
    proxy_url?: string | null;
    proxy_option?: string | null;
  },
): Promise<Environment> {
  const { data } = await http.post<Environment>(
    `/api/projects/${projectId}/environments`,
    input,
  );
  return data;
}

export async function updateEnvironment(
  id: string,
  input: {
    name?: string;
    base_url?: string | null;
    proxy_url?: string | null;
    proxy_option?: string | null;
  },
): Promise<Environment> {
  const { data } = await http.patch<Environment>(`/api/environments/${id}`, input);
  return data;
}

export async function deleteEnvironment(id: string): Promise<void> {
  await http.delete(`/api/environments/${id}`);
}

/** 清除该环境的 AI 执行缓存（不影响其他环境）。 */
export async function clearEnvironmentExecutionCache(id: string): Promise<void> {
  await http.delete(`/api/environments/${id}/execution-cache`);
}

export async function setEnvironmentVariables(
  id: string,
  variables: EnvironmentVariableInput[],
): Promise<Environment> {
  const { data } = await http.put<Environment>(`/api/environments/${id}/variables`, {
    variables,
  });
  return data;
}

export interface EnvironmentProbeResult {
  ok: boolean;
  message: string;
  checked_at: string | null;
  http_status: number | null;
  title: string | null;
}

/** 手动触发一次环境探测；由执行器真实打开 Base URL，最多等 35 秒。 */
export async function probeEnvironment(id: string): Promise<EnvironmentProbeResult> {
  const { data } = await http.post<EnvironmentProbeResult>(
    `/api/environments/${id}/probe`,
  );
  return data;
}
