/* ============================================================
 * HIBISCUS ANALYZER - ニューキングハナハナV-30 設定判別エンジン（プロ仕様ベイズ推定）
 * ------------------------------------------------------------
 * 【設定別理論値テーブル】（実戦解析データ準拠・分母表記・実機5段階）
 *   設定1 : BIG 1/299  REG 1/496  ベル 1/7.59  REG中スイカ 1/110  BIG中スイカ 1/48
 *   設定2 : BIG 1/290  REG 1/475  ベル 1/7.47  REG中スイカ 1/95   BIG中スイカ 1/44
 *   設定3 : BIG 1/278  REG 1/450  ベル 1/7.43  REG中スイカ 1/90   BIG中スイカ 1/40
 *   設定4 : BIG 1/266  REG 1/415  ベル 1/7.33  REG中スイカ 1/80   BIG中スイカ 1/36
 *   設定V : BIG 1/253  REG 1/372  ベル 1/7.28  REG中スイカ 1/64   BIG中スイカ 1/32
 * ============================================================ */

// 実機通りの5段階のみ
const SETTING_ORDER = ['setting1', 'setting2', 'setting3', 'setting4', 'settingV'];

// BIG 1回あたりのスイカ抽選対象ゲーム数
const BIG_SUIKA_GAMES = 24;
// REG 1回あたりのスイカ抽選対象ゲーム数
const REG_SUIKA_GAMES = 10;

// 既知設定の理論値（分母。prob = 1/denominator）
const HANAHANA_BASE_SETTINGS = {
  setting1: { name: '設定1', BIG: 299, REG: 496, BEL: 7.59, REG_SUIKA: 110, BIG_SUIKA: 48.0, NORM_SUIKA: 34.0, NORM_CHERRY: 6.2 },
  setting2: { name: '設定2', BIG: 290, REG: 475, BEL: 7.47, REG_SUIKA: 95,  BIG_SUIKA: 44.0, NORM_SUIKA: 32.0, NORM_CHERRY: 6.1 },
  setting3: { name: '設定3', BIG: 278, REG: 450, BEL: 7.43, REG_SUIKA: 90,  BIG_SUIKA: 40.0, NORM_SUIKA: 30.0, NORM_CHERRY: 5.9 },
  setting4: { name: '設定4', BIG: 266, REG: 415, BEL: 7.33, REG_SUIKA: 80,  BIG_SUIKA: 36.0, NORM_SUIKA: 28.0, NORM_CHERRY: 5.7 },
  settingV: { name: '設定V', BIG: 253, REG: 372, BEL: 7.28, REG_SUIKA: 64,  BIG_SUIKA: 32.0, NORM_SUIKA: 26.0, NORM_CHERRY: 5.5 }
};

/* ============================================================
 * 【尤度ウェイト・事前確率・信頼度定数】（実戦データで調整可能）
 * ============================================================ */
const HANAHANA_WEIGHTS = {
  bell:         0.45,  // ベルは1日単位で荒れるため過信防止で適度に重み付け
  regSuika:     1.0,   // REG中スイカ（REG回数×10Gを母数）
  bigSuika:     0.65,  // BIG中スイカ（BIG回数×24Gを母数とした二項尤度）
  sideLamp:     1.0,   // BIG後半ビタ押しサイドランプ色（奇偶＋虹判別）
  hibiscusReg:  1.0,   // REG終了時ハイビスカスランプ
  hibiscusBig:  0.8,   // BIG終了時ハイビスカスランプ
  specialBlink: 0.5,   // 特殊点滅（設定別対数重みで加算）
  retroSound:   0.5,   // レトロサウンド（設定別対数重みで加算）
  normalSuika:  0.35,  // 通常時スイカ（最新の総Gを母数）
  normalCherry: 0.35   // 通常時チェリー（最新の総Gを母数）
};

// サンプル信頼度: 総G数に応じた事後確率と事前分布の混合率
// 0G=0 / 1〜500G≒低信頼 / 2500G≒中信頼 / 5000G以上≒高信頼(95%)
function confidenceFor(totalG) {
  const g = Number(totalG);
  if (!isFinite(g) || g <= 0) return 0;
  return Math.min(0.95, 0.2 + (g / 5000) * 0.75);
}

