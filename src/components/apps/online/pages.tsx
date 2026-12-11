'use client';

/**
 * 联机子页面：添加朋友（搜索）/ 新的朋友（申请列表）/ 创建联机群（选好友+AI）/ 群信息 / 好友资料。
 */
import { useEffect, useMemo, useState } from 'react';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import { useOnlineCall } from '@/lib/online/call';
// v4.9.36 沙箱 iframe 吞 window.confirm（「点删除没反应，点返回才弹」根因）：二步确认全改应用内弹窗
import { requestUserConfirm } from '@/lib/ios/web-agent';
import { AvatarImg } from './bubbles';
import { useLocalToast, LocalToast } from '@/components/apps/page-toast';
import { listContactsFor } from '@/lib/ios/contacts-store';
import type { ContactRecord } from '@/lib/contacts';
import type { OnlineCharSnapshot } from '@/lib/online/types';
// v134 亲密度：等级档位计算（好友资料面板/联机中心列表共用）
import { intimacyOf } from '@/lib/online/types';
// v143 头像修复：资料页/搜索结果展示微信槽位头像兑底
import { platformAvatar } from '@/lib/online/types';
// v147 成员名备注优先（群信息页/一起听不再显示账号ID）
import { useRemarksTick } from '@/lib/online/remarks';
import { onlineUserName } from '@/lib/online/im-bridge';

function NavBar({ title, onBack, right }: { title: string; onBack: () => void; right?: React.ReactNode }) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-black/[0.06] bg-white/95 px-2 pb-2 pt-11 dark:border-white/10 dark:bg-[#1C1C1E]">
      <button type="button" className="rounded-full p-1.5 text-neutral-600 dark:text-neutral-300" onClick={onBack} aria-label="返回">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
      </button>
      <div className="flex-1 text-center text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">{title}</div>
      <div className="min-w-8 text-right">{right}</div>
    </div>
  );
}

