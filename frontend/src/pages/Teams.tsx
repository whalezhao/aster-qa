import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Popconfirm, Space, Typography, theme } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { ModalForm, PageContainer, ProFormText, ProFormTextArea } from '@ant-design/pro-components';
import { createTeam, deleteTeam, getTeams, updateTeam, type TeamInput } from '../api/teams';
import { apiError } from '../api/client';
import { PAGE, byText } from '../lib/table';
import { t } from '../i18n';
import type { Team } from '../api/types';
import QaTable from '../components/QaTable';
import ListToolbar from '../components/ListToolbar';
import TeamMark, { TEAM_ICONS } from '../components/TeamMark';

const iconButtonStyle = {
  width: 42,
  height: 42,
  border: '2px solid transparent',
  borderRadius: 10,
  background: 'transparent',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 0,
} as const;

export default function Teams() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Team | null>(null);
  const [logo, setLogo] = useState<string | null>(null);
  const { token } = theme.useToken();

  const { data: teams = [], isLoading, refetch, isFetching } = useQuery({ queryKey: ['teams'], queryFn: getTeams });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['teams'] });

  const saveMutation = useMutation({
    mutationFn: (values: TeamInput) =>
      editing ? updateTeam(editing.id, values) : createTeam({ ...values, name: values.name! }),
    onSuccess: () => {
      message.success(editing ? t('测试团队已更新') : t('测试团队已创建'));
      setOpen(false);
      invalidate();
    },
    onError: (e) => message.error(apiError(e)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteTeam(id),
    onSuccess: () => {
      message.success(t('测试团队已删除'));
      invalidate();
    },
    onError: (e) => message.error(apiError(e)),
  });

  function openCreate() {
    setEditing(null);
    setOpen(true);
  }

  function openEdit(team: Team) {
    setEditing(team);
    setOpen(true);
  }

  return (
    <PageContainer
      ghost
      header={{
        title: t('测试团队'),
        subTitle: t('删除测试团队需要拥有者（owner）权限'),
      }}
    >
      <ListToolbar
        onRefresh={refetch}
        refreshing={isFetching}
        actions={
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            {t('新建测试团队')}
          </Button>
        }
      />

      <QaTable<Team>
        rowKey="id"
        loading={isLoading}
        dataSource={teams}
        pagination={PAGE}
        columns={[
          {
            // 没设图标就显示团队名首字母，所以这列不需要空的兜底
            title: t('图标'),
            dataIndex: 'logo',
            width: 72,
            align: 'center',
            render: (_, record) => <TeamMark logo={record.logo} name={record.name} size={26} />,
          },
          {
            title: t('名称'),
            dataIndex: 'name',
            sorter: byText<Team>((r) => r.name),
            render: (_, record) => <Link to={`/teams/${record.id}`}>{record.name}</Link>,
          },
          {
            title: t('描述'),
            dataIndex: 'description',
            sorter: byText<Team>((r) => r.description),
            render: (_, record) =>
              record.description || <Typography.Text type="secondary">-</Typography.Text>,
          },
          {
            title: t('操作'),
            width: 160,
            render: (_, record) => (
              <Space>
                <Button size="small" onClick={() => openEdit(record)}>
                  {t('编辑')}
                </Button>
                <Popconfirm
                  title={t('确定删除该测试团队？')}
                  description={t('删除后不可恢复。')}
                  onConfirm={() => deleteMutation.mutate(record.id)}
                >
                  <Button size="small" danger>
                    {t('删除')}
                  </Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />

      <ModalForm<TeamInput>
        title={editing ? t('编辑测试团队') : t('新建测试团队')}
        open={open}
        modalProps={{ destroyOnHidden: true }}
        initialValues={
          editing
            ? { name: editing.name, description: editing.description ?? undefined }
            : undefined
        }
        onOpenChange={(v) => {
          setOpen(v);
          if (v) setLogo(editing?.logo ?? null);
        }}
        onFinish={async (values) => {
          await saveMutation.mutateAsync({ ...values, logo });
          return true;
        }}
      >
        <Form.Item label={t('团队图标')}>
          <Space wrap>
            <button
              type="button"
              onClick={() => setLogo(null)}
              title={t('不用图标（显示首字母）')}
              style={{
                ...iconButtonStyle,
                border: `2px solid ${logo === null ? token.colorPrimary : token.colorBorderSecondary}`,
                fontWeight: 600,
              }}
            >
              {(editing?.name ?? '?').slice(0, 1).toUpperCase()}
            </button>
            {TEAM_ICONS.map((icon) => (
              <button
                key={icon.key}
                type="button"
                onClick={() => setLogo(icon.key)}
                title={icon.key}
                style={{
                  ...iconButtonStyle,
                  border: `2px solid ${logo === icon.key ? token.colorPrimary : 'transparent'}`,
                }}
              >
                <TeamMark logo={icon.key} size={34} />
              </button>
            ))}
          </Space>
        </Form.Item>
        <ProFormText
          name="name"
          label={t('名称')}
          rules={[{ required: true, message: t('请输入测试团队名称') }]}
        />
        <ProFormTextArea name="description" label={t('描述')} fieldProps={{ rows: 3 }} />
      </ModalForm>
    </PageContainer>
  );
}
