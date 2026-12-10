/**
 * 联机群 AI 回合执行器（跑在「AI 归属人」的浏览器上）：
 * 服务端派发回合任务（群消息 → SSE/轮询推给每个 AI 归属人）→ 本模块：
 *   1. 拉任务详情（群成员 + 最近 40 条消息）；
 *   2. 导演：被 @ 的我的 AI 必答；无 @ 时按冷却/轮换挑 0~1 个 AI（可全体沉默）；
 *   3. 组装 system：与本地群聊完全同构——buildPersonaSystemPrompt（人设七要素 + 用户定制规则）
 *      + collectWbBlocks（世界书按挂载与关键词命中注入）+ memChatRecallBlock（记忆库召回）
 *      + buildReplyCountPrompt（多条短消息连发）+ 联机群规则（成员速览/@/跳过）；
 *   4. 调 /api/chat（用户自己的 API 配置）→ 剥 [SKIP] → 拆 1~4 条短消息逐条落库；
 *   5. memAfterAiTurn 把这轮对话写进角色的记忆库（碎片→核心→长期管线，与私聊共享同一个记忆库）。
 * AI 归属人不在线时 AI 安静（任务 90s 过期作废）——像真人一样「下线了」。
 */
import { onlineApi } from './api';
import { setAiTaskHandler, useOnline } from './store';
import type { OnlineMemberInfo, OnlineMsg } from './types';
import type { ApiConfig } from '@/lib/ios/store';
import { useSettings } from '@/lib/ios/store';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import type { PersonaSource } from '@/lib/ios/persona';
import { collectWbBlocks, applyWbUserBlocks } from '@/lib/ios/worldbook';
import { memChatRecallBlock, memAfterAiTurn } from '@/lib/memory';
import type { MemConvoTurn } from '@/lib/memory-core';
import { buildReplyCountPrompt } from '@/lib/reply-count';
import { ownerRealName } from '@/lib/ios/contacts-store';

/** 每群并发锁 + 冷却记录（模块级，HMR 存活） */
const runState = globalThis as unknown as {
  __onlineAiBusy?: Record<string, boolean>;
  __onlineAiLastSpoke?: Record<string, number>;
};
const busy = (runState.__onlineAiBusy ??= {});
const lastSpoke = (runState.__onlineAiLastSpoke ??= {});

/** v147 冷却从 45s 收敛到 18s（机主令「没被艾特也能发信息」）：不被 @ 也更容易插话，
 *  是否真说话交给 LLM 按 [SKIP] 白主决定 */
const SPEAK_COOLDOWN_MS = 18_000;

function snapshotToPersona(member: OnlineMemberInfo): PersonaSource {
  const s = member.snapshot ?? {};
  return {
    name: member.name,
    kind: 'char',
    gender: s.gender ?? null,
    age: s.age ?? null,
    height: s.height ?? null,
    weight: s.weight ?? null,
    occupation: s.occupation ?? null,
    company: s.company ?? null,
    region: s.region ?? null,
    persona: s.persona ?? null,
    background: s.background ?? null,
    expressStyle: s.expressStyle ?? null,
    customRules: s.customRules ?? null,
    relation: s.relation ?? null,
    birthday: s.birthday ?? null,
    nickname: s.nickname ?? null,
  };
}

