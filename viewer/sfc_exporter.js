// ============================================================================
// ABUTMENT REBAR CAD — SXF Ver 3.1 Level 2 (.sfc / ISO-10303-21) 簡易エクスポータ
// ----------------------------------------------------------------------------
// ・SXF Ver 3.1 Level 2 フィーチャコメント形式 (.sfc) を外部依存ゼロで簡易出力
//   （独自レイヤ名・ASCII 注記限定の参考出力。実務の電子納品要件には非対応）。
// ・SCADEC / JACIC SXF Ver 3.1 技術仕様書を参考に基本構造を構成:
//   - HEADER: FILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');
//             FILE_NAME(...,'ABUTMENT_REBAR_CAD_SFC$$3.1',...)
//             FILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));
//   - フィーチャブロック: /*SXF\r\n#<id> = <feature>(...)\r\nSXF*/ （行末セミコロンなし）
//   - 意味文字列パラメータは \'...\'、数値・座標配列パラメータは '...' で記述
//   - 必須スタイル定義テーブルを作図要素より前に出力:
//     1) layer_feature (1..12)
//     2) pre_defined_colour_feature (既定義色コード 1..16 のうち使用色)
//     3) pre_defined_font_feature (continuous=1, dashed=2, chain=8)
//     4) width_feature (0.13=1, 0.18=2, 0.25=3, 0.35=4, 0.5=5)
//     5) text_font_feature (\'Gothic\' -> font_code = 1)
//     6) 作図フィーチャ群 (line / polyline / circle / arc / text_string)
//     7) drawing_sheet_feature (末尾1件: A3横 type=3 / 3枚連結自由用紙 type=9)
// ・純ASCII (CP932/Shift_JIS 互換バイト列) 出力により日本語環境での文字化けを回避。
// ============================================================================

import { A3_SHEET, SHEET_LAYERS, sanitizeAsciiText } from './sheet_composer.js';

/** SXF レイヤ定義順（インデックス + 1 がそのまま SXF layer_code 1..12 になる） */
export const SFC_LAYERS = Object.freeze([...SHEET_LAYERS]);

const LAYER_CODE_MAP = new Map(SFC_LAYERS.map((name, idx) => [name, idx + 1]));

/**
 * SXF 既定義色コード (1..16) 公式名称マッピング（SXF Ver 3.1 仕様書 §1-2-5）
 * 注: deeppink / lightgreen / lightblue / lightgray / darkgray はスペース・アンダースコアなし
 */
export const SFC_PREDEFINED_COLOR_NAMES = Object.freeze({
  1: 'black',
  2: 'red',
  3: 'green',
  4: 'blue',
  5: 'yellow',
  6: 'magenta',
  7: 'cyan',
  8: 'white',
  9: 'deeppink',
  10: 'brown',
  11: 'orange',
  12: 'lightgreen',
  13: 'lightblue',
  14: 'lavender',
  15: 'lightgray',
  16: 'darkgray',
});

/** 図面カラーロール → SXF 既定義色コード (1..16) */
export const SFC_COLOR_MAP = Object.freeze({
  frame: 1,
  concrete: 1,
  table: 1,
  text: 1,
  muted: 16,
  center: 16,
  hidden: 16,
  dim: 3,
  ok: 3,
  stirrup: 3,
  footMain: 4,
  stemBack: 2,
  ng: 2,
  clash: 2,
  stemBack2: 9,
  bearing: 9,
  stemFront: 11,
  wing: 11,
  dist: 7,
  accent: 4,
  parapet: 6,
  anchor: 10,
});

/**
 * SXF 既定義線種コード（SXF Ver 3.1 仕様書 §1-2-3）
 * 1: continuous (実線), 2: dashed (破線), 8: chain (一点鎖線)
 */
export const SFC_LINE_TYPE_MAP = Object.freeze({
  CONTINUOUS: 1,
  DASHED: 2,
  CENTER: 8,
});

export const SFC_PREDEFINED_LINE_TYPE_NAMES = Object.freeze({
  1: 'continuous',
  2: 'dashed',
  8: 'chain',
});

