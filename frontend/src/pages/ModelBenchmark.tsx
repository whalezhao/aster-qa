import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Input,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  CheckCircleFilled,
  CloseCircleFilled,
  ExclamationCircleFilled,
  MinusCircleOutlined,
} from '@ant-design/icons';
import { PageContainer } from '@ant-design/pro-components';
import { useQuery } from '@tanstack/react-query';
import {
  fmtAccuracy,
  loadBenchmarkChartSvg,
  loadBenchmarkData,
  type BenchmarkCell,
  type BenchmarkData,
  type BenchmarkModel,
  type BenchmarkResult,
  type BenchmarkTestcase,
} from '../lib/benchmark';
import { fmtDuration, fmtTokens } from '../lib/format';
import { t } from '../i18n';

const CELL_META: Record<
  BenchmarkCell,
  { icon: ReactNode; label: string; color: string }
> = {
  passed: {
    icon: <CheckCircleFilled />,
    label: '通过',
    color: '#22B07D',
  },
  failed: {
    icon: <CloseCircleFilled />,
    label: '失败',
    color: '#E85C5C',
  },
  error: {
    icon: <ExclamationCircleFilled />,
    label: '执行错误',
    color: '#F5A33C',
  },
  missing: {
    icon: <MinusCircleOutlined />,
    label: '无结果',
    color: '#8C8C8C',
  },
};

interface MatrixRow {
  key: string;
  name: string;
  passed: number;
  status: string;
  cellsByName: Record<string, BenchmarkCell>;
}

export default function ModelBenchmark() {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['grounding-benchmark'],
    queryFn: loadBenchmarkData,
    staleTime: Infinity,
  });

  if (isLoading) {
    return (
      <PageContainer ghost header={{ title: t('模型评测报告') }}>
        <Card loading />
      </PageContainer>
    );
  }
  if (isError || !data) {
    return (
      <PageContainer ghost header={{ title: t('模型评测报告') }}>
        <Alert
          type="error"
          showIcon
          message={t('评测数据加载失败')}
          description={String(error)}
        />
      </PageContainer>
    );
  }
  return <BenchmarkReport data={data} />;
}

