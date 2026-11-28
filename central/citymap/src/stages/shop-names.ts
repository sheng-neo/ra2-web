/**
 * R6 铺面招牌：名称、地址、类别的规范化（纯函数，无 I/O）。由 R6 探针的 normalize.py / build_pois.py 移植，
 * 规则按规格 §1.3 收紧。这里的函数不认识任何具体店名：没有手写的别名表，只有通用的写法规则。
 */
import { ShopCategory } from '@central/data';
import { buildingLikeName } from '../redlines';
import { isSimplified } from './shop-simplified';

export const CJK = /[㐀-鿿豈-﫿]/;
export const LATIN = /[A-Za-z]/;

// ---------------------------------------------------------------- 名称

const SEP_ONLY = /^[|/·•,，、\-–—:：]+$/;

/**
 * 按文字把一个名称拆成（繁中, 英文）：纯中文 / 纯拉丁原样归一边；中英混排的按空白分词，含汉字的词归中文、其余归英文
 * （夹在两种文字之间的纯分隔符丢掉；没有空白隔开的混排词如「OK便利店」整个算中文，不拆、不重排）。
 */
export function splitName(name: string): { zh: string; en: string } {
  const s = name.replace(/\s+/g, ' ').trim();
  if (!s) return { zh: '', en: '' };
  const hasC = CJK.test(s);
  const hasL = LATIN.test(s);
  if (hasC && !hasL) return { zh: s, en: '' };
  if (!hasC) return { zh: '', en: hasL ? s : '' };
  // 括号与外面的文字之间补空格，好让「(中環店)」这样的后缀跟着自己的文字走
  const words = s.replace(/([(（])/g, ' $1').replace(/([)）])/g, '$1 ').replace(/\s+/g, ' ').trim().split(' ');
  const kind = words.map((w) => (CJK.test(w) ? 'c' : LATIN.test(w) ? 'l' : SEP_ONLY.test(w) ? 's' : 'n'));
  // 中性词（数字、&）跟前一个有文字的词走；开头的跟后一个
  const side: ('c' | 'l' | 's')[] = [];
  for (let i = 0; i < words.length; i++) {
    const k = kind[i]!;
    if (k === 'n') {
      let j = i - 1;
      while (j >= 0 && side[j] === 's') j--;
      if (j >= 0) side.push(side[j]!);
      else {
        let n = i + 1;
        while (n < words.length && (kind[n] === 'n' || kind[n] === 's')) n++;
        side.push(n < words.length ? (kind[n] as 'c' | 'l') : 'l');
      }
    } else side.push(k);
  }
  const pick = (want: 'c' | 'l'): string => {
    const out: string[] = [];
    for (let i = 0; i < words.length; i++) {
      if (side[i] === want) out.push(words[i]!);
      else if (side[i] === 's' && out.length) {
        // 分隔符只在同一种文字的两个词之间保留
        let n = i + 1;
        while (n < words.length && side[n] === 's') n++;
        if (n < words.length && side[n] === want && side[i - 1] === want) out.push(words[i]!);
      }
    }
    return out.join(' ').replace(/ ([)）])/g, '$1').replace(/([(（]) /g, '$1').trim();
  };
  return { zh: pick('c'), en: pick('l') };
}

/** 括号里是这些内容时整组去掉（法律实体的地区限定，规格 §1.3-8）。 */
const ENTITY_PAREN = /\s*[(（]\s*(?:香港|亞洲|亚洲|Hong\s*Kong|H\.?K\.?|Asia)\s*[)）]\s*/gi;
/** 结尾的法律后缀。 */
const LEGAL_EN = /[\s,]*(?:\b(?:Company|Co\.?)[\s,]*)?\b(?:Limited|Ltd\.?)$/i;
const LEGAL_ZH = /\s*(?:股份)?有限公司$/;
/** 结尾的括号组。 */
const TAIL_PAREN = /\s*[(（]([^()（）]*)[)）]$/;
/** 分店 / 分行限定。 */
const BRANCH = /(?:\bbranch|\bshop|\bstore|\boutlet|分行|分店|支行|總行|總店|門市|店)$/i;
/** 地区名（括号里只有它时去掉）。 */
const DISTRICT =
  /^(?:central|sheung\s*wan|admiralty|wan\s*chai|wanchai|western|sai\s*ying\s*pun|mid-?levels|hong\s*kong|h\.?k\.?|central\s*&\s*western|中環|上環|金鐘|灣仔|西環|西營盤|半山|香港|中區|中西區)$/i;
