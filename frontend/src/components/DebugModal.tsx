import { useEffect, useRef, useState } from 'react';
import {
  CheckCircleFilled,
  ClockCircleOutlined,
  CloseCircleFilled,
  LoadingOutlined,
  MinusCircleFilled,
} from '@ant-design/icons';
import { Alert, App, Button, List, Modal, Space, Spin, Typography, theme } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getModelConfig, getProjects } from '../api/projects';
import { getProjectEnvironments } from '../api/environments';
import { getTeams } from '../api/teams';
import {
  closePlaygroundSession,
  createPlaygroundSession,
  getPlaygroundSessionStatus,
  keepalivePlaygroundSession,
  markPlaygroundSessionCompleted,
  releaseMyPlaygroundSessions,
  type PlaygroundPrefix,
  type PlaygroundPrompt,
  type PlaygroundSessionRef,
} from '../api/playground';
import { apiError, apiUrl, TOKEN_KEY } from '../api/client';
import { t } from '../i18n';

export interface DebugTarget {
  /** 用例所属系统 */
  projectId: string;
  environmentId?: string | null;
  /** 调试起始页（已经按 gotoUrl + 环境 Base URL 解析好） */
  pageUrl: string;
  /** 到目标步骤为止的重放内容 */
  prefix: PlaygroundPrefix | null;
  prompt: string;
  stepNo: string;
  caseTitle: string;
  caseName: string;
  featureName: string;
  /** 用例/草稿标识：同一个用例重复点调试时复用未结束的会话 */
  contextKey: string;
}

interface Props extends DebugTarget {
  teamId: string | null;
  open: boolean;
  /** 只隐藏弹窗：会话和 iframe 都保留，下次点调试继续用 */
  onHide: () => void;
  /** 结束调试：释放会话后由父组件卸载弹窗 */
  onTerminate: () => void;
}

interface PromptProgress {
  status: 'start' | 'ok' | 'fail' | 'skip' | 'stopped';
  error?: string;
}

/**
 * 步骤调试弹窗：在 AI 用例页里直接打开一个独立调试浏览器，
 * 自动重放到目标步骤，跑完把浏览器交给用户继续操作。
 */
