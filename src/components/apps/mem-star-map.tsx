'use client';

/**
 * 星空模式 · 自由星图（v2.5.11 机主令「记忆星空模式彻底星辰化」）
 * ---------------------------------------------------------------------------
 * 取代星空模式下的传统卡片列表 + 顶部统计数字——整个屏幕变成一片自由星图：
 * - 每条记忆（碎片/核心/长期）= 一颗星星：绝对定位随机坐标（确定性散列布局，
 *   网格开地址避让——同屏绝不重叠；同一批记忆坐标稳定，增删后其余星星不漂移）；
 * - 星星大小/亮度按重要程度：长期（大·金辉）> 核心（中·蓝白辉光）> 碎片（小·柔白；
 *   碎片内部再按权重 重要/普通/临时 分三档）；已过期/已更新/已入长期的星星微暗；
 * - 呼吸闪烁动画（每颗星独立相位/周期，prefers-reduced-motion 静止）；
 * - 点击星星：屏幕中央平滑弹出毛玻璃卡片（不跳页面）——记忆内容 + 类型徽章 +
 *   联系人 + 来源时间 + 【编辑】【删除】（编辑=行内改内容，删除=行内确认）；
 *   点击空白处卡片消失，回归纯净星空；
 * - 底部悬浮毛玻璃胶囊：【全部】【碎片】【核心】【长期】——只亮对应类别的星星，
 *   其他星星变暗（仍可看清，点击仍可查看）；
 * - 顶部搜索胶囊（保留上一轮「可以搜索记忆」）：关键词同时匹配记忆内容与联系人名，
 *   命中的星星保持明亮，未命中的变暗。
 *
 * 数据快照：打开期间不轮询重排（星星重排会破坏沉浸）；仅在 编辑/删除/父层联系人
 * 变化时重建星图。普通模式完全不走本组件（零改动）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Clock, Fingerprint, Gem, Landmark, Layers, Loader2, Pencil, Search, Trash2 } from 'lucide-react';
import { displayNameOf, type ContactRecord } from '@/lib/contacts';
import {
  deleteCore,
  deleteFragment,
  deleteLongTerm,
  listCores,
  listFragments,
  listLongTerm,
  updateCore,
  updateFragment,
  updateLongTerm,
  type MemCore,
  type MemFragment,
  type MemLongTerm,
  type MemWeight,
} from '@/lib/memory';

/** 星星类别（碎片/核心/长期） */
type StarKind = 'frag' | 'ltm' | 'long';
type StarFilter = 'all' | StarKind;

/** 星图上的一颗星（一条记忆的展示形态） */
interface StarItem {
  key: string;
  id: string;
  kind: StarKind;
  contactId: string;
  contactName: string;
  content: string;
  createdAt: number;
  /** 仅碎片：权重（星星大小分档） */
  weight: MemWeight;
  /** 微暗（已过期/已更新/已入长期/已归档——不再参与召回的记忆星光稍暗） */
  dim: boolean;
}

/** FNV-1a 字符串散列（星星坐标/抖动/动画相位的确定性种子） */
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 网格布局：网格列数按容器宽自适应（cell ≈ 74px），行数铺满可视高度（星图感）。
 *  单元格分配 = 开地址散列（hash(key) 取模 + 线性探测避让）——同批坐标稳定、绝不重叠，
 *  增删记忆只影响冲突链上的少数星星，其余星星原地不动。 */
interface StarPos {
  x: number; // 0-100（百分比）
  y: number; // px
}

function layoutStars(items: StarItem[], cols: number, cellH: number, minRows: number): Map<string, StarPos> {
  const rows = Math.max(minRows, Math.ceil(items.length / Math.max(1, cols)));
  const total = Math.max(1, cols * rows);
  const taken = new Array<boolean>(total).fill(false);
  const map = new Map<string, StarPos>();
  for (const it of items) {
    const h = hashStr(it.key);
    let cell = h % total;
    while (taken[cell]) cell = (cell + 1) % total;
    taken[cell] = true;
    const col = cell % cols;
    const row = Math.floor(cell / cols);
    // 抖动（±22% 单元格）：位置自然随机，间距仍保证不重叠
    const jx = ((h >>> 9) % 1000) / 1000 - 0.5;
    const jy = ((h >>> 19) % 1000) / 1000 - 0.5;
    const x = ((col + 0.5) / cols) * 100 + jx * (100 / cols) * 0.44;
    const y = (row + 0.5) * cellH + jy * cellH * 0.44;
    map.set(it.key, { x: Math.min(96.5, Math.max(3.5, x)), y: Math.max(14, y) });
  }
  return map;
}

