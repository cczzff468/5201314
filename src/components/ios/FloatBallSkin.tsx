'use client';

/**
 * 悬浮球 AI 娘皮肤（v4.9.8 机主令「变成桌宠：可以眨眼、可以生气、可以坐下、
 * 可以转圈等等」——小鲸鲸从静态立绘皮肤升级为全状态桌宠）。
 * v4.9.12 机主令专项：删除 3D 鲸鲸；玻璃球重制为 3D 质感；补充动作全套
 * （捏脸蛋/闹别扭/仔细检查/听歌/挠后脑勺/偷偷探头…）；修复悬浮样式身后的暗色块。
 * v4.9.18 机主令「悬浮球样式除了小鲸鲸不重做，其他的动作动画重新做一遍」：新增
 * 动画引擎 V2（bodyAnimV2）——玻璃球/角色娘/自定义皮肤全套换新动画（多轴联动/
 * 弧线路径/spring 弹性），玻璃球由此第一次吃到点按/状态身体动画；小鲸鲸仍走旧引擎。
 * v4.9.20 机主令「悬浮球样式脸部动画全部重做（小鲸鲸除外）」：四位角色娘
 * （Claude/Grok/Gemini/ChatGPT）脸部动画从「锚点叠层画眼睛」彻底重做为「表情差分
 * 立绘换帧」——与鲸鲸同引擎（CHAR_EXPRS 16 张差分叠层透明度切换 + inspect 专属帧），
 * 表情长在角色自己脸上，永不错位；眨眼 = 真 blink 差分帧；情绪滤镜/叠层眼/手
 * 系统只保留给自定义上传球（任意图无法预生成差分）。
 * v4.9.21 机主令「自定义悬浮球样式脸部动画删除重建（只是自定义动画，内置的不动）」：
 * 自定义上传球的脸部叠层整套删除重建——眼位标定制（样式库两颗准星拖到双眼上），
 * 脸部叠层（肤色眼睑眨眼/表情线/腮红/鼓腮/眼泪/眼镜）只在已标定时启用，眼睑颜色
 * 由 canvas 采样眼位周边平均色生成（不再白补丁）；未标定的图保持干净原图 + 全图
 * 情绪滤镜 + 轻微眨眼压扁。内置皮肤（鲸鲸/角色娘差分/玻璃球）零改动。
 *
 * - 全局状态（useWhalePet，三球共享同一只小鲸鲸的表情与境遇）：idle / thinking /
 *   waitingQuestion / waitingApproval / celebrating / error / sleeping / dizzy——
 *   表情差分 + 状态身体动画 + 粒子叠加（问号/感叹号/汗珠/Zzz/星星/爱心/泡泡/音符）；
 * - 表情引擎：15 张差分立绘叠层渲染（透明度切换 ~100ms；内容高度统一归一化，
 *   换帧零抖动）；idle 系状态下随机眨眼（2.4~5.4s 一次，140ms；角色娘用纵向压扁模拟）；
 * - 待机生命感：呼吸浮动（思考加速/听歌跟拍/睡觉放慢）+ 左右摇摆 + 闲时小动作
 *   （碎碎念/啃零食/打哈欠/冒泡泡/尾鳍挠后脑勺/偷偷探头，10~20s 一次）+
 *   视线跟随（光标在哪身体微微朝哪边倾）；打盹：~170s 无活动自动睡着（亮度微降+
 *   深呼吸+Zzz），任何互动即醒；
 * - 点按互动（点哪个球，哪只小鲸鲸做动作；每次随机一个）：挥手/害羞捂脸/跳舞/
 *   游泳/干饭/生气鼓脸/坐 screen 边晃腿/求抱抱/比耶wink/喷水/小跑/看书（末尾伸
 *   懒腰）/委屈瘪嘴（眼泪）/捏脸蛋/闹别扭/仔细检查/听歌跟拍；
 * - 摸头（长按 ~0.6s）：眯眼脸红冒爱心；连摸 5 次傲娇躲开「再摸呆毛要扁啦」；
 * - 捏脸蛋（双指同按）：脸颊被揪起来鼓鼓的；连捏 3 次眼眶水汪汪委屈低头；
 * - 双击：原地翻滚一圈 + 尾巴啪嗒；
 * - 闹别扭正闹着：戳她一下 → 偷偷侧眼瞟你；
 * - 抓住左右甩（700ms 内换向 ≥4 次）：被甩晕（@@眼），松手晕乎乎歪着飘 ~2.6s；
 * - 听歌联动：音乐在放 → 浮动摇摆跟节拍 + 偶尔冒音符；
 * - 三个悬浮球共用：语音助手球（联动 thinking/waitingQuestion/celebrating）/
 *   AI 浏览器球（长按保留关闭浏览器语义，不抢摸头）/ 悬浮工具球；
 * - 皮肤层是宿主球的 DOM 子节点（不吃 pointer-events-none），点/拖手势自动冒泡回
 *   宿主球——全身任何部位都可点、可拖，原功能语义零改动；
 * - 加载兜底：立绘加载完成前宿主位先显示一颗小玻璃球（转圈）。
 */

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useAnimationControls } from 'framer-motion';
import type { Target, TargetAndTransition, Transition } from 'framer-motion';
import {
  CircleAlert,
  CircleHelp,
  Droplets,
  Heart,
  Loader2,
  Music,
  Star,
  XCircle,
} from 'lucide-react';
import {
  useWhalePet,
  whaleSprite,
  WHALE_EXPRS,
  WHALE_LINES,
  WHALE_SLEEP_AFTER_MS,
  WHALE_STATE_EXPR,
  type WhaleActionKey,
  type WhaleExpr,
} from '@/lib/ios/whale-pet';
import { useSettings } from '@/lib/ios/store';
import { useMusic } from '@/lib/ios/music-store';
// v4.9.16 场景联动状态机（听歌戴耳机/打字敲键盘/看书捧本/充电睡觉/深夜犯困/低电着急）
import { useUserScenario, getUserScenario } from '@/lib/ios/user-state';
// v4.9.11 悬浮助手：内置角色娘皮肤（机主上传立绘，动作与鲸鲸同一套）+ 皮肤目录
import {
  CHAR_SKINS,
  CHAR_EXPRS,
  charSprite,
  isCharSkin,
  charActionLine,
  charMutterLine,
  type CharExpr,
  type CustomSkinAnchors,
  type FloatBallStyleId,
} from '@/lib/ios/ball-skins';

/** 小鲸鲸名字 */
export const WHALE_NAME = '小鲸鲸';

/** 进行中的点按动作（传给渲染层做表情/身体动画/粒子） */
export interface WhalePetAction {
  key: WhaleActionKey;
  seq: number;
}

/** 互动动作定义：表情 + 时长 + 台词池 + 粒子 + 身体动画 */
interface WhaleActionDef {
  expr: WhaleExpr;
  /** 动作持续（ms，到时回差分前状态） */
  dur: number;
  lines: readonly string[];
  hearts?: boolean;
  bubbles?: boolean;
  notes?: boolean;
  /** 眼泪粒子（捏狠了委屈/伤心） */
  tears?: boolean;
  anim: WhaleBodyAnim;
}

type WhaleBodyAnim =
  | 'hop'
  | 'wiggle'
  | 'dance'
  | 'swim'
  | 'run'
  | 'roll'
  | 'puff'
  | 'sit'
  | 'spray'
  | 'lean'
  | 'read'
  // v4.9.12 补充动作
  | 'pinch'
  | 'droop'
  | 'sulk'
  | 'sideeye'
  | 'inspect'
  | 'listen'
  | 'stretch'
  | 'scratch'
  | 'peek'
  | 'yawn'
  | 'mutter';

const TAP_ACTIONS: Partial<Record<WhaleActionKey, WhaleActionDef>> = {
  wave: { expr: 'happy', dur: 1700, anim: 'hop', lines: ['嗨嗨～', '我在这哦', '一起玩吧！'], hearts: true },
  shy: { expr: 'shy', dur: 1900, anim: 'wiggle', lines: ['干嘛突然戳我…', '唔…脸红了啦', '别、别盯着看嘛'] },
  dance: { expr: 'happy', dur: 2300, anim: 'dance', lines: ['♪ 转个圈～', '啦啦啦～', '音乐开起来！'], notes: true },
  swim: { expr: 'base', dur: 2100, anim: 'swim', lines: ['游啊游～', '深海一日游！', '扑通扑通…'], bubbles: true },
  eat: { expr: 'eat', dur: 2500, anim: 'wiggle', lines: ['嚼嚼嚼…', '饭饭最重要！', '再添一碗！'] },
  pout: { expr: 'angry', dur: 2100, anim: 'puff', lines: ['哼！生气了！', '鼓鼓鼓…', '不理你了！哼'] },
  sit: { expr: 'sit', dur: 2700, anim: 'sit', lines: ['坐会儿～', '腿晃晃～', '你忙，我坐着陪你'] },
  hug: { expr: 'hug', dur: 2100, anim: 'lean', lines: ['抱抱～', '扑过来！', '蹭蹭你'], hearts: true },
  wink: { expr: 'wink', dur: 1700, anim: 'hop', lines: ['wink～', '嘿嘿，可爱吧？', '比耶！'] },
  spray: { expr: 'base', dur: 1900, anim: 'spray', lines: ['噗——喷水！', '哗啦啦～'], bubbles: true },
  run: { expr: 'base', dur: 1500, anim: 'run', lines: ['冲鸭！', '跑一圈！'], bubbles: true },
  // v4.9.12 看书模式：捧着小笔记本托腮认真盯页面，看累了伸懒腰（末尾伸腿）
  read: { expr: 'read', dur: 3400, anim: 'read', lines: ['看书ing…勿扰', '这一页好有意思…'] },
  // v4.9.12 委屈瘪嘴：眼角有点湿、尾巴垂下去，轻轻小幅度摆动
  sad: { expr: 'sad', dur: 2000, anim: 'droop', lines: ['呜…不理我就委屈', '瘪嘴.jpg', '尾巴垂下去了…'], tears: true },
  // v4.9.12 补充动作（机主令）：捏脸蛋/闹别扭/仔细检查/听歌
  pinch: { expr: 'oh', dur: 1900, anim: 'pinch', lines: WHALE_LINES.pinch },
  sulk: { expr: 'angry', dur: 2600, anim: 'sulk', lines: WHALE_LINES.sulk },
  inspect: { expr: 'think', dur: 2300, anim: 'inspect', lines: WHALE_LINES.inspect },
  listen: { expr: 'happy', dur: 2600, anim: 'listen', lines: WHALE_LINES.listen, notes: true },
};

const ACTION_DEFS = {
  ...TAP_ACTIONS,
  roll: { expr: 'happy', dur: 1600, anim: 'roll', lines: WHALE_LINES.roll, hearts: true },
  pat: { expr: 'happy', dur: 1600, anim: 'hop', lines: WHALE_LINES.pat, hearts: true },
  patMax: { expr: 'angry', dur: 2000, anim: 'run', lines: WHALE_LINES.patMax },
  pinchMax: { expr: 'sad', dur: 2300, anim: 'droop', lines: WHALE_LINES.pinchMax, tears: true },
  sideeye: { expr: 'shy', dur: 1500, anim: 'sideeye', lines: WHALE_LINES.sideeye },
} as Record<WhaleActionKey, WhaleActionDef>;

/** 台词气泡状态（seq 自增驱动重播；dim = 小声碎碎念样式） */
export interface BallPlayFace {
  seq: number;
  text: string;
  dim?: boolean;
}

const rnd = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)];
const randBetween = (a: number, b: number) => a + Math.random() * (b - a);

/* ============================== 交互手势（每球一份） ============================== */

export interface BallPetApi {
  /** 宿主 pointerdown 时调用（起长按摸头计时；可传事件 → 双指同按 = 捏脸蛋） */
  onPointerDown: (e?: { pointerId: number }) => void;
  /**
   * 宿主 pointerup 时调用（tapped = 是否点按命中而非拖动收尾）。
   * 返回 true = 宿主照常执行原功能（点按/双击，宿主自行延迟 540ms）；
   * false = 手势已被长按摸头/捏脸蛋/闹别扭戳脸吃掉（原功能不执行）。
   */
  onPointerUp: (tapped: boolean, e?: { pointerId: number }) => boolean;
  /** 宿主 onDrag 逐帧喂位移（检测「抓住左右甩」） */
  onDragMove: (info: { offset: { x: number; y: number } }) => void;
  /** 宿主 onDragEnd 时调用（甩动达成 → 甩晕） */
  onDragEnd: () => void;
  /** 当前进行中的动作（喂给 BallSkinLayer） */
  action: WhalePetAction | null;
  /** 台词（喂给 BallSkinLayer） */
  face: BallPlayFace;
}

export function useBallPet({
  longPress = true,
  /** v4.9.15 本球的样式取值源（语音助手球传 () => voiceBallStyle 独立样式；缺省全局 floatBallStyle）
   *  ——角色台词按各自性格出，台词源跟着球走而不是跟着全局走 */
  styleId,
}: { longPress?: boolean; styleId?: () => string | null | undefined } = {}): BallPetApi {
  const [action, setAction] = useState<WhalePetAction | null>(null);
  const [face, setFace] = useState<BallPlayFace>({ seq: 0, text: '' });
  const faceHideTimer = useRef<number>(0);
  const actionTimer = useRef<number>(0);
  const lastTapAt = useRef<number>(0);
  const lpTimer = useRef<number>(0);
  const lpFired = useRef(false);
  const lpCount = useRef(0);
  // v4.9.12 捏脸蛋：双指同按（手机上两根手指夹住球）；连捏 3 次（8s 内）→ 捏狠了
  const pointers = useRef<Set<number>>(new Set());
  const pinchFired = useRef(false);
  const pinchCount = useRef(0);
  const pinchCooldown = useRef(0);
  // 当前动作镜像（onPointerUp 闭包里要读「正闹别扭」——闭包 state 是旧的）
  const actionRef = useRef<WhalePetAction | null>(null);
  const dragLastX = useRef<number | null>(null);
  const dragLastDir = useRef<number>(0);
  const dragFlips = useRef<number[]>([]);

  const say = useCallback((text: string, dim = false) => {
    setFace((f) => ({ seq: f.seq + 1, text, dim }));
    window.clearTimeout(faceHideTimer.current);
    faceHideTimer.current = window.setTimeout(() => setFace((f) => ({ ...f, text: '' })), 1900);
  }, []);

  // 指针集合自愈：window 级 pointerup/pointercallback 兜底清指针 id
  // （宿主没传事件/漏接 up 也不会留脏数据，双指捏脸蛋判定不误触）
  useEffect(() => {
    const clear = (ev: PointerEvent) => {
      pointers.current.delete(ev.pointerId);
    };
    window.addEventListener('pointerup', clear);
    window.addEventListener('pointercancel', clear);
    return () => {
      window.removeEventListener('pointerup', clear);
      window.removeEventListener('pointercancel', clear);
    };
  }, []);

  const play = useCallback(
    (key: WhaleActionKey) => {
      const def = ACTION_DEFS[key];
      const next = { key, seq: (actionRef.current?.seq ?? 0) + 1 };
      actionRef.current = next;
      setAction(next);
      window.clearTimeout(actionTimer.current);
      actionTimer.current = window.setTimeout(() => {
        actionRef.current = null;
        setAction(null);
      }, def.dur);
      // v4.9.11 角色娘皮肤：台词优先用自己的池子（Claude/Grok/Gemini/ChatGPT 各有性格），
      // 非角色皮肤回落鲸鲸台词；v4.9.15 台词源跟本球样式走（语音球独立样式）
      const style = styleId ? styleId() : useSettings.getState().floatBallStyle;
      const charLine = style != null && isCharSkin(style) ? charActionLine(style, key) : null;
      if (charLine) say(charLine);
      else if (def.lines.length) say(rnd(def.lines));
      useWhalePet.getState().noteActivity();
    },
    [say],
  );

  const onPointerDown = useCallback(
    (e?: { pointerId: number }) => {
      if (e) pointers.current.add(e.pointerId);
      lpFired.current = false;
      // v4.9.12 捏脸蛋：两根手指同时按在球上 = 夹住脸颊——脸被揪起来鼓鼓的；
      // 捏狠了（连捏 3 次）眼眶水汪汪委屈低头。吃掉本次手势（宿主原功能不执行）
      if (pointers.current.size >= 2) {
        window.clearTimeout(lpTimer.current);
        lpFired.current = true;
        pinchFired.current = true;
        const now = Date.now();
        if (now < pinchCooldown.current) return;
        pinchCooldown.current = now + 900;
        pinchCount.current += 1;
        if (pinchCount.current >= 3) {
          pinchCount.current = 0;
          play('pinchMax');
        } else {
          play('pinch');
          window.setTimeout(() => {
            pinchCount.current = Math.max(0, pinchCount.current - 1);
          }, 8000);
        }
        return;
      }
      if (!longPress) return;
      window.clearTimeout(lpTimer.current);
      lpTimer.current = window.setTimeout(() => {
        // 长按 = 摸头：眯眼脸红冒爱心；连摸五次傲娇躲开
        lpFired.current = true;
        if (lpCount.current >= 5) {
          play('patMax');
          lpCount.current = 0;
        } else {
          play('pat');
          lpCount.current += 1;
          window.setTimeout(() => {
            lpCount.current = Math.max(0, lpCount.current - 1);
          }, 4000);
        }
      }, 620);
    },
    [longPress, play],
  );

  const onPointerUp = useCallback(
    (tapped: boolean, e?: { pointerId: number }) => {
      if (e) pointers.current.delete(e.pointerId);
      window.clearTimeout(lpTimer.current);
      useWhalePet.getState().noteActivity();
      if (lpFired.current) {
        // 捏脸蛋收尾：两指全抬起来才复位
        if (pinchFired.current) {
          if (pointers.current.size === 0) pinchFired.current = false;
        }
        return false; // 摸头/捏脸吃掉本次手势
      }
      if (!tapped) return false;
      const now = Date.now();
      // 双击（340ms 内两连点）= 翻滚
      if (now - lastTapAt.current < 340) {
        lastTapAt.current = 0;
        play('roll');
        return true;
      }
      // v4.9.12 闹别扭正闹着：戳她一下 → 偷偷侧眼瞟你（不接随机动作，不弹面板）
      if (actionRef.current?.key === 'sulk') {
        play('sideeye');
        return false;
      }
      lastTapAt.current = now;
      play(rnd(Object.keys(TAP_ACTIONS) as WhaleActionKey[]));
      return true;
    },
    [play],
  );

  const onDragMove = useCallback((info: { offset: { x: number } }) => {
    // 一动就取消长按摸头（摸头只对「按住不动」生效）
    window.clearTimeout(lpTimer.current);
    const x = info.offset.x;
    if (dragLastX.current !== null) {
      const dx = x - dragLastX.current;
      const dir = Math.sign(dx);
      if (Math.abs(dx) > 5 && dir !== 0 && dir !== dragLastDir.current) {
        dragLastDir.current = dir;
        dragFlips.current = dragFlips.current.filter((t) => Date.now() - t < 700);
        dragFlips.current.push(Date.now());
      }
    }
    dragLastX.current = x;
  }, []);

  const onDragEnd = useCallback(() => {
    dragLastX.current = null;
    dragLastDir.current = 0;
    const flips = dragFlips.current.filter((t) => Date.now() - t < 700);
    dragFlips.current = [];
    // 700ms 内左右换向 ≥4 次 = 被抓住左右甩 → 甩晕
    if (flips.length >= 4) {
      useWhalePet.getState().setPetState('dizzy');
      say(rnd(WHALE_LINES.dizzy));
    }
  }, [say]);

  useEffect(
    () => () => {
      window.clearTimeout(faceHideTimer.current);
      window.clearTimeout(actionTimer.current);
      window.clearTimeout(lpTimer.current);
    },
    [],
  );

  return { face, action, onPointerDown, onPointerUp, onDragMove, onDragEnd };
}