function BenchmarkReport({ data }: { data: BenchmarkData }) {
  const modelIndex = useMemo(() => {
    const map = new Map<string, number>();
    data.models.forEach((m, i) => map.set(m.model, i));
    return map;
  }, [data]);

  const modelByName = useMemo(
    () => new Map(data.models.map((m) => [m.model, m])),
    [data],
  );

  const cellByTest = useMemo(() => {
    const map = new Map<string, Map<string, BenchmarkCell>>();
    data.matrix.rows.forEach((row) => {
      map.set(
        row.name,
        new Map(data.matrix.models.map((model, i) => [model, row.cells[i]])),
      );
    });
    return map;
  }, [data]);

  const resultsByTest = useMemo(() => {
    const map = new Map<number, Map<number, BenchmarkResult>>();
    data.results.forEach((row) => {
      let inner = map.get(row[0]);
      if (!inner) {
        inner = new Map();
        map.set(row[0], inner);
      }
      inner.set(row[1], row);
    });
    return map;
  }, [data]);

  const [activeFamilies, setActiveFamilies] = useState<string[]>([]);
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [matrixFilter, setMatrixFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [activeTest, setActiveTest] = useState<BenchmarkTestcase | null>(null);

  const visibleModels = useMemo(() => {
    const familyOk = (family: string) =>
      activeFamilies.length === 0 || activeFamilies.includes(family);
    const nameOk = (name: string) =>
      selectedModels.length === 0 || selectedModels.includes(name);
    return data.models
      .filter((m) => familyOk(m.family) && nameOk(m.model))
      .sort((a, b) => b.accuracy - a.accuracy);
  }, [data, activeFamilies, selectedModels]);

  const visibleNames = useMemo(
    () => new Set(visibleModels.map((m) => m.model)),
    [visibleModels],
  );

  const balanceByModel = useMemo(
    () =>
      new Map(data.chart.scatter.points.map((point) => [point.model, point.balance])),
    [data],
  );

  const matrixRows: MatrixRow[] = useMemo(
    () =>
      data.matrix.rows.map((row) => ({
        key: row.name,
        name: row.name,
        passed: row.passed,
        status: row.status,
        cellsByName: Object.fromEntries(
          data.matrix.models.map((model, i) => [model, row.cells[i]]),
        ),
      })),
    [data],
  );

  const filteredRows = useMemo(() => {
    const matches = (row: MatrixRow) => {
      switch (matrixFilter) {
        case 'all-passed':
          return row.status === 'all-passed';
        case 'all-failed':
          return row.status === 'all-failed';
        case 'incomplete':
          return Object.values(row.cellsByName).some(
            (cell) => cell === 'missing' || cell === 'error',
          );
        default:
          return true;
      }
    };
    const keyword = search.trim().toLowerCase();
    return matrixRows.filter((row) => {
      if (!matches(row)) return false;
      if (!keyword) return true;
      const test = data.testcases.find((item) => item.name === row.name);
      const text = `${row.name} ${test?.instruction.zh ?? ''} ${
        test?.instruction.en ?? ''
      }`.toLowerCase();
      return text.includes(keyword);
    });
  }, [matrixRows, matrixFilter, search, data]);

  const searchedRows = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return matrixRows;
    return matrixRows.filter((row) => {
      const test = data.testcases.find((item) => item.name === row.name);
      const text = `${row.name} ${test?.instruction.zh ?? ''} ${
        test?.instruction.en ?? ''
      }`.toLowerCase();
      return text.includes(keyword);
    });
  }, [matrixRows, search, data]);

  const overview = (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Row gutter={16}>
        <Col xs={12} md={6} xl={4}>
          <Card size="small">
            <Statistic title={t('参评模型')} value={data.models.length} />
          </Card>
        </Col>
        <Col xs={12} md={6} xl={4}>
          <Card size="small">
            <Statistic title={t('测试用例')} value={data.testcases.length} />
          </Card>
        </Col>
        <Col xs={12} md={6} xl={4}>
          <Card size="small">
            <Statistic title={t('评测次数')} value={data.results.length} />
          </Card>
        </Col>
        <Col xs={12} md={6} xl={4}>
          <Card size="small">
            <Statistic
              title={t('准确率中位数')}
              value={fmtAccuracy(data.chart.scatter.accuracyP50)}
            />
          </Card>
        </Col>
        <Col xs={12} md={6} xl={4}>
          <Card size="small">
            <Statistic
              title={t('准确率标准差')}
              value={data.matrix.accuracyDeviation.toFixed(2)}
              suffix="pp"
            />
          </Card>
        </Col>
        <Col xs={12} md={6} xl={4}>
          <Card size="small">
            <Statistic
              title={t('性能中位数')}
              value={data.chart.scatter.performanceP50.toFixed(2)}
              suffix="s"
            />
          </Card>
        </Col>
      </Row>

      <Card size="small">
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Space wrap size={8}>
            <Typography.Text type="secondary">{t('厂商')}</Typography.Text>
            <Button
              size="small"
              type={activeFamilies.length === 0 ? 'primary' : 'default'}
              onClick={() => setActiveFamilies([])}
            >
              {t('全部')}
            </Button>
            {data.chart.families.map((family) => {
              const active = activeFamilies.includes(family);
              return (
                <Button
                  key={family}
                  size="small"
                  type={active ? 'primary' : 'default'}
                  onClick={() =>
                    setActiveFamilies((prev) =>
                      prev.includes(family)
                        ? prev.filter((item) => item !== family)
                        : [...prev, family],
                    )
                  }
                >
                  <span
                    style={{
                      display: 'inline-block',
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      marginRight: 6,
                      background: data.families[family]?.color ?? '#8C8C8C',
                    }}
                  />
                  {family}
                </Button>
              );
            })}
          </Space>
          <Space wrap size={8}>
            <Typography.Text type="secondary">{t('模型')}</Typography.Text>
            <Select
              mode="multiple"
              allowClear
              showSearch
              optionFilterProp="label"
              style={{ minWidth: 320, maxWidth: 680 }}
              placeholder={t('全部模型')}
              value={selectedModels}
              onChange={setSelectedModels}
              options={data.models
                .slice()
                .sort((a, b) => b.accuracy - a.accuracy)
                .map((m) => ({
                  value: m.model,
                  label: `${m.model}（${m.family}）`,
                }))}
            />
            <Typography.Text type="secondary">
              {t('已选 {n} / {total} 个模型', {
                n: visibleModels.length,
                total: data.models.length,
              })}
            </Typography.Text>
          </Space>
        </Space>
      </Card>

      <Card size="small" title={t('性能与准确率')}>
        <BenchmarkChart
          data={data}
          activeFamilies={activeFamilies}
          selectedModels={selectedModels}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {t(
            '横轴是报告口径的性能（按模型吞吐估算的每用例秒数，越左越快），纵轴是元素命中准确率；图表与下方的明细表、用例矩阵共用厂商 / 模型筛选。',
          )}
        </Typography.Text>
      </Card>

      <Card size="small" title={t('模型性能明细')}>
        <Table<BenchmarkModel>
          size="small"
          rowKey="model"
          dataSource={visibleModels}
          pagination={false}
          scroll={{ x: 'max-content', y: 520 }}
          columns={[
            {
              title: t('模型'),
              dataIndex: 'model',
              width: 220,
              fixed: 'left',
              render: (value: string, row) => (
                <div>
                  <Space size={6}>
                    <span
                      style={{
                        display: 'inline-block',
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        flex: '0 0 auto',
                        background: row.color,
                      }}
                    />
                    <Typography.Text strong style={{ whiteSpace: 'nowrap' }}>
                      {value}
                    </Typography.Text>
                  </Space>
                  <Typography.Text
                    type="secondary"
                    style={{ display: 'block', fontSize: 11 }}
                  >
                    {row.modelId}
                  </Typography.Text>
                  <Typography.Text
                    type="secondary"
                    style={{
                      display: 'block',
                      fontSize: 10,
                      lineHeight: 1.4,
                      whiteSpace: 'normal',
                    }}
                  >
                    {formatRange(row.startTimeRange)}
                  </Typography.Text>
                </div>
              ),
            },
            {
              title: t('准确率'),
              dataIndex: 'accuracy',
              width: 120,
              align: 'center',
              sorter: (a, b) => a.accuracy - b.accuracy,
              render: (value: number, row) => (
                <div>
                  <Typography.Text strong>{fmtAccuracy(value)}</Typography.Text>
                  <Typography.Text
                    type="secondary"
                    style={{ display: 'block', fontSize: 11 }}
                  >
                    {t('{passed}/{total} 正确', {
                      passed: row.passed,
                      total: row.count,
                    })}
                  </Typography.Text>
                  {row.errors > 0 && (
                    <Typography.Text
                      type="secondary"
                      style={{ display: 'block', fontSize: 11 }}
                    >
                      {t('{n} 个错误', { n: row.errors })}
                    </Typography.Text>
                  )}
                </div>
              ),
            },
            {
              title: t('性能'),
              dataIndex: 'performance',
              width: 120,
              align: 'center',
              sorter: (a, b) => a.performance.average - b.performance.average,
              render: (_v, row) => (
                <div>
                  <Typography.Text strong>
                    {row.performance.average.toFixed(2)} s
                  </Typography.Text>
                  <Typography.Text
                    type="secondary"
                    style={{ display: 'block', fontSize: 11 }}
                  >
                    {t('{valid}/{total} 有效结果', {
                      valid: row.performance.count,
                      total: row.count,
                    })}
                  </Typography.Text>
                </div>
              ),
            },
            {
              title: t('经济性'),
              dataIndex: 'economy',
              width: 140,
              align: 'center',
              sorter: (a, b) => a.economy - b.economy,
              render: (_v, row) => (
                <div>
                  <Typography.Text strong>
                    {Math.round(row.economy).toLocaleString()} 用例 / $1
                  </Typography.Text>
                  <Typography.Text
                    type="secondary"
                    style={{ display: 'block', fontSize: 11 }}
                  >
                    {t('{valid}/{total} 有效结果', {
                      valid: row.economyCount,
                      total: row.count,
                    })}
                  </Typography.Text>
                </div>
              ),
            },
            {
              title: t('平衡分'),
              width: 80,
              align: 'center',
              render: (_v, row) =>
                balanceByModel.get(row.model)?.toFixed(1) ?? '-',
            },
            {
              title: t('平均总 Tokens'),
              width: 140,
              align: 'center',
              sorter: (a, b) => a.totalTokens.average - b.totalTokens.average,
              render: (_v, row) => (
                <div>
                  <Typography.Text strong>
                    {Math.round(row.totalTokens.average).toLocaleString()}
                  </Typography.Text>
                  <Typography.Text
                    type="secondary"
                    style={{ display: 'block', fontSize: 11 }}
                  >
                    {t('{complete} 完整 · {partial} 部分 · {missing} 缺失', {
                      complete: row.usage.complete,
                      partial: row.usage.partial,
                      missing: row.usage.missing,
                    })}
                  </Typography.Text>
                </div>
              ),
            },
            {
              title: t('平均输入 Tokens'),
              width: 120,
              align: 'center',
              sorter: (a, b) => a.inputTokens.average - b.inputTokens.average,
              render: (_v, row) => (
                <div>
                  <Typography.Text strong>
                    {Math.round(row.inputTokens.average).toLocaleString()}
                  </Typography.Text>
                  <Typography.Text
                    type="secondary"
                    style={{ display: 'block', fontSize: 11 }}
                  >
                    {t('{valid}/{total} 有效结果', {
                      valid: row.inputTokens.count,
                      total: row.count,
                    })}
                  </Typography.Text>
                </div>
              ),
            },
            {
              title: t('平均输出 Tokens'),
              width: 120,
              align: 'center',
              sorter: (a, b) => a.outputTokens.average - b.outputTokens.average,
              render: (_v, row) => (
                <Typography.Text strong>
                  {Math.round(row.outputTokens.average).toLocaleString()}
                </Typography.Text>
              ),
            },
            {
              title: t('实测耗时'),
              width: 100,
              align: 'center',
              sorter: (a, b) => a.duration.average - b.duration.average,
              render: (_v, row) => (
                <Typography.Text strong>
                  {(row.duration.average / 1000).toFixed(2)} s
                </Typography.Text>
              ),
            },
            {
              title: t('参考'),
              width: 90,
              align: 'center',
              render: (_v, row) =>
                row.reference?.url ? (
                  <a href={row.reference.url} target="_blank" rel="noreferrer">
                    {row.reference.source ?? t('链接')}
                  </a>
                ) : (
                  '-'
                ),
            },
          ]}
        />
      </Card>

      <Card
        size="small"
        title={t('测试用例矩阵')}
        extra={
          <Space wrap>
            <Input.Search
              allowClear
              placeholder={t('搜索用例 / 指令')}
              style={{ width: 220 }}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <Segmented
              value={matrixFilter}
              onChange={(value) => setMatrixFilter(String(value))}
              options={[
                {
                  label: t('全部 ({n})', { n: data.matrix.counts.all ?? 0 }),
                  value: 'all',
                },
                {
                  label: t('全通过 ({n})', {
                    n: data.matrix.counts['all-passed'] ?? 0,
                  }),
                  value: 'all-passed',
                },
                {
                  label: t('全失败 ({n})', {
                    n: data.matrix.counts['all-failed'] ?? 0,
                  }),
                  value: 'all-failed',
                },
                {
                  label: t('有不完整 ({n})', {
                    n: data.matrix.counts.incomplete ?? 0,
                  }),
                  value: 'incomplete',
                },
              ]}
            />
          </Space>
        }
      >
        <Space size={16} wrap style={{ marginBottom: 8 }}>
          {Object.entries(CELL_META).map(([key, meta]) => (
            <Space key={key} size={4}>
              <span style={{ color: meta.color }}>{meta.icon}</span>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t(meta.label)}
              </Typography.Text>
            </Space>
          ))}
        </Space>
        <Table<MatrixRow>
          size="small"
          rowKey="key"
          dataSource={filteredRows}
          pagination={{
            defaultPageSize: 20,
            showSizeChanger: true,
            showTotal: (total) => t('共 {n} 条', { n: total }),
          }}
          scroll={{ x: 'max-content', y: 560 }}
          columns={[
            {
              title: t('测试用例'),
              dataIndex: 'name',
              fixed: 'left',
              width: 132,
              render: (value: string) => (
                <Tooltip title={t('点击查看用例详情')}>
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: 0 }}
                    onClick={() => openTestByName(data, value, setActiveTest)}
                  >
                    {value}
                  </Button>
                </Tooltip>
              ),
            },
            ...data.matrix.models
              .filter((model) => visibleNames.has(model))
              .map((model) => ({
                title: (
                  <Tooltip title={model}>
                    <span style={{ writingMode: 'vertical-rl', fontSize: 11 }}>
                      {model}
                    </span>
                  </Tooltip>
                ),
                dataIndex: model,
                key: model,
                width: 30,
                align: 'center' as const,
                render: (_value: unknown, row: MatrixRow) => {
                  const cell = row.cellsByName[model] ?? 'missing';
                  return renderCell(cell, `${row.name} · ${model}`, () =>
                    openTestByName(data, row.name, setActiveTest),
                  );
                },
              })),
            {
              title: t('通过'),
              dataIndex: 'passed',
              fixed: 'right',
              width: 64,
              align: 'center',
              render: (value: number) => `${value}/${visibleModels.length}`,
            },
          ]}
        />
      </Card>
    </Space>
  );

  const testcaseTab = (
    <Card
      size="small"
      title={t('测试用例')}
      extra={
        <Input.Search
          allowClear
          placeholder={t('搜索用例 / 指令')}
          style={{ width: 220 }}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      }
      styles={{ body: { padding: 0 } }}
    >
      <Table<MatrixRow>
        size="small"
        rowKey="key"
        dataSource={searchedRows}
        pagination={{
          defaultPageSize: 20,
          showSizeChanger: true,
          showTotal: (total) => t('共 {n} 条', { n: total }),
        }}
        onRow={(row) => ({
          onClick: () => openTestByName(data, row.name, setActiveTest),
          style: { cursor: 'pointer' },
        })}
        columns={[
          { title: t('测试用例'), dataIndex: 'name', width: 150 },
          {
            title: t('平台'),
            width: 90,
            render: (_v, row) =>
              data.testcases.find((item) => item.name === row.name)?.platform,
          },
          {
            title: t('分类'),
            width: 110,
            render: (_v, row) =>
              data.testcases.find((item) => item.name === row.name)?.category
                .item,
          },
          {
            title: t('指令'),
            render: (_v, row) => {
              const test = data.testcases.find(
                (item) => item.name === row.name,
              );
              return test?.instruction.zh || test?.instruction.en || '-';
            },
          },
          {
            title: t('通过 / 模型数'),
            width: 120,
            align: 'right',
            render: (_v, row) => `${row.passed}/${data.matrix.models.length}`,
          },
        ]}
      />
    </Card>
  );

  return (
    <PageContainer
      ghost
      header={{
        title: t('模型评测报告'),
        subTitle: t('视觉定位基准评测 · 评测 {id}', {
          id: data.evaluationId,
        }),
      }}
    >
      <Tabs
        items={[
          { key: 'overview', label: t('概览'), children: overview },
          { key: 'testcases', label: t('测试用例'), children: testcaseTab },
        ]}
      />
      <TestCaseDrawer
        data={data}
        testcase={activeTest}
        onClose={() => setActiveTest(null)}
        modelIndex={modelIndex}
        modelByName={modelByName}
        resultsByTest={resultsByTest}
        cellByTest={cellByTest}
      />
    </PageContainer>
  );
}

