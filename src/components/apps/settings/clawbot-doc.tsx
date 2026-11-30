'use client';

// ClawBot · 用户使用文档（v2.5.7 机主令整页改版：删「一键部署到 Render」（本站直接用，
// 无需部署）；提示文案重写；整页毛玻璃胶囊 + 蓝色主题）。
// 单页、口语化、每一步都带可点的东西；FAQ 按用户会看到的报错原文命名。

import {
  ArrowUpRight,
  BookOpen,
  Bot,
  CheckCircle2,
  ChevronRight,
  KeyRound,
  QrCode,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';

import {
  CLOUD_CARD_CLS,
  CloudFold,
} from './cloud';
import {
  TONE_GRAY,
  DetailShell,
} from './shared';

/** 外链胶囊按钮（毛玻璃白卡 + 蓝图标芯片 + 蓝调箭头） */
function DocLink({
  href,
  icon,
  label,
  sub,
}: {
  href: string;
  icon: React.ReactNode;
  label: string;
  sub?: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="flex items-center gap-3 rounded-[16px] bg-white/70 px-4 py-3 text-left shadow-[0_2px_8px_rgba(30,111,255,0.05),inset_0_1px_0_rgba(255,255,255,0.7)] ring-1 ring-[#2E7CF6]/[0.10] backdrop-blur-2xl transition-all active:scale-[0.98] active:bg-white/90"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#5EA2FF] to-[#1B6DEF] text-white shadow-[0_3px_9px_rgba(27,109,239,0.28)]">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-zinc-900">{label}</span>
        {sub ? <span className="mt-0.5 block truncate text-[11.5px] text-zinc-500">{sub}</span> : null}
      </span>
      <ArrowUpRight className="h-4 w-4 shrink-0 text-[#1B6DEF]/60" aria-hidden="true" />
    </a>
  );
}

/** 二维码占位（蓝色虚线胶囊卡：真实产品里这里渲染活的扫码二维码） */
function QrPlaceholder({ title, caption }: { title: string; caption: string }) {
  return (
    <div className="flex items-center gap-3.5 rounded-[20px] border border-dashed border-[#2E7CF6]/30 bg-white/50 px-4 py-4 backdrop-blur-xl">
      <span className="grid h-[72px] w-[72px] shrink-0 place-items-center rounded-[16px] bg-[#1B6DEF]/[0.06]">
        <QrCode className="h-10 w-10 text-[#1B6DEF]/40" strokeWidth={1.6} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-zinc-700">{title}</span>
        <span className="mt-1 block text-[11.5px] leading-relaxed text-zinc-400">{caption}</span>
      </span>
    </div>
  );
}

/** 步骤卡（蓝色渐变编号圆徽 + 标题 + 内容；毛玻璃白卡） */
function DocStep({
  n,
  title,
  time,
  children,
}: {
  n: number;
  title: string;
  time?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={CLOUD_CARD_CLS}>
      <div className="flex items-center gap-2.5">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#5EA2FF] to-[#1B6DEF] text-[13px] font-bold text-white shadow-[0_3px_9px_rgba(27,109,239,0.32)]">{n}</span>
        <span className="min-w-0 flex-1 text-[15px] font-semibold text-zinc-900">{title}</span>
        {time ? (
          <span className="shrink-0 rounded-full bg-[#1B6DEF]/[0.07] px-2 py-0.5 text-[10.5px] text-[#1B6DEF]/80">{time}</span>
        ) : null}
      </div>
      <div className="space-y-2.5">{children}</div>
    </section>
  );
}

/**
 * ClawBot 用户使用文档（单页 · v2.5.7 蓝色毛玻璃改版）。
 * 读者：本站用户——领个 AI Key → 连微信 → 连 QQ → 连企业微信，四步接进去。
 * 语言口语化；每一步都放可点的东西（链接 / 按钮 / 二维码占位）；FAQ 按报错原文命名。
 */
export function ClawBotDocPage({ onBack }: { onBack: () => void }) {
  return (
    <DetailShell title="使用文档" onBack={onBack} tone={TONE_GRAY}>
      <div className="space-y-4 pb-2">

        {/* ============ 快速上手（3 分钟） ============ */}
        <section className="relative overflow-hidden rounded-[26px] bg-gradient-to-br from-[#5EA2FF] via-[#2E7CF6] to-[#174FD0] p-4 text-white shadow-[0_14px_38px_rgba(37,109,235,0.35)] ring-1 ring-white/25">
          <div className="pointer-events-none absolute -right-12 -top-16 h-40 w-40 rounded-full bg-white/[0.16] blur-2xl" aria-hidden="true" />
          <div className="pointer-events-none absolute -bottom-20 -left-12 h-36 w-36 rounded-full bg-white/[0.09] blur-2xl" aria-hidden="true" />
          <div className="relative flex items-center gap-2.5">
            <Sparkles className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="text-[17px] font-bold">快速上手（3 分钟）</span>
          </div>
          <p className="relative mt-2 text-[13px] leading-relaxed text-white/90">
            ClawBot 让 TA 住进你的聊天 App：领个 AI Key，把微信 / QQ / 企业微信接进来，
            TA 就能 7×24 在真机上跟你聊。就四步：领 Key → 连微信 → 连 QQ → 连企微。
          </p>
          <p className="relative mt-1.5 text-[12px] leading-relaxed text-white/70">
            不用买服务器、不用写代码——在本站设置里点按钮就行，每一步大概一分钟。
          </p>
        </section>

        {/* ============ 第 1 步 · 准备 AI Key ============ */}
        <DocStep n={1} title="准备 AI Key" time="1 分钟">
          <p className="text-[13px] leading-relaxed text-zinc-600">
            AI 的「脑子」要靠它自己的 Key 来转。去 DeepSeek 开放平台注册个号，
            进后台就能领到免费额度（够聊很久），然后创建一个 API Key 复制好。
          </p>
          <ol className="space-y-1 pl-1 text-[12.5px] leading-relaxed text-zinc-500">
            <li>· 打开 DeepSeek 开放平台，注册 / 登录</li>
            <li>· 进后台「API Keys」→ 创建 Key（顺手把免费额度领了）</li>
            <li>· 点复制，存好——下一步要用它</li>
          </ol>
          <DocLink
            href="https://platform.deepseek.com"
            icon={<KeyRound className="h-4 w-4" aria-hidden="true" />}
            label="打开 DeepSeek 开放平台"
            sub="[DeepSeek 链接] platform.deepseek.com"
          />
          <p className="text-[11.5px] leading-relaxed text-zinc-400">
            拿到 Key 后填进本站 设置 → API 设置（BaseUrl + Key + 模型）。也可以换别家（OpenAI 兼容都行）；
            想让 TA 看得懂图，再在 设置 → 识图模型 里配一个。
          </p>
        </DocStep>

        {/* ============ 第 2 步 · 连接微信 ============ */}
        <DocStep n={2} title="连接微信">
          <p className="text-[13px] leading-relaxed text-zinc-600">
            打开本站 设置 → ClawBot → 微信卡片 → 拿一个<strong className="font-semibold">小号</strong>扫码。
            <span className="text-zinc-500">状态灯变绿就接好了。</span>
          </p>
          <QrPlaceholder
            title="[微信登录二维码占位]"
            caption="ClawBot → 微信卡片 → 去扫码接入，用小号扫这个码登录"
          />
          <button
            type="button"
            onClick={onBack}
            className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[#1B6DEF] py-2.5 text-[13px] font-medium text-white shadow-[0_6px_18px_rgba(27,109,239,0.28)] transition-all active:scale-[0.98] active:bg-[#1560D6]"
          >
            回 ClawBot 去扫码接入
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </DocStep>

        {/* ============ 第 3 步 · 连接 QQ ============ */}
        <DocStep n={3} title="连接 QQ">
          <p className="text-[13px] leading-relaxed text-zinc-600">
            先去 q.qq.com 开放平台建个机器人（个人主体就行），拿到 <strong className="font-semibold">AppID / AppSecret</strong>
            （AppID 是一串纯数字），填进 ClawBot 的 QQ 凭证里点「保存并启动」。群里用要 @机器人，私聊直接说。
          </p>
          <QrPlaceholder
            title="[机器人二维码占位]"
            caption="开放平台 → 机器人管理里生成的加好友二维码，扫它加机器人为好友"
          />
          <p className="text-[11.5px] leading-relaxed text-zinc-400">
            注意：这里填的是 q.qq.com 的机器人凭证，不是企业微信的企业ID / AgentId——
            填错了会一直显示「连接中」或「机器人不存在」。
          </p>
        </DocStep>

        {/* ============ 第 4 步 · 连接企业微信（自建应用） ============ */}
        <DocStep n={4} title="连接企业微信（大号微信也能聊）">
          <p className="text-[13px] leading-relaxed text-zinc-600">
            用<strong className="font-semibold">微信小号</strong>去 work.weixin.qq.com 注册一个企业（名字随便起、不用认证），
            后台「应用管理 → 自建 → 创建应用」建一个应用，然后把 5 个东西填进 ClawBot 的企业微信凭证：
          </p>
          <ul className="space-y-1 pl-1 text-[12.5px] leading-relaxed text-zinc-600">
            <li>· <strong className="font-semibold">企业 ID</strong>：后台「我的企业」页最底下</li>
            <li>· <strong className="font-semibold">AgentId</strong> / <strong className="font-semibold">Secret</strong>：应用详情页</li>
            <li>· <strong className="font-semibold">Token</strong> / <strong className="font-semibold">EncodingAESKey</strong>：应用详情页 → 接收消息 → 设置 API 接收 → 点「随机获取」</li>
          </ul>
          <p className="text-[13px] leading-relaxed text-zinc-600">
            点「保存并启动」后，把弹窗里的<strong className="font-semibold">回调 URL</strong> 和<strong className="font-semibold">可信 IP</strong>
            抄回企微后台（URL 填在同一个「设置 API 接收」页；IP 填在「企业可信 IP」），点保存就通了。
          </p>
          <p className="text-[11.5px] leading-relaxed text-zinc-400">
            提醒：可信 IP 必须和弹窗里显示的完全一致（服务器 IP 变了要重填），不然收得到消息却一条都回不出去
            （卡片会亮「待配可信IP」，点它看详情）。想在常用大号微信里聊：企微后台「我的企业 → 微信插件」
            用大号微信扫「邀请关注」二维码。
          </p>
        </DocStep>

        {/* ============ 常见问题 ============ */}
        <section className="space-y-2">
          <div className="flex items-center gap-2.5 px-1">
            <Bot className="h-4 w-4 shrink-0 text-[#1B6DEF]" aria-hidden="true" />
            <span className="text-[15px] font-semibold text-zinc-900">常见问题</span>
            <span className="text-[11.5px] text-zinc-400">（按你会看到的报错原文排的，点开看答案）</span>
          </div>

          <CloudFold title="Q：操作失败(502)？" testid="doc-faq-502">
            <p className="text-[13px] leading-relaxed text-zinc-600">
              服务临时故障，不是你弄坏了。别狂点，等 10 分钟再试一次就好。
            </p>
          </CloudFold>

          <CloudFold title="Q：微信掉线了？" testid="doc-faq-wx-offline">
            <p className="text-[13px] leading-relaxed text-zinc-600">
              登录态过期属正常现象，微信的登录本来就有有效期。到 ClawBot 重新扫码一次就回来了，
              人设和聊天记忆都还在。
            </p>
          </CloudFold>

          <CloudFold title="Q：AI 报 401 / 余额不足？" testid="doc-faq-401">
            <p className="text-[13px] leading-relaxed text-zinc-600">
              这是 AI Key 的事：要么 Key 复制错了/失效了（401），要么免费额度用完了。
              去 DeepSeek 后台看一眼余额和 Key，换上新的就好。
            </p>
            <div className="mt-2">
              <DocLink
                href="https://platform.deepseek.com"
                icon={<KeyRound className="h-4 w-4" aria-hidden="true" />}
                label="去 DeepSeek 后台检查"
                sub="查余额 / 重新创建 Key"
              />
            </div>
          </CloudFold>

          <CloudFold title="Q：收不到消息 / TA 不回？" testid="doc-faq-no-msg">
            <p className="text-[13px] leading-relaxed text-zinc-600">
              三件事检查一下：① 卡片的状态灯是不是绿的（绿的才在线）；② 橙色灯（待配回调 / 待配可信IP /
              在线（有异常））——点状态灯弹窗看具体原因，多半是企微后台的回调 URL 或可信 IP 还没配好；
              ③ 确认消息是发给机器人本尊的——私聊它、或在群里 @它，给别人发不算。
            </p>
          </CloudFold>

          <CloudFold title="Q：QQ 一直显示「连接中」？" testid="doc-faq-qq-connecting">
            <p className="text-[13px] leading-relaxed text-zinc-600">
              九成是凭证问题：AppID / AppSecret 填错了（比如填成了企业微信的企业ID），
              QQ 官方会返回「机器人不存在」。到 q.qq.com 开放平台 → 机器人管理核对你的
              AppID（一串纯数字）和 Secret，重新填进 QQ 凭证再点「保存并启动」。
            </p>
          </CloudFold>
        </section>

        {/* ============ ⚠️ 重要说明（蓝色毛玻璃） ============ */}
        <section className="relative overflow-hidden rounded-[20px] bg-gradient-to-br from-[#5EA2FF]/[0.10] to-[#1B6DEF]/[0.06] p-4 ring-1 ring-[#2E7CF6]/15 backdrop-blur-2xl">
          <div className="pointer-events-none absolute inset-x-8 top-0 h-12 rounded-b-[32px] bg-white/40" aria-hidden="true" />
          <div className="relative flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 text-[#1B6DEF]" aria-hidden="true" />
            <span className="text-[15px] font-semibold text-zinc-900">⚠️ 重要说明</span>
          </div>
          <ul className="relative mt-2.5 space-y-2.5">
            <li className="flex gap-2 text-[12.5px] leading-relaxed text-zinc-700">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1B6DEF]" aria-hidden="true" />
              <span>
                <strong className="font-semibold">微信接入走官方开放方案</strong>
                （官方 Bot 接口）。请用小号登录接入，别拿常用主号冒险——账号始终在你自己手里。
              </span>
            </li>
            <li className="flex gap-2 text-[12.5px] leading-relaxed text-zinc-700">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1B6DEF]" aria-hidden="true" />
              <span>
                AI <strong className="font-semibold">只能看到「发给它」的消息</strong>
                （你和它的对话、发给它的图）。你微信/QQ 里的其他聊天记录、通讯录、文件，它一概看不到。
              </span>
            </li>
            <li className="flex gap-2 text-[12.5px] leading-relaxed text-zinc-700">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1B6DEF]" aria-hidden="true" />
              <span>
                <strong className="font-semibold">聊天记录只存在你自己的数据里</strong>
                。使用请遵守微信/QQ 平台条款，账号使用风险自担；AI 生成内容仅供陪伴娱乐，别当真。
              </span>
            </li>
          </ul>
        </section>

        {/* ============ 底部：回 ClawBot ============ */}
        <button
          type="button"
          onClick={onBack}
          data-testid="clawbot-doc-back"
          className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[#1B6DEF] py-3 text-[13.5px] font-medium text-white shadow-[0_8px_24px_rgba(27,109,239,0.32)] transition-all active:scale-[0.98] active:bg-[#1560D6]"
        >
          <BookOpen className="h-4 w-4" aria-hidden="true" />
          都看完了，回 ClawBot 干活
        </button>
        <p className="pb-1 text-center text-[11px] text-zinc-400">
          ClawBot · 真机聊天接入 · 使用文档 v2
        </p>
      </div>
    </DetailShell>
  );
}
