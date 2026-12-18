import { http } from './client';

export interface PlaygroundPrefix {
  yaml: string;
  caseIndex: number;
  /** 目标步骤的 1-based 序号；前序步骤 = 该步骤之前的内容 */
  stepNo: number;
}

export interface PlaygroundPrompt {
  node: string;
  type: string;
  prompt?: string;
  /** 含密钥变量时给界面展示用的脱敏文案 */
  display_prompt?: string;
  /** gotoUrl 重放项的跳转地址 */
  url?: string;
  /** 含密钥变量时给界面展示用的脱敏地址 */
  display_url?: string;
  waitUntil?: string;
  timeoutMs?: number;
  ms?: number;
  params?: Record<string, unknown>;
  reason?: string;
  /** 以下为所属用例信息：beforeAll 无 case_index；beforeEach/afterEach 无 step_no */
  case_index?: number | null;
  case_name?: string | null;
  step_no?: number | null;
  phase?: 'beforeAll' | 'beforeEach' | 'steps' | 'afterEach';
}

export interface PlaygroundSessionInput {
  projectId: string;
  environmentId?: string | null;
  pageUrl?: string | null;
  prefix?: PlaygroundPrefix | null;
  /** 同一个用例/草稿的标识：重复点调试时复用上一次未结束的会话 */
  contextKey?: string | null;
}

export interface PlaygroundSessionStatus {
  status: 'idle' | 'starting' | 'ready' | 'failed';
  id?: string | null;
  error?: string | null;
  startedAt?: string | null;
}

export interface PlaygroundSessionRef {
  id: string;
  /** 该会话独占的 Playground UI 地址（容器池分配） */
  url: string;
}

export interface PlaygroundSessionResult {
  ok: boolean;
  existing?: boolean;
  replay?: { prompts: PlaygroundPrompt[] } | null;
  session?: PlaygroundSessionRef | null;
}

/** 项目成员调试台：为某个系统/环境创建一次 Playground 会话。 */
export async function createPlaygroundSession(
  input: PlaygroundSessionInput,
): Promise<PlaygroundSessionResult> {
  const { data } = await http.post<PlaygroundSessionResult>(
    '/api/playground/sessions',
    {
      project_id: input.projectId,
      environment_id: input.environmentId ?? null,
      url: input.pageUrl?.trim() || null,
      prefix_yaml: input.prefix?.yaml ?? null,
      case_index: input.prefix?.caseIndex ?? null,
      step_no: input.prefix?.stepNo ?? null,
      context_key: input.contextKey ?? null,
    },
  );
  return data;
}

export async function getPlaygroundSessionStatus(
  sessionId: string,
): Promise<PlaygroundSessionStatus> {
  const { data } = await http.get<PlaygroundSessionStatus>(
    `/api/playground/sessions/${encodeURIComponent(sessionId)}`,
  );
  return data;
}

export async function markPlaygroundSessionCompleted(
  sessionId: string,
): Promise<void> {
  await http.post(
    `/api/playground/sessions/${encodeURIComponent(sessionId)}/completed`,
  );
}

export async function keepalivePlaygroundSession(
  sessionId: string,
): Promise<void> {
  await http.post(
    `/api/playground/sessions/${encodeURIComponent(sessionId)}/keepalive`,
  );
}

export async function closePlaygroundSession(
  sessionId: string,
): Promise<void> {
  await http.delete(
    `/api/playground/sessions/${encodeURIComponent(sessionId)}`,
  );
}

export interface PlaygroundDebugger {
  container: number;
  slot: number;
  control_port: number;
  ui_port?: number | null;
  status: 'idle' | 'busy' | 'failed' | 'offline';
  label?: string | null;
  started_at?: string | null;
  error?: string | null;
  duration_ms?: number | null;
  owner?: string | null;
  project_id?: string | null;
  team_id?: string | null;
  /** 当前用户是否可以释放这个会话（自己的 / 本团队管理范围 / 平台管理员） */
  can_release?: boolean;
}

export interface PlaygroundHistoryItem {
  container: number;
  slot: number;
  id: string;
  owner?: string | null;
  label?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
  reason?: string | null;
}

export interface PlaygroundPoolStatus {
  total: number;
  busy: number;
  idle: number;
  offline: number;
  debuggers: PlaygroundDebugger[];
  recent: PlaygroundHistoryItem[];
}

export async function getPlaygroundPool(): Promise<PlaygroundPoolStatus> {
  const { data } = await http.get<PlaygroundPoolStatus>('/api/playground/pool');
  return data;
}

export async function releasePlaygroundSlot(
  container: number,
  slot: number,
): Promise<void> {
  await http.post(
    `/api/playground/pool/${container}/${slot}/release`,
  );
}

/** 释放当前用户自己遗留的调试会话（普通成员的自救入口）。 */
export async function releaseMyPlaygroundSessions(): Promise<number> {
  const { data } = await http.post<{ released: number }>(
    '/api/playground/sessions/release-mine',
  );
  return data.released ?? 0;
}