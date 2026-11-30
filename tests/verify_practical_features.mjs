// ============================================================================
// ABUTMENT REBAR CAD — 実務拡張機能 統合自動検証テスト (verify_practical_features.mjs)
// ・杭基礎(杭頭鉄筋PH/PHt) / 落橋防止貫通孔・背面箱抜き・水抜きパイプ3D干渉 /
//   アンカー・杭固定＆安定・3断面非悪化ガード付き鉄筋局部回避
// ・3案自動比較(経済/施工性/断面余裕) / 計算式入り Excel (.xlsx) 数量計算書
// 実行方法: node tests/verify_practical_features.mjs
// ============================================================================

import assert from 'node:assert/strict';
import {
  DEFAULT_PARAMS,
  PRESETS,
  PRACTICAL_SCENARIO_PRESET,
  generateAbutmentModel,
} from '../viewer/rebar_engine.js';
import {
  DEFAULT_STABILITY_PARAMS,
  computeAbutmentStability,
} from '../viewer/stability_engine.js';
import {
  DEFAULT_NEW_ABUTMENT_SPEC,
  estimateFormworkAreaM2,
  estimateDirectCost,
  computeSafeAutoResolve,
  analyzeClashRemediationOptions,
  compareAbutmentAlternatives,
} from '../viewer/auto_designer.js';
import { exportQuantityXlsx } from '../viewer/xlsx_exporter.js';
import { composeAbutmentSheet, SHEET_DEFS } from '../viewer/sheet_composer.js';
import { exportSheetSFC } from '../viewer/sfc_exporter.js';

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
console.log(' ABUTMENT REBAR CAD 拡張機能（杭基礎・干渉回避・3案比較・Excel出力）検証テスト');
console.log('====================================================================');

// ----------------------------------------------------------------------------
// 1. 場所打ち杭基礎（杭頭主筋 PH・帯筋 PHt）の幾何＆数量分離検証
// ----------------------------------------------------------------------------
test('1. 場所打ち杭基礎: 杭8本・杭頭主筋PH(96本)・帯筋PHt(16本)生成 & 躯体体積との厳密分離', () => {
  const mSpread = generateAbutmentModel(DEFAULT_PARAMS);
  assert.equal(mSpread.geom.piles.length, 0);
  assert.equal(mSpread.quantities.pileCount, 0);
  assert.equal(mSpread.quantities.pileVolM3, 0);

  const mPile = generateAbutmentModel({
    ...DEFAULT_PARAMS,
    foundationType: 'pile',
    pileDia: 1000,
    pileRowsX: 2,
    pileColsZ: 4,
    pileRebarCount: 12,
    pileDesignLenM: 12,
  });
  assert.equal(mPile.geom.piles.length, 8);
  assert.equal(mPile.quantities.pileCount, 8);
  assert.equal(mPile.quantities.pileTotalLenM, 96);
  const phBars = mPile.bars.filter((b) => b.mark === 'PH');
  const phtBars = mPile.bars.filter((b) => b.mark === 'PHt');
  assert.equal(phBars.length, 96, '8本 × 12本 = 96本の杭頭主筋');
  assert.equal(phtBars.length, 16, '8本 × 2段 = 16本の杭頭帯筋');
  // 躯体コンクリート量に杭コンクリート体積が誤混入しないこと
  assert.equal(mPile.quantities.concreteVolM3, mSpread.quantities.concreteVolM3);
  assert.ok(mPile.quantities.pileVolM3 > 70 && mPile.quantities.pileVolM3 < 80, 'φ1000×96m ≈ 75.4m³');
});