/** SXF 既定義線幅テーブル (コード 1..5 -> mm) */
export const SFC_PREDEFINED_WIDTHS = Object.freeze([
  { code: 1, mm: 0.13 },
  { code: 2, mm: 0.18 },
  { code: 3, mm: 0.25 },
  { code: 4, mm: 0.35 },
  { code: 5, mm: 0.5 },
]);

/** 既定義色テーブル宣言対象（SFC_COLOR_MAP で使用する固定コードを昇順で重複排除） */
export const SFC_DECLARED_COLOR_CODES = Object.freeze(
  Array.from(new Set(Object.values(SFC_COLOR_MAP))).sort((a, b) => a - b)
);

/** SXF 既定義線幅コード変換 (1:0.13, 2:0.18, 3:0.25, 4:0.35, 5:0.50 mm) */
export function resolveSfcLineWidthCode(widthMm) {
  const w = Number(widthMm);
  if (!Number.isFinite(w) || w <= 0.15) return 1;
  if (w <= 0.21) return 2;
  if (w <= 0.30) return 3;
  if (w <= 0.42) return 4;
  return 5;
}

export function resolveSfcLayerCode(layerName) {
  return LAYER_CODE_MAP.get(layerName) || 1;
}

export function resolveSfcColorCode(colorRole, layerName) {
  if (colorRole && SFC_COLOR_MAP[colorRole]) {
    return SFC_COLOR_MAP[colorRole];
  }
  if (layerName === 'REBAR_MAIN' || layerName === 'CLASH') return 2;
  if (layerName === 'REBAR_DIST') return 7;
  if (layerName === 'REBAR_SUB') return 6;
  if (layerName === 'ANCHOR') return 10;
  if (layerName === 'DIM') return 3;
  if (layerName === 'CENTER' || layerName === 'HIDDEN') return 16;
  return 1;
}

export function resolveSfcLineTypeCode(lineType) {
  return SFC_LINE_TYPE_MAP[lineType] || 1;
}

/**
 * SXF 有限小数文字列（クォートなし、小数桁3桁以内、指数表記・-0.0 完全禁止）
 */
function formatSfcRealRaw(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || Math.abs(n) < 1e-6) return '0.0';
  const fixed = n.toFixed(3);
  if (fixed === '-0.000' || fixed === '0.000') return '0.0';
  return fixed.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.000$/, '.0');
}

/**
 * SXF 数値パラメータ（実数）リテラル整形: '120.5', '0.0'
 */
function sfcReal(val) {
  return `'${formatSfcRealRaw(val)}'`;
}

/**
 * SXF 数値パラメータ（整数）リテラル整形: '1', '420'
 */
function sfcInt(val) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return "'0'";
  return `'${n}'`;
}

/**
 * SXF 角度パラメータ正規化: [0, 360) 範囲（360.0 に丸まる端数は 0.0 へ折り返し）
 */
function normalizeSfcAngleRaw(deg) {
  let a = Number(deg);
  if (!Number.isFinite(a)) a = 0;
  a = ((a % 360) + 360) % 360;
  const raw = formatSfcRealRaw(a);
  if (Number(raw) >= 360) return '0.0';
  return raw;
}

/**
 * SXF 意味文字列 (Semantic String, §1-1) 整形: \'...\'
 * ・純ASCII化（CP932 完全互換）、256バイト上限遵守、\ -> \\ エスケープ
 */
function sfcSemanticString(raw, fallback = ' ') {
  const ascii = sanitizeAsciiText(raw, fallback).slice(0, 256);
  const escaped = ascii.replace(/\\/g, '\\\\');
  return `\\'${escaped}\\'`;
}

/**
 * STEP HEADER 用文字列リテラル整形: '...'（\ -> \\, ' -> ''）
 */