/* ============================== 粒子 / 徽标 ============================== */

/** 台词气泡（头顶上方，~1.9s 自动收起；贴屏幕左右边缘时自动向内对齐防裁切） */
function BallBubble({ face }: { face: BallPlayFace }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [align, setAlign] = useState<{ side: 'center' | 'left' | 'right'; inset: number }>({ side: 'center', inset: 0 });
  useLayoutEffect(() => {
    if (!face.text) return;
    const skin = ref.current?.parentElement;
    const ball = skin?.parentElement;
    if (!skin || !ball) return;
    const sr = skin.getBoundingClientRect();
    const br = ball.getBoundingClientRect();
    if (br.right > window.innerWidth - 8 && br.left > 8) {
      setAlign({ side: 'right', inset: Math.max(0, sr.right - br.right) });
    } else if (br.left < 8 && br.right < window.innerWidth - 8) {
      setAlign({ side: 'left', inset: Math.max(0, br.left - sr.left) });
    } else {
      setAlign({ side: 'center', inset: 0 });
    }
  }, [face.seq, face.text]);
  return (
    <AnimatePresence>
      {face.text ? (
        <motion.span
          ref={ref}
          key={`bubble-${face.seq}`}
          initial={{ opacity: 0, y: 8, scale: 0.7 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 3, scale: 0.9 }}
          transition={{ type: 'spring', stiffness: 520, damping: 30 }}
          className={`absolute bottom-full z-10 mb-1.5 block whitespace-nowrap rounded-2xl px-2.5 py-1 text-[11px] font-medium leading-none shadow-[0_4px_16px_rgba(0,0,0,0.18)] ring-1 ${
            face.dim ? 'bg-white/80 text-zinc-400 ring-black/[0.05]' : 'bg-white/95 text-zinc-800 ring-black/[0.06]'
          } ${
            align.side === 'center'
              ? 'left-1/2 -translate-x-1/2 rounded-bl-[5px]'
              : align.side === 'right'
                ? 'rounded-bl-[5px]'
                : 'rounded-br-[5px]'
          }`}
          style={align.side === 'right' ? { right: align.inset } : align.side === 'left' ? { left: align.inset } : undefined}
          data-testid="float-ball-bubble"
        >
          {face.text}
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}

/** 爱心粒子（四溅上飘；key=seq 重挂载重播） */
function BallHearts({ seq }: { seq: number }) {
  return (
    <span key={`hearts-${seq}`} className="pointer-events-none absolute inset-0">
      {[0, 1, 2, 3, 4].map((i) => (
        <motion.span
          key={i}
          className="absolute left-1/2 top-[18%]"
          initial={{ opacity: 0, scale: 0.2, x: 0, y: 0 }}
          animate={{
            opacity: [0, 1, 0],
            scale: [0.2, 1, 0.6],
            x: [0, (i - 2) * 9 + (i % 2 === 0 ? -3 : 3), (i - 2) * 14],
            y: [0, -10 - i * 3, -22 - i * 4],
          }}
          transition={{ duration: 0.85, delay: i * 0.055, ease: 'easeOut' }}
        >
          <Heart
            className="h-[10px] w-[10px] fill-[#FF6B81] text-[#FF6B81] drop-shadow-[0_1px_2px_rgba(255,107,129,0.5)]"
            strokeWidth={0}
          />
        </motion.span>
      ))}
    </span>
  );
}

/** 泡泡粒子（上飘渐大渐淡） */
function BallBubbles({ seq, from }: { seq: number; from: 'mouth' | 'feet' | 'top' }) {
  const top = from === 'mouth' ? '34%' : from === 'top' ? '10%' : '84%';
  return (
    <span key={`bub-${seq}`} className="pointer-events-none absolute inset-0">
      {[0, 1, 2, 3].map((i) => (
        <motion.span
          key={i}
          className="absolute left-1/2 block rounded-full border border-white/80 bg-white/45 shadow-[inset_0_1px_2px_rgba(255,255,255,0.9)]"
          style={{ width: 3 + (i % 2) * 2, height: 3 + (i % 2) * 2, top }}
          initial={{ opacity: 0, x: (i - 1.5) * 7, y: 0, scale: 0.5 }}
          animate={{ opacity: [0, 0.95, 0], y: -14 - i * 5, scale: [0.5, 1.25, 1.5], x: (i - 1.5) * (7 + i * 2) }}
          transition={{ duration: 1.15, delay: i * 0.14, ease: 'easeOut' }}
        />
      ))}
    </span>
  );
}

/** 音符粒子（听歌/跳舞节拍） */
function BallNotes({ seq }: { seq: number }) {
  return (
    <span key={`note-${seq}`} className="pointer-events-none absolute inset-0">
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="absolute"
          style={{ left: `${40 + i * 10}%`, top: '24%' }}
          initial={{ opacity: 0, y: 0, rotate: -12 }}
          animate={{ opacity: [0, 1, 0], y: -16 - i * 6, x: (i - 1) * 8, rotate: [-12, 8, -6] }}
          transition={{ duration: 1.25, delay: i * 0.22, ease: 'easeOut' }}
        >
          <Music className="h-[9px] w-[9px] fill-[#5FA3D1]/60 text-[#335C8D]" strokeWidth={0} />
        </motion.span>
      ))}
    </span>
  );
}

/** 星星粒子（庆祝） */
function BallStars({ seq }: { seq: number }) {
  return (
    <span key={`star-${seq}`} className="pointer-events-none absolute inset-0">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <motion.span
          key={i}
          className="absolute left-1/2 top-[30%]"
          initial={{ opacity: 0, scale: 0.2, x: 0, y: 0 }}
          animate={{
            opacity: [0, 1, 0],
            scale: [0.2, 1, 0.5],
            x: [(i % 3) * 6 - 6, (i - 2.5) * 12 + (i % 2 === 0 ? -4 : 4)],
            y: [0, -8 - (i % 3) * 6, -20 - i * 5],
          }}
          transition={{ duration: 0.95, delay: i * 0.07, ease: 'easeOut' }}
        >
          <Star className="h-[10px] w-[10px] fill-[#F6C445] text-[#F6C445] drop-shadow-[0_1px_2px_rgba(246,196,69,0.6)]" strokeWidth={0} />
        </motion.span>
      ))}
    </span>
  );
}

/** Zzz（打盹飘字，三连 z 阶梯上飘） */
function BallZzz() {
  return (
    <span className="pointer-events-none absolute inset-0">
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="absolute font-bold text-[#335C8D]/80"
          style={{ left: `${60 + i * 9}%`, top: `${20 - i * 4}%`, fontSize: 11 + i * 2 }}
          initial={{ opacity: 0, y: 0, scale: 0.7 }}
          animate={{ opacity: [0, 1, 0], y: -12, scale: [0.7, 1.15, 0.9] }}
          transition={{ duration: 2.1, delay: i * 0.65, repeat: Infinity, ease: 'easeOut' }}
        >
          z
        </motion.span>
      ))}
    </span>
  );
}

/** 汗珠（思考干活） */
function BallSweat() {
  return (
    <motion.span
      className="pointer-events-none absolute left-[72%] top-[26%]"
      initial={{ opacity: 0, y: -2 }}
      animate={{ opacity: [0, 0.95, 0.95, 0], y: [0, 0, 3, 5] }}
      transition={{ duration: 1.8, repeat: Infinity, repeatDelay: 0.7, ease: 'easeIn' }}
    >
      <Droplets className="h-[9px] w-[9px] fill-[#7FB9E8] text-[#7FB9E8]" strokeWidth={0} />
    </motion.span>
  );
}

/** 眼泪（v4.9.12 捏狠了/委屈瘪嘴：眼角湿湿，两颗小泪珠脸颊滑落） */
function BallTears({ seq }: { seq: number }) {
  return (
    <span key={`tears-${seq}`} className="pointer-events-none absolute inset-0">
      {[0, 1].map((i) => (
        <motion.span
          key={i}
          className="absolute block"
          style={{ left: i === 0 ? '27%' : '69%', top: '36%' }}
          initial={{ opacity: 0, y: 0, scale: 0.6 }}
          animate={{ opacity: [0, 0.95, 0.9, 0], y: [0, 2, 7, 11], scale: [0.6, 1, 1, 0.8] }}
          transition={{ duration: 1.7, delay: i * 0.4, ease: 'easeIn' }}
        >
          <Droplets className="h-[9px] w-[9px] fill-[#7FB9E8] text-[#7FB9E8]" strokeWidth={0} />
        </motion.span>
      ))}
    </span>
  );
}

/** 状态徽标（等你提问=蓝问号 / 等待确认=红感叹 / 出错=橙叉） */
function StateBadge({ kind }: { kind: 'question' | 'alert' | 'error' }) {
  const Icon = kind === 'question' ? CircleHelp : kind === 'alert' ? CircleAlert : XCircle;
  const color = kind === 'question' ? 'text-[#2F7FD1]' : kind === 'alert' ? 'text-[#E5484D]' : 'text-[#F0742A]';
  return (
    <motion.span
      initial={{ opacity: 0, y: 6, scale: 0.5 }}
      animate={{ opacity: 1, y: [0, -2.5, 0], scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.6 }}
      transition={{
        y: { duration: 1.7, repeat: Infinity, ease: 'easeInOut' },
        opacity: { duration: 0.2 },
        scale: { type: 'spring', stiffness: 480, damping: 24 },
      }}
      className="pointer-events-none absolute -top-[3px] left-1/2 z-10 -translate-x-1/2"
      data-testid={`whale-badge-${kind}`}
    >
      <Icon className={`h-[15px] w-[15px] drop-shadow-[0_1px_3px_rgba(0,0,0,0.35)] ${color}`} strokeWidth={2.4} aria-hidden />
    </motion.span>
  );
}

/* ============================== 身体动画 ============================== */

function bodyAnim(kind: WhaleBodyAnim | string | null): { initial: Target; animate: TargetAndTransition; transition: Transition } | null {
  if (!kind) return null;
  switch (kind) {
    case 'roll':
      return { initial: { rotateY: 0 }, animate: { rotateY: 360 }, transition: { duration: 0.9, ease: 'easeInOut' } };
    case 'hop':
      return {
        initial: { y: 0, rotate: 0 },
        animate: { y: [0, -10, 0, -4, 0], rotate: [0, -5, 4, -2, 0] },
        transition: { duration: 0.7, ease: 'easeOut' },
      };
    case 'wiggle':
      return {
        initial: { rotate: 0, scale: 1 },
        animate: { rotate: [0, -6, 5, -4, 0], scale: [1, 1.03, 0.98, 1.02, 1] },
        transition: { duration: 0.9, ease: 'easeInOut' },
      };
    case 'dance':
      return {
        initial: { rotate: 0 },
        animate: { rotate: [0, -9, 9, -7, 7, -3, 0] },
        transition: { duration: 1.9, ease: 'easeInOut' },
      };
    case 'swim':
      return {
        initial: { rotate: 0, y: 0 },
        animate: { rotate: [0, -4, 4, -4, 0], y: [0, -3, 1, -3, 0] },
        transition: { duration: 1.9, ease: 'easeInOut' },
      };
    case 'run':
      return {
        initial: { x: 0, rotate: 0 },
        animate: { x: [0, 14, -12, 13, 0], rotate: [0, 5, -5, 4, 0] },
        transition: { duration: 1.05, ease: 'easeInOut' },
      };
    case 'puff':
      return {
        initial: { scale: 1, x: 0 },
        animate: { scale: [1, 1.08, 1.04, 1.09, 1], x: [0, -2, 2, -1.5, 0] },
        transition: { duration: 0.85, ease: 'easeOut' },
      };
    case 'sit':
      return {
        initial: { rotate: 0, y: 0 },
        animate: { rotate: [0, -3, 3, -2.5, 2.5, 0], y: [0, -1.5, 0, -1.5, 0] },
        transition: { duration: 1.6, ease: 'easeInOut' },
      };
    case 'spray':
      return {
        initial: { rotate: 0, y: 0 },
        // v4.9.12 喷水做完晃一下脑袋：尾部追加两下摇头
        animate: { rotate: [0, -8, 6, -3, 0, 5, -4, 0], y: [0, -6, -2, -5, -1, -1, 0, 0] },
        transition: { duration: 1.15, ease: 'easeOut' },
      };
    case 'lean':
      return {
        initial: { scale: 1, y: 0 },
        animate: { scale: [1, 1.07, 1.05, 1], y: [0, 3, 2, 0] },
        transition: { duration: 0.9, ease: 'easeOut' },
      };
    // ---- v4.9.12 补充动作 ----
    // 捏脸蛋：脸颊被揪起来鼓鼓的（横向撑开纵向压扁 + 来回摆）
    case 'pinch':
      return {
        initial: { scaleX: 1, scaleY: 1, rotate: 0 },
        animate: { scaleX: [1, 1.1, 1.04, 1.08, 1], scaleY: [1, 0.92, 0.97, 0.94, 1], rotate: [0, -5, 5, -3, 0] },
        transition: { duration: 0.95, ease: 'easeInOut' },
      };
    // 委屈低头（捏狠了/伤心）：眼眶水汪汪、头垂下去
    case 'droop':
      return {
        initial: { y: 0, rotate: 0, scale: 1 },
        animate: { y: [0, 3, 4, 4, 3], rotate: [0, 2, 3.5, 3, 2.5], scale: [1, 0.98, 0.97, 0.97, 0.98] },
        transition: { duration: 1.35, ease: 'easeOut' },
      };
    // 闹别扭：扭头背对着你（转开 ~20°定住），呆毛耷拉（纵向微缩）
    case 'sulk':
      return {
        initial: { rotate: 0, scaleY: 1 },
        animate: { rotate: [0, -20, -17, -18.5, -17, 0], scaleY: [1, 0.985, 0.97, 0.975, 0.985, 1] },
        transition: { duration: 2.3, ease: 'easeInOut' },
      };
    // 偷偷侧眼瞟你：被戳后转回一点、瞟一眼又转回去
    case 'sideeye':
      return {
        initial: { rotate: 0, x: 0 },
        animate: { rotate: [0, 7, 5, 6.5, 0], x: [0, 3, 2, 3, 0] },
        transition: { duration: 0.9, ease: 'easeOut' },
      };
    // 仔细检查：推推圆眼镜，身体微微前倾打量（放大靠近感 + 小幅抬头低头）
    case 'inspect':
      return {
        initial: { y: 0, scale: 1, rotate: 0 },
        animate: { y: [0, 3, 3.5, 3, 0], scale: [1, 1.07, 1.07, 1.06, 1], rotate: [0, -2, 2, -1.5, 0] },
        transition: { duration: 1.9, ease: 'easeInOut' },
      };
    // 听歌：跟节拍轻轻晃身体（不对称左右摆 + 微位移）
    case 'listen':
      return {
        initial: { rotate: 0, x: 0 },
        animate: { rotate: [0, -5, 5, -5, 5, -3, 0], x: [0, 2, -2, 2, -2, 1, 0] },
        transition: { duration: 2.4, ease: 'easeInOut' },
      };
    // 伸懒腰（看书看累）
    case 'stretch':
      return {
        initial: { y: 0, scale: 1 },
        animate: { y: [0, -3, -6, -5, 0], scale: [1, 1.03, 1.07, 1.05, 1] },
        transition: { duration: 1.25, ease: 'easeOut' },
      };
    // 用尾鳍挠后脑勺（闲时）
    case 'scratch':
      return {
        initial: { rotate: 0, y: 0 },
        animate: { rotate: [0, -9, -7, -9, -6, -8, 0], y: [0, 2, 2, 2, 2, 2, 0] },
        transition: { duration: 1.5, ease: 'easeInOut' },
      };
    // 偷偷探头（闲时）：从屏幕边缘冒出来看见你又缩回去（缩一下再探头再缩回）
    case 'peek':
      return {
        initial: { scale: 1, y: 0 },
        animate: { scale: [1, 0.88, 0.86, 0.92, 1], y: [0, 7, 9, 5, 0] },
        transition: { duration: 1.7, ease: 'easeInOut' },
      };
    // 打哈欠（闲时）：嘴巴张圆圆，身体向上舒展
    case 'yawn':
      return {
        initial: { scaleY: 1, rotate: 0 },
        animate: { scaleY: [1, 1.05, 1.07, 1.03, 1], rotate: [0, -3, -4, -2, 0] },
        transition: { duration: 1.4, ease: 'easeInOut' },
      };
    // 碎碎念（闲时）：小声嘀咕的小歪头
    case 'mutter':
      return {
        initial: { rotate: 0 },
        animate: { rotate: [0, -3, 2.5, 0] },
        transition: { duration: 0.9, ease: 'easeInOut' },
      };
    // 看书模式：捧小笔记本托腮盯页面（小幅认真晃）+ 末尾看累了伸懒腰
    case 'read':
      return {
        initial: { rotate: 0, y: 0, scale: 1 },
        animate: {
          rotate: [0, -3, 3, -2.5, 2.5, 0, 0],
          y: [0, -1.5, 0, -1.5, 0, -5, 0],
          scale: [1, 1, 1, 1, 1, 1.05, 1],
        },
        transition: { duration: 3.4, times: [0, 0.14, 0.3, 0.44, 0.58, 0.8, 1], ease: 'easeInOut' },
      };
    // 状态动画（状态机驱动，loop）
    case 'st-thinking':
      return {
        initial: { rotate: 0 },
        animate: { rotate: [0, -2.5, 2.5, -2, 0] },
        transition: { duration: 1.1, repeat: Infinity, ease: 'easeInOut' },
      };
    case 'st-question':
      return {
        initial: { rotate: 0 },
        animate: { rotate: [0, -6, -4, -6, 0] },
        transition: { duration: 2.6, repeat: Infinity, ease: 'easeInOut' },
      };
    case 'st-celebrate':
      return {
        initial: { y: 0 },
        animate: { y: [0, -12, 0, -12, 0, -8, 0] },
        transition: { duration: 1.35, repeat: Infinity, ease: 'easeOut' },
      };
    case 'st-error':
      return {
        initial: { x: 0 },
        animate: { x: [0, -2, 2, -2.5, 2.5, -2, 0] },
        transition: { duration: 0.42, repeat: Infinity, ease: 'linear' },
      };
    case 'st-dizzy':
      return {
        initial: { rotate: 0 },
        animate: { rotate: [0, -10, 8, -12, 6, -8, 0] },
        transition: { duration: 2.4, ease: 'easeInOut' },
      };
    default:
      return { initial: {}, animate: {}, transition: { duration: 0.2 } };
  }
}

