/**
 * 负责人 D7 的红线规则（规格 §1.5）：真实店名只在招牌字段里放行，且只放行「在街面开铺的营运企业」那几个词；
 * 楼宇 / 商场名、地标的 D6 真名、游戏系列名在招牌字段里照样拦。
 */
import { describe, expect, it } from 'vitest';
import { BLACKLIST, D7_COMPANY_WORDS, LANDMARK_REAL_NAMES, SERIES_NAMES, blacklistHit, d7CompanyWord, shopSignHit } from './redlines';

describe('D7 红线', () => {
  it('企业词表逐字钉死（放宽要同时改这里与 redlines.ts），而且是 BLACKLIST 的子集', () => {
    expect(D7_COMPANY_WORDS).toStrictEqual([
      'HSBC', '匯豐', '滙豐', 'Bank of China', '中銀', '中國銀行', 'Standard Chartered', '渣打', 'Citibank', '花旗', 'Hang Seng', '恒生', '恆生',
      'Bank of East Asia', '東亞銀行', 'Hutchison', '和記',
    ]);
    for (const w of D7_COMPANY_WORDS) expect(BLACKLIST, w).toContain(w);
  });

  it('企业词在招牌字段里放行；BLACKLIST 本身不变（别处照旧拦）', () => {
    for (const s of ['滙豐', '香港上海滙豐銀行', '中國銀行', 'Bank of China', '渣打銀行', 'Standard Chartered Bank', '花旗銀行', 'Citibank', '恒生銀行', 'Hang Seng Bank', '東亞銀行', 'The Bank of East Asia']) {
      expect(shopSignHit(s), s).toBeUndefined();
      expect(blacklistHit(s), s).toBeDefined();
      expect(d7CompanyWord(s), s).toBeDefined();
    }
    expect(shopSignHit('Industrial and Commercial Bank of China')).toBeUndefined();
    expect(d7CompanyWord('甲乙茶餐廳')).toBeUndefined();
    expect(shopSignHit('甲乙茶餐廳')).toBeUndefined();
  });

  it('企业词加楼宇标志词是楼名：拦', () => {
    for (const s of ['渣打銀行大廈', 'HSBC Main Building', 'Bank of China Tower', '中銀大廈', '恒生銀行總行大廈', 'Hang Seng Bank Building', '東亞銀行大樓', 'Citibank Tower', 'Hutchison House', '和記大廈', '恒生中心', 'Citibank Plaza']) {
      expect(shopSignHit(s), s).toBeDefined();
    }
  });

  it('楼宇 / 商场 / 屋苑词在招牌字段里也不豁免', () => {
    const nonCompany = BLACKLIST.filter((w) => !D7_COMPANY_WORDS.includes(w) && !SERIES_NAMES.includes(w));
    expect(nonCompany.length).toBeGreaterThan(40);
    for (const w of nonCompany) expect(shopSignHit(`甲乙 ${w} Alpha`), w).toBe(w);
    for (const s of ['置地廣場', '太古城', 'Wheelock House', 'IFC Mall', 'Lippo Chiuchow', '力寶軒', 'Pacific Place', 'Alpha at Exchange Square']) expect(shopSignHit(s), s).toBeDefined();
  });

  it('六座地标的 D6 真名在招牌字段里拦', () => {
    for (const n of Object.values(LANDMARK_REAL_NAMES)) {
      expect(shopSignHit(n.zh), n.zh).toBeDefined();
      expect(shopSignHit(n.en), n.en).toBeDefined();
      expect(shopSignHit(`Alpha (${n.en})`), n.en).toBeDefined();
    }
  });

  it('游戏系列名在哪里都拦（大小写不敏感）', () => {
    for (const g of SERIES_NAMES) {
      expect(shopSignHit(g)).toBeDefined();
      expect(shopSignHit(`Alpha ${g.toLowerCase()} Beta`)).toBeDefined();
      expect(shopSignHit(`${g.toUpperCase()} 甲乙`)).toBeDefined();
      expect(blacklistHit(g)).toBeDefined();
    }
  });
});
