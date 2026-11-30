// ============================================================================
// ABUTMENT REBAR CAD — A3横 2Dベクタ配筋図3シート構成エンジン (sheet_composer.js)
// ----------------------------------------------------------------------------
// ・A3横 用紙実寸 mm 座標系: 左下原点 (0, 0) 〜 右上 (420, 297)
//   外枠 (10, 10)〜(410, 287) / 内枠 (12, 12)〜(408, 285)
// ・全3シート共通ベクタ中間表現 (SheetScene) を外部依存ゼロ・純粋ESMで生成:
//   Sheet 1 (general)  : 逆T式橋台 一般配筋図（三面図＋主要設計・安定照査サマリ表）
//   Sheet 2 (schedule) : 鉄筋加工図（全マーク曲げスケッチカード）・材料集計表
//   Sheet 3 (detail)   : 片持ち翼壁・支承座 詳細配筋図（拡大断面・平面・W1変化筋表）
// ・各テキスト要素は日本語 (text / textJa) と純ASCII (ascii / textAscii) の双方を保持。
// 注記: 本モジュールが出力する図面は個人の学習・概略検討用参考図であり、
//       実務設計・施工図の最終照査用ではありません。
// ============================================================================

import {
  DEFAULT_PARAMS,
  REBAR_SPECS,
  generateAbutmentModel,
} from './rebar_engine.js';
import {
  DEFAULT_STABILITY_PARAMS,
  computeAbutmentStability,
} from './stability_engine.js';

/** A3横 用紙・図枠定数 [mm] */
export const A3_SHEET = Object.freeze({
  widthMm: 420,
  heightMm: 297,
  outerMinX: 10,
  outerMinY: 10,
  outerMaxX: 410,
  outerMaxY: 287,
  innerMinX: 12,
  innerMinY: 12,
  innerMaxX: 408,
  innerMaxY: 285,
  titleBlockX: 272,
  titleBlockY: 12,
  titleBlockW: 136,
  titleBlockH: 28,
});

/** 3シート定義配列 */
export const SHEET_DEFS = Object.freeze([
  Object.freeze({
    id: 'general',
    sheetNo: '1 / 3',
    titleJa: '逆T式橋台 一般配筋図（三面図）',
    titleAscii: 'ABUTMENT GENERAL REBAR DRAWING',
  }),
  Object.freeze({
    id: 'schedule',
    sheetNo: '2 / 3',
    titleJa: '鉄筋加工図・材料集計表',
    titleAscii: 'REBAR BENDING SCHEDULE & BILL OF MATERIALS',
  }),
  Object.freeze({
    id: 'detail',
    sheetNo: '3 / 3',
    titleJa: '片持ち翼壁・支承座 詳細配筋図',
    titleAscii: 'CANTILEVER WING & BEARING SEAT DETAILS',
  }),
]);

/** 独自図面レイヤ一覧（SXF / DXF 共通） */
export const SHEET_LAYERS = Object.freeze([
  'FRAME',
  'CONCRETE',
  'CENTER',
  'HIDDEN',
  'DIM',
  'TEXT',
  'REBAR_MAIN',
  'REBAR_DIST',
  'REBAR_SUB',
  'ANCHOR',
  'CLASH',
  'TABLE',
]);

// ============================================================================
// 内部数値・文字列ユーティリティ
// ============================================================================

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function r2(v) {
  const n = num(v, 0);
  return Math.abs(n) < 1e-7 ? 0 : Math.round(n * 100) / 100;
}

function r1(v) {
  const n = num(v, 0);
  return Math.abs(n) < 1e-7 ? 0 : Math.round(n * 10) / 10;
}

/** DXF/SFC 用 純ASCIIサニタイザ（0x20..0x7E 以外を確実に除去） */
export function sanitizeAsciiText(raw, fallback = '-') {
  const cleaned = String(raw ?? '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

/** 鉄筋マーク → シートレイヤ & 色ロール & 標準線幅 */
function classifyBarStyle(mark, isAnchor = false) {
  if (isAnchor || mark === 'ANC') {
    return { layer: 'ANCHOR', colorRole: 'anchor', lineWidthMm: 0.35 };
  }
  if (mark === 'F1' || mark === 'F3' || mark === 'PH') {
    return { layer: 'REBAR_MAIN', colorRole: 'footMain', lineWidthMm: 0.35 };
  }
  if (mark === 'S1s' || mark === 'S1a' || mark === 'S1b') {
    return { layer: 'REBAR_MAIN', colorRole: 'stemBack', lineWidthMm: 0.35 };
  }
  if (mark === 'S1cs' || mark === 'S1c') {
    return { layer: 'REBAR_MAIN', colorRole: 'stemBack2', lineWidthMm: 0.35 };
  }
  if (mark === 'S2s' || mark === 'S2') {
    return { layer: 'REBAR_MAIN', colorRole: 'stemFront', lineWidthMm: 0.35 };
  }
  if (mark === 'F2' || mark === 'F4' || mark === 'S3') {
    return { layer: 'REBAR_DIST', colorRole: 'dist', lineWidthMm: 0.18 };
  }
  if (mark === 'F5' || mark === 'S4a' || mark === 'S4b' || mark === 'PHt') {
    return { layer: 'REBAR_DIST', colorRole: 'stirrup', lineWidthMm: 0.25 };
  }
  if (mark === 'P1' || mark === 'P1h' || mark === 'P2') {
    return {
      layer: 'REBAR_SUB',
      colorRole: 'parapet',
      lineWidthMm: mark === 'P2' ? 0.18 : 0.25,
    };
  }
  if (mark === 'W1' || mark === 'W2') {
    return {
      layer: 'REBAR_SUB',
      colorRole: 'wing',
      lineWidthMm: mark === 'W1' ? 0.35 : 0.18,
    };
  }
  return { layer: 'REBAR_SUB', colorRole: 'bearing', lineWidthMm: 0.25 };
}

/** マーク別の英語短名マップ（DXF/SFC 純ASCII用） */
const MARK_ASCII_NAMES = Object.freeze({
  F1: 'Footing Bot Main',
  F2: 'Footing Bot Dist',
  F3: 'Footing Top Main',
  F4: 'Footing Top Dist',
  F5: 'Footing Stirrup',
  S1s: 'Stem Back Starter',
  S1cs: 'Stem 2nd Starter',
  S1a: 'Stem Back Full',
  S1b: 'Stem Back Cutoff',
  S1c: 'Stem Back 2nd',
  S2s: 'Stem Front Starter',
  S2: 'Stem Front Main',
  S3: 'Stem Horiz Dist',
  S4a: 'Stem End U-Tie',
  S4b: 'Stem Cross Tie',
  P1: 'Parapet Main',
  P1h: 'Haunch Diagonal',
  P2: 'Parapet Dist',
  W1: 'Wing Horiz Main',
  W2: 'Wing Vert Dist',
  B1x: 'Pedestal Grid X',
  B1z: 'Pedestal Grid Z',
  PH: 'Pile Head Rebar',
  PHt: 'Pile Head Hoop',
  ANC: 'Anchor Bolt M36',
});

/** 形状タイプの日本語短表記 / ASCII短表記 */
const SHAPE_LABELS = Object.freeze({
  U_HOOK: { ja: 'U形(上)', ascii: 'U-UP' },
  U_HOOK_DOWN: { ja: 'U形(下)', ascii: 'U-DN' },
  STRAIGHT: { ja: '直筋', ascii: 'STR' },
  L_HOOK: { ja: '片L形', ascii: 'L-HK' },
  L_BOTH: { ja: '両L形', ascii: '2L-HK' },
  CLOSED_TIE: { ja: '閉合帯', ascii: 'TIE-CL' },
  TIE: { ja: '中間帯', ascii: 'TIE-CR' },
  DIAG: { ja: '斜め筋', ascii: 'DIAG' },
  GRID: { ja: '格子筋', ascii: 'GRID' },
  BOLT: { ja: 'ボルト', ascii: 'BOLT' },
});

// ============================================================================
// Cohen-Sutherland 2D 線分クリッピング（拡大詳細図の境界外はみ出し完全防止用）
// ============================================================================

function clipSegmentToRect(x1, y1, x2, y2, minX, minY, maxX, maxY) {
  const INSIDE = 0;
  const LEFT = 1;
  const RIGHT = 2;
  const BOTTOM = 4;
  const TOP = 8;

  const codeOf = (x, y) => {
    let c = INSIDE;
    if (x < minX) c |= LEFT;
    else if (x > maxX) c |= RIGHT;
    if (y < minY) c |= BOTTOM;
    else if (y > maxY) c |= TOP;
    return c;
  };

  let ax = x1;
  let ay = y1;
  let bx = x2;
  let by = y2;
  let cA = codeOf(ax, ay);
  let cB = codeOf(bx, by);

  for (let iter = 0; iter < 16; iter++) {
    if (!(cA | cB)) return [ax, ay, bx, by];
    if (cA & cB) return null;
    const cOut = cA ? cA : cB;
    let x = 0;
    let y = 0;
    const dx = bx - ax;
    const dy = by - ay;
    if (cOut & TOP) {
      x = Math.abs(dy) > 1e-9 ? ax + (dx * (maxY - ay)) / dy : ax;
      y = maxY;
    } else if (cOut & BOTTOM) {
      x = Math.abs(dy) > 1e-9 ? ax + (dx * (minY - ay)) / dy : ax;
      y = minY;
    } else if (cOut & RIGHT) {
      y = Math.abs(dx) > 1e-9 ? ay + (dy * (maxX - ax)) / dx : ay;
      x = maxX;
    } else {
      y = Math.abs(dx) > 1e-9 ? ay + (dy * (minX - ax)) / dx : ay;
      x = minX;
    }
    if (cOut === cA) {
      ax = x;
      ay = y;
      cA = codeOf(ax, ay);
    } else {
      bx = x;
      by = y;
      cB = codeOf(bx, by);
    }
  }
  return null;
}

/** ポリラインを矩形でクリップし、内部に含まれる連続ポリライン配列に分割する */
function clipPolylineToRect(pts, minX, minY, maxX, maxY) {
  const runs = [];
  let cur = [];
  for (let i = 1; i < pts.length; i++) {
    const seg = clipSegmentToRect(
      pts[i - 1][0],
      pts[i - 1][1],
      pts[i][0],
      pts[i][1],
      minX,
      minY,
      maxX,
      maxY
    );
    if (!seg) {
      if (cur.length >= 2) runs.push(cur);
      cur = [];
      continue;
    }
    const [ax, ay, bx, by] = seg;
    if (cur.length === 0) {
      cur.push([ax, ay], [bx, by]);
    } else {
      const last = cur[cur.length - 1];
      if (Math.hypot(last[0] - ax, last[1] - ay) < 0.02) {
        cur.push([bx, by]);
      } else {
        if (cur.length >= 2) runs.push(cur);
        cur = [[ax, ay], [bx, by]];
      }
    }
  }
  if (cur.length >= 2) runs.push(cur);
  return runs;
}

// ============================================================================
// SheetBuilder — A3枠内境界保証付き 2Dベクタプリミティブビルダー
// ============================================================================

class SheetBuilder {
  constructor(def, scaleLabel = '1 : 50') {
    this.id = def.id;
    this.sheetNo = def.sheetNo;
    this.titleJa = def.titleJa;
    this.titleAscii = def.titleAscii;
    this.widthMm = A3_SHEET.widthMm;
    this.heightMm = A3_SHEET.heightMm;
    this.scaleLabel = scaleLabel;
    this.entities = [];
    this.meta = {};
  }

  /** 外枠境界 [10, 410] x [10, 287] 内に安全クランプ（FRAME以外は内枠 [12, 408] x [12, 285]） */
  _clampPt(layer, x, y) {
    const minX = layer === 'FRAME' ? A3_SHEET.outerMinX : A3_SHEET.innerMinX;
    const maxX = layer === 'FRAME' ? A3_SHEET.outerMaxX : A3_SHEET.innerMaxX;
    const minY = layer === 'FRAME' ? A3_SHEET.outerMinY : A3_SHEET.innerMinY;
    const maxY = layer === 'FRAME' ? A3_SHEET.outerMaxY : A3_SHEET.innerMaxY;
    return [r2(clamp(num(x), minX, maxX)), r2(clamp(num(y), minY, maxY))];
  }

  line(layer, x1, y1, x2, y2, opts = {}) {
    const [ax, ay] = this._clampPt(layer, x1, y1);
    const [bx, by] = this._clampPt(layer, x2, y2);
    if (Math.hypot(bx - ax, by - ay) < 0.03) return;
    this.entities.push({
      type: 'line',
      layer,
      lineType: opts.lineType || 'CONTINUOUS',
      lineWidthMm: opts.lineWidthMm || 0.18,
      colorRole: opts.colorRole || layer.toLowerCase(),
      x1: ax,
      y1: ay,
      x2: bx,
      y2: by,
    });
  }

  polyline(layer, pts, opts = {}) {
    if (!Array.isArray(pts) || pts.length < 2) return;
    const clamped = [];
    for (const p of pts) {
      const [px, py] = this._clampPt(layer, p[0], p[1]);
      const prev = clamped[clamped.length - 1];
      if (!prev || Math.hypot(px - prev[0], py - prev[1]) >= 0.02) {
        clamped.push([px, py]);
      }
    }
    if (clamped.length < 2) return;
    this.entities.push({
      type: 'polyline',
      layer,
      lineType: opts.lineType || 'CONTINUOUS',
      lineWidthMm: opts.lineWidthMm || 0.25,
      colorRole: opts.colorRole || layer.toLowerCase(),
      pts: clamped,
      closed: Boolean(opts.closed),
    });
  }

  rect(layer, x, y, w, h, opts = {}) {
    if (!(w > 0.05 && h > 0.05)) return;
    this.polyline(
      layer,
      [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ],
      { ...opts, closed: true }
    );
  }

  circle(layer, cx, cy, r, opts = {}) {
    const radVal = r2(Math.max(0.08, num(r, 0.2)));
    const minX = A3_SHEET.innerMinX + radVal;
    const maxX = A3_SHEET.innerMaxX - radVal;
    const minY = A3_SHEET.innerMinY + radVal;
    const maxY = A3_SHEET.innerMaxY - radVal;
    const x = r2(clamp(num(cx), minX, maxX));
    const y = r2(clamp(num(cy), minY, maxY));
    this.entities.push({
      type: 'circle',
      layer,
      lineType: opts.lineType || 'CONTINUOUS',
      lineWidthMm: opts.lineWidthMm || 0.18,
      colorRole: opts.colorRole || layer.toLowerCase(),
      cx: x,
      cy: y,
      r: radVal,
      filled: Boolean(opts.filled),
    });
  }

  arc(layer, cx, cy, r, startDeg, endDeg, opts = {}) {
    const radVal = r2(Math.max(0.1, num(r, 0.25)));
    const minX = A3_SHEET.innerMinX + radVal;
    const maxX = A3_SHEET.innerMaxX - radVal;
    const minY = A3_SHEET.innerMinY + radVal;
    const maxY = A3_SHEET.innerMaxY - radVal;
    const x = r2(clamp(num(cx), minX, maxX));
    const y = r2(clamp(num(cy), minY, maxY));
    const sDeg = r2(((num(startDeg) % 360) + 360) % 360);
    const eDeg = r2(((num(endDeg) % 360) + 360) % 360);
    if (Math.abs(sDeg - eDeg) < 0.5) return;
    this.entities.push({
      type: 'arc',
      layer,
      lineType: opts.lineType || 'CONTINUOUS',
      lineWidthMm: opts.lineWidthMm || 0.25,
      colorRole: opts.colorRole || layer.toLowerCase(),
      cx: x,
      cy: y,
      r: radVal,
      startDeg: sDeg,
      endDeg: eDeg,
      ccw: opts.ccw !== false,
    });
  }

  solidTriangle(layer, p1, p2, p3, opts = {}) {
    const [x1, y1] = this._clampPt(layer, p1[0], p1[1]);
    const [x2, y2] = this._clampPt(layer, p2[0], p2[1]);
    const [x3, y3] = this._clampPt(layer, p3[0], p3[1]);
    const area2 = Math.abs((x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1));
    if (area2 < 1e-3) return;
    this.entities.push({
      type: 'solidTriangle',
      layer,
      lineType: 'CONTINUOUS',
      lineWidthMm: opts.lineWidthMm || 0.13,
      colorRole: opts.colorRole || layer.toLowerCase(),
      pts: [
        [x1, y1],
        [x2, y2],
        [x3, y3],
      ],
    });
  }

  arrow(layer, tipX, tipY, dirX, dirY, lenMm = 1.8, halfWMm = 0.55, colorRole = 'dim') {
    const mag = Math.hypot(dirX, dirY);
    if (mag < 1e-6) return;
    const ux = dirX / mag;
    const uy = dirY / mag;
    const bx = tipX - ux * lenMm;
    const by = tipY - uy * lenMm;
    const nx = -uy * halfWMm;
    const ny = ux * halfWMm;
    this.solidTriangle(
      layer,
      [tipX, tipY],
      [bx + nx, by + ny],
      [bx - nx, by - ny],
      { colorRole }
    );
  }

  /**
   * 日本語・純ASCII併記テキストを追加する。
   * maxWidthMm が指定されている場合、文字列推定幅が枠を超えないよう文字高さを自動縮小し、
   * さらにアンカー座標が内枠からはみ出さないよう厳密クランプする。
   */
  text(layer, x, y, heightMm, textJa, textAscii, opts = {}) {
    const ja = String(textJa ?? '').trim();
    const ascii = sanitizeAsciiText(textAscii ?? ja, '');
    if (!ja && !ascii) return;

    const align = opts.align || 'left';
    const valign = opts.valign || 'bottom';
    const rotDeg = r2(num(opts.rotDeg, 0));
    const colorRole = opts.colorRole || 'text';

    // 文字幅推定（全角1.0em、半角0.62em のうち大きい方を安全採用）
    const estUnitsJa = Array.from(ja).reduce(
      (s, ch) => s + (ch.charCodeAt(0) > 0x7f ? 0.96 : 0.60),
      0
    );
    const estUnitsAscii = ascii.length * 0.66;
    const estUnits = Math.max(1, estUnitsJa, estUnitsAscii);

    let h = clamp(num(heightMm, 1.8), 1.1, 6.0);
    const maxW = opts.maxWidthMm ? Math.max(2.0, num(opts.maxWidthMm)) : null;
    if (maxW && estUnits * h > maxW) {
      h = clamp(maxW / estUnits, 1.05, h);
    }
    h = r2(h);

    const estW = Math.min(maxW || 380, estUnits * h);
    const padMinX = layer === 'FRAME' ? A3_SHEET.outerMinX + 0.5 : A3_SHEET.innerMinX + 0.6;
    const padMaxX = layer === 'FRAME' ? A3_SHEET.outerMaxX - 0.5 : A3_SHEET.innerMaxX - 0.6;
    const padMinY = layer === 'FRAME' ? A3_SHEET.outerMinY + 0.5 : A3_SHEET.innerMinY + 0.6;
    const padMaxY = layer === 'FRAME' ? A3_SHEET.outerMaxY - 0.5 : A3_SHEET.innerMaxY - 0.6;

    let px = num(x);
    let py = num(y);

    if (Math.abs(rotDeg) < 1) {
      if (align === 'left') {
        px = clamp(px, padMinX, Math.max(padMinX, padMaxX - estW));
      } else if (align === 'right') {
        px = clamp(px, Math.min(padMaxX, padMinX + estW), padMaxX);
      } else {
        const half = estW * 0.5;
        px = clamp(px, padMinX + half, padMaxX - half);
      }
      if (valign === 'bottom') {
        py = clamp(py, padMinY, padMaxY - h);
      } else if (valign === 'top') {
        py = clamp(py, padMinY + h, padMaxY);
      } else {
        py = clamp(py, padMinY + h * 0.5, padMaxY - h * 0.5);
      }
    } else {
      // 90°回転文字（鉛直寸法等）
      const half = estW * 0.5;
      px = clamp(px, padMinX + h, padMaxX - h);
      py = clamp(py, padMinY + half, padMaxY - half);
    }

    const finalJa = ja || ascii;
    const finalAscii = ascii || '-';

    const ent = {
      type: 'text',
      layer,
      x: r2(px),
      y: r2(py),
      heightMm: h,
      textJa: finalJa,
      textAscii: finalAscii,
      text: finalJa,
      ascii: finalAscii,
      align,
      valign,
      rotDeg,
      colorRole,
    };
    if (maxW) {
      ent.maxWidthMm = r2(maxW);
    }
    this.entities.push(ent);
  }

  /** 紙面mm単位の水平寸法線 */
  dimHoriz(x1, x2, yRef, yDim, labelJa, labelAscii = null, textH = 1.75) {
    const xL = Math.min(x1, x2);
    const xR = Math.max(x1, x2);
    const span = xR - xL;
    if (span < 1.2) return;
    const sign = yDim >= yRef ? 1 : -1;
    this.line('DIM', xL, yRef + sign * 0.8, xL, yDim + sign * 1.3, {
      lineWidthMm: 0.13,
      colorRole: 'dim',
    });
    this.line('DIM', xR, yRef + sign * 0.8, xR, yDim + sign * 1.3, {
      lineWidthMm: 0.13,
      colorRole: 'dim',
    });
    this.line('DIM', xL, yDim, xR, yDim, {
      lineWidthMm: 0.13,
      colorRole: 'dim',
    });
    const aLen = clamp(span * 0.22, 0.8, 1.7);
    const aHalf = aLen * 0.32;
    this.arrow('DIM', xL, yDim, -1, 0, aLen, aHalf, 'dim');
    this.arrow('DIM', xR, yDim, 1, 0, aLen, aHalf, 'dim');

    const ja = String(labelJa);
    const asc = labelAscii != null ? String(labelAscii) : ja;
    const ty = sign >= 0 ? yDim + 0.55 : yDim + 0.55;
    this.text('DIM', (xL + xR) * 0.5, ty, textH, ja, asc, {
      align: 'center',
      valign: 'bottom',
      colorRole: 'dim',
      maxWidthMm: Math.max(6.0, span + 4.0),
    });
  }

  /** 紙面mm単位の鉛直寸法線（90°回転テキスト） */
  dimVert(y1, y2, xRef, xDim, labelJa, labelAscii = null, textH = 1.75) {
    const yB = Math.min(y1, y2);
    const yT = Math.max(y1, y2);
    const span = yT - yB;
    if (span < 1.2) return;
    const sign = xDim >= xRef ? 1 : -1;
    this.line('DIM', xRef + sign * 0.8, yB, xDim + sign * 1.3, yB, {
      lineWidthMm: 0.13,
      colorRole: 'dim',
    });
    this.line('DIM', xRef + sign * 0.8, yT, xDim + sign * 1.3, yT, {
      lineWidthMm: 0.13,
      colorRole: 'dim',
    });
    this.line('DIM', xDim, yB, xDim, yT, {
      lineWidthMm: 0.13,
      colorRole: 'dim',
    });
    const aLen = clamp(span * 0.22, 0.8, 1.7);
    const aHalf = aLen * 0.32;
    this.arrow('DIM', xDim, yB, 0, -1, aLen, aHalf, 'dim');
    this.arrow('DIM', xDim, yT, 0, 1, aLen, aHalf, 'dim');

    const ja = String(labelJa);
    const asc = labelAscii != null ? String(labelAscii) : ja;
    const tx = sign < 0 ? xDim - 0.65 : xDim - 0.65;
    this.text('DIM', tx, (yB + yT) * 0.5, textH, ja, asc, {
      align: 'center',
      valign: 'bottom',
      rotDeg: 90,
      colorRole: 'dim',
      maxWidthMm: Math.max(6.0, span + 3.5),
    });
  }

  /** 紙面mm単位の引出線注記 */
  leader(tx, ty, kx, ky, shelfLenMm, labelJa, labelAscii = null, opts = {}) {
    const colorRole = opts.colorRole || 'text';
    const textH = opts.textH || 1.70;
    this.line('TEXT', tx, ty, kx, ky, { lineWidthMm: 0.13, colorRole: 'dim' });
    this.line('TEXT', kx, ky, kx + shelfLenMm, ky, { lineWidthMm: 0.13, colorRole: 'dim' });
    this.arrow('TEXT', tx, ty, tx - kx, ty - ky, 1.45, 0.45, 'dim');
    const isRight = shelfLenMm >= 0;
    const anchorX = isRight ? kx + 0.5 : kx + shelfLenMm + 0.5;
    this.text(
      'TEXT',
      anchorX,
      ky + 0.45,
      textH,
      labelJa,
      labelAscii != null ? labelAscii : labelJa,
      {
        align: 'left',
        valign: 'bottom',
        colorRole,
        maxWidthMm: Math.max(8, Math.abs(shelfLenMm) - 0.8),
      }
    );
  }

  /** 断面破断記号（ジグザグ線） */
  breakLine(x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 4) return;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const mid = len * 0.5;
    const zig = 1.4;
    const pts = [
      [x1, y1],
      [x1 + ux * (mid - 1.8), y1 + uy * (mid - 1.8)],
      [x1 + ux * (mid - 0.6) + nx * zig, y1 + uy * (mid - 0.6) + ny * zig],
      [x1 + ux * (mid + 0.6) - nx * zig, y1 + uy * (mid + 0.6) - ny * zig],
      [x1 + ux * (mid + 1.8), y1 + uy * (mid + 1.8)],
      [x2, y2],
    ];
    this.polyline('CENTER', pts, { lineType: 'CENTER', lineWidthMm: 0.13, colorRole: 'center' });
  }

  build() {
    return {
      id: this.id,
      sheetNo: this.sheetNo,
      titleJa: this.titleJa,
      titleAscii: this.titleAscii,
      widthMm: this.widthMm,
      heightMm: this.heightMm,
      scaleLabel: this.scaleLabel,
      meta: this.meta,
      entities: this.entities,
    };
  }
}

// ============================================================================
// 共通 二重外枠 ＋ 右下表題欄の描画
// ============================================================================

function drawSheetFrameAndTitleBlock(sb, model, options = {}) {
  const { geom: g, params: p } = model;
  const projRaw = String(options?.projectName || '').trim();
  const projJa = projRaw ? `【${projRaw.slice(0, 20)}】逆T式橋台 配筋設計図（学習・概略検討用）` : '逆T式橋台 配筋設計図（個人の学習・概略検討用参考図）';
  const projAscCore = projRaw ? sanitizeAsciiText(projRaw).slice(0, 18) : '';
  const projAsc = projAscCore
    ? `[${projAscCore}] INVERTED-T ABUTMENT (STUDY REF.)`
    : 'INVERTED-T ABUTMENT REBAR STUDY (PERSONAL STUDY REF.)';

  // 1. 外枠 (10,10)-(410,287) 太線 0.50mm + 内枠 (12,12)-(408,285) 中線 0.25mm
  sb.rect(
    'FRAME',
    A3_SHEET.outerMinX,
    A3_SHEET.outerMinY,
    A3_SHEET.outerMaxX - A3_SHEET.outerMinX,
    A3_SHEET.outerMaxY - A3_SHEET.outerMinY,
    { lineWidthMm: 0.50, colorRole: 'frame' }
  );
  sb.rect(
    'FRAME',
    A3_SHEET.innerMinX,
    A3_SHEET.innerMinY,
    A3_SHEET.innerMaxX - A3_SHEET.innerMinX,
    A3_SHEET.innerMaxY - A3_SHEET.innerMinY,
    { lineWidthMm: 0.25, colorRole: 'frame' }
  );

  // 四辺センタマーク（外枠〜内枠の2mm帯内のみ：完全枠内収容）
  const midX = (A3_SHEET.outerMinX + A3_SHEET.outerMaxX) * 0.5;
  const midY = (A3_SHEET.outerMinY + A3_SHEET.outerMaxY) * 0.5;
  sb.line('FRAME', midX, A3_SHEET.outerMinY, midX, A3_SHEET.innerMinY, { lineWidthMm: 0.25, colorRole: 'frame' });
  sb.line('FRAME', midX, A3_SHEET.innerMaxY, midX, A3_SHEET.outerMaxY, { lineWidthMm: 0.25, colorRole: 'frame' });
  sb.line('FRAME', A3_SHEET.outerMinX, midY, A3_SHEET.innerMinX, midY, { lineWidthMm: 0.25, colorRole: 'frame' });
  sb.line('FRAME', A3_SHEET.innerMaxX, midY, A3_SHEET.outerMaxX, midY, { lineWidthMm: 0.25, colorRole: 'frame' });

  // 2. 右下 表題欄: x=[272, 408], y=[12, 40] (136 x 28 mm)
  const tx = A3_SHEET.titleBlockX;
  const ty = A3_SHEET.titleBlockY;
  const tw = A3_SHEET.titleBlockW;
  const th = A3_SHEET.titleBlockH;

  sb.rect('FRAME', tx, ty, tw, th, { lineWidthMm: 0.35, colorRole: 'frame' });

  // 水平区切り線 (4段: y = 33.5, 25.0, 18.2)
  const yRow1 = ty + 21.5; // 33.5
  const yRow2 = ty + 13.0; // 25.0
  const yRow3 = ty + 6.2;  // 18.2
  sb.line('FRAME', tx, yRow1, tx + tw, yRow1, { lineWidthMm: 0.18, colorRole: 'frame' });
  sb.line('FRAME', tx, yRow2, tx + tw, yRow2, { lineWidthMm: 0.18, colorRole: 'frame' });
  sb.line('FRAME', tx, yRow3, tx + tw, yRow3, { lineWidthMm: 0.18, colorRole: 'frame' });

  // 縦区切り線
  const xLabelCol = tx + 20;
  sb.line('FRAME', xLabelCol, yRow2, xLabelCol, ty + th, { lineWidthMm: 0.18, colorRole: 'frame' });

  // 第1段: 工事/案件名（個人の学習・概略検討用参考図の明記）
  sb.text('TEXT', tx + 10, (yRow1 + ty + th) * 0.5, 1.65, '図面区分', 'CATEGORY', {
    align: 'center',
    valign: 'middle',
    colorRole: 'muted',
    maxWidthMm: 18,
  });
  sb.text(
    'TEXT',
    xLabelCol + 2.0,
    (yRow1 + ty + th) * 0.5,
    1.85,
    projJa,
    projAsc,
    {
      align: 'left',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: tw - 23,
    }
  );

  // 第2段: 図面名称
  sb.text('TEXT', tx + 10, (yRow2 + yRow1) * 0.5, 1.65, '図面名称', 'DRAWING', {
    align: 'center',
    valign: 'middle',
    colorRole: 'muted',
    maxWidthMm: 18,
  });
  sb.text(
    'TEXT',
    xLabelCol + 2.0,
    (yRow2 + yRow1) * 0.5,
    2.55,
    sb.titleJa,
    sb.titleAscii,
    {
      align: 'left',
      valign: 'middle',
      colorRole: 'accent',
      maxWidthMm: tw - 23,
    }
  );

  // 第3段: 縮尺 | 単位 | 鉄筋材質 | 図面番号
  // x: [272..314] (42mm), [314..338] (24mm), [338..374] (36mm), [374..408] (34mm)
  const c1 = tx + 42;
  const c2 = tx + 66;
  const c3 = tx + 102;
  sb.line('FRAME', c1, yRow3, c1, yRow2, { lineWidthMm: 0.18, colorRole: 'frame' });
  sb.line('FRAME', c2, yRow3, c2, yRow2, { lineWidthMm: 0.18, colorRole: 'frame' });
  sb.line('FRAME', c3, yRow3, c3, yRow2, { lineWidthMm: 0.18, colorRole: 'frame' });

  const midR3 = (yRow3 + yRow2) * 0.5;
  sb.text('TEXT', (tx + c1) * 0.5, midR3, 1.75, `縮尺 ${sb.scaleLabel}`, `SCALE ${sb.scaleLabel}`, {
    align: 'center',
    valign: 'middle',
    colorRole: 'text',
    maxWidthMm: 39,
  });
  sb.text('TEXT', (c1 + c2) * 0.5, midR3, 1.75, '単位 mm', 'UNIT mm', {
    align: 'center',
    valign: 'middle',
    colorRole: 'text',
    maxWidthMm: 21,
  });
  sb.text('TEXT', (c2 + c3) * 0.5, midR3, 1.70, '鋼材 SD345', 'STEEL SD345', {
    align: 'center',
    valign: 'middle',
    colorRole: 'text',
    maxWidthMm: 33,
  });
  sb.text('TEXT', (c3 + tx + tw) * 0.5, midR3, 1.95, `図番 ${sb.sheetNo}`, `NO. ${sb.sheetNo}`, {
    align: 'center',
    valign: 'middle',
    colorRole: 'accent',
    maxWidthMm: 31,
  });

  // 第4段: 設計諸元ミニ欄 & 免責明記
  const midR4 = (ty + yRow3) * 0.5;
  const specJa = `W=${g.W} Bf=${g.Bf} H=${g.H} ts=${g.ts} Lw=${g.Lw} c=${p.cover} ※実務設計・施工使用不可`;
  const specAscii = `W=${g.W} Bf=${g.Bf} H=${g.H} ts=${g.ts} Lw=${g.Lw} c=${p.cover} | NOT FOR CONSTRUCTION`;
  sb.text('TEXT', tx + 2.0, midR4, 1.55, specJa, specAscii, {
    align: 'left',
    valign: 'middle',
    colorRole: 'muted',
    maxWidthMm: tw - 4.0,
  });
}

// ============================================================================
// エクスポート 1: extractBarBendingDetails(model)
// ============================================================================

/**
 * 3Dポリラインバーの各直線セグメント長配列 [mm] を算出する
 */
function barSegmentLengthsMm(pts) {
  const segs = [];
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0];
    const dy = pts[i][1] - pts[i - 1][1];
    const dz = pts[i][2] - pts[i - 1][2];
    const len = Math.max(1, Math.round(Math.hypot(dx, dy, dz)));
    segs.push(len);
  }
  return segs.length > 0 ? segs : [1];
}