export default function DebugModal({
  projectId,
  environmentId,
  pageUrl,
  prefix,
  prompt,
  stepNo,
  caseTitle,
  caseName,
  featureName,
  contextKey,
  teamId,
  open,
  onHide,
  onTerminate,
}: Props) {
  const queryClient = useQueryClient();
  const { notification } = App.useApp();
  const { token } = theme.useToken();
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<PlaygroundSessionRef | null>(null);
  const sessionRef = useRef<PlaygroundSessionRef | null>(null);
  sessionRef.current = session;
  const [promptProgress, setPromptProgress] = useState<
    Record<number, PromptProgress>
  >({});
  const [prefixError, setPrefixError] = useState<string | null>(null);
  const [prefixStopped, setPrefixStopped] = useState(false);
  const [resumeFrom, setResumeFrom] = useState<number | null>(null);
  const [stopping, setStopping] = useState(false);
  const replayRunning = Object.values(promptProgress).some(
    (item) => item.status === 'start',
  );
  const replayRunningRef = useRef(replayRunning);
  replayRunningRef.current = replayRunning;
  const stepRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const runningIndex = Object.entries(promptProgress).find(
    ([, item]) => item.status === 'start',
  )?.[0];
  // 当前执行到哪一步，就把列表滚动到哪一步（包括重试单步）
  useEffect(() => {
    if (runningIndex === undefined) return;
    stepRefs.current[Number(runningIndex)]?.scrollIntoView({
      block: 'nearest',
      behavior: 'smooth',
    });
  }, [runningIndex]);
  const [frameKey, setFrameKey] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const promptsSent = useRef(false);
  const completionSent = useRef(false);

  // 步骤列表 / 浏览器上下分栏，拖拽柄调整高度占比
  const SPLIT_KEY = 'qa_debug_split';
  const [splitPercent, setSplitPercent] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(SPLIT_KEY));
      return Number.isFinite(saved) && saved >= 12 && saved <= 70 ? saved : 30;
    } catch {
      return 30;
    }
  });
  const splitPercentRef = useRef(splitPercent);
  splitPercentRef.current = splitPercent;
  const splitRef = useRef<HTMLDivElement | null>(null);
  const splitDragging = useRef(false);

  function saveSplit() {
    try {
      localStorage.setItem(SPLIT_KEY, String(splitPercentRef.current));
    } catch {
      // 本地存储不可用时忽略
    }
  }

  function updateSplit(clientY: number) {
    const rect = splitRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    const raw = ((clientY - rect.top) / rect.height) * 100;
    const next = Math.max(12, Math.min(70, raw));
    splitPercentRef.current = next;
    setSplitPercent(next);
  }

  function onSplitPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    splitDragging.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
  }

  function onSplitPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (splitDragging.current) updateSplit(event.clientY);
  }

  function onSplitPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (!splitDragging.current) return;
    splitDragging.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    saveSplit();
  }

  function onSplitPointerCancel() {
    if (!splitDragging.current) return;
    splitDragging.current = false;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    saveSplit();
  }

  function onSplitKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const step = event.shiftKey ? 5 : 2;
    const delta = event.key === 'ArrowDown' ? step : -step;
    const next = Math.max(
      12,
      Math.min(70, splitPercentRef.current + delta),
    );
    splitPercentRef.current = next;
    setSplitPercent(next);
    saveSplit();
  }
  // StrictMode/快速重试时，过期的创建结果要自己关掉，别留下没人管的会话
  const generationRef = useRef(0);
  const mountedRef = useRef(false);

  const { data: teams = [] } = useQuery({ queryKey: ['teams'], queryFn: getTeams });
  const { data: projects = [] } = useQuery({
    queryKey: ['projects', teamId],
    queryFn: () => getProjects(teamId as string),
    enabled: Boolean(teamId),
  });
  const { data: environments = [] } = useQuery({
    queryKey: ['project-environments', projectId],
    queryFn: () => getProjectEnvironments(projectId),
    enabled: Boolean(projectId),
  });
  const { data: modelConfig } = useQuery({
    queryKey: ['model-config', projectId],
    queryFn: () => getModelConfig(projectId),
    enabled: Boolean(projectId),
  });

  const teamName = teams.find((item) => item.id === teamId)?.name;
  const systemName = projects.find((item) => item.id === projectId)?.name;
  const environmentName = environments.find(
    (item) => item.id === environmentId,
  )?.name;

  const create = useMutation({
    mutationFn: async (replay: PlaygroundPrefix | null) => {
      const generation = ++generationRef.current;
      const previous = sessionRef.current;
      if (previous) {
        await closePlaygroundSession(previous.id).catch(() => {});
      }
      const result = await createPlaygroundSession({
        projectId,
        environmentId,
        pageUrl,
        prefix: replay,
        contextKey,
      });
      return { generation, result };
    },
    onSuccess: ({ generation, result }) => {
      const info = result.session ?? null;
      if (generation !== generationRef.current || !mountedRef.current) {
        if (info) void closePlaygroundSession(info.id).catch(() => {});
        return;
      }
      if (!info) {
        setError(t('没有可用的调试容器，请稍后再试'));
        return;
      }
      queryClient.removeQueries({ queryKey: ['playground-status'] });
      promptsSent.current = false;
      completionSent.current = false;
      setPromptProgress({});
      setPrefixError(null);
      setPrefixStopped(false);
      setResumeFrom(null);
      setStopping(false);
      setError(null);
      if (result.existing) {
        notification.warning({
          key: 'qa-debug-existing',
          message: t('上次的调试还没有结束'),
          description: t('无法开始新的调试，请先关闭上次的调试。'),
        });
      }
      setSession(info);
      setFrameKey((key) => key + 1);
    },
    onError: (e) => setError(apiError(e)),
  });

  const statusQuery = useQuery({
    queryKey: ['playground-status', session?.id ?? 'none'],
    queryFn: () => getPlaygroundSessionStatus(session!.id),
    enabled: Boolean(session),
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return 1000;
      return data.status === 'ready' || data.status === 'failed'
        ? false
        : 1000;
    },
  });
  const status = statusQuery.data;
  const prompts: PlaygroundPrompt[] = create.data?.result.replay?.prompts ?? [];
  const multiCase =
    (prefix?.caseIndex ?? 0) > 0 ||
    new Set(
      prompts
        .map((item) => item.case_index)
        .filter((index): index is number => index != null),
    ).size > 1;
  const promptLabel = (item: PlaygroundPrompt, index: number): string => {
    if (!multiCase) return t('第 {n} 步', { n: index + 1 });
    if (item.phase === 'beforeAll') return t('前置步骤');
    const caseLabel =
      item.case_name ||
      (item.case_index != null
        ? t('用例 {n}', { n: item.case_index + 1 })
        : '');
    if (item.phase === 'beforeEach') {
      return caseLabel ? `${caseLabel} · ${t('前置步骤')}` : t('前置步骤');
    }
    if (item.phase === 'afterEach') {
      return caseLabel ? `${caseLabel} · ${t('清理')}` : t('清理');
    }
    const stepLabel = t('第 {n} 步', { n: item.step_no ?? index + 1 });
    return caseLabel ? `${caseLabel} · ${stepLabel}` : stepLabel;
  };

  const close = useMutation({
    mutationFn: (sessionId: string) => closePlaygroundSession(sessionId),
    onSettled: onTerminate,
  });

  // 之前没关掉的调试页会占着额度；普通成员也能一键释放自己的旧会话
  const releaseMine = useMutation({
    mutationFn: releaseMyPlaygroundSessions,
    onSuccess: () => {
      setError(null);
      create.mutate(prefix);
    },
    onError: (e) => setError(apiError(e)),
  });

  // 弹窗打开即创建会话；关闭弹窗/切页面时把会话还回容器池
  useEffect(() => {
    mountedRef.current = true;
    // StrictMode 会 mount→cleanup→mount；延迟一拍再创建，cleanup 时取消，
    // 避免每次打开都占两个会话、撞上单用户额度
    const timer = window.setTimeout(() => create.mutate(prefix), 0);
    return () => {
      window.clearTimeout(timer);
      mountedRef.current = false;
      // 右上角关闭只是隐藏弹窗，会话保留下来；下次点调试按 context 复用。
      // 真正结束调试走底部「关闭调试台」或关浏览器标签页。
    };
    // 只在挂载时创建一次；重新调试会重新挂载这个弹窗
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 弹窗开着时定时续命；直接关标签页时用 keepalive 释放会话
  useEffect(() => {
    if (!session) return;
    const timer = window.setInterval(() => {
      void keepalivePlaygroundSession(session.id).catch(() => {});
    }, 30000);
    const onHide = () => {
      const token = localStorage.getItem(TOKEN_KEY);
      void fetch(
        apiUrl(`/api/playground/sessions/${encodeURIComponent(session.id)}`),
        {
          method: 'DELETE',
          keepalive: true,
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        },
      ).catch(() => {});
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', onHide);
    };
  }, [session]);

  function stopReplay() {
    iframeRef.current?.contentWindow?.postMessage({ type: 'qa-stop' }, '*');
    setStopping(true);
  }

  function resumeReplay() {
    if (resumeFrom === null || replayRunningRef.current) return;
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'qa-resume', from: resumeFrom },
      '*',
    );
    // 先收起按钮，避免连点发出两次重放；停止时会重新给出 resumeFrom
    setResumeFrom(null);
    setPrefixStopped(false);
  }

  function sendPrompts() {
    if (promptsSent.current || prompts.length === 0) return;
    const frame = iframeRef.current?.contentWindow;
    if (!frame) return;
    promptsSent.current = true;
    frame.postMessage({ type: 'qa-prefix', prompts }, '*');
  }

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const data = event.data as
        | {
            type?: string;
            index?: number;
            status?: string;
            error?: string;
            stopped?: boolean;
            resumeFrom?: number;
          }
        | undefined;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'qa-playground-ready') {
        sendPrompts();
        return;
      }
      if (data.type === 'qa-prefix-progress' && typeof data.index === 'number') {
        if (data.status === 'start') {
          setPrefixStopped(false);
          setStopping(false);
          setPrefixError(null);
        }
        if (data.status === 'stopped') setStopping(false);
        setPromptProgress((prev) => ({
          ...prev,
          [data.index as number]: {
            status: (data.status as PromptProgress['status']) ?? 'start',
            error: data.error,
          },
        }));
        return;
      }
      if (data.type === 'qa-prefix-done') {
        setStopping(false);
        if (data.stopped) {
          // 用户主动停止：不要把会话标成已完成（会提前进入回收计时）
          setPrefixStopped(true);
          setResumeFrom(
            typeof data.resumeFrom === 'number' ? data.resumeFrom : 0,
          );
          setPrefixError(null);
          return;
        }
        setResumeFrom(null);
        setPrefixError(data.error || null);
        const current = sessionRef.current;
        if (current && !completionSent.current) {
          completionSent.current = true;
          void markPlaygroundSessionCompleted(current.id).catch(() => {});
        }
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
    // sendPrompts 只读 ref，不需要进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleTerminate() {
    // 底部按钮是“结束调试”：释放会话后再关弹窗
    if (session) {
      close.mutate(session.id);
    } else {
      onTerminate();
    }
  }

  const released = Boolean(session) && status?.status === 'idle';
  const preparing =
    !statusQuery.isError &&
    status?.status !== 'ready' &&
    status?.status !== 'failed' &&
    !released;
  const failed = status?.status === 'failed' || released;
  const ready = status?.status === 'ready';
  // 目标步骤跑完后也预填回输入框，方便改措辞重跑
  const frameSrc = session
    ? `${session.url}${session.url.includes('?') ? '&' : '?'}qa_prompt=${encodeURIComponent(prompt)}`
    : undefined;

  return (
    <Modal
      open={open}
      width={1200}
      title={t('调试步骤')}
      onCancel={onHide}
      maskClosable={false}
      footer={
        <Space>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('关闭弹窗不会结束调试；下次点调试会继续。')}
          </Typography.Text>
          <Button onClick={handleTerminate} loading={close.isPending} danger>
            {t('关闭调试台')}
          </Button>
        </Space>
      }
      styles={{ body: { paddingTop: 8 } }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          height: '72vh',
          minHeight: 420,
          overflow: 'hidden',
        }}
      >
        <Space direction="vertical" size={2}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('团队')}「{teamName || '-'}」 · {t('系统')}「{systemName || '-'}」 ·{' '}
            {t('环境')}「{environmentName || '-'}」 ·{' '}
            {modelConfig?.configured
              ? t('模型：{name}', {
                  name: modelConfig.model_name ?? t('跟随全局配置'),
                })
              : t('该系统未配置模型，调试台无法执行 AI 指令')}
          </Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('功能')}「{featureName || '-'}」 · {t('测试用例')}「
            {caseTitle || '-'}」 · {t('用例')}「{caseName || '-'}」 ·{' '}
            {t('第 {n} 步', { n: stepNo })}
          </Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('页面')}：{pageUrl || '-'}
          </Typography.Text>
          <Typography.Text style={{ fontSize: 12 }}>{prompt}</Typography.Text>
        </Space>

        {error && (
          <Alert
            type="error"
            showIcon
            message={t('无法打开调试台')}
            description={error}
            action={
              <Button
                size="small"
                loading={releaseMine.isPending}
                onClick={() => releaseMine.mutate()}
              >
                {t('释放我的旧调试会话')}
              </Button>
            }
          />
        )}

        {statusQuery.isError && (
          <Alert
            type="error"
            showIcon
            message={t('无法打开调试台')}
            description={apiError(statusQuery.error)}
          />
        )}

        {preparing && !error && (
          <Alert
            type="info"
            showIcon
            icon={<Spin size="small" />}
            message={t('正在准备调试台…')}
            description={t(
              '若该环境开启了登录会话保持，会先执行登录用例，可能需要一两分钟。',
            )}
          />
        )}

        {failed && (
          <Alert
            type="error"
            showIcon
            message={t('调试台启动失败')}
            description={
              released
                ? t('调试会话已释放，请重新打开')
                : status?.error || t('未知错误')
            }
            action={
              <Space direction="vertical">
                <Button
                  size="small"
                  onClick={() => {
                    setError(null);
                    create.mutate(prefix);
                  }}
                >
                  {t('重试')}
                </Button>
                <Button
                  size="small"
                  onClick={() => {
                    setError(null);
                    create.mutate(null);
                  }}
                >
                  {t('跳过前奏打开')}
                </Button>
              </Space>
            }
          />
        )}

        {ready && (
          <div
            ref={splitRef}
            style={{
              flex: 1,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {prompts.length > 0 && (
              <>
                <div
                  className="qa-debug-replay"
                  style={{
                    height: `${splitPercent}%`,
                    minHeight: 96,
                    flex: 'none',
                  }}
                >
                  <Alert
            type={prefixError ? 'warning' : 'info'}
            showIcon
            message={
              prefixError
                ? t('执行步骤失败')
                : prefixStopped
                  ? t('已停止重放')
                  : t('步骤会由调试台依次执行')
            }
            action={
              replayRunning ? (
                <Button size="small" danger loading={stopping} onClick={stopReplay}>
                  {t('停止')}
                </Button>
              ) : resumeFrom !== null ? (
                <Button size="small" type="primary" onClick={resumeReplay}>
                  {t('继续')}
                </Button>
              ) : undefined
            }
            description={
              <Space direction="vertical" size={2}>
                <Typography.Text style={{ fontSize: 12 }}>
                  {prefixStopped
                    ? t('后续步骤不会再执行；可以在浏览器里手动继续，或重试单步。')
                    : t('从第一步到目标步骤会按顺序执行，可能消耗模型调用。')}
                </Typography.Text>
                <div style={{ paddingRight: 4, marginTop: 4 }}>
                  <List
                    size="small"
                    dataSource={prompts}
                  renderItem={(item, index) => {
                    const state = promptProgress[index];
                    const skipped =
                      item.type === 'skip' || item.type === 'unsupported';
                    const stateText =
                      state?.status === 'ok'
                        ? t('完成')
                        : state?.status === 'fail'
                          ? t('失败')
                          : state?.status === 'stopped'
                            ? t('已停止')
                            : state?.status === 'skip'
                              ? t('跳过')
                              : state?.status === 'start'
                                ? t('执行中')
                                : skipped
                                  ? t('跳过')
                                  : t('等待执行');
                    const detail = item.display_prompt || item.prompt || item.display_url || item.url;
                    const detailReason = state?.error || (skipped ? item.reason : undefined);
                    const canRetry =
                      (state?.status === 'fail' ||
                        state?.status === 'stopped') &&
                      item.type !== 'skip' &&
                      item.type !== 'unsupported';
                    const statusIcon =
                      state?.status === 'ok' ? (
                        <CheckCircleFilled style={{ color: token.colorSuccess, fontSize: 12 }} />
                      ) : state?.status === 'fail' ? (
                        <CloseCircleFilled style={{ color: token.colorError, fontSize: 12 }} />
                      ) : state?.status === 'skip' || state?.status === 'stopped' ? (
                        <MinusCircleFilled style={{ color: token.colorTextTertiary, fontSize: 12 }} />
                      ) : state?.status === 'start' ? (
                        <LoadingOutlined style={{ color: token.colorPrimary, fontSize: 12 }} />
                      ) : (
                        <ClockCircleOutlined style={{ color: token.colorTextQuaternary, fontSize: 12 }} />
                      );
                    return (
                      <List.Item style={{ padding: '1px 0' }}>
                        <div
                          ref={(node) => {
                            stepRefs.current[index] = node;
                          }}
                          style={{ width: '100%' }}
                        >
                        <Space size={6} align="center">
                          {statusIcon}
                          <Typography.Text
                            type={
                              state?.status === 'fail'
                                ? 'danger'
                                : 'secondary'
                            }
                            style={{ fontSize: 12 }}
                          >
                            {promptLabel(item, index)} · {item.node} ·{' '}
                            {stateText}
                            {detail ? ` · ${detail}` : ''}
                            {detailReason ? ` · ${detailReason}` : ''}
                          </Typography.Text>
                          {canRetry && (
                            <Button
                              size="small"
                              type="link"
                              style={{ padding: 0, height: 20 }}
                              onClick={() =>
                                iframeRef.current?.contentWindow?.postMessage(
                                  {
                                    type: 'qa-exec',
                                    item,
                                    index,
                                    continueRemaining:
                                      state?.status === 'fail',
                                  },
                                  '*',
                                )
                              }
                            >
                              {t('重试这一步')}
                            </Button>
                          )}
                        </Space>
                        </div>
                      </List.Item>
                    );
                  }}
                  />
                </div>
                {prefixError && (
                  <Typography.Text type="warning" style={{ fontSize: 12 }}>
                    {prefixError}
                  </Typography.Text>
                )}
              </Space>
            }
                  />
                </div>
                <div
                  className="qa-debug-splitter"
                  role="separator"
                  aria-orientation="horizontal"
                  tabIndex={0}
                  aria-valuemin={12}
                  aria-valuemax={70}
                  aria-valuenow={Math.round(splitPercent)}
                  onPointerDown={onSplitPointerDown}
                  onPointerMove={onSplitPointerMove}
                  onPointerUp={onSplitPointerUp}
                  onPointerCancel={onSplitPointerCancel}
                  onKeyDown={onSplitKeyDown}
                />
              </>
            )}

            <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
              <iframe
            ref={iframeRef}
            key={frameKey}
            title="调试画面"
            src={frameSrc}
            onLoad={() => {
              if (prompts.length > 0) sendPrompts();
            }}
              style={{
                flex: 1,
                width: '100%',
                height: '100%',
                minHeight: 0,
                border: '1px solid rgba(128, 140, 180, 0.2)',
                borderRadius: 12,
                background: '#fff',
              }}
            />
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}