function BenchmarkChart({
  data,
  activeFamilies,
  selectedModels,
}: {
  data: BenchmarkData;
  activeFamilies: string[];
  selectedModels: string[];
}) {
  const { data: markup, isError, error } = useQuery({
    queryKey: ['benchmark-chart-svg'],
    queryFn: loadBenchmarkChartSvg,
    staleTime: Infinity,
  });
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (markup && ref.current) ref.current.innerHTML = markup;
  }, [markup]);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const families = new Map(data.models.map((m) => [m.model, m.family]));
    root.querySelectorAll('a[data-model]').forEach((node) => {
      const model = node.getAttribute('data-model') ?? '';
      const family = families.get(model) ?? '';
      const matched =
        (activeFamilies.length === 0 || activeFamilies.includes(family)) &&
        (selectedModels.length === 0 || selectedModels.includes(model));
      node.setAttribute('data-matches-filters', matched ? 'true' : 'false');
      (node as SVGElement).style.display = matched ? '' : 'none';
    });
  }, [data, activeFamilies, selectedModels, markup]);

  if (isError) {
    return <Alert type="error" showIcon message={String(error)} />;
  }
  return <div ref={ref} style={{ minHeight: 320 }} />;
}

function formatRange(range: [number, number] | null | undefined): string {
  if (!range) return '-';
  const [start, end] = range;
  const fmt = (ms: number) => {
    const d = new Date(ms);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(
      d.getHours(),
    )}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  };
  return `${fmt(start)} ~ ${fmt(end)}`;
}

