/**
 * 招牌文字白名单（PLAN §1 红线）：只用行业通称，绝不出现店名、企业名、人名、数字、电话、网址或拉丁字母品牌字样。
 * 程序生成的招牌、灯箱广告、车身广告上的每个字串都必须来自这里，测试逐一检查。
 *
 * R6 起词表本身放在 @central/data（SIGN_WORDS）：离线管线要给这些词排字形（招牌文字副文件的 generic[k] 与它下标相同），
 * 客户端从这里照旧导出。前 31 个是 R1 的词（顺序不变），后面是 R6 为电车走廊铺面类别补的通称。
 * 电车走廊铺面招牌上的真实店名（负责人 D7）不在这里，也不在 JS 包里：它们只在首帧之后才取的招牌文字副文件里。
 */
import { SIGN_WORDS, type SignWord } from '@central/data';

export { SIGN_WORDS, type SignWord };

const SET: ReadonlySet<string> = new Set(SIGN_WORDS);

export function isWhitelisted(s: string): s is SignWord {
  return SET.has(s);
}

/** 白名单本身的约束（D7-5）：只含 CJK 汉字、1–4 个字、无数字与拉丁字母。 */
export function isGenericTradeWord(s: string): boolean {
  return /^[一-鿿]{1,4}$/u.test(s);
}
