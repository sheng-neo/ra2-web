/**
 * 构建期红线词表（PLAN §1、§8）：真实企业/楼宇名与某游戏系列名不得出现在产物任何字符串里。
 * 唯一的例外是负责人 D6 的六座地标真名，只在地标名的位置（见下面的 LANDMARK_REAL_NAMES）。
 * 匹配大小写不敏感。游戏系列名本身也不以明文写进仓库，这里用 base64 存。
 *
 * 词条只收不会误伤街道名的完整写法：例如收「文華東方」不收「文華」（文華里是街），
 * 收「Chater House」不收「Chater」（遮打道是街）。
 */
const ENCODED = ['R1RB', 'R3JhbmQgVGhlZnQ='];

/** 游戏系列名（ENCODED 解码后）。负责人 D2 放开的交通真名不包括它们：站名、目的地里也不得出现。 */
export const SERIES_NAMES: readonly string[] = ENCODED.map((s) => Buffer.from(s, 'base64').toString('utf8'));

export const BLACKLIST: readonly string[] = [
  // 地标原型
  'HSBC', '匯豐', '滙豐', 'Bank of China', '中銀', '中國銀行',
  'IFC', 'International Finance', '國際金融',
  'Jardine', '怡和', 'Cheung Kong', '長江', 'The Center', '中環中心',
  // 中环其他著名楼宇、商场与企业（天桥、行人通道常以它们命名）
  'Exchange Square', '交易廣場', 'The Landmark', '置地', 'Hongkong Land',
  "Prince's Building", '太子大廈', 'Alexandra House', '歷山大廈', 'Chater House', '遮打大廈',
  'Gloucester Tower', '告羅士打大廈', 'Edinburgh Tower', '公爵大廈', 'York House', '約克大廈',
  'Lippo', '力寶', 'Standard Chartered', '渣打', 'Central Plaza', '中環廣場', 'Bank of America', '美國銀行',
  'Citibank', '花旗', 'Hang Seng', '恒生', '恆生', 'Bank of East Asia', '東亞銀行',
  'Mandarin Oriental', '文華東方', 'World-Wide House', '環球大廈', 'Man Yee Building', '萬宜大廈',
  'Wheelock', '會德豐', 'Hutchison', '和記', 'AIA Central', '友邦', 'New World Tower', '新世界',
  'Admiralty Centre', '海富中心', 'Far East Finance', '遠東金融',
  // 以企业/商场命名的街道也一并去名（街道本身保留）
  'Hopewell', '合和', 'Pacific Place', '太古',
  ...SERIES_NAMES,
];

const LOWER = BLACKLIST.map((w) => w.toLowerCase());

/** 命中的第一个红线词；没有命中返回 undefined。 */
export function blacklistHit(s: string): string | undefined {
  const l = s.toLowerCase();
  const i = LOWER.findIndex((w) => l.includes(w));
  return i >= 0 ? BLACKLIST[i] : undefined;
}

/**
 * 负责人 D6（2026-11-27）：六座地标用建筑的真名（繁中 / 英文），键是地标 id（代码键与资源文件名不变）。
 * 豁免很窄：只有这 12 个字符串、只在「地标名」的位置（central.json 的 landmarks[i].name.zh / en，且与该地标的 id 对得上）
 * 不算红线命中；同样的字出现在任何别处（道路、天桥、通道名、署名文件……）照旧拦截，BLACKLIST 不变，游戏系列名不豁免。
 * 冒烟脚本扫描构建产物时同样只按出处与次数豁免这 12 个字面量（见 client/scripts/shoot.mjs 的 scanDist）。
 */
export const LANDMARK_REAL_NAMES: Readonly<Record<string, { readonly zh: string; readonly en: string }>> = {
  'harbour-spire': { zh: '國際金融中心二期', en: 'Two International Finance Centre' },
  'prism-tower': { zh: '中銀大廈', en: 'Bank of China Tower' },
  'neon-centre': { zh: '中環中心', en: 'The Center' },
  'mirror-block': { zh: '長江集團中心', en: 'Cheung Kong Center' },
  'steel-frame': { zh: '滙豐總行大廈', en: 'HSBC Main Building' },
  'porthole-house': { zh: '怡和大廈', en: 'Jardine House' },
};