/**
 * 形状種別とマークに応じた正規化2D曲げスケッチ頂点列 [0..1]x[0..1] および辺ラベル配置を構築する
 */
function buildNormalizedBendingSketch(mark, shapeType, segLabels, isVariable) {
  const L = (idx) => segLabels[Math.min(idx, segLabels.length - 1)] || '';

  switch (shapeType) {
    case 'U_HOOK': {
      // 上向きコの字 (F1): 左縦 a -> 下横 b -> 右縦 c（縦辺ラベルはコの字内側の空白へ配置）
      return {
        sketchPts2d: [
          [0.14, 0.80],
          [0.14, 0.24],
          [0.86, 0.24],
          [0.86, 0.80],
        ],
        bendCorners: [1, 2],
        legPlacements: [
          { label: L(0), u: 0.19, v: 0.52, align: 'left' },
          { label: L(1), u: 0.50, v: 0.06, align: 'center' },
          { label: L(2), u: 0.81, v: 0.52, align: 'right' },
        ],
        extras: [],
      };
    }
    case 'U_HOOK_DOWN': {
      // 下向きコの字 (F3): 左下縦 a -> 上横 b -> 右下縦 c（縦辺ラベルはコの字内側の空白へ配置）
      return {
        sketchPts2d: [
          [0.14, 0.20],
          [0.14, 0.76],
          [0.86, 0.76],
          [0.86, 0.20],
        ],
        bendCorners: [1, 2],
        legPlacements: [
          { label: L(0), u: 0.19, v: 0.42, align: 'left' },
          { label: L(1), u: 0.50, v: 0.84, align: 'center' },
          { label: L(2), u: 0.81, v: 0.42, align: 'right' },
        ],
        extras: [],
      };
    }
    case 'L_HOOK': {
      if (mark === 'W1') {
        // 翼壁水平変化主筋 (W1): 左下縦フック a -> 上水平主辺 b (変化筋ガイド破線とも非交差配置)
        return {
          sketchPts2d: [
            [0.14, 0.16],
            [0.14, 0.74],
            [0.88, 0.74],
          ],
          bendCorners: [1],
          legPlacements: [
            { label: L(0), u: 0.19, v: 0.24, align: 'left' },
            { label: L(1), u: 0.52, v: 0.82, align: 'center' },
          ],
          extras: isVariable
            ? [
                { type: 'dashedPoly', pts: [[0.14, 0.54], [0.56, 0.54]] },
                { type: 'dashedPoly', pts: [[0.56, 0.48], [0.88, 0.74]] },
              ]
            : [],
        };
      }
      if ((mark === 'P1' || mark === 'S2') && segLabels.length >= 2) {
        // 胸壁主鉄筋 (P1) / 前面本体主筋 (S2): 左縦辺 a -> 上右折れ定着辺 b（縦線の右内側へ配置）
        return {
          sketchPts2d: [
            [0.22, 0.16],
            [0.22, 0.76],
            [0.80, 0.76],
          ],
          bendCorners: [1],
          legPlacements: [
            { label: L(0), u: 0.27, v: 0.42, align: 'left' },
            { label: L(1), u: 0.52, v: 0.84, align: 'center' },
          ],
          extras: [],
        };
      }
      if (segLabels.length === 1) {
        return {
          sketchPts2d: [
            [0.14, 0.50],
            [0.86, 0.50],
          ],
          bendCorners: [],
          legPlacements: [{ label: L(0), u: 0.50, v: 0.64, align: 'center' }],
          extras: [],
        };
      }
      // S1a / S1b / S1c: カード横幅を活かしたL字表現 (左立上りフック a + 水平主辺 b)
      return {
        sketchPts2d: [
          [0.15, 0.78],
          [0.15, 0.26],
          [0.88, 0.26],
        ],
        bendCorners: [1],
        legPlacements: [
          { label: L(0), u: 0.21, v: 0.56, align: 'left' },
          { label: L(1), u: 0.54, v: 0.08, align: 'center' },
        ],
        extras: [],
      };
    }
    case 'L_BOTH': {
      // S2: 下端(-X)フック a + 主辺 b + 上端(+X)定着 c (クランク両L字)
      return {
        sketchPts2d: [
          [0.14, 0.16],
          [0.14, 0.48],
          [0.84, 0.48],
          [0.84, 0.82],
        ],
        bendCorners: [1, 2],
        legPlacements: [
          { label: L(0), u: 0.19, v: 0.20, align: 'left' },
          { label: L(1), u: 0.48, v: 0.57, align: 'center' },
          { label: L(2), u: 0.79, v: 0.70, align: 'right' },
        ],
        extras: [],
      };
    }
    case 'CLOSED_TIE': {
      // S4a: 閉合矩形帯鉄筋 + 右上135度フック表現（b=... は矩形内側の左空白へ配置）
      return {
        sketchPts2d: [
          [0.18, 0.22],
          [0.82, 0.22],
          [0.82, 0.76],
          [0.18, 0.76],
          [0.18, 0.22],
        ],
        bendCorners: [],
        legPlacements: [
          { label: L(0), u: 0.50, v: 0.06, align: 'center' },
          { label: L(1), u: 0.23, v: 0.45, align: 'left' },
        ],
        extras: [
          { type: 'hookLine', pts: [[0.82, 0.76], [0.69, 0.58]] },
          { type: 'hookLine', pts: [[0.78, 0.76], [0.65, 0.58]] },
        ],
      };
    }
    case 'TIE': {
      // S4b: 両端フック付中間帯鉄筋（斜めフック内側の空白へ a, c を配置）
      return {
        sketchPts2d: [
          [0.21, 0.26],
          [0.13, 0.64],
          [0.87, 0.64],
          [0.79, 0.26],
        ],
        bendCorners: [1, 2],
        legPlacements: [
          { label: L(0), u: 0.25, v: 0.32, align: 'left' },
          { label: L(1), u: 0.50, v: 0.73, align: 'center' },
          { label: L(2), u: 0.75, v: 0.32, align: 'right' },
        ],
        extras: [],
      };
    }
    case 'DIAG': {
      // P1h: 45度ハンチ斜め筋
      return {
        sketchPts2d: [
          [0.20, 0.18],
          [0.80, 0.80],
        ],
        bendCorners: [],
        legPlacements: [{ label: L(0), u: 0.44, v: 0.62, align: 'right' }],
        extras: [
          { type: 'dashedPoly', pts: [[0.20, 0.18], [0.66, 0.18], [0.80, 0.34]] },
        ],
      };
    }
    case 'BOLT': {
      // ANC: 支承アンカーボルト (M36) 頭・ナット・ねじ山表現
      return {
        sketchPts2d: [
          [0.16, 0.42],
          [0.86, 0.42],
        ],
        bendCorners: [],
        legPlacements: [{ label: L(0), u: 0.46, v: 0.68, align: 'center' }],
        extras: [
          { type: 'boltNut', pts: [[0.74, 0.26], [0.81, 0.26], [0.81, 0.58], [0.74, 0.58], [0.74, 0.26]] },
          { type: 'hookLine', pts: [[0.16, 0.28], [0.16, 0.56]] },
          { type: 'hookLine', pts: [[0.83, 0.33], [0.83, 0.51]] },
          { type: 'hookLine', pts: [[0.86, 0.33], [0.86, 0.51]] },
        ],
      };
    }
    case 'GRID': {
      // B1x / B1z: 支承座格子補強筋（直交メッシュ補助線と十分な縦クリアランス確保）
      return {
        sketchPts2d: [
          [0.14, 0.42],
          [0.86, 0.42],
        ],
        bendCorners: [],
        legPlacements: [{ label: L(0), u: 0.50, v: 0.68, align: 'center' }],
        extras: [
          { type: 'dashedPoly', pts: [[0.30, 0.24], [0.30, 0.58]] },
          { type: 'dashedPoly', pts: [[0.50, 0.24], [0.50, 0.58]] },
          { type: 'dashedPoly', pts: [[0.70, 0.24], [0.70, 0.58]] },
        ],
      };
    }
    case 'STRAIGHT':
    default: {
      // F2, F4, S3, P2, W2
      return {
        sketchPts2d: [
          [0.14, 0.48],
          [0.86, 0.48],
        ],
        bendCorners: [],
        legPlacements: [{ label: L(0), u: 0.50, v: 0.64, align: 'center' }],
        extras: isVariable
          ? [{ type: 'dashedPoly', pts: [[0.14, 0.28], [0.56, 0.28]] }]
          : [],
      };
    }
  }
}

/**
 * model.bars と model.barList を解析し、全鉄筋マーク（F1〜ANC）ごとの
 * 曲げ加工詳細・最小/最大長・区間寸法・2D正規化スケッチ頂点列を返す。
 * @param {ReturnType<typeof generateAbutmentModel>} model
 */
