import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Breadcrumb, Button, Form, Input, Modal, Popconfirm, Select, Space, Switch, Tag, Typography } from 'antd';
import { ProCard, ProDescriptions } from '@ant-design/pro-components';
import { LinkOutlined, PlusOutlined, RobotOutlined } from '@ant-design/icons';
import { createCase, deleteCase, getCases, updateCase, type CaseInput } from '../api/cases';
import { getFeature, getFeatures } from '../api/features';
import ModelConfigNotice from '../components/ModelConfigNotice';
import { apiError } from '../api/client';
import { featurePath } from '../lib/featureTree';
import { PAGE, byNumber, byRank, byText } from '../lib/table';
import type { FeatureStage, Priority, TestCase } from '../api/types';
import QaTable from '../components/QaTable';
import YamlEditor from '../components/YamlEditor';
import { t } from '../i18n';

const DEFAULT_YAML = `cases:
  - name: 示例用例
    steps:
      - ai: 打开首页
      - aiAssert: 页面正常加载
`;

const priorityOptions = (['P0', 'P1', 'P2', 'P3'] as Priority[]).map((p) => ({ value: p, label: p }));

interface CaseFormValues {
  name: string;
  yaml_content: string;
  description?: string;
  priority?: Priority | null;
  defect_ids?: string;
  stage_override?: FeatureStage | null;
}