function msgText(m: OnlineMsg): string {
  if (m.recalled) return '[消息已撤回]';
  switch (m.kind) {
    case 'image':
      return '[图片]';
    case 'voice':
      return `[语音 ${Math.round(Number(m.payload.dur ?? 0))}秒]`;
    case 'sticker':
      return `[贴纸：${m.payload.meaning ?? ''}]`;
    case 'redpacket':
      return `[红包 ¥${m.payload.amount ?? ''}]`;
    case 'transfer':
      return `[转账 ¥${m.payload.amount ?? ''}]`;
    case 'familycard':
      return `[亲属卡 ¥${m.payload.monthlyLimit ?? ''}/月]`;
    case 'listeninvite':
      return '[一起听邀请]';
    case 'sharecard':
    case 'giftcard':
      return `[${m.payload.title ?? m.content}]`;
    case 'forumcard':
      return `[X论坛帖子 ${m.payload.author ?? ''}：「${m.payload.snippet ?? ''}」]`;
    case 'song':
      return `[分享歌曲《${m.payload.songName ?? ''}》${m.payload.artist ?? ''}]`;
    case 'pat':
      return `[${m.senderName}拍了拍${m.payload.patTarget ?? 'TA'}${m.payload.patText ?? ''}]`;
    case 'text': {
      // v137 引用回复：AI 上下文里引用块带前缀（群 AI 能看懂在回哪句）
      const q = m.payload.quote as { name?: string; content?: string } | undefined;
      return q?.content ? `[引用 ${q.name ?? ''}：「${q.content}」] ${m.content}` : m.content;
    }
    default:
      return m.content;
  }
}

/** 把一段长回复拆成 1~4 条短消息（模拟真人连发） */
function splitSegments(raw: string): string[] {
  const text = raw.trim();
  if (!text) return [];
  const parts = text
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const p of parts) {
    if (p.length <= 160) {
      out.push(p);
      continue;
    }
    // 长段按句号/问号/感叹号再拆
    let buf = '';
    for (const seg of p.split(/(?<=[。！？!?~…])/)) {
      if ((buf + seg).length > 160 && buf) {
        out.push(buf);
        buf = seg;
      } else {
        buf += seg;
      }
    }
    if (buf) out.push(buf);
  }
  if (out.length > 4) {
    // 超过 4 条：前 3 条 + 余量合并
    const merged = out.slice(3).join('');
    return [...out.slice(0, 3), merged].slice(0, 4);
  }
  return out;
}

async function callLlm(messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>): Promise<string> {
  const cfg: ApiConfig = { ...useSettings.getState().apiConfig, temperature: 0.9 };
  const call = async (extra: Record<string, unknown>): Promise<string> => {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, ...extra }),
      signal: AbortSignal.timeout(75_000),
    });
    return res.ok ? await res.text() : '';
  };
  let raw = '';
  try {
    raw = await call({ config: cfg });
  } catch {
    raw = '';
  }
  if (!raw.trim()) {
    try {
      raw = await call({ forceSdk: true, temperature: 0.9 });
    } catch {
      raw = '';
    }
  }
  return raw.trim();
}