// ---------------- 添加朋友 ----------------
export function AddFriendPage({ onBack }: { onBack: () => void }) {
  const [q, setQ] = useState('');
  const [users, setUsers] = useState<Array<{ userId: string; nickname: string; avatar: string; signature: string; searchCode: string; account?: string; isFriend: boolean }>>([]);
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [toastMsg, toast] = useLocalToast();
  const refreshAll = useOnline((s) => s.refreshAll);

  useEffect(() => {
    if (!q.trim()) {
      setUsers([]);
      return;
    }
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const r = await onlineApi.search(q.trim());
        setUsers(r.users);
      } catch {
        setUsers([]);
      } finally {
        setLoading(false);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <div className="relative flex h-full w-full flex-col bg-[#F5F5F5] dark:bg-[#111113]">
      <LocalToast msg={toastMsg} />
      <NavBar title="添加朋友" onBack={onBack} />
      <div className="p-3">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="输入 6 位玩家 ID 或昵称"
          autoFocus
          className="w-full rounded-xl bg-white px-3 py-2.5 text-[15px] outline-none dark:bg-[#2C2C2E] dark:text-neutral-50"
        />
        <div className="mt-2 text-[11px] text-neutral-400">
          对方在「联机-我的」页能看到自己的玩家 ID；好友之间才能单聊、转账、一起听
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        {loading && <div className="py-6 text-center text-[13px] text-neutral-400">搜索中…</div>}
        {!loading && q.trim() && users.length === 0 && (
          <div className="py-10 text-center text-[13px] text-neutral-400">没有找到该玩家</div>
        )}
        {users.map((u) => (
          <div key={u.userId} className="flex items-center gap-3 bg-white px-4 py-3 dark:bg-[#1C1C1E]">
            <AvatarImg src={u.avatar || undefined} name={u.nickname} size={46} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-medium text-neutral-900 dark:text-neutral-50">{u.nickname}</div>
              <div className="truncate text-[11px] text-neutral-400">账号 {u.account || u.searchCode}{u.signature ? ` · ${u.signature}` : ''}</div>
            </div>
            {u.isFriend ? (
              <span className="text-[12px] text-neutral-400">已是好友</span>
            ) : sent.has(u.userId) ? (
              <span className="text-[12px] text-emerald-500">已申请</span>
            ) : (
              <button
                type="button"
                className="rounded-full bg-[#07C160] px-4 py-1.5 text-[13px] font-medium text-white"
                onClick={async () => {
                  try {
                    await onlineApi.friendRequest(u.userId, `我是 ${useOnline.getState().me?.nickname ?? ''}，交个朋友吧`);
                    setSent((s) => new Set([...s, u.userId]));
                    toast('申请已发送');
                    void refreshAll();
                  } catch (e) {
                    toast((e as Error).message);
                  }
                }}
              >
                加好友
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------- 新的朋友（申请列表） ----------------
export function RequestsPage({ onBack, onOpenChat }: { onBack: () => void; onOpenChat: (userId: string) => void }) {
  const requests = useOnline((s) => s.requests);
  const refreshAll = useOnline((s) => s.refreshAll);
  const [toastMsg, toast] = useLocalToast();
  const incoming = requests.filter((r) => r.direction === 'in');
  const outgoing = requests.filter((r) => r.direction === 'out');

  return (
    <div className="relative flex h-full w-full flex-col bg-[#F5F5F5] dark:bg-[#111113]">
      <LocalToast msg={toastMsg} />
      <NavBar title="新的朋友" onBack={onBack} />
      <div className="flex-1 overflow-y-auto">
        <div className="px-4 pb-1 pt-3 text-[12px] font-medium text-neutral-400">收到的申请（{incoming.length}）</div>
        {incoming.length === 0 && <div className="bg-white py-6 text-center text-[13px] text-neutral-400 dark:bg-[#1C1C1E]">暂无新申请</div>}
        {incoming.map((r) => (
          <div key={r.id} className="flex items-center gap-3 bg-white px-4 py-3 dark:bg-[#1C1C1E]">
            {/* v4.9.37 头像跟随平台：displayAvatar（按申请来源 App 兑底槽位链，只设任一 App 头像不再灰剪影） */}
            <AvatarImg src={r.user.displayAvatar || r.user.avatar || undefined} name={r.user.nickname} size={46} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-medium text-neutral-900 dark:text-neutral-50">{r.user.nickname}</div>
              <div className="truncate text-[11px] text-neutral-400">{r.message || '请求加你为好友'}</div>
            </div>
            <button
              type="button"
              className="rounded-full bg-[#07C160] px-3.5 py-1.5 text-[13px] font-medium text-white"
              onClick={async () => {
                try {
                  await onlineApi.friendRespond(r.id, true);
                  toast(`已同意 ${r.user.nickname} 的好友申请`);
                  await refreshAll();
                  onOpenChat(r.user.userId);
                } catch (e) {
                  toast((e as Error).message);
                }
              }}
            >
              接受
            </button>
            <button
              type="button"
              className="rounded-full bg-neutral-100 px-3 py-1.5 text-[13px] text-neutral-500 dark:bg-[#3A3A3C] dark:text-neutral-300"
              onClick={async () => {
                try {
                  await onlineApi.friendRespond(r.id, false);
                  toast('已拒绝');
                  await refreshAll();
                } catch (e) {
                  toast((e as Error).message);
                }
              }}
            >
              拒绝
            </button>
          </div>
        ))}
        <div className="px-4 pb-1 pt-4 text-[12px] font-medium text-neutral-400">我发出的申请（{outgoing.length}）</div>
        {outgoing.map((r) => (
          <div key={r.id} className="flex items-center gap-3 bg-white px-4 py-3 dark:bg-[#1C1C1E]">
            <AvatarImg src={r.user.displayAvatar || r.user.avatar || undefined} name={r.user.nickname} size={42} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-medium text-neutral-900 dark:text-neutral-50">{r.user.nickname}</div>
              <div className="truncate text-[11px] text-neutral-400">等待对方处理</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------- 创建联机群 ----------------
export function CreateGroupPage({ onBack, onCreated }: { onBack: () => void; onCreated: (groupId: string) => void }) {
  const friends = useOnline((s) => s.friends);
  const [name, setName] = useState('');
  const [pickedFriends, setPickedFriends] = useState<Set<string>>(new Set());
  const [aiChars, setAiChars] = useState<ContactRecord[]>([]);
  const [pickedAi, setPickedAi] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [toastMsg, toast] = useLocalToast();

  useEffect(() => {
    void listContactsFor('wx')
      .then((list) => setAiChars(list.filter((c) => c.kind === 'char')))
      .catch(() => setAiChars([]));
  }, []);

  const create = async (): Promise<void> => {
    if (!name.trim()) return toast('先给群起个名字');
    if (pickedFriends.size + pickedAi.size === 0) return toast('至少选一位成员（好友或你的 AI）');
    setCreating(true);
    try {
      const members: Array<Record<string, unknown>> = [];
      for (const uid of pickedFriends) members.push({ kind: 'user', userId: uid });
      for (const cid of pickedAi) {
        const c = aiChars.find((x) => x.id === cid);
        if (!c) continue;
        const snapshot: OnlineCharSnapshot = {
          gender: c.gender, age: c.age, height: c.height, weight: c.weight,
          occupation: c.occupation, company: c.company, region: c.region,
          persona: c.persona, background: c.background, expressStyle: c.expressStyle,
          customRules: c.customRules, relation: c.relation, birthday: c.birthday, nickname: c.nickname,
        };
        members.push({ kind: 'ai', name: c.nickname || c.name, avatar: c.avatar ?? '', snapshot, localCharId: c.id });
      }
      const r = await onlineApi.groupCreate(name.trim(), members);
      toast('群已创建');
      onCreated(r.group.id);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="relative flex h-full w-full flex-col bg-[#F5F5F5] dark:bg-[#111113]">
      <LocalToast msg={toastMsg} />
      <NavBar
        title="创建联机群"
        onBack={onBack}
        right={
          <button type="button" disabled={creating} className="rounded-full bg-[#07C160] px-3.5 py-1.5 text-[13px] font-medium text-white disabled:opacity-50" onClick={() => void create()}>
            {creating ? '创建中…' : '创建'}
          </button>
        }
      />
      <div className="flex-1 overflow-y-auto">
        <div className="bg-white p-3 dark:bg-[#1C1C1E]">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={24}
            placeholder="群名称（最多 24 字）"
            className="w-full rounded-xl bg-neutral-100 px-3 py-2.5 text-[15px] outline-none dark:bg-[#2C2C2E] dark:text-neutral-50"
          />
        </div>
        <div className="px-4 pb-1 pt-3 text-[12px] font-medium text-neutral-400">选择好友（{pickedFriends.size}）</div>
        {friends.length === 0 && <div className="bg-white py-5 text-center text-[13px] text-neutral-400 dark:bg-[#1C1C1E]">还没有好友，先去添加朋友</div>}
        {friends.map((f) => {
          const picked = pickedFriends.has(f.userId);
          return (
            <button
              key={f.userId}
              type="button"
              className="flex w-full items-center gap-3 bg-white px-4 py-2.5 dark:bg-[#1C1C1E]"
              onClick={() => setPickedFriends((s) => {
                const n = new Set(s);
                if (n.has(f.userId)) n.delete(f.userId);
                else n.add(f.userId);
                return n;
              })}
            >
              <AvatarImg src={platformAvatar(f, 'wx') || f.avatar || undefined} name={f.nickname} size={42} />
              <span className="flex-1 truncate text-left text-[15px] text-neutral-900 dark:text-neutral-50">{f.nickname}</span>
              <span className={`flex h-5 w-5 items-center justify-center rounded-full border-2 ${picked ? 'border-[#07C160] bg-[#07C160] text-white' : 'border-neutral-300 dark:border-neutral-600'}`}>
                {picked && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5" /></svg>}
              </span>
            </button>
          );
        })}
        <div className="px-4 pb-1 pt-4 text-[12px] font-medium text-neutral-400">拉我的 AI 进群（{pickedAi.size}）· TA 们会用你的人设/世界书/记忆库说话</div>
        {aiChars.length === 0 && <div className="bg-white py-5 text-center text-[13px] text-neutral-400 dark:bg-[#1C1C1E]">还没有 AI 角色（去「联系人」App 创建）</div>}
        {aiChars.map((c) => {
          const picked = pickedAi.has(c.id);
          return (
            <button
              key={c.id}
              type="button"
              className="flex w-full items-center gap-3 bg-white px-4 py-2.5 dark:bg-[#1C1C1E]"
              onClick={() => setPickedAi((s) => {
                const n = new Set(s);
                if (n.has(c.id)) n.delete(c.id);
                else n.add(c.id);
                return n;
              })}
            >
              <AvatarImg src={c.avatar ?? undefined} name={c.nickname || c.name} size={42} />
              <div className="flex-1 text-left">
                <div className="text-[15px] text-neutral-900 dark:text-neutral-50">{c.nickname || c.name}</div>
                <div className="text-[10px] text-violet-500">AI 角色 · 由我的浏览器驱动</div>
              </div>
              <span className={`flex h-5 w-5 items-center justify-center rounded-full border-2 ${picked ? 'border-violet-500 bg-violet-500 text-white' : 'border-neutral-300 dark:border-neutral-600'}`}>
                {picked && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5" /></svg>}
              </span>
            </button>
          );
        })}
        <div className="h-8" />
      </div>
    </div>
  );
}

// ---------------- 群信息 ----------------
export function GroupInfoPage({ groupId, onBack, onOpenChat }: { groupId: string; onBack: () => void; onOpenChat: (groupId: string) => void }) {
  const groups = useOnline((s) => s.groups);
  const me = useOnline((s) => s.me);
  const friends = useOnline((s) => s.friends);
  const refreshAll = useOnline((s) => s.refreshAll);
  const group = groups.find((g) => g.id === groupId);
  const [toastMsg, toast] = useLocalToast();
  const [addOpen, setAddOpen] = useState(false);
  const [aiChars, setAiChars] = useState<ContactRecord[]>([]);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [annDraft, setAnnDraft] = useState('');

  useEffect(() => {
    void listContactsFor('wx')
      .then((list) => setAiChars(list.filter((c) => c.kind === 'char')))
      .catch(() => setAiChars([]));
  }, []);

  const myRole = useMemo(() => {
    const m = group?.members.find((x) => x.kind === 'user' && x.userId === me?.userId);
    return m?.role ?? 'member';
  }, [group, me]);
  // v147 成员名备注优先（早退前调用保持 hook 顺序恒定）
  useRemarksTick();

  if (!group) {
    return (
      <div className="flex h-full w-full flex-col bg-[#F5F5F5] dark:bg-[#111113]">
        <NavBar title="群信息" onBack={onBack} />
        <div className="flex-1 items-center justify-center pt-20 text-center text-[13px] text-neutral-400">群不存在或已解散</div>
      </div>
    );
  }

  const addableFriends = friends.filter((f) => !group.members.some((m) => m.kind === 'user' && m.userId === f.userId));
  const addableAi = aiChars.filter((c) => !group.members.some((m) => m.kind === 'ai' && m.localCharId === c.id));
  // v147 成员展示名：真人成员按「备注 > 平台昵称 > 快照名」解析（群信息页不再显示账号ID）
  const memberName = (m: { kind: string; userId: string | null; name: string }): string =>
    m.kind === 'user' && m.userId ? onlineUserName(m.userId, m.name) : m.name;

  return (
    <div className="relative flex h-full w-full flex-col bg-[#F5F5F5] dark:bg-[#111113]">
      <LocalToast msg={toastMsg} />
      <NavBar title="群信息" onBack={onBack} right={<button type="button" className="text-[13px] text-emerald-600" onClick={() => onOpenChat(groupId)}>进群聊</button>} />
      <div className="flex-1 overflow-y-auto">
        {/* 群名卡 */}
        <div className="m-3 rounded-2xl bg-white p-4 dark:bg-[#1C1C1E]">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 flex-wrap items-center justify-center overflow-hidden rounded-[10px] bg-emerald-500/10">
              {group.members.slice(0, 4).map((m) => (
                <AvatarImg key={m.id} src={m.avatar || undefined} name={memberName(m)} size={23} />
              ))}
            </div>
            <div className="flex-1">
              {renaming ? (
                <div className="flex gap-2">
                  <input
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    maxLength={24}
                    autoFocus
                    className="min-w-0 flex-1 rounded-lg bg-neutral-100 px-2 py-1.5 text-[14px] outline-none dark:bg-[#2C2C2E] dark:text-neutral-50"
                  />
                  <button
                    type="button"
                    className="rounded-lg bg-[#07C160] px-3 py-1 text-[12px] text-white"
                    onClick={async () => {
                      try {
                        await onlineApi.groupUpdate(groupId, { name: nameDraft.trim() });
                        await refreshAll();
                        setRenaming(false);
                      } catch (e) {
                        toast((e as Error).message);
                      }
                    }}
                  >
                    保存
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="flex w-full items-center justify-between"
                  disabled={myRole === 'member'}
                  onClick={() => {
                    setNameDraft(group.name);
                    setRenaming(true);
                  }}
                >
                  <span className="text-[17px] font-semibold text-neutral-900 dark:text-neutral-50">{group.name}</span>
                  {myRole !== 'member' && <span className="text-[11px] text-neutral-400">改名</span>}
                </button>
              )}
              <div className="mt-0.5 text-[11px] text-neutral-400">{group.members.length} 名成员 · 创建于 {new Date(group.createdAt).toLocaleDateString('zh-CN')}</div>
            </div>
          </div>
          {/* 群公告 */}
          <div className="mt-3 border-t border-black/[0.05] pt-3 dark:border-white/[0.08]">
            <textarea
              value={annDraft || group.announcement}
              onChange={(e) => setAnnDraft(e.target.value)}
              onBlur={async () => {
                if (annDraft.trim() === group.announcement) return;
                try {
                  await onlineApi.groupUpdate(groupId, { announcement: annDraft.trim() });
                  await refreshAll();
                  toast('公告已更新');
                } catch (e) {
                  toast((e as Error).message);
                }
              }}
              disabled={myRole === 'member'}
              rows={2}
              maxLength={200}
              placeholder={myRole === 'member' ? group.announcement || '暂无公告' : '点这里写群公告（失焦保存）'}
              className="w-full resize-none rounded-xl bg-neutral-50 px-3 py-2 text-[13px] outline-none dark:bg-[#2C2C2E] dark:text-neutral-50"
            />
          </div>
        </div>

        {/* 成员 */}
        <div className="mx-3 rounded-2xl bg-white p-3 dark:bg-[#1C1C1E]">
          <div className="mb-2 text-[13px] font-semibold text-neutral-800 dark:text-neutral-100">群成员</div>
          <div className="grid grid-cols-5 gap-3">
            {group.members.map((m) => {
              const canRemove = m.kind === 'ai' ? m.ownerUserId === me?.userId : myRole === 'owner' || myRole === 'admin' || m.userId === me?.userId;
              // 群主可给真人成员设/撤管理员（群主自己除外）
              const canToggleAdmin = myRole === 'owner' && m.kind === 'user' && m.role !== 'owner';
              return (
                <div key={m.id} className="flex flex-col items-center gap-1">
                  <div className="relative">
                    <AvatarImg src={m.avatar || undefined} name={memberName(m)} size={46} />
                    {m.kind === 'ai' && (
                      <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-[4px] bg-gradient-to-r from-violet-500 to-fuchsia-500 px-1 text-[8px] font-bold leading-[12px] text-white">AI</span>
                    )}
                    {m.role === 'owner' && <span className="absolute -right-1 -top-1 rounded-full bg-amber-400 px-1 text-[8px] font-bold leading-[12px] text-amber-900">主</span>}
                    {m.role === 'admin' && <span className="absolute -right-1 -top-1 rounded-full bg-sky-400 px-1 text-[8px] font-bold leading-[12px] text-white">管</span>}
                  </div>
                  <span className="w-full truncate text-center text-[10px] text-neutral-500 dark:text-neutral-400">{memberName(m)}</span>
                  <div className="flex items-center gap-1.5">
                    {canToggleAdmin && (
                      <button
                        type="button"
                        className="text-[9px] text-sky-500"
                        onClick={async () => {
                          try {
                            await onlineApi.groupSetRole(groupId, m.id, m.role === 'admin' ? 'member' : 'admin');
                            await refreshAll();
                            toast(m.role === 'admin' ? `已撤销 ${m.name} 的管理员` : `已设 ${m.name} 为管理员`);
                          } catch (e) {
                            toast((e as Error).message);
                          }
                        }}
                      >
                        {m.role === 'admin' ? '撤管理' : '设管理'}
                      </button>
                    )}
                    {canRemove && !(m.kind === 'user' && m.userId === me?.userId && m.role === 'owner') && (
                      <button
                        type="button"
                        className="text-[9px] text-red-400"
                        onClick={async () => {
                          try {
                            await onlineApi.groupRemoveMember(groupId, m.id);
                            await refreshAll();
                          } catch (e) {
                            toast((e as Error).message);
                          }
                        }}
                      >
                        {m.kind === 'user' && m.userId === me?.userId ? '退出' : '移出'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {(myRole === 'owner' || myRole === 'admin' || true) && (
              <button type="button" className="flex flex-col items-center gap-1" onClick={() => setAddOpen((v) => !v)}>
                <span className="flex h-[46px] w-[46px] items-center justify-center rounded-[10px] border-2 border-dashed border-neutral-300 text-xl text-neutral-400 dark:border-neutral-600">＋</span>
                <span className="text-[10px] text-neutral-500 dark:text-neutral-400">邀请</span>
              </button>
            )}
          </div>
        </div>

        {/* 添加成员面板 */}
        {addOpen && (
          <div className="mx-3 mt-3 rounded-2xl bg-white p-3 dark:bg-[#1C1C1E]">
            <div className="mb-2 text-[12px] font-medium text-neutral-500">邀请好友</div>
            {addableFriends.length === 0 && <div className="py-2 text-[12px] text-neutral-400">没有可邀请的好友（都在群里了）</div>}
            {addableFriends.map((f) => (
              <button
                key={f.userId}
                type="button"
                className="flex w-full items-center gap-2.5 py-1.5"
                onClick={async () => {
                  try {
                    await onlineApi.groupAddMember(groupId, { kind: 'user', userId: f.userId });
                    await refreshAll();
                    toast(`已邀请 ${f.nickname}`);
                  } catch (e) {
                    toast((e as Error).message);
                  }
                }}
              >
                <AvatarImg src={platformAvatar(f, 'wx') || f.avatar || undefined} name={f.nickname} size={34} />
                <span className="flex-1 truncate text-left text-[14px] text-neutral-900 dark:text-neutral-50">{f.nickname}</span>
                <span className="text-[12px] text-emerald-500">邀请</span>
              </button>
            ))}
            <div className="mb-2 mt-3 text-[12px] font-medium text-neutral-500">拉我的 AI 入群</div>
            {addableAi.length === 0 && <div className="py-2 text-[12px] text-neutral-400">没有可拉入的 AI</div>}
            {addableAi.map((c) => (
              <button
                key={c.id}
                type="button"
                className="flex w-full items-center gap-2.5 py-1.5"
                onClick={async () => {
                  try {
                    await onlineApi.groupAddMember(groupId, {
                      kind: 'ai',
                      name: c.nickname || c.name,
                      avatar: c.avatar ?? '',
                      snapshot: {
                        gender: c.gender, age: c.age, height: c.height, weight: c.weight,
                        occupation: c.occupation, company: c.company, region: c.region,
                        persona: c.persona, background: c.background, expressStyle: c.expressStyle,
                        customRules: c.customRules, relation: c.relation, birthday: c.birthday, nickname: c.nickname,
                      },
                      localCharId: c.id,
                    });
                    await refreshAll();
                    toast(`${c.nickname || c.name} 已进群`);
                  } catch (e) {
                    toast((e as Error).message);
                  }
                }}
              >
                <AvatarImg src={c.avatar ?? undefined} name={c.nickname || c.name} size={34} />
                <span className="flex-1 truncate text-left text-[14px] text-neutral-900 dark:text-neutral-50">{c.nickname || c.name}</span>
                <span className="text-[12px] text-violet-500">拉入</span>
              </button>
            ))}
          </div>
        )}

        {/* 危险区 */}
        <div className="m-3 mb-8 rounded-2xl bg-white p-3 dark:bg-[#1C1C1E]">
          <button
            type="button"
            className="w-full rounded-xl bg-red-50 py-2.5 text-[14px] font-medium text-red-600 dark:bg-red-500/10 dark:text-red-400"
            onClick={async () => {
              // v4.9.36 应用内确认弹窗（解散/退群）
              const okGo = await requestUserConfirm(
                myRole === 'owner' ? '解散群聊' : '退出群聊',
                myRole === 'owner' ? '解散群聊后不可恢复，确定解散？' : '确定退出该群？',
                { confirmText: myRole === 'owner' ? '解散' : '退出', danger: true },
              );
              if (!okGo) return;
              try {
                await onlineApi.groupLeave(groupId);
                toast(myRole === 'owner' ? '群已解散' : '已退出群聊');
                onBack();
              } catch (e) {
                toast((e as Error).message);
              }
            }}
          >
            {myRole === 'owner' ? '解散群聊' : '退出群聊'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- 好友资料 ----------------
export function FriendProfilePage({ userId, onBack, onOpenChat }: { userId: string; onBack: () => void; onOpenChat: (userId: string) => void }) {
  const friend = useOnline((s) => s.friends.find((f) => f.userId === userId));
  const listenRoom = useOnline((s) => s.listenRoom);
  const [toastMsg, toast] = useLocalToast();
  /** v134 亲密度面板（等级/进度条/累计消息/相识天数/连续天数） */
  const intim = friend ? intimacyOf(friend.msgCount) : null;
  const knownDays = friend?.firstMsgAt ? Math.max(1, Math.ceil((Date.now() - Date.parse(friend.firstMsgAt)) / 86400000)) : 0;

  if (!friend) {
    return (
      <div className="flex h-full w-full flex-col bg-[#F5F5F5] dark:bg-[#111113]">
        <NavBar title="好友资料" onBack={onBack} />
        <div className="pt-20 text-center text-[13px] text-neutral-400">对方已不是你的好友</div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full w-full flex-col bg-[#F5F5F5] dark:bg-[#111113]">
      <LocalToast msg={toastMsg} />
      <NavBar title="好友资料" onBack={onBack} />
      <div className="flex-1 overflow-y-auto">
        <div className="m-3 flex items-center gap-4 rounded-2xl bg-white p-4 dark:bg-[#1C1C1E]">
          {/* v143 头像修复：资料页用微信槽位头像兑底（与通讯录/聊天同口径） */}
          <AvatarImg src={platformAvatar(friend, 'wx') || undefined} name={friend.nickname} size={64} />
          <div className="min-w-0 flex-1">
            <div className="text-[19px] font-bold text-neutral-900 dark:text-neutral-50">{friend.nickname}</div>
            <div className="mt-0.5 text-[11px] text-neutral-400">账号 {friend.account || friend.searchCode} · {friend.online ? '🟢 在线' : '⚪ 离线'}</div>
            {friend.signature && <div className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">{friend.signature}</div>}
          </div>
        </div>

        {/* v134 亲密度面板：等级 + 到下一档进度条 + 三项统计 */}
        {intim && (
          <div className="mx-3 mb-3 rounded-2xl bg-white p-4 dark:bg-[#1C1C1E]">
            <div className="flex items-baseline justify-between">
              <span className="text-[15px] font-semibold text-neutral-900 dark:text-neutral-50">
                亲密度 Lv.{intim.level}
                <span className="ml-2 text-[12px] font-normal text-emerald-600 dark:text-emerald-400">{intim.name}</span>
              </span>
              <span className="text-[11px] text-neutral-400">
                {intim.progress >= 1 ? '已满级' : `再聊 ${Math.max(1, intim.next - (friend?.msgCount ?? 0))} 条升下一档`}
              </span>
            </div>
            <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-neutral-100 dark:bg-[#2C2C2E]">
              <div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-emerald-500" style={{ width: `${Math.round(intim.progress * 100)}%` }} />
            </div>
            <div className="mt-3 flex items-center justify-between text-[11px] text-neutral-400">
              <span>累计消息 {friend?.msgCount ?? 0} 条</span>
              <span>相识 {knownDays} 天</span>
              <span>连续聊天 {friend?.streakDays ?? 0} 天</span>
            </div>
          </div>
        )}

        <div className="mx-3 mb-3 overflow-hidden rounded-2xl bg-white dark:bg-[#1C1C1E]">
          <button type="button" className="flex w-full items-center justify-between px-4 py-3.5" onClick={() => onOpenChat(userId)}>
            <span className="text-[15px] text-neutral-900 dark:text-neutral-50">💬 发消息</span>
            <span className="text-neutral-300">›</span>
          </button>
          {/* v138 真人通话入口（资料页直达；与聊天页顶栏电话同链路） */}
          <div className="border-t border-black/[0.04] dark:border-white/[0.06]" />
          <div className="flex">
            <button
              type="button"
              className="flex flex-1 items-center justify-center gap-1.5 py-3 text-[14px] text-[#07C160] active:opacity-70"
              onClick={() => {
                void useOnlineCall.getState().startCall({ userId, nickname: friend.nickname, avatar: platformAvatar(friend, 'wx') || friend.avatar }, 'voice')
                  .catch((e: Error) => toast(String((e as Error).message || e)));
              }}
            >
              📞 语音通话
            </button>
            <div className="w-px self-stretch bg-black/[0.04] dark:bg-white/[0.06]" />
            <button
              type="button"
              className="flex flex-1 items-center justify-center gap-1.5 py-3 text-[14px] text-[#5B7BFA] active:opacity-70"
              onClick={() => {
                void useOnlineCall.getState().startCall({ userId, nickname: friend.nickname, avatar: platformAvatar(friend, 'wx') || friend.avatar }, 'video')
                  .catch((e: Error) => toast(String((e as Error).message || e)));
              }}
            >
              📹 视频通话
            </button>
          </div>
          <div className="border-t border-black/[0.04] dark:border-white/[0.06]" />
          <button
            type="button"
            className="flex w-full items-center justify-between px-4 py-3.5"
            disabled={!!listenRoom && listenRoom.status === 'active'}
            onClick={async () => {
              try {
                await onlineApi.listenInvite(userId);
                toast('一起听邀请已发出');
              } catch (e) {
                toast((e as Error).message);
              }
            }}
          >
            <span className="text-[15px] text-neutral-900 dark:text-neutral-50">🎧 一起听</span>
            <span className="text-neutral-300">{listenRoom?.status === 'active' ? '已在房间中' : '›'}</span>
          </button>
        </div>

        <div className="m-3 mb-8 rounded-2xl bg-white p-3 dark:bg-[#1C1C1E]">
          {/* v138 拉黑（微信同款：保留好友关系；解除入口在联机中心 › 黑名单） */}
          <button
            type="button"
            className="mb-2 w-full rounded-xl bg-neutral-50 py-2.5 text-[14px] font-medium text-neutral-600 dark:bg-[#2C2C2E] dark:text-neutral-300"
            onClick={async () => {
              // v4.9.36 应用内确认弹窗（拉黑）
              const okGo = await requestUserConfirm(
                '加入黑名单',
                `拉黑 ${friend.nickname}？TA发消息将被拒收、无法呼叫你/邀请你一起听（好友关系保留，可随时解除）`,
                { confirmText: '拉黑', danger: true },
              );
              if (!okGo) return;
              try {
                await onlineApi.blacklistSet(userId, true);
                toast('已拉黑（联机朋友 › 黑名单 可解除）');
                onBack();
              } catch (e) {
                toast((e as Error).message);
              }
            }}
          >
            加入黑名单
          </button>
          <button
            type="button"
            className="w-full rounded-xl bg-red-50 py-2.5 text-[14px] font-medium text-red-600 dark:bg-red-500/10 dark:text-red-400"
            onClick={async () => {
              // v4.9.36 应用内确认弹窗（删除好友——机主令「点删除联系人不出现弹窗」根因修复）
              const okGo = await requestUserConfirm(
                '删除联系人',
                `删除好友 ${friend.nickname}？聊天记录将不再显示`,
                { confirmText: '删除', danger: true },
              );
              if (!okGo) return;
              try {
                await onlineApi.friendDelete(userId);
                toast('已删除好友');
                onBack();
              } catch (e) {
                toast((e as Error).message);
              }
            }}
          >
            删除好友
          </button>
        </div>
      </div>
    </div>
  );
}
