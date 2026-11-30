// ============================================================================
// ABUTMENT REBAR CAD — 逆T式橋台 3Dパラメトリック配筋エンジン
// ----------------------------------------------------------------------------
// 座標系（すべて mm 単位、3D描画側で /1000 して m 変換）:
//   X: 橋軸方向 (0 = つま先先端, +X = 背面/盛土側)
//   Y: 鉛直方向 (0 = フーチング底面, +Y = 上向き)
//   Z: 橋軸直角方向 (0 = 橋台幅中心, -W/2..+W/2)
// 注記: 本モジュールは学習・概略検討用の簡易モデル生成エンジンであり、
//       実務設計・施工図の最終照査用ではありません。
// ============================================================================

/** デフォルト設計パラメータ [mm] */
export const DEFAULT_PARAMS = {
  // 躯体寸法 [mm]
  W: 8000,            // 橋台幅 (5000..12000, step 500)
  Bf: 4500,           // フーチング幅 (3200..6500, step 100)
  Btoe: 1200,         // つま先長 (600..2200, step 100)
  tf: 1100,           // フーチング厚 (800..1800, step 100)
  ts: 1550,           // 竪壁厚 (900..2200, step 50)
  Hs: 3800,           // 竪壁高 (2400..6000, step 100)
  Hp: 1600,           // 胸壁高 (1000..2600, step 100)
  tp: 500,            // 胸壁厚 (350..800, step 50)
  Lw: 2200,           // 翼壁長 (0..4000, step 100)
  tw: 450,            // 翼壁厚 (300..700, step 50)
  nBearings: 2,       // 支承基数 (2 | 3)

  // 配筋仕様 [mm]
  cover: 80,          // 純かぶり厚さ (50..120, step 5)
  mainDia: 29,        // 竪壁主鉄筋径 (19 | 22 | 25 | 29 | 32)
  mainPitch: 150,     // 竪壁主鉄筋ピッチ (100..250, step 25)
  mainLayers: 1,      // 竪壁背面主鉄筋段数 (1 | 2)
  cutoffRatio: 0.55,  // 竪壁背面主鉄筋の段落し比 (0.40..1.00, step 0.05)
  footDia: 25,        // フーチング主鉄筋径 (19 | 22 | 25 | 29 | 32)
  footPitch: 150,     // フーチング主鉄筋ピッチ (100..250, step 25)
  distDia: 16,        // 配力筋・帯鉄筋径 (13 | 16 | 19)
  distPitch: 200,     // 配力筋・帯鉄筋ピッチ (125..300, step 25)
  wingDia: 22,        // 翼壁主鉄筋径 (16 | 19 | 22 | 25)
  anchorShiftZ: 0,    // 支承アンカー Z 調整オフセット (-120..120, step 10)
  envType: 'normal',  // 'normal'(必要かぶり70mm) | 'coastal'(塩害90mm)
  aggregateMax: 25,   // 粗骨材最大寸法 (20 | 25 | 40)

  // 実務拡張：基礎形式（直接基礎 / 杭基礎）・3D障害物・鉄筋局部回避（デフォルトは既存完全互換）
  foundationType: 'spread', // 'spread'(直接基礎) | 'pile'(場所打ち杭基礎)
  pileDia: 1000,            // 杭径 [mm] (800 | 1000 | 1200)
  pileRowsX: 2,             // 杭 橋軸方向列数 (2 | 3)
  pileColsZ: 4,             // 杭 橋軸直角方向本数 (2..6)
  pileLength: 3000,         // 3D表示用杭長 [mm] (2000..5000)
  pileDesignLenM: 12,       // 数量計算用想定杭長 [m] (5..30)
  pileEmbed: 100,           // 杭頭コンクリート埋込長 [mm] (50..200)
  pileRebarEmbed: 850,      // 杭頭主鉄筋定着長 [mm] (600..1200)
  pileRebarDia: 22,         // 杭頭主鉄筋径 [mm] (19 | 22 | 25)
  pileRebarCount: 12,       // 杭1本あたり主鉄筋本数 (8 | 12 | 16)
  unseatingBox: false,      // 落橋防止装置 箱抜きボックス配置 ON/OFF
  drainPipes: false,        // 竪壁 水抜きパイプ (φ100) 配置 ON/OFF
  avoidObstacles: false,    // アンカー・杭・障害物固定のまま鉄筋側のみ局部回避（逃げ筋）
};

/** JIS 異形棒鋼・支承アンカー規格テーブル */
export const REBAR_SPECS = {
  13: { mark: 'D13', nomDia: 12.7, maxDia: 14.0, areaMm2: 126.7, unitWeight: 0.995, bendR: 40 },
  16: { mark: 'D16', nomDia: 15.9, maxDia: 17.5, areaMm2: 198.6, unitWeight: 1.56,  bendR: 50 },
  19: { mark: 'D19', nomDia: 19.1, maxDia: 21.0, areaMm2: 286.5, unitWeight: 2.25,  bendR: 60 },
  22: { mark: 'D22', nomDia: 22.2, maxDia: 25.0, areaMm2: 387.1, unitWeight: 3.04,  bendR: 70 },
  25: { mark: 'D25', nomDia: 25.4, maxDia: 28.0, areaMm2: 506.7, unitWeight: 3.98,  bendR: 80 },
  29: { mark: 'D29', nomDia: 28.6, maxDia: 32.0, areaMm2: 642.4, unitWeight: 5.04,  bendR: 90 },
  32: { mark: 'D32', nomDia: 31.8, maxDia: 35.0, areaMm2: 794.2, unitWeight: 6.23,  bendR: 100 },
  36: { mark: 'M36', nomDia: 36.0, maxDia: 36.0, areaMm2: 1017.9, unitWeight: 7.99, bendR: 0 }, // 支承アンカー
};

// ============================================================================
// 正規カラー定義（全モジュール共通の単一ソース）
// ============================================================================

/** 役割別鉄筋カラーパレット（暗色 CAD 背景用） */
export const ROLE_COLORS_DARK = {
  footMain:  '#38bdf8',
  stemBack:  '#f87171',
  stemBack2: '#fb7185',
  stemFront: '#fb923c',
  dist:      '#22d3ee',
  stirrup:   '#34d399',
  parapet:   '#c084fc',
  wing:      '#fbbf24',
  bearing:   '#f472b6',
  anchor:    '#fde047',
};

/** 役割別鉄筋カラーパレット（白紙印刷・明色背景用） */
export const ROLE_COLORS_LIGHT = {
  footMain:  '#2563eb',
  stemBack:  '#dc2626',
  stemBack2: '#e11d48',
  stemFront: '#ea580c',
  dist:      '#0891b2',
  stirrup:   '#059669',
  parapet:   '#7c3aed',
  wing:      '#d97706',
  bearing:   '#db2777',
  anchor:    '#ca8a04',
};

/** 鉄筋径別カラーパレット（暗色 CAD 背景用） */
export const DIA_COLORS_DARK = {
  32: '#ef4444',
  29: '#f97316',
  25: '#3b82f6',
  22: '#a855f7',
  19: '#10b981',
  16: '#06b6d4',
  13: '#94a3b8',
  36: '#fde047',
};

/** 鉄筋径別カラーパレット（白紙印刷・明色背景用） */
export const DIA_COLORS_LIGHT = {
  32: '#b91c1c',
  29: '#c2410c',
  25: '#1d4ed8',
  22: '#7e22ce',
  19: '#047857',
  16: '#0e7490',
  13: '#475569',
  36: '#a16207',
};

/** デフォルトカラーパレットエイリアス */
export const ROLE_COLORS = ROLE_COLORS_DARK;
export const DIA_COLORS = DIA_COLORS_DARK;

/** CAD レイヤー定義（全 9 レイヤー、color は ROLE_COLORS_DARK と完全一致） */
export const LAYERS = [
  { id: 'CONCRETE', name: '躯体コンクリート',   shortName: '躯体',     color: '#8aa0b8',                  dxfColor: 7,  visible: true },
  { id: 'F_BOT',    name: 'フーチング下端筋',   shortName: '底版下端', color: ROLE_COLORS_DARK.footMain,  dxfColor: 3,  visible: true },
  { id: 'F_TOP',    name: 'フーチング上端筋',   shortName: '底版上端', color: ROLE_COLORS_DARK.footMain,  dxfColor: 3,  visible: true },
  { id: 'S_MAIN',   name: '竪壁主鉄筋',         shortName: '竪壁主筋', color: ROLE_COLORS_DARK.stemBack,  dxfColor: 1,  visible: true },
  { id: 'S_DIST',   name: '竪壁配力・帯鉄筋',   shortName: '竪壁配力', color: ROLE_COLORS_DARK.dist,      dxfColor: 5,  visible: true },
  { id: 'PARAPET',  name: '胸壁・ハンチ筋',     shortName: '胸壁',     color: ROLE_COLORS_DARK.parapet,   dxfColor: 2,  visible: true },
  { id: 'WING',     name: '翼壁鉄筋',           shortName: '翼壁',     color: ROLE_COLORS_DARK.wing,      dxfColor: 6,  visible: true },
  { id: 'BEARING',  name: '支承座筋・アンカー', shortName: '支承座',   color: ROLE_COLORS_DARK.bearing,   dxfColor: 4,  visible: true },
  { id: 'CLASH',    name: '3D 干渉マーカー',    shortName: '干渉印',   color: '#ff2e63',                  dxfColor: 30, visible: true },
];

/** 組立ステップ（4D 施工順序：全 6 ステップ） */
export const BUILD_STEPS = [
  { step: 1, name: 'Step 1: フーチング下端配筋', shortName: '1:底版下端', layers: ['F_BOT'] },
  { step: 2, name: 'Step 2: フーチング上端・帯筋・竪壁差し筋', shortName: '2:底版上端/差筋', layers: ['F_TOP', 'S_MAIN'] },
  { step: 3, name: 'Step 3: 竪壁主鉄筋（重ね継手 Ls=40d）', shortName: '3:竪壁主筋', layers: ['S_MAIN'] },
  { step: 4, name: 'Step 4: 竪壁配力・水平帯鉄筋', shortName: '4:竪壁配力', layers: ['S_DIST'] },
  { step: 5, name: 'Step 5: 胸壁(40d定着)・翼壁配筋', shortName: '5:胸壁翼壁', layers: ['PARAPET', 'WING'] },
  { step: 6, name: 'Step 6: 支承座・アンカー設置', shortName: '6:支承座', layers: ['BEARING'] },
];

/** 学習・実務検討用 5 プリセット */
export const PRESETS = {
  standard: {
    id: 'standard',
    name: '① 標準逆T式橋台（適正配筋）',
    shortName: '① 標準適正',
    description: '干渉 0 件・かぶり OK・あき OK・鉄筋比 OK の標準的な逆T式橋台モデル。',
    params: { ...DEFAULT_PARAMS },
  },
  anchor_clash: {
    id: 'anchor_clash',
    name: '② 支承アンカー干渉（現場トラブル）',
    shortName: '② アンカー干渉',
    description: '支承アンカーボルトが竪壁前面主鉄筋・支承座補強筋に貫通干渉する事例。干渉対策ガイドで修正方針を比較・調整可能。',
    params: {
      ...DEFAULT_PARAMS,
      anchorShiftZ: 120,
    },
  },
  congested: {
    id: 'congested',
    name: '③ 高橋台・過密2段配筋（施工性NG）',
    shortName: '③ 過密2段NG',
    description: '高橋台に D32@100 の 2 段配筋を適用し、純あき不足・バイブレーター挿入不可となる事例。',
    params: {
      ...DEFAULT_PARAMS,
      Hs: 5200,
      Hp: 1800,
      Bf: 5600,
      tf: 1300,
      ts: 1600,
      mainDia: 32,
      mainPitch: 100,
      footPitch: 100,
      mainLayers: 2,
      distPitch: 125,
    },
  },
  wing_dense: {
    id: 'wing_dense',
    name: '④ 長大翼壁・隅角部過密',
    shortName: '④ 翼壁隅角干渉',
    description: '長大翼壁の水平定着筋が竪壁背面 1・2 段主鉄筋と隅角で貫通・過密干渉する事例。',
    params: {
      ...DEFAULT_PARAMS,
      W: 8500,
      Lw: 3400,
      tw: 450,
      wingDia: 25,
      mainPitch: 125,
      footPitch: 125,
      mainLayers: 2,
    },
  },
  salt_cover: {
    id: 'salt_cover',
    name: '⑤ 塩害環境・かぶり不足チェック',
    shortName: '⑤ 塩害かぶりNG',
    description: '塩害環境（必要純かぶり 90mm）に対し設定かぶり 60mm の不足を照査検知する事例。',
    params: {
      ...DEFAULT_PARAMS,
      envType: 'coastal',
      cover: 60,
    },
  },
};

/** 実務拡張シナリオ ⑦：杭基礎（杭頭鉄筋）＋落橋防止箱抜き・水抜きパイプ 3D 干渉検証 */
export const PRACTICAL_SCENARIO_PRESET = {
  id: 'pile_obstacle_clash',
  name: '⑦ 杭基礎＋箱抜き干渉（実務検証）',
  shortName: '⑦ 杭＋箱抜き干渉',
  description: '場所打ち杭(φ1000×8本)の杭頭鉄筋とフーチング筋、桁座の落橋防止箱抜き・水抜きパイプ・支承アンカーとの3D干渉を同時検知。アンカー・杭固定のまま鉄筋側だけの局部回避を検証できます。',
  params: {
    ...DEFAULT_PARAMS,
    foundationType: 'pile',
    pileDia: 1000,
    pileRowsX: 2,
    pileColsZ: 4,
    pileRebarEmbed: 850,
    pileRebarDia: 22,
    pileRebarCount: 12,
    unseatingBox: true,
    drainPipes: true,
    anchorShiftZ: 120,
    avoidObstacles: false,
  },
};

// ============================================================================
// 内部ユーティリティ関数
// ============================================================================

const ALLOWED_MAIN_DIAS = [19, 22, 25, 29, 32];
const ALLOWED_DIST_DIAS = [13, 16, 19];
const ALLOWED_WING_DIAS = [16, 19, 22, 25];
const ALLOWED_AGG = [20, 25, 40];
const ALLOWED_PILE_DIAS = [800, 1000, 1200];
const ALLOWED_PILE_REBAR_DIAS = [19, 22, 25];
const ALLOWED_PILE_REBAR_COUNTS = [8, 12, 16];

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