function stepHeaderString(raw, fallback = '') {
  const ascii = sanitizeAsciiText(raw, fallback);
  const escaped = ascii.replace(/\\/g, '\\\\').replace(/'/g, "''");
  return `'${escaped}'`;
}

/**
 * 文字配置基準点コード b_pnt (1..9) 解決
 * 1:左下, 2:中下, 3:右下, 4:左中, 5:中中, 6:右中, 7:左上, 8:中上, 9:右上
 */
function resolveTextBasePoint(align = 'left', valign = 'bottom') {
  const col = align === 'center' ? 2 : align === 'right' ? 3 : 1;
  const row = valign === 'top' ? 2 : valign === 'middle' ? 1 : 0;
  return row * 3 + col;
}

// ============================================================================
// SFC インスタンスバッファビルダー（SXF Ver 3.1 Level 2 形式）
// ============================================================================

class SfcFeatureWriter {
  constructor() {
    this.nextId = 10;
    this.blocks = [];
  }

  addFeature(name, argsStr) {
    const id = this.nextId;
    this.nextId += 10;
    // SXF Ver 3.1 SFC 規約: フィーチャコメント内は末尾セミコロンなし
    this.blocks.push(`/*SXF\r\n#${id} = ${name}(${argsStr})\r\nSXF*/`);
    return id;
  }

  addLayer(name, visibleFlag = 1) {
    return this.addFeature(
      'layer_feature',
      `${sfcSemanticString(name, 'LAYER')},${sfcInt(visibleFlag ? 1 : 0)}`
    );
  }

  addPreDefinedColor(colorName) {
    return this.addFeature(
      'pre_defined_colour_feature',
      sfcSemanticString(colorName, 'black')
    );
  }

  addPreDefinedLineType(lineTypeName) {
    return this.addFeature(
      'pre_defined_font_feature',
      sfcSemanticString(lineTypeName, 'continuous')
    );
  }

  addWidth(widthMm) {
    return this.addFeature('width_feature', sfcReal(widthMm));
  }

  addFont(fontName = 'Gothic') {
    return this.addFeature('text_font_feature', sfcSemanticString(fontName, 'Gothic'));
  }

  /** SXF 必須テーブル定義一式を作図フィーチャより前に出力 */
  emitStandardTables() {
    // 1. レイヤテーブル (layer_code = 1..12)
    for (const layerName of SFC_LAYERS) {
      this.addLayer(layerName, 1);
    }
    // 2. 既定義色テーブル (固定コード 1..16 のうち使用色)
    for (const colorCode of SFC_DECLARED_COLOR_CODES) {
      this.addPreDefinedColor(SFC_PREDEFINED_COLOR_NAMES[colorCode]);
    }
    // 3. 既定義線種テーブル (continuous=1, dashed=2, chain=8)
    for (const code of [1, 2, 8]) {
      this.addPreDefinedLineType(SFC_PREDEFINED_LINE_TYPE_NAMES[code]);
    }
    // 4. 既定義線幅テーブル (0.13=1, 0.18=2, 0.25=3, 0.35=4, 0.5=5)
    for (const w of SFC_PREDEFINED_WIDTHS) {
      this.addWidth(w.mm);
    }
    // 5. 文字フォントテーブル (font_code = 1)
    this.addFont('Gothic');
  }

  addLine(layerCode, colorCode, typeCode, widthCode, x1, y1, x2, y2) {
    if (Math.hypot(x2 - x1, y2 - y1) < 0.015) return null;
    return this.addFeature(
      'line_feature',
      `${sfcInt(layerCode)},${sfcInt(colorCode)},${sfcInt(typeCode)},${sfcInt(widthCode)},${sfcReal(x1)},${sfcReal(y1)},${sfcReal(x2)},${sfcReal(y2)}`
    );
  }

  addPolyline(layerCode, colorCode, typeCode, widthCode, rawPts, closed = false) {
    if (!Array.isArray(rawPts) || rawPts.length < 2) return null;
    const pts = [];
    for (const p of rawPts) {
      const px = Number(p[0]);
      const py = Number(p[1]);
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(px - last[0], py - last[1]) >= 0.015) {
        pts.push([px, py]);
      }
    }
    if (closed && pts.length >= 3) {
      const first = pts[0];
      const last = pts[pts.length - 1];
      if (Math.hypot(first[0] - last[0], first[1] - last[1]) >= 0.015) {
        pts.push([first[0], first[1]]);
      }
    }
    if (pts.length < 2) return null;
    if (pts.length === 2) {
      return this.addLine(
        layerCode,
        colorCode,
        typeCode,
        widthCode,
        pts[0][0],
        pts[0][1],
        pts[1][0],
        pts[1][1]
      );
    }
    // SXF 規約: 座標配列は '(x1,x2,...)','(y1,y2,...)' の1文字列ずつ
    const xs = pts.map(([x]) => formatSfcRealRaw(x)).join(',');
    const ys = pts.map(([, y]) => formatSfcRealRaw(y)).join(',');
    return this.addFeature(
      'polyline_feature',
      `${sfcInt(layerCode)},${sfcInt(colorCode)},${sfcInt(typeCode)},${sfcInt(widthCode)},${sfcInt(pts.length)},'(${xs})','(${ys})'`
    );
  }

  addCircle(layerCode, colorCode, typeCode, widthCode, cx, cy, r, filled = false) {
    const rad = Number(r);
    if (!Number.isFinite(rad) || rad < 0.02) return null;
    const id = this.addFeature(
      'circle_feature',
      `${sfcInt(layerCode)},${sfcInt(colorCode)},${sfcInt(typeCode)},${sfcInt(widthCode)},${sfcReal(cx)},${sfcReal(cy)},${sfcReal(rad)}`
    );
    if (filled && rad >= 0.16) {
      // 鉄筋断面ドット視認性向上のための内円
      this.addFeature(
        'circle_feature',
        `${sfcInt(layerCode)},${sfcInt(colorCode)},'1',${sfcInt(widthCode)},${sfcReal(cx)},${sfcReal(cy)},${sfcReal(rad * 0.5)}`
      );
    }
    return id;
  }

  addArc(layerCode, colorCode, typeCode, widthCode, cx, cy, r, direction, startDeg, endDeg) {
    const rad = Number(r);
    if (!Number.isFinite(rad) || rad < 0.02) return null;
    const sRaw = normalizeSfcAngleRaw(startDeg);
    const eRaw = normalizeSfcAngleRaw(endDeg);
    const diff = Math.abs(Number(sRaw) - Number(eRaw));
    if (diff < 0.1 || Math.abs(diff - 360) < 0.1) {
      return this.addCircle(layerCode, colorCode, typeCode, widthCode, cx, cy, rad, false);
    }
    const dirCode = direction === 1 ? 1 : 0;
    return this.addFeature(
      'arc_feature',
      `${sfcInt(layerCode)},${sfcInt(colorCode)},${sfcInt(typeCode)},${sfcInt(widthCode)},${sfcReal(cx)},${sfcReal(cy)},${sfcReal(rad)},${sfcInt(dirCode)},'${sRaw}','${eRaw}'`
    );
  }

  addSolidTriangle(layerCode, colorCode, widthCode, triPts) {
    if (!Array.isArray(triPts) || triPts.length < 3) return;
    const [p0, p1, p2] = triPts;
    // 外周閉合ポリライン
    this.addPolyline(layerCode, colorCode, 1, widthCode, [p0, p1, p2], true);
    // 内部塗り線分（p0 から対辺 p1-p2 への扇状補間線3本）
    for (const t of [0.25, 0.5, 0.75]) {
      const mx = p1[0] + (p2[0] - p1[0]) * t;
      const my = p1[1] + (p2[1] - p1[1]) * t;
      this.addLine(layerCode, colorCode, 1, 1, p0[0], p0[1], mx, my);
    }
  }

  addText(layerCode, colorCode, fontCode, rawStr, x, y, heightMm, rotDeg, align, valign, maxWidthMm = null) {
    const clean = sanitizeAsciiText(rawStr, '').slice(0, 256);
    if (!clean) return null;
    const h = Math.max(0.5, Number(heightMm) || 1.8);
    // SXF 実装規約 §1-5: 半角文字は height * 0.5 が基準、文字幅余裕を見て 0.62 係数
    const naturalWidth = Math.max(h * 0.5, clean.length * h * 0.62);
    const totalWidth = maxWidthMm && Number.isFinite(maxWidthMm) && maxWidthMm > 0
      ? Math.min(naturalWidth, Number(maxWidthMm))
      : naturalWidth;
    const angRaw = normalizeSfcAngleRaw(rotDeg);
    const bPnt = resolveTextBasePoint(align, valign);

    return this.addFeature(
      'text_string_feature',
      `${sfcInt(layerCode)},${sfcInt(colorCode)},${sfcInt(fontCode)},${sfcSemanticString(clean)},${sfcReal(x)},${sfcReal(y)},${sfcReal(h)},${sfcReal(totalWidth)},'0.0','${angRaw}','0.0',${sfcInt(bPnt)},'1'`
    );
  }

  addDrawingSheet(sheetName, sheetTypeCode, orientCode, widthMm, heightMm) {
    const wInt = Math.max(1, Math.round(Number(widthMm) || 420));
    const hInt = Math.max(1, Math.round(Number(heightMm) || 297));
    return this.addFeature(
      'drawing_sheet_feature',
      `${sfcSemanticString(sheetName, 'SHEET')},${sfcInt(sheetTypeCode)},${sfcInt(orientCode)},${sfcInt(wInt)},${sfcInt(hInt)}`
    );
  }
}

