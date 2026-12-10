'use client';

/**
 * 联机扩展页（v138）：通话记录 / 我的收藏 / 聊天搜索 / 黑名单 / 位置选择器 / 地图查看 / 聊天装饰。
 * 全部由联机中心（online-embed OnlineCenterPage）与聊天页（chat-page）按需挂载。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import type { OnlineCallInfo, OnlineFavoriteItem, OnlineMsg } from '@/lib/online/types';
import { AvatarImg, fmtTime, msgPreview } from './bubbles';
// v147 名字备注优先（通话记录/搜索/选择器不再显示账号ID）
import { onlineDisplayName, useRemarksTick } from '@/lib/online/remarks';
import { onlineUserName } from '@/lib/online/im-bridge';
import { wgs84ToGcj02, fmtKm, haversineKm } from '../couple-space/board';
import { useOnlineCall } from '@/lib/online/call';

/** 通用子页头（与 online-embed CenterNav 同款观感） */
export function ExtraNav({ title, onBack, right }: { title: string; onBack: () => void; right?: React.ReactNode }) {
  return (
    <div className="relative flex h-11 shrink-0 items-center border-b border-black/[0.06] bg-white/95 px-2 dark:border-white/10 dark:bg-[#1C1C1E]/95">
      <button
        type="button"
        aria-label="返回"
        className="flex h-8 w-9 items-center justify-center rounded-full text-neutral-600 active:bg-black/5 dark:text-neutral-300 dark:active:bg-white/10"
        onClick={onBack}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M15 18l-6-6 6-6" /></svg>
      </button>
      <span className="pointer-events-none absolute inset-x-0 text-center text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">{title}</span>
      {right}
    </div>
  );
}

// ---------------- 通话记录页（微信「通话」tab 同构） ----------------

/** 通话状态行文案（我方视角） */
function callLineText(c: OnlineCallInfo & { outgoing: boolean }): string {
  if (c.status === 'ringing') return c.outgoing ? '等待接听…' : '对方邀请中';
  if (c.status === 'active') return '通话中';
  const dur = c.durationSec;
  const dm = Math.floor(dur / 60);
  const ds = String(dur % 60).padStart(2, '0');
  switch (c.status) {
    case 'rejected': return c.outgoing ? '对方已拒绝' : '已拒绝';
    case 'cancelled': return c.outgoing ? '已取消' : '对方已取消';
    case 'missed': return c.outgoing ? '对方未接听' : '未接听';
    case 'busy': return '对方忙线中';
    default: return dur > 0 ? `通话 ${dm}:${ds}` : '通话结束';
  }
}

