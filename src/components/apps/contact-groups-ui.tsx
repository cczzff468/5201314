'use client';

/**
 * 联系人自定义分组/标签 UI（v4.8.1 首建，v4.9.2 重构）：
 * QQ「联系人 › 分组 › 标签行」与微信「通讯录 › 标签行」共用同一套标签数据结构
 * （按 app 分命名空间隔离——QQ 的标签与微信的标签各自独立，跟各自的好友名单对齐）。
 *
 * v4.9.2（机主令）：分组不再在联系人列表页展开——标签页点标签 = 进入独立分组详情页，
 * 看分组里的联系人；长按联系人 = 移出分组 / 换分组；联系人页只留一个「标签」入口行。
 * 数据见 lib/ios/contact-groups.ts（idb-kv 持久化 + 事件同步）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Pencil, Plus, Tag as TagIcon, Trash2, UserMinus, UserRoundCog, X } from 'lucide-react';
import type { ContactRecord } from '@/lib/contacts';
import { useChatSkin } from '@/lib/ios/chat-skin';
import {
  assignContactGroup,
  createContactGroup,
  deleteContactGroup,
  ensureDefaultTags,
  loadContactGroups,
  onContactGroupsChanged,
  renameContactGroup,
  type ContactGroupApp,
  type CustomContactGroup,
} from '@/lib/ios/contact-groups';
import { useVirtualLayer } from '@/lib/ios/virtual-back';

/** 输入弹层（新建/重命名共用）：居中卡片 + 输入框 + 取消/保存 */
function NameSheet({
  title,
  initial,
  placeholder,
  onOk,
  onClose,
}: {
  title: string;
  initial?: string;
  placeholder?: string;
  onOk: (name: string) => void;
  onClose: () => void;
}) {
  const [v, setV] = useState(initial ?? '');
  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/40 px-8" role="dialog" aria-label={title}>
      <div className="w-full max-w-[300px] rounded-[22px] bg-white p-5 shadow-[0_20px_56px_rgba(0,0,0,0.22)] dark:bg-[#1C1E23]">
        <p className="text-center text-[16px] font-semibold text-black dark:text-white">{title}</p>
        <input
          autoFocus
          value={v}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && v.trim()) onOk(v);
          }}
          placeholder={placeholder ?? '分组名称'}
          maxLength={12}
          aria-label="分组名称"
          className="mt-3.5 h-10 w-full rounded-[12px] bg-black/[0.05] px-3 text-[15px] text-black outline-none placeholder:text-black/30 focus:bg-black/[0.07] dark:bg-white/[0.08] dark:text-white dark:placeholder:text-white/30"
        />
        <div className="mt-4 flex gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="h-10 flex-1 rounded-full bg-black/[0.06] text-[15px] font-medium text-black/70 active:opacity-70 dark:bg-white/[0.10] dark:text-white/70"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!v.trim()}
            onClick={() => v.trim() && onOk(v)}
            className="h-10 flex-1 rounded-full bg-[#1E6FFF] text-[15px] font-medium text-white active:opacity-80 disabled:opacity-40 dark:bg-[#4AA3FF]"
          >
            保存
          </button>
        </div>
      </div>
    </div>
  );
}

/** v4.9.2 标签库订阅 hook（React 组件用）：内存同步读 + 变更事件实时重读 */
export function useContactGroupsStore(app: ContactGroupApp): { groups: CustomContactGroup[]; assignments: Record<string, string> } {
  const [store, setStore] = useState(() => loadContactGroups(app));
  const reload = useCallback(() => setStore(loadContactGroups(app)), [app]);
  useEffect(() => onContactGroupsChanged(reload), [reload]);
  return store;
}

