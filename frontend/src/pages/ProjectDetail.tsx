import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, AutoComplete, Button, Form, Input, InputNumber, Modal, Popconfirm, Segmented, Select, Space, Switch, Table, Tag, Tooltip, TreeSelect, Typography } from 'antd';
import { PageContainer, ProCard, ProDescriptions } from '@ant-design/pro-components';
import { CaretRightOutlined, PlusOutlined } from '@ant-design/icons';
import {
  bulkReleaseFeatures,
  createFeature,
  deleteFeature,
  getCaseCounts,
  getFeatures,
  releaseFeature,
  reopenFeature,
  updateFeature,
  type FeatureInput,
} from '../api/features';
import { clearModelConfig, getModelConfig, getProject, setModelConfig, testModelConfig } from '../api/projects';
import { getIterationsByTeam } from '../api/iterations';
import { getMembers } from '../api/teams';
import { apiError } from '../api/client';
import { t } from '../i18n';
import {
  buildFeatureTree,
  descendantIds,
  filterFeatureTree,
  type FeatureNode,
} from '../lib/featureTree';
import { fmtTokens } from '../lib/format';
import type { BulkReleaseResult, Feature, FeatureStage } from '../api/types';
import QaTable from '../components/QaTable';
import ListToolbar from '../components/ListToolbar';
import EnvironmentsCard from '../components/EnvironmentsCard';
import CaseFlowsCard from '../components/CaseFlowsCard';
import ZentaoImportCard from '../components/ZentaoImportCard';
import OpenApiImportCard from '../components/OpenApiImportCard';

type StageFilter = 'all' | FeatureStage;

interface FeatureFormValues {
  name: string;
  description?: string;
  requirement_ids?: string;
  iteration_id?: string | null;
  parent_id?: string | null;
}

/** 展开后的扁平行：分页要按实际显示的行切，而不是按顶层功能切。 */
interface FlatFeatureNode extends Omit<FeatureNode, 'children'> {
  depth: number;
  hasChildren: boolean;
}

interface FeatureSelectNode {
  value: string;
  title: string;
  children?: FeatureSelectNode[];
}

/** 上级功能选择器：编辑时把自身及整棵子树从候选里去掉。 */
function featureTreeOptions(
  nodes: FeatureNode[],
  blocked: Set<string>,
): FeatureSelectNode[] {
  return nodes
    .filter((node) => !blocked.has(node.id))
    .map((node) => ({
      value: node.id,
      title: node.name,
      children: node.children
        ? featureTreeOptions(node.children, blocked)
        : undefined,
    }));
}

/**
 * 系统级模型配置。
 *
 * 语义是「逐字段覆盖全局」：留空的项继续用 runner/.env 里的值。
 * 后端不返回密钥本身，所以密钥框永远是空的 —— 留空表示不改动，要清空得按「清除密钥」。
 */
/**
 * 执行器 1.18 实际接受的模型族。这份列表取自 @midscene/core 的
 * ai-model/models/registry.mjs 里 MODEL_ADAPTER_CONFIGS 的键，**不是**从报错信息里抄的 ——
 * 报错信息给的集合和真实可用的并不一致（照它填 openai 会直接失败）。
 */
const MODEL_FAMILY_SUGGESTIONS = [
  { value: 'qwen4' },
  { value: 'qwen3.6' },
  { value: 'qwen3.5' },
  { value: 'qwen3-vl' },
  { value: 'qwen3' },
  { value: 'qwen2.5-vl' },
  { value: 'deepseek' },
  { value: 'doubao-vision' },
  { value: 'doubao-seed' },
  { value: 'gemini' },
  { value: 'glm-v' },
  { value: 'gpt-5' },
  { value: 'gpt-6' },
  { value: 'kimi' },
  { value: 'kimi3' },
  { value: 'xiaomi-mimo' },
  { value: 'step' },
  { value: 'tencent-hy' },
  { value: 'ant-ling' },
  { value: 'auto-glm' },
  { value: 'auto-glm-multilingual' },
  { value: 'jev' },
  { value: 'vlm-ui-tars' },
  { value: 'vlm-ui-tars-doubao' },
  { value: 'vlm-ui-tars-doubao-1.5' },
];

