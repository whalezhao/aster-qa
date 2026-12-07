import { useEffect, useState, type ReactNode } from 'react';
import { Badge, Button, Card, Input, Space } from 'antd';
import { FilterOutlined, SearchOutlined, SettingOutlined } from '@ant-design/icons';
import TableRefreshButton from './TableRefreshButton';
import { t } from '../i18n';

/** 一个筛选控件。label 只在展开的过滤面板里显示（标题在控件上方）。 */
export interface ToolbarFilter {
  label?: ReactNode;
  node: ReactNode;
}

/**
 * 列表页统一工具栏（参考 shadcn 的 data-table toolbar）。
 *
 * 布局：一行 = 左侧搜索 + 右侧「过滤 N」/刷新/主操作；筛选条件少（≤ inlineThreshold）
 * 直接摆在这一行，多了收进「过滤」按钮展开的面板里，面板里每个条件都带标签、上下排版。
 *
 * 筛选仍是「改一下立刻生效」（沿用各页现有的 URL / useState 状态），所以面板里
 * 只有「重置」，没有「应用筛选」——避免每页再维护一份草稿状态。
 */
export default function ListToolbar({
  search,
  filters = [],
  activeCount = 0,
  onReset,
  actions,
  onRefresh,
  refreshing = false,
  inlineThreshold = 2,
  panel,
}: {
  /** 搜索框；不传则不显示 */
  search?: {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
  };
  /** 筛选控件，按顺序渲染 */
  filters?: ToolbarFilter[];
  /** 已生效的筛选数量，显示在「过滤」按钮上的角标 */
  activeCount?: number;
  /** 重置全部筛选；不传则面板里不显示「重置」 */
  onReset?: () => void;
  /** 右侧主操作（新建等），排在刷新之后 */
  actions?: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** 筛选条数不超过它就摆在外面 */
  inlineThreshold?: number;
  /**
   * 「配置」按钮 + 展开面板，用于和筛选同形态的页面级设置。
   * 面板里字段同样按标签在上的排版渲染。
   */
  panel?: {
    label: ReactNode;
    fields: ToolbarFilter[];
  };
}) {
  const [open, setOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const collapsed = filters.length > inlineThreshold;
  // 收起后把面板关掉，否则下次展开会闪一下旧状态
  useEffect(() => {
    if (!collapsed) setOpen(false);
  }, [collapsed]);

  const renderFields = (fields: ToolbarFilter[]) => (
    <div className="qa-field-row">
      {fields.map((field, index) => (
        <div className="qa-field" key={index}>
          {field.label && <div className="qa-field-label">{field.label}</div>}
          {field.node}
        </div>
      ))}
    </div>
  );

  return (
    <div className="qa-list-toolbar">
      <div className="qa-list-toolbar-row">
        {search && (
          <Input
            allowClear
            className="qa-list-search"
            prefix={<SearchOutlined />}
            placeholder={search.placeholder}
            value={search.value}
            onChange={(event) => search.onChange(event.target.value)}
          />
        )}
        <Space wrap size={8} className="qa-list-filters-inline">
          {collapsed ? null : filters.map((filter) => filter.node)}
        </Space>
        <Space size={8} className="qa-list-actions">
          {collapsed && (
            <Badge count={activeCount} size="small" offset={[-2, 2]}>
              <Button
                icon={<FilterOutlined />}
                type={open ? 'primary' : 'default'}
                onClick={() => setOpen((v) => !v)}
              >
                {t('过滤')}
              </Button>
            </Badge>
          )}
          {panel && (
            <Button
              icon={<SettingOutlined />}
              type={panelOpen ? 'primary' : 'default'}
              onClick={() => setPanelOpen((v) => !v)}
            >
              {panel.label}
            </Button>
          )}
          {onRefresh && <TableRefreshButton onClick={onRefresh} loading={refreshing} />}
          {actions}
        </Space>
      </div>

      {collapsed && open && (
        <Card size="small" className="qa-list-filter-panel" variant="outlined">
          {renderFields(filters)}
          {onReset && (
            <div className="qa-list-filter-actions">
              <Button onClick={onReset}>{t('重置')}</Button>
            </div>
          )}
        </Card>
      )}

      {panel && panelOpen && (
        <Card size="small" className="qa-list-filter-panel" variant="outlined">
          {renderFields(panel.fields)}
        </Card>
      )}
    </div>
  );
}