/** 删除确认弹层 */
function DeleteSheet({ group, onOk, onClose }: { group: CustomContactGroup; onOk: () => void; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/40 px-8" role="alertdialog" aria-label={`删除分组 ${group.name}`}>
      <div className="w-full max-w-[290px] overflow-hidden rounded-[22px] bg-white shadow-[0_20px_56px_rgba(0,0,0,0.22)] dark:bg-[#1C1E23]">
        <div className="px-5 pb-4 pt-5">
          <p className="text-center text-[16px] font-semibold text-black dark:text-white">删除分组「{group.name}」？</p>
          <p className="mt-2 text-center text-[13px] leading-relaxed text-black/50 dark:text-white/50">成员不会被删除，只是回到默认好友列表</p>
        </div>
        <div className="flex border-t border-black/[0.06] dark:border-white/[0.08]">
          <button type="button" onClick={onClose} className="h-12 flex-1 text-[15px] text-black/60 active:bg-black/[0.04] dark:text-white/60 dark:active:bg-white/[0.06]">
            取消
          </button>
          <button type="button" onClick={onOk} className="h-12 flex-1 border-l border-black/[0.06] text-[15px] font-medium text-[#FA5151] active:bg-black/[0.04] dark:border-white/[0.08] dark:active:bg-white/[0.06]">
            删除
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// v4.9.0 联系人详情页「标签」（机主令：分组 = 分类标签，放在联系人详细界面）：
// 标签成为独立界面（ContactTagsPage），长按删除、可换标签、可新建。
// ---------------------------------------------------------------------------

/** 标签配色（按名字哈希稳定取色；深浅两套，浅底深字） */
const TAG_CHIP_COLORS: { bg: string; fg: string }[] = [
  { bg: 'rgba(30,111,255,0.10)', fg: '#1E6FFF' },
  { bg: 'rgba(7,193,96,0.10)', fg: '#07C160' },
  { bg: 'rgba(250,81,81,0.10)', fg: '#FA5151' },
  { bg: 'rgba(240,154,45,0.13)', fg: '#D9800E' },
  { bg: 'rgba(139,87,255,0.10)', fg: '#8B57FF' },
  { bg: 'rgba(0,176,180,0.10)', fg: '#00A0A4' },
  { bg: 'rgba(240,112,138,0.12)', fg: '#E05C7E' },
  { bg: 'rgba(90,144,80,0.13)', fg: '#4E8044' },
];

function tagColorOf(name: string): { bg: string; fg: string } {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return TAG_CHIP_COLORS[h % TAG_CHIP_COLORS.length];
}

/** 小标签 chip（详情页当前标签值 + 标签页列表共用；名字长度自适应） */
export function ContactTagChip({ name, size = 'md' }: { name: string; size?: 'md' | 'sm' }) {
  const c = tagColorOf(name);
  return (
    <span
      className={`inline-flex max-w-full items-center rounded-[6px] font-medium ${
        size === 'md' ? 'h-[24px] px-[8px] text-[12px]' : 'h-[20px] px-[6px] text-[11px]'
      }`}
      style={{ backgroundColor: c.bg, color: c.fg }}
    >
      <span className="truncate">{name}</span>
    </span>
  );
}

/** 订阅某联系人当前所在标签（详情页行 + 标签页勾选态共用；变更事件实时刷新） */
export function useAssignedTag(app: ContactGroupApp, contactId: string): CustomContactGroup | null {
  const [gid, setGid] = useState<string | null>(() => loadContactGroups(app).assignments[contactId] ?? null);
  const [groups, setGroups] = useState<CustomContactGroup[]>(() => loadContactGroups(app).groups);
  const reload = useCallback(() => {
    const s = loadContactGroups(app);
    setGid(s.assignments[contactId] ?? null);
    setGroups(s.groups);
  }, [app, contactId]);
  useEffect(() => onContactGroupsChanged(reload), [reload]);
  return useMemo(() => (gid ? groups.find((g) => g.id === gid) ?? null : null), [gid, groups]);
}

/** 长按检测（450ms；触控 pointerdown 计时 + 桌面右键 onContextMenu；触发后吞掉随后的 click） */
function useLongPress(onLongPress: () => void, ms = 450) {
  const timer = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const clear = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);
  useEffect(() => clear, [clear]);
  return {
    longPressHandlers: {
      onPointerDown: () => {
        clear();
        timer.current = window.setTimeout(() => {
          timer.current = null;
          suppressClick.current = true;
          onLongPress();
        }, ms);
      },
      onPointerUp: clear,
      onPointerLeave: clear,
      onPointerCancel: clear,
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault();
        clear();
        suppressClick.current = true;
        onLongPress();
      },
    },
    /** 点击处理器包装：长按刚触发过 → 吞掉本次 click */
    guardClick: (onClick: () => void) => () => {
      if (suppressClick.current) {
        suppressClick.current = false;
        return;
      }
      onClick();
    },
  };
}

/** 标签行（列表内单行；独立组件以合法使用长按 hook）：tap=换标签/移出，长按=操作菜单 */
function TagRow({
  on,
  group,
  memberCount,
  heightCls,
  onToggle,
  onLongPress,
}: {
  on: boolean;
  group: CustomContactGroup;
  memberCount: number;
  heightCls: string;
  onToggle: () => void;
  onLongPress: () => void;
}) {
  const { longPressHandlers, guardClick } = useLongPress(onLongPress);
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`标签 ${group.name}，${memberCount} 人${on ? '，已选择' : ''}，长按管理`}
      data-testid={`contact-tag-row-${group.name}`}
      onClick={guardClick(onToggle)}
      {...longPressHandlers}
      className={`flex w-full items-center gap-3 px-4 ${heightCls} text-left active:bg-black/[0.04] dark:active:bg-white/[0.06]`}
    >
      <TagIcon className="h-[18px] w-[18px] shrink-0 text-black/55 dark:text-white/55" strokeWidth={1.9} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-[16px]">{group.name}</span>
      <span className="shrink-0 text-[13px] text-black/30 dark:text-white/30">{memberCount} 人</span>
      <span
        className={`grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full ${
          on ? 'bg-[#1E6FFF] text-white dark:bg-[#4AA3FF]' : 'border border-black/15 dark:border-white/20'
        }`}
        aria-hidden="true"
      >
        {on ? <Check className="h-[13px] w-[13px]" strokeWidth={3} /> : null}
      </span>
    </button>
  );
}

