import { useMemo, useState } from 'react';
import {
  App,
  Button,
  Divider,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Typography,
} from 'antd';
import type { Step } from '../lib/caseYaml';
import type { StepOption } from '../lib/caseYaml';
import { t } from '../i18n';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

function linesOf(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  return Object.entries(value as Record<string, unknown>)
    .map(([key, item]) => `${key}: ${typeof item === 'string' ? item : JSON.stringify(item)}`)
    .join('\n');
}

function parseLines(text: string): Record<string, string> | null {
  const result: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const index = trimmed.indexOf(':');
    if (index <= 0) continue;
    const key = trimmed.slice(0, index).trim();
    const raw = trimmed.slice(index + 1).trim();
    if (!key) continue;
    try {
      result[key] = JSON.parse(raw);
    } catch {
      result[key] = raw;
    }
  }
  return Object.keys(result).length ? result : null;
}

function captureLines(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  return Object.entries(value as Record<string, unknown>)
    .map(([key, item]) =>
      typeof item === 'string' ? `${key}: ${item}` : `${key}: ${JSON.stringify(item)}`,
    )
    .join('\n');
}

function parseCapture(text: string): Record<string, unknown> | null {
  const result: Record<string, unknown> = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const index = trimmed.indexOf(':');
    if (index <= 0) continue;
    const key = trimmed.slice(0, index).trim();
    const raw = trimmed.slice(index + 1).trim();
    if (!key) continue;
    try {
      result[key] = JSON.parse(raw);
    } catch {
      result[key] = raw;
    }
  }
  return Object.keys(result).length ? result : null;
}

export default function ApiRequestFields({
  step,
  value,
  onChange,
}: {
  step: Step;
  value: StepOption;
  onChange: (patch: Partial<StepOption>) => void;
}) {
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [headers, setHeaders] = useState('');
  const [query, setQuery] = useState('');
  const [json, setJson] = useState('');
  const [capture, setCapture] = useState('');
  const [status, setStatus] = useState<number | null>(null);

  const openEditor = () => {
    setHeaders(linesOf(value.headers !== undefined ? value.headers : step.headers));
    setQuery(linesOf(value.query !== undefined ? value.query : step.query));
    setJson(
      value.json !== undefined
        ? JSON.stringify(value.json, null, 2)
        : step.json !== undefined
          ? JSON.stringify(step.json, null, 2)
          : '',
    );
    setCapture(captureLines(value.capture !== undefined ? value.capture : step.capture));
    const expect = (value.expect !== undefined ? value.expect : step.expect) as Record<string, unknown> | null | undefined;
    setStatus(typeof expect?.status === 'number' ? expect.status : null);
    setOpen(true);
  };

  const save = () => {
    let body: unknown = null;
    if (json.trim()) {
      try {
        body = JSON.parse(json);
      } catch (error) {
        message.error(t('请求体不是合法 JSON：{reason}', { reason: String(error) }));
        return;
      }
    }
    const existingExpect = (value.expect !== undefined ? value.expect : step.expect) as
      | Record<string, unknown>
      | null
      | undefined;
    const expect = {
      ...(existingExpect || {}),
      ...(status == null ? {} : { status }),
    };
    if (status == null) delete (expect as Record<string, unknown>).status;
    onChange({
      headers: parseLines(headers),
      query: parseLines(query),
      json: body,
      expect: Object.keys(expect).length ? expect : null,
      capture: parseCapture(capture),
    });
    setOpen(false);
  };

  const urlPlaceholder = useMemo(
    () => t('请求地址，例如 /api/users/{id}'),
    [],
  );

  return (
    <>
      <div style={{ display: 'flex', gap: 6, width: '100%', marginTop: 4 }}>
        <Select
          size="small"
          style={{ width: 96, flex: 'none' }}
          value={value.method ?? step.method ?? 'GET'}
          options={METHODS.map((item) => ({ value: item, label: item }))}
          onChange={(method) => onChange({ method })}
        />
        <Input
          size="small"
          style={{ flex: 1, minWidth: 0 }}
          placeholder={urlPlaceholder}
          value={value.url ?? step.url ?? step.text}
          onChange={(event) => onChange({ url: event.target.value })}
        />
      </div>
      <Space style={{ marginTop: 6 }} wrap size={8}>
        <Button size="small" onClick={openEditor}>
          {t('请求配置')}
        </Button>
        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
          {t('Header / Query / Body / 断言 / 变量捕获')}
        </Typography.Text>
      </Space>

      <Modal
        open={open}
        width={720}
        title={t('接口请求配置')}
        onCancel={() => setOpen(false)}
        onOk={save}
        okText={t('应用')}
      >
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <div>
            <Typography.Text strong>{t('请求头')}</Typography.Text>
            <Input.TextArea
              rows={3}
              value={headers}
              onChange={(event) => setHeaders(event.target.value)}
              placeholder={'Authorization: Bearer ${{API_TOKEN}}\nContent-Type: application/json'}
            />
          </div>
          <div>
            <Typography.Text strong>{t('Query 参数')}</Typography.Text>
            <Input.TextArea
              rows={2}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={'page: 1\nsize: 20'}
            />
          </div>
          <div>
            <Typography.Text strong>{t('JSON 请求体')}</Typography.Text>
            <Input.TextArea
              rows={5}
              value={json}
              onChange={(event) => setJson(event.target.value)}
              placeholder={'{\n  "name": "test"\n}'}
            />
          </div>
          <Divider style={{ margin: '4px 0' }} />
          <Space size={10} wrap>
            <span>
              <Typography.Text strong>{t('期望状态码')}</Typography.Text>
              <InputNumber
                style={{ width: 120, marginLeft: 8 }}
                min={100}
                max={599}
                value={status}
                onChange={setStatus}
              />
            </span>
          </Space>
          <div>
            <Typography.Text strong>{t('响应变量捕获')}</Typography.Text>
            <Input.TextArea
              rows={3}
              value={capture}
              onChange={(event) => setCapture(event.target.value)}
              placeholder={'USER_ID: $.data.id\nNAME: $.data.name'}
            />
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              {t('每行一个变量，格式：变量名: JSONPath')}
            </Typography.Text>
          </div>
        </Space>
      </Modal>
    </>
  );
}