// 非負整数への安全な変換（NaN / Infinity / 負数 / 非数値文字列を 0 に正規化）
function toNonNegInt(v) {
  const n = Number(v);
  return isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// ハイビスカスランプ色別の設定別対数重み（回数×この値を尤度へ加算）
// REG終了時: 白以外(青以上)が1回でも出れば設定1はハード除外（設定2以上濃厚法則）
//            虹は設定1・2・3をハード除外（設定4・Vのみに絞り込み）
const HIBISCUS_REG_LOGW = {
  setting1: { white:  0.15, blue: -0.80, yellow: -1.00, green: -1.20, purple: -1.60, rainbow: -2.40 },
  setting2: { white:  0.00, blue: -0.35, yellow: -0.55, green: -0.75, purple: -1.10, rainbow: -1.60 },
  setting3: { white: -0.10, blue:  0.10, yellow: -0.05, green: -0.25, purple: -0.55, rainbow: -1.00 },
  setting4: { white: -0.20, blue:  0.22, yellow:  0.12, green:  0.08, purple: -0.15, rainbow:  0.25 },
  settingV: { white: -0.30, blue:  0.32, yellow:  0.22, green:  0.18, purple:  0.12, rainbow:  0.95 }
};

// BIG終了時ハイビスカス: 同方向だがやや穏やかな重み
const HIBISCUS_BIG_LOGW = {
  setting1: { white:  0.10, blue: -0.50, yellow: -0.70, green: -0.90, purple: -1.20, rainbow: -1.80 },
  setting2: { white:  0.00, blue: -0.20, yellow: -0.40, green: -0.60, purple: -0.85, rainbow: -1.20 },
  setting3: { white: -0.10, blue:  0.08, yellow: -0.05, green: -0.20, purple: -0.40, rainbow: -0.70 },
  setting4: { white: -0.15, blue:  0.16, yellow:  0.09, green:  0.04, purple: -0.10, rainbow:  0.15 },
  settingV: { white: -0.25, blue:  0.26, yellow:  0.16, green:  0.12, purple:  0.08, rainbow:  0.65 }
};

// BIG後半ビタ押しサイドランプ色別確率分布（各設定の合計 = 1.000）
// 奇数設定(1/3/V)は青・緑（寒色）寄り、偶数設定(2/4)は黄・赤（暖色）寄り、虹は高設定濃厚
const SIDE_LAMP_COLORS = ['blue', 'yellow', 'green', 'red', 'rainbow'];
const SIDE_LAMP_CAT_OF = { blue: 'cold', green: 'cold', yellow: 'warm', red: 'warm', rainbow: 'rainbow' };
const SIDE_LAMP_PROBS = {
  setting1: { blue: 0.425, green: 0.170, yellow: 0.285, red: 0.115, rainbow: 0.005 }, // 寒色 59.5% / 暖色 40.0% / 虹 0.5%
  setting2: { blue: 0.275, green: 0.120, yellow: 0.415, red: 0.180, rainbow: 0.010 }, // 寒色 39.5% / 暖色 59.5% / 虹 1.0%
  setting3: { blue: 0.390, green: 0.190, yellow: 0.265, red: 0.135, rainbow: 0.020 }, // 寒色 58.0% / 暖色 40.0% / 虹 2.0%
  setting4: { blue: 0.240, green: 0.130, yellow: 0.370, red: 0.210, rainbow: 0.050 }, // 寒色 37.0% / 暖色 58.0% / 虹 5.0%
  settingV: { blue: 0.340, green: 0.200, yellow: 0.220, red: 0.140, rainbow: 0.100 }  // 寒色 54.0% / 暖色 36.0% / 虹 10.0%
};

// 後方互換用3カテゴリ集計（SIDE_LAMP_PROBS から導出）
const SIDE_LAMP_CAT = {};
for (const key of SETTING_ORDER) {
  const p = SIDE_LAMP_PROBS[key];
  SIDE_LAMP_CAT[key] = {
    cold: Number((p.blue + p.green).toFixed(4)),
    warm: Number((p.yellow + p.red).toFixed(4)),
    rainbow: p.rainbow
  };
}

// 特殊点滅・レトロサウンドの設定別対数重み（高設定ほど出現しやすい示唆）
const RETRO_FLASH_LOGW = {
  setting1: -0.20, setting2: -0.10, setting3: 0.00, setting4: 0.15, settingV: 0.30
};
const RETRO_SOUND_LOGW = {
  setting1: -0.20, setting2: -0.10, setting3: 0.00, setting4: 0.15, settingV: 0.30
};

// 後方互換用 BIG_SUIKA_LOGW（BIG中スイカ理論値と設定3比の対数比）
const BIG_SUIKA_LOGW = {};
for (const key of SETTING_ORDER) {
  BIG_SUIKA_LOGW[key] = Math.log(
    (1 / HANAHANA_BASE_SETTINGS[key].BIG_SUIKA) / (1 / HANAHANA_BASE_SETTINGS.setting3.BIG_SUIKA)
  );
}

// 各設定の理論機械割（%・解析目安値。実機値に合わせて調整）
const THEORETICAL_PAYOUT = {
  setting1: 97.0, setting2: 98.0, setting3: 100.0, setting4: 103.0, settingV: 112.0
};

// ホール営業モード別の事前確率（合計1に正規化済み）
const BIZ_PRIORS = {
  normal: { // 通常営業: 低設定ベース
    setting1: 0.35, setting2: 0.25, setting3: 0.16, setting4: 0.13, settingV: 0.11
  },
  event: { // 特日・イベント日: 高設定期待
    setting1: 0.08, setting2: 0.14, setting3: 0.20, setting4: 0.26, settingV: 0.32
  },
  flat: { // 均等フラット
    setting1: 0.2, setting2: 0.2, setting3: 0.2, setting4: 0.2, settingV: 0.2
  }
};

/* ============================================================
 * 数学ユーティリティ
 * ============================================================ */

// Lanczos近似による対数ガンマ関数
function lgamma(x) {
  const cof = [
    76.18009172947146, -86.50532032941677, 24.01409824083091,
    -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5
  ];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) {
    y += 1;
    ser += cof[j] / y;
  }
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}