/**
 * 动画引擎 V2（机主令「悬浮球样式除了小鲸鲸不重做，其他的动作动画重新做一遍」）：
 * 与旧引擎 bodyAnim() 全套重写——多轴联动（x/y/rotate/scale 一起动）、x/y 组合出
 * 弧线路径、关键帧数量与时长整体与旧版错开、多处用 spring 弹性收尾（Q 弹感）。
 * 小鲸鲸继续走旧引擎 bodyAnim()（原样不动）；玻璃球/角色娘/自定义上传皮肤全部
 * 走本引擎——玻璃球由此第一次吃到点按/状态身体动画。
 */
function bodyAnimV2(kind: WhaleBodyAnim | string | null): { initial: Target; animate: TargetAndTransition; transition: Transition } | null {
  if (!kind) return null;
  switch (kind) {
    // 翻滚：不是旧版纯转圈——rotateY 全翻 360°，翻到中段压扁再弹回（squash & stretch）
    case 'roll':
      return {
        initial: { rotateY: 0, scaleY: 1 },
        animate: { rotateY: 360, scaleY: [1, 0.55, 0.9, 1] },
        transition: { duration: 0.8, ease: 'easeInOut' },
      };
    // 蹦跳：y 弧线两段上抛（-12/-5）+ 侧倾摆动 + scaleX 呼吸（1.05→0.97→1），spring Q 弹
    case 'hop':
      return {
        initial: { y: 0, rotate: 0, scaleX: 1 },
        animate: { y: [0, -12, 0, -5, 0], rotate: [0, -6, 5, -3, 0], scaleX: [1, 1.05, 0.97, 0.99, 1] },
        transition: { duration: 0.8, ease: 'easeOut' },
      };
    // 害羞扭动：摆幅比旧版大得多（±10）+ x 左右漂移 + y 微跳
    case 'wiggle':
      return {
        initial: { rotate: 0, x: 0, y: 0 },
        animate: { rotate: [0, -10, 10, -8, 6, 0], x: [0, 4, -4, 3, -2, 0], y: [0, -3, 0, -2, 0, 0] },
        transition: { duration: 1.1, ease: 'easeInOut' },
      };
    // 跳舞：8 帧 8 字大摇摆（±12）+ y 跟拍弹跳 + scale 脉动
    case 'dance':
      return {
        initial: { rotate: 0, y: 0, scale: 1 },
        animate: {
          rotate: [0, -12, 12, -10, 11, -9, 5, 0],
          y: [0, -5, 0, -4, 0, -3.5, 0, 0],
          scale: [1, 1.03, 1.01, 1.04, 1.02, 1.03, 1.01, 1],
        },
        transition: { duration: 2.2, ease: 'easeInOut' },
      };
    // 游泳：x 正弦大漂（±10）+ y 缓浮 + rotate 跟随倾角（朝漂的方向倾），一次性长序列
    case 'swim':
      return {
        initial: { x: 0, y: 0, rotate: 0 },
        animate: {
          x: [0, 10, -10, 9, -9, 0],
          y: [0, -3.5, 1, -3, 0.5, 0],
          rotate: [0, 6, -6, 5, -5, 0],
        },
        transition: { duration: 2.1, ease: 'easeInOut' },
      };
    // 小跑：x 大幅冲出去再荡回来（0→18→-14→16→0）+ rotate 前倾跟随 + y 小颠簸
    case 'run':
      return {
        initial: { x: 0, rotate: 0, y: 0 },
        animate: { x: [0, 18, -14, 16, 0], rotate: [0, 8, -6, 5, 0], y: [0, -2.5, 1, -2, 0] },
        transition: { duration: 1.3, ease: 'easeInOut' },
      };
    // 生气鼓脸：膨胀链 1→1.14→1.05→1.12→1 + x 抖动 ±3 + y 下沉 2px 再回
    case 'puff':
      return {
        initial: { scale: 1, x: 0, y: 0 },
        animate: { scale: [1, 1.14, 1.05, 1.12, 1], x: [0, -3, 3, -2.5, 0], y: [0, 0.5, 2, 1, 0] },
        transition: { duration: 1.0, ease: 'easeOut' },
      };
    // 坐下：y +4 下沉安顿 + rotate 慢摇 ±4 + scaleY 0.98 坐扁感，末尾起身
    case 'sit':
      return {
        initial: { y: 0, rotate: 0, scaleY: 1 },
        animate: {
          y: [0, 4, 3, 4, 3.5, 0],
          rotate: [0, -4, 4, -3.5, 3, 0],
          scaleY: [1, 0.98, 0.985, 0.98, 0.985, 1],
        },
        transition: { duration: 2.0, ease: 'easeInOut' },
      };
    // 喷水：先后仰（rotate -12 + y -8 上拔）→ spring 回弹前倾 → 尾部两下小摇头
    case 'spray':
      return {
        initial: { rotate: 0, y: 0, scaleX: 1 },
        animate: {
          rotate: [0, -12, 8, -3, 4, -2, 0],
          y: [0, -8, 2, 0, 0, 0, 0],
          scaleX: [1, 0.96, 1.04, 1.01, 1, 1, 1],
        },
        transition: { duration: 1.15, ease: 'easeOut' },
      };
    // 抱抱：scale 1.08 靠近 + rotate ±3 蹭两下 + y +3 贴过来，spring Q 弹
    case 'lean':
      return {
        initial: { scale: 1, rotate: 0, y: 0 },
        animate: { scale: [1, 1.08, 1.06, 1.08, 1], rotate: [0, 3, -3, 2, 0], y: [0, 3, 2.5, 3, 0] },
        transition: { duration: 1.0, ease: 'easeOut' },
      };
    // 捏脸蛋：scaleX 1.12 / scaleY 0.9 被揪扁 + rotate 来回甩 + x 微移，spring 揪弹
    case 'pinch':
      return {
        initial: { scaleX: 1, scaleY: 1, rotate: 0, x: 0 },
        animate: {
          scaleX: [1, 1.12, 1.05, 1.1, 1],
          scaleY: [1, 0.9, 0.96, 0.92, 1],
          rotate: [0, -7, 7, -4, 0],
          x: [0, 2, -2, 1, 0],
        },
        transition: { duration: 0.95, ease: 'easeInOut' },
      };
    // 委屈垂头：y +5 垂下去定住 + rotate 4 低头 + scale 0.96 缩小 + 尾部小颤抖 x ±1.5
    case 'droop':
      return {
        initial: { y: 0, rotate: 0, scale: 1, x: 0 },
        animate: {
          y: [0, 4, 5, 5, 5],
          rotate: [0, 3, 4, 4, 4],
          scale: [1, 0.97, 0.96, 0.96, 0.96],
          x: [0, 0, 0, 1.5, -1.5],
        },
        transition: { duration: 1.5, ease: 'easeOut' },
      };
    // 闹别扭：转开更大（-26 定住两拍）+ scaleY 0.97 耷拉 + x 侧移躲开 + 末尾回正
    case 'sulk':
      return {
        initial: { rotate: 0, scaleY: 1, x: 0 },
        animate: {
          rotate: [0, -26, -24, -26, -22, 0],
          scaleY: [1, 0.97, 0.975, 0.97, 0.98, 1],
          x: [0, -3, -2, -3, -2, 0],
        },
        transition: { duration: 2.5, ease: 'easeInOut' },
      };
    // 偷偷侧瞟：rotate 8 回瞟 + x 4 侧探 + scale 1.03 伸头看一眼
    case 'sideeye':
      return {
        initial: { rotate: 0, x: 0, scale: 1 },
        animate: { rotate: [0, 8, 6, 7.5, 0], x: [0, 4, 3, 4, 0], scale: [1, 1.03, 1.02, 1.03, 1] },
        transition: { duration: 0.95, ease: 'easeOut' },
      };
    // 仔细检查：scale 1.1 放大凑近 + y -3 抬头 + rotate 扫视 ±3 两个来回
    case 'inspect':
      return {
        initial: { scale: 1, y: 0, rotate: 0 },
        animate: {
          scale: [1, 1.1, 1.08, 1.09, 1.07, 1],
          y: [0, -3, -2, -3, -2, 0],
          rotate: [0, -3, 3, -3, 3, 0],
        },
        transition: { duration: 2.1, ease: 'easeInOut' },
      };
    // 听歌跟拍：rotate ±6 与 y ±3 交替跟拍（7 帧）+ x ±2 微漂
    case 'listen':
      return {
        initial: { rotate: 0, y: 0, x: 0 },
        animate: {
          rotate: [0, -6, 6, -5, 5, -3, 0],
          y: [0, -3, 3, -2.5, 2.5, -1.5, 0],
          x: [0, -2, 2, -1.5, 1.5, -1, 0],
        },
        transition: { duration: 2.6, ease: 'easeInOut' },
      };
    // 伸懒腰：scaleY 1.09 拉伸 + y -8 上拔 + scaleX 0.97 变瘦 + 回落
    case 'stretch':
      return {
        initial: { scaleY: 1, y: 0, scaleX: 1 },
        animate: {
          scaleY: [1, 1.09, 1.07, 1.02, 1],
          y: [0, -8, -6, -3, 0],
          scaleX: [1, 0.97, 0.98, 0.99, 1],
        },
        transition: { duration: 1.3, ease: 'easeOut' },
      };
    // 尾鳍挠后脑勺：rotate -12 歪头定住 + y 2 + x 高频小抖 ±1.5（6 帧）
    case 'scratch':
      return {
        initial: { rotate: 0, y: 0, x: 0 },
        animate: {
          rotate: [0, -12, -11, -12, -11, -12, 0],
          y: [0, 2, 2, 2, 2, 2, 0],
          x: [0, 1.5, -1.5, 1.5, -1.5, 1.5, 0],
        },
        transition: { duration: 1.4, ease: 'easeInOut' },
      };
    // 偷偷探头：scale 0.86 缩起 → 0.94 探出 → 0.9 再缩 → 1，y 跟随下沉 8→4→7→0
    case 'peek':
      return {
        initial: { scale: 1, y: 0 },
        animate: { scale: [1, 0.86, 0.94, 0.9, 1], y: [0, 8, 4, 7, 0] },
        transition: { duration: 1.8, ease: 'easeInOut' },
      };
    // 打哈欠：scaleY 1.08→1.03→1 张弛 + rotate -5→-2→0 仰头 + y -5 上拔舒展
    case 'yawn':
      return {
        initial: { scaleY: 1, rotate: 0, y: 0 },
        animate: { scaleY: [1, 1.08, 1.03, 1], rotate: [0, -5, -2, 0], y: [0, -5, -3, 0] },
        transition: { duration: 1.5, ease: 'easeInOut' },
      };
    // 碎碎念：rotate ±4 两下小歪头 + x 1 微偏，短促含糊
    case 'mutter':
      return {
        initial: { rotate: 0, x: 0 },
        animate: { rotate: [0, -4, 3.5, -2.5, 0], x: [0, 1, -1, 0.5, 0] },
        transition: { duration: 0.85, ease: 'easeInOut' },
      };
    // 看书：rotate ±3 慢晃 + y 微沉，末尾 20% 时间伸懒腰（y -6 + scale 1.06，times 分配）
    case 'read':
      return {
        initial: { rotate: 0, y: 0, scale: 1 },
        animate: {
          rotate: [0, -3, 3, -2.5, 2, 0, 0],
          y: [0, 1.5, 0.5, 1.2, 0.5, -6, 0],
          scale: [1, 1, 1, 1, 1, 1.06, 1],
        },
        transition: { duration: 3.2, times: [0, 0.14, 0.3, 0.46, 0.62, 0.8, 1], ease: 'easeInOut' },
      };
    // 状态动画（状态机驱动，loop）
    // 思考中：rotate ±3 慢节拍 + y 轻缓浮动
    case 'st-thinking':
      return {
        initial: { rotate: 0, y: 0 },
        animate: { rotate: [0, -3, 3, -2.5, 0], y: [0, -1.5, 0, -1, 0] },
        transition: { duration: 1.3, repeat: Infinity, ease: 'easeInOut' },
      };
    // 等提问：rotate -8 定住歪头 + y 微弹两下
    case 'st-question':
      return {
        initial: { rotate: 0, y: 0 },
        animate: { rotate: [0, -8, -8, -8, 0], y: [0, -2, -1, -1.5, 0] },
        transition: { duration: 2.8, repeat: Infinity, ease: 'easeInOut' },
      };
    // 庆祝：y 三连跳（-14/-6/-16/0）+ rotate 欢呼摆 ±6 + scale 1.04 脉动
    case 'st-celebrate':
      return {
        initial: { y: 0, rotate: 0, scale: 1 },
        animate: {
          y: [0, -14, -6, -16, 0],
          rotate: [0, 6, -4, 5, 0],
          scale: [1, 1.04, 1.02, 1.04, 1],
        },
        transition: { duration: 1.5, repeat: Infinity, ease: 'easeOut' },
      };
    // 出错：x 高频震 ±3（7 帧）+ rotate ±1.5 跟着抖
    case 'st-error':
      return {
        initial: { x: 0, rotate: 0 },
        animate: { x: [0, -3, 3, -3, 3, -2.5, 0], rotate: [0, 1.5, -1.5, 1.5, -1.5, 1, 0] },
        transition: { duration: 0.5, repeat: Infinity, ease: 'linear' },
      };
    // 甩晕：rotate 大幅摇摆衰减（-14/10/-11/7/-6/0）+ x 漂 ±6 + scale 0.98 失神缩
    case 'st-dizzy':
      return {
        initial: { rotate: 0, x: 0, scale: 1 },
        animate: {
          rotate: [0, -14, 10, -11, 7, -6, 0],
          x: [0, 6, -6, 5, -4, 3, 0],
          scale: [1, 0.98, 0.98, 0.98, 0.98, 0.99, 1],
        },
        transition: { duration: 2.6, ease: 'easeInOut' },
      };
    default:
      return { initial: {}, animate: {}, transition: { duration: 0.2 } };
  }
}

const ST_ANIM: Partial<Record<string, string>> = {
  thinking: 'st-thinking',
  waitingQuestion: 'st-question',
  waitingApproval: 'st-question',
  celebrating: 'st-celebrate',
  error: 'st-error',
  dizzy: 'st-dizzy',
};

/* ============================== 桌宠渲染器 ============================== */

/** 悬浮球样式选项元数据（v4.9.12：六款，见 lib/ios/ball-skins.ts） */
/** v4.9.16 眼睛叠层等工具上方；BALL_STYLES/BallStyleCapsule 已随语音球胶囊删除（机主令「语音助手上面不要显示全部样式」） */

/** 角色娘情绪滤镜近似（v4.9.12「动作跟鲸鲸一样」：单图无表情差分——
 *  用亮度/饱和度微调模拟情绪；眨眼/摸头泛红由渲染层叠加处理） */
const CHAR_EXPR_FILTER: Partial<Record<WhaleExpr, string>> = {
  happy: 'brightness(1.07) saturate(1.12)',
  angry: 'brightness(1.02) saturate(1.18)',
  shy: 'brightness(1.05) saturate(1.14)',
  eat: 'brightness(1.04) saturate(1.08)',
  wink: 'brightness(1.05) saturate(1.06)',
  sad: 'brightness(0.94) saturate(0.86)',
  think: 'brightness(0.99) saturate(0.98)',
  dizzy: 'brightness(0.97) saturate(0.95)',
  oh: 'brightness(1.03) saturate(1.05)',
};

