'use client';

// ClawBot · 用户使用文档（v2.5.3 机主令：单页、口语化、每一步都带可点的东西）。
// 写给「一键部署产品」的最终用户：部署到自己的 Render 云端 → 接入微信/QQ → AI 7×24 自动回复。
// 链接/按钮/二维码按机主要求留占位（DeepSeek 链接 / Render 部署按钮 / 微信登录二维码 / 机器人二维码）。

import {
  ArrowUpRight,
  BookOpen,
  Bot,
  CheckCircle2,
  ChevronRight,
  KeyRound,
  QrCode,
  Rocket,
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

/** 外链胶囊按钮（占位链接：真实产品里指向自家控制台/开放平台） */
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
      className="flex items-center gap-3 rounded-[16px] bg-white/70 px-4 py-3 text-left shadow-[0_2px_8px_rgba(24,24,27,0.04),inset_0_1px_0_rgba(255,255,255,0.6)] ring-1 ring-black/[0.05] backdrop-blur-2xl transition-all active:scale-[0.98] active:bg-white/90"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-black/[0.05] text-zinc-700">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-zinc-900">{label}</span>
        {sub ? <span className="mt-0.5 block truncate text-[11.5px] text-zinc-500">{sub}</span> : null}
      </span>
      <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
    </a>
  );
}

/** 主行动按钮（一键部署那种大黑胶囊） */
function DocPrimaryButton({ href, label, sub }: { href: string; label: string; sub?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="flex items-center justify-center gap-2 rounded-full bg-zinc-900 px-5 py-3.5 text-[15px] font-medium text-white shadow-[0_6px_20px_rgba(17,24,39,0.18)] transition-all active:scale-[0.98] active:bg-zinc-800"
    >
      <Rocket className="h-4 w-4" aria-hidden="true" />
      <span className="flex flex-col items-center leading-tight">
        {label}
        {sub ? <span className="text-[10.5px] font-normal text-zinc-400">{sub}</span> : null}
      </span>
    </a>
  );
}

/** 二维码占位（虚线胶囊卡：真实产品里这里渲染活的扫码二维码） */
function QrPlaceholder({ title, caption }: { title: string; caption: string }) {
  return (
    <div className="flex items-center gap-3.5 rounded-[20px] border border-dashed border-zinc-300/90 bg-white/50 px-4 py-4 backdrop-blur-xl">
      <span className="grid h-[72px] w-[72px] shrink-0 place-items-center rounded-[16px] bg-black/[0.04]">
        <QrCode className="h-10 w-10 text-zinc-300" strokeWidth={1.6} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-zinc-700">{title}</span>
        <span className="mt-1 block text-[11.5px] leading-relaxed text-zinc-400">{caption}</span>
      </span>
    </div>
  );
}

/** 步骤卡（编号圆徽 + 标题 + 内容；每一步都带可点的东西） */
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
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-zinc-900 text-[13px] font-bold text-white">{n}</span>
        <span className="min-w-0 flex-1 text-[15px] font-semibold text-zinc-900">{title}</span>
        {time ? (
          <span className="shrink-0 rounded-full bg-black/[0.05] px-2 py-0.5 text-[10.5px] text-zinc-500">{time}</span>
        ) : null}
      </div>
      <div className="space-y-2.5">{children}</div>
    </section>
  );
}

/**
 * ClawBot 用户使用文档（单页）。
 * 读者：刚拿到产品的最终用户——「AI 助手一键部署（Render 云端）+ 微信/QQ 自动回复」。
 * 语言口语化；每一步都放可点的东西（链接 / 按钮 / 二维码占位）；FAQ 按用户会看到的报错原文命名。
 */
