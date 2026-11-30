// ============================================================================
// ABUTMENT REBAR CAD — 新規逆T式橋台 自動設計エンジン (viewer/auto_designer.js)
// ----------------------------------------------------------------------------
// ・橋台名・計画全高 H・橋台幅 W・支間長 L・上部工形式・地盤・環境条件から、
//   桁かかり長 SE → 常時/地震時L1安定照査 → 必要鉄筋量断面照査 → 3D鉄筋干渉0件
//   を満たす初期断面・配筋を自動逆算する純粋 ESM モジュール（外部依存ゼロ）。
// ・個人の学習・概略検討用モデルであり、実務設計の最終照査用ではありません。
// ============================================================================

import {
  DEFAULT_PARAMS,
  REBAR_SPECS,
  sanitizeParams,
  generateAbutmentModel,
  computeAutoResolvePatch,
} from './rebar_engine.js';
import {
  DEFAULT_STABILITY_PARAMS,
  SOIL_CLASS_EPSILON_G,
  sanitizeStabilityParams,
  computeAbutmentStability,
  recommendRebarForSection,
} from './stability_engine.js';

/** 上部工形式プリセット（反力・胸壁高の概略算定用） */
export const SUPERSTRUCTURE_TYPES = Object.freeze({
  rc_slab: Object.freeze({
    id: 'rc_slab',
    label: 'RC床版・中空床版橋',
    shortLabel: 'RC床版',
    deadFactorPerM2: 14.5, // kN/m² (概略単位面積死荷重目安)
    liveFactorPerM2: 4.0,
    parapetRatio: 0.042,   // 支間長 L [m] に対する概略桁高比
    minHp: 1100,
    maxHp: 1600,
  }),
  pc_girder: Object.freeze({
    id: 'pc_girder',
    label: 'PC桁橋（標準）',
    shortLabel: 'PC桁',
    deadFactorPerM2: 12.0,
    liveFactorPerM2: 3.8,
    parapetRatio: 0.052,
    minHp: 1400,
    maxHp: 2200,
  }),
  steel_girder: Object.freeze({
    id: 'steel_girder',
    label: '鋼鈑桁橋（少数鈑桁等）',
    shortLabel: '鋼鈑桁',
    deadFactorPerM2: 9.0,
    liveFactorPerM2: 3.6,
    parapetRatio: 0.056,
    minHp: 1500,
    maxHp: 2400,
  }),
  custom: Object.freeze({
    id: 'custom',
    label: '任意入力（反力・胸壁高を指定）',
    shortLabel: '任意入力',
    deadFactorPerM2: 12.0,
    liveFactorPerM2: 3.8,
    parapetRatio: 0.052,
    minHp: 1000,
    maxHp: 2600,
  }),
});

/** デフォルト新規設計条件 */
export const DEFAULT_NEW_ABUTMENT_SPEC = Object.freeze({
  projectName: 'A1橋台',
  totalHeightMm: 6500,
  widthMm: 8000,
  spanL: 30,
  superstructureType: 'pc_girder',
  bearingType: 'fixed',
  wingMode: 'standard', // 'standard' | 'long' | 'none'
  soilClass: 'II',
  qaAllow: 350,
  kh: 0.20,
  waterRatio: 0.0,
  envType: 'normal',
  girderGap: 100,
  checkSeismic: true,
  customRd: 2800,
  customRl: 900,
  customHp: 1600,
  foundationType: 'spread', // 'spread'(直接基礎) | 'pile'(場所打ち杭基礎)
});

/** 概算直接工事費 参考単価テーブル（個人の学習・概略比較用の目安値） */
export const COST_UNIT_RATES = Object.freeze({
  concretePerM3: 24000,   // コンクリート工（材料・打設・養生概算）[円/m³]
  rebarPerTon: 215000,    // 鉄筋工（材料・加工・組立概算）[円/t]
  formworkPerM2: 9500,    // 型枠工（一般型枠・支保工概算）[円/m²]
  bearingPerUnit: 850000, // 支承工（支承本体・据付概算）[円/基]
  pilePerMByDia: Object.freeze({
    800: 65000,
    1000: 85000,
    1200: 110000,
  }),
});

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function snap(v, step, min, max) {
  const n = Number(v);
  const safe = Number.isFinite(n) ? n : min;
  const c = clamp(safe, min, max);
  return Math.round((c - min) / step) * step + min;
}

/**
 * 支間長 L [m]・橋台幅 W [mm]・上部工形式から概略上部工反力 Rd / Rl [kN]・胸壁高 Hp [mm] を推算する。
 */
export function estimateSuperstructureLoads(spec) {
  const type = SUPERSTRUCTURE_TYPES[spec.superstructureType] || SUPERSTRUCTURE_TYPES.pc_girder;
  if (type.id === 'custom') {
    return {
      Rd: snap(spec.customRd, 100, 500, 8000),
      Rl: snap(spec.customRl, 100, 0, 3000),
      Hp: snap(spec.customHp, 100, 1000, 2600),
    };
  }
  const wM = spec.widthMm / 1000;
  // 1橋台あたり負担支間 = L / 2
  const deckArea = wM * (spec.spanL * 0.5);
  const estRd = snap(deckArea * type.deadFactorPerM2 * 1.65, 100, 500, 8000);
  const estRl = snap(deckArea * type.liveFactorPerM2 * 1.45, 100, 200, 3000);
  const estHp = snap(spec.spanL * 1000 * type.parapetRatio, 100, type.minHp, type.maxHp);
  return { Rd: estRd, Rl: estRl, Hp: estHp };
}

/**
 * 新規設計条件を安全にサニタイズする。
 */
export function sanitizeNewAbutmentSpec(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const nameRaw = String(src.projectName ?? DEFAULT_NEW_ABUTMENT_SPEC.projectName).trim();
  const projectName = (nameRaw || 'A1橋台').slice(0, 32);

  const superstructureType =
    src.superstructureType && SUPERSTRUCTURE_TYPES[src.superstructureType]
      ? src.superstructureType
      : DEFAULT_NEW_ABUTMENT_SPEC.superstructureType;
  const bearingType = src.bearingType === 'movable' ? 'movable' : 'fixed';
  const wingMode =
    src.wingMode === 'none' || src.wingMode === 'long' ? src.wingMode : 'standard';
  const soilClass =
    src.soilClass === 'I' || src.soilClass === 'III' ? src.soilClass : 'II';
  const envType = src.envType === 'coastal' ? 'coastal' : 'normal';

  const totalHeightMm = snap(
    src.totalHeightMm ?? DEFAULT_NEW_ABUTMENT_SPEC.totalHeightMm,
    100,
    4400,
    9200
  );
  const widthMm = snap(src.widthMm ?? DEFAULT_NEW_ABUTMENT_SPEC.widthMm, 500, 5000, 12000);
  const spanL = snap(src.spanL ?? DEFAULT_NEW_ABUTMENT_SPEC.spanL, 5, 10, 80);
  const qaAllow = snap(src.qaAllow ?? DEFAULT_NEW_ABUTMENT_SPEC.qaAllow, 25, 150, 800);
  const kh = Number(
    clamp(
      Math.round((Number(src.kh ?? DEFAULT_NEW_ABUTMENT_SPEC.kh) || 0.2) * 100) / 100,
      0.05,
      0.35
    ).toFixed(2)
  );
  const waterRatio = Number(
    clamp(
      Math.round((Number(src.waterRatio ?? DEFAULT_NEW_ABUTMENT_SPEC.waterRatio) || 0) * 20) / 20,
      0.0,
      0.6
    ).toFixed(2)
  );
  const girderGap = snap(src.girderGap ?? DEFAULT_NEW_ABUTMENT_SPEC.girderGap, 10, 50, 200);
  const checkSeismic = src.checkSeismic !== false;
  const customRd = snap(src.customRd ?? DEFAULT_NEW_ABUTMENT_SPEC.customRd, 100, 500, 8000);
  const customRl = snap(src.customRl ?? DEFAULT_NEW_ABUTMENT_SPEC.customRl, 100, 0, 3000);
  const customHp = snap(src.customHp ?? DEFAULT_NEW_ABUTMENT_SPEC.customHp, 100, 1000, 2600);
  const foundationType = src.foundationType === 'pile' ? 'pile' : 'spread';

  return {
    projectName,
    totalHeightMm,
    widthMm,
    spanL,
    superstructureType,
    bearingType,
    wingMode,
    soilClass,
    qaAllow,
    kh,
    waterRatio,
    envType,
    girderGap,
    checkSeismic,
    customRd,
    customRl,
    customHp,
    foundationType,
  };
}

/** プロジェクト名から純 ASCII の安全な図面コードを生成 */
export function toAsciiProjectLabel(name) {
  const s = String(name || '').trim();
  const ascii = s.replace(/[^\x20-\x7E]/g, '').replace(/\s+/g, ' ').trim();
  return ascii.length >= 2 ? ascii.slice(0, 24) : 'NEW ABUTMENT';
}

/**
 * 入力条件から、桁かかり長・常時/地震時安定・必要鉄筋量・3D干渉0件をすべて満たす
 * 逆T式橋台の最適初期諸元と配筋を自動逆算する。
 *
 * @param {Partial<typeof DEFAULT_NEW_ABUTMENT_SPEC>} rawSpec
 */