/** 3D 玻璃球渲染（v4.9.12 机主令「悬浮球样式，玻璃球，3D」全面重制，灰白基调）：
 * 多层径向渐变球体 + 顶部高光窗 + 次高光点 + 底部环境反光弧 + 内圈折射环 +
 * 一道流光缓缓扫过（fb-glass-glint）+ 贴地柔影——纯 CSS 玩出 3D 玻璃质感。 */
function GlassBall({ ballSize }: { ballSize: number }) {
  return (
    <span
      aria-hidden
      data-testid="float-ball-glass"
      className="absolute left-1/2 top-1/2 block -translate-x-1/2 -translate-y-1/2 rounded-full"
      style={{ width: ballSize, height: ballSize }}
    >
      {/* 球体：灰白多层渐变 + 内高光/暗部 + 外柔影 */}
      <span
        className="absolute inset-0 block overflow-hidden rounded-full"
        style={{
          background:
            'radial-gradient(130% 105% at 33% 24%, rgba(255,255,255,0.99) 0%, rgba(251,252,253,0.95) 26%, rgba(240,241,243,0.9) 48%, rgba(219,222,227,0.92) 74%, rgba(199,203,210,0.96) 100%)',
          boxShadow:
            'inset 0 1.5px 3px rgba(255,255,255,0.96), inset 0 -4px 8px rgba(150,156,167,0.38), inset 0 0 0 1px rgba(255,255,255,0.6), 0 7px 18px rgba(84,90,102,0.28), 0 2px 5px rgba(84,90,102,0.2)',
        }}
      >
        {/* 顶部高光窗（主反射） */}
        <span
          className="absolute left-[15%] top-[11%] block h-[24%] w-[36%] rounded-[50%]"
          style={{ background: 'radial-gradient(62% 66% at 42% 36%, rgba(255,255,255,0.96), rgba(255,255,255,0) 72%)' }}
        />
        {/* 次高光点 */}
        <span className="absolute right-[17%] top-[15%] block h-[10%] w-[14%] rounded-full bg-white/70" />
        {/* 底部环境反光弧（玻璃球底缘收光） */}
        <span
          className="absolute inset-x-[15%] bottom-[7%] block h-[16%] rounded-[50%]"
          style={{
            background: 'linear-gradient(180deg, rgba(255,255,255,0) 8%, rgba(255,255,255,0.5) 58%, rgba(255,255,255,0.8) 100%)',
            filter: 'blur(1px)',
          }}
        />
        {/* 内圈折射环（球壁厚度感） */}
        <span
          className="absolute inset-[10%] block rounded-full"
          style={{ boxShadow: 'inset 0 0 6px rgba(255,255,255,0.85), inset 0 -2px 5px rgba(138,144,155,0.28)' }}
        />
        {/* 流光扫过（3D 玻璃的 glint，7.5s 一道） */}
        <span className="fb-glass-glint absolute inset-y-[-32%] left-0 block w-[36%] rounded-full bg-white/50 blur-[3px]" />
      </span>
      {/* 贴地柔影（浅灰不显脏） */}
      <span className="absolute -bottom-[8%] left-1/2 block h-[10%] w-[56%] -translate-x-1/2 rounded-[50%] bg-[#565B66]/20 blur-[4px]" />
    </span>
  );
}

/* ============================== v4.9.15 眼/手反应叠层（角色娘 + 自定义球） ============================== */

/** 眼/手锚点（v4.9.18 机主令「眼睛还是没对齐」第三轮实测，本轮方法收敛）：
 *  每张立绘跑两路独立测量——(a) 虹膜色连域像素聚类（按各自瞳色掩码：Claude 红棕 /
 *  Grok 蓝紫 / Gemini 左洋红右金 / ChatGPT 紫罗兰——客观、无 VLM 噪声）；
 *  (b) 全身青色网格叠层让 VLM 按刻度读瞳孔中心（网格刻度读数比自由目测稳定得多）。
 *  两路读数差 ≤1% 才采纳，眼位收敛在 ±0.2~0.5%。
 *  eyeW = 实测单眼宽（含睫毛）占立绘宽 %——眼弧/盖板尺寸用实测值。
 *  自定义上传球用 chibi 约定默认锚点 */
interface SkinAnchors {
  eyes: readonly (readonly [number, number])[];
  hands: readonly (readonly [number, number])[];
  /** 单眼宽（含睫毛）占立绘宽百分比；眼弧/眼睑盖板尺寸用 */
  eyeW?: number;
}
/** v4.9.18 双路实测锚点（连域聚类 + 网格刻度读数取中位；手 = 网格袖口读数与旧值折中）。
 *  v4.9.18b 第三轮复核：每只眼再跑「眼部 12× 放大 + 5% 网格」逐眼读数（精度 ±0.5%），
 *  四路读数（虹膜色连域 / 全身网格 / 头部裁剪 / 眼部放大）收敛 ≤1% 后取中位定稿。 */
const CHAR_ANCHORS: Record<'blossom' | 'vampire' | 'starcat' | 'dragon', SkinAnchors> = {
  // Claude：左眼 (38.5,32.1) / 右眼 (58.0,29.8)；袖口 (21,61)/(76.5,58)
  blossom: { eyes: [[38.5, 32.1], [58.0, 29.8]], hands: [[21, 61], [76.5, 58]], eyeW: 10.4 },
  // Grok：左眼 (43.1,35.3) / 右眼 (57.3,32.4)；手 (27,56)/(72.5,57)
  vampire: { eyes: [[43.1, 35.3], [57.3, 32.4]], hands: [[27, 56], [72.5, 57]], eyeW: 10.2 },
  // Gemini：洋红左眼 (43.0,21.6) / 金瞳右眼 (55.4,19.5)（异色瞳+头微歪）；手在翅膀/法杖外侧 (10.5,37)/(88.5,34.5)
  starcat: { eyes: [[43.0, 21.6], [55.4, 19.5]], hands: [[10.5, 37], [88.5, 34.5]], eyeW: 7.4 },
  // ChatGPT：左眼 (38.7,34.4) / 右眼 (56.0,31.8)；叉腰手 (34.5,59)/(55.5,59)
  dragon: { eyes: [[38.7, 34.4], [56.0, 31.8]], hands: [[34.5, 59], [55.5, 59]], eyeW: 9.3 },
};
/** 自定义上传球：chibi 约定锚点（眼 ~30% 高、手 ~60% 高），对不上也不碍事——
 *  眼睛叠层带「眼睑盖板」（v4.9.16）：先把画好的眼睛盖住再画反应线，不再出现
 *  「画的眼睛和贴的眼睛叠在一起」的错位感 */
const DEFAULT_ANCHORS: SkinAnchors = { eyes: [[38, 30], [62, 30]], hands: [[20, 60], [80, 60]], eyeW: 10 };

/** v4.9.21 自定义球眼位标定 → 叠层锚点：两眼中心按用户标定、眼宽按眼距推算
 *  （眼中心距 ≈ 2.4 倍眼宽，钳 5.5~13%）；手部道具（挥弧/比耶/小本子/耳机）也按
 *  眼位推算（跟眼距等比：手臂 ≈ 眼外侧 1.3 倍眼距、眼下 1.3 倍眼距处）——
 *  窄身/宽身立绘都贴着身体，不再钉死在画布 20%/80% 固定点上 */
function customSkinAnchorsOf(a: CustomSkinAnchors): SkinAnchors {
  const gap = Math.max(4, Math.abs(a.right[0] - a.left[0]));
  const cx = (a.left[0] + a.right[0]) / 2;
  const eyeY = (a.left[1] + a.right[1]) / 2;
  const cl = (v: number) => Math.min(98, Math.max(2, Math.round(v * 10) / 10));
  const handY = cl(eyeY + gap * 1.3);
  return {
    eyes: [a.left, a.right],
    hands: [
      [cl(cx - gap * 1.3), handY],
      [cl(cx + gap * 1.3), handY],
    ],
    eyeW: Math.min(13, Math.max(5.5, gap * 0.42)),
  };
}

/** 眼睛叠层种类 */
type CharEyeKind = 'closed' | 'happy' | 'dizzy' | 'xx' | 'wink' | 'droopy' | 'angry' | 'oh';

/** 双层描边小图形（白色晕底 + 深墨线，任何底色立绘上都看得清） */
const GLYPH_BACK = 'rgba(255,255,255,0.92)';
const GLYPH_INK = 'rgba(56,60,70,0.95)';
function inkPath(d: string, sw = 2.2) {
  return (
    <>
      <path d={d} stroke={GLYPH_BACK} strokeWidth={sw + 2.8} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d={d} stroke={GLYPH_INK} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>
  );
}
/** 眼弧 viewBox 固定 24×16（比例 2:1.33） */
function EyeGlyphSvg({ w, children }: { w: number; children: React.ReactNode }) {
  return (
    <svg width={w} height={w * (16 / 24)} viewBox="0 0 24 16" fill="none" aria-hidden>
      {children}
    </svg>
  );
}

/* ============================== v4.9.21 自定义球脸部动画（删除重建） ==============================
 * 旧版（v4.9.15~20）问题：任意图按「chibi 约定锚点」贴白色眼睑盖板 + 画反应线，
 * 眼位几乎必错——白椭圆像补丁贴在半空，表情线悬在脸外。本轮按机主令删除重建：
 *  1) 脸部叠层只在「眼位已标定」时启用（样式库把两颗准星拖到双眼上，10 秒搞定；
 *     未标定的图保持干净原图 + 全图情绪滤镜 + 轻微眨眼压扁——绝不错位贴片）；
 *  2) 眼睑盖板不再是固定白色——图片加载时 canvas 采样眼位周边平均色做「肤色
 *     眼睑」，盖板与立绘融为一体；
 *  3) 反应线沿用双层描边（白晕底 + 深墨线）保证任何底色可读，配合标定眼位精准落笔；
 *  4) 腮红/鼓腮/眼泪/眼镜全部按标定眼位 + 眼距自适应（任何脸型不再飘出脸外）。
 *  内置皮肤（小鲸鲸差分/四位角色娘差分/玻璃球）零改动。 */

/** 眼睑采样色（"r,g,b" 字符串，渲染时拼 rgba）；null = 采样失败 → 中性浅肤兜底 */
type LidColors = readonly [string, string] | null;
const NEUTRAL_LID = '236,229,224';

/** 采样缓存（img 尾 96 字符 + 锚点为键；重渲染/眨眼重放不重复采样） */
const lidColorCache = new Map<string, [string, string]>();

/** 图片眼位周边肤色采样：画到 96px 宽小画布（data URL 同源不污染画布），
 *  以眼睛为中心取「环形」样本（8 方向 × 2 圈半径 = 16 点，半径 ≈ 2 倍眼半径）——
 *  环形避开瞳仁/睫毛本体，逐通道取中位数（个别方向吃到眉毛/头发/留白也不拉偏），
 *  得到眼周肤色的眼睑底色。失败（图未加载/画布不可用/全透明）返回 null 走兜底色。 */
function sampleLidColors(imgUrl: string, anchors: CustomSkinAnchors): Promise<[string, string] | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const w = 96;
        const h = Math.max(8, Math.round((w * img.naturalHeight) / Math.max(1, img.naturalWidth)));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        const at = (x: number, y: number): [number, number, number] | null => {
          const xx = Math.max(0, Math.min(w - 1, Math.round(x)));
          const yy = Math.max(0, Math.min(h - 1, Math.round(y)));
          const i = (yy * w + xx) * 4;
          if (data[i + 3] < 40) return null; // 去底后的透明区跳过
          return [data[i], data[i + 1], data[i + 2]];
        };
        const median = (arr: number[]): number => {
          if (!arr.length) return -1;
          const s = [...arr].sort((a, b) => a - b);
          return s[Math.floor(s.length / 2)];
        };
        // 眼距（画布 px）：环半径 ≈ 眼距 × 0.45（约 2 倍眼半径，落在眼周皮肤上）
        const eyeGapPx = Math.max(3, (Math.abs(anchors.right[0] - anchors.left[0]) / 100) * w);
        const sample = (p: readonly [number, number]): string | null => {
          const cx = (p[0] / 100) * w;
          const cy = (p[1] / 100) * h;
          const rs: number[] = [];
          const gs: number[] = [];
          const bs: number[] = [];
          for (let a = 0; a < 8; a++) {
            const ang = (a / 8) * Math.PI * 2;
            for (const mul of [1, 1.5]) {
              const px = at(cx + Math.cos(ang) * eyeGapPx * 0.45 * mul, cy + Math.sin(ang) * eyeGapPx * 0.45 * mul);
              if (px) {
                rs.push(px[0]);
                gs.push(px[1]);
                bs.push(px[2]);
              }
            }
          }
          const r = median(rs);
          const g = median(gs);
          const b = median(bs);
          if (r < 0 || g < 0 || b < 0) return null;
          return `${r},${g},${b}`;
        };
        const l = sample(anchors.left);
        const r = sample(anchors.right);
        if (!l || !r) return resolve(null);
        resolve([l, r]);
      } catch {
        resolve(null); // 画布污染/异常：走中性兜底色
      }
    };
    img.src = imgUrl;
  });
}

