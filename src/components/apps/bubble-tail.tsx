/**
 * 弯钩小尾巴（v4.0 · 参考图同款「水滴弯钩」）——聊天气泡装扮尾巴
 * ---------------------------------------------------------------------------
 * 形状：水滴弯钩 —— 尖端在头像一侧偏上，外缘凸弧向下掠入气泡本体，
 * 内缘与气泡圆角之间留出月牙缺口（BUBBLE_TAIL_PATH 贝塞尔，已在设计时数值验证）。
 *
 * 定位：横向与气泡本体重叠 ~1.2px 保证无缝（左/右 -6.6px，SVG 宽 10px）；
 * 我方（mine）自动水平镜像，尖端指向右侧自己的头像。
 * 尾巴固定尺寸（不随气泡行数缩放），与主流 IM 实现一致。
 *
 * 垂直定位：top 支持 number（距顶 px）或 string（CSS calc/max）：
 * - 微信默认/装扮：top=11（尾巴中心与第一行文字平行）；
 * - QQ（v3.8 机主令「尾巴放头像上面，文字往下延伸」→ v4.0 违和修复）：
 *   top=2 —— 水滴弯钩挂顶角、尖端钉在头像顶端线，文字向下生长。
 *
 * 填充：color=内联色（与气泡本体同色）；fillClass=CSS 类填充（古早渐变尾巴
 * .rt-beak-*，深浅自适应）——两者都传时 color 优先。
 */
import { BUBBLE_TAIL_PATH, QQ_TAIL_PATH, TAIL_CLIP_LEFT, TAIL_CLIP_RIGHT } from '@/lib/ios/bubble-style';

export function BubbleTail({
  side,
  color,
  fillClass,
  top = 3,
}: {
  /** mine=我的气泡（右侧，尾巴朝右）/ theirs=TA的气泡（左侧，尾巴朝左） */
  side: 'mine' | 'theirs';
  /** 尾巴填充色（与气泡本体同色） */
  color?: string;
  /** 尾巴 CSS 填充类（如古早 .rt-beak-*，渐变+深色自适应；color 未传时生效） */
  fillClass?: string;
  /** 距气泡顶部偏移：number=px；string=原样 CSS（如 'max(4px, calc(100% - 46.5px))'） */
  top?: number | string;
}) {
  const theirs = side === 'theirs';
  /* 第五十轮（用户指定「小尾巴再细一点」）：同一弯钩几何横向压扁到 78%——
     弯钩整体变细、尖端突出量同步缩短（0.78×），根部与气泡的搭接仍保持 ~2px 无缝
     （偏移由 -8 收到 -6.6：缩后根缘 10×0.78=7.8px，-6.6+7.8=1.2≈原 2px 搭接量级）。
     我方镜像合成 scaleX(-0.78)（翻转 + 压扁一步完成）。高度（纵向）不变。 */
  const SLIM = 0.78;
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute"
      width="10"
      height="13"
      viewBox="0 0 11 14"
      style={
        theirs
          ? { left: -6.6, top, transform: 'none' }
          : { right: -6.6, top, transform: `scaleX(-${SLIM})` }
      }
    >
      <path
        d={BUBBLE_TAIL_PATH}
        fill={color || undefined}
        className={fillClass}
        transform={`scale(${SLIM} 1)`}
      />
    </svg>
  );
}

/**
 * QQ 顶角【整体式】小尾巴（v4.1 · 机主令「小尾巴还是有点违和，让它变成一个整体」）。
 * ---------------------------------------------------------------------------
 * 与 BubbleTail（独立水滴弯钩）的本质区别：这条尾巴是气泡轮廓的延续，不是贴件。
 * - 几何：QQ_TAIL_PATH 外缘从气泡【顶边】水平滑出，掠向尖端再回勾进气泡侧缘
 *   （经典喙形；月牙缺口在尾根下方，iMessage 同款语言）；
 * - 定位：SVG 宽 11px、定位 ±7px——根部贴边 x=8 恰好深入气泡本体 1px，同色覆盖
 *   根缘，肉眼零接缝；我方（mine）scaleX(-1) 镜像，对称同几何；
 * - 配套（宿主责任）：气泡尾巴侧【顶角圆角必须为 0】——顶边才能无楔缝地
 *   续进尾巴外缘曲线，气泡+尾巴的并集是一条连续轮廓（「一个整体」的实现）；
 * - 填充：color=内联色优先；fillClass=CSS 类填充（深浅自适应，如
 *   .ios-bub-tail-* / .rt-beak-* 已同时携带 background 与 fill 声明）。
 */
export function QqTail({
  side,
  color,
  fillClass,
}: {
  /** mine=我的气泡（右侧，尾巴朝右）/ theirs=TA的气泡（左侧，尾巴朝左） */
  side: 'mine' | 'theirs';
  /** 尾巴填充色（与气泡本体同色；深色自适应场景改用 fillClass） */
  color?: string;
  /** 尾巴 CSS 填充类（color 未传时生效；类需自带 fill 声明） */
  fillClass?: string;
}) {
  const theirs = side === 'theirs';
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute"
      width="11"
      height="9"
      viewBox="0 0 11 9"
      style={theirs ? { left: -7, top: 0, transform: 'none' } : { right: -7, top: 0, transform: 'scaleX(-1)' }}
    >
      <path d={QQ_TAIL_PATH} fill={color || undefined} className={fillClass} />
    </svg>
  );
}

/**
 * QQ 底部弯钩小尾巴（v4.2 回归原样，机主令「QQ复古/七彩/iOS/默认自定义变回原样，
 * 尾巴锚定头像底部」）。
 * ---------------------------------------------------------------------------
 * 信息式 TAIL_CLIP 弯钩剪影（14×18px）挂气泡【底角】——与微信装扮尾巴同一几何
 * （第六十三轮~v3.7 的 QQ 原样造型）。行容器 items-end（气泡底=头像底）时
 * 尾巴恒钉在头像底部同一位置，多行消息文字向上生长。
 * 配套（宿主责任）：气泡尾巴侧【底】角收 4px（基角 16/12px）。
 * 填充：color=内联色（与气泡本体同色）；fillClass=CSS 类（.rt-beak-* / .ios-bub-tail-*
 * / bg-[…] dark:bg-[…]——类携带 background/background-color 声明即可，深浅自适应）。
 */
export function QqHookTail({
  side,
  color,
  fillClass,
}: {
  /** mine=我的气泡（右侧，尾巴朝右）/ theirs=TA的气泡（左侧，尾巴朝左） */
  side: 'mine' | 'theirs';
  /** 尾巴填充色（与气泡本体同色） */
  color?: string;
  /** 尾巴 CSS 填充类（color 未传时生效；需自带 background 声明） */
  fillClass?: string;
}) {
  const mine = side === 'mine';
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute bottom-0 ${mine ? '-right-[6px]' : '-left-[6px]'} h-[18px] w-[14px]${
        fillClass ? ` ${fillClass}` : ''
      }`}
      style={{
        clipPath: mine ? TAIL_CLIP_RIGHT : TAIL_CLIP_LEFT,
        ...(color ? { backgroundColor: color } : {}),
      }}
    />
  );
}