function nearestAllowed(val, allowed, fallback) {
  const n = toFinite(val, fallback);
  let best = allowed[0];
  let bestDiff = Math.abs(n - best);
  for (let i = 1; i < allowed.length; i++) {
    const d = Math.abs(n - allowed[i]);
    if (d < bestDiff) {
      bestDiff = d;
      best = allowed[i];
    }
  }
  return best;
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

function round3(v) {
  return Math.round(v * 1000) / 1000;
}

/** 鉄筋最大節径（安全側のかぶり・干渉判定に採用） */
function maxDia(dia) {
  return (REBAR_SPECS[dia] || REBAR_SPECS[16]).maxDia;
}

/** 鉄筋半径（最大節径の 1/2） */
function rad(dia) {
  return maxDia(dia) * 0.5;
}

/**
 * 入力パラメータを安全にサニタイズし、幾何学的整合性を保証する。
 * @param {Partial<typeof DEFAULT_PARAMS>} raw
 */
export function sanitizeParams(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};

  let W = snapToStep(toFinite(src.W, DEFAULT_PARAMS.W), 500, 5000, 12000);
  let Bf = snapToStep(toFinite(src.Bf, DEFAULT_PARAMS.Bf), 100, 3200, 6500);
  let Btoe = snapToStep(toFinite(src.Btoe, DEFAULT_PARAMS.Btoe), 100, 600, 2200);
  let tf = snapToStep(toFinite(src.tf, DEFAULT_PARAMS.tf), 100, 800, 1800);
  let ts = snapToStep(toFinite(src.ts, DEFAULT_PARAMS.ts), 50, 900, 2200);
  let Hs = snapToStep(toFinite(src.Hs, DEFAULT_PARAMS.Hs), 100, 2400, 6000);
  let Hp = snapToStep(toFinite(src.Hp, DEFAULT_PARAMS.Hp), 100, 1000, 2600);
  let tp = snapToStep(toFinite(src.tp, DEFAULT_PARAMS.tp), 50, 350, 800);
  let Lw = snapToStep(toFinite(src.Lw, DEFAULT_PARAMS.Lw), 100, 0, 4000);
  let tw = snapToStep(toFinite(src.tw, DEFAULT_PARAMS.tw), 50, 300, 700);
  const nBearings = toFinite(src.nBearings, DEFAULT_PARAMS.nBearings) >= 2.5 ? 3 : 2;

  // 幾何整合性制約 1: Btoe + ts <= Bf - 400（かかと最低 400mm 確保）
  if (Btoe + ts > Bf - 400) {
    const maxBtoe = Math.max(600, Bf - 400 - ts);
    Btoe = snapToStep(Math.min(Btoe, maxBtoe), 100, 600, 2200);
    if (Btoe + ts > Bf - 400) {
      const maxTs = Math.max(900, Bf - 400 - Btoe);
      ts = snapToStep(Math.min(ts, maxTs), 50, 900, 2200);
    }
    if (Btoe + ts > Bf - 400) {
      Bf = snapToStep(Btoe + ts + 400, 100, 3200, 6500);
    }
  }

  // 幾何整合性制約 2: tp <= ts - 550（桁座奥行最低 550mm 確保）
  if (tp > ts - 550) {
    tp = Math.floor((ts - 550) / 50) * 50;
    tp = clamp(tp, 350, 800);
  }

  // 幾何整合性制約 3: tw <= W * 0.15
  const maxTw = Math.floor((W * 0.15) / 50) * 50;
  if (tw > maxTw) {
    tw = clamp(maxTw, 300, 700);
  }

  const cover = snapToStep(toFinite(src.cover, DEFAULT_PARAMS.cover), 5, 50, 120);
  const mainDia = nearestAllowed(src.mainDia, ALLOWED_MAIN_DIAS, DEFAULT_PARAMS.mainDia);
  const mainPitch = snapToStep(toFinite(src.mainPitch, DEFAULT_PARAMS.mainPitch), 25, 100, 250);
  const mainLayers = toFinite(src.mainLayers, DEFAULT_PARAMS.mainLayers) >= 1.5 ? 2 : 1;
  const cutoffRatio = snapToStep(toFinite(src.cutoffRatio, DEFAULT_PARAMS.cutoffRatio), 0.05, 0.4, 1.0);
  const footDia = nearestAllowed(src.footDia, ALLOWED_MAIN_DIAS, DEFAULT_PARAMS.footDia);
  const footPitch = snapToStep(toFinite(src.footPitch, DEFAULT_PARAMS.footPitch), 25, 100, 250);
  const distDia = nearestAllowed(src.distDia, ALLOWED_DIST_DIAS, DEFAULT_PARAMS.distDia);
  const distPitch = snapToStep(toFinite(src.distPitch, DEFAULT_PARAMS.distPitch), 25, 125, 300);
  const wingDia = nearestAllowed(src.wingDia, ALLOWED_WING_DIAS, DEFAULT_PARAMS.wingDia);
  const anchorShiftZ = snapToStep(toFinite(src.anchorShiftZ, DEFAULT_PARAMS.anchorShiftZ), 10, -120, 120);
  const envType = src.envType === 'coastal' ? 'coastal' : 'normal';
  const aggregateMax = nearestAllowed(src.aggregateMax, ALLOWED_AGG, DEFAULT_PARAMS.aggregateMax);

  // 実務拡張：基礎形式（直接基礎 / 杭基礎）・3D障害物・鉄筋局部回避
  const foundationType = src.foundationType === 'pile' ? 'pile' : 'spread';
  const pileDia = nearestAllowed(src.pileDia, ALLOWED_PILE_DIAS, DEFAULT_PARAMS.pileDia);
  // 隣接杭同士が物理貫通しない上限へ安全クランプ（中心間隔 >= pileDia + 150）
  const maxRowsByBf = Bf >= (pileDia * 3 + 500) ? 3 : 2;
  const pileRowsX = Math.min(maxRowsByBf, toFinite(src.pileRowsX, DEFAULT_PARAMS.pileRowsX) >= 2.5 ? 3 : 2);
  const maxColsByW = Math.max(2, Math.min(6, Math.floor((W - pileDia * 0.8) / (pileDia + 150)) + 1));
  const pileColsZ = Math.round(clamp(toFinite(src.pileColsZ, DEFAULT_PARAMS.pileColsZ), 2, maxColsByW));
  const pileLength = snapToStep(toFinite(src.pileLength, DEFAULT_PARAMS.pileLength), 500, 2000, 5000);
  const pileDesignLenM = snapToStep(toFinite(src.pileDesignLenM, DEFAULT_PARAMS.pileDesignLenM), 1, 5, 30);
  const pileEmbed = snapToStep(toFinite(src.pileEmbed, DEFAULT_PARAMS.pileEmbed), 25, 50, 200);
  const pileRebarEmbed = snapToStep(toFinite(src.pileRebarEmbed, DEFAULT_PARAMS.pileRebarEmbed), 50, 600, 1200);
  const pileRebarDia = nearestAllowed(src.pileRebarDia, ALLOWED_PILE_REBAR_DIAS, DEFAULT_PARAMS.pileRebarDia);
  const pileRebarCount = nearestAllowed(src.pileRebarCount, ALLOWED_PILE_REBAR_COUNTS, DEFAULT_PARAMS.pileRebarCount);
  const unseatingBox = Boolean(src.unseatingBox);
  const drainPipes = Boolean(src.drainPipes);
  const avoidObstacles = Boolean(src.avoidObstacles);

  return {
    W, Bf, Btoe, tf, ts, Hs, Hp, tp, Lw, tw, nBearings,
    cover, mainDia, mainPitch, mainLayers, cutoffRatio,
    footDia, footPitch, distDia, distPitch, wingDia,
    anchorShiftZ, envType, aggregateMax,
    foundationType, pileDia, pileRowsX, pileColsZ,
    pileLength, pileDesignLenM, pileEmbed, pileRebarEmbed,
    pileRebarDia, pileRebarCount,
    unseatingBox, drainPipes, avoidObstacles,
  };
}

/** ポリライン総長 [mm] */
function polylineLengthMm(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0];
    const dy = pts[i][1] - pts[i - 1][1];
    const dz = pts[i][2] - pts[i - 1][2];
    len += Math.hypot(dx, dy, dz);
  }
  return len;
}

/** 中心基準の対称座標列: Z = k * pitch（|Z| <= zLimit） */
function symmetricGridCenter(zLimit, pitch) {
  const kMax = Math.floor((zLimit + 1e-6) / pitch);
  const res = [];
  for (let k = -kMax; k <= kMax; k++) {
    res.push({ k, z: round2(k * pitch) });
  }
  return res;
}

/** 半ピッチずらし対称座標列: Z = (k + 0.5) * pitch（|Z| <= zLimit） */
function symmetricGridHalf(zLimit, pitch) {
  const maxIdx = Math.floor((zLimit + 1e-6) / pitch - 0.5);
  const res = [];
  for (let k = -maxIdx - 1; k <= maxIdx; k++) {
    const z = (k + 0.5) * pitch;
    if (Math.abs(z) <= zLimit + 1e-6) {
      res.push({ k, z: round2(z) });
    }
  }
  return res;
}

/** 区間 [minV, maxV] に最大ピッチ pitch 以下で均等配置する座標列 */
function uniformRange(minV, maxV, pitch) {
  if (maxV < minV - 1e-6) return [];
  const span = maxV - minV;
  if (span < 1e-3) return [round2((minV + maxV) * 0.5)];
  const nSeg = Math.max(1, Math.ceil(span / pitch));
  const step = span / nSeg;
  const out = [];
  for (let i = 0; i <= nSeg; i++) {
    out.push(round2(minV + i * step));
  }
  return out;
}

// ============================================================================
// 躯体幾何構築
// ============================================================================

function buildGeometry(p) {
  const { W, Bf, Btoe, tf, ts, Hs, Hp, tp, Lw, tw, nBearings, anchorShiftZ } = p;
  const xStemFront = Btoe;
  const xStemBack = Btoe + ts;
  const Bheel = Bf - xStemBack;
  const xParapetFront = xStemBack - tp;
  const xParapetBack = xStemBack;
  const seatDepth = ts - tp;

  const ySeat = tf + Hs;
  const Hped = 250;
  const yPedTop = ySeat + Hped;
  const H = tf + Hs + Hp;

  // 片持ち三角形ウイング（上辺水平 yWingTop=H、先端縦端面 400mm、下辺が付け根から先端へ斜め切り上がり）
  const wingTipDepth = 400;
  const yWingTop = H;
  const yWingTipBot = H - wingTipDepth;
  const yWingRootBot = Math.round(
    Math.max(tf + 200, Math.min(ySeat - 400, H - Math.max(2200, Lw * 1.35))) / 50
  ) * 50;
  // 後方互換フィールド
  const yWingBot = yWingRootBot;
  const yWingTipTop = H;

  // 支承座寸法・位置
  const pedLenX = Math.min(700, Math.max(460, seatDepth - 220));
  const pedWidZ = 900;
  const xPedCenter = round2(
    Math.min(xParapetFront - 260, xStemFront + Math.max(380, seatDepth * 0.52))
  );
  const zCenters = nBearings === 3
    ? [round2(-W * 0.32), 0, round2(W * 0.32)]
    : [round2(-W * 0.28), round2(W * 0.28)];

  // 躯体ハンチ単一仕様: 桁座側胸壁入隅ハンチ = 80mm固定、背面ハンチ = 0mm
  const haunchSize = 80;
  const backHaunchSize = 0;

  const dxAnc = round2(Math.min(200, pedLenX * 0.32));
  const anchorEmbed = 700;
  const anchorProtrude = 120;

  const pedestals = zCenters.map((cz, idx) => {
    const pedId = `PED-${idx + 1}`;
    const anchors = [];
    let aIdx = 1;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        anchors.push({
          id: `${pedId}-A${aIdx++}`,
          x: round2(xPedCenter + sx * dxAnc),
          z: round2(cz + sz * 260 + anchorShiftZ),
          yBot: round2(yPedTop - anchorEmbed),
          yTop: round2(yPedTop + anchorProtrude),
          dia: 36,
        });
      }
    }
    return {
      id: pedId,
      cx: xPedCenter,
      cy: round2(ySeat + Hped * 0.5),
      cz,
      lenX: pedLenX,
      widZ: pedWidZ,
      h: Hped,
      anchors,
    };
  });

  // 場所打ち杭基礎ジオメトリ（foundationType === 'pile' のみ生成）
  const piles = [];
  if (p.foundationType === 'pile') {
    const xMargin = Math.min(Bf * 0.28, Math.max(p.pileDia * 0.65, 650));
    const xMinP = round2(xMargin);
    const xMaxP = round2(Math.max(xMinP + 600, Bf - xMargin));
    const xCols = p.pileRowsX === 3
      ? [xMinP, round2((xMinP + xMaxP) * 0.5), xMaxP]
      : [xMinP, xMaxP];

    const zMargin = Math.min(W * 0.22, Math.max(p.pileDia * 0.65, 700));
    const zSpan = Math.max(400, W * 0.5 - zMargin);
    const zList = [];
    if (p.pileColsZ <= 1) {
      zList.push(0);
    } else {
      for (let j = 0; j < p.pileColsZ; j++) {
        const ratio = j / (p.pileColsZ - 1);
        zList.push(round2(-zSpan + ratio * 2 * zSpan));
      }
    }

    const rPileBar = rad(p.pileRebarDia);
    const rebarCircleR = round2(Math.max(180, p.pileDia * 0.5 - 100));
    const rebarEmbedTopY = round2(
      Math.max(
        p.pileEmbed + 350,
        Math.min(tf - p.cover - rPileBar - 20, p.pileEmbed + p.pileRebarEmbed)
      )
    );

    for (let r = 0; r < xCols.length; r++) {
      for (let cIdx = 0; cIdx < zList.length; cIdx++) {
        piles.push({
          id: `P${r + 1}-${cIdx + 1}`,
          row: r + 1,
          col: cIdx + 1,
          cx: xCols[r],
          cz: zList[cIdx],
          dia: p.pileDia,
          radius: round2(p.pileDia * 0.5),
          yTop: p.pileEmbed,
          yBot: -p.pileLength,
          designLenM: p.pileDesignLenM,
          rebarCircleR,
          rebarEmbedTopY,
          rebarDia: p.pileRebarDia,
          rebarCount: p.pileRebarCount,
        });
      }
    }
  }

  // 3D 障害物（落橋防止 胸壁貫通シース孔＋背面定着箱抜き・竪壁水抜きパイプ等）
  const obstacles = [];
  if (p.unseatingBox) {
    // PCケーブル・鋼棒式落橋防止：胸壁（パラペット）を橋軸X方向に貫通するシース孔(φ150)＋背面側定着箱抜き
    const throughRadius = 75; // φ150mm シース貫通孔
    const throughCy = round2(ySeat + clamp(Math.round(Hp * 0.45), 320, Math.max(320, Hp - 320)));
    const boxDepthX = round2(clamp(Math.round(tp * 0.36), 140, Math.max(140, Math.min(200, tp - 140))));
    const boxLenY = round2(clamp(Math.round(Hp * 0.22), 240, Math.min(340, Math.max(240, Hp - 420))));
    const boxLenZ = 340;
    const boxMinX = round2(xParapetBack - boxDepthX);
    const boxMaxX = round2(xParapetBack + 15);
    const boxCx = round2((boxMinX + boxMaxX) * 0.5);
    const boxLenX = round2(boxMaxX - boxMinX);
    const throughXMin = round2(xParapetFront - 15);
    const throughXMax = round2(xParapetBack + 15);
    const throughCx = round2((throughXMin + throughXMax) * 0.5);
    const throughLenX = round2(throughXMax - throughXMin);

    const boxZs = nBearings === 3
      ? [round2(-W * 0.16), round2(W * 0.16)]
      : [round2(-W * 0.11), round2(W * 0.11)];

    boxZs.forEach((bz, idx) => {
      // ① 胸壁を橋軸(X)方向に完全貫通するシース孔
      obstacles.push({
        id: `OBS-U${idx + 1}`,
        code: 'OBS-U',
        category: 'unseating_through',
        kind: 'cylinder_x',
        name: '落橋防止 胸壁貫通孔(φ150)',
        shortName: '落防貫通孔',
        cx: throughCx,
        cy: throughCy,
        cz: bz,
        xMin: throughXMin,
        xMax: throughXMax,
        lenX: throughLenX,
        radius: throughRadius,
        minX: throughXMin,
        maxX: throughXMax,
        minY: round2(throughCy - throughRadius),
        maxY: round2(throughCy + throughRadius),
        minZ: round2(bz - throughRadius),
        maxZ: round2(bz + throughRadius),
      });
      // ② 胸壁背面（裏込め側）の支圧板・定着部箱抜き
      obstacles.push({
        id: `OBS-UB${idx + 1}`,
        code: 'OBS-U',
        category: 'unseating_box',
        kind: 'box',
        name: '落橋防止 背面定着箱抜き',
        shortName: '落防背面箱抜',
        cx: boxCx,
        cy: throughCy,
        cz: bz,
        lenX: boxLenX,
        lenY: boxLenY,
        lenZ: boxLenZ,
        minX: boxMinX,
        maxX: boxMaxX,
        minY: round2(throughCy - boxLenY * 0.5),
        maxY: round2(throughCy + boxLenY * 0.5),
        minZ: round2(bz - boxLenZ * 0.5),
        maxZ: round2(bz + boxLenZ * 0.5),
      });
    });
  }

  if (p.drainPipes) {
    const pipeRadius = 57; // VP100 外径 114mm
    const pipeCy = round2(tf + Math.min(820, Hs * 0.25));
    const pipeZs = [round2(-W * 0.25), 0, round2(W * 0.25)];
    pipeZs.forEach((pz, idx) => {
      obstacles.push({
        id: `OBS-D${idx + 1}`,
        code: 'OBS-D',
        category: 'drain_pipe',
        kind: 'cylinder_x',
        name: '水抜きパイプ(φ100)',
        shortName: '水抜管',
        cx: round2((xStemFront + xStemBack) * 0.5),
        cy: pipeCy,
        cz: pz,
        xMin: round2(xStemFront - 15),
        xMax: round2(xStemBack + 15),
        lenX: round2(ts + 30),
        radius: pipeRadius,
        minX: round2(xStemFront - 15),
        maxX: round2(xStemBack + 15),
        minY: round2(pipeCy - pipeRadius),
        maxY: round2(pipeCy + pipeRadius),
        minZ: round2(pz - pipeRadius),
        maxZ: round2(pz + pipeRadius),
      });
    });
  }

  return {
    W, Bf, Btoe, Bheel, tf, ts, Hs, Hp, tp, H, Lw, tw, seatDepth,
    xStemFront, xStemBack, xParapetFront, xParapetBack,
    ySeat, yPedTop,
    yWingTop, yWingRootBot, yWingTipBot, wingTipDepth,
    yWingBot, yWingTipTop,
    Hped, pedLenX, pedWidZ, haunchSize, backHaunchSize,
    pedestals,
    foundationType: p.foundationType,
    piles,
    obstacles,
  };
}