/** 组件内用：按当前图 + 标定取眼睑肤色（带缓存；锚点变化重新采样） */
function useLidColors(imgUrl: string | undefined, anchors: CustomSkinAnchors | undefined): LidColors {
  const [colors, setColors] = useState<LidColors>(null);
  const akey = anchors ? `${anchors.left[0]},${anchors.left[1]},${anchors.right[0]},${anchors.right[1]}` : '';
  useEffect(() => {
    if (!imgUrl || !anchors) {
      setColors(null);
      return;
    }
    const cacheKey = `${imgUrl.slice(-96)}|${akey}`;
    const hit = lidColorCache.get(cacheKey);
    if (hit) {
      setColors(hit);
      return;
    }
    let alive = true;
    void sampleLidColors(imgUrl, anchors).then((out) => {
      if (!alive || !out) return;
      lidColorCache.set(cacheKey, out);
      setColors(out);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 依赖 img+锚点坐标串；anchors 对象每次渲染可能是新引用，坐标串才是真依赖
  }, [imgUrl, akey]);
  return colors;
}

/** 自定义球眼睛叠层（v4.9.21 重建版）：肤色眼睑盖板（canvas 采样色渐变——
 *  中心实、边缘软融进立绘）+ 双层描边反应线。kind 语义与旧版一致
 *  （closed/happy/dizzy/xx/wink/droopy/angry/oh）。 */
function CustomFaceEyes({
  kind,
  anchors,
  w,
  seq,
  lidColors,
}: {
  kind: CharEyeKind;
  anchors: SkinAnchors;
  w: number;
  seq: number;
  lidColors: LidColors;
}) {
  const gap = Math.abs(anchors.eyes[1][0] - anchors.eyes[0][0]);
  const eyeFrac = anchors.eyeW ? anchors.eyeW / 100 : Math.min(0.28, Math.max(0.055, (gap * 0.42) / 100));
  const eyeW = Math.max(9, Math.round(w * eyeFrac));
  return (
    <span key={`cface-${seq}`} data-testid={`custom-eyes-${kind}`} className="pointer-events-none absolute inset-0 block">
      {anchors.eyes.map(([x, y], i) => {
        const lid = lidColors ? lidColors[i] : NEUTRAL_LID;
        // wink：左眼冒星星不盖板；dizzy 晕圈是叠加型不盖板；其余先盖「肤色眼睑」再画反应线
        const needsLid = kind !== 'dizzy' && !(kind === 'wink' && i === 0);
        return (
          <span
            key={i}
            className="absolute flex items-center justify-center"
            style={{ left: `${x}%`, top: `${y}%`, transform: 'translate(-50% -50%)' }}
          >
            {needsLid ? (
              <motion.span
                key={`lid-${seq}`}
                className="absolute block"
                style={{
                  width: Math.max(11, Math.round(eyeW * 1.32)),
                  height: Math.max(9, Math.round(eyeW * 1.14)),
                  x: '-50%',
                  y: '-50%',
                  borderRadius: '50%',
                  background: `radial-gradient(60% 72% at 50% 44%, rgba(${lid},0.97) 0%, rgba(${lid},0.92) 48%, rgba(${lid},0.42) 74%, rgba(${lid},0) 100%)`,
                  boxShadow: 'inset 0 -1.2px 2.5px rgba(70,58,50,0.12)',
                  filter: 'blur(0.9px)',
                }}
                initial={{ opacity: 0, scaleY: 0.35 }}
                animate={{ opacity: 1, scaleY: 1 }}
                transition={{ duration: 0.085, ease: 'easeOut' }}
              />
            ) : null}
            {kind === 'dizzy' ? (
              <motion.span
                className="block"
                style={{ width: eyeW, height: eyeW }}
                animate={{ rotate: 360 }}
                transition={{ duration: 2.4, repeat: Infinity, ease: 'linear' }}
              >
                <svg width={eyeW} height={eyeW} viewBox="0 0 24 24" fill="none" aria-hidden>
                  <circle cx="12" cy="12" r="9" stroke={GLYPH_BACK} strokeWidth="5" fill="none" />
                  <circle cx="12" cy="12" r="9" stroke={GLYPH_INK} strokeWidth="2.4" fill="none" />
                  <circle cx="12" cy="12" r="3.4" stroke={GLYPH_INK} strokeWidth="2.2" fill="none" />
                  <path d="M12 12 L21 12" stroke={GLYPH_INK} strokeWidth="2.2" strokeLinecap="round" />
                </svg>
              </motion.span>
            ) : kind === 'wink' && i === 0 ? (
              // 单眼眨：闭一只眼，另一只眼旁边冒星星
              <motion.span
                className="relative block"
                initial={{ scale: 0.3, opacity: 0, rotate: -24 }}
                animate={{ scale: 1, opacity: 1, rotate: 10 }}
                transition={{ type: 'spring', stiffness: 420, damping: 18 }}
              >
                <Star size={Math.max(9, Math.round(eyeW * 0.62))} className="fill-[#F6C445] text-[#E8A81C] drop-shadow-[0_1px_2px_rgba(246,196,69,0.55)]" strokeWidth={0} />
              </motion.span>
            ) : kind === 'xx' ? (
              <EyeGlyphSvg w={eyeW}>{inkPath('M7 4 L17 12 M17 4 L7 12', 2.2)}</EyeGlyphSvg>
            ) : kind === 'oh' ? (
              <EyeGlyphSvg w={eyeW}>
                <circle cx="12" cy="8" r="5.4" stroke={GLYPH_BACK} strokeWidth="5" fill="none" />
                <circle cx="12" cy="8" r="5.4" stroke={GLYPH_INK} strokeWidth="2.3" fill="none" />
              </EyeGlyphSvg>
            ) : kind === 'angry' ? (
              <EyeGlyphSvg w={eyeW}>{inkPath(i === 0 ? 'M4 4 L20 9' : 'M4 9 L20 4', 2.2)}</EyeGlyphSvg>
            ) : kind === 'happy' ? (
              <EyeGlyphSvg w={eyeW}>{inkPath('M3 12.5 Q12 3.5 21 12.5', 2.2)}</EyeGlyphSvg>
            ) : kind === 'droopy' ? (
              <EyeGlyphSvg w={eyeW}>{inkPath('M3 10.5 Q12 15 21 10.5', 2.2)}</EyeGlyphSvg>
            ) : kind === 'wink' ? (
              <EyeGlyphSvg w={eyeW}>{inkPath('M3 9 Q12 14.5 21 9', 2.2)}</EyeGlyphSvg>
            ) : (
              <EyeGlyphSvg w={eyeW}>{inkPath('M3 9 Q12 14 21 9', 2.2)}</EyeGlyphSvg>
            )}
          </span>
        );
      })}
    </span>
  );
}

/** 自定义球腮红（重建版）：按标定眼距自适应——眼下外侧两团柔粉 */
function CustomFaceBlush({ anchors, w }: { anchors: SkinAnchors; w: number }) {
  const [lx, ly] = anchors.eyes[0];
  const [rx, ry] = anchors.eyes[1];
  const gap = Math.max(6, Math.abs(rx - lx));
  const off = Math.min(9, Math.max(3, gap * 0.34));
  const bw = Math.max(10, Math.round((w * gap * 0.6) / 100));
  return (
    <span aria-hidden data-testid="custom-blush" className="pointer-events-none absolute inset-0 block">
      <span
        className="absolute rounded-full bg-[#FF8FA3]/55 blur-[5px]"
        style={{ left: `${lx - off}%`, top: `${ly + gap * 0.28}%`, width: bw, height: bw * 0.55, transform: 'translate(-50% -50%)' }}
      />
      <span
        className="absolute rounded-full bg-[#FF8FA3]/55 blur-[5px]"
        style={{ left: `${rx + off}%`, top: `${ry + gap * 0.28}%`, width: bw, height: bw * 0.55, transform: 'translate(-50% -50%)' }}
      />
    </span>
  );
}

/** 自定义球腮帮鼓包（重建版）：两颊被揪起鼓鼓的，位置/大小按标定眼距自适应 */
function CustomFacePuff({ anchors, w, seq }: { anchors: SkinAnchors; w: number; seq: number }) {
  const gap = Math.max(6, Math.abs(anchors.eyes[1][0] - anchors.eyes[0][0]));
  const off = Math.min(8, Math.max(2.8, gap * 0.26));
  const size = Math.max(9, Math.round((w * gap * 0.66) / 100));
  return (
    <span key={`cpuff-${seq}`} data-testid="custom-puff" className="pointer-events-none absolute inset-0 block">
      {anchors.eyes.map(([x, y], i) => (
        <motion.span
          key={i}
          className="absolute rounded-full"
          style={{
            left: `${x + (i === 0 ? -off : off)}%`,
            top: `${y + gap * 0.26}%`,
            width: size,
            height: size * 0.8,
            x: '-50%',
            y: '-50%',
            background: 'radial-gradient(circle at 42% 38%, rgba(255,255,255,0.9), rgba(255,219,226,0.68) 72%, rgba(255,197,208,0.4) 100%)',
            boxShadow: 'inset 0 -2px 4px rgba(233,164,180,0.45)',
          }}
          initial={{ scale: 0.5, opacity: 0 }}
          animate={{ scale: [0.5, 1.16, 1, 1.12], opacity: [0, 1, 1, 1] }}
          transition={{ duration: 0.9, ease: 'easeOut' }}
        />
      ))}
    </span>
  );
}

/** 自定义球眼泪（重建版）：泪珠从标定眼角滑落 */
function CustomFaceTears({ anchors, w, seq }: { anchors: SkinAnchors; w: number; seq: number }) {
  const gap = Math.max(6, Math.abs(anchors.eyes[1][0] - anchors.eyes[0][0]));
  const sz = Math.max(8, Math.round((w * gap * 0.5) / 100));
  return (
    <span key={`ctears-${seq}`} data-testid="custom-tears" className="pointer-events-none absolute inset-0 block">
      {anchors.eyes.map(([x, y], i) => (
        <motion.span
          key={i}
          className="absolute block"
          style={{ left: `${x + (i === 0 ? -2.5 : 2.5)}%`, top: `${y + gap * 0.12}%` }}
          initial={{ opacity: 0, y: 0, scale: 0.6 }}
          animate={{ opacity: [0, 0.95, 0.9, 0], y: [0, 4, 10, 16], scale: [0.6, 1, 1, 0.85] }}
          transition={{ duration: 1.7, delay: i * 0.4, ease: 'easeIn' }}
        >
          <Droplets size={sz} className="fill-[#7FB9E8] text-[#7FB9E8]" strokeWidth={0} />
        </motion.span>
      ))}
    </span>
  );
}

/** 自定义球圆眼镜（重建版）：仔细检查动作——镜片各自以标定眼位为中心，
 *  鼻梁桥自适应横跨两眼间，任何眼距都对得上（旧版钉死 25%/75% 的错位根除） */
function CustomFaceGlasses({ anchors, w, seq }: { anchors: SkinAnchors; w: number; seq: number }) {
  const [lx, ly] = anchors.eyes[0];
  const [rx, ry] = anchors.eyes[1];
  const gap = Math.max(7, Math.abs(rx - lx));
  const eyeFrac = anchors.eyeW ? anchors.eyeW / 100 : Math.min(0.13, Math.max(0.055, (gap * 0.42) / 100));
  const lensD = Math.max(11, Math.round(w * eyeFrac * 1.7)); // 镜片直径 ≈ 眼宽 ×1.7
  const gapPx = Math.round((gap / 100) * w); // 两眼间距(px)
  const padX = Math.round(lensD * 0.42); // 镜腿钩的外伸余量
  const gw = padX * 2 + lensD * 2 + gapPx;
  const gh = Math.max(9, Math.round(lensD * 0.72));
  const r = lensD / 2;
  const cL = padX + r; // 左镜片中心 = 左眼正上
  const cR = cL + gapPx; // 右镜片中心 = 右眼正上
  const cyG = gh / 2;
  const cy = (ly + ry) / 2;
  const cx = (lx + rx) / 2;
  const swB = Math.max(4, r * 0.34); // 白晕描边
  const swI = Math.max(1.7, r * 0.15); // 墨线描边
  // 桥（两镜片之间）与镜腿（外侧小钩）
  const bridge = `M${cL + r * 0.72} ${cyG - r * 0.62} Q${(cL + cR) / 2} ${cyG - r * 1.3} ${cR - r * 0.72} ${cyG - r * 0.62}`;
  const templeL = `M${cL - r * 0.92} ${cyG - r * 0.3} Q${cL - r * 1.5} ${cyG + r * 0.05} ${cL - r * 1.28} ${cyG + r * 0.62}`;
  const templeR = `M${cR + r * 0.92} ${cyG - r * 0.3} Q${cR + r * 1.5} ${cyG + r * 0.05} ${cR + r * 1.28} ${cyG + r * 0.62}`;
  return (
    <motion.span
      key={`cglasses-${seq}`}
      data-testid="custom-glasses"
      className="pointer-events-none absolute block"
      style={{ left: `${cx}%`, top: `${cy}%`, width: gw, height: gh, x: '-50%', y: '-50%' }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, y: ['-50%', '-53%', '-50%'] }}
      transition={{ y: { duration: 1.9, repeat: Infinity, ease: 'easeInOut' }, opacity: { duration: 0.18 } }}
    >
      <svg width={gw} height={gh} viewBox={`0 0 ${gw} ${gh}`} fill="none" aria-hidden>
        <circle cx={cL} cy={cyG} r={r} stroke={GLYPH_BACK} strokeWidth={swB} fill="none" />
        <circle cx={cR} cy={cyG} r={r} stroke={GLYPH_BACK} strokeWidth={swB} fill="none" />
        <path d={bridge} stroke={GLYPH_BACK} strokeWidth={swB} strokeLinecap="round" fill="none" />
        <path d={templeL} stroke={GLYPH_BACK} strokeWidth={swB} strokeLinecap="round" fill="none" />
        <path d={templeR} stroke={GLYPH_BACK} strokeWidth={swB} strokeLinecap="round" fill="none" />
        <circle cx={cL} cy={cyG} r={r} stroke={GLYPH_INK} strokeWidth={swI} fill="none" />
        <circle cx={cR} cy={cyG} r={r} stroke={GLYPH_INK} strokeWidth={swI} fill="none" />
        <path d={bridge} stroke={GLYPH_INK} strokeWidth={swI} strokeLinecap="round" fill="none" />
        <path d={templeL} stroke={GLYPH_INK} strokeWidth={swI} strokeLinecap="round" fill="none" />
        <path d={templeR} stroke={GLYPH_INK} strokeWidth={swI} strokeLinecap="round" fill="none" />
        <path d={`M${cL - r * 0.28} ${cyG - r * 0.45} Q${cL} ${cyG - r * 0.82} ${cL + r * 0.3} ${cyG - r * 0.5}`} stroke="rgba(255,255,255,0.95)" strokeWidth={Math.max(1.2, r * 0.1)} strokeLinecap="round" fill="none" />
        <path d={`M${cR - r * 0.28} ${cyG - r * 0.45} Q${cR} ${cyG - r * 0.82} ${cR + r * 0.3} ${cyG - r * 0.5}`} stroke="rgba(255,255,255,0.95)" strokeWidth={Math.max(1.2, r * 0.1)} strokeLinecap="round" fill="none" />
      </svg>
    </motion.span>
  );
}

/** 挥手轨迹（挥手/抱抱：手部两侧的小弧线在动——「手在挥」） */
function CharHandWave({ anchors, w, seq }: { anchors: SkinAnchors; w: number; seq: number }) {
  const aw = Math.max(10, Math.round(w * 0.13));
  return (
    <span key={`wave-${seq}`} className="pointer-events-none absolute inset-0 block">
      {anchors.hands.map(([x, y], i) => (
        <span key={i} className="absolute block" style={{ left: `${x}%`, top: `${y}%`, transform: 'translate(-50% -50%)' }}>
          <motion.span
            className="block"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 1, 0.35, 1, 0], x: [0, i === 0 ? -5 : 5, 0, i === 0 ? -4 : 4, 0] }}
            transition={{ duration: 1.15, delay: i * 0.32, repeat: 1, ease: 'easeInOut' }}
          >
            <svg width={aw} height={Math.round(aw * 0.68)} viewBox="0 0 18 12" fill="none" aria-hidden>
              {inkPath('M2.5 9 Q9 2 15.5 9', 2)}
              {inkPath('M5 11 Q9 6.5 13 11', 1.6)}
            </svg>
          </motion.span>
        </span>
      ))}
    </span>
  );
}

/** 比耶 V 手势（wink：右手上比出 ✌ + 小星星） */
function CharVee({ anchors, w, seq }: { anchors: SkinAnchors; w: number; seq: number }) {
  const [hx, hy] = anchors.hands[1];
  const s = Math.max(13, Math.round(w * 0.17));
  return (
    <span key={`vee-${seq}`} className="pointer-events-none absolute inset-0 block">
      <motion.span
        className="absolute block"
        style={{ left: `${hx}%`, top: `${hy}%`, x: '-50%', y: '-100%' }}
        initial={{ scale: 0.3, opacity: 0, rotate: -18 }}
        animate={{ scale: 1, opacity: 1, rotate: 8 }}
        transition={{ type: 'spring', stiffness: 400, damping: 17 }}
      >
        <svg width={s} height={s} viewBox="0 0 20 20" fill="none" aria-hidden>
          <path d="M7 12.5 L6 3" stroke={GLYPH_BACK} strokeWidth="4.6" strokeLinecap="round" />
          <path d="M11 12.5 L11 2.2" stroke={GLYPH_BACK} strokeWidth="4.6" strokeLinecap="round" />
          <path d="M3.5 11 Q3.5 19 10 19 Q16.5 19 16.5 11" stroke={GLYPH_BACK} strokeWidth="5" strokeLinecap="round" fill="none" />
          <path d="M7 12.5 L6 3" stroke={GLYPH_INK} strokeWidth="2.3" strokeLinecap="round" />
          <path d="M11 12.5 L11 2.2" stroke={GLYPH_INK} strokeWidth="2.3" strokeLinecap="round" />
          <path d="M3.5 11 Q3.5 19 10 19 Q16.5 19 16.5 11" stroke={GLYPH_INK} strokeWidth="2.1" strokeLinecap="round" fill="none" />
        </svg>
      </motion.span>
      <motion.span
        className="absolute block"
        style={{ left: `${hx + 6}%`, top: `${hy - 6}%` }}
        initial={{ scale: 0.2, opacity: 0 }}
        animate={{ scale: [0.2, 1, 0.7], opacity: [0, 1, 0] }}
        transition={{ duration: 0.85, delay: 0.25, ease: 'easeOut' }}
      >
        <Star size={Math.max(8, Math.round(s * 0.5))} className="fill-[#F6C445] text-[#E8A81C]" strokeWidth={0} />
      </motion.span>
    </span>
  );
}

/** 捧小笔记本（看书模式：胸前翻开的小本子轻轻晃，页线+书签） */
function CharNotebook({ anchors, w, seq }: { anchors: SkinAnchors; w: number; seq: number }) {
  const midX = (anchors.eyes[0][0] + anchors.eyes[1][0]) / 2;
  const handY = (anchors.hands[0][1] + anchors.hands[1][1]) / 2;
  const nw = Math.max(17, Math.round(w * 0.26));
  const nh = Math.round(nw * 0.78);
  return (
    <motion.span
      key={`notebook-${seq}`}
      className="pointer-events-none absolute block"
      style={{ left: `${midX}%`, top: `${Math.max(handY - 8, 40)}%`, width: nw, height: nh, x: '-50%', y: '-50%' }}
      initial={{ y: '-56%', opacity: 0, rotate: -5 }}
      animate={{ y: '-50%', opacity: 1, rotate: [-3.5, 3, -2.5, 3, -3.5] }}
      transition={{
        y: { type: 'spring', stiffness: 360, damping: 22 },
        opacity: { duration: 0.22 },
        rotate: { duration: 3.4, repeat: Infinity, ease: 'easeInOut' },
      }}
    >
      <svg width={nw} height={nh} viewBox="0 0 26 20" fill="none" aria-hidden>
        <rect x="3" y="2.5" width="20" height="15.5" rx="2.6" stroke={GLYPH_BACK} strokeWidth="4.4" fill="rgba(255,255,255,0.9)" />
        <rect x="3" y="2.5" width="20" height="15.5" rx="2.6" stroke={GLYPH_INK} strokeWidth="2" fill="rgba(255,255,255,0.9)" />
        <path d="M13 3 V17.5" stroke={GLYPH_INK} strokeWidth="1.8" strokeLinecap="round" />
        <path d="M6 7.5 H10.5 M15.5 7.5 H20 M6 10.5 H10.5 M15.5 10.5 H20 M6 13.5 H10.5 M15.5 13.5 H18.5" stroke="rgba(56,60,70,0.55)" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M9 2.5 V0.5 M17 2.5 V0.5" stroke={GLYPH_INK} strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </motion.span>
  );
}

/* ============================== v4.9.16 场景小道具（状态机驱动） ==============================
 * 机主令「听歌戴耳机一起听 / 打字显示敲键盘 / 阅读捧书看 / 充电睡觉 / 低电着急 / 深夜犯困」：
 * 状态机（user-state.ts）裁决出 UserScenario → 本层播对应场景动画 + 场景小道具。
 * （v4.9.16 机主令「语音助手上面不要显示全部样式」——语音助手球头顶的样式选择胶囊整件删除；
 *   语音球/全局样式都在 设置›悬浮工具›悬浮助手 里选。） */

/** 场景台词池（切入一句 + 稳定期周期氛围） */
const SCN_ENTER_LINES: Record<string, readonly string[]> = {
  music: ['♪ 戴上耳机陪你听！', '♪ 这首我来陪你一起听～', '耳机戴好，开听！'],
  typing: ['你打字，我也打字！', '噼里啪啦——一起干活！', '键盘给我留一半！'],
  reading: ['你看书，我也看书～', '捧好小本本，安静陪你读'],
  charging: ['趴在电线上眯一会儿 zzz', '充电中…先眯为敬 zzz', '电充好了就满血陪你玩~'],
  lowbattery: ['电量告急！快去充电！', '省电！省电！省电！'],
  night: ['都这个点了还不睡呀…', '再玩下去明天黑眼圈我可不背锅哦'],
  idle: [],
};
const SCN_AMBIENT_LINES: Record<string, readonly string[]> = {
  music: ['♪ 还在听哦～', '♪ 摇摆摇摆～', '这歌不错诶'],
  typing: ['你打得好快，我跟不上啦', '噼里啪啦噼里啪啦…', '打完这段记得休息下手手'],
  reading: ['看到精彩的地方了…', '这页写得好有意思', '翻页～'],
  charging: ['充电 zzZ…', '梦里都在充电…'],
  lowbattery: ['省电省电！', '还没充上电吗！'],
  night: ['夜深了…陪你熬', '困了就睡，别硬撑哦'],
  idle: [],
};

