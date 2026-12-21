/**
 * v31 改动验证：把 WX_CLOUD_CORE 物化成 new Function 编译一遍（只编译不执行），
 * 抓内层脚本语法错误（连发示例删除/预上传/永久记忆/延迟回复四处手术后的完整性检查）。
 */
import { WX_CLOUD_CORE } from '../src/lib/ios/wx-cloud/sources.ts';

const code = [
  'var CODE_SOURCE = "verify";',
  'var SUPA_URL_INJECT = "";',
  'var SUPA_KEY_INJECT = "";',
  'var RELAY_URL_INJECT = "";',
  'var RELAY_SECRET_INJECT = "";',
  'var TTS_LOCAL_URL_INJECT = "";',
  'var VLM_LOCAL_URL_INJECT = "";',
  'var HIST_LOCAL_URL_INJECT = "";',
  'var IMG_SAVE_URL_INJECT = "";',
  'var LOCAL_EMOTICONS_INJECT = [];',
  'var LOCAL_STICKER_URLS_INJECT = {};',
  'var LOCAL_CONFIG_INJECT = null;',
  'var LOCAL_EMOTICONS_FILE_INJECT = [];',
  WX_CLOUD_CORE,
  'return { loadConfig: loadConfig, tick: tick, tickFast: tickFast, handleQqEvent: handleQqEvent, qqToken: qqToken, qqTokenReset: qqTokenReset, writeHeartbeat: writeHeartbeat, supaGetJson: supaGetJson, supaPutJson: supaPutJson, loadQqHistory: loadQqHistory, appendQqHistory: appendQqHistory, refreshQqWsLock: refreshQqWsLock, cloudSendActive: cloudSendActive, gwDelayMsOf: gwDelayMsOf, maybeCompressMem: maybeCompressMem, loadMem: loadMem, saveMem: saveMem, qqStickerUploadBest: qqStickerUploadBest };',
].join('\n');

try {
  // biome-ignore lint: 编译验证专用
  const fn = new Function(code);
  const core = fn();
  const need = ['gwDelayMsOf', 'maybeCompressMem', 'loadMem', 'saveMem', 'qqStickerUploadBest', 'cloudSendActive', 'handleQqEvent', 'tick'];
  const missing = need.filter((k) => typeof core[k] !== 'function');
  if (missing.length) {
    console.error('FAIL: 缺少导出函数：', missing.join(', '));
    process.exit(1);
  }
  // 延迟档位槽位注入后 gwDelayMsOf 应回 0（无槽位）
  globalThis.__GW_REPLY_DELAY = (ch) => (ch === 'qq' ? 30 : 0);
  const ms = core.gwDelayMsOf('qq');
  if (ms !== 30000) {
    console.error('FAIL: gwDelayMsOf 槽位读取不对，期望 30000 实际', ms);
    process.exit(1);
  }
  const zero = core.gwDelayMsOf('weixin');
  if (zero !== 0) {
    console.error('FAIL: gwDelayMsOf 未配置通道应回 0，实际', zero);
    process.exit(1);
  }
  delete globalThis.__GW_REPLY_DELAY;
  console.log('OK: WX_CLOUD_CORE 编译通过；v31 新函数（延迟档位/永久记忆/表情预上传）全部在位；槽位读取正确');
} catch (e) {
  console.error('FAIL: WX_CLOUD_CORE 语法错误：', e instanceof Error ? e.message : String(e));
  process.exit(1);
}
