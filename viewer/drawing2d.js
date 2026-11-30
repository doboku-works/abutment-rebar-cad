/**
 * ABUTMENT REBAR CAD - 2D CAD 三面配筋図レンダラー (2x高DPI Canvas)
 * 側面断面図 (section: X-Y) / 正面図 (front: Z-Y) / 平面図 (plan: Z-X, DXF/第三角法統一)
 * 寸法線衝突回避・鉄筋断面ドット・引出注記・かぶり表示・干渉ハイライト・断面スライス線を描画
 */

import * as RebarEngine from './rebar_engine.js';

// ------------------------------------------------------------
// 3D・2D・レイヤーパネル共通 統一カラーパレット (rebar_engine.js 同期)
// ------------------------------------------------------------
export const ROLE_COLORS_DARK = RebarEngine.ROLE_COLORS_DARK || {
  footMain: '#38bdf8',
  stemBack: '#f87171',
  stemBack2: '#fb7185',
  stemFront: '#fb923c',
  dist: '#22d3ee',
  stirrup: '#34d399',
  parapet: '#c084fc',
  wing: '#fbbf24',
  bearing: '#f472b6',
  anchor: '#fde047',
};

export const ROLE_COLORS_LIGHT = RebarEngine.ROLE_COLORS_LIGHT || {
  footMain: '#2563eb',
  stemBack: '#dc2626',
  stemBack2: '#e11d48',
  stemFront: '#ea580c',
  dist: '#0891b2',
  stirrup: '#059669',
  parapet: '#7c3aed',
  wing: '#d97706',
  bearing: '#db2777',
  anchor: '#ca8a04',
};

export const DIA_COLORS_DARK = RebarEngine.DIA_COLORS_DARK || {
  32: '#ef4444',
  29: '#f97316',
  25: '#3b82f6',
  22: '#a855f7',
  19: '#10b981',
  16: '#06b6d4',
  13: '#94a3b8',
  36: '#fde047',
};

export const DIA_COLORS_LIGHT = RebarEngine.DIA_COLORS_LIGHT || {
  32: '#b91c1c',
  29: '#c2410c',
  25: '#1d4ed8',
  22: '#7e22ce',
  19: '#047857',
  16: '#0e7490',
  13: '#475569',
  36: '#a16207',
};

// ------------------------------------------------------------
// テーマパレット定義（クラシック暗色 CAD / 白紙印刷図面）
// ------------------------------------------------------------
const THEMES = {
  dark: {
    bg: '#0b1220',
    frameBg: '#0d1526',
    gridMinor: 'rgba(148, 163, 184, 0.055)',
    gridMajor: 'rgba(148, 163, 184, 0.13)',
    borderOuter: '#475569',
    borderInner: '#2a384f',
    titleText: '#f1f5f9',
    subText: '#94a3b8',
    concFill: 'rgba(100, 116, 139, 0.18)',
    concFillParapet: 'rgba(148, 163, 184, 0.24)',
    concFillWing: 'rgba(71, 85, 105, 0.13)',
    concFillPed: 'rgba(148, 163, 184, 0.28)',
    concHatch: 'rgba(148, 163, 184, 0.11)',
    concStroke: '#cbd5e1',
    concHidden: '#64748b',
    centerLine: 'rgba(56, 189, 248, 0.52)',
    dimLine: '#7c8ea6',
    dimTick: '#94a3b8',
    dimText: '#e2e8f0',
    dimPillBg: 'rgba(11, 18, 32, 0.9)',
    calloutLine: '#64748b',
    calloutText: '#f1f5f9',
    calloutBg: 'rgba(15, 23, 42, 0.92)',
    calloutBorder: '#334155',
    coverOk: '#38bdf8',
    coverNg: '#f87171',
    clipLine: '#22d3ee',
    clipBg: 'rgba(8, 51, 68, 0.92)',
    clipText: '#67e8f9',
    clashStroke: '#ff3b30',
    clashFill: 'rgba(239, 68, 68, 0.22)',
    clashLabelBg: '#991b1b',
    clashLabelBorder: '#f87171',
    clashLabelText: '#ffffff',
    legendBg: 'rgba(15, 23, 42, 0.9)',
    legendBorder: '#1e293b',
    badgeBg: 'rgba(30, 41, 59, 0.9)',
    badgeBorder: '#334155',
    roleColors: ROLE_COLORS_DARK,
    diaColors: DIA_COLORS_DARK,
  },
  light: {
    bg: '#ffffff',
    frameBg: '#ffffff',
    gridMinor: 'rgba(15, 23, 42, 0.035)',
    gridMajor: 'rgba(15, 23, 42, 0.08)',
    borderOuter: '#1e293b',
    borderInner: '#94a3b8',
    titleText: '#0f172a',
    subText: '#475569',
    concFill: 'rgba(148, 163, 184, 0.16)',
    concFillParapet: 'rgba(148, 163, 184, 0.24)',
    concFillWing: 'rgba(148, 163, 184, 0.09)',
    concFillPed: 'rgba(100, 116, 139, 0.22)',
    concHatch: 'rgba(71, 85, 105, 0.13)',
    concStroke: '#0f172a',
    concHidden: '#64748b',
    centerLine: 'rgba(2, 132, 199, 0.6)',
    dimLine: '#475569',
    dimTick: '#1e293b',
    dimText: '#0f172a',
    dimPillBg: 'rgba(255, 255, 255, 0.95)',
    calloutLine: '#64748b',
    calloutText: '#0f172a',
    calloutBg: 'rgba(255, 255, 255, 0.95)',
    calloutBorder: '#cbd5e1',
    coverOk: '#0369a1',
    coverNg: '#dc2626',
    clipLine: '#0284c7',
    clipBg: 'rgba(224, 242, 254, 0.96)',
    clipText: '#0369a1',
    clashStroke: '#dc2626',
    clashFill: 'rgba(220, 38, 38, 0.16)',
    clashLabelBg: '#dc2626',
    clashLabelBorder: '#991b1b',
    clashLabelText: '#ffffff',
    legendBg: 'rgba(248, 250, 252, 0.96)',
    legendBorder: '#cbd5e1',
    badgeBg: '#f1f5f9',
    badgeBorder: '#cbd5e1',
    roleColors: ROLE_COLORS_LIGHT,
    diaColors: DIA_COLORS_LIGHT,
  },
};

const FONT_SANS = '"Yu Gothic UI", "Meiryo", "Hiragino Kaku Gothic ProN", sans-serif';
const FONT_MONO = '"Consolas", "Cascadia Mono", "Yu Gothic UI", monospace';

// 凡例項目定義（狭幅時でも翼壁・アンカー含む全主要項目を表示）
const ROLE_LEGEND = [
  { key: 'stemBack',  label: '背面主筋', short: '背面' },
  { key: 'stemFront', label: '前面主筋', short: '前面' },
  { key: 'footMain',  label: '底版主筋', short: '底版' },
  { key: 'dist',      label: '配力筋',   short: '配力' },
  { key: 'stirrup',   label: '帯鉄筋',   short: '帯筋' },
  { key: 'parapet',   label: '胸壁筋',   short: '胸壁' },
  { key: 'wing',      label: '翼壁筋',   short: '翼壁' },
  { key: 'bearing',   label: '支承座筋', short: '沓座' },
  { key: 'anchor',    label: 'アンカー', short: 'ANC' },
];

const DIA_LEGEND = [
  { key: 32, label: 'D32', short: 'D32' },
  { key: 29, label: 'D29', short: 'D29' },
  { key: 25, label: 'D25', short: 'D25' },
  { key: 22, label: 'D22', short: 'D22' },
  { key: 19, label: 'D19', short: 'D19' },
  { key: 16, label: 'D16', short: 'D16' },
  { key: 13, label: 'D13', short: 'D13' },
  { key: 36, label: 'M36', short: 'M36' },
];

/**
 * 鉄筋の色を取得
 */
function getBarColor(bar, palette, colorMode) {
  if (colorMode === 'byDia') {
    return palette.diaColors[bar.dia] || palette.roleColors[bar.role] || palette.concStroke;
  }
  return palette.roleColors[bar.role] || palette.concStroke;
}

/**
 * 表示スケールから標準土木図面縮尺（参考）を推定
 */
function computeReferenceScale(scalePxPerMm) {
  const rawDenom = 3.7795 / Math.max(scalePxPerMm, 1e-6);
  const stdScales = [10, 20, 25, 30, 40, 50, 75, 100, 125, 150, 200, 250, 300];
  let best = stdScales[0];
  let bestDiff = Infinity;
  for (const s of stdScales) {
    const diff = Math.abs(s - rawDenom);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = s;
    }
  }
  return `S=1:${best}`;
}

/**
 * 角丸矩形パス生成
 */
function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

/**
 * 2D 矩形同士の重なりチェック
 */
function boxesOverlap(a, b, pad = 2) {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  );
}

/**
 * コンクリート断面45°斜線ハッチング（多角形クリップ内）
 */