/* ---- 耳机道具局部常量（纯视觉）：点缀色与 BallNotes 的 #335C8D/#5FA3D1 呼应，
 *  透明度 ≤0.9 防脏；弧线常量把头带双弧写在一处方便整体调形 ---- */
const HP_ACCENT = 'rgba(95,163,209,0.85)'; // 头带内侧高光细弧
const HP_PAD = 'rgba(95,163,209,0.38)'; // 凸出耳垫的软棉填充
const HP_LOGO = 'rgba(95,163,209,0.88)'; // 耳罩中心 logo 点
const HP_BAND_OUT = 'M15.5 24 Q50 -1 84.5 24'; // 头带外弧主梁（墨线）
const HP_BAND_IN = 'M15.5 29.5 Q50 4.5 84.5 29.5'; // 头带内侧弧（外弧整体下移，平行双弧）

/** 耳机道具（MUSIC：戴上耳机跟着一起听；打字/看书时也保留——道具可叠加）。
 *  跟随身体层（在立绘/差分同层内渲染，随呼吸摇摆一起动）。
 *  v4.9.22 造型重制（机主令「精致小耳机」，门控/锚点/节奏零改动）：
 *  - 分层：白色晕底（深色/花色皮肤上保可读）→ 头带层（外弧墨线主梁 + 内侧淡蓝
 *    高光细弧形成金属层次）→ 耳罩层（径向渐变磨砂质感的圆角方形耳罩 + 内侧凸出
 *    耳垫软棉）→ 高光层（顶部铰链小圆点 + 罩面高光弧 + 中心 logo 点）；
 *  - 动效：入场「落下戴上」（自上方掉落 + 低阻尼 spring 轻微过冲回弹）；ambient
 *    改「跟拍点头」（±1.6deg、1.9s 与球身音乐态 bob 同周期）；耳罩后垫模糊
 *    淡蓝椭圆呼吸发光（box-shadow 不适用 SVG，用高斯模糊椭圆替代）；
 *  - 尺寸约束：宿主球仅 38px、耳机占球宽约 37%——线特征不细于 2 个 SVG 单位，
 *    细节靠填充色块而非细线保小尺寸可读；渐变/滤镜 id 用 useId 防多球实例撞 id。 */
function HeadphoneProp({ anchors, w }: { anchors: SkinAnchors; w: number }) {
  const [lx, ly] = anchors.eyes[0];
  const [rx, ry] = anchors.eyes[1];
  const cx = (lx + rx) / 2;
  const cy = (ly + ry) / 2;
  const spanPct = Math.max(rx - lx, 16);
  const bw = Math.max(30, Math.round((w * (spanPct + 13)) / 100));
  const bh = Math.round(bw * 0.44);
  // 渐变/滤镜 id 去掉 useId 自带的冒号等符号，拼进 url(#...) 引用
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <AnimatePresence>
      <motion.span
        key="scn-headphone"
        className="pointer-events-none absolute block"
        style={{ left: `${cx}%`, top: `${cy - 9}%`, width: bw, height: bh, x: '-50%', y: '-50%' }}
        /* 入场「落下戴上」：y -135%（38px 球上约 -12px）自上方掉落，
         * 低阻尼 spring 落位时轻微过冲回弹一下再戴稳 */
        initial={{ opacity: 0, y: '-135%', scale: 0.78 }}
        animate={{ opacity: 1, y: '-50%', scale: 1, rotate: [0, -1.6, 1.6, 0] }}
        exit={{ opacity: 0, y: '-72%', scale: 0.82, transition: { duration: 0.26, ease: 'easeOut' } }}
        transition={{
          y: { type: 'spring', stiffness: 300, damping: 15 },
          scale: { type: 'spring', stiffness: 320, damping: 17 },
          opacity: { duration: 0.2 },
          /* 跟拍点头：±1.6deg、1.9s 与球身音乐态 bob 同周期 */
          rotate: { duration: 1.9, repeat: Infinity, ease: 'easeInOut' },
        }}
        data-testid="scn-headphone"
      >
        <svg width={bw} height={bh} viewBox="0 0 100 44" fill="none" aria-hidden>
          <defs>
            {/* 耳罩磨砂金属径向渐变（左右罩高光位镜像各一） */}
            <radialGradient id={`hpCupL${uid}`} cx="0.34" cy="0.26" r="0.95">
              <stop offset="0" stopColor="#FDFEFF" />
              <stop offset="0.58" stopColor="#E9EEF4" />
              <stop offset="1" stopColor="#B6C3D0" />
            </radialGradient>
            <radialGradient id={`hpCupR${uid}`} cx="0.66" cy="0.26" r="0.95">
              <stop offset="0" stopColor="#FDFEFF" />
              <stop offset="0.58" stopColor="#E9EEF4" />
              <stop offset="1" stopColor="#B6C3D0" />
            </radialGradient>
            {/* 耳罩呼吸光晕的模糊滤镜（SVG 上 box-shadow 不可用，改高斯模糊椭圆） */}
            <filter id={`hpGlow${uid}`} x="-35%" y="-35%" width="170%" height="170%">
              <feGaussianBlur stdDeviation="2.8" />
            </filter>
          </defs>

          {/* 0 层：耳罩后淡蓝光晕（峰值 opacity 0.28，1.9s 呼吸与点头/球身 bob 同拍） */}
          <motion.ellipse
            cx="11.5"
            cy="32"
            rx="8.5"
            ry="8"
            fill="#5FA3D1"
            filter={`url(#hpGlow${uid})`}
            initial={false}
            animate={{ opacity: [0.12, 0.28, 0.12] }}
            transition={{ duration: 1.9, repeat: Infinity, ease: 'easeInOut' }}
          />
          <motion.ellipse
            cx="88.5"
            cy="32"
            rx="8.5"
            ry="8"
            fill="#5FA3D1"
            filter={`url(#hpGlow${uid})`}
            initial={false}
            animate={{ opacity: [0.12, 0.28, 0.12] }}
            transition={{ duration: 1.9, repeat: Infinity, ease: 'easeInOut' }}
          />

          {/* 1 层：白色晕底——头带晕底 + 耳罩晕底 + 耳垫晕底（深色皮肤上保可读） */}
          <path d={HP_BAND_OUT} stroke={GLYPH_BACK} strokeWidth="9.5" strokeLinecap="round" fill="none" />
          <rect x="3.5" y="23.5" width="15" height="16.5" rx="4.8" fill="#FFFFFF" stroke={GLYPH_BACK} strokeWidth="4.4" />
          <rect x="81.5" y="23.5" width="15" height="16.5" rx="4.8" fill="#FFFFFF" stroke={GLYPH_BACK} strokeWidth="4.4" />
          <ellipse cx="18.3" cy="33" rx="3.4" ry="5" fill="#FFFFFF" stroke={GLYPH_BACK} strokeWidth="3" />
          <ellipse cx="81.7" cy="33" rx="3.4" ry="5" fill="#FFFFFF" stroke={GLYPH_BACK} strokeWidth="3" />

          {/* 2 层：头带——外弧墨线主梁 + 内侧淡蓝细弧（平行双弧金属层次，两端沉入耳罩） */}
          <path d={HP_BAND_OUT} stroke={GLYPH_INK} strokeWidth="4.2" strokeLinecap="round" fill="none" />
          <path d={HP_BAND_IN} stroke={HP_ACCENT} strokeWidth="2.7" strokeLinecap="round" fill="none" />

          {/* 3 层：耳罩——内侧凸出耳垫软棉先画（垫尖从罩后探出），
              圆角方形耳罩本体（径向渐变磨砂质感）盖住其根部 */}
          <ellipse cx="18.3" cy="33" rx="3.4" ry="5" fill={HP_PAD} stroke={GLYPH_INK} strokeWidth="1.8" />
          <ellipse cx="81.7" cy="33" rx="3.4" ry="5" fill={HP_PAD} stroke={GLYPH_INK} strokeWidth="1.8" />
          <rect x="3.5" y="23.5" width="15" height="16.5" rx="4.8" fill={`url(#hpCupL${uid})`} stroke={GLYPH_INK} strokeWidth="2.1" />
          <rect x="81.5" y="23.5" width="15" height="16.5" rx="4.8" fill={`url(#hpCupR${uid})`} stroke={GLYPH_INK} strokeWidth="2.1" />

          {/* 4 层：高光细节——顶部铰链小圆点（梁与罩的枢轴）+ 罩面高光弧 + 中心 logo 点 */}
          <circle cx="15.5" cy="23.9" r="1.7" fill={GLYPH_INK} />
          <circle cx="84.5" cy="23.9" r="1.7" fill={GLYPH_INK} />
          <path d="M7 28.5 Q10 25.5 13.5 26.8" stroke="rgba(255,255,255,0.92)" strokeWidth="1.9" strokeLinecap="round" fill="none" />
          <path d="M93 28.5 Q90 25.5 86.5 26.8" stroke="rgba(255,255,255,0.92)" strokeWidth="1.9" strokeLinecap="round" fill="none" />
          <circle cx="11" cy="33.2" r="1.7" fill={HP_LOGO} />
          <circle cx="89" cy="33.2" r="1.7" fill={HP_LOGO} />
        </svg>
      </motion.span>
    </AnimatePresence>
  );
}

/** v4.9.22 键盘键帽排布（上 7 / 中 6 宽 / 下 2+空格+2——QWERTY 错位感，静态几何） */
const SCN_KEYS: { x: number; y: number; w: number }[] = (() => {
  const list: { x: number; y: number; w: number }[] = [];
  for (let c = 0; c < 7; c++) list.push({ x: 3.8 + c * 9.13, y: 4.8, w: 7.6 });
  for (let c = 0; c < 6; c++) list.push({ x: 3.8 + c * 10.56, y: 10.8, w: 8.8 });
  list.push({ x: 3.8, y: 16.8, w: 7.6 });
  list.push({ x: 12.6, y: 16.8, w: 7.6 });
  list.push({ x: 21.4, y: 16.8, w: 27.2 });
  list.push({ x: 49.8, y: 16.8, w: 7.6 });
  list.push({ x: 58.6, y: 16.8, w: 7.6 });
  return list;
})();

/** 键盘道具（TYPING：面前小键盘，双手噼里啪啦敲——敲击速度跟打字速率联动，
 *  你打快他也快；v4.9.22 重制（机主令「键盘再美化，要合理」）：磨砂白托盘软描边+
 *  发丝顶线+三排错位键帽+按下键微沉闪光+落地软影，灰白风与面板同款）。 */
function KeyboardProp({ w, rate }: { w: number; rate: number }) {
  const kw = Math.max(30, Math.round(w * 0.6));
  const kh = Math.round(kw * 0.45);
  // 敲击节奏：速率高 → 亮键刷新快（90ms~650ms 自适应）
  const beat = Math.min(650, Math.max(90, 620 - rate * 9));
  const [hit, setHit] = useState(0);
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(() => {
        if (!alive) return;
        setHit((h) => h + 1);
        schedule();
      }, beat);
    };
    schedule();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [beat]);
  const activeKey = hit % SCN_KEYS.length;
  return (
    <motion.span
      key="scn-keyboard"
      className="pointer-events-none absolute block"
      style={{ left: '50%', top: '68%', width: kw, height: kh, x: '-50%', y: '-50%' }}
      initial={{ opacity: 0, y: '-44%', scale: 0.7 }}
      animate={{ opacity: 1, y: '-50%', scale: 1 }}
      exit={{ opacity: 0, y: '-44%', scale: 0.8 }}
      transition={{ type: 'spring', stiffness: 320, damping: 22 }}
      data-testid="scn-keyboard"
    >
      <svg width={kw} height={kh} viewBox="0 0 70 31" fill="none" aria-hidden>
        {/* 落地软影（托盘悬浮感） */}
        <ellipse cx="35" cy="29.7" rx="26.5" ry="1.4" fill="rgba(56,60,70,0.10)" />
        {/* 磨砂白托盘（软描边——不再是重墨线框，与面板灰白无边框风一致） */}
        <rect x="0.8" y="2.0" width="68.4" height="25.2" rx="4.4" fill="rgba(255,255,255,0.94)" stroke="rgba(56,60,70,0.22)" strokeWidth="1.3" />
        {/* 发丝顶线（磨砂质感） */}
        <line x1="4.6" y1="2.9" x2="65.4" y2="2.9" stroke="rgba(56,60,70,0.08)" strokeWidth="0.6" strokeLinecap="round" />
        {/* 三排错位键帽：敲到的那颗微沉+闪光（敲击速度联动打字速率） */}
        {SCN_KEYS.map((k, idx) =>
          idx === activeKey ? (
            <motion.rect
              key={`hit-${idx}`}
              x={k.x}
              y={k.y + 0.7}
              width={k.w}
              height="5.2"
              rx="1.7"
              fill="#8E97A6"
              initial={{ opacity: 0.55 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.09 }}
            />
          ) : (
            <rect key={`key-${idx}`} x={k.x} y={k.y} width={k.w} height="5.2" rx="1.7" fill="rgba(56,60,70,0.16)" />
          ),
        )}
      </svg>
      {/* 双手敲击弧（左右交替轻跳——「噼里啪啦」） */}
      {[0, 1].map((i) => (
        <motion.span
          key={i}
          className="absolute block"
          style={{ left: i === 0 ? '-14%' : '100%', top: '34%' }}
          animate={{ y: [0, -3.5, 0] }}
          transition={{ duration: beat / 1000 + 0.06, repeat: Infinity, delay: (i * beat) / 2000, ease: 'easeInOut' }}
        >
          <svg width={Math.max(9, Math.round(kw * 0.2))} height={Math.max(7, Math.round(kw * 0.14))} viewBox="0 0 18 12" fill="none" aria-hidden>
            {inkPath('M2.5 9 Q9 2 15.5 9', 1.8)}
          </svg>
        </motion.span>
      ))}
    </motion.span>
  );
}

