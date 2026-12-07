import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Alert, Col, Progress, Row, Space, Tag, Typography, theme } from 'antd';
import { ProCard } from '@ant-design/pro-components';
import {
  BarChartOutlined,
  ExperimentOutlined,
  PlayCircleOutlined,
  RobotOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { Prompts, Welcome } from '@ant-design/x';
import { Link, useNavigate } from 'react-router-dom';
import { getBatches } from '../api/batches';
import { getStatsOverview } from '../api/stats';
import { getAllTasks } from '../api/tasks';
import { getTeams } from '../api/teams';
import { useAuth } from '../auth/AuthContext';
import AgentPresence from '../components/AgentPresence';
import SplineMascot from '../components/SplineMascot';
import { t } from '../i18n';
import { BATCH_STATUS_COLORS, batchStatusLabel, fmtDateTime, fmtPercent } from '../lib/format';
import { useActiveTeam } from '../team/TeamContext';

/**
 * 指标卡：shadcn Card 的排法 —— 灰字小标题在上，大号数字在中，说明在下。
 * antd 的 Statistic 自带 24px 数字和右对齐的 prefix 图标，这里换成左对齐的统一版式。
 */
function StatCard({
  label,
  value,
  hint,
  icon,
  valueColor,
  children,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  valueColor?: string;
  children?: ReactNode;
}) {
  return (
    <ProCard className="qa-stat-card">
      <div className="qa-stat-label">
        {icon}
        {label}
      </div>
      <div className="qa-stat-value" style={{ color: valueColor }}>
        {value}
      </div>
      {hint && <div className="qa-stat-hint">{hint}</div>}
      {children}
    </ProCard>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const { teamId } = useActiveTeam();
  const navigate = useNavigate();
  const { token } = theme.useToken();

  const { data: teams = [] } = useQuery({ queryKey: ['teams'], queryFn: getTeams });
  const { data: tasks = [] } = useQuery({ queryKey: ['tasks-all'], queryFn: getAllTasks });
  const { data: overview } = useQuery({
    queryKey: ['stats-overview', teamId],
    queryFn: () => getStatsOverview({ team_id: teamId ?? undefined }),
  });
  const { data: recent } = useQuery({
    queryKey: ['batches', { team_id: teamId, limit: 5 }],
    queryFn: () => getBatches({ team_id: teamId ?? undefined, limit: 5 }),
    enabled: Boolean(teamId),
  });

  const teamName = teams.find((team) => team.id === teamId)?.name ?? t('未选择测试团队');
  const running = tasks.filter((task) => task.status === 'queued' || task.status === 'running').length;
  const insufficient = overview ? !overview.sample_sufficient : false;
  const passRate = overview?.final_pass_rate ?? null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, padding: 24, maxWidth: 1440, margin: '0 auto', width: '100%' }}>
      {/* 欢迎区：AI 形象 + 快捷入口 —— Ant Design X 的 Welcome/Prompts
          不再用渐变 + 流光描边（那是上个版本的设计），改成普通卡片，和下面几张一致 */}
      <ProCard bodyStyle={{ padding: 0 }} className="qa-hero-card">
        {/* 形象铺满整张卡片；问候语浮在左上角，快捷键竖排 */}
        <div className="qa-hero">
          <AgentPresence
            avatar={(state) => (
              <SplineMascot state={state} style={{ display: 'block', width: '100%', height: '100%' }} />
            )}
          />
        </div>
        <div className="qa-hero-greet">
          <Welcome
              variant="borderless"
              title={
                <span style={{ fontSize: 28, fontWeight: 600 }}>
                  {t('欢迎回来，{name} 👋', { name: user?.display_name || user?.username || '' })}
                </span>
              }
              description={
                <Space size={8} wrap>
                  <Typography.Text type="secondary">
                    {t('Aster QA · 当前测试团队「{team}」', { team: teamName })}
                  </Typography.Text>
                  {running > 0 && (
                    <Tag color="processing">{t('{n} 个任务正在跑', { n: running })}</Tag>
                  )}
                  {insufficient && <Tag color="warning">{t('统计数据样本不足')}</Tag>}
                </Space>
              }
            />
        </div>
        <div className="qa-hero-actions">
              <Prompts
                vertical
                items={[
                  {
                    key: 'case',
                    icon: <RobotOutlined style={{ color: token.colorPrimary }} />,
                    label: t('用 AI 写一条用例'),
                    description: t('描述要测什么，AI 生成 YAML'),
                  },
                  {
                    key: 'task',
                    icon: <ThunderboltOutlined style={{ color: '#7C5CFF' }} />,
                    label: t('发起一次回归'),
                    description: t('多选功能，勾选任务批量执行'),
                  },
                  {
                    key: 'stats',
                    icon: <BarChartOutlined style={{ color: '#22B07D' }} />,
                    label: t('看测试统计'),
                    description: t('通过率趋势、Flaky 榜单'),
                  },
                ]}
                onItemClick={({ data }) => {
                  if (data.key === 'stats') navigate('/stats');
                  else if (data.key === 'task') navigate('/tasks');
                  else navigate('/teams');
                }}
              />
        </div>
      </ProCard>

      {/* 指标卡片 */}
      <Row gutter={[20, 20]}>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            label={t('用例通过率')}
            icon={<ExperimentOutlined />}
            value={fmtPercent(passRate)}
            valueColor={
              insufficient ? token.colorTextTertiary : passRate && passRate > 0.9 ? '#22B07D' : undefined
            }
            hint={
              <>
                {t('置信下界')} {fmtPercent(overview?.pass_rate_lower_bound ?? null)} · {t('样本')}{' '}
                {overview?.sample_size ?? 0}
              </>
            }
          />
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            label={t('执行次数')}
            icon={<PlayCircleOutlined />}
            value={overview?.runs ?? 0}
            hint={t('覆盖 {n} 个用例', { n: overview?.sample_size ?? 0 })}
          />
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            label={t('进行中的任务')}
            icon={<ThunderboltOutlined />}
            value={running}
            hint={t('共 {n} 个任务', { n: tasks.length })}
          />
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            label={t('最近 5 次执行通过率')}
            icon={<BarChartOutlined />}
            value={
              recent?.items.length
                ? fmtPercent(
                    recent.items.reduce((sum, b) => sum + b.passed, 0) /
                      Math.max(1, recent.items.reduce((sum, b) => sum + b.total, 0)),
                  )
                : '-'
            }
          >
            <Progress
              percent={
                recent?.items.length
                  ? Math.round(
                      (recent.items.reduce((sum, b) => sum + b.passed, 0) /
                        Math.max(1, recent.items.reduce((sum, b) => sum + b.total, 0))) *
                        100,
                    )
                  : 0
              }
              size="small"
              showInfo={false}
              style={{ marginTop: 10, marginBottom: 0 }}
            />
          </StatCard>
        </Col>
      </Row>

      {(overview?.excluded_infra_runs ?? 0) > 0 && (
        <Alert
          type="warning"
          showIcon
          message={t('有 {n} 次执行因模型额度/服务/网络问题被排除在通过率之外', {
            n: overview?.excluded_infra_runs ?? 0,
          })}
          description={t('这些执行里的用例失败不代表缺陷，不计入上面的通过率。')}
        />
      )}

      <Row gutter={[20, 20]}>
        <Col xs={24} lg={14}>
          <ProCard
            title={t('最近执行')}
            extra={<Link to="/executions">{t('全部')}</Link>}
            bodyStyle={{ paddingTop: 4, paddingBottom: 4 }}
          >
            {(recent?.items ?? []).length === 0 ? (
              <div className="qa-empty-hint">{t('这个测试团队还没有执行记录。')}</div>
            ) : (
              <div className="qa-dash-list">
                {(recent?.items ?? []).map((batch) => (
                  <Link
                    key={batch.id}
                    className="qa-dash-row"
                    to={`/executions/${batch.id}`}
                  >
                    <Space>
                      <Tag color={BATCH_STATUS_COLORS[batch.status] ?? 'default'}>
                        {batchStatusLabel(batch.status)}
                      </Tag>
                      <span>{batch.name}</span>
                    </Space>
                    <Space size={12}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {batch.passed}/{batch.total}
                      </Typography.Text>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {fmtDateTime(batch.created_at)}
                      </Typography.Text>
                    </Space>
                  </Link>
                ))}
              </div>
            )}
          </ProCard>
        </Col>
        <Col xs={24} lg={10}>
          <ProCard title={t('读数的正确姿势')}>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
              {t('用例由 AI 驱动执行，')}
              <strong>{t('同一个用例时过时不过属于常态，单次失败不等价于缺陷')}</strong>
              {t('。')}
            </Typography.Paragraph>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
              {t('通过率要同时看首轮通过率与 Wilson 置信下界，并关注统计页的 Flaky 榜单。')}
            </Typography.Paragraph>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              {t('想看明细去 ')}
              <Link to="/stats">{t('统计')}</Link>
              {t('，或 ')}
              <Link to="/executions">{t('执行记录')}</Link>
              {t(' 看每一份报告。')}
            </Typography.Paragraph>
          </ProCard>
        </Col>
      </Row>
    </div>
  );
}