export function autoDesignAbutment(rawSpec = {}) {
  const spec = sanitizeNewAbutmentSpec(rawSpec);
  const designLog = [];
  const est = estimateSuperstructureLoads(spec);

  // Step 1: 鉛直高さ配分 (H = tf + Hs + Hp) と基本付属寸法
  let Hp = est.Hp;
  let tf = snap(Math.round(spec.totalHeightMm * 0.165), 100, 900, 1600);
  let Hs = spec.totalHeightMm - tf - Hp;
  if (Hs < 2400) {
    // 計画全高が低い場合は Hp と tf を詰めて Hs >= 2400 を確保
    Hp = snap(Math.min(Hp, Math.max(1000, spec.totalHeightMm - 2400 - 900)), 100, 1000, 2600);
    tf = snap(Math.min(tf, Math.max(800, spec.totalHeightMm - 2400 - Hp)), 100, 800, 1800);
    Hs = snap(spec.totalHeightMm - tf - Hp, 100, 2400, 6000);
  } else if (Hs > 6000) {
    tf = snap(Math.min(1800, spec.totalHeightMm - 6000 - Hp), 100, 800, 1800);
    Hs = snap(spec.totalHeightMm - tf - Hp, 100, 2400, 6000);
  }

  const tp = Hp <= 1300 ? 450 : Hp >= 2000 ? 600 : 500;
  const nBearings = spec.widthMm >= 10000 ? 3 : 2;
  const cover = spec.envType === 'coastal' ? 95 : 80;
  const Lw =
    spec.wingMode === 'none'
      ? 0
      : spec.wingMode === 'long'
        ? snap(Math.min(3600, Math.round((Hs + Hp) * 0.55)), 100, 2400, 3800)
        : snap(Math.min(2800, Math.round((Hs + Hp) * 0.40)), 100, 1600, 2800);
  const tw = Lw === 0 ? 400 : Math.min(500, snap(spec.widthMm * 0.06, 50, 400, 550));

  // Step 2: 桁かかり長 SE & 縁端余裕を満たす最小竪壁厚 ts の逆算
  const epsG = SOIL_CLASS_EPSILON_G[spec.soilClass] ?? 0.00375;
  const semReq = Math.round(700 + 5 * spec.spanL);
  const uG = Math.round(epsG * spec.spanL * 1000);
  const uR = spec.bearingType === 'movable' ? 250 : 150;
  const seReq = Math.max(semReq, uR + uG);
  // 桁座奥行 >= seReq + girderGap、かつ台座700 + 前150 + 後100 = 950mm 相当以上
  const minSeatDepth = Math.max(seReq + spec.girderGap, 980);
  let ts = snap(Math.ceil((tp + minSeatDepth) / 50) * 50, 50, 1100, 2200);
  // Hs が高い橋台では竪壁剛性・せん断余裕のため最低 Hs * 0.30 以上を確保
  ts = Math.max(ts, snap(Math.ceil((Hs * 0.30) / 50) * 50, 50, 1100, 2200));

  designLog.push(
    `① 桁かかり長 (L=${spec.spanL}m, 必要SE=${seReq}mm, 遊間${spec.girderGap}mm) と胸壁厚 tp=${tp}mm より竪壁厚 ts=${ts}mm を決定`
  );

  // 安定計算ベースパラメータ（常時・地震時）
  const baseStabNormal = sanitizeStabilityParams({
    ...DEFAULT_STABILITY_PARAMS,
    loadCase: 'normal',
    kh: spec.kh,
    Rd: est.Rd,
    Rl: est.Rl,
    bearingType: spec.bearingType,
    spanL: spec.spanL,
    girderGap: spec.girderGap,
    soilClass: spec.soilClass,
    qaAllow: spec.qaAllow,
    waterRatio: spec.waterRatio,
    showLoads3D: true,
  });
  const baseStabSeismic = sanitizeStabilityParams({
    ...baseStabNormal,
    loadCase: 'seismic',
  });

  // Step 3: 常時（＋地震時L1）安定照査を満たす最小フーチング断面 (Bf, Btoe, tf) を高速探索
  const baseCadSeed = {
    ...DEFAULT_PARAMS,
    W: spec.widthMm,
    tf,
    ts,
    Hs,
    Hp,
    tp,
    Lw,
    tw,
    nBearings,
    cover,
    envType: spec.envType,
    foundationType: spec.foundationType || 'spread',
    avoidObstacles: spec.foundationType === 'pile',
  };

  // 軽量な安定評価（buildBars を回さず geom 相当オブジェクトで高速探索）
  const makeLightModel = (candParams) => {
    const p = sanitizeParams(candParams);
    const xStemFront = p.Btoe;
    const xStemBack = p.Btoe + p.ts;
    const Bheel = p.Bf - xStemBack;
    const xParapetFront = xStemBack - p.tp;
    const seatDepth = p.ts - p.tp;
    const ySeat = p.tf + p.Hs;
    const Hped = 250;
    const H = p.tf + p.Hs + p.Hp;
    const pedLenX = Math.min(700, Math.max(460, seatDepth - 220));
    const pedWidZ = 900;
    const xPedCenter = Math.round(
      Math.min(xParapetFront - 260, xStemFront + Math.max(380, seatDepth * 0.52)) * 100
    ) / 100;
    return {
      params: p,
      geom: {
        ...p,
        xStemFront,
        xStemBack,
        Bheel,
        xParapetFront,
        xParapetBack: xStemBack,
        seatDepth,
        ySeat,
        Hped,
        yPedTop: ySeat + Hped,
        H,
        pedLenX,
        pedWidZ,
        pedestals: [{ id: 'B1', cx: xPedCenter, cz: 0, lenX: pedLenX, widZ: pedWidZ, h: Hped, anchors: [] }],
      },
      bars: [],
      barList: [],
      clashes: [],
      checks: { overallOk: true },
      quantities: {},
    };
  };

  let bestGeom = null;
  const startBf = snap(Math.max(3400, Math.round(spec.totalHeightMm * 0.58)), 100, 3200, 6500);
  const tfCandidates = [tf, Math.min(1800, tf + 200), Math.min(1800, tf + 400)].filter(
    (v, i, a) => a.indexOf(v) === i
  );

  for (const candTf of tfCandidates) {
    const candHs = snap(spec.totalHeightMm - candTf - Hp, 100, 2400, 6000);
    for (let candBf = startBf; candBf <= 6500; candBf += 100) {
      const minBtoe = snap(Math.max(700, Math.round(candBf * 0.18)), 100, 600, 2200);
      const maxBtoe = Math.min(2200, candBf - ts - 500);
      if (maxBtoe < minBtoe) continue;

      for (let candBtoe = minBtoe; candBtoe <= maxBtoe; candBtoe += 100) {
        const lm = makeLightModel({
          ...baseCadSeed,
          Bf: candBf,
          Btoe: candBtoe,
          tf: candTf,
          Hs: candHs,
        });
        const sN = computeAbutmentStability(lm, baseStabNormal, { skipRecommendation: true });
        const sS = computeAbutmentStability(lm, baseStabSeismic, { skipRecommendation: true });

        const stabPass = sN.stabilityOk && sN.seatOk && (!spec.checkSeismic || (sS.stabilityOk && sS.seatOk));
        // コスト評価：フーチング断面積 + 不足ペナルティ
        const areaFoot = (candBf / 1000) * (candTf / 1000);
        let penalty = 0;
        if (!sN.seatOk) penalty += 500;
        if (!sN.stability.sliding.ok) penalty += (sN.stability.sliding.FsAllow - sN.stability.sliding.Fs) * 200 + 80;
        if (!sN.stability.overturning.ok) penalty += (sN.stability.overturning.eAbs - sN.stability.overturning.eAllow) * 250 + 80;
        if (!sN.stability.bearing.ok) penalty += (sN.stability.bearing.utilRatio - 1) * 150 + 80;
        if (spec.checkSeismic) {
          if (!sS.stability.sliding.ok) penalty += (sS.stability.sliding.FsAllow - sS.stability.sliding.Fs) * 180 + 60;
          if (!sS.stability.overturning.ok) penalty += (sS.stability.overturning.eAbs - sS.stability.overturning.eAllow) * 200 + 60;
          if (!sS.stability.bearing.ok) penalty += (sS.stability.bearing.utilRatio - 1) * 120 + 60;
        }
        // つま先長は Bf の 22〜30% 付近を自然に優先
        const toePref = Math.abs(candBtoe / candBf - 0.26) * 1.2;
        const score = (stabPass ? 0 : 1000 + penalty) + areaFoot + toePref;

        if (!bestGeom || score < bestGeom.score) {
          bestGeom = {
            score,
            stabPass,
            Bf: candBf,
            Btoe: candBtoe,
            tf: candTf,
            Hs: candHs,
            ts,
          };
        }
      }
      if (bestGeom && bestGeom.stabPass) break;
    }
    if (bestGeom && bestGeom.stabPass) break;
  }

  let cadParams = sanitizeParams({
    ...baseCadSeed,
    Bf: bestGeom ? bestGeom.Bf : 4500,
    Btoe: bestGeom ? bestGeom.Btoe : 1200,
    tf: bestGeom ? bestGeom.tf : tf,
    Hs: bestGeom ? bestGeom.Hs : Hs,
    ts: bestGeom ? bestGeom.ts : ts,
  });

  if (bestGeom?.stabPass) {
    designLog.push(
      `② 常時${spec.checkSeismic ? '・地震時L1' : ''}の3大安定照査（滑動・転倒・支持力）を満たす最小フーチング Bf=${cadParams.Bf}mm（つま先${cadParams.Btoe}mm・厚${cadParams.tf}mm）を決定`
    );
  } else {
    designLog.push(
      `② 直接基礎最大幅 Bf=${cadParams.Bf}mm でも一部安定条件が厳しいため最善断面を選定（支持力度 qa または杭基礎の検討を推奨）`
    );
  }

  // Step 4: 支配的な断面力（常時 vs 地震時）に対して必要鉄筋量OK かつ 3D干渉0件 の配筋を自動選定
  let model = generateAbutmentModel(cadParams);
  let stabNormal = computeAbutmentStability(model, baseStabNormal);
  let stabSeismic = computeAbutmentStability(model, baseStabSeismic);

  // 常時・地震時のうち厳しい方（利用率が最大）をターゲットに推奨配筋を取得
  const worstStab =
    spec.checkSeismic &&
    Math.max(stabSeismic.sections.stem.utilRatio, stabSeismic.sections.toe.utilRatio, stabSeismic.sections.heel.utilRatio) >=
      Math.max(stabNormal.sections.stem.utilRatio, stabNormal.sections.toe.utilRatio, stabNormal.sections.heel.utilRatio)
      ? stabSeismic
      : stabNormal;

  const rec = recommendRebarForSection(model, worstStab);
  if (rec && rec.needed && rec.patch && Object.keys(rec.patch).length > 0) {
    cadParams = sanitizeParams({ ...cadParams, ...rec.patch });
    model = generateAbutmentModel(cadParams);
    stabNormal = computeAbutmentStability(model, baseStabNormal);
    stabSeismic = computeAbutmentStability(model, baseStabSeismic);
  }

  // 両ケースとも断面OKか確認し、もしもう片方がNGなら再適用
  const otherStab = worstStab === stabSeismic ? stabNormal : stabSeismic;
  if (!otherStab.sections.ok) {
    const rec2 = recommendRebarForSection(model, otherStab);
    if (rec2 && rec2.needed && rec2.patch && Object.keys(rec2.patch).length > 0) {
      cadParams = sanitizeParams({ ...cadParams, ...rec2.patch });
      model = generateAbutmentModel(cadParams);
      stabNormal = computeAbutmentStability(model, baseStabNormal);
      stabSeismic = computeAbutmentStability(model, baseStabSeismic);
    }
  }

  // 3D鉄筋干渉が 1 件でも残っていれば computeAutoResolvePatch で確実に 0 件化
  if (model.clashes.length > 0) {
    const clashPatch = computeAutoResolvePatch(cadParams);
    if (clashPatch && Object.keys(clashPatch).length > 0) {
      cadParams = sanitizeParams({ ...cadParams, ...clashPatch });
      model = generateAbutmentModel(cadParams);
      stabNormal = computeAbutmentStability(model, baseStabNormal);
      stabSeismic = computeAbutmentStability(model, baseStabSeismic);
    }
    // 干渉回避でピッチが変わった場合、断面不足が起きていないか再確認して必要なら鉄筋径を1段アップ
    const needRecCheck =
      !stabNormal.sections.ok || (spec.checkSeismic && !stabSeismic.sections.ok);
    if (needRecCheck) {
      const targetS =
        spec.checkSeismic && !stabSeismic.sections.ok ? stabSeismic : stabNormal;
      const recFix = recommendRebarForSection(model, targetS);
      if (recFix && recFix.needed && recFix.patch && Object.keys(recFix.patch).length > 0) {
        cadParams = sanitizeParams({ ...cadParams, ...recFix.patch });
        model = generateAbutmentModel(cadParams);
        if (model.clashes.length > 0) {
          const p2 = computeAutoResolvePatch(cadParams);
          if (p2 && Object.keys(p2).length > 0) {
            cadParams = sanitizeParams({ ...cadParams, ...p2 });
            model = generateAbutmentModel(cadParams);
          }
        }
        stabNormal = computeAbutmentStability(model, baseStabNormal);
        stabSeismic = computeAbutmentStability(model, baseStabSeismic);
      }
    }
  }

  // 単位鉄筋量 (目安 65〜140 kg/m³) が下限 65 kg/m³ 未満（過疎配筋）の場合は、
  // 実務標準ピッチ (150mm / 125mm) へ締めて最小鉄筋量・ひび割れ制御性も確保する（干渉0件維持）
  if (model.quantities.rebarRatioKgM3 < 65) {
    const refineCandidates = [
      { mainPitch: 150, footPitch: 150 },
      { mainPitch: 150, footPitch: 150, distPitch: 175 },
      { mainPitch: 125, footPitch: 125, distPitch: 175 },
      { mainPitch: 125, footPitch: 125, mainDia: Math.max(cadParams.mainDia, 29), footDia: Math.max(cadParams.footDia, 25), distPitch: 150 },
      { mainPitch: 125, footPitch: 125, mainDia: Math.max(cadParams.mainDia, 29), footDia: Math.max(cadParams.footDia, 29), distDia: 19, distPitch: 150 },
    ];
    for (const ref of refineCandidates) {
      let candP = sanitizeParams({ ...cadParams, ...ref });
      let candM = generateAbutmentModel(candP);
      if (candM.clashes.length > 0) {
        const pFix = computeAutoResolvePatch(candP);
        if (pFix && Object.keys(pFix).length > 0) {
          candP = sanitizeParams({ ...candP, ...pFix });
          candM = generateAbutmentModel(candP);
        }
      }
      if (
        candM.clashes.length === 0 &&
        candM.checks.spacing.ok &&
        candM.checks.spacing.vibratorOk &&
        candM.quantities.rebarRatioKgM3 >= model.quantities.rebarRatioKgM3
      ) {
        const cN = computeAbutmentStability(candM, baseStabNormal, { skipRecommendation: true });
        const cS = computeAbutmentStability(candM, baseStabSeismic, { skipRecommendation: true });
        if (cN.sections.ok && (!spec.checkSeismic || cS.sections.ok)) {
          cadParams = candP;
          model = candM;
          stabNormal = computeAbutmentStability(model, baseStabNormal);
          stabSeismic = computeAbutmentStability(model, baseStabSeismic);
          if (model.checks.ratio.ok) break;
        }
      }
    }
  }

  // 単位鉄筋量が低すぎず・過密すぎないよう、初期の過剰鉄筋があれば標準径へ軽く最適化
  const bothSecOk = stabNormal.sections.ok && (!spec.checkSeismic || stabSeismic.sections.ok);
  designLog.push(
    `③ 断面照査・純かぶり(${cadParams.cover}mm)・施工性より 竪壁 D${cadParams.mainDia}@${cadParams.mainPitch}(${cadParams.mainLayers}段) / 底版 D${cadParams.footDia}@${cadParams.footPitch} を選定（3D干渉 ${model.clashes.length}件・${model.quantities.rebarRatioKgM3.toFixed(1)}kg/m³・${bothSecOk ? '全断面 OK' : '要確認'}）`
  );

  const activeStabParams = spec.checkSeismic ? baseStabSeismic : baseStabNormal;
  const activeStab = spec.checkSeismic ? stabSeismic : stabNormal;

  const solvedAll = Boolean(
    model.checks.overallOk &&
    stabNormal.overallStabilityOk &&
    (!spec.checkSeismic || stabSeismic.overallStabilityOk)
  );

  const summary = solvedAll
    ? `「${spec.projectName}」を自動設計しました（全照査 OK・3D干渉 0件・Con ${model.quantities.concreteVolM3.toFixed(1)}m³ / Rebar ${model.quantities.rebarWeightTon.toFixed(2)}t）`
    : `「${spec.projectName}」の最善断面を自動設計しました（一部条件が厳しいため右パネルの照査結果をご確認ください）`;

  return {
    spec,
    estimatedLoads: est,
    cadParams,
    stabParams: activeStabParams,
    model,
    stabNormal,
    stabSeismic,
    activeStab,
    solvedAll,
    designLog,
    summary,
  };
}