// 対数二項分布確率質量: log C(n,k) + k*log(p) + (n-k)*log(1-p)
// 不可能な組み合わせ(k<0, k>n, p範囲外)は -Infinity
function logBinomial(n, k, p) {
  n = Math.floor(n); k = Math.floor(k); p = Number(p);
  if (!isFinite(n) || !isFinite(k) || !isFinite(p) || n < 0 || k < 0 || k > n) return -Infinity;
  if (n === 0) return k === 0 ? 0 : -Infinity;
  if (p <= 0) return k === 0 ? 0 : -Infinity;
  if (p >= 1) return k === n ? 0 : -Infinity;
  return lgamma(n + 1) - lgamma(k + 1) - lgamma(n - k + 1)
       + k * Math.log(p) + (n - k) * Math.log(1 - p);
}

const HANAHANA_SETTINGS = {};
for (const key of SETTING_ORDER) {
  const s = HANAHANA_BASE_SETTINGS[key];
  HANAHANA_SETTINGS[key] = {
    name: s.name,
    BIG: 1 / s.BIG, REG: 1 / s.REG, BEL: 1 / s.BEL,
    REG_SUIKA: 1 / s.REG_SUIKA, BIG_SUIKA: 1 / s.BIG_SUIKA,
    NORM_SUIKA: 1 / s.NORM_SUIKA, NORM_CHERRY: 1 / s.NORM_CHERRY
  };
}

/* ============================================================
 * 尤度計算
 * state 形式:
 * {
 *   totalG, big, reg, bell,                  // bell は null で無視
 *   bellTotalG, normalSuikaTotalG, normalCherryTotalG, // 任意（A+B合算時の独立母数）
 *   bigSuikaBig, regSuikaReg, bigSuikaTracked,         // 任意
 *   lamps: {
 *     hibiscusBig: {white..rainbow},         // BIG終了時ハイビスカス
 *     hibiscusReg: {white..rainbow},         // REG終了時ハイビスカス
 *     side: {blue,yellow,green,red,rainbow}, // BIG後半ビタ押しサイドランプ
 *     regSuika, bigSuika, retroFlash, retroSound,
 *     normalSuika, normalCherry
 *   }
 * }
 * options: {
 *   excluded: [keys],
 *   bizMode: 'normal'|'event'|'flat',
 *   autoEx: true|false   // false で自動除外（白以外→設定1、虹→1,2,3）を無効化
 * }
 * 戻り値: { probabilities, logLikelihoods, autoExcluded, confidence }
 *   probabilities は信頼度スムージング適用後・合計100%
 * ============================================================ */