export function extractBarBendingDetails(model) {
  const safeModel = model && model.bars && model.barList
    ? model
    : generateAbutmentModel(DEFAULT_PARAMS);

  const barsByMark = new Map();
  for (const b of safeModel.bars) {
    if (!barsByMark.has(b.mark)) barsByMark.set(b.mark, []);
    barsByMark.get(b.mark).push(b);
  }

  const alphabet = ['a', 'b', 'c', 'd', 'e', 'f'];
  const details = [];

  for (const row of safeModel.barList) {
    const list = barsByMark.get(row.mark) || [];
    const spec = REBAR_SPECS[row.dia] || REBAR_SPECS[16];
    const bendR = spec.bendR ?? 0;

    if (list.length === 0) {
      const unitRound = Math.max(1, Math.round(row.unitLenMm));
      const legLabels = [`a=${unitRound}`];
      const sketch = buildNormalizedBendingSketch(row.mark, row.shapeType, legLabels, false);
      details.push({
        mark: row.mark,
        name: row.name,
        shortName: row.shortName,
        asciiName: MARK_ASCII_NAMES[row.mark] || row.mark,
        dia: row.dia,
        diaLabel: row.diaLabel,
        shapeType: row.shapeType,
        isAnchor: Boolean(row.isAnchor),
        count: row.count,
        unitLenMm: row.unitLenMm,
        minLenMm: unitRound,
        maxLenMm: unitRound,
        isVariable: false,
        bendR,
        unitWeightKgM: row.unitWeightKgM,
        totalLenM: row.totalLenM,
        totalWeightKg: row.totalWeightKg,
        segments: [unitRound],
        minSegments: [unitRound],
        maxSegments: [unitRound],
        sketchPts2d: sketch.sketchPts2d,
        bendCorners: sketch.bendCorners,
        sketchExtras: sketch.extras,
        legLabels,
        legPlacements: sketch.legPlacements,
      });
      continue;
    }

    // 最小バー・最大バー・代表バー（中央値付近）を特定
    const sorted = [...list].sort((a, b) => a.lengthMm - b.lengthMm);
    const minBar = sorted[0];
    const maxBar = sorted[sorted.length - 1];
    const repBar = sorted[Math.floor(sorted.length * 0.5)];

    const minLenMm = r1(minBar.lengthMm);
    const maxLenMm = r1(maxBar.lengthMm);
    const isVariable = maxLenMm - minLenMm > 5;

    const repSegs = barSegmentLengthsMm(repBar.pts);
    const nSeg = repSegs.length;
    const minSegs = new Array(nSeg).fill(Infinity);
    const maxSegs = new Array(nSeg).fill(0);

    for (const b of list) {
      const s = barSegmentLengthsMm(b.pts);
      for (let i = 0; i < nSeg; i++) {
        const val = s[Math.min(i, s.length - 1)];
        if (val < minSegs[i]) minSegs[i] = val;
        if (val > maxSegs[i]) maxSegs[i] = val;
      }
    }

    for (let i = 0; i < nSeg; i++) {
      if (!Number.isFinite(minSegs[i]) || minSegs[i] <= 0) minSegs[i] = repSegs[i];
      if (!Number.isFinite(maxSegs[i]) || maxSegs[i] <= 0) maxSegs[i] = repSegs[i];
    }

    // CLOSED_TIE の場合は重複4辺のうち a(幅), b(高) の2ラベルを主表示（PHt 円形フープは外接径表記）
    const legLabels = [];
    if (row.mark === 'PHt' && repBar && Array.isArray(repBar.pts) && repBar.pts.length >= 6) {
      let minX = Infinity, maxX = -Infinity;
      for (const pt of repBar.pts) {
        if (pt[0] < minX) minX = pt[0];
        if (pt[0] > maxX) maxX = pt[0];
      }
      const hoopDiaMm = Math.max(100, Math.round(maxX - minX));
      legLabels.push(`D=${hoopDiaMm}`, `L=${Math.round(row.unitLenMm)}`);
    } else {
      const labelCount = row.shapeType === 'CLOSED_TIE' ? Math.min(2, nSeg) : nSeg;
      for (let i = 0; i < labelCount; i++) {
        const sym = alphabet[i] || `s${i + 1}`;
        if (maxSegs[i] - minSegs[i] > 5) {
          legLabels.push(`${sym}=${minSegs[i]}~${maxSegs[i]}`);
        } else {
          legLabels.push(`${sym}=${repSegs[i]}`);
        }
      }
    }

    const sketch = buildNormalizedBendingSketch(row.mark, row.shapeType, legLabels, isVariable);

    details.push({
      mark: row.mark,
      name: row.name,
      shortName: row.shortName,
      asciiName: MARK_ASCII_NAMES[row.mark] || row.mark,
      dia: row.dia,
      diaLabel: row.diaLabel,
      shapeType: row.shapeType,
      isAnchor: Boolean(row.isAnchor),
      count: row.count,
      unitLenMm: row.unitLenMm,
      minLenMm,
      maxLenMm,
      isVariable,
      bendR,
      unitWeightKgM: row.unitWeightKgM,
      totalLenM: row.totalLenM,
      totalWeightKg: row.totalWeightKg,
      segments: repSegs,
      minSegments: minSegs,
      maxSegments: maxSegs,
      sketchPts2d: sketch.sketchPts2d,
      bendCorners: sketch.bendCorners,
      sketchExtras: sketch.extras,
      legLabels,
      legPlacements: sketch.legPlacements,
    });
  }

  return details;
}

// ============================================================================
// Sheet 1 (general): 逆T式橋台 一般配筋図（三面図＋設計・安定サマリ表）
// ============================================================================

const NICE_SCALES_GENERAL = [30, 40, 50, 60, 75, 80, 100, 120, 150];

function chooseGeneralScale(g) {
  const maxX = Math.max(g.Bf, g.xStemBack + g.Lw);
  const fullH = g.H + 370; // 支承座250 + アンカー突出120 相当余裕

  // 上段高さ 149mm (y=131..280) のうち寸法・見出し余白 34mm -> 本体 <= 115mm
  // 下段高さ 112mm (y=15..127) のうち寸法・見出し余白 22mm -> 本体 <= 90mm
  // 左カラム幅 250mm (x=15..265) のうち寸法余白 32mm -> W/S <= 218mm
  // 上段全幅 388mm (x=15..403) のうち左右寸法・引出余白合計 92mm -> (W + maxX)/S <= 296mm
  for (const s of NICE_SCALES_GENERAL) {
    if (
      fullH / s <= 114 &&
      maxX / s <= 88 &&
      g.W / s <= 214 &&
      (g.W + maxX) / s <= 292
    ) {
      return s;
    }
  }
  return 150;
}

