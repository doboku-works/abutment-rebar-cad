// ============================================================================
// ABUTMENT REBAR CAD — ASCII DXF (R12 / AC1009 互換) & CSV 加工帳エクスポータ
// ----------------------------------------------------------------------------
// ・汎用 2D/3D CAD ソフトで読み込みやすい
//   純 ASCII R12 (AC1009) 形式の 3 面配筋図（正面・側面断面・平面）を出力。
// ・寸法線・矢印・鉄筋記号引出注記・干渉印・図面枠・表題欄・全マーク数量表を収録。
// ・BOM 付 UTF-8 CSV 鉄筋加工帳（バーリスト）も出力（全行 11 列厳密整合）。
// ============================================================================

/** DXF R12 レイヤー定義（全 12 レイヤー、ACI 色番号・線種付き） */
export const DXF_LAYERS = [
  { name: '0',          color: 7,  ltype: 'CONTINUOUS' },
  { name: 'FRAME',      color: 7,  ltype: 'CONTINUOUS' },
  { name: 'CONCRETE',   color: 7,  ltype: 'CONTINUOUS' },
  { name: 'CENTER',     color: 8,  ltype: 'CENTER' },
  { name: 'HIDDEN',     color: 8,  ltype: 'DASHED' },
  { name: 'DIM',        color: 3,  ltype: 'CONTINUOUS' },
  { name: 'TEXT',       color: 2,  ltype: 'CONTINUOUS' },
  { name: 'REBAR_MAIN', color: 1,  ltype: 'CONTINUOUS' },
  { name: 'REBAR_DIST', color: 5,  ltype: 'CONTINUOUS' },
  { name: 'REBAR_SUB',  color: 6,  ltype: 'CONTINUOUS' },
  { name: 'ANCHOR',     color: 4,  ltype: 'CONTINUOUS' },
  { name: 'CLASH',      color: 30, ltype: 'CONTINUOUS' },
];

/** DXF 数値整形（NaN/Infinity をガード） */
function fmt(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0.00';
  return (Math.abs(n) < 1e-6 ? 0 : n).toFixed(2);
}