function calculateHanahanaProbabilities(state, options) {
  const opts = Object.assign({ excluded: [], bizMode: 'normal', autoEx: true }, options || {});
  const w = HANAHANA_WEIGHTS;
  const lamps = (state && state.lamps) || {};

  const n = toNonNegInt(state && state.totalG);
  const rawBig = toNonNegInt(state && state.big);
  const rawReg = toNonNegInt(state && state.reg);
  let rawBell = null;
  if (state && state.bell != null && state.bell !== '') {
    const bn = Number(state.bell);
    if (isFinite(bn)) rawBell = toNonNegInt(bn);
  }

  // A+B合算時などに各小役の独立母数を指定可能（未指定時は総G / BIG / REG を使用）
  const bellN = (state && state.bellTotalG != null) ? toNonNegInt(state.bellTotalG) : n;
  const normSuikaN = (state && state.normalSuikaTotalG != null) ? toNonNegInt(state.normalSuikaTotalG) : n;
  const normCherryN = (state && state.normalCherryTotalG != null) ? toNonNegInt(state.normalCherryTotalG) : n;
  const regForSuika = (state && state.regSuikaReg != null) ? toNonNegInt(state.regSuikaReg) : (n > 0 ? Math.min(n, rawReg) : rawReg);
  const bigForSuika = (state && state.bigSuikaBig != null) ? toNonNegInt(state.bigSuikaBig) : (n > 0 ? Math.min(n, rawBig) : rawBig);

  // 入力途中の整合性崩れ（k > n）で全設定が -Infinity になるのを防ぐためクランプ
  const big = n > 0 ? Math.min(n, rawBig) : rawBig;
  const reg = n > 0 ? Math.min(n, rawReg) : rawReg;
  const bell = rawBell != null && bellN > 0 ? Math.min(bellN, rawBell) : rawBell;

  // REG中スイカの母数は REG回数 × 10G
  const regSuikaN = regForSuika * REG_SUIKA_GAMES;
  const rawRegSuikaK = toNonNegInt(lamps.regSuika);
  const regSuikaK = regSuikaN > 0 ? Math.min(regSuikaN, rawRegSuikaK) : rawRegSuikaK;

  // BIG中スイカの母数は BIG回数 × 24G
  const bigSuikaN = bigForSuika * BIG_SUIKA_GAMES;
  const rawBigSuikaK = toNonNegInt(lamps.bigSuika);
  const bigSuikaK = bigSuikaN > 0 ? Math.min(bigSuikaN, rawBigSuikaK) : rawBigSuikaK;
  const bigSuikaTracked = Boolean(state && state.bigSuikaTracked);

  const retroFlashK = toNonNegInt(lamps.retroFlash);
  const retroSoundK = toNonNegInt(lamps.retroSound);

  // 通常時小役（スイカ/チェリー）。母数は通常時対応G数。未カウント(0)時は尤度に加えない
  const rawNormSuikaK = toNonNegInt(lamps.normalSuika);
  const rawNormCherryK = toNonNegInt(lamps.normalCherry);
  const normSuikaK = normSuikaN > 0 ? Math.min(normSuikaN, rawNormSuikaK) : rawNormSuikaK;
  const normCherryK = normCherryN > 0 ? Math.min(normCherryN, rawNormCherryK) : rawNormCherryK;

  // サイドランプ色別カウント合計
  const side = lamps.side || {};
  let sideTotal = 0;
  for (const color of SIDE_LAMP_COLORS) {
    sideTotal += toNonNegInt(side[color]);
  }

  // ハイビスカスランプ合計
  const hibBig = lamps.hibiscusBig || {};
  const hibReg = lamps.hibiscusReg || {};
  let hibBigTotal = 0;
  let hibRegTotal = 0;
  for (const c of ['white', 'blue', 'yellow', 'green', 'purple', 'rainbow']) {
    hibBigTotal += toNonNegInt(hibBig[c]);
    hibRegTotal += toNonNegInt(hibReg[c]);
  }

  // REG終了時ハイビスカスによる自動除外（設定2以上濃厚法則）
  //  - 白以外(青以上)が1回でも → 設定1を除外
  //  - 虹が1回でも           → 設定1・2・3を除外（設定4・Vのみで再計算）
  const nonWhiteReg = ['blue', 'yellow', 'green', 'purple', 'rainbow']
    .some(c => toNonNegInt(hibReg[c]) > 0);
  const rainbowReg = toNonNegInt(hibReg.rainbow) > 0;
  const hardExcluded = new Set(opts.excluded || []);
  if (opts.autoEx !== false) {
    if (nonWhiteReg) hardExcluded.add('setting1');
    if (rainbowReg) ['setting1', 'setting2', 'setting3'].forEach(k => hardExcluded.add(k));
  }

  const prior = BIZ_PRIORS[opts.bizMode] || BIZ_PRIORS.flat;
  const logLikelihoods = {};

  for (const key of SETTING_ORDER) {
    if (hardExcluded.has(key)) {
      logLikelihoods[key] = -Infinity;
      continue;
    }
    const s = HANAHANA_SETTINGS[key];
    let ll = 0;

    // ボーナス確率（総Gを分母）
    if (n > 0) {
      if (s.BIG != null) ll += logBinomial(n, big, s.BIG);
      if (s.REG != null) ll += logBinomial(n, reg, s.REG);
    }

    // 通常時ベル（bellNを母数）
    if (bell != null && bellN > 0 && s.BEL != null) {
      ll += w.bell * logBinomial(bellN, bell, s.BEL);
    }

    // 通常時スイカ・チェリー（各対応G数を母数、未使用時は罰しない）
    if (normSuikaK > 0 && normSuikaN > 0 && s.NORM_SUIKA != null) {
      ll += w.normalSuika * logBinomial(normSuikaN, normSuikaK, s.NORM_SUIKA);
    }
    if (normCherryK > 0 && normCherryN > 0 && s.NORM_CHERRY != null) {
      ll += w.normalCherry * logBinomial(normCherryN, normCherryK, s.NORM_CHERRY);
    }

    // REG中スイカ（母数 = REG回数 × 10G）
    if (regSuikaN > 0 && s.REG_SUIKA != null) {
      ll += w.regSuika * logBinomial(regSuikaN, regSuikaK, s.REG_SUIKA);
    }

    // BIG中スイカ（母数 = BIG回数 × 24G、二項尤度）
    if (bigSuikaN > 0 && (bigSuikaK > 0 || bigSuikaTracked)) {
      ll += w.bigSuika * logBinomial(bigSuikaN, bigSuikaK, s.BIG_SUIKA);
    } else if (bigForSuika === 0 && rawBigSuikaK > 0) {
      ll += rawBigSuikaK * w.bigSuika * Math.log(s.BIG_SUIKA / HANAHANA_SETTINGS.setting3.BIG_SUIKA);
    }

    // BIG / REG 終了時ハイビスカスランプ
    for (const c of ['white', 'blue', 'yellow', 'green', 'purple', 'rainbow']) {
      const cb = toNonNegInt(hibBig[c]);
      if (cb > 0) ll += cb * w.hibiscusBig * HIBISCUS_BIG_LOGW[key][c];
      const cr = toNonNegInt(hibReg[c]);
      if (cr > 0) ll += cr * w.hibiscusReg * HIBISCUS_REG_LOGW[key][c];
    }

    // BIG後半ビタ押しサイドランプ色（奇数＝青・緑寄り、偶数＝黄・赤寄り、虹＝高設定濃厚）
    const sProb = SIDE_LAMP_PROBS[key];
    if (sProb) {
      for (const color of SIDE_LAMP_COLORS) {
        const cnt = toNonNegInt(side[color]);
        if (cnt > 0 && sProb[color] > 0) {
          ll += cnt * w.sideLamp * Math.log(sProb[color]);
        }
      }
    }

    // 特殊点滅・レトロサウンド（設定別対数重みで高設定側を加点）
    if (retroFlashK > 0) ll += retroFlashK * w.specialBlink * RETRO_FLASH_LOGW[key];
    if (retroSoundK > 0) ll += retroSoundK * w.retroSound * RETRO_SOUND_LOGW[key];

    // 営業モード事前確率
    if (prior[key] > 0) ll += Math.log(prior[key]);
    logLikelihoods[key] = ll;
  }

  // ソフトマックス正規化（尤度×事前確率）
  const allowed = SETTING_ORDER.filter(k => isFinite(logLikelihoods[k]));
  const probabilities = {};
  const confidence = confidenceFor(n);

  // 強いランプ/小役シグナルがある場合に総Gが少ないだけで完全に事前確率へ潰れるのを防ぐ
  const rainbowSide = toNonNegInt(side.rainbow);
  const rainbowBig = toNonNegInt(hibBig.rainbow);
  const lampSignals = hibBigTotal + hibRegTotal + sideTotal + rawRegSuikaK + rawBigSuikaK +
    retroFlashK + retroSoundK + (rainbowSide + rainbowBig + (rainbowReg ? 1 : 0)) * 2;
  let effectiveConf = confidence;
  if (lampSignals > 0) {
    effectiveConf = Math.max(confidence, Math.min(0.75, 0.25 + lampSignals * 0.10));
  }

  if (allowed.length === 0) {
    for (const k of SETTING_ORDER) probabilities[k] = 0;
  } else {
    const maxLL = Math.max(...allowed.map(k => logLikelihoods[k]));
    let sum = 0;
    const post = {};
    for (const k of allowed) {
      post[k] = Math.exp(logLikelihoods[k] - maxLL);
      sum += post[k];
    }
    if (sum > 0 && isFinite(sum)) {
      for (const k of allowed) post[k] /= sum;
    } else {
      for (const k of allowed) post[k] = 1 / allowed.length;
    }
    for (const k of SETTING_ORDER) probabilities[k] = post[k] || 0;

    // 信頼度スムージング: conf×事後 + (1-conf)×事前（除外設定は0のまま、許可集合で再正規化）
    if (effectiveConf < 0.999) {
      let psum = 0;
      const pnorm = {};
      for (const k of allowed) { pnorm[k] = prior[k] || 0; psum += pnorm[k]; }
      if (psum > 0) {
        for (const k of allowed) pnorm[k] /= psum;
      } else {
        for (const k of allowed) pnorm[k] = 1 / allowed.length;
      }
      let fsum = 0;
      for (const k of allowed) {
        probabilities[k] = effectiveConf * post[k] + (1 - effectiveConf) * (pnorm[k] || 0);
        fsum += probabilities[k];
      }
      if (fsum > 0 && isFinite(fsum)) {
        for (const k of allowed) probabilities[k] /= fsum;
      } else {
        for (const k of allowed) probabilities[k] = 1 / allowed.length;
      }
    }
    // 除外設定は厳密に 0 を保証
    for (const k of SETTING_ORDER) if (!allowed.includes(k)) probabilities[k] = 0;
  }

  return { probabilities, logLikelihoods, autoExcluded: [...hardExcluded], confidence };
}

// Node / ブラウザ両対応のエクスポート
const EXPORTS = {
  SETTING_ORDER, BIG_SUIKA_GAMES, REG_SUIKA_GAMES,
  HANAHANA_BASE_SETTINGS, HANAHANA_SETTINGS,
  HANAHANA_WEIGHTS, BIZ_PRIORS, SIDE_LAMP_PROBS, SIDE_LAMP_CAT, SIDE_LAMP_COLORS,
  HIBISCUS_REG_LOGW, HIBISCUS_BIG_LOGW, RETRO_FLASH_LOGW, RETRO_SOUND_LOGW,
  BIG_SUIKA_LOGW, THEORETICAL_PAYOUT,
  confidenceFor, lgamma, logBinomial, calculateHanahanaProbabilities
};
if (typeof module !== 'undefined' && module.exports) module.exports = EXPORTS;
if (typeof window !== 'undefined') window.HanahanaCalc = EXPORTS;
