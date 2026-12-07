import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert,
  App,
  Badge,
  Button,
  Checkbox,
  Form,
  Input,
  Modal,
  Progress,
  Select,
  Space,
  Tag,
  Tree,
  Typography,
} from 'antd';
import { ProCard } from '@ant-design/pro-components';
import { useQueryClient } from '@tanstack/react-query';
import { apiError } from '../api/client';
import {
  cancelZentaoAiJob,
  getZentaoConfig,
  getZentaoAiJob,
  getZentaoModules,
  getZentaoProducts,
  importZentao,
  previewZentao,
  saveZentaoConfig,
  type ZentaoAiJob,
  type ZentaoConfig,
  type ZentaoImportResult,
  type ZentaoModule,
  type ZentaoPreview,
  type ZentaoProduct,
} from '../api/zentao';
import { t } from '../i18n';

interface FormValues {
  base_url: string;
  account: string;
  password?: string;
  product_id?: string;
}

interface ModuleNode {
  key: string;
  title: ReactNode;
  children?: ModuleNode[];
}

function buildModuleTree(rows: ZentaoModule[]): ModuleNode[] {
  const nodes = new Map<string, ModuleNode>();
  for (const row of rows) {
    nodes.set(row.id, {
      key: row.id,
      title: (
        <Space size={4}>
          {row.name || row.id}
          {row.imported && <Tag color="success">已导入</Tag>}
        </Space>
      ),
    });
  }
  const roots: ModuleNode[] = [];
  for (const row of rows) {
    const node = nodes.get(row.id)!;
    const parent = row.parent_id === '0' ? null : nodes.get(row.parent_id);
    if (parent) (parent.children ??= []).push(node);
    else roots.push(node);
  }
  return roots;
}

