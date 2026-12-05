'use client';

/**
 * 联系人自定义分组 UI（v4.8.1 机主令「在QQ和微信联系人界面添加一个分组，可以自定义分组」）：
 * QQ「联系人 › 分组」与微信「通讯录」共用同一组件（各自传入 app 命名空间 + 头像渲染器）。
 *
 * 结构：分组区（可折叠头 + 成员行）＋「＋ 新建分组」行；管理弹层三件：
 * 新建/重命名（输入弹层）、管理成员（好友多选弹层）、删除分组（确认弹层）。
 * 分组头右侧三个小操作钮（✎ 重命名 / ＋ 管理成员 / 🗑 删除）——44px 触达面积。
 *
 * 头部计数「n/m」：n = 组内好友数（联系人被删自动消失），m = 总好友数。
 * 数据见 lib/ios/contact-groups.ts（idb-kv 持久化 + 事件同步）。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, Pencil, Plus, Trash2, UserPlus, X } from 'lucide-react';
import type { ContactRecord } from '@/lib/contacts';
import {
  createContactGroup,
  deleteContactGroup,
  loadContactGroups,
  onContactGroupsChanged,
  renameContactGroup,
  setGroupMembers,
  type ContactGroupApp,
  type CustomContactGroup,
} from '@/lib/ios/contact-groups';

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

/** 成员管理弹层：本 App 全部好友多选（勾选 = 在组内；保存一次性写入） */
function MembersSheet({
  group,
  friends,
  onOk,
  onClose,
  renderAvatar,
}: {
  group: CustomContactGroup;
  friends: ContactRecord[];
  onOk: (ids: string[]) => void;
  onClose: () => void;
  renderAvatar: (c: ContactRecord) => React.ReactNode;
}) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set(group._memberIds));
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <div className="fixed inset-0 z-[300] flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-label={`管理 ${group.name} 成员`}>
      <div className="flex max-h-[72%] w-full max-w-[360px] flex-col rounded-t-[22px] bg-white pb-[max(14px,env(safe-area-inset-bottom))] dark:bg-[#1C1E23] sm:rounded-[22px] sm:pb-3">
        <div className="flex shrink-0 items-center justify-between px-5 pb-2 pt-4">
          <p className="text-[16px] font-semibold text-black dark:text-white">{group.name} · 成员</p>
          <button type="button" aria-label="关闭" onClick={onClose} className="grid h-8 w-8 place-items-center rounded-full text-black/40 active:bg-black/5 dark:text-white/40">
            <X className="h-[18px] w-[18px]" strokeWidth={2.2} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {friends.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-black/35 dark:text-white/35">还没有好友可分组</p>
          ) : (
            friends.map((c) => {
              const on = picked.has(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => toggle(c.id)}
                  aria-pressed={on}
                  className="flex w-full items-center gap-3 rounded-[12px] px-3 py-2 text-left active:bg-black/[0.04] dark:active:bg-white/[0.06]"
                >
                  {renderAvatar(c)}
                  <span className="min-w-0 flex-1 truncate text-[15px] text-black dark:text-white">{c.name}</span>
                  <span
                    className={`grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full border transition-colors ${
                      on ? 'border-[#1E6FFF] bg-[#1E6FFF] text-white dark:border-[#4AA3FF] dark:bg-[#4AA3FF]' : 'border-black/20 dark:border-white/25'
                    }`}
                    aria-hidden="true"
                  >
                    {on ? <Check className="h-[13px] w-[13px]" strokeWidth={3} /> : null}
                  </span>
                </button>
              );
            })
          )}
        </div>
        <div className="flex shrink-0 gap-2.5 px-5 pt-2">
          <button type="button" onClick={onClose} className="h-10 flex-1 rounded-full bg-black/[0.06] text-[15px] font-medium text-black/70 active:opacity-70 dark:bg-white/[0.10] dark:text-white/70">
            取消
          </button>
          <button
            type="button"
            onClick={() => onOk([...picked])}
            className="h-10 flex-1 rounded-full bg-[#1E6FFF] text-[15px] font-medium text-white active:opacity-80 dark:bg-[#4AA3FF]"
          >
            保存（{picked.size}）
          </button>
        </div>
      </div>
    </div>
  );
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

/**
 * 自定义分组区（QQ「分组」tab / 微信通讯录共用）。
 * @param app        命名空间（qq / wx 各自独立分组）
 * @param friends    本 App 的全部好友（成员候选池 + 组内成员解析）
 * @param onOpenProfile 点成员行进资料页
 * @param renderAvatar 头像渲染器（QQ/WX 各自的头像组件）
 */
