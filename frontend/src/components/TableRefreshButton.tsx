import { Button } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { t } from '../i18n';

/**
 * 表格局部刷新：只重取当前表格对应的 query，不刷新整页。
 * 样式跟工具栏的「新建」保持一致（默认高度 + 描边），别做成裸图标按钮。
 */
export default function TableRefreshButton({
  onClick,
  loading = false,
}: {
  onClick: () => void;
  loading?: boolean;
}) {
  return (
    <Button icon={<ReloadOutlined spin={loading} />} onClick={onClick} disabled={loading}>
      {t('刷新')}
    </Button>
  );
}