// ============================================================================
// 型枠面積・概算直接工事費算出（Excel数量計算書 ＆ 3案比較表 共通ロジック）
// ============================================================================

/**
 * 躯体寸法 (geom) から部位別の概算型枠面積 [m²] を概算算出する（ハンチ・隅角控除なしの簡易式）。
 * xlsx_exporter.js のコンクリート・型枠求積シートと同一数式に対応。
 */
export function estimateFormworkAreaM2(geom) {
  const g = geom || {};
  const W = Number(g.W) || 8000;
  const Bf = Number(g.Bf) || 4500;
  const tf = Number(g.tf) || 1100;
  const ts = Number(g.ts) || 1550;
  const Hs = Number(g.Hs) || 3800;
  const Hp = Number(g.Hp) || 1600;
  const tp = Number(g.tp) || 500;
  const Lw = Number(g.Lw) || 0;
  const tw = Number(g.tw) || 450;
  const H = Number(g.H) || (tf + Hs + Hp);
  const yWingRootBot = Number(g.yWingRootBot ?? tf + 200);
  const yWingTipBot = Number(g.yWingTipBot ?? (H - 400));
  const pedestals = Array.isArray(g.pedestals) ? g.pedestals : [];

  // 1. フーチング外周側面 4 面
  const footingM2 = (2 * (Bf + W) * tf) / 1e6;
  // 2. 竪壁前後面 + 左右側面 2 面
  const stemM2 = (2 * (W + ts) * Hs) / 1e6;
  // 3. 胸壁前後面 + 左右側面 2 面
  const parapetM2 = (2 * (W + tp) * Hp) / 1e6;
  // 4. 片持ち翼壁（2箇所 × (両側面台形×2 + 先端縦面 + 斜め下面)）
  let wingM2 = 0;
  if (Lw > 0) {
    const hRoot = Math.max(0, H - yWingRootBot);
    const hTip = Math.max(0, H - yWingTipBot);
    const sideTrapMm2 = 0.5 * (hRoot + hTip) * Lw;
    const slopeLen = Math.hypot(Lw, yWingTipBot - yWingRootBot);
    const perWingMm2 = 2 * sideTrapMm2 + hTip * tw + slopeLen * tw;
    wingM2 = (2 * perWingMm2) / 1e6;
  }
  // 5. 支承台座外周側面
  const pedestalM2 = pedestals.reduce(
    (sum, ped) => sum + (2 * ((ped.lenX || 600) + (ped.widZ || 900)) * (ped.h || 250)) / 1e6,
    0
  );

  const r2 = (v) => Math.round(v * 100) / 100;
  const fM2 = r2(footingM2);
  const sM2 = r2(stemM2);
  const pM2 = r2(parapetM2);
  const wM2 = r2(wingM2);
  const pedM2 = r2(pedestalM2);
  return {
    footingM2: fM2,
    stemM2: sM2,
    parapetM2: pM2,
    wingM2: wM2,
    pedestalM2: pedM2,
    totalM2: r2(fM2 + sM2 + pM2 + wM2 + pedM2),
  };
}

/**
 * モデルから概算直接工事費 [円] を算出する（個人学習・概略比較用の参考積算）。
 */
export function estimateDirectCost(model, customRates = null) {
  const rates = {
    ...COST_UNIT_RATES,
    ...(customRates || {}),
    pilePerMByDia: {
      ...COST_UNIT_RATES.pilePerMByDia,
      ...(customRates?.pilePerMByDia || {}),
    },
  };
  const q = model?.quantities || {};
  const g = model?.geom || {};
  const p = model?.params || {};
  const fw = estimateFormworkAreaM2(g);

  const concreteVolM3 = Number(q.concreteVolM3) || 0;
  const rebarWeightTon = Number(q.rebarWeightTon) || 0;
  const nBearings = Array.isArray(g.pedestals) ? g.pedestals.length : (p.nBearings || 2);
  const pileCount = Number(q.pileCount) || (Array.isArray(g.piles) ? g.piles.length : 0);
  const pileTotalLenM = Number(q.pileTotalLenM) || (pileCount > 0 ? pileCount * (p.pileDesignLenM || 12) : 0);
  const pileDia = p.pileDia || 1000;
  const pileUnitRate = rates.pilePerMByDia[pileDia] || 85000;

  const concreteYen = Math.round(concreteVolM3 * rates.concretePerM3);
  const rebarYen = Math.round(rebarWeightTon * rates.rebarPerTon);
  const formworkYen = Math.round(fw.totalM2 * rates.formworkPerM2);
  const bearingYen = Math.round(nBearings * rates.bearingPerUnit);
  const pileYen = Math.round(pileTotalLenM * pileUnitRate);
  const totalYen = concreteYen + rebarYen + formworkYen + bearingYen + pileYen;

  return {
    rates,
    formworkAreaM2: fw.totalM2,
    formworkBreakdown: fw,
    concreteYen,
    rebarYen,
    formworkYen,
    bearingYen,
    pileYen,
    pileTotalLenM,
    pileUnitRate,
    totalYen,
    totalManYen: Math.round(totalYen / 1000) / 10, // 万円 (小数1桁)
  };
}

// ============================================================================
// 安全側ガード付き 3D 干渉自動回避ソルバー
// ・アンカー・杭・3D障害物は 1mm も動かさず完全固定
// ・安定計算（滑動/転倒/支持力/桁かかり長）および3断面照査を絶対に悪化させない
// ============================================================================

function checkStabilityNonDegraded(beforeStab, afterStab) {
  if (!beforeStab || !afterStab) return true;
  const eps = 1e-4;
  // 総合安定・桁かかり長・3断面照査が OK→NG にならないこと
  if (beforeStab.stabilityOk && !afterStab.stabilityOk) return false;
  if (beforeStab.seatOk && !afterStab.seatOk) return false;
  if (beforeStab.sections?.ok && !afterStab.sections?.ok) return false;

  // 各指標が明確に悪化しないこと（安全率低下・偏心増加・支持力増加・断面利用率増加を禁止）
  if (afterStab.stability.sliding.Fs < beforeStab.stability.sliding.Fs - 0.01) return false;
  if (afterStab.stability.overturning.eAbs > beforeStab.stability.overturning.eAbs + 0.005) return false;
  if (afterStab.stability.bearing.qMax > beforeStab.stability.bearing.qMax + 0.5) return false;
  if (afterStab.seatCheck.seActualMm < beforeStab.seatCheck.seActualMm - 1) return false;

  const secKeys = ['stem', 'toe', 'heel'];
  for (const k of secKeys) {
    const bSec = beforeStab.sections?.[k];
    const aSec = afterStab.sections?.[k];
    if (!bSec || !aSec) continue;
    if (bSec.ok && !aSec.ok) return false;
    // 利用率 (AsReq / AsProv) の悪化を禁止（鉄筋量を減らさない安全側ガード）
    if (aSec.utilRatio > bSec.utilRatio + eps) return false;
  }
  return true;
}

/**
 * アンカー・杭・3D障害物を1mmも動かさず、安定計算＆3断面照査を絶対に悪化させない
 * 安全側ガード付きで 3D 干渉を自動回避する。
 *
 * @param {Partial<typeof DEFAULT_PARAMS>} rawParams
 * @param {Partial<typeof DEFAULT_STABILITY_PARAMS>} rawStabParams
 */
export function computeSafeAutoResolve(rawParams = {}, rawStabParams = {}) {
  const base = sanitizeParams(rawParams);
  const stabBaseParams = sanitizeStabilityParams(rawStabParams);
  const stabNormalParams = sanitizeStabilityParams({ ...stabBaseParams, loadCase: 'normal' });
  const stabSeismicParams = sanitizeStabilityParams({ ...stabBaseParams, loadCase: 'seismic' });

  const baseModel = generateAbutmentModel(base);
  const beforeClashes = baseModel.clashes.length;
  if (beforeClashes === 0) {
    return {
      patch: {},
      mode: 'none',
      beforeClashes: 0,
      afterClashes: 0,
      anchorsFixed: true,
      pilesFixed: true,
      obstaclesFixed: true,
      stabilityPreserved: true,
      avoidedBarsCount: baseModel.avoidance?.totalAdjusted || 0,
      model: baseModel,
      summary: '現在 3D 干渉は 0 件です。',
    };
  }

  const beforeStabCur = computeAbutmentStability(baseModel, stabBaseParams, { skipRecommendation: true });
  const beforeStabNorm = computeAbutmentStability(baseModel, stabNormalParams, { skipRecommendation: true });
  const beforeStabSeis = computeAbutmentStability(baseModel, stabSeismicParams, { skipRecommendation: true });

  const evaluateCandidate = (patch, mode) => {
    // 絶対制約: anchorShiftZ・基礎形式・杭配置・障害物は一切変更禁止
    if ('anchorShiftZ' in patch && patch.anchorShiftZ !== base.anchorShiftZ) return null;
    const merged = sanitizeParams({ ...base, ...patch });
    const candModel = generateAbutmentModel(merged);
    const candStabCur = computeAbutmentStability(candModel, stabBaseParams, { skipRecommendation: true });
    const candStabNorm = computeAbutmentStability(candModel, stabNormalParams, { skipRecommendation: true });
    const candStabSeis = computeAbutmentStability(candModel, stabSeismicParams, { skipRecommendation: true });

    const safe =
      checkStabilityNonDegraded(beforeStabCur, candStabCur) &&
      checkStabilityNonDegraded(beforeStabNorm, candStabNorm) &&
      checkStabilityNonDegraded(beforeStabSeis, candStabSeis);
    if (!safe) return null;

    // Stage 2/3（配筋仕様変更）では純あき・バイブレーター挿入性の OK→NG 悪化も禁止
    if (mode !== 'local_rebar_avoid') {
      if (baseModel.checks.spacing.ok && !candModel.checks.spacing.ok) return null;
      if (baseModel.checks.spacing.vibratorOk && !candModel.checks.spacing.vibratorOk) return null;
    }

    const minimal = {};
    for (const k of Object.keys(patch)) {
      if (merged[k] !== base[k]) minimal[k] = merged[k];
    }
    return {
      patch: minimal,
      mode,
      beforeClashes,
      afterClashes: candModel.clashes.length,
      anchorsFixed: true,
      pilesFixed: true,
      obstaclesFixed: true,
      stabilityPreserved: true,
      avoidedBarsCount: candModel.avoidance?.totalAdjusted || 0,
      shiftedCount: candModel.avoidance?.shiftedCount || 0,
      splitCount: candModel.avoidance?.splitCount || 0,
      model: candModel,
      stabilityBefore: beforeStabCur,
      stabilityAfter: candStabCur,
    };
  };

  let best = null;
  const tryCand = (patch, mode) => {
    const res = evaluateCandidate(patch, mode);
    if (!res) return false;
    if (res.afterClashes < beforeClashes && (!best || res.afterClashes < best.afterClashes)) {
      best = res;
    }
    return res.afterClashes === 0;
  };

  // Stage 1 (最優先): 躯体・ピッチ・径・アンカー・杭を変えず、鉄筋側局部逃げ筋 (avoidObstacles: true) のみで回避
  // → モデル上の概略安定・基本配筋断面照査値は維持（実務では局所ピッチや開口補強を別途検討）
  if (tryCand({ avoidObstacles: true }, 'local_rebar_avoid')) {
    best.summary = `アンカー・杭・障害物を固定し、鉄筋局部回避（逃げ筋${best.shiftedCount}本・開口分断${best.splitCount}本）のみで干渉 0 件化（概略照査値維持・局所補強は別途確認）`;
    return best;
  }

  // Stage 2: 安全側（鉄筋量 As を減らさない）ピッチ整合・鉄筋径アップ ＋ 局部回避
  // 例: ピッチを広げる場合は同時に径を上げて As_prov >= As_before を維持、または安全側ピッチ詰め
  const mainDias = [19, 22, 25, 29, 32];
  const pitches = [150, 125, 175, 200, 100];
  const baseMainAs = (REBAR_SPECS[base.mainDia]?.areaMm2 || 642.4) * (1000 / base.mainPitch) * base.mainLayers;
  const baseFootAs = (REBAR_SPECS[base.footDia]?.areaMm2 || 506.7) * (1000 / base.footPitch);

  for (const mp of pitches) {
    for (const md of mainDias) {
      const candMainAs = (REBAR_SPECS[md]?.areaMm2 || 642.4) * (1000 / mp) * base.mainLayers;
      if (candMainAs + 1e-3 < baseMainAs) continue; // 安全側ガード：竪壁鉄筋量を絶対に減らさない
      for (const fd of mainDias) {
        const candFootAs = (REBAR_SPECS[fd]?.areaMm2 || 506.7) * (1000 / mp);
        if (candFootAs + 1e-3 < baseFootAs) continue; // 安全側ガード：底版鉄筋量を絶対に減らさない
        if (
          tryCand(
            { avoidObstacles: true, mainDia: md, mainPitch: mp, footDia: fd, footPitch: mp },
            'safe_rebar_upgrade'
          )
        ) {
          best.summary = `アンカー・杭固定＋安全側配筋調整（As維持・安定照査非悪化）と局部逃げ筋で干渉 0 件化`;
          return best;
        }
      }
    }
  }

  // Stage 3: 翼壁厚 tw の安全側微調整（増厚側のみ許可）＋局部回避
  for (const tw of [base.tw + 50, base.tw + 100]) {
    if (tw > 700) continue;
    if (tryCand({ avoidObstacles: true, tw }, 'safe_rebar_upgrade')) {
      best.summary = `アンカー・杭固定＋翼壁厚増厚・局部逃げ筋で干渉 0 件化（安定照査非悪化）`;
      return best;
    }
  }

  if (best) {
    best.summary = `アンカー・杭固定＆安定照査維持のまま干渉を ${beforeClashes}件→${best.afterClashes}件へ低減しました`;
    return best;
  }

  return {
    patch: {},
    mode: 'none',
    beforeClashes,
    afterClashes: beforeClashes,
    anchorsFixed: true,
    pilesFixed: true,
    obstaclesFixed: true,
    stabilityPreserved: true,
    avoidedBarsCount: 0,
    model: baseModel,
    summary: '安全側ガード内で有効な回避案が見つかりませんでした。',
  };
}

