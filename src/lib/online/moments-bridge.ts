'use client';

/**
 * v140 朋友圈统一桥（机主令「联机朋友圈不要有两个朋友圈，和 AI 联系人混在一起，用一个 UI」）：
 * - 联机动态（我 + 真人好友，服务端真相）与本地动态（AI 角色引擎）合并进同一个朋友圈/QQ空间流：
 *   OnlineMomentItem → WxMoment / ZonePost 映射，id 带 `onm:` 前缀 = 联机动态标记；
 * - 点赞/评论/删除按 id 前缀路由：`onm:` → 服务端 API（momentsTick 自增触发重拉），本地 → 动态引擎；
 * - 发布统一：已登录联机 → 服务端发布（真人好友可见 + 邀请 AI 角色互动任务，服务端上限 5 个）
 *   + 本地镜像动态（onlineSyncId 标记：保留记忆/互动消息基础设施，但流内隐藏防重复）；
 *   未登录联机 → 原本地发布（AI 互动队列照旧）；
 * - 流刷新：订阅 useOnline.momentsTick（SSE 'moment' 事件自增），好友发动态/点赞/评论实时重拉。
 */
import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth/store';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import type { OnlineMomentItem, OnlineCharSnapshot } from '@/lib/online/types';
import { addUserMomentPost, enqueuePostInteractions } from '@/lib/moments';
import type { ContactRecord } from '@/lib/contacts';
import type { WxMoment } from '@/components/apps/wx-app/core';
import type { ZonePost } from '@/components/apps/qq-app/core';

/** 联机动态在统一流里的 id 前缀（服务端 moment id 拼接） */
export const ONM = 'onm:';

export const isOnlineMomentId = (id: string): boolean => id.startsWith(ONM);
export const onlineMomentIdOf = (id: string): string => id.slice(ONM.length);

/** 本地操作后自增版本号（统一流重拉） */
export function bumpOnlineMoments(): void {
  useOnline.setState((s) => ({ momentsTick: s.momentsTick + 1 }));
}