/** DXF 用純 ASCII サニタイザ（非 ASCII 文字を確実に除去） */
function toAscii(str) {
  return String(str ?? '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 鉄筋マーク → DXF レイヤー変換 */
function barToDxfLayer(bar) {
  if (bar.isAnchor || bar.mark === 'ANC') return 'ANCHOR';
  if (['F1', 'F3', 'S1s', 'S1cs', 'S1a', 'S1b', 'S1c', 'S2s', 'S2'].includes(bar.mark)) return 'REBAR_MAIN';
  if (['F2', 'F4', 'F5', 'S3', 'S4a', 'S4b'].includes(bar.mark)) return 'REBAR_DIST';
  return 'REBAR_SUB';
}

/** DXF R12 ビルダー（厳密な整数コード行＋値行ペア生成） */
class DxfR12Builder {
  constructor() {
    this.lines = [];
  }

  pair(code, value) {
    this.lines.push(String(Math.trunc(code)), String(value));
  }

  line(layer, x1, y1, x2, y2, ltype = null) {
    if (Math.hypot(x2 - x1, y2 - y1) < 0.05) return;
    this.pair(0, 'LINE');
    this.pair(8, layer);
    if (ltype) this.pair(6, ltype);
    this.pair(10, fmt(x1));
    this.pair(20, fmt(y1));
    this.pair(30, '0.00');
    this.pair(11, fmt(x2));
    this.pair(21, fmt(y2));
    this.pair(31, '0.00');
  }

  polyline2d(layer, pts, closed = false, ltype = null) {
    for (let i = 1; i < pts.length; i++) {
      this.line(layer, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], ltype);
    }
    if (closed && pts.length > 2) {
      this.line(layer, pts[pts.length - 1][0], pts[pts.length - 1][1], pts[0][0], pts[0][1], ltype);
    }
  }

  rect(layer, x, y, w, h, ltype = null) {
    this.polyline2d(
      layer,
      [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ],
      true,
      ltype
    );
  }

  circle(layer, cx, cy, r) {
    if (!(r > 0)) return;
    this.pair(0, 'CIRCLE');
    this.pair(8, layer);
    this.pair(10, fmt(cx));
    this.pair(20, fmt(cy));
    this.pair(30, '0.00');
    this.pair(40, fmt(r));
  }

  /** 塗潰し三角形（寸法矢印・引出矢印用：R12 標準 SOLID） */
  arrowSolid(layer, tipX, tipY, dirX, dirY, len = 140, halfW = 45) {
    const mag = Math.hypot(dirX, dirY);
    if (mag < 1e-6) return;
    const ux = dirX / mag;
    const uy = dirY / mag;
    const bx = tipX - ux * len;
    const by = tipY - uy * len;
    const nx = -uy * halfW;
    const ny = ux * halfW;
    this.pair(0, 'SOLID');
    this.pair(8, layer);
    this.pair(10, fmt(tipX));
    this.pair(20, fmt(tipY));
    this.pair(30, '0.00');
    this.pair(11, fmt(bx + nx));
    this.pair(21, fmt(by + ny));
    this.pair(31, '0.00');
    this.pair(12, fmt(bx - nx));
    this.pair(22, fmt(by - ny));
    this.pair(32, '0.00');
    this.pair(13, fmt(bx - nx));
    this.pair(23, fmt(by - ny));
    this.pair(33, '0.00');
  }

  /** ASCII テキスト（align: 'left' | 'center' | 'right'） */
  text(layer, x, y, height, rawText, rotDeg = 0, align = 'left') {
    const txt = toAscii(rawText);
    if (!txt) return;
    this.pair(0, 'TEXT');
    this.pair(8, layer);
    this.pair(7, 'STANDARD');
    this.pair(10, fmt(x));
    this.pair(20, fmt(y));
    this.pair(30, '0.00');
    this.pair(40, fmt(height));
    this.pair(1, txt);
    if (Math.abs(rotDeg) > 1e-4) {
      this.pair(50, fmt(rotDeg));
    }
    if (align === 'center') {
      this.pair(72, 1);
      this.pair(11, fmt(x));
      this.pair(21, fmt(y));
      this.pair(31, '0.00');
    } else if (align === 'right') {
      this.pair(72, 2);
      this.pair(11, fmt(x));
      this.pair(21, fmt(y));
      this.pair(31, '0.00');
    }
  }

  /** 水平寸法線（補助線＋寸法線＋両端矢印＋数値 TEXT） */
  dimHoriz(x1, x2, yRef, yDim, label, textH = 150) {
    const extSign = yDim >= yRef ? 1 : -1;
    this.line('DIM', x1, yRef + extSign * 60, x1, yDim + extSign * 120);
    this.line('DIM', x2, yRef + extSign * 60, x2, yDim + extSign * 120);
    this.line('DIM', x1, yDim, x2, yDim);
    const span = Math.abs(x2 - x1);
    const aLen = Math.min(130, span * 0.28);
    const aHalf = aLen * 0.32;
    const xL = Math.min(x1, x2);
    const xR = Math.max(x1, x2);
    this.arrowSolid('DIM', xL, yDim, -1, 0, aLen, aHalf);
    this.arrowSolid('DIM', xR, yDim, 1, 0, aLen, aHalf);
    const txt = label != null ? String(label) : String(Math.round(span));
    this.text('DIM', (xL + xR) * 0.5, yDim + 70, textH, txt, 0, 'center');
  }

  /** 鉛直寸法線（補助線＋寸法線＋両端矢印＋90°回転数値 TEXT） */
  dimVert(y1, y2, xRef, xDim, label, textH = 150) {
    const extSign = xDim >= xRef ? 1 : -1;
    this.line('DIM', xRef + extSign * 60, y1, xDim + extSign * 120, y1);
    this.line('DIM', xRef + extSign * 60, y2, xDim + extSign * 120, y2);
    this.line('DIM', xDim, y1, xDim, y2);
    const span = Math.abs(y2 - y1);
    const aLen = Math.min(130, span * 0.28);
    const aHalf = aLen * 0.32;
    const yB = Math.min(y1, y2);
    const yT = Math.max(y1, y2);
    this.arrowSolid('DIM', xDim, yB, 0, -1, aLen, aHalf);
    this.arrowSolid('DIM', xDim, yT, 0, 1, aLen, aHalf);
    const txt = label != null ? String(label) : String(Math.round(span));
    this.text('DIM', xDim - 75, (yB + yT) * 0.5, textH, txt, 90, 'center');
  }

  /** 引出線注記（対象点 → 折点 → 水平棚線＋ASCII テキスト） */
  leader(tx, ty, kx, ky, shelfLen, label, textH = 140) {
    this.line('TEXT', tx, ty, kx, ky);
    const dir = shelfLen >= 0 ? 1 : -1;
    this.line('TEXT', kx, ky, kx + shelfLen, ky);
    this.arrowSolid('TEXT', tx, ty, tx - kx, ty - ky, 110, 35);
    const textX = dir > 0 ? kx + 40 : kx + shelfLen + 40;
    this.text('TEXT', textX, ky + 45, textH, label, 0, 'left');
  }

  toString() {
    return this.lines.join('\r\n') + '\r\n';
  }
}

// ============================================================================
// 3 面配筋図描画ヘルパー
// ============================================================================

/** 側面断面図 (SECTION A-A: X -> u, Y -> v) */
function drawSectionView(dxf, model, ox, oy) {
  const { geom: g, params: p, bars, clashes } = model;
  const maxX = Math.max(g.Bf, g.xStemBack + g.Lw);

  // タイトル
  dxf.text('TEXT', ox + maxX * 0.5, oy + g.H + 1150, 260, 'SECTION A-A (SIDE ELEVATION)', 0, 'center');
  dxf.line('TEXT', ox + maxX * 0.5 - 2400, oy + g.H + 1060, ox + maxX * 0.5 + 2400, oy + g.H + 1060);

  // 1. 躯体コンクリート外形（桁座側入隅ハンチ haunchSize=80 を正確に描画）
  const bodyPoly = [
    [ox, oy],
    [ox + g.Bf, oy],
    [ox + g.Bf, oy + g.tf],
    [ox + g.xStemBack, oy + g.tf],
    [ox + g.xStemBack, oy + g.H],
    [ox + g.xParapetFront, oy + g.H],
  ];
  if (g.haunchSize > 0) {
    bodyPoly.push([ox + g.xParapetFront, oy + g.ySeat + g.haunchSize]);
    bodyPoly.push([ox + g.xParapetFront - g.haunchSize, oy + g.ySeat]);
  } else {
    bodyPoly.push([ox + g.xParapetFront, oy + g.ySeat]);
  }
  bodyPoly.push([ox + g.xStemFront, oy + g.ySeat]);
  bodyPoly.push([ox + g.xStemFront, oy + g.tf]);
  bodyPoly.push([ox, oy + g.tf]);
  dxf.polyline2d('CONCRETE', bodyPoly, true);

  // 施工目地・基準線
  dxf.line('HIDDEN', ox + g.xStemFront, oy + g.tf, ox + g.xStemBack, oy + g.tf, 'DASHED');
  dxf.line('HIDDEN', ox + g.xParapetFront, oy + g.ySeat, ox + g.xStemBack, oy + g.ySeat, 'DASHED');

  // 片持ち三角形ウイング外形（上辺水平 y=H、下辺が付け根 yWingRootBot から先端 yWingTipBot へ斜め切り上がり）
  if (g.Lw > 0) {
    dxf.polyline2d(
      'CONCRETE',
      [
        [ox + g.xStemBack, oy + g.yWingRootBot],
        [ox + g.xStemBack + g.Lw, oy + g.yWingTipBot],
        [ox + g.xStemBack + g.Lw, oy + g.H],
        [ox + g.xStemBack, oy + g.H],
      ],
      false
    );
  }

  // 支承座外形（代表 1 基を側面投影）
  if (g.pedestals.length > 0) {
    const ped = g.pedestals[0];
    dxf.rect('CONCRETE', ox + ped.cx - ped.lenX * 0.5, oy + g.ySeat, ped.lenX, ped.h);
  }

  // 2. 代表断面の鉄筋投影
  const seenKey = new Set();
  for (const bar of bars) {
    const layer = barToDxfLayer(bar);
    const p0 = bar.pts[0];
    const p1 = bar.pts[bar.pts.length - 1];
    const isZRun = bar.pts.length === 2 &&
      Math.abs(p1[0] - p0[0]) < 1 &&
      Math.abs(p1[1] - p0[1]) < 1 &&
      Math.abs(p1[2] - p0[2]) > 50;

    if (isZRun) {
      const k = `${bar.mark}:${Math.round(p0[0])}:${Math.round(p0[1])}`;
      if (seenKey.has(k)) continue;
      seenKey.add(k);
      dxf.circle(layer, ox + p0[0], oy + p0[1], Math.max(14, bar.dia * 0.7));
      continue;
    }

    const k = `${bar.mark}:${bar.shapeType}:${bar.pts.map((pt) => `${Math.round(pt[0])},${Math.round(pt[1])}`).join(';')}`;
    if (seenKey.has(k)) continue;
    seenKey.add(k);
    dxf.polyline2d(
      layer,
      bar.pts.map(([x, y]) => [ox + x, oy + y]),
      false
    );
  }

  // 3. 干渉マーカー（側面投影）
  for (const cl of clashes.slice(0, 20)) {
    const cx = ox + cl.pointMm[0];
    const cy = oy + cl.pointMm[1];
    dxf.circle('CLASH', cx, cy, 95);
    dxf.circle('CLASH', cx, cy, 145);
    dxf.text('CLASH', cx + 170, cy + 40, 120, cl.id, 0, 'left');
  }

  // 4. 寸法線
  dxf.dimHoriz(ox, ox + g.Btoe, oy, oy - 520, `${Math.round(g.Btoe)}`);
  dxf.dimHoriz(ox + g.Btoe, ox + g.xStemBack, oy, oy - 520, `${Math.round(g.ts)}`);
  dxf.dimHoriz(ox + g.xStemBack, ox + g.Bf, oy, oy - 520, `${Math.round(g.Bheel)}`);
  dxf.dimHoriz(ox, ox + g.Bf, oy, oy - 1020, `Bf=${Math.round(g.Bf)}`);

  dxf.dimHoriz(ox + g.xStemFront, ox + g.xParapetFront, oy + g.H, oy + g.H + 450, `${Math.round(g.seatDepth)}`);
  dxf.dimHoriz(ox + g.xParapetFront, ox + g.xStemBack, oy + g.H, oy + g.H + 450, `${Math.round(g.tp)}`);
  if (g.Lw > 0) {
    dxf.dimHoriz(ox + g.xStemBack, ox + g.xStemBack + g.Lw, oy + g.H, oy + g.H + 450, `Lw=${Math.round(g.Lw)}`);
  }

  dxf.dimVert(oy, oy + g.tf, ox, ox - 520, `${Math.round(g.tf)}`);
  dxf.dimVert(oy + g.tf, oy + g.ySeat, ox, ox - 520, `${Math.round(g.Hs)}`);
  dxf.dimVert(oy + g.ySeat, oy + g.H, ox, ox - 520, `${Math.round(g.Hp)}`);
  dxf.dimVert(oy, oy + g.H, ox, ox - 1020, `H=${Math.round(g.H)}`);

  // 5. 鉄筋記号引出注記
  dxf.leader(
    ox + g.xStemBack - p.cover,
    oy + g.tf + g.Hs * 0.72,
    ox + g.xStemBack + Math.max(g.Lw, 800) + 450,
    oy + g.tf + g.Hs * 0.78,
    1450,
    `S1a/b D${p.mainDia}@${p.mainPitch}${p.mainLayers === 2 ? ' (2L)' : ''}`
  );
  dxf.leader(
    ox + g.xStemFront + p.cover,
    oy + g.tf + g.Hs * 0.55,
    ox - 300,
    oy + g.tf + g.Hs * 0.55,
    -1350,
    `S2 D${p.mainDia}@${p.mainPitch * 2}`
  );
  dxf.leader(
    ox + g.Bf * 0.5,
    oy + g.tf - p.cover,
    ox + g.Bf + 350,
    oy + g.tf - 250,
    1350,
    `F1/F3 D${p.footDia}@${p.footPitch}`
  );
  if (g.pedestals.length > 0) {
    const ped = g.pedestals[0];
    dxf.leader(
      ox + ped.cx,
      oy + g.yPedTop + 80,
      ox + ped.cx - 420,
      oy + g.yPedTop + 850,
      -1350,
      `ANC M36x${g.pedestals.length * 4} / B1x,B1z D16`
    );
  }
  if (g.Lw > 0) {
    const wingMidY = (g.yWingRootBot + g.yWingTipBot + g.H * 2) * 0.25;
    dxf.leader(
      ox + g.xStemBack + g.Lw * 0.48,
      oy + wingMidY,
      ox + g.xStemBack + g.Lw + 320,
      oy + g.yWingTipBot - 250,
      1250,
      `W1 D${p.wingDia} / W2 D${p.distDia}`
    );
  }
}

/** 正面図 (FRONT VIEW: Z + W/2 -> u, Y -> v) */
function drawFrontView(dxf, model, ox, oy) {
  const { geom: g, params: p, bars, clashes } = model;
  const toU = (z) => ox + g.W * 0.5 + z;

  dxf.text('TEXT', ox + g.W * 0.5, oy + g.H + 1150, 260, 'FRONT VIEW (ELEVATION)', 0, 'center');
  dxf.line('TEXT', ox + g.W * 0.5 - 2100, oy + g.H + 1060, ox + g.W * 0.5 + 2100, oy + g.H + 1060);

  // 中心線 (Z = 0)
  dxf.line('CENTER', toU(0), oy - 350, toU(0), oy + g.H + 550, 'CENTER');

  // 躯体外形
  dxf.rect('CONCRETE', ox, oy, g.W, g.tf);
  dxf.rect('CONCRETE', ox, oy + g.tf, g.W, g.Hs);
  dxf.rect('CONCRETE', ox, oy + g.ySeat, g.W, g.Hp);

  // 左右片持ち三角形ウイングの背面投影（付け根下端 yWingRootBot 〜 天端 H、破線表現）
  if (g.Lw > 0) {
    dxf.rect('HIDDEN', ox, oy + g.yWingRootBot, g.tw, g.H - g.yWingRootBot, 'DASHED');
    dxf.rect('HIDDEN', ox + g.W - g.tw, oy + g.yWingRootBot, g.tw, g.H - g.yWingRootBot, 'DASHED');
    // 先端下端レベル (yWingTipBot = H - 400) の投影線
    dxf.line('HIDDEN', ox, oy + g.yWingTipBot, ox + g.tw, oy + g.yWingTipBot, 'DASHED');
    dxf.line('HIDDEN', ox + g.W - g.tw, oy + g.yWingTipBot, ox + g.W, oy + g.yWingTipBot, 'DASHED');
  }

  // 支承座
  for (const ped of g.pedestals) {
    dxf.rect('CONCRETE', toU(ped.cz - ped.widZ * 0.5), oy + g.ySeat, ped.widZ, ped.h);
  }

  // 鉄筋投影（正面視）
  const seen = new Set();
  for (const bar of bars) {
    const layer = barToDxfLayer(bar);
    const pts2d = bar.pts.map(([, y, z]) => [toU(z), oy + y]);
    const span = pts2d.reduce((acc, pt, i) => (
      i === 0 ? 0 : acc + Math.hypot(pt[0] - pts2d[i - 1][0], pt[1] - pts2d[i - 1][1])
    ), 0);
    if (span < 2) {
      const k = `C:${bar.mark}:${Math.round(pts2d[0][0])}:${Math.round(pts2d[0][1])}`;
      if (seen.has(k)) continue;
      seen.add(k);
      dxf.circle(layer, pts2d[0][0], pts2d[0][1], Math.max(12, bar.dia * 0.55));
      continue;
    }
    const k = `P:${bar.mark}:${Math.round(pts2d[0][0])},${Math.round(pts2d[0][1])}-${Math.round(pts2d[pts2d.length - 1][0])},${Math.round(pts2d[pts2d.length - 1][1])}`;
    if (seen.has(k)) continue;
    seen.add(k);
    dxf.polyline2d(layer, pts2d, false);
  }

  // 干渉マーカー（正面投影）
  for (const cl of clashes.slice(0, 20)) {
    const cx = toU(cl.pointMm[2]);
    const cy = oy + cl.pointMm[1];
    dxf.circle('CLASH', cx, cy, 95);
    dxf.circle('CLASH', cx, cy, 145);
  }

  // 寸法線
  dxf.dimHoriz(ox, ox + g.W, oy, oy - 620, `W=${Math.round(g.W)}`);
  if (g.Lw > 0) {
    dxf.dimHoriz(ox, ox + g.tw, oy + g.H, oy + g.H + 450, `tw=${Math.round(g.tw)}`);
    dxf.dimHoriz(ox + g.W - g.tw, ox + g.W, oy + g.H, oy + g.H + 450, `tw=${Math.round(g.tw)}`);
  }
  // 支承間隔寸法（2基時は 1 スパン、3基時は隣接支承ピッチをそれぞれ正確に表示）
  if (g.pedestals.length === 2) {
    const pL = g.pedestals[0];
    const pR = g.pedestals[1];
    dxf.dimHoriz(
      toU(pL.cz),
      toU(pR.cz),
      oy + g.yPedTop,
      oy + g.H + 450,
      `BEARING PITCH=${Math.round(pR.cz - pL.cz)}`
    );
  } else if (g.pedestals.length >= 3) {
    for (let i = 1; i < g.pedestals.length; i++) {
      const pPrev = g.pedestals[i - 1];
      const pCur = g.pedestals[i];
      dxf.dimHoriz(
        toU(pPrev.cz),
        toU(pCur.cz),
        oy + g.yPedTop,
        oy + g.H + 450,
        `${Math.round(pCur.cz - pPrev.cz)}`
      );
    }
    const pFirst = g.pedestals[0];
    const pLast = g.pedestals[g.pedestals.length - 1];
    dxf.dimHoriz(
      toU(pFirst.cz),
      toU(pLast.cz),
      oy + g.H + 450,
      oy + g.H + 830,
      `BEARING TOTAL=${Math.round(pLast.cz - pFirst.cz)}`
    );
  }
  dxf.dimVert(oy, oy + g.H, ox, ox - 560, `H=${Math.round(g.H)}`);

  // 引出注記
  dxf.leader(
    toU(0),
    oy + g.tf + g.Hs * 0.65,
    ox + g.W + 300,
    oy + g.tf + g.Hs * 0.7,
    1250,
    `S3 D${p.distDia}@${p.distPitch}`
  );
  dxf.leader(
    toU(0),
    oy + g.ySeat + g.Hp * 0.55,
    ox + g.W + 300,
    oy + g.ySeat + g.Hp * 0.65,
    1350,
    `P1/P1h D${Math.min(p.mainDia, 22)} / P2 D${p.distDia}`
  );
}

/** 平面図 (PLAN VIEW: Z + W/2 -> u, X -> v) */
function drawPlanView(dxf, model, ox, oy) {
  const { geom: g, bars, clashes } = model;
  const maxX = Math.max(g.Bf, g.xStemBack + g.Lw);
  const toU = (z) => ox + g.W * 0.5 + z;
  const toV = (x) => oy + x;

  dxf.text('TEXT', ox + g.W * 0.5, oy + maxX + 950, 260, 'PLAN VIEW (TOP)', 0, 'center');
  dxf.line('TEXT', ox + g.W * 0.5 - 1700, oy + maxX + 860, ox + g.W * 0.5 + 1700, oy + maxX + 860);

  // 中心線 (Z = 0)
  dxf.line('CENTER', toU(0), oy - 350, toU(0), oy + maxX + 450, 'CENTER');

  // 躯体外形
  dxf.rect('CONCRETE', ox, toV(0), g.W, g.Bf);
  dxf.rect('CONCRETE', ox, toV(g.xStemFront), g.W, g.ts);
  dxf.rect('CONCRETE', ox, toV(g.xParapetFront), g.W, g.tp);

  if (g.Lw > 0) {
    dxf.rect('CONCRETE', ox, toV(g.xStemBack), g.tw, g.Lw);
    dxf.rect('CONCRETE', ox + g.W - g.tw, toV(g.xStemBack), g.tw, g.Lw);
  }

  for (const ped of g.pedestals) {
    dxf.rect(
      'CONCRETE',
      toU(ped.cz - ped.widZ * 0.5),
      toV(ped.cx - ped.lenX * 0.5),
      ped.widZ,
      ped.lenX
    );
  }

  // 平面鉄筋投影
  const seen = new Set();
  for (const bar of bars) {
    if (!['F3', 'F4', 'S1a', 'S2', 'W1', 'B1x', 'B1z', 'ANC'].includes(bar.mark)) continue;
    const layer = barToDxfLayer(bar);

    if (bar.mark === 'ANC') {
      const a = bar.pts[0];
      dxf.circle(layer, toU(a[2]), toV(a[0]), 22);
      dxf.circle(layer, toU(a[2]), toV(a[0]), 40);
      continue;
    }

    if (bar.mark === 'S1a') {
      const pTop = bar.pts[bar.pts.length - 1];
      dxf.circle(layer, toU(pTop[2]), toV(pTop[0]), 16);
      continue;
    }

    const pts2d = bar.pts.map(([x, , z]) => [toU(z), toV(x)]);
    const k = `${bar.mark}:${Math.round(pts2d[0][0])},${Math.round(pts2d[0][1])}-${Math.round(pts2d[pts2d.length - 1][0])},${Math.round(pts2d[pts2d.length - 1][1])}`;
    if (seen.has(k)) continue;
    seen.add(k);
    dxf.polyline2d(layer, pts2d, false);
  }

  // 干渉マーカー（平面投影）
  for (const cl of clashes.slice(0, 20)) {
    const cx = toU(cl.pointMm[2]);
    const cy = toV(cl.pointMm[0]);
    dxf.circle('CLASH', cx, cy, 95);
    dxf.circle('CLASH', cx, cy, 145);
  }

  // 寸法線
  dxf.dimHoriz(ox, ox + g.W, oy, oy - 560, `W=${Math.round(g.W)}`);
  dxf.dimVert(toV(0), toV(g.Bf), ox, ox - 560, `Bf=${Math.round(g.Bf)}`);
  if (g.Lw > 0) {
    dxf.dimVert(toV(g.xStemBack), toV(g.xStemBack + g.Lw), ox + g.W, ox + g.W + 520, `Lw=${Math.round(g.Lw)}`);
  }
}

/** 右下：全マーク収録バーリスト表＋表題欄（打ち切りなし・自動高さ調整） */
function drawTitleAndSummary(dxf, model, x0, y0, boxW, boxH) {
  const { params: p, geom: g, quantities: q, checks, barList } = model;

  // 1. 表題欄（下部固定高さ 1950mm）
  const tbH = 1950;
  const gapBetween = 220;

  // 2. 全マーク収録バーリスト表（上部: barList 全行を一切打ち切らず収容）
  const tblBottom = y0 + tbH + gapBetween;
  const tblTop = y0 + boxH;
  const availH = Math.max(2400, tblTop - tblBottom);
  const totalLines = barList.length + 2; // タイトル行 + カラムヘッダ行 + 全バーリスト行
  const rowH = Math.min(240, Math.floor(availH / totalLines));
  const actualTblH = totalLines * rowH;
  const tblY = tblTop - actualTblH;
  const hdrTextH = Math.max(95, Math.min(130, Math.floor(rowH * 0.54)));
  const rowTextH = Math.max(90, Math.min(120, Math.floor(rowH * 0.50)));
  const textBaseline = Math.floor((rowH - rowTextH) * 0.45);

  dxf.rect('FRAME', x0, tblY, boxW, actualTblH);
  dxf.text(
    'TEXT',
    x0 + 120,
    tblTop - rowH + Math.floor((rowH - hdrTextH) * 0.42),
    Math.min(160, Math.floor(rowH * 0.62)),
    `BAR SCHEDULE - ALL ${barList.length} MARKS (UNIT: mm / m / kg)`,
    0,
    'left'
  );
  dxf.line('FRAME', x0, tblTop - rowH, x0 + boxW, tblTop - rowH);

  // ヘッダー行
  const colX = [x0 + 90, x0 + 860, x0 + 1620, x0 + 2420, x0 + 3450, x0 + 4480];
  const hdrY = tblTop - rowH * 2 + textBaseline;
  dxf.text('TEXT', colX[0], hdrY, hdrTextH, 'MARK', 0, 'left');
  dxf.text('TEXT', colX[1], hdrY, hdrTextH, 'DIA', 0, 'left');
  dxf.text('TEXT', colX[2], hdrY, hdrTextH, 'QTY', 0, 'left');
  dxf.text('TEXT', colX[3], hdrY, hdrTextH, 'LEN(mm)', 0, 'left');
  dxf.text('TEXT', colX[4], hdrY, hdrTextH, 'TOT(m)', 0, 'left');
  dxf.text('TEXT', colX[5], hdrY, hdrTextH, 'WT(kg)', 0, 'left');
  dxf.line('FRAME', x0, tblTop - rowH * 2, x0 + boxW, tblTop - rowH * 2);

  // 全マーク明細行（打ち切りゼロ）
  for (let i = 0; i < barList.length; i++) {
    const b = barList[i];
    const ry = tblTop - rowH * (i + 3) + textBaseline;
    dxf.text('TEXT', colX[0], ry, rowTextH, b.mark, 0, 'left');
    dxf.text('TEXT', colX[1], ry, rowTextH, b.diaLabel, 0, 'left');
    dxf.text('TEXT', colX[2], ry, rowTextH, String(b.count), 0, 'left');
    dxf.text('TEXT', colX[3], ry, rowTextH, String(Math.round(b.unitLenMm)), 0, 'left');
    dxf.text('TEXT', colX[4], ry, rowTextH, b.totalLenM.toFixed(1), 0, 'left');
    dxf.text('TEXT', colX[5], ry, rowTextH, b.totalWeightKg.toFixed(1), 0, 'left');
  }

  // 3. 表題欄（下部固定高さ 1950mm）
  dxf.rect('FRAME', x0, y0, boxW, tbH);
  dxf.line('FRAME', x0, y0 + 1480, x0 + boxW, y0 + 1480);
  dxf.line('FRAME', x0, y0 + 1060, x0 + boxW, y0 + 1060);
  dxf.line('FRAME', x0, y0 + 620, x0 + boxW, y0 + 620);
  dxf.line('FRAME', x0, y0 + 280, x0 + boxW, y0 + 280);

  dxf.text('TEXT', x0 + 140, y0 + 1620, 240, 'ABUTMENT REBAR CAD', 0, 'left');
  dxf.text('TEXT', x0 + 140, y0 + 1230, 155, 'INVERTED-T ABUTMENT 3D REBAR STUDY MODEL', 0, 'left');
  dxf.text(
    'TEXT',
    x0 + 140,
    y0 + 820,
    135,
    `W=${g.W} Bf=${g.Bf} H=${g.H} ts=${g.ts} Lw=${g.Lw} COVER=${p.cover}mm`,
    0,
    'left'
  );
  dxf.text(
    'TEXT',
    x0 + 140,
    y0 + 670,
    135,
    `MAIN=D${p.mainDia}@${p.mainPitch} (${p.mainLayers}L) FOOT=D${p.footDia}@${p.footPitch} DIST=D${p.distDia}@${p.distPitch}`,
    0,
    'left'
  );
  dxf.text(
    'TEXT',
    x0 + 140,
    y0 + 420,
    140,
    `CONC=${q.concreteVolM3.toFixed(2)}m3  REBAR=${q.rebarWeightTon.toFixed(3)}t (${q.rebarRatioKgM3.toFixed(1)}kg/m3)  CLASH=${checks.clash.count}`,
    0,
    'left'
  );
  dxf.text(
    'TEXT',
    x0 + 140,
    y0 + 90,
    125,
    `STUDY MODEL ONLY (NOT FOR CONSTRUCTION) | UNIT: mm | STATUS: ${checks.overallOk ? 'PASS' : 'CHECK NG'}`,
    0,
    'left'
  );
}

// ============================================================================
// エクスポート関数 1: ASCII DXF R12 (AC1009) 文字列生成
// ============================================================================

/**
 * 橋台モデルから汎用 CAD 互換の ASCII DXF (R12 / AC1009) 文字列を生成する。
 * @param {ReturnType<import('./rebar_engine.js').generateAbutmentModel>} model
 * @returns {string}
 */
export function generateDxfString(model) {
  const { geom: g, barList } = model;
  const maxX = Math.max(g.Bf, g.xStemBack + g.Lw);

  // 全バーリスト行（18〜19行以上）が余裕で収まる表高さを自動算出
  const requiredTblH = (barList.length + 2) * 230;
  const minTitleH = 1950 + 220 + requiredTblH;

  // 図面レイアウト計算（第三角法：左上=正面、右上=側面断面、左下=平面、右下=全マーク表＆表題欄）
  const margin = 1600;
  const gapX = 3600;
  const gapY = 2600;
  const rightColW = Math.max(maxX + 2200, 5800);
  const botRowH = Math.max(maxX, 5600);

  const titleY = margin + 250;
  const titleH = Math.max(botRowH + 800, minTitleH);
  const frontOx = margin + 1200;
  const frontOy = Math.max(margin + botRowH + gapY, titleY + titleH + 1500);
  const secOx = frontOx + g.W + gapX;
  const secOy = frontOy;
  const planOx = frontOx;
  const planOy = margin + 900;
  const titleX = secOx - 600;
  const titleW = Math.max(rightColW + 600, 5800);

  const sheetW = Math.max(secOx + maxX + 2600, titleX + titleW + margin);
  const sheetH = frontOy + g.H + 2300;

  const dxf = new DxfR12Builder();

  // ---- HEADER SECTION ----
  dxf.pair(0, 'SECTION');
  dxf.pair(2, 'HEADER');
  dxf.pair(9, '$ACADVER');
  dxf.pair(1, 'AC1009');
  dxf.pair(9, '$MEASUREMENT');
  dxf.pair(70, 1);
  dxf.pair(9, '$LUNITS');
  dxf.pair(70, 2);
  dxf.pair(9, '$EXTMIN');
  dxf.pair(10, '0.00');
  dxf.pair(20, '0.00');
  dxf.pair(30, '0.00');
  dxf.pair(9, '$EXTMAX');
  dxf.pair(10, fmt(sheetW));
  dxf.pair(20, fmt(sheetH));
  dxf.pair(30, '0.00');
  dxf.pair(9, '$LIMMIN');
  dxf.pair(10, '0.00');
  dxf.pair(20, '0.00');
  dxf.pair(9, '$LIMMAX');
  dxf.pair(10, fmt(sheetW));
  dxf.pair(20, fmt(sheetH));
  dxf.pair(0, 'ENDSEC');

  // ---- TABLES SECTION ----
  dxf.pair(0, 'SECTION');
  dxf.pair(2, 'TABLES');

  // LTYPE テーブル (3 種)
  dxf.pair(0, 'TABLE');
  dxf.pair(2, 'LTYPE');
  dxf.pair(70, 3);

  dxf.pair(0, 'LTYPE');
  dxf.pair(2, 'CONTINUOUS');
  dxf.pair(70, 0);
  dxf.pair(3, 'Solid line');
  dxf.pair(72, 65);
  dxf.pair(73, 0);
  dxf.pair(40, '0.00');

  dxf.pair(0, 'LTYPE');
  dxf.pair(2, 'DASHED');
  dxf.pair(70, 0);
  dxf.pair(3, 'Dashed line');
  dxf.pair(72, 65);
  dxf.pair(73, 2);
  dxf.pair(40, '300.00');
  dxf.pair(49, '200.00');
  dxf.pair(49, '-100.00');

  dxf.pair(0, 'LTYPE');
  dxf.pair(2, 'CENTER');
  dxf.pair(70, 0);
  dxf.pair(3, 'Center line');
  dxf.pair(72, 65);
  dxf.pair(73, 4);
  dxf.pair(40, '700.00');
  dxf.pair(49, '450.00');
  dxf.pair(49, '-75.00');
  dxf.pair(49, '100.00');
  dxf.pair(49, '-75.00');

  dxf.pair(0, 'ENDTAB');

  // LAYER テーブル（全 12 レイヤー）
  dxf.pair(0, 'TABLE');
  dxf.pair(2, 'LAYER');
  dxf.pair(70, DXF_LAYERS.length);
  for (const lay of DXF_LAYERS) {
    dxf.pair(0, 'LAYER');
    dxf.pair(2, lay.name);
    dxf.pair(70, 0);
    dxf.pair(62, lay.color);
    dxf.pair(6, lay.ltype);
  }
  dxf.pair(0, 'ENDTAB');

  // STYLE テーブル
  dxf.pair(0, 'TABLE');
  dxf.pair(2, 'STYLE');
  dxf.pair(70, 1);
  dxf.pair(0, 'STYLE');
  dxf.pair(2, 'STANDARD');
  dxf.pair(70, 0);
  dxf.pair(40, '0.00');
  dxf.pair(41, '1.00');
  dxf.pair(50, '0.00');
  dxf.pair(71, 0);
  dxf.pair(42, '150.00');
  dxf.pair(3, 'txt');
  dxf.pair(4, '');
  dxf.pair(0, 'ENDTAB');

  dxf.pair(0, 'ENDSEC');

  // ---- ENTITIES SECTION ----
  dxf.pair(0, 'SECTION');
  dxf.pair(2, 'ENTITIES');

  // 図面外枠＋内枠
  dxf.rect('FRAME', 200, 200, sheetW - 400, sheetH - 400);
  dxf.rect('FRAME', 450, 450, sheetW - 900, sheetH - 900);

  // 3 面配筋図 + 全マークバーリスト＆表題欄
  drawFrontView(dxf, model, frontOx, frontOy);
  drawSectionView(dxf, model, secOx, secOy);
  drawPlanView(dxf, model, planOx, planOy);
  drawTitleAndSummary(dxf, model, titleX, titleY, titleW, titleH);

  dxf.pair(0, 'ENDSEC');
  dxf.pair(0, 'EOF');

  return dxf.toString();
}

// ============================================================================
// エクスポート関数 2: BOM 付 UTF-8 CSV 鉄筋加工帳（バーリスト）生成
// ============================================================================

function csvCell(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * BOM 付き UTF-8 の鉄筋加工帳（バーリスト）CSV 文字列を生成する。
 * 全行を厳密に 11 列で統一し、単位が m3 / kg/m3 のサマリー行は総質量(kg)列と明確に分離する。
 * @param {ReturnType<import('./rebar_engine.js').generateAbutmentModel>} model
 * @returns {string}
 */
export function generateCsvString(model) {
  const { barList, quantities: q, checks, params: p } = model;
  const rows = [];

  // ヘッダー行 (11 列)
  rows.push([
    '記号',
    '名称',
    'レイヤー',
    '施工ステップ',
    '鉄筋径',
    '形状',
    '本数',
    '加工長(mm)',
    '総延長(m)',
    '単位質量(kg/m)',
    '総質量(kg)',
  ]);

  // バーリスト明細行 (各 11 列)
  for (const item of barList) {
    rows.push([
      item.mark,
      item.name,
      item.layer,
      `Step ${item.step}`,
      item.diaLabel,
      item.shapeType,
      item.count,
      item.unitLenMm.toFixed(1),
      item.totalLenM.toFixed(2),
      item.unitWeightKgM.toFixed(3),
      item.totalWeightKg.toFixed(1),
    ]);
  }

  // 鉄筋合計行 (11 列：本数・総延長(m)・総質量(kg)が各列単位と完全一致)
  rows.push([
    '合計(鉄筋)',
    'アンカーボルト除く全鉄筋合計',
    '-',
    '-',
    '-',
    '-',
    q.rebarCount,
    '-',
    q.rebarTotalLenM.toFixed(2),
    '-',
    q.rebarWeightKg.toFixed(1),
  ]);

  // コンクリート量行 (11 列：単位 'm3' と数量を専用列に配置し、総質量(kg)列には混在させない)
  rows.push([
    'コンクリート量',
    '躯体コンクリート合計',
    `底版 ${q.footingVolM3.toFixed(2)} / 竪壁 ${q.stemVolM3.toFixed(2)} / 胸壁 ${q.parapetVolM3.toFixed(2)} / 翼壁 ${q.wingVolM3.toFixed(2)} / 支承座 ${q.pedestalVolM3.toFixed(3)}`,
    '-',
    '-',
    'm3',
    q.concreteVolM3.toFixed(2),
    '-',
    '-',
    '-',
    '-',
  ]);

  // 単位鉄筋量（鉄筋比）行 (11 列：単位 'kg/m3' と値を専用列に配置し、総質量(kg)列には混在させない)
  rows.push([
    '単位鉄筋量(鉄筋比)',
    '鉄筋質量 / コンクリート量（推奨 65-140 kg/m3）',
    `鉄筋 ${q.rebarWeightTon.toFixed(3)}t / かぶり ${p.cover}mm / 干渉 ${checks.clash.count}件`,
    '-',
    '-',
    'kg/m3',
    q.rebarRatioKgM3.toFixed(1),
    '-',
    '-',
    '-',
    '-',
  ]);

  // 免責注記行 (11 列)
  rows.push([
    '注記',
    'ABUTMENT REBAR CAD 学習・概略検討用出力（実務設計・施工図の最終照査用ではありません）',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
  ]);

  const body = rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  return '\uFEFF' + body;
}

// 後方互換エイリアス（既存 generateDxfString / generateCsvString と同一参照）
export const exportAbutmentDXF = generateDxfString;
export const exportBarListCSV = generateCsvString;

// ============================================================================
// エクスポート関数 3 & 4: A3横 SheetScene 単一 / 3枚横並び DXF R12 (AC1009) 出力
// ============================================================================

/** SheetScene 用 DXF レイヤー定義（既存12レイヤー + TABLE レイヤー） */
const SHEET_DXF_LAYERS = [
  ...DXF_LAYERS,
  { name: 'TABLE', color: 7, ltype: 'CONTINUOUS' },
];

const SHEET_LAYER_SET = new Set(SHEET_DXF_LAYERS.map((l) => l.name));

/** A3 用紙実寸 mm 向けの精密数値整形（小数第3位、NaN/Infinity 完全ガード） */
function fmtSheet(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || Math.abs(n) < 1e-6) return '0.000';
  return n.toFixed(3);
}

/** SheetScene 1枚分のエンティティを DxfR12Builder に書き込む（X/Yオフセット対応） */
function emitSheetSceneToDxfBuilder(dxf, sheetScene, offsetX = 0, offsetY = 0) {
  const entities = sheetScene?.entities || [];

  const addLine = (layer, x1, y1, x2, y2, ltype = null) => {
    if (Math.hypot(x2 - x1, y2 - y1) < 0.01) return;
    dxf.pair(0, 'LINE');
    dxf.pair(8, layer);
    if (ltype && ltype !== 'CONTINUOUS') dxf.pair(6, ltype);
    dxf.pair(10, fmtSheet(x1));
    dxf.pair(20, fmtSheet(y1));
    dxf.pair(30, '0.000');
    dxf.pair(11, fmtSheet(x2));
    dxf.pair(21, fmtSheet(y2));
    dxf.pair(31, '0.000');
  };

  for (const ent of entities) {
    const layer = SHEET_LAYER_SET.has(ent.layer) ? ent.layer : '0';
    const ltype = ent.lineType && ent.lineType !== 'CONTINUOUS' ? ent.lineType : null;

    switch (ent.type) {
      case 'line': {
        addLine(
          layer,
          ent.x1 + offsetX,
          ent.y1 + offsetY,
          ent.x2 + offsetX,
          ent.y2 + offsetY,
          ltype
        );
        break;
      }
      case 'polyline': {
        const pts = ent.pts || [];
        for (let i = 1; i < pts.length; i++) {
          addLine(
            layer,
            pts[i - 1][0] + offsetX,
            pts[i - 1][1] + offsetY,
            pts[i][0] + offsetX,
            pts[i][1] + offsetY,
            ltype
          );
        }
        if (ent.closed && pts.length > 2) {
          addLine(
            layer,
            pts[pts.length - 1][0] + offsetX,
            pts[pts.length - 1][1] + offsetY,
            pts[0][0] + offsetX,
            pts[0][1] + offsetY,
            ltype
          );
        }
        break;
      }
      case 'circle': {
        const r = Number(ent.r);
        if (!(r > 0.01)) break;
        const cx = ent.cx + offsetX;
        const cy = ent.cy + offsetY;
        dxf.pair(0, 'CIRCLE');
        dxf.pair(8, layer);
        if (ltype) dxf.pair(6, ltype);
        dxf.pair(10, fmtSheet(cx));
        dxf.pair(20, fmtSheet(cy));
        dxf.pair(30, '0.000');
        dxf.pair(40, fmtSheet(r));
        if (ent.filled && r >= 0.16) {
          dxf.pair(0, 'CIRCLE');
          dxf.pair(8, layer);
          dxf.pair(10, fmtSheet(cx));
          dxf.pair(20, fmtSheet(cy));
          dxf.pair(30, '0.000');
          dxf.pair(40, fmtSheet(r * 0.5));
        }
        break;
      }
      case 'arc': {
        const r = Number(ent.r);
        if (!(r > 0.01)) break;
        const cx = ent.cx + offsetX;
        const cy = ent.cy + offsetY;
        const sDeg = (((Number(ent.startDeg) || 0) % 360) + 360) % 360;
        const eDeg = (((Number(ent.endDeg) || 0) % 360) + 360) % 360;
        const ccwStart = ent.ccw === false ? eDeg : sDeg;
        const ccwEnd = ent.ccw === false ? sDeg : eDeg;
        dxf.pair(0, 'ARC');
        dxf.pair(8, layer);
        if (ltype) dxf.pair(6, ltype);
        dxf.pair(10, fmtSheet(cx));
        dxf.pair(20, fmtSheet(cy));
        dxf.pair(30, '0.000');
        dxf.pair(40, fmtSheet(r));
        dxf.pair(50, fmtSheet(ccwStart));
        dxf.pair(51, fmtSheet(ccwEnd));
        break;
      }
      case 'solidTriangle': {
        const pts = ent.pts || [];
        if (pts.length < 3) break;
        dxf.pair(0, 'SOLID');
        dxf.pair(8, layer);
        dxf.pair(10, fmtSheet(pts[0][0] + offsetX));
        dxf.pair(20, fmtSheet(pts[0][1] + offsetY));
        dxf.pair(30, '0.000');
        dxf.pair(11, fmtSheet(pts[1][0] + offsetX));
        dxf.pair(21, fmtSheet(pts[1][1] + offsetY));
        dxf.pair(31, '0.000');
        dxf.pair(12, fmtSheet(pts[2][0] + offsetX));
        dxf.pair(22, fmtSheet(pts[2][1] + offsetY));
        dxf.pair(32, '0.000');
        dxf.pair(13, fmtSheet(pts[2][0] + offsetX));
        dxf.pair(23, fmtSheet(pts[2][1] + offsetY));
        dxf.pair(33, '0.000');
        break;
      }
      case 'text': {
        const txt = toAscii(ent.ascii ?? ent.textAscii ?? ent.text ?? '');
        if (!txt) break;
        const tx = ent.x + offsetX;
        const ty = ent.y + offsetY;
        const h = Math.max(0.5, Number(ent.heightMm) || 1.8);
        const rot = Number(ent.rotDeg) || 0;
        const hCode = ent.align === 'center' ? 1 : ent.align === 'right' ? 2 : 0;
        const vCode = ent.valign === 'top' ? 3 : ent.valign === 'middle' ? 2 : 0;

        let widthFactor = 1.0;
        if (ent.maxWidthMm && Number.isFinite(ent.maxWidthMm) && ent.maxWidthMm > 0) {
          const estW = txt.length * h * 0.70;
          if (estW > ent.maxWidthMm) {
            widthFactor = Math.max(0.55, ent.maxWidthMm / estW);
          }
        }

        dxf.pair(0, 'TEXT');
        dxf.pair(8, layer);
        dxf.pair(7, 'STANDARD');
        dxf.pair(10, fmtSheet(tx));
        dxf.pair(20, fmtSheet(ty));
        dxf.pair(30, '0.000');
        dxf.pair(40, fmtSheet(h));
        dxf.pair(1, txt);
        if (Math.abs(rot) > 1e-4) {
          dxf.pair(50, fmtSheet(rot));
        }
        if (widthFactor < 0.995) {
          dxf.pair(41, fmtSheet(widthFactor));
        }
        if (hCode !== 0 || vCode !== 0) {
          dxf.pair(72, hCode);
          if (vCode !== 0) {
            dxf.pair(73, vCode);
          }
          dxf.pair(11, fmtSheet(tx));
          dxf.pair(21, fmtSheet(ty));
          dxf.pair(31, '0.000');
        }
        break;
      }
      default:
        break;
    }
  }
}

/** A3 用紙実寸スケール向けの DXF R12 ドキュメント骨格を構築 */
function buildSheetDxfDocument(extMaxX, extMaxY, writeEntitiesFn) {
  const dxf = new DxfR12Builder();

  // ---- HEADER SECTION ----
  dxf.pair(0, 'SECTION');
  dxf.pair(2, 'HEADER');
  dxf.pair(9, '$ACADVER');
  dxf.pair(1, 'AC1009');
  dxf.pair(9, '$MEASUREMENT');
  dxf.pair(70, 1);
  dxf.pair(9, '$LUNITS');
  dxf.pair(70, 2);
  dxf.pair(9, '$EXTMIN');
  dxf.pair(10, '0.000');
  dxf.pair(20, '0.000');
  dxf.pair(30, '0.000');
  dxf.pair(9, '$EXTMAX');
  dxf.pair(10, fmtSheet(extMaxX));
  dxf.pair(20, fmtSheet(extMaxY));
  dxf.pair(30, '0.000');
  dxf.pair(9, '$LIMMIN');
  dxf.pair(10, '0.000');
  dxf.pair(20, '0.000');
  dxf.pair(9, '$LIMMAX');
  dxf.pair(10, fmtSheet(extMaxX));
  dxf.pair(20, fmtSheet(extMaxY));
  dxf.pair(0, 'ENDSEC');

  // ---- TABLES SECTION (A3 用紙 mm スケール最適化線種) ----
  dxf.pair(0, 'SECTION');
  dxf.pair(2, 'TABLES');

  dxf.pair(0, 'TABLE');
  dxf.pair(2, 'LTYPE');
  dxf.pair(70, 3);

  dxf.pair(0, 'LTYPE');
  dxf.pair(2, 'CONTINUOUS');
  dxf.pair(70, 0);
  dxf.pair(3, 'Solid line');
  dxf.pair(72, 65);
  dxf.pair(73, 0);
  dxf.pair(40, '0.000');

  dxf.pair(0, 'LTYPE');
  dxf.pair(2, 'DASHED');
  dxf.pair(70, 0);
  dxf.pair(3, 'Dashed line');
  dxf.pair(72, 65);
  dxf.pair(73, 2);
  dxf.pair(40, '3.000');
  dxf.pair(49, '2.000');
  dxf.pair(49, '-1.000');

  dxf.pair(0, 'LTYPE');
  dxf.pair(2, 'CENTER');
  dxf.pair(70, 0);
  dxf.pair(3, 'Center line');
  dxf.pair(72, 65);
  dxf.pair(73, 4);
  dxf.pair(40, '8.000');
  dxf.pair(49, '5.000');
  dxf.pair(49, '-1.000');
  dxf.pair(49, '1.000');
  dxf.pair(49, '-1.000');

  dxf.pair(0, 'ENDTAB');

  dxf.pair(0, 'TABLE');
  dxf.pair(2, 'LAYER');
  dxf.pair(70, SHEET_DXF_LAYERS.length);
  for (const lay of SHEET_DXF_LAYERS) {
    dxf.pair(0, 'LAYER');
    dxf.pair(2, lay.name);
    dxf.pair(70, 0);
    dxf.pair(62, lay.color);
    dxf.pair(6, lay.ltype);
  }
  dxf.pair(0, 'ENDTAB');

  dxf.pair(0, 'TABLE');
  dxf.pair(2, 'STYLE');
  dxf.pair(70, 1);
  dxf.pair(0, 'STYLE');
  dxf.pair(2, 'STANDARD');
  dxf.pair(70, 0);
  dxf.pair(40, '0.000');
  dxf.pair(41, '1.000');
  dxf.pair(50, '0.000');
  dxf.pair(71, 0);
  dxf.pair(42, '2.000');
  dxf.pair(3, 'txt');
  dxf.pair(4, '');
  dxf.pair(0, 'ENDTAB');

  dxf.pair(0, 'ENDSEC');

  // ---- ENTITIES SECTION ----
  dxf.pair(0, 'SECTION');
  dxf.pair(2, 'ENTITIES');

  writeEntitiesFn(dxf);

  dxf.pair(0, 'ENDSEC');
  dxf.pair(0, 'EOF');

  return dxf.toString();
}

/**
 * 単一 A3横 SheetScene (420 x 297 mm) を ASCII DXF R12 (AC1009) 文字列に変換する。
 * @param {ReturnType<import('./sheet_composer.js').composeAbutmentSheet>} sheetScene
 * @returns {string}
 */
export function exportSheetDXF(sheetScene) {
  const w = Number(sheetScene?.widthMm) || 420;
  const h = Number(sheetScene?.heightMm) || 297;
  return buildSheetDxfDocument(w, h, (dxf) => {
    emitSheetSceneToDxfBuilder(dxf, sheetScene, 0, 0);
  });
}

/**
 * 複数（3枚）の A3横 SheetScene を X = 0, 450, 900 mm (ピッチ 450mm) に横並び配置した
 * ASCII DXF R12 (AC1009) 文字列を生成する。
 * @param {Array<ReturnType<import('./sheet_composer.js').composeAbutmentSheet>>} sheets
 * @param {{ pitchXMm?: number }} [options]
 * @returns {string}
 */
export function exportAllSheetsDXF(sheets, options = {}) {
  const list = Array.isArray(sheets) ? sheets.filter(Boolean) : [];
  if (list.length === 0) {
    throw new Error('exportAllSheetsDXF: sheets 配列が空です。');
  }
  const pitchX = Number.isFinite(options.pitchXMm) ? Number(options.pitchXMm) : 450;
  const lastW = Number(list[list.length - 1].widthMm) || 420;
  const totalW = (list.length - 1) * pitchX + lastW;
  const maxH = list.reduce((m, s) => Math.max(m, Number(s.heightMm) || 297), 297);

  return buildSheetDxfDocument(totalW, maxH, (dxf) => {
    for (let i = 0; i < list.length; i++) {
      emitSheetSceneToDxfBuilder(dxf, list[i], i * pitchX, 0);
    }
  });
}