function composeGeneralSheet(def, model, stability, options = {}) {
  const { geom: g, params: p, bars, clashes, quantities: q, checks } = model;
  const maxX = Math.max(g.Bf, g.xStemBack + g.Lw);
  const scale = chooseGeneralScale(g);
  const invS = 1 / scale;

  const sb = new SheetBuilder(def, `1 : ${scale}`);
  drawSheetFrameAndTitleBlock(sb, model, options);

  // 常時・地震時の安定照査結果を両方取得
  const baseStabParams = stability && stability.params
    ? stability.params
    : DEFAULT_STABILITY_PARAMS;
  const stabNormal = stability && !stability.isSeismic
    ? stability
    : computeAbutmentStability(model, { ...baseStabParams, loadCase: 'normal' });
  const seismicKh = baseStabParams.kh > 0 ? baseStabParams.kh : 0.20;
  const stabSeismic = stability && stability.isSeismic
    ? stability
    : computeAbutmentStability(model, { ...baseStabParams, loadCase: 'seismic', kh: seismicKh });

  // ---- レイアウト座標計算 (第三角法完全整列) ----
  const wMm = g.W * invS;
  const hMm = g.H * invS;
  const maxXMm = maxX * invS;

  // 左カラム中心 cxFront === cxPlan
  const leftRegionMinX = 28;
  const leftRegionMaxX = 248;
  const frontX0 = r2(
    clamp(
      leftRegionMinX + Math.max(4, (leftRegionMaxX - leftRegionMinX - wMm - 22) * 0.38),
      28,
      246 - wMm
    )
  );
  const cxFront = frontX0 + wMm * 0.5;

  // 上段ベースライン frontY0 === secY0
  const topRegionMinY = 146;
  const topRegionMaxY = 269;
  const frontY0 = r2(
    clamp(
      topRegionMinY + Math.max(2, (topRegionMaxY - topRegionMinY - hMm) * 0.45),
      146,
      268 - hMm
    )
  );

  // 右上 側面断面図原点 secX0
  const secMinStart = frontX0 + wMm + 36;
  const secMaxStart = 374 - maxXMm;
  const secX0 = r2(
    secMaxStart >= secMinStart
      ? secMinStart + (secMaxStart - secMinStart) * 0.35
      : Math.max(frontX0 + wMm + 24, secMaxStart)
  );
  const secY0 = frontY0;

  // 左下 平面図原点 planX0 === frontX0
  const planX0 = frontX0;
  const planRegionMinY = 24;
  const planRegionMaxY = 114;
  const planY0 = r2(
    clamp(
      planRegionMinY + Math.max(1.5, (planRegionMaxY - planRegionMinY - maxXMm) * 0.48),
      23,
      115 - maxXMm
    )
  );

  sb.meta.views = {
    scale,
    front: { x0: frontX0, y0: frontY0, w: wMm, h: hMm },
    section: { x0: secX0, y0: secY0, w: maxXMm, h: hMm },
    plan: { x0: planX0, y0: planY0, w: wMm, h: maxXMm },
  };

  // ==========================================================================
  // 1. 左上：正面配筋図 (FRONT ELEVATION: Z -> X_sheet, Y -> Y_sheet)
  // ==========================================================================
  const fU = (z) => frontX0 + (g.W * 0.5 + z) * invS;
  const fV = (y) => frontY0 + y * invS;

  // ビュー見出し
  const frontTitleY = fV(g.H) + 10.5;
  sb.text(
    'TEXT',
    cxFront,
    frontTitleY,
    2.20,
    `正面配筋図 (S = 1:${scale})`,
    `FRONT ELEVATION (S=1:${scale})`,
    { align: 'center', valign: 'bottom', colorRole: 'accent', maxWidthMm: 80 }
  );
  sb.line('FRAME', cxFront - 26, frontTitleY - 0.6, cxFront + 26, frontTitleY - 0.6, {
    lineWidthMm: 0.18,
    colorRole: 'accent',
  });

  // 橋台中心線
  sb.line('CENTER', fU(0), frontY0 - 3.0, fU(0), fV(g.H) + 3.5, {
    lineType: 'CENTER',
    lineWidthMm: 0.13,
    colorRole: 'center',
  });

  // コンクリート外形
  sb.rect('CONCRETE', frontX0, frontY0, wMm, g.tf * invS, { lineWidthMm: 0.35, colorRole: 'concrete' });
  sb.rect('CONCRETE', frontX0, fV(g.tf), wMm, g.Hs * invS, { lineWidthMm: 0.35, colorRole: 'concrete' });
  sb.rect('CONCRETE', frontX0, fV(g.ySeat), wMm, g.Hp * invS, { lineWidthMm: 0.35, colorRole: 'concrete' });

  // 背面ウイング投影線（破線）
  if (g.Lw > 0) {
    const twMm = g.tw * invS;
    const wingRootY = fV(g.yWingRootBot);
    const wingH = (g.H - g.yWingRootBot) * invS;
    sb.rect('HIDDEN', frontX0, wingRootY, twMm, wingH, { lineType: 'DASHED', lineWidthMm: 0.18, colorRole: 'hidden' });
    sb.rect('HIDDEN', frontX0 + wMm - twMm, wingRootY, twMm, wingH, { lineType: 'DASHED', lineWidthMm: 0.18, colorRole: 'hidden' });
    sb.line('HIDDEN', frontX0, fV(g.yWingTipBot), frontX0 + twMm, fV(g.yWingTipBot), { lineType: 'DASHED', lineWidthMm: 0.13, colorRole: 'hidden' });
    sb.line('HIDDEN', frontX0 + wMm - twMm, fV(g.yWingTipBot), frontX0 + wMm, fV(g.yWingTipBot), { lineType: 'DASHED', lineWidthMm: 0.13, colorRole: 'hidden' });
  }

  // 支承座ペデスタル
  for (const ped of g.pedestals) {
    sb.rect(
      'CONCRETE',
      fU(ped.cz - ped.widZ * 0.5),
      fV(g.ySeat),
      ped.widZ * invS,
      ped.h * invS,
      { lineWidthMm: 0.25, colorRole: 'concrete' }
    );
  }

  // 正面図：杭基礎外形（底面下破断表現・寸法線非干渉）＆ 3D障害物投影
  const pilesList = Array.isArray(g.piles) ? g.piles : [];
  const obsList = Array.isArray(g.obstacles) ? g.obstacles : [];
  const pileStubMm = 3.2; // 下側寸法線 (frontY0 - 6.0) と非干渉の破断長さ
  if (pilesList.length > 0) {
    const seenZ = new Set();
    for (const pl of pilesList) {
      const zk = Math.round(pl.cz);
      if (seenZ.has(zk)) continue;
      seenZ.add(zk);
      const r = pl.radius || pl.dia * 0.5;
      sb.rect('HIDDEN', fU(pl.cz - r), frontY0 - pileStubMm, pl.dia * invS, pileStubMm + (pl.yTop || 100) * invS, {
        lineType: 'DASHED',
        lineWidthMm: 0.18,
        colorRole: 'hidden',
      });
    }
  }
  for (const obs of obsList) {
    if (obs.kind === 'cylinder_x') {
      sb.circle('HIDDEN', fU(obs.cz), fV(obs.cy), Math.max(0.5, obs.radius * invS), {
        lineType: 'DASHED',
        lineWidthMm: 0.18,
        colorRole: 'clash',
      });
    } else {
      sb.rect('HIDDEN', fU(obs.minZ), fV(obs.minY), (obs.maxZ - obs.minZ) * invS, (obs.maxY - obs.minY) * invS, {
        lineType: 'DASHED',
        lineWidthMm: 0.18,
        colorRole: 'clash',
      });
    }
  }

  // 正面図の鉄筋描画（高密度間引き＆断面ドット）
  const frontSeen = new Set();
  for (const bar of bars) {
    if (bar.mark === 'W1' || bar.mark === 'W2' || bar.mark === 'S4a' || bar.mark === 'S4b' || bar.mark === 'F5' || bar.mark === 'PHt') continue;
    const st = classifyBarStyle(bar.mark, bar.isAnchor);
    // 杭頭主筋 PH はフーチング底面下の破断位置でクリップし、下側寸法線貫通を防止
    const pts2d = bar.pts.map(([, y, z]) => [fU(z), bar.mark === 'PH' ? Math.max(frontY0 - pileStubMm + 0.3, fV(y)) : fV(y)]);
    let span = 0;
    for (let i = 1; i < pts2d.length; i++) {
      span += Math.hypot(pts2d[i][0] - pts2d[i - 1][0], pts2d[i][1] - pts2d[i - 1][1]);
    }
    if (span < 0.18) {
      // 橋軸方向筋の断面丸ドット（F1, F3, B1x）— 見やすさのため1本おき間引きでも良いがドット半径0.22mmで鮮明に
      const gx = Math.round(pts2d[0][0] * 2);
      const gy = Math.round(pts2d[0][1] * 2);
      const key = `D:${bar.mark}:${gx}:${gy}`;
      if (frontSeen.has(key)) continue;
      frontSeen.add(key);
      sb.circle(st.layer, pts2d[0][0], pts2d[0][1], 0.22, {
        lineWidthMm: 0.13,
        colorRole: st.colorRole,
        filled: true,
      });
      continue;
    }
    const key = `L:${bar.mark}:${Math.round(pts2d[0][0] * 4)},${Math.round(pts2d[0][1] * 4)}-${Math.round(pts2d[pts2d.length - 1][0] * 4)},${Math.round(pts2d[pts2d.length - 1][1] * 4)}`;
    if (frontSeen.has(key)) continue;
    frontSeen.add(key);
    sb.polyline(st.layer, pts2d, {
      lineWidthMm: bar.isAnchor ? 0.35 : Math.min(0.25, st.lineWidthMm),
      colorRole: st.colorRole,
    });
  }

  // 干渉マーカー（正面投影）
  for (const cl of clashes.slice(0, 12)) {
    sb.circle('CLASH', fU(cl.pointMm[2]), fV(cl.pointMm[1]), 1.35, {
      lineWidthMm: 0.25,
      colorRole: 'clash',
    });
  }

  // 正面図寸法線（重ならない上下・左側配置）
  sb.dimHoriz(frontX0, frontX0 + wMm, frontY0, frontY0 - 6.0, `W = ${g.W}`, `W=${g.W}`);
  if (g.pedestals.length === 2) {
    const pL = g.pedestals[0];
    const pR = g.pedestals[1];
    sb.dimHoriz(
      fU(pL.cz),
      fU(pR.cz),
      fV(g.yPedTop),
      fV(g.H) + 5.2,
      `支承間隔 ${Math.round(pR.cz - pL.cz)}`,
      `BRG PITCH ${Math.round(pR.cz - pL.cz)}`,
      1.65
    );
  } else if (g.pedestals.length >= 3) {
    for (let i = 1; i < g.pedestals.length; i++) {
      const pA = g.pedestals[i - 1];
      const pB = g.pedestals[i];
      sb.dimHoriz(
        fU(pA.cz),
        fU(pB.cz),
        fV(g.yPedTop),
        fV(g.H) + 5.2,
        `${Math.round(pB.cz - pA.cz)}`,
        `${Math.round(pB.cz - pA.cz)}`,
        1.60
      );
    }
  }
  sb.dimVert(frontY0, fV(g.tf), frontX0, frontX0 - 5.5, `${g.tf}`);
  sb.dimVert(fV(g.tf), fV(g.ySeat), frontX0, frontX0 - 5.5, `${g.Hs}`);
  sb.dimVert(fV(g.ySeat), fV(g.H), frontX0, frontX0 - 5.5, `${g.Hp}`);
  sb.dimVert(frontY0, fV(g.H), frontX0, frontX0 - 11.0, `H=${g.H}`);

  // 正面図 右側専用スロット引出注記（重なりゼロ固定段差）
  const frontLeaderX = frontX0 + wMm + 2.8;
  const frontShelf = Math.min(24.0, Math.max(15.0, secX0 - 13.5 - frontLeaderX));
  sb.leader(
    fU(g.W * 0.22),
    fV(g.ySeat + g.Hp * 0.55),
    frontLeaderX,
    fV(g.H) - 2.0,
    frontShelf,
    `P1/P2 D${Math.min(p.mainDia, 22)}/D${p.distDia}`,
    `P1/P2 D${Math.min(p.mainDia, 22)}/D${p.distDia}`,
    { colorRole: 'parapet', textH: 1.55 }
  );
  sb.leader(
    fU(g.W * 0.25),
    fV(g.tf + g.Hs * 0.58),
    frontLeaderX,
    fV(g.tf + g.Hs * 0.62),
    frontShelf,
    `S3 D${p.distDia}@${p.distPitch}`,
    `S3 D${p.distDia}@${p.distPitch}`,
    { colorRole: 'dist', textH: 1.55 }
  );

  // ==========================================================================
  // 2. 右上：側面断面配筋図 (SIDE SECTION A-A: X -> X_sheet, Y -> Y_sheet)
  // ==========================================================================
  const sU = (x) => secX0 + x * invS;
  const sV = (y) => secY0 + y * invS;

  const secMidX = secX0 + maxXMm * 0.5;
  sb.text(
    'TEXT',
    secMidX,
    frontTitleY,
    2.20,
    `側面断面配筋図 A-A (S = 1:${scale})`,
    `SIDE SECTION A-A (S=1:${scale})`,
    { align: 'center', valign: 'bottom', colorRole: 'accent', maxWidthMm: 88 }
  );
  sb.line('FRAME', secMidX - 28, frontTitleY - 0.6, secMidX + 28, frontTitleY - 0.6, {
    lineWidthMm: 0.18,
    colorRole: 'accent',
  });

  // 躯体断面外形（胸壁桁座側ハンチ 80mm 込み）
  const bodyPts = [
    [sU(0), sV(0)],
    [sU(g.Bf), sV(0)],
    [sU(g.Bf), sV(g.tf)],
    [sU(g.xStemBack), sV(g.tf)],
    [sU(g.xStemBack), sV(g.H)],
    [sU(g.xParapetFront), sV(g.H)],
  ];
  if (g.haunchSize > 0) {
    bodyPts.push([sU(g.xParapetFront), sV(g.ySeat + g.haunchSize)]);
    bodyPts.push([sU(g.xParapetFront - g.haunchSize), sV(g.ySeat)]);
  } else {
    bodyPts.push([sU(g.xParapetFront), sV(g.ySeat)]);
  }
  bodyPts.push([sU(g.xStemFront), sV(g.ySeat)]);
  bodyPts.push([sU(g.xStemFront), sV(g.tf)]);
  bodyPts.push([sU(0), sV(g.tf)]);
  sb.polyline('CONCRETE', bodyPts, { closed: true, lineWidthMm: 0.35, colorRole: 'concrete' });

  // 施工目地破線
  sb.line('HIDDEN', sU(g.xStemFront), sV(g.tf), sU(g.xStemBack), sV(g.tf), {
    lineType: 'DASHED',
    lineWidthMm: 0.13,
    colorRole: 'hidden',
  });
  sb.line('HIDDEN', sU(g.xParapetFront), sV(g.ySeat), sU(g.xStemBack), sV(g.ySeat), {
    lineType: 'DASHED',
    lineWidthMm: 0.13,
    colorRole: 'hidden',
  });

  // 片持ち三角形ウイング側面外形
  if (g.Lw > 0) {
    sb.polyline(
      'CONCRETE',
      [
        [sU(g.xStemBack), sV(g.yWingRootBot)],
        [sU(g.xStemBack + g.Lw), sV(g.yWingTipBot)],
        [sU(g.xStemBack + g.Lw), sV(g.H)],
        [sU(g.xStemBack), sV(g.H)],
      ],
      { closed: false, lineWidthMm: 0.25, colorRole: 'concrete' }
    );
  }

  // 支承座ペデスタル（代表投影）
  if (g.pedestals.length > 0) {
    const ped = g.pedestals[0];
    sb.rect(
      'CONCRETE',
      sU(ped.cx - ped.lenX * 0.5),
      sV(g.ySeat),
      ped.lenX * invS,
      ped.h * invS,
      { lineWidthMm: 0.25, colorRole: 'concrete' }
    );
  }

  // 側面図：杭基礎外形（底面下破断表現）＆ 3D障害物投影
  if (pilesList.length > 0) {
    const seenX = new Set();
    for (const pl of pilesList) {
      const xk = Math.round(pl.cx);
      if (seenX.has(xk)) continue;
      seenX.add(xk);
      const r = pl.radius || pl.dia * 0.5;
      sb.rect('HIDDEN', sU(pl.cx - r), secY0 - pileStubMm, pl.dia * invS, pileStubMm + (pl.yTop || 100) * invS, {
        lineType: 'DASHED',
        lineWidthMm: 0.18,
        colorRole: 'hidden',
      });
    }
  }
  for (const obs of obsList) {
    sb.rect('HIDDEN', sU(obs.minX), sV(obs.minY), (obs.maxX - obs.minX) * invS, (obs.maxY - obs.minY) * invS, {
      lineType: 'DASHED',
      lineWidthMm: 0.18,
      colorRole: 'clash',
    });
  }

  // 側面断面の全代表鉄筋＆断面ドット描画
  const secSeen = new Set();
  for (const bar of bars) {
    if (bar.mark === 'PHt') continue;
    const st = classifyBarStyle(bar.mark, bar.isAnchor);
    const p0 = bar.pts[0];
    const pLast = bar.pts[bar.pts.length - 1];
    const isZBar =
      bar.pts.length === 2 &&
      Math.abs(pLast[0] - p0[0]) < 1 &&
      Math.abs(pLast[1] - p0[1]) < 1 &&
      Math.abs(pLast[2] - p0[2]) > 40;

    if (isZBar) {
      const k = `ZD:${bar.mark}:${Math.round(p0[0] / 10)}:${Math.round(p0[1] / 10)}`;
      if (secSeen.has(k)) continue;
      secSeen.add(k);
      sb.circle(st.layer, sU(p0[0]), sV(p0[1]), 0.22, {
        lineWidthMm: 0.13,
        colorRole: st.colorRole,
        filled: true,
      });
      continue;
    }

    const k = `XY:${bar.mark}:${bar.pts.map((pt) => `${Math.round(pt[0] / 10)},${Math.round(pt[1] / 10)}`).join(';')}`;
    if (secSeen.has(k)) continue;
    secSeen.add(k);
    sb.polyline(
      st.layer,
      bar.pts.map(([x, y]) => [sU(x), bar.mark === 'PH' ? Math.max(secY0 - pileStubMm + 0.3, sV(y)) : sV(y)]),
      { lineWidthMm: st.lineWidthMm, colorRole: st.colorRole }
    );
  }

  // 干渉マーカー（側面投影）
  for (const cl of clashes.slice(0, 12)) {
    sb.circle('CLASH', sU(cl.pointMm[0]), sV(cl.pointMm[1]), 1.35, {
      lineWidthMm: 0.25,
      colorRole: 'clash',
    });
  }

  // 側面図 2段寸法線（重なりゼロ）
  sb.dimHoriz(sU(0), sU(g.Btoe), secY0, secY0 - 5.2, `${g.Btoe}`, `${g.Btoe}`, 1.60);
  sb.dimHoriz(sU(g.Btoe), sU(g.xStemBack), secY0, secY0 - 5.2, `${g.ts}`, `${g.ts}`, 1.60);
  sb.dimHoriz(sU(g.xStemBack), sU(g.Bf), secY0, secY0 - 5.2, `${g.Bheel}`, `${g.Bheel}`, 1.60);
  sb.dimHoriz(sU(0), sU(g.Bf), secY0, secY0 - 10.2, `Bf = ${g.Bf}`, `Bf=${g.Bf}`, 1.70);

  sb.dimHoriz(sU(g.xStemFront), sU(g.xParapetFront), sV(g.H), sV(g.H) + 5.2, `${g.seatDepth}`, `${g.seatDepth}`, 1.55);
  sb.dimHoriz(sU(g.xParapetFront), sU(g.xStemBack), sV(g.H), sV(g.H) + 5.2, `${g.tp}`, `${g.tp}`, 1.55);
  if (g.Lw > 0) {
    sb.dimHoriz(sU(g.xStemBack), sU(g.xStemBack + g.Lw), sV(g.H), sV(g.H) + 5.2, `Lw=${g.Lw}`, `Lw=${g.Lw}`, 1.60);
  }
  sb.dimVert(secY0, sV(g.H), secX0, secX0 - 5.8, `H=${g.H}`);

  // 側面図 右側専用スロット引出注記（Y座標を10mm以上離して完全非干渉配置）
  const secRightX = Math.min(378, sU(maxX) + 3.0);
  const secShelf = Math.max(16.0, 405.5 - secRightX);

  if (g.pedestals.length > 0) {
    const ped = g.pedestals[0];
    sb.leader(
      sU(ped.cx),
      sV(g.yPedTop + 80),
      secRightX,
      sV(g.H) - 1.0,
      secShelf,
      `ANC M36x${g.pedestals.length * 4}`,
      `ANC M36x${g.pedestals.length * 4}`,
      { colorRole: 'anchor', textH: 1.55 }
    );
  }
  sb.leader(
    sU(g.xStemBack - p.cover),
    sV(g.tf + g.Hs * 0.72),
    secRightX,
    sV(g.tf + g.Hs * 0.76),
    secShelf,
    `S1a/b D${p.mainDia}@${p.mainPitch}${p.mainLayers === 2 ? '(2段)' : ''}`,
    `S1a/b D${p.mainDia}@${p.mainPitch}${p.mainLayers === 2 ? '(2L)' : ''}`,
    { colorRole: 'stemBack', textH: 1.55 }
  );
  if (g.Lw > 0) {
    sb.leader(
      sU(g.xStemBack + g.Lw * 0.45),
      sV((g.yWingRootBot + g.yWingTipBot + g.H * 2) * 0.25),
      secRightX,
      sV(g.tf + g.Hs * 0.42),
      secShelf,
      `W1 D${p.wingDia} / W2 D${p.distDia}`,
      `W1 D${p.wingDia} / W2 D${p.distDia}`,
      { colorRole: 'wing', textH: 1.55 }
    );
  }
  const lapMm = model.splice?.stemBackLapMm || p.mainDia * 40;
  sb.leader(
    sU(g.Bf * 0.65),
    sV(g.tf - p.cover),
    secRightX,
    sV(g.tf) + 2.5,
    secShelf,
    `F1/F3 D${p.footDia}@${p.footPitch} / F5帯筋 D${p.distDia}`,
    `F1/F3 D${p.footDia}@${p.footPitch} / F5 D${p.distDia}`,
    { colorRole: 'footMain', textH: 1.50 }
  );
  // 前面主筋 S2 ＆ 重ね継手長 Ls は左側空き領域へ引出
  sb.leader(
    sU(g.xStemFront + p.cover),
    sV(g.tf + Math.min(g.Hs * 0.48, lapMm * 0.75)),
    secX0 - 2.0,
    sV(g.tf + g.Hs * 0.26),
    -24.0,
    `S2/S2s D${p.mainDia} (継手Ls=${lapMm})`,
    `S2/S2s D${p.mainDia} (Ls=${lapMm})`,
    { colorRole: 'stemFront', textH: 1.48 }
  );

  // ==========================================================================
  // 3. 左下：平面配筋図 (TOP PLAN VIEW: Z -> X_sheet, X -> Y_sheet)
  // ==========================================================================
  const pU = (z) => planX0 + (g.W * 0.5 + z) * invS;
  const pV = (x) => planY0 + x * invS;

  const planTitleY = pV(maxX) + 5.8;
  sb.text(
    'TEXT',
    cxFront,
    planTitleY,
    2.20,
    `平面配筋図 (S = 1:${scale})`,
    `TOP PLAN VIEW (S=1:${scale})`,
    { align: 'center', valign: 'bottom', colorRole: 'accent', maxWidthMm: 80 }
  );
  sb.line('FRAME', cxFront - 24, planTitleY - 0.6, cxFront + 24, planTitleY - 0.6, {
    lineWidthMm: 0.18,
    colorRole: 'accent',
  });

  // 中心線
  sb.line('CENTER', pU(0), planY0 - 2.5, pU(0), pV(maxX) + 2.5, {
    lineType: 'CENTER',
    lineWidthMm: 0.13,
    colorRole: 'center',
  });

  // 躯体平面外形
  sb.rect('CONCRETE', planX0, pV(0), wMm, g.Bf * invS, { lineWidthMm: 0.35, colorRole: 'concrete' });
  sb.rect('CONCRETE', planX0, pV(g.xStemFront), wMm, g.ts * invS, { lineWidthMm: 0.25, colorRole: 'concrete' });
  sb.rect('CONCRETE', planX0, pV(g.xParapetFront), wMm, g.tp * invS, { lineWidthMm: 0.25, colorRole: 'concrete' });
  if (g.Lw > 0) {
    const twMm = g.tw * invS;
    sb.rect('CONCRETE', planX0, pV(g.xStemBack), twMm, g.Lw * invS, { lineWidthMm: 0.25, colorRole: 'concrete' });
    sb.rect('CONCRETE', planX0 + wMm - twMm, pV(g.xStemBack), twMm, g.Lw * invS, { lineWidthMm: 0.25, colorRole: 'concrete' });
  }
  for (const ped of g.pedestals) {
    sb.rect(
      'CONCRETE',
      pU(ped.cz - ped.widZ * 0.5),
      pV(ped.cx - ped.lenX * 0.5),
      ped.widZ * invS,
      ped.lenX * invS,
      { lineWidthMm: 0.25, colorRole: 'concrete' }
    );
  }
  // 平面図：場所打ち杭外形（破線円）＆ 3D障害物投影
  for (const pl of pilesList) {
    sb.circle('HIDDEN', pU(pl.cz), pV(pl.cx), (pl.radius || pl.dia * 0.5) * invS, {
      lineType: 'DASHED',
      lineWidthMm: 0.18,
      colorRole: 'hidden',
    });
  }
  for (const obs of obsList) {
    sb.rect('HIDDEN', pU(obs.minZ), pV(obs.minX), (obs.maxZ - obs.minZ) * invS, (obs.maxX - obs.minX) * invS, {
      lineType: 'DASHED',
      lineWidthMm: 0.18,
      colorRole: 'clash',
    });
  }

  // 平面代表配筋描画
  const planSeen = new Set();
  for (const bar of bars) {
    if (!['F3', 'F4', 'W1', 'B1x', 'B1z', 'ANC'].includes(bar.mark)) continue;
    const st = classifyBarStyle(bar.mark, bar.isAnchor);
    if (bar.mark === 'ANC') {
      const a = bar.pts[0];
      sb.circle('ANCHOR', pU(a[2]), pV(a[0]), 0.42, {
        lineWidthMm: 0.18,
        colorRole: 'anchor',
        filled: true,
      });
      continue;
    }
    const pts2d = bar.pts.map(([x, , z]) => [pU(z), pV(x)]);
    const k = `${bar.mark}:${Math.round(pts2d[0][0] * 3)},${Math.round(pts2d[0][1] * 3)}-${Math.round(pts2d[pts2d.length - 1][0] * 3)},${Math.round(pts2d[pts2d.length - 1][1] * 3)}`;
    if (planSeen.has(k)) continue;
    planSeen.add(k);
    sb.polyline(st.layer, pts2d, {
      lineWidthMm: Math.min(0.25, st.lineWidthMm),
      colorRole: st.colorRole,
    });
  }

  for (const cl of clashes.slice(0, 12)) {
    sb.circle('CLASH', pU(cl.pointMm[2]), pV(cl.pointMm[0]), 1.35, {
      lineWidthMm: 0.25,
      colorRole: 'clash',
    });
  }

  // 平面図寸法線
  sb.dimHoriz(planX0, planX0 + wMm, planY0, planY0 - 5.5, `W = ${g.W}`, `W=${g.W}`);
  sb.dimVert(pV(0), pV(g.Bf), planX0, planX0 - 5.5, `Bf=${g.Bf}`);
  if (g.Lw > 0) {
    sb.dimVert(pV(g.xStemBack), pV(g.xStemBack + g.Lw), planX0 + wMm, planX0 + wMm + 6.5, `Lw=${g.Lw}`);
  }

  // 左下端 参考注記
  sb.text(
    'TEXT',
    14.0,
    13.6,
    1.55,
    '注記: 第三角法・単位mm・材質SD345（本図は個人の学習・概略検討用参考図です）',
    'NOTE: 3RD ANGLE PROJ., UNIT: mm, SD345 (PERSONAL STUDY REFERENCE ONLY)',
    { align: 'left', valign: 'bottom', colorRole: 'muted', maxWidthMm: 252 }
  );

  // ==========================================================================
  // 4. 右中〜下：主要設計・安定照査サマリ表 (x=[272, 408], y=[42, 126])
  // ==========================================================================
  const sx = 272;
  const sy = 42;
  const sw = 136;
  const sh = 84;
  sb.rect('TABLE', sx, sy, sw, sh, { lineWidthMm: 0.25, colorRole: 'table' });

  // ヘッダ帯 (6.4mm)
  const yHdrBot = sy + sh - 6.4;
  sb.line('TABLE', sx, yHdrBot, sx + sw, yHdrBot, { lineWidthMm: 0.25, colorRole: 'table' });
  sb.text(
    'TEXT',
    sx + sw * 0.5,
    (yHdrBot + sy + sh) * 0.5,
    2.05,
    '主要設計数量・配筋・安定照査サマリ表',
    'DESIGN QUANTITIES & STABILITY SUMMARY',
    { align: 'center', valign: 'middle', colorRole: 'accent', maxWidthMm: sw - 4 }
  );

  // 上半部 5行 (数量・配筋照査: 各行 5.8mm -> 29.0mm, y = 90.6..119.6)
  const infoRowH = 5.8;
  const infoSplitX = sx + 34;
  const yStabTop = yHdrBot - infoRowH * 5;
  sb.line('TABLE', infoSplitX, yStabTop, infoSplitX, yHdrBot, { lineWidthMm: 0.13, colorRole: 'table' });

  const infoRows = [
    {
      kJa: 'コンクリート量',
      kAsc: 'Concrete Vol.',
      vJa: `${q.concreteVolM3.toFixed(2)} m3 (底${q.footingVolM3.toFixed(1)}/壁${q.stemVolM3.toFixed(1)}/胸翼他${(q.parapetVolM3 + q.wingVolM3 + q.pedestalVolM3).toFixed(1)})`,
      vAsc: `${q.concreteVolM3.toFixed(2)} m3 (F:${q.footingVolM3.toFixed(1)} S:${q.stemVolM3.toFixed(1)})`,
      ok: true,
    },
    {
      kJa: '鉄筋質量・鉄筋比',
      kAsc: 'Rebar Weight',
      vJa: `${q.rebarWeightTon.toFixed(3)} t (${q.rebarWeightKg.toFixed(1)} kg) | ${q.rebarRatioKgM3.toFixed(1)} kg/m3 [${checks.ratio.ok ? 'OK' : '注意'}]`,
      vAsc: `${q.rebarWeightTon.toFixed(3)} t (${q.rebarRatioKgM3.toFixed(1)} kg/m3) [${checks.ratio.ok ? 'OK' : 'WARN'}]`,
      ok: checks.ratio.ok,
    },
    {
      kJa: '純かぶり厚照査',
      kAsc: 'Clear Cover',
      vJa: `c=${checks.cover.actualMm}mm / 必要${checks.cover.requiredMm}mm (${p.envType === 'coastal' ? '塩害' : '一般'}) [${checks.cover.ok ? 'OK' : 'NG'}]`,
      vAsc: `c=${checks.cover.actualMm}mm / req ${checks.cover.requiredMm}mm (${p.envType}) [${checks.cover.ok ? 'OK' : 'NG'}]`,
      ok: checks.cover.ok,
    },
    {
      kJa: '純あき・3D干渉',
      kAsc: 'Spacing & Clash',
      vJa: `あき${checks.spacing.clearMm}mm[${checks.spacing.ok && checks.spacing.vibratorOk ? 'OK' : 'NG'}] / 干渉${checks.clash.count}件[${checks.clash.ok ? 'OK' : 'NG'}]`,
      vAsc: `Clear ${checks.spacing.clearMm}mm[${checks.spacing.ok ? 'OK' : 'NG'}] / Clash ${checks.clash.count}[${checks.clash.ok ? 'OK' : 'NG'}]`,
      ok: checks.spacing.ok && checks.spacing.vibratorOk && checks.clash.ok,
    },
    {
      kJa: '主要配筋仕様',
      kAsc: 'Main Rebar Spec',
      vJa: `壁D${p.mainDia}@${p.mainPitch}(${p.mainLayers}段) 底D${p.footDia}@${p.footPitch} 配D${p.distDia}@${p.distPitch}`,
      vAsc: `Stem D${p.mainDia}@${p.mainPitch}(${p.mainLayers}L) Foot D${p.footDia}@${p.footPitch}`,
      ok: true,
    },
  ];

  for (let i = 0; i < infoRows.length; i++) {
    const rTop = yHdrBot - i * infoRowH;
    const rBot = rTop - infoRowH;
    sb.line('TABLE', sx, rBot, sx + sw, rBot, { lineWidthMm: 0.13, colorRole: 'table' });
    const mid = (rTop + rBot) * 0.5;
    const row = infoRows[i];
    sb.text('TEXT', sx + 1.8, mid, 1.65, row.kJa, row.kAsc, {
      align: 'left',
      valign: 'middle',
      colorRole: 'muted',
      maxWidthMm: 30.5,
    });
    sb.text('TEXT', infoSplitX + 1.8, mid, 1.68, row.vJa, row.vAsc, {
      align: 'left',
      valign: 'middle',
      colorRole: row.ok ? 'text' : 'ng',
      maxWidthMm: sw - 36.5,
    });
  }

  // 下半部: 常時 / 地震時 安定・断面・桁かかり長照査比較表 (y = sy .. yStabTop, 高さ 48.6mm, 8行 x 6.08mm)
  const stabRowsCount = 8;
  const stabRowH = (yStabTop - sy) / stabRowsCount;
  const col1 = sx + 32;
  const col2 = sx + 74;
  const col3 = sx + 118;
  sb.line('TABLE', col1, sy + stabRowH, col1, yStabTop, { lineWidthMm: 0.13, colorRole: 'table' });
  sb.line('TABLE', col2, sy + stabRowH, col2, yStabTop, { lineWidthMm: 0.13, colorRole: 'table' });
  sb.line('TABLE', col3, sy + stabRowH, col3, yStabTop, { lineWidthMm: 0.13, colorRole: 'table' });

  const sN = stabNormal.stability;
  const sS = stabSeismic.stability;
  const secN = stabNormal.sections;
  const secS = stabSeismic.sections;
  const seatN = stabNormal.seatCheck;
  const seatS = stabSeismic.seatCheck;

  const stabTable = [
    {
      isHeader: true,
      c0: ['照査項目', 'CHECK ITEM'],
      c1: ['常時 (Normal)', 'NORMAL'],
      c2: [`地震時 (kh=${seismicKh.toFixed(2)})`, `SEISMIC kh=${seismicKh.toFixed(2)}`],
      c3: ['判定', 'JUDGE'],
      ok: true,
    },
    {
      c0: ['滑動安全率 Fs', 'Sliding Fs'],
      c1: [`${sN.sliding.Fs.toFixed(2)} (>=1.50)`, `${sN.sliding.Fs.toFixed(2)}(>=1.5)`],
      c2: [`${sS.sliding.Fs.toFixed(2)} (>=1.20)`, `${sS.sliding.Fs.toFixed(2)}(>=1.2)`],
      c3: [sN.sliding.ok && sS.sliding.ok ? 'OK' : 'NG', sN.sliding.ok && sS.sliding.ok ? 'OK' : 'NG'],
      ok: sN.sliding.ok && sS.sliding.ok,
    },
    {
      c0: ['転倒偏心量 |e|', 'Eccentric |e|'],
      c1: [`${sN.overturning.eAbs.toFixed(2)}m(<=${sN.overturning.eAllow.toFixed(2)})`, `${sN.overturning.eAbs.toFixed(2)}/${sN.overturning.eAllow.toFixed(2)}m`],
      c2: [`${sS.overturning.eAbs.toFixed(2)}m(<=${sS.overturning.eAllow.toFixed(2)})`, `${sS.overturning.eAbs.toFixed(2)}/${sS.overturning.eAllow.toFixed(2)}m`],
      c3: [sN.overturning.ok && sS.overturning.ok ? 'OK' : 'NG', sN.overturning.ok && sS.overturning.ok ? 'OK' : 'NG'],
      ok: sN.overturning.ok && sS.overturning.ok,
    },
    {
      c0: ['最大支持力qmax', 'Bearing qmax'],
      c1: [`${Math.round(sN.bearing.qMax)}/${Math.round(sN.bearing.qaEff)} kN/m2`, `${Math.round(sN.bearing.qMax)}/${Math.round(sN.bearing.qaEff)}`],
      c2: [`${Math.round(sS.bearing.qMax)}/${Math.round(sS.bearing.qaEff)} kN/m2`, `${Math.round(sS.bearing.qMax)}/${Math.round(sS.bearing.qaEff)}`],
      c3: [sN.bearing.ok && sS.bearing.ok ? 'OK' : 'NG', sN.bearing.ok && sS.bearing.ok ? 'OK' : 'NG'],
      ok: sN.bearing.ok && sS.bearing.ok,
    },
    {
      c0: ['竪壁根元 As比', 'Stem As Ratio'],
      c1: [`比率 ${secN.stem.utilRatio.toFixed(2)} (<=1.0)`, `u=${secN.stem.utilRatio.toFixed(2)}`],
      c2: [`比率 ${secS.stem.utilRatio.toFixed(2)} (<=1.0)`, `u=${secS.stem.utilRatio.toFixed(2)}`],
      c3: [secN.stem.ok && secS.stem.ok ? 'OK' : 'NG', secN.stem.ok && secS.stem.ok ? 'OK' : 'NG'],
      ok: secN.stem.ok && secS.stem.ok,
    },
    {
      c0: ['底版断面 As比', 'Footing As'],
      c1: [`前${secN.toe.utilRatio.toFixed(2)} / 後${secN.heel.utilRatio.toFixed(2)}`, `T${secN.toe.utilRatio.toFixed(2)}/H${secN.heel.utilRatio.toFixed(2)}`],
      c2: [`前${secS.toe.utilRatio.toFixed(2)} / 後${secS.heel.utilRatio.toFixed(2)}`, `T${secS.toe.utilRatio.toFixed(2)}/H${secS.heel.utilRatio.toFixed(2)}`],
      c3: [secN.toe.ok && secN.heel.ok && secS.toe.ok && secS.heel.ok ? 'OK' : 'NG', secN.toe.ok && secN.heel.ok && secS.toe.ok && secS.heel.ok ? 'OK' : 'NG'],
      ok: secN.toe.ok && secN.heel.ok && secS.toe.ok && secS.heel.ok,
    },
    {
      c0: ['桁かかり長 SE', 'Seat Length SE'],
      c1: [
        `SE=${Math.round(seatN.seActualMm)}/${Math.round(seatN.seReqMm)}mm (L=${seatN.spanL}m)`,
        `SE=${Math.round(seatN.seActualMm)}/${Math.round(seatN.seReqMm)} L=${seatN.spanL}m`,
      ],
      c2: [
        `縁端 前${Math.round(seatS.pedFrontEdgeMm)} / 後${Math.round(seatS.pedBackClearMm)}mm`,
        `ef=${Math.round(seatS.pedFrontEdgeMm)} eb=${Math.round(seatS.pedBackClearMm)}mm`,
      ],
      c3: [seatN.ok && seatS.ok ? 'OK' : 'NG', seatN.ok && seatS.ok ? 'OK' : 'NG'],
      ok: seatN.ok && seatS.ok,
    },
  ];

  for (let i = 0; i < stabTable.length; i++) {
    const rTop = yStabTop - i * stabRowH;
    const rBot = rTop - stabRowH;
    sb.line('TABLE', sx, rBot, sx + sw, rBot, { lineWidthMm: 0.13, colorRole: 'table' });
    const mid = (rTop + rBot) * 0.5;
    const row = stabTable[i];
    const hTxt = 1.54;
    const roleMain = row.isHeader ? 'accent' : 'text';
    sb.text('TEXT', sx + 1.5, mid, hTxt, row.c0[0], row.c0[1], {
      align: 'left',
      valign: 'middle',
      colorRole: row.isHeader ? 'accent' : 'muted',
      maxWidthMm: 29.0,
    });
    sb.text('TEXT', (col1 + col2) * 0.5, mid, hTxt, row.c1[0], row.c1[1], {
      align: 'center',
      valign: 'middle',
      colorRole: roleMain,
      maxWidthMm: 39.5,
    });
    sb.text('TEXT', (col2 + col3) * 0.5, mid, hTxt, row.c2[0], row.c2[1], {
      align: 'center',
      valign: 'middle',
      colorRole: roleMain,
      maxWidthMm: 41.5,
    });
    sb.text('TEXT', (col3 + sx + sw) * 0.5, mid, hTxt, row.c3[0], row.c3[1], {
      align: 'center',
      valign: 'middle',
      colorRole: row.isHeader ? 'accent' : row.ok ? 'ok' : 'ng',
      maxWidthMm: 16.0,
    });
  }

  // 最下段フッタ行: 総合判定
  const allJudgeOk =
    checks.overallOk &&
    stabNormal.overallStabilityOk &&
    stabSeismic.overallStabilityOk;
  const yFootMid = sy + stabRowH * 0.5;
  sb.text(
    'TEXT',
    sx + sw * 0.5,
    yFootMid,
    1.72,
    allJudgeOk
      ? '総合照査: 常時・地震時・配筋 全項目 OK (概略検討値)'
      : '総合照査: 要確認項目あり [NG/注意] (詳細は各判定欄参照)',
    allJudgeOk
      ? 'OVERALL CHECK: ALL ITEMS OK (STUDY ESTIMATE)'
      : 'OVERALL CHECK: ACTION REQUIRED [CHECK NG/WARN]',
    {
      align: 'center',
      valign: 'middle',
      colorRole: allJudgeOk ? 'ok' : 'ng',
      maxWidthMm: sw - 4,
    }
  );

  return sb.build();
}

