import type { CSSProperties } from 'react';
import { t } from '../i18n';

export type MascotState = 'idle' | 'thinking' | 'happy' | 'alert';

const PALETTE: Record<
  MascotState,
  { shell: string; top: string; bottom: string; screen: string; eye: string; accent: string }
> = {
  idle: {
    shell: '#5C6BFF',
    top: '#8A96FF',
    bottom: '#4149C9',
    screen: '#20285C',
    eye: '#FFFFFF',
    accent: '#B7C6FF',
  },
  thinking: {
    shell: '#7C5CFF',
    top: '#A98CFF',
    bottom: '#5636C9',
    screen: '#2A166B',
    eye: '#FFFFFF',
    accent: '#C9A8FF',
  },
  happy: {
    shell: '#21B98C',
    top: '#5BE0B4',
    bottom: '#14806A',
    screen: '#0B3F35',
    eye: '#FFFFFF',
    accent: '#8FF0CB',
  },
  alert: {
    shell: '#F59A3C',
    top: '#FFC46B',
    bottom: '#B96518',
    screen: '#4A2608',
    eye: '#FFFFFF',
    accent: '#FFD98F',
  },
};

/**
 * 平台的 AI 形象：24×24 像素画的机甲机器人。
 *
 * 和 logo 同一套像素语言：硬边、整像素、所有动画走 steps()。
 * 造型走「头盔 + 整条面罩」而不是方块脑袋 —— 面罩横贯整个头部，斜切的眼睛
 * 负责表情，体积全靠左上高光/右下暗面两层色差做出来。
 * 四种状态对应四套配色，用于「正在思考 / 完成 / 需要注意」这些时刻。
 */
export default function AiMascot({
  size = 96,
  state = 'idle',
  style,
}: {
  size?: number;
  state?: MascotState;
  style?: CSSProperties;
}) {
  const c = PALETTE[state];
  const happy = state === 'happy';

  return (
    <div
      className={`qa-mascot qa-mascot--${state}`}
      style={{ width: size, height: size, ...style }}
      role="img"
      aria-label={t('AI 助手（{state}）', { state })}
    >
      <svg viewBox="0 0 24 24" width="100%" height="100%" shapeRendering="crispEdges">
        {/* 影子 */}
        <g className="qa-mascot-shadow">
          <rect x="5" y="23" width="14" height="1" fill={c.bottom} opacity="0.22" />
        </g>

        <g className="qa-mascot-body">
          {/* 天线：细杆 + 顶端发光块 */}
          <rect x="11" y="2" width="2" height="2" fill={c.bottom} />
          <rect className="qa-mascot-antenna" x="10" y="0" width="4" height="2" fill={c.accent} />

          {/* 头盔：上窄下宽的圆顶 */}
          <rect x="7" y="3" width="10" height="1" fill={c.top} />
          <rect x="5" y="4" width="14" height="1" fill={c.top} />
          <rect x="4" y="5" width="16" height="8" fill={c.shell} />
          <rect x="5" y="13" width="14" height="1" fill={c.shell} />
          <rect x="7" y="14" width="10" height="1" fill={c.shell} />
          {/* 左上高光 + 右下暗面：像素画靠这两层做体积 */}
          <rect x="5" y="5" width="4" height="1" fill={c.top} />
          <rect x="16" y="12" width="4" height="1" fill={c.bottom} />
          <rect x="5" y="12" width="1" height="2" fill={c.bottom} />
          <rect x="18" y="12" width="1" height="2" fill={c.bottom} />

          {/* 面罩：整条横贯头盔 */}
          <rect x="4" y="7" width="16" height="5" fill={c.screen} />
          <rect x="5" y="7" width="14" height="1" fill={c.accent} opacity="0.22" />

          {/* 眼睛：斜切，做出「有神」的感觉（happy 时换成上弯的 ^^） */}
          <g className="qa-mascot-eyes" fill={c.eye}>
            {happy ? (
              <>
                <rect x="7" y="10" width="1" height="1" />
                <rect x="8" y="9" width="1" height="1" />
                <rect x="9" y="10" width="1" height="1" />
                <rect x="14" y="10" width="1" height="1" />
                <rect x="15" y="9" width="1" height="1" />
                <rect x="16" y="10" width="1" height="1" />
              </>
            ) : (
              <>
                <rect x="7" y="9" width="3" height="1" />
                <rect x="8" y="10" width="2" height="1" />
                <rect x="14" y="9" width="3" height="1" />
                <rect x="14" y="10" width="2" height="1" />
              </>
            )}
          </g>

          {/* 嘴：面罩下的短横线，happy 是笑弧，alert 张开 */}
          {happy ? (
            <g fill={c.bottom}>
              <rect x="10" y="12" width="1" height="1" />
              <rect x="11" y="13" width="2" height="1" />
              <rect x="13" y="12" width="1" height="1" />
            </g>
          ) : state === 'alert' ? (
            <rect x="11" y="12" width="2" height="2" fill={c.bottom} />
          ) : (
            <rect x="11" y="12" width="2" height="1" fill={c.bottom} opacity="0.7" />
          )}

          {/* 脖子 */}
          <rect x="10" y="15" width="4" height="1" fill={c.bottom} />

          {/* 躯干：上宽下窄 */}
          <rect x="9" y="16" width="6" height="1" fill={c.shell} />
          <rect x="7" y="17" width="10" height="4" fill={c.shell} />
          <rect x="9" y="21" width="6" height="1" fill={c.shell} />
          <rect x="7" y="17" width="10" height="1" fill={c.top} />
          <rect x="7" y="20" width="10" height="1" fill={c.bottom} />

          {/* 肩甲：两侧各一块，比躯干降一像素做层次 */}
          <rect x="4" y="16" width="3" height="3" fill={c.bottom} />
          <rect x="17" y="16" width="3" height="3" fill={c.bottom} />
          <rect x="4" y="16" width="3" height="1" fill={c.shell} />
          <rect x="17" y="16" width="3" height="1" fill={c.shell} />

          {/* 胸口发光核心 */}
          <rect className="qa-mascot-core" x="11" y="18" width="2" height="2" fill={c.accent} />

          {/* 脚 */}
          <rect x="9" y="22" width="2" height="1" fill={c.bottom} />
          <rect x="13" y="22" width="2" height="1" fill={c.bottom} />
        </g>
      </svg>
    </div>
  );
}