export default function ZentaoImportCard({ projectId }: { projectId: string }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<FormValues>();
  const [open, setOpen] = useState(false);
  const [config, setConfig] = useState<ZentaoConfig | null>(null);
  const [products, setProducts] = useState<ZentaoProduct[]>([]);
  const [modules, setModules] = useState<ZentaoModule[]>([]);
  const [checked, setChecked] = useState<string[]>([]);
  const [preview, setPreview] = useState<ZentaoPreview | null>(null);
  const [result, setResult] = useState<ZentaoImportResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [job, setJob] = useState<ZentaoAiJob | null>(null);
  const [useAi, setUseAi] = useState(true);
  const [onlyUnimported, setOnlyUnimported] = useState(false);

  const productId = Form.useWatch('product_id', form);
  const visibleModules = useMemo(() => {
    if (!onlyUnimported) return modules;
    // 保留未导入模块及其祖先，已导入且没有未导入后代的模块隐藏
    const keep = new Set<string>();
    for (const module of modules) {
      if (module.imported) continue;
      keep.add(module.id);
      for (const part of module.path.split(',')) {
        if (part) keep.add(part);
      }
    }
    return modules.filter((module) => keep.has(module.id));
  }, [modules, onlyUnimported]);
  const treeData = useMemo(() => buildModuleTree(visibleModules), [visibleModules]);

  useEffect(() => {
    if (!job || (job.status !== 'queued' && job.status !== 'running')) return;
    const timer = window.setInterval(async () => {
      try {
        const next = await getZentaoAiJob(projectId, job.id);
        setJob(next);
        if (next.status === 'completed' || next.status === 'failed' || next.status === 'cancelled') {
          window.clearInterval(timer);
          if (next.status === 'failed') message.error(next.error || t('AI 加工失败'));
          else if (next.status === 'cancelled') message.info(t('已停止导入'));
          else message.success(t('AI 加工完成：成功 {n} 条，失败 {m} 条', { n: next.converted, m: next.failed }));
          queryClient.invalidateQueries({ queryKey: ['features', projectId] });
          queryClient.invalidateQueries({ queryKey: ['case-counts', projectId] });
        }
      } catch {
        // 下一轮再试，轮询失败不影响导入结果
      }
    }, 3000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.id, job?.status, projectId]);

  const loadProducts = async () => {
    setLoadingProducts(true);
    try {
      setProducts(await getZentaoProducts(projectId));
    } catch (error) {
      message.error(apiError(error));
    } finally {
      setLoadingProducts(false);
    }
  };

  useEffect(() => {
    getZentaoConfig(projectId)
      .then((value) => {
        setConfig(value);
        form.setFieldsValue({
          base_url: value.base_url ?? '',
          account: value.account ?? '',
          password: '',
          product_id: value.product_id ?? undefined,
        });
        if (value.password_set) void loadProducts();
      })
      .catch((error) => message.error(apiError(error)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    if (!open) return;
    setResult(null);
    setPreview(null);
    if (config) {
      form.setFieldsValue({
        base_url: config.base_url ?? '',
        account: config.account ?? '',
        password: '',
        product_id: config.product_id ?? undefined,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!productId) {
      setModules([]);
      setChecked([]);
      return;
    }
    setPreview(null);
    getZentaoModules(projectId, productId)
      .then((rows) => {
        setModules(rows);
        setChecked([]);
      })
      .catch((error) => message.error(apiError(error)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, projectId]);

  const save = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const saved = await saveZentaoConfig(projectId, {
        base_url: values.base_url,
        account: values.account,
        password: values.password || undefined,
        product_id: values.product_id ?? null,
      });
      setConfig(saved);
      message.success(t('禅道连接已保存'));
      form.setFieldValue('password', '');
      await loadProducts();
    } catch (error) {
      message.error(apiError(error));
    } finally {
      setSaving(false);
    }
  };

  const doPreview = async () => {
    if (!productId || checked.length === 0) return;
    setPreviewing(true);
    try {
      setPreview(await previewZentao(projectId, productId, checked));
    } catch (error) {
      message.error(apiError(error));
    } finally {
      setPreviewing(false);
    }
  };

  const doImport = async () => {
    if (!productId || checked.length === 0) return;
    setImporting(true);
    try {
      const imported = await importZentao(projectId, productId, checked, {
        useAi,
        maxCases: 5000,
      });
      setResult(imported);
      if (imported.ai_job_id) {
        setJob({ id: imported.ai_job_id, status: 'queued', total: imported.ai_queued, converted: 0, failed: 0, error: null });
      }
      message.success(
        t('导入完成：新增 {created} 条，更新 {updated} 条，跳过 {skipped} 条', {
          created: imported.cases_created,
          updated: imported.cases_updated,
          skipped: imported.cases_skipped,
        }),
      );
      queryClient.invalidateQueries({ queryKey: ['features', projectId] });
      queryClient.invalidateQueries({ queryKey: ['case-counts', projectId] });
    } catch (error) {
      message.error(apiError(error));
    } finally {
      setImporting(false);
    }
  };

  const stopJob = async () => {
    if (!job) return;
    setStopping(true);
    try {
      const next = await cancelZentaoAiJob(projectId, job.id);
      setJob(next);
      message.success(t('已停止导入；已经导入的用例保留'));
      queryClient.invalidateQueries({ queryKey: ['features', projectId] });
      queryClient.invalidateQueries({ queryKey: ['case-counts', projectId] });
    } catch (error) {
      message.error(apiError(error));
    } finally {
      setStopping(false);
    }
  };

  return (
    <>
      <ProCard
        style={{ marginTop: 16 }}
        title={t('禅道导入')}
        subTitle={t('用只读服务账号从禅道导入模块和测试用例，不需要用户登录禅道。')}
        extra={
          <Button type="primary" onClick={() => setOpen(true)}>
            {t('从禅道导入')}
          </Button>
        }
      >
        <Space size={12} wrap>
          <Badge
            status={config?.password_set ? 'success' : 'default'}
            text={config?.password_set ? t('已连接') : t('未配置')}
          />
          {config?.base_url && (
            <Typography.Text type="secondary">{config.base_url}</Typography.Text>
          )}
          {config?.last_sync_at && (
            <Typography.Text type="secondary">
              {t('最后同步')} {new Date(config.last_sync_at).toLocaleString()}
            </Typography.Text>
          )}
        </Space>
      </ProCard>

      <Modal
        open={open}
        title={t('从禅道导入')}
        width={760}
        onCancel={() => setOpen(false)}
        footer={null}
      >
        <Form form={form} layout="vertical">
          <Space size={12} style={{ width: '100%' }} align="start">
            <Form.Item
              name="base_url"
              label={t('禅道地址')}
              rules={[{ required: true, message: t('必填') }]}
              style={{ minWidth: 260 }}
            >
              <Input placeholder="http://192.168.252.13/zentao" />
            </Form.Item>
            <Form.Item
              name="account"
              label={t('服务账号')}
              rules={[{ required: true, message: t('必填') }]}
            >
              <Input autoComplete="off" />
            </Form.Item>
            <Form.Item
              name="password"
              label={t('密码')}
              rules={[{ required: !config?.password_set, message: t('必填') }]}
            >
              <Input.Password
                autoComplete="new-password"
                placeholder={config?.password_set ? t('留空表示不修改') : ''}
              />
            </Form.Item>
          </Space>
          <Space style={{ marginBottom: 16 }}>
            <Button onClick={save} loading={saving}>
              {t('保存并连接')}
            </Button>
            {config?.password_set && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t('连接配置只保存一次，后续导入复用。')}
              </Typography.Text>
            )}
          </Space>

          <Form.Item name="product_id" label={t('禅道产品')}>
            <Select
              showSearch
              optionFilterProp="label"
              loading={loadingProducts}
              placeholder={t('先保存连接，再选择产品')}
              options={products.map((item) => ({
                value: item.id,
                label: `${item.name}（${item.id}）`,
              }))}
            />
          </Form.Item>
        </Form>

        {modules.length > 0 && (
          <>
            <Space style={{ marginBottom: 6 }} size={12}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t('勾选要导入的模块；勾父模块会包含全部子模块。')}
              </Typography.Text>
              <Checkbox
                checked={onlyUnimported}
                onChange={(event) => {
                  setOnlyUnimported(event.target.checked);
                  setChecked([]);
                }}
              >
                {t('只看未导入')}
              </Checkbox>
            </Space>
            <div
              style={{
                maxHeight: 260,
                overflow: 'auto',
                border: '1px solid rgba(0,0,0,0.06)',
                borderRadius: 8,
                padding: 8,
                margin: '8px 0 16px',
              }}
            >
              <Tree
                checkable
                treeData={treeData}
                checkedKeys={checked}
                defaultExpandAll
                onCheck={(keys) =>
                  setChecked(Array.isArray(keys) ? keys.map(String) : keys.checked.map(String))
                }
              />
            </div>
          </>
        )}

        <Checkbox
          checked={useAi}
          onChange={(event) => setUseAi(event.target.checked)}
          style={{ marginBottom: 12 }}
        >
          {t('导入后由 AI 在后台逐条加工成可执行 YAML（可随时暂停/恢复，消耗模型额度）')}
        </Checkbox>

        <Space wrap>
          <Button
            onClick={doPreview}
            loading={previewing}
            disabled={!productId || checked.length === 0}
          >
            {t('预览')}
          </Button>
          <Button
            type="primary"
            onClick={doImport}
            loading={importing}
            disabled={!productId || checked.length === 0}
          >
            {t('开始导入')}
          </Button>
        </Space>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8 }}>
          {t('只导入测试用例；由 Bug 转成的用例默认跳过，Bug 本身不会导入。')}
        </Typography.Paragraph>

        {job && (
          <Alert
            style={{ marginTop: 16 }}
            type={job.status === 'failed' ? 'error' : job.status === 'completed' ? 'success' : 'info'}
            showIcon
            message={
              job.status === 'completed'
                ? t('AI 加工完成：成功 {n} 条，失败 {m} 条', { n: job.converted, m: job.failed })
                : job.status === 'failed'
                  ? t('AI 加工失败：{reason}', { reason: job.error || '-' })
                  : job.status === 'cancelled'
                    ? t('已停止导入：已加工 {done}/{total}，其余用例保持导入时的状态', {
                        done: job.converted + job.failed,
                        total: job.total,
                      })
                    : t('AI 后台加工中：{done}/{total}', { done: job.converted + job.failed, total: job.total })
            }
            description={
              job.status === 'running' || job.status === 'queued' ? (
                <Progress
                  percent={job.total ? Math.round(((job.converted + job.failed) / job.total) * 100) : 0}
                  size="small"
                />
              ) : undefined
            }
            action={
              job.status === 'running' || job.status === 'queued' ? (
                <Button size="small" danger loading={stopping} onClick={stopJob}>
                  {t('停止导入')}
                </Button>
              ) : undefined
            }
          />
        )}

        {preview && (
          <Alert
            style={{ marginTop: 16 }}
            type="info"
            showIcon
            message={t(
              '将导入 {modules} 个模块、{cases} 条用例；已存在 {existing} 条（重新导入会生成新版本），将新增 {new} 条',
              {
                modules: preview.modules,
                cases: preview.cases,
                existing: preview.existing,
                new: preview.new,
              },
            )}
            description={preview.sample.join('、')}
          />
        )}

        {result && (
          <Alert
            style={{ marginTop: 16 }}
            type={result.truncated ? 'warning' : 'success'}
            showIcon
            message={t(
              '新增功能 {features} 个、用例 {created} 条，更新 {updated} 条，跳过 {skipped} 条；{queued} 条已加入 AI 加工队列',
              {
                features: result.features_created,
                created: result.cases_created,
                updated: result.cases_updated,
                skipped: result.cases_skipped,
                queued: result.ai_queued,
              },
            )}
            description={
              result.truncated
                ? t('本次最多导入 5000 条，共 {n} 条，剩余请再执行一次', {
                    n: result.cases_total,
                  })
                : undefined
            }
          />
        )}
      </Modal>
    </>
  );
}