// ============================================================================
// Sheet 2 (schedule): 鉄筋加工図・材料集計表
// ============================================================================

function drawBendingCard(sb, detail, cx, cy, cw, ch) {
  const st = classifyBarStyle(detail.mark, detail.isAnchor);
  const compact = ch < 45;

  // カード外枠
  sb.rect('TABLE', cx, cy, cw, ch, { lineWidthMm: 0.25, colorRole: 'table' });

  // ヘッダ帯
  const hdrH = compact ? 6.0 : 7.2;
  const yHdrBot = cy + ch - hdrH;
  sb.line('TABLE', cx, yHdrBot, cx + cw, yHdrBot, { lineWidthMm: 0.18, colorRole: 'table' });

  // マークバッジ区切り
  const badgeW = 22.0;
  sb.line('TABLE', cx + badgeW, yHdrBot, cx + badgeW, cy + ch, { lineWidthMm: 0.18, colorRole: 'table' });
  sb.text(
    'TEXT',
    cx + badgeW * 0.5,
    (yHdrBot + cy + ch) * 0.5,
    compact ? 1.85 : 2.10,
    `${detail.mark} ${detail.diaLabel}`,
    `${detail.mark} ${detail.diaLabel}`,
    { align: 'center', valign: 'middle', colorRole: st.colorRole, maxWidthMm: badgeW - 1.5 }
  );
  sb.text(
    'TEXT',
    cx + badgeW + 1.4,
    (yHdrBot + cy + ch) * 0.5,
    compact ? 1.52 : 1.68,
    `${detail.shortName}${detail.isVariable ? '(変化)' : ''}`,
    `${detail.asciiName}${detail.isVariable ? '*' : ''}`,
    { align: 'left', valign: 'middle', colorRole: 'text', maxWidthMm: cw - badgeW - 2.4 }
  );

  // フッタ帯
  const ftrH = compact ? 7.4 : 8.8;
  const yFtrTop = cy + ftrH;
  sb.line('TABLE', cx, yFtrTop, cx + cw, yFtrTop, { lineWidthMm: 0.13, colorRole: 'table' });

  const lenStrJa = detail.isVariable
    ? `L=${Math.round(detail.minLenMm)}~${Math.round(detail.maxLenMm)} (平均${Math.round(detail.unitLenMm)})`
    : `L = ${Math.round(detail.unitLenMm)} mm`;
  const lenStrAsc = detail.isVariable
    ? `L=${Math.round(detail.minLenMm)}~${Math.round(detail.maxLenMm)}(avg ${Math.round(detail.unitLenMm)})`
    : `L = ${Math.round(detail.unitLenMm)} mm`;

  sb.text('TEXT', cx + 1.8, cy + (compact ? 4.2 : 5.0), compact ? 1.50 : 1.68, lenStrJa, lenStrAsc, {
    align: 'left',
    valign: 'bottom',
    colorRole: 'text',
    maxWidthMm: cw - 3.6,
  });
  sb.text(
    'TEXT',
    cx + 1.8,
    cy + (compact ? 1.0 : 1.3),
    compact ? 1.40 : 1.58,
    `n=${detail.count}本 | 計${detail.totalLenM.toFixed(1)}m | ${detail.totalWeightKg.toFixed(1)}kg`,
    `n=${detail.count} | ${detail.totalLenM.toFixed(1)}m | ${detail.totalWeightKg.toFixed(1)}kg`,
    { align: 'left', valign: 'bottom', colorRole: 'muted', maxWidthMm: cw - 3.6 }
  );

  // 中央スケッチボックス
  const sx0 = cx + 4.8;
  const sy0 = yFtrTop + (compact ? 1.8 : 2.4);
  const sw = cw - 9.6;
  const sh = yHdrBot - sy0 - (compact ? 1.6 : 2.2);
  const mapPt = ([u, v]) => [sx0 + u * sw, sy0 + v * sh];

  // 補助要素（破線ガイド・フック・ボルト頭）
  for (const ex of detail.sketchExtras || []) {
    const pts = ex.pts.map(mapPt);
    if (ex.type === 'dashedPoly') {
      sb.polyline('HIDDEN', pts, { lineType: 'DASHED', lineWidthMm: 0.13, colorRole: 'hidden' });
    } else if (ex.type === 'boltNut') {
      sb.polyline(st.layer, pts, { lineWidthMm: 0.25, colorRole: st.colorRole });
    } else {
      sb.polyline(st.layer, pts, { lineWidthMm: 0.35, colorRole: st.colorRole });
    }
  }

  // メイン曲げスケッチ太線（曲げ角フィレットR表現付き）
  const rawPts = detail.sketchPts2d.map(mapPt);
  const cornerSet = new Set(detail.bendCorners || []);
  if (cornerSet.size === 0 || rawPts.length < 3) {
    sb.polyline(st.layer, rawPts, { lineWidthMm: 0.50, colorRole: st.colorRole });
  } else {
    const filletR = 1.8;
    let curStart = rawPts[0];
    for (let i = 1; i < rawPts.length - 1; i++) {
      const pPrev = rawPts[i - 1];
      const pCorner = rawPts[i];
      const pNext = rawPts[i + 1];
      if (!cornerSet.has(i)) {
        sb.line(st.layer, curStart[0], curStart[1], pCorner[0], pCorner[1], {
          lineWidthMm: 0.50,
          colorRole: st.colorRole,
        });
        curStart = pCorner;
        continue;
      }
      const v1x = pPrev[0] - pCorner[0];
      const v1y = pPrev[1] - pCorner[1];
      const l1 = Math.hypot(v1x, v1y);
      const v2x = pNext[0] - pCorner[0];
      const v2y = pNext[1] - pCorner[1];
      const l2 = Math.hypot(v2x, v2y);
      const cut = Math.min(filletR, l1 * 0.32, l2 * 0.32);
      const pA = [pCorner[0] + (v1x / l1) * cut, pCorner[1] + (v1y / l1) * cut];
      const pB = [pCorner[0] + (v2x / l2) * cut, pCorner[1] + (v2y / l2) * cut];

      sb.line(st.layer, curStart[0], curStart[1], pA[0], pA[1], {
        lineWidthMm: 0.50,
        colorRole: st.colorRole,
      });

      // 直角コーナー円弧中心
      const center = [
        pCorner[0] + (v1x / l1) * cut + (v2x / l2) * cut,
        pCorner[1] + (v1y / l1) * cut + (v2y / l2) * cut,
      ];
      const angA = (Math.atan2(pA[1] - center[1], pA[0] - center[0]) * 180) / Math.PI;
      const angB = (Math.atan2(pB[1] - center[1], pB[0] - center[0]) * 180) / Math.PI;
      const diff = (((angB - angA) % 360) + 360) % 360;
      if (diff <= 180) {
        sb.arc(st.layer, center[0], center[1], cut, angA, angB, {
          lineWidthMm: 0.50,
          colorRole: st.colorRole,
          ccw: true,
        });
      } else {
        sb.arc(st.layer, center[0], center[1], cut, angB, angA, {
          lineWidthMm: 0.50,
          colorRole: st.colorRole,
          ccw: true,
        });
      }
      curStart = pB;
    }
    const lastPt = rawPts[rawPts.length - 1];
    sb.line(st.layer, curStart[0], curStart[1], lastPt[0], lastPt[1], {
      lineWidthMm: 0.50,
      colorRole: st.colorRole,
    });
  }

  // 各辺寸法ラベル
  const legTextH = compact ? 1.44 : 1.62;
  for (const lp of detail.legPlacements || []) {
    if (!lp.label) continue;
    const [lx, ly] = mapPt([lp.u, lp.v]);
    const maxLabelW = lp.align === 'center' ? sw - 2 : sw * 0.62;
    sb.text('DIM', lx, ly, legTextH, lp.label, lp.label, {
      align: lp.align || 'center',
      valign: 'bottom',
      colorRole: 'dim',
      maxWidthMm: maxLabelW,
    });
  }

  // 曲げ加工がある鉄筋は右上に内半径 R=.. を小さく添える
  if (detail.bendR > 0 && !['STRAIGHT', 'DIAG', 'GRID', 'BOLT'].includes(detail.shapeType)) {
    sb.text(
      'TEXT',
      cx + cw - 1.6,
      yFtrTop + (compact ? 0.7 : 1.0),
      compact ? 1.32 : 1.45,
      `R=${detail.bendR}`,
      `R=${detail.bendR}`,
      { align: 'right', valign: 'bottom', colorRole: 'muted', maxWidthMm: 15 }
    );
  }
}

/** 空きセルに標準曲げ・フック凡例カードを描画（4x5 / 4x6 両対応） */
function drawStandardHookLegendCard(sb, cx, cy, cw, ch) {
  const compact = ch < 45;
  sb.rect('TABLE', cx, cy, cw, ch, { lineWidthMm: 0.25, colorRole: 'table' });
  const hdrH = compact ? 6.0 : 7.2;
  const yHdrBot = cy + ch - hdrH;
  sb.line('TABLE', cx, yHdrBot, cx + cw, yHdrBot, { lineWidthMm: 0.18, colorRole: 'table' });
  sb.text(
    'TEXT',
    cx + cw * 0.5,
    (yHdrBot + cy + ch) * 0.5,
    compact ? 1.62 : 1.80,
    '標準曲げ半径・継手凡例',
    'BEND R & SPLICE LEGEND',
    { align: 'center', valign: 'middle', colorRole: 'accent', maxWidthMm: cw - 3 }
  );

  // 90°曲げミニ図（高さ ch 連動）
  const bx = cx + 7.5;
  const by = cy + (compact ? 11.5 : 16.0);
  const legH = compact ? 12.0 : 15.0;
  sb.line('REBAR_MAIN', bx, by + legH, bx, by + 3.5, { lineWidthMm: 0.50, colorRole: 'stemBack' });
  sb.arc('REBAR_MAIN', bx + 3.5, by + 3.5, 3.5, 180, 270, { lineWidthMm: 0.50, colorRole: 'stemBack', ccw: true });
  sb.line('REBAR_MAIN', bx + 3.5, by, bx + 18, by, { lineWidthMm: 0.50, colorRole: 'stemBack' });
  sb.circle('DIM', bx + 3.5, by + 3.5, 0.28, { lineWidthMm: 0.13, colorRole: 'dim', filled: true });
  sb.text('DIM', bx + 5.5, by + 5.2, compact ? 1.38 : 1.55, '内半径 R', 'Bend R', {
    align: 'left',
    valign: 'bottom',
    colorRole: 'dim',
    maxWidthMm: 20,
  });

  const tx = cx + 29.5;
  const txtH = compact ? 1.36 : 1.52;
  const yTopTxt = yHdrBot - (compact ? 6.0 : 8.0);
  const yStep = compact ? 5.0 : 6.0;
  sb.text('TEXT', tx, yTopTxt, txtH, 'D13..D19: R=40~60', 'D13-19: R=40-60', {
    align: 'left',
    valign: 'bottom',
    colorRole: 'text',
    maxWidthMm: cw - 31.5,
  });
  sb.text('TEXT', tx, yTopTxt - yStep, txtH, 'D22..D25: R=70~80', 'D22-25: R=70-80', {
    align: 'left',
    valign: 'bottom',
    colorRole: 'text',
    maxWidthMm: cw - 31.5,
  });
  sb.text('TEXT', tx, yTopTxt - yStep * 2, txtH, 'D29..D32: R=90~100', 'D29-32: R=90-100', {
    align: 'left',
    valign: 'bottom',
    colorRole: 'text',
    maxWidthMm: cw - 31.5,
  });
  sb.text(
    'TEXT',
    cx + 2.0,
    cy + (compact ? 2.2 : 3.0),
    compact ? 1.35 : 1.50,
    '※継手長Ls=40d / 変化筋はmin~max併記',
    '*Lap Ls=40d / Variable: min~max',
    { align: 'left', valign: 'bottom', colorRole: 'muted', maxWidthMm: cw - 4 }
  );
}