/** 长按操作菜单（底部 ActionSheet：重命名 / 删除 / 取消） */
function TagActionSheet({ name, onRename, onDelete, onClose }: { name: string; onRename: () => void; onDelete: () => void; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[320] flex flex-col justify-end bg-black/40" role="dialog" aria-label={`标签 ${name} 操作`} onClick={onClose}>
      <div
        className="mx-auto w-full max-w-[360px] rounded-t-[22px] bg-white pb-[max(14px,env(safe-area-inset-bottom))] dark:bg-[#1C1E23]"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="px-5 pb-1 pt-4 text-center text-[13px] text-black/40 dark:text-white/40">标签「{name}」</p>
        <button
          type="button"
          onClick={() => {
            onRename();
            onClose();
          }}
          className="flex h-[52px] w-full items-center justify-center gap-2 text-[16px] text-black active:bg-black/[0.04] dark:text-white dark:active:bg-white/[0.06]"
        >
          <Pencil className="h-[17px] w-[17px]" strokeWidth={2.2} aria-hidden="true" />
          重命名
        </button>
        <div className="h-px bg-black/[0.06] dark:bg-white/[0.08]" aria-hidden="true" />
        <button
          type="button"
          onClick={() => {
            onDelete();
            onClose();
          }}
          className="flex h-[52px] w-full items-center justify-center gap-2 text-[16px] text-[#FA5151] active:bg-black/[0.04] dark:active:bg-white/[0.06]"
        >
          <Trash2 className="h-[17px] w-[17px]" strokeWidth={2.2} aria-hidden="true" />
          删除标签
        </button>
        <div className="h-2 bg-black/[0.03] dark:bg-white/[0.04]" aria-hidden="true" />
        <button type="button" onClick={onClose} className="h-[52px] w-full text-[16px] font-medium text-black/60 active:bg-black/[0.04] dark:text-white/60 dark:active:bg-white/[0.06]">
          取消
        </button>
      </div>
    </div>
  );
}

/**
 * v4.9.2 独立分组详情页（机主令「标签界面点击分组进入单独的界面，可以看见分组的联系人，
 * 长按里面的联系人可以选择移出还是换分组」）：覆盖在标签页之上的独立页面。
 * - 点成员 = 进 TA 的资料页（onOpenProfile 有传时）；长按成员（或桌面右键）= 移出分组 / 换分组；
 * - 换分组弹层列出其它标签，点一个即移过去（单人单标签：新分组自动替换旧分组）；
 * - 标签被删（回到本页时）显示空态；返回键走 useVirtualLayer 虚拟返回栈。
 */
