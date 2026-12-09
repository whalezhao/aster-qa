import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  App,
  Button,
  Drawer,
  Input,
  Space,
  Table,
  Tag,
  TreeSelect,
  Typography,
} from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import {
  getBindingContext,
  getCaseBindingContext,
  saveBindings,
  type BindingContext,
  type BindingField,
  type BindingInput,
  type BindingTarget,
} from '../api/apiTesting';
import { apiError } from '../api/client';
import { t } from '../i18n';

interface BindingRow {
  key: string;
  step: number;
  target: string;
  current: string | null;
  sourceKey?: string;
  prefix?: string;
}

interface FieldTreeNode {
  title: string;
  value: string;
  label?: string;
  selectable?: boolean;
  children?: FieldTreeNode[];
}

interface FieldEntry {
  caseId: string;
  field: BindingField;
  key: string;
}

function rowKey(item: BindingTarget) {
  return `${item.step}::${item.target}`;
}

function fieldKey(caseId: string, field: BindingField) {
  return `${caseId}::${field.name}`;
}

export default function CaseBindingDrawer({
  flowId,
  upstreamIds = [],
  caseId,
  caseName,
  open,
  onClose,
}: {
  flowId?: string;
  upstreamIds?: string[];
  caseId: string | null;
  caseName?: string;
  open: boolean;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [context, setContext] = useState<BindingContext | null>(null);
  const [rows, setRows] = useState<BindingRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const fieldIndex = useMemo(() => {
    const map = new Map<string, FieldEntry>();
    for (const source of context?.sources ?? []) {
      for (const field of source.fields) {
        map.set(fieldKey(source.case_id, field), {
          caseId: source.case_id,
          field,
          key: fieldKey(source.case_id, field),
        });
      }
    }
    return map;
  }, [context]);

  const loadContext = async () => {
    if (!caseId) return;
    setLoading(true);
    try {
      const request = flowId
        ? getBindingContext(flowId, caseId)
        : getCaseBindingContext(caseId, upstreamIds);
      const value = await request;
      setContext(value);
      setRows(
        value.targets.map((item) => {
          const found = (value.sources ?? [])
            .flatMap((source) =>
              source.fields.map((field) => ({ source, field })),
            )
            .find((entry) => entry.field.name === item.source);
          return {
            key: rowKey(item),
            step: item.step,
            target: item.target,
            current: item.current,
            sourceKey: found
              ? fieldKey(found.source.case_id, found.field)
              : undefined,
          };
        }),
      );
    } catch (error) {
      message.error(apiError(error));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open || !caseId) return;
    void loadContext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, flowId, caseId, upstreamIds.join(',')]);

  const sourceTree = useMemo(
    () =>
      (context?.sources ?? [])
        .filter((source) => source.fields.length > 0)
        .map((source) => {
          const roots: FieldTreeNode[] = [];
          for (const field of source.fields) {
            const parts = field.label.split('.');
            let level = roots;
            let prefix = '';
            parts.forEach((part, index) => {
              prefix = prefix ? `${prefix}.${part}` : part;
              if (index === parts.length - 1) {
                level.push({
                  title: field.existing
                    ? `${part}（${field.name}）`
                    : `${part} → 自动捕获 ${field.name}`,
                  label: field.existing
                    ? `${source.case_name} · ${field.label}（${field.name}）`
                    : `${source.case_name} · ${field.label} → 自动捕获 ${field.name}`,
                  value: fieldKey(source.case_id, field),
                });
                return;
              }
              const groupValue = `group:${source.case_id}:${prefix}`;
              let group = level.find((node) => node.value === groupValue);
              if (!group) {
                group = {
                  title: part,
                  value: groupValue,
                  label: `${source.case_name} · ${prefix}`,
                  selectable: false,
                  children: [],
                };
                level.push(group);
              }
              level = group.children ?? [];
            });
          }
          return {
            title: source.case_name,
            value: `case:${source.case_id}`,
            label: source.case_name,
            selectable: false,
            children: roots,
          };
        }),
    [context],
  );

  const update = (key: string, patch: Partial<BindingRow>) => {
    setRows((prev) =>
      prev.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  };

  const autoMatch = () => {
    const fields = [...fieldIndex.values()];
    setRows((prev) =>
      prev.map((row) => {
        if (row.sourceKey) return row;
        const target = row.target.split('.').pop()?.toLowerCase();
        const match = fields.find((entry) => {
          const labelField = entry.field.label.split('.').pop()?.toLowerCase();
          return (
            entry.field.name.toLowerCase() === target ||
            labelField === target
          );
        });
        return match ? { ...row, sourceKey: match.key } : row;
      }),
    );
  };

  const save = async () => {
    if (!caseId) return;
    const selected = rows
      .map((row) => ({
        row,
        entry: row.sourceKey ? fieldIndex.get(row.sourceKey) : undefined,
      }))
      .filter((item): item is { row: BindingRow; entry: FieldEntry } =>
        Boolean(item.entry),
      );
    const bindings: BindingInput[] = selected.map(({ row, entry }) => ({
      step: row.step,
      target: row.target,
      source: entry.field.name,
      prefix: row.prefix || undefined,
    }));
    const captures = new Map<string, {
      case_id: string;
      step: number;
      name: string;
      jsonpath: string;
    }>();
    for (const { entry } of selected) {
      if (!entry.field.existing && entry.field.jsonpath) {
        captures.set(entry.key, {
          case_id: entry.caseId,
          step: entry.field.step,
          name: entry.field.name,
          jsonpath: entry.field.jsonpath,
        });
      }
    }
    setSaving(true);
    try {
      await saveBindings(caseId, bindings, [...captures.values()]);
      message.success(t('入参绑定已保存'));
      queryClient.invalidateQueries({ queryKey: ['cases'] });
      queryClient.invalidateQueries({ queryKey: ['project-cases'] });
      onClose();
    } catch (error) {
      message.error(apiError(error));
    } finally {
      setSaving(false);
    }
  };

  const hasFields = (context?.sources ?? []).some(
    (source) => source.fields.length > 0,
  );

  return (
    <Drawer
      open={open}
      width={860}
      onClose={onClose}
      title={t('入参绑定 · {name}', { name: caseName || '' })}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Typography.Text type="secondary">
          {t('把当前接口的参数绑定到上游用例的响应字段；未捕获的字段会自动写入上游用例的 capture。')}
        </Typography.Text>
        {context && !hasFields && (
          <Alert
            type="info"
            showIcon
            message={t('上游用例没有可用的响应字段。OpenAPI 导入的用例会自动带响应 schema；其他用例请先添加 capture。')}
            description={
              <Space direction="vertical" size={2}>
                {context.sources.map((item) =>
                  item.schema_missing ? (
                    <Link
                      key={item.case_id}
                      to={`/projects/${item.project_id}`}
                      target="_blank"
                    >
                      {t('「{name}」是旧 OpenAPI 导入用例，缺少响应 schema；去系统配置重新导入 OpenAPI', {
                        name: item.case_name,
                      })}
                    </Link>
                  ) : (
                    <Link key={item.case_id} to={`/cases/${item.case_id}/ai`} target="_blank">
                      {t('打开「{name}」检查响应捕获', { name: item.case_name })}
                    </Link>
                  ),
                )}
              </Space>
            }
          />
        )}
        <Space>
          <Button onClick={loadContext} loading={loading}>
            {t('刷新绑定')}
          </Button>
          <Button onClick={autoMatch} disabled={!hasFields}>
            {t('自动匹配')}
          </Button>
          <Button type="primary" onClick={save} loading={saving}>
            {t('保存绑定')}
          </Button>
        </Space>
        <Table<BindingRow>
          size="small"
          rowKey="key"
          loading={loading}
          dataSource={rows}
          pagination={false}
          columns={[
            {
              title: t('步骤'),
              dataIndex: 'step',
              width: 70,
              render: (value: number) => value + 1,
            },
            {
              title: t('参数'),
              dataIndex: 'target',
              render: (value: string) => <Tag>{value}</Tag>,
            },
            {
              title: t('当前值'),
              dataIndex: 'current',
              width: 140,
              render: (value: string | null) => value || '-',
            },
            {
              title: t('绑定来源（上游接口 · 响应字段）'),
              dataIndex: 'sourceKey',
              width: 360,
              render: (value: string | undefined, row) => (
                <TreeSelect
                  allowClear
                  showSearch
                  treeDefaultExpandAll
                  treeNodeFilterProp="label"
                  treeNodeLabelProp="label"
                  style={{ width: '100%' }}
                  placeholder={t('不绑定')}
                  value={value}
                  treeData={sourceTree}
                  onChange={(next) => update(row.key, { sourceKey: next })}
                />
              ),
            },
            {
              title: t('前缀'),
              dataIndex: 'prefix',
              width: 140,
              render: (value: string | undefined, row) => (
                <Input
                  size="small"
                  value={value}
                  placeholder={t('如 Bearer ')}
                  onChange={(event) => update(row.key, { prefix: event.target.value })}
                />
              ),
            },
          ]}
        />
      </Space>
    </Drawer>
  );
}