function composeScheduleSheet(def, model, options = {}) {
  const { params: p, quantities: q, checks } = model;
  const sb = new SheetBuilder(def, 'NON-SCALE');
  drawSheetFrameAndTitleBlock(sb, model, options);

  const details = extractBarBendingDetails(model);
  sb.meta.bendingCount = details.length;

  // ==========================================================================
  // 1. 左〜中央エリア: 鉄筋加工図カードグリッド (4列 x 5行 = 20枠)
  //    領域: x=[14, 268] (幅 254mm), y=[14, 282] (高さ 268mm)
  // ==========================================================================
  const gx0 = 14;
  const gw = 254;
  const gridTitleY = 276.2;

  sb.text(
    'TEXT',
    gx0 + 1.0,
    gridTitleY + 1.2,
    2.25,
    `鉄筋加工図（曲げ形状スケッチ一覧：全 ${details.length} マーク / 単位: mm）`,
    `REBAR BENDING SCHEDULE SKETCHES (ALL ${details.length} MARKS / UNIT: mm)`,
    { align: 'left', valign: 'bottom', colorRole: 'accent', maxWidthMm: gw - 2 }
  );
  sb.line('FRAME', gx0, gridTitleY, gx0 + gw, gridTitleY, { lineWidthMm: 0.25, colorRole: 'accent' });

  const cols = details.length > 24 ? 5 : 4;
  const rows = details.length > 24 ? 5 : (details.length > 19 ? 6 : 5);
  const gapX = cols === 5 ? 1.8 : 2.4;
  const gapY = rows >= 6 ? 2.0 : 2.4;
  const gridTop = 274.2;
  const gridBot = 14.0;
  const cardW = (gw - gapX * (cols - 1)) / cols;
  const cardH = (gridTop - gridBot - gapY * (rows - 1)) / rows;

  for (let idx = 0; idx < details.length && idx < cols * rows; idx++) {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = gx0 + col * (cardW + gapX);
    const cy = gridTop - (row + 1) * cardH - row * gapY;
    drawBendingCard(sb, details[idx], cx, cy, cardW, cardH);
  }

  // 最終20番枠が空いていれば標準フック・曲げ半径凡例カードを配置
  if (details.length < cols * rows) {
    const lastIdx = cols * rows - 1;
    const col = lastIdx % cols;
    const row = Math.floor(lastIdx / cols);
    const cx = gx0 + col * (cardW + gapX);
    const cy = gridTop - (row + 1) * cardH - row * gapY;
    drawStandardHookLegendCard(sb, cx, cy, cardW, cardH);
  }

  // ==========================================================================
  // 2. 右エリア上段: 鉄筋材料集計表 (全マーク一覧 + 合計行)
  //    領域: x=[272, 408] (幅 136mm), y=[129, 282] (高さ 153mm)
  // ==========================================================================
  const rx = 272;
  const rw = 136;
  const bomTop = 282;
  const bomBot = 129;
  const bomTitleH = 6.2;
  const bomHdrH = 5.4;
  const totalDataRows = details.length + 1; // 全マーク + 鉄筋合計行
  const bomRowH = Math.min(6.4, (bomTop - bomBot - bomTitleH - bomHdrH) / totalDataRows);
  const actualBomH = bomTitleH + bomHdrH + totalDataRows * bomRowH;
  const actualBomBot = bomTop - actualBomH;

  sb.rect('TABLE', rx, actualBomBot, rw, actualBomH, { lineWidthMm: 0.25, colorRole: 'table' });

  const yBomAfterTitle = bomTop - bomTitleH;
  sb.line('TABLE', rx, yBomAfterTitle, rx + rw, yBomAfterTitle, { lineWidthMm: 0.25, colorRole: 'table' });
  sb.text(
    'TEXT',
    rx + rw * 0.5,
    (yBomAfterTitle + bomTop) * 0.5,
    2.00,
    '鉄筋材料集計表（全マーク一覧）',
    'BILL OF MATERIALS (ALL MARKS)',
    { align: 'center', valign: 'middle', colorRole: 'accent', maxWidthMm: rw - 4 }
  );

  // カラム定義 (合計 136mm):
  // 記号(13) | 径(12) | 形状(17) | 1本長mm(28) | 本数(14) | 総長m(24) | 質量kg(28)
  const colWidths = [13, 12, 17, 28, 14, 24, 28];
  const colX = [rx];
  for (const w of colWidths) colX.push(colX[colX.length - 1] + w);

  const yBomAfterHdr = yBomAfterTitle - bomHdrH;
  sb.line('TABLE', rx, yBomAfterHdr, rx + rw, yBomAfterHdr, { lineWidthMm: 0.18, colorRole: 'table' });

  for (let c = 1; c < colWidths.length; c++) {
    sb.line('TABLE', colX[c], actualBomBot + bomRowH, colX[c], yBomAfterTitle, {
      lineWidthMm: 0.13,
      colorRole: 'table',
    });
  }

  const hdrLabels = [
    ['記号', 'MARK'],
    ['径', 'DIA'],
    ['形状', 'SHAPE'],
    ['1本長(mm)', 'LEN(mm)'],
    ['本数', 'QTY'],
    ['総長(m)', 'TOT(m)'],
    ['質量(kg)', 'WT(kg)'],
  ];
  const midBomHdr = (yBomAfterHdr + yBomAfterTitle) * 0.5;
  for (let c = 0; c < hdrLabels.length; c++) {
    sb.text(
      'TEXT',
      (colX[c] + colX[c + 1]) * 0.5,
      midBomHdr,
      1.58,
      hdrLabels[c][0],
      hdrLabels[c][1],
      { align: 'center', valign: 'middle', colorRole: 'muted', maxWidthMm: colWidths[c] - 1.0 }
    );
  }

  const bomTextH = Math.min(1.58, bomRowH * 0.28);
  for (let i = 0; i < details.length; i++) {
    const d = details[i];
    const st = classifyBarStyle(d.mark, d.isAnchor);
    const rTop = yBomAfterHdr - i * bomRowH;
    const rBot = rTop - bomRowH;
    sb.line('TABLE', rx, rBot, rx + rw, rBot, { lineWidthMm: 0.13, colorRole: 'table' });
    const mid = (rTop + rBot) * 0.5;
    const shLbl = SHAPE_LABELS[d.shapeType] || { ja: d.shapeType, ascii: d.shapeType };
    const uLenTxt = d.isVariable
      ? `${Math.round(d.minLenMm)}~${Math.round(d.maxLenMm)}`
      : `${Math.round(d.unitLenMm)}`;

    sb.text('TEXT', (colX[0] + colX[1]) * 0.5, mid, bomTextH, d.mark, d.mark, {
      align: 'center',
      valign: 'middle',
      colorRole: st.colorRole,
      maxWidthMm: colWidths[0] - 1.0,
    });
    sb.text('TEXT', (colX[1] + colX[2]) * 0.5, mid, bomTextH, d.diaLabel, d.diaLabel, {
      align: 'center',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: colWidths[1] - 1.0,
    });
    sb.text('TEXT', (colX[2] + colX[3]) * 0.5, mid, Math.min(1.48, bomTextH), shLbl.ja, shLbl.ascii, {
      align: 'center',
      valign: 'middle',
      colorRole: 'muted',
      maxWidthMm: colWidths[2] - 1.0,
    });
    sb.text('TEXT', colX[4] - 1.2, mid, bomTextH, uLenTxt, uLenTxt, {
      align: 'right',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: colWidths[3] - 2.0,
    });
    sb.text('TEXT', colX[5] - 1.2, mid, bomTextH, String(d.count), String(d.count), {
      align: 'right',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: colWidths[4] - 2.0,
    });
    sb.text('TEXT', colX[6] - 1.2, mid, bomTextH, d.totalLenM.toFixed(1), d.totalLenM.toFixed(1), {
      align: 'right',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: colWidths[5] - 2.0,
    });
    sb.text('TEXT', colX[7] - 1.2, mid, bomTextH, d.totalWeightKg.toFixed(1), d.totalWeightKg.toFixed(1), {
      align: 'right',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: colWidths[6] - 2.0,
    });
  }

  // 鉄筋合計行 (アンカー除く SD345 合計)
  const sumMid = actualBomBot + bomRowH * 0.5;
  sb.line('TABLE', colX[4], actualBomBot, colX[4], actualBomBot + bomRowH, { lineWidthMm: 0.13, colorRole: 'table' });
  sb.line('TABLE', colX[5], actualBomBot, colX[5], actualBomBot + bomRowH, { lineWidthMm: 0.13, colorRole: 'table' });
  sb.line('TABLE', colX[6], actualBomBot, colX[6], actualBomBot + bomRowH, { lineWidthMm: 0.13, colorRole: 'table' });
  sb.text(
    'TEXT',
    rx + 2.0,
    sumMid,
    1.65,
    '鉄筋合計 (ANC除く)',
    'TOTAL REBAR (EXCL. ANC)',
    { align: 'left', valign: 'middle', colorRole: 'accent', maxWidthMm: colX[4] - rx - 3 }
  );
  sb.text('TEXT', colX[5] - 1.2, sumMid, 1.65, String(q.rebarCount), String(q.rebarCount), {
    align: 'right',
    valign: 'middle',
    colorRole: 'accent',
    maxWidthMm: colWidths[4] - 2.0,
  });
  sb.text('TEXT', colX[6] - 1.2, sumMid, 1.65, q.rebarTotalLenM.toFixed(1), q.rebarTotalLenM.toFixed(1), {
    align: 'right',
    valign: 'middle',
    colorRole: 'accent',
    maxWidthMm: colWidths[5] - 2.0,
  });
  sb.text('TEXT', colX[7] - 1.2, sumMid, 1.68, q.rebarWeightKg.toFixed(1), q.rebarWeightKg.toFixed(1), {
    align: 'right',
    valign: 'middle',
    colorRole: 'accent',
    maxWidthMm: colWidths[6] - 2.0,
  });

  // ==========================================================================
  // 3. 右エリア中段: 呼び径別集計表 (y=[77, 126], 最大高さ 49mm)
  // ==========================================================================
  const diaTop = Math.min(126.5, actualBomBot - 2.5);
  const diaBotLimit = 77.0;
  const byDia = q.byDia || [];
  const diaTitleH = 5.6;
  const diaHdrH = 4.8;
  const diaRowsTotal = byDia.length + 1;
  const diaRowH = Math.min(5.2, (diaTop - diaBotLimit - diaTitleH - diaHdrH) / Math.max(1, diaRowsTotal));
  const diaH = diaTitleH + diaHdrH + diaRowsTotal * diaRowH;
  const diaBot = diaTop - diaH;

  sb.rect('TABLE', rx, diaBot, rw, diaH, { lineWidthMm: 0.25, colorRole: 'table' });
  const yDiaT = diaTop - diaTitleH;
  sb.line('TABLE', rx, yDiaT, rx + rw, yDiaT, { lineWidthMm: 0.18, colorRole: 'table' });
  sb.text(
    'TEXT',
    rx + rw * 0.5,
    (yDiaT + diaTop) * 0.5,
    1.85,
    `呼び径別 鉄筋集計表 (計 ${q.rebarWeightTon.toFixed(3)} t / 単位鉄筋量 ${q.rebarRatioKgM3.toFixed(1)} kg/m3)`,
    `SUMMARY BY DIAMETER (${q.rebarWeightTon.toFixed(3)} t / ${q.rebarRatioKgM3.toFixed(1)} kg/m3)`,
    { align: 'center', valign: 'middle', colorRole: 'accent', maxWidthMm: rw - 4 }
  );

  const dCols = [20, 26, 20, 28, 26, 16]; // sum = 136
  const dX = [rx];
  for (const w of dCols) dX.push(dX[dX.length - 1] + w);

  const yDiaH = yDiaT - diaHdrH;
  sb.line('TABLE', rx, yDiaH, rx + rw, yDiaH, { lineWidthMm: 0.13, colorRole: 'table' });
  for (let c = 1; c < dCols.length; c++) {
    sb.line('TABLE', dX[c], diaBot, dX[c], yDiaT, { lineWidthMm: 0.13, colorRole: 'table' });
  }

  const dHdr = [
    ['呼び径', 'DIA'],
    ['単重(kg/m)', 'UNIT WT'],
    ['本数', 'QTY'],
    ['総延長(m)', 'LEN(m)'],
    ['質量(kg)', 'WT(kg)'],
    ['比率%', 'SHARE'],
  ];
  for (let c = 0; c < dHdr.length; c++) {
    sb.text('TEXT', (dX[c] + dX[c + 1]) * 0.5, (yDiaH + yDiaT) * 0.5, 1.50, dHdr[c][0], dHdr[c][1], {
      align: 'center',
      valign: 'middle',
      colorRole: 'muted',
      maxWidthMm: dCols[c] - 1,
    });
  }

  for (let i = 0; i < byDia.length; i++) {
    const item = byDia[i];
    const spec = REBAR_SPECS[item.dia] || REBAR_SPECS[16];
    const rTop = yDiaH - i * diaRowH;
    const rBot = rTop - diaRowH;
    sb.line('TABLE', rx, rBot, rx + rw, rBot, { lineWidthMm: 0.13, colorRole: 'table' });
    const mid = (rTop + rBot) * 0.5;
    const share = q.rebarWeightKg > 0 ? ((item.totalWeightKg / q.rebarWeightKg) * 100).toFixed(1) : '0.0';

    sb.text('TEXT', (dX[0] + dX[1]) * 0.5, mid, 1.58, item.diaLabel, item.diaLabel, {
      align: 'center',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: dCols[0] - 1,
    });
    sb.text('TEXT', dX[2] - 1.5, mid, 1.55, spec.unitWeight.toFixed(3), spec.unitWeight.toFixed(3), {
      align: 'right',
      valign: 'middle',
      colorRole: 'muted',
      maxWidthMm: dCols[1] - 2,
    });
    sb.text('TEXT', dX[3] - 1.5, mid, 1.58, String(item.count), String(item.count), {
      align: 'right',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: dCols[2] - 2,
    });
    sb.text('TEXT', dX[4] - 1.5, mid, 1.58, item.totalLenM.toFixed(1), item.totalLenM.toFixed(1), {
      align: 'right',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: dCols[3] - 2,
    });
    sb.text('TEXT', dX[5] - 1.5, mid, 1.58, item.totalWeightKg.toFixed(1), item.totalWeightKg.toFixed(1), {
      align: 'right',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: dCols[4] - 2,
    });
    sb.text('TEXT', dX[6] - 1.5, mid, 1.52, share, share, {
      align: 'right',
      valign: 'middle',
      colorRole: 'muted',
      maxWidthMm: dCols[5] - 2,
    });
  }

  // 径別表フッタ合計行
  const diaSumMid = diaBot + diaRowH * 0.5;
  sb.text('TEXT', (dX[0] + dX[1]) * 0.5, diaSumMid, 1.60, '合計', 'TOTAL', {
    align: 'center',
    valign: 'middle',
    colorRole: 'accent',
    maxWidthMm: dCols[0] - 1,
  });
  sb.text('TEXT', (dX[1] + dX[2]) * 0.5, diaSumMid, 1.55, 'SD345', 'SD345', {
    align: 'center',
    valign: 'middle',
    colorRole: 'muted',
    maxWidthMm: dCols[1] - 1,
  });
  sb.text('TEXT', dX[3] - 1.5, diaSumMid, 1.60, String(q.rebarCount), String(q.rebarCount), {
    align: 'right',
    valign: 'middle',
    colorRole: 'accent',
    maxWidthMm: dCols[2] - 2,
  });
  sb.text('TEXT', dX[4] - 1.5, diaSumMid, 1.60, q.rebarTotalLenM.toFixed(1), q.rebarTotalLenM.toFixed(1), {
    align: 'right',
    valign: 'middle',
    colorRole: 'accent',
    maxWidthMm: dCols[3] - 2,
  });
  sb.text('TEXT', dX[5] - 1.5, diaSumMid, 1.60, q.rebarWeightKg.toFixed(1), q.rebarWeightKg.toFixed(1), {
    align: 'right',
    valign: 'middle',
    colorRole: 'accent',
    maxWidthMm: dCols[4] - 2,
  });
  sb.text('TEXT', dX[6] - 1.5, diaSumMid, 1.55, '100.0', '100.0', {
    align: 'right',
    valign: 'middle',
    colorRole: 'accent',
    maxWidthMm: dCols[5] - 2,
  });

  // ==========================================================================
  // 4. 右エリア下段: 加工標準注記ボックス (y=[42, 74.5], 高さ 32.5mm)
  // ==========================================================================
  const ny = 42;
  const nh = Math.min(32.5, diaBot - 2.2 - ny);
  sb.rect('TABLE', rx, ny, rw, nh, { lineWidthMm: 0.25, colorRole: 'table' });
  const yNoteHdr = ny + nh - 5.4;
  sb.line('TABLE', rx, yNoteHdr, rx + rw, yNoteHdr, { lineWidthMm: 0.18, colorRole: 'table' });
  sb.text(
    'TEXT',
    rx + rw * 0.5,
    (yNoteHdr + ny + nh) * 0.5,
    1.75,
    '加工・配筋標準注記（学習・概略検討用）',
    'STANDARD REBAR FABRICATION NOTES',
    { align: 'center', valign: 'middle', colorRole: 'accent', maxWidthMm: rw - 4 }
  );

  const sp = model.splice || { stemBackLapMm: p.mainDia * 40, parapetLapMm: Math.min(p.mainDia, 22) * 40 };
  const notes = [
    [
      `1. 鉄筋材質: SD345 (JIS G 3112)、支承アンカー: M36 (${checks.ratio.anchorCount}本) / 底版帯筋 F5配置`,
      `1. Material: JIS SD345, Anchor: M36 (${checks.ratio.anchorCount} pcs) / Footing stirrup F5`,
    ],
    [
      `2. 重ね継手長 Ls=40d: 竪壁主筋 ${sp.stemBackLapMm}mm (S1s/S2s) / 胸壁定着 ${sp.parapetLapMm}mm`,
      `2. Lap splice Ls=40d: Stem ${sp.stemBackLapMm}mm (S1s/S2s) / Parapet ${sp.parapetLapMm}mm`,
    ],
    [
      `3. 純かぶり厚: c=${p.cover}mm (${p.envType === 'coastal' ? '塩害:必要90mm' : '一般:必要70mm'}) / 粗骨材最大 ${p.aggregateMax}mm`,
      `3. Clear cover: c=${p.cover}mm (req ${checks.cover.requiredMm}mm) / Max agg ${p.aggregateMax}mm`,
    ],
    [
      '4. 本図は個人の学習・概略検討用の自動生成参考図であり、実務設計・施工には使用不可',
      '4. Generated for personal study & preliminary review only (not for construction)',
    ],
  ];

  const noteAreaH = yNoteHdr - ny - 1.2;
  const noteStep = noteAreaH / notes.length;
  for (let i = 0; i < notes.length; i++) {
    const yTxt = yNoteHdr - (i + 0.55) * noteStep;
    sb.text('TEXT', rx + 2.0, yTxt, 1.52, notes[i][0], notes[i][1], {
      align: 'left',
      valign: 'middle',
      colorRole: i === 3 ? 'muted' : 'text',
      maxWidthMm: rw - 4.0,
    });
  }

  return sb.build();
}

// ============================================================================
// Sheet 3 (detail): 片持ち翼壁・支承座 詳細配筋図
// ============================================================================

function chooseNiceScaleForBox(spanXMm, spanYMm, availWMm, availHMm, candidates) {
  for (const s of candidates) {
    if (spanXMm / s <= availWMm && spanYMm / s <= availHMm) return s;
  }
  return candidates[candidates.length - 1];
}

function composeDetailSheet(def, model, stability = null, options = {}) {
  const { geom: g, params: p, bars, clashes } = model;

  // 翼壁詳細縮尺 & 支承座拡大縮尺を先に決定してタイトル欄に併記
  const wingSpanX = g.Lw > 0 ? g.ts + g.Lw + 200 : g.ts + 600;
  const wingSpanY = g.Lw > 0
    ? g.H - Math.max(g.tf, g.yWingRootBot - 450) + 200
    : g.Hp + Math.min(g.Hs * 0.55, 1800) + 200;
  const wingScale = chooseNiceScaleForBox(wingSpanX, wingSpanY, 98, 126, [20, 25, 30, 40, 50, 60]);

  const seatCutYMin = Math.max(g.tf + 150, g.yPedTop - 700 - 320);
  const seatSpanX = g.ts + 250;
  const seatSpanY = g.H + 180 - seatCutYMin;
  const seatScale = chooseNiceScaleForBox(seatSpanX, seatSpanY, 122, 122, [12, 15, 20, 25, 30]);

  const sb = new SheetBuilder(def, `1:${wingScale} / 1:${seatScale}`);
  drawSheetFrameAndTitleBlock(sb, model, options);

  // 中央縦セパレータ線 (x = 205.5)
  sb.line('FRAME', 205.5, 13.5, 205.5, 283.5, {
    lineType: 'CENTER',
    lineWidthMm: 0.13,
    colorRole: 'center',
  });

  // ==========================================================================
  // LEFT AREA (x=[14, 203], y=[14, 282]): 片持ち翼壁詳細図 or Lw=0 胸壁背面詳細図
  // ==========================================================================
  if (g.Lw > 0) {
    drawWingDetailArea(sb, model, wingScale);
  } else {
    drawNoWingParapetDetailArea(sb, model, wingScale);
  }

  // ==========================================================================
  // RIGHT AREA (x=[208, 408]): 支承座・胸壁隅角部 拡大詳細配筋図（断面＆平面）
  // ==========================================================================
  drawBearingSeatDetailArea(sb, model, seatScale, seatCutYMin, stability);

  return sb.build();
}