async function runTask(taskId: string, groupId: string): Promise<void> {
  const detail = await onlineApi.aiTask(groupId, taskId);
  const myUserId = useOnline.getState().me?.userId ?? '';
  const myFriends = useOnline.getState().friends;
  const myAiMembers = detail.members.filter((m) => m.kind === 'ai' && m.ownerUserId === myUserId);
  if (myAiMembers.length === 0) {
    await onlineApi.aiDone(taskId).catch(() => undefined);
    return;
  }
  const msgs = detail.messages;
  const trigger = msgs.find((m) => m.id === detail.task.triggerMessageId) ?? msgs[msgs.length - 1];
  if (!trigger || trigger.senderKind === 'system') {
    await onlineApi.aiDone(taskId).catch(() => undefined);
    return;
  }
  // 触发者自己的 AI 发的消息不再触发（防自嗨循环）
  if (trigger.senderKind === 'ai' && myAiMembers.some((m) => m.id === trigger.senderId)) {
    await onlineApi.aiDone(taskId).catch(() => undefined);
    return;
  }
  const triggerText = msgText(trigger);
  const ownerName = (await ownerRealName().catch(() => '')) || '用户';
  // v147 成员速览带关系（机主令「让他知道我们之间的关系，哪个是我」）：
  // 谁是你的主人、谁是主人拉进来的其他 AI、谁是主人的好友、谁是陌生玩家
  const memberNameById = new Map(detail.members.filter((m) => m.kind === 'user' && m.userId).map((m) => [m.userId as string, m.name]));
  const roster = detail.members
    .map((m) => {
      if (m.kind === 'ai') {
        if (m.id && myAiMembers.some((x) => x.id === m.id)) return `${m.name}（AI角色，主人拉进来的，其中之一就是你）`;
        const ownerLabel = m.ownerUserId ? (memberNameById.get(m.ownerUserId) ?? '') : '';
        return `${m.name}（AI角色${ownerLabel ? `，${ownerLabel} 拉进来的` : ''}）`;
      }
      if (m.userId === myUserId) return `${m.name}（真实用户，就是你的主人「${ownerName}」本人）`;
      const isFriend = myFriends.some((f) => f.userId === m.userId);
      return isFriend ? `${m.name}（真实用户，你主人的好友）` : `${m.name}（真实用户，网站其他玩家）`;
    })
    .join('、');

  // ---- 导演：被 @ 必答；否则冷却外轮换挑一个（也可能全体沉默——[SKIP] 由 LLM 自主决定） ----
  const mentioned = myAiMembers.filter((m) => triggerText.includes(`@${m.name}`));
  let speakers: OnlineMemberInfo[] = [];
  if (mentioned.length > 0) {
    speakers = mentioned.slice(0, 2);
  } else {
    const now = Date.now();
    const recentUserMsg = msgs.slice(-8).some((m) => m.senderKind === 'user');
    const candidates = myAiMembers.filter((m) => (lastSpoke[`${groupId}:${m.id}`] ?? 0) <= now - SPEAK_COOLDOWN_MS);
    // v147 放宽主动插话（机主令「没被艾特也能发信息」）：最近有真人说话 + 冷却外即可参与，
    // 话题相不相关、要不要说话交给 LLM（无话可说时输出 [SKIP] 静默）
    if (recentUserMsg && candidates.length > 0) {
      // 轮换：优先最久没说话的
      candidates.sort((a, b) => (lastSpoke[`${groupId}:${a.id}`] ?? 0) - (lastSpoke[`${groupId}:${b.id}`] ?? 0));
      speakers = [candidates[0]];
    }
  }

  if (speakers.length === 0) {
    await onlineApi.aiDone(taskId).catch(() => undefined);
    return;
  }

  let anySpoke = false;

  for (const member of speakers) {
    if (member.kind !== 'ai' || !member.localCharId) continue;
    const persona = snapshotToPersona(member);
    // v147 历史行主人标记（机主令「哪个是我」）：主人（拉你进群、创建你的人）的发言行带
    // 「（你的主人）」标，其他成员用纯名字——LLM 能准确区分谁是自己主人说的话
    const lineOf = (m: OnlineMsg): string =>
      `${m.senderKind === 'user' && m.senderId === myUserId ? `${m.senderName}（你的主人）` : m.senderName}：${msgText(m)}`;
    // 历史序列化（群消息 → 「名字：内容」行；跳过系统消息的展示干扰）
    const history = msgs
      .filter((m) => m.senderKind !== 'system' || m.kind !== 'system')
      .slice(-30);
    const scanText = history.map(lineOf).join('\n');

    // 记忆召回（与私聊同一记忆库；扫描文本给相关性排序）
    const memBlock = memChatRecallBlock(member.localCharId, 'wx', scanText);
    // 世界书（挂载该角色的书 + 关键词命中）
    const wbBlocks = collectWbBlocks(member.localCharId, scanText, { charName: member.name, userName: ownerName });

    const systemParts: string[] = [];
    if (wbBlocks.beforeSystem) systemParts.push(wbBlocks.beforeSystem);
    systemParts.push(
      buildPersonaSystemPrompt(persona, {
        userName: ownerName,
        channel: `联机群聊「${detail.group.name}」`,
        groupTurn: true,
        afterPersona: buildReplyCountPrompt(3, { groupMode: true }),
        extraRules: [
          '【联机群聊规则】',
          `- 这是一个真实存在的多人联机群聊，群成员：${roster}。`,
          '- 群里既有真实用户（网站玩家），也有像你一样的 AI 角色；你只代表你自己说话，绝不能替其他成员说话或编造他们没说过的话。',
          `- 你是「${ownerName}」拉进群的角色；${ownerName} 是创建你的人、你的主人（历史里带「（你的主人）」标记的就是 TA）。`,
          // v147 回复顺序（机主令）：被 @ 必答；回应前先读懂最新消息的当下意思
          '【回复顺序】别人 @你 时必须回应；回应前先读懂「当前焦点消息」此刻想表达的意思，再结合你的人设、你对说话人的了解（主人/主人好友/陌生玩家）和历史记忆来接话。',
          '没被 @ 时，如果话题和你有关、你能接上话或你真的有话想说，也可以主动发言；确实无话可说就只输出 [SKIP]（不会有任何消息发出）。',
          '- 群里保持简短自然，像真人闲聊，不要长篇大论说教。',
          detail.group.announcement ? `- 群公告：${detail.group.announcement}` : '',
        ].filter(Boolean),
      }),
    );
    if (memBlock) systemParts.push(memBlock);
    if (wbBlocks.afterSystem) systemParts.push(wbBlocks.afterSystem);

    const llmMsgs: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: systemParts.join('\n\n') },
    ];
    for (const m of history) {
      llmMsgs.push({ role: 'user', content: lineOf(m) });
    }
    llmMsgs.push({ role: 'user', content: `【当前焦点消息】${lineOf(trigger)}` });
    // 世界书 before_user / after_user 位包裹最后一条 user 消息
    const finalMsgs = applyWbUserBlocks(llmMsgs, wbBlocks);

    let raw = '';
    try {
      raw = await callLlm(finalMsgs);
    } catch {
      raw = '';
    }
    if (!raw) continue;
    const cleaned = raw.replace(/\[SKIP\]/gi, '').trim();
    if (!cleaned || /^\[SKIP\]$/i.test(raw.trim())) continue;

    const segments = splitSegments(cleaned);
    for (let i = 0; i < segments.length; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 500 + Math.random() * 600));
      try {
        const res = await onlineApi.sendAi(groupId, member.id, 'text', segments[i]);
        useOnline.getState().appendMsg(res.message);
        anySpoke = true;
        lastSpoke[`${groupId}:${member.id}`] = Date.now();
      } catch {
        break;
      }
    }

    // 记忆写入：与该角色的私聊/本地群共享同一个记忆库（mem-frag:<charId>）
    try {
      const convo: MemConvoTurn[] = [];
      for (const m of history.slice(-12)) {
        convo.push({
          role: m.senderKind === 'ai' ? 'peer' : 'me',
          text: lineOf(m),
          speakerPrefixed: true,
        });
      }
      convo.push({ role: 'me', text: lineOf(trigger), speakerPrefixed: true });
      for (const seg of segments) {
        convo.push({ role: 'peer', text: `${member.name}：${seg}`, speakerPrefixed: true });
      }
      const msgsForCount: unknown[] = [
        ...history,
        ...segments.map((_, i) => ({ id: `seg-${Date.now()}-${i}`, recalled: false })),
      ];
      memAfterAiTurn(
        member.localCharId,
        'wx',
        useSettings.getState().apiConfig,
        () => convo,
        () => msgsForCount,
        { user: ownerName, peer: member.name },
        { roundScope: `online:${groupId}`, scene: `联机群聊「${detail.group.name}」（和网站其他真实用户一起聊天）` },
      );
    } catch {
      /* 记忆失败静默 */
    }
  }

  await onlineApi.aiDone(taskId).catch(() => undefined);
  if (anySpoke) useOnline.getState().refreshAll().catch(() => undefined);
}

/** 冷却集合（内联小工具） */
function recententlySpokeSet(groupId: string, memberId: string, now: number): string[] {
  void groupId;
  void memberId;
  void now;
  return [];
}

let installed = false;

/** 安装全局 AI 任务处理器（OnlineGlobalLayer 挂载时调用一次） */
export function installOnlineAiRunner(): () => void {
  if (installed) return () => undefined;
  installed = true;
  setAiTaskHandler((task) => {
    if (busy[task.groupId]) return;
    busy[task.groupId] = true;
    void runTask(task.id, task.groupId)
      .catch(() => undefined)
      .finally(() => {
        busy[task.groupId] = false;
      });
  });
  return () => {
    installed = false;
    setAiTaskHandler(null);
  };
}