// ============================================================================
// 複数案 自動比較エンジン（案A 経済断面 / 案B 施工性重視 / 案C 断面余裕）
// ============================================================================

function buildAlternativeMetrics(designRes, evalStabNormal, evalStabSeismic, cost, baseCostYen) {
  const q = designRes.model.quantities;
  const sp = designRes.model.checks.spacing;
  const fsNormal = evalStabNormal.stability.sliding.Fs;
  const fsSeismic = evalStabSeismic.stability.sliding.Fs;
  const seMarginMm = Math.round(
    (evalStabSeismic.seatCheck.seActualMm || 0) -
    (evalStabSeismic.seatCheck.seReqMm ?? evalStabSeismic.seatCheck.seRequiredMm ?? 0)
  );
  const maxSectionUtil = Math.max(
    evalStabNormal.sections.stem.utilRatio,
    evalStabNormal.sections.toe.utilRatio,
    evalStabNormal.sections.heel.utilRatio,
    evalStabSeismic.sections.stem.utilRatio,
    evalStabSeismic.sections.toe.utilRatio,
    evalStabSeismic.sections.heel.utilRatio
  );
  const costDiffYen = cost.totalYen - baseCostYen;
  const costDiffPct = baseCostYen > 0 ? Math.round((costDiffYen / baseCostYen) * 1000) / 10 : 0;

  return {
    concreteVolM3: q.concreteVolM3,
    formworkAreaM2: cost.formworkAreaM2,
    rebarWeightTon: q.rebarWeightTon,
    rebarRatioKgM3: q.rebarRatioKgM3,
    totalCostYen: cost.totalYen,
    totalManYen: cost.totalManYen,
    costDiffYen,
    costDiffPct,
    minClearMm: sp.clearMm,
    vibratorOk: sp.vibratorOk,
    clashCount: designRes.model.clashes.length,
    fsNormal,
    fsSeismic,
    eSeismicRatio: Math.round((evalStabSeismic.stability.overturning.eAbs / Math.max(0.01, evalStabSeismic.stability.overturning.eAllow)) * 100) / 100,
    qSeismicRatio: Math.round(evalStabSeismic.stability.bearing.utilRatio * 100) / 100,
    seMarginMm,
    maxSectionUtil: Math.round(maxSectionUtil * 100) / 100,
    solvedAll: Boolean(
      designRes.model.checks.overallOk &&
      evalStabNormal.overallStabilityOk &&
      (!designRes.spec.checkSeismic || evalStabSeismic.overallStabilityOk)
    ),
  };
}

/**
 * 同一入力条件から「案A：経済断面案」「案B：施工性重視案」「案C：断面余裕案」の
 * 3案を並列自動設計し、数量・概算直接工事費・安定余裕・施工性・3D干渉を公平比較する。
 *
 * @param {Partial<typeof DEFAULT_NEW_ABUTMENT_SPEC>} rawSpec
 * @param {object} options
 */
export function compareAbutmentAlternatives(rawSpec = {}, options = {}) {
  const t0 = performance.now();
  const spec = sanitizeNewAbutmentSpec(rawSpec);
  const unitRates = {
    ...COST_UNIT_RATES,
    ...(options?.unitRates || {}),
    pilePerMByDia: {
      ...COST_UNIT_RATES.pilePerMByDia,
      ...(options?.unitRates?.pilePerMByDia || {}),
    },
  };

  // 公平評価用の基準安定計算パラメータ（元条件 spec の常時・地震時）
  const est = estimateSuperstructureLoads(spec);
  const evalNormParams = sanitizeStabilityParams({
    ...DEFAULT_STABILITY_PARAMS,
    loadCase: 'normal',
    kh: spec.kh,
    Rd: est.Rd,
    Rl: est.Rl,
    bearingType: spec.bearingType,
    spanL: spec.spanL,
    girderGap: spec.girderGap,
    soilClass: spec.soilClass,
    qaAllow: spec.qaAllow,
    waterRatio: spec.waterRatio,
    showLoads3D: true,
  });
  const evalSeisParams = sanitizeStabilityParams({ ...evalNormParams, loadCase: 'seismic' });

  // --------------------------------------------------------------------------
  // 案A: 経済断面案（標準最小コスト・全照査適合）
  // --------------------------------------------------------------------------
  const resA = autoDesignAbutment(spec);
  const costA = estimateDirectCost(resA.model, unitRates);
  const evalNormA = computeAbutmentStability(resA.model, evalNormParams, { skipRecommendation: true });
  const evalSeisA = computeAbutmentStability(resA.model, evalSeisParams, { skipRecommendation: true });
  const metricsA = buildAlternativeMetrics(resA, evalNormA, evalSeisA, costA, costA.totalYen);

  // --------------------------------------------------------------------------
  // 案B: 施工性重視案（1段配筋・バイブレーター余裕・打設性優先）
  // --------------------------------------------------------------------------
  const baseP = resA.cadParams;
  const tsB = snap(Math.min(2200, baseP.ts + 100), 50, 1100, 2200);
  // かかと長 Bheel を減らさないよう Bf も同量以上拡幅し滑動抵抗を維持
  const bfMinForTsB = snap(Math.max(baseP.Bf + 100, baseP.Btoe + tsB + (resA.model.geom.Bheel || 1200)), 100, 3200, 6500);
  let candPB = sanitizeParams({
    ...baseP,
    ts: tsB,
    Bf: bfMinForTsB,
    mainLayers: 1,
    mainPitch: Math.max(175, baseP.mainPitch),
    footPitch: Math.max(175, baseP.footPitch),
    distPitch: Math.max(200, baseP.distPitch),
    avoidObstacles: baseP.foundationType === 'pile' || baseP.unseatingBox || baseP.drainPipes,
  });

  // 1段配筋・広めピッチ（200mm / 175mm）で経済案より広い純あき＆全照査OKを満たす配筋を選定
  const constructCandidates = [
    { mainDia: 32, mainPitch: 200, footDia: 29, footPitch: 200, mainLayers: 1 },
    { mainDia: 29, mainPitch: 200, footDia: 25, footPitch: 200, mainLayers: 1 },
    { mainDia: 32, mainPitch: 175, footDia: 29, footPitch: 175, mainLayers: 1 },
    { mainDia: 29, mainPitch: 175, footDia: 25, footPitch: 175, mainLayers: 1 },
    { mainDia: 32, mainPitch: 150, footDia: 29, footPitch: 150, mainLayers: 1 },
    { mainDia: 29, mainPitch: 150, footDia: 25, footPitch: 150, mainLayers: 1 },
  ];

  let modelB = generateAbutmentModel(candPB);
  let evalNormB = computeAbutmentStability(modelB, evalNormParams, { skipRecommendation: true });
  let evalSeisB = computeAbutmentStability(modelB, evalSeisParams, { skipRecommendation: true });

  for (const cfg of constructCandidates) {
    let pTry = sanitizeParams({ ...candPB, ...cfg });
    let mTry = generateAbutmentModel(pTry);
    if (mTry.clashes.length > 0) {
      const safeFix = computeSafeAutoResolve(pTry, evalSeisParams);
      if (safeFix.patch && Object.keys(safeFix.patch).length > 0) {
        pTry = sanitizeParams({ ...pTry, ...safeFix.patch });
        mTry = generateAbutmentModel(pTry);
      }
    }
    const sN = computeAbutmentStability(mTry, evalNormParams, { skipRecommendation: true });
    const sS = computeAbutmentStability(mTry, evalSeisParams, { skipRecommendation: true });
    if (
      mTry.clashes.length === 0 &&
      mTry.checks.ratio.ok &&
      mTry.checks.spacing.ok &&
      mTry.checks.spacing.vibratorOk &&
      sN.sections.ok &&
      (!spec.checkSeismic || sS.sections.ok) &&
      sN.stabilityOk &&
      (!spec.checkSeismic || sS.stabilityOk)
    ) {
      candPB = pTry;
      modelB = mTry;
      evalNormB = sN;
      evalSeisB = sS;
      break;
    }
  }
  if (modelB.clashes.length > 0) {
    const safeFix = computeSafeAutoResolve(candPB, evalSeisParams);
    if (safeFix.patch && Object.keys(safeFix.patch).length > 0) {
      candPB = sanitizeParams({ ...candPB, ...safeFix.patch });
      modelB = generateAbutmentModel(candPB);
      evalNormB = computeAbutmentStability(modelB, evalNormParams, { skipRecommendation: true });
      evalSeisB = computeAbutmentStability(modelB, evalSeisParams, { skipRecommendation: true });
    }
  }

  const resB = {
    ...resA,
    cadParams: candPB,
    model: modelB,
    stabNormal: computeAbutmentStability(modelB, evalNormParams),
    stabSeismic: computeAbutmentStability(modelB, evalSeisParams),
    activeStab: spec.checkSeismic
      ? computeAbutmentStability(modelB, evalSeisParams)
      : computeAbutmentStability(modelB, evalNormParams),
    solvedAll: Boolean(
      modelB.checks.overallOk &&
      evalNormB.overallStabilityOk &&
      (!spec.checkSeismic || evalSeisB.overallStabilityOk)
    ),
    designLog: [
      `① 施工性優先：竪壁厚 ts=${candPB.ts}mm（経済案比 +${candPB.ts - baseP.ts}mm）で 1 段配筋・広めピッチを確保`,
      `② 最小純あき ${modelB.checks.spacing.clearMm}mm（バイブレーター挿入余裕大）・3D干渉 ${modelB.clashes.length}件`,
      `③ 鉄筋配筋：竪壁 D${candPB.mainDia}@${candPB.mainPitch}(1段) / 底版 D${candPB.footDia}@${candPB.footPitch}`,
    ],
    summary: `「${spec.projectName}（施工性重視案）」を適用しました（最小あき ${modelB.checks.spacing.clearMm}mm・1段配筋・3D干渉 ${modelB.clashes.length}件）`,
  };
  const costB = estimateDirectCost(resB.model, unitRates);
  const metricsB = buildAlternativeMetrics(resB, evalNormB, evalSeisB, costB, costA.totalYen);

  // --------------------------------------------------------------------------
  // 案C: 断面余裕案（高剛性・かかと拡幅による滑動/転倒/桁かかり長余裕確保）
  // --------------------------------------------------------------------------
  const specC = sanitizeNewAbutmentSpec({
    ...spec,
    kh: Number(Math.min(0.35, spec.kh * 1.25 + 0.02).toFixed(2)),
    spanL: Math.min(80, spec.spanL + 10),
    checkSeismic: true,
  });
  let resC = autoDesignAbutment(specC);
  // かかと幅 Bheel を増やして裏込め土載荷重量を増やすことで、滑動安全率 Fs・転倒余裕を確実に向上
  const tsC = snap(Math.max(resC.cadParams.ts, baseP.ts + 150), 50, 1100, 2200);
  const tfC = snap(Math.max(resC.cadParams.tf, baseP.tf + 100), 100, 800, 1800);
  const hsC = snap(Math.max(2400, spec.totalHeightMm - tfC - resA.cadParams.Hp), 100, 2400, 6000);
  const btoeC = baseP.Btoe;
  const bfC = snap(Math.max(resC.cadParams.Bf, baseP.Bf + 600, btoeC + tsC + (resA.model.geom.Bheel || 1200) + 450), 100, 3200, 6500);
  let candPC = sanitizeParams({
    ...resC.cadParams,
    Bf: bfC,
    Btoe: btoeC,
    tf: tfC,
    Hs: hsC,
    Hp: resA.cadParams.Hp,
    tp: resA.cadParams.tp,
    ts: tsC,
    mainDia: Math.max(resC.cadParams.mainDia, baseP.mainDia, 29),
    mainPitch: Math.min(resC.cadParams.mainPitch, 150),
    footDia: Math.max(resC.cadParams.footDia, baseP.footDia, 25),
    footPitch: Math.min(resC.cadParams.footPitch, 150),
    avoidObstacles: baseP.foundationType === 'pile' || baseP.unseatingBox || baseP.drainPipes,
  });
  let modelC = generateAbutmentModel(candPC);
  // 増厚に伴い単位鉄筋量下限 (65 kg/m³) を下回る場合は耐震配筋を1段増強して健全性を確保
  if (!modelC.checks.ratio.ok && modelC.quantities.rebarRatioKgM3 < 65) {
    const seisRebarUpgrades = [
      { mainDia: 29, mainPitch: 150, footDia: 25, footPitch: 150, distPitch: 175 },
      { mainDia: 29, mainPitch: 125, footDia: 29, footPitch: 150, distPitch: 175 },
      { mainDia: 32, mainPitch: 150, footDia: 29, footPitch: 150, distDia: 16, distPitch: 175 },
      { mainDia: 32, mainPitch: 125, footDia: 29, footPitch: 125, distDia: 19, distPitch: 150 },
    ];
    for (const up of seisRebarUpgrades) {
      const pTry = sanitizeParams({ ...candPC, ...up });
      const mTry = generateAbutmentModel(pTry);
      if (mTry.checks.ratio.ok && mTry.checks.spacing.ok && mTry.checks.spacing.vibratorOk) {
        candPC = pTry;
        modelC = mTry;
        break;
      }
    }
  }
  if (modelC.clashes.length > 0) {
    const safeFix = computeSafeAutoResolve(candPC, evalSeisParams);
    if (safeFix.patch && Object.keys(safeFix.patch).length > 0) {
      candPC = sanitizeParams({ ...candPC, ...safeFix.patch });
      modelC = generateAbutmentModel(candPC);
    }
  }
  const evalNormC = computeAbutmentStability(modelC, evalNormParams);
  const evalSeisC = computeAbutmentStability(modelC, evalSeisParams);
  resC = {
    ...resC,
    spec,
    cadParams: candPC,
    stabParams: spec.checkSeismic ? evalSeisParams : evalNormParams,
    model: modelC,
    stabNormal: evalNormC,
    stabSeismic: evalSeisC,
    activeStab: spec.checkSeismic ? evalSeisC : evalNormC,
    solvedAll: Boolean(
      modelC.checks.overallOk &&
      evalNormC.overallStabilityOk &&
      (!spec.checkSeismic || evalSeisC.overallStabilityOk)
    ),
    designLog: [
      `① 断面余裕設計：条件変動（kh=${specC.kh.toFixed(2)}相当）＋桁かかり長余裕を見込み Bf=${candPC.Bf}mm / tf=${candPC.tf}mm / ts=${candPC.ts}mm を選定`,
      `② 同一基準荷重下での地震時滑動安全率 Fs=${evalSeisC.stability.sliding.Fs.toFixed(2)}（経済案 ${evalSeisA.stability.sliding.Fs.toFixed(2)}）`,
      `③ 桁かかり長余裕 ${(() => { const m = Math.round((evalSeisC.seatCheck.seActualMm || 0) - (evalSeisC.seatCheck.seReqMm || 0)); return `${m >= 0 ? '+' : ''}${m}`; })()}mm・3D干渉 ${modelC.clashes.length}件`,
    ],
    summary: `「${spec.projectName}（断面余裕案）」を適用しました（地震時Fs=${evalSeisC.stability.sliding.Fs.toFixed(2)}・3D干渉 ${modelC.clashes.length}件）`,
  };
  const costC = estimateDirectCost(resC.model, unitRates);
  const metricsC = buildAlternativeMetrics(resC, evalNormC, evalSeisC, costC, costA.totalYen);

  const alternatives = [
    {
      id: 'economy',
      label: '案A：経済断面案',
      shortLabel: '経済案',
      badge: 'コスト最小',
      tagline: '全照査OK・3D干渉0件を満たす最小断面で直接工事費を最適化',
      highlights: [
        `躯体 Bf=${resA.cadParams.Bf} / ts=${resA.cadParams.ts} / tf=${resA.cadParams.tf}mm`,
        `竪壁 D${resA.cadParams.mainDia}@${resA.cadParams.mainPitch}(${resA.cadParams.mainLayers}段) / 底版 D${resA.cadParams.footDia}@${resA.cadParams.footPitch}`,
        `概算直接工事費 約${metricsA.totalManYen.toFixed(1)}万円（基準）`,
      ],
      designResult: resA,
      cost: costA,
      metrics: metricsA,
    },
    {
      id: 'constructability',
      label: '案B：施工性重視案',
      shortLabel: '施工性案',
      badge: '打設性・1段配筋',
      tagline: '1段配筋＆広めピッチで純あきとバイブレーター挿入余裕を確保',
      highlights: [
        `最小純あき ${metricsB.minClearMm}mm（経済案 ${metricsA.minClearMm}mm）・必ず1段配筋`,
        `竪壁厚 +${resB.cadParams.ts - resA.cadParams.ts}mm (ts=${resB.cadParams.ts}mm) で過密・充填不良のリスクを低減`,
        `経済案比 ${metricsB.costDiffPct >= 0 ? '+' : ''}${metricsB.costDiffPct.toFixed(1)}%（約${metricsB.totalManYen.toFixed(1)}万円）`,
      ],
      designResult: resB,
      cost: costB,
      metrics: metricsB,
    },
    {
      id: 'seismic',
      label: '案C：断面余裕案',
      shortLabel: '断面余裕案',
      badge: '高剛性・余裕断面',
      tagline: '条件変動や地盤の不確実性に備え、断面厚と桁かかり長に余裕を持たせた比較案',
      highlights: [
        `地震時滑動安全率 Fs=${metricsC.fsSeismic.toFixed(2)}（経済案 ${metricsA.fsSeismic.toFixed(2)}）`,
        `桁かかり長余裕 ${metricsC.seMarginMm >= 0 ? '+' : ''}${metricsC.seMarginMm}mm・最大断面利用率 ${(metricsC.maxSectionUtil * 100).toFixed(0)}%`,
        `経済案比 ${metricsC.costDiffPct >= 0 ? '+' : ''}${metricsC.costDiffPct.toFixed(1)}%（約${metricsC.totalManYen.toFixed(1)}万円）`,
      ],
      designResult: resC,
      cost: costC,
      metrics: metricsC,
    },
  ];

  const elapsedMs = Math.round((performance.now() - t0) * 10) / 10;
  return {
    spec,
    unitRates,
    elapsedMs,
    recommendedId: metricsA.solvedAll ? 'economy' : metricsC.solvedAll ? 'seismic' : 'constructability',
    alternatives,
  };
}

