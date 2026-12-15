/**
 * 隐私黑名单公共常量（v7 sense-refactor 抽叶子模块）。
 *
 * 背景：DEFAULT_BLACKLIST 原先只存在于 app-awareness.ts——contact-sense.ts 需要
 * 同一份做「全局基线」直读（localStorage 缺省时的回落），但 app-awareness 静态依赖
 * contact-sense（注入块读联系人档位），反向 import 会成环。抽成叶子模块两处共享，
 * 单一事实源，永不漂移。
 */

/**
 * 默认黑名单（出厂基线）：银行/支付/政务/系统工具类。
 * 机主令（v7 内容分级口径）：这些应用默认只记录「打开了什么应用」，AI 绝不读取
 * 其屏幕内容；用户可在各联系人的聊天设置里增删（黑名单长按删除）。
 * 包名为常用渠道包名（启发式清单，个别渠道/马甲包可能有出入，机主可自行补充）。
 */
export const DEFAULT_BLACKLIST: string[] = [
  // —— 支付/银行（转账、余额、账单属高敏）——
  'com.eg.android.AlipayGphone', // 支付宝
  'com.icbc', // 中国工商银行（工行手机银行）
  'com.chinamworld.main', // 中国建设银行（建行手机银行）
  'com.android.bankabc', // 中国农业银行（农行掌上银行）
  'com.chinamworld.bocmbci', // 中国银行（中行手机银行）
  'cmb.pb', // 招商银行（掌上银行）
  'com.bankcomm.mbank', // 交通银行（交行手机银行）
  'com.psbc.app', // 中国邮政储蓄银行（邮储手机银行）
  'com.cebbank.emb', // 中国光大银行（光大手机银行）
  'com.spdb.mobile', // 浦发银行（浦发手机银行）
  'com.unionpay', // 银联云闪付
  // —— 政务（证件/税务/社保/违章办理）——
  'com.tmri.trafficpolice', // 交管 12123（驾照/车辆/违章政务办理）
  // —— 系统工具（通讯录/拨号/短信/设置：系统层操作，不属「日常在用什么App」）——
  'com.android.contacts', // 系统联系人（含通话记录入口）
  'com.android.dialer', // 系统拨号
  'com.android.incallui', // 系统通话界面
  'com.android.mms', // 系统短信
  'com.android.phone', // 系统电话（telecom 层）
  'com.android.settings', // 系统设置
];