function openTestByName(
  data: BenchmarkData,
  name: string,
  setActive: (testcase: BenchmarkTestcase) => void,
) {
  const test = data.testcases.find((item) => item.name === name);
  if (test) setActive(test);
}

function renderCell(
  cell: BenchmarkCell,
  title: string,
  onClick: () => void,
): ReactNode {
  const meta = CELL_META[cell] ?? CELL_META.missing;
  return (
    <Tooltip title={`${title} · ${t(meta.label)}`}>
      <span
        style={{ color: meta.color, cursor: 'pointer' }}
        onClick={(event) => {
          event.stopPropagation();
          onClick();
        }}
      >
        {meta.icon}
      </span>
    </Tooltip>
  );
}

interface DrawerRow {
  key: string;
  model: string;
  family: string;
  cell: BenchmarkCell;
  ms: number | null;
  tokens: number | null;
  center: string;
}

function TestCaseDrawer({
  data,
  testcase,
  onClose,
  modelIndex,
  modelByName,
  resultsByTest,
  cellByTest,
}: {
  data: BenchmarkData;
  testcase: BenchmarkTestcase | null;
  onClose: () => void;
  modelIndex: Map<string, number>;
  modelByName: Map<string, BenchmarkModel>;
  resultsByTest: Map<number, Map<number, BenchmarkResult>>;
  cellByTest: Map<string, Map<string, BenchmarkCell>>;
}) {
  const testIndex = testcase
    ? data.testcases.findIndex((item) => item.name === testcase.name)
    : -1;
  const results = testIndex >= 0 ? resultsByTest.get(testIndex) : undefined;

  const rows: DrawerRow[] = data.models
    .slice()
    .sort((a, b) => b.accuracy - a.accuracy)
    .map((model) => {
      const result = results?.get(modelIndex.get(model.model) ?? -1);
      const cell = testcase
        ? cellByTest.get(testcase.name)?.get(model.model)
        : undefined;
      return {
        key: model.model,
        model: model.model,
        family: model.family,
        cell:
          cell ??
          (result
            ? result[2] === 1
              ? 'passed'
              : result[2] === 0
                ? 'failed'
                : 'missing'
            : 'missing'),
        ms: result?.[3] ?? null,
        tokens: result?.[4] ?? null,
        center: result && result[5] != null ? `${result[5]}, ${result[6]}` : '-',
      };
    });

  return (
    <Drawer
      open={Boolean(testcase)}
      onClose={onClose}
      width={760}
      title={testcase ? `${testcase.name} · ${testcase.platform}` : ''}
    >
      {testcase && (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Descriptions size="small" column={1} bordered>
            <Descriptions.Item label={t('指令（中文）')}>
              {testcase.instruction.zh || '-'}
            </Descriptions.Item>
            <Descriptions.Item label={t('指令（英文）')}>
              {testcase.instruction.en || '-'}
            </Descriptions.Item>
            <Descriptions.Item label={t('分类')}>
              <Tag>{testcase.category.item}</Tag>
              <Typography.Text type="secondary" style={{ marginLeft: 8 }}>
                {testcase.category.reason}
              </Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label={t('期望区域')}>
              <Typography.Text code>
                {testcase.groundTruth.join(', ')}
              </Typography.Text>
              <Typography.Text type="secondary" style={{ marginLeft: 8 }}>
                {t('（上、右、下、左，物理像素）')}
              </Typography.Text>
            </Descriptions.Item>
          </Descriptions>

          <Card
            size="small"
            title={t('各模型结果')}
            styles={{ body: { padding: 0 } }}
          >
            <Table<DrawerRow>
              size="small"
              rowKey="key"
              dataSource={rows}
              pagination={false}
              scroll={{ y: 420 }}
              columns={[
                {
                  title: t('模型'),
                  dataIndex: 'model',
                  render: (value: string) => (
                    <Space size={6}>
                      <span
                        style={{
                          display: 'inline-block',
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: modelByName.get(value)?.color ?? '#8C8C8C',
                        }}
                      />
                      {value}
                    </Space>
                  ),
                },
                { title: t('厂商'), dataIndex: 'family', width: 92 },
                {
                  title: t('结果'),
                  dataIndex: 'cell',
                  width: 96,
                  render: (value: BenchmarkCell) => {
                    const meta = CELL_META[value] ?? CELL_META.missing;
                    return (
                      <Space size={4} style={{ color: meta.color }}>
                        {meta.icon}
                        {t(meta.label)}
                      </Space>
                    );
                  },
                },
                {
                  title: t('实测耗时'),
                  dataIndex: 'ms',
                  width: 96,
                  align: 'right',
                  render: (value: number | null) => fmtDuration(value),
                },
                {
                  title: t('Tokens'),
                  dataIndex: 'tokens',
                  width: 84,
                  align: 'right',
                  render: (value: number | null) => fmtTokens(value),
                },
                {
                  title: t('预测点'),
                  dataIndex: 'center',
                  width: 92,
                  align: 'right',
                },
              ]}
            />
          </Card>
        </Space>
      )}
    </Drawer>
  );
}