/** s 是否正是地标 id 的 D6 真名（field 指定繁中 / 英文，逐字相同；含游戏系列名的一律不算）。 */
export function isLandmarkRealName(id: string, field: 'zh' | 'en', s: string): boolean {
  const n = Object.prototype.hasOwnProperty.call(LANDMARK_REAL_NAMES, id) ? LANDMARK_REAL_NAMES[id] : undefined;
  const l = s.toLowerCase();
  return !!n && n[field] === s && !SERIES_NAMES.some((g) => l.includes(g.toLowerCase()));
}

/** 楼宇式名称的标志词（行人天桥、通道常借楼名命名，词表收不全，靠它兜底）。 */
const BUILDING_MARKER = /大廈|大樓|中心|商場|building|centre|center|tower|house|mall/i;

/** 街道/地名的结尾：带这些结尾的名称即使含标志词也保留（如雪廠街 Ice House Street）。 */
const STREET_SUFFIX = /(道|街|里|巷|徑|臺|台|坊|路|梯|road|street|lane|terrace|path|steps|drive|avenue)$/i;

/** 行人通道的名称看起来像楼宇名（而不是街道/地名）。 */
export function buildingLikeName(s: string): boolean {
  return BUILDING_MARKER.test(s) && !STREET_SUFFIX.test(s.trim());
}

/**
 * 负责人 D7（2026-11-28）：电车走廊铺面招牌用商户的真名。豁免同样很窄——
 * 真名只能出现在招牌文字副文件 city/signs/shop-signs-<sha8>.json 的 texts[i].zh / texts[i].en 两个字段里（逐条带出处、
 * 与快照记录的名称逐字对得上，见 stages/pack.ts serializeShopSigns）；central.json、JS 包、署名文件一律照旧按 BLACKLIST 拦截。
 *
 * D7-1：词表里「在街面开铺的营运企业」——只有它们可以出现在招牌字段里。BLACKLIST 的其余词条一律当作楼宇 / 商场 / 屋苑名，
 * 在招牌字段里也不豁免（置地、太古、Wheelock、IFC、Lippo……）。
 */
export const D7_COMPANY_WORDS: readonly string[] = [
  'HSBC', '匯豐', '滙豐', 'Bank of China', '中銀', '中國銀行', 'Standard Chartered', '渣打', 'Citibank', '花旗', 'Hang Seng', '恒生', '恆生',
  'Bank of East Asia', '東亞銀行', 'Hutchison', '和記',
];

const COMPANY_LOWER = D7_COMPANY_WORDS.map((w) => w.toLowerCase());
const NON_COMPANY = BLACKLIST.filter((w) => !COMPANY_LOWER.includes(w.toLowerCase()) && !SERIES_NAMES.includes(w));
const NON_COMPANY_LOWER = NON_COMPANY.map((w) => w.toLowerCase());
/** 企业词与这些字同时出现，就是楼名（渣打銀行大廈、HSBC Main Building）。规格列的是前六个；中心 / 廣場 / Centre / House / Plaza 是这里多收的（只会更严）。 */
const D7_BUILDING_MARKER = /大廈|大樓|商場|Building|Tower|Mall|中心|廣場|Centre|Center|House|Plaza/i;

/** s 里的 D7 企业词（没有时 undefined）。 */
export function d7CompanyWord(s: string): string | undefined {
  const l = s.toLowerCase();
  const i = COMPANY_LOWER.findIndex((w) => l.includes(w));
  return i >= 0 ? D7_COMPANY_WORDS[i] : undefined;
}

/**
 * D7-2：招牌字段（texts[i].zh / en）里第一个不豁免的命中；没有时 undefined。依次：
 * 1. 游戏系列名（大小写不敏感）；2. 六座地标的 D6 真名；3. BLACKLIST 里不是 D7 企业词的词；
 * 4. 企业词与楼宇标志词（大廈、大樓、商場、Building、Tower、Mall、中心、廣場、Centre、House、Plaza）同时出现。
 */
export function shopSignHit(s: string): string | undefined {
  const l = s.toLowerCase();
  const series = SERIES_NAMES.find((g) => l.includes(g.toLowerCase()));
  if (series) return series;
  for (const n of Object.values(LANDMARK_REAL_NAMES)) {
    if (l.includes(n.zh.toLowerCase())) return n.zh;
    if (l.includes(n.en.toLowerCase())) return n.en;
  }
  const i = NON_COMPANY_LOWER.findIndex((w) => l.includes(w));
  if (i >= 0) return NON_COMPANY[i];
  const company = d7CompanyWord(s);
  const marker = company ? D7_BUILDING_MARKER.exec(s) : null;
  if (company && marker) return `${company} + ${marker[0]}`;
  return undefined;
}
