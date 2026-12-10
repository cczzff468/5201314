/**
 * v136 批次五：联机朋友圈 AI 互动执行器（跑在发布者自己的浏览器上）：
 * 发布动态时选定的 AI 角色 → 服务端建互动任务（SSE/轮询推给自己）→ 本模块：
 *   1. 拉任务详情（动态内容 + AI 快照人设）；
 *   2. 组 system（buildPersonaSystemPrompt 人设七要素）+ 朋友圈场景规则，
 *      要求只输出一行 JSON：{"like": true/false, "comments": ["最多 2 条短评"]};
 *   3. 调 /api/chat（用户自己的 API 配置）→ 宽松解析 JSON（容忍 ```json 围栏/前后杂文）；
 *   4. 提交 aiInteract（点赞 + 1~2 条评论落库，评论带 AI 徽标混进真人评论流）。
 * 输出解析失败 / LLM 空回复 → 任务标记完成（安静跳过，不打扰任何人）。
 */
import { onlineApi } from './api';
import { setMomentTaskHandler, useOnline } from './store';
import type { OnlineCharSnapshot } from './types';
import type { ApiConfig } from '@/lib/ios/store';
import { useSettings } from '@/lib/ios/store';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import type { PersonaSource } from '@/lib/ios/persona';
import { ownerRealName } from '@/lib/ios/contacts-store';

const runState = globalThis as unknown as { __momentAiBusy?: Record<string, boolean> };
const busy = (runState.__momentAiBusy ??= {});

function snapshotToPersona(name: string, s: Partial<OnlineCharSnapshot>): PersonaSource {
  return {
    name,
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

async function callLlm(system: string, user: string): Promise<string> {
  const cfg: ApiConfig = { ...useSettings.getState().apiConfig, temperature: 0.9 };
  const messages = [
    { role: 'system' as const, content: system },
    { role: 'user' as const, content: user },
  ];
  const call = async (extra: Record<string, unknown>): Promise<string> => {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, ...extra }),
      signal: AbortSignal.timeout(60_000),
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

/** 宽松 JSON 提取：```json 围栏 / 前后杂文中的首个 {...} 对象 */
function parseLooseJson(raw: string): { like: boolean; comments: string[] } | null {
  const text = raw.replace(/```json|```/g, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(text.slice(start, end + 1)) as { like?: unknown; comments?: unknown };
    const like = obj.like === true;
    const comments = Array.isArray(obj.comments)
      ? obj.comments.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).map((c) => c.trim().slice(0, 120)).slice(0, 2)
      : [];
    return { like, comments };
  } catch {
    return null;
  }
}

async function runTask(taskId: string, momentId: string): Promise<void> {
  const detail = await onlineApi.momentTask(taskId);
  if (detail.task.momentId !== momentId) return;
  const ownerName = (await ownerRealName().catch(() => '')) || '用户';
  const persona = snapshotToPersona(detail.ai.name, (detail.ai.snapshot ?? {}) as Partial<OnlineCharSnapshot>);
  const moment = detail.moment;

  const system = buildPersonaSystemPrompt(persona, {
    userName: ownerName,
    channel: '联机朋友圈（真人好友圈）',
    afterPersona: momentPromptRule(),
    extraRules: [
      '【朋友圈互动规则】',
      `- ${ownerName} 在联机朋友圈发了一条动态（联机朋友圈的好友是他的网站真人好友，不是你；你以自己的身份来互动）。`,
      `- 你是 ${ownerName} 的 AI 角色好友，现在来看看这条动态，可以点赞、留 1~2 条像真人朋友圈那样口语自然的短评论。`,
      '- 评论口吻：像微信朋友圈评论，短、口语、有性格；不要长篇大论；不要用 emoji 刷屏（最多 1 个）。',
      '- 如果这条动态你实在没话说，comments 给空数组；不想点赞 like 给 false。',
      '- 只输出一行 JSON，不要输出其他任何文字：{"like": true, "comments": ["短评1", "短评2"]}',
    ].filter(Boolean),
  });

  const imgs = Array.isArray(moment.images) ? moment.images.length : 0;
  const userMsg = [
    `${ownerName} 发的动态：`,
    moment.text || '（无文字，仅图片）',
    imgs > 0 ? `（配了 ${imgs} 张图）` : '',
    `发布时间：${new Date(moment.createdAt).toLocaleString('zh-CN')}`,
    `作者昵称：${moment.authorName}`,
  ]
    .filter(Boolean)
    .join('\n');

  let raw = '';
  try {
    raw = await callLlm(system, userMsg);
  } catch {
    raw = '';
  }
  const parsed = raw ? parseLooseJson(raw) : null;
  if (parsed && (parsed.like || parsed.comments.length > 0)) {
    await onlineApi
      .momentAiInteract(taskId, momentId, parsed.like, parsed.comments)
      .catch(() => undefined);
  } else {
    // 解析失败/空回复：任务直接完成（安静跳过）
    await onlineApi.momentAiInteract(taskId, momentId, false, []).catch(() => undefined);
  }
}

/** 输出格式约束（朋友圈评论版：只输出一行 JSON） */
function momentPromptRule(): string {
  return '【输出格式】只输出一行 JSON 对象，字段 like(boolean) 与 comments(字符串数组，最多 2 条，每条一句话)。';
}

let installed = false;

/** 安装朋友圈 AI 互动处理器（OnlineGlobalLayer 挂载时调用一次） */
export function installOnlineMomentAiRunner(): () => void {
  if (installed) return () => undefined;
  installed = true;
  setMomentTaskHandler((task) => {
    if (busy[task.id]) return;
    busy[task.id] = true;
    void runTask(task.id, task.momentId)
      .catch(() => undefined)
      .finally(() => {
        delete busy[task.id];
        void useOnline.getState().refreshAll().catch(() => undefined);
      });
  });
  return () => {
    installed = false;
    setMomentTaskHandler(null);
  };
}
