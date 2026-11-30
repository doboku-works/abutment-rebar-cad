// ============================================================================
// ABUTMENT REBAR CAD — 逆T式橋台 リアルタイム安定計算＆必要鉄筋量断面照査エンジン
// ----------------------------------------------------------------------------
// 座標系（rebar_engine.js に厳密一致・内部計算は m / kN / kN/m 単位）:
//   X: 橋軸方向 (0 = つま先先端, +X = 背面/盛土側)
//   Y: 鉛直方向 (0 = フーチング底面, +Y = 上向き)
//   モーメント原点: つま先先端 (X = 0, Y = 0)
// 参考モデル: 道路橋示方書・下部構造編（旧許容応力度法・常時／地震時L1震度法）および
//             耐震設計編（落橋防止システム：桁かかり長 SE・桁座縁端）を参考にした概略簡易式
// 注記: 本モジュールは個人の学習・概略検討用の簡易計算モデルであり、
//       実務設計・施工図の最終照査用ではありません。
// ============================================================================

import {
  DEFAULT_PARAMS,
  REBAR_SPECS,
  sanitizeParams,
  generateAbutmentModel,
} from './rebar_engine.js';

/** 計算メタデータ（学習・概略検討用であることの明示） */
export const STABILITY_METADATA = Object.freeze({
  engine: 'abutment-stability-engine',
  version: '1.1.0',
  purpose: '個人の学習・概略検討用モデル（実務設計・最終照査には使用不可）',
  units: {
    length: 'm',
    forcePerWidth: 'kN/m',
    momentPerWidth: 'kN·m/m',
    pressure: 'kN/m²',
    rebarAreaPerWidth: 'mm²/m',
  },
  constants: {
    gammaConcrete: 24.5,   // 鉄筋コンクリート単位体積重量 [kN/m³]
    gammaWater: 9.81,      // 水の単位体積重量 [kN/m³]
    sigmaSaNormal: 180,    // SD345 常時許容引張応力度 [N/mm²]
    sigmaSaSeismic: 270,   // SD345 地震時許容引張応力度 [N/mm²]（常時180×1.5の簡易割増）
    leverArmFactor: 7 / 8, // 曲げ応力中心距離係数 j = 7/8
  },
});

/** 道示 V 地盤種別ごとの地盤ひずみ εG */
export const SOIL_CLASS_EPSILON_G = Object.freeze({
  I: 0.0025,
  II: 0.00375,
  III: 0.005,
});

const GAMMA_C = STABILITY_METADATA.constants.gammaConcrete;
const GAMMA_W = STABILITY_METADATA.constants.gammaWater;
const SIGMA_SA_NORMAL = STABILITY_METADATA.constants.sigmaSaNormal;
const SIGMA_SA_SEISMIC = STABILITY_METADATA.constants.sigmaSaSeismic;
const J_FACTOR = STABILITY_METADATA.constants.leverArmFactor;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const ALLOWED_MAIN_DIAS = [19, 22, 25, 29, 32];
const ALLOWED_PITCHES = [250, 225, 200, 175, 150, 125, 100];
const ALLOWED_SOIL_CLASSES = ['I', 'II', 'III'];

/** デフォルト安定計算パラメータ */
export const DEFAULT_STABILITY_PARAMS = {
  loadCase: 'normal',     // 'normal' 常時 | 'seismic' 地震時L1震度法
  kh: 0.20,               // 設計水平震度 (0.00..0.35, step 0.01 — 常時は自動で0扱い)
  Rd: 2800,               // 上部工死荷重反力・全幅合計 [kN] (500..8000, step 100)
  Rl: 900,                // 上部工活荷重反力・全幅合計 [kN] (0..3000, step 100 — 地震時は0扱い)
  bearingType: 'fixed',   // 'fixed' 固定支承 | 'movable' 可動支承
  qSurcharge: 10.0,       // 背面路面活荷重 [kN/m²] (0..20, step 1 — 地震時は0扱い)
  phi: 30,                // 裏込め土 内部摩擦角 [°] (25..40, step 1)
  gammaSoil: 19.0,        // 裏込め土 単位体積重量 [kN/m³] (17.0..21.0, step 0.5)
  waterRatio: 0.0,        // 地下水位比 Hw/H (0.00..0.80, step 0.05)
  muBase: 0.60,           // 基礎底面摩擦係数 (0.40..0.75, step 0.05)
  qaAllow: 350,           // 常時許容地盤支持力度 [kN/m²] (150..800, step 25 — 地震時は1.5倍)
  spanL: 30,              // 上部工支間長 L [m] (10..80, step 5)
  girderGap: 100,         // 桁端遊間 g [mm] (50..200, step 10)
  soilClass: 'II',        // 地盤種別 'I' | 'II' | 'III' (εG = 0.0025 / 0.00375 / 0.005)
  showLoads3D: true,      // 3D外力・地盤反力可視化トグル
};

/** ⑥「地震時L1 安定・配筋NG検証」シナリオ用プリセット */
export const STABILITY_SCENARIO_PRESET = {
  id: 'seismic_ng',
  name: '⑥ 地震時L1 安定・配筋NG検証',
  shortName: '⑥ 地震時NG',
  description: '地震時L1（kh=0.24・固定支承・地下水位あり・支間L=35m）で滑動/転倒・竪壁主鉄筋不足・桁かかり長不足を検知し、推奨配筋・竪壁増厚・フーチング拡幅による改善を検証するシナリオ。',
  cadParams: {
    ...DEFAULT_PARAMS,
    Bf: 3800,
    Btoe: 900,
    ts: 1200,
    mainDia: 22,
    mainPitch: 150,
    mainLayers: 1,
    footDia: 22,
    footPitch: 150,
    anchorShiftZ: 0,
  },
  stabParams: {
    ...DEFAULT_STABILITY_PARAMS,
    loadCase: 'seismic',
    kh: 0.24,
    Rd: 4000,
    Rl: 900,
    bearingType: 'fixed',
    qSurcharge: 10.0,
    phi: 30,
    gammaSoil: 19.0,
    waterRatio: 0.30,
    muBase: 0.55,
    qaAllow: 350,
    spanL: 35,
    girderGap: 100,
    soilClass: 'II',
    showLoads3D: true,
  },
};

// ============================================================================
// 内部ユーティリティ
// ============================================================================

function toFinite(val, fallback) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function snapToStep(val, step, min, max) {
  const clamped = clamp(val, min, max);
  if (!step || step <= 0) return clamped;
  const snapped = Math.round((clamped - min) / step) * step + min;
  return Number(clamp(snapped, min, max).toFixed(4));
}

function round1(v) {
  return Number.isFinite(v) ? Math.round(v * 10) / 10 : 0;
}