/**
 * SheetScene 1枚分の全エンティティを SfcFeatureWriter に書き込む（X/Yオフセット対応）
 */
function emitSheetEntitiesToWriter(writer, sheetScene, offsetX = 0, offsetY = 0) {
  const entities = sheetScene?.entities || [];
  for (const ent of entities) {
    const layerCode = resolveSfcLayerCode(ent.layer);
    const colorCode = resolveSfcColorCode(ent.colorRole, ent.layer);
    const typeCode = resolveSfcLineTypeCode(ent.lineType);
    const widthCode = resolveSfcLineWidthCode(ent.lineWidthMm);

    switch (ent.type) {
      case 'line':
        writer.addLine(
          layerCode,
          colorCode,
          typeCode,
          widthCode,
          ent.x1 + offsetX,
          ent.y1 + offsetY,
          ent.x2 + offsetX,
          ent.y2 + offsetY
        );
        break;
      case 'polyline':
        writer.addPolyline(
          layerCode,
          colorCode,
          typeCode,
          widthCode,
          (ent.pts || []).map(([x, y]) => [x + offsetX, y + offsetY]),
          Boolean(ent.closed)
        );
        break;
      case 'circle':
        writer.addCircle(
          layerCode,
          colorCode,
          typeCode,
          widthCode,
          ent.cx + offsetX,
          ent.cy + offsetY,
          ent.r,
          Boolean(ent.filled)
        );
        break;
      case 'arc':
        writer.addArc(
          layerCode,
          colorCode,
          typeCode,
          widthCode,
          ent.cx + offsetX,
          ent.cy + offsetY,
          ent.r,
          ent.ccw === false ? 1 : 0,
          ent.startDeg,
          ent.endDeg
        );
        break;
      case 'solidTriangle':
        writer.addSolidTriangle(
          layerCode,
          colorCode,
          widthCode,
          (ent.pts || []).map(([x, y]) => [x + offsetX, y + offsetY])
        );
        break;
      case 'text':
        writer.addText(
          layerCode,
          colorCode,
          1, // Gothic font_code = 1
          ent.ascii ?? ent.textAscii ?? ent.text ?? '',
          ent.x + offsetX,
          ent.y + offsetY,
          ent.heightMm,
          ent.rotDeg || 0,
          ent.align || 'left',
          ent.valign || 'bottom',
          ent.maxWidthMm || null
        );
        break;
      default:
        break;
    }
  }
}