// ----------------------------------------------------------------------------
// 2. 3D 障害物（落橋防止箱抜き・水抜きパイプ）の厳密干渉検知
// ----------------------------------------------------------------------------
test('2. 3D障害物干渉検知: 落橋防止 胸壁貫通孔(2本)＋背面定着箱抜き(2箇所)＋水抜きパイプ(3本)で物理貫通干渉を検知', () => {
  const mObs = generateAbutmentModel({
    ...DEFAULT_PARAMS,
    unseatingBox: true,
    drainPipes: true,
    avoidObstacles: false,
  });
  assert.equal(mObs.geom.obstacles.length, 7, '貫通孔2＋背面定着箱抜き2＋水抜きパイプ3 = 7要素');
  const throughs = mObs.geom.obstacles.filter((o) => o.category === 'unseating_through');
  const boxes = mObs.geom.obstacles.filter((o) => o.category === 'unseating_box');
  assert.equal(throughs.length, 2, '胸壁貫通孔が2箇所');
  assert.equal(boxes.length, 2, '背面定着箱抜きが2箇所');
  for (const th of throughs) {
    assert.ok(th.minX < mObs.geom.xParapetFront && th.maxX > mObs.geom.xParapetBack, '胸壁前面〜背面を橋軸(X)方向に完全貫通すること');
  }
  const obsClashes = mObs.clashes.filter((c) => c.type === 'obstacle');
  assert.ok(obsClashes.length >= 6, `障害物干渉が検知されること (実測: ${obsClashes.length})`);
  assert.ok(obsClashes.some((c) => c.barA.mark === 'OBS-U'), '落橋防止貫通孔・背面箱抜き干渉を含む');
  assert.ok(obsClashes.some((c) => c.barA.mark === 'OBS-D'), '水抜きパイプ干渉を含む');
});

// ----------------------------------------------------------------------------
// 3. 実務シナリオ⑦（杭＋箱抜き＋水抜き＋アンカー120mm）の安全側局部回避
// ----------------------------------------------------------------------------
test('3. 実務シナリオ⑦: アンカー・杭・障害物完全固定＋安定＆3断面完全不変のまま干渉 0 件化', () => {
  const rawP = PRACTICAL_SCENARIO_PRESET.params;
  const stabN = { ...DEFAULT_STABILITY_PARAMS, loadCase: 'normal' };
  const stabS = { ...DEFAULT_STABILITY_PARAMS, loadCase: 'seismic' };

  const mBefore = generateAbutmentModel(rawP);
  assert.ok(mBefore.clashes.length >= 20, `初期干渉が多数検知されること (${mBefore.clashes.length})`);
  const sBeforeN = computeAbutmentStability(mBefore, stabN, { skipRecommendation: true });
  const sBeforeS = computeAbutmentStability(mBefore, stabS, { skipRecommendation: true });

  const res = computeSafeAutoResolve(rawP, stabS);
  assert.equal(res.afterClashes, 0, `安全側局部回避後に干渉0件になること (実測: ${res.afterClashes})`);
  assert.equal(res.anchorsFixed, true);
  assert.equal(res.pilesFixed, true);
  assert.equal(res.obstaclesFixed, true);
  assert.equal(res.stabilityPreserved, true);
  assert.ok(res.shiftedCount > 0, '逃げ筋シフトが実施されていること');

  const mAfter = generateAbutmentModel({ ...rawP, ...res.patch });
  assert.equal(mAfter.clashes.length, 0);
  assert.equal(mAfter.params.anchorShiftZ, rawP.anchorShiftZ, 'anchorShiftZ が1mmも変わっていないこと');

  // アンカー・杭頭主筋・障害物の全座標が 100% 同一であること
  const ancBefore = mBefore.bars.filter((b) => b.mark === 'ANC').map((b) => b.pts);
  const ancAfter = mAfter.bars.filter((b) => b.mark === 'ANC').map((b) => b.pts);
  assert.deepEqual(ancAfter, ancBefore, '全支承アンカー座標が完全固定であること');

  const phBefore = mBefore.bars.filter((b) => b.mark === 'PH').map((b) => b.pts);
  const phAfter = mAfter.bars.filter((b) => b.mark === 'PH').map((b) => b.pts);
  assert.deepEqual(phAfter, phBefore, '全杭頭鉄筋座標が完全固定であること');

  assert.deepEqual(mAfter.geom.obstacles, mBefore.geom.obstacles, '全3D障害物座標が完全固定であること');

  // 常時・地震時双方の安定計算・3断面照査が完全一致（非悪化）
  const sAfterN = computeAbutmentStability(mAfter, stabN, { skipRecommendation: true });
  const sAfterS = computeAbutmentStability(mAfter, stabS, { skipRecommendation: true });
  assert.equal(sAfterN.stability.sliding.Fs, sBeforeN.stability.sliding.Fs);
  assert.equal(sAfterS.stability.sliding.Fs, sBeforeS.stability.sliding.Fs);
  assert.equal(sAfterS.sections.stem.AsProv, sBeforeS.sections.stem.AsProv);
  assert.equal(sAfterS.sections.toe.AsProv, sBeforeS.sections.toe.AsProv);
  assert.equal(sAfterS.sections.heel.AsProv, sBeforeS.sections.heel.AsProv);
});