export function OnlineCallsPage({ onBack }: { onBack: () => void }) {
  const [calls, setCalls] = useState<Array<OnlineCallInfo & { outgoing: boolean; peer: { userId: string; nickname: string; avatar: string } }> | null>(null);
  const startCall = useOnlineCall((s) => s.startCall);

  const load = useCallback(async () => {
    try {
      const r = await onlineApi.callList(80);
      setCalls(r.calls);
    } catch {
      setCalls([]);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#EDEDED] dark:bg-[#111113]">
      <ExtraNav title="联机通话" onBack={onBack} />
      <div className="flex-1 overflow-y-auto overscroll-contain">
        {!calls && <div className="py-16 text-center text-[13px] text-neutral-400">加载中…</div>}
        {calls && calls.length === 0 && (
          <div className="px-8 py-16 text-center text-[13px] leading-relaxed text-neutral-400">
            还没有通话记录<br />打开好友聊天页，点右上角电话图标呼叫
          </div>
        )}
        {calls?.map((c) => {
          const missed = !c.outgoing && c.status === 'missed';
          // v147 通话记录名备注优先
          const peerName = onlineUserName(c.peer.userId, c.peer.nickname);
          return (
            <div key={c.id} className="flex w-full items-center gap-3 bg-white px-4 py-3 dark:bg-[#1C1C1E]">
              <div className="relative shrink-0">
                <AvatarImg src={c.peer.avatar || undefined} name={peerName} size={46} />
                {c.outgoing && (
                  <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-neutral-200 text-[9px] dark:bg-[#3A3A3C]">↗</span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className={`truncate text-[15px] font-medium ${missed ? 'text-red-500' : 'text-neutral-900 dark:text-neutral-50'}`}>{peerName}</div>
                <div className={`truncate text-[11px] ${missed ? 'text-red-400' : 'text-neutral-400'}`}>
                  {callLineText(c)}{c.channel === 'walkie' ? ' · 对讲' : ''} · {c.outgoing ? '呼出' : '呼入'}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[10px] text-neutral-400">{fmtTime(c.createdAt)}</div>
                <div className="mt-1 flex justify-end gap-1.5">
                  <button
                    type="button"
                    aria-label={`视频呼叫 ${c.peer.nickname}`}
                    className="rounded-full bg-[#5B7BFA]/10 p-1.5 text-[#5B7BFA] active:opacity-70"
                    onClick={() => void startCall(c.peer, 'video').catch(() => undefined)}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M23 7l-7 5 7 5V7z" /><rect x="1" y="5" width="15" height="14" rx="2" /></svg>
                  </button>
                  <button
                    type="button"
                    aria-label={`语音呼叫 ${c.peer.nickname}`}
                    className="rounded-full bg-[#07C160]/10 p-1.5 text-[#07C160] active:opacity-70"
                    onClick={() => void startCall(c.peer, 'voice').catch(() => undefined)}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07 19.5 19.5 0 01-6-6 19.79 19.79 0 01-3.07-8.67A2 2 0 014.11 2h3a2 2 0 012 1.72c.13.96.36 1.9.7 2.81a2 2 0 01-.45 2.11L8.09 9.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0122 16.92z" /></svg>
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------- 我的收藏 ----------------

export function OnlineFavoritesPage({ onBack }: { onBack: () => void }) {
  const [items, setItems] = useState<OnlineFavoriteItem[] | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await onlineApi.favorites();
      setItems(r.favorites);
    } catch {
      setItems([]);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#EDEDED] dark:bg-[#111113]">
      <ExtraNav title="我的收藏" onBack={onBack} />
      <div className="flex-1 overflow-y-auto overscroll-contain">
        {!items && <div className="py-16 text-center text-[13px] text-neutral-400">加载中…</div>}
        {items && items.length === 0 && (
          <div className="px-8 py-16 text-center text-[13px] leading-relaxed text-neutral-400">
            还没有收藏<br />聊天里长按消息点「收藏」
          </div>
        )}
        {items?.map((f) => {
          const fakeMsg = {
            id: f.id,
            convType: 'direct',
            convKey: f.convKey ?? '',
            senderId: '',
            senderKind: 'user',
            senderName: f.senderName ?? '',
            senderAvatar: f.senderAvatar ?? '',
            kind: f.kind ?? 'text',
            content: f.content ?? '',
            payload: f.payload ?? {},
            createdAt: f.msgCreatedAt ?? f.createdAt,
          } as unknown as OnlineMsg;
          return (
            <div key={f.id} className="flex w-full items-start gap-3 bg-white px-4 py-3 dark:bg-[#1C1C1E]">
              <AvatarImg src={f.senderAvatar || undefined} name={f.senderName || '收藏'} size={38} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="truncate text-[13px] font-medium text-neutral-900 dark:text-neutral-50">{f.senderName || '我'}</span>
                  <span className="shrink-0 text-[10px] text-neutral-400">{fmtTime(f.createdAt)}</span>
                </div>
                <div className="mt-0.5 line-clamp-3 text-[13px] leading-relaxed text-neutral-500 dark:text-neutral-300">
                  {msgPreview(fakeMsg) || f.content || '[内容]'}
                </div>
              </div>
              <button
                type="button"
                className="shrink-0 rounded-full bg-neutral-100 px-2.5 py-1 text-[11px] text-neutral-500 active:opacity-70 dark:bg-[#2C2C2E] dark:text-neutral-300"
                onClick={async () => {
                  try {
                    await onlineApi.favoriteRemove(f.id);
                    void load();
                  } catch { /* 忽略 */ }
                }}
              >
                删除
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------- 黑名单 ----------------

export function OnlineBlacklistPage({ onBack }: { onBack: () => void }) {
  const [list, setList] = useState<Array<{ userId: string; nickname: string; avatar: string; blockedAt: string }> | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await onlineApi.blacklist();
      setList(r.list);
    } catch {
      setList([]);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#EDEDED] dark:bg-[#111113]">
      <ExtraNav title="联机黑名单" onBack={onBack} />
      <div className="flex-1 overflow-y-auto overscroll-contain">
        <div className="px-4 py-2 text-[11px] leading-relaxed text-neutral-400">
          拉黑后：对方给你发消息会被拒收、无法呼叫你/邀请你一起听/发好友申请；好友关系保留，解除拉黑即恢复。
        </div>
        {!list && <div className="py-16 text-center text-[13px] text-neutral-400">加载中…</div>}
        {list && list.length === 0 && (
          <div className="px-8 py-16 text-center text-[13px] leading-relaxed text-neutral-400">
            黑名单是空的<br />好友资料页可以把人加进来
          </div>
        )}
        {list?.map((b) => (
          <div key={b.userId} className="flex w-full items-center gap-3 bg-white px-4 py-3 dark:bg-[#1C1C1E]">
            <AvatarImg src={b.avatar || undefined} name={b.nickname} size={42} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-medium text-neutral-900 dark:text-neutral-50">{b.nickname}</div>
              <div className="truncate text-[11px] text-neutral-400">拉黑于 {fmtTime(b.blockedAt)}</div>
            </div>
            <button
              type="button"
              className="shrink-0 rounded-full bg-emerald-50 px-3 py-1.5 text-[12px] font-medium text-emerald-600 active:opacity-70 dark:bg-emerald-500/15 dark:text-emerald-400"
              onClick={async () => {
                try {
                  await onlineApi.blacklistSet(b.userId, false);
                  void load();
                } catch { /* 忽略 */ }
              }}
            >
              解除
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------- 聊天全局搜索 ----------------

export function OnlineSearchPage({ onBack, onOpenChat }: { onBack: () => void; onOpenChat: (convType: 'direct' | 'group', targetId: string) => void }) {
  const me = useOnline((s) => s.me);
  const [q, setQ] = useState('');
  const [result, setResult] = useState<{
    friends: Array<{ userId: string; nickname: string; avatar: string }>;
    groups: Array<{ groupId: string; name: string; avatar: string }>;
    messages: Array<{ id: string; convKey: string; convType: string; convName: string; senderName: string; content: string; createdAt: string }>;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const timerRef = useRef<number>(0);

  // 输入防抖 350ms
  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (!q.trim()) {
      setResult(null);
      return;
    }
    timerRef.current = window.setTimeout(async () => {
      setBusy(true);
      try {
        const r = await onlineApi.chatSearch(q.trim());
        setResult(r);
      } catch {
        setResult({ friends: [], groups: [], messages: [] });
      } finally {
        setBusy(false);
      }
    }, 350);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [q]);

  const hasResult = !!result && (result.friends.length > 0 || result.groups.length > 0 || result.messages.length > 0);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#EDEDED] dark:bg-[#111113]">
      <ExtraNav title="搜索" onBack={onBack} />
      <div className="shrink-0 bg-white px-3 py-2 dark:bg-[#1C1C1E]">
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="搜索联系人 / 群聊 / 聊天记录"
          className="w-full rounded-xl bg-neutral-100 px-3 py-2 text-[14px] text-neutral-900 outline-none placeholder:text-neutral-400 dark:bg-[#2C2C2E] dark:text-neutral-50"
        />
      </div>
      <div className="flex-1 overflow-y-auto overscroll-contain">
        {busy && <div className="py-6 text-center text-[12px] text-neutral-400">搜索中…</div>}
        {!busy && q.trim() && result && !hasResult && (
          <div className="py-16 text-center text-[13px] text-neutral-400">没有找到「{q.trim()}」相关的内容</div>
        )}
        {result && result.friends.length > 0 && (
          <>
            <div className="px-4 pb-1 pt-3 text-[12px] font-medium text-neutral-400">联系人</div>
            {result.friends.map((f) => (
              <button
                key={f.userId}
                type="button"
                className="flex w-full items-center gap-3 bg-white px-4 py-2.5 text-left active:bg-neutral-100 dark:bg-[#1C1C1E] dark:active:bg-[#2C2C2E]"
                onClick={() => onOpenChat('direct', f.userId)}
              >
                <AvatarImg src={f.avatar || undefined} name={onlineUserName(f.userId, f.nickname)} size={40} />
                <span className="truncate text-[15px] text-neutral-900 dark:text-neutral-50">{onlineUserName(f.userId, f.nickname)}</span>
              </button>
            ))}
          </>
        )}
        {result && result.groups.length > 0 && (
          <>
            <div className="px-4 pb-1 pt-3 text-[12px] font-medium text-neutral-400">群聊</div>
            {result.groups.map((g) => (
              <button
                key={g.groupId}
                type="button"
                className="flex w-full items-center gap-3 bg-white px-4 py-2.5 text-left active:bg-neutral-100 dark:bg-[#1C1C1E] dark:active:bg-[#2C2C2E]"
                onClick={() => onOpenChat('group', g.groupId)}
              >
                <AvatarImg src={g.avatar || undefined} name={g.name} size={40} />
                <span className="truncate text-[15px] text-neutral-900 dark:text-neutral-50">{g.name}</span>
              </button>
            ))}
          </>
        )}
        {result && result.messages.length > 0 && (
          <>
            <div className="px-4 pb-1 pt-3 text-[12px] font-medium text-neutral-400">聊天记录</div>
            {result.messages.map((m) => (
              <button
                key={m.id}
                type="button"
                className="flex w-full flex-col gap-0.5 bg-white px-4 py-2.5 text-left active:bg-neutral-100 dark:bg-[#1C1C1E] dark:active:bg-[#2C2C2E]"
                onClick={() => {
                  // 直达会话：direct 取对端 id，group 取群 id
                  const [t, a, b] = m.convKey.split(':');
                  if (t === 'g') onOpenChat('group', a);
                  else if (me) onOpenChat('direct', a === me.userId ? b : a);
                }}
              >
                <div className="flex items-baseline gap-2">
                  <span className="truncate text-[13px] font-medium text-neutral-900 dark:text-neutral-50">{m.convName}</span>
                  <span className="shrink-0 text-[10px] text-neutral-400">{m.senderName} · {fmtTime(m.createdAt)}</span>
                </div>
                <div className="line-clamp-2 text-[13px] text-neutral-500 dark:text-neutral-300">{m.content}</div>
              </button>
            ))}
          </>
        )}
        {!q.trim() && (
          <div className="px-8 py-16 text-center text-[12px] leading-relaxed text-neutral-400">
            搜「聊天记录」找说过的话<br />搜昵称/群名直达会话
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------- 位置：地图查看弹层（leaflet + 高德瓦片代理） ----------------

export function MiniMapModal({
  points, onClose,
}: {
  points: Array<{ lat: number; lng: number; name: string; avatar?: string; live?: boolean }>;
  onClose: () => void;
}) {
  const holderRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    if (!holderRef.current || mapRef.current) return;
    const center = points[0] ? wgs84ToGcj02(points[0].lat, points[0].lng) : [36.2, 105.8];
    const map = L.map(holderRef.current, {
      center: [center[0], center[1]],
      zoom: points.length > 1 ? 11 : 15,
      minZoom: 3,
      maxZoom: 17,
      zoomControl: false,
      attributionControl: false,
    });
    L.tileLayer('/api/map-tile?z={z}&x={x}&y={y}', { minZoom: 3, maxZoom: 17 }).addTo(map);
    for (const p of points) {
      const [glat, glng] = wgs84ToGcj02(p.lat, p.lng);
      const icon = L.divIcon({
        className: '',
        html: `<div style="display:flex;flex-direction:column;align-items:center;gap:2px">
          <div style="width:34px;height:34px;border-radius:50%;background:#07C160;border:2px solid #fff;box-shadow:0 1px 6px rgba(0,0,0,.3);display:flex;align-items:center;justify-content:center;font-size:15px">📍</div>
          <div style="font-size:11px;color:#333;background:rgba(255,255,255,.9);border-radius:6px;padding:0 4px;white-space:nowrap">${p.name}${p.live ? ' 🟢' : ''}</div>
        </div>`,
        iconSize: [60, 50],
        iconAnchor: [17, 34],
      });
      L.marker([glat, glng], { icon }).addTo(map);
    }
    if (points.length > 1) {
      const bounds = L.latLngBounds(points.map((p) => {
        const [la, ln] = wgs84ToGcj02(p.lat, p.lng);
        return [la, ln] as [number, number];
      }));
      map.fitBounds(bounds.pad(0.35));
    }
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [points]);

  const dist = points.length === 2 ? haversineKm(points[0].lat, points[0].lng, points[1].lat, points[1].lng) : null;

  return (
    <div className="absolute inset-0 z-50 flex flex-col bg-white dark:bg-[#111113]" onClick={(e) => e.stopPropagation()}>
      <ExtraNav
        title="位置"
        onBack={onClose}
        right={dist !== null ? <span className="absolute right-3 text-[11px] text-neutral-400">相距 {fmtKm(dist)}</span> : undefined}
      />
      <div ref={holderRef} className="min-h-0 flex-1" />
    </div>
  );
}

// ---------------- 位置选择器（发位置卡） ----------------

const LOCATION_PRESETS = [
  { name: '北京·天安门', lat: 39.9087, lng: 116.3975, addr: '北京市东城区东长安街' },
  { name: '上海·外滩', lat: 31.2397, lng: 121.4995, addr: '上海市黄浦区中山东一路' },
  { name: '广州·广州塔', lat: 23.1066, lng: 113.3245, addr: '广州市海珠区阅江西路222号' },
  { name: '深圳·平安金融中心', lat: 22.5372, lng: 114.0556, addr: '深圳市福田区益田路5033号' },
  { name: '杭州·西湖', lat: 30.2421, lng: 120.1494, addr: '杭州市西湖区龙井路1号' },
  { name: '成都·春熙路', lat: 30.6598, lng: 104.0812, addr: '成都市锦江区春熙路街道' },
];

export function LocationPickerSheet({
  onSend,
  onClose,
}: {
  onSend: (loc: { lat: number; lng: number; name: string; addr: string; live: boolean }) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Array<{ name: string; lat: number; lng: number; label: string }> | null>(null);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<{ lat: number; lng: number; name: string; addr: string } | null>(null);
  const [live, setLive] = useState(false);
  const [geoState, setGeoState] = useState<'idle' | 'locating' | 'ok' | 'fail'>('idle');
  const timerRef = useRef<number>(0);

  // 地理编码搜索（复用 /api/geocode：Open-Meteo，中文城市名）
  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (!q.trim()) {
      setResults(null);
      return;
    }
    timerRef.current = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(q.trim())}`);
        const data = (await res.json()) as { results?: Array<{ name: string; lat: number; lng: number; label: string }> };
        setResults(data.results ?? []);
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 350);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [q]);

  const useMyLocation = (): void => {
    if (!navigator.geolocation) {
      setGeoState('fail');
      return;
    }
    setGeoState('locating');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPicked({ lat: pos.coords.latitude, lng: pos.coords.longitude, name: '我的位置', addr: `精度约 ${Math.round(pos.coords.accuracy)} 米` });
        setGeoState('ok');
      },
      () => setGeoState('fail'),
      { timeout: 8000 },
    );
  };

  return (
    <div className="absolute inset-0 z-40 flex items-end" onClick={onClose}>
      <div className="max-h-[75%] w-full overflow-y-auto rounded-t-3xl bg-white p-4 pb-8 shadow-2xl dark:bg-[#1C1C1E]" onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 text-center text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">发送位置</div>
        <div className="mb-3 text-center text-[11px] text-neutral-400">实时位置开启后，每 15 秒自动更新一次，直到你挂断</div>

        {/* 搜索 */}
        <div className="mb-3 flex gap-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索地点（城市/地标）"
            className="min-w-0 flex-1 rounded-xl bg-neutral-100 px-3 py-2 text-[14px] text-neutral-900 outline-none placeholder:text-neutral-400 dark:bg-[#2C2C2E] dark:text-neutral-50"
          />
          <button
            type="button"
            className="shrink-0 rounded-xl bg-emerald-50 px-3 text-[13px] font-medium text-emerald-600 active:opacity-70 dark:bg-emerald-500/15 dark:text-emerald-400"
            onClick={useMyLocation}
          >
            {geoState === 'locating' ? '定位中…' : '我的位置'}
          </button>
        </div>
        {geoState === 'fail' && <div className="mb-2 text-center text-[11px] text-red-400">定位失败（需 HTTPS 与定位权限）</div>}
        {searching && <div className="py-2 text-center text-[12px] text-neutral-400">搜索中…</div>}
        {results && results.length === 0 && !searching && <div className="py-2 text-center text-[12px] text-neutral-400">没找到这个地点</div>}
        {results && results.length > 0 && (
          <div className="mb-3 space-y-1">
            {results.map((r) => (
              <button
                key={`${r.name}-${r.lat}`}
                type="button"
                className="flex w-full items-center justify-between rounded-xl bg-neutral-50 px-3 py-2 text-left active:bg-neutral-100 dark:bg-[#2C2C2E] dark:active:bg-[#3A3A3C]"
                onClick={() => {
                  setPicked({ lat: r.lat, lng: r.lng, name: r.name, addr: r.label });
                  setResults(null);
                  setQ('');
                }}
              >
                <span className="min-w-0">
                  <span className="block truncate text-[14px] text-neutral-900 dark:text-neutral-50">{r.name}</span>
                  <span className="block truncate text-[11px] text-neutral-400">{r.label}</span>
                </span>
                <span className="shrink-0 text-[11px] text-emerald-500">选用</span>
              </button>
            ))}
          </div>
        )}

        {/* 快捷地标 */}
        {!results && (
          <div className="mb-3 grid grid-cols-3 gap-1.5">
            {LOCATION_PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                className="rounded-xl bg-neutral-50 px-2 py-2 text-[12px] text-neutral-700 active:bg-neutral-100 dark:bg-[#2C2C2E] dark:text-neutral-300 dark:active:bg-[#3A3A3C]"
                onClick={() => setPicked({ lat: p.lat, lng: p.lng, name: p.name, addr: p.addr })}
              >
                {p.name}
              </button>
            ))}
          </div>
        )}

        {/* 实时位置开关 */}
        <label className="mb-3 flex items-center justify-between rounded-xl bg-neutral-50 px-3 py-2.5 dark:bg-[#2C2C2E]">
          <span>
            <span className="block text-[14px] text-neutral-900 dark:text-neutral-50">共享实时位置</span>
            <span className="block text-[11px] text-neutral-400">对方能看到你的位置持续更新（15s/次）</span>
          </span>
          <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} className="h-5 w-5 accent-[#07C160]" />
        </label>

        {/* 选中态 + 发送 */}
        {picked ? (
          <div className="mb-3 flex items-center gap-2 rounded-xl border border-emerald-400/40 bg-emerald-50/60 px-3 py-2 dark:bg-emerald-500/10">
            <span className="text-lg">📍</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium text-neutral-900 dark:text-neutral-50">{picked.name}</span>
              <span className="block truncate text-[11px] text-neutral-400">{picked.addr}</span>
            </span>
          </div>
        ) : (
          <div className="mb-3 py-2 text-center text-[12px] text-neutral-400">搜索或点选一个位置</div>
        )}
        <button
          type="button"
          disabled={!picked}
          className="w-full rounded-xl bg-[#07C160] py-2.5 text-[15px] font-semibold text-white disabled:opacity-40"
          onClick={() => {
            if (!picked) return;
            onSend({ ...picked, live });
          }}
        >
          发送{live ? '实时位置' : '位置'}
        </button>
      </div>
    </div>
  );
}

// ---------------- 聊天装饰（背景 + 我方气泡色；localStorage 每会话独立） ----------------

export interface ChatDecor {
  bg?: string;
  bgName?: string;
  bubble?: string;
}

const DECOR_KEY = (convKey: string): string => `online.decor.${convKey}`;

export function loadChatDecor(convKey: string): ChatDecor {
  try {
    const raw = localStorage.getItem(DECOR_KEY(convKey));
    return raw ? (JSON.parse(raw) as ChatDecor) : {};
  } catch {
    return {};
  }
}

export function saveChatDecor(convKey: string, decor: ChatDecor): void {
  try {
    localStorage.setItem(DECOR_KEY(convKey), JSON.stringify(decor));
  } catch {
    /* 存储满：静默 */
  }
}

const DECOR_BGS: Array<{ id: string; name: string; css: string }> = [
  { id: 'default', name: '默认', css: '' },
  { id: 'mint', name: '薄荷', css: 'linear-gradient(160deg,#D4F5E9,#F2FFF8)' },
  { id: 'sunset', name: '落日', css: 'linear-gradient(160deg,#FFE8D6,#FFF4EA)' },
  { id: 'sakura', name: '樱花', css: 'linear-gradient(160deg,#FDE2E8,#FFF5F7)' },
  { id: 'sky', name: '晴空', css: 'linear-gradient(160deg,#DCEBFF,#F2F8FF)' },
  { id: 'night', name: '夜幕', css: 'linear-gradient(160deg,#1C2230,#242B3A)' },
  { id: 'paper', name: '信纸', css: 'repeating-linear-gradient(0deg,#FDFBF5,#FDFBF5 26px,#F3EFE4 27px)' },
];

const DECOR_BUBBLES = ['#95EC69', '#7ED3F7', '#FFB6C1', '#FFD9A0', '#C9A8FF', '#A8E6CF', '#F6A6C1', '#9FE2BF'];

export function DecorSheet({
  convKey,
  decor,
  onChange,
  onClose,
}: {
  convKey: string;
  decor: ChatDecor;
  onChange: (d: ChatDecor) => void;
  onClose: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  void convKey;
  return (
    <div className="absolute inset-0 z-40 flex items-end" onClick={onClose}>
      <div className="max-h-[70%] w-full overflow-y-auto rounded-t-3xl bg-white p-4 pb-8 shadow-2xl dark:bg-[#1C1C1E]" onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 text-center text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">聊天背景</div>
        <div className="mb-3 text-center text-[11px] text-neutral-400">仅本机生效（这个会话专属）</div>

        <div className="mb-4 grid grid-cols-4 gap-2">
          {DECOR_BGS.map((b) => (
            <button
              key={b.id}
              type="button"
              className="flex flex-col items-center gap-1"
              onClick={() => {
                const next = { ...decor, bg: b.css || undefined, bgName: b.css ? b.name : undefined };
                onChange(next);
              }}
            >
              <span
                className={`h-14 w-full rounded-xl border ${decor.bgName === b.name || (!decor.bg && b.id === 'default') ? 'border-emerald-500 ring-2 ring-emerald-500/40' : 'border-black/10 dark:border-white/15'} ${b.id === 'default' ? 'bg-[#F5F5F5] dark:bg-[#1C1C1E]' : ''}`}
                style={b.css ? { background: b.css } : undefined}
              />
              <span className="text-[11px] text-neutral-500 dark:text-neutral-300">{b.name}</span>
            </button>
          ))}
          <button type="button" className="flex flex-col items-center gap-1" onClick={() => fileRef.current?.click()}>
            <span className="flex h-14 w-full items-center justify-center rounded-xl border border-dashed border-black/20 text-[11px] text-neutral-400 dark:border-white/20">
              {decor.bg && !DECOR_BGS.some((b) => b.css === decor.bg) ? '已上传' : '自定义'}
            </span>
            <span className="text-[11px] text-neutral-500 dark:text-neutral-300">相册</span>
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            void (async () => {
              try {
                const bitmap = await createImageBitmap(f);
                const scale = Math.min(1, 720 / Math.max(bitmap.width, bitmap.height));
                const canvas = document.createElement('canvas');
                canvas.width = Math.round(bitmap.width * scale);
                canvas.height = Math.round(bitmap.height * scale);
                canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
                const url = canvas.toDataURL('image/jpeg', 0.6);
                if (url.length > 320_000) throw new Error('too big');
                onChange({ ...decor, bg: `url(${url})`, bgName: '自定义' });
              } catch {
                /* 图片处理失败静默 */
              }
            })();
          }}
        />

        <div className="mb-2 text-[13px] font-medium text-neutral-600 dark:text-neutral-300">我的气泡颜色</div>
        <div className="mb-4 flex flex-wrap gap-2">
          {DECOR_BUBBLES.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`气泡色 ${c}`}
              className={`h-9 w-9 rounded-full ${decor.bubble === c ? 'ring-2 ring-neutral-900 ring-offset-2 dark:ring-white dark:ring-offset-[#1C1C1E]' : ''}`}
              style={{ backgroundColor: c }}
              onClick={() => onChange(decor.bubble === c ? { ...decor, bubble: undefined } : { ...decor, bubble: c })}
            />
          ))}
        </div>
        <button
          type="button"
          className="w-full rounded-xl bg-neutral-100 py-2.5 text-[14px] text-neutral-500 dark:bg-[#2C2C2E] dark:text-neutral-300"
          onClick={() => onChange({})}
        >
          恢复默认
        </button>
      </div>
    </div>
  );
}

/** v138 实时位置共享：开启后每 15s 发一条 live 位置（聊天页挂载/卸载管理） */
export function useLiveLocationSharing(convKey: string, peerId: string, enabled: boolean): void {
  const sendRef = useRef<(lat: number, lng: number, acc: number) => void>(() => undefined);
  sendRef.current = (lat, lng, acc) => {
    void onlineApi
      .send({
        convType: convKey.startsWith('d:') ? 'direct' : 'group',
        ...(convKey.startsWith('d:') ? { peerId } : { groupId: convKey.slice(2) }),
        kind: 'location',
        payload: { lat, lng, name: '我的位置', addr: `精度约 ${Math.round(acc)} 米`, live: true },
      })
      .catch(() => undefined);
  };
  useEffect(() => {
    if (!enabled || !navigator.geolocation) return;
    const push = (): void => {
      navigator.geolocation.getCurrentPosition(
        (pos) => sendRef.current(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy),
        () => undefined,
        { timeout: 8000 },
      );
    };
    push();
    const t = setInterval(push, 15_000);
    return () => clearInterval(t);
  }, [enabled]);
}
