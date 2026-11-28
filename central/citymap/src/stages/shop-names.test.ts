/**
 * R6 铺面招牌的规范化（纯函数）：地址解析（快照里的真实地址串，中英文）、名称拆分与招牌字、简体判定、类别、名称相似度。
 * 这里出现的地址都是快照里的地址原文（地址不是店名）；店名的例子只用虚构的写法。
 */
import { describe, expect, it } from 'vitest';
import {
  addressBuildingNames, addressNamesRoad, categoryFromName, categoryOf, droppableParen, floorClass, IN_MALL, IN_MTR, isPlaceholderName, nameSim,
  parseFloors, parseShopNo, parseStreets, signText, splitName, streetNumbers, zhKey,
} from './shop-names';
import { isSimplified, SIMPLIFIED_ONLY } from './shop-simplified';

/** [地址, 楼层记号（排序后逗号连接）, 楼层类, 走廊街:门牌, 铺号, 商场 / 港铁]。全部取自 data-raw/shops 快照。 */
const ADDRESSES: readonly (readonly [string, string, string, string, string | null, '' | 'mall' | 'mtr'])[] = [
  ['3/F, INFINITUS PLAZA, 199 DES VOEUX ROAD CENTRAL, CENTRAL, HONG KONG', '3', 'upper', 'DVRC:199', null, 'mall'],
  ['SHOP 108, LEVEL 1, INFINITUS PLAZA, NO. 199 DES VOEUX ROAD CENTRAL, HONG KONG', '', 'unknown', 'DVRC:199', '108', 'mall'],
  ['香港金鐘金鐘道93號金鐘廊1樓E01-06號舖', '1', 'upper', 'QWAY:93', 'E01-06', 'mall'],
  ['2/F., FUNG WOO BUILDING, 279 DES VOEUX ROAD CENTRAL, SHEUNG WAN, HONG KONG', '2', 'upper', 'DVRC:279', null, ''],
  ['8/F., ONE CHINACHEM CENTRAL, 22 DES VOEUX ROAD CENTRAL, CENTRAL, HONG KONG', '8', 'upper', 'DVRC:22', null, ''],
  ['SHOP 1D, G/F., NEWMAN HOUSE, NOS. 35-45 JOHNSTON ROAD, WAN CHAI, HONG KONG', 'G', 'G', 'JOHN:35-45', '1D', ''],
  ['SHOP 3002-3005, 3/F., DIAMOND SQUARE, SHUN TAK CENTRE, 168-200 CONNAUGHT ROAD CENTRAL, SHEUNG WAN, HONG KONG', '3', 'upper', 'CRC:168-200', '3002-3005', ''],
  ['香港上環德輔道中199號無限極商場2樓201鋪', '2', 'upper', 'DVRC:199', '201', 'mall'],
  ["SHOP G14, G/F., CENTRAL MARKET, 80 DES VOEUX ROAD CENTRAL AND 93 QUEEN'S ROAD CENTRAL, CENTRAL, HONG KONG", 'G', 'G', 'DVRC:80', 'G14', 'mall'],
  ['香港中環干諾道中41號盈置大廈 地下G04及G06號鋪', 'G', 'G', 'CRC:41', 'G04及G06', 'mall'],
  ['香港中環德輔道中173號 南豐大廈地下G-3號舖', 'G', 'G', 'DVRC:173', 'G-3', ''],
  ['G/F, SHOP 8 & 9, EAST ASIA AETNA TOWER, 308 DES VOEUX ROAD CENTRAL, WESTERN, HONG KONG', 'G', 'G', 'DVRC:308', '8 & 9', ''],
  ['WHOLE OF LG/F (PORTION C), NEXXUS BUILDING, 41 CONNAUGHT ROAD CENTRAL, CENTRAL, HONG KONG', 'LG', 'below', 'CRC:41', null, ''],
  ['SUITES 101-109 & 120 (PORTIONS), 1/F., JARDINE HOUSE, 1 CONNAUGHT PLACE, CENTRAL, HONG KONG', '1', 'upper', '', null, ''],
  ['香港中環金鐘道95號 統一中心2樓2022A號舖', '2', 'upper', 'QWAY:95', '2022A', 'mall'],
  ['香港灣仔莊士敦道48-50號 地下C鋪', 'G', 'G', 'JOHN:48-50', 'C', ''],
  ['香港灣仔莊士敦道35-45號1樓至3樓', '1,3', 'upper', 'JOHN:35-45', null, ''],
  ['G/F (Portion A) and M/F, 41-49 Hennessy Road, Wan Chai, Hong Kong', 'G,M', 'G', 'HENN:41-49', null, ''],
  ['Shop G05 G/F & Shops 107-108 1/F Nexxus Building 41 Connaught Road Central Central H.K.', '1,G', 'G', 'CRC:41', 'G05', 'mall'],
  ['Shops 9A, 9B and 9C, LG/F & Shop 4A, Basement, Jardine House, 1 Connaught Place, Central, H.K.', 'B,LG', 'below', '', '9A, 9B AND 9C', ''],
  ['Shop Nos. G-2 and G-7, G/F, Nan Fung Tower, 88 Connaught Road Central and 173 Des Voeux Road Central, Central, H.K.', 'G', 'G', 'DVRC:173 CRC:88', 'G-2 AND G-7', ''],
  ['香港中環干諾道中119-120號寶軒酒店(中環)4樓(A部份)', '4', 'upper', 'CRC:119-120', null, ''],
  ['19-21 Hennessy Road, Wanchai', '', 'unknown', 'HENN:19-21', null, ''],
  ['香港中環德輔道中26號華懋中心2期地下至2樓及27樓', '2,27,G', 'G', 'DVRC:26', null, ''],
  ['Shop 1-4 G/F & 1/F, Tung Hip Commercial Building, 244-248 Des Voeux Road Central, Hong Kong', '1,G', 'G', 'DVRC:244-248', '1-4', ''],
  ['香港中西區德輔道中189號', '', 'unknown', 'DVRC:189', null, ''],
  ['G/F-4/F,119-120 Connaught Road Central,Central, Hong Kong.', '4,G', 'G', 'CRC:119-120', null, ''],
  ['Rooms 2709-12, 27/F, Wing On Centre, 111 Connaught Road Central', '27', 'upper', 'CRC:111', null, ''],
  ['德輔道中254號金融商業大廈', '', 'unknown', 'DVRC:254', null, ''],
  ['8 Hennessy Rd', '', 'unknown', 'HENN:8', null, ''],
  ['Connaught Rd Central, 13-14號1902室', '19', 'upper', 'CRC:13-14', null, ''],
  ['Bank of China Building, 2A Des Voeux Rd C', '', 'unknown', 'DVRC:2', null, ''],
  ['Unit 301, 3rd floor, 59 Des Voeux Rd Central', '3', 'upper', 'DVRC:59', null, ''],
  ['Des Voeux Rd Central, 121號, Far East Consortium Building, 12樓1201室', '12', 'upper', 'DVRC:121', null, ''],
  ['20/F, 33 Des Voeux Rd Central', '20', 'upper', 'DVRC:33', null, ''],
  ['12th Floor, Kingdom Power Commercial Building, 32-36 Des Voeux Rd W', '12', 'upper', 'DVRW:32-36', null, ''],
  ['Shop 4B, L/F, 10 Des Voeux Rd Central', '', 'unknown', 'DVRC:10', '4B', ''],
  ['Room 1108 Tung Che Commercial Centre 246 Des Voeux Road West', '11', 'upper', 'DVRW:246', null, ''],
  ['Level 9-12, Bank of Dongguan Tower, 136 Des Voeux Rd Central', '10,11,12,9', 'upper', 'DVRC:136', null, ''],
  ['Shop 329, Shun Tak Centre, 168-200 Connaught Rd C', '', 'unknown', 'CRC:168-200', '329', ''],
  ['343 Des Voeux Rd W', '', 'unknown', 'DVRW:343', null, ''],
  ['香港島灣仔軒尼詩道22號', '', 'unknown', 'HENN:22', null, ''],
  ["McDonald's Chinachem Plaza, 137 德輔道中", '', 'unknown', 'DVRC:137', null, ''],
  ['Rm 1506, World Wide House, 19 Des Voeux Rd Central', '15', 'upper', 'DVRC:19', null, ''],
  ['Sing Kui Commercial Building 27 Des Voeux Road West Hong Kong 1/F', '1', 'upper', 'DVRW:27', null, ''],
  ['G/F, Takshing House, 20 Des Voeux Road', 'G', 'G', 'DVRC:20', null, ''],
  ['干諾道中137-139號三台商業大廈', '', 'unknown', 'CRC:137-139', null, ''],
  ['8/F, Lippo Centre Tower 1, 89 Queensway', '8', 'upper', 'QWAY:89', null, ''],
  ['1901 Hing Yip Commercial Building, 272 - 284 Des Voeux Rd Central', '', 'unknown', 'DVRC:272-284', null, ''],
  ['199號 Des Voeux Rd Central', '', 'unknown', 'DVRC:199', null, ''],
  ['Ground Floor, Sun Kai Mansion, 42 Hennessy Rd', 'G', 'G', 'HENN:42', null, ''],
  ['德輔道中19號環球大廈地下A號舖', 'G', 'G', 'DVRC:19', 'A', ''],
  ['PORTIONS OF G/F., LOON KEE BUILDING, 267-275 DES VOEUX ROAD CENTRAL, HONG KONG', 'G', 'G', 'DVRC:267-275', null, ''],
  ['SHOP NOS. 9 & 10 ON G/F, 1/F & 2/F, TUNG NING BUILDING, NOS. 125-127 CONNAUGHT ROAD CENTRAL, NO. 2 HILLIER STREET, NOS. 249-253 DES VOEUX ROAD CENTRAL, SHEUNG WAN, HONG KONG', '1,2,G', 'G', 'DVRC:249-253 CRC:125-127', '9 & 10', ''],
  ['BASEMENT & PORTION OF G/F (PORTION D), EVERWIN MANSION, 18 JOHNSTON ROAD, WAN CHAI, HONG KONG', 'B,G', 'G', 'JOHN:18', null, ''],
  ['Des Voeux Rd Central, 133號號地下', 'G', 'G', 'DVRC:133', null, ''],
];