// ----------------------------------------------------------------------------
// 4. ② アンカー干渉シナリオでもアンカーを動かさず鉄筋側だけで回避
// ----------------------------------------------------------------------------
test('4. ② アンカー干渉 (anchorShiftZ=120): アンカー完全固定のまま鉄筋側局部回避で 0 件化', () => {
  const rawP = PRESETS.anchor_clash.params;
  const res = computeSafeAutoResolve(rawP, DEFAULT_STABILITY_PARAMS);
  assert.equal(res.afterClashes, 0);
  assert.equal(res.mode, 'local_rebar_avoid');
  assert.equal(res.patch.anchorShiftZ, undefined, 'anchorShiftZ にパッチを当てないこと');
  const mAfter = generateAbutmentModel({ ...rawP, ...res.patch });
  assert.equal(mAfter.params.anchorShiftZ, 120);
  assert.equal(mAfter.clashes.length, 0);
});

// ----------------------------------------------------------------------------
// 5. ④ 翼壁隅角過密シナリオでも安全側ガード（As非減少・安定非悪化）で 0 件化
// ----------------------------------------------------------------------------
test('5. ④ 翼壁隅角過密 (wing_dense): 安全側ガード付き回避で干渉0件 & 安定・断面非悪化', () => {
  const rawP = PRESETS.wing_dense.params;
  const mBefore = generateAbutmentModel(rawP);
  const sBefore = computeAbutmentStability(mBefore, DEFAULT_STABILITY_PARAMS, { skipRecommendation: true });
  const res = computeSafeAutoResolve(rawP, DEFAULT_STABILITY_PARAMS);
  assert.equal(res.afterClashes, 0, `wing_dense 回避後干渉0件 (実測: ${res.afterClashes})`);
  const mAfter = generateAbutmentModel({ ...rawP, ...res.patch });
  const sAfter = computeAbutmentStability(mAfter, DEFAULT_STABILITY_PARAMS, { skipRecommendation: true });
  assert.ok(sAfter.sections.stem.utilRatio <= sBefore.sections.stem.utilRatio + 1e-4, '竪壁断面利用率が悪化しないこと');
  assert.ok(sAfter.stability.sliding.Fs >= sBefore.stability.sliding.Fs - 0.01, '滑動安全率が低下しないこと');
});

// ----------------------------------------------------------------------------
// 6. 3案自動比較エンジン（標準条件）検証
// ----------------------------------------------------------------------------
test('6. 3案自動比較 (標準直接基礎): 3案全OK・干渉0件・施工性/断面余裕の差別化・高速処理', () => {
  const cmp = compareAbutmentAlternatives({ ...DEFAULT_NEW_ABUTMENT_SPEC, projectName: 'A1橋台' });
  assert.equal(cmp.alternatives.length, 3);
  assert.ok(cmp.elapsedMs < 800, `3案並列生成が高速であること (${cmp.elapsedMs}ms)`);

  const [altA, altB, altC] = cmp.alternatives;
  assert.equal(altA.id, 'economy');
  assert.equal(altB.id, 'constructability');
  assert.equal(altC.id, 'seismic');

  for (const alt of cmp.alternatives) {
    assert.equal(alt.metrics.solvedAll, true, `${alt.label} が全照査OKであること`);
    assert.equal(alt.metrics.clashCount, 0, `${alt.label} の3D干渉が0件であること`);
    assert.ok(Number.isFinite(alt.metrics.totalCostYen) && alt.metrics.totalCostYen > 1000000);
    assert.ok(Number.isFinite(alt.metrics.seMarginMm), `${alt.label} seMarginMm が有限数`);
  }

  assert.equal(altB.designResult.cadParams.mainLayers, 1, '施工性案は1段配筋');
  assert.ok(altB.metrics.minClearMm >= altA.metrics.minClearMm, '施工性案の純あき >= 経済案');
  assert.ok(altC.metrics.fsSeismic > altA.metrics.fsSeismic, '断面余裕案の地震時Fs > 経済案');
  assert.ok(altC.metrics.seMarginMm > altB.metrics.seMarginMm && altC.metrics.seMarginMm > altA.metrics.seMarginMm, '断面余裕案の桁かかり余裕 > 施工性案 > 経済案');
});

