import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import dayjs from 'dayjs';
import { apiError } from '../api/client';
import {
  createUserToken,
  listUserTokens,
  revokeUserToken,
  type UserToken,
} from '../api/userTokens';
import { t } from '../i18n';

const EXPIRY_OPTIONS = [
  { value: 30, label: t('30 天') },
  { value: 90, label: t('90 天') },
  { value: 365, label: t('1 年') },
  { value: 0, label: t('永久') },
];

// 客户端「额外 Headers」里要填的 JSON，占位符是给人看的
const HEADER_TEMPLATE = '{"Authorization": "Bearer 您创建的令牌"}';

interface Props {
  open: boolean;
  onClose: () => void;
}

/**
 * 个人访问令牌：给 MCP 客户端、脚本这类长期调用方用。
 * 明文只在创建后显示一次，关掉窗口就再也拿不到（库里只存哈希）。
 */
export default function AccessTokensModal({ open, onClose }: Props) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<{ name: string; expires_in_days: number }>();
  const [created, setCreated] = useState<string | null>(null);

  const { data = [], isLoading } = useQuery({
    queryKey: ['user-tokens'],
    queryFn: listUserTokens,
    enabled: open,
  });

  const createMutation = useMutation({
    mutationFn: (v: { name: string; expires_in_days: number }) =>
      createUserToken(v.name, v.expires_in_days || null),
    onSuccess: (row) => {
      setCreated(row.token);
      form.resetFields();
      void queryClient.invalidateQueries({ queryKey: ['user-tokens'] });
    },
    onError: (e) => message.error(apiError(e)),
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => revokeUserToken(id),
    onSuccess: () => {
      message.success(t('令牌已撤销'));
      void queryClient.invalidateQueries({ queryKey: ['user-tokens'] });
    },
    onError: (e) => message.error(apiError(e)),
  });

  function close() {
    setCreated(null);
    onClose();
  }

  return (
    <Modal
      title={t('访问令牌')}
      open={open}
      onCancel={close}
      footer={<Button onClick={close}>{t('关闭')}</Button>}
      width={820}
      destroyOnClose
    >
      <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
        {t(
          '令牌代表你本人，权限和你登录网页时一致。用于 MCP 客户端、脚本等长期调用；明文只在创建后显示一次。',
        )}
      </Typography.Paragraph>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message={t('在 MCP 客户端里怎么填')}
        description={
          <Space direction="vertical" size={4} style={{ width: '100%' }}>
            <div>
              <Typography.Text type="secondary">{t('MCP 地址')}：</Typography.Text>
              <Typography.Text code copyable>
                {`${window.location.origin}/mcp`}
              </Typography.Text>
            </div>
            <div>
              <Typography.Text type="secondary">
                {t('额外 Headers（把下面的令牌换成你自己的）')}：
              </Typography.Text>
              <Typography.Text code copyable={{ text: HEADER_TEMPLATE }}>
                {HEADER_TEMPLATE}
              </Typography.Text>
            </div>
            <Typography.Text type="secondary">
              {t(
                '客户端若要求勾选「可信局域网私有 IP」才能用 HTTP，勾上即可；走令牌不依赖 OAuth 自动发现。',
              )}
            </Typography.Text>
          </Space>
        }
      />

      <Form
        form={form}
        layout="inline"
        initialValues={{ expires_in_days: 365 }}
        onFinish={(v) => createMutation.mutate(v)}
        style={{ marginBottom: 16 }}
      >
        <Form.Item
          name="name"
          rules={[{ required: true, message: t('请输入名称') }]}
          style={{ flex: 1, minWidth: 200 }}
        >
          <Input placeholder={t('名称，例如：Claude Code')} maxLength={64} />
        </Form.Item>
        <Form.Item name="expires_in_days" label={t('有效期')}>
          <Select options={EXPIRY_OPTIONS} style={{ width: 110 }} />
        </Form.Item>
        <Form.Item>
          <Button type="primary" htmlType="submit" loading={createMutation.isPending}>
            {t('新建令牌')}
          </Button>
        </Form.Item>
      </Form>

      {created && (
        <Alert
          type="success"
          showIcon
          style={{ marginBottom: 16 }}
          message={t('令牌已创建，请立即复制保存')}
          description={
            <Space direction="vertical" style={{ width: '100%' }}>
              <Typography.Text copyable={{ text: created }} code>
                {created}
              </Typography.Text>
              <div>
                <Typography.Text type="secondary">
                  {t('粘贴到客户端的「额外 Headers」里')}：
                </Typography.Text>
                <Typography.Text
                  code
                  copyable={{ text: `{"Authorization": "Bearer ${created}"}` }}
                >
                  {`{"Authorization": "Bearer ${created}"}`}
                </Typography.Text>
              </div>
              <Typography.Text type="secondary">
                {t('关闭这个窗口后就无法再查看，只能重新创建。')}
              </Typography.Text>
            </Space>
          }
        />
      )}

      <Table<UserToken>
        rowKey="id"
        size="small"
        loading={isLoading}
        dataSource={data}
        pagination={false}
        locale={{ emptyText: t('还没有令牌') }}
        columns={[
          { title: t('名称'), dataIndex: 'name' },
          {
            title: t('令牌'),
            dataIndex: 'token_prefix',
            render: (v: string) => <Typography.Text code>{v}…</Typography.Text>,
          },
          {
            title: t('失效时间'),
            dataIndex: 'expires_at',
            render: (v: string | null) => (v ? dayjs(v).format('YYYY-MM-DD HH:mm') : t('永久')),
          },
          {
            title: t('最后使用'),
            dataIndex: 'last_used_at',
            render: (v: string | null) => (v ? dayjs(v).format('YYYY-MM-DD HH:mm') : '—'),
          },
          {
            title: t('状态'),
            dataIndex: 'revoked_at',
            render: (v: string | null, row) => {
              if (v) return <Tag>{t('已撤销')}</Tag>;
              if (row.expires_at && dayjs(row.expires_at).isBefore(dayjs())) {
                return <Tag color="orange">{t('已过期')}</Tag>;
              }
              return <Tag color="green">{t('有效')}</Tag>;
            },
          },
          {
            title: '',
            width: 80,
            render: (_: unknown, row) =>
              row.revoked_at ? null : (
                <Popconfirm
                  title={t('撤销后使用该令牌的客户端会立刻失效，确定？')}
                  onConfirm={() => revokeMutation.mutate(row.id)}
                >
                  <Button type="link" danger size="small">
                    {t('撤销')}
                  </Button>
                </Popconfirm>
              ),
          },
        ]}
      />
    </Modal>
  );
}