describe('地址解析（快照里的真实地址，中英文）', () => {
  it('不少于 40 条，中英文都有', () => {
    expect(ADDRESSES.length).toBeGreaterThanOrEqual(40);
    expect(ADDRESSES.filter(([a]) => /[一-鿿]/.test(a)).length).toBeGreaterThanOrEqual(12);
  });

  it.each(ADDRESSES)('%s', (addr, floors, cls, streets, shop, inside) => {
    const f = parseFloors(addr);
    expect([...f].map(String).sort().join(',')).toBe(floors);
    expect(floorClass(f)).toBe(cls);
    // 楼名里碰巧带街名的（Queensway Plaza、Des Voeux Building）会多出一项没有门牌的，这里只比有门牌的
    expect(parseStreets(addr).filter((s) => s.lo !== null).map((s) => `${s.code}:${s.lo}${s.hi !== s.lo ? `-${s.hi}` : ''}`).join(' ')).toBe(streets);
    expect(parseShopNo(addr)).toBe(shop);
    expect(IN_MTR.test(addr) ? 'mtr' : IN_MALL.test(addr) ? 'mall' : '').toBe(inside);
  });

  it('楼层类：有地下就算地下；只有地库 / 低层地下算地面以下；港铁大堂、商场铺另判', () => {
    expect(floorClass(parseFloors('地下及1樓'))).toBe('G');
    expect(floorClass(parseFloors('B1/F & LG/F'))).toBe('below');
    expect(floorClass(parseFloors('UG/F, Some Building'))).toBe('G');
    expect(floorClass(parseFloors('Flat 5B, Some Mansion'))).toBe('upper');
    expect(floorClass(parseFloors('Some Building'))).toBe('unknown');
    expect(IN_MTR.test('Shop CEN E5, Central MTR Station')).toBe(true);
    expect(IN_MTR.test('金鐘港鐵站大堂')).toBe(true);
    expect(IN_MALL.test('L\'Erbolario Counter, G/F, 211, Des Voeux Rd Central')).toBe(true);
    expect(IN_MALL.test('Shop A, G/F, 9 Des Voeux Road West')).toBe(false);
  });

  it('门牌区间按同奇偶展开；中文写法的门牌只认街名后面的', () => {
    expect(streetNumbers({ code: 'DVRC', lo: 267, hi: 275 })).toEqual([267, 269, 271, 273, 275]);
    expect(streetNumbers({ code: 'DVRC', lo: 20, hi: 20 })).toEqual([20]);
    expect(streetNumbers({ code: 'DVRC', lo: null, hi: null })).toEqual([]);
    expect(parseStreets('香港上環禧利街2號德輔道中249-253號').map((s) => `${s.code}:${s.lo}-${s.hi}`)).toEqual(['DVRC:249-253']);
    expect(parseStreets('SHOP 5, 10 DES VOEUX ROAD WEST').map((s) => s.code)).toEqual(['DVRW']);
  });

  it('地址点名的路（回墙朝的街）：整词、缩写与中文都认，别的路不认', () => {
    const road = { zh: '禧利街', en: 'Hillier Street' };
    expect(addressNamesRoad('G/F, 12 HILLIER STREET, SHEUNG WAN', road)).toBe(true);
    expect(addressNamesRoad('G/F, 12 Hillier St., Sheung Wan', road)).toBe(true);
    expect(addressNamesRoad('香港上環禧利街12號地下', road)).toBe(true);
    expect(addressNamesRoad('G/F, 12 JERVOIS STREET', road)).toBe(false);
    expect(addressNamesRoad('G/F, 12 HILLIER STREET', {})).toBe(false);
  });

  it('地址里的楼名（比较用）', () => {
    expect(addressBuildingNames('SHOP A, G/F, WING ON HOUSE, 71 DES VOEUX ROAD CENTRAL')).toContain('WING ON HOUSE');
    expect(addressBuildingNames('德輔道中19號環球大廈地下A號舖')).toContain('環球大廈');
    expect(addressBuildingNames('G/F, 12 HILLIER STREET, SHEUNG WAN')).toEqual([]);
  });
});