export default function FeatureDetail() {
  const { fid = '' } = useParams();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [caseRuntime, setCaseRuntime] = useState<string | undefined>();
  const [form] = Form.useForm<CaseFormValues>();

  const { data: feature } = useQuery({ queryKey: ['feature', fid], queryFn: () => getFeature(fid) });
  const { data: cases = [], isLoading, refetch, isFetching } = useQuery({ queryKey: ['cases', fid], queryFn: () => getCases(fid) });
  const { data: projectFeatures = [] } = useQuery({
    queryKey: ['features', feature?.project_id, 'all'],
    queryFn: () => getFeatures(feature!.project_id),
    enabled: Boolean(feature?.project_id),
  });
  const path = feature ? featurePath(projectFeatures, feature.id) : [];
  const childFeatures = feature
    ? projectFeatures.filter((item) => item.parent_id === feature.id)
    : [];

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['cases', fid] });
  const visibleCases = useMemo(
    () => (caseRuntime ? cases.filter((item) => item.runtime === caseRuntime) : cases),
    [cases, caseRuntime],
  );

  const saveMutation = useMutation({
    mutationFn: (v: CaseFormValues) =>
      createCase(fid, {
        ...v,
        defect_ids: v.defect_ids?.trim() || null,
      } as Required<Pick<CaseInput, 'name' | 'yaml_content'>> & CaseInput),
    onSuccess: () => {
      message.success(t('用例已创建'));
      setOpen(false);
      invalidate();
    },
    onError: (e) => message.error(apiError(e)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteCase(id),
    onSuccess: () => {
      message.success(t('用例已删除'));
      invalidate();
    },
    onError: (e) => message.error(apiError(e)),
  });

  // 停用的用例不参与新的执行（任务/批次收集用例时按 is_active 过滤），已跑过的记录不变
  const toggleMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      updateCase(id, { is_active: active }),
    onSuccess: invalidate,
    onError: (e) => message.error(apiError(e)),
  });

  return (
    <div style={{ padding: 24 }}>
      <ModelConfigNotice projectId={feature?.project_id} action={t('执行该功能下的用例')} />
      {feature && path.length > 1 && (
        <Breadcrumb
          style={{ marginBottom: 12 }}
          items={[
            { title: <Link to={`/projects/${feature.project_id}`}>{t('系统')}</Link> },
            ...path.slice(0, -1).map((node) => ({
              title: <Link to={`/features/${node.id}`}>{node.name}</Link>,
            })),
            { title: path[path.length - 1].name },
          ]}
        />
      )}
      <ProCard
        title={feature ? feature.name : t('功能')}
        extra={<Link to={`/projects/${feature?.project_id ?? ''}`}>{t('返回系统')}</Link>}
      >
        {feature && (
          <ProDescriptions column={2} size="small">
            <ProDescriptions.Item label={t('分期')}>
              {feature.stage === 'released' ? <Tag color="success">{t('正式')}</Tag> : <Tag color="processing">{t('当前迭代')}</Tag>}
            </ProDescriptions.Item>
            <ProDescriptions.Item label={t('描述')}>{feature.description || '-'}</ProDescriptions.Item>
          </ProDescriptions>
        )}
      </ProCard>

      {childFeatures.length > 0 && (
        <ProCard style={{ marginTop: 16 }} title={t('子功能')}>
          <Space wrap size={[8, 8]}>
            {childFeatures.map((child) => (
              <Space key={child.id} size={4}>
                <Link to={`/features/${child.id}`}>{child.name}</Link>
                {child.stage === 'released' ? (
                  <Tag color="success">{t('正式')}</Tag>
                ) : (
                  <Tag color="processing">{t('当前迭代')}</Tag>
                )}
              </Space>
            ))}
          </Space>
        </ProCard>
      )}

      <ProCard
        style={{ marginTop: 16 }}
        title={t('测试用例')}
        extra={
          <Space>
            <Select
              allowClear
              size="small"
              placeholder={t('全部类型')}
              style={{ width: 120 }}
              value={caseRuntime}
              onChange={setCaseRuntime}
              options={[
                { value: 'web', label: 'Web' },
                { value: 'api', label: 'API' },
                { value: 'mixed', label: t('混合') },
              ]}
            />
            {/* 主入口走对话生成 —— 不用懂 YAML 也能建用例 */}
            <Button
              type="primary"
              icon={<RobotOutlined />}
              onClick={() => navigate(`/cases/new/${fid}`)}
            >
              {t('用 AI 新建用例')}
            </Button>
            <Button
              type="text"
              icon={<PlusOutlined />}
              onClick={() => {
                form.resetFields();
                form.setFieldsValue({ yaml_content: DEFAULT_YAML });
                setOpen(true);
              }}
            >
              {t('手动写 YAML')}
            </Button>
          </Space>
        }
      >
        <QaTable<TestCase>
          onRefresh={refetch}
          refreshing={isFetching}
          rowKey="id"
          loading={isLoading}
          dataSource={visibleCases}
          pagination={PAGE}
          columns={[
            {
              title: t('名称'),
              dataIndex: 'name',
              sorter: byText<TestCase>((r) => r.name),
              // 点名字进 AI 页 —— 改用例的主路径是对话，不是手写 YAML
              render: (name: string, r) => (
                <Space size={4}>
                  <Link to={`/cases/${r.id}/ai`}>{name}</Link>
                  {r.runtime === 'api' && <Tag color="blue">API</Tag>}
                  {r.runtime === 'mixed' && <Tag color="purple">{t('混合')}</Tag>}
                  {r.zentao_case_id &&
                    (() => {
                      const tag = (
                        <Tag
                          color="geekblue"
                          icon={<LinkOutlined />}
                          title={t('来自禅道用例 #{id}；步骤由 AI 加工，执行前请调试确认', {
                            id: r.zentao_case_id,
                          })}
                        >
                          {t('禅道')}
                        </Tag>
                      );
                      return r.zentao_base_url ? (
                        <a
                          href={`${r.zentao_base_url}/testcase-view-${r.zentao_case_id}.html`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {tag}
                        </a>
                      ) : (
                        tag
                      );
                    })()}
                </Space>
              ),
            },
            {
              title: t('优先级'),
              dataIndex: 'priority',
              width: 100,
              sorter: byRank<TestCase>((r) => r.priority ?? '', ['P0', 'P1', 'P2', 'P3']),
              render: (v: Priority | null) => v ?? '-',
            },
            {
              title: t('缺陷编号'),
              dataIndex: 'defect_ids',
              width: 150,
              sorter: byText<TestCase>((r) => r.defect_ids || r.zentao_case_id),
              render: (v: string | null, r) => {
                // 禅道导入的用例把来源编号放在这一列，不再额外加「禅道编号」列
                const value = v || r.zentao_case_id;
                return value ? (
                  <Space size={4} wrap>
                    {value.split(/[,，;；\s]+/).filter(Boolean).map((id) => (
                      <Tag key={id} color="warning">
                        {id}
                      </Tag>
                    ))}
                  </Space>
                ) : (
                  <Typography.Text type="secondary">-</Typography.Text>
                );
              },
            },
            {
              title: t('分期'),
              width: 110,
              sorter: byRank<TestCase>((r) => r.effective_stage, ['in_iteration', 'released']),
              render: (_, r) =>
                r.effective_stage === 'released' ? (
                  <Tag color="success">{t('正式')}</Tag>
                ) : (
                  <Tag color="processing">{t('当前迭代')}</Tag>
                ),
            },
            {
              title: t('描述'),
              dataIndex: 'description',
              sorter: byText<TestCase>((r) => r.description),
              render: (v: string | null) => v || '-',
            },
            {
              title: t('创建人'),
              dataIndex: 'created_by_name',
              width: 110,
              sorter: byText<TestCase>((r) => r.created_by_name),
              render: (v: string | null) => v || '-',
            },
            {
              title: t('修改人'),
              dataIndex: 'updated_by_name',
              width: 110,
              sorter: byText<TestCase>((r) => r.updated_by_name),
              render: (v: string | null) => v || '-',
            },
            {
              title: t('启用状态'),
              dataIndex: 'is_active',
              width: 100,
              sorter: byNumber<TestCase>((r) => (r.is_active ? 1 : 0)),
              render: (v: boolean, r) => (
                <Switch
                  size="small"
                  checked={v}
                  checkedChildren={t('启用')}
                  unCheckedChildren={t('停用')}
                  loading={toggleMutation.isPending && toggleMutation.variables?.id === r.id}
                  onChange={(active) => toggleMutation.mutate({ id: r.id, active })}
                />
              ),
            },
            {
              title: t('操作'),
              width: 250,
              render: (_, r) => (
                <Space>
                  <Button
                    size="small"
                    type="primary"
                    icon={<RobotOutlined />}
                    onClick={() => navigate(`/cases/${r.id}/ai`)}
                  >
                    {t('AI 改')}
                  </Button>
                  <Link to={`/cases/${r.id}`}>
                    <Button size="small" type="text">
                      {t('详情')}
                    </Button>
                  </Link>
                  <Popconfirm title={t('确定删除该用例？')} onConfirm={() => deleteMutation.mutate(r.id)}>
                    <Button size="small" type="text" danger>
                      {t('删除')}
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
        <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
          {t('用例内容为自然语言 YAML。建用例和改用例都走 AI 对话；手写 YAML 只在 AI 改不动时用（在「详情」里）。')}
        </Typography.Paragraph>
      </ProCard>

      <Modal
        title={t('新建用例')}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={saveMutation.isPending}
        width={720}
        forceRender
      >
        <Form form={form} layout="vertical" onFinish={(v) => saveMutation.mutate(v)} preserve={false}>
          <Form.Item name="name" label={t('名称')} rules={[{ required: true, message: t('请输入用例名称') }]}>
            <Input />
          </Form.Item>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="priority" label={t('优先级')} style={{ width: 160 }}>
              <Select allowClear options={priorityOptions} placeholder={t('可不选')} />
            </Form.Item>
            <Form.Item
              name="defect_ids"
              label={t('缺陷编号')}
              style={{ width: 280 }}
              tooltip={t('这条用例是为哪个缺陷补的（禅道/Jira 的 bug 单号）。多个用逗号分隔')}
            >
              <Input placeholder={t('可留空；多个用逗号分隔')} allowClear />
            </Form.Item>
            <Form.Item name="stage_override" label={t('分期覆盖')} style={{ width: 200 }}>
              <Select
                allowClear
                placeholder={t('跟随功能')}
                options={[
                  { value: 'in_iteration', label: t('当前迭代') },
                  { value: 'released', label: t('正式') },
                ]}
              />
            </Form.Item>
          </Space>
          <Form.Item name="description" label={t('描述')}>
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="yaml_content" label={t('YAML 内容')} rules={[{ required: true, message: t('请输入 YAML 内容') }]}>
            <YamlEditor rows={12} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