const STREET_END = /(?:道|街|里|巷|徑|臺|台|坊|路|road|rd\.?|street|st\.?|lane|terrace|avenue|drive)(?:\s*(?:中|西|東|central|west|east|c\.?|w\.?|e\.?))?$/i;

/** 结尾的括号组是不是「楼名 / 街名 / 地区名 / 分店限定」。 */
export function droppableParen(inner: string): boolean {
  const g = inner.trim();
  if (!g) return true;
  return BRANCH.test(g) || DISTRICT.test(g) || STREET_END.test(g) || buildingLikeName(g);
}

/**
 * 招牌上的字（规格 §1.3-8；pack 的出处核对与测试共用）：只做下面几件事，绝不缩写、翻译或重打——
 * 1. 首尾空白去掉、连续空白并成一个；英文名里「 O/B 某公司」（由某公司经营）的尾巴去掉；
 * 2. 中英混排的原始名（Overture 的主名称）按文字取 field 那一半（见 splitName）；field 与文字对不上时返回空串；
 * 3. 去掉法律后缀：有限公司、Limited、Ltd.、(香港)、(Hong Kong)、(Asia)/(亞洲)；
 * 4. 去掉结尾的括号组，如果它是楼名、街名、地区名或分店限定（… Branch、…分行、…店）；
 * 5. 简体中文写的名字不转换：field = 'zh' 时返回空串（改用英文名）。
 * 大小写照原样。
 */
export function signText(field: 'zh' | 'en', rawName: string): string {
  let s = rawName.replace(/\s+/g, ' ').trim();
  if (field === 'en') s = s.replace(/\s+O\/B\s.*$/i, '');
  const part = splitName(s);
  s = field === 'zh' ? part.zh : part.en;
  if (!s) return '';
  for (let i = 0; i < 6; i++) {
    const before = s;
    s = s.replace(ENTITY_PAREN, (m, off: number) => (off === 0 || off + m.length >= before.length ? '' : field === 'en' ? ' ' : '')).trim();
    s = (field === 'zh' ? s.replace(LEGAL_ZH, '') : s.replace(LEGAL_EN, '')).trim();
    const m = TAIL_PAREN.exec(s);
    if (m && droppableParen(m[1]!)) s = s.slice(0, m.index).trim();
    s = s.replace(/[\s,，、|/\-–—:：]+$/, '').replace(/^[\s,，、|/\-–—:：]+/, '');
    if (s === before) break;
  }
  if (isPlaceholderName(s)) return '';
  if (field === 'zh' && isSimplified(s)) return '';
  if (field === 'zh' ? !CJK.test(s) : !LATIN.test(s)) return '';
  return s;
}

/** 占位名（不是店名）：名册里的「(no record found)」、只写「某某分行 / ATM」而没有行名的地点名。 */
export function isPlaceholderName(s: string): boolean {
  const t = s.trim();
  return /^\(?no record found\)?$/i.test(t) || /^[-–—.\s]*$/.test(t) || (/\b(?:atm|branch)$/i.test(t) && !/bank/i.test(t));
}

const STOP_EN = new Set([
  'limited', 'ltd', 'co', 'company', 'the', 'hk', 'hong', 'kong', 'central', 'sheung', 'wan', 'admiralty', 'branch', 'shop', 'store',
  'restaurant', 'cafe', 'café', 'and', '&', 'of', 'o/b', '(hong', 'kong)', 'wanchai', 'wan chai', 'des', 'voeux', 'road', 'rd',
  'queensway', 'group', 'international', 'intl', 'corporation', 'corp', 'holdings', 'hongkong', 'official', 'page', 'by', 'at', 'in',
]);