/** Sheet 3 左エリア（通常時 Lw > 0）：片持ち三角形翼壁 側面配筋詳細図・横断面図・W1変化筋寸法表 */
function drawWingDetailArea(sb, model, wingScale) {
  const { geom: g, params: p, bars } = model;
  const invW = 1 / wingScale;

  // セクション見出し (y = 276..282)
  sb.text(
    'TEXT',
    15.0,
    277.2,
    2.20,
    `片持ち三角形翼壁 配筋詳細図 (側面 S=1:${wingScale})`,
    `CANTILEVER TRIANGULAR WING WALL DETAIL (S=1:${wingScale})`,
    { align: 'left', valign: 'bottom', colorRole: 'accent', maxWidthMm: 186 }
  );
  sb.line('FRAME', 14.5, 276.2, 203.0, 276.2, { lineWidthMm: 0.25, colorRole: 'accent' });

  // ---- 1A. 翼壁側面配筋詳細図 (x=[16, 145], y=[105, 273]) ----
  const yCutBot = Math.max(g.tf, g.yWingRootBot - 450);
  const xMinM = g.xStemFront;
  const xMaxM = g.xStemBack + g.Lw;
  const drawW = (xMaxM - xMinM) * invW;
  const drawH = (g.H - yCutBot) * invW;

  const wx0 = r2(clamp(25 + (112 - drawW) * 0.35, 22, 136 - drawW));
  const wy0 = r2(clamp(116 + (142 - drawH) * 0.45, 114, 260 - drawH));
  const wU = (xm) => wx0 + (xm - xMinM) * invW;
  const wV = (ym) => wy0 + (ym - yCutBot) * invW;

  // 竪壁・胸壁切断面輪郭
  const stemPoly = [
    [wU(g.xStemFront), wV(yCutBot)],
    [wU(g.xStemFront), wV(g.ySeat)],
  ];
  if (g.haunchSize > 0) {
    stemPoly.push([wU(g.xParapetFront - g.haunchSize), wV(g.ySeat)]);
    stemPoly.push([wU(g.xParapetFront), wV(g.ySeat + g.haunchSize)]);
  } else {
    stemPoly.push([wU(g.xParapetFront), wV(g.ySeat)]);
  }
  stemPoly.push(
    [wU(g.xParapetFront), wV(g.H)],
    [wU(g.xStemBack), wV(g.H)],
    [wU(g.xStemBack), wV(yCutBot)]
  );
  sb.polyline('CONCRETE', stemPoly, { lineWidthMm: 0.25, colorRole: 'concrete' });
  sb.breakLine(wU(g.xStemFront) - 1.5, wV(yCutBot), wU(g.xStemBack) + 1.5, wV(yCutBot));

  // 片持ち三角形翼壁外形（強調実線）
  sb.polyline(
    'CONCRETE',
    [
      [wU(g.xStemBack), wV(g.yWingRootBot)],
      [wU(g.xStemBack + g.Lw), wV(g.yWingTipBot)],
      [wU(g.xStemBack + g.Lw), wV(g.H)],
      [wU(g.xStemBack), wV(g.H)],
      [wU(g.xStemBack), wV(g.yWingRootBot)],
    ],
    { lineWidthMm: 0.35, colorRole: 'concrete' }
  );

  // B-B 断面切断位置ライン
  const xSecBB = g.xStemBack + g.Lw * 0.38;
  const yBotAtBB = g.yWingRootBot + ((g.yWingTipBot - g.yWingRootBot) * 0.38);
  sb.line('CENTER', wU(xSecBB), wV(yBotAtBB) - 3.5, wU(xSecBB), wV(g.H) + 3.5, {
    lineType: 'CENTER',
    lineWidthMm: 0.13,
    colorRole: 'center',
  });
  sb.text('TEXT', wU(xSecBB), wV(g.H) + 4.0, 1.55, 'B', 'B', {
    align: 'center',
    valign: 'bottom',
    colorRole: 'accent',
  });
  sb.text('TEXT', wU(xSecBB), wV(yBotAtBB) - 6.2, 1.55, 'B', 'B', {
    align: 'center',
    valign: 'bottom',
    colorRole: 'accent',
  });

  // 竪壁背面主筋 S1a & 胸壁主筋 P1（クリップ描画）
  const s1Rep = bars.find((b) => b.mark === 'S1a');
  if (s1Rep) {
    const runs = clipPolylineToRect(
      s1Rep.pts.map(([x, y]) => [wU(x), wV(y)]),
      wx0 - 1,
      wy0,
      wU(xMaxM) + 1,
      wV(g.H) + 1
    );
    for (const r of runs) {
      sb.polyline('REBAR_MAIN', r, { lineWidthMm: 0.25, colorRole: 'stemBack' });
    }
  }
  const p1Rep = bars.find((b) => b.mark === 'P1');
  if (p1Rep) {
    const runs = clipPolylineToRect(
      p1Rep.pts.map(([x, y]) => [wU(x), wV(y)]),
      wx0 - 1,
      wy0,
      wU(xMaxM) + 1,
      wV(g.H) + 1
    );
    for (const r of runs) {
      sb.polyline('REBAR_SUB', r, { lineWidthMm: 0.25, colorRole: 'parapet' });
    }
  }

  // 左翼壁外面1列分の W1（高い順）と W2（付け根→先端順）を抽出して全本実長描画
  const w1All = bars.filter((b) => b.mark === 'W1');
  const w2All = bars.filter((b) => b.mark === 'W2');
  const minZW1 = w1All.length > 0 ? Math.min(...w1All.map((b) => b.pts[0][2])) : 0;
  const minZW2 = w2All.length > 0 ? Math.min(...w2All.map((b) => b.pts[0][2])) : 0;

  const w1OneFace = w1All
    .filter((b) => Math.abs(b.pts[0][2] - minZW1) < 1.0)
    .sort((a, b) => b.pts[1][1] - a.pts[1][1]);
  const w2OneFace = w2All
    .filter((b) => Math.abs(b.pts[0][2] - minZW2) < 1.0)
    .sort((a, b) => a.pts[0][0] - b.pts[0][0]);

  for (const b of w2OneFace) {
    sb.polyline(
      'REBAR_SUB',
      b.pts.map(([x, y]) => [wU(x), wV(y)]),
      { lineWidthMm: 0.18, colorRole: 'wing' }
    );
  }

  for (const b of w1OneFace) {
    const pts2d = b.pts.map(([x, y]) => [wU(x), wV(y)]);
    sb.polyline('REBAR_SUB', pts2d, { lineWidthMm: 0.35, colorRole: 'wing' });
  }

  // 上端・中段・最下段に段番ラベルを添える（翼壁コンクリート外縁および 400 寸法補助線と非交差配置）
  const xWingRootPaper = wU(g.xStemBack);
  const xWingTipPaper = wU(g.xStemBack + g.Lw);
  const yWingRootBotPaper = wV(g.yWingRootBot);
  const yWingTipBotPaper = wV(g.yWingTipBot);
  const yWingTopPaper = wV(g.H);
  const xSecBBPaper = wU(xSecBB);
  const yBotAtBBPaper = wV(yBotAtBB);
  const wingOuterEdgeX = (yP) => {
    if (yP >= yWingTipBotPaper) return xWingTipPaper;
    const spanY = Math.max(0.01, yWingTipBotPaper - yWingRootBotPaper);
    const t = clamp((yP - yWingRootBotPaper) / spanY, 0, 1);
    return xWingRootPaper + t * (xWingTipPaper - xWingRootPaper);
  };

  const hWingLbl = 1.35;
  const candidateIdxs = [];
  for (let idx = 0; idx < w1OneFace.length; idx++) {
    if (idx === 0 || idx === w1OneFace.length - 1 || idx % 2 === 0) {
      candidateIdxs.push(idx);
    }
  }
  const placedWingLabels = [];
  for (const idx of candidateIdxs) {
    const b = w1OneFace[idx];
    const tipY = wV(b.pts[b.pts.length - 1][1]);
    let yLbl = Math.min(tipY - 0.55, yWingTopPaper - hWingLbl - 0.50);
    // 先端 400 鉛直寸法の下補助線 (y = yWingTipBotPaper) を跨がないよう調整
    if (yLbl < yWingTipBotPaper + 0.45 && yLbl + hWingLbl > yWingTipBotPaper - 0.45) {
      yLbl = idx === 0
        ? yWingTipBotPaper + 0.45
        : yWingTipBotPaper - hWingLbl - 0.50;
    }
    const isLast = idx === w1OneFace.length - 1;
    if (placedWingLabels.length > 0) {
      const prev = placedWingLabels[placedWingLabels.length - 1];
      if (prev.yLbl - yLbl < hWingLbl + 0.65) {
        if (isLast && placedWingLabels.length > 1) {
          placedWingLabels.pop();
        } else if (!isLast) {
          continue;
        }
      }
    }
    const xEdgeMax = Math.max(wingOuterEdgeX(yLbl), wingOuterEdgeX(yLbl + hWingLbl));
    let xLbl = xEdgeMax + 1.6;
    // B-B 切断一点鎖線の下突出部および文字 "B" との接触・重なり回避
    if (
      xLbl < xSecBBPaper + 1.0 &&
      xLbl + 2.8 > xSecBBPaper - 0.9 &&
      yLbl <= yBotAtBBPaper + 0.4 &&
      yLbl + hWingLbl >= yBotAtBBPaper - 6.6
    ) {
      xLbl = Math.max(xLbl, xSecBBPaper + 1.1);
    }
    xLbl = Math.min(142.0, xLbl);
    placedWingLabels.push({ idx, xLbl, yLbl });
  }

  for (const item of placedWingLabels) {
    sb.text(
      'TEXT',
      item.xLbl,
      item.yLbl,
      hWingLbl,
      `#${item.idx + 1}`,
      `#${item.idx + 1}`,
      { align: 'left', valign: 'bottom', colorRole: 'wing', maxWidthMm: 8 }
    );
  }

  // 翼壁側面寸法線（先端縦端面 400mm 必須明示！）
  sb.dimHoriz(wU(g.xStemFront), wU(g.xStemBack), wV(g.H), wV(g.H) + 8.5, `ts=${g.ts}`, `ts=${g.ts}`, 1.60);
  sb.dimHoriz(wU(g.xStemBack), wU(g.xStemBack + g.Lw), wV(g.H), wV(g.H) + 8.5, `Lw = ${g.Lw}`, `Lw=${g.Lw}`, 1.65);

  // 定着長 Ld 寸法（最下段または竪壁域代表 W1）
  const stemBandW1 = w1OneFace.find((b) => b.pts[1][1] < g.ySeat - p.cover - 20) || w1OneFace[0];
  if (stemBandW1) {
    const ldMm = Math.round(g.xStemBack - stemBandW1.pts[1][0]);
    if (ldMm > 80) {
      sb.dimHoriz(
        wU(stemBandW1.pts[1][0]),
        wU(g.xStemBack),
        wV(yCutBot),
        wV(yCutBot) - 5.2,
        `Ld=${ldMm}`,
        `Ld=${ldMm}`,
        1.55
      );
    }
  }

  // 付け根高 & 先端縦端面 400mm 寸法
  const rootDepth = Math.round(g.H - g.yWingRootBot);
  sb.dimVert(wV(g.yWingRootBot), wV(g.H), wU(g.xStemFront), wU(g.xStemFront) - 5.5, `${rootDepth}`, `${rootDepth}`, 1.60);
  sb.dimVert(
    wV(g.yWingTipBot),
    wV(g.H),
    xWingTipPaper,
    Math.min(144.0, xWingTipPaper + 7.4),
    `${g.wingTipDepth}`,
    `${g.wingTipDepth}`,
    1.65
  );

  // ---- 1B. 右隣：翼壁 B-B 横断面図 (x=[150, 202], y=[105, 273]) ----
  const secScale = chooseNiceScaleForBox(g.tw + 200, (g.H - yBotAtBB) + 200, 30, 128, [15, 20, 25, 30]);
  const invSec = 1 / secScale;
  const twDraw = g.tw * invSec;
  const hBBDraw = (g.H - yBotAtBB) * invSec;
  const bx0 = r2(176 - twDraw * 0.5);
  const by0 = r2(clamp(120 + (136 - hBBDraw) * 0.5, 114, 256 - hBBDraw));

  sb.text(
    'TEXT',
    176,
    by0 + hBBDraw + 9.0,
    1.75,
    `B-B 横断面 (1:${secScale})`,
    `SEC B-B (1:${secScale})`,
    { align: 'center', valign: 'bottom', colorRole: 'accent', maxWidthMm: 48 }
  );

  sb.rect('CONCRETE', bx0, by0, twDraw, hBBDraw, { lineWidthMm: 0.35, colorRole: 'concrete' });
  const cDraw = p.cover * invSec;
  const xW2L = bx0 + cDraw;
  const xW2R = bx0 + twDraw - cDraw;
  const twoFace = xW2R - xW2L >= 1.2;

  if (twoFace) {
    sb.line('REBAR_SUB', xW2L, by0 + cDraw, xW2L, by0 + hBBDraw - cDraw, { lineWidthMm: 0.25, colorRole: 'wing' });
    sb.line('REBAR_SUB', xW2R, by0 + cDraw, xW2R, by0 + hBBDraw - cDraw, { lineWidthMm: 0.25, colorRole: 'wing' });
  } else {
    sb.line('REBAR_SUB', bx0 + twDraw * 0.5, by0 + cDraw, bx0 + twDraw * 0.5, by0 + hBBDraw - cDraw, { lineWidthMm: 0.25, colorRole: 'wing' });
  }

  // B-B 断面位置を通過する W1 の断面丸ドット
  for (const b of w1OneFace) {
    const yVal = b.pts[1][1];
    const xEnd = b.pts[2][0];
    if (xEnd >= xSecBB && yVal >= yBotAtBB) {
      const yd = by0 + (yVal - yBotAtBB) * invSec;
      if (twoFace) {
        sb.circle('REBAR_SUB', xW2L + 0.45, yd, 0.28, { lineWidthMm: 0.13, colorRole: 'wing', filled: true });
        sb.circle('REBAR_SUB', xW2R - 0.45, yd, 0.28, { lineWidthMm: 0.13, colorRole: 'wing', filled: true });
      } else {
        sb.circle('REBAR_SUB', bx0 + twDraw * 0.5, yd, 0.28, { lineWidthMm: 0.13, colorRole: 'wing', filled: true });
      }
    }
  }

  sb.dimHoriz(bx0, bx0 + twDraw, by0 + hBBDraw, by0 + hBBDraw + 4.2, `tw=${g.tw}`, `tw=${g.tw}`, 1.55);
  sb.text(
    'TEXT',
    176,
    by0 - 5.2,
    1.52,
    `純かぶり c=${p.cover}`,
    `Cover c=${p.cover}`,
    { align: 'center', valign: 'bottom', colorRole: 'muted', maxWidthMm: 48 }
  );
  sb.text(
    'TEXT',
    176,
    by0 - 9.2,
    1.52,
    `W1:D${p.wingDia} / W2:D${p.distDia}`,
    `W1:D${p.wingDia} / W2:D${p.distDia}`,
    { align: 'center', valign: 'bottom', colorRole: 'wing', maxWidthMm: 48 }
  );

  // ---- 1C. 下部ミニテーブル: 翼壁変化筋 W1 本数(段番)別 加工寸法表 (x=[14.5, 203], y=[14, 101]) ----
  const tx = 14.5;
  const ty = 14.0;
  const tw = 188.5;
  const thMax = 87.0;
  const titleH = 5.8;
  const hdrH = 5.0;
  const rows = w1OneFace;
  const displayRowsCount = Math.max(1, rows.length);
  const nFaceFactor = rows.length > 0 ? Math.round(w1All.length / rows.length) : 0;
  const rowH = Math.min(5.2, (thMax - titleH - hdrH) / displayRowsCount);
  const actualH = titleH + hdrH + displayRowsCount * rowH;
  const tableTop = ty + thMax;
  const tableBot = tableTop - actualH;

  sb.rect('TABLE', tx, tableBot, tw, actualH, { lineWidthMm: 0.25, colorRole: 'table' });
  const yAfterT = tableTop - titleH;
  sb.line('TABLE', tx, yAfterT, tx + tw, yAfterT, { lineWidthMm: 0.18, colorRole: 'table' });
  sb.text(
    'TEXT',
    tx + tw * 0.5,
    (yAfterT + tableTop) * 0.5,
    1.85,
    rows.length > 0
      ? `翼壁変化主筋 W1 (D${p.wingDia}) 段番別 加工寸法一覧表（全 ${w1All.length} 本 = ${rows.length} 段 × ${nFaceFactor} 面）`
      : `翼壁変化主筋 W1 加工寸法表（Lw=${g.Lw}mm：最小配筋長未満のため W1 省略）`,
    rows.length > 0
      ? `VARIABLE WING REBAR W1 (D${p.wingDia}) SCHEDULE BY TIER (TOTAL ${w1All.length} PCS)`
      : `WING REBAR W1 SCHEDULE (OMITTED FOR SHORT Lw=${g.Lw}mm)`,
    { align: 'center', valign: 'middle', colorRole: 'accent', maxWidthMm: tw - 4 }
  );

  // カラム (合計 188.5mm): 段番(16) | 配置高Y(26) | 定着部位(26) | フックa(26) | 水平長b(34) | 1本長L(34) | 本数(26.5)
  const cW = [16, 26, 26, 26, 34, 34, 26.5];
  const cX = [tx];
  for (const w of cW) cX.push(cX[cX.length - 1] + w);

  const yAfterH = yAfterT - hdrH;
  sb.line('TABLE', tx, yAfterH, tx + tw, yAfterH, { lineWidthMm: 0.13, colorRole: 'table' });
  for (let c = 1; c < cW.length; c++) {
    sb.line('TABLE', cX[c], rows.length > 0 ? tableBot : yAfterH, cX[c], yAfterT, { lineWidthMm: 0.13, colorRole: 'table' });
  }

  const hdrs = [
    ['段番', 'NO.'],
    ['高さ Y(mm)', 'ELEV Y'],
    ['定着域', 'ZONE'],
    ['フック a', 'HOOK a'],
    ['水平辺 b(mm)', 'HORIZ b'],
    ['1本長 L(mm)', 'LEN L'],
    ['計本数', 'QTY'],
  ];
  for (let c = 0; c < hdrs.length; c++) {
    sb.text('TEXT', (cX[c] + cX[c + 1]) * 0.5, (yAfterH + yAfterT) * 0.5, 1.50, hdrs[c][0], hdrs[c][1], {
      align: 'center',
      valign: 'middle',
      colorRole: 'muted',
      maxWidthMm: cW[c] - 1,
    });
  }

  if (rows.length === 0) {
    sb.text(
      'TEXT',
      tx + tw * 0.5,
      (tableBot + yAfterH) * 0.5,
      1.55,
      `※ 翼壁突出し長 Lw=${g.Lw}mm <= 2c+120mm のため翼壁主筋 W1 は配置されません`,
      `* Wing projection Lw=${g.Lw}mm <= 2c+120mm; W1 bars are not placed`,
      { align: 'center', valign: 'middle', colorRole: 'muted', maxWidthMm: tw - 6 }
    );
  }

  for (let i = 0; i < rows.length; i++) {
    const b = rows[i];
    const segs = barSegmentLengthsMm(b.pts);
    const yPos = Math.round(b.pts[1][1]);
    const inParapet = yPos > g.ySeat - p.cover;
    const rTop = yAfterH - i * rowH;
    const rBot = rTop - rowH;
    sb.line('TABLE', tx, rBot, tx + tw, rBot, { lineWidthMm: 0.13, colorRole: 'table' });
    const mid = (rTop + rBot) * 0.5;
    const fontH = Math.min(1.58, rowH * 0.58);

    sb.text('TEXT', (cX[0] + cX[1]) * 0.5, mid, fontH, `W1-${i + 1}`, `W1-${i + 1}`, {
      align: 'center',
      valign: 'middle',
      colorRole: 'wing',
      maxWidthMm: cW[0] - 1,
    });
    sb.text('TEXT', cX[2] - 2.0, mid, fontH, String(yPos), String(yPos), {
      align: 'right',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: cW[1] - 3,
    });
    sb.text(
      'TEXT',
      (cX[2] + cX[3]) * 0.5,
      mid,
      fontH,
      inParapet ? '胸壁内' : '竪壁内',
      inParapet ? 'Parapet' : 'Stem',
      { align: 'center', valign: 'middle', colorRole: 'muted', maxWidthMm: cW[2] - 2 }
    );
    sb.text('TEXT', cX[4] - 2.0, mid, fontH, String(segs[0]), String(segs[0]), {
      align: 'right',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: cW[3] - 3,
    });
    sb.text('TEXT', cX[5] - 2.0, mid, fontH, String(segs[1] || segs[0]), String(segs[1] || segs[0]), {
      align: 'right',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: cW[4] - 3,
    });
    sb.text('TEXT', cX[6] - 2.0, mid, fontH, b.lengthMm.toFixed(1), b.lengthMm.toFixed(1), {
      align: 'right',
      valign: 'middle',
      colorRole: 'accent',
      maxWidthMm: cW[5] - 3,
    });
    sb.text('TEXT', (cX[6] + cX[7]) * 0.5, mid, fontH, `${nFaceFactor}本`, `${nFaceFactor}`, {
      align: 'center',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: cW[6] - 2,
    });
  }
}

