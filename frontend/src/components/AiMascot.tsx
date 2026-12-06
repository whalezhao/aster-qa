import type { CSSProperties } from 'react';
import { usePrefersReducedMotion } from '../lib/usePrefersReducedMotion';
import { t } from '../i18n';
import robotGif from '../assets/robot.gif';
import robotStill from '../assets/robot-still.png';

export type MascotState = 'idle' | 'thinking' | 'happy' | 'alert';

/**
 * 平台的 AI 形象：一颗会动的机器人（GIF）。
 *
 * 之前是 Lottie 播 Noto 机器人，现在换成自己选的 GIF —— 少一个动画引擎，
 * 也少一次 JSON 解析。图是带透明通道的，浅色深色底都不会出现方块边。
 *
 * `state` 只进无障碍标签了：GIF 只有一段循环，没有思考/开心/警觉的变体。
 * 调用方都还在传，留着不动是为了不牵着六个页面一起改。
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
  const reduced = usePrefersReducedMotion();

  return (
    <img
      className="qa-mascot"
      src={reduced ? robotStill : robotGif}
      width={size}
      height={size}
      alt={t('AI 助手（{state}）', { state })}
      style={{ display: 'block', objectFit: 'contain', ...style }}
    />
  );
}