describe('名称', () => {
  it('按文字拆：纯中文 / 纯英文原样；混排按词归边；没有空白隔开的混排词不拆', () => {
    expect(splitName('甲乙茶餐廳')).toEqual({ zh: '甲乙茶餐廳', en: '' });
    expect(splitName('Alpha Beta Cafe')).toEqual({ zh: '', en: 'Alpha Beta Cafe' });
    expect(splitName('Alpha Beta 甲乙茶餐廳')).toEqual({ zh: '甲乙茶餐廳', en: 'Alpha Beta' });
    expect(splitName('甲乙 Alpha & Beta')).toEqual({ zh: '甲乙', en: 'Alpha & Beta' });
    expect(splitName('AB甲乙店')).toEqual({ zh: 'AB甲乙店', en: '' });
    expect(splitName('Alpha Beta (Central Branch) 甲乙丙 (中環店)')).toEqual({ zh: '甲乙丙 (中環店)', en: 'Alpha Beta (Central Branch)' });
    expect(splitName('Alpha | 甲乙')).toEqual({ zh: '甲乙', en: 'Alpha' });
    expect(splitName('7-Alpha')).toEqual({ zh: '', en: '7-Alpha' });
  });

  it('招牌字：只去法律后缀、(香港) 一类的实体限定、结尾的楼名 / 街名 / 地区 / 分店括号；大小写照原样', () => {
    expect(signText('en', 'ALPHA BETA BANK LIMITED')).toBe('ALPHA BETA BANK');
    expect(signText('en', 'Alpha Beta Bank (Hong Kong) Limited')).toBe('Alpha Beta Bank');
    expect(signText('zh', '甲乙銀行(香港)有限公司')).toBe('甲乙銀行');
    expect(signText('en', 'Alpha Beta (Asia) Ltd.')).toBe('Alpha Beta');
    expect(signText('en', 'Alpha Co., Ltd.')).toBe('Alpha');
    expect(signText('en', 'ALPHA (SHEUNG WAN SHOP)')).toBe('ALPHA');
    expect(signText('zh', '甲乙丙(上環店)')).toBe('甲乙丙');
    expect(signText('en', 'Alpha (Wing Tak Building)')).toBe('Alpha');
    expect(signText('en', 'Alpha (Des Voeux Road Central)')).toBe('Alpha');
    expect(signText('en', 'Alpha (Central)')).toBe('Alpha');
    expect(signText('en', 'Alpha (since 1950)')).toBe('Alpha (since 1950)');
    expect(signText('en', '  Alpha   Beta  ')).toBe('Alpha Beta');
    expect(signText('en', 'THE ALPHA DISPENSARY O/B BETA COMPANY LIMITED')).toBe('THE ALPHA DISPENSARY');
    // 不缩写、不翻译、不重打
    expect(signText('en', 'ALPHA BETA CONGEE & NOODLE RESTAURANT')).toBe('ALPHA BETA CONGEE & NOODLE RESTAURANT');
    expect(signText('zh', 'Alpha Beta 甲乙茶餐廳')).toBe('甲乙茶餐廳');
    expect(signText('en', 'Alpha Beta 甲乙茶餐廳')).toBe('Alpha Beta');
    // 字段与文字对不上、占位名 → 空
    expect(signText('zh', 'ALPHA BETA')).toBe('');
    expect(signText('en', '甲乙丙')).toBe('');
    expect(signText('en', '(no record found)')).toBe('');
    expect(signText('en', 'Des Voeux Road Branch')).toBe('');
    expect(isPlaceholderName('Central ATM')).toBe(true);
    expect(isPlaceholderName('Alpha Bank Central Branch')).toBe(false);
    expect(droppableParen('Central Branch')).toBe(true);
    expect(droppableParen('Chaozhou')).toBe(false);
  });

  it('简体中文写的名字不转换：中文字段丢掉（改用英文）；繁体、日文汉字、香港惯用字不误判', () => {
    expect(signText('zh', '甲乙饭店')).toBe('');
    expect(signText('zh', '九龙酱园')).toBe('');
    expect(isSimplified('華盛資本')).toBe(false);
    expect(isSimplified('华盛')).toBe(true);
    for (const ok of ['恒', '滙', '叁', '煊', '兑', '厦', '寿', '国', '会', '着', '邨']) expect(SIMPLIFIED_ONLY.has(ok), ok).toBe(false);
    for (const s of ['饭', '龙', '园', '发', '团', '华', '统', '头', '乐', '馆']) expect(SIMPLIFIED_ONLY.has(s), s).toBe(true);
    expect(SIMPLIFIED_ONLY.size).toBeGreaterThan(2000);
  });

  it('类别：Overture 类别词、名称里的行业字眼', () => {
    expect(categoryOf('chinese_restaurant', 'restaurant')).toBe('restaurant');
    expect(categoryOf('bank')).toBe('bank');
    expect(categoryOf('pharmacy')).toBe('pharmacy_cosmetics');
    expect(categoryOf(null, null)).toBe('other');
    expect(categoryFromName('甲乙海味', null, 'other_shop')).toBe('dried_seafood');
    expect(categoryFromName('甲乙參茸藥材', null, 'other')).toBe('dried_seafood');
    expect(categoryFromName('甲乙大押', null, 'other')).toBe('pawn');
    expect(categoryFromName('甲乙找換店', null, 'office')).toBe('money_exchange');
    expect(categoryFromName(null, 'Alpha Money Exchange', 'office')).toBe('money_exchange');
    expect(categoryFromName('甲乙冰室', null, 'restaurant')).toBe('cha_chaan_teng');
    expect(categoryFromName('甲乙便利店', null, 'food_shop')).toBe('convenience');
    expect(categoryFromName(null, 'ALPHA COFFEE', 'food_shop')).toBe('cafe_bakery');
    expect(categoryFromName('甲乙', 'Alpha', 'restaurant')).toBe('restaurant');
  });

  it('名称相似度：同名、包含、连写与分写算同一家；两个字的短键不靠包含', () => {
    expect(nameSim({ zh: '甲乙丙丁' }, { zh: '甲乙丙丁(中環店)' })).toBe(1);
    expect(nameSim({ zh: '街市' }, { zh: '甲乙水果茶街市店' })).toBe(0);
    expect(nameSim({ en: 'Alpha Grancaffe' }, { en: 'ALPHA GRAND CAFFE' })).toBeGreaterThanOrEqual(0.5);
    expect(nameSim({ en: 'Alpha Noodle' }, { en: 'Alpha Noodle Restaurant Limited' })).toBeGreaterThanOrEqual(0.5);
    expect(nameSim({ en: 'Alpha' }, { en: 'Omega' })).toBe(0);
    expect(zhKey('滙豐 銀行')).toBe(zhKey('匯豐銀行'));
  });
});
