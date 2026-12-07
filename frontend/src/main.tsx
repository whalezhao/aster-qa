import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntApp, theme as antdTheme } from 'antd';
import { XProvider } from '@ant-design/x';
import zhCN from 'antd/locale/zh_CN';
import enUS from 'antd/locale/en_US';
import { ProConfigProvider } from '@ant-design/pro-components';
import { enUSIntl, zhCNIntl } from '@ant-design/pro-provider';
import 'antd/dist/reset.css';
import './global.css';
import 'dayjs/locale/zh-cn';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { AuthProvider } from './auth/AuthContext';
import { ThemeProvider, useTheme } from './theme/ThemeContext';
import { LocaleProvider, useLocale } from './i18n/LocaleContext';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

/** 主题必须在 Provider 之上决定，所以中间隔一层。XProvider 接受 antd 的全部配置。 */
function ThemedRoot() {
  const { isDark } = useTheme();
  const { locale } = useLocale();
  const antdLocale = locale === 'en' ? enUS : zhCN;
  const proIntl = locale === 'en' ? enUSIntl : zhCNIntl;
  return (
    <XProvider
      locale={antdLocale}
      theme={{
        algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        token: {
          colorPrimary: isDark ? '#fafafa' : '#18181b',
          // colorInfo 管 Tag/Alert 的 processing、info 状态。之前跟 colorPrimary 走（近黑），
          // 派生出来是深灰底 + 近黑字，看不清；这里还原成蓝，和已有的 color="blue" 标签一致。
          colorInfo: isDark ? '#60a5fa' : '#2563eb',
          // 但链接要跟着主色走（近黑），别被上面的蓝带跑
          colorLink: isDark ? '#fafafa' : '#18181b',
          colorTextLightSolid: isDark ? '#18181b' : '#ffffff',
          colorSuccess: '#16a34a',
          colorWarning: '#d97706',
          colorError: '#dc2626',
          colorText: isDark ? '#e4e4e7' : '#18181b',
          colorTextSecondary: isDark ? '#a1a1aa' : '#52525b',
          colorTextTertiary: isDark ? '#71717a' : '#71717a',
          colorBgLayout: isDark ? '#09090b' : '#fafafa',
          colorBgContainer: isDark ? '#18181b' : '#ffffff',
          colorBgElevated: isDark ? '#27272a' : '#ffffff',
          colorBorder: isDark ? '#3f3f46' : '#e4e4e7',
          colorBorderSecondary: isDark ? '#27272a' : '#f4f4f5',
          colorFill: isDark ? '#27272a' : '#f4f4f5',
          colorFillAlter: isDark ? '#1f1f22' : '#fafafa',
          borderRadius: 8,
          borderRadiusLG: 10,
          borderRadiusSM: 6,
          fontSize: 14,
          controlHeight: 36,
          boxShadow: '0 1px 2px 0 rgba(0,0,0,.05)',
          boxShadowSecondary: '0 4px 12px 0 rgba(0,0,0,.08)',
        },
        components: {
          Button: { primaryShadow: 'none', defaultShadow: 'none', dangerShadow: 'none' },
          Card: { boxShadowTertiary: '0 1px 2px 0 rgba(0,0,0,.05)' },
          // 选中行默认从 colorPrimary（近黑）派生，变成深灰底 + 近黑字。
          // 换成和侧栏菜单选中态一致的浅色强调底，文字才读得出来。
          Table: {
            rowSelectedBg: isDark ? 'rgba(250,250,250,.10)' : 'rgba(24,24,27,.07)',
            rowSelectedHoverBg: isDark ? 'rgba(250,250,250,.16)' : 'rgba(24,24,27,.11)',
          },
          // 进度条默认也用 colorInfo，跟着变蓝会破坏整体的中性色；保持和主色一致
          Progress: { defaultColor: isDark ? '#fafafa' : '#18181b' },
        },
      }}
    >
      <ProConfigProvider intl={proIntl}>
        <AntApp>
          <BrowserRouter>
            <AuthProvider>
              <ErrorBoundary>
                <App />
              </ErrorBoundary>
            </AuthProvider>
          </BrowserRouter>
        </AntApp>
      </ProConfigProvider>
    </XProvider>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <LocaleProvider>
          <ThemedRoot />
        </LocaleProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
