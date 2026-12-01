/**
 * 游戏内 UI（M0）：标题牌、机位按钮、常驻地图署名、鸣谢按钮与鸣谢页、竖屏旋转提示。
 */
import { sourceFileUrl, SOURCE_TREE_URL, type CityMeta } from '@central/data';
import { h } from './dom';

/** 常驻屏幕的地图署名（点一下打开鸣谢页）；分段不拆行，窄屏只在「·」处换行。 */
export const MAP_CREDIT = ['© OpenStreetMap contributors', 'Overture Maps Foundation', '香港特區政府（CSDI）'];

const ODBL_URL = 'https://opendatacommons.org/licenses/odbl/1-0/';
const CSDI_TERMS_URL = 'https://portal.csdi.gov.hk/csdi-webpage/doc/TNC';
/** [r6:data] Overture places 的许可（协议要求随数据提供协议文本或其链接）。 */
const CDLA_URL = 'https://cdla.dev/permissive-2-0/';

export interface HudOptions {
  presets: readonly { id: string; label: string }[];
  active: string;
  onPreset: (id: string) => void;
  meta: CityMeta;
  /** 「聲音」开关（R2：电车叮叮铃）：muted 为开场状态，onToggle 收到新的静音状态。 */
  sound?: { muted: boolean; onToggle: (muted: boolean) => void }; // [r2:trams]
  /** 「搭電車」跟车机位：onRide 返回是否进入跟车。 */
  ride?: { onRide: () => boolean; onFront?: () => void }; // [r2:trams] [r4:street] onFront：搭车时「向前」回正
}

/** 港府数据（CSDI 条款）的 license 标记，与管线 terrain-refs.ts 一致。 */
const CSDI_LICENSE = 'CSDI-Terms';

const link = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener' }, text);

function creditsPanel(meta: CityMeta, close: () => void): HTMLElement {
  const gov = meta.sources.some((s) => s.license === CSDI_LICENSE);
  const tomtom = meta.sources.some((s) => s.id.endsWith('/tomtom'));
  const sources = h(
    'ul',
    {},
    ...meta.sources.map((s) => {
      const li = h('li', {}, `${s.attribution}（${s.license}）`);
      if (s.url) li.append(' ', link(s.url, '來源'));
      return li;
    }),
  );
  const closeBtn = h('button', { class: 'chip close', type: 'button' }, '關閉');
  closeBtn.addEventListener('click', close);
  return h(
    'div',
    { class: 'panel', role: 'dialog', 'aria-label': '鳴謝 Credits' },
    closeBtn,
    h('h2', {}, '鳴謝 / Credits'),
    h('div', {}, '地圖數據 © OpenStreetMap contributors · Overture Maps Foundation'),
    sources,
    h(
      'p',
      {},
      gov ? '道路、海岸與區域數據' : '道路與建築數據',
      `來自 Overture Maps Foundation 發佈的 ODbL 數據（主要源自 OpenStreetMap${tomtom ? '，少量路段來自 TomTom' : ''}），按 `,
      link(ODBL_URL, 'Open Database License (ODbL) 1.0'),
      ' 提供。本作的衍生數據庫 ',
      // central.json 以 application/json 送出，可直接開；.txt 在部分伺服器會被當成下載，改連源碼倉庫的版本
      link('city/central.json', 'central.json'),
      '、原始快照與生成方法（離線管線 central/citymap）公開於',
      link(SOURCE_TREE_URL, '源碼倉庫'),
      '；授權聲明見 ',
      link(sourceFileUrl('client/public/city/LICENSE-ODbL.txt'), 'LICENSE-ODbL.txt'),
      '，完整署名見 ',
      link(sourceFileUrl('client/public/city/ATTRIBUTION.txt'), 'ATTRIBUTION.txt'),
      '。',
    ),
    h(
      'p',
      {},
      '樣板段（上環德輔道中）的店面貼面取自 Wikimedia Commons 上的街頭照片，按 CC BY-SA 4.0 或 CC0 授權，經裁正、調色與加工；逐張出處與作者見 ',
      link('city/street/photos.json', 'photos.json'),
      '。照片中出現的店名、招牌與標誌屬其各自所有人，與本作無關。',
    ), // [slice]
    h(
      'p',
      {},
      '行人的人體模型以 MakeHuman（MPFB2）的基礎網格、體型與骨架生成，資產按 CC0 1.0 公開；衣著、貼圖與步行動畫由本作的腳本製作。出處見 ',
      link('city/models/people/people.json', 'people.json'),
      '。',
    ), // [models:ppl]
    gov
      ? h(
          'p',
          {},
          '建築輪廓與高度、三維建築模型及其照片紋理（地政總署）及地形（土木工程拓展署）來自香港特別行政區政府，經空間數據共享平台（CSDI）取得，按 ',
          link(CSDI_TERMS_URL, 'CSDI 使用條款'),
          ' 使用，不屬 ODbL 數據；資料的知識產權屬香港特別行政區政府所有，政府不對本作負責，亦不代表政府認可。',
        )
      : '',
    h(
      'p',
      { class: 'note' },
      '地標的外觀（造型與照片紋理）取自地政總署的三維建築模型及其照片紋理，夜景燈光按實拍照片重現；地標名稱是這些建築的真實名稱，照片紋理上原有的字樣照錄，本作沒有另加任何標誌。本作是獨立的原創作品，與這些建築的業主、使用者及名稱所指的公司、機構均無關聯，亦不代表其認可。',
    ),
    h(
      'p',
      { class: 'note' },
      '電車、巴士、小巴、的士、渡輪及港鐵的名稱、塗裝與標誌屬各營運商所有，站名與目的地按數據照錄，僅用以重現街景；各營運商及站名提及的建築、機構與本作沒有關聯，亦不代表其認可；車身廣告均為虛構。本作只作非商業的學習與研究用途。',
    ),
    // [r6:data] 负责人 D7（2026-11-28）：电车走廊铺面招牌上的真实店名——来源、免责说明与字体许可（没有这一层数据时不显示）
    meta.shops
      ? h(
          'p',
          { class: 'note' },
          '部分資料來源：食物環境衞生署、香港金融管理局、衞生署及民政事務總署（經空間數據共享平台）；Overture Maps Foundation 地點數據（',
          link(CDLA_URL, 'CDLA-Permissive-2.0'),
          '）。招牌上的店名是這些商戶的真實名稱；本作只作非商業的學習與研究用途，與這些商戶無關，亦不代表其認可。招牌字體：Noto Sans CJK（SIL Open Font License 1.1）。',
          h(
            'span',
            { class: 'en' },
            ' Shop-sign data: Food and Environmental Hygiene Department, Hong Kong Monetary Authority, Department of Health and Home Affairs Department, ' +
              'HKSAR Government (via the CSDI Portal); Overture Maps Foundation places (CDLA-Permissive-2.0). The names on the shop signs are the real names of ' +
              'those businesses; this is a non-commercial study project and is not affiliated with or endorsed by them. Sign lettering: Noto Sans CJK ' +
              '(SIL Open Font License 1.1).',
          ),
        )
      : '',
    h('p', { class: 'note' }, `數據版本：${meta.build.pipelineVersion} · ${meta.build.inputsDigest.slice(0, 12)}`),
  );
}