function ModelConfigCard({ projectId }: { projectId: string }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm();
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  // 默认展开。ProCard 只在非受控模式下渲染折叠图标，所以折叠态交给它自己管
  // （传 defaultCollapsed 而不是 collapsed），这里留一份镜像给下面的回填 effect 用。
  const [collapsed, setCollapsed] = useState(false);

  const reasoningOptions = [
    { value: 'inherit', label: t('跟随全局') },
    { value: 'off', label: t('关闭思考') },
    { value: 'on', label: t('开启思考') },
  ];

  const { data: config, isLoading } = useQuery({
    queryKey: ['model-config', projectId],
    queryFn: () => getModelConfig(projectId),
  });

  // 表单由服务端数据驱动。
  // 不能用 initialValues + key 重挂载那套：form 实例是父组件 useForm() 建的，
  // 重挂 Form 元素不会清空它的 store，而 resetFields() 又会重置回「首次挂载时捕获的」
  // 旧 initialValues —— 实测表现就是「恢复全局」之后输入框里还留着旧模型名。
  useEffect(() => {
    // Card 的 loading 态或折叠态会让 Form 根本没挂载，这时候 setFieldsValue 会报
    // "useForm is not connected to any Form element"
    if (isLoading || collapsed) return;
    form.setFieldsValue({
      model_name: config?.model_name ?? undefined,
      model_family: config?.model_family ?? undefined,
      base_url: config?.base_url ?? undefined,
      init_config_json: config?.init_config_json ?? undefined,
      api_key: undefined, // 密钥永远不回显
      token_quota: config?.token_quota ?? undefined,
      reasoning:
        config?.reasoning_enabled === true
          ? 'on'
          : config?.reasoning_enabled === false
            ? 'off'
            : 'inherit',
    });
  }, [config, isLoading, form, collapsed]);

  const save = useMutation({
    mutationFn: (v: Record<string, unknown>) => {
      const payload: Parameters<typeof setModelConfig>[1] = {};
      for (const k of ['model_name', 'model_family', 'base_url', 'init_config_json'] as const) {
        if (v[k] !== undefined) payload[k] = String(v[k]);
      }
      if (v.api_key) payload.api_key = String(v.api_key);
      // 三态：inherit 要显式告诉后端「恢复跟随全局」，不能靠不传
      if (v.reasoning === 'on') payload.reasoning_enabled = true;
      else if (v.reasoning === 'off') payload.reasoning_enabled = false;
      else payload.clear_reasoning = true;
      // 限额：清空输入框 = 取消限额
      if (v.token_quota === undefined || v.token_quota === null || v.token_quota === '') {
        payload.clear_token_quota = true;
      } else {
        payload.token_quota = Number(v.token_quota);
      }
      return setModelConfig(projectId, payload);
    },
    onSuccess: () => {
      setTestResult(null);
      message.success(t('已保存，该系统下次执行起生效'));
      queryClient.invalidateQueries({ queryKey: ['model-config', projectId] });
      // 系统列表上的「已配置/未配置」标记、以及各处提示都依赖它，一并刷新
      queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (e) => message.error(apiError(e)),
  });

  const test = useMutation({
    mutationFn: () => {
      const v = form.getFieldsValue(['model_name', 'base_url', 'api_key']) as Record<
        string,
        string | undefined
      >;
      return testModelConfig(projectId, {
        model_name: v.model_name?.trim() || undefined,
        base_url: v.base_url?.trim() || undefined,
        api_key: v.api_key?.trim() || undefined,
      });
    },
    onSuccess: (r) => setTestResult({ ok: r.ok, message: r.message }),
    onError: (e) => setTestResult({ ok: false, message: apiError(e) }),
  });

  const clearKey = useMutation({
    mutationFn: () => setModelConfig(projectId, { clear_api_key: true }),
    onSuccess: () => {
      message.success(t('已清除该系统的 API Key'));
      queryClient.invalidateQueries({ queryKey: ['model-config', projectId] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (e) => message.error(apiError(e)),
  });

  const reset = useMutation({
    mutationFn: () => clearModelConfig(projectId),
    onSuccess: () => {
      message.success(t('已清空模型配置，该系统下用例将无法执行'));
      // 不用 resetFields()：那会重置回陈旧值，交给上面那个 useEffect 从新数据驱动
      queryClient.invalidateQueries({ queryKey: ['model-config', projectId] });
      queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (e) => message.error(apiError(e)),
  });

  return (
    <ProCard
      style={{ marginTop: 16 }}
      loading={isLoading}
      collapsible
      defaultCollapsed={false}
      onCollapse={setCollapsed}
      title={
        <Space>
          <span>{t('大模型配置')}</span>
          {config?.configured ? (
            <Tag color="success">{t('已配置')}</Tag>
          ) : (
            <Tag color="warning">{t('未配置 · 该系统无法执行')}</Tag>
          )}
          {config?.model_health && (
            <Tag
              color={
                config.model_health.status === 'healthy'
                  ? 'green'
                  : config.model_health.status === 'unhealthy'
                    ? 'red'
                    : 'default'
              }
            >
              {t(
                config.model_health.status === 'healthy'
                  ? '模型正常'
                  : config.model_health.status === 'unhealthy'
                    ? '模型异常'
                    : '未检测',
              )}
            </Tag>
          )}
        </Space>
      }
      extra={
        config?.configured ? (
          <Popconfirm
            title={t('清空该系统的模型配置？')}
            description={t('清空后该系统下所有用例都无法执行，直到重新配置。')}
            onConfirm={() => reset.mutate()}
          >
            <Button size="small" danger loading={reset.isPending}>
              {t('清空配置')}
            </Button>
          </Popconfirm>
        ) : null
      }
    >
      {config?.configured ? (
        <Alert
          type="success"
          showIcon
          style={{ marginBottom: 16 }}
          message={t('配置完整，该系统下的用例可以执行')}
          description={t('模型族、额外请求配置、思考模式可以留空；模型名为 {model}。', {
            model: config.model_name ?? '-',
          })}
        />
      ) : (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message={t('还差：{items}', {
            items: (config?.missing ?? []).join('、') || t('配置'),
          })}
          description={t('平台不提供全局大模型，每个系统必须自己指定。三项补齐后该系统下的用例才能执行。')}
        />
      )}
      <Form
        form={form}
        layout="vertical"
        onFinish={(v) => save.mutate(v)}
      >
        <Space style={{ display: 'flex' }} align="start" wrap>
          <Form.Item
            name="model_name"
            label={t('模型名')}
            style={{ width: 260 }}
            rules={[{ required: true, message: t('必填') }]}
            tooltip={t('执行该系统的用例时用这个模型名')}
          >
            <Input placeholder={t('如 qwen-vl-max')} allowClear />
          </Form.Item>
          <Form.Item
            name="model_family"
            label={t('模型族')}
            style={{ width: 260 }}
            tooltip={t('执行器会校验这个取值，填错会直接执行失败。')}
          >
            <AutoComplete
              options={MODEL_FAMILY_SUGGESTIONS}
              placeholder={t('如 qwen2.5-vl')}
              allowClear
              filterOption={(input, option) =>
                String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())
              }
            />
          </Form.Item>
          <Form.Item
            name="base_url"
            label={t('接入地址')}
            style={{ width: 340 }}
            rules={[{ required: true, message: t('必填') }]}
            tooltip={t('兼容 OpenAI 协议的服务地址（一般形如 …/v1）')}
          >
            <Input placeholder={t('如 https://api.example.com/v1')} allowClear />
          </Form.Item>
          <Form.Item
            name="api_key"
            label="API Key"
            style={{ width: 300 }}
            tooltip={t('存进数据库。接口不会回显密钥，只告诉你配没配。')}
            rules={[
              {
                // 已经存过密钥时输入框是空的（不回显），这时候不算缺失
                validator: (_, v) =>
                  config?.api_key_set || (typeof v === 'string' && v.trim())
                    ? Promise.resolve()
                    : Promise.reject(new Error(t('必填'))),
              },
            ]}
          >
            <Input.Password
              autoComplete="new-password"
              placeholder={
                config?.api_key_set ? t('已配置（留空则不修改）') : t('必填')
              }
            />
          </Form.Item>
          <Form.Item
            name="reasoning"
            label={t('模型思考模式')}
            style={{ width: 180 }}
            tooltip={t('推理模型（Qwen3.x 这类）默认会把 token 大量花在思考上，一次小请求就可能烧光 max_tokens 并返回空内容，执行器直接解析不到结果。跑不通时先关掉它。')}
          >
            <Select options={reasoningOptions} />
          </Form.Item>
          <Form.Item
            name="token_quota"
            label={t('每月 token 限额')}
            style={{ width: 200 }}
            tooltip={t('执行器消耗 + 平台 AI 调用（生成用例/评估/复盘）合计。留空 = 不限；超出后不再发起新执行和 AI 调用。')}
          >
            <InputNumber
              min={0}
              step={100000}
              style={{ width: '100%' }}
              placeholder={t('不限')}
            />
          </Form.Item>
        </Space>

        <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
          {t('本月已用 {used} tokens', { used: fmtTokens(config?.month_tokens_used ?? 0) })}
          {config?.token_quota
            ? t('（限额 {quota}）', { quota: fmtTokens(config.token_quota) })
            : t('（未设限额）')}
          {t('，按自然月统计，下月 1 日归零。')}
        </Typography.Text>

        <Form.Item
          name="init_config_json"
          label={t('额外请求配置（JSON，可选）')}
          tooltip={t('用于自定义请求头、额外请求参数等。')}
        >
          <Input.TextArea rows={2} placeholder={t('如 {"defaultHeaders":{"x-foo":"bar"}}')} />
        </Form.Item>

        <Space>
          <Button type="primary" htmlType="submit" loading={save.isPending}>
            {t('保存')}
          </Button>
          <Button
            onClick={() => test.mutate()}
            loading={test.isPending}
            title={t('用当前表单里的值实际请求一次模型')}
          >
            {t('测试连接')}
          </Button>
          {config?.api_key_set && (
            <Popconfirm
              title={t('清除该系统的 API Key？')}
              description={t('清除后配置就不完整了，该系统下的用例将无法执行，直到重新填入。')}
              onConfirm={() => clearKey.mutate()}
            >
              <Button danger loading={clearKey.isPending}>
                {t('清除密钥')}
              </Button>
            </Popconfirm>
          )}
        </Space>

        {testResult && (
          <Alert
            style={{ marginTop: 16 }}
            type={testResult.ok ? 'success' : 'error'}
            showIcon
            closable
            onClose={() => setTestResult(null)}
            message={testResult.ok ? t('连接成功') : t('连接失败')}
            description={testResult.message}
          />
        )}
      </Form>
    </ProCard>
  );
}

export default function ProjectDetail() {
  const { pid = '' } = useParams();
  const { message } = App.useApp();
  const queryClient = useQueryClient();

  const [stage, setStage] = useState<StageFilter>('all');
  const [featureName, setFeatureName] = useState('');
  const [featureCreator, setFeatureCreator] = useState<string | undefined>();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Feature | null>(null);
  const [form] = Form.useForm<FeatureFormValues>();
  const [releaseIds, setReleaseIds] = useState<string[] | null>(null);
  const [cascade, setCascade] = useState(true);
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const didInitExpand = useRef(false);

  const { data: project } = useQuery({ queryKey: ['project', pid], queryFn: () => getProject(pid) });
  const { data: features = [], isLoading, refetch, isFetching } = useQuery({
    // 拉全量再客户端过滤：服务端按 stage 过滤会把父节点摘掉，子节点失去层级
    queryKey: ['features', pid, 'all'],
    queryFn: () => getFeatures(pid),
  });
  const { data: caseCounts = {} } = useQuery({
    queryKey: ['case-counts', pid],
    queryFn: () => getCaseCounts(pid),
  });
  const { data: iterations = [] } = useQuery({
    queryKey: ['iterations', project?.team_id ?? ''],
    queryFn: () => getIterationsByTeam(project!.team_id),
    enabled: !!project,
  });
  const { data: members = [] } = useQuery({
    queryKey: ['team-members', project?.team_id ?? ''],
    queryFn: () => getMembers(project!.team_id),
    enabled: !!project,
  });

  const tree = useMemo(
    () => buildFeatureTree(features, caseCounts),
    [features, caseCounts],
  );
  const visibleTree = useMemo(() => {
    const keyword = featureName.trim().toLowerCase();
    return filterFeatureTree(
      tree,
      (node) =>
        (stage === 'all' || node.stage === stage) &&
        (!keyword || node.name.toLowerCase().includes(keyword)) &&
        (!featureCreator || node.created_by === featureCreator),
    );
  }, [tree, stage, featureName, featureCreator]);
  // 合计按筛选后的整棵树算，和分页无关：根节点的 caseCount 已含全部后代
  const totals = useMemo(() => {
    let features = 0;
    const walk = (nodes: FeatureNode[]) => {
      for (const node of nodes) {
        features += 1;
        if (node.children) walk(node.children);
      }
    };
    walk(visibleTree);
    return {
      features,
      cases: visibleTree.reduce((sum, node) => sum + node.caseCount, 0),
    };
  }, [visibleTree]);
  // 只把展开出来的行交给表格，这样分页切的是屏幕上真实存在的行
  const flatRows = useMemo(() => {
    const rows: FlatFeatureNode[] = [];
    const walk = (nodes: FeatureNode[], depth: number) => {
      for (const node of nodes) {
        const { children, ...rest } = node;
        rows.push({ ...rest, depth, hasChildren: Boolean(children?.length) });
        if (children?.length && expandedKeys.includes(node.id)) {
          walk(children, depth + 1);
        }
      }
    };
    walk(visibleTree, 0);
    return rows;
  }, [visibleTree, expandedKeys]);
  // 分期筛选会把不匹配的子节点从 visibleTree 里摘掉，删除保护要看完整数据
  const parentIds = useMemo(
    () =>
      new Set(
        features
          .map((feature) => feature.parent_id)
          .filter((id): id is string => Boolean(id)),
      ),
    [features],
  );
  const parentOptions = useMemo(() => {
    const blocked = editing
      ? new Set([editing.id, ...descendantIds(tree, editing.id)])
      : new Set<string>();
    return featureTreeOptions(tree, blocked);
  }, [tree, editing]);

  useEffect(() => {
    if (didInitExpand.current || tree.length === 0) return;
    setExpandedKeys(
      tree.filter((node) => node.children?.length).map((node) => node.id),
    );
    didInitExpand.current = true;
  }, [tree]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['features', pid] });
    queryClient.invalidateQueries({ queryKey: ['case-counts', pid] });
  };

  const saveMutation = useMutation({
    mutationFn: (v: FeatureFormValues) => {
      // 清空输入框要存成 NULL 而不是空串，否则列表里会出现「有值但是空」的怪状态
      const payload = {
        ...v,
        requirement_ids: v.requirement_ids?.trim() || null,
        parent_id: v.parent_id ?? null,
      };
      return editing
        ? updateFeature(editing.id, payload as FeatureInput)
        : createFeature(pid, payload);
    },
    onSuccess: (_result, values) => {
      message.success(editing ? t('功能已更新') : t('功能已创建'));
      const parentId = values.parent_id;
      if (parentId) {
        setExpandedKeys((keys) =>
          keys.includes(parentId) ? keys : [...keys, parentId],
        );
      }
      setFormOpen(false);
      invalidate();
    },
    onError: (e) => message.error(apiError(e)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteFeature(id),
    onSuccess: () => {
      message.success(t('功能已删除'));
      invalidate();
    },
    onError: (e) => message.error(apiError(e)),
  });

  const releaseMutation = useMutation<Feature | BulkReleaseResult, unknown, string[]>({
    mutationFn: (ids) =>
      ids.length === 1 ? releaseFeature(ids[0], cascade) : bulkReleaseFeatures(ids, cascade),
    onSuccess: (result) => {
      if ('released' in result) {
        message.success(
          t('已转正式 {released} 个，跳过 {skipped} 个', {
            released: result.released.length,
            skipped: result.skipped.length,
          }),
        );
      } else {
        message.success(t('已转为正式'));
      }
      setReleaseIds(null);
      setSelectedIds([]);
      invalidate();
    },
    onError: (e) => message.error(apiError(e)),
  });

  const reopenMutation = useMutation({
    mutationFn: (id: string) => reopenFeature(id),
    onSuccess: () => {
      message.success(t('已退回迭代'));
      invalidate();
    },
    onError: (e) => message.error(apiError(e)),
  });

  // 单行"转为正式"要先拿到最新功能，用不到单独接口，直接复用批量接口的单元素分支
  async function releaseSingle(id: string) {
    setReleaseIds([id]);
  }

  const iterationName = (id: string | null) => iterations.find((i) => i.id === id)?.name;

  return (
    <PageContainer
      ghost
      header={{
        title: t('系统配置'),
        subTitle: project?.name,
        // 有左侧栏和面包屑，返回链接是冗余的（用户明确要去掉）
      }}
      // 系统基本信息放页头，不再单独占一张卡片
      content={
        project ? (
          <ProDescriptions column={2} size="small">
            <ProDescriptions.Item label={t('编码')}>{project.code || '-'}</ProDescriptions.Item>
            <ProDescriptions.Item label="Base URL">{project.base_url || '-'}</ProDescriptions.Item>
            <ProDescriptions.Item label={t('描述')} span={2}>
              {project.description || '-'}
            </ProDescriptions.Item>
          </ProDescriptions>
        ) : undefined
      }
    >
      <ModelConfigCard projectId={pid} />

      <ZentaoImportCard projectId={pid} />
      <OpenApiImportCard projectId={pid} />

      <ProCard
        style={{ marginTop: 16 }}
        collapsible
        defaultCollapsed={false}
        title={t('环境与变量')}
        subTitle={t('任务按环境绑定；跨系统任务要求每个系统都有对应的环境。')}
      >
        <EnvironmentsCard projectId={pid} />
      </ProCard>

      <ProCard
        style={{ marginTop: 16 }}
        collapsible
        defaultCollapsed={false}
        title={t('用例编排')}
        subTitle={t('编排是可复用的模板：可以跨功能选用例并设置依赖，再套用到任务或直接运行。')}
      >
        <CaseFlowsCard projectId={pid} />
      </ProCard>

      <ProCard
        style={{ marginTop: 16 }}
        collapsible
        defaultCollapsed={false}
        title={t('功能列表')}
      >
        <ListToolbar
          search={{
            value: featureName,
            onChange: (value) => {
              setFeatureName(value);
              setSelectedIds([]);
            },
            placeholder: t('按功能名称搜索'),
          }}
          onRefresh={refetch}
          refreshing={isFetching}
          filters={[
            {
              label: t('分期'),
              node: (
                <Segmented
                  key="stage"
                  value={stage}
                  onChange={(v) => {
                    setStage(v as StageFilter);
                    setSelectedIds([]);
                  }}
                  options={[
                    { label: t('全部'), value: 'all' },
                    { label: t('当前迭代'), value: 'in_iteration' },
                    { label: t('正式'), value: 'released' },
                  ]}
                />
              ),
            },
            {
              label: t('创建人'),
              node: (
                <Select
                  key="creator"
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder={t('全部创建人')}
                  style={{ minWidth: 160 }}
                  value={featureCreator}
                  onChange={(value) => {
                    setFeatureCreator(value);
                    setSelectedIds([]);
                  }}
                  options={members.map((member) => ({
                    value: member.user_id,
                    label: member.user.display_name || member.user.username,
                  }))}
                />
              ),
            },
          ]}
          actions={[
            <Button
              key="bulk-release"
              disabled={selectedIds.length === 0}
              onClick={() => {
                setCascade(true);
                setReleaseIds(selectedIds);
              }}
            >
              {t('批量转正式（{n}）', { n: selectedIds.length })}
            </Button>,
            <Button
              key="create"
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                setEditing(null);
                form.resetFields();
                setFormOpen(true);
              }}
            >
              {t('新建')}
            </Button>,
          ]}
        />

        <QaTable<FlatFeatureNode>
          rowKey="id"
          loading={isLoading}
          dataSource={flatRows}
          pagination={{
            pageSize: 10,
            showSizeChanger: true,
            showTotal: () => null,
          }}
          summary={() => (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={5} align="right">
                {t('合计（共 {n} 个功能）', { n: totals.features })}
              </Table.Summary.Cell>
              <Table.Summary.Cell index={1}>
                <Typography.Text strong>{totals.cases}</Typography.Text>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={2} colSpan={3} />
            </Table.Summary.Row>
          )}
          rowSelection={{
            selectedRowKeys: selectedIds,
            onChange: (keys) => setSelectedIds(keys as string[]),
          }}
          columns={[
            {
              title: t('名称'),
              dataIndex: 'name',
              render: (name: string, r) => (
                <span style={{ display: 'inline-flex', alignItems: 'center', paddingLeft: r.depth * 16 }}>
                  {r.hasChildren ? (
                    <CaretRightOutlined
                      rotate={expandedKeys.includes(r.id) ? 90 : 0}
                      onClick={() =>
                        setExpandedKeys((keys) =>
                          keys.includes(r.id)
                            ? keys.filter((key) => key !== r.id)
                            : [...keys, r.id],
                        )
                      }
                      style={{ width: 12, cursor: 'pointer' }}
                    />
                  ) : (
                    <span style={{ width: 12 }} />
                  )}
                  <Link to={`/features/${r.id}`}>{name}</Link>
                </span>
              ),
            },
            {
              title: t('需求编号'),
              dataIndex: 'requirement_ids',
              width: 160,
              render: (v: string | null) =>
                v ? (
                  <Space size={4} wrap>
                    {v.split(/[,，;；\s]+/).filter(Boolean).map((id) => (
                      <Tag key={id}>{id}</Tag>
                    ))}
                  </Space>
                ) : (
                  <Typography.Text type="secondary">-</Typography.Text>
                ),
            },
            {
              title: t('分期'),
              dataIndex: 'stage',
              width: 110,
              render: (s: FeatureStage) =>
                s === 'released' ? <Tag color="success">{t('正式')}</Tag> : <Tag color="processing">{t('当前迭代')}</Tag>,
            },
            {
              title: t('迭代'),
              dataIndex: 'iteration_id',
              render: (v: string | null) => iterationName(v) ?? '-',
            },
            {
              title: t('用例数'),
              width: 90,
              render: (_, r) => (
                <Tooltip
                  title={t('直属 {own} 条，含子功能共 {total} 条', {
                    own: r.ownCaseCount,
                    total: r.caseCount,
                  })}
                >
                  <span>{r.caseCount}</span>
                </Tooltip>
              ),
            },
            {
              title: t('创建人'),
              dataIndex: 'created_by_name',
              width: 110,
              render: (v: string | null) => v || '-',
            },
            {
              title: t('修改人'),
              dataIndex: 'updated_by_name',
              width: 110,
              render: (v: string | null) => v || '-',
            },
            {
              title: t('操作'),
              width: 360,
              render: (_, r) => (
                <Space>
                  <Button
                    size="small"
                    onClick={() => {
                      setEditing(r);
                      form.setFieldsValue({
                        name: r.name,
                        description: r.description ?? undefined,
                        requirement_ids: r.requirement_ids ?? undefined,
                        iteration_id: r.iteration_id,
                        parent_id: r.parent_id ?? undefined,
                      });
                      setFormOpen(true);
                    }}
                  >
                    {t('编辑')}
                  </Button>
                  {r.stage === 'released' ? (
                    <Popconfirm title={t('退回迭代？')} onConfirm={() => reopenMutation.mutate(r.id)}>
                      <Button size="small">{t('退回迭代')}</Button>
                    </Popconfirm>
                  ) : (
                    <Button size="small" type="link" onClick={() => releaseSingle(r.id)}>
                      {t('转为正式')}
                    </Button>
                  )}
                  <Button
                    size="small"
                    onClick={() => {
                      setEditing(null);
                      form.resetFields();
                      form.setFieldsValue({ parent_id: r.id });
                      setFormOpen(true);
                    }}
                  >
                    {t('新建子功能')}
                  </Button>
                  {parentIds.has(r.id) ? (
                    <Tooltip title={t('请先删除或移走子功能')}>
                      {/* 禁用按钮不触发鼠标事件，外面包一层 span 让 Tooltip 还能显示 */}
                      <span>
                        <Button size="small" danger disabled>
                          {t('删除')}
                        </Button>
                      </span>
                    </Tooltip>
                  ) : (
                    <Popconfirm title={t('确定删除该功能？')} onConfirm={() => deleteMutation.mutate(r.id)}>
                      <Button size="small" danger>
                        {t('删除')}
                      </Button>
                    </Popconfirm>
                  )}
                </Space>
              ),
            },
          ]}
        />
        <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
          {t('已是正式的功能再次转正会返回 409，会被跳过。')}
        </Typography.Paragraph>
      </ProCard>

      <Modal
        title={editing ? t('编辑功能') : t('新建功能')}
        open={formOpen}
        onCancel={() => setFormOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={saveMutation.isPending}
        forceRender
      >
        <Form form={form} layout="vertical" onFinish={(v) => saveMutation.mutate(v)} preserve={false}>
          <Form.Item name="name" label={t('名称')} rules={[{ required: true, message: t('请输入功能名称') }]}>
            <Input />
          </Form.Item>
          <Form.Item
            name="parent_id"
            label={t('上级功能')}
            tooltip={t('留空表示顶层功能；执行时勾选父功能会包含其下所有子功能')}
          >
            <TreeSelect
              treeData={parentOptions}
              allowClear
              showSearch
              treeDefaultExpandAll
              treeNodeFilterProp="title"
              placeholder={t('留空表示顶层功能')}
            />
          </Form.Item>
          <Form.Item
            name="requirement_ids"
            label={t('需求编号')}
            tooltip={t('禅道/Jira 里的需求编号。一个功能对应多个需求时用逗号分隔，例如 ZENTAO-1234, PROJ-88')}
          >
            <Input placeholder={t('可留空；多个用逗号分隔')} allowClear />
          </Form.Item>
          <Form.Item name="iteration_id" label={t('所属迭代')}>
            <Select
              allowClear
              placeholder={t('可不选')}
              options={iterations.map((i) => ({ value: i.id, label: i.name }))}
            />
          </Form.Item>
          <Form.Item name="description" label={t('描述')}>
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={releaseIds && releaseIds.length > 1 ? t('批量转正式（{n} 个）', { n: releaseIds.length }) : t('转为正式')}
        open={releaseIds !== null}
        onCancel={() => setReleaseIds(null)}
        onOk={() => releaseIds && releaseMutation.mutate(releaseIds)}
        confirmLoading={releaseMutation.isPending}
      >
        <Space direction="vertical">
          <Typography.Text>{t('将功能从「当前迭代」转为「正式」。')}</Typography.Text>
          <Space>
            <Switch checked={cascade} onChange={setCascade} />
            <span>{t('级联转正其下用例')}</span>
          </Space>
        </Space>
      </Modal>
    </PageContainer>
  );
}