function round2(v) {
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

function round3(v) {
  return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0;
}

function round4(v) {
  return Number.isFinite(v) ? Math.round(v * 10000) / 10000 : 0;
}

function safeDiv(num, den, fallback = 0) {
  if (!Number.isFinite(num) || !Number.isFinite(den) || Math.abs(den) < 1e-12) {
    return fallback;
  }
  const q = num / den;
  return Number.isFinite(q) ? q : fallback;
}

function maxBarDia(dia) {
  return (REBAR_SPECS[dia] || REBAR_SPECS[22]).maxDia;
}

function barAreaMm2(dia) {
  return (REBAR_SPECS[dia] || REBAR_SPECS[22]).areaMm2;
}

/**
 * 安定計算パラメータを安全にクランプ・スナップする。
 * @param {Partial<typeof DEFAULT_STABILITY_PARAMS>} raw
 */
export function sanitizeStabilityParams(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const loadCase = src.loadCase === 'seismic' ? 'seismic' : 'normal';
  const kh = snapToStep(toFinite(src.kh, DEFAULT_STABILITY_PARAMS.kh), 0.01, 0.0, 0.35);
  const Rd = snapToStep(toFinite(src.Rd, DEFAULT_STABILITY_PARAMS.Rd), 100, 500, 8000);
  const Rl = snapToStep(toFinite(src.Rl, DEFAULT_STABILITY_PARAMS.Rl), 100, 0, 3000);
  const bearingType = src.bearingType === 'movable' ? 'movable' : 'fixed';
  const qSurcharge = snapToStep(toFinite(src.qSurcharge, DEFAULT_STABILITY_PARAMS.qSurcharge), 1, 0, 20);
  const phi = snapToStep(toFinite(src.phi, DEFAULT_STABILITY_PARAMS.phi), 1, 25, 40);
  const gammaSoil = snapToStep(toFinite(src.gammaSoil, DEFAULT_STABILITY_PARAMS.gammaSoil), 0.5, 17.0, 21.0);
  const waterRatio = snapToStep(toFinite(src.waterRatio, DEFAULT_STABILITY_PARAMS.waterRatio), 0.05, 0.0, 0.80);
  const muBase = snapToStep(toFinite(src.muBase, DEFAULT_STABILITY_PARAMS.muBase), 0.05, 0.40, 0.75);
  const qaAllow = snapToStep(toFinite(src.qaAllow, DEFAULT_STABILITY_PARAMS.qaAllow), 25, 150, 800);
  const spanL = snapToStep(toFinite(src.spanL, DEFAULT_STABILITY_PARAMS.spanL), 5, 10, 80);
  const girderGap = snapToStep(toFinite(src.girderGap, DEFAULT_STABILITY_PARAMS.girderGap), 10, 50, 200);
  const soilClass = ALLOWED_SOIL_CLASSES.includes(src.soilClass)
    ? src.soilClass
    : DEFAULT_STABILITY_PARAMS.soilClass;
  const showLoads3D = src.showLoads3D === undefined
    ? DEFAULT_STABILITY_PARAMS.showLoads3D
    : Boolean(src.showLoads3D);

  return {
    loadCase,
    kh,
    Rd,
    Rl,
    bearingType,
    qSurcharge,
    phi,
    gammaSoil,
    waterRatio,
    muBase,
    qaAllow,
    spanL,
    girderGap,
    soilClass,
    showLoads3D,
  };
}

// ============================================================================
// 土圧係数計算（クーロン / 物部・岡部）
// ============================================================================

/**
 * 鉛直仮想背面(α=0)・水平地表面(i=0)・壁面摩擦角 δ=φ/2 の主働土圧係数
 * @param {number} phiDeg 内部摩擦角 [°]
 * @param {number} khEff 有効設計水平震度 (常時は 0)
 */
function computeEarthPressureCoeff(phiDeg, khEff) {
  const warnings = [];
  const phi = phiDeg * DEG2RAD;
  const delta = (phiDeg * 0.5) * DEG2RAD;

  // 常時クーロン Ka
  const cosPhi = Math.cos(phi);
  const cosDelta = Math.cos(delta);
  const radKa = Math.max(0, (Math.sin(phi + delta) * Math.sin(phi)) / Math.max(1e-9, cosDelta));
  const denomKa = cosDelta * Math.pow(1 + Math.sqrt(radKa), 2);
  const Ka = safeDiv(cosPhi * cosPhi, denomKa, 0.333);

  if (khEff <= 1e-9) {
    return {
      Ka,
      Kae: Ka,
      K: Ka,
      deltaDeg: phiDeg * 0.5,
      thetaDeg: 0,
      thetaEffDeg: 0,
      clamped: false,
      warnings,
    };
  }

  // 地震時 物部・岡部 Kae
  const thetaRaw = Math.atan(khEff);
  const thetaDeg = thetaRaw * RAD2DEG;
  const minDiffRad = 1.0 * DEG2RAD;
  let thetaEff = thetaRaw;
  let clamped = false;

  if (phi - thetaEff <= minDiffRad) {
    thetaEff = Math.max(0, phi - minDiffRad);
    clamped = true;
    warnings.push(
      `物部・岡部式の適用限界（φ - θ <= 1°：φ=${phiDeg}°, θ=${round2(thetaDeg)}°）を超過したため、θを${round2(thetaEff * RAD2DEG)}°に安全クランプしました。`
    );
  }

  // cos(δ + θ) の下限ガード
  const maxSumAngle = 89.0 * DEG2RAD;
  const deltaPlusTheta = Math.min(maxSumAngle, delta + thetaEff);
  const cosDT = Math.max(Math.cos(maxSumAngle), Math.cos(deltaPlusTheta));
  const cosTheta = Math.max(1e-6, Math.cos(thetaEff));
  const cosPhiMinusTheta = Math.cos(phi - thetaEff);
  const sinPhiMinusTheta = Math.max(0, Math.sin(phi - thetaEff));
  const sinPhiPlusDelta = Math.max(0, Math.sin(phi + delta));

  const radKae = Math.max(0, (sinPhiPlusDelta * sinPhiMinusTheta) / cosDT);
  const denomKae = cosTheta * cosDT * Math.pow(1 + Math.sqrt(radKae), 2);
  const Kae = safeDiv(cosPhiMinusTheta * cosPhiMinusTheta, denomKae, Ka);

  return {
    Ka,
    Kae,
    K: Kae,
    deltaDeg: phiDeg * 0.5,
    thetaDeg,
    thetaEffDeg: thetaEff * RAD2DEG,
    clamped,
    warnings,
  };
}

// ============================================================================
// 線形分布圧力の片持ち版モーメント厳密積分ユーティリティ
// ============================================================================

/**
 * 圧縮区間 [x1, x2] 上で線形に変化する反力 q(x)（x1 で q1、x2 で q2）の、
 * 対象区間 [segA, segB] に重なる部分による、支点 xPivot 周りのモーメントを厳密積分する。
 * @param {number} x1 圧縮区間左端 [m]
 * @param {number} x2 圧縮区間右端 [m]
 * @param {number} q1 x1 での反力 [kN/m²]
 * @param {number} q2 x2 での反力 [kN/m²]
 * @param {number} segA 積分対象区間左端 [m]
 * @param {number} segB 積分対象区間右端 [m]
 * @param {number} xPivot モーメント支点位置 [m]
 * @param {number} armSign 腕長符号: +1 なら (x - xPivot), -1 なら (xPivot - x)
 */
function integrateLinearPressureMoment(x1, x2, q1, q2, segA, segB, xPivot, armSign) {
  if (x2 - x1 <= 1e-9 || segB - segA <= 1e-9) return 0;
  const a = Math.max(x1, segA);
  const b = Math.min(x2, segB);
  if (b - a <= 1e-9) return 0;

  const span = x2 - x1;
  const qa = q1 + ((q2 - q1) * (a - x1)) / span;
  const qb = q1 + ((q2 - q1) * (b - x1)) / span;
  const L = b - a;

  const xcRect = (a + b) * 0.5;
  const xcTri = a + (2 / 3) * L;
  const armRect = armSign > 0 ? (xcRect - xPivot) : (xPivot - xcRect);
  const armTri = armSign > 0 ? (xcTri - xPivot) : (xPivot - xcTri);

  return qa * L * armRect + 0.5 * (qb - qa) * L * armTri;
}

// ============================================================================
// メイン安定計算＆断面照査エンジン
// ============================================================================

/**
 * 逆T式橋台の安定計算（滑動・転倒・支持力）および配筋CAD連動簡易断面照査を実行する。
 * @param {ReturnType<typeof generateAbutmentModel>} model generateAbutmentModel(cadParams) の戻り値
 * @param {Partial<typeof DEFAULT_STABILITY_PARAMS>} rawStabParams
 */
export function computeAbutmentStability(model, rawStabParams = {}, options = {}) {
  const safeModel = model && model.geom && model.params
    ? model
    : generateAbutmentModel(DEFAULT_PARAMS);

  const g = safeModel.geom;
  const cp = safeModel.params;
  const sp = sanitizeStabilityParams(rawStabParams);

  const isSeismic = sp.loadCase === 'seismic';
  const khEff = isSeismic ? sp.kh : 0;
  const qEff = isSeismic ? 0 : sp.qSurcharge;
  const RlEff = isSeismic ? 0 : sp.Rl;
  const sigmaSa = isSeismic ? SIGMA_SA_SEISMIC : SIGMA_SA_NORMAL;

  // 躯体寸法 [m]（rebar_engine.js の mm 座標系から厳密変換）
  const W = g.W / 1000;
  const Bf = g.Bf / 1000;
  const Btoe = g.Btoe / 1000;
  const Bheel = g.Bheel / 1000;
  const tf = g.tf / 1000;
  const ts = g.ts / 1000;
  const Hs = g.Hs / 1000;
  const Hp = g.Hp / 1000;
  const tp = g.tp / 1000;
  const H = g.H / 1000;
  const xStemFront = g.xStemFront / 1000;
  const xStemBack = g.xStemBack / 1000;
  const xParapetFront = g.xParapetFront / 1000;
  const ySeat = g.ySeat / 1000;
  const xBrg = (g.pedestals && g.pedestals.length > 0)
    ? g.pedestals[0].cx / 1000
    : (xStemFront + (g.seatDepth / 1000) * 0.5);

  const gammaSub = Math.max(1.0, sp.gammaSoil - GAMMA_W);
  const Hw = sp.waterRatio * H;
  const hDry = Math.max(0, H - Hw);

  // 1. 土圧係数（クーロン / 物部・岡部）
  const epc = computeEarthPressureCoeff(sp.phi, khEff);
  const warnings = [...epc.warnings];
  const K = epc.K;
  const deltaRad = epc.deltaDeg * DEG2RAD;
  const cosDelta = Math.cos(deltaRad);
  const sinDelta = Math.sin(deltaRad);

  // 2. 背面有効土圧の厳密積分（Y=0..H）
  const pDryAtWater = K * sp.gammaSoil * hDry;
  const dpSubAtBot = K * gammaSub * Hw;
  const pEarthBot = pDryAtWater + dpSubAtBot;

  const Pa1 = 0.5 * pDryAtWater * hDry;
  const yPa1 = Hw + hDry / 3;
  const Pa2 = pDryAtWater * Hw;
  const yPa2 = Hw * 0.5;
  const Pa3 = 0.5 * dpSubAtBot * Hw;
  const yPa3 = Hw / 3;

  const PaTotal = Pa1 + Pa2 + Pa3;
  const Pah = PaTotal * cosDelta;
  const yPa = PaTotal > 1e-12
    ? (Pa1 * yPa1 + Pa2 * yPa2 + Pa3 * yPa3) / PaTotal
    : H / 3;

  // 背面路面活荷重による土圧
  const pSurchargeTop = K * qEff;
  const PaqTotal = pSurchargeTop * H;
  const Paqh = PaqTotal * cosDelta;
  const yPaq = H * 0.5;

  // 主働土圧鉛直成分合計（仮想背面 X = Bf に下向き作用）
  const Pav = (PaTotal + PaqTotal) * sinDelta;

  // 静水圧（Hw > 0 のとき）
  const pWaterBot = GAMMA_W * Hw;
  const Pw = 0.5 * pWaterBot * Hw;
  const yPw = Hw / 3;

  // 3. 鉛直荷重・抵抗モーメント（原点 X=0, Y=0）
  // 躯体自重
  const Wf = GAMMA_C * Bf * tf;
  const xf = Bf * 0.5;
  const yf = tf * 0.5;

  const Ws = GAMMA_C * ts * Hs;
  const xs = Btoe + ts * 0.5;
  const ys = tf + Hs * 0.5;

  const Wp = GAMMA_C * tp * Hp;
  const xp = xParapetFront + tp * 0.5;
  const yp = tf + Hs + Hp * 0.5;

  // かかと版上載荷土重（水位以下は水中単位重量 γ'、水位以上は γs）
  const Hsoil = Hs + Hp;
  const hSoilSub = clamp(Hw - tf, 0, Hsoil);
  const hSoilDry = Math.max(0, Hsoil - hSoilSub);
  const Wsoil = Bheel * (sp.gammaSoil * hSoilDry + gammaSub * hSoilSub);
  const xSoil = xStemBack + Bheel * 0.5;

  // かかと版上載活荷重（常時）
  const Wq = qEff * Bheel;
  const xq = xSoil;

  // 上部工鉛直反力（単位幅あたり）
  const Vsup = (sp.Rd + RlEff) / W;

  // 底面揚圧力（Hw > 0 のとき、前面0〜背面 γw*Hw の三角形分布、上向き負のV・転倒側Moへ加算）
  const U = 0.5 * GAMMA_W * Hw * Bf;
  const xu = (2 / 3) * Bf;

  const verticalLoads = [
    { id: 'Wf',    name: 'フーチング自重',         V: Wf,    x: xf,    Mr: Wf * xf },
    { id: 'Ws',    name: '竪壁自重',               V: Ws,    x: xs,    Mr: Ws * xs },
    { id: 'Wp',    name: '胸壁自重',               V: Wp,    x: xp,    Mr: Wp * xp },
    { id: 'Wsoil', name: 'かかと版上載荷土重',     V: Wsoil, x: xSoil, Mr: Wsoil * xSoil },
    { id: 'Wq',    name: '背面路面活荷重',         V: Wq,    x: xq,    Mr: Wq * xq },
    { id: 'Vsup',  name: '上部工鉛直反力',         V: Vsup,  x: xBrg,  Mr: Vsup * xBrg },
    { id: 'Pav',   name: '主働土圧鉛直成分',       V: Pav,   x: Bf,    Mr: Pav * Bf },
    { id: 'U',     name: '底面揚圧力（上向き）',   V: -U,    x: xu,    Mr: 0, Mo: U * xu },
  ];

  let sumVDown = 0;
  let Mr = 0;
  for (const item of verticalLoads) {
    if (item.id === 'U') continue;
    sumVDown += item.V;
    Mr += item.Mr;
  }
  const sumV = sumVDown - U;

  // 4. 水平荷重・転倒モーメント（原点 X=0, Y=0）
  // 上部工水平力
  const RdPerM = sp.Rd / W;
  let Hsup;
  if (!isSeismic) {
    Hsup = 0.05 * RdPerM;
  } else if (sp.bearingType === 'fixed') {
    Hsup = khEff * RdPerM;
  } else {
    Hsup = 0.10 * RdPerM;
  }

  // 躯体地震時慣性力（地震時のみ）
  const Hif = khEff * Wf;
  const His = khEff * Ws;
  const Hip = khEff * Wp;
  const Hinert = Hif + His + Hip;
  const yInert = Hinert > 1e-12
    ? (Hif * yf + His * ys + Hip * yp) / Hinert
    : H * 0.5;

  const horizontalLoads = [
    { id: 'Pah',   name: '背面主働土圧（水平）',   H: Pah,   y: yPa,   Mo: Pah * yPa },
    { id: 'Paqh',  name: '活荷重土圧（水平）',     H: Paqh,  y: yPaq,  Mo: Paqh * yPaq },
    { id: 'Pw',    name: '背面静水圧',             H: Pw,    y: yPw,   Mo: Pw * yPw },
    { id: 'Hsup',  name: '上部工水平力',           H: Hsup,  y: ySeat, Mo: Hsup * ySeat },
    { id: 'Hif',   name: 'フーチング地震慣性力',   H: Hif,   y: yf,    Mo: Hif * yf },
    { id: 'His',   name: '竪壁地震慣性力',         H: His,   y: ys,    Mo: His * ys },
    { id: 'Hip',   name: '胸壁地震慣性力',         H: Hip,   y: yp,    Mo: Hip * yp },
  ];

  let sumH = 0;
  let MoHoriz = 0;
  for (const item of horizontalLoads) {
    sumH += item.H;
    MoHoriz += item.Mo;
  }
  const MoUplift = U * xu;
  const Mo = MoHoriz + MoUplift;

  // 5. 3大安定照査（滑動・転倒・支持力）
  // 5a. 滑動
  const FsAllow = isSeismic ? 1.20 : 1.50;
  const slideResist = sp.muBase * Math.max(0, sumV);
  const FsRaw = sumH > 1e-9 ? safeDiv(slideResist, sumH, 99.99) : 99.99;
  const Fs = Math.min(99.99, Math.max(0, FsRaw));
  const slidingOk = sumV > 0 && Fs >= FsAllow;

  // 5b. 転倒
  const FoRaw = Mo > 1e-9 ? safeDiv(Mr, Mo, 99.99) : 99.99;
  const Fo = Math.min(99.99, Math.max(0, FoRaw));
  const xR = sumV > 1e-9 ? safeDiv(Mr - Mo, sumV, -Bf) : -Bf;
  const e = Bf * 0.5 - xR; // +: 前面寄り, -: 背面寄り
  const eAbs = Math.abs(e);
  const eAllow = isSeismic ? Bf / 3 : Bf / 6;
  const overturned = sumV <= 1e-9 || eAbs >= Bf * 0.5 - 1e-9 || xR <= 0 || xR >= Bf;
  const overturningOk = !overturned && eAbs <= eAllow;

  if (overturned) {
    warnings.push('合力作用位置が基礎底面外（|e| >= B/2）となり、転倒極限を超過しています。');
  } else if (eAbs > Bf / 6) {
    warnings.push('偏心量が B/6 を超過し、基礎底面に一部浮き上がり（三角形反力分布）が発生しています。');
  }

  // 5c. 支持力（底面地盤反力分布）
  const qaEff = isSeismic ? sp.qaAllow * 1.5 : sp.qaAllow;
  let uplift = false;
  let bEff = Bf;
  let qToe = 0;
  let qHeel = 0;
  let qMax = 0;
  let qMin = 0;
  let xToe = 0;
  let xHeel = Bf;

  if (overturned) {
    uplift = true;
    bEff = 0;
    qToe = e >= 0 ? 9999 : 0;
    qHeel = e < 0 ? 9999 : 0;
    qMax = 9999;
    qMin = 0;
    xToe = e >= 0 ? 0 : Bf;
    xHeel = xToe;
  } else if (eAbs <= Bf / 6 + 1e-9) {
    uplift = false;
    bEff = Bf;
    qToe = (sumV / Bf) * (1 + (6 * e) / Bf);
    qHeel = (sumV / Bf) * (1 - (6 * e) / Bf);
    qMax = Math.max(qToe, qHeel);
    qMin = Math.max(0, Math.min(qToe, qHeel));
    xToe = 0;
    xHeel = Bf;
  } else {
    uplift = true;
    bEff = Math.max(1e-6, 3 * (Bf * 0.5 - eAbs));
    qMax = Math.min(9999, safeDiv(2 * sumV, bEff, 9999));
    qMin = 0;
    if (e >= 0) {
      qToe = qMax;
      qHeel = 0;
      xToe = 0;
      xHeel = Math.min(Bf, bEff);
    } else {
      qToe = 0;
      qHeel = qMax;
      xToe = Math.max(0, Bf - bEff);
      xHeel = Bf;
    }
  }
  const bearingOk = !overturned && qMax <= qaEff;

  // 6. 配筋CAD連動 簡易断面照査（竪壁・つま先版・かかと版）
  // 6a. 竪壁付け根 (Y = tf, 背面引張)
  const Hu = Hs + Hp; // = H - tf
  const huDry = Math.min(Hu, hDry);
  const huSub = Math.max(0, Hu - huDry);
  const puDry = K * sp.gammaSoil * huDry;
  const Pu1 = 0.5 * puDry * huDry;
  const aPu1 = huSub + huDry / 3;
  const Pu2 = puDry * huSub;
  const aPu2 = huSub * 0.5;
  const Pu3 = 0.5 * K * gammaSub * huSub * huSub;
  const aPu3 = huSub / 3;
  const MstemEarth = (Pu1 * aPu1 + Pu2 * aPu2 + Pu3 * aPu3) * cosDelta;

  const MstemSurcharge = (K * qEff * Hu * cosDelta) * (Hu * 0.5);
  const huWater = Math.max(0, Hw - tf);
  const MstemWater = (0.5 * GAMMA_W * huWater * huWater) * (huWater / 3);
  const MstemHsup = Hsup * Hs;
  const MstemVsupEcc = Vsup * (xs - xBrg);
  const MstemParapetEcc = -Wp * (xp - xs);
  const MstemInert = His * (Hs * 0.5) + Hip * (Hs + Hp * 0.5);

  const MstemRaw = MstemEarth + MstemSurcharge + MstemWater + MstemHsup + MstemVsupEcc + MstemParapetEcc + MstemInert;
  const Mstem = Math.max(0, MstemRaw);

  const dMainMax = maxBarDia(cp.mainDia);
  const layer2StepX = Math.max(cp.mainDia + cp.distDia + 25, Math.round(cp.mainPitch * 0.72));
  const stemCentroidFromBack = cp.mainLayers === 2
    ? (cp.cover + dMainMax * 0.5 + layer2StepX * 0.5)
    : (cp.cover + dMainMax * 0.5);
  const dStemMm = Math.max(200, cp.ts - stemCentroidFromBack);
  const AsProvStem = barAreaMm2(cp.mainDia) * (1000 / cp.mainPitch) * cp.mainLayers;
  const AsReqStem = safeDiv(Mstem * 1e6, sigmaSa * J_FACTOR * dStemMm, 0);
  const utilStem = safeDiv(AsReqStem, AsProvStem, 99.99);
  const stemOk = utilStem <= 1.0;

  // 6b. つま先版付け根 (X = Btoe, 底面引張 → 底版下端筋 footDia, footPitch)
  const qLeft = uplift ? (e >= 0 ? qMax : 0) : qToe;
  const qRight = uplift ? (e >= 0 ? 0 : qMax) : qHeel;
  // 圧縮区間 [xToe, xHeel] における左端反力・右端反力
  const qCompL = xHeel - xToe > 1e-9 ? qLeft : 0;
  const qCompR = xHeel - xToe > 1e-9 ? qRight : 0;

  const MtoeSoilReact = overturned
    ? 0
    : integrateLinearPressureMoment(xToe, xHeel, qCompL, qCompR, 0, Btoe, Btoe, -1);
  const uAtBtoe = GAMMA_W * Hw * safeDiv(Btoe, Bf, 0);
  const MtoeUplift = (0.5 * uAtBtoe * Btoe) * (Btoe / 3);
  const MtoeSelfWt = 0.5 * (GAMMA_C * tf) * Btoe * Btoe;
  const Mtoe = Math.max(0, MtoeSoilReact + MtoeUplift - MtoeSelfWt);

  const dFootMax = maxBarDia(cp.footDia);
  const dFootMm = Math.max(200, cp.tf - (cp.cover + dFootMax * 0.5));
  const AsProvFoot = barAreaMm2(cp.footDia) * (1000 / cp.footPitch);
  const AsReqToe = safeDiv(Mtoe * 1e6, sigmaSa * J_FACTOR * dFootMm, 0);
  const utilToe = safeDiv(AsReqToe, AsProvFoot, 99.99);
  const toeOk = utilToe <= 1.0;

  // 6c. かかと版付け根 (X = Btoe + ts, 上面引張 → 底版上端筋 footDia, footPitch)
  const MheelSelfWt = 0.5 * (GAMMA_C * tf) * Bheel * Bheel;
  const MheelSoil = Wsoil * (Bheel * 0.5);
  const MheelSurcharge = Wq * (Bheel * 0.5);
  const MheelSoilReact = overturned
    ? 0
    : integrateLinearPressureMoment(xToe, xHeel, qCompL, qCompR, xStemBack, Bf, xStemBack, +1);
  const uAtStemBack = GAMMA_W * Hw * safeDiv(xStemBack, Bf, 0);
  const uAtBack = GAMMA_W * Hw;
  const MheelUplift = uAtStemBack * Bheel * (Bheel * 0.5)
    + 0.5 * (uAtBack - uAtStemBack) * Bheel * ((2 / 3) * Bheel);
  const Mheel = Math.max(0, MheelSelfWt + MheelSoil + MheelSurcharge - MheelSoilReact - MheelUplift);

  const AsReqHeel = safeDiv(Mheel * 1e6, sigmaSa * J_FACTOR * dFootMm, 0);
  const utilHeel = safeDiv(AsReqHeel, AsProvFoot, 99.99);
  const heelOk = utilHeel <= 1.0;

  // 6d. 桁かかり長 SE・桁座縁端照査（道路橋示方書 V 耐震設計編・落橋防止システム）
  const epsilonG = SOIL_CLASS_EPSILON_G[sp.soilClass] ?? SOIL_CLASS_EPSILON_G.II;
  const seatDepthMm = round1(Math.max(0, Number.isFinite(g.seatDepth) ? g.seatDepth : (cp.ts - cp.tp)));
  const seActualMm = round1(Math.max(0, seatDepthMm - sp.girderGap));
  const semReqMm = Math.round(700 + 5 * sp.spanL);
  const uGMm = Math.round(epsilonG * sp.spanL * 1000);
  const uRMm = sp.bearingType === 'movable' ? 250 : 150; // 固有周期計算を省略した概略参考仮定値 [mm]
  const seDispMm = uRMm + uGMm;
  const seReqMm = Math.max(semReqMm, seDispMm);
  const seatDepthReqMm = seReqMm + sp.girderGap;

  const ped0 = g.pedestals && g.pedestals.length > 0 ? g.pedestals[0] : null;
  const pedFrontEdgeMm = ped0
    ? round1((ped0.cx - ped0.lenX * 0.5) - g.xStemFront)
    : 0;
  const pedBackClearMm = ped0
    ? round1(g.xParapetFront - (ped0.cx + ped0.lenX * 0.5))
    : 0;
  const minFrontEdgeMm = 150;
  const minBackClearMm = 100;
  const seOk = seActualMm >= seReqMm;
  const edgeOk = pedFrontEdgeMm >= minFrontEdgeMm && pedBackClearMm >= minBackClearMm;
  const seatOk = seOk && edgeOk;
  const seatMarginMm = round1(seActualMm - seReqMm);
  const seatUtilRatio = seActualMm > 0 ? round3(seReqMm / seActualMm) : 9.999;

  let seatSummary;
  if (seatOk) {
    seatSummary = `OK（SE=${seActualMm}mm >= 必要${seReqMm}mm・縁端${pedFrontEdgeMm}mm）`;
  } else if (!seOk) {
    const shortageMm = round1(seReqMm - seActualMm);
    seatSummary = `NG（SE=${seActualMm}mm < 必要${seReqMm}mm：${shortageMm}mm不足）`;
  } else if (pedFrontEdgeMm < minFrontEdgeMm && pedBackClearMm < minBackClearMm) {
    seatSummary = `NG（桁座縁端不足：前面${pedFrontEdgeMm}mm < ${minFrontEdgeMm}mm・背面${pedBackClearMm}mm < ${minBackClearMm}mm）`;
  } else if (pedFrontEdgeMm < minFrontEdgeMm) {
    seatSummary = `NG（支承台座前面縁端不足：${pedFrontEdgeMm}mm < ${minFrontEdgeMm}mm）`;
  } else {
    seatSummary = `NG（支承台座背面あき不足：${pedBackClearMm}mm < ${minBackClearMm}mm）`;
  }

  const seatCheck = {
    spanL: sp.spanL,
    girderGap: sp.girderGap,
    soilClass: sp.soilClass,
    epsilonG,
    seatDepthMm,
    seActualMm,
    semReqMm,
    uGMm,
    uRMm,
    seDispMm,
    seReqMm,
    seatDepthReqMm,
    pedFrontEdgeMm,
    pedBackClearMm,
    minFrontEdgeMm,
    minBackClearMm,
    seOk,
    edgeOk,
    ok: seatOk,
    marginMm: seatMarginMm,
    utilRatio: seatUtilRatio,
    summary: seatSummary,
  };

  // 7. 総合判定
  const stabilityOk = slidingOk && overturningOk && bearingOk;
  const sectionOk = stemOk && toeOk && heelOk;
  const overallStabilityOk = stabilityOk && sectionOk && seatCheck.ok;

  const result = {
    meta: STABILITY_METADATA,
    params: sp,
    loadCaseLabel: isSeismic ? '地震時L1（震度法）' : '常時',
    isSeismic,
    effectiveInputs: {
      khEff: round3(khEff),
      qEff: round2(qEff),
      RlEff: round1(RlEff),
      sigmaSa,
      Hw: round3(Hw),
      gammaSub: round2(gammaSub),
      xBrg: round3(xBrg),
    },
    earthPressure: {
      Ka: round4(epc.Ka),
      Kae: round4(epc.Kae),
      K: round4(K),
      deltaDeg: round2(epc.deltaDeg),
      thetaDeg: round2(epc.thetaDeg),
      thetaEffDeg: round2(epc.thetaEffDeg),
      clamped: epc.clamped,
      Pah: round2(Pah),
      Pav: round2(Pav),
      yPa: round3(yPa),
      Paqh: round2(Paqh),
      Pw: round2(Pw),
      yPw: round3(yPw),
    },
    forces: {
      sumV: round2(sumV),
      sumVDown: round2(sumVDown),
      upliftForce: round2(U),
      sumH: round2(sumH),
      Mr: round2(Mr),
      Mo: round2(Mo),
      MoHoriz: round2(MoHoriz),
      MoUplift: round2(MoUplift),
      Hsup: round2(Hsup),
      Hinert: round2(Hinert),
      yInert: round3(yInert),
      Vsup: round2(Vsup),
      verticalLoads: verticalLoads.map((v) => ({
        ...v,
        V: round2(v.V),
        x: round3(v.x),
        Mr: round2(v.Mr),
        ...(v.Mo !== undefined ? { Mo: round2(v.Mo) } : {}),
      })),
      horizontalLoads: horizontalLoads.map((h) => ({
        ...h,
        H: round2(h.H),
        y: round3(h.y),
        Mo: round2(h.Mo),
      })),
    },
    stability: {
      ok: stabilityOk,
      sliding: {
        ok: slidingOk,
        Fs: round3(Fs),
        FsAllow,
        resist: round2(slideResist),
        drive: round2(sumH),
        summary: slidingOk
          ? `OK（Fs=${round2(Fs)} >= ${FsAllow.toFixed(2)}）`
          : `NG（Fs=${round2(Fs)} < ${FsAllow.toFixed(2)}）`,
      },
      overturning: {
        ok: overturningOk,
        overturned,
        Fo: round3(Fo),
        xR: round3(xR),
        e: round3(e),
        eAbs: round3(eAbs),
        eAllow: round3(eAllow),
        eRatio: round3(safeDiv(eAbs, Bf, 1)),
        summary: overturningOk
          ? `OK（|e|=${round3(eAbs)}m <= ${round3(eAllow)}m）`
          : overturned
            ? `NG（転倒極限超過：|e|=${round3(eAbs)}m >= B/2）`
            : `NG（|e|=${round3(eAbs)}m > ${round3(eAllow)}m）`,
      },
      bearing: {
        ok: bearingOk,
        overturned,
        uplift,
        bEff: round3(bEff),
        qMax: round2(qMax),
        qMin: round2(qMin),
        qToe: round2(qToe),
        qHeel: round2(qHeel),
        qaEff: round1(qaEff),
        utilRatio: round3(safeDiv(qMax, qaEff, 99.99)),
        summary: bearingOk
          ? `OK（qmax=${round1(qMax)} <= ${round1(qaEff)} kN/m²${uplift ? '・一部浮上り' : ''}）`
          : overturned
            ? `NG（転倒超過により支持力照査不可）`
            : `NG（qmax=${round1(qMax)} > ${round1(qaEff)} kN/m²）`,
      },
    },
    sections: {
      ok: sectionOk,
      sigmaSa,
      stem: {
        id: 'stem',
        name: '竪壁付け根 (Y=tf)',
        ok: stemOk,
        M: round2(Mstem),
        dMm: round1(dStemMm),
        AsProv: round1(AsProvStem),
        AsReq: round1(AsReqStem),
        utilRatio: round3(utilStem),
        rebarSpec: `D${cp.mainDia}@${cp.mainPitch} (${cp.mainLayers}段)`,
        breakdown: {
          earth: round2(MstemEarth),
          surcharge: round2(MstemSurcharge),
          water: round2(MstemWater),
          Hsup: round2(MstemHsup),
          VsupEcc: round2(MstemVsupEcc),
          parapetEcc: round2(MstemParapetEcc),
          inert: round2(MstemInert),
        },
        summary: stemOk
          ? `OK（As=${round1(AsProvStem)} >= 必要 ${round1(AsReqStem)} mm²/m｜比率 ${round2(utilStem)}）`
          : `NG（As=${round1(AsProvStem)} < 必要 ${round1(AsReqStem)} mm²/m｜比率 ${round2(utilStem)}）`,
      },
      toe: {
        id: 'toe',
        name: 'つま先版付け根 (X=Btoe)',
        ok: toeOk,
        M: round2(Mtoe),
        dMm: round1(dFootMm),
        AsProv: round1(AsProvFoot),
        AsReq: round1(AsReqToe),
        utilRatio: round3(utilToe),
        rebarSpec: `D${cp.footDia}@${cp.footPitch} (下端)`,
        summary: toeOk
          ? `OK（As=${round1(AsProvFoot)} >= 必要 ${round1(AsReqToe)} mm²/m｜比率 ${round2(utilToe)}）`
          : `NG（As=${round1(AsProvFoot)} < 必要 ${round1(AsReqToe)} mm²/m｜比率 ${round2(utilToe)}）`,
      },
      heel: {
        id: 'heel',
        name: 'かかと版付け根 (X=Btoe+ts)',
        ok: heelOk,
        M: round2(Mheel),
        dMm: round1(dFootMm),
        AsProv: round1(AsProvFoot),
        AsReq: round1(AsReqHeel),
        utilRatio: round3(utilHeel),
        rebarSpec: `D${cp.footDia}@${cp.footPitch} (上端)`,
        summary: heelOk
          ? `OK（As=${round1(AsProvFoot)} >= 必要 ${round1(AsReqHeel)} mm²/m｜比率 ${round2(utilHeel)}）`
          : `NG（As=${round1(AsProvFoot)} < 必要 ${round1(AsReqHeel)} mm²/m｜比率 ${round2(utilHeel)}）`,
      },
    },
    viz: {
      earthPressure: {
        xBack: round3(Bf),
        H: round3(H),
        Hw: round3(Hw),
        pTop: round2(pSurchargeTop * cosDelta),
        pAtWater: round2((pSurchargeTop + pDryAtWater) * cosDelta),
        pBot: round2((pSurchargeTop + pEarthBot) * cosDelta),
        pWaterBot: round2(pWaterBot),
      },
      superstructure: {
        xBrg: round3(xBrg),
        ySeat: round3(ySeat),
        V: round2(Vsup),
        H: round2(Hsup),
        bearingType: sp.bearingType,
      },
      bearingPressure: {
        Bf: round3(Bf),
        qToe: round2(qToe),
        qHeel: round2(qHeel),
        qMax: round2(qMax),
        qMin: round2(qMin),
        bEff: round3(bEff),
        uplift,
        overturned,
        xR: round3(xR),
        xToe: round3(xToe),
        xHeel: round3(xHeel),
        qaEff: round1(qaEff),
      },
      seat: {
        xStemFront: round3(xStemFront),
        xParapetFront: round3(xParapetFront),
        ySeat: round3(ySeat),
        seatDepthMm,
        girderGap: sp.girderGap,
        seActualMm,
        seReqMm,
        seOk,
        edgeOk,
        ok: seatOk,
        pedFrontEdgeMm,
        pedBackClearMm,
      },
    },
    seatCheck,
    seatOk: seatCheck.ok,
    checksSummary: {
      slidingOk,
      overturningOk,
      bearingOk,
      stabilityOk,
      stemOk,
      toeOk,
      heelOk,
      sectionOk,
      seOk,
      edgeOk,
      seatOk: seatCheck.ok,
      overallOk: overallStabilityOk,
    },
    warnings,
    stabilityOk,
    sectionOk,
    overallStabilityOk,
    recommendation: null,
  };

  result.recommendation = options && options.skipRecommendation
    ? null
    : recommendRebarForSection(safeModel, result);
  return result;
}

// ============================================================================
// 推奨配筋提案エンジン
// ============================================================================

/**
 * 竪壁または底版の断面照査が NG のとき、必要鉄筋量を満たしかつ純あき（施工性）も良好で、
 * 3D配筋干渉が 0 件（最悪でも最小干渉）となる (mainDia, mainPitch, mainLayers, footDia, footPitch) の
 * 最小・現実的な組合せを提案する。
 * @param {ReturnType<typeof generateAbutmentModel>} model
 * @param {ReturnType<typeof computeAbutmentStability>} stability
 */
export function recommendRebarForSection(model, stability) {
  const cp = model.params;
  const sec = stability.sections;
  const sigmaSa = sec.sigmaSa;
  const dDistMax = maxBarDia(cp.distDia);
  const vibratorMinMm = 60;
  const needed = !sec.ok;

  if (!needed) {
    return {
      needed: false,
      patch: {},
      recommended: {
        mainDia: cp.mainDia,
        mainPitch: cp.mainPitch,
        mainLayers: cp.mainLayers,
        footDia: cp.footDia,
        footPitch: cp.footPitch,
      },
      stemSolved: true,
      footSolved: true,
      clashCount: model.clashes ? model.clashes.length : 0,
      summary: '全断面OKのため配筋変更は不要です。',
    };
  }

  const evalSpacing = (dia, pitch, layers) => {
    const dMax = maxBarDia(dia);
    const horizClear = pitch - dMax;
    const required = Math.max(40, Math.ceil((cp.aggregateMax * 4) / 3), Math.ceil(1.5 * dia));
    if (layers === 2) {
      const layer2StepX = Math.max(dia + cp.distDia + 25, Math.round(pitch * 0.72));
      const layer2Clear = layer2StepX - dMax;
      const clearMm = Math.min(horizClear - dDistMax, layer2Clear);
      return { clearMm, spacingOk: clearMm >= required, vibratorOk: clearMm >= vibratorMinMm };
    }
    return { clearMm: horizClear, spacingOk: horizClear >= required, vibratorOk: horizClear >= vibratorMinMm };
  };

  const Mstem = sec.stem.M;
  const MfootMax = Math.max(sec.toe.M, sec.heel.M);

  const checkStemAt = (dia, pitch, layers) => {
    const dMax = maxBarDia(dia);
    const layer2StepX = Math.max(dia + cp.distDia + 25, Math.round(pitch * 0.72));
    const centroid = layers === 2
      ? (cp.cover + dMax * 0.5 + layer2StepX * 0.5)
      : (cp.cover + dMax * 0.5);
    const dMm = Math.max(200, cp.ts - centroid);
    const AsReq = safeDiv(Mstem * 1e6, sigmaSa * J_FACTOR * dMm, 0);
    const AsProv = barAreaMm2(dia) * (1000 / pitch) * layers;
    return { ok: AsProv + 1e-6 >= AsReq, AsProv, AsReq };
  };

  const checkFootAt = (dia, pitch) => {
    const dMax = maxBarDia(dia);
    const dMm = Math.max(200, cp.tf - (cp.cover + dMax * 0.5));
    const AsReq = safeDiv(MfootMax * 1e6, sigmaSa * J_FACTOR * dMm, 0);
    const AsProv = barAreaMm2(dia) * (1000 / pitch);
    return { ok: AsProv + 1e-6 >= AsReq, AsProv, AsReq };
  };

  // mainPitch と footPitch を整合させた全断面OK候補を生成
  const combinedCandidates = [];
  let anyStemSolved = sec.stem.ok;
  let anyFootSolved = sec.toe.ok && sec.heel.ok;

  for (const pitch of ALLOWED_PITCHES) {
    // 1) この pitch での底版最良径を選定（現在径で足りれば最小径を優先しつつ現在径も考慮）
    let bestFootForPitch = null;
    for (const fDia of ALLOWED_MAIN_DIAS) {
      const fc = checkFootAt(fDia, pitch);
      if (!fc.ok) continue;
      anyFootSolved = true;
      const fSp = evalSpacing(fDia, pitch, 1);
      const cand = {
        dia: fDia,
        AsProv: fc.AsProv,
        goodConstructability: fSp.spacingOk && fSp.vibratorOk,
        spacingOk: fSp.spacingOk,
        keepsCurrent: fDia === cp.footDia && pitch === cp.footPitch,
      };
      if (!bestFootForPitch) {
        bestFootForPitch = cand;
      } else if (cand.goodConstructability !== bestFootForPitch.goodConstructability) {
        if (cand.goodConstructability) bestFootForPitch = cand;
      } else if (cand.spacingOk !== bestFootForPitch.spacingOk) {
        if (cand.spacingOk) bestFootForPitch = cand;
      } else if (cand.keepsCurrent && !bestFootForPitch.keepsCurrent && sec.toe.ok && sec.heel.ok) {
        bestFootForPitch = cand;
      } else if (cand.AsProv < bestFootForPitch.AsProv) {
        bestFootForPitch = cand;
      }
    }

    // 2) この pitch での竪壁候補を列挙し、底版と結合
    for (const layers of [1, 2]) {
      for (const mDia of ALLOWED_MAIN_DIAS) {
        const sc = checkStemAt(mDia, pitch, layers);
        if (!sc.ok) continue;
        anyStemSolved = true;
        if (!bestFootForPitch) continue;

        const mSp = evalSpacing(mDia, pitch, layers);
        const goodConstructability = mSp.spacingOk && mSp.vibratorOk && bestFootForPitch.goodConstructability;
        const spacingOk = mSp.spacingOk && bestFootForPitch.spacingOk;
        combinedCandidates.push({
          mainDia: mDia,
          mainPitch: pitch,
          mainLayers: layers,
          footDia: bestFootForPitch.dia,
          footPitch: pitch,
          AsProvStem: sc.AsProv,
          AsProvFoot: bestFootForPitch.AsProv,
          totalAsProv: sc.AsProv + bestFootForPitch.AsProv,
          goodConstructability,
          spacingOk,
          keepsPitch: pitch === cp.mainPitch && pitch === cp.footPitch,
        });
      }
    }
  }

  let recMainDia = cp.mainDia;
  let recMainPitch = cp.mainPitch;
  let recMainLayers = cp.mainLayers;
  let recFootDia = cp.footDia;
  let recFootPitch = cp.footPitch;
  let recAnchorShiftZ = cp.anchorShiftZ;
  let stemSolved = sec.stem.ok;
  let footSolved = sec.toe.ok && sec.heel.ok;
  let clashCount = model.clashes ? model.clashes.length : 0;

  if (combinedCandidates.length > 0) {
    // 優先順位: 1) 純あき＋バイブレーター良好 2) 純あきOK 3) 1段優先 4) 経済的（鉄筋量最小）
    combinedCandidates.sort((a, b) => {
      if (a.goodConstructability !== b.goodConstructability) {
        return a.goodConstructability ? -1 : 1;
      }
      if (a.spacingOk !== b.spacingOk) {
        return a.spacingOk ? -1 : 1;
      }
      if (a.mainLayers !== b.mainLayers) {
        return a.mainLayers - b.mainLayers;
      }
      if (Math.abs(a.totalAsProv - b.totalAsProv) > 1e-3) {
        return a.totalAsProv - b.totalAsProv;
      }
      if (a.keepsPitch !== b.keepsPitch) {
        return a.keepsPitch ? -1 : 1;
      }
      return a.AsProvStem - b.AsProvStem;
    });

    // 実際に generateAbutmentModel() で 3D干渉 0 件を検証し、最良候補を採用
    let bestCand = null;
    let bestClashes = Infinity;
    const maxEval = Math.min(combinedCandidates.length, 16);

    for (let i = 0; i < maxEval; i++) {
      const c = combinedCandidates[i];
      const testParams = sanitizeParams({
        ...cp,
        mainDia: c.mainDia,
        mainPitch: c.mainPitch,
        mainLayers: c.mainLayers,
        footDia: c.footDia,
        footPitch: c.footPitch,
      });
      const testModel = generateAbutmentModel(testParams);
      const nClashes = testModel.clashes ? testModel.clashes.length : 0;
      if (nClashes < bestClashes) {
        bestClashes = nClashes;
        bestCand = c;
      }
      if (nClashes === 0) {
        break;
      }
    }

    // もし全候補でアンカー干渉等が残る場合は anchorShiftZ 微調整で 0 件化を試行
    if (bestCand && bestClashes > 0) {
      const shiftTrials = [0, 30, -30, 50, -50, 70, -70, 90, -90];
      for (const dz of shiftTrials) {
        if (dz === cp.anchorShiftZ) continue;
        const testParams = sanitizeParams({
          ...cp,
          mainDia: bestCand.mainDia,
          mainPitch: bestCand.mainPitch,
          mainLayers: bestCand.mainLayers,
          footDia: bestCand.footDia,
          footPitch: bestCand.footPitch,
          anchorShiftZ: dz,
        });
        const testModel = generateAbutmentModel(testParams);
        const nClashes = testModel.clashes ? testModel.clashes.length : 0;
        if (nClashes < bestClashes) {
          bestClashes = nClashes;
          recAnchorShiftZ = dz;
        }
        if (nClashes === 0) break;
      }
    }

    if (bestCand) {
      recMainDia = bestCand.mainDia;
      recMainPitch = bestCand.mainPitch;
      recMainLayers = bestCand.mainLayers;
      recFootDia = bestCand.footDia;
      recFootPitch = bestCand.footPitch;
      stemSolved = true;
      footSolved = true;
      clashCount = bestClashes;
    }
  } else {
    stemSolved = anyStemSolved;
    footSolved = anyFootSolved;
  }

  const patch = {};
  if (recMainDia !== cp.mainDia) patch.mainDia = recMainDia;
  if (recMainPitch !== cp.mainPitch) patch.mainPitch = recMainPitch;
  if (recMainLayers !== cp.mainLayers) patch.mainLayers = recMainLayers;
  if (recFootDia !== cp.footDia) patch.footDia = recFootDia;
  if (recFootPitch !== cp.footPitch) patch.footPitch = recFootPitch;
  if (recAnchorShiftZ !== cp.anchorShiftZ) patch.anchorShiftZ = recAnchorShiftZ;

  let summary;
  if (stemSolved && footSolved) {
    const clashNote = clashCount === 0 ? '（干渉0件確認済）' : `（最小干渉${clashCount}件）`;
    summary = `推奨配筋: 竪壁 D${recMainDia}@${recMainPitch}(${recMainLayers}段) / 底版 D${recFootDia}@${recFootPitch}${clashNote}`;
  } else {
    summary = '鉄筋量のみでは断面不足を解消できません（竪壁厚 ts やフーチング厚 tf の増厚を検討してください）。';
  }

  return {
    needed,
    patch,
    recommended: {
      mainDia: recMainDia,
      mainPitch: recMainPitch,
      mainLayers: recMainLayers,
      footDia: recFootDia,
      footPitch: recFootPitch,
      ...(recAnchorShiftZ !== cp.anchorShiftZ ? { anchorShiftZ: recAnchorShiftZ } : {}),
    },
    stemSolved,
    footSolved,
    clashCount,
    summary,
  };
}

// ============================================================================
// 桁かかり長・桁座縁端 必要竪壁厚 ts 自動補正エンジン
// ============================================================================

/**
 * 桁かかり長 SE または桁座縁端照査が NG のとき、竪壁厚 ts を 50mm 刻みで引き上げ（上限 2200mm）、
 * 必要ならフーチング幅 Bf（Btoe + ts + 400 以上、かかと幅維持しつつ最小拡幅）および
 * anchorShiftZ を調整し、generateAbutmentModel + computeAbutmentStability を通して
 * seatCheck.ok === true かつ 3D鉄筋干渉 0 件（可能なら最小干渉）となる最小変更パッチを返す。
 * @param {ReturnType<typeof generateAbutmentModel>} model
 * @param {ReturnType<typeof computeAbutmentStability>} stability
 */
export function recommendGeometryForSeat(model, stability) {
  const safeModel = model && model.geom && model.params
    ? model
    : generateAbutmentModel(DEFAULT_PARAMS);
  const safeStab = stability && stability.seatCheck
    ? stability
    : computeAbutmentStability(safeModel, stability?.params);

  const cp = safeModel.params;
  const sp = sanitizeStabilityParams(safeStab.params || DEFAULT_STABILITY_PARAMS);
  const sc = safeStab.seatCheck;

  if (sc.ok) {
    return {
      changed: false,
      solved: true,
      patch: {},
      clashCount: safeModel.clashes ? safeModel.clashes.length : 0,
      seatCheck: sc,
      summary: '桁かかり長・桁座縁端は適合しています。',
    };
  }

  const origHeel = Math.max(400, cp.Bf - cp.Btoe - cp.ts);
  const shiftTrials = [0];
  for (let s = 10; s <= 120; s += 10) {
    shiftTrials.push(s, -s);
  }

  let bestSolved = null;
  let bestFallback = null;

  const tsStart = Math.min(2200, Math.ceil((cp.ts + 50) / 50) * 50);
  if (cp.ts < 2200) {
    for (let candTs = tsStart; candTs <= 2200; candTs += 50) {
      let candBf = cp.Bf;
      if (cp.Btoe + candTs > cp.Bf - 400) {
        const minReqBf = Math.ceil((cp.Btoe + candTs + 400) / 100) * 100;
        const keepHeelBf = Math.ceil((cp.Btoe + candTs + origHeel) / 100) * 100;
        candBf = Math.min(6500, Math.max(cp.Bf, minReqBf, Math.min(6500, keepHeelBf)));
      }

      const preMerged = sanitizeParams({ ...cp, ts: candTs, Bf: candBf });
      const preSeatDepth = preMerged.ts - preMerged.tp;
      if (candTs < 2200 && preSeatDepth < sc.seatDepthReqMm) {
        continue;
      }

      const testModel = generateAbutmentModel(preMerged);
      const testStab = computeAbutmentStability(testModel, sp);
      const nClashes = testModel.clashes ? testModel.clashes.length : 0;
      let chosen = {
        params: preMerged,
        model: testModel,
        stab: testStab,
        clashes: nClashes,
      };

      if (!testStab.seatCheck.ok) {
        if (!bestFallback || testStab.seatCheck.marginMm > bestFallback.stab.seatCheck.marginMm) {
          bestFallback = chosen;
        }
        continue;
      }

      // seatCheck.ok === true かつ干渉ありの場合、anchorShiftZ 微調整で 0 件化を試行
      if (chosen.clashes > 0) {
        for (const dz of shiftTrials) {
          if (dz === cp.anchorShiftZ) continue;
          const shiftMerged = sanitizeParams({ ...cp, ts: candTs, Bf: candBf, anchorShiftZ: dz });
          const shiftModel = generateAbutmentModel(shiftMerged);
          const shiftClashes = shiftModel.clashes ? shiftModel.clashes.length : 0;
          if (shiftClashes < chosen.clashes) {
            const shiftStab = computeAbutmentStability(shiftModel, sp);
            if (shiftStab.seatCheck.ok) {
              chosen = {
                params: shiftMerged,
                model: shiftModel,
                stab: shiftStab,
                clashes: shiftClashes,
              };
              if (shiftClashes === 0) break;
            }
          }
        }
      }

      if (!bestSolved || chosen.clashes < bestSolved.clashes) {
        bestSolved = chosen;
      }
      if (bestSolved.clashes === 0) {
        break;
      }
    }
  }

  const picked = bestSolved || bestFallback;
  if (!picked) {
    return {
      changed: false,
      solved: false,
      patch: {},
      clashCount: safeModel.clashes ? safeModel.clashes.length : 0,
      seatCheck: sc,
      summary: '竪壁厚上限（2200mm）に達しているため自動補正できません（胸壁厚 tp 縮小や支承条件見直しを検討してください）。',
    };
  }

  const patch = {};
  if (picked.params.ts !== cp.ts) patch.ts = picked.params.ts;
  if (picked.params.Bf !== cp.Bf) patch.Bf = picked.params.Bf;
  if (picked.params.anchorShiftZ !== cp.anchorShiftZ) patch.anchorShiftZ = picked.params.anchorShiftZ;

  const changed = Object.keys(patch).length > 0;
  const solved = Boolean(picked.stab.seatCheck.ok);
  const parts = [];
  if (patch.ts !== undefined) parts.push(`竪壁厚 ts: ${cp.ts}→${patch.ts}mm`);
  if (patch.Bf !== undefined) parts.push(`フーチング幅 Bf: ${cp.Bf}→${patch.Bf}mm`);
  if (patch.anchorShiftZ !== undefined) parts.push(`アンカーZ調整: ${patch.anchorShiftZ}mm`);

  let summary;
  if (solved) {
    const clashNote = picked.clashes === 0 ? '干渉0件確認済' : `最小干渉${picked.clashes}件`;
    summary = `${parts.join('・')} へ補正（SE=${picked.stab.seatCheck.seActualMm}mm >= 必要${picked.stab.seatCheck.seReqMm}mm・縁端${picked.stab.seatCheck.pedFrontEdgeMm}mm｜${clashNote}）`;
  } else {
    summary = `上限まで補正（${parts.join('・') || '変更なし'}）しましたが桁かかり長・縁端条件を完全には満たせません（SE=${picked.stab.seatCheck.seActualMm}mm / 必要${picked.stab.seatCheck.seReqMm}mm）。`;
  }

  return {
    changed,
    solved,
    patch,
    clashCount: picked.clashes,
    seatCheck: picked.stab.seatCheck,
    summary,
  };
}