/** ISO-10303-21 / SCADEC Level 2 完全パッケージ文字列を構築 */
function buildIso10303SfcDocument(fileNameBase, writer) {
  const safeFile = sanitizeAsciiText(fileNameBase, 'abutment_sheet.sfc').replace(/['\\]/g, '_');
  const headerLines = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('SCADEC level2 feature_mode'),",
    "'2;1');",
    `FILE_NAME(${stepHeaderString(safeFile, 'abutment_sheet.sfc')},`,
    "'2026-01-01T00:00:00',",
    "('PERSONAL_STUDY_USER'),",
    "('PERSONAL_STUDY_REFERENCE'),",
    "'ABUTMENT_REBAR_CAD_SFC$$3.1',",
    "'ABUTMENT_REBAR_CAD_SFC_EXPORTER',",
    "'');",
    "FILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));",
    'ENDSEC;',
    'DATA;',
  ];
  const footerLines = [
    'ENDSEC;',
    'END-ISO-10303-21;',
  ];
  return (
    headerLines.join('\r\n') +
    '\r\n' +
    writer.blocks.join('\r\n') +
    '\r\n' +
    footerLines.join('\r\n') +
    '\r\n'
  );
}

// ============================================================================
// エクスポート関数群
// ============================================================================

/**
 * 単一 A3横 SheetScene (420 x 297 mm) を SXF Ver 3.1 Level 2 (.sfc) 文字列に変換する。
 * @param {ReturnType<import('./sheet_composer.js').composeAbutmentSheet>} sheetScene
 * @returns {string}
 */
export function exportSheetSFC(sheetScene) {
  const writer = new SfcFeatureWriter();

  // 1. 必須スタイル・レイヤ・フォント定義テーブル一式
  writer.emitStandardTables();

  // 2. 作図フィーチャ群
  emitSheetEntitiesToWriter(writer, sheetScene, 0, 0);

  // 3. 用紙フィーチャ (末尾1件: A3: size=3, 横置き: orient=1, 420x297mm)
  const sheetTitle = sanitizeAsciiText(
    sheetScene?.titleAscii || sheetScene?.id || 'ABUTMENT_REBAR_DRAWING',
    'ABUTMENT_REBAR_DRAWING'
  );
  writer.addDrawingSheet(
    sheetTitle,
    3,
    1,
    sheetScene?.widthMm || A3_SHEET.widthMm,
    sheetScene?.heightMm || A3_SHEET.heightMm
  );

  const idSlug = sanitizeAsciiText(sheetScene?.id || 'sheet', 'sheet').replace(/\s+/g, '_');
  return buildIso10303SfcDocument(`abutment_${idSlug}.sfc`, writer);
}

/**
 * 複数の A3 SheetScene を横一列（間隔 gapMm = 10mm → 3枚時 1280 x 297 mm）に連結配置し、
 * 自由サイズ用紙 (SXF Ver 3.1 自由用紙コード 9, 横 1) の単一 .sfc 文字列として出力する。
 * @param {Array<ReturnType<import('./sheet_composer.js').composeAbutmentSheet>>} sheets
 * @param {{ gapMm?: number, freeSizeCode?: number }} [options]
 * @returns {string}
 */
export function exportCombinedSheetsSFC(sheets, options = {}) {
  const list = Array.isArray(sheets) ? sheets.filter(Boolean) : [];
  if (list.length === 0) {
    throw new Error('exportCombinedSheetsSFC: sheets 配列が空です。');
  }
  if (list.length === 1) {
    return exportSheetSFC(list[0]);
  }

  const gapMm = Number.isFinite(options.gapMm) ? Number(options.gapMm) : 10;
  // SXF Ver 3.1 技術仕様書 §1-2-1: 9 = 自由サイズ (FREE)
  const freeSizeCode = Number.isInteger(options.freeSizeCode) ? options.freeSizeCode : 9;

  const writer = new SfcFeatureWriter();

  // 1. 必須スタイル・レイヤ・フォント定義テーブル一式
  writer.emitStandardTables();

  // 2. 各シートを横オフセット配置 (3枚・gap=10mm のとき X = 0, 430, 860 -> 幅 1280mm)
  let curX = 0;
  let maxHeight = A3_SHEET.heightMm;
  for (let i = 0; i < list.length; i++) {
    const sh = list[i];
    const w = Number(sh.widthMm) || A3_SHEET.widthMm;
    const h = Number(sh.heightMm) || A3_SHEET.heightMm;
    if (h > maxHeight) maxHeight = h;
    emitSheetEntitiesToWriter(writer, sh, curX, 0);
    curX += w + (i < list.length - 1 ? gapMm : 0);
  }

  // 3. 自由サイズ用紙フィーチャ (末尾1件: 1280 x 297 mm)
  writer.addDrawingSheet(
    'ABUTMENT_REBAR_ALL_3_SHEETS',
    freeSizeCode,
    1,
    Math.round(curX),
    Math.round(maxHeight)
  );

  return buildIso10303SfcDocument('abutment_all_sheets.sfc', writer);
}

/**
 * 全シート一括 SFC エクスポート（複数枚時は横連結 SFC を出力）
 * @param {Array<ReturnType<import('./sheet_composer.js').composeAbutmentSheet>>} sheets
 * @returns {string}
 */
export function exportAllSheetsSFC(sheets) {
  return exportCombinedSheetsSFC(sheets);
}