function drawConcreteHatch(ctx, polyScreenPts, color, stepPx = 10) {
  if (polyScreenPts.length < 3) return;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of polyScreenPts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(polyScreenPts[0][0], polyScreenPts[0][1]);
  for (let i = 1; i < polyScreenPts.length; i++) {
    ctx.lineTo(polyScreenPts[i][0], polyScreenPts[i][1]);
  }
  ctx.closePath();
  ctx.clip();

  ctx.strokeStyle = color;
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  const h = maxY - minY;
  for (let x = minX - h; x <= maxX + h; x += stepPx) {
    ctx.moveTo(x, maxY);
    ctx.lineTo(x + h, minY);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * 水平寸法線描画（JIS 製図風＋隣接ラベル衝突時の自動段上げ退避・狭区間短縮）
 */
function drawDimH(ctx, x1, x2, yDim, yRef1, yRef2, label, palette, opts = {}) {
  const {
    fontSize = 10,
    color = palette.dimLine,
    textColor = palette.dimText,
    above = false,
    shortLabel = null,
    avoidBoxes = null,
    bounds = null,
  } = opts;
  const xa = Math.min(x1, x2);
  const xb = Math.max(x1, x2);
  const span = xb - xa;
  if (span < 1.5) return null;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.85;

  // 補助線
  const dir1 = yDim >= yRef1 ? 1 : -1;
  const dir2 = yDim >= yRef2 ? 1 : -1;
  ctx.beginPath();
  ctx.moveTo(x1, yRef1 + dir1 * 2);
  ctx.lineTo(x1, yDim + dir1 * 4);
  ctx.moveTo(x2, yRef2 + dir2 * 2);
  ctx.lineTo(x2, yDim + dir2 * 4);
  ctx.stroke();

  // 寸法線本体
  ctx.beginPath();
  ctx.moveTo(xa - 2.5, yDim);
  ctx.lineTo(xb + 2.5, yDim);
  ctx.stroke();

  // 両端45°チック
  ctx.strokeStyle = palette.dimTick;
  ctx.lineWidth = 1.15;
  const t = 3.0;
  ctx.beginPath();
  ctx.moveTo(xa - t, yDim + t);
  ctx.lineTo(xa + t, yDim - t);
  ctx.moveTo(xb - t, yDim + t);
  ctx.lineTo(xb + t, yDim - t);
  ctx.stroke();

  // 狭い区間では自動で短縮ラベル (例: "tp=500" -> "500") に切替
  ctx.font = `600 ${fontSize}px ${FONT_MONO}`;
  let useLabel = label;
  if (shortLabel && ctx.measureText(label).width + 6 > span) {
    useLabel = shortLabel;
  }
  const tw = ctx.measureText(useLabel).width;
  const pillW = tw + 6;
  const pillH = fontSize + 3;

  let tx = (xa + xb) * 0.5;
  if (bounds) {
    tx = Math.max(bounds.minX + pillW * 0.5 + 2, Math.min(bounds.maxX - pillW * 0.5 - 2, tx));
  }

  // 基本配置 Y（寸法線のすぐ上）
  let baseBottomY = above ? yDim - 2.5 : yDim - 1.5;
  let box = {
    x: tx - pillW * 0.5,
    y: baseBottomY - pillH + 1,
    w: pillW,
    h: pillH,
  };

  // 隣接ラベルと衝突する場合は一段上（または下）へ自動退避＋引出細線を付与
  let lifted = false;
  if (avoidBoxes && avoidBoxes.length > 0) {
    const stepY = pillH + 2;
    const stepDir = above ? -1 : 1;
    let tries = 0;
    while (tries < 3 && avoidBoxes.some((b) => boxesOverlap(box, b, 2))) {
      tries++;
      const nextY = box.y + stepDir * stepY;
      // 上端枠外にはみ出る場合は逆方向や水平シフトも試す
      if (bounds && (nextY < bounds.minY + 1 || nextY + pillH > bounds.maxY - 1)) {
        break;
      }
      box.y = nextY;
      lifted = true;
    }
    if (lifted) {
      baseBottomY = box.y + pillH - 1;
      // 寸法線中央から退避先ラベルまでの短い縦引出線
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo((xa + xb) * 0.5, yDim);
      ctx.lineTo(tx, above ? box.y + box.h : box.y);
      ctx.stroke();
    }
  }

  // 背景ピル＆数値テキスト
  ctx.fillStyle = palette.dimPillBg;
  ctx.fillRect(box.x, box.y, box.w, box.h);

  ctx.fillStyle = textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(useLabel, tx, baseBottomY);
  ctx.restore();

  if (avoidBoxes) avoidBoxes.push(box);
  return box;
}

/**
 * 垂直寸法線描画
 */
function drawDimV(ctx, y1, y2, xDim, xRef1, xRef2, label, palette, opts = {}) {
  const { fontSize = 10, color = palette.dimLine, textColor = palette.dimText, shortLabel = null } = opts;
  const ya = Math.min(y1, y2);
  const yb = Math.max(y1, y2);
  const span = yb - ya;
  if (span < 2) return;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.85;

  const dir1 = xDim >= xRef1 ? 1 : -1;
  const dir2 = xDim >= xRef2 ? 1 : -1;
  ctx.beginPath();
  ctx.moveTo(xRef1 + dir1 * 2, y1);
  ctx.lineTo(xDim + dir1 * 4, y1);
  ctx.moveTo(xRef2 + dir2 * 2, y2);
  ctx.lineTo(xDim + dir2 * 4, y2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(xDim, ya - 2.5);
  ctx.lineTo(xDim, yb + 2.5);
  ctx.stroke();

  ctx.strokeStyle = palette.dimTick;
  ctx.lineWidth = 1.15;
  const t = 3.0;
  ctx.beginPath();
  ctx.moveTo(xDim - t, ya + t);
  ctx.lineTo(xDim + t, ya - t);
  ctx.moveTo(xDim - t, yb + t);
  ctx.lineTo(xDim + t, yb - t);
  ctx.stroke();

  ctx.font = `600 ${fontSize}px ${FONT_MONO}`;
  let useLabel = label;
  if (shortLabel && ctx.measureText(label).width + 6 > span) {
    useLabel = shortLabel;
  }
  const tw = ctx.measureText(useLabel).width;
  const ty = (ya + yb) * 0.5;

  if (span >= tw + 8) {
    ctx.save();
    ctx.translate(xDim - 2, ty);
    ctx.rotate(-Math.PI / 2);
    const pillW = tw + 6;
    const pillH = fontSize + 2;
    ctx.fillStyle = palette.dimPillBg;
    ctx.fillRect(-pillW * 0.5, -pillH + 1, pillW, pillH);
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(useLabel, 0, -1);
    ctx.restore();
  } else {
    const pillW = tw + 6;
    const pillH = fontSize + 3;
    ctx.fillStyle = palette.dimPillBg;
    ctx.fillRect(xDim - pillW * 0.5, ty - pillH * 0.5, pillW, pillH);
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(useLabel, xDim, ty + 0.5);
  }
  ctx.restore();
}

/**
 * 引出注記を右カラム／左カラム内で重なりゼロに整列描画
 */
function drawAlignedCallouts(ctx, items, side, colX, minY, maxY, palette, fontSize, placedBoxes) {
  if (!items.length) return;
  const boxH = fontSize + 5;
  const minGap = boxH + 3.5;

  const sorted = items.slice().sort((a, b) => a.ty - b.ty);
  const ys = sorted.map((it) => Math.max(minY + boxH * 0.5, Math.min(maxY - boxH * 0.5, it.ty)));
  for (let i = 1; i < ys.length; i++) {
    if (ys[i] < ys[i - 1] + minGap) {
      ys[i] = ys[i - 1] + minGap;
    }
  }
  const overflow = ys[ys.length - 1] - (maxY - boxH * 0.5);
  if (overflow > 0) {
    ys[ys.length - 1] -= overflow;
    for (let i = ys.length - 2; i >= 0; i--) {
      if (ys[i] > ys[i + 1] - minGap) {
        ys[i] = ys[i + 1] - minGap;
      }
    }
  }

  ctx.save();
  ctx.font = `600 ${fontSize}px ${FONT_SANS}`;

  for (let i = 0; i < sorted.length; i++) {
    const it = sorted[i];
    const ly = Math.max(minY + boxH * 0.5, Math.min(maxY - boxH * 0.5, ys[i]));
    const textW = ctx.measureText(it.text).width;
    const chipW = textW + 13;
    const bx = side === 'right' ? colX : colX - chipW;
    const by = ly - boxH * 0.5;

    const elbowX = side === 'right' ? bx - 9 : bx + chipW + 9;
    ctx.strokeStyle = it.accent || palette.calloutLine;
    ctx.lineWidth = it.highlight ? 1.5 : 0.9;
    ctx.beginPath();
    ctx.moveTo(it.tx, it.ty);
    ctx.lineTo(elbowX, ly);
    ctx.lineTo(side === 'right' ? bx : bx + chipW, ly);
    ctx.stroke();

    ctx.fillStyle = it.accent || palette.calloutLine;
    ctx.beginPath();
    ctx.arc(it.tx, it.ty, 2.3, 0, Math.PI * 2);
    ctx.fill();

    roundRectPath(ctx, bx, by, chipW, boxH, 3);
    ctx.fillStyle = palette.calloutBg;
    ctx.fill();
    ctx.strokeStyle = it.highlight ? (it.accent || palette.calloutBorder) : palette.calloutBorder;
    ctx.lineWidth = it.highlight ? 1.4 : 0.85;
    ctx.stroke();

    ctx.fillStyle = it.accent || palette.dimTick;
    ctx.fillRect(bx + 2.5, by + 3, 3, boxH - 6);

    ctx.fillStyle = palette.calloutText;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(it.text, bx + 8, ly + 0.5);

    placedBoxes.push({ x: bx, y: by, w: chipW, h: boxH });
  }
  ctx.restore();
}

/**
 * 干渉マーク（赤二重丸＋クラスタ統合 ID ラベル）を重なりゼロで描画
 */
function drawClashMarkers(ctx, clashes, projectFn, palette, bounds, fontSize, placedBoxes) {
  if (!clashes || !clashes.length) return;

  const clusterRadius = fontSize < 9.5 ? 20 : 16;
  const clusters = [];
  for (const cl of clashes) {
    if (!cl.pointMm) continue;
    const [sx, sy] = projectFn(cl.pointMm[0], cl.pointMm[1], cl.pointMm[2]);
    let found = null;
    for (const c of clusters) {
      if (Math.hypot(c.sx - sx, c.sy - sy) < clusterRadius) {
        found = c;
        break;
      }
    }
    if (found) {
      found.items.push(cl);
    } else {
      clusters.push({ sx, sy, items: [cl] });
    }
  }

  clusters.sort((a, b) => b.items.length - a.items.length);
  const maxLabels = fontSize < 9.5 ? 5 : 8;

  ctx.save();
  ctx.font = `700 ${fontSize}px ${FONT_MONO}`;

  for (let ci = 0; ci < clusters.length; ci++) {
    const c = clusters[ci];
    const { sx, sy, items } = c;
    const isError = items.some((x) => x.severity === 'error');
    const strokeCol = isError ? palette.clashStroke : '#f59e0b';

    ctx.fillStyle = palette.clashFill;
    ctx.beginPath();
    ctx.arc(sx, sy, 10, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(sx, sy, 8.0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(sx - 2.4, sy);
    ctx.lineTo(sx + 2.4, sy);
    ctx.moveTo(sx, sy - 2.4);
    ctx.lineTo(sx, sy + 2.4);
    ctx.stroke();

    if (ci >= maxLabels) continue;

    let label = items[0].id || 'CL';
    if (items.length === 2) {
      label = `${items[0].id},${items[1].id.replace(/^CL-/, '')}`;
    } else if (items.length > 2) {
      label = `${items[0].id} 他${items.length - 1}`;
    }

    const tw = ctx.measureText(label).width;
    const lw = tw + 10;
    const lh = fontSize + 5;

    const offsets = [
      [14, -lh - 8],
      [-lw - 14, -lh - 8],
      [14, 10],
      [-lw - 14, 10],
      [-lw * 0.5, -lh - 14],
      [-lw * 0.5, 14],
      [18, -lh * 0.5],
      [-lw - 18, -lh * 0.5],
    ];
    let bestBox = null;
    for (const [ox, oy] of offsets) {
      const cand = {
        x: Math.max(bounds.minX + 2, Math.min(bounds.maxX - lw - 2, sx + ox)),
        y: Math.max(bounds.minY + 2, Math.min(bounds.maxY - lh - 2, sy + oy)),
        w: lw,
        h: lh,
      };
      if (!placedBoxes.some((b) => boxesOverlap(cand, b, 2))) {
        bestBox = cand;
        break;
      }
    }
    if (!bestBox) {
      if (ci > 0) continue;
      bestBox = {
        x: Math.max(bounds.minX + 2, Math.min(bounds.maxX - lw - 2, sx + 14)),
        y: Math.max(bounds.minY + 2, Math.min(bounds.maxY - lh - 2, sy - lh - 8)),
        w: lw,
        h: lh,
      };
    }

    const lx = bestBox.x + bestBox.w * 0.5;
    const ly = bestBox.y + bestBox.h * 0.5;
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(lx, ly);
    ctx.stroke();

    roundRectPath(ctx, bestBox.x, bestBox.y, bestBox.w, bestBox.h, 3);
    ctx.fillStyle = palette.clashLabelBg;
    ctx.fill();
    ctx.strokeStyle = palette.clashLabelBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = palette.clashLabelText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bestBox.x + bestBox.w * 0.5, bestBox.y + bestBox.h * 0.5 + 0.5);

    placedBoxes.push(bestBox);
  }
  ctx.restore();
}

/**
 * 断面スライス位置のシアン一点鎖線描画
 * （plan ビューは横=Z / 縦=X の第三角法座標に対応）
 */
function drawClipOverlay(ctx, view, clip, geom, toScreen, frameRect, palette, fontSize) {
  if (!clip || clip.axis === 'none') return;
  const ratio = Number.isFinite(clip.ratio) ? Math.max(0, Math.min(1, clip.ratio)) : 0.5;

  const maxX = Math.max(geom.Bf, geom.xStemBack + (geom.Lw || 0));
  const clipX = ratio * maxX;
  const clipY = ratio * geom.H;
  const clipZ = (ratio - 0.5) * geom.W;

  let lineType = null;
  let pos = 0;
  let tag = '';

  if (view === 'section') {
    if (clip.axis === 'x') {
      lineType = 'v';
      pos = toScreen(clipX, 0)[0];
      tag = `断面 X=${Math.round(clipX)}`;
    } else if (clip.axis === 'y') {
      lineType = 'h';
      pos = toScreen(0, clipY)[1];
      tag = `断面 Y=${Math.round(clipY)}`;
    }
  } else if (view === 'front') {
    if (clip.axis === 'z') {
      lineType = 'v';
      pos = toScreen(clipZ, 0)[0];
      tag = `断面 Z=${Math.round(clipZ)}`;
    } else if (clip.axis === 'y') {
      lineType = 'h';
      pos = toScreen(0, clipY)[1];
      tag = `断面 Y=${Math.round(clipY)}`;
    }
  } else if (view === 'plan') {
    // 平面図: 横=Z, 縦=X
    if (clip.axis === 'z') {
      lineType = 'v';
      pos = toScreen(clipZ, 0)[0];
      tag = `断面 Z=${Math.round(clipZ)}`;
    } else if (clip.axis === 'x') {
      lineType = 'h';
      pos = toScreen(0, clipX)[1];
      tag = `断面 X=${Math.round(clipX)}`;
    }
  }

  if (!lineType) return;

  ctx.save();
  ctx.strokeStyle = palette.clipLine;
  ctx.lineWidth = 1.4;
  ctx.setLineDash([12, 4, 2.5, 4]);

  ctx.beginPath();
  if (lineType === 'v') {
    const cx = Math.max(frameRect.x + 8, Math.min(frameRect.x + frameRect.w - 8, pos));
    ctx.moveTo(cx, frameRect.y + 4);
    ctx.lineTo(cx, frameRect.y + frameRect.h - 4);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.font = `700 ${fontSize}px ${FONT_MONO}`;
    const tw = ctx.measureText(tag).width + 10;
    const th = fontSize + 5;
    const bx = Math.max(frameRect.x + 4, Math.min(frameRect.x + frameRect.w - tw - 4, cx - tw * 0.5));
    const by = frameRect.y + 4;
    roundRectPath(ctx, bx, by, tw, th, 3);
    ctx.fillStyle = palette.clipBg;
    ctx.fill();
    ctx.strokeStyle = palette.clipLine;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = palette.clipText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, bx + tw * 0.5, by + th * 0.5 + 0.5);
  } else {
    const cy = Math.max(frameRect.y + 8, Math.min(frameRect.y + frameRect.h - 8, pos));
    ctx.moveTo(frameRect.x + 4, cy);
    ctx.lineTo(frameRect.x + frameRect.w - 4, cy);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.font = `700 ${fontSize}px ${FONT_MONO}`;
    const tw = ctx.measureText(tag).width + 10;
    const th = fontSize + 5;
    const bx = frameRect.x + frameRect.w - tw - 6;
    const by = Math.max(frameRect.y + 4, Math.min(frameRect.y + frameRect.h - th - 4, cy - th * 0.5));
    roundRectPath(ctx, bx, by, tw, th, 3);
    ctx.fillStyle = palette.clipBg;
    ctx.fill();
    ctx.strokeStyle = palette.clipLine;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = palette.clipText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, bx + tw * 0.5, by + th * 0.5 + 0.5);
  }
  ctx.restore();
}

/**
 * 鉄筋群の 2D 投影描画（軸線ポリライン＋紙面貫通バーの丸ドットを自動判別＆重複スマート圧縮）
 * plan ビューは第三角法・DXF 統一座標 (u = Z, v = X) で投影
 */
function drawRebars2D(ctx, bars, view, toScreen, scale, palette, options) {
  const { colorMode, buildStep, layerVis, highlightMark } = options;
  const visibleBars = bars.filter((b) => {
    if ((b.step || 1) > buildStep) return false;
    if (layerVis && b.layer && layerVis[b.layer] === false) return false;
    return true;
  });

  const normalLines = [];
  const normalDots = [];
  const highlightItems = [];

  const seenLineKeys = new Set();
  const seenDotKeys = new Set();

  for (const bar of visibleBars) {
    const pts = bar.pts;
    if (!pts || pts.length < 2) continue;

    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (const [x, y, z] of pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const dx = maxX - minX;
    const dy = maxY - minY;
    const dz = maxZ - minZ;

    let isDot = false;
    let projPts;
    if (view === 'section') {
      isDot = dx < 45 && dy < 45 && dz > 80;
      projPts = pts.map(([x, y]) => [x, y]);
    } else if (view === 'front') {
      isDot = dz < 45 && dy < 45 && dx > 80;
      projPts = pts.map(([, y, z]) => [z, y]);
    } else {
      // plan (u = Z, v = X: 上が背面 +X、下が前面 0)
      isDot = dx < 45 && dz < 45 && dy > 80;
      projPts = pts.map(([x, , z]) => [z, x]);
    }

    const isHighlighted = Boolean(highlightMark && bar.mark === highlightMark);
    const col = getBarColor(bar, palette, colorMode);

    if (isDot) {
      const u = projPts[0][0];
      const v = projPts[0][1];
      const key = `${bar.mark}|${Math.round(u / 8)}|${Math.round(v / 8)}`;
      if (!isHighlighted && seenDotKeys.has(key)) continue;
      seenDotKeys.add(key);
      const item = { type: 'dot', bar, u, v, col, isHighlighted };
      if (isHighlighted) highlightItems.push(item);
      else normalDots.push(item);
    } else {
      const p0 = projPts[0];
      const pLast = projPts[projPts.length - 1];
      const key = `${bar.mark}|${projPts.length}|${Math.round(p0[0] / 6)},${Math.round(p0[1] / 6)}|${Math.round(pLast[0] / 6)},${Math.round(pLast[1] / 6)}`;
      if (!isHighlighted && seenLineKeys.has(key)) continue;
      seenLineKeys.add(key);
      const item = { type: 'line', bar, projPts, col, isHighlighted };
      if (isHighlighted) highlightItems.push(item);
      else normalLines.push(item);
    }
  }

  const dimAlpha = highlightMark ? 0.26 : 1.0;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const item of normalLines) {
    const { bar, projPts, col } = item;
    ctx.globalAlpha = bar.isAnchor ? Math.max(dimAlpha, 0.78) : dimAlpha * 0.92;
    ctx.strokeStyle = col;
    const baseW = bar.isAnchor
      ? Math.max(2.3, bar.dia * scale * 0.9)
      : Math.max(1.15, Math.min(2.6, bar.dia * scale * 0.85));
    ctx.lineWidth = baseW;
    ctx.beginPath();
    const [sx0, sy0] = toScreen(projPts[0][0], projPts[0][1]);
    ctx.moveTo(sx0, sy0);
    for (let i = 1; i < projPts.length; i++) {
      const [sx, sy] = toScreen(projPts[i][0], projPts[i][1]);
      ctx.lineTo(sx, sy);
    }
    ctx.stroke();

    if (bar.isAnchor && (view === 'section' || view === 'front') && projPts.length >= 2) {
      const pBot = projPts[0][1] < projPts[projPts.length - 1][1] ? projPts[0] : projPts[projPts.length - 1];
      const pTop = projPts[0][1] < projPts[projPts.length - 1][1] ? projPts[projPts.length - 1] : projPts[0];
      const [bx, by] = toScreen(pBot[0], pBot[1]);
      const [tx, ty] = toScreen(pTop[0], pTop[1]);
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(bx - 4.5, by);
      ctx.lineTo(bx + 4.5, by);
      ctx.moveTo(tx - 3.5, ty + 2.5);
      ctx.lineTo(tx + 3.5, ty + 2.5);
      ctx.stroke();
    }
  }

  for (const item of normalDots) {
    const { bar, u, v, col } = item;
    const [sx, sy] = toScreen(u, v);
    ctx.globalAlpha = bar.isAnchor ? Math.max(dimAlpha, 0.88) : dimAlpha * 0.95;
    if (bar.isAnchor) {
      const r = Math.max(2.8, Math.min(5.0, bar.dia * scale * 0.65));
      ctx.fillStyle = palette.bg;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(sx - r - 1.5, sy);
      ctx.lineTo(sx + r + 1.5, sy);
      ctx.moveTo(sx, sy - r - 1.5);
      ctx.lineTo(sx, sy + r + 1.5);
      ctx.stroke();
    } else {
      const r = Math.max(1.7, Math.min(3.1, bar.dia * scale * 0.55));
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (highlightItems.length) {
    ctx.globalAlpha = 1.0;
    for (const item of highlightItems) {
      if (item.type === 'line') {
        const { projPts, col } = item;
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 5.0;
        ctx.globalAlpha = 0.4;
        ctx.beginPath();
        const [sx0, sy0] = toScreen(projPts[0][0], projPts[0][1]);
        ctx.moveTo(sx0, sy0);
        for (let i = 1; i < projPts.length; i++) {
          const [sx, sy] = toScreen(projPts[i][0], projPts[i][1]);
          ctx.lineTo(sx, sy);
        }
        ctx.stroke();

        ctx.globalAlpha = 1.0;
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.6;
        ctx.stroke();
      } else {
        const [sx, sy] = toScreen(item.u, item.v);
        ctx.fillStyle = 'rgba(250, 204, 21, 0.48)';
        ctx.beginPath();
        ctx.arc(sx, sy, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = item.col;
        ctx.beginPath();
        ctx.arc(sx, sy, 3.0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

/**
 * 凡例行のレイアウトを事前計算（狭幅時でも翼壁・アンカー含む全項目を自動 2 段折り返し表示）
 */
function layoutLegendRows(ctx, legendItems, maxWidth, fontPx, useShort) {
  ctx.font = `500 ${fontPx}px ${FONT_SANS}`;
  const gap = useShort ? 7 : 9;
  const rows = [[]];
  let curW = 0;

  for (const item of legendItems) {
    const text = useShort ? item.short : item.label;
    const itemW = 9 + ctx.measureText(text).width + gap;
    if (rows[rows.length - 1].length > 0 && curW + itemW > maxWidth) {
      rows.push([]);
      curW = 0;
    }
    rows[rows.length - 1].push({ ...item, text, w: itemW });
    curW += itemW;
  }
  return rows;
}

/**
 * 共通外枠・タイトル欄・凡例バー（自動 1〜2 段対応）の描画
 */
function drawFrameAndChrome(ctx, W, H, view, model, palette, options, scaleText, isCompact) {
  const pad = isCompact ? 5 : 8;
  const fx = pad;
  const fy = pad;
  const fw = W - pad * 2;
  const fh = H - pad * 2;

  const headerH = isCompact ? 23 : 27;

  // 凡例レイアウト事前計算（幅 274px / 319px でも全項目 0 欠落）
  const legendItems = options.colorMode === 'byDia' ? DIA_LEGEND : ROLE_LEGEND;
  const colorMap = options.colorMode === 'byDia' ? palette.diaColors : palette.roleColors;
  const useShortLegend = fw < 440;
  const legFont = fw < 360 ? 8.5 : (isCompact ? 9 : 9.8);
  const dirLabel =
    view === 'front'
      ? '← 左岸(-Z) / 右岸(+Z) →'
      : view === 'plan'
        ? '↑ 背面(+X) / ↓ 前面(0)'
        : '← 前面(桁側) / 背面(盛土側) →';

  ctx.font = `500 ${legFont}px ${FONT_SANS}`;
  const showDirLabel = fw >= 460;
  const dirW = showDirLabel ? ctx.measureText(dirLabel).width + 14 : 0;
  const legMaxW = Math.max(120, fw - 18 - dirW);
  const legRows = layoutLegendRows(ctx, legendItems, legMaxW, legFont, useShortLegend);
  const rowH = isCompact ? 13 : 15;
  const legendH = legRows.length * rowH + 8;

  // 背景全クリア
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, W, H);

  // 内枠背景
  ctx.fillStyle = palette.frameBg;
  ctx.fillRect(fx, fy, fw, fh);

  // 図面枠（二重線）
  ctx.strokeStyle = palette.borderOuter;
  ctx.lineWidth = 1.4;
  ctx.strokeRect(fx, fy, fw, fh);

  ctx.strokeStyle = palette.borderInner;
  ctx.lineWidth = 0.75;
  ctx.strokeRect(fx + 2.5, fy + 2.5, fw - 5, fh - 5);

  // ヘッダ仕切り線
  ctx.beginPath();
  ctx.moveTo(fx + 2.5, fy + headerH);
  ctx.lineTo(fx + fw - 2.5, fy + headerH);
  ctx.stroke();

  // フッタ凡例背景と仕切り線
  const footY = fy + fh - legendH;
  ctx.fillStyle = palette.legendBg;
  ctx.fillRect(fx + 3, footY, fw - 6, legendH - 3);
  ctx.strokeStyle = palette.legendBorder;
  ctx.beginPath();
  ctx.moveTo(fx + 2.5, footY);
  ctx.lineTo(fx + fw - 2.5, footY);
  ctx.stroke();

  // タイトル文字
  const titles = {
    section: isCompact ? '側面断面図 (A-A)' : '側面断面図 (SECTION A-A)',
    front: isCompact ? '正面図 (FRONT)' : '正面図 (FRONT ELEVATION)',
    plan: isCompact ? '平面図 (PLAN)' : '平面図 (PLAN VIEW)',
  };
  const titleFont = isCompact ? 10.5 : 12;
  ctx.font = `700 ${titleFont}px ${FONT_SANS}`;
  ctx.fillStyle = palette.titleText;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const titleStr = titles[view] || titles.section;
  ctx.fillText(titleStr, fx + 9, fy + headerH * 0.5 + 1);

  const titleW = ctx.measureText(titleStr).width;
  const subFont = isCompact ? 9 : 10;
  ctx.font = `600 ${subFont}px ${FONT_MONO}`;
  const scaleTag = `${scaleText} [mm]`;
  const scaleX = fx + 15 + titleW;

  // 右上ステータス（干渉数／ステップ表示）
  const clashCount = model.clashes ? model.clashes.length : 0;
  let rightCursor = fx + fw - 8;
  if (clashCount > 0) {
    const cText = `干渉 ${clashCount}件`;
    ctx.font = `700 ${subFont}px ${FONT_SANS}`;
    const cw = ctx.measureText(cText).width + 11;
    const ch = isCompact ? 15 : 17;
    const cx = rightCursor - cw;
    const cy = fy + (headerH - ch) * 0.5 + 0.5;
    roundRectPath(ctx, cx, cy, cw, ch, 3);
    ctx.fillStyle = palette.clashLabelBg;
    ctx.fill();
    ctx.fillStyle = palette.clashLabelText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cText, cx + cw * 0.5, cy + ch * 0.5 + 0.5);
    rightCursor = cx - 6;
  }

  if (!isCompact && fw >= 420) {
    const modeLabel = options.colorMode === 'byDia' ? '径別色' : '部位別色';
    const infoText = `Step ${options.buildStep}/6・${modeLabel}`;
    ctx.font = `500 ${subFont}px ${FONT_SANS}`;
    const iw = ctx.measureText(infoText).width + 10;
    const ih = 17;
    const ix = rightCursor - iw;
    const iy = fy + (headerH - ih) * 0.5 + 0.5;
    if (ix > scaleX + 80) {
      roundRectPath(ctx, ix, iy, iw, ih, 3);
      ctx.fillStyle = palette.badgeBg;
      ctx.fill();
      ctx.strokeStyle = palette.badgeBorder;
      ctx.lineWidth = 0.8;
      ctx.stroke();
      ctx.fillStyle = palette.subText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(infoText, ix + iw * 0.5, iy + ih * 0.5 + 0.5);
      rightCursor = ix - 6;
    }
  }

  ctx.font = `600 ${subFont}px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (scaleX + ctx.measureText(scaleTag).width < rightCursor - 4) {
    ctx.fillStyle = palette.subText;
    ctx.fillText(scaleTag, scaleX, fy + headerH * 0.5 + 1);
  }

  // 下部凡例描画（1〜2段すべて漏れなく描画）
  ctx.font = `500 ${legFont}px ${FONT_SANS}`;
  ctx.textBaseline = 'middle';
  for (let rIdx = 0; rIdx < legRows.length; rIdx++) {
    const row = legRows[rIdx];
    const ry = footY + 4 + rowH * (rIdx + 0.5);
    let lx = fx + 9;
    ctx.textAlign = 'left';
    for (const item of row) {
      ctx.fillStyle = colorMap[item.key] || palette.concStroke;
      ctx.fillRect(lx, ry - 3, 6.5, 6);
      ctx.fillStyle = palette.subText;
      ctx.fillText(item.text, lx + 9, ry + 0.5);
      lx += item.w;
    }
  }

  if (showDirLabel) {
    ctx.textAlign = 'right';
    ctx.fillStyle = palette.subText;
    ctx.fillText(dirLabel, fx + fw - 9, footY + legendH * 0.5);
  }

  return {
    drawRect: {
      x: fx + 3,
      y: fy + headerH + 1,
      w: fw - 6,
      h: fh - headerH - legendH - 2,
    },
  };
}

/**
 * 座標系連動 CAD 方眼グリッド描画（500mm / 1000mm）
 */
function drawCadGrid(ctx, drawRect, worldBounds, toScreen, palette) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(drawRect.x, drawRect.y, drawRect.w, drawRect.h);
  ctx.clip();

  const { uMin, uMax, vMin, vMax } = worldBounds;
  const stepMinor = 500;
  const uStart = Math.floor((uMin - 1500) / stepMinor) * stepMinor;
  const uEnd = Math.ceil((uMax + 1500) / stepMinor) * stepMinor;
  const vStart = Math.floor((vMin - 1500) / stepMinor) * stepMinor;
  const vEnd = Math.ceil((vMax + 1500) / stepMinor) * stepMinor;

  for (const isMajor of [false, true]) {
    ctx.strokeStyle = isMajor ? palette.gridMajor : palette.gridMinor;
    ctx.lineWidth = isMajor ? 0.8 : 0.55;
    ctx.beginPath();
    for (let u = uStart; u <= uEnd; u += stepMinor) {
      const major = Math.abs(u % 1000) < 1;
      if (major !== isMajor) continue;
      const [sx] = toScreen(u, 0);
      if (sx < drawRect.x || sx > drawRect.x + drawRect.w) continue;
      ctx.moveTo(sx, drawRect.y);
      ctx.lineTo(sx, drawRect.y + drawRect.h);
    }
    for (let v = vStart; v <= vEnd; v += stepMinor) {
      const major = Math.abs(v % 1000) < 1;
      if (major !== isMajor) continue;
      const [, sy] = toScreen(0, v);
      if (sy < drawRect.y || sy > drawRect.y + drawRect.h) continue;
      ctx.moveTo(drawRect.x, sy);
      ctx.lineTo(drawRect.x + drawRect.w, sy);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * ポリライン上の指定 Y（または X）に最も近い補間点 [x, y, z] を取得
 * （S1a がフーチング底面角ではなく竪壁中腹部を指すための高精度サンプラー）
 */
function samplePolylineAtAxis(pts, axisIdx, targetVal) {
  if (!pts || pts.length === 0) return null;
  if (pts.length === 1) return pts[0];

  let bestPt = pts[0];
  let bestDist = Infinity;

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const va = a[axisIdx];
    const vb = b[axisIdx];
    const minV = Math.min(va, vb);
    const maxV = Math.max(va, vb);

    if (targetVal >= minV && targetVal <= maxV && Math.abs(vb - va) > 1e-3) {
      const t = (targetVal - va) / (vb - va);
      return [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ];
    }

    const mid = [
      (a[0] + b[0]) * 0.5,
      (a[1] + b[1]) * 0.5,
      (a[2] + b[2]) * 0.5,
    ];
    const d = Math.abs(mid[axisIdx] - targetVal);
    if (d < bestDist) {
      bestDist = d;
      bestPt = mid;
    }
  }
  return bestPt;
}

/**
 * マーク名で実バーから理想的な引出アンカー点を取得
 */
function findMarkAnchor(bars, markPrefix, view, toScreen, opts = {}) {
  const { pickerFn = null, sampleAxis = null, sampleTarget = null } = opts;
  const matched = bars.filter((b) => b.mark === markPrefix || b.mark.startsWith(markPrefix));
  if (!matched.length) return null;
  const picked = pickerFn ? pickerFn(matched) : matched[0];
  if (!picked || !picked.pts || !picked.pts.length) return null;

  let pt;
  if (sampleAxis != null && sampleTarget != null) {
    pt = samplePolylineAtAxis(picked.pts, sampleAxis, sampleTarget);
  } else {
    pt = picked.pts[Math.floor(picked.pts.length * 0.5)];
  }
  if (!pt) return null;

  let sx, sy;
  if (view === 'section') [sx, sy] = toScreen(pt[0], pt[1]);
  else if (view === 'front') [sx, sy] = toScreen(pt[2], pt[1]);
  else [sx, sy] = toScreen(pt[2], pt[0]); // plan: (Z, X)
  return { bar: picked, sx, sy };
}

// ============================================================
// メインエクスポート関数: drawCad2DView
// ============================================================
export function drawCad2DView(canvas, model, options = {}) {
  if (!canvas || !model || !model.geom) return;

  const opts = {
    view: options.view || 'section',
    theme: options.theme || 'dark',
    colorMode: options.colorMode || 'byRole',
    buildStep: options.buildStep != null ? options.buildStep : 6,
    layerVis: options.layerVis || {},
    highlightMark: options.highlightMark || null,
    clip: options.clip || { axis: 'none', ratio: 0.5 },
  };

  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(200, Math.round(rect.width || canvas.clientWidth || 480));
  const cssH = Math.max(160, Math.round(rect.height || canvas.clientHeight || 360));
  const dpr = Math.max(window.devicePixelRatio || 1, 2);

  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const palette = THEMES[opts.theme] || THEMES.dark;
  const isCompact = cssW < 440 || cssH < 320;
  const dimFont = isCompact ? 8.8 : 9.8;
  const calloutFont = isCompact ? 8.8 : 9.8;
  const geom = model.geom;
  const params = model.params || {};
  const bars = model.bars || [];
  const clashes = (opts.layerVis.CLASH === false) ? [] : (model.clashes || []);
  const showConcrete = opts.layerVis.CONCRETE !== false;

  // ----------------------------------------------------------
  // 1. 各ビューのワールド境界とマージン計算
  //    plan は DXF・第三角法統一: 横=Z (-W/2..+W/2), 縦=X (下=0前面 / 上=+X背面)
  // ----------------------------------------------------------
  const maxSectionX = Math.max(geom.Bf, geom.xStemBack + (geom.Lw || 0));
  const maxSectionY = Math.max(geom.H, (geom.yPedTop || geom.ySeat) + 140);
  const piles = Array.isArray(geom.piles) ? geom.piles : [];
  const obstacles = Array.isArray(geom.obstacles) ? geom.obstacles : [];
  const pileMinYView = piles.length > 0 ? -Math.min(1800, Math.abs(piles[0].yBot || -3000) * 0.55) : 0;

  let uMin, uMax, vMin, vMax, invertV;
  let mLeft, mRight, mTop, mBot;

  if (opts.view === 'section') {
    uMin = 0;
    uMax = maxSectionX;
    vMin = pileMinYView;
    vMax = maxSectionY;
    invertV = true; // Y 上向き
    mLeft = isCompact ? 48 : 66;
    mRight = isCompact ? 76 : 118;
    mTop = isCompact ? 42 : 52;
    mBot = isCompact ? 46 : 56;
  } else if (opts.view === 'front') {
    uMin = -geom.W * 0.5;
    uMax = geom.W * 0.5;
    vMin = pileMinYView;
    vMax = maxSectionY;
    invertV = true; // Y 上向き
    mLeft = isCompact ? 48 : 66;
    mRight = isCompact ? 20 : 94;
    mTop = isCompact ? 44 : 56;
    mBot = isCompact ? 32 : 42;
  } else {
    // plan (横=Z, 縦=X: 上が背面 +X / 下が前面 0)
    uMin = -geom.W * 0.5;
    uMax = geom.W * 0.5;
    vMin = 0;
    vMax = maxSectionX;
    invertV = true; // X 上向き (+X が上 = 背面、0 が下 = つま先前面)
    mLeft = isCompact ? 48 : 66;
    mRight = isCompact ? 48 : 102;
    mTop = isCompact ? 38 : 48;
    mBot = isCompact ? 32 : 42;
  }

  // 先に凡例行数を考慮した drawRect を仮取得するためスケール推定→本描画
  const approxLegendH = cssW < 440 ? 36 : 24;
  const approxHeaderH = isCompact ? 23 : 27;
  const approxPad = isCompact ? 5 : 8;
  const approxInnerW = cssW - approxPad * 2 - 6;
  const approxInnerH = cssH - approxPad * 2 - approxHeaderH - approxLegendH - 2;
  const spanU = Math.max(100, uMax - uMin);
  const spanV = Math.max(100, vMax - vMin);
  const estScale = Math.min(
    Math.max(50, approxInnerW - mLeft - mRight) / spanU,
    Math.max(50, approxInnerH - mTop - mBot) / spanV
  );
  const scaleText = computeReferenceScale(estScale);

  // 枠・ヘッダ・自動1〜2段凡例を描画し、正確な drawRect を取得
  const { drawRect } = drawFrameAndChrome(ctx, cssW, cssH, opts.view, model, palette, opts, scaleText, isCompact);

  const availW = Math.max(50, drawRect.w - mLeft - mRight);
  const availH = Math.max(50, drawRect.h - mTop - mBot);
  const scale = Math.min(availW / spanU, availH / spanV);

  const usedW = spanU * scale;
  const usedH = spanV * scale;
  const originLeft = drawRect.x + mLeft + (availW - usedW) * 0.5;
  const originTop = drawRect.y + mTop + (availH - usedH) * 0.5;

  const toScreen = (u, v) => {
    const sx = originLeft + (u - uMin) * scale;
    const sy = invertV
      ? originTop + (vMax - v) * scale
      : originTop + (v - vMin) * scale;
    return [sx, sy];
  };

  drawCadGrid(ctx, drawRect, { uMin, uMax, vMin, vMax }, toScreen, palette);

  const placedBoxes = [];
  const drawBounds = {
    minX: drawRect.x + 3,
    maxX: drawRect.x + drawRect.w - 3,
    minY: drawRect.y + 3,
    maxY: drawRect.y + drawRect.h - 3,
  };

  const activeBars = bars.filter(
    (b) => (b.step || 1) <= opts.buildStep && (!opts.layerVis || opts.layerVis[b.layer] !== false)
  );

  // 片持ち三角形ウイング共通高さ（上辺はパラペット天端と水平、下辺は付け根→先端へ斜め切り上がり）
  const yWingTop = geom.yWingTop ?? geom.H;
  const yWingRootBot = geom.yWingRootBot ?? geom.yWingBot ?? geom.tf;
  const yWingTipBot = geom.yWingTipBot ?? (yWingTop - 400);

  // ----------------------------------------------------------
  // 2. ビュー別描画分岐
  // ----------------------------------------------------------
  if (opts.view === 'section') {
    // ========== 側面断面図 (X-Y) ==========
    const [glL, glY] = toScreen(0, 0);
    const [glR] = toScreen(maxSectionX, 0);
    ctx.save();
    ctx.strokeStyle = palette.centerLine;
    ctx.lineWidth = 0.8;
    ctx.setLineDash([8, 4, 2, 4]);
    ctx.beginPath();
    ctx.moveTo(glL - 12, glY);
    ctx.lineTo(glR + 12, glY);
    ctx.stroke();
    ctx.restore();

    if (showConcrete) {
      // (a) 奥側の片持ち三角形翼壁投影（Lw > 0: 上辺水平 Y=yWingTop、下辺斜め切り上がり）
      if (geom.Lw > 0 && opts.layerVis.WING !== false) {
        const wingPoly = [
          toScreen(geom.xStemBack, yWingRootBot),
          toScreen(geom.xStemBack + geom.Lw, yWingTipBot),
          toScreen(geom.xStemBack + geom.Lw, yWingTop),
          toScreen(geom.xStemBack, yWingTop),
        ];
        ctx.save();
        ctx.fillStyle = palette.concFillWing;
        ctx.strokeStyle = palette.concHidden;
        ctx.lineWidth = 1.15;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(wingPoly[0][0], wingPoly[0][1]);
        for (let i = 1; i < wingPoly.length; i++) ctx.lineTo(wingPoly[i][0], wingPoly[i][1]);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // (b) 逆T型橋台本体断面ポリゴン（胸壁ハンチは geom.haunchSize ?? 80 を厳密使用）
      const haunch = geom.haunchSize ?? 80;
      const bodyPoly = [
        toScreen(0, 0),
        toScreen(geom.Bf, 0),
        toScreen(geom.Bf, geom.tf),
        toScreen(geom.xStemBack, geom.tf),
        toScreen(geom.xStemBack, geom.H),
        toScreen(geom.xParapetFront, geom.H),
        toScreen(geom.xParapetFront, geom.ySeat + haunch),
        toScreen(geom.xParapetFront - haunch, geom.ySeat),
        toScreen(geom.xStemFront, geom.ySeat),
        toScreen(geom.xStemFront, geom.tf),
        toScreen(0, geom.tf),
      ];

      ctx.save();
      ctx.fillStyle = palette.concFill;
      ctx.beginPath();
      ctx.moveTo(bodyPoly[0][0], bodyPoly[0][1]);
      for (let i = 1; i < bodyPoly.length; i++) ctx.lineTo(bodyPoly[i][0], bodyPoly[i][1]);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      drawConcreteHatch(ctx, bodyPoly, palette.concHatch, isCompact ? 11 : 10);

      ctx.save();
      ctx.strokeStyle = palette.concStroke;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(bodyPoly[0][0], bodyPoly[0][1]);
      for (let i = 1; i < bodyPoly.length; i++) ctx.lineTo(bodyPoly[i][0], bodyPoly[i][1]);
      ctx.closePath();
      ctx.stroke();

      // 打継目線
      const [js1, jy1] = toScreen(geom.xStemFront, geom.tf);
      const [js2] = toScreen(geom.xStemBack, geom.tf);
      ctx.strokeStyle = palette.concHidden;
      ctx.lineWidth = 0.7;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(js1, jy1);
      ctx.lineTo(js2, jy1);
      ctx.stroke();
      ctx.restore();

      // (c) 支承座（沓座）
      if (geom.pedestals && geom.pedestals.length > 0 && opts.layerVis.BEARING !== false) {
        const ped = geom.pedestals[0];
        const [px1, pyTop] = toScreen(ped.cx - ped.lenX * 0.5, geom.yPedTop);
        const [px2, pyBot] = toScreen(ped.cx + ped.lenX * 0.5, geom.ySeat);
        ctx.save();
        ctx.fillStyle = palette.concFillPed;
        ctx.strokeStyle = palette.concStroke;
        ctx.lineWidth = 1.3;
        ctx.fillRect(px1, pyTop, px2 - px1, pyBot - pyTop);
        ctx.strokeRect(px1, pyTop, px2 - px1, pyBot - pyTop);
        ctx.restore();
      }

      // (d) 場所打ち杭外形（杭基礎選択時のみ）
      if (piles.length > 0) {
        const seenX = new Set();
        ctx.save();
        for (const pl of piles) {
          const xKey = Math.round(pl.cx);
          if (seenX.has(xKey)) continue;
          seenX.add(xKey);
          const r = pl.radius || pl.dia * 0.5;
          const [plX1, plYTop] = toScreen(pl.cx - r, pl.yTop || 100);
          const [plX2, plYBot] = toScreen(pl.cx + r, pileMinYView);
          ctx.fillStyle = palette.concFillWing;
          ctx.fillRect(plX1, plYTop, plX2 - plX1, plYBot - plYTop);
          ctx.strokeStyle = palette.concStroke;
          ctx.lineWidth = 1.1;
          ctx.setLineDash([5, 3]);
          ctx.strokeRect(plX1, plYTop, plX2 - plX1, plYBot - plYTop);
          ctx.setLineDash([]);
        }
        ctx.restore();
      }
    }

    // 3D 障害物（落橋防止 胸壁貫通孔＋背面箱抜き・水抜きパイプ）側面投影
    if (obstacles.length > 0) {
      ctx.save();
      for (const obs of obstacles) {
        const isUnseating = obs.category === 'unseating_through' || obs.category === 'unseating_box' || obs.code === 'OBS-U';
        if (obs.kind === 'cylinder_x') {
          const [ox1, oy1] = toScreen(obs.minX, obs.cy + obs.radius);
          const [ox2, oy2] = toScreen(obs.maxX, obs.cy - obs.radius);
          ctx.fillStyle = isUnseating ? 'rgba(245, 158, 11, 0.28)' : 'rgba(6, 182, 212, 0.25)';
          ctx.strokeStyle = isUnseating ? '#f59e0b' : '#22d3ee';
          ctx.lineWidth = 1.25;
          ctx.fillRect(ox1, oy1, ox2 - ox1, oy2 - oy1);
          ctx.strokeRect(ox1, oy1, ox2 - ox1, oy2 - oy1);
        } else {
          const [ox1, oy1] = toScreen(obs.minX, obs.maxY);
          const [ox2, oy2] = toScreen(obs.maxX, obs.minY);
          ctx.fillStyle = 'rgba(245, 158, 11, 0.24)';
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 1.3;
          ctx.setLineDash([4, 2]);
          ctx.fillRect(ox1, oy1, ox2 - ox1, oy2 - oy1);
          ctx.strokeRect(ox1, oy1, ox2 - ox1, oy2 - oy1);
          ctx.setLineDash([]);
        }
      }
      ctx.restore();
    }

    // 鉄筋投影描画
    drawRebars2D(ctx, bars, 'section', toScreen, scale, palette, opts);

    // 下側寸法線（Btoe / ts / Bheel、Bf）— 衝突回避ボックス共有
    const [x0, y0] = toScreen(0, 0);
    const [xSF] = toScreen(geom.xStemFront, 0);
    const [xSB] = toScreen(geom.xStemBack, 0);
    const [xBf] = toScreen(geom.Bf, 0);
    const dimY1 = y0 + (isCompact ? 16 : 20);
    const dimY2 = y0 + (isCompact ? 33 : 40);
    const botDimBoxes = [];

    drawDimH(ctx, x0, xSF, dimY1, y0, y0, `${geom.Btoe}`, palette, {
      fontSize: dimFont, avoidBoxes: botDimBoxes, bounds: drawBounds,
    });
    drawDimH(ctx, xSF, xSB, dimY1, y0, y0, `ts=${geom.ts}`, palette, {
      fontSize: dimFont, shortLabel: `${geom.ts}`, avoidBoxes: botDimBoxes, bounds: drawBounds,
    });
    if (geom.Bheel >= 250) {
      drawDimH(ctx, xSB, xBf, dimY1, y0, y0, `${geom.Bheel}`, palette, {
        fontSize: dimFont, avoidBoxes: botDimBoxes, bounds: drawBounds,
      });
    }
    drawDimH(ctx, x0, xBf, dimY2, y0, y0, `Bf=${geom.Bf}`, palette, {
      fontSize: dimFont, bounds: drawBounds,
    });

    // 上側寸法線（桁座奥行, tp, 翼壁長 Lw）— 絶対消失ゼロ＆衝突時は自動で1段上へ退避
    const [, yH] = toScreen(0, geom.H);
    const [, ySeatS] = toScreen(0, geom.ySeat);
    const [xPF] = toScreen(geom.xParapetFront, geom.H);
    const [xPB] = toScreen(geom.xParapetBack, geom.H);
    const dimTopY = yH - (isCompact ? 13 : 16);
    const topDimBoxes = [];

    // 桁座奥行（常時表示）
    drawDimH(ctx, xSF, xPF, dimTopY, ySeatS, yH, `${Math.round(geom.seatDepth)}`, palette, {
      fontSize: dimFont, above: true, avoidBoxes: topDimBoxes, bounds: drawBounds,
    });
    // 胸壁厚 tp（狭幅時は "500" に短縮し、左隣と重なれば自動で1段上へ退避！）
    drawDimH(ctx, xPF, xPB, dimTopY, yH, yH, `tp=${geom.tp}`, palette, {
      fontSize: dimFont, above: true, shortLabel: `${geom.tp}`, avoidBoxes: topDimBoxes, bounds: drawBounds,
    });
    if (geom.Lw > 0) {
      const [xWingEnd, yWingTopS] = toScreen(geom.xStemBack + geom.Lw, yWingTop);
      drawDimH(ctx, xPB, xWingEnd, dimTopY, yH, yWingTopS, `Lw=${geom.Lw}`, palette, {
        fontSize: dimFont, above: true, shortLabel: `${geom.Lw}`, avoidBoxes: topDimBoxes, bounds: drawBounds,
      });
    }
    for (const b of topDimBoxes) placedBoxes.push(b);

    // 左側寸法線（tf / Hs / Hp、H）
    const [, yTf] = toScreen(0, geom.tf);
    const dimX1 = x0 - (isCompact ? 17 : 23);
    const dimX2 = x0 - (isCompact ? 36 : 48);
    drawDimV(ctx, y0, yTf, dimX1, x0, x0, `tf=${geom.tf}`, palette, { fontSize: dimFont, shortLabel: `${geom.tf}` });
    drawDimV(ctx, yTf, ySeatS, dimX1, xSF, xSF, `Hs=${geom.Hs}`, palette, { fontSize: dimFont, shortLabel: `${geom.Hs}` });
    drawDimV(ctx, ySeatS, yH, dimX1, xPF, xPF, `Hp=${geom.Hp}`, palette, { fontSize: dimFont, shortLabel: `${geom.Hp}` });
    drawDimV(ctx, y0, yH, dimX2, x0, xPF, `H=${geom.H}`, palette, { fontSize: dimFont });

    // かぶり寸法注記
    if (params.cover != null) {
      const coverOk = !model.checks || !model.checks.cover || model.checks.cover.ok;
      const covCol = coverOk ? palette.coverOk : palette.coverNg;
      const covLabel = coverOk ? `かぶり c=${params.cover}` : `かぶり c=${params.cover} NG`;
      const [cx, cy] = toScreen(geom.xStemBack, geom.tf + geom.Hs * 0.26);
      ctx.save();
      ctx.font = `700 ${isCompact ? 8.3 : 9.3}px ${FONT_SANS}`;
      const cw = ctx.measureText(covLabel).width + 9;
      const ch = isCompact ? 14 : 16;
      const cbx = Math.min(drawRect.x + drawRect.w - cw - 6, cx + 10);
      const cby = cy - ch * 0.5;

      ctx.strokeStyle = covCol;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(cx - Math.max(3, params.cover * scale), cy);
      ctx.lineTo(cbx, cy);
      ctx.stroke();

      roundRectPath(ctx, cbx, cby, cw, ch, 3);
      ctx.fillStyle = palette.calloutBg;
      ctx.fill();
      ctx.strokeStyle = covCol;
      ctx.stroke();
      ctx.fillStyle = covCol;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(covLabel, cbx + cw * 0.5, cby + ch * 0.5 + 0.5);
      ctx.restore();
      placedBoxes.push({ x: cbx, y: cby, w: cw, h: ch });
    }

    // 鉄筋記号引出注記（S1a は竪壁中腹部、W1 は片持ちウイング上端寄り領域の実バーを指す）
    const rightCallouts = [];
    const maxScreenX = toScreen(maxSectionX, 0)[0];
    const desiredRightEdge = drawRect.x + drawRect.w - (isCompact ? 72 : 112);
    const hasTipDimRoom = !isCompact && geom.Lw > 0 && opts.layerVis.WING !== false && (desiredRightEdge - maxScreenX >= 38);
    const colRightX = Math.min(
      desiredRightEdge,
      maxScreenX + (isCompact ? 12 : (hasTipDimRoom ? 38 : 18))
    );

    // 翼壁先端高さ（例: 400）を右側引出カラムと重ならない十分な余白があるときだけ表示
    if (hasTipDimRoom) {
      const wingTipH = Math.round(yWingTop - yWingTipBot);
      const [xWingEnd, yWingTopS] = toScreen(geom.xStemBack + geom.Lw, yWingTop);
      const [, yWingTipBotS] = toScreen(geom.xStemBack + geom.Lw, yWingTipBot);
      const tipDimX = xWingEnd + 13;
      if (wingTipH >= 150 && colRightX - tipDimX >= 24) {
        drawDimV(ctx, yWingTipBotS, yWingTopS, tipDimX, xWingEnd, xWingEnd, `${wingTipH}`, palette, {
          fontSize: dimFont - 0.8,
        });
        placedBoxes.push({
          x: tipDimX - 13,
          y: Math.min(yWingTopS, yWingTipBotS) - 2,
          w: 26,
          h: Math.abs(yWingTipBotS - yWingTopS) + 4,
        });
      }
    }

    const addSectionCallout = (markKey, fullTitle, sampleAxis, sampleTarget, pickerFn) => {
      const found = findMarkAnchor(activeBars, markKey, 'section', toScreen, {
        pickerFn, sampleAxis, sampleTarget,
      });
      if (!found) return;
      const b = found.bar;
      const diaTxt = b.isAnchor ? `M${b.dia}` : `D${b.dia}`;
      const text = isCompact ? `${markKey} ${diaTxt}` : `${markKey} ${fullTitle} ${diaTxt}`;
      rightCallouts.push({
        tx: found.sx,
        ty: found.sy,
        text,
        accent: getBarColor(b, palette, opts.colorMode),
        highlight: opts.highlightMark && b.mark === opts.highlightMark,
      });
    };

    // 新ウイング領域 (y ∈ [yWingRootBot, yWingTop]) の上端寄り (H - 500 付近) を指す W1 ピッカー
    const targetW1Y = Math.max(
      yWingRootBot + (yWingTop - yWingRootBot) * 0.45,
      yWingTop - 500
    );
    const pickUpperW1 = (arr) => {
      let best = arr[0];
      let bestScore = Infinity;
      for (const b of arr) {
        if (!b.pts || !b.pts.length) continue;
        let sumY = 0;
        let maxX = -Infinity;
        for (const p of b.pts) {
          sumY += p[1];
          if (p[0] > maxX) maxX = p[0];
        }
        const avgY = sumY / b.pts.length;
        const reachBonus = maxX >= geom.xStemBack + (geom.Lw || 0) * 0.35 ? 0 : 1200;
        const score = Math.abs(avgY - targetW1Y) + reachBonus;
        if (score < bestScore) {
          bestScore = score;
          best = b;
        }
      }
      return best;
    };

    addSectionCallout('P1',  '胸壁主筋',    1, geom.ySeat + geom.Hp * 0.55, (arr) => arr[0]);
    addSectionCallout('ANC', 'アンカー',    1, geom.ySeat + 60,             (arr) => arr[0]);
    addSectionCallout('S2',  '前面主筋',    1, geom.tf + geom.Hs * 0.68,    (arr) => arr[0]);
    addSectionCallout('S1a', '背面主筋',    1, geom.tf + geom.Hs * 0.56,    (arr) => arr[0]);
    addSectionCallout('W1',  '翼壁主筋',    0, geom.xStemBack + (geom.Lw || 0) * 0.52, pickUpperW1);
    addSectionCallout('F3',  'フーチング上', 0, geom.Bf * 0.72,             (arr) => arr[0]);
    addSectionCallout('F1',  'フーチング下', 0, geom.Bf * 0.72,             (arr) => arr[0]);

    const cMinY = drawRect.y + (isCompact ? 12 : 16);
    const cMaxY = drawRect.y + drawRect.h - (isCompact ? 14 : 18);
    drawAlignedCallouts(ctx, rightCallouts, 'right', colRightX, cMinY, cMaxY, palette, calloutFont, placedBoxes);

    drawClipOverlay(ctx, 'section', opts.clip, geom, toScreen, drawRect, palette, dimFont);
    drawClashMarkers(ctx, clashes, (x, y) => toScreen(x, y), palette, drawBounds, dimFont, placedBoxes);

  } else if (opts.view === 'front') {
    // ========== 正面図 (Z-Y) ==========
    const halfW = geom.W * 0.5;
    const [zL, y0] = toScreen(-halfW, 0);
    const [zR] = toScreen(halfW, 0);
    const [, yTf] = toScreen(0, geom.tf);
    const [, ySeatS] = toScreen(0, geom.ySeat);
    const [, yH] = toScreen(0, geom.H);

    // 寸法位置を先に確定し、CL 文字を上側寸法線 (支承間隔) より確実に上へ離す
    const dimTopY = yH - (isCompact ? 12 : 16);
    const clLineTop = Math.max(drawRect.y + dimFont + 5, dimTopY - dimFont - 7);
    const [clX] = toScreen(0, 0);

    // 橋台中心線 CL (Z=0)
    ctx.save();
    ctx.strokeStyle = palette.centerLine;
    ctx.lineWidth = 0.9;
    ctx.setLineDash([10, 4, 2, 4]);
    ctx.beginPath();
    ctx.moveTo(clX, clLineTop);
    ctx.lineTo(clX, Math.min(drawRect.y + drawRect.h - 4, y0 + 10));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = `700 ${dimFont}px ${FONT_MONO}`;
    const clW = ctx.measureText('CL').width + 6;
    ctx.fillStyle = palette.dimPillBg;
    ctx.fillRect(clX - clW * 0.5, clLineTop - dimFont - 2, clW, dimFont + 2);
    ctx.fillStyle = palette.centerLine;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('CL', clX, clLineTop - 1);
    ctx.restore();
    placedBoxes.push({ x: clX - clW * 0.5, y: clLineTop - dimFont - 2, w: clW, h: dimFont + 2 });

    if (showConcrete) {
      ctx.save();
      ctx.fillStyle = palette.concFill;
      ctx.fillRect(zL, yTf, zR - zL, y0 - yTf);
      ctx.fillRect(zL, ySeatS, zR - zL, yTf - ySeatS);
      ctx.fillStyle = palette.concFillParapet;
      ctx.fillRect(zL, yH, zR - zL, ySeatS - yH);

      if (geom.Lw > 0 && opts.layerVis.WING !== false) {
        const [zLIn, yWRootBotS] = toScreen(-halfW + geom.tw, yWingRootBot);
        const [zRIn, yWTopS] = toScreen(halfW - geom.tw, yWingTop);
        ctx.fillStyle = palette.concFillWing;
        ctx.fillRect(zL, yWTopS, zLIn - zL, yWRootBotS - yWTopS);
        ctx.fillRect(zRIn, yWTopS, zR - zRIn, yWRootBotS - yWTopS);

        // 片持ち翼壁の奥側輪郭（内側鉛直辺＋付け根下端辺 Y=yWingRootBot）
        ctx.strokeStyle = palette.concHidden;
        ctx.lineWidth = 0.95;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(zLIn, yWTopS);
        ctx.lineTo(zLIn, yWRootBotS);
        ctx.lineTo(zL, yWRootBotS);
        ctx.moveTo(zRIn, yWTopS);
        ctx.lineTo(zRIn, yWRootBotS);
        ctx.lineTo(zR, yWRootBotS);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.strokeStyle = palette.concStroke;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(zL, yH, zR - zL, y0 - yH);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(zL, yTf);
      ctx.lineTo(zR, yTf);
      ctx.moveTo(zL, ySeatS);
      ctx.lineTo(zR, ySeatS);
      ctx.stroke();

      if (geom.pedestals && opts.layerVis.BEARING !== false) {
        for (const ped of geom.pedestals) {
          const [p1, pyTop] = toScreen(ped.cz - ped.widZ * 0.5, geom.yPedTop);
          const [p2, pyBot] = toScreen(ped.cz + ped.widZ * 0.5, geom.ySeat);
          ctx.fillStyle = palette.concFillPed;
          ctx.fillRect(p1, pyTop, p2 - p1, pyBot - pyTop);
          ctx.strokeStyle = palette.concStroke;
          ctx.lineWidth = 1.3;
          ctx.strokeRect(p1, pyTop, p2 - p1, pyBot - pyTop);
        }
      }

      if (piles.length > 0) {
        const seenZ = new Set();
        for (const pl of piles) {
          const zKey = Math.round(pl.cz);
          if (seenZ.has(zKey)) continue;
          seenZ.add(zKey);
          const r = pl.radius || pl.dia * 0.5;
          const [pl1, plYTop] = toScreen(pl.cz - r, pl.yTop || 100);
          const [pl2, plYBot] = toScreen(pl.cz + r, pileMinYView);
          ctx.fillStyle = palette.concFillWing;
          ctx.fillRect(pl1, plYTop, pl2 - pl1, plYBot - plYTop);
          ctx.strokeStyle = palette.concStroke;
          ctx.lineWidth = 1.1;
          ctx.setLineDash([5, 3]);
          ctx.strokeRect(pl1, plYTop, pl2 - pl1, plYBot - plYTop);
          ctx.setLineDash([]);
        }
      }
      ctx.restore();
    }

    if (obstacles.length > 0) {
      ctx.save();
      for (const obs of obstacles) {
        const isUnseating = obs.category === 'unseating_through' || obs.category === 'unseating_box' || obs.code === 'OBS-U';
        if (obs.kind === 'cylinder_x') {
          const [ocx, ocy] = toScreen(obs.cz, obs.cy);
          const rPx = Math.max(3, obs.radius * scale);
          ctx.fillStyle = isUnseating ? 'rgba(245, 158, 11, 0.30)' : 'rgba(6, 182, 212, 0.28)';
          ctx.strokeStyle = isUnseating ? '#f59e0b' : '#22d3ee';
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.arc(ocx, ocy, rPx, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          const [ox1, oy1] = toScreen(obs.minZ, obs.maxY);
          const [ox2, oy2] = toScreen(obs.maxZ, obs.minY);
          ctx.fillStyle = 'rgba(245, 158, 11, 0.24)';
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 1.3;
          ctx.setLineDash([4, 2]);
          ctx.fillRect(ox1, oy1, ox2 - ox1, oy2 - oy1);
          ctx.strokeRect(ox1, oy1, ox2 - ox1, oy2 - oy1);
          ctx.setLineDash([]);
        }
      }
      ctx.restore();
    }

    drawRebars2D(ctx, bars, 'front', toScreen, scale, palette, opts);

    // 下側：橋台幅 W
    drawDimH(ctx, zL, zR, y0 + (isCompact ? 17 : 21), y0, y0, `W=${geom.W}`, palette, {
      fontSize: dimFont, bounds: drawBounds,
    });

    // 上側：左右翼壁厚 tw および支承中心間隔（衝突回避付き）
    const topDimBoxes = [];
    if (geom.Lw > 0) {
      const [zLIn] = toScreen(-halfW + geom.tw, geom.H);
      const [zRIn] = toScreen(halfW - geom.tw, geom.H);
      drawDimH(ctx, zL, zLIn, dimTopY, yH, yH, `tw=${geom.tw}`, palette, {
        fontSize: dimFont, above: true, shortLabel: `${geom.tw}`, avoidBoxes: topDimBoxes, bounds: drawBounds,
      });
      drawDimH(ctx, zRIn, zR, dimTopY, yH, yH, `${geom.tw}`, palette, {
        fontSize: dimFont, above: true, avoidBoxes: topDimBoxes, bounds: drawBounds,
      });
    }
    if (geom.pedestals && geom.pedestals.length >= 2) {
      const pFirst = geom.pedestals[0];
      const pSecond = geom.pedestals[1];
      const [px1, pyP] = toScreen(pFirst.cz, geom.yPedTop);
      const [px2] = toScreen(pSecond.cz, geom.yPedTop);
      const spanPed = Math.round(Math.abs(pSecond.cz - pFirst.cz));
      drawDimH(ctx, px1, px2, dimTopY, pyP, pyP, `支承間隔 ${spanPed}`, palette, {
        fontSize: dimFont, above: true, shortLabel: `${spanPed}`, avoidBoxes: topDimBoxes, bounds: drawBounds,
      });
    }
    for (const b of topDimBoxes) placedBoxes.push(b);

    // 左側：tf / Hs / Hp / H
    const dimX1 = zL - (isCompact ? 17 : 23);
    const dimX2 = zL - (isCompact ? 36 : 48);
    drawDimV(ctx, y0, yTf, dimX1, zL, zL, `tf=${geom.tf}`, palette, { fontSize: dimFont, shortLabel: `${geom.tf}` });
    drawDimV(ctx, yTf, ySeatS, dimX1, zL, zL, `Hs=${geom.Hs}`, palette, { fontSize: dimFont, shortLabel: `${geom.Hs}` });
    drawDimV(ctx, ySeatS, yH, dimX1, zL, zL, `Hp=${geom.Hp}`, palette, { fontSize: dimFont, shortLabel: `${geom.Hp}` });
    drawDimV(ctx, y0, yH, dimX2, zL, zL, `H=${geom.H}`, palette, { fontSize: dimFont });

    if (!isCompact) {
      const frontCallouts = [];
      const colRightX = Math.min(drawRect.x + drawRect.w - 92, zR + 12);
      const addFrontC = (markKey, label, sampleAxis, sampleTarget) => {
        const found = findMarkAnchor(activeBars, markKey, 'front', toScreen, {
          pickerFn: (arr) => arr[arr.length - 1],
          sampleAxis,
          sampleTarget,
        });
        if (!found) return;
        const b = found.bar;
        const diaTxt = b.isAnchor ? `M${b.dia}` : `D${b.dia}`;
        frontCallouts.push({
          tx: found.sx,
          ty: found.sy,
          text: `${markKey} ${label} ${diaTxt}`,
          accent: getBarColor(b, palette, opts.colorMode),
          highlight: opts.highlightMark && b.mark === opts.highlightMark,
        });
      };
      addFrontC('P2',  '胸壁配力', 1, geom.ySeat + geom.Hp * 0.6);
      addFrontC('ANC', 'アンカー', 1, geom.ySeat + 60);
      addFrontC('S2',  '前面主筋', 1, geom.tf + geom.Hs * 0.65);
      addFrontC('S3',  '水平配力', 1, geom.tf + geom.Hs * 0.42);
      addFrontC('F2',  '底配力筋', 1, params.cover + 40);
      drawAlignedCallouts(ctx, frontCallouts, 'right', colRightX, drawRect.y + 18, drawRect.y + drawRect.h - 18, palette, calloutFont, placedBoxes);
    }

    drawClipOverlay(ctx, 'front', opts.clip, geom, toScreen, drawRect, palette, dimFont);
    drawClashMarkers(ctx, clashes, (x, y, z) => toScreen(z, y), palette, drawBounds, dimFont, placedBoxes);

  } else {
    // ========== 平面図 (PLAN VIEW: 横=Z [-W/2..+W/2], 縦=X [下=0前面 / 上=+X背面]) ==========
    // DXF 出力および 4 面図第三角法（左上=正面図の真下）と完全一致
    const halfW = geom.W * 0.5;
    const [zL, xFrontY] = toScreen(-halfW, 0);
    const [zR, xBfY] = toScreen(halfW, geom.Bf);
    const [, xMaxY] = toScreen(0, maxSectionX);
    const [, xSFY] = toScreen(0, geom.xStemFront);
    const [, xSBY] = toScreen(0, geom.xStemBack);
    const [, xPFY] = toScreen(0, geom.xParapetFront);
    const [clX] = toScreen(0, 0);

    // 橋台中心線 CL (Z=0 縦一点鎖線：正面図の CL と縦一直線に整列！)
    const dimTopY = xMaxY - (isCompact ? 12 : 16);
    const clTopY = Math.max(drawRect.y + dimFont + 4, dimTopY - dimFont - 6);
    ctx.save();
    ctx.strokeStyle = palette.centerLine;
    ctx.lineWidth = 0.9;
    ctx.setLineDash([10, 4, 2, 4]);
    ctx.beginPath();
    ctx.moveTo(clX, clTopY);
    ctx.lineTo(clX, Math.min(drawRect.y + drawRect.h - 4, xFrontY + 10));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = `700 ${dimFont}px ${FONT_MONO}`;
    const clW = ctx.measureText('CL').width + 6;
    ctx.fillStyle = palette.dimPillBg;
    ctx.fillRect(clX - clW * 0.5, clTopY - dimFont - 2, clW, dimFont + 2);
    ctx.fillStyle = palette.centerLine;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('CL', clX, clTopY - 1);
    ctx.restore();
    placedBoxes.push({ x: clX - clW * 0.5, y: clTopY - dimFont - 2, w: clW, h: dimFont + 2 });

    if (showConcrete) {
      ctx.save();
      // フーチング外形 (X: 0..Bf)
      ctx.fillStyle = palette.concFill;
      ctx.fillRect(zL, xBfY, zR - zL, xFrontY - xBfY);

      // 竪壁投影帯 (X: xStemFront..xStemBack)
      ctx.fillStyle = palette.concFillParapet;
      ctx.fillRect(zL, xSBY, zR - zL, xSFY - xSBY);

      // 胸壁投影帯 (X: xParapetFront..xStemBack)
      ctx.fillStyle = palette.concFillPed;
      ctx.fillRect(zL, xSBY, zR - zL, xPFY - xSBY);

      // 左右翼壁 (X: xStemBack..xStemBack+Lw, 上方向へ伸びる)
      if (geom.Lw > 0 && opts.layerVis.WING !== false) {
        const [, xWEndY] = toScreen(0, geom.xStemBack + geom.Lw);
        const [zLIn] = toScreen(-halfW + geom.tw, 0);
        const [zRIn] = toScreen(halfW - geom.tw, 0);
        ctx.fillStyle = palette.concFillParapet;
        ctx.fillRect(zL, xWEndY, zLIn - zL, xSBY - xWEndY);
        ctx.fillRect(zRIn, xWEndY, zR - zRIn, xSBY - xWEndY);

        ctx.strokeStyle = palette.concStroke;
        ctx.lineWidth = 1.4;
        ctx.strokeRect(zL, xWEndY, zLIn - zL, xSBY - xWEndY);
        ctx.strokeRect(zRIn, xWEndY, zR - zRIn, xSBY - xWEndY);
      }

      // フーチング・竪壁・胸壁外形線
      ctx.strokeStyle = palette.concStroke;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(zL, xBfY, zR - zL, xFrontY - xBfY);
      ctx.lineWidth = 1.15;
      ctx.strokeRect(zL, xSBY, zR - zL, xSFY - xSBY);
      ctx.lineWidth = 1.3;
      ctx.strokeRect(zL, xSBY, zR - zL, xPFY - xSBY);

      // 支承座配置
      if (geom.pedestals && opts.layerVis.BEARING !== false) {
        for (const ped of geom.pedestals) {
          const [pz1, pxTop] = toScreen(ped.cz - ped.widZ * 0.5, ped.cx + ped.lenX * 0.5);
          const [pz2, pxBot] = toScreen(ped.cz + ped.widZ * 0.5, ped.cx - ped.lenX * 0.5);
          ctx.fillStyle = palette.concFillPed;
          ctx.fillRect(pz1, pxTop, pz2 - pz1, pxBot - pxTop);
          ctx.strokeStyle = palette.concStroke;
          ctx.lineWidth = 1.3;
          ctx.strokeRect(pz1, pxTop, pz2 - pz1, pxBot - pxTop);
        }
      }

      // 場所打ち杭 平面配置（破線円＋中心クロス）
      if (piles.length > 0) {
        for (const pl of piles) {
          const [pcx, pcy] = toScreen(pl.cz, pl.cx);
          const rPx = Math.max(4, (pl.radius || pl.dia * 0.5) * scale);
          ctx.strokeStyle = palette.concStroke;
          ctx.lineWidth = 1.1;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.arc(pcx, pcy, rPx, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.strokeStyle = palette.centerLine;
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.moveTo(pcx - rPx * 0.5, pcy);
          ctx.lineTo(pcx + rPx * 0.5, pcy);
          ctx.moveTo(pcx, pcy - rPx * 0.5);
          ctx.lineTo(pcx, pcy + rPx * 0.5);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    if (obstacles.length > 0) {
      ctx.save();
      for (const obs of obstacles) {
        const isUnseating = obs.category === 'unseating_through' || obs.category === 'unseating_box' || obs.code === 'OBS-U';
        if (obs.kind === 'cylinder_x') {
          const [oz1, oxTop] = toScreen(obs.cz - obs.radius, obs.maxX);
          const [oz2, oxBot] = toScreen(obs.cz + obs.radius, obs.minX);
          ctx.fillStyle = isUnseating ? 'rgba(245, 158, 11, 0.28)' : 'rgba(6, 182, 212, 0.25)';
          ctx.strokeStyle = isUnseating ? '#f59e0b' : '#22d3ee';
          ctx.lineWidth = 1.25;
          ctx.fillRect(oz1, oxTop, oz2 - oz1, oxBot - oxTop);
          ctx.strokeRect(oz1, oxTop, oz2 - oz1, oxBot - oxTop);
        } else {
          const [oz1, oxTop] = toScreen(obs.minZ, obs.maxX);
          const [oz2, oxBot] = toScreen(obs.maxZ, obs.minX);
          ctx.fillStyle = 'rgba(245, 158, 11, 0.24)';
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 1.3;
          ctx.setLineDash([4, 2]);
          ctx.fillRect(oz1, oxTop, oz2 - oz1, oxBot - oxTop);
          ctx.strokeRect(oz1, oxTop, oz2 - oz1, oxBot - oxTop);
          ctx.setLineDash([]);
        }
      }
      ctx.restore();
    }

    // 鉄筋投影描画（フーチンググリッド＋翼壁筋＋竪壁断面丸＋アンカー）
    drawRebars2D(ctx, bars, 'plan', toScreen, scale, palette, opts);

    // 寸法線
    // 下側：橋台全幅 W（正面図と完全整列）
    drawDimH(ctx, zL, zR, xFrontY + (isCompact ? 17 : 21), xFrontY, xFrontY, `W=${geom.W}`, palette, {
      fontSize: dimFont, bounds: drawBounds,
    });

    // 上側：左右翼壁厚 tw
    const topDimBoxes = [];
    if (geom.Lw > 0) {
      const [zLIn, xWEndY] = toScreen(-halfW + geom.tw, geom.xStemBack + geom.Lw);
      const [zRIn] = toScreen(halfW - geom.tw, geom.xStemBack + geom.Lw);
      drawDimH(ctx, zL, zLIn, dimTopY, xWEndY, xWEndY, `tw=${geom.tw}`, palette, {
        fontSize: dimFont, above: true, shortLabel: `${geom.tw}`, avoidBoxes: topDimBoxes, bounds: drawBounds,
      });
      drawDimH(ctx, zRIn, zR, dimTopY, xWEndY, xWEndY, `${geom.tw}`, palette, {
        fontSize: dimFont, above: true, avoidBoxes: topDimBoxes, bounds: drawBounds,
      });
    }
    for (const b of topDimBoxes) placedBoxes.push(b);

    // 左側：Btoe / ts / Bheel（1段目）、Bf（2段目）
    const dimX1 = zL - (isCompact ? 17 : 23);
    const dimX2 = zL - (isCompact ? 36 : 48);
    drawDimV(ctx, xFrontY, xSFY, dimX1, zL, zL, `${geom.Btoe}`, palette, { fontSize: dimFont });
    drawDimV(ctx, xSFY, xSBY, dimX1, zL, zL, `ts=${geom.ts}`, palette, { fontSize: dimFont, shortLabel: `${geom.ts}` });
    if (geom.Bheel >= 250) {
      drawDimV(ctx, xSBY, xBfY, dimX1, zL, zL, `${geom.Bheel}`, palette, { fontSize: dimFont });
    }
    drawDimV(ctx, xFrontY, xBfY, dimX2, zL, zL, `Bf=${geom.Bf}`, palette, { fontSize: dimFont });

    // 右側：翼壁長 Lw
    if (geom.Lw > 0) {
      const [, xWEndY] = toScreen(0, geom.xStemBack + geom.Lw);
      drawDimV(ctx, xSBY, xWEndY, zR + (isCompact ? 16 : 22), zR, zR, `Lw=${geom.Lw}`, palette, {
        fontSize: dimFont, shortLabel: `${geom.Lw}`,
      });
    }

    // 右側引出注記（非コンパクト時、Lw 寸法のさらに右側に綺麗に整列）
    if (!isCompact) {
      const planCallouts = [];
      const colRightX = Math.min(drawRect.x + drawRect.w - 94, zR + (geom.Lw > 0 ? 40 : 14));
      const pickLongestRightW1 = (arr) => {
        let best = arr[arr.length - 1];
        let bestScore = -Infinity;
        for (const b of arr) {
          if (!b.pts || !b.pts.length) continue;
          let maxX = -Infinity;
          let avgZ = 0;
          for (const p of b.pts) {
            if (p[0] > maxX) maxX = p[0];
            avgZ += p[2];
          }
          avgZ /= b.pts.length;
          // 右側 (+Z) の翼壁かつ先端まで最長に伸びる上端側 W1 を優先選択
          const score = maxX + (avgZ > 0 ? 5000 : 0);
          if (score > bestScore) {
            bestScore = score;
            best = b;
          }
        }
        return best;
      };
      const addPlanC = (markKey, label, sampleAxis, sampleTarget, customPicker = null) => {
        const found = findMarkAnchor(activeBars, markKey, 'plan', toScreen, {
          pickerFn: customPicker || ((arr) => arr[arr.length - 1]),
          sampleAxis,
          sampleTarget,
        });
        if (!found) return;
        const b = found.bar;
        const diaTxt = b.isAnchor ? `M${b.dia}` : `D${b.dia}`;
        planCallouts.push({
          tx: found.sx,
          ty: found.sy,
          text: `${markKey} ${label} ${diaTxt}`,
          accent: getBarColor(b, palette, opts.colorMode),
          highlight: opts.highlightMark && b.mark === opts.highlightMark,
        });
      };
      addPlanC('W1',  '翼壁主筋', 0, geom.xStemBack + (geom.Lw || 0) * 0.5, pickLongestRightW1);
      addPlanC('ANC', 'アンカー', 0, geom.pedestals?.[0]?.cx ?? geom.xStemFront + 400);
      addPlanC('F3',  '底版主筋', 0, geom.Bf * 0.35);
      addPlanC('F2',  '底版配力', 2, halfW * 0.55);
      drawAlignedCallouts(ctx, planCallouts, 'right', colRightX, drawRect.y + 18, drawRect.y + drawRect.h - 18, palette, calloutFont, placedBoxes);
    }

    drawClipOverlay(ctx, 'plan', opts.clip, geom, toScreen, drawRect, palette, dimFont);
    drawClashMarkers(ctx, clashes, (x, y, z) => toScreen(z, x), palette, drawBounds, dimFont, placedBoxes);
  }
}