// ============================================================================
// 3D 干渉診断 ＆ 修正方針比較エンジン
// ・「干渉を自動で隠す」のではなく、「なぜ起きたか・何が固定条件か・
//   どこをどう変えると何が変わるか（トレードオフ）」を比較し設計判断を支援する
// ============================================================================

export const CLASH_CATEGORY_META = Object.freeze({
  pile: Object.freeze({
    label: '杭頭定着鉄筋',
    shortLabel: '杭頭',
    fixedConstraint: '杭芯位置・杭本数は下部工安定と杭反力で決定（原則移動不可）',
    thinkingPrompt: '杭頭主筋(PH)に対し、底版側を局部逃げ筋でかわすか、底版ピッチ拡大＋径アップで通り道を広げるか検討しましょう。',
    controls: ['footPitch', 'footDia', 'tf'],
  }),
  obstacle: Object.freeze({
    label: '落防貫通孔・水抜き管',
    shortLabel: '落防・水抜',
    fixedConstraint: '落橋防止の胸壁貫通孔・背面箱抜き・水抜き管位置は耐震・排水条件で拘束',
    thinkingPrompt: '胸壁貫通孔・背面定着箱抜きで配力筋を分断する場合、開口補強筋（縁筋）と支圧補強（スパイラル筋等）の追加を検討しましょう。',
    controls: ['distPitch', 'tp', 'ts'],
  }),
  anchor: Object.freeze({
    label: '支承アンカー',
    shortLabel: 'アンカー',
    fixedConstraint: '支承アンカー座標は上部工支承中心で決定（確定後は1mmも移動不可）',
    thinkingPrompt: 'アンカー周辺で鉄筋を逃がしたとき、隣接鉄筋との最小純あきと締固め余裕は保てるか確認しましょう。',
    controls: ['mainPitch', 'mainDia', 'ts'],
  }),
  footing: Object.freeze({
    label: '底版・差し筋交差',
    shortLabel: '底版・差筋',
    fixedConstraint: '竪壁主筋位置は有効高さ d・必要鉄筋量 As に直結',
    thinkingPrompt: '底版上端筋(F3)と竪壁差し筋(S1s)のピッチを揃えるか、差し筋側を局部調整するか検討しましょう。',
    controls: ['footPitch', 'mainPitch', 'footDia'],
  }),
  wing: Object.freeze({
    label: '翼壁定着・竪壁主筋',
    shortLabel: '翼壁定着',
    fixedConstraint: '片持ち翼壁の水平定着長(Ld)と隅角かぶりの確保が必要',
    thinkingPrompt: '翼壁厚(tw)を広げて配筋余裕を作るか、竪壁主筋ピッチ・段数を見直すか検討しましょう。',
    controls: ['tw', 'mainPitch', 'mainLayers'],
  }),
  parapet: Object.freeze({
    label: '胸壁・隅角部',
    shortLabel: '胸壁隅角',
    fixedConstraint: '胸壁主筋の定着長(40d)と桁座かぶり確保が必要',
    thinkingPrompt: '胸壁厚(tp)や配筋ピッチを見直すか、竪壁通し筋との取り合いを局部調整するか検討しましょう。',
    controls: ['tp', 'mainPitch', 'cover'],
  }),
  general: Object.freeze({
    label: '配筋干渉',
    shortLabel: '配筋干渉',
    fixedConstraint: 'かぶり・定着長・必要鉄筋量 As の確保が必要',
    thinkingPrompt: '局部逃げ筋・配筋ピッチ見直し・躯体厚調整のどれが設計段階に適しているか比較しましょう。',
    controls: ['mainPitch', 'footPitch', 'ts'],
  }),
});

function checkStability3ChecksNonDegraded(beforeStab, afterStab) {
  if (!beforeStab || !afterStab) return true;
  if (beforeStab.stabilityOk && !afterStab.stabilityOk) return false;
  if (beforeStab.seatOk && !afterStab.seatOk) return false;
  if (afterStab.stability.sliding.Fs < beforeStab.stability.sliding.Fs - 0.01) return false;
  if (afterStab.stability.overturning.eAbs > beforeStab.stability.overturning.eAbs + 0.005) return false;
  if (afterStab.stability.bearing.qMax > beforeStab.stability.bearing.qMax + 0.5) return false;
  if (afterStab.seatCheck.seActualMm < beforeStab.seatCheck.seActualMm - 1) return false;
  return true;
}

function getMaxSectionUtilPct(stab) {
  if (!stab?.sections) return 0;
  const maxU = Math.max(
    Number(stab.sections.stem?.utilRatio || 0),
    Number(stab.sections.toe?.utilRatio || 0),
    Number(stab.sections.heel?.utilRatio || 0)
  );
  return Math.round(maxU * 100);
}

function coordsEqual3D(barsA, barsB) {
  if (barsA.length !== barsB.length) return false;
  for (let i = 0; i < barsA.length; i++) {
    const pA = barsA[i].pts;
    const pB = barsB[i].pts;
    if (pA.length !== pB.length) return false;
    for (let j = 0; j < pA.length; j++) {
      if (
        Math.abs(pA[j][0] - pB[j][0]) > 0.05 ||
        Math.abs(pA[j][1] - pB[j][1]) > 0.05 ||
        Math.abs(pA[j][2] - pB[j][2]) > 0.05
      ) {
        return false;
      }
    }
  }
  return true;
}

function obstaclesEqual3D(obsA, obsB) {
  const a = Array.isArray(obsA) ? obsA : [];
  const b = Array.isArray(obsB) ? obsB : [];
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].id !== b[i].id ||
      Math.abs((a[i].cx ?? 0) - (b[i].cx ?? 0)) > 0.05 ||
      Math.abs((a[i].cy ?? 0) - (b[i].cy ?? 0)) > 0.05 ||
      Math.abs((a[i].cz ?? 0) - (b[i].cz ?? 0)) > 0.05
    ) {
      return false;
    }
  }
  return true;
}