export function ContactGroupDetailPage({
  app,
  groupId,
  friends,
  onOpenProfile,
  onBack,
  onToast,
  renderAvatar,
}: {
  app: ContactGroupApp;
  groupId: string;
  friends: ContactRecord[];
  onOpenProfile?: (c: ContactRecord) => void;
  onBack: () => void;
  onToast: (m: string) => void;
  renderAvatar: (src: string | null, alt: string, size: number) => React.ReactNode;
}) {
  const skin = useChatSkin();
  const qq = app === 'qq';
  const store = useContactGroupsStore(app);
  /** 长按目标联系人（操作菜单）；换分组目标（MoveGroupSheet） */
  const [menuFor, setMenuFor] = useState<ContactRecord | null>(null);
  const [moveFor, setMoveFor] = useState<ContactRecord | null>(null);

  const groups = useMemo(() => store.groups.slice().sort((a, b) => a.order - b.order), [store.groups]);
  const group = groups.find((g) => g.id === groupId) ?? null;
  const friendById = useMemo(() => new Map(friends.map((c) => [c.id, c])), [friends]);
  const members = useMemo(
    () =>
      Object.keys(store.assignments)
        .filter((cid) => store.assignments[cid] === groupId)
        .map((cid) => friendById.get(cid))
        .filter((c): c is ContactRecord => Boolean(c)),
    [store.assignments, groupId, friendById],
  );

  const pageCls = skin.retro
    ? 'rt-root text-black dark:text-white'
    : skin.liquid
    ? 'lg-root text-black dark:text-white'
    : qq
    ? 'bg-[#F5F6F8] text-[#1F2329] dark:bg-[#16171A] dark:text-white'
    : 'bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white';
  const cardCls = skin.retro
    ? 'rounded-[6px] bg-white dark:bg-[#1A1A1A]'
    : skin.liquid
    ? 'lg-panel rounded-[14px] bg-white/85 dark:bg-white/[0.09]'
    : qq
    ? 'rounded-[14px] bg-white dark:bg-[#232529]'
    : 'rounded-[10px] bg-white dark:bg-[#1A1A1A]';

  return (
    <div className={`absolute inset-0 z-50 flex h-full w-full flex-col ${pageCls}`} data-testid={`contact-group-detail-${app}`}>
      {/* 顶栏 */}
      <div className={`shrink-0 pt-[54px] ${skin.retro ? 'rt-bar' : ''}`}>
        <div className={`flex ${qq ? 'h-12' : 'h-11'} items-center px-2`}>
          <button type="button" aria-label="返回" data-testid={`contact-group-back-${app}`} onClick={onBack} className="flex items-center rounded-full px-1 active:opacity-50">
            <ChevronLeft className={qq ? 'h-6 w-6' : 'h-7 w-7'} strokeWidth={2.2} />
          </button>
          <div className={`min-w-0 flex-1 truncate pr-8 text-center text-[17px] ${qq ? 'font-semibold' : 'font-medium'}`}>{group ? group.name : '标签'}</div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-8 pt-2">
        {/* 成员列表 */}
        <div className={`${cardCls} overflow-hidden`}>
          {!group ? (
            <p className="px-4 py-10 text-center text-[13px] text-black/35 dark:text-white/35">这个标签已被删除</p>
          ) : members.length === 0 ? (
            <p className="px-4 py-8 text-center text-[13px] leading-relaxed text-black/35 dark:text-white/35">
              还没有成员
              <br />
              到好友详情页点「标签」把 TA 拉进来
            </p>
          ) : (
            members.map((c, idx) => (
              <div key={c.id} className={idx > 0 ? 'border-t border-black/[0.05] dark:border-white/[0.06]' : ''}>
                <MemberRow
                  c={c}
                  heightCls={qq ? 'h-[54px]' : 'py-3'}
                  renderAvatar={renderAvatar}
                  onOpen={() => onOpenProfile?.(c)}
                  onLongPress={() => setMenuFor(c)}
                />
              </div>
            ))
          )}
        </div>
        <p className="mt-3 px-1 text-[12px] leading-relaxed text-black/30 dark:text-white/30">
          {members.length > 0 ? '点成员看资料；长按成员 = 移出分组 / 换分组。' : '把好友分到这个标签后，这里就能看到 TA。'}
        </p>
      </div>

      {/* 长按成员操作菜单：移出分组 / 换分组 */}
      {menuFor && group && (
        <MemberActionSheet
          groupName={group.name}
          contactName={menuFor.name}
          onClose={() => setMenuFor(null)}
          onRemove={() => {
            assignContactGroup(app, menuFor.id, null);
            onToast(`已把 ${menuFor.name} 移出「${group.name}」`);
          }}
          onMove={() => setMoveFor(menuFor)}
        />
      )}

      {/* 换分组选择弹层 */}
      {moveFor && (
        <MoveGroupSheet
          app={app}
          currentGroupId={groupId}
          contactName={moveFor.name}
          onClose={() => setMoveFor(null)}
          onPick={(g) => {
            assignContactGroup(app, moveFor.id, g.id);
            onToast(`已把 ${moveFor.name} 移到「${g.name}」`);
          }}
        />
      )}
    </div>
  );
}

/** 分组详情页成员行（独立组件以合法使用长按 hook）：tap=资料页，长按=操作菜单 */
function MemberRow({
  c,
  heightCls,
  renderAvatar,
  onOpen,
  onLongPress,
}: {
  c: ContactRecord;
  heightCls: string;
  renderAvatar: (src: string | null, alt: string, size: number) => React.ReactNode;
  onOpen: () => void;
  onLongPress: () => void;
}) {
  const { longPressHandlers, guardClick } = useLongPress(onLongPress);
  return (
    <button
      type="button"
      data-testid={`contact-group-member-${c.name}`}
      onClick={guardClick(onOpen)}
      {...longPressHandlers}
      className={`flex w-full items-center gap-3 px-4 ${heightCls} text-left active:bg-black/[0.04] dark:active:bg-white/[0.06]`}
    >
      {renderAvatar(c.avatar, c.name, 40)}
      <span className="min-w-0 flex-1 truncate text-[16px]">{c.name}</span>
      <ChevronRight className="h-[16px] w-[16px] shrink-0 text-black/20 dark:text-white/20" aria-hidden="true" />
    </button>
  );
}

/** 长按成员操作菜单（底部 ActionSheet：换分组 / 移出分组 / 取消） */
function MemberActionSheet({
  groupName,
  contactName,
  onRemove,
  onMove,
  onClose,
}: {
  groupName: string;
  contactName: string;
  onRemove: () => void;
  onMove: () => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[320] flex flex-col justify-end bg-black/40" role="dialog" aria-label={`${contactName} 分组操作`} onClick={onClose}>
      <div
        className="mx-auto w-full max-w-[360px] rounded-t-[22px] bg-white pb-[max(14px,env(safe-area-inset-bottom))] dark:bg-[#1C1E23]"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="px-5 pb-1 pt-4 text-center text-[13px] text-black/40 dark:text-white/40">
          {contactName} · {groupName}
        </p>
        <button
          type="button"
          onClick={() => {
            onMove();
            onClose();
          }}
          className="flex h-[52px] w-full items-center justify-center gap-2 text-[16px] text-black active:bg-black/[0.04] dark:text-white dark:active:bg-white/[0.06]"
        >
          <UserRoundCog className="h-[17px] w-[17px]" strokeWidth={2.2} aria-hidden="true" />
          换分组
        </button>
        <div className="h-px bg-black/[0.06] dark:bg-white/[0.08]" aria-hidden="true" />
        <button
          type="button"
          onClick={() => {
            onRemove();
            onClose();
          }}
          className="flex h-[52px] w-full items-center justify-center gap-2 text-[16px] text-[#FA5151] active:bg-black/[0.04] dark:active:bg-white/[0.06]"
        >
          <UserMinus className="h-[17px] w-[17px]" strokeWidth={2.2} aria-hidden="true" />
          移出分组
        </button>
        <div className="h-2 bg-black/[0.03] dark:bg-white/[0.04]" aria-hidden="true" />
        <button type="button" onClick={onClose} className="h-[52px] w-full text-[16px] font-medium text-black/60 active:bg-black/[0.04] dark:text-white/60 dark:active:bg-white/[0.06]">
          取消
        </button>
      </div>
    </div>
  );
}