/** 充电线枕头（CHARGING：数据线当枕头趴着睡 + 闪电标「充电中」）。 */
function ChargeCableProp({ w }: { w: number }) {
  const cw = Math.max(34, Math.round(w * 0.74));
  return (
    <motion.span
      key="scn-cable"
      className="pointer-events-none absolute block"
      style={{ left: '50%', bottom: '4%', width: cw, height: Math.round(cw * 0.26), x: '-50%' }}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={{ type: 'spring', stiffness: 300, damping: 22 }}
      data-testid="scn-cable"
    >
      <svg width={cw} height={Math.round(cw * 0.26)} viewBox="0 0 74 20" fill="none" aria-hidden>
        {/* 蜷成枕头的充电线 */}
        <path
          d="M4 14 C6 6, 16 4, 24 8 C30 11, 34 5, 42 6 C50 7, 52 13, 60 12 C66 11.5, 70 9, 71 7"
          stroke={GLYPH_BACK}
          strokeWidth="7.5"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M4 14 C6 6, 16 4, 24 8 C30 11, 34 5, 42 6 C50 7, 52 13, 60 12 C66 11.5, 70 9, 71 7"
          stroke={GLYPH_INK}
          strokeWidth="3"
          strokeLinecap="round"
          fill="none"
          strokeDasharray="0"
        />
        {/* 插头 */}
        <rect x="68.5" y="3.5" width="5" height="6" rx="1.4" fill="rgba(255,255,255,0.95)" stroke={GLYPH_INK} strokeWidth="1.6" />
        {/* 充电小闪电 */}
        <motion.path
          d="M36 1.5 L32.4 8 H35.4 L33 13 L39.6 6 H36.2 L38.6 1.5 Z"
          fill="#F6C445"
          stroke="rgba(120,100,40,0.4)"
          strokeWidth="0.5"
          animate={{ opacity: [0.55, 1, 0.55] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
        />
      </svg>
    </motion.span>
  );
}

/** 省电举牌（LOWBATTERY：举着「省电!」小黄牌原地跳脚催充电）。 */
function SaveSignProp() {
  return (
    <motion.span
      key="scn-savesign"
      className="pointer-events-none absolute block"
      style={{ left: '50%', top: '-7%', x: '-50%' }}
      initial={{ opacity: 0, y: 8, rotate: -6 }}
      animate={{ opacity: 1, y: [0, -3.5, 0], rotate: [-6, 6, -6] }}
      exit={{ opacity: 0, y: 6 }}
      transition={{
        opacity: { duration: 0.18 },
        y: { duration: 0.6, repeat: Infinity, ease: 'easeInOut' },
        rotate: { duration: 0.6, repeat: Infinity, ease: 'easeInOut' },
      }}
      data-testid="scn-savesign"
    >
      <span className="flex items-center gap-1 rounded-[7px] bg-[#F6C445] px-[7px] py-[3px] text-[10px] font-black leading-none text-[#5C4A12] shadow-[0_2px_8px_rgba(246,196,69,0.55)] ring-[1.5px] ring-[#D9A93C]">
        省电!
      </span>
    </motion.span>
  );
}

/**
 * 小鲸鲸桌宠全身皮肤：全局状态（store）+ 本球动作（action prop，点谁谁动）+
 * 待机/眨眼/打盹/碎碎念调度 + 粒子叠加。宿主用法：
 * const pet = useBallPet(); 手势喂 pet.onPointerDown/onPointerUp/onDragMove/onDragEnd，
 * 渲染 <BallSkinLayer face={pet.face} action={pet.action} ballSize={BALL_SIZE} />。
 *
 * v4.9.16 场景联动（机主令「听歌戴耳机一起听/打字敲键盘/阅读捧书/充电睡觉/深夜犯困/低电着急」）：
 * 订阅 user-state 状态机 → 场景动画 + 场景小道具；停止输入 2s → 伸懒腰。
 * v4.9.16 机主令「语音助手上面不要显示全部样式」：头顶样式选择胶囊整件删除（语音球/全局样式
 * 都在 设置›悬浮工具›悬浮助手 里选），capsule prop 同步移除。
 */
export function BallSkinLayer({
  face,
  action,
  ballSize = 52,
  /** v4.9.15 本球样式覆盖（语音助手球传自己的 voiceBallStyle；缺省 = 全局 floatBallStyle） */
  styleId,
  /** v4.9.17 语音助手球专属大小/透明度覆盖（机主令「语音助手球样式也能调大小和透明度」）：
 *  传入则优先于全局 floatBallScale/floatBallOpacity（仅语音球用；其它球不传 = 全局值） */
  scaleOverride,
  opacityOverride,
}: {
  face: BallPlayFace;
  action: WhalePetAction | null;
  ballSize?: number;
  /** 本球样式覆盖（'voice' 球用；不传 = 全局样式） */
  styleId?: FloatBallStyleId;
  /** 本球大小倍率覆盖（不传 = 全局 floatBallScale） */
  scaleOverride?: number;
  /** 本球透明度覆盖（不传 = 全局 floatBallOpacity） */
  opacityOverride?: number;
}) {
  const petState = useWhalePet((s) => s.state);
  const globalStyle = useSettings((s) => s.floatBallStyle);
  // v4.9.15 语音助手球独立样式：传入覆盖时用覆盖值（与全局样式互不影响）
  const ballStyle = styleId ?? globalStyle;
  // v4.9.14 自定义悬浮球样式（从手机上传；动作/手势/台词与鲸鲸同一套）
  const custom = useSettings((s) => s.floatBallCustom);
  // v4.9.16 场景联动状态机（听歌/打字/阅读/充电/深夜/低电——道具+场景动画+场景台词）
  const scn = useUserScenario();
  // v4.9.15 修复「自定义样式有时候把身体弄空白」：data URL 加载失败（记录被截/图源丢失）
  // → 标记 broken，本球自动回退小鲸鲸渲染，不给空白身体；换图时自动复位
  const [customBroken, setCustomBroken] = useState(false);
  useEffect(() => {
    setCustomBroken(false);
  }, [custom?.img]);
  const isCustom = ballStyle === 'custom' && !!custom && !customBroken;
  // v4.9.11 悬浮助手：大小倍率（0.8~1.6）+ 透明度（0.35~1）——作用于皮肤层视觉，
  // 宿主球的拖拽/命中区不变；三球同步实时生效；
  // v4.9.17 语音球专属覆盖（scaleOverride/opacityOverride）优先于全局值
  const globalBallScale = useSettings((s) => s.floatBallScale);
  const globalBallOpacity = useSettings((s) => s.floatBallOpacity);
  const ballScale = scaleOverride ?? globalBallScale;
  const ballOpacity = opacityOverride ?? globalBallOpacity;
  const musicPlaying = useMusic((s) => s.playing);
  const [loaded, setLoaded] = useState(false);
  const [blinkOn, setBlinkOn] = useState(false);
  const [edgeShift, setEdgeShift] = useState(0); // 贴屏幕边缘时整体内移（防立绘被裁）
  const [idleFx, setIdleFx] = useState<{
    kind: 'mutter' | 'snack' | 'yawn' | 'puff' | 'scratch' | 'peek';
    seq: number;
  } | null>(null);
  const [fxSeq, setFxSeq] = useState(0);
  // v4.9.16 打字结束的伸懒腰（停止输入 2s → 伸懒腰/托腮思考帧，~2.2s）
  const [postTyping, setPostTyping] = useState(false);
  // 碎碎念台词（渲染层自治；手势台词走 face prop，两者择优）
  const [mutter, setMutter] = useState<BallPlayFace>({ seq: 0, text: '' });
  const mutterTimer = useRef<number>(0);
  const leanRef = useRef<HTMLSpanElement | null>(null);
  const leanTarget = useRef(0);

  const def = action ? ACTION_DEFS[action.key] : null;
  const idleLike = petState === 'idle' || petState === 'waitingQuestion';
  const active = def !== null;
  // v4.9.11 角色娘皮肤；v4.9.20 差分化——四位角色娘脸部动画 = 真表情差分换帧（同鲸鲸引擎），
  // 锚点叠层眼/手系统只保留给自定义上传球（任意图无法预生成差分）。
  // v4.9.21 自定义脸部动画重建：全部叠层（脸部 + 手部道具 + 耳机）只在「眼位已标定」
  // 时启用，位置全部从标定眼位推算；未标定的球 = 干净原图 + 全图情绪滤镜 + 轻微眨眼
  // 压扁——绝不错位贴片
  const isChar = isCharSkin(ballStyle);
  const faceOverlayable = isCustom && !!custom?.anchors;
  const skinAnchors = isChar
    ? CHAR_ANCHORS[ballStyle as 'blossom' | 'vampire' | 'starcat' | 'dragon']
    : custom?.anchors
      ? customSkinAnchorsOf(custom.anchors)
      : DEFAULT_ANCHORS;
  // 眼睑肤色采样（v4.9.21：标定后的自定义球专用；其余球传 undefined 不采样）
  const lidColors = useLidColors(isCustom ? custom?.img : undefined, isCustom ? custom?.anchors : undefined);

  /* ---- 尺寸：内容高度统一（鲸鲸差分与角色娘立绘同高 566px，视觉体量对齐；
   * 鲸鲸原始比例 560x582 近方形 Q 版全身；角色娘按各自宽高比开格） ---- */
  const eff = ballSize * ballScale;
  const H = Math.round(eff * 1.9 * (582 / 560));
  const W = isChar
    ? Math.round(H * CHAR_SKINS[ballStyle].aspect)
    : isCustom
      ? Math.round(H * (custom ? custom.aspect : 1))
      : Math.round(eff * 1.9);

  const sayMutter = useCallback((text: string, dim = true) => {
    setMutter((m) => ({ seq: m.seq + 1, text, dim }));
    window.clearTimeout(mutterTimer.current);
    mutterTimer.current = window.setTimeout(() => setMutter((m) => ({ ...m, text: '' })), 1900);
  }, []);

  /* ---- 贴边内移：球吸屏幕左/右边缘时整只立绘收进视口（锚点透明，整体平移看不出来）；
   * 按宿主球位置计算（幂等，不吃当前位移），每次渲染后 + resize 时收口 ---- */
  const frameRef = useRef<HTMLSpanElement | null>(null);
  const applyEdgeClamp = useCallback(() => {
    const el = frameRef.current;
    const ball = el?.parentElement;
    if (!el || !ball) return;
    const br = ball.getBoundingClientRect();
    const center = br.left + br.width / 2;
    const overRight = center + W / 2 - (window.innerWidth - 2);
    const overLeft = 2 - (center - W / 2);
    const next = overRight > 0 ? Math.round(overRight) : overLeft > 0 ? -Math.round(overLeft) : 0;
    setEdgeShift((prev) => (prev === next ? prev : next));
  }, [W]);
  useLayoutEffect(applyEdgeClamp);
  useEffect(() => {
    window.addEventListener('resize', applyEdgeClamp);
    return () => window.removeEventListener('resize', applyEdgeClamp);
  }, [applyEdgeClamp]);

  /* ---- 眨眼引擎：idle 系且无动作时随机眨一下（140ms）。鲸鲸用 blink 差分；
     角色娘单图无差分——用轻微纵向压扁 + 亮度微降模拟「眨眼」，同样活 ---- */
  useEffect(() => {
    if (!idleLike || active) return;
    let timer = 0;
    let offTimer = 0;
    const schedule = () => {
      timer = window.setTimeout(() => {
        setBlinkOn(true);
        offTimer = window.setTimeout(() => {
          setBlinkOn(false);
          schedule();
        }, 140);
      }, randBetween(2400, 5400));
    };
    schedule();
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(offTimer);
    };
  }, [idleLike, active]);

  /* ---- 闲时小动作（v4.9.12 机主令扩充）：碎碎念/啃零食/打哈欠/冒泡泡/
     用尾鳍挠后脑勺/偷偷探头（仅 idle，10~20s 一次）；
     v4.9.16 场景占用时（充电睡觉/阅读/打字）停闲时小动作——场景台词接管氛围；
     角色娘碎碎念用自己的台词池，回落鲸鲸 ---- */
  const scnBusy = scn.scenario === 'charging' || scn.scenario === 'reading' || scn.scenario === 'typing';
  useEffect(() => {
    if (petState !== 'idle' || scnBusy) return;
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(() => {
        const kind = rnd(['mutter', 'mutter', 'snack', 'yawn', 'puff', 'scratch', 'peek'] as const);
        setIdleFx((f) => ({ kind, seq: (f?.seq ?? 0) + 1 }));
        if (kind === 'mutter')
          sayMutter(isChar ? charMutterLine(ballStyle) ?? rnd(WHALE_LINES.mutter) : rnd(WHALE_LINES.mutter));
        else if (kind === 'snack') sayMutter(rnd(WHALE_LINES.snack));
        else if (kind === 'yawn') sayMutter(rnd(WHALE_LINES.yawn));
        // v4.9.12 新闲时动作：挠后脑勺 / 偷偷探头（缩回去）
        else if (kind === 'scratch') sayMutter(rnd(WHALE_LINES.scratch));
        else if (kind === 'peek') sayMutter(rnd(WHALE_LINES.peek), true);
        setFxSeq((s) => s + 1);
        window.setTimeout(() => setIdleFx(null), kind === 'snack' ? 2400 : kind === 'peek' ? 1700 : 2000);
        schedule();
      }, randBetween(10000, 20000));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [petState, scnBusy, sayMutter, isChar, ballStyle]);

  /* ---- v4.9.16 场景台词：切入说一句（起手台词） + 稳定期周期氛围台词；
     打字结束（typing→idle）→ 伸懒腰 + 「手指头好酸」 ---- */
  const prevScn = useRef(scn.scenario);
  useEffect(() => {
    const prev = prevScn.current;
    if (prev === scn.scenario) return;
    prevScn.current = scn.scenario;
    // 停止输入 2s：伸懒腰/托腮思考帧（机主令场景规格）
    if (prev === 'typing' && scn.scenario !== 'charging') {
      setPostTyping(true);
      sayMutter(rnd(['唔——打完这段了，手指头好酸', '伸个懒腰～打字打累了', '呼…歇会儿']));
      const t = window.setTimeout(() => setPostTyping(false), 2200);
      return () => window.clearTimeout(t);
    }
    const pool = SCN_ENTER_LINES[scn.scenario];
    if (pool && pool.length > 0) {
      const t = window.setTimeout(() => sayMutter(rnd(pool), scn.scenario === 'charging'), 700);
      return () => window.clearTimeout(t);
    }
  }, [scn.scenario, sayMutter]);
  // 稳定期氛围台词（16~26s 一句；听歌带歌名「♪ 正和你在听：《歌名》」）
  useEffect(() => {
    if (SCN_AMBIENT_LINES[scn.scenario]?.length == null) return;
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(() => {
        const pool =
          scn.scenario === 'music' && scn.musicTitle
            ? [`♪ 正和你在听：《${scn.musicTitle}》`, ...SCN_AMBIENT_LINES.music]
            : SCN_AMBIENT_LINES[scn.scenario];
        sayMutter(rnd(pool), scn.scenario === 'charging');
        schedule();
      }, randBetween(16000, 26000));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [scn.scenario, scn.musicTitle, sayMutter]);

  /* ---- 打盹调度：持续 idle 且无活动 → sleeping ---- */
  useEffect(() => {
    const timer = window.setInterval(() => {
      const st = useWhalePet.getState();
      if (st.state === 'idle' && Date.now() - st.lastActivity > WHALE_SLEEP_AFTER_MS) {
        st.setPetState('sleeping');
      }
    }, 20000);
    return () => window.clearInterval(timer);
  }, []);

  /* ---- 思考冒泡 / 听歌冒音符（定时粒子） ---- */
  useEffect(() => {
    const want = (petState === 'thinking' || (musicPlaying && idleLike)) && !active;
    if (!want) return;
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(() => {
        setFxSeq((s) => s + 1);
        schedule();
      }, randBetween(2400, 4600));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [petState, musicPlaying, idleLike, active]);

  /* ---- 视线跟随：光标侧倾（hover 设备；睡觉/甩晕不跟） ---- */
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia('(hover: hover)').matches) return;
    let raf = 0;
    const onMove = (e: PointerEvent) => {
      leanTarget.current = Math.max(-1, Math.min(1, (e.clientX / window.innerWidth) * 2 - 1));
    };
    const apply = () => {
      raf = window.requestAnimationFrame(apply);
      const el = leanRef.current;
      if (!el) return;
      const st = useWhalePet.getState();
      if (st.state === 'sleeping' || st.state === 'dizzy') return;
      // v4.9.16 充电睡觉时不跟光标（睡着了）
      if (getUserScenario().scenario === 'charging') return;
      const t = leanTarget.current;
      // v4.9.12 跟随视线加强：位移/倾角稍增大——眼睛更明显地跟着光标到处看
      el.style.transform = `translateX(${(t * 4).toFixed(2)}px) rotate(${(t * 2.6).toFixed(2)}deg)`;
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    raf = window.requestAnimationFrame(apply);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.cancelAnimationFrame(raf);
    };
  }, []);

  useEffect(() => () => window.clearTimeout(mutterTimer.current), []);

  /* ---- 表情合成：点按动作 > 闲时小动作 > 全局状态 > 场景 > 眨眼 > base。
     v4.9.12 闲时新动作表情：挠后脑勺=思考脸，偷偷探头=惊讶脸。
     v4.9.16 场景表情：充电睡觉=闭眼、阅读=看书脸、打字=专注思考脸、低电=担忧O眼 ---- */
  const idleExpr =
    idleFx?.kind === 'snack'
      ? 'eat'
      : idleFx?.kind === 'yawn'
        ? 'blink'
        : idleFx?.kind === 'scratch'
          ? 'think'
          : idleFx?.kind === 'peek'
            ? 'oh'
            : null;
  const stateExpr = WHALE_STATE_EXPR[petState];
  const scenarioExpr: WhaleExpr | null =
    scn.scenario === 'charging'
      ? 'blink'
      : scn.scenario === 'reading'
        ? 'read'
        : scn.scenario === 'typing'
          ? 'think'
          : scn.scenario === 'lowbattery'
            ? 'oh'
            : null;
  const expr: WhaleExpr =
    def?.expr ??
    idleExpr ??
    (stateExpr !== 'base'
      ? stateExpr
      : scenarioExpr != null
        ? scenarioExpr
        : blinkOn
          ? 'blink'
          : stateExpr);

  /* ---- 身体动画：点按动作 > 闲时小动作 > 全局状态。
     v4.9.12 闲时动作也有身体动画（碎碎念小歪头/哈欠舒展/挠后脑勺/偷偷探头缩回去） ---- */
  const IDLE_ANIM: Partial<Record<'mutter' | 'snack' | 'yawn' | 'puff' | 'scratch' | 'peek', string>> = {
    mutter: 'mutter',
    snack: 'wiggle',
    yawn: 'yawn',
    puff: 'hop',
    scratch: 'scratch',
    peek: 'peek',
  };
  const idleAnimKind = idleFx ? IDLE_ANIM[idleFx.kind] ?? null : null;
  const animKind: string | null = def
    ? def.anim
    : (idleAnimKind ?? (postTyping ? 'stretch' : (ST_ANIM[petState] ?? null)));
  // 动画引擎 V2（机主令「除小鲸鲸不重做」）：小鲸鲸走旧引擎 bodyAnim() 原样不动；
  // 玻璃球/角色娘/自定义上传皮肤全部走全新引擎 bodyAnimV2()
  const anim = ballStyle === 'whale' ? bodyAnim(animKind) : bodyAnimV2(animKind);

  /* ---- v139 防闪烁（机主令「悬浮球样式有时候会闪烁」）：身体动画层原先
     key=animKind-seq，动作开始/结束/闲时小动作（10~20s 一次）/状态切换都会让
     整层 remount——15 张差分帧 img 重新解码，解码完成前球体白闪一下。
     改造：皮肤图层 DOM 永不重建，动画重播改 AnimationControls（set(起手帧)
     + start(关键帧)）；无动画时归位恒等姿态。anim 内容由 animKind+seq 唯一决定 ---- */
  const bodyControls = useAnimationControls();
  const animReplayKey = `${animKind ?? 'none'}#${action?.seq ?? 0}`;
  useEffect(() => {
    if (anim) {
      if (anim.initial) bodyControls.set(anim.initial);
      bodyControls.start(anim.animate, anim.transition);
    } else {
      bodyControls.set({ x: 0, y: 0, rotate: 0, rotateY: 0, rotateX: 0, scale: 1, scaleX: 1, scaleY: 1, opacity: 1 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animReplayKey]);

  const showHearts = !!def?.hearts;
  const showBubbles = !!def?.bubbles || petState === 'thinking' || idleFx?.kind === 'puff';
  const showNotes = !!def?.notes || (musicPlaying && idleLike && !active);
  const showTears = !!def?.tears;
  const burstSeq = fxSeq + (action?.seq ?? 0);
  // 自定义球眨眼（v4.9.21 重建）：未标定 → 轻微纵向压扁模拟（单图无差分）；
  // 已标定 → 真眼睑眨眼（eyeKind 'closed' 走肤色眼睑盖板），不再叠压扁；
  // 角色娘 v4.9.20 起用真 blink 差分帧
  const charBlinkSquash = isCustom && !faceOverlayable && blinkOn && stateExpr === 'base' && !def;

  // v4.9.16 场景眼睛：角色娘眼睛反应按场景接管（充电睡觉=闭眼、低电=担忧O眼）
  const scnEyeKind: CharEyeKind | null =
    scn.scenario === 'charging' ? 'closed' : scn.scenario === 'lowbattery' ? 'oh' : null;

  // v4.9.20 表情差分帧（角色娘脸部动画重做）：与鲸鲸同引擎换帧——眨眼=blink、生气=angry、
  // 晕眩=dizzy(@眼)、出错=xx、害羞=shy、委屈=sad、思考=think、惊讶=oh、比耶=wink、
  // 干饭=eat、看书=read、抱抱=hug、坐=sit、仔细检查=inspect（戴圆框眼镜）专属帧
  const charExpr: CharExpr = action?.key === 'inspect' ? 'inspect' : expr;

  // v4.9.21 眼/手反应叠层：脸部反应（眼睑/表情线）仅「已标定的自定义球」启用；
  // 四位角色娘已换真差分换帧（v4.9.20）；v4.9.16 场景眼睛（充电闭眼/低电O眼）
  // 插在动作之后、眨眼之前
  const eyeKind: CharEyeKind | null = !faceOverlayable
    ? null
    : petState === 'dizzy'
      ? 'dizzy'
      : petState === 'error'
        ? 'xx'
        : petState === 'sleeping'
          ? 'closed'
          : action?.key === 'wink'
            ? 'wink'
            : action?.key === 'pat' || action?.key === 'shy' || expr === 'shy'
              ? 'happy'
              : expr === 'happy' || expr === 'hug' || expr === 'eat'
                ? 'happy'
                : expr === 'sad'
                  ? 'droopy'
                  : expr === 'oh'
                    ? 'oh'
                    : expr === 'angry'
                      ? 'angry'
                      : scnEyeKind != null
                        ? scnEyeKind
                        : blinkOn && stateExpr === 'base'
                          ? 'closed'
                          : null;
  // v4.9.21：全部叠层需已标定（脸部：眼镜/鼓腮/腮红/眼泪；手部：挥弧/比耶/本子——
  // 位置都从标定眼位推算，未标定时一律不贴，绝不瞎猜）
  const showGlasses = faceOverlayable && action?.key === 'inspect';
  const showHandWave = faceOverlayable && (action?.key === 'wave' || action?.key === 'hug');
  const showVee = faceOverlayable && action?.key === 'wink';
  const showNotebook = faceOverlayable && action?.key === 'read';
  const showCheekPuff = faceOverlayable && action?.key === 'pinch';
  const showCharBlush = faceOverlayable && (action?.key === 'pat' || action?.key === 'shy' || expr === 'shy');
  const showCharTears = faceOverlayable && (action?.key === 'pinchMax' || action?.key === 'sad');

  // v4.9.16 场景道具可见性（玻璃球无道具；道具可叠加——核心原则）:
  //  耳机：音乐在播就戴（打字/看书/插电时都保留）；睡觉时摘下
  //  键盘：打字场景 + 无点按动作占用；书本：阅读场景 + 无动作；
  //  充电线枕头：插着电就常驻（打字/听歌/阅读时宠物醒着玩，线仍枕着——叠加）；
  //  省电举牌：低电场景 + 无动作；睡觉姿态仅当充电且无其他场景（真睡着了）
  const notGlass = ballStyle !== 'glass';
  // v4.9.21：自定义球未标定不戴耳机（位置没基准）；角色娘/鲸鲸照旧
  const showScnHeadphone = notGlass && scn.musicOn && scn.scenario !== 'charging' && (!isCustom || faceOverlayable);
  const showScnKeyboard = notGlass && scn.scenario === 'typing' && !active;
  // v4.9.22：阅读道具书已删（机主令「两本书删能翻页那本」），阅读氛围由角色捧本层负责
  const showScnCable = notGlass && scn.charging;
  const showScnSaveSign = notGlass && scn.scenario === 'lowbattery' && !active;
  const showScnZzz = notGlass && scn.scenario === 'charging' && petState !== 'sleeping';
  // 场景姿态（充电趴下睡/打字前倾/阅读坐低/低电小跳）——只在没有点按动作时施加
  const scnPoseActive = notGlass && !active && (scn.scenario === 'charging' || scn.scenario === 'typing' || scn.scenario === 'reading' || scn.scenario === 'lowbattery');

  // 手势台词优先于碎碎念
  const activeFace: BallPlayFace = face.text ? face : mutter.text ? mutter : { seq: 0, text: '' };

  return (
    <span
      ref={frameRef}
      className="absolute block"
      style={{
        left: '50%',
        top: '48%',
        width: W,
        height: H,
        transform: 'translate(-50%, -50%)',
        willChange: 'transform',
        marginLeft: -edgeShift,
        transition: 'margin-left 0.2s ease-out',
      }}
      data-testid="float-ball-whale-skin"
      aria-hidden="true"
    >
      {/* v4.9.11 透明度包裹层：整个球体视觉（玻璃球/立绘/粒子/徽标/气泡）统一淡出 */}
      <span className="absolute inset-0 block" style={{ opacity: ballOpacity }}>
      {/* 身后柔光（睡觉/充电睡觉时暗淡） */}
      <span
        aria-hidden
        className={`pointer-events-none absolute inset-0 rounded-full transition-opacity duration-700 ${petState === 'sleeping' || scn.scenario === 'charging' ? 'opacity-50' : 'opacity-100'}`}
        style={{
          background:
            'radial-gradient(62% 55% at 50% 46%, rgba(255,255,255,0.40) 0%, rgba(255,255,255,0.14) 55%, rgba(255,255,255,0) 80%)',
        }}
      />
      {/* 脚下椭圆影（v4.9.12 调浅：悬浮样式身后不再有暗色块——改用轻灰柔影） */}
      <span
        aria-hidden
        className="pointer-events-none absolute bottom-[2%] left-1/2 h-[6%] w-[44%] -translate-x-1/2 rounded-[50%] bg-[#565B66]/18 blur-[3px]"
      />
      {/* 3D 玻璃球模式：玻璃球本体 + 呼吸浮动 + 动作/状态身体动画（v4.9.18 机主令
          「除小鲸鲸外动画全部重做」——玻璃球第一次吃到点按/闲时/状态身体动画，
          由 V2 引擎 bodyAnimV2 驱动；无动作时 anim 为 null，motion.span 传
          undefined 三个属性安全静止） */}
      {ballStyle === 'glass' ? (
        <span className="fb-ball-bob absolute inset-0 block">
          {/* v139 防闪烁：去 key，动画由 bodyControls 重播（玻璃球与皮肤层互斥渲染，共用一套控制器） */}
          <motion.span
            className="absolute inset-0 block"
            animate={bodyControls}
          >
            <GlassBall ballSize={eff} />
          </motion.span>
        </span>
      ) : null}
      {/* 视线跟随层（JS 直改 transform，不与 CSS 动画打架；睡觉时立绘同步微暗）。
          v4.9.16 场景姿态外层：充电睡觉趴下（旋转+下沉）/ 打字前倾 / 阅读坐低 / 低电小跳——
          只在无点按动作时施加（用户手势永远优先） */}
      {ballStyle !== 'glass' ? (
      /* v139 防闪烁：scnpose 层去掉 key（initial={false} 下换 animate 值本身就是平滑过渡，
         remount 反而让整棵皮肤树重挂白闪） */
      <motion.span
        className="absolute inset-0 block"
        style={{ transformOrigin: '50% 94%' }}
        initial={false}
        animate={
          !scnPoseActive
            ? { rotate: 0, y: 0, scale: 1 }
            : scn.scenario === 'charging'
              ? { rotate: 7, y: '4%', scale: 0.97 }
              : scn.scenario === 'typing'
                ? { rotate: 3.5, y: '1.5%', scale: 1.01 }
                : scn.scenario === 'reading'
                  ? { rotate: 0, y: '2.5%', scale: 0.99 }
                  : { rotate: 0, y: [0, -5, 0], scale: 1 }
        }
        transition={
          scn.scenario === 'lowbattery'
            ? { y: { duration: 0.6, repeat: Infinity, ease: 'easeInOut' } }
            : { type: 'spring', stiffness: 200, damping: 22 }
        }
      >
      <span
        ref={leanRef}
        className="absolute inset-0 block will-change-transform"
        /* v141 防闪烁：filter 恒有值（不再 undefined↔brightness 切换）——filter 层
           创建/销毁会引发整只立绘重绘闪跳（机主反馈「样式有时闪烁」的主因） */
        style={{ filter: petState === 'sleeping' || scn.scenario === 'charging' ? 'brightness(0.88)' : 'brightness(1)' }}
      >
        <>
        {/* 待机呼吸浮动（思考加速 / 睡觉放慢 / 听歌跟拍） */}
        <span
          className="fb-ball-bob absolute inset-x-0 bottom-0 top-0 block"
          style={
            petState === 'thinking'
              ? { animationDuration: '0.95s' }
              : petState === 'sleeping'
                ? { animationDuration: '5.2s' }
                : musicPlaying && idleLike
                  ? { animationDuration: '1.9s' }
                  : undefined
          }
        >
          {/* 左右摇摆（思考/听歌加快） */}
          <span
            className="fb-whale-sway absolute inset-0 block"
            style={
              petState === 'thinking'
                ? { animationDuration: '1.6s' }
                : musicPlaying && idleLike && !active
                  ? { animationDuration: '1.2s' }
                  : undefined
            }
          >
            {/* 动作/状态身体动画层（v139 防闪烁：去 key 永不 remount，重播交给 bodyControls） */}
            <motion.span
              className="absolute inset-0 block"
              style={{ transformStyle: 'preserve-3d' }}
              animate={bodyControls}
            >
              {isCustom ? (
                /* v4.9.21 自定义上传皮肤（脸部动画删除重建）：情绪滤镜 + 眨眼压扁（未标定）
                   保留；脸部叠层（肤色眼睑眨眼/表情线/腮红/鼓腮/眼镜）只在眼位已标定时
                   启用（faceOverlayable）——不再按 chibi 约定锚点瞎猜眼位 */
                <span className="absolute inset-0 block" data-testid="float-ball-custom-skin">
                  <img
                    src={custom?.img}
                    alt=""
                    draggable={false}
                    decoding="sync"
                    onLoad={() => setLoaded(true)}
                    onError={() => {
                      setLoaded(true);
                      // v4.9.15 自定义图加载失败（记录被截/图源丢失）→ 本球回退小鲸鲸，绝不给空白身体
                      if (isCustom) setCustomBroken(true);
                    }}
                    className="absolute inset-0 h-full w-full select-none object-contain"
                    style={{
                      /* v141 防闪烁：情绪滤镜恒有 baseline（brightness(1)），避免 none↔filter
                         切换时合成层重建闪白；transform 同理保持常驻不 undefined */
                      filter: CHAR_EXPR_FILTER[expr] ?? 'brightness(1)',
                      transform: charBlinkSquash ? 'scaleY(0.96)' : 'scaleY(1)',
                      transition: 'filter 0.2s ease, transform 0.11s ease',
                    }}
                  />
                  {/* 脸部反应叠层（v4.9.21 重建，仅已标定的自定义球）：肤色眼睑眨眼 + 表情线 */}
                  {eyeKind ? <CustomFaceEyes kind={eyeKind} anchors={skinAnchors} w={W} seq={burstSeq} lidColors={lidColors} /> : null}
                  {/* 摸头/害羞：脸颊泛红（标定眼位 + 眼距自适应） */}
                  {showCharBlush ? <CustomFaceBlush anchors={skinAnchors} w={W} /> : null}
                  {/* 捏脸蛋：腮帮鼓包 */}
                  {showCheekPuff ? <CustomFacePuff anchors={skinAnchors} w={W} seq={burstSeq} /> : null}
                  {/* 仔细检查：推推圆眼镜（镜片对准标定眼位） */}
                  {showGlasses ? <CustomFaceGlasses anchors={skinAnchors} w={W} seq={burstSeq} /> : null}
                  {/* 手部反应：挥手/抱抱的手部轨迹弧线（未标定也保留——侧边装饰不挑位置） */}
                  {showHandWave ? <CharHandWave anchors={skinAnchors} w={W} seq={burstSeq} /> : null}
                  {/* 手部反应：比耶 ✌ V 手势 + 星星 */}
                  {showVee ? <CharVee anchors={skinAnchors} w={W} seq={burstSeq} /> : null}
                  {/* 手部反应：看书捧小笔记本 */}
                  {showNotebook ? <CharNotebook anchors={skinAnchors} w={W} seq={burstSeq} /> : null}
                  {/* v4.9.16 场景道具：耳机（听歌戴耳机跟着听；跟身体层一起呼吸摇摆） */}
                  {showScnHeadphone ? <HeadphoneProp anchors={skinAnchors} w={W} /> : null}
                </span>
              ) : isChar ? (
                /* v4.9.20 角色娘脸部动画重做（机主令「除小鲸鲸外脸部动画全部重做」）：
                   16 张表情差分叠层透明度切换（与鲸鲸同引擎；画布与底图像素级对格，
                   换帧零抖动）——表情长在角色自己脸上，永不错位 */
                <span className="absolute inset-0 block" data-testid={`float-ball-char-${ballStyle}`}>
                  {CHAR_EXPRS.map((e) => (
                    <img
                      key={e}
                      src={charSprite(ballStyle as 'blossom' | 'vampire' | 'starcat' | 'dragon', e)}
                      alt=""
                      draggable={false}
                      decoding="sync"
                      onLoad={e === 'base' ? () => setLoaded(true) : undefined}
                      onError={e === 'base' ? () => setLoaded(true) : undefined}
                      className={`absolute inset-0 h-full w-full select-none object-contain transition-opacity duration-100 ${
                        charExpr === e ? 'opacity-100' : 'opacity-0'
                      }`}
                    />
                  ))}
                  {/* v4.9.16 场景道具：耳机（角色娘听歌也戴耳机跟拍；锚点跟角色眼位） */}
                  {showScnHeadphone ? <HeadphoneProp anchors={skinAnchors} w={W} /> : null}
                </span>
              ) : (
                /* 15 张差分叠层：透明度切换（内容高度归一化，换帧零抖动） */
                <span className="absolute inset-0 block">
                  {WHALE_EXPRS.map((e) => (
                    <img
                      key={e}
                      src={whaleSprite(e)}
                      alt=""
                      draggable={false}
                      decoding="sync"
                      onLoad={e === 'base' ? () => setLoaded(true) : undefined}
                      onError={e === 'base' ? () => setLoaded(true) : undefined}
                      className={`absolute inset-0 h-full w-full select-none object-contain transition-opacity duration-100 ${
                        expr === e ? 'opacity-100' : 'opacity-0'
                      }`}
                    />
                  ))}
                  {/* v4.9.16 场景道具：耳机（鲸鲸听歌也戴耳机跟拍） */}
                  {showScnHeadphone ? <HeadphoneProp anchors={DEFAULT_ANCHORS} w={W} /> : null}
                </span>
              )}
            </motion.span>
          </span>
        </span>
        </>
      </span>
      </motion.span>
      ) : null}
      {/* v4.9.12 修复「悬浮样式后面有时候会有暗色」：删除睡觉时的深蓝暗罩，
          只保留立绘亮度微降（brightness 0.88）——身后不再出现暗色块 */}
      {/* 状态徽标（玻璃球无徽标） */}
      {ballStyle !== 'glass' ? (
        <AnimatePresence>
          {petState === 'waitingQuestion' ? <StateBadge kind="question" /> : null}
          {petState === 'waitingApproval' ? <StateBadge kind="alert" /> : null}
          {petState === 'error' ? <StateBadge kind="error" /> : null}
        </AnimatePresence>
      ) : null}
      {/* 粒子叠加（玻璃球无粒子） */}
      {ballStyle !== 'glass' ? (
        <>
          {showHearts ? <BallHearts seq={burstSeq} /> : null}
          {petState === 'celebrating' ? (
            <>
              <BallHearts seq={fxSeq} />
              <BallStars seq={fxSeq} />
            </>
          ) : null}
          {showBubbles ? <BallBubbles seq={burstSeq} from={def ? 'top' : 'mouth'} /> : null}
          {showNotes ? <BallNotes seq={burstSeq} /> : null}
          {/* v4.9.21 眼泪（重建）：已标定自定义球按标定眼位滑落；鲸鲸用固定差分位置；
              未标定自定义球不画（位置没基准，宁缺毋滥） */}
          {showTears ? (
            faceOverlayable ? (
              <CustomFaceTears anchors={skinAnchors} w={W} seq={burstSeq} />
            ) : ballStyle === 'whale' ? (
              <BallTears seq={burstSeq} />
            ) : null
          ) : null}
          {petState === 'thinking' ? <BallSweat /> : null}
          {petState === 'sleeping' ? <BallZzz /> : null}
          {/* v4.9.16 场景小道具（非玻璃球）：键盘（打字）/ 充电线枕头（充电睡觉）/
              省电举牌（低电）/ 充电 zzz；阅读时角色手里的捧本由手部层负责（v4.9.22 道具书已删） */}
          <AnimatePresence>
            {showScnKeyboard ? <KeyboardProp key="k" w={W} rate={scn.typingRate} /> : null}
            {showScnCable ? <ChargeCableProp key="c" w={W} /> : null}
            {showScnSaveSign ? <SaveSignProp key="s" /> : null}
          </AnimatePresence>
          {showScnZzz ? <BallZzz /> : null}
        </>
      ) : null}
      {/* 加载兜底：宿主位一颗小玻璃球（2D 立绘有图片加载；角色娘/自定义同用；
          v4.9.15 自定义图加载失败（broken）→ 渲染层已回退小鲸鲸差分，兜底条件同步算上） */}
      {(ballStyle === 'whale' || isChar || ballStyle === 'custom') && !loaded ? (
        <span
          aria-hidden
          className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-gradient-to-b from-white/95 to-white/70 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_6px_16px_rgba(0,0,0,0.22)] ring-1 ring-black/[0.10] dark:from-[#2C2C2E]/92 dark:to-[#161618]/88 dark:ring-white/[0.18]"
          style={{ width: eff, height: eff }}
        >
          <Loader2 className="h-4 w-4 animate-spin text-zinc-500 dark:text-zinc-300" strokeWidth={2.4} />
        </span>
      ) : null}
      {/* 台词气泡（手势台词 > 碎碎念；玻璃球不说话） */}
      {ballStyle !== 'glass' ? <BallBubble face={activeFace} /> : null}
      </span>
      {/* /v4.9.11 透明度包裹层 */}
    </span>
  );
}
