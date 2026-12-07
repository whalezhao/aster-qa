import { useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Input,
  Modal,
  Space,
  Table,
  Tag,
  Tooltip,
  TreeSelect,
  Typography,
  Upload,
} from 'antd';
import { InboxOutlined } from '@ant-design/icons';
import { ProCard } from '@ant-design/pro-components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiError } from '../api/client';
import { getFeatures } from '../api/features';
import {
  importOpenApi,
  previewOpenApi,
  type OpenApiImportResult,
  type OpenApiOperation,
  type OpenApiPreview,
} from '../api/apiTesting';
import { t } from '../i18n';

interface FeatureTreeNode {
  value: string;
  title: string;
  children?: FeatureTreeNode[];
}

export default function OpenApiImportCard({ projectId }: { projectId: string }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [spec, setSpec] = useState('');
  const [preview, setPreview] = useState<OpenApiPreview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [featureId, setFeatureId] = useState<string | undefined>();
  const [generateNegative, setGenerateNegative] = useState(false);
  const [result, setResult] = useState<OpenApiImportResult | null>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const { data: features = [] } = useQuery({
    queryKey: ['features', projectId, 'all'],
    queryFn: () => getFeatures(projectId),
  });
  const featureTree = useMemo(() => {
    const build = (parent: string | null): FeatureTreeNode[] =>
      features
        .filter((item) => item.parent_id === parent)
        .map((item) => {
          const children = build(item.id);
          return {
            value: item.id,
            title: item.name,
            ...(children.length ? { children } : {}),
          };
        });
    return build(null);
  }, [features]);

  const parse = async () => {
    if (!spec.trim()) return;
    setParsing(true);
    setResult(null);
    try {
      const value = await previewOpenApi(projectId, spec);
      setPreview(value);
      setSelected(value.operations.map((item) => item.id));
    } catch (error) {
      message.error(apiError(error));
    } finally {
      setParsing(false);
    }
  };

  const doImport = async () => {
    if (!preview || selected.length === 0) return;
    setImporting(true);
    try {
      const value = await importOpenApi(projectId, spec, selected, featureId, generateNegative);
      setResult(value);
      message.success(
        t('导入完成：新增 {created} 条，更新 {updated} 条', {
          created: value.cases_created,
          updated: value.cases_updated,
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

  return (
    <>
      <ProCard
        style={{ marginTop: 16 }}
        title={t('OpenAPI 导入')}
        subTitle={t('上传 OpenAPI JSON 或 YAML，按 operation 生成接口用例。')}
        extra={
          <Button onClick={() => setOpen(true)}>{t('导入 OpenAPI')}</Button>
        }
      >
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {t('一个 operation 生成一条接口用例；重复导入会生成新的 YAML 版本。')}
        </Typography.Text>
      </ProCard>

      <Modal
        open={open}
        title={t('OpenAPI 导入')}
        width={960}
        onCancel={() => setOpen(false)}
        footer={null}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Upload.Dragger
            accept=".json,.yaml,.yml"
            showUploadList={false}
            beforeUpload={(file) => {
              file.text().then((text) => {
                setSpec(text);
                setPreview(null);
              });
              return false;
            }}
          >
            <p className="ant-upload-drag-icon">
              <InboxOutlined />
            </p>
            <p className="ant-upload-text">
              {t('点击或拖拽 OpenAPI JSON / YAML 到这里')}
            </p>
          </Upload.Dragger>

          <Input.TextArea
            rows={8}
            value={spec}
            onChange={(event) => {
              setSpec(event.target.value);
              setPreview(null);
            }}
            placeholder={t('也可以直接粘贴 OpenAPI JSON 或 YAML')}
          />

          <TreeSelect
            allowClear
            showSearch
            treeNodeFilterProp="title"
            style={{ width: '100%' }}
            value={featureId}
            onChange={setFeatureId}
            treeData={featureTree}
            placeholder={t('选择导入到哪个功能；不选则自动创建根功能「openapi接口导入-日期」')}
          />

          <Checkbox
            checked={generateNegative}
            onChange={(event) => setGenerateNegative(event.target.checked)}
          >
            {t('同时生成缺少必填参数的负向用例')}
          </Checkbox>

          <Space>
            <Button onClick={parse} loading={parsing} disabled={!spec.trim()}>
              {t('解析预览')}
            </Button>
            <Button
              type="primary"
              onClick={doImport}
              loading={importing}
              disabled={!preview || selected.length === 0}
            >
              {t('开始导入')}
            </Button>
          </Space>

          {preview && (
            <>
              <Alert
                type="info"
                showIcon
                message={t('{title} · {total} 个 operation，已存在 {existing} 个', {
                  title: preview.title,
                  total: preview.total,
                  existing: preview.existing,
                })}
              />
              <Table<OpenApiOperation>
                size="small"
                rowKey="id"
                dataSource={preview.operations}
                pagination={{ pageSize: 20 }}
                rowSelection={{
                  selectedRowKeys: selected,
                  onChange: (keys) => setSelected(keys as string[]),
                }}
                columns={[
                  { title: t('方法'), dataIndex: 'method', width: 90 },
                  { title: t('路径'), dataIndex: 'path' },
                  {
                    title: t('说明'),
                    dataIndex: 'summary',
                    render: (value: string | null) => value || '-',
                  },
                  {
                    title: t('OpenAPI 标签'),
                    dataIndex: 'feature',
                    width: 180,
                  },
                  {
                    title: t('状态'),
                    dataIndex: 'existing',
                    width: 110,
                    render: (value: boolean) =>
                      value ? <Tag color="success">{t('已导入')}</Tag> : '-',
                  },
                  {
                    title: t('契约变更'),
                    dataIndex: 'changes',
                    width: 110,
                    render: (value: string[]) =>
                      value.length ? (
                        <Tooltip title={value.join('\n')}>
                          <Tag color="warning">{value.length} 项变更</Tag>
                        </Tooltip>
                      ) : (
                        '-'
                      ),
                  },
                ]}
              />
            </>
          )}

          {result && (
            <Alert
              type="success"
              showIcon
              message={t(
                '新增功能 {features} 个、用例 {created} 条，更新 {updated} 条，跳过 {skipped} 条',
                {
                  features: result.features_created,
                  created: result.cases_created,
                  updated: result.cases_updated,
                  skipped: result.cases_skipped,
                },
              )}
              description={
                result.feature_id ? (
                  <a href={`/features/${result.feature_id}`}>{result.feature_name}</a>
                ) : undefined
              }
            />
          )}
        </Space>
      </Modal>
    </>
  );
}