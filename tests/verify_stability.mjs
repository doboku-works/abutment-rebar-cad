// ============================================================================
// ABUTMENT REBAR CAD — 安定計算＆断面照査エンジン 自動検証テストスイート
// 実行方法: node tests/verify_stability.mjs
// ============================================================================

import assert from 'node:assert/strict';
import {
  DEFAULT_PARAMS,
  generateAbutmentModel,
} from '../viewer/rebar_engine.js';
import {
  STABILITY_METADATA,
  SOIL_CLASS_EPSILON_G,
  DEFAULT_STABILITY_PARAMS,
  STABILITY_SCENARIO_PRESET,
  sanitizeStabilityParams,
  computeAbutmentStability,
  recommendRebarForSection,
  recommendGeometryForSeat,
} from '../viewer/stability_engine.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  const t0 = performance.now();
  try {
    fn();
    const dt = (performance.now() - t0).toFixed(1);
    console.log(`  [PASS] ${name} (${dt}ms)`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err.stack || err.message}`);
    failed++;
  }
}

/** オブジェクト全体を再帰走査し、すべての数値が有限（NaN / Infinity ゼロ）であることを検証 */
function assertAllNumbersFinite(obj, path = 'root') {
  if (typeof obj === 'number') {
    assert.ok(Number.isFinite(obj), `非有限数値を検出: ${path} = ${obj}`);
    return;
  }
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      assertAllNumbersFinite(obj[i], `${path}[${i}]`);
    }
    return;
  }
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      assertAllNumbersFinite(v, `${path}.${k}`);
    }
  }
}

console.log('====================================================================');
console.log(' ABUTMENT REBAR CAD 安定計算＆断面照査 検証テスト (verify_stability)');
console.log('====================================================================');

// ----------------------------------------------------------------------------
// 1. 標準諸元（常時）：全照査OK & 力の釣り合い・モーメント検算誤差 < 0.01%
// ----------------------------------------------------------------------------
test('1. 標準諸元（常時）: 全照査OK・力の釣り合い・モーメント検算誤差 < 0.01%', () => {
  const model = generateAbutmentModel(DEFAULT_PARAMS);
  const res = computeAbutmentStability(model, DEFAULT_STABILITY_PARAMS);

  assertAllNumbersFinite(res, 'normal_default');
  assert.equal(res.isSeismic, false);
  assert.equal(res.effectiveInputs.khEff, 0);
  assert.equal(res.stability.sliding.ok, true, `滑動NG: ${res.stability.sliding.summary}`);
  assert.equal(res.stability.overturning.ok, true, `転倒NG: ${res.stability.overturning.summary}`);
  assert.equal(res.stability.bearing.ok, true, `支持力NG: ${res.stability.bearing.summary}`);
  assert.equal(res.sections.stem.ok, true, `竪壁NG: ${res.sections.stem.summary}`);
  assert.equal(res.sections.toe.ok, true, `つま先NG: ${res.sections.toe.summary}`);
  assert.equal(res.sections.heel.ok, true, `かかとNG: ${res.sections.heel.summary}`);
  assert.equal(res.stabilityOk, true);
  assert.equal(res.sectionOk, true);
  assert.equal(res.seatCheck.ok, true, `桁かかり長NG: ${res.seatCheck.summary}`);
  assert.equal(res.checksSummary.seatOk, true);
  assert.equal(res.overallStabilityOk, true);

  // 力の釣り合い・モーメント検算（内訳合計 vs 集計値）
  const vSumCheck = res.forces.verticalLoads.reduce((s, x) => s + x.V, 0);
  const hSumCheck = res.forces.horizontalLoads.reduce((s, x) => s + x.H, 0);
  const mrSumCheck = res.forces.verticalLoads.reduce((s, x) => s + (x.Mr || 0), 0);
  const moSumCheck = res.forces.horizontalLoads.reduce((s, x) => s + (x.Mo || 0), 0)
    + res.forces.verticalLoads.reduce((s, x) => s + (x.Mo || 0), 0);

  const relErr = (a, b) => Math.abs(a - b) / Math.max(1, Math.abs(b));
  assert.ok(relErr(vSumCheck, res.forces.sumV) < 1e-4, `ΣV検算誤差過大: ${vSumCheck} vs ${res.forces.sumV}`);
  assert.ok(relErr(hSumCheck, res.forces.sumH) < 1e-4, `ΣH検算誤差過大: ${hSumCheck} vs ${res.forces.sumH}`);
  assert.ok(relErr(mrSumCheck, res.forces.Mr) < 1e-4, `Mr検算誤差過大: ${mrSumCheck} vs ${res.forces.Mr}`);
  assert.ok(relErr(moSumCheck, res.forces.Mo) < 1e-4, `Mo検算誤差過大: ${moSumCheck} vs ${res.forces.Mo}`);

  // 台形地盤反力の鉛直合力検算: 0.5*(qToe + qHeel)*Bf === sumV
  const Bf = model.geom.Bf / 1000;
  const reactV = 0.5 * (res.stability.bearing.qToe + res.stability.bearing.qHeel) * Bf;
  assert.ok(relErr(reactV, res.forces.sumV) < 1e-3, `底面反力合力不一致: ${reactV} vs ${res.forces.sumV}`);
});

// ----------------------------------------------------------------------------
// 2. 地震時（kh = 0.20）：Kae > Ka、水平力増大、滑動安全率低下
// ----------------------------------------------------------------------------
test('2. 地震時 (kh=0.20): Kae > Ka、水平力増大、滑動安全率低下を確認', () => {
  const model = generateAbutmentModel(DEFAULT_PARAMS);
  const norm = computeAbutmentStability(model, { ...DEFAULT_STABILITY_PARAMS, loadCase: 'normal' });
  const seis = computeAbutmentStability(model, { ...DEFAULT_STABILITY_PARAMS, loadCase: 'seismic', kh: 0.20 });

  assertAllNumbersFinite(seis, 'seismic_020');
  assert.equal(seis.isSeismic, true);
  assert.equal(seis.effectiveInputs.qEff, 0);
  assert.equal(seis.effectiveInputs.RlEff, 0);
  assert.equal(seis.sections.sigmaSa, 270);
  assert.equal(seis.stability.sliding.FsAllow, 1.20);
  assert.ok(seis.earthPressure.Kae > norm.earthPressure.Ka, `Kae(${seis.earthPressure.Kae}) <= Ka(${norm.earthPressure.Ka})`);
  assert.ok(seis.forces.sumH > norm.forces.sumH, `地震時ΣH(${seis.forces.sumH}) <= 常時ΣH(${norm.forces.sumH})`);
  assert.ok(seis.forces.Hinert > 0, '地震時慣性力が 0');
  assert.ok(seis.stability.sliding.Fs < norm.stability.sliding.Fs, '地震時滑動安全率が常時より低下していない');
});

// ----------------------------------------------------------------------------
// 3. 地下水位上昇（waterRatio = 0.6）：静水圧＋揚圧力により安全率低下
// ----------------------------------------------------------------------------
test('3. 地下水位上昇 (waterRatio=0.6): 静水圧・揚圧力発生および安全率低下を確認', () => {
  const model = generateAbutmentModel(DEFAULT_PARAMS);
  const dry = computeAbutmentStability(model, { ...DEFAULT_STABILITY_PARAMS, waterRatio: 0.0 });
  const wet = computeAbutmentStability(model, { ...DEFAULT_STABILITY_PARAMS, waterRatio: 0.6 });

  assertAllNumbersFinite(wet, 'water_060');
  assert.ok(wet.earthPressure.Pw > 0, '静水圧が発生していない');
  assert.ok(wet.forces.upliftForce > 0, '底面揚圧力が発生していない');
  assert.ok(wet.forces.sumV < dry.forces.sumV, '揚圧力・水中重量により有効鉛直力が低下していない');
  assert.ok(wet.forces.sumH > dry.forces.sumH, '静水圧により水平力が増大していない');
  assert.ok(wet.stability.sliding.Fs < dry.stability.sliding.Fs, '水位上昇で滑動安全率が低下していない');
  assert.ok(wet.stability.overturning.Fo < dry.stability.overturning.Fo, '水位上昇で転倒安全率が低下していない');
});

// ----------------------------------------------------------------------------
// 4. 固定支承 vs 可動支承（地震時）
// ----------------------------------------------------------------------------
test('4. 固定支承 vs 可動支承（地震時）: 固定支承の方が上部工水平力・竪壁モーメント大', () => {
  const model = generateAbutmentModel(DEFAULT_PARAMS);
  const fixed = computeAbutmentStability(model, {
    ...DEFAULT_STABILITY_PARAMS,
    loadCase: 'seismic',
    kh: 0.22,
    bearingType: 'fixed',
  });
  const movable = computeAbutmentStability(model, {
    ...DEFAULT_STABILITY_PARAMS,
    loadCase: 'seismic',
    kh: 0.22,
    bearingType: 'movable',
  });

  assertAllNumbersFinite(fixed, 'seismic_fixed');
  assertAllNumbersFinite(movable, 'seismic_movable');
  assert.ok(fixed.forces.Hsup > movable.forces.Hsup, `固定Hsup(${fixed.forces.Hsup}) <= 可動Hsup(${movable.forces.Hsup})`);
  assert.ok(fixed.sections.stem.M > movable.sections.stem.M, `固定Mstem(${fixed.sections.stem.M}) <= 可動Mstem(${movable.sections.stem.M})`);
  assert.ok(fixed.sections.stem.AsReq > movable.sections.stem.AsReq, '固定支承で必要鉄筋量が増えていない');
});

// ----------------------------------------------------------------------------
// 5. ⑥ 地震時NGシナリオ & 推奨配筋による断面改善検証（初期・適用後とも干渉0件）
// ----------------------------------------------------------------------------
test('5. ⑥ 地震時NGシナリオ (STABILITY_SCENARIO_PRESET): 初期干渉0件・安定/配筋NG検知 → 推奨配筋で干渉0件＆断面全OK', () => {
  const ngModel = generateAbutmentModel(STABILITY_SCENARIO_PRESET.cadParams);
  const ngRes = computeAbutmentStability(ngModel, STABILITY_SCENARIO_PRESET.stabParams);

  assertAllNumbersFinite(ngRes, 'scenario_6_ng');
  assert.equal(ngModel.clashes.length, 0, `⑥シナリオ初期状態で3D干渉が残存: ${ngModel.clashes.length}件`);
  assert.equal(ngRes.stabilityOk, false, '⑥シナリオで安定照査がNGになっていない');
  assert.equal(ngRes.sections.stem.ok, false, `⑥シナリオで竪壁主鉄筋がNGになっていない (${ngRes.sections.stem.summary})`);
  assert.equal(ngRes.overallStabilityOk, false);

  const rec = recommendRebarForSection(ngModel, ngRes);
  assert.equal(rec.needed, true);
  assert.equal(rec.stemSolved, true, `推奨配筋で竪壁を解消できていない: ${rec.summary}`);
  assert.equal(rec.footSolved, true, `推奨配筋で底版を解消できていない: ${rec.summary}`);
  assert.equal(rec.clashCount, 0, `推奨配筋の事前検証で干渉あり: ${rec.clashCount}件`);
  assert.ok(Object.keys(rec.patch).length > 0, '推奨パッチが空');

  // 推奨配筋パッチを適用して再計算 → 干渉0件 ＆ 断面照査 全OK
  const improvedModel = generateAbutmentModel({
    ...STABILITY_SCENARIO_PRESET.cadParams,
    ...rec.patch,
  });
  assert.equal(improvedModel.clashes.length, 0, `推奨配筋適用後に3D干渉が発生: ${improvedModel.clashes.length}件`);
  assert.equal(improvedModel.params.mainPitch, improvedModel.params.footPitch, '推奨配筋適用後に竪壁・底版ピッチが不一致');

  const improvedRes = computeAbutmentStability(improvedModel, STABILITY_SCENARIO_PRESET.stabParams);
  assertAllNumbersFinite(improvedRes, 'scenario_6_rebar_fixed');
  assert.equal(improvedRes.sections.stem.ok, true, `推奨配筋適用後も竪壁NG: ${improvedRes.sections.stem.summary}`);
  assert.equal(improvedRes.sections.toe.ok, true, `推奨配筋適用後もつま先NG: ${improvedRes.sections.toe.summary}`);
  assert.equal(improvedRes.sections.heel.ok, true, `推奨配筋適用後もかかとNG: ${improvedRes.sections.heel.summary}`);
  assert.equal(improvedRes.sectionOk, true);

  // さらにフーチング拡幅を行えば全体安定もOKに改善可能であることを確認
  const widenedModel = generateAbutmentModel({
    ...STABILITY_SCENARIO_PRESET.cadParams,
    ...rec.patch,
    Bf: 6000,
    Btoe: 1500,
    tf: 1300,
  });
  const widenedRes = computeAbutmentStability(widenedModel, STABILITY_SCENARIO_PRESET.stabParams);
  assertAllNumbersFinite(widenedRes, 'scenario_6_widened');
  assert.equal(widenedRes.stabilityOk, true, `フーチング拡幅後も安定NG: slide=${widenedRes.stability.sliding.summary}, ot=${widenedRes.stability.overturning.summary}, brg=${widenedRes.stability.bearing.summary}`);
});

// ----------------------------------------------------------------------------
// 6. 浮き上がり（e > B/6）および転倒超過（e >= B/2）の厳密性・ガード検証
// ----------------------------------------------------------------------------
test('6. 浮き上がり (e > B/6) の三角形分布検算および転倒超過 (e >= B/2) の安全ガード', () => {
  // 浮き上がりケース（B/6 < e < B/2）
  const modelMid = generateAbutmentModel({ ...DEFAULT_PARAMS, Bf: 3800, Btoe: 900, ts: 1200 });
  const resUplift = computeAbutmentStability(modelMid, {
    ...DEFAULT_STABILITY_PARAMS,
    loadCase: 'seismic',
    kh: 0.22,
    Rd: 3200,
    bearingType: 'fixed',
    waterRatio: 0.25,
  });
  assertAllNumbersFinite(resUplift, 'uplift_case');
  if (!resUplift.stability.overturning.overturned && resUplift.stability.bearing.uplift) {
    // 三角形分布の鉛直合力 0.5 * qMax * bEff === sumV を検算
    const triV = 0.5 * resUplift.stability.bearing.qMax * resUplift.stability.bearing.bEff;
    const relErr = Math.abs(triV - resUplift.forces.sumV) / Math.max(1, resUplift.forces.sumV);
    assert.ok(relErr < 2e-3, `三角形反力合力不一致: ${triV} vs ${resUplift.forces.sumV}`);
    assert.equal(resUplift.stability.bearing.qMin, 0);
  }

  // 転倒極限超過ケース（極端な高地震・高水位・狭フーチング）
  const modelExtreme = generateAbutmentModel({ ...DEFAULT_PARAMS, Bf: 3200, Btoe: 600, ts: 1000, Hs: 5800, Hp: 2400 });
  const resOver = computeAbutmentStability(modelExtreme, {
    ...DEFAULT_STABILITY_PARAMS,
    loadCase: 'seismic',
    kh: 0.35,
    Rd: 6000,
    bearingType: 'fixed',
    phi: 25,
    waterRatio: 0.80,
  });
  assertAllNumbersFinite(resOver, 'overturned_case');
  assert.equal(resOver.stability.overturning.overturned, true, '極端条件で転倒超過フラグが立っていない');
  assert.equal(resOver.stability.overturning.ok, false);
  assert.equal(resOver.stability.bearing.ok, false);
  assert.ok(resOver.warnings.length > 0, '極端条件で警告が生成されていない');
});

// ----------------------------------------------------------------------------
// 7. sanitizeStabilityParams のクランプ・スナップ・不正値耐性
// ----------------------------------------------------------------------------
test('7. sanitizeStabilityParams: 範囲外・NaN・null・不正型の安全なクランプ', () => {
  const s1 = sanitizeStabilityParams(null);
  assert.deepEqual(s1, DEFAULT_STABILITY_PARAMS);

  const s2 = sanitizeStabilityParams({
    loadCase: 'invalid',
    kh: 99,
    Rd: -500,
    Rl: NaN,
    bearingType: 'unknown',
    qSurcharge: 100,
    phi: 5,
    gammaSoil: 50,
    waterRatio: 1.5,
    muBase: 0.1,
    qaAllow: 9999,
    spanL: 999,
    girderGap: 12,
    soilClass: 'IV',
    showLoads3D: false,
  });
  assert.equal(s2.loadCase, 'normal');
  assert.equal(s2.kh, 0.35);
  assert.equal(s2.Rd, 500);
  assert.equal(s2.Rl, DEFAULT_STABILITY_PARAMS.Rl);
  assert.equal(s2.bearingType, 'fixed');
  assert.equal(s2.qSurcharge, 20);
  assert.equal(s2.phi, 25);
  assert.equal(s2.gammaSoil, 21.0);
  assert.equal(s2.waterRatio, 0.80);
  assert.equal(s2.muBase, 0.40);
  assert.equal(s2.qaAllow, 800);
  assert.equal(s2.spanL, 80);
  assert.equal(s2.girderGap, 50);
  assert.equal(s2.soilClass, 'II');
  assert.equal(s2.showLoads3D, false);

  const s3 = sanitizeStabilityParams({
    spanL: 3,
    girderGap: 500,
    soilClass: 'III',
  });
  assert.equal(s3.spanL, 10);
  assert.equal(s3.girderGap, 200);
  assert.equal(s3.soilClass, 'III');
});

// ----------------------------------------------------------------------------
// 8. 境界値・極端入力 120 パターン以上：NaN / Infinity ゼロ保証
// ----------------------------------------------------------------------------
test('8. 境界値・極端入力 144 パターン網羅テスト: NaN / Infinity ゼロ保証', () => {
  const cadVariants = [
    DEFAULT_PARAMS,
    { ...DEFAULT_PARAMS, W: 5000, Bf: 3200, Btoe: 600, tf: 800, ts: 900, Hs: 2400, Hp: 1000, mainDia: 19, mainPitch: 250, footDia: 19, footPitch: 250 },
    { ...DEFAULT_PARAMS, W: 12000, Bf: 6500, Btoe: 2200, tf: 1800, ts: 2200, Hs: 6000, Hp: 2600, mainDia: 32, mainPitch: 100, mainLayers: 2, footDia: 32, footPitch: 100 },
  ];
  const models = cadVariants.map((p) => generateAbutmentModel(p));

  const loadCases = ['normal', 'seismic'];
  const khList = [0.0, 0.20, 0.35];
  const phiList = [25, 40];
  const waterList = [0.0, 0.80];
  const brgList = ['fixed', 'movable'];
  const soilClasses = ['I', 'II', 'III'];

  let count = 0;
  for (const model of models) {
    for (const loadCase of loadCases) {
      for (const kh of khList) {
        for (const phi of phiList) {
          for (const waterRatio of waterList) {
            for (const bearingType of brgList) {
              const res = computeAbutmentStability(model, {
                loadCase,
                kh,
                phi,
                waterRatio,
                bearingType,
                Rd: loadCase === 'seismic' ? 8000 : 500,
                Rl: 3000,
                qSurcharge: 20,
                gammaSoil: phi === 25 ? 17.0 : 21.0,
                muBase: phi === 25 ? 0.40 : 0.75,
                qaAllow: phi === 25 ? 150 : 800,
                spanL: count % 2 === 0 ? 10 : 80,
                girderGap: count % 2 === 0 ? 50 : 200,
                soilClass: soilClasses[count % 3],
              });
              assertAllNumbersFinite(res, `grid_${count}`);
              count++;
            }
          }
        }
      }
    }
  }
  assert.ok(count >= 120, `テストパターン数不足: ${count}`);
});

// ----------------------------------------------------------------------------
// 9. メタデータ（学習・概略検討用明記）および viz データ整合性
// ----------------------------------------------------------------------------
test('9. メタデータ明記 & 3D可視化プロファイル (viz) の整合性確認', () => {
  assert.ok(STABILITY_METADATA.purpose.includes('学習'), 'メタデータに学習用の明記がない');
  const model = generateAbutmentModel(DEFAULT_PARAMS);
  const res = computeAbutmentStability(model, { ...DEFAULT_STABILITY_PARAMS, waterRatio: 0.4 });
  assert.equal(res.meta.purpose, STABILITY_METADATA.purpose);
  assert.ok(res.viz.earthPressure.pBot >= res.viz.earthPressure.pAtWater);
  assert.ok(res.viz.earthPressure.pAtWater >= res.viz.earthPressure.pTop);
  assert.ok(res.viz.earthPressure.pWaterBot > 0);
  assert.ok(res.viz.superstructure.V > 0);
  assert.ok(res.viz.bearingPressure.qaEff === 350);
  assert.ok(res.viz.seat.xParapetFront > res.viz.seat.xStemFront);
  assert.equal(res.viz.seat.seatDepthMm, 1050);
  assert.equal(res.viz.seat.seActualMm, 950);
  assert.equal(res.viz.seat.seReqMm, 850);
  assert.equal(res.viz.seat.ok, true);
});

// ----------------------------------------------------------------------------
// 10. 桁かかり長 SE・桁座縁端照査（標準諸元 OK & 地盤種別・支承種別検算）
// ----------------------------------------------------------------------------
test('10. 桁かかり長照査（標準諸元 ts=1550, tp=500, L=30, g=100）: 全項目 OK & 地盤/支承検算', () => {
  assert.equal(DEFAULT_PARAMS.ts, 1550);
  assert.equal(DEFAULT_PARAMS.tp, 500);
  assert.equal(DEFAULT_STABILITY_PARAMS.spanL, 30);
  assert.equal(DEFAULT_STABILITY_PARAMS.girderGap, 100);
  assert.equal(DEFAULT_STABILITY_PARAMS.soilClass, 'II');

  const model = generateAbutmentModel(DEFAULT_PARAMS);
  const res = computeAbutmentStability(model, DEFAULT_STABILITY_PARAMS);
  const sc = res.seatCheck;

  assertAllNumbersFinite(res, 'seat_standard');
  assert.equal(sc.seatDepthMm, 1050);
  assert.equal(sc.seActualMm, 950);
  assert.equal(sc.semReqMm, 850);
  assert.equal(sc.seReqMm, 850);
  assert.equal(sc.seatDepthReqMm, 950);
  assert.ok(sc.pedFrontEdgeMm >= 150, `支承台座前面縁端不足: ${sc.pedFrontEdgeMm}mm`);
  assert.ok(sc.pedBackClearMm >= 100, `支承台座背面あき不足: ${sc.pedBackClearMm}mm`);
  assert.equal(sc.seOk, true);
  assert.equal(sc.edgeOk, true);
  assert.equal(sc.ok, true);
  assert.equal(res.checksSummary.seatOk, true);
  assert.equal(res.overallStabilityOk, true);
  assert.ok(sc.summary.startsWith('OK（SE=950mm >= 必要850mm'), `サマリ形式確認: ${sc.summary}`);

  // 適合時は recommendGeometryForSeat が変更不要を返すこと
  const noChange = recommendGeometryForSeat(model, res);
  assert.equal(noChange.changed, false);
  assert.deepEqual(noChange.patch, {});
  assert.equal(noChange.summary, '桁かかり長・桁座縁端は適合しています。');

  // 地盤種別 I/II/III と固定/可動支承の変位検算
  for (const [cls, eps] of Object.entries(SOIL_CLASS_EPSILON_G)) {
    const rFixed = computeAbutmentStability(model, { ...DEFAULT_STABILITY_PARAMS, soilClass: cls, bearingType: 'fixed', spanL: 50 });
    const rMov = computeAbutmentStability(model, { ...DEFAULT_STABILITY_PARAMS, soilClass: cls, bearingType: 'movable', spanL: 50 });
    assert.equal(rFixed.seatCheck.epsilonG, eps);
    assert.equal(rFixed.seatCheck.uGMm, Math.round(eps * 50 * 1000));
    assert.equal(rFixed.seatCheck.uRMm, 150);
    assert.equal(rMov.seatCheck.uRMm, 250);
    assert.equal(rMov.seatCheck.seDispMm, rFixed.seatCheck.seDispMm + 100);
  }
});

// ----------------------------------------------------------------------------
// 11. 長支間 (spanL=70) の桁かかり長 NG 検知 & 必要竪壁厚 ts / Bf 自動補正
// ----------------------------------------------------------------------------
test('11. 長支間 (spanL=70 → SEM=1050mm) 桁かかり長 NG 検知 & recommendGeometryForSeat 自動補正', () => {
  const model = generateAbutmentModel(DEFAULT_PARAMS);
  const resLong = computeAbutmentStability(model, { ...DEFAULT_STABILITY_PARAMS, spanL: 70 });

  assertAllNumbersFinite(resLong, 'seat_long_span');
  assert.equal(resLong.seatCheck.semReqMm, 1050);
  assert.equal(resLong.seatCheck.seReqMm, 1050);
  assert.equal(resLong.seatCheck.seActualMm, 950);
  assert.equal(resLong.seatCheck.seOk, false, 'L=70m で seOk が false になっていない');
  assert.equal(resLong.seatCheck.ok, false);
  assert.equal(resLong.checksSummary.seatOk, false);
  assert.equal(resLong.overallStabilityOk, false);
  assert.ok(resLong.seatCheck.summary.includes('100mm不足'), `不足量表記確認: ${resLong.seatCheck.summary}`);

  // recommendGeometryForSeat で最小増厚・干渉0件へ改善
  const recLong = recommendGeometryForSeat(model, resLong);
  assert.equal(recLong.changed, true);
  assert.ok(recLong.patch.ts > DEFAULT_PARAMS.ts, `ts 増厚提案が不正: ${JSON.stringify(recLong.patch)}`);
  const fixedLongModel = generateAbutmentModel({ ...DEFAULT_PARAMS, ...recLong.patch });
  const fixedLongStab = computeAbutmentStability(fixedLongModel, { ...DEFAULT_STABILITY_PARAMS, spanL: 70 });
  assert.equal(fixedLongModel.clashes.length, 0, `長支間補正後に3D干渉発生: ${fixedLongModel.clashes.length}件`);
  assert.equal(fixedLongStab.seatCheck.ok, true, `長支間補正後も桁かかり長NG: ${fixedLongStab.seatCheck.summary}`);

  // 狭フーチングで ts 増厚時に Bf も Btoe + ts + 400 以上（かかと幅維持）へ自動拡幅されること
  const narrowCad = { ...DEFAULT_PARAMS, Bf: 3200, Btoe: 1200, ts: 1200 };
  const narrowModel = generateAbutmentModel(narrowCad);
  const narrowStabParams = { ...DEFAULT_STABILITY_PARAMS, spanL: 65, girderGap: 120 };
  const narrowStab = computeAbutmentStability(narrowModel, narrowStabParams);
  assert.equal(narrowStab.seatCheck.ok, false);

  const recNarrow = recommendGeometryForSeat(narrowModel, narrowStab);
  assert.equal(recNarrow.changed, true);
  assert.ok(recNarrow.patch.ts >= 1650, `狭フーチング時の ts 不足: ${recNarrow.patch.ts}`);
  assert.ok(recNarrow.patch.Bf > narrowCad.Bf, `狭フーチング時に Bf が拡幅されていない: ${JSON.stringify(recNarrow.patch)}`);

  const widenedNarrowModel = generateAbutmentModel({ ...narrowCad, ...recNarrow.patch });
  const widenedNarrowStab = computeAbutmentStability(widenedNarrowModel, narrowStabParams);
  assert.ok(
    widenedNarrowModel.params.Bf >= widenedNarrowModel.params.Btoe + widenedNarrowModel.params.ts + 400,
    '補正後の Bf が Btoe + ts + 400 未満'
  );
  assert.ok(widenedNarrowModel.geom.Bheel >= narrowModel.geom.Bheel, 'かかと幅が維持されていない');
  assert.equal(widenedNarrowModel.clashes.length, 0, `狭フーチング補正後に3D干渉発生: ${widenedNarrowModel.clashes.length}件`);
  assert.equal(widenedNarrowStab.seatCheck.ok, true, `狭フーチング補正後も桁かかり長NG: ${widenedNarrowStab.seatCheck.summary}`);
});

// ----------------------------------------------------------------------------
// 12. ⑥ 地震時NGシナリオ: 桁かかり長NG検知・初期干渉0件 → recommendGeometryForSeat で OK & 干渉0件
// ----------------------------------------------------------------------------
test('12. ⑥ 地震時NGシナリオ: 桁かかり長NG検知 & 初期干渉0件 → recommendGeometryForSeat 適用で適合＆干渉0件', () => {
  assert.equal(STABILITY_SCENARIO_PRESET.cadParams.ts, 1200);
  assert.equal(STABILITY_SCENARIO_PRESET.stabParams.spanL, 35);
  assert.equal(STABILITY_SCENARIO_PRESET.stabParams.girderGap, 100);
  assert.equal(STABILITY_SCENARIO_PRESET.stabParams.soilClass, 'II');

  const ngModel = generateAbutmentModel(STABILITY_SCENARIO_PRESET.cadParams);
  const ngRes = computeAbutmentStability(ngModel, STABILITY_SCENARIO_PRESET.stabParams);

  assertAllNumbersFinite(ngRes, 'scenario_6_seat_ng');
  assert.equal(ngModel.clashes.length, 0, `⑥シナリオ初期状態で3D干渉発生: ${ngModel.clashes.length}件`);
  assert.equal(ngRes.seatCheck.seatDepthMm, 700);
  assert.equal(ngRes.seatCheck.seActualMm, 600);
  assert.equal(ngRes.seatCheck.semReqMm, 875);
  assert.equal(ngRes.seatCheck.seOk, false);
  assert.equal(ngRes.seatCheck.ok, false);
  assert.equal(ngRes.checksSummary.seatOk, false);
  assert.equal(ngRes.overallStabilityOk, false);
  assert.ok(ngRes.seatCheck.summary.includes('275mm不足'), `⑥サマリ確認: ${ngRes.seatCheck.summary}`);

  const seatRec = recommendGeometryForSeat(ngModel, ngRes);
  assert.equal(seatRec.changed, true);
  assert.equal(seatRec.solved, true);
  assert.equal(seatRec.clashCount, 0, `桁座補正の事前検証で干渉あり: ${seatRec.clashCount}件`);
  assert.ok(seatRec.patch.ts >= 1500, `⑥シナリオ補正後の ts 不足: ${seatRec.patch.ts}`);

  const seatFixedModel = generateAbutmentModel({
    ...STABILITY_SCENARIO_PRESET.cadParams,
    ...seatRec.patch,
  });
  const seatFixedRes = computeAbutmentStability(seatFixedModel, STABILITY_SCENARIO_PRESET.stabParams);
  assertAllNumbersFinite(seatFixedRes, 'scenario_6_seat_fixed');
  assert.equal(seatFixedModel.clashes.length, 0, `桁座補正適用後に3D干渉発生: ${seatFixedModel.clashes.length}件`);
  assert.equal(seatFixedRes.seatCheck.seOk, true, `補正後も SE 不足: ${seatFixedRes.seatCheck.summary}`);
  assert.equal(seatFixedRes.seatCheck.edgeOk, true, `補正後も縁端不足: ${seatFixedRes.seatCheck.summary}`);
  assert.equal(seatFixedRes.seatCheck.ok, true, `補正後も桁座照査NG: ${seatFixedRes.seatCheck.summary}`);
  assert.equal(seatFixedRes.checksSummary.seatOk, true);
});

console.log('--------------------------------------------------------------------');
console.log(` 結果: ${passed} PASS / ${failed} FAIL (全 ${passed + failed} 件)`);
console.log('====================================================================');

if (failed > 0) {
  process.exit(1);
}
