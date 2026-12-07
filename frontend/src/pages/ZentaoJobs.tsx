import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  App,
  Button,
  Drawer,
  Progress,
  Segmented,
  Select,
  Space,
  Tag,
  Typography,
} from 'antd';
import { PageContainer } from '@ant-design/pro-components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  cancelZentaoAiJob,
  getZentaoJobItems,
  getZentaoJobs,
  resumeZentaoAiJob,
  type ZentaoAiJobSummary,
} from '../api/zentao';
import { apiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import QaTable from '../components/QaTable';
import { t } from '../i18n';
import { fmtDateTime } from '../lib/format';
import { PAGE } from '../lib/table';
import { useActiveTeam } from '../team/TeamContext';

const STATUS: Record<string, { label: string; color: string }> = {
  queued: { label: '排队中', color: 'default' },
  running: { label: '加工中', color: 'processing' },
  completed: { label: '已完成', color: 'success' },
  failed: { label: '失败', color: 'error' },
  cancelled: { label: '已停止', color: 'warning' },
};

function StatusTag({ status }: { status: string }) {
  const item = STATUS[status] ?? { label: status, color: 'default' };
  return <Tag color={item.color}>{t(item.label)}</Tag>;
}

export default function ZentaoJobs() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { teamId } = useActiveTeam();
  const { user } = useAuth();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scope, setScope] = useState<'all' | 'mine'>('all');
  const [status, setStatus] = useState<string | undefined>();
  const [projectId, setProjectId] = useState<string | undefined>();
  const [creatorId, setCreatorId] = useState<string | undefined>();

  const { data: jobs = [], isLoading, refetch, isFetching } = useQuery({
    queryKey: ['zentao-jobs', teamId],
    queryFn: () => getZentaoJobs(teamId!),
    enabled: Boolean(teamId),
    refetchInterval: 10_000,
  });
  const selected = jobs.find((job) => job.id === selectedId) ?? null;
  const projectOptions = useMemo(
    () =>
      Array.from(
        new Map(jobs.map((job) => [job.project_id, job.project_name])).entries(),
      ).map(([value, label]) => ({ value, label })),
    [jobs],
  );
  const creatorOptions = useMemo(
    () =>
      Array.from(
        new Map(
          jobs
            .filter((job) => job.created_by)
            .map((job) => [job.created_by!, job.created_by_name || '-']),
        ).entries(),
      ).map(([value, label]) => ({ value, label })),
    [jobs],
  );
  const filteredJobs = useMemo(
    () =>
      jobs.filter(
        (job) =>
          (scope === 'all' || job.created_by === user?.id) &&
          (!creatorId || job.created_by === creatorId) &&
          (!status || job.status === status) &&
          (!projectId || job.project_id === projectId),
      ),
    [jobs, scope, creatorId, status, projectId, user?.id],
  );

  const { data: items = [], isLoading: itemsLoading } = useQuery({
    queryKey: ['zentao-job-items', selected?.project_id, selectedId],
    queryFn: () => getZentaoJobItems(selected!.project_id, selected!.id),
    enabled: Boolean(selected),
  });

  const resume = useMutation({
    mutationFn: (job: ZentaoAiJobSummary) =>
      resumeZentaoAiJob(job.project_id, job.id),
    onSuccess: () => {
      message.success(t('已恢复，后台会继续加工'));
      queryClient.invalidateQueries({ queryKey: ['zentao-jobs', teamId] });
    },
    onError: (error) => message.error(apiError(error)),
  });

  const stop = useMutation({
    mutationFn: (job: ZentaoAiJobSummary) =>
      cancelZentaoAiJob(job.project_id, job.id),
    onSuccess: () => {
      message.success(t('已停止导入'));
      queryClient.invalidateQueries({ queryKey: ['zentao-jobs', teamId] });
    },
    onError: (error) => message.error(apiError(error)),
  });

  const progress = (job: ZentaoAiJobSummary) =>
    job.total ? Math.round(((job.converted + job.failed) / job.total) * 100) : 0;
  const pending = (job: ZentaoAiJobSummary) =>
    Math.max(0, job.total - job.converted - job.failed);

  return (
    <PageContainer
      ghost
      header={{
        title: t('导入任务'),
        subTitle: t('禅道用例导入后的 AI 加工进度；关闭页面或重启 API 后任务会自动继续。'),
      }}
    >
      <Space wrap style={{ marginBottom: 12 }}>
        <Segmented
          value={scope}
          onChange={(value) => setScope(value as 'all' | 'mine')}
          options={[
            { label: t('全部导入'), value: 'all' },
            { label: t('我的导入'), value: 'mine' },
          ]}
        />
        <Select
          allowClear
          placeholder={t('全部系统')}
          style={{ minWidth: 180 }}
          value={projectId}
          onChange={setProjectId}
          options={projectOptions}
        />
        <Select
          allowClear
          placeholder={t('全部导入人')}
          style={{ minWidth: 150 }}
          value={creatorId}
          onChange={setCreatorId}
          options={creatorOptions}
        />
        <Select
          allowClear
          placeholder={t('全部状态')}
          style={{ minWidth: 140 }}
          value={status}
          onChange={setStatus}
          options={Object.entries(STATUS).map(([value, item]) => ({
            value,
            label: t(item.label),
          }))}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {t('共 {n} 条', { n: filteredJobs.length })}
        </Typography.Text>
      </Space>

      <QaTable<ZentaoAiJobSummary>
        rowKey="id"
        loading={isLoading}
        dataSource={filteredJobs}
        pagination={PAGE}
        onRefresh={refetch}
        refreshing={isFetching}
        columns={[
          {
            title: t('导入系统'),
            dataIndex: 'project_name',
            render: (value: string, row) => (
              <Link to={`/projects/${row.project_id}`}>{value}</Link>
            ),
          },
          {
            title: t('导入人'),
            dataIndex: 'created_by_name',
            width: 120,
            render: (value: string | null) => value || '-',
          },
          {
            title: t('状态'),
            dataIndex: 'status',
            width: 110,
            render: (value: string) => <StatusTag status={value} />,
          },
          {
            title: t('进度'),
            width: 240,
            render: (_value, row) => (
              <Space direction="vertical" size={2} style={{ width: 200 }}>
                <Progress percent={progress(row)} size="small" />
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {t('成功 {n} · 失败 {m} · 待加工 {p}', {
                    n: row.converted,
                    m: row.failed,
                    p: pending(row),
                  })}
                </Typography.Text>
              </Space>
            ),
          },
          {
            title: t('创建时间'),
            dataIndex: 'created_at',
            width: 180,
            render: (value: string) => fmtDateTime(value),
          },
          {
            title: t('操作'),
            width: 240,
            render: (_value, row) => (
              <Space>
                <Button size="small" onClick={() => setSelectedId(row.id)}>
                  {t('详情')}
                </Button>
                {(row.status === 'failed' || row.status === 'cancelled') && (
                  <Button
                    size="small"
                    type="primary"
                    loading={resume.isPending}
                    onClick={() => resume.mutate(row)}
                  >
                    {t('恢复')}
                  </Button>
                )}
                {(row.status === 'queued' || row.status === 'running') && (
                  <Button
                    size="small"
                    danger
                    loading={stop.isPending}
                    onClick={() => stop.mutate(row)}
                  >
                    {t('停止')}
                  </Button>
                )}
              </Space>
            ),
          },
        ]}
      />

      <Drawer
        open={Boolean(selected)}
        width={900}
        onClose={() => setSelectedId(null)}
        title={
          selected
            ? t('导入任务 · {project}', { project: selected.project_name })
            : t('导入任务')
        }
      >
        {selected && (
          <>
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              <Space wrap>
                <StatusTag status={selected.status} />
                <Typography.Text type="secondary">
                  {t('导入人：{name}', { name: selected.created_by_name || '-' })}
                </Typography.Text>
                <Typography.Text>
                  {t('共 {total} 条：成功 {converted}，失败 {failed}，待加工 {pending}', {
                    total: selected.total,
                    converted: selected.converted,
                    failed: selected.failed,
                    pending: pending(selected),
                  })}
                </Typography.Text>
                {(selected.status === 'failed' || selected.status === 'cancelled') && (
                  <Button
                    size="small"
                    type="primary"
                    loading={resume.isPending}
                    onClick={() => resume.mutate(selected)}
                  >
                    {t('恢复')}
                  </Button>
                )}
                {(selected.status === 'queued' || selected.status === 'running') && (
                  <Button
                    size="small"
                    danger
                    loading={stop.isPending}
                    onClick={() => stop.mutate(selected)}
                  >
                    {t('停止')}
                  </Button>
                )}
              </Space>
              <Progress percent={progress(selected)} />
              {selected.error && (
                <Typography.Text type="danger">{selected.error}</Typography.Text>
              )}
            </Space>

            <QaTable
              style={{ marginTop: 16 }}
              rowKey="external_id"
              loading={itemsLoading}
              dataSource={items}
              pagination={PAGE}
              columns={[
                {
                  title: t('禅道编号'),
                  dataIndex: 'external_id',
                  width: 110,
                  render: (value: string) => `#${value}`,
                },
                {
                  title: t('用例'),
                  dataIndex: 'case_name',
                  render: (value: string | null, row) =>
                    row.case_id ? (
                      <Link to={`/cases/${row.case_id}`}>{value || row.case_id}</Link>
                    ) : (
                      <Typography.Text type="secondary">
                        {t('用例已不存在')}
                      </Typography.Text>
                    ),
                },
                {
                  title: t('功能'),
                  dataIndex: 'feature_name',
                  width: 220,
                  render: (value: string | null, row) =>
                    row.feature_id ? (
                      <Link to={`/features/${row.feature_id}`}>
                        {value || row.feature_id}
                      </Link>
                    ) : (
                      '-'
                    ),
                },
                {
                  title: t('AI 状态'),
                  dataIndex: 'ai_processed',
                  width: 110,
                  render: (value: boolean) =>
                    value ? (
                      <Tag color="success">{t('已加工')}</Tag>
                    ) : (
                      <Tag>{t('待加工')}</Tag>
                    ),
                },
              ]}
            />
          </>
        )}
      </Drawer>
    </PageContainer>
  );
}