/** 英文名的比较用词集（小写、去标点、去掉常见的虚词与地名）。 */
export function enTokens(s: string | null | undefined): Set<string> {
  const t = (s ?? '').toLowerCase().replace(/’/g, "'").replace(/[^a-z0-9' ]+/g, ' ');
  const out = new Set<string>();
  for (const w of t.split(' ')) {
    const x = w.replace(/^'+|'+$/g, '');
    if (x && !STOP_EN.has(x)) out.add(x);
  }
  return out;
}

/** 中文名的比较键（去空白标点、去「有限公司 / 分行 / 地区」、异体统一）。只用于比较，不输出。 */
export function zhKey(s: string | null | undefined): string {
  if (!s) return '';
  return s
    .replace(/[\s()（）·•\-_/|,，.。:：&]+/g, '')
    .replace(/有限公司|分行|分店|總行|專門店|門市/g, '')
    .replace(/匯/g, '滙')
    .replace(/恆/g, '恒');
}

/** 编辑距离（超过 cap 就返回 cap + 1）。 */
function editDistance(a: string, b: string, cap: number): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let min = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      min = Math.min(min, v);
    }
    if (min > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** 两条记录的名称相似度（0 = 不是同一家，≥ 0.5 = 同一家），探针 name_sim 的移植。 */
export function nameSim(a: { zh?: string | null; en?: string | null }, b: { zh?: string | null; en?: string | null }): number {
  const za = zhKey(a.zh);
  const zb = zhKey(b.zh);
  if (za.length >= 2 && zb.length >= 2 && (za === zb || (Math.min(za.length, zb.length) >= 3 && (za.includes(zb) || zb.includes(za))))) return 1;
  const ta = enTokens(a.en);
  const tb = enTokens(b.en);
  if (ta.size && tb.size) {
    let inter = 0;
    for (const t of ta) if (tb.has(t)) inter++;
    const j = inter / (ta.size + tb.size - inter);
    if (j >= 0.5) return j;
    const [small, big] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
    if ([...small].every((t) => big.has(t)) && [...small].some((t) => t.length >= 4)) return 0.6;
    // 连写与分写（Grancaffe / Grand Caffe）：去掉空白后相同，或只差一两个字母
    const ca = [...ta].sort().join('');
    const cb = [...tb].sort().join('');
    const ja = (a.en ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const jb = (b.en ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (Math.min(ja.length, jb.length) >= 8 && (ca === cb || editDistance(ja, jb, 2) <= 2)) return 0.6;
  }
  return 0;
}

// ---------------------------------------------------------------- 地址

export type FloorToken = 'G' | 'UG' | 'LG' | 'B' | 'M' | number;
export type FloorClass = 'G' | 'upper' | 'below' | 'unknown';

const CN_NUM: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function cnToInt(s: string): number | undefined {
  if (/^\d+$/.test(s)) return Number(s);
  if (s === '十') return 10;
  if (s.startsWith('十')) return 10 + (CN_NUM[s.slice(1)] ?? 0);
  if (s.includes('十')) {
    const [a, b] = s.split('十') as [string, string];
    return (CN_NUM[a] ?? 0) * 10 + (b ? (CN_NUM[b] ?? 0) : 0);
  }
  return CN_NUM[s];
}

/** 地址里的楼层记号：'G'、'UG'、'LG'、'B'、'M' 或 ≥ 1 的层数（中英文写法都认）。 */
export function parseFloors(addr: string | null | undefined): Set<FloorToken> {
  const out = new Set<FloorToken>();
  if (!addr) return out;
  const a = addr.toUpperCase().replace(/／/g, '/');
  if (/\bU\.?\s?G\/?\.?F\b|UPPER GROUND/.test(a)) out.add('UG');
  if (/\bL\.?\s?G\/?\.?F\b|LOWER GROUND/.test(a)) out.add('LG');
  if (/(?<![A-Z])G\s?\/\s?F|\bG\.F\b|GROUND FLOOR|\bGF\b|地下|地舖|地鋪|地庄/.test(a)) out.add('G');
  if (/BASEMENT|\bB\d?\/F\b|地庫|地牢/.test(a)) out.add('B');
  if (/\bM\/F\b|MEZZANINE|閣樓/.test(a)) out.add('M');
  // 「B1/F」是地库，不是 1 楼
  for (const m of a.matchAll(/(?<![\d/B])(\d{1,2})\s*(?:\/|-)?\s*F\b\.?/g)) out.add(Number(m[1]));
  for (const m of a.matchAll(/(\d{1,2})\s*(?:ST|ND|RD|TH)\s+FLOOR/g)) out.add(Number(m[1]));
  // 「LEVEL n」：n ≥ 2 当楼上（LEVEL 1 在有的商场是地面层，不认）
  for (const m of a.matchAll(/\bLEVELS?\s*(\d{1,2})(?:\s*(?:-|&|AND|TO)\s*(\d{1,2}))?/g)) {
    const lo = Number(m[1]);
    const hi = m[2] ? Number(m[2]) : lo;
    if (lo >= 2 && hi >= lo && hi <= 80) for (let v = lo; v <= hi; v++) out.add(v);
  }
  const range = (lo: number, hi: number, cap: boolean): void => {
    if (cap && !(lo < hi && hi <= 80)) return;
    for (let v = lo; v <= hi; v++) out.add(v);
  };
  for (const m of a.matchAll(/(\d{1,2})\s*\/F\s*-\s*(\d{1,2})\s*\/F/g)) range(Number(m[1]), Number(m[2]), false);
  for (const m of a.matchAll(/(\d{1,2})\s*-\s*(\d{1,2})\s*\/F/g)) range(Number(m[1]), Number(m[2]), true);
  for (const m of addr.matchAll(/([0-9一二三四五六七八九十]{1,3})\s*(?:字)?樓/g)) {
    const v = cnToInt(m[1]!);
    if (v) out.add(v);
  }
  for (const m of a.matchAll(/(?:ROOM|RM\.?|FLAT|UNIT|SUITE)\s*(\d{1,2})\s*[A-Z]\b/g)) out.add(Number(m[1]));
  for (const m of a.matchAll(/(?:ROOM|RM\.?|FLAT|UNIT|SUITE|OFFICE)\s*[A-Z]?(\d{3,4})/g)) {
    const v = Math.floor(Number(m[1]) / 100);
    if (v >= 1 && v <= 80) out.add(v);
  }
  for (const m of addr.matchAll(/(\d{3,4})\s*室/g)) {
    const v = Math.floor(Number(m[1]) / 100);
    if (v >= 1 && v <= 80) out.add(v);
  }
  for (const m of a.matchAll(/(FIRST|SECOND|THIRD|FOURTH|FIFTH)\s+FLOOR/g)) {
    out.add(({ FIRST: 1, SECOND: 2, THIRD: 3, FOURTH: 4, FIFTH: 5 } as Record<string, number>)[m[1]!]!);
  }
  return out;
}

export function floorClass(floors: ReadonlySet<FloorToken>): FloorClass {
  if (floors.size === 0) return 'unknown';
  if (floors.has('G') || floors.has('UG')) return 'G';
  if ([...floors].every((f) => f === 'B' || f === 'LG')) return 'below';
  return 'upper';
}

/** 港铁站内（大堂、月台层的铺位）：不在街面。 */
export const IN_MTR = /\bMTR\b|港鐵|地鐵站|CONCOURSE|KIOSK|\bSTATION\s*(?:\(|CONCOURSE|EXIT)/i;

/**
 * 商场 / 商场式大厦内的铺位（地址写 G/F 也在室内，不是街面铺位；规格 §1.3-7 的 upper_or_basement）：
 * 通用词（Arcade、Mall、Shopping Centre、商場、購物、Counter / 專櫃）、商场式的铺号（Shop G05、G16-G19：地下有十几间铺的拱廊编号），
 * 加规格点名的走廊上的几座室内商场。
 */
export const IN_MALL =
  /\bSHOPS?\s*(?:NOS?\.?\s*)?G-?\d{2}[A-Z]?\b|G\d{2}[A-Z]?\s*號?\s*(?:舖|鋪)|\bCOUNTER\b|專櫃|\bARCADE\b|\bMALL\b|SHOPPING\s+(?:CENTRE|CENTER|ARCADE)|商場|購物|PACIFIC\s+PLACE|太古廣場|ADMIRALTY\s+CENTRE|海富中心|UNITED\s+CENTRE|統一中心|MAN\s+YEE|萬宜|INFINITUS\s+PLAZA|無限極廣場|QUEENSWAY\s+PLAZA|金鐘廊/i;

/** 地址里的铺号（Shop 12A、C舖、地下3號舖 → '12A'、'C'、'3'）；没有时 null。 */
export function parseShopNo(addr: string | null | undefined): string | null {
  if (!addr) return null;
  // 一个铺号：字母 + 数字（G-3、12A、G04）或单个字母；后面跟着 /F 的数字是楼层，不是铺号
  const one = String.raw`(?:[A-Z]?-?\d{1,4}[A-Z]?(?!\s*\/\s*F)|[A-Z]\d?(?![A-Z0-9/]))`;
  const en = new RegExp(String.raw`\bSHOPS?\s*(?:NOS?\.?\s*)?(${one}(?:\s*(?:-|&|AND|TO|,)\s*${one})*)`, 'i').exec(addr);
  if (en) return en[1]!.replace(/\s+/g, ' ').toUpperCase();
  const zh = /([A-Za-z]?-?\d{0,4}[A-Za-z]?(?:\s*[-–至及]\s*[A-Za-z]?-?\d{1,4}[A-Za-z]?)*)\s*號?\s*(?:舖|鋪|铺)/.exec(addr);
  if (zh && zh[1]) return zh[1].replace(/\s+/g, '').toUpperCase();
  return null;
}

/** 电车走过的街（D-6）与环线旁的街：代号 → 写法（中英文、常见缩写）。 */
export type StreetCode = 'DVRW' | 'DVRC' | 'QWAY' | 'HENN' | 'JOHN' | 'CRC' | 'CRW' | 'MORR' | 'NMKT';
const STREETS: readonly (readonly [StreetCode, RegExp])[] = [
  ['DVRW', /(?:DES\s*VOEUX|DEFU)\s*R(?:OA)?D\.?\s*W(?:EST|\.)?\b|德輔道西/gi],
  ['DVRC', /(?:DES\s*VOEUX|DEFU)\s*R(?:OA)?D(?!\.?\s*W(?:EST|\.)?\b)\.?(?:\s*,?\s*C(?:ENTRAL|\.)?\b)?|德輔道(?!西)中?/gi],
  ['QWAY', /QUEENSWAY|金鐘道/gi],
  ['HENN', /HENNESSY\s*R(?:OA)?D|軒尼詩道/gi],
  ['JOHN', /JOHNSTON\s*R(?:OA)?D|莊士敦道/gi],
  ['CRC', /CONNAUGHT\s*R(?:OA)?D\.?\s*C(?:ENTRAL|\.)?|干諾道中/gi],
  ['CRW', /CONNAUGHT\s*R(?:OA)?D\.?\s*W(?:EST|\.)?|干諾道西/gi],
  ['MORR', /MORRISON\s*ST|摩利臣街/gi],
  ['NMKT', /NEW\s*MARKET\s*ST|新街市街/gi],
];
/** 探针的「走廊街」（门牌地名册的键只收这些街）。 */
export const CORRIDOR_STREETS: ReadonlySet<StreetCode> = new Set(['DVRC', 'DVRW', 'QWAY', 'HENN', 'JOHN', 'CRC', 'MORR', 'NMKT']);

export interface AddrStreet {
  code: StreetCode;
  /** 门牌号（区间的起止；只有一个号时 hi = lo；认不出时 null）。 */
  lo: number | null;
  hi: number | null;
}

/** 地址里出现的走廊街及其门牌号（中英文；号在街名前或后）。 */
export function parseStreets(addr: string | null | undefined): AddrStreet[] {
  const out: AddrStreet[] = [];
  if (!addr) return out;
  const a = addr.replace(/(?<=[㐀-鿿])\s+(?=[㐀-鿿])/g, '');
  for (const [code, pat] of STREETS) {
    for (const m of a.matchAll(pat)) {
      const pre = a.slice(Math.max(0, m.index - 16), m.index);
      const post = a.slice(m.index + m[0].length, m.index + m[0].length + 14);
      let lo: number | null = null;
      let hi: number | null = null;
      // 英文写法门牌在街名前；中文写法（街名是汉字）门牌一律在街名后，前面的数字是上一条街的号
      const mm = CJK.test(m[0]) ? null : /(\d{1,4})\s*[A-Z]?\s*(?:-\s*(\d{1,4})\s*[A-Z]?)?\s*(?:號|号)?\s*,?\s*$/i.exec(pre);
      if (mm && !/(\/F|FLOOR|SHOP|ROOM|RM|UNIT|FLAT|SUITE)\s*\d*\s*[A-Z]?\s*(?:-\s*\d+)?\s*,?\s*$/i.test(pre)) {
        lo = Number(mm[1]);
        hi = mm[2] ? Number(mm[2]) : lo;
      }
      if (lo === null) {
        const m2 = /^[\s,]*(?:NO\.?\s*)?(\d{1,4})\s*[A-Z]?(?:\s*-\s*(\d{1,4}))?\s*(?:號|号)?/i.exec(post);
        if (m2) {
          lo = Number(m2[1]);
          hi = m2[2] ? Number(m2[2]) : lo;
        }
      }
      // 中英混排「137 德輔道中」：街名是汉字、后面没有号时，才认前面用空白隔开的数字
      if (lo === null && CJK.test(m[0])) {
        const m3 = /(?:^|[\s,])(\d{1,4})\s*[A-Z]?(?:\s*-\s*(\d{1,4})\s*[A-Z]?)?\s+$/i.exec(pre);
        if (m3) {
          lo = Number(m3[1]);
          hi = m3[2] ? Number(m3[2]) : lo;
        }
      }
      if (lo !== null && hi !== null && (hi < lo || hi - lo > 60)) hi = lo;
      out.push({ code, lo, hi });
    }
  }
  return out;
}

/** 门牌区间覆盖的号（香港门牌单双分两侧：同奇偶，步长 2）。 */
export function streetNumbers(s: AddrStreet): number[] {
  if (s.lo === null) return [];
  const out: number[] = [];
  for (let v = s.lo; v <= (s.hi ?? s.lo); v += 2) out.push(v);
  return out;
}

/**
 * 英文地址里「门牌 + 街名」的街，去掉 tram 里的走廊街：地址同时写了电车街与别的街（通街大厦、转角楼的几个门牌）时，
 * 铺面朝哪条街无从判断。返回别的街名（大写，去空白）。
 */
export function otherNumberedStreets(addr: string | null | undefined, tram: ReadonlySet<StreetCode>): string[] {
  const out = new Set<string>();
  if (!addr) return [];
  const a = addr.toUpperCase();
  const rx = /(?:NOS?\.?\s*)?\d{1,4}[A-Z]?(?:\s*(?:-|&|AND|,)\s*\d{1,4}[A-Z]?)*\s+((?:[A-Z][A-Z'’.]*\s+){1,4}(?:STREET|ROAD|LANE|TERRACE|AVENUE|PLACE|SQUARE)(?:\s+(?:CENTRAL|WEST|EAST))?)\b/g;
  for (const m of a.matchAll(rx)) {
    const name = m[1]!.replace(/\s+/g, ' ').trim();
    const codes = parseStreets(`1 ${name}`).map((s) => s.code);
    if (codes.some((c) => tram.has(c))) continue;
    out.add(name);
  }
  return [...out];
}

/** 铺号的「区」前缀（C2D3 → C2、C1A → C1；没有字母 + 数字开头的返回 null）。 */
export function shopBlocks(shopNo: string | null): string[] {
  if (!shopNo) return [];
  return [...new Set([...shopNo.matchAll(/\b([A-Z]\d)[A-Z0-9]*/g)].map((m) => m[1]!))];
}

/** 地址写的是别处（九龙、新界、澳门……）：点位即使落在走廊上也是错的。 */
export const FAR_PLACES =
  /KOWLOON|九龍|MONG KOK|旺角|TSIM SHA TSUI|尖沙咀|CAUSEWAY BAY|銅鑼灣|KWUN TONG|觀塘|SHA TIN|沙田|TSUEN WAN|荃灣|YAU MA TEI|油麻地|SHANGHAI ST|上海街|NORTH POINT|北角|QUARRY BAY|鰂魚涌|ABERDEEN|香港仔|KENNEDY TOWN|堅尼地城|SAI YING PUN|西營盤|SHENZHEN|深圳|MACAU|澳門|NEW TERRITORIES|新界/i;

/** 地址里有「门牌 + 街」但不是走廊街。 */
export function hasOtherStreet(addr: string | null | undefined): boolean {
  return !!addr && /\d/.test(addr) && /(street|st\b|road|rd\b|lane|terrace|街|道|里)/i.test(addr);
}

/** 街名比较键：英文小写、Street/Road 缩写统一、去标点；中文去空白。 */
function streetKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/\bstreet\b|\bst\b\.?/g, 'st')
    .replace(/\broad\b|\brd\b\.?/g, 'rd')
    .replace(/\bcentral\b|\bc\b\.?(?=\s|,|$)/g, 'c')
    .replace(/\bwest\b|\bw\b\.?(?=\s|,|$)/g, 'w')
    .replace(/\beast\b|\be\b\.?(?=\s|,|$)/g, 'e')
    .replace(/[^a-z0-9㐀-鿿]+/g, ' ')
    .trim();
}

/** 地址是否点名了这条路（路名取自 central.json 的 Road.name，中英文任一对上即可；整词匹配）。 */
export function addressNamesRoad(addr: string | null | undefined, road: { zh?: string; en?: string }): boolean {
  if (!addr) return false;
  const a = ` ${streetKey(addr)} `;
  if (road.en) {
    const k = streetKey(road.en);
    if (k.length >= 4 && a.includes(` ${k} `)) return true;
  }
  if (road.zh) {
    const k = road.zh.replace(/\s+/g, '');
    if (k.length >= 2 && addr.replace(/\s+/g, '').includes(k)) return true;
  }
  return false;
}

/** 地址里像楼名的片段（逗号分段里以楼宇标志词结尾的；中文地址里「…大廈 / 中心 / 大樓 / 廣場 / 商場」）。只用于比较，不输出。 */
export function addressBuildingNames(addr: string | null | undefined): string[] {
  const out: string[] = [];
  if (!addr) return out;
  for (const seg of addr.split(/[,;，；]/)) {
    const s = seg.replace(/\s+/g, ' ').trim();
    if (LATIN.test(s) && /\b(?:building|bldg\.?|centre|center|tower|house|mansion|plaza|court|arcade|mall|market)$/i.test(s) && !/^\d/.test(s)) {
      const name = s.replace(/^(?:shops?|rooms?|units?|flats?|suites?|portion[s]? of|g\/f|[0-9a-z]{1,4}\/f)\b[^,]*?\s(?=[A-Z])/i, '').trim();
      if (name.length >= 6) out.push(name);
    }
  }
  for (const m of addr.matchAll(/([㐀-鿿]{2,8}?(?:商業大廈|大廈|大樓|中心|廣場|商場|街市|樓))(?=[^㐀-鿿]|地下|地舖|地庫|閣樓|[0-9一二三四五六七八九十]|$)/g)) {
    const name = m[1]!.replace(/^.*?(?:號|号|道中|道西|道東|街|道)(?=[㐀-鿿]{2})/, '');
    if (name.length >= 3 && !/^(?:地下|閣樓|地庫)/.test(name)) out.push(name);
  }
  return out;
}

// ---------------------------------------------------------------- 类别

/** 管线内部的类别（探针的代号）；输出时映射成 ShopCategory。 */
export type Cat =
  | 'atm' | 'bank' | 'money_exchange' | 'pawn' | 'jewellery_watch' | 'convenience' | 'supermarket' | 'pharmacy_cosmetics'
  | 'cafe_bakery' | 'fast_food' | 'bar' | 'restaurant' | 'cha_chaan_teng' | 'dept_store' | 'fashion' | 'electronics_mobile' | 'optical'
  | 'real_estate' | 'travel' | 'hotel' | 'clinic' | 'beauty' | 'gym' | 'education' | 'gov_civic' | 'religious' | 'office' | 'other_shop'
  | 'food_shop' | 'dried_seafood' | 'other';

const CAT_RULES: readonly (readonly [Cat, RegExp])[] = [
  ['atm', /\batm\b/],
  ['bank', /bank|credit_union/],
  ['money_exchange', /currency_exchange|money_transfer|exchange_service/],
  ['pawn', /pawn/],
  ['jewellery_watch', /jewel|watch/],
  ['convenience', /convenience/],
  ['supermarket', /supermarket|grocery|food_and_beverage_store/],
  ['pharmacy_cosmetics', /pharmac|drugstore|cosmetic|beauty_product|personal_care_and_beauty_store/],
  ['cafe_bakery', /bakery|cafe|coffee|tea_room|dessert|bubble_tea|juice|patisserie|cake|non_alcoholic/],
  ['fast_food', /fast_food|casual_eatery|food_court|noodle|congee|dim_sum/],
  ['bar', /\bbar\b|_bar|pub|lounge|night_club|nightclub|wine/],
  ['restaurant', /restaurant|eatery|food\b|dining|steakhouse|bistro|izakaya|sushi|hot_pot|barbecue/],
  ['dept_store', /department_store/],
  ['fashion', /fashion|apparel|cloth|shoe|boutique|handbag|leather|accessor|lingerie|tailor/],
  ['electronics_mobile', /electronic|mobile_phone|telecom|computer|camera|phone/],
  ['optical', /optic|eyewear|optometr/],
  ['real_estate', /real_estate/],
  ['travel', /travel/],
  ['hotel', /hotel|lodging|hostel|guest_house|serviced_apartment|motel|resort/],
  ['clinic', /doctor|clinic|dental|dentist|medical|hospital|health|chiropract|physio|diagnos|counsel|psych|medicine|therap|outpatient|surgeon|veterinar|rehab/],
  ['beauty', /beauty|salon|spa\b|nail|massage|hair|barber|skin|wellness|aesthetic/],
  ['gym', /gym|fitness|yoga|sport|martial|pilates|dance/],
  ['education', /school|education|tutor|college|university|learning|kindergarten|academy|language/],
  ['gov_civic', /government|police|post_office|embassy|consulate|community|civic|library|museum|social_service|public_service|non_profit|charity/],
  ['religious', /church|temple|worship|religio|mosque/],
  ['office', /lawyer|attorney|law_firm|legal|accountant|accounting|consult|professional|financial|insurance|office|b2b|agency|media|design|software|it_service|marketing|event|architect|engineer|business|investment|advertis|publish|recruit|employment|trading|import|export|manufactur|logistic|courier|shipping|broker|securities|stock|wealth|asset|venture|holding|tax|notary|translation|printing/],
  ['other_shop', /store|shop|retail|shopping|market|florist|flower|gift|book|stationer|toy|furniture|hardware|antique|art_gallery|second_hand|tobacco|liquor|pet|photo|music|sporting_goods|kitchen|home_goods/],
];

/** Overture 的类别词（taxonomy.primary、basic_category、hierarchy）→ 内部类别。 */
export function categoryOf(...keys: (string | null | undefined)[]): Cat {
  const s = keys.filter(Boolean).join(' ').toLowerCase();
  if (!s) return 'other';
  for (const [c, pat] of CAT_RULES) if (pat.test(s)) return c;
  return 'other';
}

/** 名称里的行业字眼（规格 §1.3-2）：海味 / 參茸 / 藥材 / 乾貨 / 燕窩 → 海味；押 → 押店；找換 / Money Exchange → 找换；茶餐廳 / 冰室 / 粉麵 / 粥 → 茶餐厅。 */
export function categoryFromName(zh: string | null | undefined, en: string | null | undefined, cat: Cat): Cat {
  const z = zh ?? '';
  const e = en ?? '';
  if (/海味|參茸|藥材|乾貨|燕窩/.test(z)) return 'dried_seafood';
  if (/(?:大押|押$)/.test(z) || /\bpawn\s*(?:shop|broker)/i.test(e)) return 'pawn';
  if (/找換|兌換/.test(z) || /money\s*exchange|currency\s*exchange|\bforex\b/i.test(e)) return 'money_exchange';
  if (/便利店/.test(z) || /\bconvenience\b/i.test(e)) return 'convenience';
  if (/超級市場|超市/.test(z) || /\bsupermarket\b/i.test(e)) return 'supermarket';
  if ((cat === 'restaurant' || cat === 'cafe_bakery' || cat === 'fast_food' || cat === 'food_shop') && /茶餐廳|茶餐室|冰室|冰廳|粉麵|麵家|粥/.test(z)) return 'cha_chaan_teng';
  // 食物制造厂牌照（咖啡亭、饼店、茶饮）按名称归到咖啡饼店
  if (cat === 'food_shop' && (/咖啡|餅|麵包|茶|甜品/.test(z) || /coffee|caf[eé]|caff[eè]|bakery|\btea\b|dessert|patisserie/i.test(e))) return 'cafe_bakery';
  return cat;
}

/** 这些类别的铺通常开在街面（探针的 STREET_FRONT_CATS；只用于统计与上层招牌的筛选，不用来判楼层——D-5）。 */
export const STREET_FRONT_CATS: ReadonlySet<Cat> = new Set<Cat>([
  'atm', 'bank', 'money_exchange', 'pawn', 'jewellery_watch', 'convenience', 'supermarket', 'pharmacy_cosmetics', 'cafe_bakery', 'fast_food',
  'bar', 'restaurant', 'cha_chaan_teng', 'dept_store', 'fashion', 'electronics_mobile', 'optical', 'real_estate', 'travel', 'food_shop',
  'other_shop', 'dried_seafood',
]);

export const CAT_CODE: Record<Cat, ShopCategory> = {
  atm: ShopCategory.Bank,
  bank: ShopCategory.Bank,
  money_exchange: ShopCategory.MoneyExchange,
  pawn: ShopCategory.Pawn,
  jewellery_watch: ShopCategory.JewelleryWatch,
  convenience: ShopCategory.Convenience,
  supermarket: ShopCategory.Supermarket,
  pharmacy_cosmetics: ShopCategory.PharmacyCosmetics,
  cafe_bakery: ShopCategory.CafeBakery,
  fast_food: ShopCategory.FastFood,
  bar: ShopCategory.Bar,
  restaurant: ShopCategory.Restaurant,
  cha_chaan_teng: ShopCategory.ChaChaanTeng,
  dept_store: ShopCategory.DeptStore,
  fashion: ShopCategory.Fashion,
  electronics_mobile: ShopCategory.Electronics,
  optical: ShopCategory.Optical,
  real_estate: ShopCategory.RealEstate,
  travel: ShopCategory.Travel,
  hotel: ShopCategory.Hotel,
  clinic: ShopCategory.Clinic,
  beauty: ShopCategory.Beauty,
  gym: ShopCategory.Office,
  education: ShopCategory.Office,
  gov_civic: ShopCategory.Office,
  religious: ShopCategory.Office,
  office: ShopCategory.Office,
  other_shop: ShopCategory.OtherShop,
  food_shop: ShopCategory.FoodShop,
  dried_seafood: ShopCategory.DriedSeafood,
  other: ShopCategory.Office,
};
