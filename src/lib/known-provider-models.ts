/**
 * v4.9.21 机主令专项：填写讯飞星辰 MaaS 地址（https://maas-api.cn-huabei-1.xf-yun.com/v2）
 * 后拉取模型提示「该 API 未提供模型列表接口，不影响聊天使用；请在模型输入框直接
 * 手动填写模型名」——该类服务商确实不开放 /models 接口，但官方文档写明了可用模型
 * 名。本表把「文档里的常用模型」内置：模型列表拉取不到时按域名匹配给出候选清单
 * （模型面板直接点选），不用再去翻文档手抄。
 *
 * 数据来源（官方文档快照，2026-12）：
 * - 讯飞星辰 MaaS · Coding Plan 使用文档（modelId 清单：xsparkx2 / xopglm52 /
 *   xopdeepseekv4pro / xopkimik26 / xopqwen36v35b 等；maas-api 与 maas-coding-api
 *   共用同一套 modelId 命名）；
 * - 星辰 MaaS 免费模型（xopqwen36v35b 等在 maas-api /v2 常规推理端点可直接调用）；
 * - Spark SDK 接入文档（general / generalv3.5 / 4.0Ultra / xdeepseekv3 / xdeepseekr1
 *   走 spark-api 系端点；xdeepseek* 需在星辰 MaaS 平台绑定 appid 开通）。
 *
 * 仅供点选参考：不同订阅/部署可见的模型不同，选错会在聊天时报「模型不存在」——
 * 换一个或去平台控制台核对即可（hint 文案里已说明）。
 */

/** 已知「无模型列表接口」服务商的常用模型清单 */
export interface KnownProviderModels {
  /** 服务商显示名（hint 文案用） */
  name: string;
  /** 官方文档列出的常用模型 id（展示时排序） */
  models: string[];
  /** 附加说明（拼进 hint） */
  note?: string;
}

/** 讯飞星辰 MaaS（maas-api / maas-coding-api：OpenAI 兼容端点，无 /models 接口）
 *  常用 modelId——与官方 Coding Plan 文档 + MaaS 免费模型公告一致 */
const XF_MAAS_MODELS: string[] = [
  // 星火系
  'xsparkx2agent',
  'xsparkx2',
  'xsparkx2flash',
  // GLM 系
  'xopglm52',
  'xopglm51',
  'xopglm5',
  'xopglmv47flash',
  // DeepSeek 系
  'xopdeepseekv4pro',
  'xopdeepseekv4flash',
  'xopdeepseekv32',
  'xdeepseekv3',
  'xdeepseekr1',
  // Kimi 系
  'xopkimik26',
  'xopkimik25',
  'xopkimi27code',
  // MiniMax
  'xminimaxm25',
  // Qwen 系
  'xopqwen36v35b',
  'xopqwen35397b',
  'xopqwen35v35b',
  'xop3qwencodernext',
  // Coding Plan 统一入口
  'auto',
  'astron-code-latest',
];

/** 讯飞星火 OpenAI 兼容端点（spark-api-open.xf-yun.com/v1/chat/completions）
 *  model 名 = Spark SDK 的 domain 取值（按开通版本选择） */
const XF_SPARK_MODELS: string[] = [
  'general',
  'generalv3',
  'generalv3.5',
  '4.0Ultra',
  'pro-128k',
  'max-32k',
  'xdeepseekv3',
  'xdeepseekr1',
];

/**
 * 按 API 地址域名匹配已知服务商（大小写不敏感；匹配不到返回 null）。
 * 兼容用户填 /v2、/v2/chat/completions、/v1 等任意路径后缀——只看 hostname。
 */
export function lookupKnownProviderModels(baseUrl: string): KnownProviderModels | null {
  let host = '';
  try {
    host = new URL(baseUrl.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host) return null;

  // 讯飞星辰 MaaS：maas-api.cn-huabei-1.xf-yun.com / maas-coding-api.cn-huabei-1.xf-yun.com
  if (host.endsWith('.xf-yun.com') && host.includes('maas')) {
    return {
      name: '讯飞星辰 MaaS',
      models: XF_MAAS_MODELS,
      note: '具体可用型号以你在星辰 MaaS 平台的订阅/部署为准',
    };
  }
  // 讯飞星火 OpenAI 兼容端点：spark-api-open.xf-yun.com
  if (host.endsWith('.xf-yun.com') && host.startsWith('spark-api')) {
    return {
      name: '讯飞星火',
      models: XF_SPARK_MODELS,
      note: '按开通的版本选择；xdeepseek 系需在星辰 MaaS 平台绑定 appid 开通',
    };
  }
  return null;
}

/** 已知服务商的降级说明文案（模型面板已给出候选清单时的 hint） */
export function knownProviderHint(p: KnownProviderModels): string {
  return `该 API（${p.name}）未提供模型列表接口；已展示官方文档中的常用模型${
    p.note ? `（${p.note}）` : ''
  }，点选填入或直接手动输入均可。`;
}