/** Sheet 3 左エリア（Lw === 0 時）：翼壁なし設定明示 ＋ 胸壁・竪壁上部背面詳細配筋図 */
function drawNoWingParapetDetailArea(sb, model, scale) {
  const { geom: g, params: p, bars } = model;
  const invS = 1 / scale;

  sb.text(
    'TEXT',
    15.0,
    277.2,
    2.15,
    '翼壁なし設定（Lw = 0mm）— 胸壁・竪壁背面 上部配筋詳細図',
    'NO WING WALL (Lw=0mm) - PARAPET & UPPER STEM BACK DETAIL',
    { align: 'left', valign: 'bottom', colorRole: 'accent', maxWidthMm: 186 }
  );
  sb.line('FRAME', 14.5, 276.2, 203.0, 276.2, { lineWidthMm: 0.25, colorRole: 'accent' });

  // 案内バナーボックス
  sb.rect('TABLE', 15.0, 258.0, 187.5, 14.5, { lineWidthMm: 0.25, colorRole: 'table' });
  sb.text(
    'TEXT',
    108.75,
    267.5,
    1.95,
    '【翼壁なし設定（Lw = 0 mm）】 左右片持ち翼壁および翼壁筋 (W1, W2) は配置されません',
    '[WINGLESS SETTING (Lw = 0 mm)] Cantilever wing walls & W1/W2 bars are omitted',
    { align: 'center', valign: 'middle', colorRole: 'accent', maxWidthMm: 182 }
  );
  sb.text(
    'TEXT',
    108.75,
    261.5,
    1.62,
    `胸壁背面通し主筋 S1a (D${p.mainDia}@${p.mainPitch * 2})・段落し筋 S1b・胸壁筋 P1/P1h/P2 の納まりを表示`,
    `Showing stem back full bar S1a, cutoff S1b, and parapet bars P1/P1h/P2 (S=1:${scale})`,
    { align: 'center', valign: 'middle', colorRole: 'muted', maxWidthMm: 182 }
  );

  // 胸壁・竪壁上部側面拡大図 (y=[92, 252])
  const yCut = Math.max(g.tf, Math.min(g.tf + g.Hs * p.cutoffRatio - 450, g.ySeat - 1200));
  const drawW = g.ts * invS;
  const drawH = (g.H - yCut) * invS;
  const ox = r2(clamp(108 - drawW * 0.5, 32, 160 - drawW));
  const oy = r2(clamp(100 + (142 - drawH) * 0.5, 96, 244 - drawH));
  const u = (xm) => ox + (xm - g.xStemFront) * invS;
  const v = (ym) => oy + (ym - yCut) * invS;

  const poly = [
    [u(g.xStemFront), v(yCut)],
    [u(g.xStemFront), v(g.ySeat)],
    [u(g.xParapetFront - g.haunchSize), v(g.ySeat)],
    [u(g.xParapetFront), v(g.ySeat + g.haunchSize)],
    [u(g.xParapetFront), v(g.H)],
    [u(g.xStemBack), v(g.H)],
    [u(g.xStemBack), v(yCut)],
  ];
  sb.polyline('CONCRETE', poly, { lineWidthMm: 0.35, colorRole: 'concrete' });
  sb.breakLine(u(g.xStemFront) - 2, v(yCut), u(g.xStemBack) + 2, v(yCut));

  const targetMarks = new Set(['S1a', 'S1b', 'S1c', 'S2', 'S3', 'P1', 'P1h', 'P2']);
  const seen = new Set();
  for (const b of bars) {
    if (!targetMarks.has(b.mark)) continue;
    const st = classifyBarStyle(b.mark, false);
    const p0 = b.pts[0];
    const p1 = b.pts[b.pts.length - 1];
    const isZ = b.pts.length === 2 && Math.abs(p1[0] - p0[0]) < 1 && Math.abs(p1[1] - p0[1]) < 1;
    if (isZ) {
      if (p0[1] < yCut) continue;
      const k = `D:${b.mark}:${Math.round(p0[0])}:${Math.round(p0[1])}`;
      if (seen.has(k)) continue;
      seen.add(k);
      sb.circle(st.layer, u(p0[0]), v(p0[1]), 0.28, { lineWidthMm: 0.13, colorRole: st.colorRole, filled: true });
      continue;
    }
    const k = `P:${b.mark}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const runs = clipPolylineToRect(
      b.pts.map(([x, y]) => [u(x), v(y)]),
      ox - 1,
      oy,
      ox + drawW + 1,
      oy + drawH + 1
    );
    for (const r of runs) {
      sb.polyline(st.layer, r, { lineWidthMm: st.lineWidthMm, colorRole: st.colorRole });
    }
  }

  sb.dimHoriz(u(g.xStemFront), u(g.xStemBack), v(yCut), v(yCut) - 6.0, `ts = ${g.ts}`, `ts=${g.ts}`);
  sb.dimHoriz(u(g.xParapetFront), u(g.xStemBack), v(g.H), v(g.H) + 5.5, `tp = ${g.tp}`, `tp=${g.tp}`);
  sb.dimVert(v(g.ySeat), v(g.H), u(g.xStemBack), u(g.xStemBack) + 6.5, `Hp = ${g.Hp}`, `Hp=${g.Hp}`);

  // 下部サマリ表 (y=[14, 82])
  sb.rect('TABLE', 15.0, 14.0, 187.5, 66.0, { lineWidthMm: 0.25, colorRole: 'table' });
  sb.line('TABLE', 15.0, 74.0, 202.5, 74.0, { lineWidthMm: 0.18, colorRole: 'table' });
  sb.text(
    'TEXT',
    108.75,
    77.0,
    1.85,
    '背面主鉄筋（通し・段落し）および胸壁配筋 諸元一覧',
    'STEM BACK & PARAPET REBAR SUMMARY (Lw=0)',
    { align: 'center', valign: 'middle', colorRole: 'accent', maxWidthMm: 182 }
  );
  const cutoffY = Math.min(g.ySeat - p.cover, Math.round(g.tf + g.Hs * p.cutoffRatio));
  const lines = [
    [`・竪壁背面通し筋 S1a: D${p.mainDia}@${p.mainPitch * 2} (胸壁天端 Y=${g.H - p.cover}mm 迄延ばし)`, `S1a Full: D${p.mainDia}@${p.mainPitch * 2} to Y=${g.H - p.cover}mm`],
    [`・竪壁背面段落筋 S1b: D${p.mainDia}@${p.mainPitch * 2} (段落し比 ${p.cutoffRatio.toFixed(2)} -> Y=${cutoffY}mm)`, `S1b Cutoff: D${p.mainDia}@${p.mainPitch * 2} at Y=${cutoffY}mm`],
    [`・胸壁主鉄筋 P1: D${Math.min(p.mainDia, 22)}@${p.mainPitch} / ハンチ斜め筋 P1h: 45度入隅補強`, `Parapet P1: D${Math.min(p.mainDia, 22)}@${p.mainPitch} / Haunch P1h: 45 deg`],
    [`・胸壁水平配力筋 P2: D${p.distDia}@${p.distPitch} (前後面配置)`, `Parapet Dist P2: D${p.distDia}@${p.distPitch}`],
    ['・左右側面端部かぶり: 純かぶり c 以上を確保して閉合帯鉄筋 S4a を配置', 'Side clear cover >= c with closed end ties S4a'],
  ];
  for (let i = 0; i < lines.length; i++) {
    sb.text('TEXT', 18.0, 67.5 - i * 11.2, 1.65, lines[i][0], lines[i][1], {
      align: 'left',
      valign: 'middle',
      colorRole: 'text',
      maxWidthMm: 180,
    });
  }
}

/** Sheet 3 右エリア：支承座・胸壁隅角部 拡大詳細配筋図（断面＆平面＋納まり照査ボックス） */
function drawBearingSeatDetailArea(sb, model, seatScale, seatCutYMin, stability = null) {
  const { geom: g, params: p, bars, clashes } = model;
  const safeStab = stability && stability.seatCheck ? stability : computeAbutmentStability(model, DEFAULT_STABILITY_PARAMS);
  const sc = safeStab.seatCheck;
  const invS = 1 / seatScale;

  // セクション見出し (x=[208, 406], y=[276..282])
  sb.text(
    'TEXT',
    209.5,
    277.2,
    2.15,
    `支承座・胸壁隅角部 拡大詳細配筋図 (断面 S=1:${seatScale})`,
    `BEARING SEAT & PARAPET CORNER ENLARGED DETAIL (S=1:${seatScale})`,
    { align: 'left', valign: 'bottom', colorRole: 'accent', maxWidthMm: 196 }
  );
  sb.line('FRAME', 208.5, 276.2, 406.5, 276.2, { lineWidthMm: 0.25, colorRole: 'accent' });

  // ---- 2A. 上部：支承座・胸壁隅角部 拡大側面断面図 (x=[209, 406], y=[118, 274]) ----
  const secW = g.ts * invS;
  const secH = (g.H + 130 - seatCutYMin) * invS;
  const sx0 = r2(clamp(234 + (118 - secW) * 0.35, 224, 356 - secW));
  const sy0 = r2(clamp(128 + (132 - secH) * 0.42, 125, 260 - secH));
  const u = (xm) => sx0 + (xm - g.xStemFront) * invS;
  const v = (ym) => sy0 + (ym - seatCutYMin) * invS;

  // 竪壁上部〜桁座〜ハンチ〜胸壁外形
  const concPts = [
    [u(g.xStemFront), v(seatCutYMin)],
    [u(g.xStemFront), v(g.ySeat)],
  ];
  if (g.haunchSize > 0) {
    concPts.push([u(g.xParapetFront - g.haunchSize), v(g.ySeat)]);
    concPts.push([u(g.xParapetFront), v(g.ySeat + g.haunchSize)]);
  } else {
    concPts.push([u(g.xParapetFront), v(g.ySeat)]);
  }
  concPts.push(
    [u(g.xParapetFront), v(g.H)],
    [u(g.xStemBack), v(g.H)],
    [u(g.xStemBack), v(seatCutYMin)]
  );
  sb.polyline('CONCRETE', concPts, { lineWidthMm: 0.35, colorRole: 'concrete' });
  sb.breakLine(u(g.xStemFront) - 2.0, v(seatCutYMin), u(g.xStemBack) + 2.0, v(seatCutYMin));
  sb.line('HIDDEN', u(g.xParapetFront), v(g.ySeat), u(g.xStemBack), v(g.ySeat), {
    lineType: 'DASHED',
    lineWidthMm: 0.13,
    colorRole: 'hidden',
  });

  // 支承台座ペデスタル
  const ped = g.pedestals[0];
  if (ped) {
    sb.rect(
      'CONCRETE',
      u(ped.cx - ped.lenX * 0.5),
      v(g.ySeat),
      ped.lenX * invS,
      ped.h * invS,
      { lineWidthMm: 0.35, colorRole: 'concrete' }
    );
  }

  // 該当領域の鉄筋・アンカー描画（クリッピング適用）
  const clipMinX = u(g.xStemFront) - 0.5;
  const clipMaxX = u(g.xStemBack) + 0.5;
  const clipMinY = v(seatCutYMin);
  const clipMaxY = v(g.H + 160);

  const detailMarks = new Set(['S1a', 'S1b', 'S1c', 'S2', 'S3', 'S4a', 'P1', 'P1h', 'P2', 'B1x', 'B1z', 'ANC']);
  const seen = new Set();
  for (const b of bars) {
    if (!detailMarks.has(b.mark)) continue;
    // ペデスタル1基目近傍を優先抽出
    if ((b.mark === 'B1x' || b.mark === 'B1z' || b.mark === 'ANC') && ped) {
      if (Math.abs(b.pts[0][2] - ped.cz) > ped.widZ * 0.65) continue;
    }

    const st = classifyBarStyle(b.mark, b.isAnchor);
    const p0 = b.pts[0];
    const pLast = b.pts[b.pts.length - 1];
    const isZRun =
      b.pts.length === 2 &&
      Math.abs(pLast[0] - p0[0]) < 1 &&
      Math.abs(pLast[1] - p0[1]) < 1 &&
      Math.abs(pLast[2] - p0[2]) > 30;

    if (isZRun) {
      if (p0[1] < seatCutYMin) continue;
      const k = `D:${b.mark}:${Math.round(p0[0])}:${Math.round(p0[1])}`;
      if (seen.has(k)) continue;
      seen.add(k);
      sb.circle(st.layer, u(p0[0]), v(p0[1]), Math.max(0.28, (b.dia * 0.55) * invS), {
        lineWidthMm: 0.18,
        colorRole: st.colorRole,
        filled: true,
      });
      continue;
    }

    if (b.mark === 'ANC') {
      const k = `ANC:${Math.round(p0[0])}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const ax = u(p0[0]);
      const ayBot = v(p0[1]);
      const ayTop = v(pLast[1]);
      const ayPed = v(g.yPedTop);
      // ボルト軸（太線）＋下端定着プレート＋上端ナット座金表現
      sb.line('ANCHOR', ax, ayBot, ax, ayTop, { lineWidthMm: 0.50, colorRole: 'anchor' });
      sb.line('ANCHOR', ax - 1.1, ayBot, ax + 1.1, ayBot, { lineWidthMm: 0.35, colorRole: 'anchor' });
      sb.rect('ANCHOR', ax - 0.9, ayPed, 1.8, Math.max(0.8, (ayTop - ayPed) * 0.38), {
        lineWidthMm: 0.25,
        colorRole: 'anchor',
      });
      continue;
    }

    const k = `P:${b.mark}:${b.pts.map((pt) => `${Math.round(pt[0])},${Math.round(pt[1])}`).join(';')}`;
    if (seen.has(k)) continue;
    seen.add(k);

    const runs = clipPolylineToRect(
      b.pts.map(([x, y]) => [u(x), v(y)]),
      clipMinX,
      clipMinY,
      clipMaxX,
      clipMaxY
    );
    for (const r of runs) {
      sb.polyline(st.layer, r, { lineWidthMm: st.lineWidthMm, colorRole: st.colorRole });
    }
  }

  // 支承座周辺の干渉マーカー描画
  const seatClashes = clashes.filter((c) => c.pointMm[1] >= seatCutYMin);
  for (const cl of seatClashes.slice(0, 8)) {
    sb.circle('CLASH', u(cl.pointMm[0]), v(cl.pointMm[1]), 1.6, {
      lineWidthMm: 0.25,
      colorRole: 'clash',
    });
  }

  // 拡大断面寸法線（桁座奥行＋有効桁かかり長SEを併記）
  sb.dimHoriz(
    u(g.xStemFront),
    u(g.xParapetFront),
    v(g.H),
    v(g.H) + 5.8,
    `桁座 ${g.seatDepth} (SE=${Math.round(sc.seActualMm)})`,
    `Seat ${g.seatDepth} (SE=${Math.round(sc.seActualMm)})`,
    1.54
  );
  sb.dimHoriz(u(g.xParapetFront), u(g.xStemBack), v(g.H), v(g.H) + 5.8, `tp=${g.tp}`, `tp=${g.tp}`, 1.58);
  sb.dimHoriz(u(g.xStemFront), u(g.xStemBack), v(seatCutYMin), v(seatCutYMin) - 5.5, `ts = ${g.ts}`, `ts=${g.ts}`, 1.62);
  sb.dimVert(v(g.ySeat), v(g.yPedTop), u(g.xStemFront), u(g.xStemFront) - 5.5, `${g.Hped}`, `${g.Hped}`, 1.55);
  sb.dimVert(v(g.ySeat), v(g.H), u(g.xStemBack), Math.min(372, u(g.xStemBack) + 5.5), `Hp=${g.Hp}`, `Hp=${g.Hp}`, 1.60);

  // 右側・左側整列引出注記（Hp鉛直寸法文字と一切交差しないよう P1/P1h は胸壁前面側へ引出）
  const rLeadX = Math.min(368, u(g.xStemBack) + 8.5);
  const rShelf = Math.max(18.0, 405.0 - rLeadX);

  sb.leader(
    u(g.xStemBack - p.cover),
    v(g.ySeat + g.Hp * 0.80),
    rLeadX,
    v(g.H) - 1.0,
    rShelf,
    `S1a D${p.mainDia} 上端定着`,
    `S1a D${p.mainDia} Top`,
    { colorRole: 'stemBack', textH: 1.52 }
  );

  // P1/P1h 引出線は胸壁前面側（左側の空きスペース）へ引き出し、右外側の Hp 寸法文字との交差を完全回避
  const kxParapet = u(g.xParapetFront) - 3.5;
  const kyParapet = clamp(
    v(g.ySeat + g.Hp * 0.66),
    v(g.yPedTop) + 13.5,
    v(g.H) - 4.5
  );
  const shelfParapet = -Math.min(34.0, Math.max(20.0, kxParapet - 210.5));
  sb.leader(
    u(g.xParapetFront + p.cover),
    v(g.ySeat + g.Hp * 0.54),
    kxParapet,
    kyParapet,
    shelfParapet,
    `P1/P1h D${Math.min(p.mainDia, 22)} / P2 D${p.distDia}`,
    `P1/P1h D${Math.min(p.mainDia, 22)} / P2`,
    { colorRole: 'parapet', textH: 1.52 }
  );
  if (ped) {
    const anc0 = ped.anchors[0];
    sb.leader(
      u(anc0.x),
      v(anc0.yBot + 140),
      rLeadX,
      v(anc0.yBot + 100),
      rShelf,
      'ANC M36 (埋700+出120)',
      'ANC M36 (Emb700+120)',
      { colorRole: 'anchor', textH: 1.52 }
    );
    sb.leader(
      u(ped.cx),
      v(g.yPedTop - p.cover),
      sx0 - 1.5,
      v(g.yPedTop + 130),
      -21.0,
      'B1x/B1z D16 格子筋',
      'B1x/B1z D16 Grid',
      { colorRole: 'bearing', textH: 1.48 }
    );
  }
  sb.leader(
    u(g.xStemFront + p.cover + 90),
    v(g.ySeat - p.cover),
    sx0 - 1.5,
    v(g.ySeat - 220),
    -21.0,
    `S2 D${p.mainDia} 桁座L定着`,
    `S2 D${p.mainDia} Seat Hook`,
    { colorRole: 'stemFront', textH: 1.48 }
  );

  // ---- 2B. 中下左：支承座 拡大平面配筋図 (1基拡大, x=[209, 335], y=[43, 114]) ----
  const pxBox = 209;
  const pyBox = 43;
  const pwBox = 126;
  const phBox = 71;
  sb.rect('TABLE', pxBox, pyBox, pwBox, phBox, { lineWidthMm: 0.18, colorRole: 'table' });

  if (ped) {
    const planScale = chooseNiceScaleForBox(ped.widZ + 450, ped.lenX + 350, 92, 44, [15, 20, 25]);
    const invP = 1 / planScale;
    sb.text(
      'TEXT',
      pxBox + pwBox * 0.5,
      pyBox + phBox - 4.8,
      1.75,
      `支承座 1基拡大平面配筋図 (${ped.id} / S=1:${planScale})`,
      `PEDESTAL ENLARGED PLAN (${ped.id} / S=1:${planScale})`,
      { align: 'center', valign: 'bottom', colorRole: 'accent', maxWidthMm: pwBox - 4 }
    );

    const pWDraw = ped.widZ * invP;
    const pLDraw = ped.lenX * invP;
    const pcx = pxBox + pwBox * 0.5;
    const pcy = pyBox + 31.0;
    const pu = (zm) => pcx + (zm - ped.cz) * invP;
    const pv = (xm) => pcy + (xm - ped.cx) * invP;

    sb.rect('CONCRETE', pcx - pWDraw * 0.5, pcy - pLDraw * 0.5, pWDraw, pLDraw, {
      lineWidthMm: 0.35,
      colorRole: 'concrete',
    });
    sb.line('CENTER', pcx, pcy - pLDraw * 0.5 - 2.5, pcx, pcy + pLDraw * 0.5 + 2.5, {
      lineType: 'CENTER',
      lineWidthMm: 0.13,
      colorRole: 'center',
    });
    sb.line('CENTER', pcx - pWDraw * 0.5 - 2.5, pcy, pcx + pWDraw * 0.5 + 2.5, pcy, {
      lineType: 'CENTER',
      lineWidthMm: 0.13,
      colorRole: 'center',
    });

    // B1x / B1z 格子筋 (1段目のみ投影して重複回避)
    const pSeen = new Set();
    for (const b of bars) {
      if (b.mark !== 'B1x' && b.mark !== 'B1z') continue;
      if (Math.abs(b.pts[0][2] - ped.cz) > ped.widZ * 0.6 && Math.abs(b.pts[1][2] - ped.cz) > ped.widZ * 0.6) continue;
      const pts2d = b.pts.map(([x, , z]) => [pu(z), pv(x)]);
      const k = `${b.mark}:${Math.round(pts2d[0][0] * 4)},${Math.round(pts2d[0][1] * 4)}`;
      if (pSeen.has(k)) continue;
      pSeen.add(k);
      sb.polyline('REBAR_SUB', pts2d, { lineWidthMm: 0.25, colorRole: 'bearing' });
    }

    // アンカー 4本二重丸シンボル
    for (const anc of ped.anchors) {
      const ax = pu(anc.z);
      const ay = pv(anc.x);
      sb.circle('ANCHOR', ax, ay, Math.max(0.55, 18 * invP), { lineWidthMm: 0.25, colorRole: 'anchor', filled: true });
      sb.circle('ANCHOR', ax, ay, Math.max(0.95, 32 * invP), { lineWidthMm: 0.18, colorRole: 'anchor' });
    }

    sb.dimHoriz(
      pcx - pWDraw * 0.5,
      pcx + pWDraw * 0.5,
      pcy - pLDraw * 0.5,
      pcy - pLDraw * 0.5 - 5.2,
      `widZ = ${ped.widZ}`,
      `widZ=${ped.widZ}`,
      1.55
    );
    sb.dimVert(
      pcy - pLDraw * 0.5,
      pcy + pLDraw * 0.5,
      pcx - pWDraw * 0.5,
      pcx - pWDraw * 0.5 - 5.2,
      `${ped.lenX}`,
      `${ped.lenX}`,
      1.55
    );
  }

  // ---- 2C. 中下右：支承座・隅角部 納まり照査・注記ボックス (x=[338, 408], y=[43, 114]) ----
  const nx = 338;
  const ny = 43;
  const nw = 70;
  const nh = 71;
  sb.rect('TABLE', nx, ny, nw, nh, { lineWidthMm: 0.25, colorRole: 'table' });
  sb.line('TABLE', nx, ny + nh - 6.0, nx + nw, ny + nh - 6.0, { lineWidthMm: 0.18, colorRole: 'table' });
  sb.text(
    'TEXT',
    nx + nw * 0.5,
    ny + nh - 3.0,
    1.70,
    '支承座・隅角部 照査注記',
    'BEARING SEAT NOTES',
    { align: 'center', valign: 'middle', colorRole: 'accent', maxWidthMm: nw - 3 }
  );

  const anchorClashCount = clashes.filter((c) => c.type === 'anchor').length;
  const boxLines = [
    [`支承基数: ${g.pedestals.length} 基`, `Pedestals: ${g.pedestals.length} sets`, 'text'],
    [`台座寸法: ${g.pedLenX}×${g.pedWidZ}×H${g.Hped}`, `Size: ${g.pedLenX}x${g.pedWidZ}x${g.Hped}`, 'text'],
    [`アンカー: M36×${g.pedestals.length * 4}本`, `Anchor: M36 x ${g.pedestals.length * 4} pcs`, 'anchor'],
    [`Z調整/ハンチ: ${p.anchorShiftZ >= 0 ? '+' : ''}${p.anchorShiftZ} / ${g.haunchSize}mm`, `Z:${p.anchorShiftZ} / Haunch:${g.haunchSize}mm`, 'text'],
    [
      `桁かかり SE: ${Math.round(sc.seActualMm)}/${Math.round(sc.seReqMm)}mm [${sc.seOk ? 'OK' : 'NG'}]`,
      `SE: ${Math.round(sc.seActualMm)}/${Math.round(sc.seReqMm)}mm [${sc.seOk ? 'OK' : 'NG'}]`,
      sc.seOk ? 'ok' : 'ng',
    ],
    [
      `支間L=${sc.spanL}m / 遊間g=${sc.girderGap}mm`,
      `Span L=${sc.spanL}m / Gap g=${sc.girderGap}mm`,
      'muted',
    ],
    [
      `台座縁端: 前${Math.round(sc.pedFrontEdgeMm)}/後${Math.round(sc.pedBackClearMm)}mm [${sc.edgeOk ? 'OK' : 'NG'}]`,
      `Edge: F${Math.round(sc.pedFrontEdgeMm)}/B${Math.round(sc.pedBackClearMm)} [${sc.edgeOk ? 'OK' : 'NG'}]`,
      sc.edgeOk ? 'ok' : 'ng',
    ],
    [
      anchorClashCount === 0 ? 'アンカー干渉: 0件 [OK]' : `アンカー干渉: ${anchorClashCount}件 [NG]`,
      anchorClashCount === 0 ? 'Anchor Clash: 0 [OK]' : `Anchor Clash: ${anchorClashCount} [NG]`,
      anchorClashCount === 0 ? 'ok' : 'ng',
    ],
  ];
  const stepY = (nh - 8.0) / boxLines.length;
  for (let i = 0; i < boxLines.length; i++) {
    const yPos = ny + nh - 6.8 - (i + 0.55) * stepY;
    sb.text('TEXT', nx + 2.0, yPos, 1.50, boxLines[i][0], boxLines[i][1], {
      align: 'left',
      valign: 'middle',
      colorRole: boxLines[i][2],
      maxWidthMm: nw - 4.0,
    });
  }

  // ---- 2D. 右下・表題欄左隣：配筋図記号ミニ凡例 (x=[209, 269], y=[12, 40]) ----
  const lx = 209;
  const ly = 12;
  const lw = 60;
  const lh = 28;
  sb.rect('TABLE', lx, ly, lw, lh, { lineWidthMm: 0.25, colorRole: 'table' });
  sb.line('TABLE', lx, ly + lh - 5.5, lx + lw, ly + lh - 5.5, { lineWidthMm: 0.18, colorRole: 'table' });
  sb.text('TEXT', lx + lw * 0.5, ly + lh - 2.75, 1.62, '図面記号・線種凡例', 'SYMBOL LEGEND', {
    align: 'center',
    valign: 'middle',
    colorRole: 'accent',
    maxWidthMm: lw - 3,
  });

  // 凡例1: 主鉄筋実線
  sb.line('REBAR_MAIN', lx + 3, ly + 18.2, lx + 14, ly + 18.2, { lineWidthMm: 0.35, colorRole: 'stemBack' });
  sb.text('TEXT', lx + 16, ly + 18.2, 1.48, '主鉄筋・定着筋', 'Main Rebar', {
    align: 'left',
    valign: 'middle',
    colorRole: 'text',
    maxWidthMm: lw - 18,
  });
  // 凡例2: 直交鉄筋断面ドット
  sb.circle('REBAR_DIST', lx + 6, ly + 12.6, 0.45, { lineWidthMm: 0.18, colorRole: 'dist', filled: true });
  sb.circle('REBAR_DIST', lx + 11, ly + 12.6, 0.45, { lineWidthMm: 0.18, colorRole: 'dist', filled: true });
  sb.text('TEXT', lx + 16, ly + 12.6, 1.48, '直交配力筋(断面)', 'Cross Rebar Dot', {
    align: 'left',
    valign: 'middle',
    colorRole: 'text',
    maxWidthMm: lw - 18,
  });
  // 凡例3: 支承アンカー / 中心線
  sb.circle('ANCHOR', lx + 8.5, ly + 6.8, 0.75, { lineWidthMm: 0.25, colorRole: 'anchor' });
  sb.text('TEXT', lx + 16, ly + 6.8, 1.48, 'アンカーボルト M36', 'Anchor M36', {
    align: 'left',
    valign: 'middle',
    colorRole: 'text',
    maxWidthMm: lw - 18,
  });
  sb.text('TEXT', lx + 3, ly + 2.0, 1.35, '※参考図(学習・概略検討用)', '*Study Reference Only', {
    align: 'left',
    valign: 'middle',
    colorRole: 'muted',
    maxWidthMm: lw - 5,
  });
}

// ============================================================================
// エクスポート 2 & 3: composeAbutmentSheet / composeAllAbutmentSheets
// ============================================================================

/**
 * 指定された sheetId ('general' | 'schedule' | 'detail') の A3横 SheetScene を生成する。
 * @param {'general'|'schedule'|'detail'} sheetId
 * @param {ReturnType<typeof generateAbutmentModel>} model
 * @param {ReturnType<typeof computeAbutmentStability>|null} [stability=null]
 */
export function composeAbutmentSheet(sheetId, model, stability = null, options = {}) {
  const safeModel = model && model.geom && model.bars && model.barList
    ? model
    : generateAbutmentModel(DEFAULT_PARAMS);

  const def = SHEET_DEFS.find((d) => d.id === sheetId) || SHEET_DEFS[0];
  switch (def.id) {
    case 'schedule':
      return composeScheduleSheet(def, safeModel, options);
    case 'detail':
      return composeDetailSheet(def, safeModel, stability, options);
    case 'general':
    default:
      return composeGeneralSheet(def, safeModel, stability, options);
  }
}

/**
 * 全3シート ('general', 'schedule', 'detail') の SheetScene 配列を一括生成する。
 * @param {ReturnType<typeof generateAbutmentModel>} model
 * @param {ReturnType<typeof computeAbutmentStability>|null} [stability=null]
 * @param {{ projectName?: string }} [options]
 */
export function composeAllAbutmentSheets(model, stability = null, options = {}) {
  const safeModel = model && model.geom && model.bars && model.barList
    ? model
    : generateAbutmentModel(DEFAULT_PARAMS);

  return SHEET_DEFS.map((def) => composeAbutmentSheet(def.id, safeModel, stability, options));
}
