// ============================================================================
// ABUTMENT REBAR CAD — 独立 Node.js 自動検証テストスイート (verify_cad.mjs)
// 実行方法: node tests/verify_cad.mjs
// ============================================================================

import assert from 'node:assert/strict';
import {
  DEFAULT_PARAMS,
  REBAR_SPECS,
  ROLE_COLORS_DARK,
  ROLE_COLORS_LIGHT,
  DIA_COLORS_DARK,
  DIA_COLORS_LIGHT,
  ROLE_COLORS,
  DIA_COLORS,
  PRESETS,
  LAYERS,
  BUILD_STEPS,
  sanitizeParams,
  generateAbutmentModel,
  computeAutoResolvePatch,
  segmentToSegmentDistance3D,
} from '../viewer/rebar_engine.js';
import { generateDxfString, generateCsvString, DXF_LAYERS } from '../viewer/dxf_exporter.js';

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

/** 独立幾何チェッカー: 点 (x,y,z) が躯体コンクリート外形内（外気面から margin 以上内側）か判定 */
function isPointInConcreteWithMargin(x, y, z, g, margin) {
  const eps = 0.25;
  const m = margin - eps;
  if (z < -g.W * 0.5 + m || z > g.W * 0.5 - m) return false;

  // 1. フーチング
  const inFooting =
    x >= m && x <= g.Bf - m &&
    y >= m && y <= g.tf - m;

  // 2. フーチング〜竪壁一体柱
  const inStemCol =
    x >= g.xStemFront + m && x <= g.xStemBack - m &&
    y >= m && y <= g.ySeat - m;

  // 3. フーチング〜竪壁〜胸壁一体柱
  const inParapetCol =
    x >= g.xParapetFront + m && x <= g.xParapetBack - m &&
    y >= m && y <= g.H - m;

  // 3b. 竪壁と胸壁の L 字入隅コーナー内領域（外気境界からユークリッド距離 >= m）
  const inParapetCorner =
    x >= g.xParapetFront && x <= g.xParapetBack - m &&
    y >= m && y <= g.ySeat &&
    Math.hypot(x - g.xParapetFront, g.ySeat - y) >= m;

  // 4. 左右片持ち三角形ウイング（上辺水平 y<=H-m、斜め下縁法線距離>=m の厳密判定）
  let inWing = false;
  if (g.Lw > 0) {
    const botSlope = (g.yWingTipBot - g.yWingRootBot) / g.Lw;
    const botSlopeSec = Math.hypot(1, botSlope);
    const inLeftZ = z >= -g.W * 0.5 + m && z <= -g.W * 0.5 + g.tw - m;
    const inRightZ = z >= g.W * 0.5 - g.tw + m && z <= g.W * 0.5 - m;
    if (inLeftZ || inRightZ) {
      if (x >= g.xStemBack - eps && x <= g.xStemBack + g.Lw - m) {
        const yBotAllow = g.yWingRootBot + botSlope * Math.max(0, x - g.xStemBack) + m * botSlopeSec;
        if (y >= yBotAllow - eps && y <= g.yWingTop - m + eps) {
          inWing = true;
        }
      }
      if (x >= g.xParapetFront + m && x <= g.xStemBack + eps) {
        if (y >= g.yWingRootBot + m && y <= g.H - m) {
          inWing = true;
        }
      }
    }
  }

  // 5. 支承座（下面 ySeat は竪壁と一体、天端と側面 4 面は外気面）
  let inPedestal = false;
  for (const ped of g.pedestals) {
    if (
      x >= ped.cx - ped.lenX * 0.5 + m &&
      x <= ped.cx + ped.lenX * 0.5 - m &&
      z >= ped.cz - ped.widZ * 0.5 + m &&
      z <= ped.cz + ped.widZ * 0.5 - m &&
      y >= g.ySeat - 5 &&
      y <= g.yPedTop - m
    ) {
      inPedestal = true;
      break;
    }
  }

  return inFooting || inStemCol || inParapetCol || inParapetCorner || inWing || inPedestal;
}

/** モデルの全鉄筋（各線分 5 分割サンプリング）のコンクリート内包＋純かぶり厳密検証 */
function assertAllBarsInsideConcrete(model, label = '') {
  const { geom: g, params: p, bars } = model;
  assert.ok(bars.length > 50, `${label}: 鉄筋本数が少なすぎる (${bars.length})`);

  for (const bar of bars) {
    assert.ok(bar.pts.length >= 2, `${label} ${bar.id}: 頂点数不足`);
    assert.ok(Number.isFinite(bar.lengthMm) && bar.lengthMm > 0, `${label} ${bar.id}: 長さ異常 ${bar.lengthMm}`);
    assert.ok(Number.isFinite(bar.weightKg) && bar.weightKg > 0, `${label} ${bar.id}: 質量異常 ${bar.weightKg}`);
    assert.ok(typeof bar.shortName === 'string' && bar.shortName.length > 0 && bar.shortName.length <= 11, `${label} ${bar.id}: shortName 異常 "${bar.shortName}"`);

    for (const pt of bar.pts) {
      assert.ok(pt.every(Number.isFinite), `${label} ${bar.id}: NaN/Infinity 座標`);
    }

    if (bar.isAnchor) {
      const [ax, yBot, az] = bar.pts[0];
      const [ax2, yTop, az2] = bar.pts[1];
      assert.equal(ax, ax2);
      assert.equal(az, az2);
      assert.ok(Math.abs(yTop - (g.yPedTop + 120)) < 1, `${label} ${bar.id}: アンカー突出高さ不一致`);
      assert.ok(yBot >= g.tf && yBot < g.ySeat, `${label} ${bar.id}: アンカー埋込下端範囲外 (${yBot})`);
      assert.ok(ax > g.xStemFront && ax < g.xParapetFront, `${label} ${bar.id}: アンカーX位置範囲外`);
      assert.ok(Math.abs(az) < g.W * 0.5, `${label} ${bar.id}: アンカーZ位置範囲外`);
      continue;
    }

    const margin = p.cover + REBAR_SPECS[bar.dia].maxDia * 0.5;
    const SAMPLES = 4;
    for (let i = 1; i < bar.pts.length; i++) {
      const a = bar.pts[i - 1];
      const b = bar.pts[i];
      for (let s = 0; s <= SAMPLES; s++) {
        const t = s / SAMPLES;
        const x = a[0] + (b[0] - a[0]) * t;
        const y = a[1] + (b[1] - a[1]) * t;
        const z = a[2] + (b[2] - a[2]) * t;
        const ok = isPointInConcreteWithMargin(x, y, z, g, margin);
        assert.ok(
          ok,
          `${label} ${bar.id} (${bar.mark}/${bar.shapeType}) 点 [${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}] が純かぶり(${margin.toFixed(1)}mm)境界外`
        );
      }
    }
  }
}

