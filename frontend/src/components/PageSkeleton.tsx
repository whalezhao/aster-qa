import { Skeleton, theme } from 'antd';
import { t } from '../i18n';

/**
 * 首屏骨架屏：登录态校验和路由分包加载期间顶替整页。
 *
 * 做成「外壳的形状」而不是一个居中转圈：转圈不告诉用户要等出什么，骨架屏把侧栏、
 * 顶栏、卡片网格的位置先占住，加载完内容直接填进去，视觉上不跳。
 *
 * 尺寸是照着 AppShell 抄的（侧栏 226px、顶栏 56px、内容 24px 内边距、四列指标卡），
 * 所以切到真界面时布局基本不动。这些值以后跟着 AppShell 一起改。
 */
export default function PageSkeleton() {
  const { token } = theme.useToken();
  const bar = (w: number, h: number) => (
    <Skeleton.Input active size="small" style={{ width: w, height: h, minWidth: 0 }} />
  );

  return (
    <div className="qa-skeleton" aria-busy="true" aria-label={t('加载中…')}>
      <div
        className="qa-skeleton-sider"
        style={{ background: token.colorBgContainer, borderRight: `1px solid ${token.colorBorderSecondary}` }}
      >
        {bar(150, 34)}
        <div className="qa-skeleton-nav">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="qa-skeleton-nav-row">
              <Skeleton.Avatar active size={16} shape="square" />
              {bar(96 + (i % 3) * 22, 18)}
            </div>
          ))}
        </div>
        <div className="qa-skeleton-nav-row">
          <Skeleton.Avatar active size={30} />
          {bar(80, 18)}
        </div>
      </div>

      <div className="qa-skeleton-main">
        <div
          className="qa-skeleton-header"
          style={{ background: token.colorBgContainer, borderBottom: `1px solid ${token.colorBorderSecondary}` }}
        >
          {bar(140, 26)}
          <div className="qa-skeleton-nav-row">
            <Skeleton.Avatar active size={16} shape="square" />
            <Skeleton.Avatar active size={16} shape="square" />
            <Skeleton.Avatar active size={30} />
          </div>
        </div>
        <div className="qa-skeleton-body">
          <Skeleton.Node active style={{ width: '100%', height: 200 }} />
          <div className="qa-skeleton-grid">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton.Node key={i} active style={{ width: '100%', height: 128 }} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
