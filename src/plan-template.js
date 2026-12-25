/**
 * 活動方向範本
 *
 * 依節慶套用固定句型，沒有參考本期數據，因此預設不放進報告，放進去時也會標明是範本。
 */
const SEASONS = {
  ecoco: {
    holidays: {
      1: { name: '元旦 / 尾牙', concept: '大掃除空瓶回收', seasonId: '冬' },
      2: { name: '春節 / 元宵', concept: '走春飲品回收', seasonId: '冬' },
      3: { name: '植樹節 / 春分', concept: '植樹與綠色循環', seasonId: '春' },
      4: { name: '兒童節(4/4) / 地球日(4/22)', concept: '小小永續英雄', seasonId: '春' },
      5: { name: '母親節', concept: '家庭回收總動員', seasonId: '春' },
      6: { name: '世界環境日(6/5)', concept: '夏季飲品爆量回收', seasonId: '夏' },
      7: { name: '暑假開始 / 手搖飲旺季', concept: '降溫飲料杯大作戰', seasonId: '夏' },
      8: { name: '父親節 / 氣候高峰', concept: '減碳降溫大行動', seasonId: '夏' },
      9: { name: '中秋節 / 烤肉季', concept: '烤肉飲品空瓶整理', seasonId: '秋' },
      10: { name: '雙十節 / 萬聖節', concept: '家電汰換廢電池', seasonId: '秋' },
      11: { name: '雙11 / 網購季', concept: '過度包裝與減量', seasonId: '秋' },
      12: { name: '聖誕節 / 跨年', concept: '年末斷捨離舊抽屜電池', seasonId: '冬' },
    },
    painPoints: {
      春: '春休連假出遊頻繁，產生較多寶特瓶與手搖杯空瓶',
      夏: '夏日炎熱，飲料杯與水瓶回收需求大幅增加，機台易滿',
      秋: '秋季家電與秋季大整理，許多家庭開始出清廢棄乾電池與舊手機',
      冬: '年末大掃除，清出許多積壓的各類回收空瓶與廢電池',
    },
  },
  fpg: {
    holidays: {
      1: { name: '元旦 / 尾牙', concept: '過年大掃除準備', seasonId: '冬' },
      2: { name: '春節 / 情人節 / 元宵', concept: '感冒交叉感染防護', seasonId: '冬' },
      3: { name: '婦女節 / 春分', concept: '換季衣物整理 / 花粉過敏', seasonId: '春' },
      4: { name: '兒童節(4/4) / 地球日(4/22)', concept: '小兒肌膚保護 / 梅雨防霉', seasonId: '春' },
      5: { name: '母親節 / 世界候鳥日', concept: '換季除蟎防霉', seasonId: '春' },
      6: { name: '世界環境日(6/5) / 夏至', concept: '換季出汗 / 洗衣頻率增加', seasonId: '夏' },
      7: { name: '暑假開始 / 地球日延伸', concept: '防蟎抗菌需求上升 / 缺水節水', seasonId: '夏' },
      8: { name: '父親節(8/8) / 七夕', concept: '運動汗味 / 衣物異味殘留', seasonId: '夏' },
      9: { name: '中秋節 / 世界清潔日', concept: '烤肉異味去除', seasonId: '秋' },
      10: { name: '國慶日 / 萬聖節', concept: '換季棉被清洗 / 乾燥靜電', seasonId: '秋' },
      11: { name: '光棍節 / 感恩節', concept: '灰塵塵蟎 / 冬衣整理', seasonId: '秋' },
      12: { name: '聖誕節 / 跨年', concept: '冷水洗衣效果 / 冬衣除蟎', seasonId: '冬' },
    },
    painPoints: {
      春: '春天氣候多變，常遇到換季過敏與梅雨悶臭困擾',
      夏: '炎熱夏季容易有流汗異味殘留及頻繁洗滌、防蟎需求',
      秋: '秋天面臨換季被毯清洗與乾燥引起的靜電與塵蟎問題',
      冬: '冬季水溫低，冷水洗衣溶解度受限，也要提防家人交叉感染',
    },
  },
};

/**
 * 從報告期間結束後的下個月開始，列出三個月的活動方向
 * @returns {{timing: string, direction: string, material: string, benefit: string}[]}
 */
function buildPlanTemplate(brandKey, brandName, endDate) {
  const isEcoco = brandKey === 'ecoco';
  const { holidays, painPoints } = SEASONS[isEcoco ? 'ecoco' : 'fpg'];
  const endMonth = Number(endDate.slice(5, 7));
  const [first, second, third] = [1, 2, 3].map((offset) => {
    const month = ((endMonth - 1 + offset) % 12) + 1;
    return { timing: `${month} 月（${holidays[month].name}）`, ...holidays[month] };
  });

  return [
    {
      timing: first.timing,
      direction: '節慶行銷與痛點解答',
      material: '情境短影音、步驟圖卡',
      benefit: isEcoco
        ? `以${painPoints[first.seasonId]}為切入點，提醒民眾帶著空瓶或電池到 ECOCO 機台回收，賺點數也做環保。`
        : `以${painPoints[first.seasonId]}為切入點，帶出${brandName}補充站的便利與無殘留特性。`,
    },
    {
      timing: second.timing,
      direction: '互動式主題徵文',
      material: '抽獎圖文',
      benefit: isEcoco
        ? `結合「${second.name}」，以「${second.concept}」為題，邀請粉絲留言曬出回收成果。`
        : `結合「${second.name}」，以「${second.concept}」為題，邀請粉絲留言分享做法。`,
    },
    {
      timing: third.timing,
      direction: '知識懶人包',
      material: '相簿型圖卡',
      benefit: isEcoco
        ? '說明常見的「不能投的規格與材質」，減少現場客訴。'
        : `針對${painPoints[third.seasonId]}，解析洗劑成分與正確用法。`,
    },
    {
      timing: '常態',
      direction: isEcoco ? 'App 操作教學、機台擴點快報' : '新手指南、補充站地圖',
      material: '單圖加留言區連結',
      benefit: isEcoco
        ? '持續提供最新機台位置與點數折抵教學，解決新用戶不會用或找不到的問題。'
        : '持續提供最新補充站位置與機台教學，解決新客找不到或不會用的問題。',
    },
  ];
}

module.exports = { buildPlanTemplate };
