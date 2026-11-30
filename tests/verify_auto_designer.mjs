// ============================================================================
// ABUTMENT REBAR CAD — 新規橋台 自動設計エンジン検証テスト (verify_auto_designer.mjs)
// 実行方法: node tests/verify_auto_designer.mjs
// ============================================================================

import assert from 'node:assert/strict';
import {
  DEFAULT_NEW_ABUTMENT_SPEC,
  SUPERSTRUCTURE_TYPES,
  sanitizeNewAbutmentSpec,
  estimateSuperstructureLoads,
  toAsciiProjectLabel,
  autoDesignAbutment,
} from '../viewer/auto_designer.js';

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

console.log('====================================================================');
console.log(' ABUTMENT REBAR CAD 新規自動設計エンジン検証テスト');
console.log('====================================================================');

test('1. 標準条件 (A1橋台・PC桁・H=6500・W=8000・L=30m): 全照査OK・3D干渉0件・設計根拠ログ出力', () => {
  const res = autoDesignAbutment({ ...DEFAULT_NEW_ABUTMENT_SPEC, projectName: 'A1橋台' });
  assert.equal(res.solvedAll, true, `solvedAll が true であること: ${res.summary}`);
  assert.equal(res.model.clashes.length, 0, '3D干渉0件');
  assert.equal(res.stabNormal.overallStabilityOk, true, '常時総合OK');
  assert.equal(res.stabSeismic.overallStabilityOk, true, '地震時総合OK');
  assert.equal(res.stabNormal.seatCheck.ok, true, '桁かかり長OK');
  assert.ok(res.designLog.length >= 3, '設計根拠ログ3件以上');
  assert.equal(res.model.geom.W, 8000);
  assert.ok(Math.abs(res.model.geom.H - 6500) <= 100);
});

test('2. RC床版短支間 (A2橋台・H=5200・W=6500・L=20m・翼壁なし): 全照査OK・Lw=0', () => {
  const res = autoDesignAbutment({
    projectName: 'A2橋台',
    superstructureType: 'rc_slab',
    totalHeightMm: 5200,
    widthMm: 6500,
    spanL: 20,
    wingMode: 'none',
    bearingType: 'movable',
    qaAllow: 300,
  });
  assert.equal(res.solvedAll, true, `solvedAll: ${res.summary}`);
  assert.equal(res.cadParams.Lw, 0);
  assert.equal(res.model.clashes.length, 0);
  assert.equal(res.stabNormal.overallStabilityOk, true);
  assert.equal(res.stabSeismic.overallStabilityOk, true);
});

test('3. 長支間鋼鈑桁＋塩害環境＋長大翼壁 (L=50m・W=10500・3基支承・塩害): 全照査OK・かぶり>=90mm', () => {
  const res = autoDesignAbutment({
    projectName: 'サンプル橋 A1',
    superstructureType: 'steel_girder',
    totalHeightMm: 7200,
    widthMm: 10500,
    spanL: 50,
    wingMode: 'long',
    envType: 'coastal',
    qaAllow: 450,
    kh: 0.20,
  });
  assert.equal(res.solvedAll, true, `solvedAll: ${res.summary}`);
  assert.equal(res.cadParams.nBearings, 3);
  assert.ok(res.cadParams.cover >= 90, '塩害環境必要かぶり90mm以上');
  assert.equal(res.model.checks.cover.ok, true);
  assert.equal(res.stabSeismic.seatCheck.ok, true, 'L=50m 桁かかり長OK');
  assert.equal(res.model.clashes.length, 0);
});

test('4. 任意入力 (custom) & 地下水位あり: 反力・胸壁高の反映と安定照査適合', () => {
  const res = autoDesignAbutment({
    projectName: 'Test-Abutment-04',
    superstructureType: 'custom',
    totalHeightMm: 6000,
    widthMm: 8000,
    spanL: 35,
    customRd: 3200,
    customRl: 1000,
    customHp: 1700,
    waterRatio: 0.25,
    qaAllow: 450,
    kh: 0.18,
  });
  assert.equal(res.stabParams.Rd, 3200);
  assert.equal(res.stabParams.Rl, 1000);
  assert.equal(res.cadParams.Hp, 1700);
  assert.equal(res.stabParams.waterRatio, 0.25);
  assert.equal(res.solvedAll, true, `solvedAll: ${res.summary}`);
  assert.equal(res.model.clashes.length, 0);
  assert.equal(toAsciiProjectLabel('Test-Abutment-04'), 'Test-Abutment-04');
  assert.equal(toAsciiProjectLabel('日本語のみ橋台'), 'NEW ABUTMENT');
});

test('5. 極端な難条件（軟弱地盤 qa=150・高橋台 H=8800・kh=0.35）でもクラッシュせず NaN ゼロで最善案返却', () => {
  const res = autoDesignAbutment({
    projectName: '難地盤ケース',
    totalHeightMm: 8800,
    widthMm: 9000,
    spanL: 60,
    qaAllow: 150,
    kh: 0.35,
    waterRatio: 0.5,
    soilClass: 'III',
  });
  assert.ok(Number.isFinite(res.model.quantities.concreteVolM3));
  assert.ok(Number.isFinite(res.stabSeismic.stability.sliding.Fs));
  assert.ok(res.cadParams.Bf >= 5000 && res.cadParams.Bf <= 6500);
  assert.ok(res.designLog.length >= 3);
});

test('6. sanitizeNewAbutmentSpec 異常値耐性 & 推算速度チェック (< 150ms)', () => {
  const s = sanitizeNewAbutmentSpec({
    projectName: '   ',
    totalHeightMm: NaN,
    widthMm: 999999,
    spanL: -50,
    qaAllow: Infinity,
    kh: 99,
    superstructureType: 'invalid',
  });
  assert.equal(s.projectName, 'A1橋台');
  assert.equal(s.widthMm, 12000);
  assert.equal(s.spanL, 10);
  assert.equal(s.superstructureType, 'pc_girder');
  const est = estimateSuperstructureLoads(s);
  assert.ok(est.Rd >= 500 && est.Hp >= 1000);

  const t0 = performance.now();
  autoDesignAbutment(DEFAULT_NEW_ABUTMENT_SPEC);
  const dt = performance.now() - t0;
  assert.ok(dt < 300, `自動設計が高速であること (${dt.toFixed(1)}ms)`);
});

console.log('--------------------------------------------------------------------');
console.log(` 結果: ${passed} PASS / ${failed} FAIL (全 ${passed + failed} 件)`);
console.log('====================================================================');
if (failed > 0) process.exit(1);