export function createHud(parent: HTMLElement, opts: HudOptions): { setActive(id: string): void; setRide(on: boolean): void } {
  const badge = h('div', { class: 'badge' }, h('b', {}, '中環急件'), ' Central Rush ', h('span', { class: 'stage' }, '· R5 真實地標')); // [r45:int] 最新一轮（R4 電車街景之后并入 R5 真實地標）
  const buttons = opts.presets.map((p) => {
    const b = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(p.id === opts.active), 'data-preset': p.id }, p.label);
    b.addEventListener('click', () => opts.onPreset(p.id));
    return b;
  });
  // [r2:trams] 搭電車（跟车）与 聲音（开 / 关）两个按钮接在机位按钮后面
  const extra: HTMLElement[] = [];
  let rideBtn: HTMLElement | null = null;
  if (opts.ride) {
    const ride = opts.ride;
    rideBtn = h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', 'data-ride': '1' }, '搭電車');
    rideBtn.addEventListener('click', () => {
      const on = ride.onRide();
      for (const b of buttons) b.setAttribute('aria-pressed', 'false');
      rideBtn!.setAttribute('aria-pressed', String(on));
      frontBtn?.toggleAttribute('hidden', !on); // [r4:street]
    });
    extra.push(rideBtn);
  }
  let frontBtn: HTMLElement | null = null; // [r4:street] 搭车时才出现的「向前」：把转头看的视线转回车头前方
  if (opts.ride?.onFront) { // [r4:street]
    const onFront = opts.ride.onFront; // [r4:street]
    frontBtn = h('button', { class: 'chip', type: 'button', 'data-front': '1', hidden: '' }, '向前'); // [r4:street]
    frontBtn.addEventListener('click', () => onFront()); // [r4:street]
    extra.push(frontBtn); // [r4:street]
  } // [r4:street]
  if (opts.sound) {
    const sound = opts.sound;
    let muted = sound.muted;
    const label = () => (muted ? '聲音：關' : '聲音：開');
    const btn = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(!muted), 'data-sound': '1' }, label());
    btn.addEventListener('click', () => {
      muted = !muted;
      btn.textContent = label();
      btn.setAttribute('aria-pressed', String(!muted));
      sound.onToggle(muted);
    });
    extra.push(btn);
  }
  const presets = h('div', { class: 'presets', role: 'toolbar', 'aria-label': '機位' }, ...buttons, ...extra);
  const overlay = h('div', { class: 'overlay', hidden: '' });
  const closeOverlay = () => overlay.setAttribute('hidden', '');
  const openOverlay = () => overlay.removeAttribute('hidden');
  overlay.append(creditsPanel(opts.meta, closeOverlay));
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeOverlay();
  });
  const credits = h('button', { class: 'chip credits-btn', type: 'button' }, '鳴謝', h('span', { class: 'en' }, ' / Credits'));
  credits.addEventListener('click', openOverlay);
  // 地图署名常驻屏幕（OSMF 署名指引：交互地图上的署名应一直可见）
  const credit = h(
    'button',
    { class: 'map-credit', type: 'button', 'aria-label': `地圖數據 ${MAP_CREDIT.join('、')}` },
    ...MAP_CREDIT.flatMap((t, i) => [...(i > 0 ? [' · '] : []), h('span', {}, t)]),
  );
  credit.addEventListener('click', openOverlay);
  const dock = h('div', { class: 'dock' }, presets, credit);
  const hint = h('div', { class: 'hint' }, '橫放手機，視野更闊');
  setTimeout(() => (hint.style.opacity = '0'), 5000);
  parent.append(badge, dock, credits, hint, overlay);
  return {
    setActive(id) {
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.preset === id));
      rideBtn?.setAttribute('aria-pressed', 'false'); // [r2:trams]
      frontBtn?.toggleAttribute('hidden', true); // [r4:street]
    },
    setRide(on) {
      rideBtn?.setAttribute('aria-pressed', String(on)); // [r2:trams]
      frontBtn?.toggleAttribute('hidden', !on); // [r4:street]
    },
  };
}
