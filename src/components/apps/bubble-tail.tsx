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
import { BUBBLE_TAIL_PATH } from '@/lib/ios/bubble-style';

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
