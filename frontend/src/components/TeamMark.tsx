import type { ReactNode } from 'react';
import {
  ApiOutlined,
  BranchesOutlined,
  BugOutlined,
  CloudOutlined,
  ClusterOutlined,
  DatabaseOutlined,
  ExperimentOutlined,
  FireOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { theme } from 'antd';

/**
 * 团队图标：彩色圆角底 + 线性图标。
 *
 * 和用户头像同一套思路——不做上传，前端画，key 存进 teams.logo。
 */
export interface TeamIcon {
  key: string;
  color: string;
  glyph: ReactNode;
}

export const TEAM_ICONS: TeamIcon[] = [
  { key: 'bolt', color: '#f59e0b', glyph: <ThunderboltOutlined /> },
  { key: 'rocket', color: '#6366f1', glyph: <RocketOutlined /> },
  { key: 'bug', color: '#ef4444', glyph: <BugOutlined /> },
  { key: 'experiment', color: '#8b5cf6', glyph: <ExperimentOutlined /> },
  { key: 'cluster', color: '#0ea5e9', glyph: <ClusterOutlined /> },
  { key: 'api', color: '#14b8a6', glyph: <ApiOutlined /> },
  { key: 'database', color: '#3b82f6', glyph: <DatabaseOutlined /> },
  { key: 'cloud', color: '#06b6d4', glyph: <CloudOutlined /> },
  { key: 'shield', color: '#22c55e', glyph: <SafetyCertificateOutlined /> },
  { key: 'branch', color: '#a855f7', glyph: <BranchesOutlined /> },
  { key: 'fire', color: '#f97316', glyph: <FireOutlined /> },
];

export function teamIcon(key?: string | null): TeamIcon | undefined {
  return TEAM_ICONS.find((item) => item.key === key);
}

/** 侧栏和列表里统一用这个：有图标画图标，没选就退回首字母。width 可单独加宽。 */
export default function TeamMark({
  logo,
  name,
  size = 26,
  width,
}: {
  logo?: string | null;
  name?: string | null;
  size?: number;
  width?: number;
}) {
  const { token } = theme.useToken();
  const icon = teamIcon(logo);
  // inline-grid：侧栏里当 flex item 用（flex: none），表格里能跟着 td 的 text-align 居中
  const box = {
    width: width ?? size,
    height: size,
    flex: 'none',
    display: 'inline-grid',
    placeItems: 'center',
    verticalAlign: 'middle',
  } as const;

  if (!icon) {
    // 没选图标时给个和图标同尺寸的近黑圆角块，列表里不会是一片空白
    return (
      <span
        style={{
          ...box,
          borderRadius: Math.round(size * 0.25),
          background: token.colorPrimary,
          color: token.colorTextLightSolid,
          fontSize: Math.round(size * 0.55),
          fontWeight: 600,
          lineHeight: 0,
        }}
      >
        {(name || '?').slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return (
    <span
      style={{
        ...box,
        borderRadius: Math.round(size * 0.25),
        background: icon.color,
        color: '#fff',
        fontSize: Math.round(size * 0.55),
        lineHeight: 0,
      }}
    >
      {icon.glyph}
    </span>
  );
}
