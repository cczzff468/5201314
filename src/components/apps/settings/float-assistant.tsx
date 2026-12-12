'use client';

/**
 * 设置 › 悬浮工具 › 悬浮助手（v4.9.18 机主令专项改版）：
 * - v4.9.21 眼位标定（机主令「自定义悬浮球样式脸部动画删除重建」）：样式库每张
 *   自定义图新增「对齐眼睛」编辑器——两颗准星拖到双眼上（点图自动吸附最近一颗），
 *   保存后眨眼/表情线/腮红/鼓腮/眼泪/眼镜全部长在脸上；正在使用的样式即时生效；
 *   未标定的图保持干净原图（只有全图情绪滤镜 + 轻微眨眼压扁）。
 * - 自定义样式库（机主令「上传一个保存一个，填写名字」）：每上传一张 → 填名字 →
 *   作为独立条目永久保存（IndexedDB settings.floatBallCustomList）；列表里每一张
 *   随时点选启用、删除、重命名，互不影响；旧版单张记录自动迁移入库；
 * - v4.9.18 再美化：预览舞台重绘（暖灰渐变 + 柔光地台 + 呼吸光斑 + 悬浮微尘）、
 *   样式卡选中态对勾角标 + 轻按压反馈、语音球区「样式胶囊 + 专属大小/透明度」一张卡、
 *   全局球调节一张卡；蓝灰白（slate + 白卡 + 细描边 + slate 点）简约风；
 * - 样式缩略图「全身立绘」按比例完整展示（不裁碎片）；
 * - 悬浮球预览：活体桌宠（真实组件，全手势）；
 * - 内置悬浮球：小鲸鲸 2D / Claude / Grok / Gemini / ChatGPT / 玻璃球；
 * - 语音助手球独立样式区（voiceBallStyle + 专属大小/透明度）：只列玻璃球 + 四位 AI 娘；
 * - 全局大小 / 透明度：滑杆实时生效（工具球/浏览器球同步，重启记忆）。
 */

import { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Check,
  Crosshair,
  ImagePlus,
  Loader2,
  Mic,
  Minus,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { useSettings } from '@/lib/ios/store';
import { DetailShell } from './shared';
import {
  BALL_STYLE_META,
  VOICE_BALL_CAPSULE_STYLES,
  CHAR_SKINS,
  charSprite,
  isCharSkin,
  type CustomSkinEntry,
  type FloatBallStyleId,
} from '@/lib/ios/ball-skins';
import { processCustomBallImage } from '@/lib/ios/custom-ball-skin';
import { whaleSprite } from '@/lib/ios/whale-pet';
import { useBallPet, BallSkinLayer } from '@/components/ios/FloatBallSkin';
import { FABallTuneSection } from '@/components/ios/float-assist-sections';
import { Slider } from '@/components/ui/slider';

/** 预览区球径（宿主命中区；皮肤按倍率缩放） */
const PREVIEW_SIZE = 56;

/* ---------------- 蓝灰白风格片段（简约：白卡 + slate 蓝灰细描边 + slate 点） ---------------- */

const BLUEGRAY_CARD_BASE =
  'bg-white/[0.92] shadow-[0_1px_5px_rgba(71,85,105,0.08)] ring-1 ring-slate-200/80 dark:bg-white/[0.07] dark:ring-slate-300/15';
const BLUEGRAY_CARD_ACTIVE =
  'bg-white shadow-[0_4px_18px_rgba(71,85,105,0.16)] ring-2 ring-slate-500 dark:bg-white/[0.10] dark:ring-slate-300';

/**
 * 样式缩略图（「全身立绘」）：不再 object-cover 裁碎片——按各自宽高比
 * 完整展示（高立绘显示全身小像，头/裙/靴不被裁成「空白/散件」）；
 * 玻璃球用 3D 质感圆片。
 */
function StyleThumb({ id, size = 36, custom }: { id: FloatBallStyleId; size?: number; custom?: { img: string; aspect: number } | null }) {
  if (id === 'glass') {
    return (
      <span
        aria-hidden
        className="relative block rounded-full"
        style={{
          width: size,
          height: size,
          background:
            'radial-gradient(120% 100% at 32% 22%, #ffffff 0%, #f0f3f6 40%, #d8dde3 78%, #c0c6cd 100%)',
          boxShadow:
            'inset 0 1px 1.5px rgba(255,255,255,0.95), inset 0 -2px 3px rgba(148,163,184,0.45), 0 1px_4px rgba(71,85,105,0.22)',
        }}
      >
        <span className="absolute left-[17%] top-[13%] block h-[28%] w-[36%] rounded-[50%] bg-white/85" />
        <span className="absolute inset-[14%] block rounded-full" style={{ boxShadow: 'inset 0 0 3px rgba(255,255,255,0.9)' }} />
      </span>
    );
  }
  // 全身小像：等比完整显示（宽随高度走，高立绘不裁不切）
  const h = size;
  const w = Math.max(12, Math.round(h * (id === 'custom' ? custom?.aspect ?? 0.8 : isCharSkin(id) ? CHAR_SKINS[id].aspect : 0.97)));
  const src = id === 'custom' ? custom?.img : isCharSkin(id) ? charSprite(id) : whaleSprite('base');
  if (!src) {
    return (
      <span className="flex items-center justify-center border border-dashed border-slate-300" style={{ width: w, height: h }} aria-hidden>
        <ImagePlus className="h-3 w-3 text-slate-400" strokeWidth={1.8} />
      </span>
    );
  }
  return (
    <span
      className="relative flex items-end justify-center overflow-hidden rounded-[9px] bg-[linear-gradient(180deg,#F8FAFC_0%,#EEF2F6_100%)] ring-1 ring-slate-200/90 dark:bg-white/[0.05] dark:ring-slate-300/15"
      style={{ width: w + 6, height: h + 6 }}
      aria-hidden
    >
      <img src={src} alt="" draggable={false} className="block h-full w-full object-contain object-bottom p-[2px]" />
    </span>
  );
}

/** 样式卡片副标题（v4.9.18 截短至 ≤6 字：两列窄卡下不再截断成「元…」） */
function styleDesc(id: FloatBallStyleId): string {
  if (id === 'whale') return '表情差分 15 张';
  if (id === 'glass') return '3D · 灰白质感';
  if (id === 'custom') return '从手机上传';
  if (isCharSkin(id)) return CHAR_SKINS[id].shortDesc;
  return '';
}

/** 区块小标题（统一字级/间距，v4.9.18 版式基准） */
function SectionHead({ icon, title, desc }: { icon: React.ReactNode; title: string; desc?: string }) {
  return (
    <div className="flex items-center gap-2 px-1 pb-2">
      <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-slate-500 dark:text-slate-300" aria-hidden>
        {icon}
      </span>
      <span className="text-[13px] font-semibold text-slate-700 dark:text-slate-100">{title}</span>
      {desc ? <span className="ml-auto min-w-0 truncate text-[10.5px] text-slate-400">{desc}</span> : null}
    </div>
  );
}

/* ---------------- v4.9.21 眼位标定编辑器（自定义球脸部动画重建入口） ----------------
 * 两颗准星拖到双眼上：点图自动吸附最近一颗准星（触屏友好）；暗色椭圆实时预览
 * 眼睑覆盖区，「眨一下」重放眨眼动画；保存写进该条目（正在使用 → 球上即时生效）。 */
function CustomAlignEditor({ entry, onDone }: { entry: CustomSkinEntry; onDone: () => void }) {
  const setFloatBallCustomAnchors = useSettings((s) => s.setFloatBallCustomAnchors);
  const [l, setL] = useState<[number, number]>(
    entry.anchors ? [entry.anchors.left[0], entry.anchors.left[1]] : [38, 30],
  );
  const [r, setR] = useState<[number, number]>(
    entry.anchors ? [entry.anchors.right[0], entry.anchors.right[1]] : [62, 30],
  );
  const [blinkSeq, setBlinkSeq] = useState(0);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<'l' | 'r' | null>(null);

  const clampPt = (x: number, y: number): [number, number] => [
    Math.min(99, Math.max(1, Math.round(x * 10) / 10)),
    Math.min(99, Math.max(1, Math.round(y * 10) / 10)),
  ];
  const pointFromEvent = (e: { clientX: number; clientY: number }): [number, number] | null => {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box) return null;
    return clampPt(((e.clientX - box.left) / box.width) * 100, ((e.clientY - box.top) / box.height) * 100);
  };
  // 拖准星（pointer capture 在准星上，移动/抬起都回到它）
  const onMarkerDown = (which: 'l' | 'r') => (e: React.PointerEvent) => {
    dragRef.current = which;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
    e.stopPropagation();
  };
  const onMarkerMove = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const p = pointFromEvent(e);
    if (!p) return;
    if (dragRef.current === 'l') setL(p);
    else setR(p);
  };
  const onMarkerUp = () => {
    dragRef.current = null;
  };
  // 点图移动最近的准星（触屏：不用精确按住 26px 小圆）
  const onBoxClick = (e: React.MouseEvent) => {
    const p = pointFromEvent(e);
    if (!p) return;
    const dl = Math.hypot(p[0] - l[0], (p[1] - l[1]) / entry.aspect);
    const dr = Math.hypot(p[0] - r[0], (p[1] - r[1]) / entry.aspect);
    if (dl <= dr) setL(p);
    else setR(p);
  };

  // 眼睑覆盖区预览（尺寸与渲染层同公式：眼距 ×0.42 钳 5.5~13%）
  const gap = Math.abs(r[0] - l[0]);
  const eyeW = Math.min(13, Math.max(5.5, gap * 0.42));

  const save = () => {
    setFloatBallCustomAnchors(entry.id, { left: l, right: r });
    onDone();
  };
  const clearAnchors = () => {
    setFloatBallCustomAnchors(entry.id, null);
    onDone();
  };

  return (
    <div className="mt-1.5 rounded-[14px] bg-slate-50 p-2.5 ring-1 ring-slate-200/60 dark:bg-white/[0.05] dark:ring-slate-300/10" data-testid="fa-align-editor">
      <p className="px-0.5 text-[10.5px] leading-relaxed text-slate-500 dark:text-slate-400">
        把两颗准星拖到<b className="text-slate-600 dark:text-slate-200">双眼中心</b>（点图会自动吸到最近的一颗）——
        保存后眨眼、表情、腮红、眼镜就长在脸上；正在使用的样式即时生效。
      </p>
      <div
        ref={boxRef}
        onClick={onBoxClick}
        className="relative mx-auto mt-2 w-full max-w-[240px] touch-none select-none overflow-hidden rounded-[12px] bg-white ring-1 ring-slate-200 dark:bg-white/10 dark:ring-slate-300/15"
        style={{ aspectRatio: String(entry.aspect) }}
        data-testid="fa-align-box"
      >
        <img src={entry.img} alt="" draggable={false} className="pointer-events-none absolute inset-0 h-full w-full object-contain" />
        {/* 眼睑覆盖区预览 + 眨眼重放 */}
        {[l, r].map((p, i) => (
          <span
            key={i}
            aria-hidden
            className="pointer-events-none absolute block rounded-[50%]"
            style={{
              left: `${p[0]}%`,
              top: `${p[1]}%`,
              width: `${eyeW * 1.32}%`,
              aspectRatio: '1.16 / 1',
              transform: 'translate(-50%,-50%)',
              background:
                'radial-gradient(64% 74% at 50% 44%, rgba(64,54,46,0.30) 0%, rgba(64,54,46,0.24) 56%, rgba(64,54,46,0.10) 82%, rgba(64,54,46,0) 100%)',
              transition: 'left 0.05s linear, top 0.05s linear',
            }}
          >
            {blinkSeq > 0 ? (
              <motion.span
                key={`blink-${i}-${blinkSeq}`}
                className="absolute inset-0 block rounded-[50%] bg-[rgba(60,50,42,0.5)]"
                initial={{ scaleY: 0.1, opacity: 0.4 }}
                animate={{ scaleY: [0.1, 1, 1, 0.1], opacity: [0.5, 0.95, 0.95, 0] }}
                transition={{ duration: 0.44, times: [0, 0.32, 0.58, 1], ease: 'easeInOut' }}
              />
            ) : null}
          </span>
        ))}
        {/* 两颗准星（蓝=左眼，粉=右眼） */}
        {(
          [
            { key: 'l', p: l, ring: 'ring-sky-500', dot: 'bg-sky-500', label: '左' },
            { key: 'r', p: r, ring: 'ring-rose-500', dot: 'bg-rose-500', label: '右' },
          ] as const
        ).map((m) => (
          <span
            key={m.key}
            role="button"
            tabIndex={0}
            aria-label={`${m.label}眼准星`}
            onPointerDown={onMarkerDown(m.key)}
            onPointerMove={onMarkerMove}
            onPointerUp={onMarkerUp}
            onPointerCancel={onMarkerUp}
            className="absolute z-10 flex h-[26px] w-[26px] cursor-pointer touch-none items-center justify-center rounded-full bg-white/90 shadow-[0_2px_8px_rgba(15,23,42,0.35)] ring-2 backdrop-blur-sm"
            style={{
              left: `${m.p[0]}%`,
              top: `${m.p[1]}%`,
              transform: 'translate(-50%,-50%)',
              transition: dragRef.current ? undefined : 'left 0.05s linear, top 0.05s linear',
            }}
            data-testid={`fa-align-marker-${m.key}`}
          >
            <span className={`h-[6px] w-[6px] rounded-full ${m.dot}`} />
            <span className="pointer-events-none absolute inset-[3px] rounded-full border border-dashed border-slate-400/80" />
          </span>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setBlinkSeq((v) => v + 1)}
          className="flex min-h-[30px] items-center gap-1 rounded-full bg-white px-2.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200 transition-all active:scale-[0.97] dark:bg-white/[0.08] dark:text-slate-200 dark:ring-slate-300/15"
          data-testid="fa-align-blink"
        >
          <Crosshair className="h-[12px] w-[12px]" strokeWidth={2.2} />
          眨一下
        </button>
        <button
          type="button"
          onClick={save}
          className="flex min-h-[30px] flex-1 items-center justify-center gap-1 rounded-full bg-slate-600 px-2 text-[11.5px] font-semibold text-white transition-all active:scale-[0.97] dark:bg-slate-300 dark:text-slate-900"
          data-testid="fa-align-save"
        >
          <Check className="h-[13px] w-[13px]" strokeWidth={2.6} />
          {entry.anchors ? '保存' : '保存并启用表情'}
        </button>
        {entry.anchors ? (
          <button
            type="button"
            onClick={clearAnchors}
            className="flex min-h-[30px] items-center gap-1 rounded-full bg-white px-2.5 text-[11px] font-semibold text-slate-500 ring-1 ring-slate-200 transition-all active:scale-[0.97] dark:bg-white/[0.08] dark:text-slate-300 dark:ring-slate-300/15"
            data-testid="fa-align-clear"
          >
            <X className="h-[12px] w-[12px]" strokeWidth={2.2} />
            清除标定
          </button>
        ) : null}
        <button
          type="button"
          onClick={onDone}
          className="flex min-h-[30px] items-center rounded-full bg-white px-2.5 text-[11px] font-semibold text-slate-500 ring-1 ring-slate-200 transition-all active:scale-[0.97] dark:bg-white/[0.08] dark:text-slate-300 dark:ring-slate-300/15"
        >
          收起
        </button>
      </div>
    </div>
  );
}

export function FloatAssistantPage({ onBack }: { onBack: () => void }) {
  const floatBallStyle = useSettings((s) => s.floatBallStyle);
  const setFloatBallStyle = useSettings((s) => s.setFloatBallStyle);
  // v4.9.57 悬浮助手模式（机主令「弄一个开关可以关闭，还有只显示悬浮球不显示面板」）：
  // full=完整（球+点击弹快捷面板）/ ballOnly=只显示悬浮球（点按不弹面板）/ off=关闭
  const faMode = useSettings((s) => s.floatAssistantMode);
  const setFaMode = useSettings((s) => s.setFloatAssistantMode);
  const voiceBallStyle = useSettings((s) => s.voiceBallStyle);
  const setVoiceBallStyle = useSettings((s) => s.setVoiceBallStyle);
  const floatBallCustom = useSettings((s) => s.floatBallCustom);
  const saveFloatBallCustom = useSettings((s) => s.saveFloatBallCustom);
  const customList = useSettings((s) => s.floatBallCustomList);
  const selectFloatBallCustom = useSettings((s) => s.selectFloatBallCustom);
  const removeFloatBallCustom = useSettings((s) => s.removeFloatBallCustom);
  const renameFloatBallCustom = useSettings((s) => s.renameFloatBallCustom);
  // v4.9.21 眼位标定：正在编辑的条目 id（null = 收起）
  const [aligningId, setAligningId] = useState<string | null>(null);

  // v4.9.17 语音助手球专属大小/透明度（机主令「语音助手球样式也能调大小和透明度」）
  const voiceBallScale = useSettings((s) => s.voiceBallScale);
  const setVoiceBallScale = useSettings((s) => s.setVoiceBallScale);
  const voiceBallOpacity = useSettings((s) => s.voiceBallOpacity);
  const setVoiceBallOpacity = useSettings((s) => s.setVoiceBallOpacity);

  /* ---- v4.9.18 自定义样式库上传流：选图 → 处理 → 填名字 → 入库 ---- */
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState('');
  // 处理完待命名入库的图（机主令「填写名字」——处理完先弹命名卡，确认才入库）
  const [pending, setPending] = useState<{ dataUrl: string; aspect: number } | null>(null);
  const [pendingName, setPendingName] = useState('');
  // 库条目重命名中
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renamingText, setRenamingText] = useState('');

  const onPickFile = () => {
    setUploadErr('');
    fileRef.current?.click();
  };

  const onFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // 同文件可重选
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setUploadErr('要选图片哦（PNG / JPG / WebP）');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setUploadErr('图片太大了，换张小于 12MB 的');
      return;
    }
    setUploading(true);
    setUploadErr('');
    try {
      const { dataUrl, aspect } = await processCustomBallImage(file);
      // v4.9.18 机主令「填写名字」：处理完成 → 命名卡（默认名「自定义 N」）→ 确认入库
      setPending({ dataUrl, aspect });
      setPendingName(`自定义 ${customList.length + 1}`);
    } catch {
      setUploadErr('这张图打不开，换一张试试');
    } finally {
      setUploading(false);
    }
  };

  const confirmSave = () => {
    if (!pending) return;
    saveFloatBallCustom(pending.dataUrl, pending.aspect, pendingName);
    setPending(null);
    setPendingName('');
  };

  const cancelPending = () => {
    setPending(null);
    setPendingName('');
  };

  // 悬浮球预览：活体桌宠（与真球同一组件与手势）
  const pet = useBallPet();
  const previewRef = useRef<HTMLDivElement | null>(null);
  const dragMovedRef = useRef(false);

  return (
    <DetailShell title="悬浮助手" onBack={onBack}>
      <div className="space-y-4 px-4 pt-2">
        {/* ---- v4.9.57 悬浮助手模式（完整 / 只显示悬浮球 / 关闭） ---- */}
        <div data-testid="fa-mode-section">
          <SectionHead
            icon={<span className="block h-[13px] w-[13px] rounded-[4px] bg-current opacity-80" aria-hidden />}
            title="模式"
            desc="开关与面板显示"
          />
          <div className="grid grid-cols-3 gap-2">
            {([
              { id: 'full', label: '完整', desc: '球 + 点击弹面板' },
              { id: 'ballOnly', label: '只显示悬浮球', desc: '点按不弹面板' },
              { id: 'off', label: '关闭', desc: '悬浮球不显示' },
            ] as const).map((it) => {
              const active = faMode === it.id;
              return (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => setFaMode(it.id)}
                  aria-pressed={active}
                  data-testid={`fa-mode-${it.id}`}
                  className={`relative flex flex-col items-start gap-1 rounded-[16px] px-2.5 py-2.5 text-left transition-all active:scale-[0.97] ${
                    active ? BLUEGRAY_CARD_ACTIVE : BLUEGRAY_CARD_BASE
                  }`}
                >
                  <span className="flex w-full items-center justify-between">
                    <span className="text-[12.5px] font-semibold text-slate-800 dark:text-slate-100">{it.label}</span>
                    {active ? (
                      <span className="flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full bg-slate-600 shadow-[0_1px_4px_rgba(71,85,105,0.35)] dark:bg-slate-300" aria-hidden>
                        <Check className="h-[9px] w-[9px] text-white dark:text-slate-900" strokeWidth={3.2} />
                      </span>
                    ) : null}
                  </span>
                  <span className="text-[10px] leading-tight text-slate-500 dark:text-slate-400">{it.desc}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ---- 悬浮球预览（活体桌宠；v4.9.18 舞台重绘：暖灰渐变 + 柔光地台 + 呼吸光斑 + 悬浮微尘） ---- */}
        <div className="relative h-[196px] overflow-hidden rounded-[22px] bg-[linear-gradient(178deg,#FAFBFD_0%,#EEF2F6_48%,#E2E9F0_100%)] ring-1 ring-slate-200/70">
          {/* 呼吸光斑（右上柔光，慢速明暗——舞台有生命感但不抢戏） */}
          <span
            aria-hidden
            className="absolute -right-10 -top-12 block h-[120px] w-[140px] rounded-full opacity-70"
            style={{
              background: 'radial-gradient(closest-side, rgba(148,163,184,0.22), rgba(148,163,184,0))',
              animation: 'faGlow 5.2s ease-in-out infinite',
            }}
          />
          {/* 左下第二光斑（对角呼应，层次感） */}
          <span
            aria-hidden
            className="absolute -bottom-14 -left-12 block h-[110px] w-[130px] rounded-full opacity-50"
            style={{
              background: 'radial-gradient(closest-side, rgba(100,116,139,0.16), rgba(100,116,139,0))',
              animation: 'faGlow 6.8s 1.2s ease-in-out infinite',
            }}
          />
          {/* 悬浮微尘（三粒小点缓慢上下——舞台空气感） */}
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              aria-hidden
              className="absolute block h-[4px] w-[4px] rounded-full bg-slate-400/35"
              style={{
                left: `${18 + i * 26}%`,
                top: `${30 + (i % 2) * 24}%`,
                animation: `faDust ${5 + i * 1.6}s ${i * 0.9}s ease-in-out infinite`,
              }}
            />
          ))}
          {/* 地台（球脚下的椭圆柔光台） */}
          <span
            aria-hidden
            className="absolute bottom-[38px] left-1/2 block h-[16px] w-[104px] -translate-x-1/2 rounded-[50%] bg-[#94A3B8]/18 blur-[6px]"
          />
          {/* 标题 + 副标题 */}
          <div className="absolute left-4 top-3 z-10">
            <p className="text-[12.5px] font-bold leading-none text-slate-700">悬浮球预览</p>
            <p className="mt-1.5 text-[10.5px] leading-none text-slate-400">点按做动作 · 双击翻滚 · 长按摸头 · 双指捏脸蛋</p>
          </div>
          {/* 活体预览球（可拖拽在预览区内；与真球同一皮肤层） */}
          <div ref={previewRef} className="absolute inset-0" data-testid="fa-preview-stage">
            <motion.button
              type="button"
              aria-label="预览悬浮球"
              drag
              dragConstraints={previewRef}
              dragElastic={0.14}
              dragMomentum={false}
              dragTransition={{ bounceStiffness: 420, bounceDamping: 26 }}
              whileTap={{ scale: 0.94 }}
              onPointerDown={(e) => {
                dragMovedRef.current = false;
                pet.onPointerDown(e);
              }}
              onPointerUp={(e) => {
                if (!dragMovedRef.current) pet.onPointerUp(true, e);
                else pet.onPointerUp(false, e);
              }}
              onDrag={(_e, info) => {
                if (Math.abs(info.offset.x) > 6 || Math.abs(info.offset.y) > 6) {
                  dragMovedRef.current = true;
                }
                pet.onDragMove(info);
              }}
              onDragEnd={pet.onDragEnd}
              className="absolute right-10 top-16 flex h-[56px] w-[56px] touch-none select-none items-center justify-center rounded-full"
              data-testid="fa-preview-ball"
            >
              <BallSkinLayer face={pet.face} action={pet.action} ballSize={PREVIEW_SIZE} />
            </motion.button>
          </div>
        </div>

        {/* ---- 内置悬浮球（全局样式：工具球/浏览器球共用；AI 娘来自机主上传立绘） ---- */}
        <div>
          <SectionHead
            icon={<span className="block h-[13px] w-[13px] rounded-full bg-slate-400/80" aria-hidden />}
            title="悬浮球样式"
            desc="工具球 · 浏览器球"
          />
          <div className="grid grid-cols-2 gap-2" data-testid="fa-style-grid">
            {BALL_STYLE_META.filter((it) => it.id !== 'custom').map((it) => {
              const active = floatBallStyle === it.id;
              return (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => setFloatBallStyle(it.id)}
                  aria-pressed={active}
                  data-testid={`fa-style-${it.id}`}
                  className={`relative flex items-center gap-2.5 rounded-[16px] px-2.5 py-2 text-left transition-all active:scale-[0.97] ${
                    active ? BLUEGRAY_CARD_ACTIVE : BLUEGRAY_CARD_BASE
                  }`}
                >
                  <span className="relative flex h-[40px] shrink-0 items-center justify-center">
                    <StyleThumb id={it.id} size={38} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{it.label}</span>
                    <span className="block truncate text-[10px] leading-tight text-slate-500 dark:text-slate-400">{styleDesc(it.id)}</span>
                  </span>
                  {/* 选中角标（实心 slate 圆片对勾） */}
                  {active ? (
                    <span className="absolute right-2 top-2 flex h-[16px] w-[16px] items-center justify-center rounded-full bg-slate-600 shadow-[0_1px_4px_rgba(71,85,105,0.35)] dark:bg-slate-300" aria-hidden>
                      <Check className="h-[10px] w-[10px] text-white dark:text-slate-900" strokeWidth={3.2} />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {/* ---- v4.9.18 自定义样式库（机主令「上传一个保存一个，填写名字」） ---- */}
        <div
          className="rounded-[18px] bg-white/[0.75] p-3 ring-1 ring-slate-200/70 dark:bg-white/[0.06] dark:ring-slate-300/15"
          data-testid="fa-style-custom"
          aria-pressed={floatBallStyle === 'custom'}
        >
          <SectionHead
            icon={<ImagePlus className="h-[14px] w-[14px]" strokeWidth={2} />}
            title="自定义样式库"
            desc={customList.length ? `已存 ${customList.length} 张` : '上传一个保存一个'}
          />
          {/* 隐藏的文件选择器（手机上弹相册/拍照） */}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={onFileChange}
            data-testid="fa-custom-file"
          />
          {/* 上传入口：虚线卡片（已处理中显示转圈） */}
          <button
            type="button"
            onClick={onPickFile}
            disabled={uploading}
            data-testid="fa-custom-upload"
            className="flex w-full items-center justify-center gap-2 rounded-[14px] border border-dashed border-slate-300 py-2.5 text-[12px] font-semibold text-slate-500 transition-all active:scale-[0.98] active:bg-slate-100 dark:border-slate-400/40 dark:text-slate-300 dark:active:bg-white/10"
          >
            {uploading ? (
              <>
                <Loader2 className="h-[16px] w-[16px] animate-spin" strokeWidth={2} />
                正在处理图片…
              </>
            ) : (
              <>
                <ImagePlus className="h-[16px] w-[16px]" strokeWidth={2} />
                从手机上传新样式
              </>
            )}
          </button>
          {uploadErr ? (
            <p className="mt-1.5 px-1 text-[10.5px] text-red-500" data-testid="fa-custom-err">{uploadErr}</p>
          ) : null}

          {/* 命名卡（处理完成 → 填名字 → 保存入库；机主令「填写名字」） */}
          {pending ? (
            <div className="mt-2 rounded-[14px] bg-slate-50 p-2.5 ring-1 ring-slate-200/60 dark:bg-white/[0.05] dark:ring-slate-300/10" data-testid="fa-custom-naming">
              <div className="flex items-center gap-2.5">
                <StyleThumb id="custom" size={44} custom={pending ? { img: pending.dataUrl, aspect: pending.aspect } : null} />
                <input
                  value={pendingName}
                  onChange={(e) => setPendingName(e.target.value.slice(0, 12))}
                  placeholder="给这个样式起个名字"
                  aria-label="样式名字"
                  data-testid="fa-custom-name-input"
                  className="min-w-0 flex-1 rounded-[10px] bg-white px-2.5 py-2 text-[13px] text-slate-800 ring-1 ring-slate-200 outline-none placeholder:text-slate-300 focus:ring-2 focus:ring-slate-400 dark:bg-white/[0.08] dark:text-slate-100 dark:ring-slate-300/20"
                  maxLength={12}
                />
              </div>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={confirmSave}
                  data-testid="fa-custom-name-save"
                  className="flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-full bg-slate-600 px-2 text-[12px] font-semibold text-white transition-all active:scale-[0.97] dark:bg-slate-300 dark:text-slate-900"
                >
                  <Check className="h-[14px] w-[14px]" strokeWidth={2.6} />
                  保存并使用
                </button>
                <button
                  type="button"
                  onClick={cancelPending}
                  data-testid="fa-custom-name-cancel"
                  className="flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-full bg-white px-2 text-[12px] font-semibold text-slate-600 ring-1 ring-slate-200 transition-all active:scale-[0.97] dark:bg-white/[0.08] dark:text-slate-200 dark:ring-slate-300/15"
                >
                  <X className="h-[14px] w-[14px]" strokeWidth={2.2} />
                  取消
                </button>
              </div>
            </div>
          ) : null}

          {/* 样式库列表（每张一行：全身小像 + 名字 + 选中/删除/改名） */}
          {customList.length > 0 ? (
            <div className="thin-scrollbar mt-2 max-h-[210px] space-y-1.5 overflow-y-auto overscroll-contain pr-0.5" data-testid="fa-custom-list">
              {customList.map((entry: CustomSkinEntry) => {
                const active = floatBallStyle === 'custom' && !!floatBallCustom && floatBallCustom.img === entry.img;
                const renaming = renamingId === entry.id;
                return (
                  <div
                    key={entry.id}
                    className={`rounded-[14px] px-2 py-1.5 transition-all ${
                      active ? 'bg-white shadow-[0_2px_10px_rgba(71,85,105,0.14)] ring-2 ring-slate-500 dark:bg-white/[0.10] dark:ring-slate-300' : 'bg-white/[0.8] ring-1 ring-slate-200/70 dark:bg-white/[0.05] dark:ring-slate-300/10'
                    }`}
                    data-testid="fa-custom-item"
                  >
                  <div className="flex items-center gap-2">
                    {/* 点缩略图/名字区 = 选用该样式 */}
                    <button
                      type="button"
                      onClick={() => selectFloatBallCustom(entry.id)}
                      aria-label={`选用自定义样式 ${entry.name}`}
                      data-testid="fa-custom-select"
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <StyleThumb id="custom" size={38} custom={entry} />
                      {renaming ? (
                        <input
                          value={renamingText}
                          onChange={(e) => setRenamingText(e.target.value.slice(0, 12))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              if (renamingText.trim()) renameFloatBallCustom(entry.id, renamingText);
                              setRenamingId(null);
                            } else if (e.key === 'Escape') {
                              setRenamingId(null);
                            }
                          }}
                          autoFocus
                          aria-label="重命名样式"
                          className="min-w-0 flex-1 rounded-[8px] bg-white px-2 py-1.5 text-[12.5px] font-semibold text-slate-800 ring-1 ring-slate-300 outline-none dark:bg-white/[0.10] dark:text-slate-100"
                          maxLength={12}
                        />
                      ) : (
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 items-center gap-1">
                            <span className="truncate text-[12.5px] font-semibold text-slate-800 dark:text-slate-100">{entry.name}</span>
                            {entry.anchors ? (
                              <span className="shrink-0 rounded-full bg-sky-100 px-1.5 py-[1px] text-[9px] font-semibold text-sky-600 dark:bg-sky-400/15 dark:text-sky-300" data-testid="fa-aligned-badge">
                                已对齐
                              </span>
                            ) : null}
                          </span>
                          <span className="block truncate text-[10px] leading-tight text-slate-400">{active ? '正在使用' : '点此启用'}</span>
                        </span>
                      )}
                    </button>
                    {/* 右侧操作：对齐眼睛 / 改名 / 删除（v4.9.21 新增对齐入口） */}
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => setAligningId((cur) => (cur === entry.id ? null : entry.id))}
                        aria-label={`对齐眼睛 ${entry.name}`}
                        aria-pressed={aligningId === entry.id}
                        data-testid="fa-custom-align"
                        className={`flex h-[32px] w-[32px] items-center justify-center rounded-full transition-colors active:bg-slate-100 dark:active:bg-white/10 ${
                          aligningId === entry.id ? 'text-sky-500 dark:text-sky-400' : 'text-slate-400 dark:text-slate-400'
                        }`}
                      >
                        <Crosshair className="h-[15px] w-[15px]" strokeWidth={1.8} />
                      </button>
                      {!renaming ? (
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingId(entry.id);
                            setRenamingText(entry.name);
                          }}
                          aria-label={`重命名 ${entry.name}`}
                          className="flex h-[32px] w-[32px] items-center justify-center rounded-full text-slate-400 transition-colors active:bg-slate-100 dark:text-slate-400 dark:active:bg-white/10"
                        >
                          <Pencil className="h-[15px] w-[15px]" strokeWidth={1.8} />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (renamingText.trim()) renameFloatBallCustom(entry.id, renamingText);
                            setRenamingId(null);
                          }}
                          aria-label="确认改名"
                          className="flex h-[32px] w-[32px] items-center justify-center rounded-full text-slate-600 dark:text-slate-200"
                        >
                          <Check className="h-[15px] w-[15px]" strokeWidth={2.4} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => removeFloatBallCustom(entry.id)}
                        aria-label={`删除 ${entry.name}`}
                        data-testid="fa-custom-remove"
                        className="flex h-[32px] w-[32px] items-center justify-center rounded-full text-slate-400 transition-colors active:bg-slate-100 dark:active:bg-white/10"
                      >
                        <Trash2 className="h-[15px] w-[15px]" strokeWidth={1.8} />
                      </button>
                    </div>
                  </div>
                  {/* v4.9.21 眼位标定编辑器（点准星按钮展开/收起） */}
                  {aligningId === entry.id ? (
                    <CustomAlignEditor entry={entry} onDone={() => setAligningId(null)} />
                  ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="mt-1.5 px-1 text-[10.5px] leading-relaxed text-slate-400">
              还没有存过自定义样式——上传的每一张都会以名字永久保存在这里，随时换着用。
            </p>
          )}
        </div>

        {/* ---- v4.9.17 语音助手球 · 独立样式 + 专属大小/透明度（一张卡整合） ---- */}
        <div className="rounded-[18px] bg-white/[0.75] p-3 ring-1 ring-slate-200/70 dark:bg-white/[0.06] dark:ring-slate-300/15" data-testid="fa-voice-style">
          <SectionHead
            icon={<Mic className="h-[14px] w-[14px]" strokeWidth={2} />}
            title="语音助手球"
            desc="样式 · 大小 · 透明度"
          />
          <div className="flex flex-wrap gap-2" data-testid="fa-voice-style-chips">
            {VOICE_BALL_CAPSULE_STYLES.map((it) => {
              const active = voiceBallStyle === it.id;
              return (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => setVoiceBallStyle(it.id)}
                  aria-pressed={active}
                  data-testid={`fa-voice-style-${it.id}`}
                  className={`flex items-center gap-2 rounded-full px-2.5 py-1.5 transition-all active:scale-[0.95] ${
                    active
                      ? 'bg-slate-600 shadow-[0_2px_10px_rgba(71,85,105,0.28)] dark:bg-slate-300'
                      : 'bg-white/[0.9] ring-1 ring-slate-200/80 active:bg-slate-100 dark:bg-white/[0.08] dark:ring-slate-300/15 dark:active:bg-white/15'
                  }`}
                >
                  <StyleThumb id={it.id} size={26} />
                  <span
                    className={`text-[11.5px] font-semibold ${
                      active ? 'text-white dark:text-slate-900' : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {it.label}
                  </span>
                </button>
              );
            })}
          </div>
          {/* 语音助手球专属大小/透明度：只改语音球，与全局互不影响 */}
          <div className="mt-3 space-y-2.5 rounded-[14px] bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/60 dark:bg-white/[0.05] dark:ring-slate-300/10" data-testid="fa-voice-tune">
            <div className="flex items-center gap-2">
              <span className="w-[32px] shrink-0 text-[10px] text-slate-500 dark:text-slate-400">大小</span>
              <Slider
                className="min-w-0 flex-1"
                value={[voiceBallScale]}
                min={0.8}
                max={1.6}
                step={0.05}
                onValueChange={(v) => setVoiceBallScale(v[0] ?? 1)}
                aria-label="语音助手球大小"
                data-testid="fa-voice-tune-scale"
              />
              <span className="w-[36px] shrink-0 text-right text-[10px] font-semibold tabular-nums text-slate-700 dark:text-slate-200">{Math.round(voiceBallScale * 100)}%</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-[32px] shrink-0 text-[10px] text-slate-500 dark:text-slate-400">透明</span>
              <Slider
                className="min-w-0 flex-1"
                value={[voiceBallOpacity]}
                min={0.35}
                max={1}
                step={0.05}
                onValueChange={(v) => setVoiceBallOpacity(v[0] ?? 1)}
                aria-label="语音助手球透明度"
                data-testid="fa-voice-tune-opacity"
              />
              <span className="w-[36px] shrink-0 text-right text-[10px] font-semibold tabular-nums text-slate-700 dark:text-slate-200">{Math.round(voiceBallOpacity * 100)}%</span>
            </div>
            <p className="flex items-center gap-1 text-[9.5px] leading-relaxed text-slate-400">
              <Minus className="h-[10px] w-[10px]" strokeWidth={2.4} aria-hidden />
              只调语音助手球这一颗；工具球/浏览器球的大小、透明度在下面「悬浮球调节」里调。
            </p>
          </div>
        </div>

        {/* ---- 全局大小 / 透明度（实时生效） ---- */}
        <FABallTuneSection />

        <p className="pb-6 pt-1 text-center text-[10.5px] leading-relaxed text-slate-400">
          全局样式作用于工具球/浏览器球并同步预览；四位 AI 娘（Claude / Grok / Gemini / ChatGPT）立绘由机主上传，
          动作、手势、台词与 DeepSeek娘·小鲸鲸同一套；自定义上传的每一张以名字永久保存在样式库，同样继承全套动作与手势。
        </p>
      </div>
    </DetailShell>
  );
}
