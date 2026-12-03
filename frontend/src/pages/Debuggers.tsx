import {
  Alert,
  Button,
  Card,
  Col,
  Popconfirm,
  Row,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import { PageContainer } from '@ant-design/pro-components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import TableRefreshButton from '../components/TableRefreshButton';
import {
  getPlaygroundPool,
  releasePlaygroundSlot,
  type PlaygroundDebugger,
} from '../api/playground';
import { fmtDateTime, fmtDuration } from '../lib/format';
import { t } from '../i18n';

const STATUS: Record<
  PlaygroundDebugger['status'],
  { color: string; label: string }
> = {
  busy: { color: 'processing', label: '使用中' },
  idle: { color: 'success', label: '空闲' },
  failed: { color: 'error', label: '失败' },
  offline: { color: 'default', label: '离线' },
};

const END_REASONS: Record<string, string> = {
  closed: '手动关闭',
  'idle-timeout': '空闲超时',
  'completed-timeout': '跑完后超时回收',
  'max-duration': '超时释放',
  exited: '进程退出',
  shutdown: '服务停止',
};

/** 调试器容器池的槽位状态，每 5 秒刷新。 */
export default function Debuggers() {
  const queryClient = useQueryClient();
  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['playground-pool'],
    queryFn: getPlaygroundPool,
    refetchInterval: 5000,
  });
  const release = useMutation({
    mutationFn: ({ container, slot }: { container: number; slot: number }) =>
      releasePlaygroundSlot(container, slot),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['playground-pool'] }),
  });

  return (
    <PageContainer
      ghost
      header={{
        title: t('调试器'),
        subTitle: t('调试容器池的槽位状态，每 5 秒刷新'),
      }}
    >
      {isError && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={t('没有权限或服务不可用')}
          description={String(error)}
        />
      )}
      <Row gutter={16}>
        <Col span={6}>
          <Card>
            <Statistic
              title={t('总槽位')}
              value={data?.total ?? 0}
              suffix={t('个')}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic title={t('使用中')} value={data?.busy ?? 0} />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic title={t('空闲')} value={data?.idle ?? 0} />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic title={t('离线')} value={data?.offline ?? 0} />
          </Card>
        </Col>
      </Row>

      <Card
        style={{ marginTop: 16 }}
        loading={isLoading}
        title={t('槽位列表')}
        extra={<TableRefreshButton onClick={refetch} loading={isFetching} />}
      >
        <Table
          size="small"
          rowKey={(row) => `${row.container}-${row.slot}`}
          pagination={false}
          dataSource={data?.debuggers ?? []}
          locale={{ emptyText: t('没有调试器') }}
          columns={[
            {
              title: t('容器'),
              dataIndex: 'container',
              render: (value: number) => (
                <Typography.Text code>#{value + 1}</Typography.Text>
              ),
            },
            {
              title: t('槽位'),
              dataIndex: 'slot',
              render: (value: number) => `#${value + 1}`,
            },
            {
              title: t('UI 端口'),
              dataIndex: 'ui_port',
              render: (value: number | null | undefined) => value ?? '-',
            },
            {
              title: t('控制端口'),
              dataIndex: 'control_port',
              render: (value: number) => <Typography.Text code>{value}</Typography.Text>,
            },
            {
              title: t('状态'),
              dataIndex: 'status',
              render: (value: PlaygroundDebugger['status']) => {
                const meta = STATUS[value] ?? STATUS.offline;
                return <Tag color={meta.color}>{t(meta.label)}</Tag>;
              },
            },
            {
              title: t('使用中（项目 / 用户）'),
              dataIndex: 'label',
              render: (value: string | null | undefined) => value || '-',
            },
            {
              title: t('开始时间'),
              dataIndex: 'started_at',
              render: (value: string | null | undefined) =>
                value ? fmtDateTime(value) : '-',
            },
            {
              title: t('已用时长'),
              dataIndex: 'duration_ms',
              render: (value: number | null | undefined) =>
                value ? fmtDuration(value) : '-',
            },
            {
              title: t('错误'),
              dataIndex: 'error',
              render: (value: string | null | undefined) =>
                value ? (
                  <Typography.Text type="danger" style={{ fontSize: 12 }}>
                    {value}
                  </Typography.Text>
                ) : (
                  '-'
                ),
            },
            {
              title: t('操作'),
              render: (_: unknown, row: PlaygroundDebugger) =>
                row.can_release &&
                (row.status === 'busy' || row.status === 'failed') ? (
                  <Popconfirm
                    title={t('释放这个调试槽位？')}
                    description={t('当前调试会话会被立即关闭。')}
                    onConfirm={() =>
                      release.mutate({
                        container: row.container,
                        slot: row.slot,
                      })
                    }
                  >
                    <Button size="small" danger loading={release.isPending}>
                      {t('释放')}
                    </Button>
                  </Popconfirm>
                ) : (
                  '-'
                ),
            },
          ]}
        />
      </Card>

      <Card
        style={{ marginTop: 16 }}
        title={t('最近会话')}
        extra={<TableRefreshButton onClick={refetch} loading={isFetching} />}
      >
        <Table
          size="small"
          rowKey="id"
          pagination={false}
          dataSource={data?.recent ?? []}
          locale={{ emptyText: t('还没有调试会话') }}
          columns={[
            {
              title: t('容器'),
              dataIndex: 'container',
              render: (value: number) => `#${value + 1}`,
            },
            {
              title: t('槽位'),
              dataIndex: 'slot',
              render: (value: number) => `#${value + 1}`,
            },
            {
              title: t('使用中（项目 / 用户）'),
              dataIndex: 'label',
              render: (value: string | null | undefined) => value || '-',
            },
            {
              title: t('开始时间'),
              dataIndex: 'startedAt',
              render: (value: string | null | undefined) =>
                value ? fmtDateTime(value) : '-',
            },
            {
              title: t('结束时间'),
              dataIndex: 'endedAt',
              render: (value: string | null | undefined) =>
                value ? fmtDateTime(value) : '-',
            },
            {
              title: t('结束原因'),
              dataIndex: 'reason',
              render: (value: string | null | undefined) =>
                value ? (END_REASONS[value] ?? value) : '-',
            },
          ]}
        />
      </Card>
    </PageContainer>
  );
}