/** 星星尺寸/辉光分级（重要程度 → 大小/亮度） */
function starSpec(it: StarItem): { size: number; dur: number; delay: number } {
  const h = hashStr(`tw-${it.key}`);
  let size: number;
  if (it.kind === 'long') size = 21;
  else if (it.kind === 'ltm') size = 15;
  else if (it.weight === 'high') size = 13;
  else if (it.weight === 'low') size = 8;
  else size = 11;
  return { size, dur: 2600 + (h % 2200), delay: (h >>> 7) % 3600 };
}

/** 星色（径向渐变 + 辉光）：长期=暖金 / 核心=蓝白 / 碎片=柔白蓝 */
function starColor(it: StarItem): { core: string; glow: string } {
  if (it.kind === 'long') return { core: '#FFE9BE', glow: 'rgba(255, 214, 138, 0.9)' };
  if (it.kind === 'ltm') return { core: '#DDEBFF', glow: 'rgba(158, 195, 255, 0.9)' };
  return { core: '#E6EDFC', glow: 'rgba(176, 200, 255, 0.75)' };
}

const KIND_LABEL: Record<StarKind, string> = { frag: '碎片', ltm: '核心', long: '长期' };

export default function MemStarMap({
  contacts,
  loaded,
  showToast,
}: {
  contacts: ContactRecord[];
  loaded: boolean;
  showToast: (m: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StarFilter>('all');
  const [selected, setSelected] = useState<StarItem | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  /** 数据修订号：编辑/删除后重读 localStorage 重建星图 */
  const [rev, setRev] = useState(0);

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [wrapSize, setWrapSize] = useState({ w: 390, h: 560 });
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setWrapSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /** 全部记忆 → 星星清单（联系人签名 + 修订号驱动；打开期间不轮询重排） */
  const items = useMemo<StarItem[]>(() => {
    if (!loaded) return [];
    const out: StarItem[] = [];
    for (const c of contacts) {
      const name = displayNameOf(c) || c.name;
      for (const f of listFragments(c.id) as MemFragment[]) {
        out.push({
          key: `frag-${f.id}`,
          id: f.id,
          kind: 'frag',
          contactId: c.id,
          contactName: name,
          content: f.content,
          createdAt: f.sourceTime ?? f.createdAt,
          weight: f.weight ?? 'normal',
          dim: Boolean(f.expiredAt || f.supersededAt || f.consumedAt),
        });
      }
      for (const m of listCores(c.id) as MemCore[]) {
        out.push({
          key: `ltm-${m.id}`,
          id: m.id,
          kind: 'ltm',
          contactId: c.id,
          contactName: name,
          content: m.content,
          createdAt: m.createdAt,
          weight: 'normal',
          dim: Boolean(m.archivedAt || m.supersededAt),
        });
      }
      for (const l of listLongTerm(c.id) as MemLongTerm[]) {
        out.push({
          key: `long-${l.id}`,
          id: l.id,
          kind: 'long',
          contactId: c.id,
          contactName: name,
          content: l.content,
          createdAt: l.createdAt,
          weight: 'normal',
          dim: false,
        });
      }
    }
    return out;
  }, [contacts, loaded, rev]);

  const cols = Math.max(4, Math.min(9, Math.floor(wrapSize.w / 74)));
  const cellH = 76;
  const minRows = Math.max(3, Math.floor(wrapSize.h / cellH));
  const pos = useMemo(
    () => layoutStars(items, cols, cellH, minRows),
    [items, cols, minRows]
  );
  const mapHeight = Math.max(minRows * cellH, Math.ceil(items.length / cols) * cellH) + 24;

  /** 搜索：命中 = 内容或联系人名含关键词（大小写不敏感） */
  const q = query.trim().toLowerCase();
  const matchSearch = (it: StarItem) =>
    !q || it.content.toLowerCase().includes(q) || it.contactName.toLowerCase().includes(q);
  /** 星光状态：变暗（类别过滤未命中 / 搜索未命中）但绝不隐藏 */
  const isDim = (it: StarItem) => (filter !== 'all' && it.kind !== filter) || !matchSearch(it);

  /** 编辑保存（只改内容；权重/时间在普通模式详情页管理） */
  const saveEdit = () => {
    if (!selected) return;
    const text = draft.trim();
    if (!text) return;
    let ok = false;
    if (selected.kind === 'frag') ok = updateFragment(selected.contactId, selected.id, text);
    else if (selected.kind === 'ltm') ok = updateCore(selected.contactId, selected.id, text);
    else ok = updateLongTerm(selected.contactId, selected.id, text);
    showToast(ok ? '记忆已修改' : '保存失败，请稍后再试');
    setSelected(ok ? { ...selected, content: text } : null);
    setEditing(false);
    setRev((x) => x + 1);
  };

  /** 删除确认 */
  const doDelete = () => {
    if (!selected) return;
    let ok = false;
    if (selected.kind === 'frag') ok = deleteFragment(selected.contactId, selected.id);
    else if (selected.kind === 'ltm') ok = deleteCore(selected.contactId, selected.id);
    else ok = deleteLongTerm(selected.contactId, selected.id);
    showToast(ok ? '这颗星星已坠落' : '删除失败，请稍后再试');
    setSelected(null);
    setConfirmDel(false);
    setRev((x) => x + 1);
  };

  const filters: [StarFilter, string][] = [
    ['all', '全部'],
    ['frag', '碎片'],
    ['ltm', '核心'],
    ['long', '长期'],
  ];

  return (
    <div ref={wrapRef} className="relative flex h-full min-h-0 flex-col">
      {/* 顶部：搜索胶囊（保留「可以搜索记忆」——内容/联系人名双匹配，星星亮暗联动） */}
      <div className="relative z-10 shrink-0 px-4 pt-2">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 h-[16px] w-[16px] -translate-y-1/2 text-white/35"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="mem-star-search"
            aria-label="搜索记忆内容"
            placeholder="搜索记忆 · 星星会为你亮起"
            className="mem-search-input h-9 w-full rounded-full bg-white/[0.07] pl-9 pr-4 text-[13.5px] text-white outline-none ring-1 ring-white/[0.12] backdrop-blur-2xl transition placeholder:text-white/30 focus:bg-white/[0.10] focus:ring-[#7FA8FF]/[0.5]"
          />
        </div>
      </div>

      {/* 星图本体：绝对定位星星铺满（多于一屏时纵向滚动） */}
      <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="relative w-full" style={{ height: mapHeight }}>
          {!loaded ? (
            <div className="absolute inset-0 grid place-items-center text-[#7FA8FF]/70">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : items.length === 0 ? (
            <div className="absolute inset-0 grid place-items-center px-10 text-center">
              <p className="text-[13.5px] leading-relaxed text-white/45">
                这片星空还没有记忆
                <br />
                和TA多聊聊，回忆会化作星星亮起
              </p>
            </div>
          ) : (
            items.map((it) => {
              const p = pos.get(it.key);
              if (!p) return null;
              const spec = starSpec(it);
              const col = starColor(it);
              const dim = isDim(it);
              const sel = selected?.key === it.key;
              /** 星光峰值亮度（--star-max）：变暗 0.16 / 沉淀 0.6 / 正常 0.95 */
              const max = dim ? 0.16 : it.dim ? 0.6 : 0.95;
              return (
                <button
                  key={it.key}
                  type="button"
                  aria-label={`${KIND_LABEL[it.kind]}记忆：${it.contactName}`}
                  data-testid={`mem-star-${it.key}`}
                  onClick={() => {
                    setSelected(it);
                    setEditing(false);
                    setConfirmDel(false);
                  }}
                  className="group absolute z-[5] grid place-items-center"
                  style={{
                    left: `${p.x}%`,
                    top: p.y,
                    width: 34,
                    height: 34,
                    transform: `translate(-50%, -50%)${sel ? ' scale(1.45)' : ''}`,
                    transition: 'transform .35s ease',
                  }}
                >
                  {/* 星光本体（呼吸闪烁；--star-max 控峰值亮度，暗星永不越档） */}
                  <span
                    aria-hidden="true"
                    className="mem-star-dot block rounded-full"
                    style={
                      {
                        width: spec.size,
                        height: spec.size,
                        background: `radial-gradient(circle at 34% 34%, #FFFFFF 0%, ${col.core} 46%, ${col.glow.replace(/0\.\d+\)/, '0.25)')} 100%)`,
                        boxShadow: `0 0 ${spec.size * 0.9}px ${spec.size * 0.24}px ${col.glow}, 0 0 ${spec.size * 2.2}px ${spec.size * 0.4}px ${col.glow.replace('0.9', '0.35').replace('0.75', '0.28')}`,
                        animationDuration: `${spec.dur}ms`,
                        animationDelay: `${spec.delay}ms`,
                        '--star-max': max,
                        opacity: max,
                        filter: dim ? 'saturate(0.4)' : undefined,
                      } as React.CSSProperties
                    }
                  />
                  {/* 长期/核心：十字星芒（更醒目的导航级亮星） */}
                  {(it.kind === 'long' || it.kind === 'ltm') && !dim && (
                    <span
                      aria-hidden="true"
                      className="mem-star-cross pointer-events-none"
                      style={
                        {
                          width: spec.size * 3.1,
                          height: spec.size * 3.1,
                          animationDuration: `${spec.dur}ms`,
                          animationDelay: `${spec.delay}ms`,
                          '--cross-max': it.dim ? 0.55 : 1,
                        } as React.CSSProperties
                      }
                    />
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* 底部悬浮毛玻璃胶囊：类别切换（只亮对应类别，其他星星变暗） */}
      <nav
        aria-label="记忆类别"
        data-testid="mem-star-filter"
        className="absolute inset-x-6 bottom-[calc(10px+env(safe-area-inset-bottom))] z-20 flex items-center justify-center gap-1 rounded-full p-[5px] backdrop-blur-2xl"
        style={{
          background: 'rgba(14,18,40,0.62)',
          boxShadow:
            'inset 0 0 0 1px rgba(255,255,255,0.12), inset 0 1px 1px rgba(255,255,255,0.08), 0 0 26px rgba(120,150,255,0.14), 0 14px 36px rgba(0,0,0,0.5)',
        }}
      >
        {filters.map(([id, label]) => {
          const on = filter === id;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={on}
              data-testid={`mem-star-filter-${id}`}
              onClick={() => setFilter(id)}
              className={`flex h-8 flex-1 items-center justify-center gap-1 rounded-full text-[12.5px] font-medium leading-none transition active:scale-[0.96] ${
                on
                  ? 'bg-[#4D8DFF] text-white shadow-[0_4px_14px_rgba(77,141,255,0.45)]'
                  : 'text-white/50 active:text-white/80'
              }`}
            >
              {id === 'frag' ? (
                <Layers className="h-3.5 w-3.5" strokeWidth={2} />
              ) : id === 'ltm' ? (
                <Gem className="h-3.5 w-3.5" strokeWidth={2} />
              ) : id === 'long' ? (
                <Landmark className="h-3.5 w-3.5" strokeWidth={2} />
              ) : null}
              {label}
            </button>
          );
        })}
      </nav>

      {/* 点击星星 → 毛玻璃卡片弹窗（屏幕中央平滑浮起；点空白处消失） */}
      <AnimatePresence>
        {selected && (
          <motion.div
            key="star-pop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            className="absolute inset-0 z-30 flex items-center justify-center px-6"
            /** 点击空白处：卡片消失，回归纯净星空 */
            onClick={() => {
              if (editing || confirmDel) return;
              setSelected(null);
            }}
            role="dialog"
            aria-modal="true"
            aria-label="记忆详情"
          >
            <div
              className="absolute inset-0 bg-black/45 backdrop-blur-[3px]"
              aria-hidden="true"
            />
            <motion.div
              initial={{ scale: 0.86, opacity: 0, y: 14 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 8 }}
              transition={{ type: 'spring', stiffness: 380, damping: 30 }}
              onClick={(e) => e.stopPropagation()}
              data-testid="mem-star-popup"
              className="relative w-full max-w-[330px] rounded-[24px] p-5 backdrop-blur-2xl"
              style={{
                background: 'rgba(16,22,48,0.66)',
                boxShadow:
                  'inset 0 0 0 1px rgba(255,255,255,0.14), inset 0 1px 1px rgba(255,255,255,0.10), 0 0 34px rgba(120,150,255,0.16), 0 22px 54px rgba(0,0,0,0.55)',
              }}
            >
              {/* 头部：类别徽章 + 联系人名 */}
              <div className="flex items-center gap-2">
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-[3px] text-[11.5px] font-semibold"
                  style={{ background: 'rgba(110,150,255,0.16)', color: '#C7D9FF', boxShadow: 'inset 0 0 0 1px rgba(120,160,255,0.32)' }}
                >
                  {selected.kind === 'frag' ? (
                    <Layers className="h-3 w-3" />
                  ) : selected.kind === 'ltm' ? (
                    <Gem className="h-3 w-3" />
                  ) : (
                    <Landmark className="h-3 w-3" />
                  )}
                  {KIND_LABEL[selected.kind]}
                </span>
                <span className="truncate text-[12.5px] font-medium text-white/70">{selected.contactName}</span>
                {selected.dim && (
                  <span className="ml-auto shrink-0 text-[10.5px] text-white/35">已沉淀</span>
                )}
              </div>

              {/* 内容 / 编辑态 */}
              {editing ? (
                <div className="pt-3.5">
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    rows={4}
                    maxLength={300}
                    autoFocus
                    aria-label="编辑记忆内容"
                    className="w-full resize-none rounded-xl bg-white/[0.07] p-2.5 text-[14px] leading-relaxed text-white outline-none ring-1 ring-white/[0.14] focus:ring-[#7FA8FF]/[0.6]"
                  />
                  <div className="mt-2.5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      className="rounded-full px-3.5 py-1.5 text-[13px] text-white/50 active:bg-white/10"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={saveEdit}
                      data-testid="mem-star-save"
                      className="rounded-full bg-[#4D8DFF] px-3.5 py-1.5 text-[13px] font-medium text-white shadow-[0_4px_14px_rgba(77,141,255,0.45)] active:opacity-80"
                    >
                      保存
                    </button>
                  </div>
                </div>
              ) : confirmDel ? (
                <div className="pt-4">
                  <p className="text-[13.5px] text-white/80">确定删除这段记忆吗？</p>
                  <p className="mt-1 text-[11.5px] text-white/40">这颗星星将从星空中坠落，不再回来。</p>
                  <div className="mt-3.5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDel(false)}
                      className="rounded-full px-3.5 py-1.5 text-[13px] text-white/50 active:bg-white/10"
                    >
                      再想想
                    </button>
                    <button
                      type="button"
                      onClick={doDelete}
                      data-testid="mem-star-del-confirm"
                      className="rounded-full bg-[#FF5A6E] px-3.5 py-1.5 text-[13px] font-medium text-white shadow-[0_4px_14px_rgba(255,90,110,0.4)] active:opacity-80"
                    >
                      删除
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="whitespace-pre-wrap break-words pt-3.5 text-[14.5px] leading-relaxed text-white">
                    {selected.content}
                  </p>
                  <p className="mt-3 flex items-center gap-1 text-[11px] text-white/35">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    {new Date(selected.createdAt).getMonth() + 1}月
                    {new Date(selected.createdAt).getDate()}日
                    {' · '}
                    {KIND_LABEL[selected.kind]}记忆
                  </p>
                  {/* 操作行：【编辑】【删除】 */}
                  <div className="mt-4 flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDraft(selected.content);
                        setEditing(true);
                      }}
                      data-testid="mem-star-edit"
                      className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full text-[13px] font-medium text-[#AECBFF] ring-1 ring-[#7FA8FF]/[0.35] transition active:scale-[0.97]"
                      style={{ background: 'rgba(110,150,255,0.10)' }}
                    >
                      <Pencil className="h-3.5 w-3.5" /> 编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDel(true)}
                      data-testid="mem-star-del"
                      className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full text-[13px] font-medium text-[#FFB3BC] ring-1 ring-[#FF5A6E]/[0.35] transition active:scale-[0.97]"
                      style={{ background: 'rgba(255,90,110,0.10)' }}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> 删除
                    </button>
                  </div>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