/** 联机动态流（首页 30 条；SSE moment 事件/本地联机操作触发重拉；未登录返回空） */
export function useOnlineMoments(): OnlineMomentItem[] {
  const authed = useAuth((s) => s.phase) === 'authed';
  const tick = useOnline((s) => s.momentsTick);
  const [items, setItems] = useState<OnlineMomentItem[]>([]);
  useEffect(() => {
    if (!authed) {
      setItems([]);
      return;
    }
    let alive = true;
    onlineApi
      .moments()
      .then((r) => {
        if (alive) setItems(r.moments);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [authed, tick]);
  return authed ? items : [];
}

// ---------------- 映射（OnlineMomentItem → 微信 WxMoment / QQ ZonePost） ----------------

/** v147 名字解析器形状：authorId → 备注优先展示名（解析不到返回空串回退快照名） */
export type OnlineNameOf = (authorId: string, snapshotName: string) => string;

/** → 微信朋友圈形状（MomentRow 直接渲染；mine 动态用本端名字/头像，与本地动态同口径；
 *  好友动态头像按 App 槽位解析（微信里看 TA 的微信头像），未提供回退服务端快照；
 *  v147 作者/点赞/评论名按「备注 > 平台昵称 > 快照名」解析——朋友圈不再只显示账号ID） */
export function onlineMomentToWxPost(
  m: OnlineMomentItem,
  me: { name: string; avatar: string | null; userId?: string },
  friendAvatarOf?: (authorId: string) => string,
  nameOf?: OnlineNameOf,
): WxMoment {
  const resolve = (id: string, snapshot: string): string =>
    id === me.userId ? me.name : (nameOf?.(id, snapshot) || snapshot);
  return {
    id: `${ONM}${m.id}`,
    authorName: m.mine ? me.name : resolve(m.authorId, m.authorName),
    avatar: m.mine ? me.avatar : (friendAvatarOf?.(m.authorId) || m.authorAvatar || null),
    author: m.mine ? 'user' : undefined,
    text: m.text,
    images: m.images,
    time: Date.parse(m.createdAt) || Date.now(),
    likes: m.likes.map((l) => resolve(l.userId ?? '', l.name)),
    comments: m.comments.map((c) => ({
      id: c.id,
      author: resolve(c.authorId ?? '', c.authorName),
      text: c.text,
      time: Date.parse(c.createdAt) || Date.now(),
      replyTo: null,
      authorKind: c.authorKind === 'ai' ? 'char' : 'user',
    })),
  } as WxMoment;
}

/** → QQ空间形状（ZonePage 直接渲染；likedByMe 时把本端名字并入名单——QQ 端红心按本端名字判定；
 *  好友动态头像按 QQ 槽位解析，未提供回退服务端快照；v147 作者/点赞名按备注解析） */
export function onlineMomentToZonePost(
  m: OnlineMomentItem,
  me: { name: string; avatar: string | null; userId?: string },
  friendAvatarOf?: (authorId: string) => string,
  nameOf?: OnlineNameOf,
): ZonePost {
  const resolve = (id: string, snapshot: string): string =>
    id === me.userId ? me.name : (nameOf?.(id, snapshot) || snapshot);
  const likes = m.likes.map((l) => resolve(l.userId ?? '', l.name));
  return {
    id: `${ONM}${m.id}`,
    authorName: m.mine ? me.name : resolve(m.authorId, m.authorName),
    avatar: (m.mine ? me.avatar : friendAvatarOf?.(m.authorId) || m.authorAvatar) || null,
    author: m.mine ? 'user' : undefined,
    content: m.text,
    time: new Date(m.createdAt).toLocaleString('zh-CN', { hour12: false }),
    createdAt: Date.parse(m.createdAt) || Date.now(),
    likedBy: m.likedByMe && !likes.includes(me.name) ? [...likes, me.name] : likes,
    images: m.images,
  } as ZonePost;
}

// ---------------- 互动路由（onm: 前缀 → 服务端；错误向上抛由调用方 toast） ----------------

export async function onlineMomentToggleLike(id: string): Promise<void> {
  await onlineApi.momentLike(onlineMomentIdOf(id));
  bumpOnlineMoments();
}

/** 回复不落服务端层级（服务端评论无 reply 链），以「回复 XX：」前缀呈现（微信朋友圈同款观感） */
export async function onlineMomentAddComment(id: string, text: string, replyName?: string | null): Promise<void> {
  await onlineApi.momentComment(onlineMomentIdOf(id), replyName ? `回复 ${replyName}：${text}` : text);
  bumpOnlineMoments();
}

export async function onlineMomentDelete(id: string): Promise<void> {
  await onlineApi.momentDelete(onlineMomentIdOf(id));
  bumpOnlineMoments();
}

// ---------------- 统一发布 ----------------

function snapshotOf(c: ContactRecord): Record<string, unknown> {
  const snapshot: OnlineCharSnapshot = {
    gender: c.gender, age: c.age, height: c.height, weight: c.weight,
    occupation: c.occupation, company: c.company, region: c.region,
    persona: c.persona, background: c.background, expressStyle: c.expressStyle,
    customRules: c.customRules, relation: c.relation, birthday: c.birthday, nickname: c.nickname,
  };
  return { name: c.name, avatar: c.avatar ?? '', localCharId: c.id, snapshot };
}

export interface UnifiedMomentPublishArgs {
  platform: 'wx' | 'qq';
  userName: string;
  avatar: string | null;
  content: string;
  images?: string[];
  location?: string;
  /** AI 角色联系人（联机发布时取前 5 个生成互动任务——服务端上限） */
  chars: ContactRecord[];
}

/**
 * 统一发布：联机已登录 → 服务端动态（真人好友可见 + AI 互动任务）+ 本地镜像（onlineSyncId，
 * 记忆/互动消息基础设施保留、流内隐藏）；未登录/失败 → 本地动态（AI 互动队列照旧）。
 * 返回实际落点，调用方按需 toast。
 */
export async function publishMomentUnified(args: UnifiedMomentPublishArgs): Promise<'online' | 'local'> {
  const me = useOnline.getState().me;
  const images = args.images ?? [];
  if (!me) {
    const post = addUserMomentPost(args.platform, { userName: args.userName, avatar: args.avatar, content: args.content, images, location: args.location });
    enqueuePostInteractions(args.platform, post.id);
    return 'local';
  }
  try {
    // 服务端上限 3 图（联机动态可见即截 3，两端一致）；本地镜像同口径防流内外不一致
    const onlineImages = images.slice(0, 3);
    const res = await onlineApi.momentPublish({
      text: args.content,
      images: onlineImages,
      inviteAis: args.chars.slice(0, 5).map(snapshotOf),
    });
    addUserMomentPost(args.platform, {
      userName: args.userName,
      avatar: args.avatar,
      content: args.content,
      images: onlineImages,
      location: args.location,
      onlineSyncId: res.moment.id,
    });
    bumpOnlineMoments();
    return 'online';
  } catch {
    const post = addUserMomentPost(args.platform, { userName: args.userName, avatar: args.avatar, content: args.content, images, location: args.location });
    enqueuePostInteractions(args.platform, post.id);
    return 'local';
  }
}