// ----------------------------------------------------------------------------
// 7. 3案自動比較（場所打ち杭基礎＋長支間＋塩害環境）検証
// ----------------------------------------------------------------------------
test('7. 3案自動比較 (杭基礎＋塩害環境): 杭工費計上・3案すべてNaNゼロ＆干渉0件', () => {
  const cmp = compareAbutmentAlternatives({
    projectName: 'サンプル橋 A1（杭基礎）',
    totalHeightMm: 7000,
    widthMm: 9500,
    spanL: 40,
    envType: 'coastal',
    foundationType: 'pile',
    qaAllow: 400,
  });
  assert.equal(cmp.alternatives.length, 3);
  for (const alt of cmp.alternatives) {
    assert.equal(alt.designResult.cadParams.foundationType, 'pile');
    assert.ok(alt.cost.pileYen > 0, `${alt.label} に杭工費が計上されること`);
    assert.equal(alt.metrics.clashCount, 0, `${alt.label} の干渉が0件であること`);
    assert.ok(Number.isFinite(alt.metrics.totalCostYen));
  }
});

// ----------------------------------------------------------------------------
// 8. 型枠面積・概算直接工事費の独立検算
// ----------------------------------------------------------------------------
test('8. 型枠面積 & 概算直接工事費の独立解析検算', () => {
  const m = generateAbutmentModel(DEFAULT_PARAMS);
  const fw = estimateFormworkAreaM2(m.geom);
  const expFoot = (2 * (4500 + 8000) * 1100) / 1e6; // 27.50 m²
  const expStem = (2 * (8000 + 1550) * 3800) / 1e6; // 72.58 m²
  assert.ok(Math.abs(fw.footingM2 - expFoot) < 0.05);
  assert.ok(Math.abs(fw.stemM2 - expStem) < 0.05);
  assert.ok(fw.totalM2 > 130 && fw.totalM2 < 220);

  const cost = estimateDirectCost(m);
  assert.equal(
    cost.totalYen,
    cost.concreteYen + cost.rebarYen + cost.formworkYen + cost.bearingYen + cost.pileYen
  );
  assert.equal(cost.pileYen, 0, '直接基礎は杭工費0円');
});