export function CustomGroupSections({
  app,
  friends,
  onOpenProfile,
  renderAvatar,
}: {
  app: ContactGroupApp;
  friends: ContactRecord[];
  onOpenProfile: (c: ContactRecord) => void;
  renderAvatar: (c: ContactRecord) => React.ReactNode;
}) {
  const [store, setStore] = useState(() => loadContactGroups(app));
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  /** 管理弹层态：null / {kind:'create'} / {kind:'rename',g} / {kind:'members',g} / {kind:'delete',g} */
  const [sheet, setSheet] = useState<null | { kind: 'create' } | { kind: 'rename'; id: string } | { kind: 'members'; id: string } | { kind: 'delete'; id: string }>(null);

  const reload = useCallback(() => setStore(loadContactGroups(app)), [app]);
  useEffect(() => onContactGroupsChanged(reload), [reload]);
  // 外部「新建分组」请求（微信「标签」行等入口）——只响应本命名空间
  useEffect(() => {
    const h = (e: Event) => {
      if ((e as CustomEvent<{ app?: string }>).detail?.app === app) setSheet({ kind: 'create' });
    };
    window.addEventListener('contact-groups-create-req', h as EventListener);
    return () => window.removeEventListener('contact-groups-create-req', h as EventListener);
  }, [app]);

  const groups = useMemo(() => store.groups.slice().sort((a, b) => a.order - b.order), [store.groups]);
  const friendById = useMemo(() => new Map(friends.map((c) => [c.id, c])), [friends]);
  const membersOf = useCallback(
    (groupId: string) =>
      Object.keys(store.assignments)
        .filter((cid) => store.assignments[cid] === groupId)
        .map((cid) => friendById.get(cid))
        .filter((c): c is ContactRecord => Boolean(c)),
    [store.assignments, friendById],
  );

  return (
    <>
      {groups.map((g) => {
        const members = membersOf(g.id);
        const open = expanded[g.id] !== false; // 默认展开
        return (
          <div key={g.id} data-testid={`contact-group-${g.name}`}>
            <div
              className="flex w-full items-center gap-2 border-b border-black/[0.05] px-4 py-2 dark:border-white/[0.06]"
              data-testid={`contact-group-head-${g.name}`}
            >
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setExpanded((p) => ({ ...p, [g.id]: !open }))}
                className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left"
              >
                <ChevronDown
                  className={`h-[14px] w-[14px] shrink-0 text-black/45 transition-transform dark:text-white/45 ${open ? '' : '-rotate-90'}`}
                  aria-hidden="true"
                />
                <span className="truncate text-[16px] font-medium text-black dark:text-white">{g.name}</span>
                <span className="ml-auto shrink-0 text-[13px] text-black/30 dark:text-white/30">
                  {members.length}/{friends.length}
                </span>
              </button>
              {/* 三个管理钮（≥44px 触达）：重命名 / 管理成员 / 删除 */}
              <button
                type="button"
                aria-label={`重命名分组 ${g.name}`}
                onClick={() => setSheet({ kind: 'rename', id: g.id })}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-black/40 active:bg-black/5 dark:text-white/40 dark:active:bg-white/10"
              >
                <Pencil className="h-[15px] w-[15px]" strokeWidth={2.2} />
              </button>
              <button
                type="button"
                aria-label={`管理分组 ${g.name} 成员`}
                onClick={() => setSheet({ kind: 'members', id: g.id })}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#1E6FFF] active:bg-black/5 dark:text-[#4AA3FF] dark:active:bg-white/10"
              >
                <UserPlus className="h-[16px] w-[16px]" strokeWidth={2.2} />
              </button>
              <button
                type="button"
                aria-label={`删除分组 ${g.name}`}
                onClick={() => setSheet({ kind: 'delete', id: g.id })}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#FA5151]/80 active:bg-black/5 dark:active:bg-white/10"
              >
                <Trash2 className="h-[15px] w-[15px]" strokeWidth={2.2} />
              </button>
            </div>
            {open &&
              (members.length === 0 ? (
                <p className="border-b border-black/[0.05] py-3.5 pl-9 pr-4 text-[13px] text-black/30 dark:border-white/[0.06] dark:text-white/30">
                  还没有成员，点 ＋ 把好友拉进来
                </p>
              ) : (
                members.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onOpenProfile(c)}
                    className="flex w-full items-center gap-3 border-b border-black/[0.05] py-2 pl-9 pr-4 text-left active:bg-black/[0.04] dark:border-white/[0.06] dark:active:bg-white/[0.05]"
                  >
                    {renderAvatar(c)}
                    <span className="truncate text-[15px] text-black dark:text-white">{c.name}</span>
                  </button>
                ))
              ))}
          </div>
        );
      })}

      {/* 新建分组行 */}
      <button
        type="button"
        data-testid={`contact-group-new-${app}`}
        onClick={() => setSheet({ kind: 'create' })}
        className="flex w-full items-center gap-2 px-4 py-3.5 text-left active:bg-black/[0.04] dark:active:bg-white/[0.05]"
      >
        <span className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[7px] bg-[#1E6FFF]/[0.12] text-[#1E6FFF] dark:bg-[#4AA3FF]/[0.16] dark:text-[#4AA3FF]" aria-hidden="true">
          <Plus className="h-[14px] w-[14px]" strokeWidth={2.6} />
        </span>
        <span className="text-[16px] font-medium text-black dark:text-white">新建分组</span>
        {groups.length > 0 && <span className="ml-auto text-[13px] text-black/30 dark:text-white/30">{groups.length} 个</span>}
      </button>

      {/* 管理弹层 */}
      {sheet?.kind === 'create' && (
        <NameSheet
          title="新建分组"
          placeholder="分组名称（最多12字）"
          onClose={() => setSheet(null)}
          onOk={(name) => {
            createContactGroup(app, name);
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
              title="重命名分组"
              initial={g.name}
              onClose={() => setSheet(null)}
              onOk={(name) => {
                renameContactGroup(app, g.id, name);
                setSheet(null);
              }}
            />
          );
        })()}
      {sheet?.kind === 'members' &&
        (() => {
          const g = groups.find((x) => x.id === sheet.id);
          if (!g) return null;
          const gWithIds = { ...g, _memberIds: membersOf(g.id).map((c) => c.id) } as CustomContactGroup & { _memberIds: string[] };
          return (
            <MembersSheet
              group={gWithIds}
              friends={friends}
              renderAvatar={renderAvatar}
              onClose={() => setSheet(null)}
              onOk={(ids) => {
                setGroupMembers(app, g.id, ids);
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
                setSheet(null);
              }}
            />
          );
        })()}
    </>
  );
}