// ============================================================================
// 3D 全 19 マーク鉄筋ポリライン生成（異形状分離・shortName 付）
// ============================================================================

function buildBars(p, g) {
  const bars = [];
  const markCounters = {};

  function addBar({ mark, name, shortName, layer, step, role, dia, shapeType, pts, isAnchor = false, isPileBar = false, meta = null }) {
    markCounters[mark] = (markCounters[mark] || 0) + 1;
    const id = `${mark}-${String(markCounters[mark]).padStart(3, '0')}`;
    const cleanPts = pts.map(([x, y, z]) => [round2(x), round2(y), round2(z)]);
    const lengthMm = round1(polylineLengthMm(cleanPts));
    const spec = REBAR_SPECS[dia] || REBAR_SPECS[16];
    const weightKg = round3((lengthMm / 1000) * spec.unitWeight);
    const rec = {
      id, mark, name, shortName, layer, step, role, dia, shapeType,
      pts: cleanPts,
      lengthMm,
      weightKg,
      isAnchor,
      isPileBar,
    };
    if (meta) rec.meta = meta;
    bars.push(rec);
    return rec;
  }

  const c = p.cover;
  const rFoot = rad(p.footDia);
  const dFoot = maxDia(p.footDia);
  const rMain = rad(p.mainDia);
  const dMain = maxDia(p.mainDia);
  const rDist = rad(p.distDia);
  const dDist = maxDia(p.distDia);
  const rWing = rad(p.wingDia);
  const dWing = maxDia(p.wingDia);

  // --------------------------------------------------------------------------
  // Step 1 (基礎工): 場所打ち杭 杭頭定着鉄筋 (PH, PHt) — 杭基礎選択時のみ生成
  // --------------------------------------------------------------------------
  if (Array.isArray(g.piles) && g.piles.length > 0) {
    const rPileBar = rad(p.pileRebarDia);
    const hoopDia = 13;
    const rHoop = rad(hoopDia);
    const yPileBarBot = -Math.min(1000, Math.max(400, p.pileLength - 200));

    for (const pile of g.piles) {
      const nBars = pile.rebarCount;
      for (let i = 0; i < nBars; i++) {
        const theta = (2 * Math.PI * i) / nBars;
        const px = round2(pile.cx + pile.rebarCircleR * Math.cos(theta));
        const pz = round2(pile.cz + pile.rebarCircleR * Math.sin(theta));
        addBar({
          mark: 'PH',
          name: `杭頭定着主鉄筋（${pile.id}・定着長${Math.round(pile.rebarEmbedTopY - pile.yTop)}mm）`,
          shortName: '杭頭主鉄筋',
          layer: 'F_BOT',
          step: 1,
          role: 'footMain',
          dia: p.pileRebarDia,
          shapeType: 'STRAIGHT',
          pts: [
            [px, yPileBarBot, pz],
            [px, pile.rebarEmbedTopY, pz],
          ],
          isPileBar: true,
          meta: { pileId: pile.id },
        });
      }

      // PHt: 杭頭帯鉄筋（フーチング定着部 2 段フープ）
      const hoopR = round2(pile.rebarCircleR + rPileBar + rHoop + 2);
      const yHoop1 = round2(Math.max(c + 40, pile.yTop + 140));
      const yHoop2 = round2(Math.max(yHoop1 + 120, pile.rebarEmbedTopY - 120));
      const hoopYs = yHoop2 < pile.rebarEmbedTopY - 30 ? [yHoop1, yHoop2] : [yHoop1];
      const SEGS = 12;
      for (const hy of hoopYs) {
        const hoopPts = [];
        for (let s = 0; s <= SEGS; s++) {
          const th = (2 * Math.PI * s) / SEGS;
          hoopPts.push([
            round2(pile.cx + hoopR * Math.cos(th)),
            hy,
            round2(pile.cz + hoopR * Math.sin(th)),
          ]);
        }
        addBar({
          mark: 'PHt',
          name: '杭頭帯鉄筋（定着部フープ）',
          shortName: '杭頭帯鉄筋',
          layer: 'F_BOT',
          step: 1,
          role: 'stirrup',
          dia: hoopDia,
          shapeType: 'CLOSED_TIE',
          pts: hoopPts,
          isPileBar: true,
          meta: { pileId: pile.id },
        });
      }
    }
  }

  // --------------------------------------------------------------------------
  // Step 1: フーチング下端 (F1, F2)
  // --------------------------------------------------------------------------
  const zLimFoot = g.W * 0.5 - c - rFoot;
  const footZList = symmetricGridHalf(zLimFoot, p.footPitch);
  const xFootMin = c + rFoot;
  const xFootMax = g.Bf - c - rFoot;
  const yF1 = c + rFoot;
  const footHookH = Math.max(
    120,
    Math.min(g.tf - 2 * c - dFoot - 40, Math.max(200, p.footDia * 12))
  );

  for (const { z } of footZList) {
    addBar({
      mark: 'F1',
      name: 'フーチング下端主鉄筋（橋軸）',
      shortName: '底版下主筋',
      layer: 'F_BOT',
      step: 1,
      role: 'footMain',
      dia: p.footDia,
      shapeType: 'U_HOOK',
      pts: [
        [xFootMin, yF1 + footHookH, z],
        [xFootMin, yF1, z],
        [xFootMax, yF1, z],
        [xFootMax, yF1 + footHookH, z],
      ],
    });
  }

  const yF2 = c + dFoot + rDist;
  const xDistFootList = uniformRange(c + dFoot + rDist, g.Bf - c - dFoot - rDist, p.distPitch);
  const zDistMin = -g.W * 0.5 + c + rDist;
  const zDistMax = g.W * 0.5 - c - rDist;

  for (const x of xDistFootList) {
    addBar({
      mark: 'F2',
      name: 'フーチング下端配力筋（直角）',
      shortName: '底版下配力',
      layer: 'F_BOT',
      step: 1,
      role: 'dist',
      dia: p.distDia,
      shapeType: 'STRAIGHT',
      pts: [
        [x, yF2, zDistMin],
        [x, yF2, zDistMax],
      ],
    });
  }

  // --------------------------------------------------------------------------
  // Step 2: フーチング上端 (F3, F4) ＆ フーチングせん断補強帯鉄筋 (F5)
  // --------------------------------------------------------------------------
  const yF3 = g.tf - c - rFoot;
  for (const { z } of footZList) {
    addBar({
      mark: 'F3',
      name: 'フーチング上端主鉄筋（橋軸）',
      shortName: '底版上主筋',
      layer: 'F_TOP',
      step: 2,
      role: 'footMain',
      dia: p.footDia,
      shapeType: 'U_HOOK_DOWN',
      pts: [
        [xFootMin, yF3 - footHookH, z],
        [xFootMin, yF3, z],
        [xFootMax, yF3, z],
        [xFootMax, yF3 - footHookH, z],
      ],
    });
  }

  const yF4 = g.tf - c - dFoot - rDist;
  for (const x of xDistFootList) {
    addBar({
      mark: 'F4',
      name: 'フーチング上端配力筋（直角）',
      shortName: '底版上配力',
      layer: 'F_TOP',
      step: 2,
      role: 'dist',
      dia: p.distDia,
      shapeType: 'STRAIGHT',
      pts: [
        [x, yF4, zDistMin],
        [x, yF4, zDistMax],
      ],
    });
  }

  // F5: フーチング帯鉄筋（つま先版・かかと版の上下主筋を拘束する両端135°フック鉛直せん断補強筋）
  const yF5Bot = round2(yF1 + rFoot + rDist + 2);
  const yF5Top = round2(yF3 - rFoot - rDist - 2);
  if (yF5Top > yF5Bot + 160) {
    const f5HookArm = Math.min(
      100,
      Math.max(65, Math.round(p.distDia * 5.5)),
      Math.floor((yF5Top - yF5Bot) * 0.25)
    );
    const f5HookDx = round2(f5HookArm * Math.SQRT1_2);
    const f5HookDy = round2(f5HookArm * Math.SQRT1_2);
    const f5PitchX = Math.max(250, p.distPitch * 2);
    const f5XItems = []; // { x, hDir: +1(内側+X) | -1(内側-X) }

    // つま先版区間（フーチング前面〜竪壁前面の手前）
    const xToeMin = Math.max(c + dFoot + rDist + 40, xFootMin + 70);
    const xToeMax = g.xStemFront - Math.max(85, c + rDist);
    if (xToeMax >= xToeMin + 40) {
      for (const x of uniformRange(xToeMin, xToeMax, f5PitchX)) {
        f5XItems.push({ x, hDir: 1 });
      }
    } else if (g.xStemFront - xToeMin >= 60) {
      f5XItems.push({ x: round2((xToeMin + g.xStemFront - 45) * 0.5), hDir: 1 });
    }

    // かかと版区間（竪壁背面の奥〜フーチング背面）
    const xHeelMin = g.xStemBack + Math.max(85, c + rDist);
    const xHeelMax = Math.min(g.Bf - c - dFoot - rDist - 40, xFootMax - 70);
    if (xHeelMax >= xHeelMin + 40) {
      for (const x of uniformRange(xHeelMin, xHeelMax, f5PitchX)) {
        f5XItems.push({ x, hDir: -1 });
      }
    } else if (xHeelMax - g.xStemBack >= 60) {
      f5XItems.push({ x: round2((g.xStemBack + 45 + xHeelMax) * 0.5), hDir: -1 });
    }

    const f5ZList = footZList.filter((_, idx) => idx % 2 === 0);
    const zF5Off = round2(rFoot + rDist + 2);
    const zF5Lim = g.W * 0.5 - c - rDist - 1;

    for (const { x, hDir } of f5XItems) {
      const xHookEnd = round2(clamp(x + hDir * f5HookDx, c + rDist + 2, g.Bf - c - rDist - 2));
      for (const { z } of f5ZList) {
        const zPass = round2(z + (z >= 0 ? -zF5Off : zF5Off));
        if (Math.abs(zPass) > zF5Lim) continue;
        addBar({
          mark: 'F5',
          name: 'フーチング帯鉄筋（せん断補強・135°フック）',
          shortName: '底版帯鉄筋',
          layer: 'F_TOP',
          step: 2,
          role: 'stirrup',
          dia: p.distDia,
          shapeType: 'TIE',
          pts: [
            [xHookEnd, round2(yF5Bot + f5HookDy), zPass],
            [x, yF5Bot, zPass],
            [x, yF5Top, zPass],
            [xHookEnd, round2(yF5Top - f5HookDy), zPass],
          ],
        });
      }
    }
  }

  // --------------------------------------------------------------------------
  // Step 2(差し筋) & Step 3(本体主筋): 竪壁主鉄筋 ＆ 底版打継ぎ重ね継手 (Ls = 40d)
  // --------------------------------------------------------------------------
  // 側面端部逃げ（最低 75mm またはかぶり c＋配力筋径を確保し、薄かぶり時の翼壁外面不要衝突を防止）
  const sideClearStem = Math.max(c, 75);
  const zLimStem = g.W * 0.5 - sideClearStem - dDist - rMain;
  const stemZList = symmetricGridCenter(zLimStem, p.mainPitch);

  const xS1_1 = g.xStemBack - c - rMain;
  const xS2 = g.xStemFront + c + rMain;
  const layer2StepX = Math.max(p.mainDia + p.distDia + 25, Math.round(p.mainPitch * 0.72));
  const xS1_2 = Math.max(xS2 + dMain + 120, xS1_1 - layer2StepX);

  // フーチング内下端定着高さ（F1・F2 のすぐ上に載せる）
  const yStemFootBot = Math.min(
    yF4 - dDist - rMain - 40,
    c + dFoot + dDist + rMain
  );
  // S1 下端フック（-X つま先側へ定着、S2 鉛直部の手前で確実に止める）
  const s1FootHookLen = Math.max(
    220,
    Math.min(xS1_1 - xS2 - dMain - 50, Math.max(350, p.mainDia * 15))
  );
  const xS1FootEnd = Math.max(c + rMain, xS1_1 - s1FootHookLen);

  // S1a（通し）上端: 胸壁天端かぶり位置 / S1b（段落し）上端
  const yS1aTop = g.H - c - rMain;
  const yS1bTop = Math.min(g.ySeat - c - rMain, round2(g.tf + g.Hs * p.cutoffRatio));
  const yS2Top = g.ySeat - c - rMain;

  // 上下鉄筋の重ね継手長 Ls = 40d（底版打継ぎ EL = tf から Ls 分だけ差し筋を突出させ、
  // 本体主筋は打継ぎ直上 y = tf + 20 から差し筋の橋台中心側隣 zLap へ密着重ね継ぎ）
  const LAP_FACTOR = 40;
  const stemLapReqMm = p.mainDia * LAP_FACTOR;
  const yStemMainStart = round2(g.tf + 20);
  const stemLapBackMm = Math.min(
    stemLapReqMm,
    Math.max(300, Math.floor(yS1bTop - yStemMainStart - 40))
  );
  const stemLapFrontMm = Math.min(
    stemLapReqMm,
    Math.max(300, Math.floor(yS2Top - yStemMainStart - 40))
  );
  const yS1sTop = round2(yStemMainStart + stemLapBackMm);
  const yS2sTop = round2(yStemMainStart + stemLapFrontMm);

  const lapZOf = (z) => round2(z + (z >= 0 ? -dMain : dMain));

  // S1s（竪壁背面差し筋・Step 2 底版打設前）& S1a/S1b（竪壁背面本体主筋・Step 3 重ね継手）
  for (const { k, z } of stemZList) {
    // 差し筋 S1s（フーチング底版内定着 〜 打継ぎ上 Ls = 40d 突出）
    addBar({
      mark: 'S1s',
      name: `竪壁背面差し筋（底版定着・重ね継手 Ls=${stemLapBackMm}mm）`,
      shortName: '背面差し筋',
      layer: 'S_MAIN',
      step: 2,
      role: 'stemBack',
      dia: p.mainDia,
      shapeType: 'L_HOOK',
      pts: [
        [xS1FootEnd, yStemFootBot, z],
        [xS1_1, yStemFootBot, z],
        [xS1_1, yS1sTop, z],
      ],
    });

    const zLap = lapZOf(z);
    const isFull = Math.abs(k) % 2 === 0;
    if (isFull) {
      addBar({
        mark: 'S1a',
        name: '竪壁背面主鉄筋（1段目・通し）',
        shortName: '竪壁背面通し',
        layer: 'S_MAIN',
        step: 3,
        role: 'stemBack',
        dia: p.mainDia,
        shapeType: 'STRAIGHT',
        pts: [
          [xS1_1, yStemMainStart, zLap],
          [xS1_1, yS1aTop, zLap],
        ],
      });
    } else {
      addBar({
        mark: 'S1b',
        name: '竪壁背面主鉄筋（1段目・段落し）',
        shortName: '竪壁背面段落',
        layer: 'S_MAIN',
        step: 3,
        role: 'stemBack',
        dia: p.mainDia,
        shapeType: 'STRAIGHT',
        pts: [
          [xS1_1, yStemMainStart, zLap],
          [xS1_1, yS1bTop, zLap],
        ],
      });
    }
  }

  // S1cs（2段目差し筋・Step 2）& S1c（2段目背面主鉄筋・Step 3：mainLayers === 2 のみ生成）
  if (p.mainLayers === 2) {
    const yStemFootBot2 = Math.min(
      yF4 - dDist - rMain - 20,
      yStemFootBot + dMain + 25
    );
    const s1cHookLen = Math.max(
      200,
      Math.min(xS1_2 - xS2 - dMain - 40, Math.max(300, p.mainDia * 12))
    );
    const xS1cFootEnd = Math.max(c + rMain, xS1_2 - s1cHookLen);
    const yS1cTop = Math.min(
      g.ySeat - c - rMain,
      round2(g.tf + g.Hs * Math.max(0.75, p.cutoffRatio))
    );
    const yS1csTop = Math.min(round2(yS1cTop - 40), yS1sTop);

    for (const { z } of stemZList) {
      addBar({
        mark: 'S1cs',
        name: `竪壁背面2段目差し筋（底版定着・重ね継手 Ls=${Math.round(yS1csTop - yStemMainStart)}mm）`,
        shortName: '背面2段差筋',
        layer: 'S_MAIN',
        step: 2,
        role: 'stemBack2',
        dia: p.mainDia,
        shapeType: 'L_HOOK',
        pts: [
          [xS1cFootEnd, yStemFootBot2, z],
          [xS1_2, yStemFootBot2, z],
          [xS1_2, yS1csTop, z],
        ],
      });

      const zLap = lapZOf(z);
      addBar({
        mark: 'S1c',
        name: '竪壁背面主鉄筋（2段目）',
        shortName: '竪壁背面2段',
        layer: 'S_MAIN',
        step: 3,
        role: 'stemBack2',
        dia: p.mainDia,
        shapeType: 'STRAIGHT',
        pts: [
          [xS1_2, yStemMainStart, zLap],
          [xS1_2, yS1cTop, zLap],
        ],
      });
    }
  }

  // S2s（前面差し筋・Step 2）& S2（竪壁前面主鉄筋・桁座定着・Step 3）：実務標準の背面 1/2 ピッチ
  const frontPitch = p.mainPitch * 2;
  const stemFrontZList = symmetricGridCenter(zLimStem, frontPitch);
  const s2BotHookLen = Math.max(
    180,
    Math.min(xS2 - c - rMain - 30, Math.max(300, p.mainDia * 12))
  );
  const xS2BotEnd = Math.max(c + rMain, xS2 - s2BotHookLen);
  // 上端は桁座の奥（胸壁前面かぶり手前）まで L 字定着
  const xS2TopEnd = Math.max(xS2 + 120, g.xParapetFront - c - rMain);

  for (const { z } of stemFrontZList) {
    addBar({
      mark: 'S2s',
      name: `竪壁前面差し筋（底版定着・重ね継手 Ls=${stemLapFrontMm}mm）`,
      shortName: '前面差し筋',
      layer: 'S_MAIN',
      step: 2,
      role: 'stemFront',
      dia: p.mainDia,
      shapeType: 'L_HOOK',
      pts: [
        [xS2BotEnd, yStemFootBot, z],
        [xS2, yStemFootBot, z],
        [xS2, yS2sTop, z],
      ],
    });

    const zLap = lapZOf(z);
    addBar({
      mark: 'S2',
      name: '竪壁前面主鉄筋（桁座定着）',
      shortName: '竪壁前面主筋',
      layer: 'S_MAIN',
      step: 3,
      role: 'stemFront',
      dia: p.mainDia,
      shapeType: 'L_HOOK',
      pts: [
        [xS2, yStemMainStart, zLap],
        [xS2, yS2Top, zLap],
        [xS2TopEnd, yS2Top, zLap],
      ],
    });
  }

  // --------------------------------------------------------------------------
  // Step 4: 竪壁水平配力筋 (S3) & 帯鉄筋 (S4a) / 中間帯鉄筋 (S4b)
  // --------------------------------------------------------------------------
  const xS3Front = g.xStemFront + c + dMain + rDist;
  const xS3Back = g.xStemBack - c - dMain - rDist;
  const yS3Start = g.tf + Math.min(150, p.distPitch * 0.5);
  const yS3End = g.ySeat - c - dMain - rDist - 20;
  const yS3List = uniformRange(yS3Start, yS3End, p.distPitch);

  for (const y of yS3List) {
    addBar({
      mark: 'S3',
      name: '竪壁水平配力筋（前後面）',
      shortName: '竪壁配力筋',
      layer: 'S_DIST',
      step: 4,
      role: 'dist',
      dia: p.distDia,
      shapeType: 'STRAIGHT',
      pts: [
        [xS3Front, y, zDistMin],
        [xS3Front, y, zDistMax],
      ],
    });
    addBar({
      mark: 'S3',
      name: '竪壁水平配力筋（前後面）',
      shortName: '竪壁配力筋',
      layer: 'S_DIST',
      step: 4,
      role: 'dist',
      dia: p.distDia,
      shapeType: 'STRAIGHT',
      pts: [
        [xS3Back, y, zDistMin],
        [xS3Back, y, zDistMax],
      ],
    });
  }

  // S4a: 竪壁端部帯鉄筋（左右端面を水平面 X-Z で包み、前後配力筋へ重ね定着する水平U形帯鉄筋）
  // 水平配力筋 S3 の2段ごとに S3 のすぐ上側へ段違い配置し、S3・主筋との立体干渉を防止
  const yTieMax = g.ySeat - c - dMain - dDist - 20;
  const yTieList = [];
  for (let idx = 0; idx < yS3List.length; idx += 2) {
    const yCand = round2(yS3List[idx] + dDist + 6);
    if (yCand <= yTieMax && yCand >= g.tf + c + rDist + 10) {
      yTieList.push(yCand);
    }
  }
  if (yTieList.length === 0) {
    const yMid = round2((g.tf + g.ySeat) * 0.5);
    if (yMid <= yTieMax) yTieList.push(yMid);
  }

  const xTieF = round2(xS2 + rMain + rDist + 2);
  const xTieB = round2(xS1_1 - rMain - rDist - 2);
  const zTieOuter = round2(g.W * 0.5 - sideClearStem - rDist);
  const endLapLen = Math.min(
    round2(g.W * 0.22),
    Math.max(420, p.distDia * 35)
  );

  // 支承アンカーとの最小離隔チェック（帯鉄筋の不要な大欠落を避けつつ実干渉箇所のみピンポイント回避）
  const allAnchors = g.pedestals.flatMap((ped) => ped.anchors || []);
  const anchorClearDist = 18 + rDist + 14; // M36半径18 + 帯筋半径 + 余裕14mm (> minGap 10mm)
  const hitsAnyAnchorXZ = (zCenter, yVal, zMinSpan, zMaxSpan) => {
    for (const anc of allAnchors) {
      if (yVal < anc.yBot - 20 || yVal > anc.yTop + 20) continue;
      const zClosest = clamp(anc.z, Math.min(zMinSpan, zMaxSpan), Math.max(zMinSpan, zMaxSpan));
      if (Math.abs(zClosest - anc.z) < anchorClearDist) {
        return true;
      }
    }
    return false;
  };

  if (xTieB > xTieF + 80) {
    for (const side of [-1, 1]) {
      const zOut = round2(side * zTieOuter);
      const zIn = round2(zOut - side * endLapLen);
      for (const y of yTieList) {
        addBar({
          mark: 'S4a',
          name: '竪壁端部帯鉄筋（水平U形）',
          shortName: '端部帯鉄筋',
          layer: 'S_DIST',
          step: 4,
          role: 'stirrup',
          dia: p.distDia,
          shapeType: 'U_HOOK',
          pts: [
            [xTieF, y, zIn],
            [xTieF, y, zOut],
            [xTieB, y, zOut],
            [xTieB, y, zIn],
          ],
        });
      }
    }

    // S4b: 中間帯鉄筋（水平面 X-Z 内で前後主筋・配力筋を拘束する両端135°水平フック付せん断補強筋）
    const tieZCandidates = stemFrontZList.filter((_, idx) => idx % 2 === 0);
    const zInnerLim = zTieOuter - 140;
    const hookArm = Math.min(110, Math.max(75, Math.round(p.distDia * 6)));
    const hookDx = round2(hookArm * Math.SQRT1_2);
    const hookDz = round2(hookArm * Math.SQRT1_2);
    const zOffFromMain = round2(rMain + rDist + 2);

    for (const { z } of tieZCandidates) {
      if (Math.abs(z) > zInnerLim) continue;
      for (const y of yTieList) {
        // 差し筋(z)と本体主筋(zLap)の2本並列ラップの外側脇を優先配置（アンカー近接時は反対側へ逃がす）
        const lapDir = z >= 0 ? -1 : 1;
        const candList = [
          { zPass: round2(z - lapDir * zOffFromMain), hDir: lapDir },
          { zPass: round2(z + lapDir * (dMain + zOffFromMain)), hDir: -lapDir },
        ];

        let chosen = null;
        for (const cand of candList) {
          const zHookEnd = round2(cand.zPass + cand.hDir * hookDz);
          if (Math.abs(cand.zPass) > zTieOuter - 20 || Math.abs(zHookEnd) > zTieOuter - 20) continue;
          if (!hitsAnyAnchorXZ(cand.zPass, y, cand.zPass, zHookEnd)) {
            chosen = { zPass: cand.zPass, zHookEnd };
            break;
          }
        }
        if (!chosen) continue;

        addBar({
          mark: 'S4b',
          name: '中間帯鉄筋（水平135°フック）',
          shortName: '中間帯鉄筋',
          layer: 'S_DIST',
          step: 4,
          role: 'stirrup',
          dia: p.distDia,
          shapeType: 'TIE',
          pts: [
            [round2(xTieF + hookDx), y, chosen.zHookEnd],
            [xTieF, y, chosen.zPass],
            [xTieB, y, chosen.zPass],
            [round2(xTieB - hookDx), y, chosen.zHookEnd],
          ],
        });
      }
    }
  }

  // --------------------------------------------------------------------------
  // Step 5: 胸壁 (P1, P1h, P2) & 翼壁 (W1, W2)
  // --------------------------------------------------------------------------
  const pDia = Math.min(p.mainDia, 22);
  const rP = rad(pDia);
  const dP = maxDia(pDia);

  // P1: 胸壁主鉄筋 (L_HOOK) — 桁座打継ぎ面から下方へ 40d 定着・重ね長を確保
  const zLimParapet = g.W * 0.5 - sideClearStem - dDist - rP;
  const parapetZList = symmetricGridCenter(zLimParapet, p.mainPitch);
  const xP1Front = g.xParapetFront + c + rP;
  const parapetLapReqMm = pDia * LAP_FACTOR;
  const parapetLapMm = Math.min(
    parapetLapReqMm,
    Math.max(450, Math.floor(g.Hs * 0.48))
  );
  const yP1Bot = Math.max(g.tf + 150, round2(g.ySeat - parapetLapMm));
  const yP1Top = g.H - c - rP;
  const xP1TopEnd = xS1_1 - rMain - rP - 25;

  for (const { z } of parapetZList) {
    const pts = xP1TopEnd > xP1Front + 50
      ? [
          [xP1Front, yP1Bot, z],
          [xP1Front, yP1Top, z],
          [xP1TopEnd, yP1Top, z],
        ]
      : [
          [xP1Front, yP1Bot, z],
          [xP1Front, yP1Top, z],
        ];
    addBar({
      mark: 'P1',
      name: `胸壁主鉄筋（桁座下方 ${Math.round(g.ySeat - yP1Bot)}mm 定着）`,
      shortName: '胸壁主鉄筋',
      layer: 'PARAPET',
      step: 5,
      role: 'parapet',
      dia: pDia,
      shapeType: 'L_HOOK',
      pts,
    });
  }

  // P1h: 胸壁ハンチ斜め筋 (DIAG) — 桁座入隅を 45° で補強
  const dOffDiag = (c + rP) * Math.SQRT2 + 5;
  const xAncBackMax = g.pedestals.length > 0
    ? Math.max(...g.pedestals.flatMap((ped) => ped.anchors.map((a) => a.x)))
    : g.xStemFront;
  const xDiagBot = Math.max(
    g.xStemFront + c + dMain + 40,
    Math.min(
      g.xParapetFront - 80,
      Math.max(g.xParapetFront - 240, xAncBackMax + 65)
    )
  );
  const dxDiagBot = Math.max(40, g.xParapetFront - xDiagBot);
  const xDiagTop = Math.min(
    g.xParapetBack - c - dMain - 20,
    g.xParapetFront + Math.max(120, g.tp - c - rP - 20)
  );
  const dxDiagTop = xDiagTop - g.xParapetFront;
  const yDiagBot = g.ySeat - dxDiagBot - dOffDiag;
  const yDiagTop = g.ySeat + dxDiagTop - dOffDiag;

  if (
    xDiagTop > xDiagBot + 80 &&
    yDiagBot >= g.tf + c + rP &&
    yDiagTop <= g.H - c - rP
  ) {
    const diagZList = parapetZList.filter((_, idx) => idx % 2 === 0);
    for (const { z } of diagZList) {
      addBar({
        mark: 'P1h',
        name: '胸壁ハンチ斜め筋',
        shortName: 'ハンチ斜め筋',
        layer: 'PARAPET',
        step: 5,
        role: 'parapet',
        dia: pDia,
        shapeType: 'DIAG',
        pts: [
          [xDiagBot, yDiagBot, z],
          [xDiagTop, yDiagTop, z],
        ],
      });
    }
  }

  // P2: 胸壁水平配力筋 (STRAIGHT)
  const xP2Front = g.xParapetFront + c + dP + rDist;
  const xP2Back = g.xParapetBack - c - dMain - rDist;
  const yP2Start = g.ySeat + Math.min(150, p.distPitch * 0.6);
  const yP2End = g.H - c - dP - rDist - 15;
  const yP2List = uniformRange(yP2Start, yP2End, p.distPitch);

  for (const y of yP2List) {
    addBar({
      mark: 'P2',
      name: '胸壁水平配力筋',
      shortName: '胸壁配力筋',
      layer: 'PARAPET',
      step: 5,
      role: 'parapet',
      dia: p.distDia,
      shapeType: 'STRAIGHT',
      pts: [
        [xP2Front, y, zDistMin],
        [xP2Front, y, zDistMax],
      ],
    });
    if (xP2Back > xP2Front + 15) {
      addBar({
        mark: 'P2',
        name: '胸壁水平配力筋',
        shortName: '胸壁配力筋',
        layer: 'PARAPET',
        step: 5,
        role: 'parapet',
        dia: p.distDia,
        shapeType: 'STRAIGHT',
        pts: [
          [xP2Back, y, zDistMin],
          [xP2Back, y, zDistMax],
        ],
      });
    }
  }

  // W1 / W2: 左右片持ち三角形ウイング配筋
  // 上辺は胸壁天端 H と完全に水平（最上段 W1 が最長）、下辺は付け根 yWingRootBot から
  // 先端下端 yWingTipBot (= H - 400) へ斜め切り上がり。法線方向純かぶり厳守で自動トリミング。
  if (g.Lw > 2 * c + 120) {
    const botSlope = (g.yWingTipBot - g.yWingRootBot) / g.Lw; // 常に > 0
    const botSlopeSec = Math.hypot(1, botSlope);
    const wingPitchY = Math.min(p.distPitch, 200);

    // W1 は最上段 (H - c - rWing) から下向きに均等配置（上辺水平かぶりを美しく揃える）
    const yW1Top = g.yWingTop - c - rWing;
    const yW1BotLim = g.yWingRootBot + (c + rWing) * botSlopeSec;
    const yW1List = [];
    if (yW1Top >= yW1BotLim) {
      const nSteps = Math.max(1, Math.floor((yW1Top - yW1BotLim) / wingPitchY));
      for (let i = 0; i <= nSteps; i++) {
        const y = round2(yW1Top - i * wingPitchY);
        if (y >= yW1BotLim - 1e-3) yW1List.push(y);
      }
    }

    const ldStem = Math.max(
      260,
      Math.min(g.ts - 2 * c - dMain - 60, Math.max(450, p.wingDia * 25))
    );
    const xParapetMinSafe = g.xParapetFront + c + rWing;
    const ldParapet = Math.max(0, Math.min(g.tp - 2 * c - dP - 20, g.xStemBack - xParapetMinSafe));

    for (const side of [-1, 1]) {
      // side = -1: 左翼壁 (-Z), side = +1: 右翼壁 (+Z)
      // W2（鉛直配力筋）を外側かぶり位置、W1（水平主鉄筋）をその内側に配置
      const zW1Outer = side * (g.W * 0.5 - c - dDist - rWing);
      const zW1Inner = side * (g.W * 0.5 - g.tw + c + dDist + rWing);
      const twoFacesW1 = Math.abs(zW1Outer - zW1Inner) >= dWing + 15;
      const w1Faces = twoFacesW1
        ? [{ z: zW1Outer }, { z: zW1Inner }]
        : [{ z: side * (g.W * 0.5 - g.tw * 0.5) }];

      const hookLenY = Math.min(200, Math.max(100, p.wingDia * 8));

      for (const face of w1Faces) {
        for (const y of yW1List) {
          const xTipMax = g.xStemBack + g.Lw - c - rWing;
          // 斜め下縁 yBotAt(x) + (c + rWing)*sqrt(1+s^2) <= y より許容最大 X を厳密算出
          const xSlopeMax = botSlope > 1e-6
            ? g.xStemBack + (y - g.yWingRootBot - (c + rWing) * botSlopeSec) / botSlope
            : xTipMax;
          const xWingEnd = Math.min(xTipMax, xSlopeMax);
          if (xWingEnd < g.xStemBack + 120) continue;

          // 高さが竪壁域か胸壁域かで定着深さを自動切替（胸壁前面飛び出し厳禁）
          const inParapetBand = y > g.ySeat - c - rWing;
          let xAnchor = inParapetBand
            ? g.xStemBack - ldParapet
            : g.xStemBack - ldStem;
          if (inParapetBand) {
            xAnchor = Math.max(xParapetMinSafe, Math.min(g.xStemBack - 30, xAnchor));
          } else {
            xAnchor = Math.max(g.xStemFront + c + rWing, xAnchor);
          }

          // 定着端 90° L フックは竪壁/胸壁内部で鉛直下向き（最下端のみ上向き）
          const yHookDown = y - hookLenY;
          const yHook = yHookDown >= g.tf + c + rWing
            ? yHookDown
            : Math.min(g.yWingTop - c - rWing, y + hookLenY);

          addBar({
            mark: 'W1',
            name: '翼壁水平主鉄筋（背面定着）',
            shortName: '翼壁主鉄筋',
            layer: 'WING',
            step: 5,
            role: 'wing',
            dia: p.wingDia,
            shapeType: 'L_HOOK',
            pts: [
              [xAnchor, yHook, face.z],
              [xAnchor, y, face.z],
              [xWingEnd, y, face.z],
            ],
          });
        }
      }

      // W2: 翼壁鉛直配力筋（上端は H - c - rDist で水平揃え、下端は斜め下縁法線純かぶりで切り上がり）
      const zW2Outer = side * (g.W * 0.5 - c - rDist);
      const zW2Inner = side * (g.W * 0.5 - g.tw + c + rDist);
      const w2ZList = Math.abs(zW2Outer - zW2Inner) >= dDist + 10
        ? [zW2Outer, zW2Inner]
        : [side * (g.W * 0.5 - g.tw * 0.5)];

      const xW2Start = g.xStemBack + Math.min(150, p.distPitch * 0.7);
      const xW2End = g.xStemBack + g.Lw - c - rDist;
      const xW2List = uniformRange(xW2Start, xW2End, p.distPitch);
      const yW2Top = g.yWingTop - c - rDist;

      for (const z of w2ZList) {
        for (const x of xW2List) {
          const yW2Bot = g.yWingRootBot + botSlope * (x - g.xStemBack) + (c + rDist) * botSlopeSec;
          if (yW2Top - yW2Bot < 120) continue;

          addBar({
            mark: 'W2',
            name: '翼壁鉛直配力筋',
            shortName: '翼壁配力筋',
            layer: 'WING',
            step: 5,
            role: 'wing',
            dia: p.distDia,
            shapeType: 'STRAIGHT',
            pts: [
              [x, yW2Bot, z],
              [x, yW2Top, z],
            ],
          });
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // Step 6: 支承座補強筋 (B1x, B1z) & 支承アンカーボルト群 (ANC)
  // --------------------------------------------------------------------------
  const b1Dia = 16;
  const rB1 = rad(b1Dia);
  const dB1 = maxDia(b1Dia);

  for (const ped of g.pedestals) {
    const xLim = Math.max(40, ped.lenX * 0.5 - c - rB1);
    const zLim = Math.max(40, ped.widZ * 0.5 - c - rB1);
    const dxAnc = Math.min(200, ped.lenX * 0.32);

    // X方向筋の Z 位置（標準アンカー dz=±260 を避けて配置、anchorShiftZ ずれで干渉）
    const zOuter = Math.min(340, zLim);
    const dzMeshList = zOuter >= 200
      ? [-zOuter, -130, 0, 130, zOuter]
      : zOuter >= 90
        ? [-zOuter, 0, zOuter]
        : [0];

    // Z方向筋の X 位置（アンカー dxAnc を避けて配置）
    let xMeshPos = 0;
    if (xLim - dxAnc >= 48) {
      xMeshPos = xLim;
    } else if (dxAnc - 55 >= 48) {
      xMeshPos = Math.min(xLim, dxAnc - 55);
    }
    const dxMeshList = xMeshPos >= 45 ? [-xMeshPos, 0, xMeshPos] : [0];

    // 上下 2 段メッシュ（天端かぶり c を確保、下面は一体コンクリートのため ySeat+10 以上）
    const yTopX = g.yPedTop - c - rB1;
    const yTopZ = yTopX - dB1;
    const tiers = [{ yX: yTopX, yZ: yTopZ }];
    const yBotX = yTopZ - 60;
    const yBotZ = yBotX - dB1;
    if (yBotZ >= g.ySeat + 10) {
      tiers.push({ yX: yBotX, yZ: yBotZ });
    }

    for (const tier of tiers) {
      // B1x: 支承座補強筋（橋軸方向 X）
      for (const dz of dzMeshList) {
        addBar({
          mark: 'B1x',
          name: '支承座補強筋（橋軸）',
          shortName: '支承座筋(X)',
          layer: 'BEARING',
          step: 6,
          role: 'bearing',
          dia: b1Dia,
          shapeType: 'GRID',
          pts: [
            [ped.cx - xLim, tier.yX, ped.cz + dz],
            [ped.cx + xLim, tier.yX, ped.cz + dz],
          ],
          meta: { pedId: ped.id, pedCx: ped.cx, pedCz: ped.cz, xLim, zLim },
        });
      }
      // B1z: 支承座補強筋（橋軸直角方向 Z）
      for (const dx of dxMeshList) {
        addBar({
          mark: 'B1z',
          name: '支承座補強筋（直角）',
          shortName: '支承座筋(Z)',
          layer: 'BEARING',
          step: 6,
          role: 'bearing',
          dia: b1Dia,
          shapeType: 'GRID',
          pts: [
            [ped.cx + dx, tier.yZ, ped.cz - zLim],
            [ped.cx + dx, tier.yZ, ped.cz + zLim],
          ],
          meta: { pedId: ped.id, pedCx: ped.cx, pedCz: ped.cz, xLim, zLim },
        });
      }
    }

    // ANC: 支承アンカーボルト群
    for (const anc of ped.anchors) {
      addBar({
        mark: 'ANC',
        name: '支承アンカーボルト群（鋼材）',
        shortName: '支承アンカー',
        layer: 'BEARING',
        step: 6,
        role: 'anchor',
        dia: anc.dia,
        shapeType: 'BOLT',
        pts: [
          [anc.x, anc.yBot, anc.z],
          [anc.x, anc.yTop, anc.z],
        ],
        isAnchor: true,
      });
    }
  }

  const splice = {
    lapFactor: LAP_FACTOR,
    stemLapReqMm,
    stemBackLapMm: stemLapBackMm,
    stemFrontLapMm: stemLapFrontMm,
    parapetLapReqMm,
    parapetLapMm: Math.round(g.ySeat - yP1Bot),
    footJointY: g.tf,
    seatJointY: g.ySeat,
    stemLapStartY: yStemMainStart,
    stemLapEndY: yS1sTop,
  };

  return { bars, layer2StepX, splice };
}

// ============================================================================
// 3D 線分間厳密最短距離計算 & 干渉検知エンジン
// ============================================================================

/**
 * 3D 空間上の 2 線分 P(s)=a0+s*(a1-a0), Q(t)=b0+t*(b1-b0) の厳密最短距離と中点を算出。
 * (Christer Ericson "Real-Time Collision Detection" 準拠・全退化/平行ケース対応)
 */
export function segmentToSegmentDistance3D(a0, a1, b0, b1) {
  const EPS = 1e-9;
  const d1x = a1[0] - a0[0], d1y = a1[1] - a0[1], d1z = a1[2] - a0[2];
  const d2x = b1[0] - b0[0], d2y = b1[1] - b0[1], d2z = b1[2] - b0[2];
  const rx = a0[0] - b0[0], ry = a0[1] - b0[1], rz = a0[2] - b0[2];

  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;

  let s = 0;
  let t = 0;

  if (a <= EPS && e <= EPS) {
    s = 0;
    t = 0;
  } else if (a <= EPS) {
    s = 0;
    t = clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= EPS) {
      t = 0;
      s = clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      if (denom > EPS) {
        s = clamp((b * f - c * e) / denom, 0, 1);
      } else {
        s = 0;
      }
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }

  const c1x = a0[0] + s * d1x, c1y = a0[1] + s * d1y, c1z = a0[2] + s * d1z;
  const c2x = b0[0] + t * d2x, c2y = b0[1] + t * d2y, c2z = b0[2] + t * d2z;
  const dx = c1x - c2x, dy = c1y - c2y, dz = c1z - c2z;
  const dist = Math.hypot(dx, dy, dz);

  return {
    dist,
    pointA: [c1x, c1y, c1z],
    pointB: [c2x, c2y, c2z],
    mid: [(c1x + c2x) * 0.5, (c1y + c2y) * 0.5, (c1z + c2z) * 0.5],
  };
}

function computeBarAABB(bar) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const [x, y, z] of bar.pts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

function aabbNear(a, b, margin) {
  return (
    a.minX - margin <= b.maxX && a.maxX + margin >= b.minX &&
    a.minY - margin <= b.maxY && a.maxY + margin >= b.minY &&
    a.minZ - margin <= b.maxZ && a.maxZ + margin >= b.minZ
  );
}

/** 2本のポリラインバー間の厳密最短距離 */
function barToBarDistance3D(barA, barB) {
  let best = { dist: Infinity, mid: [0, 0, 0] };
  const ptsA = barA.pts;
  const ptsB = barB.pts;
  for (let i = 1; i < ptsA.length; i++) {
    for (let j = 1; j < ptsB.length; j++) {
      const r = segmentToSegmentDistance3D(ptsA[i - 1], ptsA[i], ptsB[j - 1], ptsB[j]);
      if (r.dist < best.dist) {
        best = r;
        if (best.dist <= 1e-6) return best;
      }
    }
  }
  return best;
}

/** 3D 点と AABB の最短距離・最近傍点 */
function pointToAabbDistance3D(pt, box) {
  const cx = clamp(pt[0], box.minX, box.maxX);
  const cy = clamp(pt[1], box.minY, box.maxY);
  const cz = clamp(pt[2], box.minZ, box.maxZ);
  return {
    dist: Math.hypot(pt[0] - cx, pt[1] - cy, pt[2] - cz),
    pointOnBox: [cx, cy, cz],
  };
}

/** 3D 線分と AABB の厳密最短距離（slab 交差判定＋境界解析サンプリング） */
function segmentToAabbDistance3D(a0, a1, box) {
  const dx = a1[0] - a0[0];
  const dy = a1[1] - a0[1];
  const dz = a1[2] - a0[2];

  // Slab 法で線分が AABB 内部を通過するか判定（通過なら距離 0）
  let tMin = 0;
  let tMax = 1;
  const checkSlab = (p0, d, bMin, bMax) => {
    if (Math.abs(d) < 1e-9) {
      return p0 >= bMin && p0 <= bMax;
    }
    let t1 = (bMin - p0) / d;
    let t2 = (bMax - p0) / d;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    return tMin <= tMax;
  };

  if (
    checkSlab(a0[0], dx, box.minX, box.maxX) &&
    checkSlab(a0[1], dy, box.minY, box.maxY) &&
    checkSlab(a0[2], dz, box.minZ, box.maxZ)
  ) {
    const tMid = clamp((tMin + tMax) * 0.5, 0, 1);
    const pt = [a0[0] + tMid * dx, a0[1] + tMid * dy, a0[2] + tMid * dz];
    return { dist: 0, mid: pt, pointA: pt, pointB: pt };
  }

  // 非交差時は候補 t（端点・各面への射影 t・均等サンプリング）を精密評価
  const candTs = [0, 1];
  const pushT = (val, d) => {
    if (Math.abs(d) > 1e-9) {
      const t = val / d;
      if (t > 0 && t < 1) candTs.push(t);
    }
  };
  pushT(box.minX - a0[0], dx);
  pushT(box.maxX - a0[0], dx);
  pushT(box.minY - a0[1], dy);
  pushT(box.maxY - a0[1], dy);
  pushT(box.minZ - a0[2], dz);
  pushT(box.maxZ - a0[2], dz);
  for (let i = 1; i < 8; i++) candTs.push(i / 8);

  let bestDist = Infinity;
  let bestT = 0;
  let bestBoxPt = [box.cx, box.cy, box.cz];
  for (const t of candTs) {
    const p = [a0[0] + t * dx, a0[1] + t * dy, a0[2] + t * dz];
    const r = pointToAabbDistance3D(p, box);
    if (r.dist < bestDist) {
      bestDist = r.dist;
      bestT = t;
      bestBoxPt = r.pointOnBox;
    }
  }
  // 局所3分探索で高精度収束
  let lo = Math.max(0, bestT - 0.12);
  let hi = Math.min(1, bestT + 0.12);
  for (let iter = 0; iter < 12; iter++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    const r1 = pointToAabbDistance3D([a0[0] + m1 * dx, a0[1] + m1 * dy, a0[2] + m1 * dz], box);
    const r2 = pointToAabbDistance3D([a0[0] + m2 * dx, a0[1] + m2 * dy, a0[2] + m2 * dz], box);
    if (r1.dist < r2.dist) {
      hi = m2;
      if (r1.dist < bestDist) { bestDist = r1.dist; bestT = m1; bestBoxPt = r1.pointOnBox; }
    } else {
      lo = m1;
      if (r2.dist < bestDist) { bestDist = r2.dist; bestT = m2; bestBoxPt = r2.pointOnBox; }
    }
  }
  const ptA = [a0[0] + bestT * dx, a0[1] + bestT * dy, a0[2] + bestT * dz];
  return {
    dist: bestDist,
    pointA: ptA,
    pointB: bestBoxPt,
    mid: [(ptA[0] + bestBoxPt[0]) * 0.5, (ptA[1] + bestBoxPt[1]) * 0.5, (ptA[2] + bestBoxPt[2]) * 0.5],
  };
}

/** 3D 線分と X軸平行円筒（水抜きパイプ等）の表面までの最短距離 */
function segmentToCylinderXDistance3D(a0, a1, cyl) {
  const axis0 = [cyl.xMin, cyl.cy, cyl.cz];
  const axis1 = [cyl.xMax, cyl.cy, cyl.cz];
  const res = segmentToSegmentDistance3D(a0, a1, axis0, axis1);
  const surfDist = Math.max(0, res.dist - cyl.radius);
  return {
    dist: surfDist,
    centerDist: res.dist,
    mid: res.pointA,
    pointA: res.pointA,
    pointB: res.pointB,
  };
}

/** ポリライン鉄筋と 3D 障害物の最短表面距離 */
function barToObstacleDistance3D(bar, obs) {
  let best = { dist: Infinity, mid: [obs.cx, obs.cy, obs.cz] };
  const pts = bar.pts;
  for (let i = 1; i < pts.length; i++) {
    const r = obs.kind === 'cylinder_x'
      ? segmentToCylinderXDistance3D(pts[i - 1], pts[i], obs)
      : segmentToAabbDistance3D(pts[i - 1], pts[i], obs);
    if (r.dist < best.dist) {
      best = r;
      if (best.dist <= 1e-6) return best;
    }
  }
  return best;
}

// ============================================================================
// 鉄筋側局部回避（逃げ筋）エンジン — アンカー・杭・障害物は 1mm も動かさず固定
// ============================================================================

function rebuildBarMetrics(bar, newPts) {
  bar.pts = newPts.map(([x, y, z]) => [round2(x), round2(y), round2(z)]);
  bar.lengthMm = round1(polylineLengthMm(bar.pts));
  const spec = REBAR_SPECS[bar.dia] || REBAR_SPECS[16];
  bar.weightKg = round3((bar.lengthMm / 1000) * spec.unitWeight);
}

function shiftPts(pts, dx, dy, dz) {
  return pts.map(([x, y, z]) => [round2(x + dx), round2(y + dy), round2(z + dz)]);
}

function buildOffsetSearchOrder(maxAbs, step) {
  const out = [];
  for (let d = step; d <= maxAbs + 1e-6; d += step) {
    out.push(d, -d);
  }
  return out;
}

/**
 * アンカー (ANC)・杭頭鉄筋 (PH/PHt)・3D障害物 (obstacles) は一切動かさず、
 * 干渉する個別鉄筋バーのみを純かぶり境界内で局部シフト（逃げ筋）または開口分断する。
 */
function applyLocalRebarAvoidance(bars, p, g) {
  const anchors = bars.filter((b) => b.mark === 'ANC');
  const pileBars = bars.filter((b) => b.mark === 'PH');
  const obstacles = Array.isArray(g.obstacles) ? g.obstacles : [];

  const ANC_TARGETS = new Set(['S1s', 'S1cs', 'S1a', 'S1b', 'S1c', 'S2s', 'S2', 'S3', 'S4a', 'S4b', 'P1', 'P1h', 'P2', 'B1x', 'B1z']);
  const PILE_TARGETS = new Set(['F1', 'F2', 'F3', 'F4', 'F5', 'S1s', 'S1cs', 'S2s']);
  const c = p.cover;
  const rFoot = rad(p.footDia);
  const dFoot = maxDia(p.footDia);
  const rMain = rad(p.mainDia);
  const dMain = maxDia(p.mainDia);
  const rDist = rad(p.distDia);
  const dDist = maxDia(p.distDia);
  const rWing = rad(p.wingDia);
  const sideClearStem = Math.max(c, 75);
  const zLimStem = g.W * 0.5 - sideClearStem - dDist - rMain;
  const zTieOuter = round2(g.W * 0.5 - sideClearStem - rDist);
  const pDia = Math.min(p.mainDia, 22);
  const rP = rad(pDia);
  const dP = maxDia(pDia);

  const items = [];
  let shiftedCount = 0;
  let splitCount = 0;

  // 候補 pts が固定対象 (ANC / PH / obstacles) および追加比較バー群と干渉するかチェック
  const hasConflict = (bar, candPts, extraBarGroups = []) => {
    const proxy = { dia: bar.dia, pts: candPts };
    const specB = REBAR_SPECS[bar.dia] || REBAR_SPECS[16];
    const aabbB = computeBarAABB(proxy);

    if (ANC_TARGETS.has(bar.mark)) {
      for (const anc of anchors) {
        const specA = REBAR_SPECS[anc.dia] || REBAR_SPECS[36];
        const req = (specA.maxDia + specB.maxDia) * 0.5 + 10.5;
        if (!aabbNear(computeBarAABB(anc), aabbB, req)) continue;
        if (barToBarDistance3D(anc, proxy).dist < req) return 'anchor';
      }
    }
    if (PILE_TARGETS.has(bar.mark)) {
      for (const ph of pileBars) {
        const specA = REBAR_SPECS[ph.dia] || REBAR_SPECS[22];
        const req = (specA.maxDia + specB.maxDia) * 0.5 + 8.5;
        if (!aabbNear(computeBarAABB(ph), aabbB, req)) continue;
        if (barToBarDistance3D(ph, proxy).dist < req) return 'pile';
      }
    }
    if (!bar.isAnchor && !bar.isPileBar) {
      const obsReq = specB.maxDia * 0.5 + 15.5;
      for (const obs of obstacles) {
        const obsBox = { minX: obs.minX, maxX: obs.maxX, minY: obs.minY, maxY: obs.maxY, minZ: obs.minZ, maxZ: obs.maxZ };
        if (!aabbNear(obsBox, aabbB, obsReq)) continue;
        if (barToObstacleDistance3D(proxy, obs).dist < obsReq) return 'obstacle';
      }
    }
    for (const grp of extraBarGroups) {
      for (const other of grp.bars) {
        if (other === bar) continue;
        const specO = REBAR_SPECS[other.dia] || REBAR_SPECS[16];
        const req = (specO.maxDia + specB.maxDia) * 0.5 + grp.minGap + 0.5;
        if (!aabbNear(computeBarAABB(other), aabbB, req)) continue;
        if (barToBarDistance3D(other, proxy).dist < req) return grp.reason;
      }
    }
    return null;
  };

  const tryAxisShift = (bar, axis, minBound, maxBound, maxStep, step, extraGroups = []) => {
    const reason = hasConflict(bar, bar.pts, extraGroups);
    if (!reason) return false;
    const axisIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    let curMin = Infinity;
    let curMax = -Infinity;
    for (const pt of bar.pts) {
      if (pt[axisIdx] < curMin) curMin = pt[axisIdx];
      if (pt[axisIdx] > curMax) curMax = pt[axisIdx];
    }
    const offsets = buildOffsetSearchOrder(maxStep, step);
    for (const off of offsets) {
      if (curMin + off < minBound - 0.1 || curMax + off > maxBound + 0.1) continue;
      const dx = axis === 'x' ? off : 0;
      const dy = axis === 'y' ? off : 0;
      const dz = axis === 'z' ? off : 0;
      const cand = shiftPts(bar.pts, dx, dy, dz);
      if (!hasConflict(bar, cand, extraGroups)) {
        rebuildBarMetrics(bar, cand);
        shiftedCount++;
        items.push({ barId: bar.id, mark: bar.mark, action: 'shift', axis, shiftMm: round1(off), reason });
        return true;
      }
    }
    return false;
  };

  const w1Bars = bars.filter((b) => b.mark === 'W1');

  // 1. 竪壁主筋・差し筋 (S1s, S1cs, S1a, S1b, S1c, S2s, S2): Z方向局部シフト（翼壁 W1 とも非干渉）
  const stemMarks = new Set(['S1s', 'S1cs', 'S1a', 'S1b', 'S1c', 'S2s', 'S2']);
  for (const bar of bars) {
    if (!stemMarks.has(bar.mark)) continue;
    tryAxisShift(bar, 'z', -zLimStem, zLimStem, 360, 15, [
      { bars: w1Bars, minGap: 8, reason: 'wing' },
    ]);
  }

  // 2. フーチング主筋・帯筋 (F1, F3, F5): Z方向局部シフト（杭頭鉄筋 PH ＆ F3は確定竪壁差し筋とも非干渉）
  const stemBarsForF3 = bars.filter((b) => stemMarks.has(b.mark));
  const zLimF = g.W * 0.5 - c - rFoot;
  const zLimF5 = g.W * 0.5 - c - rDist - 1;
  for (const bar of bars) {
    if (bar.mark === 'F1') {
      tryAxisShift(bar, 'z', -zLimF, zLimF, 360, 15);
    } else if (bar.mark === 'F3') {
      tryAxisShift(bar, 'z', -zLimF, zLimF, 360, 15, [
        { bars: stemBarsForF3, minGap: 6, reason: 'footing' },
      ]);
    } else if (bar.mark === 'F5') {
      tryAxisShift(bar, 'z', -zLimF5, zLimF5, 360, 15);
    }
  }

  // 3. フーチング配力筋 (F2, F4): X方向局部シフト（杭頭鉄筋 PH と非干渉）
  const xLimFDistMin = c + dFoot + rDist;
  const xLimFDistMax = g.Bf - c - dFoot - rDist;
  for (const bar of bars) {
    if (bar.mark === 'F2' || bar.mark === 'F4') {
      tryAxisShift(bar, 'x', xLimFDistMin, xLimFDistMax, 360, 15);
    }
  }

  // 4. 胸壁主筋・ハンチ斜め筋 (P1, P1h): Z方向局部シフト（ANC・障害物・S1a・W1 と非干渉）
  const s1aBars = bars.filter((b) => b.mark === 'S1a');
  const zLimP = g.W * 0.5 - sideClearStem - dDist - rP;
  for (const bar of bars) {
    if (bar.mark === 'P1' || bar.mark === 'P1h') {
      tryAxisShift(bar, 'z', -zLimP, zLimP, 360, 15, [
        { bars: s1aBars, minGap: 5, reason: 'parapet' },
        { bars: w1Bars, minGap: 5, reason: 'parapet' },
      ]);
    }
  }

  // 5. 支承座補強筋 (B1x: Zシフト / B1z: Xシフト — 支承台座かぶり範囲内でアンカー回避)
  for (const bar of bars) {
    if (bar.mark === 'B1x' && bar.meta) {
      const { pedCz, zLim } = bar.meta;
      tryAxisShift(bar, 'z', pedCz - zLim, pedCz + zLim, Math.max(240, zLim), 10);
    } else if (bar.mark === 'B1z' && bar.meta) {
      const { pedCx, xLim } = bar.meta;
      tryAxisShift(bar, 'x', pedCx - xLim, pedCx + xLim, Math.max(220, xLim), 10);
    }
  }

  // 6. 帯鉄筋 (S4b: Zシフト / S4a: Yシフト)
  const yTieMin = g.tf + c + rDist + 10;
  const yTieMax = g.ySeat - c - dMain - dDist - 12;
  for (const bar of bars) {
    if (bar.mark === 'S4b') {
      if (!tryAxisShift(bar, 'z', -zTieOuter + 18, zTieOuter - 18, 360, 15)) {
        tryAxisShift(bar, 'y', yTieMin, yTieMax, 240, 15);
      }
    } else if (bar.mark === 'S4a') {
      tryAxisShift(bar, 'y', yTieMin, yTieMax, 240, 15);
    }
  }

  // 7. 水平配力筋 (S3, P2): まず Y シフトを試み、巨大箱抜き等で回避不可なら障害物区間を綺麗に開口分断
  const splitExtraBars = [];
  const removeIndices = new Set();

  for (let idx = 0; idx < bars.length; idx++) {
    const bar = bars[idx];
    if (bar.mark !== 'S3' && bar.mark !== 'P2') continue;
    const yLo = bar.mark === 'S3' ? (g.tf + c + rDist + 10) : (g.ySeat + c + rDist + 10);
    const yHi = bar.mark === 'S3' ? (g.ySeat - c - dMain - rDist - 10) : (g.H - c - dP - rDist - 10);

    const initConflict = hasConflict(bar, bar.pts);
    if (!initConflict) continue;

    // まず小幅 Y シフトで回避（水抜きパイプ等は上下シフトで1本通し維持できる）
    if (tryAxisShift(bar, 'y', yLo, yHi, 140, 15)) continue;

    // 回避できない場合（落橋防止箱抜き・アンカーボルト貫通）：Z方向の禁止区間を抽出して開口分断
    if (bar.pts.length === 2) {
      const [x0, y0, z0] = bar.pts[0];
      const [x1, y1, z1] = bar.pts[1];
      if (Math.abs(x0 - x1) < 1 && Math.abs(y0 - y1) < 1) {
        const zStart = Math.min(z0, z1);
        const zEnd = Math.max(z0, z1);
        const rBar = rad(bar.dia);
        const blocked = [];

        for (const anc of anchors) {
          const specA = REBAR_SPECS[anc.dia] || REBAR_SPECS[36];
          const req = (specA.maxDia + maxDia(bar.dia)) * 0.5 + 12;
          const a0 = anc.pts[0];
          const a1 = anc.pts[1];
          const yMinA = Math.min(a0[1], a1[1]);
          const yMaxA = Math.max(a0[1], a1[1]);
          if (y0 >= yMinA - req && y0 <= yMaxA + req && Math.abs(x0 - a0[0]) < req) {
            const dzSpan = Math.sqrt(Math.max(0, req * req - (x0 - a0[0]) * (x0 - a0[0]))) + 6;
            blocked.push([a0[2] - dzSpan, a0[2] + dzSpan]);
          }
        }
        for (const obs of obstacles) {
          const req = rBar + 18;
          if (obs.kind === 'cylinder_x') {
            if (x0 >= obs.minX - req && x0 <= obs.maxX + req && Math.abs(y0 - obs.cy) < obs.radius + req) {
              const rEff = obs.radius + req;
              const dzSpan = Math.sqrt(Math.max(0, rEff * rEff - (y0 - obs.cy) * (y0 - obs.cy))) + 8;
              blocked.push([obs.cz - dzSpan, obs.cz + dzSpan]);
            }
          } else {
            if (
              x0 >= obs.minX - req && x0 <= obs.maxX + req &&
              y0 >= obs.minY - req && y0 <= obs.maxY + req
            ) {
              blocked.push([obs.minZ - req, obs.maxZ + req]);
            }
          }
        }

        if (blocked.length > 0) {
          blocked.sort((a, b) => a[0] - b[0]);
          const merged = [blocked[0].slice()];
          for (let i = 1; i < blocked.length; i++) {
            const last = merged[merged.length - 1];
            if (blocked[i][0] <= last[1]) {
              last[1] = Math.max(last[1], blocked[i][1]);
            } else {
              merged.push(blocked[i].slice());
            }
          }

          const segments = [];
          let curZ = zStart;
          for (const [bLo, bHi] of merged) {
            const segEnd = Math.min(bLo, zEnd);
            if (segEnd - curZ >= 120) {
              segments.push([curZ, segEnd]);
            }
            curZ = Math.max(curZ, bHi);
          }
          if (zEnd - curZ >= 120) {
            segments.push([curZ, zEnd]);
          }

          if (segments.length > 0) {
            // 先頭セグメントで元のバーを更新、残りセグメントを追加バーとして生成
            rebuildBarMetrics(bar, [[x0, y0, segments[0][0]], [x0, y0, segments[0][1]]]);
            for (let s = 1; s < segments.length; s++) {
              const clonePts = [
                [round2(x0), round2(y0), round2(segments[s][0])],
                [round2(x0), round2(y0), round2(segments[s][1])],
              ];
              const len = round1(polylineLengthMm(clonePts));
              const sp = REBAR_SPECS[bar.dia] || REBAR_SPECS[16];
              splitExtraBars.push({
                ...bar,
                id: `${bar.id}b${s}`,
                pts: clonePts,
                lengthMm: len,
                weightKg: round3((len / 1000) * sp.unitWeight),
              });
            }
            splitCount++;
            items.push({ barId: bar.id, mark: bar.mark, action: 'split', axis: 'z', shiftMm: 0, reason: initConflict });
          } else {
            // 開口で全長分断された場合の安全除去（現実的にはほぼ起きないがゼロ件化を保証）
            removeIndices.add(idx);
          }
        }
      }
    }
  }

  if (removeIndices.size > 0) {
    for (let i = bars.length - 1; i >= 0; i--) {
      if (removeIndices.has(i)) bars.splice(i, 1);
    }
  }
  if (splitExtraBars.length > 0) {
    bars.push(...splitExtraBars);
  }

  // 8. 翼壁水平主筋 W1 と竪壁/胸壁主筋に残干渉があれば、水平辺・フック端それぞれのかぶり境界と
  //    桁座高さ上限（竪壁定着バーの胸壁飛び出し防止）を厳密に守って微小 Y シフト
  if (g.Lw > 2 * c + 120 && w1Bars.length > 0) {
    const botSlope = (g.yWingTipBot - g.yWingRootBot) / g.Lw;
    const botSlopeSec = Math.hypot(1, botSlope);
    const stemAll = bars.filter((b) => stemMarks.has(b.mark));
    const parapetAll = bars.filter((b) => b.mark === 'P1' || b.mark === 'P1h');
    const w1Extra = [
      { bars: stemAll, minGap: 8, reason: 'wing' },
      { bars: parapetAll, minGap: 5, reason: 'parapet' },
    ];
    const w1Offsets = buildOffsetSearchOrder(120, 10);
    for (const bar of w1Bars) {
      const reason = hasConflict(bar, bar.pts, w1Extra);
      if (!reason) continue;
      const xAnchor = bar.pts[0][0];
      const yHook = bar.pts[0][1];
      const yHoriz = bar.pts[1][1];
      const xTip = bar.pts[2][0];
      const yHorizMin = g.yWingRootBot + botSlope * Math.max(0, xTip - g.xStemBack) + (c + rWing) * botSlopeSec;
      const anchorInStemOnly = xAnchor < g.xParapetFront + c + rWing - 0.1;
      const yHorizMax = anchorInStemOnly ? (g.ySeat - c - rWing) : (g.yWingTop - c - rWing);
      const yHookMin = g.tf + c + rWing;
      const yHookMax = yHorizMax;

      for (const off of w1Offsets) {
        const nyHoriz = yHoriz + off;
        const nyHook = yHook + off;
        if (nyHoriz < yHorizMin - 0.1 || nyHoriz > yHorizMax + 0.1) continue;
        if (nyHook < yHookMin - 0.1 || nyHook > yHookMax + 0.1) continue;
        const cand = shiftPts(bar.pts, 0, off, 0);
        if (!hasConflict(bar, cand, w1Extra)) {
          rebuildBarMetrics(bar, cand);
          shiftedCount++;
          items.push({ barId: bar.id, mark: bar.mark, action: 'shift', axis: 'y', shiftMm: round1(off), reason });
          break;
        }
      }
    }
  }

  return {
    active: true,
    anchorsFixed: true,
    pilesFixed: true,
    obstaclesFixed: true,
    shiftedCount,
    splitCount,
    totalAdjusted: shiftedCount + splitCount,
    items,
  };
}

/**
 * 現場で実際に問題となる 3D 幾何干渉ペアを厳密検知する。
 * 通常の直交結束点（例: S1-S3, F1-F2, P1-P2, W1-W2）は意図的接触のため除外。
 */
function detectClashes(bars, geom = null) {
  const aabbs = bars.map(computeBarAABB);

  const byMark = new Map();
  bars.forEach((bar, idx) => {
    if (!byMark.has(bar.mark)) byMark.set(bar.mark, []);
    byMark.get(bar.mark).push({ bar, aabb: aabbs[idx] });
  });

  const getGroup = (marks) => {
    const out = [];
    for (const m of marks) {
      const list = byMark.get(m);
      if (list) out.push(...list);
    }
    return out;
  };

  const checkRules = [
    // ① 支承アンカーボルト vs 竪壁主鉄筋・差し筋・配力筋・帯鉄筋・胸壁筋・支承座補強筋
    {
      groupA: getGroup(['ANC']),
      groupB: getGroup(['S1s', 'S1cs', 'S1a', 'S1b', 'S1c', 'S2s', 'S2', 'S3', 'S4a', 'S4b', 'P1', 'P1h', 'P2', 'B1x', 'B1z']),
      type: 'anchor',
      minGap: 10,
      desc: '支承アンカー干渉',
    },
    // ② 翼壁水平定着筋 vs 竪壁背面/前面主鉄筋・差し筋（1段目・2段目含む）
    {
      groupA: getGroup(['W1']),
      groupB: getGroup(['S1s', 'S1cs', 'S1a', 'S1b', 'S1c', 'S2s', 'S2']),
      type: 'wing',
      minGap: 8,
      desc: '翼壁定着・竪壁主筋干渉',
    },
    // ③ フーチング上端主鉄筋 vs 竪壁差し筋・主鉄筋（底版貫通部の同 Z 座標衝突）
    {
      groupA: getGroup(['F3']),
      groupB: getGroup(['S1s', 'S1cs', 'S1a', 'S1b', 'S1c', 'S2s', 'S2']),
      type: 'footing',
      minGap: 6,
      desc: 'フーチング上端筋・竪壁差し筋干渉',
    },
    // ④ 胸壁主鉄筋・ハンチ斜め筋 vs 竪壁通し主鉄筋・翼壁定着筋
    {
      groupA: getGroup(['P1', 'P1h']),
      groupB: getGroup(['S1a', 'W1']),
      type: 'parapet',
      minGap: 5,
      desc: '胸壁・隅角部鉄筋干渉',
    },
    // ⑤ 杭頭定着主鉄筋 vs フーチング主筋・配力筋・帯筋・竪壁差し筋
    {
      groupA: getGroup(['PH']),
      groupB: getGroup(['F1', 'F2', 'F3', 'F4', 'F5', 'S1s', 'S1cs', 'S2s']),
      type: 'pile',
      minGap: 8,
      desc: '杭頭鉄筋・底版配筋干渉',
    },
  ];

  const rawClashes = [];

  for (const rule of checkRules) {
    for (const itemA of rule.groupA) {
      const specA = REBAR_SPECS[itemA.bar.dia] || REBAR_SPECS[16];
      for (const itemB of rule.groupB) {
        const specB = REBAR_SPECS[itemB.bar.dia] || REBAR_SPECS[16];
        const physTouchDist = (specA.maxDia + specB.maxDia) * 0.5;
        const requiredDistMm = physTouchDist + rule.minGap;

        if (!aabbNear(itemA.aabb, itemB.aabb, requiredDistMm)) continue;

        const res = barToBarDistance3D(itemA.bar, itemB.bar);
        if (res.dist < requiredDistMm - 1e-4) {
          const penetrationMm = round1(requiredDistMm - res.dist);
          const centerDistMm = round1(res.dist);
          const isPhysicalHit = res.dist < physTouchDist - 0.1;
          const severity = isPhysicalHit ? 'error' : 'warn';
          const pointMm = res.mid.map(round1);

          rawClashes.push({
            severity,
            type: rule.type,
            barA: {
              id: itemA.bar.id,
              mark: itemA.bar.mark,
              name: itemA.bar.name,
              shortName: itemA.bar.shortName,
              dia: itemA.bar.dia,
            },
            barB: {
              id: itemB.bar.id,
              mark: itemB.bar.mark,
              name: itemB.bar.name,
              shortName: itemB.bar.shortName,
              dia: itemB.bar.dia,
            },
            pointMm,
            centerDistMm,
            requiredDistMm: round1(requiredDistMm),
            penetrationMm,
            message: `${rule.desc}: ${itemA.bar.mark}(${specA.mark}) と ${itemB.bar.mark}(${specB.mark}) が中心距離 ${centerDistMm}mm（必要 ${round1(requiredDistMm)}mm｜${isPhysicalHit ? '物理貫通' : 'クリアランス不足'} ${penetrationMm}mm）`,
          });
        }
      }
    }
  }

  // ⑥ 3D 障害物（落橋防止箱抜き・水抜きパイプ等） vs 全一般鉄筋
  const obstacles = Array.isArray(geom?.obstacles) ? geom.obstacles : [];
  if (obstacles.length > 0) {
    const OBS_MIN_GAP = 15;
    for (const obs of obstacles) {
      const obsBox = {
        minX: obs.minX, maxX: obs.maxX,
        minY: obs.minY, maxY: obs.maxY,
        minZ: obs.minZ, maxZ: obs.maxZ,
      };
      for (let i = 0; i < bars.length; i++) {
        const bar = bars[i];
        if (bar.isAnchor || bar.isPileBar) continue;
        const specB = REBAR_SPECS[bar.dia] || REBAR_SPECS[16];
        const physTouchDist = specB.maxDia * 0.5;
        const requiredDistMm = physTouchDist + OBS_MIN_GAP;

        if (!aabbNear(obsBox, aabbs[i], requiredDistMm)) continue;

        const res = barToObstacleDistance3D(bar, obs);
        if (res.dist < requiredDistMm - 1e-4) {
          const penetrationMm = round1(requiredDistMm - res.dist);
          const centerDistMm = round1(res.dist);
          const isPhysicalHit = res.dist < physTouchDist - 0.1;
          const severity = isPhysicalHit ? 'error' : 'warn';
          const pointMm = res.mid.map(round1);

          rawClashes.push({
            severity,
            type: 'obstacle',
            barA: {
              id: obs.id,
              mark: obs.code,
              name: obs.name,
              shortName: obs.shortName,
              dia: 0,
            },
            barB: {
              id: bar.id,
              mark: bar.mark,
              name: bar.name,
              shortName: bar.shortName,
              dia: bar.dia,
            },
            pointMm,
            centerDistMm,
            requiredDistMm: round1(requiredDistMm),
            penetrationMm,
            message: `${obs.name}干渉: ${obs.id} と ${bar.mark}(${specB.mark}) の離隔 ${centerDistMm}mm（必要 ${round1(requiredDistMm)}mm｜${isPhysicalHit ? '物理貫通' : '離隔不足'} ${penetrationMm}mm）`,
          });
        }
      }
    }
  }

  // 深刻度順（error 優先 → penetrationMm 降順 → 座標順）にソート
  rawClashes.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1;
    if (Math.abs(b.penetrationMm - a.penetrationMm) > 0.05) {
      return b.penetrationMm - a.penetrationMm;
    }
    if (a.pointMm[2] !== b.pointMm[2]) return a.pointMm[2] - b.pointMm[2];
    if (a.pointMm[0] !== b.pointMm[0]) return a.pointMm[0] - b.pointMm[0];
    return a.pointMm[1] - b.pointMm[1];
  });

  // 縦列反復する同一マークペアを代表化して見やすく整理（anchor は全件保持）
  const filtered = [];
  for (const cl of rawClashes) {
    if (cl.type === 'anchor') {
      filtered.push(cl);
      continue;
    }
    const duplicate = filtered.some((ex) => {
      if (ex.type !== cl.type) return false;
      if (ex.barA.mark !== cl.barA.mark || ex.barB.mark !== cl.barB.mark) return false;
      const dx = ex.pointMm[0] - cl.pointMm[0];
      const dy = ex.pointMm[1] - cl.pointMm[1];
      const dz = ex.pointMm[2] - cl.pointMm[2];
      return Math.hypot(dx, dz) < 40 && Math.abs(dy) < 500;
    });
    if (!duplicate) {
      filtered.push(cl);
    }
    if (filtered.length >= 80) break;
  }

  return filtered.map((cl, idx) => ({
    id: `CL-${String(idx + 1).padStart(2, '0')}`,
    ...cl,
  }));
}

// ============================================================================
// 数量・加工帳・各種照査の集計
// ============================================================================

function computeQuantitiesAndBarList(g, bars) {
  // コンクリート体積 [m³]
  const footingVolM3 = (g.Bf * g.tf * g.W) / 1e9;
  const stemVolM3 = (g.ts * g.Hs * g.W) / 1e9;
  const haunchAreaMm2 =
    0.5 * g.haunchSize * g.haunchSize +
    0.5 * g.backHaunchSize * g.backHaunchSize;
  const parapetVolM3 = ((g.tp * g.Hp + haunchAreaMm2) * g.W) / 1e9;
  const wingVolM3 = g.Lw > 0
    ? (2 * g.tw * 0.5 * ((g.H - g.yWingRootBot) + (g.H - g.yWingTipBot)) * g.Lw) / 1e9
    : 0;
  const pedestalVolM3 = g.pedestals.reduce(
    (sum, ped) => sum + (ped.lenX * ped.widZ * ped.h) / 1e9,
    0
  );
  const concreteVolM3 = footingVolM3 + stemVolM3 + parapetVolM3 + wingVolM3 + pedestalVolM3;

  // 加工帳（マーク別集計：底版帯筋 F5・竪壁差し筋 S1s/S1cs/S2s・杭頭鉄筋 PH/PHt を含む）
  const markOrder = [
    'F1', 'F2', 'F3', 'F4', 'F5',
    'S1s', 'S1cs', 'S1a', 'S1b', 'S1c', 'S2s', 'S2', 'S3', 'S4a', 'S4b',
    'P1', 'P1h', 'P2', 'W1', 'W2', 'B1x', 'B1z', 'PH', 'PHt', 'ANC',
  ];
  const groupMap = new Map();

  let rebarCount = 0;
  let rebarTotalLenMm = 0;
  let rebarWeightKg = 0;
  let anchorCount = 0;
  const byDiaMap = new Map();

  for (const bar of bars) {
    const spec = REBAR_SPECS[bar.dia] || REBAR_SPECS[16];
    if (!groupMap.has(bar.mark)) {
      groupMap.set(bar.mark, {
        mark: bar.mark,
        name: bar.name,
        shortName: bar.shortName,
        layer: bar.layer,
        step: bar.step,
        dia: bar.dia,
        diaLabel: spec.mark,
        shapeType: bar.shapeType,
        isAnchor: bar.isAnchor,
        count: 0,
        sumLenMm: 0,
        unitWeightKgM: spec.unitWeight,
        totalWeightKg: 0,
        shapeSet: new Set(),
      });
    }
    const grp = groupMap.get(bar.mark);
    grp.count += 1;
    grp.sumLenMm += bar.lengthMm;
    grp.totalWeightKg += bar.weightKg;
    grp.shapeSet.add(bar.shapeType);

    if (bar.isAnchor) {
      anchorCount += 1;
    } else {
      rebarCount += 1;
      rebarTotalLenMm += bar.lengthMm;
      rebarWeightKg += bar.weightKg;

      if (!byDiaMap.has(bar.dia)) {
        byDiaMap.set(bar.dia, {
          dia: bar.dia,
          diaLabel: spec.mark,
          count: 0,
          sumLenMm: 0,
          totalWeightKg: 0,
        });
      }
      const dGrp = byDiaMap.get(bar.dia);
      dGrp.count += 1;
      dGrp.sumLenMm += bar.lengthMm;
      dGrp.totalWeightKg += bar.weightKg;
    }
  }

  const barList = [];
  for (const mark of markOrder) {
    const grp = groupMap.get(mark);
    if (!grp) continue;
    barList.push({
      mark: grp.mark,
      name: grp.name,
      shortName: grp.shortName,
      layer: grp.layer,
      step: grp.step,
      dia: grp.dia,
      diaLabel: grp.diaLabel,
      shapeType: Array.from(grp.shapeSet).join('/'),
      isAnchor: grp.isAnchor,
      count: grp.count,
      unitLenMm: round1(grp.sumLenMm / grp.count),
      totalLenM: round2(grp.sumLenMm / 1000),
      unitWeightKgM: grp.unitWeightKgM,
      totalWeightKg: round1(grp.totalWeightKg),
    });
  }

  const byDia = Array.from(byDiaMap.values())
    .sort((a, b) => a.dia - b.dia)
    .map((d) => ({
      dia: d.dia,
      diaLabel: d.diaLabel,
      count: d.count,
      totalLenM: round2(d.sumLenMm / 1000),
      totalWeightKg: round1(d.totalWeightKg),
    }));

  const rebarTotalLenM = round2(rebarTotalLenMm / 1000);
  const rebarWeightKgRounded = round1(rebarWeightKg);
  const rebarWeightTon = round3(rebarWeightKg / 1000);
  const rebarRatioKgM3 = concreteVolM3 > 0 ? round1(rebarWeightKg / concreteVolM3) : 0;

  // 杭基礎数量（杭基礎選択時のみ集計、躯体コンクリート体積には混入しない）
  const pilesArr = Array.isArray(g.piles) ? g.piles : [];
  const pileCount = pilesArr.length;
  const pileTotalLenM = pileCount > 0 ? round1(pilesArr.reduce((s, pl) => s + (pl.designLenM || 12), 0)) : 0;
  const pileVolM3 = pileCount > 0
    ? round2(pilesArr.reduce((s, pl) => s + Math.PI * Math.pow((pl.dia / 1000) * 0.5, 2) * (pl.designLenM || 12), 0))
    : 0;

  return {
    barList,
    anchorCount,
    quantities: {
      concreteVolM3: round2(concreteVolM3),
      footingVolM3: round2(footingVolM3),
      stemVolM3: round2(stemVolM3),
      parapetVolM3: round2(parapetVolM3),
      wingVolM3: round2(wingVolM3),
      pedestalVolM3: round3(pedestalVolM3),
      rebarCount,
      rebarTotalLenM,
      rebarWeightKg: rebarWeightKgRounded,
      rebarWeightTon,
      rebarRatioKgM3,
      byDia,
      pileCount,
      pileTotalLenM,
      pileVolM3,
    },
  };
}

function buildChecks(p, clashes, quantities, anchorCount, layer2StepX) {
  // 1. 干渉照査
  const errorCount = clashes.filter((c) => c.severity === 'error').length;
  const warnCount = clashes.filter((c) => c.severity === 'warn').length;
  const clashOk = clashes.length === 0;
  const clashCheck = {
    ok: clashOk,
    count: clashes.length,
    errorCount,
    warnCount,
    summary: clashOk
      ? 'OK（3D 実幾何干渉 0 件）'
      : `NG（干渉 ${clashes.length} 件：貫通 ${errorCount} 件・近接 ${warnCount} 件）`,
  };

  // 2. 純かぶり照査（二重閉じ括弧を避けたクリーンな表記）
  const requiredCover = p.envType === 'coastal' ? 90 : 70;
  const envLabel = p.envType === 'coastal'
    ? '塩害環境：海岸・凍結防止剤'
    : '一般環境：内陸・通常';
  const coverOk = p.cover >= requiredCover;
  const coverCheck = {
    ok: coverOk,
    actualMm: p.cover,
    requiredMm: requiredCover,
    envLabel,
    summary: coverOk
      ? `OK（純かぶり ${p.cover}mm >= 必要 ${requiredCover}mm｜${envLabel}）`
      : `NG（純かぶり ${p.cover}mm < 必要 ${requiredCover}mm：${requiredCover - p.cover}mm 不足｜${envLabel}）`,
  };

  // 3. 最小あき・施工性（バイブレーター挿入性）照査
  const dMain = maxDia(p.mainDia);
  const dDist = maxDia(p.distDia);
  const horizClearMm = round1(p.mainPitch - dMain);
  const layer2ClearMm = p.mainLayers === 2 ? round1(layer2StepX - dMain) : null;
  const clearMm = p.mainLayers === 2
    ? round1(Math.min(horizClearMm - dDist, layer2ClearMm))
    : horizClearMm;
  const requiredSpacingMm = Math.max(
    40,
    Math.ceil((p.aggregateMax * 4) / 3),
    Math.ceil(1.5 * p.mainDia)
  );
  const vibratorMinMm = 60;
  const spacingOk = clearMm >= requiredSpacingMm;
  const vibratorOk = clearMm >= vibratorMinMm;

  let spacingSummary;
  if (spacingOk && vibratorOk) {
    spacingSummary = `OK（最小純あき ${clearMm}mm >= 必要 ${requiredSpacingMm}mm・バイブレーター可）`;
  } else if (!spacingOk && !vibratorOk) {
    spacingSummary = `NG（最小純あき ${clearMm}mm < 必要 ${requiredSpacingMm}mm かつ バイブレーター不可 < ${vibratorMinMm}mm）`;
  } else if (!spacingOk) {
    spacingSummary = `NG（最小純あき ${clearMm}mm < 必要 ${requiredSpacingMm}mm）`;
  } else {
    spacingSummary = `注意（最小純あき ${clearMm}mm < バイブレーター推奨 ${vibratorMinMm}mm）`;
  }

  const spacingCheck = {
    ok: spacingOk,
    clearMm,
    requiredMm: requiredSpacingMm,
    vibratorOk,
    vibratorMinMm,
    layer2ClearMm,
    summary: spacingSummary,
  };

  // 4. 単位鉄筋量（鉄筋比）照査
  const minRecommended = 65;
  const maxRecommended = 140;
  const ratioOk =
    quantities.rebarRatioKgM3 >= minRecommended &&
    quantities.rebarRatioKgM3 <= maxRecommended;
  const ratioCheck = {
    ok: ratioOk,
    concreteVolM3: quantities.concreteVolM3,
    rebarWeightKg: quantities.rebarWeightKg,
    rebarWeightTon: quantities.rebarWeightTon,
    rebarRatioKgM3: quantities.rebarRatioKgM3,
    minRecommended,
    maxRecommended,
    anchorCount,
    summary: ratioOk
      ? `OK（単位鉄筋量 ${quantities.rebarRatioKgM3} kg/m³：推奨 ${minRecommended}〜${maxRecommended} kg/m³ 範囲内）`
      : `注意（単位鉄筋量 ${quantities.rebarRatioKgM3} kg/m³：推奨 ${minRecommended}〜${maxRecommended} kg/m³ 範囲外）`,
  };

  const overallOk =
    clashCheck.ok &&
    coverCheck.ok &&
    spacingCheck.ok &&
    spacingCheck.vibratorOk &&
    ratioCheck.ok;

  return {
    overallOk,
    clash: clashCheck,
    cover: coverCheck,
    spacing: spacingCheck,
    ratio: ratioCheck,
  };
}

// ============================================================================
// メインモデル生成関数 & 自動干渉回避ソルバー
// ============================================================================

/**
 * 逆T式橋台の完全な 3D 幾何・配筋・干渉・照査・数量モデルを生成する。
 * @param {Partial<typeof DEFAULT_PARAMS>} rawParams
 */
export function generateAbutmentModel(rawParams = {}) {
  const params = sanitizeParams(rawParams);
  const geom = buildGeometry(params);
  const { bars, layer2StepX, splice } = buildBars(params, geom);
  const avoidance = params.avoidObstacles
    ? applyLocalRebarAvoidance(bars, params, geom)
    : {
        active: false,
        anchorsFixed: true,
        pilesFixed: true,
        obstaclesFixed: true,
        shiftedCount: 0,
        splitCount: 0,
        totalAdjusted: 0,
        items: [],
      };
  const clashes = detectClashes(bars, geom);
  const { barList, anchorCount, quantities } = computeQuantitiesAndBarList(geom, bars);
  const checks = buildChecks(params, clashes, quantities, anchorCount, layer2StepX);

  return {
    params,
    geom,
    bars,
    barList,
    clashes,
    checks,
    quantities,
    splice,
    avoidance,
  };
}

/**
 * 3D 幾何干渉件数を 0 件（または最小）にする最小変更パラメータパッチを探索する。
 * @param {Partial<typeof DEFAULT_PARAMS>} rawParams
 * @returns {Partial<typeof DEFAULT_PARAMS>}
 */
export function computeAutoResolvePatch(rawParams = {}) {
  const base = sanitizeParams(rawParams);
  const baseModel = generateAbutmentModel(base);
  if (baseModel.clashes.length === 0) {
    return {};
  }

  let bestCount = baseModel.clashes.length;
  let bestPatch = {};

  const evalCandidate = (patch) => {
    const merged = sanitizeParams({ ...base, ...patch });
    const geom = buildGeometry(merged);
    const { bars } = buildBars(merged, geom);
    if (merged.avoidObstacles) {
      applyLocalRebarAvoidance(bars, merged, geom);
    }
    const clashes = detectClashes(bars, geom);
    if (clashes.length < bestCount) {
      bestCount = clashes.length;
      const minimal = {};
      for (const key of Object.keys(patch)) {
        if (merged[key] !== base[key]) {
          minimal[key] = merged[key];
        }
      }
      bestPatch = minimal;
    }
    return clashes.length;
  };

  // Stage 1: anchorShiftZ のみの調整（0 優先 → ±10 刻み）
  const shiftCandidates = [0];
  for (let s = 10; s <= 120; s += 10) {
    shiftCandidates.push(-s, s);
  }
  for (const s of shiftCandidates) {
    if (s === base.anchorShiftZ) continue;
    if (evalCandidate({ anchorShiftZ: s }) === 0) return bestPatch;
  }

  // Stage 2: フーチングピッチ整合 (footPitch = mainPitch) + anchorShiftZ 調整
  if (base.footPitch !== base.mainPitch) {
    for (const s of [base.anchorShiftZ, 0, -20, 20, -40, 40, -60, 60]) {
      if (evalCandidate({ footPitch: base.mainPitch, anchorShiftZ: s }) === 0) {
        return bestPatch;
      }
    }
  }

  // Stage 3: 主鉄筋ピッチ・フーチングピッチ・アンカーシフトの組合せ探索
  const pitchCandidates = [150, 175, 200, 125, 225, 250, 100];
  const coarseShifts = [0, -20, 20, -40, 40, -60, 60, -80, 80];
  for (const mp of pitchCandidates) {
    for (const s of coarseShifts) {
      if (evalCandidate({ mainPitch: mp, footPitch: mp, anchorShiftZ: s }) === 0) {
        return bestPatch;
      }
    }
  }

  // Stage 4: 翼壁隅角の極端な過密に対し、翼壁厚 tw も含めて探索
  const twCandidates = [base.tw, base.tw + 50, base.tw - 50, 450, 500, 400]
    .filter((v, i, a) => v >= 300 && v <= 700 && a.indexOf(v) === i);
  for (const tw of twCandidates) {
    for (const mp of [150, 175, 200, 225, 250]) {
      for (const s of [0, -30, 30, -60, 60]) {
        if (evalCandidate({ tw, mainPitch: mp, footPitch: mp, anchorShiftZ: s }) === 0) {
          return bestPatch;
        }
      }
    }
  }

  return bestPatch;
}