export function ClawBotDocPage({ onBack }: { onBack: () => void }) {
  return (
    <DetailShell title="使用文档" onBack={onBack} tone={TONE_GRAY}>
      <div className="space-y-4 pb-2">

        {/* ============ 快速上手（3 分钟） ============ */}
        <section className={CLOUD_CARD_CLS}>
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-5 w-5 shrink-0 text-zinc-400" aria-hidden="true" />
            <span className="text-[17px] font-bold text-zinc-900">快速上手（3 分钟）</span>
          </div>
          <p className="text-[13px] leading-relaxed text-zinc-500">
            ClawBot 是个 AI 助手一键部署产品：点一下，部署到你自己的 Render 云端，接上微信/QQ，
            TA 就能 7×24 帮你自动回消息。就四步：领个 AI Key → 一键部署 → 连微信 → 连 QQ。
          </p>
          <p className="text-[12px] leading-relaxed text-zinc-400">
            不用买服务器、不用写代码——全程点按钮就行。每一步大概一分钟。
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
            <li>· 点复制，存好——下一步部署要填它</li>
          </ol>
          <DocLink
            href="https://platform.deepseek.com"
            icon={<KeyRound className="h-4 w-4" aria-hidden="true" />}
            label="打开 DeepSeek 开放平台"
            sub="[DeepSeek 链接] platform.deepseek.com"
          />
          <p className="text-[11.5px] leading-relaxed text-zinc-400">
            也可以换别家（OpenAI 兼容都行），在产品的 设置 → API 设置 里填 BaseUrl + Key 就行。
          </p>
        </DocStep>

        {/* ============ 第 2 步 · 一键部署 ============ */}
        <DocStep n={2} title="一键部署到 Render" time="1 分钟">
          <p className="text-[13px] leading-relaxed text-zinc-600">
            点下面这个大按钮，部署到你的 Render 账号（免费套餐就够跑）。部署完它会给你一个
            网址——那个就是你自己的实例，收藏好。
          </p>
          <DocPrimaryButton
            href="https://render.com"
            label="一键部署到 Render"
            sub="[Render 部署按钮占位]"
          />
          <p className="text-[11.5px] leading-relaxed text-zinc-400">
            部署时按提示填上一步复制的 AI Key。免费实例闲置会休眠，几天没人聊就冷启动慢一点，正常。
          </p>
        </DocStep>

        {/* ============ 第 3 步 · 连接微信 ============ */}
        <DocStep n={3} title="连接微信">
          <p className="text-[13px] leading-relaxed text-zinc-600">
            打开你自己实例的网址 → 点「微信接入」→ 拿一个<strong className="font-semibold">小号</strong>扫码。
            <span className="text-zinc-500">状态灯变绿就接好了。</span>
          </p>
          <QrPlaceholder
            title="[微信登录二维码占位]"
            caption="部署后在实例网址 → 微信接入里，用小号扫这个码登录"
          />
          <button
            type="button"
            onClick={onBack}
            className="flex w-full items-center justify-center gap-1.5 rounded-full bg-emerald-500/[0.1] py-2.5 text-[13px] font-medium text-emerald-700 transition-all active:scale-[0.98]"
          >
            回 ClawBot 去扫码接入
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </DocStep>

        {/* ============ 第 4 步 · 连接 QQ ============ */}
        <DocStep n={4} title="连接 QQ">
          <p className="text-[13px] leading-relaxed text-zinc-600">
            扫下面这个码加机器人为好友，然后直接给机器人发条消息——它会回你，就通了。
          </p>
          <QrPlaceholder
            title="[机器人二维码占位]"
            caption="控制台 → QQ 通道里生成的加好友二维码，扫它加机器人为好友"
          />
          <p className="text-[11.5px] leading-relaxed text-zinc-400">
            QQ 官方要求先去 q.qq.com 开放平台建个机器人（个人主体就行），拿到 AppID/AppSecret 填进控制台。
            群里用要 @机器人，私聊直接说。
          </p>
        </DocStep>

        {/* ============ 第 5 步 · 连接企业微信（自建应用） ============ */}
        <DocStep n={5} title="连接企业微信（大号微信也能聊）">
          <p className="text-[13px] leading-relaxed text-zinc-600">
            用<strong className="font-semibold">微信小号</strong>去 work.weixin.qq.com 注册一个企业（名字随便起、不用认证），
            后台「应用管理 → 自建 → 创建应用」建一个应用，然后把 5 个东西填进控制台的企业微信卡片：
          </p>
          <ul className="space-y-1 pl-1 text-[12.5px] leading-relaxed text-zinc-600">
            <li>· <strong className="font-semibold">企业 ID</strong>：后台「我的企业」页最底下</li>
            <li>· <strong className="font-semibold">AgentId</strong> / <strong className="font-semibold">Secret</strong>：应用详情页</li>
            <li>· <strong className="font-semibold">Token</strong> / <strong className="font-semibold">EncodingAESKey</strong>：应用详情页 → 接收消息 → 设置 API 接收 → 点「随机获取」</li>
          </ul>
          <p className="text-[13px] leading-relaxed text-zinc-600">
            点「启动」后，把卡片里的<strong className="font-semibold">回调 URL</strong> 和<strong className="font-semibold">可信 IP</strong>
            抄回企微后台（URL 填在同一个「设置 API 接收」页；IP 填在「企业可信 IP」），点保存就通了。
          </p>
          <p className="text-[11.5px] leading-relaxed text-zinc-400">
            想在常用大号微信里聊：企微后台「我的企业 → 微信插件」用大号微信扫「邀请关注」二维码，
            之后 TA 的消息直接出现在你大号微信里。
          </p>
        </DocStep>

        {/* ============ 常见问题 ============ */}
        <section className="space-y-2">
          <div className="flex items-center gap-2.5 px-1">
            <Bot className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
            <span className="text-[15px] font-semibold text-zinc-900">常见问题</span>
            <span className="text-[11.5px] text-zinc-400">（按你会看到的报错原文排的，点开看答案）</span>
          </div>

          <CloudFold title="Q：操作失败(502)？" testid="doc-faq-502">
            <p className="text-[13px] leading-relaxed text-zinc-600">
              平台部署临时故障，不是你弄坏了。别狂点，等 10 分钟再试一次就好。
              还不行就重新部署一遍，数据不会丢。
            </p>
          </CloudFold>

          <CloudFold title="Q：微信掉线了？" testid="doc-faq-wx-offline">
            <p className="text-[13px] leading-relaxed text-zinc-600">
              登录态过期属正常现象，微信的登录本来就有有效期。到控制台重新扫码一次就回来了，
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

          <CloudFold title="Q：收不到消息？" testid="doc-faq-no-msg">
            <p className="text-[13px] leading-relaxed text-zinc-600">
              两件事检查一下：① 控制台里通道的状态灯是不是绿的（绿的才在线）；② 确认消息是发给机器人
              本尊的——私聊它、或在群里 @它，给别人发不算。
            </p>
          </CloudFold>
        </section>

        {/* ============ ⚠️ 重要说明 ============ */}
        <section className="rounded-[16px] border border-amber-500/20 bg-amber-50/[0.6] p-4 backdrop-blur-xl">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <span className="text-[15px] font-semibold text-amber-800">⚠️ 重要说明</span>
          </div>
          <ul className="mt-2.5 space-y-2.5">
            <li className="flex gap-2 text-[12.5px] leading-relaxed text-amber-900/80">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />
              <span>
                <strong className="font-semibold">微信接入走官方开放方案</strong>
                （官方 Bot 接口）。请用小号登录接入，别拿常用主号冒险——账号始终在你自己手里。
              </span>
            </li>
            <li className="flex gap-2 text-[12.5px] leading-relaxed text-amber-900/80">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />
              <span>
                AI <strong className="font-semibold">只能看到「发给它」的消息</strong>
                （你和它的对话、发给它的图）。你微信/QQ 里的其他聊天记录、通讯录、文件，它一概看不到。
              </span>
            </li>
            <li className="flex gap-2 text-[12.5px] leading-relaxed text-amber-900/80">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />
              <span>
                <strong className="font-semibold">数据只存在你自己的实例里</strong>
                （你部署的云端，不经第三方）。使用请遵守微信/QQ 平台条款，账号使用风险自担；
                AI 生成内容仅供陪伴娱乐，别当真。
              </span>
            </li>
          </ul>
        </section>

        {/* ============ 底部：回 ClawBot ============ */}
        <button
          type="button"
          onClick={onBack}
          data-testid="clawbot-doc-back"
          className="flex w-full items-center justify-center gap-1.5 rounded-full bg-white/70 py-3 text-[13.5px] font-medium text-zinc-700 shadow-[0_3px_10px_rgba(17,24,39,0.06)] ring-1 ring-black/[0.05] backdrop-blur-2xl transition-all active:scale-[0.98]"
        >
          <BookOpen className="h-4 w-4" aria-hidden="true" />
          都看完了，回 ClawBot 干活
        </button>
        <p className="pb-1 text-center text-[11px] text-zinc-400">
          ClawBot · AI 助手一键部署产品 · 使用文档 v1
        </p>
      </div>
    </DetailShell>
  );
}
