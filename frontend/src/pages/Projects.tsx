import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Space, Tag, Tooltip, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { ModalForm, PageContainer, ProFormText, ProFormTextArea } from '@ant-design/pro-components';
import { Link } from 'react-router-dom';
import { createProject, getProjects, type ProjectInput } from '../api/projects';
import { apiError } from '../api/client';
import { useActiveTeam } from '../team/TeamContext';
import QaTable from '../components/QaTable';
import ListToolbar from '../components/ListToolbar';
import { t } from '../i18n';
import { PAGE, byNumber, byText } from '../lib/table';
import type { Project } from '../api/types';

/**
 * 系统入口。之前只能「测试团队 → 系统 tab」才能点到系统，路径太深；
 * 测试团队切换在顶栏，所以这里直接展示当前测试团队的系统。
 */
export default function Projects() {
  const { message } = App.useApp();
  const { teamId } = useActiveTeam();
  const queryClient = useQueryClient();

  const { data: projects = [], isLoading, refetch, isFetching } = useQuery({
    queryKey: ['projects', teamId],
    queryFn: () => getProjects(teamId as string),
    enabled: Boolean(teamId),
  });

  const create = useMutation({
    mutationFn: (values: ProjectInput) =>
      createProject(teamId as string, { ...values, name: values.name! }),
    onSuccess: (saved) => {
      message.success(t('系统「{name}」已创建', { name: saved.name }));
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (e) => message.error(apiError(e)),
  });

  return (
    <PageContainer
      ghost
      header={{
        title: t('系统'),
        subTitle: t('功能、用例和模型配置都在系统里；顶栏可以切换测试团队'),
      }}
    >
      <ListToolbar
        onRefresh={refetch}
        refreshing={isFetching}
        actions={
          <ModalForm<ProjectInput>
            key="create"
            title={t('新建系统')}
            trigger={
              <Button type="primary" icon={<PlusOutlined />}>
                {t('新建系统')}
              </Button>
            }
            modalProps={{ destroyOnHidden: true }}
            onFinish={async (values) => {
              await create.mutateAsync(values);
              return true;
            }}
          >
            <ProFormText
              name="name"
              label={t('名称')}
              rules={[{ required: true, message: t('请输入系统名称') }]}
            />
            <ProFormText name="code" label={t('编码')} placeholder={t('可留空，例如 pansoft-demo')} />
            <ProFormText
              name="base_url"
              label={t('被测地址（Base URL）')}
              placeholder={t('用例里的 ${BASE_URL} 会替换成它')}
            />
            <ProFormTextArea name="description" label={t('描述')} fieldProps={{ rows: 2 }} />
          </ModalForm>
        }
      />

      <QaTable<Project>
        rowKey="id"
        loading={isLoading}
        dataSource={projects}
        pagination={PAGE}
        columns={[
          {
            title: t('名称'),
            dataIndex: 'name',
            sorter: byText<Project>((r) => r.name),
            render: (_, r) => <Link to={`/projects/${r.id}`}>{r.name}</Link>,
          },
          {
            title: t('编码'),
            dataIndex: 'code',
            sorter: byText<Project>((r) => r.code),
            render: (_, r) => r.code || <Typography.Text type="secondary">-</Typography.Text>,
          },
          {
            title: t('大模型'),
            width: 150,
            sorter: byNumber<Project>((r) => (r.has_model_config ? 1 : 0)),
            render: (_, r) => (
              <Space direction="vertical" size={2}>
                {r.has_model_config ? (
                  <Tag color="success">{t('已配置')}</Tag>
                ) : (
                  // 没配模型的系统跑不了任何用例，列表里要一眼能扫出来
                  <Link to={`/projects/${r.id}`}>
                    <Tag color="warning">{t('未配置')}</Tag>
                  </Link>
                )}
                {r.model_health && (
                  <Tooltip title={r.model_health.message}>
                    <Tag
                      color={
                        r.model_health.status === 'healthy'
                          ? 'green'
                          : r.model_health.status === 'unhealthy'
                            ? 'red'
                            : 'default'
                      }
                    >
                      {r.model_health.status === 'healthy'
                        ? t('模型正常')
                        : r.model_health.status === 'unhealthy'
                          ? t('模型异常')
                          : t('未检测')}
                    </Tag>
                  </Tooltip>
                )}
              </Space>
            ),
          },
          {
            title: 'Base URL',
            dataIndex: 'base_url',
            render: (_, r) => r.base_url || <Typography.Text type="secondary">-</Typography.Text>,
          },
          {
            title: t('描述'),
            dataIndex: 'description',
            render: (_, r) =>
              r.description || <Typography.Text type="secondary">-</Typography.Text>,
          },
          {
            title: t('操作'),
            width: 100,
            render: (_, r) => (
              <Space>
                <Link to={`/projects/${r.id}`}>
                  <Button size="small">{t('进入')}</Button>
                </Link>
              </Space>
            ),
          },
        ]}
      />
    </PageContainer>
  );
}