// ----------------------------------------------------------------------------
// 9. 計算式入り Excel (.xlsx) エクスポータ構造・ZIP・数式・禁則語検証
// ----------------------------------------------------------------------------
test('9. exportQuantityXlsx: 4シート・ZIPマジックバイト・生数式>=40件・禁則語ゼロ（直接＆杭基礎）', () => {
  const cmp = compareAbutmentAlternatives(DEFAULT_NEW_ABUTMENT_SPEC);
  const mStd = cmp.alternatives[0].designResult.model;
  const sStd = cmp.alternatives[0].designResult.activeStab;
  const spStd = cmp.alternatives[0].designResult.stabParams;

  const out = exportQuantityXlsx(mStd, sStd, spStd, {
    projectName: 'A1橋台',
    comparison: cmp,
  });
  assert.ok(out.bytes instanceof Uint8Array && out.bytes.length > 5000);
  // ZIP Local File Header (PK\x03\x04) & EOCD (PK\x05\x06)
  assert.equal(out.bytes[0], 0x50);
  assert.equal(out.bytes[1], 0x4b);
  assert.equal(out.bytes[2], 0x03);
  assert.equal(out.bytes[3], 0x04);
  assert.deepEqual(out.sheetNames, [
    '数量総括・概算工費',
    'コンクリート求積',
    '鉄筋明細表',
    '3案比較表',
  ]);
  assert.ok(out.summary.formulaCount >= 40, `生数式が40個以上含まれること (実測: ${out.summary.formulaCount})`);

  // UTF-8 テキストスキャン（STORE無圧縮なので XML 文字列を直接検査可能・XML &apos; エスケープも許容）
  const rawXmlText = new TextDecoder('utf-8', { fatal: false }).decode(out.bytes).replace(/&apos;/g, "'");
  assert.ok(rawXmlText.includes('SUM('), 'SUM数式が含まれること');
  assert.ok(rawXmlText.includes('ROUND('), 'ROUND数式が含まれること');
  assert.ok(rawXmlText.includes('SUMIF('), 'SUMIF数式が含まれること');
  assert.ok(rawXmlText.includes("'コンクリート求積'!"), 'シート間参照数式が含まれること');
  assert.ok(rawXmlText.includes("'鉄筋明細表'!"), '鉄筋明細表へのシート間参照数式が含まれること');
  assert.ok(rawXmlText.includes('学習・概略検討'), '誠実注記が含まれること');
  assert.ok(!/[A-Za-z]:\\|\/Users\/|\/home\//i.test(rawXmlText), 'ローカル絶対パス非混入');

  // 杭基礎＋局部回避モデルでも正常生成できること
  const fix = computeSafeAutoResolve(PRACTICAL_SCENARIO_PRESET.params, DEFAULT_STABILITY_PARAMS);
  const mPile = generateAbutmentModel({ ...PRACTICAL_SCENARIO_PRESET.params, ...fix.patch });
  const sPile = computeAbutmentStability(mPile, DEFAULT_STABILITY_PARAMS);
  const outPile = exportQuantityXlsx(mPile, sPile, DEFAULT_STABILITY_PARAMS, {
    projectName: '杭基礎検証橋台',
    comparison: null,
  });
  assert.ok(outPile.bytes.length > 5000);
  assert.equal(outPile.sheetNames.length, 4);
});

// ----------------------------------------------------------------------------
// 10. 杭基礎＋2段配筋＋局部回避モデル(全25マーク)での A3図面 & SXF (.sfc) 出力整合確認
// ----------------------------------------------------------------------------
test('10. 杭基礎＋2段配筋＋局部回避(全25マーク)で A3図面全3シート(25枠) & SXF Level2 (.sfc) 正常生成', () => {
  const fix = computeSafeAutoResolve({ ...PRACTICAL_SCENARIO_PRESET.params, mainLayers: 2 }, DEFAULT_STABILITY_PARAMS);
  const mPile = generateAbutmentModel({ ...PRACTICAL_SCENARIO_PRESET.params, mainLayers: 2, ...fix.patch });
  const sPile = computeAbutmentStability(mPile, DEFAULT_STABILITY_PARAMS);
  assert.equal(mPile.barList.length, 25, '2段配筋＋杭基礎＋翼壁で全25マーク');
  for (const def of SHEET_DEFS) {
    const sheet = composeAbutmentSheet(def.id, mPile, sPile, { projectName: 'Pile Abutment' });
    assert.ok(sheet.entities.length > 50, `${def.id} のエンティティ生成`);
    if (def.id === 'schedule') {
      assert.equal(sheet.meta.bendingCount, 25, 'Sheet 2 に全25マーク収録');
    }
    const sfc = exportSheetSFC(sheet);
    assert.ok(sfc.includes('ISO-10303-21;') && sfc.includes('END-ISO-10303-21;'), `${def.id} SFC出力`);
  }
});

// ----------------------------------------------------------------------------
// 11. 設計思考を促す「干渉診断 ＆ 修正方針比較エンジン」網羅検証（全シナリオ・実座標・境界ケース）
// ----------------------------------------------------------------------------
test('11. analyzeClashRemediationOptions: 部位診断・3方針実座標検証・過密/高荷重/上限境界・0件時応答', () => {
  const analysis = analyzeClashRemediationOptions(PRACTICAL_SCENARIO_PRESET.params, DEFAULT_STABILITY_PARAMS);
  assert.ok(analysis.totalClashes >= 20, `実務シナリオ⑦の初期干渉を検知 (${analysis.totalClashes})`);
  assert.ok(analysis.categories.length >= 3, '杭頭・箱抜き/水抜・アンカー等の複数部位に診断分類されること');
  assert.ok(analysis.guidingQuestion.includes('トレードオフ'), '設計者への問いかけ文が生成されること');
  assert.equal(analysis.options.length, 3, '3つの修正方針（局部逃げ・配筋見直し・躯体寸法）を返すこと');
  assert.equal(analysis.manualGuides.length, 3, '手動検討ショートカット3導線を返すこと');

  const [optLocal, optRebar, optGeom] = analysis.options;
  assert.equal(optLocal.id, 'local_avoid');
  assert.equal(optRebar.id, 'rebar_spec');
  assert.equal(optGeom.id, 'geom_margin');

  // 方針1・方針2は実3D座標ベースでアンカー・杭・障害物が1mmも動かないこと
  assert.equal(optLocal.anchorsFixed, true);
  assert.equal(optLocal.pilesFixed, true);
  assert.equal(optLocal.obstaclesFixed, true);
  assert.equal(optRebar.anchorsFixed, true);
  assert.equal(optRebar.pilesFixed, true);
  assert.equal(optRebar.obstaclesFixed, true);

  for (const opt of analysis.options) {
    assert.equal(opt.metrics.afterClashes, 0, `${opt.title} 適用後の干渉が0件になること`);
    assert.ok(opt.thinkPoints.length >= 2, `${opt.title} に設計確認ポイントが2件以上あること`);
    assert.ok(opt.merits.length >= 2, `${opt.title} にメリットが2件以上あること`);
    assert.ok(opt.stabStatus && typeof opt.stabStatus.label === 'string', `${opt.title} に実測 stabStatus があること`);
    assert.ok(Number.isFinite(opt.metrics.costDiffYen), `${opt.title} の工費差が有限数`);
  }

  // 方針2（施工性）は最小純あきが改善すること
  assert.ok(
    optRebar.metrics.clearAfterMm > optRebar.metrics.clearBeforeMm,
    `方針2で最小純あきが改善 (${optRebar.metrics.clearBeforeMm} -> ${optRebar.metrics.clearAfterMm})`
  );
  // 方針3は躯体寸法変更により連動再配置（支承/杭等）を正直に警告すること
  assert.ok(optGeom.metrics.concreteM3After > optGeom.metrics.concreteM3Before, '方針3は躯体増厚が反映されること');
  assert.ok(
    optGeom.thinkPoints.some((t) => t.includes('再配置')),
    '方針3の寸法変更に伴う支承・杭再配置の注意喚起があること'
  );

  // ② anchor_clash / ③ congested / ④ wing_dense でも破綻せず矛盾文言が出ないこと
  for (const key of ['anchor_clash', 'congested', 'wing_dense']) {
    const res = analyzeClashRemediationOptions(PRESETS[key].params, DEFAULT_STABILITY_PARAMS);
    assert.ok(res.totalClashes > 0, `${key} で干渉検知`);
    assert.equal(res.options.length, 3, `${key} で3方針返却`);
    const [o1, o2, o3] = res.options;
    assert.equal(o1.anchorsFixed, true, `${key} 方針1 アンカー座標完全固定`);
    assert.equal(o2.anchorsFixed, true, `${key} 方針2 アンカー座標完全固定`);
    assert.ok(o2.sectionsAllOk, `${key} 方針2 常時/地震時とも全断面OK`);
    assert.ok(o3.metrics.clearAfterMm >= o3.metrics.clearBeforeMm - 0.1, `${key} 方針3 純あきが悪化しないこと`);
    assert.ok(!o2.whatChanges.includes('局部回避(0本)'), `${key} 方針2 に「局部回避(0本)」誤表記がないこと`);
  }

  // 極端高荷重地震時の congested でも断面不足 NG を「非悪化(good)」と誤表示しないこと
  const heavyStab = { ...DEFAULT_STABILITY_PARAMS, loadCase: 'seismic', kh: 0.30, Rd: 5000, waterRatio: 0.35 };
  const heavyRes = analyzeClashRemediationOptions(PRESETS.congested.params, heavyStab);
  const heavyOpt2 = heavyRes.options.find((o) => o.id === 'rebar_spec');
  if (!heavyOpt2.sectionsAllOk) {
    assert.equal(heavyOpt2.stabStatus.tone, 'ng', '高荷重で断面NGの場合は必ず ng トーンで警告すること');
  } else if (!heavyOpt2.asMaintained) {
    assert.equal(heavyOpt2.stabStatus.tone, 'warn', 'As合理化の場合は必ず warn トーンで正直表示すること');
  }

  // 上限寸法 (Bf=6500, ts=2100, Hs=2400) でも方針3がかかと縮小・全高増加で安定悪化を起こさないこと
  const edgeParams = { ...PRACTICAL_SCENARIO_PRESET.params, Bf: 6500, ts: 2100, Hs: 2400 };
  const edgeRes = analyzeClashRemediationOptions(edgeParams, DEFAULT_STABILITY_PARAMS);
  const edgeOpt3 = edgeRes.options.find((o) => o.id === 'geom_margin');
  assert.equal(edgeOpt3.stabilityPreserved, true, '上限境界ケースでも方針3が安定非悪化を維持すること');

  // 干渉0件の標準・塩害モデルでもクラッシュせず安全に空配列を返すこと
  for (const pZero of [DEFAULT_PARAMS, PRESETS.salt_cover.params]) {
    const zeroRes = analyzeClashRemediationOptions(pZero, DEFAULT_STABILITY_PARAMS);
    assert.equal(zeroRes.totalClashes, 0);
    assert.equal(zeroRes.options.length, 0);
    assert.equal(zeroRes.manualGuides.length, 3);
  }
});

console.log('--------------------------------------------------------------------');
console.log(` 結果: ${passed} PASS / ${failed} FAIL (全 ${passed + failed} 件)`);
console.log('====================================================================');
if (failed > 0) process.exit(1);