/** 決定論的擬似乱数生成器 (Mulberry32) */
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** RFC 4180 簡易 CSV 行パーサ */
function parseCsvRow(line) {
  const cells = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQ = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ',') {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

console.log('====================================================================');
console.log(' ABUTMENT REBAR CAD 自動検証テストスイート');
console.log('====================================================================');

// ----------------------------------------------------------------------------
// 1. エクスポート契約 & 単一カラーソース & ハンチ単一仕様検証
// ----------------------------------------------------------------------------
test('1. エクスポート契約・正規カラー単一ソース・ハンチ単一仕様', () => {
  assert.equal(DEFAULT_PARAMS.W, 8000);
  assert.equal(DEFAULT_PARAMS.cover, 80);
  assert.equal(Object.keys(REBAR_SPECS).length, 8);
  assert.equal(REBAR_SPECS[29].unitWeight, 5.04);
  assert.equal(REBAR_SPECS[36].mark, 'M36');
  assert.equal(LAYERS.length, 9);
  assert.equal(BUILD_STEPS.length, 6);
  for (const key of ['standard', 'anchor_clash', 'congested', 'wing_dense', 'salt_cover']) {
    assert.ok(PRESETS[key], `プリセット ${key} が存在すること`);
  }

  // 正規カラー完全一致チェック
  assert.strictEqual(ROLE_COLORS, ROLE_COLORS_DARK);
  assert.strictEqual(DIA_COLORS, DIA_COLORS_DARK);
  assert.deepEqual(ROLE_COLORS_DARK, {
    footMain: '#38bdf8', stemBack: '#f87171', stemBack2: '#fb7185', stemFront: '#fb923c',
    dist: '#22d3ee', stirrup: '#34d399', parapet: '#c084fc', wing: '#fbbf24', bearing: '#f472b6', anchor: '#fde047',
  });
  assert.deepEqual(ROLE_COLORS_LIGHT, {
    footMain: '#2563eb', stemBack: '#dc2626', stemBack2: '#e11d48', stemFront: '#ea580c',
    dist: '#0891b2', stirrup: '#059669', parapet: '#7c3aed', wing: '#d97706', bearing: '#db2777', anchor: '#ca8a04',
  });
  assert.deepEqual(DIA_COLORS_DARK, {
    32: '#ef4444', 29: '#f97316', 25: '#3b82f6', 22: '#a855f7', 19: '#10b981', 16: '#06b6d4', 13: '#94a3b8', 36: '#fde047',
  });
  assert.deepEqual(DIA_COLORS_LIGHT, {
    32: '#b91c1c', 29: '#c2410c', 25: '#1d4ed8', 22: '#7e22ce', 19: '#047857', 16: '#0e7490', 13: '#475569', 36: '#a16207',
  });

  // LAYERS の color が ROLE_COLORS_DARK と完全一致
  const layById = Object.fromEntries(LAYERS.map((l) => [l.id, l]));
  assert.equal(layById.F_BOT.color, ROLE_COLORS_DARK.footMain);
  assert.equal(layById.F_TOP.color, ROLE_COLORS_DARK.footMain);
  assert.equal(layById.S_MAIN.color, ROLE_COLORS_DARK.stemBack);
  assert.equal(layById.S_DIST.color, ROLE_COLORS_DARK.dist);
  assert.equal(layById.PARAPET.color, ROLE_COLORS_DARK.parapet);
  assert.equal(layById.WING.color, ROLE_COLORS_DARK.wing);
  assert.equal(layById.BEARING.color, ROLE_COLORS_DARK.bearing);

  // 躯体ハンチ単一仕様チェック & 片持ち三角形ウイング幾何契約チェック
  const mStd = generateAbutmentModel(DEFAULT_PARAMS);
  assert.equal(mStd.geom.haunchSize, 80);
  assert.equal(mStd.geom.backHaunchSize, 0);
  assert.equal(mStd.geom.wingTipDepth, 400);
  assert.equal(mStd.geom.yWingTop, mStd.geom.H);
  assert.equal(mStd.geom.yWingTipBot, mStd.geom.H - 400);
  assert.equal(mStd.geom.yWingRootBot, 3550);
  assert.equal(mStd.geom.yWingBot, mStd.geom.yWingRootBot);
  assert.equal(mStd.geom.yWingTipTop, mStd.geom.H);

  // W1: 上段が最長・下にいくほど先端 X が短くなる逆三角形配筋検証
  const w1LeftOuter = mStd.bars.filter((b) => b.mark === 'W1' && b.pts[2][2] < -3800);
  assert.ok(w1LeftOuter.length >= 6);
  w1LeftOuter.sort((a, b) => b.pts[2][1] - a.pts[2][1]); // 高い順
  assert.ok(w1LeftOuter[0].pts[2][0] > w1LeftOuter[w1LeftOuter.length - 1].pts[2][0] + 1000, 'W1 は上段が最長で下段ほど短いこと');
  for (let i = 1; i < w1LeftOuter.length; i++) {
    assert.ok(w1LeftOuter[i].pts[2][0] <= w1LeftOuter[i - 1].pts[2][0] + 0.1, 'W1 先端 X が下にいくほど単調非増加');
  }

  // W2: 全本上端水平揃え・下端が先端側へ切り上がり検証
  const w2LeftOuter = mStd.bars.filter((b) => b.mark === 'W2' && b.pts[0][2] < -3800);
  assert.ok(w2LeftOuter.length >= 5);
  w2LeftOuter.sort((a, b) => a.pts[0][0] - b.pts[0][0]); // X 小→大
  const expW2Top = mStd.geom.H - mStd.params.cover - REBAR_SPECS[mStd.params.distDia].maxDia * 0.5;
  for (const b of w2LeftOuter) {
    assert.ok(Math.abs(b.pts[1][1] - expW2Top) < 0.2, 'W2 全本の上端が水平に揃うこと');
  }
  assert.ok(w2LeftOuter[w2LeftOuter.length - 1].pts[0][1] > w2LeftOuter[0].pts[0][1] + 1000, 'W2 下端が先端に向かって斜めに切り上がること');
});

// ----------------------------------------------------------------------------
// 2. 3D 線分最短距離アルゴリズム単体検証
// ----------------------------------------------------------------------------
test('2. 3D 線分最短距離アルゴリズム厳密検証 (交差/平行/ねじれ/端点/退化)', () => {
  const r1 = segmentToSegmentDistance3D([0, 0, 0], [100, 0, 0], [50, -50, 0], [50, 50, 0]);
  assert.ok(Math.abs(r1.dist) < 1e-6);
  const r2 = segmentToSegmentDistance3D([0, 0, 0], [100, 0, 0], [50, -50, 25], [50, 50, 25]);
  assert.ok(Math.abs(r2.dist - 25) < 1e-6);
  const r3 = segmentToSegmentDistance3D([0, 0, 0], [100, 0, 0], [20, 30, 40], [120, 30, 40]);
  assert.ok(Math.abs(r3.dist - 50) < 1e-6);
  const r4 = segmentToSegmentDistance3D([0, 0, 0], [10, 0, 0], [20, 0, 0], [30, 0, 0]);
  assert.ok(Math.abs(r4.dist - 10) < 1e-6);
  const r5 = segmentToSegmentDistance3D([1, 2, 3], [1, 2, 3], [4, 6, 3], [4, 6, 3]);
  assert.ok(Math.abs(r5.dist - 5) < 1e-6);
});

// ----------------------------------------------------------------------------
// 3. 全 5 プリセット検証（新マーク分離・ノイズ除去・自動回避含む）
// ----------------------------------------------------------------------------
test('3-1. プリセット standard: 全照査 OK・干渉 0 件・異形状分離 21 マーク（F5底版帯筋・S1s/S2s重ね継手 Ls=40d）', () => {
  const m = generateAbutmentModel(PRESETS.standard.params);
  assert.equal(m.clashes.length, 0, `standard 干渉が 0 件であること (実測: ${m.clashes.length})`);
  assert.equal(m.checks.overallOk, true);
  assert.equal(m.checks.clash.ok, true);
  assert.equal(m.checks.cover.ok, true);
  assert.equal(m.checks.spacing.ok, true);
  assert.equal(m.checks.spacing.vibratorOk, true);
  assert.equal(m.checks.ratio.ok, true);
  assert.ok(!/）\s*）/.test(m.checks.cover.summary), `二重閉じ括弧がないこと: ${m.checks.cover.summary}`);

  // 1段配筋なので S1c/S1cs 以外の 21 マークすべてが分離生成されていること
  const expected21 = [
    'F1', 'F2', 'F3', 'F4', 'F5',
    'S1s', 'S1a', 'S1b', 'S2s', 'S2', 'S3', 'S4a', 'S4b',
    'P1', 'P1h', 'P2', 'W1', 'W2', 'B1x', 'B1z', 'ANC',
  ];
  assert.equal(m.barList.length, 21);
  const marks = new Set(m.barList.map((b) => b.mark));
  for (const mk of expected21) {
    assert.ok(marks.has(mk), `分離マーク ${mk} が存在すること`);
  }
  assert.ok(!marks.has('S1c') && !marks.has('S1cs'), '1段配筋では S1c/S1cs が生成されないこと');

  // フーチング帯鉄筋 F5（つま先側・かかと側の双方に配置され、上下135°フック付4頂点）検証
  const f5Bars = m.bars.filter((b) => b.mark === 'F5');
  assert.ok(f5Bars.length >= 20, `フーチング帯鉄筋 F5 が十分に配置されていること (実測: ${f5Bars.length})`);
  assert.ok(f5Bars.some((b) => b.pts[1][0] < m.geom.xStemFront), 'つま先版に F5 が配置されていること');
  assert.ok(f5Bars.some((b) => b.pts[1][0] > m.geom.xStemBack), 'かかと版に F5 が配置されていること');
  assert.ok(f5Bars.every((b) => b.pts.length === 4 && b.step === 2), 'F5 が両端135°フック付・Step 2 であること');

  // 上下鉄筋の重ね継手長 Ls = 40d 厳密幾何検算（底版打継ぎ S1s×S1a/S1b, S2s×S2 ＆ 胸壁 P1 40d 定着）
  const reqStemLap = m.params.mainDia * 40;
  assert.equal(m.splice.stemBackLapMm, reqStemLap, `竪壁背面重ね継手長 Ls === 40d (${reqStemLap}mm)`);
  assert.equal(m.splice.stemFrontLapMm, reqStemLap, `竪壁前面重ね継手長 Ls === 40d (${reqStemLap}mm)`);
  const s1s0 = m.bars.find((b) => b.mark === 'S1s');
  const s1a0 = m.bars.find((b) => b.mark === 'S1a');
  assert.ok(s1s0 && s1a0);
  const actualLapS1 = s1s0.pts[s1s0.pts.length - 1][1] - s1a0.pts[0][1];
  assert.ok(Math.abs(actualLapS1 - reqStemLap) < 1e-6, `S1s-S1a 実ラップ長 ${actualLapS1}mm === ${reqStemLap}mm`);
  assert.equal(s1s0.step, 2, '差し筋 S1s は底版打設前 (Step 2)');
  assert.equal(s1a0.step, 3, '本体主筋 S1a は底版打設後 (Step 3)');

  const p10 = m.bars.find((b) => b.mark === 'P1');
  assert.ok(p10);
  const actualParapetEmbed = m.geom.ySeat - p10.pts[0][1];
  assert.equal(actualParapetEmbed, m.splice.parapetLapReqMm, `胸壁 P1 桁座下方定着長 === 40d (${m.splice.parapetLapReqMm}mm)`);

  // 各 barList 行が単一形状 & 簡潔な shortName を保持
  for (const row of m.barList) {
    assert.ok(!row.shapeType.includes('/'), `${row.mark} が異形状混在でないこと (${row.shapeType})`);
    assert.ok(typeof row.shortName === 'string' && row.shortName.length >= 3 && row.shortName.length <= 11, `${row.mark} shortName 異常: "${row.shortName}"`);
  }
});

test('3-2. プリセット anchor_clash: 支承アンカー干渉 >= 4 件（S2 & B1x）→ 自動回避で 0 件解消', () => {
  const m = generateAbutmentModel(PRESETS.anchor_clash.params);
  assert.ok(m.clashes.length >= 4, `anchor_clash 干渉 >= 4 件 (実測: ${m.clashes.length})`);
  assert.ok(m.clashes.every((c) => c.type === 'anchor'), 'anchor_clash の全干渉が支承アンカー由来であること');
  assert.ok(m.clashes.some((c) => c.barB.mark === 'S2'), 'ANC-S2 干渉が検知されること');
  assert.ok(m.clashes.some((c) => c.barB.mark === 'B1x'), 'ANC-B1x 干渉が検知されること');
  assert.equal(m.checks.overallOk, false);

  const patch = computeAutoResolvePatch(PRESETS.anchor_clash.params);
  assert.ok(Object.keys(patch).length > 0);
  const resolved = generateAbutmentModel({ ...PRESETS.anchor_clash.params, ...patch });
  assert.equal(resolved.clashes.length, 0, `自動回避後は干渉 0 件 (実測: ${resolved.clashes.length})`);
  assert.equal(resolved.checks.overallOk, true);
});

test('3-3. プリセット congested: 純あき不足 & バイブレーター不可 NG・ノイズ抑制 (<=4)・全 23 マーク', () => {
  const m = generateAbutmentModel(PRESETS.congested.params);
  assert.equal(m.checks.spacing.ok, false);
  assert.equal(m.checks.spacing.vibratorOk, false);
  assert.ok(m.checks.spacing.clearMm < m.checks.spacing.requiredMm);
  assert.ok(m.checks.spacing.clearMm < m.checks.spacing.vibratorMinMm);
  assert.ok(m.clashes.length <= 4, `congested は不要な帯状干渉なく <= 4 件 (実測: ${m.clashes.length})`);
  assert.equal(m.clashes.filter((c) => c.type === 'footing').length, 0, 'footPitch=100 整合により F3×S1s 干渉ゼロ');
  assert.equal(m.barList.length, 23, '2段配筋で F5・差し筋・S1c/S1cs 含む全 23 マークが生成されること');
  assert.equal(m.checks.overallOk, false);
});

test('3-4. プリセット wing_dense: 支承アンカー無関係干渉ゼロ・CL-01 が wing 隅角干渉・自動回避 0 件', () => {
  const m = generateAbutmentModel(PRESETS.wing_dense.params);
  assert.ok(m.clashes.length >= 2, `wing_dense 干渉 >= 2 件 (実測: ${m.clashes.length})`);
  assert.equal(m.clashes.filter((c) => c.type === 'anchor').length, 0, 'wing_dense に無関係な anchor 干渉が無いこと');
  assert.equal(m.clashes[0].id, 'CL-01');
  assert.equal(m.clashes[0].type, 'wing', `CL-01 の主役が wing 隅角干渉であること (実測: ${m.clashes[0].type})`);
  assert.ok(
    m.clashes.some((c) => c.type === 'wing' && (c.barB.mark === 'S1c' || c.barB.mark === 'S1cs')),
    'W1-S1c/S1cs 2段目主鉄筋干渉が検知されること'
  );
  assert.equal(m.checks.overallOk, false);

  const patch = computeAutoResolvePatch(PRESETS.wing_dense.params);
  const resolved = generateAbutmentModel({ ...PRESETS.wing_dense.params, ...patch });
  assert.equal(resolved.clashes.length, 0, 'wing_dense も自動回避で干渉 0 件');
});

test('3-5. プリセット salt_cover: 干渉 0 件 かつ 塩害環境かぶり不足 NG のみ (必要 90mm > 実際 60mm)', () => {
  const m = generateAbutmentModel(PRESETS.salt_cover.params);
  assert.equal(m.clashes.length, 0, `salt_cover は干渉ノイズ 0 件であること (実測: ${m.clashes.length})`);
  assert.equal(m.checks.cover.ok, false);
  assert.equal(m.checks.cover.requiredMm, 90);
  assert.equal(m.checks.cover.actualMm, 60);
  assert.equal(m.checks.spacing.ok, true);
  assert.equal(m.checks.ratio.ok, true);
  assert.equal(m.checks.overallOk, false);
  assert.ok(!/）\s*）/.test(m.checks.cover.summary), `二重閉じ括弧がないこと: ${m.checks.cover.summary}`);
});

// ----------------------------------------------------------------------------
// 4. フーチング上端筋 vs 竪壁主鉄筋の同 Z 座標衝突 & 誤検知防止検証
// ----------------------------------------------------------------------------
test('4. フーチング上端筋 vs 竪壁差し筋の同 Z 衝突検知 & 直交結束点の非誤検知', () => {
  const mFoot = generateAbutmentModel({ ...PRESETS.standard.params, footPitch: 100 });
  const footClashes = mFoot.clashes.filter((c) => c.type === 'footing');
  assert.ok(footClashes.length >= 4, `異ピッチで F3-S1s 衝突検知 >= 4 件 (実測: ${footClashes.length})`);
  assert.ok(
    footClashes.some((c) => c.barA.mark === 'F3' && (c.barB.mark === 'S1s' || c.barB.mark === 'S2s'))
  );

  const mStd = generateAbutmentModel(PRESETS.standard.params);
  assert.equal(mStd.clashes.length, 0);
});

// ----------------------------------------------------------------------------
// 5. コンクリート体積の独立解析検算（haunchSize=80, backHaunchSize=0 含む）
// ----------------------------------------------------------------------------
test('5. コンクリート体積の独立解析検算 (標準 / 高橋台 / 翼壁無 / 3基支承)', () => {
  const cases = [
    PRESETS.standard.params,
    PRESETS.congested.params,
    PRESETS.wing_dense.params,
    { ...DEFAULT_PARAMS, Lw: 0 },
    { ...DEFAULT_PARAMS, nBearings: 3, W: 10000 },
  ];

  for (const params of cases) {
    const m = generateAbutmentModel(params);
    const g = m.geom;
    const q = m.quantities;
    assert.equal(g.haunchSize, 80);
    assert.equal(g.backHaunchSize, 0);

    const expFoot = (g.Bf * g.tf * g.W) / 1e9;
    const expStem = (g.ts * g.Hs * g.W) / 1e9;
    const expPara = ((g.tp * g.Hp + 0.5 * g.haunchSize * g.haunchSize) * g.W) / 1e9;
    const expWing = g.Lw > 0
      ? (2 * g.tw * 0.5 * ((g.H - g.yWingRootBot) + (g.H - g.yWingTipBot)) * g.Lw) / 1e9
      : 0;
    const expPed = (g.pedestals.length * g.pedLenX * g.pedWidZ * g.Hped) / 1e9;
    const expTot = expFoot + expStem + expPara + expWing + expPed;

    assert.ok(Math.abs(q.footingVolM3 - expFoot) < 0.015);
    assert.ok(Math.abs(q.stemVolM3 - expStem) < 0.015);
    assert.ok(Math.abs(q.parapetVolM3 - expPara) < 0.015);
    assert.ok(Math.abs(q.wingVolM3 - expWing) < 0.015);
    assert.ok(Math.abs(q.pedestalVolM3 - expPed) < 0.005);
    assert.ok(Math.abs(q.concreteVolM3 - expTot) < 0.02);
  }
});

// ----------------------------------------------------------------------------
// 6. 鉄筋質量・延長・本数・加工帳の独立検算
// ----------------------------------------------------------------------------
test('6. 鉄筋質量・延長・本数・径別集計・加工帳の完全整合検算', () => {
  for (const key of Object.keys(PRESETS)) {
    const m = generateAbutmentModel(PRESETS[key].params);
    let sumCount = 0;
    let sumLenMm = 0;
    let sumWeightKg = 0;
    let anchorCount = 0;

    for (const bar of m.bars) {
      let polyLen = 0;
      for (let i = 1; i < bar.pts.length; i++) {
        const dx = bar.pts[i][0] - bar.pts[i - 1][0];
        const dy = bar.pts[i][1] - bar.pts[i - 1][1];
        const dz = bar.pts[i][2] - bar.pts[i - 1][2];
        polyLen += Math.hypot(dx, dy, dz);
      }
      assert.ok(Math.abs(bar.lengthMm - polyLen) < 0.2, `${bar.id} ポリライン長不一致`);
      const expW = (bar.lengthMm / 1000) * REBAR_SPECS[bar.dia].unitWeight;
      assert.ok(Math.abs(bar.weightKg - expW) < 0.005, `${bar.id} 質量不一致`);

      if (bar.isAnchor) {
        anchorCount++;
      } else {
        sumCount++;
        sumLenMm += bar.lengthMm;
        sumWeightKg += bar.weightKg;
      }
    }

    assert.equal(m.quantities.rebarCount, sumCount);
    assert.equal(m.checks.ratio.anchorCount, anchorCount);
    assert.equal(anchorCount, m.params.nBearings * 4);
    assert.ok(Math.abs(m.quantities.rebarTotalLenM - sumLenMm / 1000) < 0.05);
    assert.ok(Math.abs(m.quantities.rebarWeightKg - sumWeightKg) < 0.5);
    assert.ok(Math.abs(m.quantities.rebarWeightTon - sumWeightKg / 1000) < 0.005);

    const byDiaCount = m.quantities.byDia.reduce((s, d) => s + d.count, 0);
    const byDiaWeight = m.quantities.byDia.reduce((s, d) => s + d.totalWeightKg, 0);
    assert.equal(byDiaCount, sumCount);
    assert.ok(Math.abs(byDiaWeight - m.quantities.rebarWeightKg) < 1.0);

    const blRebar = m.barList.filter((b) => !b.isAnchor);
    assert.equal(blRebar.reduce((s, b) => s + b.count, 0), sumCount);
    assert.ok(Math.abs(blRebar.reduce((s, b) => s + b.totalWeightKg, 0) - m.quantities.rebarWeightKg) < 1.5);
  }
});

// ----------------------------------------------------------------------------
// 7. 全鉄筋のコンクリート外形内・純かぶり厳密内包検証
// ----------------------------------------------------------------------------
test('7. 全 5 プリセット＋極端境界ケースで全鉄筋が純かぶり内コンクリートに完全収容', () => {
  for (const [key, preset] of Object.entries(PRESETS)) {
    assertAllBarsInsideConcrete(generateAbutmentModel(preset.params), `preset:${key}`);
  }
  const extremes = [
    { W: 5000, Bf: 3200, Btoe: 600, tf: 800, ts: 900, Hs: 2400, Hp: 1000, tp: 350, Lw: 0, tw: 300, cover: 120, mainDia: 32, footDia: 32, distDia: 19, wingDia: 25, mainLayers: 2, nBearings: 3 },
    { W: 5000, Bf: 3200, Btoe: 600, tf: 800, ts: 900, Hs: 2400, Hp: 1000, tp: 350, Lw: 4000, tw: 300, cover: 120, mainDia: 32, footDia: 32, distDia: 19, wingDia: 25, mainLayers: 2, nBearings: 3 },
    { W: 12000, Bf: 6500, Btoe: 2200, tf: 1800, ts: 2200, Hs: 6000, Hp: 2600, tp: 800, Lw: 4000, tw: 700, cover: 50, mainDia: 19, footDia: 19, distDia: 13, wingDia: 16, mainLayers: 2, nBearings: 3 },
  ];
  extremes.forEach((p, i) => assertAllBarsInsideConcrete(generateAbutmentModel(p), `extreme:${i}`));
});

// ----------------------------------------------------------------------------
// 8. DXF R12 (AC1009) 構造・全バーリスト出力・3基支承表記・EOF 検証
// ----------------------------------------------------------------------------
test('8. DXF R12 (AC1009) 構造・ペア整合・純ASCII・全19マーク表収録・3基支承ピッチ・EOF 検証', () => {
  const testModels = [
    { key: 'standard', model: generateAbutmentModel(PRESETS.standard.params) },
    { key: 'anchor_clash', model: generateAbutmentModel(PRESETS.anchor_clash.params) },
    { key: 'congested_19marks', model: generateAbutmentModel(PRESETS.congested.params) },
    { key: 'bearing3', model: generateAbutmentModel({ ...DEFAULT_PARAMS, nBearings: 3, W: 10000 }) },
  ];

  for (const { key, model: m } of testModels) {
    const dxf = generateDxfString(m);

    assert.ok(!/[^\x0A\x0D\x20-\x7E]/.test(dxf), `${key}: DXF に非 ASCII 文字が混入`);
    assert.ok(!/NaN|Infinity|undefined/.test(dxf), `${key}: DXF に NaN/Infinity/undefined が混入`);
    assert.ok(dxf.endsWith('\r\n'), `${key}: DXF は CRLF 終端`);

    const lines = dxf.slice(0, -2).split('\r\n');
    assert.equal(lines.length % 2, 0, `${key}: DXF ペア行数が偶数 (${lines.length})`);

    const pairs = [];
    for (let i = 0; i < lines.length; i += 2) {
      const codeStr = lines[i].trim();
      assert.ok(/^-?\d+$/.test(codeStr), `${key}: 行 ${i + 1} のグループコードが整数でない ("${lines[i]}")`);
      pairs.push([Number(codeStr), lines[i + 1]]);
    }

    assert.deepEqual(pairs[pairs.length - 1], [0, 'EOF'], `${key}: 末尾が 0 / EOF`);

    const sections = [];
    let acadVer = null;
    const definedLayers = new Set();
    const definedLtypes = new Set();
    const entityCounts = {};
    const usedLayers = new Set();
    const textValues = new Set();

    for (let i = 0; i < pairs.length; i++) {
      const [c, v] = pairs[i];
      if (c === 0 && v === 'SECTION' && pairs[i + 1]?.[0] === 2) sections.push(pairs[i + 1][1]);
      if (c === 9 && v === '$ACADVER' && pairs[i + 1]?.[0] === 1) acadVer = pairs[i + 1][1];
      if (c === 0 && v === 'LAYER' && pairs[i + 1]?.[0] === 2) definedLayers.add(pairs[i + 1][1]);
      if (c === 0 && v === 'LTYPE' && pairs[i + 1]?.[0] === 2) definedLtypes.add(pairs[i + 1][1]);
      if (c === 0 && ['LINE', 'CIRCLE', 'TEXT', 'SOLID'].includes(v)) {
        entityCounts[v] = (entityCounts[v] || 0) + 1;
        if (pairs[i + 1]?.[0] === 8) usedLayers.add(pairs[i + 1][1]);
      }
      if (c === 1) textValues.add(v);
    }

    assert.equal(acadVer, 'AC1009');
    assert.deepEqual(sections, ['HEADER', 'TABLES', 'ENTITIES']);
    assert.equal(definedLayers.size, 12, 'DXF_LAYERS 全 12 レイヤーが定義済み');
    assert.ok(definedLtypes.has('CONTINUOUS') && definedLtypes.has('DASHED') && definedLtypes.has('CENTER'));
    for (const lay of DXF_LAYERS) assert.ok(definedLayers.has(lay.name));
    for (const uLay of usedLayers) assert.ok(definedLayers.has(uLay));

    assert.ok(entityCounts.LINE > 150);
    assert.ok(entityCounts.CIRCLE > 20);
    assert.ok(entityCounts.TEXT > 40);
    assert.ok(entityCounts.SOLID > 20);

    // バーリスト全マーク（打ち切りゼロ）が DXF 表の TEXT として全件収録されていること！
    for (const b of m.barList) {
      assert.ok(textValues.has(b.mark), `${key}: DXF バーリスト表にマーク "${b.mark}" が収録されていること`);
    }

    for (const token of ['ABUTMENT REBAR CAD', 'SECTION A-A', 'FRONT VIEW', 'PLAN VIEW', 'STUDY MODEL', 'CONC=', 'REBAR=']) {
      assert.ok(dxf.includes(token), `${key}: DXF に "${token}" が含まれること`);
    }
    if (key === 'anchor_clash') {
      assert.ok(usedLayers.has('CLASH'));
    }
    if (key === 'bearing3') {
      assert.ok(dxf.includes('BEARING TOTAL=6400'), '3基支承の総スパン表記が含まれること');
      assert.ok(textValues.has('3200'), '3基支承の隣接支承ピッチ 3200 が含まれること');
    }
  }
});

// ----------------------------------------------------------------------------
// 9. BOM 付 UTF-8 CSV 検証（全行 11 列厳密整合＆単位分離）
// ----------------------------------------------------------------------------
test('9. BOM 付 UTF-8 CSV 加工帳（全行 11 列整合・全マーク・単位分離サマリー）検証', () => {
  const m = generateAbutmentModel(PRESETS.congested.params);
  const csv = generateCsvString(m);

  assert.equal(csv.charCodeAt(0), 0xfeff, '先頭が UTF-8 BOM (\\uFEFF)');
  assert.ok(!/NaN|Infinity|undefined/.test(csv));

  const lines = csv.slice(1).trim().split('\r\n');
  assert.equal(
    lines[0],
    '記号,名称,レイヤー,施工ステップ,鉄筋径,形状,本数,加工長(mm),総延長(m),単位質量(kg/m),総質量(kg)'
  );

  // 全行厳密 11 列チェック
  for (let i = 0; i < lines.length; i++) {
    const cols = parseCsvRow(lines[i]);
    assert.equal(cols.length, 11, `CSV 行 ${i + 1} が 11 列であること (実測: ${cols.length})`);
  }

  // 全 19 マークが明細行に存在
  for (const item of m.barList) {
    assert.ok(lines.some((l) => l.startsWith(`${item.mark},`)), `CSV にマーク ${item.mark} が存在`);
  }

  // サマリー行の単位整合確認（コンクリート量・単位鉄筋量の「総質量(kg)」列 [10] は '-'）
  const sumRow = parseCsvRow(lines.find((l) => l.startsWith('合計(鉄筋),')));
  assert.equal(sumRow[6], String(m.quantities.rebarCount));
  assert.equal(sumRow[8], m.quantities.rebarTotalLenM.toFixed(2));
  assert.equal(sumRow[10], m.quantities.rebarWeightKg.toFixed(1));

  const concRow = parseCsvRow(lines.find((l) => l.startsWith('コンクリート量,')));
  assert.equal(concRow[5], 'm3');
  assert.equal(concRow[6], m.quantities.concreteVolM3.toFixed(2));
  assert.equal(concRow[10], '-', 'コンクリート量行の総質量(kg)列は混在させない');

  const ratioRow = parseCsvRow(lines.find((l) => l.startsWith('単位鉄筋量(鉄筋比),')));
  assert.equal(ratioRow[5], 'kg/m3');
  assert.equal(ratioRow[6], m.quantities.rebarRatioKgM3.toFixed(1));
  assert.equal(ratioRow[10], '-', '単位鉄筋量行の総質量(kg)列は混在させない');
});

// ----------------------------------------------------------------------------
// 10. 異常値サニタイズ & 354 パターン境界値格子＋ランダム総当たりテスト
// ----------------------------------------------------------------------------
test('10-1. sanitizeParams 異常値耐性 (NaN / Infinity / 範囲外 / 幾何違反)', () => {
  const badInputs = [
    null,
    undefined,
    {},
    { W: NaN, Bf: Infinity, Btoe: -500, tf: 'abc', ts: 99999, tp: 99999, tw: 99999, cover: -10, mainDia: 999 },
    { Bf: 3200, Btoe: 2200, ts: 2200, tp: 800, W: 5000, tw: 700 },
  ];
  for (const raw of badInputs) {
    const s = sanitizeParams(raw);
    const STRING_KEYS = new Set(['envType', 'foundationType']);
    const BOOL_KEYS = new Set(['unseatingBox', 'drainPipes', 'avoidObstacles']);
    for (const [k, v] of Object.entries(s)) {
      if (STRING_KEYS.has(k)) {
        assert.equal(typeof v, 'string', `sanitizeParams(${k}) が文字列: ${v}`);
      } else if (BOOL_KEYS.has(k)) {
        assert.equal(typeof v, 'boolean', `sanitizeParams(${k}) が真偽値: ${v}`);
      } else {
        assert.ok(Number.isFinite(v), `sanitizeParams(${k}) が有限数: ${v}`);
      }
    }
    assert.ok(s.Btoe + s.ts <= s.Bf - 400);
    assert.ok(s.tp <= s.ts - 550);
    assert.ok(s.tw <= s.W * 0.15 + 1e-6);
    const m = generateAbutmentModel(s);
    assert.ok(m.quantities.concreteVolM3 > 0 && m.quantities.rebarWeightKg > 0);
  }
});

test('10-2. 354 パターン境界値格子＋決定論的ランダム総当たり (NaN/例外ゼロ・全鉄筋内包)', () => {
  const rng = makeRng(20261123);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const randRange = (min, max) => min + rng() * (max - min);

  const cases = [];
  for (const W of [5000, 8000, 12000]) {
    for (const Lw of [0, 2200, 4000]) {
      for (const cover of [50, 80, 120]) {
        for (const mainLayers of [1, 2]) {
          cases.push({
            W,
            Bf: W === 5000 ? 3200 : 5200,
            Btoe: W === 5000 ? 600 : 1400,
            tf: cover === 120 ? 800 : 1200,
            ts: cover === 120 ? 900 : 1500,
            Hs: 3000,
            Hp: 1400,
            tp: 400,
            Lw,
            tw: cover === 120 ? 300 : 500,
            nBearings: W >= 8000 ? 3 : 2,
            cover,
            mainDia: mainLayers === 2 ? 32 : 25,
            mainPitch: mainLayers === 2 ? 125 : 175,
            mainLayers,
            footDia: 25,
            footPitch: 150,
            distDia: 16,
            distPitch: 200,
            wingDia: 22,
            anchorShiftZ: cover === 120 ? 120 : -60,
            envType: cover === 50 ? 'coastal' : 'normal',
            aggregateMax: 25,
          });
        }
      }
    }
  }

  while (cases.length < 354) {
    cases.push({
      W: randRange(4500, 13000),
      Bf: randRange(3000, 7000),
      Btoe: randRange(500, 2400),
      tf: randRange(750, 1900),
      ts: randRange(850, 2300),
      Hs: randRange(2300, 6200),
      Hp: randRange(950, 2700),
      tp: randRange(300, 850),
      Lw: rng() < 0.15 ? 0 : randRange(0, 4200),
      tw: randRange(280, 750),
      nBearings: pick([2, 3]),
      cover: randRange(45, 125),
      mainDia: pick([19, 22, 25, 29, 32]),
      mainPitch: pick([100, 125, 150, 175, 200, 225, 250]),
      mainLayers: pick([1, 2]),
      cutoffRatio: randRange(0.4, 1.0),
      footDia: pick([19, 22, 25, 29, 32]),
      footPitch: pick([100, 125, 150, 175, 200, 225, 250]),
      distDia: pick([13, 16, 19]),
      distPitch: pick([125, 150, 175, 200, 250, 300]),
      wingDia: pick([16, 19, 22, 25]),
      anchorShiftZ: randRange(-120, 120),
      envType: pick(['normal', 'coastal']),
      aggregateMax: pick([20, 25, 40]),
    });
  }

  for (let i = 0; i < cases.length; i++) {
    const m = generateAbutmentModel(cases[i]);
    assert.ok(Number.isFinite(m.quantities.concreteVolM3) && m.quantities.concreteVolM3 > 10);
    assert.ok(Number.isFinite(m.quantities.rebarWeightKg) && m.quantities.rebarWeightKg > 100);
    assert.ok(Number.isFinite(m.quantities.rebarRatioKgM3) && m.quantities.rebarRatioKgM3 > 5);
    assertAllBarsInsideConcrete(m, `fuzz#${i}`);

    if (i % 30 === 0) {
      const dxf = generateDxfString(m);
      assert.ok(dxf.endsWith('0\r\nEOF\r\n') && !/NaN|Infinity|undefined/.test(dxf));
      assert.ok(!/[^\x0A\x0D\x20-\x7E]/.test(dxf));
      const csv = generateCsvString(m);
      assert.ok(csv.startsWith('\uFEFF') && !/NaN|Infinity|undefined/.test(csv));
    }
  }
  console.log(`         -> 検証完了パターン数: ${cases.length} パターン（全鉄筋純かぶり境界・DXF/CSV 異常ゼロ）`);
});

console.log('====================================================================');
console.log(` 結果: PASS ${passed} / FAIL ${failed} (計 ${passed + failed} テスト)`);
console.log('====================================================================');

if (failed > 0) {
  process.exit(1);
}