function describePatchChanges(base, merged, patch, metrics) {
  const parts = [];
  if (merged.ts !== base.ts) parts.push(`竪壁厚 ts ${base.ts}→${merged.ts}mm`);
  if (merged.tf !== base.tf) parts.push(`底版厚 tf ${base.tf}→${merged.tf}mm`);
  if (merged.Bf !== base.Bf) parts.push(`底版幅 Bf ${base.Bf}→${merged.Bf}mm`);
  if (merged.Hs !== base.Hs) parts.push(`竪壁高 Hs ${base.Hs}→${merged.Hs}mm`);
  if (merged.tw !== base.tw) parts.push(`翼壁厚 tw ${base.tw}→${merged.tw}mm`);
  if (merged.tp !== base.tp) parts.push(`胸壁厚 tp ${base.tp}→${merged.tp}mm`);
  if (
    merged.mainDia !== base.mainDia ||
    merged.mainPitch !== base.mainPitch ||
    merged.mainLayers !== base.mainLayers
  ) {
    parts.push(
      `竪壁 D${base.mainDia}@${base.mainPitch}(${base.mainLayers}段)→D${merged.mainDia}@${merged.mainPitch}(${merged.mainLayers}段)`
    );
  }
  if (merged.footDia !== base.footDia || merged.footPitch !== base.footPitch) {
    parts.push(`底版 D${base.footDia}@${base.footPitch}→D${merged.footDia}@${merged.footPitch}`);
  }
  if (merged.distDia !== base.distDia || merged.distPitch !== base.distPitch) {
    parts.push(`配力筋 D${base.distDia}@${base.distPitch}→D${merged.distDia}@${merged.distPitch}`);
  }
  if (patch.avoidObstacles && (metrics.shiftedCount > 0 || metrics.splitCount > 0)) {
    const avParts = [];
    if (metrics.shiftedCount > 0) avParts.push(`逃げ筋 ${metrics.shiftedCount}本`);
    if (metrics.splitCount > 0) avParts.push(`開口分断 ${metrics.splitCount}本`);
    parts.push(`鉄筋局部回避（${avParts.join('・')}）`);
  }
  return parts;
}

/**
 * 現在のモデルに発生している 3D 干渉を部位別に診断し、
 * 設計者が「どこをどう変えるべきか」を比較検討するための修正アプローチ3案と
 * 手動検討ガイドをリアルタイム実計算で返す。
 *
 * @param {Partial<typeof DEFAULT_PARAMS>} rawParams
 * @param {Partial<typeof DEFAULT_STABILITY_PARAMS>} rawStabParams
 */
