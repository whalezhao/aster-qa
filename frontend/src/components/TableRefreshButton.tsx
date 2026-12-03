import { Button, Tooltip } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { t } from '../i18n';

/** 表格局部刷新：只重取当前表格对应的 query，不刷新整页。 */
export default function TableRefreshButton({
  onClick,
  loading = false,
}: {
  onClick: () => void;
  loading?: boolean;
}) {
  return (
    <Tooltip title={t('刷新')}>
      <Button
        type="text"
        size="small"
        aria-label={t('刷新')}
        icon={<ReloadOutlined spin={loading} />}
        onClick={onClick}
        disabled={loading}
      />
    </Tooltip>
  );
}