/** 换分组选择弹层：列出其它标签，点一个 = 把联系人移过去（单人单标签自动替换） */
function MoveGroupSheet({
  app,
  currentGroupId,
  contactName,
  onPick,
  onClose,
}: {
  app: ContactGroupApp;
  currentGroupId: string;
  contactName: string;
  onPick: (g: CustomContactGroup) => void;
  onClose: () => void;
}) {
  const store = useContactGroupsStore(app);
  const groups = useMemo(() => store.groups.slice().sort((a, b) => a.order - b.order), [store.groups]);
  const others = groups.filter((g) => g.id !== currentGroupId);
  const countOf = useCallback((id: string) => Object.values(store.assignments).filter((x) => x === id).length, [store.assignments]);
  return (
    <div className="fixed inset-0 z-[330] flex items-end justify-center bg-black/40" role="dialog" aria-label={`把 ${contactName} 移到其它分组`} onClick={onClose}>
      <div
        className="mx-auto flex max-h-[68%] w-full max-w-[360px] flex-col rounded-t-[22px] bg-white pb-[max(14px,env(safe-area-inset-bottom))] dark:bg-[#1C1E23]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between px-5 pb-2 pt-4">
          <p className="text-[16px] font-semibold text-black dark:text-white">
            换分组
            <span className="ml-1.5 text-[13px] font-normal text-black/40 dark:text-white/40">{contactName}</span>
          </p>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-full text-black/40 active:bg-black/5 dark:text-white/40"
          >
            <X className="h-[18px] w-[18px]" strokeWidth={2.2} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {others.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-black/35 dark:text-white/35">还没有其它标签，先回标签页新建一个</p>
          ) : (
            others.map((g) => (
              <button
                key={g.id}
                type="button"
                data-testid={`contact-move-to-${g.name}`}
                onClick={() => {
                  onPick(g);
                  onClose();
                }}
                className="flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left active:bg-black/[0.04] dark:active:bg-white/[0.06]"
              >
                <TagIcon className="h-[18px] w-[18px] shrink-0 text-black/50 dark:text-white/50" strokeWidth={1.9} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-[15px] text-black dark:text-white">{g.name}</span>
                <span className="shrink-0 text-[13px] text-black/30 dark:text-white/30">{countOf(g.id)} 人</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * 独立标签页（QQ 好友资料页 / 微信通讯录「标签」行共用）。
 * - 好友模式（friend 非空，详情页进入）：点标签 = 给当前联系人换标签（再点当前 = 移出）；
 * - 通用模式（friend 为空，通讯录「标签」行进入，v4.9.1 机主令「这个就不用显示头像名字了」）：
 *   不展示联系人卡片；v4.9.2 点标签 = 进入独立分组详情页（ContactGroupDetailPage，
 *   可见分组的联系人；长按联系人 = 移出分组 / 换分组）；
 * - 两种模式都支持：长按标签（或桌面右键）= 重命名 / 删除；底部「新建标签」行（NameSheet 复用）；
 * - v4.9.1 默认标签（全部/好友/工作/群聊/服务号）挂载时播种。
 * @param app    命名空间（qq / wx 各自独立标签）
 * @param friend 当前联系人（好友模式页头展示 + 勾选态判定；通用模式不传）
 * @param friends 本 App 全部好友（分组详情页成员解析）
 * @param onOpenProfile 分组详情页点成员进资料页（通用模式；不传则点成员无动作）
 * @param renderAvatar 头像渲染器（分组详情页成员行用）
 */
export function ContactTagsPage({
  app,
  friend,
  friends = [],
  onOpenProfile,
  onBack,
  onToast,
  renderAvatar,
}: {
  app: ContactGroupApp;
  friend?: ContactRecord | null;
  friends?: ContactRecord[];
  onOpenProfile?: (c: ContactRecord) => void;
  onBack: () => void;
  onToast: (m: string) => void;
  renderAvatar: (src: string | null, alt: string, size: number) => React.ReactNode;
}) {
  const skin = useChatSkin();
  const qq = app === 'qq';
  const [store, setStore] = useState(() => loadContactGroups(app));
  /** 操作菜单目标（长按） */
  const [menuFor, setMenuFor] = useState<CustomContactGroup | null>(null);
  /** 弹层态：null / {kind:'create'} / {kind:'rename',g} / {kind:'delete',g} */
  const [sheet, setSheet] = useState<null | { kind: 'create' } | { kind: 'rename'; id: string } | { kind: 'delete'; id: string }>(null);
  /** v4.9.2 分组详情页（通用模式点标签进入；独立页面盖在本页之上） */
  const [openGroup, setOpenGroup] = useState<string | null>(null);

  const reload = useCallback(() => setStore(loadContactGroups(app)), [app]);
  useEffect(() => onContactGroupsChanged(reload), [reload]);
  // v4.9.1 默认标签播种（幂等）
  useEffect(() => {
    ensureDefaultTags(app);
  }, [app]);
  // v4.9.2 分组详情页接入虚拟返回栈：系统返回先退详情页、再退标签页
  useVirtualLayer(openGroup !== null, `contact-tag-group-${app}-${openGroup ?? ''}`, app === 'qq' ? 'app:qq' : 'app:wechat', () => setOpenGroup(null));

  const groups = useMemo(() => store.groups.slice().sort((a, b) => a.order - b.order), [store.groups]);
  const memberCountOf = useCallback(
    (groupId: string) => Object.values(store.assignments).filter((g) => g === groupId).length,
    [store.assignments],
  );
  const assignedId = friend ? store.assignments[friend.id] ?? null : null;

  const pageCls = skin.retro
    ? 'rt-root text-black dark:text-white'
    : skin.liquid
    ? 'lg-root text-black dark:text-white'
    : qq
    ? 'bg-[#F5F6F8] text-[#1F2329] dark:bg-[#16171A] dark:text-white'
    : 'bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white';
  const cardCls = skin.retro
    ? 'rounded-[6px] bg-white dark:bg-[#1A1A1A]'
    : skin.liquid
    ? 'lg-panel rounded-[14px] bg-white/85 dark:bg-white/[0.09]'
    : qq
    ? 'rounded-[14px] bg-white dark:bg-[#232529]'
    : 'rounded-[10px] bg-white dark:bg-[#1A1A1A]';

  return (
    <div className={`absolute inset-0 z-40 flex h-full w-full flex-col ${pageCls}`} data-testid={`contact-tags-page-${app}`}>
      {/* 顶栏 */}
      <div className={`shrink-0 pt-[54px] ${skin.retro ? 'rt-bar' : ''}`}>
        <div className={`flex ${qq ? 'h-12' : 'h-11'} items-center px-2`}>
          <button type="button" aria-label="返回" data-testid={`contact-tags-back-${app}`} onClick={onBack} className="flex items-center rounded-full px-1 active:opacity-50">
            <ChevronLeft className={qq ? 'h-6 w-6' : 'h-7 w-7'} strokeWidth={2.2} />
          </button>
          <div className={`flex-1 pr-8 text-center text-[17px] ${qq ? 'font-semibold' : 'font-medium'}`}>标签</div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-8 pt-2">
        {/* 联系人卡片（仅好友模式；通用模式不显示——机主令「这个就不用显示头像名字了」） */}
        {friend && (
          <div className={`${cardCls} flex items-center gap-3 px-4 py-3.5`}>
            {renderAvatar(friend.avatar, friend.name, 46)}
            <div className="min-w-0 flex-1">
              <p className="truncate text-[16px] font-semibold">{friend.name}</p>
              <p className="mt-0.5 text-[13px] text-black/40 dark:text-white/40">
                {assignedId ? '已分组到对应标签' : '还没有标签，点一个标签给 TA'}
              </p>
            </div>
            {assignedId &&
              (() => {
                const g = groups.find((x) => x.id === assignedId);
                return g ? <ContactTagChip name={g.name} /> : null;
              })()}
          </div>
        )}

        {/* 标签列表 */}
        <div className={`${cardCls} ${friend ? 'mt-3' : ''} overflow-hidden`}>
          {groups.length === 0 ? (
            <p className="px-4 py-8 text-center text-[13px] text-black/35 dark:text-white/35">还没有标签，点下方「新建标签」建一个</p>
          ) : (
            groups.map((g, idx) => (
              <div key={g.id} className={idx > 0 ? 'border-t border-black/[0.05] dark:border-white/[0.06]' : ''}>
                <TagRow
                  on={assignedId === g.id}
                  group={g}
                  memberCount={memberCountOf(g.id)}
                  heightCls={qq ? 'h-[54px]' : 'py-3.5'}
                  onToggle={() => {
                    if (friend) {
                      if (assignedId === g.id) {
                        assignContactGroup(app, friend.id, null);
                        onToast(`已把 ${friend.name} 移出「${g.name}」`);
                      } else {
                        assignContactGroup(app, friend.id, g.id);
                        onToast(`已把 ${friend.name} 分到「${g.name}」`);
                      }
                    } else {
                      // v4.9.2 通用模式：点标签 = 进入独立分组详情页（看成员 + 长按移出/换组）
                      setOpenGroup(g.id);
                    }
                  }}
                  onLongPress={() => setMenuFor(g)}
                />
              </div>
            ))
          )}
        </div>

        {/* 新建标签行 */}
        <button
          type="button"
          data-testid={`contact-tag-new-${app}`}
          onClick={() => setSheet({ kind: 'create' })}
          className={`${cardCls} mt-3 flex w-full items-center gap-3 px-4 py-3.5 text-left active:bg-black/[0.04] dark:active:bg-white/[0.06]`}
        >
          <span className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[7px] bg-[#1E6FFF]/[0.12] text-[#1E6FFF] dark:bg-[#4AA3FF]/[0.16] dark:text-[#4AA3FF]" aria-hidden="true">
            <Plus className="h-[14px] w-[14px]" strokeWidth={2.6} />
          </span>
          <span className="text-[16px] font-medium">新建标签</span>
          <ChevronRight className="ml-auto h-[18px] w-[18px] text-black/20 dark:text-white/20" aria-hidden="true" />
        </button>

        <p className="mt-3 px-1 text-[12px] leading-relaxed text-black/30 dark:text-white/30">
          {friend
            ? `点标签 = 给 ${friend.name} 换标签（再点一次移出）；长按标签 = 重命名 / 删除。`
            : '点标签进入分组页，可看见组里的联系人；长按标签 = 重命名 / 删除。'}
        </p>
      </div>

      {/* 长按操作菜单 */}
      {menuFor && (
        <TagActionSheet
          name={menuFor.name}
          onClose={() => setMenuFor(null)}
          onRename={() => setSheet({ kind: 'rename', id: menuFor.id })}
          onDelete={() => setSheet({ kind: 'delete', id: menuFor.id })}
        />
      )}

      {/* v4.9.2 分组详情页（通用模式点标签进入；盖在本页之上，独立返回层） */}
      {openGroup && (
        <ContactGroupDetailPage
          app={app}
          groupId={openGroup}
          friends={friends}
          onOpenProfile={onOpenProfile}
          onBack={() => setOpenGroup(null)}
          onToast={onToast}
          renderAvatar={renderAvatar}
        />
      )}

      {/* 新建 / 重命名 / 删除弹层 */}
      {sheet?.kind === 'create' && (
        <NameSheet
          title="新建标签"
          placeholder="标签名称（最多12字）"
          onClose={() => setSheet(null)}
          onOk={(name) => {
            const g = createContactGroup(app, name);
            if (g) onToast(`已创建标签「${g.name}」`);
            setSheet(null);
          }}
        />
      )}
      {sheet?.kind === 'rename' &&
        (() => {
          const g = groups.find((x) => x.id === sheet.id);
          if (!g) return null;
          return (
            <NameSheet
              title="重命名标签"
              initial={g.name}
              onClose={() => setSheet(null)}
              onOk={(name) => {
                renameContactGroup(app, g.id, name);
                setSheet(null);
              }}
            />
          );
        })()}
      {sheet?.kind === 'delete' &&
        (() => {
          const g = groups.find((x) => x.id === sheet.id);
          if (!g) return null;
          return (
            <DeleteSheet
              group={g}
              onClose={() => setSheet(null)}
              onOk={() => {
                deleteContactGroup(app, g.id);
                onToast(`已删除标签「${g.name}」，成员回到默认列表`);
                setSheet(null);
              }}
            />
          );
        })()}
    </div>
  );
}

/**
 * v4.9.1 联系人详情页「标签」弹窗（机主令：联系人详细界面点击标签出现一个弹窗，
 * 上面显示添加的标签）——QQ 好友资料页 / 微信好友详情页共用，替换原来的整页跳转。
 *
 * - 底部弹层列出全部已添加的标签（勾选 = 当前联系人的标签）；
 * - 点标签 = 换标签（再点当前标签 = 移出）——实时刷新，不自动关闭；
 * - 长按标签（或桌面右键）= 重命名 / 删除（复用 TagActionSheet）；
 * - 底部「新建标签」行：建好即分给当前联系人；
 * - 系统返回/弹层外点击关闭（useVirtualLayer 接入虚拟返回栈）。
 *
 * 注意：必须常驻挂载（用 open 开关），不能条件卸载——否则虚拟层闭包拿不到
 * active=false 的陈旧标记，系统返回会误消费。
 */
export function TagPickerSheet({
  app,
  open,
  friend,
  onClose,
  onToast,
}: {
  app: ContactGroupApp;
  open: boolean;
  friend: ContactRecord;
  onClose: () => void;
  onToast: (m: string) => void;
}) {
  const [store, setStore] = useState(() => loadContactGroups(app));
  const [menuFor, setMenuFor] = useState<CustomContactGroup | null>(null);
  const [creating, setCreating] = useState(false);
  /** 重命名目标（长按菜单 → 重命名；复用 NameSheet） */
  const [renameFor, setRenameFor] = useState<CustomContactGroup | null>(null);

  const reload = useCallback(() => setStore(loadContactGroups(app)), [app]);
  useEffect(() => onContactGroupsChanged(reload), [reload]);
  // 打开时播种默认标签（幂等）
  useEffect(() => {
    if (open) ensureDefaultTags(app);
  }, [open, app]);
  // 系统返回 = 关弹窗（不弹详情页）
  useVirtualLayer(open, `contact-tag-picker-${app}-${friend.id}`, app === 'qq' ? 'app:qq' : 'app:wechat', onClose);

  const groups = useMemo(() => store.groups.slice().sort((a, b) => a.order - b.order), [store.groups]);
  const memberCountOf = useCallback(
    (groupId: string) => Object.values(store.assignments).filter((g) => g === groupId).length,
    [store.assignments],
  );
  const assignedId = store.assignments[friend.id] ?? null;

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[300] flex flex-col justify-end bg-black/40"
      role="dialog"
      aria-label={`${friend.name} 的标签`}
      onClick={onClose}
    >
      <div
        className="mx-auto flex max-h-[76%] w-full max-w-[360px] flex-col rounded-t-[22px] bg-white pb-[max(14px,env(safe-area-inset-bottom))] dark:bg-[#1C1E23]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between px-5 pb-1 pt-4">
          <p className="text-[16px] font-semibold text-black dark:text-white">
            标签
            <span className="ml-1.5 text-[13px] font-normal text-black/40 dark:text-white/40">{friend.name}</span>
          </p>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-full text-black/40 active:bg-black/5 dark:text-white/40"
          >
            <X className="h-[18px] w-[18px]" strokeWidth={2.2} />
          </button>
        </div>

        {/* 已添加的标签列表（勾选 = 当前联系人的标签） */}
        <div className="min-h-0 flex-1 overflow-y-auto pb-1">
          {groups.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-black/35 dark:text-white/35">还没有标签，点下方「新建标签」建一个</p>
          ) : (
            groups.map((g, idx) => (
              <div key={g.id} className={idx > 0 ? 'border-t border-black/[0.05] dark:border-white/[0.06]' : ''}>
                <TagRow
                  on={assignedId === g.id}
                  group={g}
                  memberCount={memberCountOf(g.id)}
                  heightCls="h-[52px]"
                  onToggle={() => {
                    if (assignedId === g.id) {
                      assignContactGroup(app, friend.id, null);
                      onToast(`已把 ${friend.name} 移出「${g.name}」`);
                    } else {
                      assignContactGroup(app, friend.id, g.id);
                      onToast(`已把 ${friend.name} 分到「${g.name}」`);
                    }
                  }}
                  onLongPress={() => setMenuFor(g)}
                />
              </div>
            ))
          )}
        </div>

        {/* 新建标签行：建好即分给当前联系人 */}
        <button
          type="button"
          data-testid={`contact-tag-picker-new-${app}`}
          onClick={() => setCreating(true)}
          className="flex h-[52px] w-full shrink-0 items-center gap-3 border-t border-black/[0.05] px-4 text-left active:bg-black/[0.04] dark:border-white/[0.06] dark:active:bg-white/[0.06]"
        >
          <span className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[7px] bg-[#1E6FFF]/[0.12] text-[#1E6FFF] dark:bg-[#4AA3FF]/[0.16] dark:text-[#4AA3FF]" aria-hidden="true">
            <Plus className="h-[14px] w-[14px]" strokeWidth={2.6} />
          </span>
          <span className="text-[16px] font-medium text-black dark:text-white">新建标签</span>
        </button>
        <p className="shrink-0 px-5 pb-1 pt-2 text-[12px] leading-relaxed text-black/30 dark:text-white/30">
          点标签 = 换标签（再点一次移出）；长按标签 = 重命名 / 删除。
        </p>
      </div>

      {/* 长按操作菜单 */}
      {menuFor && (
        <TagActionSheet
          name={menuFor.name}
          onClose={() => setMenuFor(null)}
          onRename={() => {
            setCreating(false);
            setMenuFor(null);
            // 重命名直接复用 NameSheet：以 creating=false + 待重命名对象表达
            setRenameFor(menuFor);
          }}
          onDelete={() => {
            deleteContactGroup(app, menuFor.id);
            onToast(`已删除标签「${menuFor.name}」，成员回到默认列表`);
            setMenuFor(null);
          }}
        />
      )}

      {/* 新建 / 重命名弹层 */}
      {creating && (
        <NameSheet
          title="新建标签"
          placeholder="标签名称（最多12字）"
          onClose={() => setCreating(false)}
          onOk={(name) => {
            const g = createContactGroup(app, name);
            if (g) {
              assignContactGroup(app, friend.id, g.id);
              onToast(`已创建标签「${g.name}」并分给 ${friend.name}`);
            }
            setCreating(false);
          }}
        />
      )}
      {renameFor && (
        <NameSheet
          title="重命名标签"
          initial={renameFor.name}
          onClose={() => setRenameFor(null)}
          onOk={(name) => {
            renameContactGroup(app, renameFor.id, name);
            setRenameFor(null);
          }}
        />
      )}
    </div>
  );
}