export function analyzeClashRemediationOptions(rawParams = {}, rawStabParams = {}) {
  const t0 = performance.now();
  const base = sanitizeParams(rawParams);
  const stabBaseParams = sanitizeStabilityParams(rawStabParams);
  const stabNormParams = sanitizeStabilityParams({ ...stabBaseParams, loadCase: 'normal' });
  const stabSeisParams = sanitizeStabilityParams({ ...stabBaseParams, loadCase: 'seismic' });

  const baseModel = generateAbutmentModel(base);
  const baseStabCur = computeAbutmentStability(baseModel, stabBaseParams, { skipRecommendation: true });
  const baseStabNorm = computeAbutmentStability(baseModel, stabNormParams, { skipRecommendation: true });
  const baseStabSeis = computeAbutmentStability(baseModel, stabSeisParams, { skipRecommendation: true });
  const baseCost = estimateDirectCost(baseModel);

  const baseAncBars = baseModel.bars.filter((b) => b.mark === 'ANC');
  const basePhBars = baseModel.bars.filter((b) => b.mark === 'PH');
  const baseMainAs = (REBAR_SPECS[base.mainDia]?.areaMm2 || 642.4) * (1000 / base.mainPitch) * base.mainLayers;
  const baseFootAs = (REBAR_SPECS[base.footDia]?.areaMm2 || 506.7) * (1000 / base.footPitch);

  const clashes = baseModel.clashes || [];
  const totalClashes = clashes.length;

  // 1. 部位・種別ごとの干渉診断サマリー生成
  const catMap = new Map();
  clashes.forEach((cl, idx) => {
    const key = CLASH_CATEGORY_META[cl.type] ? cl.type : 'general';
    if (!catMap.has(key)) {
      const meta = CLASH_CATEGORY_META[key];
      catMap.set(key, {
        type: key,
        label: meta.label,
        shortLabel: meta.shortLabel,
        count: 0,
        firstIndex: idx,
        maxPenetrationMm: 0,
        fixedConstraint: meta.fixedConstraint,
        thinkingPrompt: meta.thinkingPrompt,
        controls: meta.controls,
      });
    }
    const entry = catMap.get(key);
    entry.count++;
    entry.maxPenetrationMm = Math.max(entry.maxPenetrationMm, Number(cl.penetrationMm) || 0);
  });

  const categories = Array.from(catMap.values()).sort((a, b) => b.count - a.count);
  const hasPile = catMap.has('pile') || base.foundationType === 'pile';
  const hasObstacle = catMap.has('obstacle') || Boolean(base.unseatingBox || base.drainPipes);
  const hasWing = catMap.has('wing');
  const hasAnchor = catMap.has('anchor');

  // 共通の候補評価ヘルパー（必ず実モデル＋常時/地震時/現在ケース安定＋実座標比較＋概算工費を算定）
  const evaluateOption = (patch, rawNoAvoidPatch = null) => {
    const merged = sanitizeParams({ ...base, ...patch });
    const candModel = generateAbutmentModel(merged);
    const candStabCur = computeAbutmentStability(candModel, stabBaseParams, { skipRecommendation: true });
    const candStabNorm = computeAbutmentStability(candModel, stabNormParams, { skipRecommendation: true });
    const candStabSeis = computeAbutmentStability(candModel, stabSeisParams, { skipRecommendation: true });
    const candCost = estimateDirectCost(candModel);

    let rawClashesWithoutLocalAvoid = candModel.clashes.length;
    if (rawNoAvoidPatch) {
      const mRaw = generateAbutmentModel(sanitizeParams({ ...base, ...rawNoAvoidPatch, avoidObstacles: false }));
      rawClashesWithoutLocalAvoid = mRaw.clashes.length;
    }

    const stabilityPreserved =
      checkStabilityNonDegraded(baseStabCur, candStabCur) &&
      checkStabilityNonDegraded(baseStabNorm, candStabNorm) &&
      checkStabilityNonDegraded(baseStabSeis, candStabSeis);

    const stability3Preserved =
      checkStability3ChecksNonDegraded(baseStabCur, candStabCur) &&
      checkStability3ChecksNonDegraded(baseStabNorm, candStabNorm) &&
      checkStability3ChecksNonDegraded(baseStabSeis, candStabSeis);

    const sectionsAllOk = Boolean(
      candStabCur.sections.ok && candStabNorm.sections.ok && candStabSeis.sections.ok
    );

    const candMainAs = (REBAR_SPECS[merged.mainDia]?.areaMm2 || 642.4) * (1000 / merged.mainPitch) * merged.mainLayers;
    const candFootAs = (REBAR_SPECS[merged.footDia]?.areaMm2 || 506.7) * (1000 / merged.footPitch);
    const asMaintained = candMainAs + 1e-3 >= baseMainAs && candFootAs + 1e-3 >= baseFootAs;

    const candAncBars = candModel.bars.filter((b) => b.mark === 'ANC');
    const candPhBars = candModel.bars.filter((b) => b.mark === 'PH');
    const anchorsFixed = coordsEqual3D(baseAncBars, candAncBars);
    const pilesFixed = coordsEqual3D(basePhBars, candPhBars);
    const obstaclesFixed = obstaclesEqual3D(baseModel.geom.obstacles, candModel.geom.obstacles);

    const minimalPatch = {};
    for (const k of Object.keys(patch)) {
      if (merged[k] !== base[k]) minimalPatch[k] = merged[k];
    }

    const costDiffYen = candCost.totalYen - baseCost.totalYen;
    const costDiffPct = baseCost.totalYen > 0 ? Math.round((costDiffYen / baseCost.totalYen) * 1000) / 10 : 0;
    const clearBefore = baseModel.checks.spacing.clearMm;
    const clearAfter = candModel.checks.spacing.clearMm;
    const fsCurBefore = baseStabCur.stability.sliding.Fs;
    const fsCurAfter = candStabCur.stability.sliding.Fs;
    const fsSeisBefore = baseStabSeis.stability.sliding.Fs;
    const fsSeisAfter = candStabSeis.stability.sliding.Fs;
    const seMarginBefore = Math.round((baseStabCur.seatCheck.seActualMm || 0) - (baseStabCur.seatCheck.seReqMm || 0));
    const seMarginAfter = Math.round((candStabCur.seatCheck.seActualMm || 0) - (candStabCur.seatCheck.seReqMm || 0));
    const maxSecUtilBeforePct = getMaxSectionUtilPct(baseStabCur);
    const maxSecUtilAfterPct = getMaxSectionUtilPct(candStabCur);
    const stemUtilBefore = Math.round(baseStabCur.sections.stem.utilRatio * 100);
    const stemUtilAfter = Math.round(candStabCur.sections.stem.utilRatio * 100);

    return {
      patch: minimalPatch,
      hasChanges: Object.keys(minimalPatch).length > 0,
      mergedParams: merged,
      model: candModel,
      stabilityPreserved,
      stability3Preserved,
      sectionsAllOk,
      asMaintained,
      anchorsFixed,
      pilesFixed,
      obstaclesFixed,
      metrics: {
        beforeClashes: totalClashes,
        afterClashes: candModel.clashes.length,
        rawClashesWithoutLocalAvoid,
        shiftedCount: candModel.avoidance?.shiftedCount || 0,
        splitCount: candModel.avoidance?.splitCount || 0,
        clearBeforeMm: clearBefore,
        clearAfterMm: clearAfter,
        clearDiffMm: Math.round((clearAfter - clearBefore) * 10) / 10,
        vibratorOk: candModel.checks.spacing.vibratorOk,
        fsCurBefore,
        fsCurAfter,
        fsCurDiff: Math.round((fsCurAfter - fsCurBefore) * 100) / 100,
        fsSeisBefore,
        fsSeisAfter,
        fsSeisDiff: Math.round((fsSeisAfter - fsSeisBefore) * 100) / 100,
        seMarginBeforeMm: seMarginBefore,
        seMarginAfterMm: seMarginAfter,
        seMarginDiffMm: seMarginAfter - seMarginBefore,
        maxSecUtilBeforePct,
        maxSecUtilAfterPct,
        stemUtilBeforePct: stemUtilBefore,
        stemUtilAfterPct: stemUtilAfter,
        rebarTonBefore: baseModel.quantities.rebarWeightTon,
        rebarTonAfter: candModel.quantities.rebarWeightTon,
        concreteM3Before: baseModel.quantities.concreteVolM3,
        concreteM3After: candModel.quantities.concreteVolM3,
        totalManYen: candCost.totalManYen,
        costDiffYen,
        costDiffManYen: Math.round(costDiffYen / 1000) / 10,
        costDiffPct,
        overallOk: Boolean(candModel.checks.overallOk && candStabCur.overallStabilityOk),
      },
    };
  };

  // 手動検討ショートカット（自動で直さず自分でスライダーを動かして試す導線）
  const manualGuides = [
    {
      id: 'manual_rebar',
      label: '配筋ピッチ・径・段数を自分で調整',
      leftTab: 'rebar',
      controlId: hasPile ? 'ctrl-footPitch' : 'ctrl-mainPitch',
      hint: hasPile
        ? '底版ピッチ (footPitch) や主筋径を変え、杭頭鉄筋との干渉数・最小純あきの変化を確認できます。'
        : '主筋ピッチ・径・段数 (1段/2段) を変え、過密緩和と必要鉄筋量 As の関係を確認できます。',
    },
    {
      id: 'manual_geom',
      label: '躯体寸法 (ts / tf / tw) を自分で調整',
      leftTab: 'geom',
      controlId: hasWing ? 'ctrl-tw' : 'ctrl-ts',
      hint: hasWing
        ? '翼壁厚 tw や竪壁厚 ts を増やすと定着・隅角の空間余裕と安定余裕の変化を確認できます。'
        : '竪壁厚 ts やフーチング厚 tf を増やすと、空間余裕・桁かかり長 SE・概算工費への波及を確認できます。',
    },
    {
      id: 'manual_cover',
      label: '純かぶり厚さを自分で調整',
      leftTab: 'rebar',
      controlId: 'ctrl-cover',
      hint: '純かぶり厚さ c や環境区分を変え、鉄筋収容余裕とかぶり照査への影響を確認できます。',
    },
  ];

  if (totalClashes === 0) {
    return {
      totalClashes: 0,
      elapsedMs: Math.round((performance.now() - t0) * 10) / 10,
      baseMetrics: {
        clearMm: baseModel.checks.spacing.clearMm,
        fsSeismic: baseStabSeis.stability.sliding.Fs,
        totalManYen: baseCost.totalManYen,
        avoidanceActive: Boolean(baseModel.avoidance?.active),
        shiftedCount: baseModel.avoidance?.shiftedCount || 0,
        splitCount: baseModel.avoidance?.splitCount || 0,
      },
      categories: [],
      guidingQuestion: '現在 3D 干渉は 0 件です。適用中の方針や配筋パラメータを見直す場合は、左右パネルや3案比較から検証できます。',
      options: [],
      manualGuides,
    };
  }

  // --------------------------------------------------------------------------
  // 方針1: 鉄筋側の局部逃げ筋・開口分断（構造条件を動かさない最小変更）
  // --------------------------------------------------------------------------
  const safeRes = computeSafeAutoResolve(base, stabBaseParams);
  const opt1Patch = safeRes.patch && Object.keys(safeRes.patch).length > 0 ? safeRes.patch : {};
  const ev1 = evaluateOption(opt1Patch);
  const isPureLocalAvoid =
    safeRes.mode === 'local_rebar_avoid' &&
    ev1.anchorsFixed &&
    ev1.pilesFixed &&
    ev1.obstaclesFixed &&
    Object.keys(ev1.patch).every((k) => k === 'avoidObstacles');

  const desc1Parts = describePatchChanges(base, ev1.mergedParams, ev1.patch, ev1.metrics);
  const opt1WhatChanges = !ev1.hasChanges
    ? '現在の条件では局部逃げ筋のみによる追加改善パッチが見つかりませんでした（方針2・3または手動調整を検討）'
    : isPureLocalAvoid
      ? `${desc1Parts.join(' ／ ')}（アンカー・杭・躯体寸法・基本配筋は変更なし）`
      : `${desc1Parts.join(' ／ ')}（安全側ガード付き最小調整）`;

  const opt1Merits = isPureLocalAvoid
    ? [
        'モデル上の常時/地震時 概略安定・3断面照査値は維持（局所配筋・開口補強は別途確認）',
        '上部工支承・基礎杭・躯体との取り合い変更が不要で概算工費差もほぼなし',
      ]
    : ev1.hasChanges
      ? [
          `アンカー・杭座標を固定したまま、3D干渉を ${totalClashes}件→${ev1.metrics.afterClashes}件へ低減`,
          `安全側ガードにより安定計算および3断面照査を非悪化（最大利用率 ${ev1.metrics.maxSecUtilBeforePct}%→${ev1.metrics.maxSecUtilAfterPct}%）`,
        ]
      : [
          '現在の局部回避設定はすでに適用済みです',
          '配筋ピッチ・径（方針2）または躯体寸法（方針3）からの見直しを比較してください',
        ];

  const opt1Checkpoints = [
    '逃げ筋を寄せた先で隣接鉄筋と過密にならないか（最小純あき・バイブレーター挿入）を3D拡大で確認する',
    hasObstacle
      ? '箱抜き・水抜き管で分断した配力筋には、施工図で開口補強筋（縁筋・定着長）の追加を検討する'
      : '局部シフトに伴う鉄筋加工図・配筋要領（現場での逃げ位置指示）の明記が必要になる',
  ];

  const opt1StabStatus = !ev1.hasChanges
    ? { label: '変更なし（残干渉あり）', tone: 'warn' }
    : isPureLocalAvoid
      ? { label: '概略照査維持 (局所補強は要確認)', tone: 'good' }
      : ev1.stabilityPreserved
        ? { label: `非悪化 (最大利用率 ${ev1.metrics.maxSecUtilBeforePct}→${ev1.metrics.maxSecUtilAfterPct}%)`, tone: 'good' }
        : { label: `要確認 (最大利用率 ${ev1.metrics.maxSecUtilAfterPct}%)`, tone: 'warn' };

  const optionLocal = {
    id: 'local_avoid',
    badge: isPureLocalAvoid ? '構造条件を完全固定' : 'アンカー・杭固定',
    title: '方針1：鉄筋側の局部逃げ筋・開口分断',
    subtitle: isPureLocalAvoid
      ? 'アンカー・杭・躯体寸法・基本配筋ピッチを変えず、ぶつかる鉄筋側だけ局所的に逃がす'
      : 'アンカー・杭座標を固定したまま、安全側ガード内の最小配筋調整＋局部回避で対処する',
    whatChanges: opt1WhatChanges,
    merits: opt1Merits,
    thinkPoints: opt1Checkpoints,
    stabStatus: opt1StabStatus,
    recommendedPhase: '詳細設計・施工検討（寸法・杭位置が確定後）',
    ...ev1,
  };

  // --------------------------------------------------------------------------
  // 方針2: 配筋ピッチ拡大＋鉄筋径アップ（施工性・打設性重視で空間を広げる）
  //   Tier A: 配置鉄筋量 As を減らさず (asMaintained) かつ純あき改善・非悪化
  //   Tier B: 過剰な2段過密配筋から1段化する場合、常時/地震時とも全3断面OK
  //           (sectionsAllOk) かつ安定3項目非悪化を厳格保証し、As減も正直表示
  //   Tier C: 上記で見つからない場合、As非減少の安全側候補または正直な警告
  // --------------------------------------------------------------------------
  const rebarCandidates = [
    { mainDia: 32, mainPitch: 200, mainLayers: 1, footDia: 29, footPitch: 200 },
    { mainDia: 32, mainPitch: 200, mainLayers: 1, footDia: 32, footPitch: 200 },
    { mainDia: 29, mainPitch: 200, mainLayers: 1, footDia: 29, footPitch: 200 },
    { mainDia: 32, mainPitch: 175, mainLayers: 1, footDia: 29, footPitch: 175 },
    { mainDia: 29, mainPitch: 175, mainLayers: 1, footDia: 25, footPitch: 175 },
    { mainDia: 32, mainPitch: 175, mainLayers: 1, footDia: 29, footPitch: 200 },
    { mainDia: 32, mainPitch: 150, mainLayers: 1, footDia: 29, footPitch: 175 },
    { mainDia: 32, mainPitch: 150, mainLayers: 1, footDia: 29, footPitch: 150 },
    { mainDia: 32, mainPitch: 125, mainLayers: 1, footDia: 29, footPitch: 150 },
    { mainDia: 32, mainPitch: 175, mainLayers: 2, footDia: 32, footPitch: 200 },
    { mainDia: 32, mainPitch: 150, mainLayers: 2, footDia: 29, footPitch: 175 },
  ];

  const evalRebarCandidate = (cfg) => {
    const isSame =
      cfg.mainDia === base.mainDia &&
      cfg.mainPitch === base.mainPitch &&
      cfg.mainLayers === base.mainLayers &&
      cfg.footDia === base.footDia &&
      cfg.footPitch === base.footPitch;
    if (isSame) return null;

    // まず配筋変更単体（局部回避OFF）で 0 件になるか試し、残る固定障害物がある場合のみ局部回避を併用
    const evRaw = evaluateOption({ ...cfg, avoidObstacles: false }, cfg);
    if (evRaw.metrics.afterClashes === 0) return evRaw;
    const evWithAv = evaluateOption({ ...cfg, avoidObstacles: true }, cfg);
    return evWithAv.metrics.afterClashes < evRaw.metrics.afterClashes ? evWithAv : evRaw;
  };

  let bestEv2 = null;
  let opt2Tier = 'none';

  // Tier A: 配置鉄筋量 As を維持 (asMaintained) ＆ 安定/断面非悪化 ＆ 純あき改善（または維持）
  for (const cfg of rebarCandidates) {
    const candMainAs = (REBAR_SPECS[cfg.mainDia]?.areaMm2 || 642.4) * (1000 / cfg.mainPitch) * cfg.mainLayers;
    const candFootAs = (REBAR_SPECS[cfg.footDia]?.areaMm2 || 506.7) * (1000 / cfg.footPitch);
    if (candMainAs + 1e-3 < baseMainAs || candFootAs + 1e-3 < baseFootAs) continue;
    const ev = evalRebarCandidate(cfg);
    if (!ev || !ev.stabilityPreserved || ev.metrics.clearAfterMm < baseModel.checks.spacing.clearMm) continue;
    const score =
      (ev.metrics.afterClashes === 0 ? 0 : 1000 + ev.metrics.afterClashes * 20) +
      ev.metrics.rawClashesWithoutLocalAvoid * 2 -
      (ev.metrics.clearAfterMm - baseModel.checks.spacing.clearMm) * 1.5 +
      ev.metrics.shiftedCount * 0.5;
    if (!bestEv2 || score < bestEv2._score) {
      bestEv2 = { ...ev, _score: score };
      opt2Tier = 'as_maintained';
    }
  }

  // Tier B: 過剰な2段過密配筋等から、常時/地震時とも全3断面OK (sectionsAllOk) ＆ 安定3項目非悪化の範囲で合理化
  if (!bestEv2) {
    for (const cfg of rebarCandidates) {
      const ev = evalRebarCandidate(cfg);
      if (!ev || !ev.stability3Preserved || !ev.sectionsAllOk) continue;
      if (ev.metrics.clearAfterMm <= baseModel.checks.spacing.clearMm) continue;
      const score =
        (ev.metrics.afterClashes === 0 ? 0 : 1000 + ev.metrics.afterClashes * 20) +
        ev.metrics.rawClashesWithoutLocalAvoid * 2 -
        (ev.metrics.clearAfterMm - baseModel.checks.spacing.clearMm) * 1.2 +
        ev.metrics.maxSecUtilAfterPct * 0.6;
      if (!bestEv2 || score < bestEv2._score) {
        bestEv2 = { ...ev, _score: score };
        opt2Tier = 'sections_ok_rationalized';
      }
    }
  }

  // Tier C: 高荷重等で1段化すると断面NGになる場合は、現在段数のままピッチ広め＋太径で純あき最善案を評価（NGなら警告）
  if (!bestEv2) {
    const fbCfg = {
      mainDia: 32,
      mainPitch: Math.min(200, Math.max(base.mainPitch + 25, 150)),
      mainLayers: base.mainLayers,
      footDia: Math.min(32, Math.max(base.footDia, 29)),
      footPitch: Math.min(200, Math.max(base.footPitch + 25, 175)),
    };
    const evFb = evalRebarCandidate(fbCfg) || evaluateOption({ avoidObstacles: true });
    bestEv2 = { ...evFb, _score: 0 };
    opt2Tier = bestEv2.sectionsAllOk && bestEv2.stability3Preserved ? 'sections_ok_rationalized' : 'section_warning';
  }
  delete bestEv2._score;

  const p2 = bestEv2.mergedParams;
  const desc2Parts = describePatchChanges(base, p2, bestEv2.patch, bestEv2.metrics);
  const lapDiffMain = (p2.mainDia - base.mainDia) * 40;
  const clear2Improved = bestEv2.metrics.clearDiffMm > 0.05;

  const opt2Subtitle = opt2Tier === 'as_maintained'
    ? '配置鉄筋量 As を減らさずにピッチを広げて間隔に余裕を作り、打設性と施工性を高める'
    : opt2Tier === 'sections_ok_rationalized'
      ? '過密配筋を必要鉄筋量（全断面OK）の範囲内で合理化し、純あきと締固め作業性を改善する'
      : '高荷重条件のため配筋ピッチ拡大のみでは断面余裕が厳しく、方針1または方針3との比較が必要';

  const opt2Merits = [];
  if (clear2Improved) {
    opt2Merits.push(
      `最小純あき ${bestEv2.metrics.clearBeforeMm}mm → ${bestEv2.metrics.clearAfterMm}mm (+${bestEv2.metrics.clearDiffMm}mm) で打設・締固め性が向上`
    );
  } else {
    opt2Merits.push(`最小純あき ${bestEv2.metrics.clearAfterMm}mm（バイブレーター挿入 ${bestEv2.metrics.vibratorOk ? 'OK' : 'NG'}）`);
  }
  if (bestEv2.metrics.rawClashesWithoutLocalAvoid < totalClashes) {
    opt2Merits.push(
      `配筋仕様の見直しだけで干渉を ${totalClashes}件→${bestEv2.metrics.rawClashesWithoutLocalAvoid}件へ軽減${
        bestEv2.metrics.shiftedCount > 0 ? `（局部逃げ筋も ${bestEv2.metrics.shiftedCount}本へ圧縮）` : '（局部逃げ筋不要）'
      }`
    );
  } else if (opt2Tier === 'sections_ok_rationalized') {
    opt2Merits.push(`過密な2段配筋を整理しつつ、常時・地震時とも全3断面照査 OK（最大利用率 ${bestEv2.metrics.maxSecUtilAfterPct}%）`);
  } else {
    opt2Merits.push(`アンカー・杭・躯体寸法を動かさずに干渉を ${totalClashes}件→${bestEv2.metrics.afterClashes}件へ改善`);
  }

  const opt2ThinkPoints = [];
  if (opt2Tier === 'section_warning') {
    opt2ThinkPoints.push(
      `配置鉄筋量減少により断面照査が NG（最大利用率 ${bestEv2.metrics.maxSecUtilAfterPct}%）になるため、この荷重条件では方針1（局部回避）か方針3（躯体増厚）を検討すべき`
    );
  } else if (!bestEv2.asMaintained) {
    opt2ThinkPoints.push(
      `配置鉄筋量 As は減少するため最大断面利用率が ${bestEv2.metrics.maxSecUtilBeforePct}%→${bestEv2.metrics.maxSecUtilAfterPct}% へ上昇（必要Asは充足・地震時余裕やひび割れ幅の再確認が必要）`
    );
  } else if (lapDiffMain > 0) {
    opt2ThinkPoints.push(
      `主筋の太径化 (D${base.mainDia}→D${p2.mainDia}) に伴い、重ね継手・定着長(40d)が +${lapDiffMain}mm 伸び、曲げ加工・運搬手間が増える`
    );
  } else {
    opt2ThinkPoints.push('ピッチ拡大に伴う背面引張側のひび割れ幅照査（特に塩害環境）を別途確認する必要がある');
  }
  opt2ThinkPoints.push(
    `鉄筋質量 ${bestEv2.metrics.rebarTonBefore.toFixed(2)}t → ${bestEv2.metrics.rebarTonAfter.toFixed(2)}t（概算工費 ${
      bestEv2.metrics.costDiffManYen >= 0 ? '+' : ''
    }${bestEv2.metrics.costDiffManYen.toFixed(1)}万円）と施工性のバランスを判断する`
  );

  const opt2StabStatus = bestEv2.stabilityPreserved
    ? { label: `非悪化 (最大利用率 ${bestEv2.metrics.maxSecUtilBeforePct}→${bestEv2.metrics.maxSecUtilAfterPct}%)`, tone: 'good' }
    : bestEv2.sectionsAllOk && bestEv2.stability3Preserved
      ? { label: `全断面OK・As合理化 (${bestEv2.metrics.maxSecUtilBeforePct}→${bestEv2.metrics.maxSecUtilAfterPct}%)`, tone: 'warn' }
      : { label: `断面/安定 要確認 (最大利用率 ${bestEv2.metrics.maxSecUtilAfterPct}%)`, tone: 'ng' };

  const optionRebar = {
    id: 'rebar_spec',
    badge: opt2Tier === 'section_warning' ? '断面要確認' : '施工性・純あき改善',
    title: '方針2：配筋ピッチ拡大＋鉄筋径アップ',
    subtitle: opt2Subtitle,
    whatChanges: desc2Parts.join(' ／ ') || '現在すでに上限付近の配筋ピッチです',
    merits: opt2Merits,
    thinkPoints: opt2ThinkPoints,
    stabStatus: opt2StabStatus,
    recommendedPhase: '配筋設計・施工性照査（過密緩和を優先）',
    ...bestEv2,
  };

  // --------------------------------------------------------------------------
  // 方針3: 躯体寸法の増厚・拡幅で構造的余裕を作る（予備設計・基本計画段階向け）
  //   ・上限張り付き (Bf=6500 / Hs=2400) でかかと幅縮小や全高H増加による安定悪化を防ぐ
  //   ・mainDia/footDia の戻し忘れを防ぎ、純あき悪化を確実に防止
  // --------------------------------------------------------------------------
  const baseBheel = baseModel.geom.Bheel || (base.Bf - base.Btoe - base.ts);
  const maxTsKeepingHeel = Math.max(base.ts, 6500 - base.Btoe - baseBheel);
  const tsNext = snap(Math.min(2200, maxTsKeepingHeel, base.ts + 100), 50, 900, 2200);
  const canIncreaseTfKeepingH = base.Hs - 100 >= 2400 && base.tf + 100 <= 1800;
  const tfNext = (hasPile || catMap.has('footing')) && canIncreaseTfKeepingH
    ? snap(base.tf + 100, 100, 800, 1800)
    : base.tf;
  const twNext = hasWing
    ? snap(Math.min(700, base.tw + 50), 50, 300, 700)
    : base.tw;
  const bfNext = snap(
    Math.min(6500, Math.max(base.Bf + (tsNext - base.ts), base.Btoe + tsNext + baseBheel)),
    100,
    3200,
    6500
  );
  const hsNext = tfNext > base.tf
    ? snap(Math.max(2400, base.Hs - (tfNext - base.tf)), 100, 2400, 6000)
    : base.Hs;

  const geomRawPatch = {
    ts: tsNext,
    tf: tfNext,
    Bf: bfNext,
    Hs: hsNext,
    tw: twNext,
    mainDia: base.mainDia,
    mainPitch: base.mainPitch,
    mainLayers: base.mainLayers,
    footDia: base.footDia,
    footPitch: base.footPitch,
  };

  // 躯体増厚と同時に、配置Asを維持しつつ純あきが改善できるなら配筋も1段広ピッチへ整える（悪化時は元配筋を完全維持）
  const tryMain = { mainDia: Math.max(base.mainDia, 29), mainPitch: Math.max(base.mainPitch, 175), mainLayers: 1 };
  const tryMainAs = (REBAR_SPECS[tryMain.mainDia]?.areaMm2 || 642.4) * (1000 / tryMain.mainPitch);
  if (tryMainAs + 1e-3 >= baseMainAs) {
    Object.assign(geomRawPatch, tryMain);
  } else {
    const tryMain32 = { mainDia: 32, mainPitch: Math.max(base.mainPitch, 175), mainLayers: 1 };
    const tryMain32As = (REBAR_SPECS[32].areaMm2) * (1000 / tryMain32.mainPitch);
    if (tryMain32As + 1e-3 >= baseMainAs) {
      Object.assign(geomRawPatch, tryMain32);
    }
  }
  const tryFoot = { footDia: Math.max(base.footDia, 25), footPitch: Math.max(base.footPitch, 175) };
  const tryFootAs = (REBAR_SPECS[tryFoot.footDia]?.areaMm2 || 506.7) * (1000 / tryFoot.footPitch);
  if (tryFootAs + 1e-3 >= baseFootAs) {
    Object.assign(geomRawPatch, tryFoot);
  } else {
    const tryFoot29 = { footDia: Math.max(base.footDia, 29), footPitch: Math.max(base.footPitch, 175) };
    const tryFoot29As = (REBAR_SPECS[tryFoot29.footDia]?.areaMm2 || 642.4) * (1000 / tryFoot29.footPitch);
    if (tryFoot29As + 1e-3 >= baseFootAs) {
      Object.assign(geomRawPatch, tryFoot29);
    }
  }

  let ev3 = evaluateOption({ ...geomRawPatch, avoidObstacles: false }, geomRawPatch);
  if (ev3.metrics.afterClashes > 0) {
    ev3 = evaluateOption({ ...geomRawPatch, avoidObstacles: true }, geomRawPatch);
  }

  const p3 = ev3.mergedParams;
  const desc3Parts = describePatchChanges(base, p3, ev3.patch, ev3.metrics);
  const movedItems3 = [];
  if (!ev3.anchorsFixed) movedItems3.push('支承アンカー位置');
  if (!ev3.pilesFixed) movedItems3.push('杭芯位置');
  if (!ev3.obstaclesFixed) movedItems3.push('貫通管/箱抜き位置');

  const geomExpanded = p3.ts > base.ts || p3.tf > base.tf || p3.Bf > base.Bf || p3.tw > base.tw;
  const opt3Merits = [];
  if (ev3.metrics.seMarginDiffMm > 0 || ev3.metrics.clearDiffMm > 0) {
    const segs = [];
    if (ev3.metrics.seMarginDiffMm > 0) segs.push(`桁かかり余裕 SE +${ev3.metrics.seMarginDiffMm}mm`);
    if (ev3.metrics.clearDiffMm > 0) segs.push(`最小純あき ${ev3.metrics.clearBeforeMm}→${ev3.metrics.clearAfterMm}mm (+${ev3.metrics.clearDiffMm}mm)`);
    opt3Merits.push(`${segs.join('・')} へ余裕を拡大`);
  } else {
    opt3Merits.push(`躯体寸法上限付近のため、最小純あき ${ev3.metrics.clearAfterMm}mm を維持しつつ干渉を ${totalClashes}→${ev3.metrics.afterClashes}件へ低減`);
  }
  if (ev3.metrics.maxSecUtilAfterPct < ev3.metrics.maxSecUtilBeforePct) {
    opt3Merits.push(
      `断面剛性アップにより3断面最大利用率が ${ev3.metrics.maxSecUtilBeforePct}% → ${ev3.metrics.maxSecUtilAfterPct}% へ余裕増`
    );
  } else {
    opt3Merits.push(
      `3断面最大利用率 ${ev3.metrics.maxSecUtilAfterPct}%（滑動安全率 Fs=${ev3.metrics.fsCurAfter.toFixed(2)}）`
    );
  }

  const opt3ThinkPoints = [];
  if (ev3.metrics.concreteM3After > ev3.metrics.concreteM3Before + 0.05) {
    opt3ThinkPoints.push(
      `躯体コンクリート増 (${ev3.metrics.concreteM3Before.toFixed(1)}→${ev3.metrics.concreteM3After.toFixed(1)}m³) により概算直接工事費が ${
        ev3.metrics.costDiffManYen >= 0 ? '+' : ''
      }${ev3.metrics.costDiffManYen.toFixed(1)}万円 (${ev3.metrics.costDiffPct >= 0 ? '+' : ''}${ev3.metrics.costDiffPct.toFixed(1)}%) 増加する`
    );
  } else {
    opt3ThinkPoints.push('すでに躯体寸法上限付近のため、寸法増による追加余裕は限定的（方針1・2または基礎形式見直しを検討）');
  }
  if (movedItems3.length > 0) {
    opt3ThinkPoints.push(
      `躯体寸法変更に伴い ${movedItems3.join('・')} も再配置されるため、上部工（桁長・伸縮装置）・基礎計画との協議が必要（詳細設計後の変更は手戻り大）`
    );
  } else {
    opt3ThinkPoints.push('詳細設計・発注後の寸法変更は手戻りが大きいため、設計フェーズに応じた採否判断が必要');
  }

  const opt3StabStatus = ev3.stabilityPreserved
    ? {
        label: ev3.metrics.seMarginDiffMm > 0
          ? `余裕増 (SE +${ev3.metrics.seMarginDiffMm}mm / 最大利用率 ${ev3.metrics.maxSecUtilAfterPct}%)`
          : `非悪化 (Fs=${ev3.metrics.fsCurAfter.toFixed(2)} / 最大利用率 ${ev3.metrics.maxSecUtilAfterPct}%)`,
        tone: 'good',
      }
    : {
        label: `安定・断面 要確認 (Fs ${ev3.metrics.fsCurBefore.toFixed(2)}→${ev3.metrics.fsCurAfter.toFixed(2)})`,
        tone: 'warn',
      };

  const optionGeom = {
    id: 'geom_margin',
    badge: geomExpanded ? '予備設計・寸法見直し' : '寸法上限付近',
    title: '方針3：躯体寸法の増厚・拡幅で余裕確保',
    subtitle: '予備・概略設計段階として躯体寸法を見直し、配筋の収容余裕と断面剛性を引き上げる',
    whatChanges:
      (desc3Parts.join(' ／ ') || '現在すでに躯体寸法上限付近です') +
      (movedItems3.length > 0 ? `（連動再配置: ${movedItems3.join('・')}）` : ''),
    merits: opt3Merits,
    thinkPoints: opt3ThinkPoints,
    stabStatus: opt3StabStatus,
    recommendedPhase: '予備設計・概略検討（寸法・支承再配置が可能な段階）',
    ...ev3,
  };

  const fixedItems = [];
  if (hasAnchor) fixedItems.push('支承アンカー');
  if (hasPile) fixedItems.push('場所打ち杭');
  if (hasObstacle) fixedItems.push('箱抜き・水抜き管');
  const guidingQuestion = fixedItems.length > 0
    ? `確定条件では ${fixedItems.join('・')} を動かせません。構造条件を固定したまま「鉄筋だけ局所的に逃がす（方針1）」「配筋ピッチ・径を見直す（方針2）」か、予備設計段階として「躯体寸法から見直す（方針3）」か — どのトレードオフを受け入れますか？`
    : '配筋同士の過密・交差が起きています。「局部逃げ筋（方針1）」「配筋ピッチ・径の見直し（方針2）」「躯体寸法の余裕化（方針3）」の3方針を比べ、施工性・断面余裕・工費のバランスを判断してください。';

  return {
    totalClashes,
    elapsedMs: Math.round((performance.now() - t0) * 10) / 10,
    baseMetrics: {
      clearMm: baseModel.checks.spacing.clearMm,
      fsCur: baseStabCur.stability.sliding.Fs,
      fsSeismic: baseStabSeis.stability.sliding.Fs,
      seMarginMm: Math.round((baseStabCur.seatCheck.seActualMm || 0) - (baseStabCur.seatCheck.seReqMm || 0)),
      maxSecUtilPct: getMaxSectionUtilPct(baseStabCur),
      totalManYen: baseCost.totalManYen,
      rebarTon: baseModel.quantities.rebarWeightTon,
      concreteM3: baseModel.quantities.concreteVolM3,
    },
    categories,
    guidingQuestion,
    options: [optionLocal, optionRebar, optionGeom],
    manualGuides,
  };
}
