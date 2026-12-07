import { useEffect, useRef, useState, type CSSProperties } from 'react';
import AiMascot, { type MascotState } from './AiMascot';

/**
 * 3D 机器人（Spline 社区场景，圆头显示器造型），只用于工作台的大尺寸形象。
 *
 * 为什么不全局启用：每个 Spline 场景 = 一个独立 WebGL 上下文 + 一个渲染循环，
 * 浏览器上限约 16 个；用例编辑台那种一页挂好几个 24/48px 的地方既开不动、
 * 也看不清。小尺寸一律留 AiMascot。
 *
 * 为什么直接驱动 @splinetool/runtime 而不是用它的 React 封装：封装内部自动选
 * 渲染后端，会优先走 WebGPU；在拿不到 WebGPU 管线的环境里是黑屏 + 一堆 pipeline
 * 报错。这里显式 renderer: 'webgl'，哪儿都能出画面。
 *
 * 场景是作者自己贴出的公开导出（Spline 社区文件，CC BY 4.0），数据里不含
 * SplineWatermark 节点，所以没有 "Built with Spline" 水印。
 * 原作：vladkolokolnikov · https://community.spline.design/file/a38eafa0-2fa5-4630-983f-6940475adf5e
 */
const SCENE = 'https://prod.spline.design/NmeKAuy6YzijJt1V/scene.splinecode';

// 场景里 Robot 这组是「躺」着摆的：组自身带了 rotation.x≈-97°、z=180°，机器人的
// 本地 +Y（头朝上那根轴）被掰到了 +Z，正对镜头。直接显示就是一坨压扁的圆球
// （实测轮廓 561×498，宽比高还大）。
//
// 部件在本地坐标是按站姿排的：Body(y=0) → Collar(71.9) → Helmet(113.6)，
// 沿 +Y 往上堆。所以把组的旋转归零 = 让它站起来：轮廓变成 485×744，头在上、
// 底座在下，站姿。
//
// 归零之后机器人比原来高得多，2.4 会顶出画面，得重新配一套取景参数。
const UPRIGHT_ROTATION = { x: 0, y: 0, z: 0 };
/** 站姿下的缩放：整个身子约卡片高度的 67%，头顶离问候语留 20px。 */
const GROW = 1.81;
/** 站姿下绕支点的纵向偏移（场景世界单位），把身子从画面底部挪到垂直居中。 */
const SHIFT_Y = -55;

interface SplineObject {
  name: string;
  visible: boolean;
  scale: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number };
  position: { x: number; y: number; z: number };
}

interface SplineApp {
  dispose?: () => void;
}

export default function SplineMascot({
  size = 160,
  state = 'idle',
  style,
}: {
  /** 兜底形象的高度（加载失败/离线时用）；正常情况画布铺满容器。 */
  size?: number;
  state?: MascotState;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const appRef = useRef<SplineApp | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let disposed = false;

    // 引擎和场景都按需加载，离线/被墙时走 catch 退回 2D 形象
    import('@splinetool/runtime')
      .then(async (mod) => {
        if (disposed) return;
        const { Application } = mod;
        // preserveDrawingBuffer：让 canvas 可被截图，也稳住部分驱动的合成
        canvas.getContext('webgl2', { preserveDrawingBuffer: true, alpha: true });
        canvas.getContext('webgl', { preserveDrawingBuffer: true, alpha: true });
        const app = new (Application as unknown as new (
          c: HTMLCanvasElement,
          o: unknown,
        ) => SplineApp)(canvas, { renderer: 'webgl', renderMode: 'continuous' });
        appRef.current = app;
        const api = app as unknown as {
          load: (url: string) => Promise<void>;
          getAllObjects: () => SplineObject[];
          setGlobalEvents: (global: boolean) => void;
          setBackgroundColor: (color: string) => void;
        };
        await api.load(SCENE);
        if (disposed) return;

        // 场景自带的灰底和地面是一整块背景，铺满卡片时会像贴上去的一张图。
        // 去掉背景色，只留机器人本体和它下面的地面，融进卡片底色。
        api.setBackgroundColor('transparent');

        // 场景里机器人的头会跟着鼠标转。默认是全局事件，鼠标在页面任何一个角落动
        // 它都会转，转多了就转出画布了。改成只看 canvas 范围内，指针在画面里才跟手。
        api.setGlobalEvents(false);

        // 这个场景原本是一段带旁白的动画：地板上方飘着 "It had a neutral
        // expression" 之类的文字气泡，还有个给鼠标用的取景框游标。当形象用
        // 就把它们全关掉，只留机器人本体。
        // 气泡在场景里是三个独立的 Mesh：Message / Message 2 / Message 3，各自挂着
        // 一个 Text 子节点。只匹配 "Message" 会漏掉带编号的两个，那两块气泡底就留在
        // 画面上、正压着机器人脑袋 —— 看着就是个突兀的方框，所以这里连编号一起匹配。
        // Floor 是场景里那块浅灰地面，本身不透明；去掉背景色之后它就成了卡片下半
        // 一张硬边亮色方块（实测底部 alpha 1.0 / 亮度 174，深色卡片上尤其刺眼），
        // 所以一并关掉，让机器人直接飘在卡片上。
        for (const obj of api.getAllObjects()) {
          if (/^(Message(?: \d+)?|Text|Shape 0|Cursor Target|Floor)$/.test(obj.name)) {
            obj.visible = false;
          } else if (obj.name === 'Robot') {
            // 先摆正（场景原本是躺着的），再按站姿放大、往下沉一点居中
            obj.rotation.x = UPRIGHT_ROTATION.x;
            obj.rotation.y = UPRIGHT_ROTATION.y;
            obj.rotation.z = UPRIGHT_ROTATION.z;
            obj.scale.x *= GROW;
            obj.scale.y *= GROW;
            obj.scale.z *= GROW;
            obj.position.y += SHIFT_Y;
          }
        }
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });

    return () => {
      disposed = true;
      appRef.current?.dispose?.();
      appRef.current = null;
    };
  }, []);

  if (failed) return <AiMascot size={size} state={state} />;

  return (
    // qa-mascot：复用 AiMascot 那套 hover/press 缩放反馈（.qa-agent-trigger:hover .qa-mascot）
    <div className="qa-mascot" style={{ position: 'relative', overflow: 'hidden', ...style }}>
      <canvas ref={ref} style={{ display: 'block', width: '100%', height: '100%' }} />
    </div>
  );
}
