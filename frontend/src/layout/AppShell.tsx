import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Dropdown, Form, Input, Modal, Space, theme } from 'antd';
import { ProLayout } from '@ant-design/pro-components';
import {
  AppstoreOutlined,
  BarChartOutlined,
  CheckOutlined,
  ClusterOutlined,
  DashboardOutlined,
  DesktopOutlined,
  DownOutlined,
  FileSearchOutlined,
  MoonOutlined,
  PlayCircleOutlined,
  ImportOutlined,
  ProfileOutlined,
  SunOutlined,
  TeamOutlined,
  UpOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { getTeams } from '../api/teams';
import { changePassword } from '../api/auth';
import { apiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { getActiveTeamId, setActiveTeamId } from '../storage';
import { TeamProvider } from '../team/TeamContext';
import { useTheme } from '../theme/ThemeContext';
import UserAvatar from '../components/UserAvatar';
import TeamMark from '../components/TeamMark';
import ReleaseNotesButton from '../components/ReleaseNotesButton';
import AccessTokensModal from '../components/AccessTokensModal';
import LocaleSwitch from '../i18n/LocaleSwitch';
import { getLocale, t } from '../i18n';

const TITLE = 'Aster QA';

// 菜单要复数（Systems / Test tasks），而正文里的「系统」是单数表头，故单独一张表
const NAV_EN: Record<string, string> = {
  工作台: 'Dashboard',
  系统: 'Systems',
  功能: 'Features',
  测试任务: 'Test tasks',
  执行记录: 'Executions',
  统计: 'Stats',
  导入任务: 'Import jobs',
  测试团队: 'Test teams',
  人员: 'Users',
  执行器: 'Runners',
  调试器: 'Debuggers',
  测试资产: 'Test assets',
  测试执行: 'Test execution',
  数据洞察: 'Insights',
  团队管理: 'Organization',
};

// 入口顺序按使用频率：干活（系统/任务/执行）在前，组织和配置（测试团队/人员）在后
const menuRoutes = [
  { path: '/', name: '工作台', icon: <DashboardOutlined /> },
  { path: '/projects', name: '系统', icon: <AppstoreOutlined /> },
  { path: '/features', name: '功能', icon: <ProfileOutlined /> },
  { path: '/tasks', name: '测试任务', icon: <FileSearchOutlined /> },
  { path: '/executions', name: '执行记录', icon: <PlayCircleOutlined /> },
  { path: '/stats', name: '统计', icon: <BarChartOutlined /> },
  { path: '/teams', name: '测试团队', icon: <TeamOutlined /> },
  { path: '/users', name: '人员', icon: <UserOutlined /> },
  { path: '/imports', name: '导入任务', icon: <ImportOutlined /> },
];

/** 详情页（/teams/:id、/runs/:id …）也要让父菜单保持高亮。 */
// 切换测试团队后，详情页里的数据不属于新团队，回到对应列表重新选择
const DETAIL_REDIRECTS: Array<[RegExp, string]> = [
  [/^\/projects\/[^/]+/, '/projects'],
  [/^\/features\/[^/]+/, '/features'],
  [/^\/cases\//, '/features'],
  [/^\/tasks\/[^/]+/, '/tasks'],
  [/^\/executions\/[^/]+/, '/executions'],
  [/^\/runs\//, '/executions'],
  [/^\/teams\/[^/]+/, '/teams'],
];

const MENU_PREFIXES = [
  '/projects',
  '/features',
  '/teams',
  '/users',
  '/tasks',
  '/executions',
  '/runs',
  '/stats',
  '/imports',
  '/workers',
  '/debuggers',
  '/benchmark',
  '/release-notes',
];

/**
 * 应用外壳：Ant Design Pro 的 ProLayout（浅色侧栏 + 顶栏），
 * 菜单/折叠/响应式都由 Pro 提供，这里只补三件事：测试团队切换、主题切换、用户菜单。
 */
export default function AppShell() {
  const { user, logout } = useAuth();
  const { message } = App.useApp();
  const { isDark, toggle } = useTheme();
  const { token } = theme.useToken();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data: teams = [] } = useQuery({ queryKey: ['teams'], queryFn: getTeams });
  const switcherRef = useRef<HTMLButtonElement>(null);
  const [menuWidth, setMenuWidth] = useState(0);
  const [activeTeam, setActiveTeam] = useState<string | null>(getActiveTeamId());
  const [pwdOpen, setPwdOpen] = useState(false);
  const [tokensOpen, setTokensOpen] = useState(false);
  const [form] = Form.useForm<{ old_password: string; new_password: string }>();

  // 首次进入或当前测试团队失效时，落到第一个测试团队
  useEffect(() => {
    if (teams.length === 0) return;
    if (!activeTeam || !teams.some((t) => t.id === activeTeam)) {
      const first = teams[0].id;
      setActiveTeam(first);
      setActiveTeamId(first);
    }
  }, [teams, activeTeam]);

  function onSwitchTeam(id: string | null) {
    if (!id) return;
    setActiveTeam(id);
    setActiveTeamId(id);
    // 切测试团队只换数据范围，不把人踢到测试团队页；详情页先回到列表，避免残留旧团队数据
    queryClient.invalidateQueries();
    const redirect = DETAIL_REDIRECTS.find(([pattern]) =>
      pattern.test(location.pathname),
    );
    if (redirect) navigate(redirect[1]);
  }

  const pwdMutation = useMutation({
    mutationFn: (v: { old_password: string; new_password: string }) =>
      changePassword(v.old_password, v.new_password),
    onSuccess: () => {
      message.success(t('密码修改成功，请重新登录'));
      setPwdOpen(false);
      form.resetFields();
      void logout();
    },
    onError: (e) => message.error(apiError(e)),
  });

  const activePath = MENU_PREFIXES.find((p) => location.pathname.startsWith(p)) ?? '/';
  const canSeeWorkers = user?.teams.some((t) => t.role !== 'member') ?? false;
  const runnerItems = [
    menuRoutes[3], // 测试任务
    menuRoutes[4], // 执行记录
    ...(canSeeWorkers ? [{ path: '/workers', name: '执行器', icon: <ClusterOutlined /> }] : []),
    // 调试器对所有成员开放，释放操作只允许处理自己的会话
    { path: '/debuggers', name: '调试器', icon: <DesktopOutlined /> },
  ];
  // shadcn 风格：用不可点击的分组标题把菜单按用途分区（配合 siderMenuType="group"）
  type NavRoute = { path: string; name: string; icon?: ReactNode; routes?: NavRoute[] };
  const rawRoutes: NavRoute[] = [
    menuRoutes[0],
    { path: '/grp-assets', name: '测试资产', routes: [menuRoutes[1], menuRoutes[2]] },
    { path: '/grp-run', name: '测试执行', routes: runnerItems },
    { path: '/grp-insight', name: '数据洞察', routes: [menuRoutes[5], menuRoutes[8]] },
    { path: '/grp-org', name: '团队管理', routes: [menuRoutes[6], menuRoutes[7]] },
  ];
  const localize = (name: string) =>
    getLocale() === 'en' ? (NAV_EN[name] ?? t(name)) : name;
  const routes = rawRoutes.map((item) => ({
    ...item,
    name: localize(item.name),
    routes: item.routes?.map((sub: NavRoute) => ({ ...sub, name: localize(sub.name) })),
  }));

  return (
    <>
      <ProLayout
        title={TITLE}
        layout="side"
        siderMenuType="group"
        navTheme="light"
        siderWidth={226}
        fixSiderbar
        fixedHeader
        breadcrumbRender={false}
        location={{ pathname: location.pathname }}
        route={{ path: '/', routes }}
        // 页面自己用 PageContainer 控制留白，外层不要再加一层，否则内容会缩进两次
        contentStyle={{ padding: 0 }}
        menuItemRender={(item, dom) => (
          <Link
            to={item.path ?? '/'}
            className={item.path === activePath ? 'qa-menu-active' : undefined}
          >
            {dom}
          </Link>
        )}
        // 侧栏顶部：团队切换（参考 shadcn 的 workspace switcher）
        menuHeaderRender={() => (
          <div className="qa-sider-header">
            <Dropdown
              trigger={['click']}
              rootClassName="qa-team-menu"
              // 下拉和触发器同宽（量实际宽度，展开/折叠都不会超出菜单）
              overlayStyle={{ minWidth: menuWidth || undefined }}
              onOpenChange={(open) => open && setMenuWidth(switcherRef.current?.offsetWidth ?? 0)}
              menu={{
                selectedKeys: activeTeam ? [activeTeam] : [],
                // 选中项刻意不给底色，勾选标记放最右侧（参考版本文档选择器）
                items: teams.map((item) => ({
                  key: item.id,
                  label: (
                    <span className="qa-team-menu-item">
                      <span>{item.name}</span>
                      {item.id === activeTeam && <CheckOutlined />}
                    </span>
                  ),
                })),
                onClick: ({ key }) => onSwitchTeam(key),
              }}
            >
              <button
                ref={switcherRef}
                type="button"
                className="qa-team-switcher"
                aria-label={t('切换测试团队')}
              >
                {(() => {
                  const current = teams.find((item) => item.id === activeTeam);
                  return (
                    <>
                      <TeamMark logo={current?.logo} name={current?.name} />
                      <span className="qa-team-switcher-name">{current?.name ?? t('选择测试团队')}</span>
                      <span className="qa-team-switcher-caret" aria-hidden>
                        <UpOutlined />
                        <DownOutlined />
                      </span>
                    </>
                  );
                })()}
              </button>
            </Dropdown>
          </div>
        )}
        actionsRender={() => [
          <LocaleSwitch key="locale" />,
          <Button
            key="theme"
            type="text"
            aria-label={t('切换主题')}
            icon={isDark ? <SunOutlined /> : <MoonOutlined />}
            onClick={toggle}
          />,
        ]}
        avatarProps={{
          render: () => (
            <Dropdown
              menu={{
                items: [
                  { key: 'benchmark', label: t('模型评测报告') },
                  { key: 'release-notes', label: <ReleaseNotesButton asMenuItem /> },
                  { type: 'divider' },
                  { key: 'pwd', label: t('修改密码') },
                  { key: 'tokens', label: t('访问令牌') },
                  { type: 'divider' },
                  { key: 'logout', label: t('退出登录') },
                ],
                onClick: ({ key }) => {
                  if (key === 'pwd') setPwdOpen(true);
                  else if (key === 'tokens') setTokensOpen(true);
                  else if (key === 'benchmark') navigate('/benchmark');
                  else if (key === 'logout') void logout();
                },
              }}
            >
              <Space align="center" style={{ cursor: 'pointer', paddingInline: 4, height: 40 }}>
                <UserAvatar
                  avatar={user?.avatar}
                  name={user?.display_name || user?.username}
                  size={30}
                />
                {/* 折叠时由 CSS 隐藏，只留头像 */}
                <span className="qa-sider-user-name" style={{ color: token.colorText }}>
                  {user?.display_name || user?.username}
                </span>
              </Space>
            </Dropdown>
          ),
        }}
        token={{
          sider: {
            colorMenuBackground: token.colorBgContainer,
            colorTextMenu: token.colorTextSecondary,
            colorTextMenuSelected: token.colorPrimary,
            colorBgMenuItemSelected: token.colorPrimaryBg,
            colorBgMenuItemHover: token.colorFillQuaternary,
          },
          header: {
            colorBgHeader: token.colorBgContainer,
            colorHeaderTitle: token.colorText,
          },
          // 页面内边距默认 40px 偏大，收到 24px（页头与内容区共用这个值）
          pageContainer: {
            paddingInlinePageContainerContent: 24,
            paddingBlockPageContainerContent: 24,
          },
        }}
      >
        {/* 当前测试团队只在这里提供，页面不再各存一份 */}
        <TeamProvider value={{ teamId: activeTeam, setTeamId: onSwitchTeam }}>
          <Outlet />
        </TeamProvider>
      </ProLayout>

      <Modal
        title={t('修改密码')}
        open={pwdOpen}
        onCancel={() => setPwdOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={pwdMutation.isPending}
        forceRender
      >
        <Form form={form} layout="vertical" onFinish={(v) => pwdMutation.mutate(v)} preserve={false}>
          <Form.Item
            name="old_password"
            label={t('当前密码')}
            rules={[{ required: true, message: t('请输入当前密码') }]}
          >
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Form.Item
            name="new_password"
            label={t('新密码')}
            rules={[{ required: true, message: t('请输入新密码') }]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>

      <AccessTokensModal open={tokensOpen} onClose={() => setTokensOpen(false)} />
    </>
  );
}
