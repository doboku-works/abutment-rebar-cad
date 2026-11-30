// ============================================================================
// ABUTMENT REBAR CAD — 2D図面3シート & SXF(.sfc) / DXF エクスポータ 自動検証スイート
// 実行方法: node tests/verify_sheets_sfc.mjs
// ============================================================================

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  DEFAULT_PARAMS,
  PRESETS,
  generateAbutmentModel,
} from '../viewer/rebar_engine.js';
import {
  DEFAULT_STABILITY_PARAMS,
  STABILITY_SCENARIO_PRESET,
  computeAbutmentStability,
} from '../viewer/stability_engine.js';
import {
  A3_SHEET,
  SHEET_DEFS,
  SHEET_LAYERS,
  extractBarBendingDetails,
  composeAbutmentSheet,
  composeAllAbutmentSheets,
} from '../viewer/sheet_composer.js';
import {
  SFC_LAYERS,
  exportSheetSFC,
  exportCombinedSheetsSFC,
  exportAllSheetsSFC,
} from '../viewer/sfc_exporter.js';
import {
  DXF_LAYERS,
  generateDxfString,
  generateCsvString,
  exportAbutmentDXF,
  exportBarListCSV,
  exportSheetDXF,
  exportAllSheetsDXF,
} from '../viewer/dxf_exporter.js';
import {
  SHEET_PALETTES,
  renderSheetToSvgString,
  buildSheetsPrintHtml,
} from '../viewer/sheet_renderer.js';
import {
  REPORT_SCOPED_CSS,
  renderCalculationReportBodyHtml,
  buildFullReportAndSheetsHtml,
} from '../viewer/report_generator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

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

/** オブジェクト内の全数値が有限（NaN / Infinity ゼロ）であることを再帰検証 */
function assertFiniteDeep(val, ctx = 'root') {
  if (typeof val === 'number') {
    assert.ok(Number.isFinite(val), `${ctx}: 非有限数値を検出 (${val})`);
    return;
  }
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      assertFiniteDeep(val[i], `${ctx}[${i}]`);
    }
    return;
  }
  if (val && typeof val === 'object') {
    for (const [k, v] of Object.entries(val)) {
      assertFiniteDeep(v, `${ctx}.${k}`);
    }
  }
}

/** テキストエンティティの紙面バウンディングボックス推定 [minX, minY, maxX, maxY] */
function estimateTextBounds(ent) {
  const txt = ent.textJa || ent.text || '';
  const units = Array.from(txt).reduce(
    (s, ch) => s + (ch.charCodeAt(0) > 0x7f ? 0.92 : 0.56),
    0
  );
  const rawW = Math.max(ent.heightMm * 0.6, units * ent.heightMm);
  const w = ent.maxWidthMm ? Math.min(rawW, ent.maxWidthMm) : rawW;
  const h = ent.heightMm;

  if (Math.abs(ent.rotDeg || 0) < 1) {
    let x0 = ent.x;
    if (ent.align === 'center') x0 = ent.x - w * 0.5;
    else if (ent.align === 'right') x0 = ent.x - w;

    let y0 = ent.y;
    if (ent.valign === 'middle') y0 = ent.y - h * 0.5;
    else if (ent.valign === 'top') y0 = ent.y - h;

    return [x0, y0, x0 + w, y0 + h];
  }

  // 90°回転テキスト
  const halfLen = w * 0.5;
  return [ent.x - h, ent.y - halfLen, ent.x + 0.2 * h, ent.y + halfLen];
}

// ============================================================================
// 独自 SXF Ver 3.1 Level 2 (.sfc) 厳密構文パーサ & バリデータ
// ============================================================================

/**
 * カンマ区切り引数リストを SXF 意味文字列 (\'...\') および
 * 通常文字列 ('...') クォート考慮でトップレベル分割
 */
function splitSfcTopArgs(argStr) {
  const args = [];
  let cur = '';
  let mode = 'none'; // 'none' | 'plain' | 'semantic'

  for (let i = 0; i < argStr.length; i++) {
    const ch = argStr[i];
    if (mode === 'semantic') {
      if (ch === '\\') {
        const next = argStr[i + 1];
        if (next === '\\') {
          cur += '\\\\';
          i++;
          continue;
        }
        if (next === "'") {
          cur += "\\'";
          i++;
          mode = 'none';
          continue;
        }
      }
      cur += ch;
      continue;
    }
    if (mode === 'plain') {
      cur += ch;
      if (ch === "'") {
        if (argStr[i + 1] === "'") {
          cur += "'";
          i++;
        } else {
          mode = 'none';
        }
      }
      continue;
    }
    if (ch === '\\' && argStr[i + 1] === "'") {
      mode = 'semantic';
      cur += "\\'";
      i++;
    } else if (ch === "'") {
      mode = 'plain';
      cur += ch;
    } else if (ch === ',') {
      args.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  assert.equal(mode, 'none', `SFC 未閉鎖文字列リテラル (mode=${mode}): "${argStr}"`);
  if (cur.trim().length > 0) args.push(cur.trim());
  return args;
}

function parseSfcQuotedReal(tok, ctx) {
  assert.ok(
    tok.startsWith("'") && tok.endsWith("'"),
    `${ctx}: SXF実数パラメータがクォート囲みでない (${tok})`
  );
  const inner = tok.slice(1, -1);
  assert.ok(/^-?\d+\.\d+$/.test(inner), `${ctx}: SXF実数形式不正 (${tok})`);
  const frac = inner.split('.')[1];
  assert.ok(frac.length <= 6, `${ctx}: SXF実数小数桁が6桁超過 (${tok})`);
  const v = Number(inner);
  assert.ok(Number.isFinite(v), `${ctx}: 非有限実数 (${tok})`);
  return v;
}

function parseSfcQuotedInt(tok, ctx) {
  assert.ok(
    tok.startsWith("'") && tok.endsWith("'"),
    `${ctx}: SXF整数パラメータがクォート囲みでない (${tok})`
  );
  const inner = tok.slice(1, -1);
  assert.ok(/^-?\d+$/.test(inner), `${ctx}: SXF整数形式不正 (${tok})`);
  return Number(inner);
}

function parseSfcSemanticString(tok, ctx) {
  assert.ok(
    tok.startsWith("\\'") && tok.endsWith("\\'") && tok.length >= 4,
    `${ctx}: SXF意味文字列リテラルが \\'...\\' 形式でない (${tok})`
  );
  const inner = tok.slice(2, -2);
  const unescaped = inner.replace(/\\\\/g, '\\');
  assert.ok(Buffer.byteLength(unescaped, 'ascii') <= 256, `${ctx}: 意味文字列が256バイト超過`);
  return unescaped;
}

function parseSfcQuotedCoordList(tok, ctx) {
  assert.ok(
    tok.startsWith("'(") && tok.endsWith(")'"),
    `${ctx}: SXF座標リストが '(x1,x2,...)' 形式でない (${tok})`
  );
  const inner = tok.slice(2, -2).trim();
  assert.ok(inner.length > 0, `${ctx}: 空の座標リスト`);
  return inner.split(',').map((s) => {
    const t = s.trim();
    assert.ok(/^-?\d+\.\d+$/.test(t), `${ctx}: 座標リスト内の実数不正 (${t})`);
    assert.ok(t.split('.')[1].length <= 6, `${ctx}: 座標リスト小数桁6桁超過 (${t})`);
    const v = Number(t);
    assert.ok(Number.isFinite(v), `${ctx}: 非有限座標 (${t})`);
    return v;
  });
}

const PREDEFINED_COLOR_CODE_BY_NAME = Object.freeze({
  black: 1,
  red: 2,
  green: 3,
  blue: 4,
  yellow: 5,
  magenta: 6,
  cyan: 7,
  white: 8,
  deeppink: 9,
  brown: 10,
  orange: 11,
  lightgreen: 12,
  lightblue: 13,
  lavender: 14,
  lightgray: 15,
  darkgray: 16,
});

const PREDEFINED_LINE_TYPE_CODE_BY_NAME = Object.freeze({
  continuous: 1,
  dashed: 2,
  'dashed spaced': 3,
  'long dashed dotted': 4,
  'long dashed double-dotted': 5,
  'long dashed triplicate-dotted': 6,
  dotted: 7,
  chain: 8,
  'chain double dash': 9,
});

const PREDEFINED_WIDTH_CODE_BY_MM = Object.freeze([
  [1, 0.13],
  [2, 0.18],
  [3, 0.25],
  [4, 0.35],
  [5, 0.5],
  [6, 0.7],
  [7, 1.0],
  [8, 1.4],
  [9, 2.0],
]);

function validateSfcDocument(sfcText, expectedWidth, expectedHeight, expectedSheetType, label) {
  // 1. 純ASCII・禁止トークン・パス非混入チェック
  assert.ok(!/[^\x0A\x0D\x20-\x7E]/.test(sfcText), `${label}: 非ASCII文字が混入しています`);
  assert.ok(!/NaN|Infinity|undefined/.test(sfcText), `${label}: NaN/Infinity/undefined が混入`);
  assert.ok(!/[A-Za-z]:\\|\/Users\/|\/home\//i.test(sfcText), `${label}: ローカル絶対パスが混入`);

  const trimmed = sfcText.trim();
  assert.ok(trimmed.startsWith('ISO-10303-21;'), `${label}: 先頭が ISO-10303-21; でない`);
  assert.ok(trimmed.endsWith('END-ISO-10303-21;'), `${label}: 末尾が END-ISO-10303-21; でない`);

  // 2. HEADER セクション検証（SCADEC 公式スペース区切り 'SCADEC level2 feature_mode' 厳密チェック）
  const headerMatch = sfcText.match(/HEADER;([\s\S]*?)ENDSEC;/);
  assert.ok(headerMatch, `${label}: HEADER セクションが見つかりません`);
  const headerBody = headerMatch[1];
  assert.ok(
    headerBody.includes("FILE_DESCRIPTION(('SCADEC level2 feature_mode')"),
    `${label}: SCADEC level2 feature_mode 未記述`
  );
  assert.ok(headerBody.includes("'2;1');"), `${label}: FILE_DESCRIPTION 実装レベル '2;1' 未記述`);
  assert.ok(headerBody.includes('FILE_NAME('), `${label}: FILE_NAME 未記述`);
  assert.ok(headerBody.includes('$$3.1'), `${label}: FILE_NAME バージョン宣言 $$3.1 未記述`);
  assert.ok(headerBody.includes("FILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));"), `${label}: FILE_SCHEMA 未記述`);

  // 3. DATA セクション & 全 /*SXF ... SXF*/ ブロック抽出（SXF規約: 末尾セミコロンなし）
  const dataMatch = sfcText.match(/DATA;\r?\n([\s\S]*?)\r?\nENDSEC;\r?\nEND-ISO-10303-21;/);
  assert.ok(dataMatch, `${label}: DATA セクション構造が不正`);
  const dataBody = dataMatch[1];

  const blockRegex = /\/\*SXF\r?\n#(\d+)\s*=\s*([a-z0-9_]+)\(([\s\S]*?)\)\r?\nSXF\*\//g;
  const features = [];
  let m;
  while ((m = blockRegex.exec(dataBody)) !== null) {
    features.push({
      id: Number(m[1]),
      name: m[2],
      rawArgs: m[3],
    });
  }

  // 余分なゴミ行・セミコロン誤混入がないことを確認
  const strippedRemains = dataBody.replace(blockRegex, '').trim();
  assert.equal(strippedRemains, '', `${label}: DATA セクション内に不正な記述残存: "${strippedRemains.slice(0, 80)}"`);
  assert.ok(features.length > 50, `${label}: フィーチャ数が少なすぎます (${features.length})`);

  // 4. インスタンス ID 昇順・重複なし検証
  const seenIds = new Set();
  let prevId = 0;
  for (const f of features) {
    assert.ok(f.id > prevId, `${label}: インスタンスIDが昇順でない (#${prevId} -> #${f.id})`);
    assert.ok(!seenIds.has(f.id), `${label}: インスタンスID重複 (#${f.id})`);
    seenIds.add(f.id);
    prevId = f.id;
  }

  // 5. テーブル事前定義 & 各フィーチャのパラメータ厳密検証
  let phase = 'tables'; // 'tables' -> 'geom' -> 'sheet'
  let layerCount = 0;
  let fontCount = 0;
  let geomCount = 0;
  let sheetFeatureCount = 0;
  const definedColorCodes = new Set();
  const definedLineTypeCodes = new Set();
  const definedWidthCodes = new Set();

  for (const f of features) {
    const args = splitSfcTopArgs(f.rawArgs);
    const ctx = `${label}#${f.id}(${f.name})`;

    if (f.name === 'layer_feature') {
      assert.equal(phase, 'tables', `${ctx}: layer_feature がテーブル定義ブロック外に出現`);
      assert.equal(args.length, 2, `${ctx}: 引数個数不正`);
      const lname = parseSfcSemanticString(args[0], ctx);
      const lflag = parseSfcQuotedInt(args[1], ctx);
      assert.ok(lname.length > 0);
      assert.ok(lflag === 0 || lflag === 1);
      layerCount++;
      continue;
    }

    if (f.name === 'pre_defined_colour_feature') {
      assert.equal(phase, 'tables', `${ctx}: pre_defined_colour_feature がテーブル定義ブロック外に出現`);
      assert.equal(args.length, 1, `${ctx}: 引数個数不正`);
      const cname = parseSfcSemanticString(args[0], ctx).toLowerCase();
      const ccode = PREDEFINED_COLOR_CODE_BY_NAME[cname];
      assert.ok(ccode, `${ctx}: 未規格の既定義色名 "${cname}"`);
      assert.ok(!definedColorCodes.has(ccode), `${ctx}: 既定義色コード重複 (${ccode})`);
      definedColorCodes.add(ccode);
      continue;
    }

    if (f.name === 'pre_defined_font_feature') {
      assert.equal(phase, 'tables', `${ctx}: pre_defined_font_feature がテーブル定義ブロック外に出現`);
      assert.equal(args.length, 1, `${ctx}: 引数個数不正`);
      const tname = parseSfcSemanticString(args[0], ctx).toLowerCase();
      const tcode = PREDEFINED_LINE_TYPE_CODE_BY_NAME[tname];
      assert.ok(tcode, `${ctx}: 未規格の既定義線種名 "${tname}"`);
      assert.ok(!definedLineTypeCodes.has(tcode), `${ctx}: 既定義線種コード重複 (${tcode})`);
      definedLineTypeCodes.add(tcode);
      continue;
    }

    if (f.name === 'width_feature') {
      assert.equal(phase, 'tables', `${ctx}: width_feature がテーブル定義ブロック外に出現`);
      assert.equal(args.length, 1, `${ctx}: 引数個数不正`);
      const wmm = parseSfcQuotedReal(args[0], ctx);
      const entry = PREDEFINED_WIDTH_CODE_BY_MM.find(([, v]) => Math.abs(v - wmm) < 1e-6);
      assert.ok(entry, `${ctx}: 未規格の既定義線幅 (${wmm})`);
      assert.ok(!definedWidthCodes.has(entry[0]), `${ctx}: 線幅コード重複 (${entry[0]})`);
      definedWidthCodes.add(entry[0]);
      continue;
    }

    if (f.name === 'text_font_feature') {
      assert.equal(phase, 'tables', `${ctx}: text_font_feature がテーブル定義ブロック外に出現`);
      assert.equal(args.length, 1, `${ctx}: 引数個数不正`);
      const fname = parseSfcSemanticString(args[0], ctx);
      assert.ok(fname.length > 0);
      fontCount++;
      continue;
    }

    if (f.name === 'drawing_sheet_feature') {
      assert.ok(phase === 'geom' || phase === 'tables', `${ctx}: drawing_sheet_feature の出現順不正`);
      phase = 'sheet';
      sheetFeatureCount++;
      assert.equal(args.length, 5, `${ctx}: 引数個数不正`);
      const sname = parseSfcSemanticString(args[0], ctx);
      const stype = parseSfcQuotedInt(args[1], ctx);
      const orient = parseSfcQuotedInt(args[2], ctx);
      const sw = parseSfcQuotedInt(args[3], ctx);
      const sh = parseSfcQuotedInt(args[4], ctx);
      assert.ok(sname.length > 0);
      assert.equal(stype, expectedSheetType, `${ctx}: 用紙種別コード不一致`);
      assert.ok(orient === 0 || orient === 1, `${ctx}: orient コード範囲外 (${orient})`);
      assert.equal(sw, expectedWidth, `${ctx}: 用紙幅不一致`);
      assert.equal(sh, expectedHeight, `${ctx}: 用紙高不一致`);
      continue;
    }

    // 作図フィーチャ群
    assert.ok(phase === 'tables' || phase === 'geom', `${ctx}: drawing_sheet_feature の後に要素が出現`);
    phase = 'geom';
    geomCount++;

    const checkCoord = (x, y) => {
      assert.ok(
        x >= -0.01 && x <= expectedWidth + 0.01 && y >= -0.01 && y <= expectedHeight + 0.01,
        `${ctx}: 座標 (${x}, ${y}) が用紙範囲 [0,${expectedWidth}]x[0,${expectedHeight}] 外`
      );
    };

    const checkCommonStyle = (lCode, cCode, tCode, wCode) => {
      assert.ok(lCode >= 1 && lCode <= layerCount, `${ctx}: layer_code 範囲外 (${lCode}/${layerCount})`);
      assert.ok(definedColorCodes.has(cCode), `${ctx}: 未定義の color_code を参照 (${cCode})`);
      assert.ok(definedLineTypeCodes.has(tCode), `${ctx}: 未定義の line_type_code を参照 (${tCode})`);
      assert.ok(definedWidthCodes.has(wCode), `${ctx}: 未定義の width_code を参照 (${wCode})`);
    };

    switch (f.name) {
      case 'line_feature': {
        assert.equal(args.length, 8, `${ctx}: 引数個数不正`);
        checkCommonStyle(
          parseSfcQuotedInt(args[0], ctx),
          parseSfcQuotedInt(args[1], ctx),
          parseSfcQuotedInt(args[2], ctx),
          parseSfcQuotedInt(args[3], ctx)
        );
        const x1 = parseSfcQuotedReal(args[4], ctx);
        const y1 = parseSfcQuotedReal(args[5], ctx);
        const x2 = parseSfcQuotedReal(args[6], ctx);
        const y2 = parseSfcQuotedReal(args[7], ctx);
        assert.ok(Math.hypot(x2 - x1, y2 - y1) >= 0.01, `${ctx}: 退化ゼロ長線分`);
        checkCoord(x1, y1);
        checkCoord(x2, y2);
        break;
      }
      case 'polyline_feature': {
        assert.equal(args.length, 7, `${ctx}: 引数個数不正`);
        checkCommonStyle(
          parseSfcQuotedInt(args[0], ctx),
          parseSfcQuotedInt(args[1], ctx),
          parseSfcQuotedInt(args[2], ctx),
          parseSfcQuotedInt(args[3], ctx)
        );
        const nPts = parseSfcQuotedInt(args[4], ctx);
        assert.ok(nPts >= 2, `${ctx}: 折線頂点数不足 (${nPts})`);
        const xs = parseSfcQuotedCoordList(args[5], ctx);
        const ys = parseSfcQuotedCoordList(args[6], ctx);
        assert.equal(xs.length, nPts, `${ctx}: X座標数と number 不一致`);
        assert.equal(ys.length, nPts, `${ctx}: Y座標数と number 不一致`);
        for (let i = 0; i < nPts; i++) checkCoord(xs[i], ys[i]);
        break;
      }
      case 'circle_feature': {
        assert.equal(args.length, 7, `${ctx}: 引数個数不正`);
        checkCommonStyle(
          parseSfcQuotedInt(args[0], ctx),
          parseSfcQuotedInt(args[1], ctx),
          parseSfcQuotedInt(args[2], ctx),
          parseSfcQuotedInt(args[3], ctx)
        );
        const cx = parseSfcQuotedReal(args[4], ctx);
        const cy = parseSfcQuotedReal(args[5], ctx);
        const rad = parseSfcQuotedReal(args[6], ctx);
        assert.ok(rad > 0, `${ctx}: 半径 <= 0`);
        checkCoord(cx - rad, cy - rad);
        checkCoord(cx + rad, cy + rad);
        break;
      }
      case 'arc_feature': {
        assert.equal(args.length, 10, `${ctx}: 引数個数不正`);
        checkCommonStyle(
          parseSfcQuotedInt(args[0], ctx),
          parseSfcQuotedInt(args[1], ctx),
          parseSfcQuotedInt(args[2], ctx),
          parseSfcQuotedInt(args[3], ctx)
        );
        const cx = parseSfcQuotedReal(args[4], ctx);
        const cy = parseSfcQuotedReal(args[5], ctx);
        const rad = parseSfcQuotedReal(args[6], ctx);
        const dir = parseSfcQuotedInt(args[7], ctx);
        const sAng = parseSfcQuotedReal(args[8], ctx);
        const eAng = parseSfcQuotedReal(args[9], ctx);
        assert.ok(rad > 0, `${ctx}: 半径 <= 0`);
        assert.ok(dir === 0 || dir === 1, `${ctx}: 円弧向きフラグ不正 (${dir})`);
        assert.ok(sAng >= 0 && sAng < 360 && eAng >= 0 && eAng < 360, `${ctx}: 円弧角度範囲外 (${sAng}, ${eAng})`);
        assert.ok(Math.abs(sAng - eAng) > 1e-6, `${ctx}: 円弧始終角同一 (${sAng})`);
        checkCoord(cx - rad, cy - rad);
        checkCoord(cx + rad, cy + rad);
        break;
      }
      case 'text_string_feature': {
        assert.equal(args.length, 13, `${ctx}: 引数個数不正`);
        const lCode = parseSfcQuotedInt(args[0], ctx);
        const cCode = parseSfcQuotedInt(args[1], ctx);
        const fCode = parseSfcQuotedInt(args[2], ctx);
        assert.ok(lCode >= 1 && lCode <= layerCount, `${ctx}: layer_code 範囲外`);
        assert.ok(definedColorCodes.has(cCode), `${ctx}: 未定義の color_code (${cCode})`);
        assert.ok(fCode >= 1 && fCode <= fontCount, `${ctx}: font_code 範囲外 (${fCode}/${fontCount})`);
        const txt = parseSfcSemanticString(args[3], ctx);
        assert.ok(txt.length > 0, `${ctx}: 空文字列テキスト`);
        const tx = parseSfcQuotedReal(args[4], ctx);
        const ty = parseSfcQuotedReal(args[5], ctx);
        const th = parseSfcQuotedReal(args[6], ctx);
        const tw = parseSfcQuotedReal(args[7], ctx);
        const spc = parseSfcQuotedReal(args[8], ctx);
        const ang = parseSfcQuotedReal(args[9], ctx);
        const slt = parseSfcQuotedReal(args[10], ctx);
        const bPnt = parseSfcQuotedInt(args[11], ctx);
        const direct = parseSfcQuotedInt(args[12], ctx);
        assert.ok(th > 0 && tw > 0 && spc >= 0 && ang >= 0 && ang < 360 && Math.abs(slt) <= 85);
        assert.ok(bPnt >= 1 && bPnt <= 9, `${ctx}: b_pnt 範囲外 (${bPnt})`);
        assert.ok(direct === 1 || direct === 2, `${ctx}: direct 範囲外 (${direct})`);
        checkCoord(tx, ty);
        break;
      }
      default:
        assert.fail(`${ctx}: 未知のSXFフィーチャ名 "${f.name}"`);
    }
  }

  assert.equal(layerCount, SFC_LAYERS.length, `${label}: レイヤ定義数不一致`);
  assert.ok(definedColorCodes.size >= 8, `${label}: 既定義色テーブル不足 (${definedColorCodes.size})`);
  assert.equal(definedLineTypeCodes.size, 3, `${label}: 既定義線種テーブル数不一致`);
  assert.equal(definedWidthCodes.size, 5, `${label}: 既定義線幅テーブル数不一致`);
  assert.equal(fontCount, 1, `${label}: フォント定義数不一致`);
  assert.equal(sheetFeatureCount, 1, `${label}: drawing_sheet_feature は厳密に1件必須`);
  assert.ok(geomCount > 80, `${label}: 作図フィーチャ数が少なすぎます (${geomCount})`);
}

/** DXF R12 構造・偶数行ペア・ASCII純粋性・定義済レイヤ検証 */
function validateR12Dxf(dxfText, expectedMaxX, expectedMaxY, label) {
  assert.ok(!/[^\x0A\x0D\x20-\x7E]/.test(dxfText), `${label}: 非ASCII文字混入`);
  assert.ok(!/NaN|Infinity|undefined/.test(dxfText), `${label}: NaN/Infinity/undefined 混入`);
  assert.ok(dxfText.endsWith('\r\n'), `${label}: CRLF 終端でない`);

  const lines = dxfText.slice(0, -2).split('\r\n');
  assert.equal(lines.length % 2, 0, `${label}: 行数が偶数ペアでない (${lines.length})`);

  const pairs = [];
  for (let i = 0; i < lines.length; i += 2) {
    assert.ok(/^-?\d+$/.test(lines[i].trim()), `${label}: 行${i + 1} が整数コードでない ("${lines[i]}")`);
    pairs.push([Number(lines[i].trim()), lines[i + 1]]);
  }
  assert.deepEqual(pairs[pairs.length - 1], [0, 'EOF'], `${label}: 末尾が 0/EOF でない`);

  const definedLayers = new Set();
  const usedLayers = new Set();
  let acadVer = null;
  let extMaxX = null;
  let extMaxY = null;
  let entCount = 0;

  for (let i = 0; i < pairs.length; i++) {
    const [c, v] = pairs[i];
    if (c === 9 && v === '$ACADVER') acadVer = pairs[i + 1]?.[1];
    if (c === 9 && v === '$EXTMAX') {
      extMaxX = Number(pairs[i + 1]?.[1]);
      extMaxY = Number(pairs[i + 2]?.[1]);
    }
    if (c === 0 && v === 'LAYER' && pairs[i + 1]?.[0] === 2) {
      definedLayers.add(pairs[i + 1][1]);
    }
    if (c === 0 && ['LINE', 'CIRCLE', 'ARC', 'SOLID', 'TEXT'].includes(v)) {
      entCount++;
      if (pairs[i + 1]?.[0] === 8) usedLayers.add(pairs[i + 1][1]);
    }
  }

  assert.equal(acadVer, 'AC1009', `${label}: $ACADVER が AC1009 でない`);
  assert.ok(Math.abs(extMaxX - expectedMaxX) < 0.01, `${label}: $EXTMAX.X 不一致 (${extMaxX} vs ${expectedMaxX})`);
  assert.ok(Math.abs(extMaxY - expectedMaxY) < 0.01, `${label}: $EXTMAX.Y 不一致 (${extMaxY} vs ${expectedMaxY})`);
  assert.ok(entCount > 80, `${label}: エンティティ数不足 (${entCount})`);
  for (const ul of usedLayers) {
    assert.ok(definedLayers.has(ul), `${label}: 未定義レイヤ "${ul}" を使用`);
  }
}

console.log('====================================================================');
console.log(' ABUTMENT REBAR CAD 3シート構成 & SXF(.sfc)/DXF 検証テストスイート');
console.log('====================================================================');

const TEST_SCENARIOS = [
  {
    name: '① 標準諸元 (standard)',
    cadParams: PRESETS.standard.params,
    stabParams: DEFAULT_STABILITY_PARAMS,
  },
  {
    name: '② アンカー干渉 (anchor_clash)',
    cadParams: PRESETS.anchor_clash.params,
    stabParams: DEFAULT_STABILITY_PARAMS,
  },
  {
    name: '③ 過密2段配筋・全19マーク (congested)',
    cadParams: PRESETS.congested.params,
    stabParams: DEFAULT_STABILITY_PARAMS,
  },
  {
    name: '④ 長大翼壁 (wing_dense)',
    cadParams: PRESETS.wing_dense.params,
    stabParams: DEFAULT_STABILITY_PARAMS,
  },
  {
    name: '④b 翼壁なし設定 (Lw=0)',
    cadParams: { ...DEFAULT_PARAMS, Lw: 0 },
    stabParams: DEFAULT_STABILITY_PARAMS,
  },
  {
    name: '⑤ 塩害環境・かぶり不足 (salt_cover)',
    cadParams: PRESETS.salt_cover.params,
    stabParams: DEFAULT_STABILITY_PARAMS,
  },
  {
    name: '⑥ 地震時L1 NG検証 (seismic_ng)',
    cadParams: STABILITY_SCENARIO_PRESET.cadParams,
    stabParams: STABILITY_SCENARIO_PRESET.stabParams,
  },
  {
    name: '⑦ 3基支承・広幅員橋台 (nBearings=3, W=11000)',
    cadParams: { ...DEFAULT_PARAMS, W: 11000, nBearings: 3, Lw: 3200 },
    stabParams: { ...DEFAULT_STABILITY_PARAMS, loadCase: 'seismic', kh: 0.22 },
  },
  {
    name: '⑧ 最小境界橋台 (min bounds, stability=null)',
    cadParams: {
      W: 5000, Bf: 3200, Btoe: 600, tf: 800, ts: 900, Hs: 2400, Hp: 1000,
      tp: 350, Lw: 0, tw: 300, cover: 120, mainDia: 32, mainLayers: 2, nBearings: 3,
    },
    stabParams: null,
  },
  {
    name: '⑨ 最大境界橋台 (max bounds)',
    cadParams: {
      W: 12000, Bf: 6500, Btoe: 2200, tf: 1800, ts: 2200, Hs: 6000, Hp: 2600,
      tp: 800, Lw: 4000, tw: 700, cover: 50, mainDia: 19, mainLayers: 2, nBearings: 3,
    },
    stabParams: { ...DEFAULT_STABILITY_PARAMS, loadCase: 'seismic', kh: 0.25 },
  },
];

// ----------------------------------------------------------------------------
// 1. 全プリセットでの composeAllAbutmentSheets 生成・有限数値・メタ契約検証
// ----------------------------------------------------------------------------
test('1. 全プリセット（標準/地震NG/塩害/翼壁なしLw=0/過密2段/極端境界）で3シート正常生成・NaNゼロ・免責明記', () => {
  assert.equal(SHEET_DEFS.length, 3);
  assert.deepEqual(
    SHEET_DEFS.map((d) => d.id),
    ['general', 'schedule', 'detail']
  );

  for (const sc of TEST_SCENARIOS) {
    const model = generateAbutmentModel(sc.cadParams);
    const stab = sc.stabParams ? computeAbutmentStability(model, sc.stabParams) : null;
    const sheets = composeAllAbutmentSheets(model, stab);

    assert.equal(sheets.length, 3, `${sc.name}: 3シート生成されること`);
    assertFiniteDeep(sheets, sc.name);

    sheets.forEach((sh, idx) => {
      assert.equal(sh.id, SHEET_DEFS[idx].id);
      assert.equal(sh.sheetNo, SHEET_DEFS[idx].sheetNo);
      assert.equal(sh.widthMm, 420);
      assert.equal(sh.heightMm, 297);
      assert.ok(typeof sh.scaleLabel === 'string' && sh.scaleLabel.length > 0);
      assert.ok(sh.entities.length > 80, `${sc.name} [${sh.id}]: エンティティ数不足 (${sh.entities.length})`);

      // テキスト契約チェック（日本語 text/textJa & 純ASCII ascii/textAscii + 学習用明記）
      const texts = sh.entities.filter((e) => e.type === 'text');
      assert.ok(texts.length >= 20, `${sc.name} [${sh.id}]: テキスト要素不足`);
      for (const t of texts) {
        assert.ok(typeof t.textJa === 'string' && t.textJa.length > 0);
        assert.ok(typeof t.textAscii === 'string' && t.textAscii.length > 0);
        assert.equal(t.text, t.textJa);
        assert.equal(t.ascii, t.textAscii);
        assert.ok(!/[^\x20-\x7E]/.test(t.textAscii), `${sc.name} [${sh.id}]: textAscii に非ASCII混入 "${t.textAscii}"`);
      }
      assert.ok(
        texts.some((t) => t.textJa.includes('学習') && t.textJa.includes('概略検討')),
        `${sc.name} [${sh.id}]: 表題欄に学習・概略検討用参考図の明記があること`
      );
    });

    // Lw=0 のときは Sheet 3 に「翼壁なし設定」テキストが出力されていること
    if (sc.cadParams.Lw === 0) {
      const detailTexts = sheets[2].entities.filter((e) => e.type === 'text').map((t) => t.textJa);
      assert.ok(
        detailTexts.some((s) => s.includes('翼壁なし設定') && s.includes('Lw = 0')),
        'Lw=0 時に Sheet 3 に翼壁なし設定の明記があること'
      );
    }
  }
});

// ----------------------------------------------------------------------------
// 2. 全シートの全エンティティ枠内完全収容（はみ出し0件）＆ 文字重なりゼロ検証
// ----------------------------------------------------------------------------
test('2. 全プリセット全シートの全エンティティが A3 図面枠 [9.5, 410.5]×[9.5, 287.5] 内に100%収容・文字重なり0件', () => {
  const validLayerSet = new Set(SHEET_LAYERS);

  for (const sc of TEST_SCENARIOS) {
    const model = generateAbutmentModel(sc.cadParams);
    const stab = sc.stabParams ? computeAbutmentStability(model, sc.stabParams) : null;
    const sheets = composeAllAbutmentSheets(model, stab);

    for (const sh of sheets) {
      const ctx = `${sc.name}[${sh.id}]`;
      const textBoxes = [];

      for (const ent of sh.entities) {
        assert.ok(validLayerSet.has(ent.layer), `${ctx}: 不正レイヤ "${ent.layer}"`);
        const isFrame = ent.layer === 'FRAME';
        const minX = isFrame ? 9.5 : 11.8;
        const maxX = isFrame ? 410.5 : 408.2;
        const minY = isFrame ? 9.5 : 11.8;
        const maxY = isFrame ? 287.5 : 285.2;

        const checkPt = (x, y, tag) => {
          assert.ok(
            x >= minX && x <= maxX && y >= minY && y <= maxY,
            `${ctx} ${ent.type}(${tag}): 座標 (${x}, ${y}) が枠 [${minX},${maxX}]x[${minY},${maxY}] からはみ出し`
          );
        };

        switch (ent.type) {
          case 'line':
            checkPt(ent.x1, ent.y1, 'p1');
            checkPt(ent.x2, ent.y2, 'p2');
            break;
          case 'polyline':
          case 'solidTriangle':
            for (const [px, py] of ent.pts) checkPt(px, py, 'pt');
            break;
          case 'circle':
          case 'arc':
            checkPt(ent.cx - ent.r, ent.cy - ent.r, 'cMin');
            checkPt(ent.cx + ent.r, ent.cy + ent.r, 'cMax');
            break;
          case 'text': {
            checkPt(ent.x, ent.y, 'anchor');
            const [bx0, by0, bx1, by1] = estimateTextBounds(ent);
            assert.ok(
              bx0 >= 11.2 && bx1 <= 408.8 && by0 >= 11.2 && by1 <= 285.8,
              `${ctx} text "${ent.textJa}" のBBox [${bx0.toFixed(1)},${by0.toFixed(1)}..${bx1.toFixed(1)},${by1.toFixed(1)}] が内枠外へはみ出し`
            );
            textBoxes.push({ ent, box: [bx0, by0, bx1, by1] });
            break;
          }
          default:
            assert.fail(`${ctx}: 未知のエンティティ種別 ${ent.type}`);
        }
      }

      // 90°回転文字・水平文字の全ペアについて重なりゼロを厳密検証
      for (let i = 0; i < textBoxes.length; i++) {
        const a = textBoxes[i];
        const [ax0, ay0, ax1, ay1] = a.box;
        for (let j = i + 1; j < textBoxes.length; j++) {
          const b = textBoxes[j];
          const [bx0, by0, bx1, by1] = b.box;
          const overlapX = Math.min(ax1, bx1) - Math.max(ax0, bx0);
          const overlapY = Math.min(ay1, by1) - Math.max(ay0, by0);
          assert.ok(
            !(overlapX > 0.45 && overlapY > 0.45),
            `${ctx}: 文字重なり検出 "${a.ent.textJa}" (${ax0.toFixed(1)},${ay0.toFixed(1)}-${ax1.toFixed(1)},${ay1.toFixed(1)}) vs "${b.ent.textJa}" (${bx0.toFixed(1)},${by0.toFixed(1)}-${bx1.toFixed(1)},${by1.toFixed(1)})`
          );
        }
      }
    }
  }
});

// ----------------------------------------------------------------------------
// 3. extractBarBendingDetails の 1対1 整合・セグメント > 0・W1 変化筋検出検証
// ----------------------------------------------------------------------------
test('3. extractBarBendingDetails: 全 barList と1対1対応・全区間長 > 0・W1 変化筋検出検証', () => {
  for (const sc of TEST_SCENARIOS) {
    const model = generateAbutmentModel(sc.cadParams);
    const details = extractBarBendingDetails(model);

    assert.equal(details.length, model.barList.length, `${sc.name}: barList と件数完全一致`);
    for (let i = 0; i < details.length; i++) {
      const d = details[i];
      const row = model.barList[i];
      assert.equal(d.mark, row.mark);
      assert.equal(d.count, row.count);
      assert.equal(d.dia, row.dia);
      assert.equal(d.isAnchor, row.isAnchor);
      assert.ok(d.segments.length >= 1, `${d.mark}: segments 空`);
      for (const segLen of d.segments) {
        assert.ok(Number.isFinite(segLen) && segLen > 0, `${d.mark}: セグメント長 <= 0 (${segLen})`);
      }
      assert.ok(d.sketchPts2d.length >= 2, `${d.mark}: sketchPts2d 頂点不足`);
      assert.ok(d.legLabels.length >= 1, `${d.mark}: legLabels 空`);
      for (const lbl of d.legLabels) {
        assert.ok(/^[a-z]=\d+(~\d+)?$/.test(lbl), `${d.mark}: legLabel 形式不正 "${lbl}"`);
      }
      assert.ok(d.minLenMm <= d.maxLenMm + 0.1, `${d.mark}: minLenMm > maxLenMm`);
    }

    if (model.geom.Lw > 0) {
      const w1 = details.find((d) => d.mark === 'W1');
      assert.ok(w1, `${sc.name}: Lw > 0 で W1 が存在すること`);
      assert.equal(w1.isVariable, true, `${sc.name}: W1 が isVariable === true であること`);
      assert.ok(w1.minLenMm < w1.maxLenMm, `${sc.name}: W1 の minLenMm < maxLenMm (${w1.minLenMm} < ${w1.maxLenMm})`);
      assert.ok(w1.legLabels.some((l) => l.includes('~')), `${sc.name}: W1 の legLabels に min~max 表記が含まれること`);
    } else {
      assert.ok(!details.some((d) => d.mark === 'W1'), 'Lw === 0 時は W1 が存在しないこと');
    }
  }
});

// ----------------------------------------------------------------------------
// 4. SXF Ver 3.1 Level 2 (.sfc) 単一シート & 3枚連結シート 厳密構文検証
// ----------------------------------------------------------------------------
test('4. exportSheetSFC (全3シート) & exportCombinedSheetsSFC: SXF Level 2 Ver 3.1 厳密構文バリデータ検証', () => {
  for (const sc of TEST_SCENARIOS) {
    const model = generateAbutmentModel(sc.cadParams);
    const stab = sc.stabParams ? computeAbutmentStability(model, sc.stabParams) : null;
    const sheets = composeAllAbutmentSheets(model, stab);

    // 各単一 A3 シート検証 (type=3: A3, 420x297)
    for (const sh of sheets) {
      const sfc = exportSheetSFC(sh);
      validateSfcDocument(sfc, 420, 297, 3, `${sc.name}/SFC:${sh.id}`);
    }

    // 3枚横連結自由用紙 SFC 検証 (type=9: FREE, 1280x297)
    const combinedSfc = exportCombinedSheetsSFC(sheets);
    validateSfcDocument(combinedSfc, 1280, 297, 9, `${sc.name}/SFC:combined`);

    const allAliasSfc = exportAllSheetsSFC(sheets);
    assert.equal(allAliasSfc, combinedSfc);
  }
});

// ----------------------------------------------------------------------------
// 5. DXF R12 (AC1009) 単一シート / 3枚横並び / 既存後方互換検証
// ----------------------------------------------------------------------------
test('5. exportSheetDXF / exportAllSheetsDXF (X=0,450,900) 構文検証 & 既存 DXF/CSV 後方互換検証', () => {
  assert.equal(DXF_LAYERS.length, 12, '既存 DXF_LAYERS は12レイヤー厳守');

  for (const sc of TEST_SCENARIOS) {
    const model = generateAbutmentModel(sc.cadParams);
    const stab = sc.stabParams ? computeAbutmentStability(model, sc.stabParams) : null;
    const sheets = composeAllAbutmentSheets(model, stab);

    for (const sh of sheets) {
      const dxf = exportSheetDXF(sh);
      validateR12Dxf(dxf, 420, 297, `${sc.name}/DXF:${sh.id}`);
    }

    // 3枚横並び DXF (X = 0, 450, 900 -> 900 + 420 = 1320 x 297)
    const allDxf = exportAllSheetsDXF(sheets);
    validateR12Dxf(allDxf, 1320, 297, `${sc.name}/DXF:all3`);
    assert.ok(allDxf.includes('ABUTMENT GENERAL REBAR DRAWING'));
    assert.ok(allDxf.includes('REBAR BENDING SCHEDULE & BILL OF MATERIALS'));
    assert.ok(allDxf.includes('CANTILEVER WING & BEARING SEAT DETAILS'));
  }

  // 既存エクスポート完全後方互換チェック
  const mStd = generateAbutmentModel(DEFAULT_PARAMS);
  assert.strictEqual(exportAbutmentDXF, generateDxfString);
  assert.strictEqual(exportBarListCSV, generateCsvString);
  assert.equal(exportAbutmentDXF(mStd), generateDxfString(mStd));
  assert.equal(exportBarListCSV(mStd), generateCsvString(mStd));
});

// ----------------------------------------------------------------------------
// 6. 既存テストスイート (verify_cad.mjs & verify_stability.mjs) 回帰ゼロ検証
// ----------------------------------------------------------------------------
test('6. 既存テストスイート verify_cad.mjs (15 PASS) & verify_stability.mjs (12 PASS) 完全パス確認', () => {
  const cadOut = execFileSync(process.execPath, [path.join(__dirname, 'verify_cad.mjs')], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
  });
  assert.ok(cadOut.includes('PASS 15 / FAIL 0'), `verify_cad.mjs 期待結果不一致:\n${cadOut}`);

  const stabOut = execFileSync(process.execPath, [path.join(__dirname, 'verify_stability.mjs')], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
  });
  assert.ok(stabOut.includes('12 PASS / 0 FAIL'), `verify_stability.mjs 期待結果不一致:\n${stabOut}`);
});

// ----------------------------------------------------------------------------
// 7. SVGレンダラー & 安定計算書/セットHTMLジェネレータ 整合・自己完結性検証
// ----------------------------------------------------------------------------
test('7. renderSheetToSvgString / buildSheetsPrintHtml / renderCalculationReportBodyHtml / buildFullReportAndSheetsHtml 整合検証', () => {
  const assertCleanSelfContainedMarkup = (str, ctx) => {
    assert.ok(typeof str === 'string' && str.length > 500, `${ctx}: 出力文字列が短すぎます`);
    assert.ok(!/NaN|Infinity|undefined/.test(str), `${ctx}: NaN/Infinity/undefined が混入`);
    assert.ok(!/[A-Za-z]:\\|\/Users\/|\/home\//i.test(str), `${ctx}: ローカル絶対パスが混入`);
    const strippedSvgNs = str.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '');
    assert.ok(!/https?:\/\//i.test(strippedSvgNs), `${ctx}: 外部URL/CDN依存が混入`);
  };

  assert.ok(REPORT_SCOPED_CSS.includes('.calc-report-doc'), 'REPORT_SCOPED_CSS スコープ定義確認');
  const paletteKeys = Object.keys(SHEET_PALETTES);
  assert.deepEqual(paletteKeys, ['cad-light', 'cad-dark', 'mono-print']);

  for (const sc of TEST_SCENARIOS) {
    const model = generateAbutmentModel(sc.cadParams);
    const stab = sc.stabParams ? computeAbutmentStability(model, sc.stabParams) : null;
    const sheets = composeAllAbutmentSheets(model, stab);

    // 各シート × 全3パレットのベクタSVG検証
    for (const sh of sheets) {
      for (const pal of paletteKeys) {
        const svg = renderSheetToSvgString(sh, { palette: pal });
        assertCleanSelfContainedMarkup(svg, `${sc.name}/SVG:${sh.id}:${pal}`);
        assert.ok(svg.startsWith('<svg ') && svg.endsWith('</svg>'), `${sc.name}: <svg> ルート構造不正`);
        assert.ok(svg.includes('viewBox="0 0 420 297"'), `${sc.name}: A3 viewBox 不一致`);
        assert.ok(svg.includes(`data-palette="${pal}"`), `${sc.name}: data-palette 属性不一致`);
        const lineMatches = svg.match(/<(line|polyline|polygon|path)\b/g) || [];
        const textMatches = svg.match(/<text\b/g) || [];
        assert.ok(lineMatches.length > 50, `${sc.name}/${sh.id}: SVG図形要素不足 (${lineMatches.length})`);
        assert.ok(textMatches.length >= 20, `${sc.name}/${sh.id}: SVGテキスト要素不足 (${textMatches.length})`);
      }
    }

    // A3配筋図 3枚印刷HTML検証
    const printHtml = buildSheetsPrintHtml(sheets, { palette: 'mono-print' });
    assertCleanSelfContainedMarkup(printHtml, `${sc.name}/PrintHTML`);
    assert.ok(printHtml.startsWith('<!DOCTYPE html>'));
    assert.ok(printHtml.includes('size: A3 landscape'));
    assert.ok(printHtml.includes('data:image/svg+xml'), 'インラインSVG favicon 必須');
    assert.equal((printHtml.match(/<svg\b/g) || []).length, 3, '3シート分の<svg>が含まれること');

    // 安定計算書ボディHTML検証
    const reportBody = renderCalculationReportBodyHtml(model, stab, sc.stabParams || {});
    assertCleanSelfContainedMarkup(reportBody, `${sc.name}/ReportBody`);
    assert.ok(reportBody.includes('class="calc-report-doc"'));
    assert.equal((reportBody.match(/class="cr-sec"/g) || []).length, 6, '全6章構成であること');
    assert.ok(reportBody.includes('学習') && reportBody.includes('概略検討'), '免責事項が明記されていること');

    // 安定計算書＋付図A3配筋図3枚セットHTML検証
    const bundleHtml = buildFullReportAndSheetsHtml(model, stab, sc.stabParams || {}, sheets, {
      palette: 'cad-light',
    });
    assertCleanSelfContainedMarkup(bundleHtml, `${sc.name}/BundleHTML`);
    assert.ok(bundleHtml.startsWith('<!DOCTYPE html>'));
    assert.ok(bundleHtml.includes('class="calc-report-doc"'));
    assert.ok(bundleHtml.includes('data:image/svg+xml'), 'インラインSVG favicon 必須');
    assert.equal((bundleHtml.match(/<svg\b/g) || []).length, 3, '付図3枚の<svg>が含まれること');
  }
});

// ----------------------------------------------------------------------------
// 8. Sheet 2 曲げスケッチ線分×寸法文字 & Sheet 3 引出線・段番×外形線 非交差検証
// ----------------------------------------------------------------------------
function segmentIntersectsRect(x1, y1, x2, y2, minX, minY, maxX, maxY) {
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const checks = [
    [-dx, x1 - minX],
    [dx, maxX - x1],
    [-dy, y1 - minY],
    [dy, maxY - y1],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

function collectEntitySegments(ent) {
  if (ent.type === 'line') {
    return [[ent.x1, ent.y1, ent.x2, ent.y2]];
  }
  if (ent.type === 'polyline') {
    const segs = [];
    for (let i = 1; i < ent.pts.length; i++) {
      segs.push([ent.pts[i - 1][0], ent.pts[i - 1][1], ent.pts[i][0], ent.pts[i][1]]);
    }
    return segs;
  }
  if (ent.type === 'arc') {
    const segs = [];
    const steps = 8;
    let s = ent.startDeg;
    let e = ent.endDeg;
    if (ent.ccw !== false) {
      while (e < s) e += 360;
    } else {
      while (s < e) s += 360;
    }
    for (let i = 0; i < steps; i++) {
      const a0 = ((s + ((e - s) * i) / steps) * Math.PI) / 180;
      const a1 = ((s + ((e - s) * (i + 1)) / steps) * Math.PI) / 180;
      segs.push([
        ent.cx + Math.cos(a0) * ent.r,
        ent.cy + Math.sin(a0) * ent.r,
        ent.cx + Math.cos(a1) * ent.r,
        ent.cy + Math.sin(a1) * ent.r,
      ]);
    }
    return segs;
  }
  return [];
}

test('8. Sheet 1 平易表記 & Sheet 2 スケッチ線×辺寸法非交差 & Sheet 3 Hp寸法・翼壁段番×外形線非交差検証', () => {
  const sketchLayers = new Set(['REBAR_MAIN', 'REBAR_DIST', 'REBAR_SUB', 'ANCHOR', 'HIDDEN']);

  for (const sc of TEST_SCENARIOS) {
    const model = generateAbutmentModel(sc.cadParams);
    const stab = sc.stabParams ? computeAbutmentStability(model, sc.stabParams) : null;
    const sheets = composeAllAbutmentSheets(model, stab);

    // (A) Sheet 1: サマリ表で画数過多の「趾 / 踵」が使われず「前... / 後...」であること
    const sh1Texts = sheets[0].entities.filter((e) => e.type === 'text').map((t) => t.textJa);
    assert.ok(
      !sh1Texts.some((s) => s.includes('趾') || s.includes('踵')),
      `${sc.name}[Sheet1]: 画数過多漢字「趾/踵」が残存しています`
    );
    assert.ok(
      sh1Texts.some((s) => /^前\d+\.\d+\s*\/\s*後\d+\.\d+$/.test(s)),
      `${sc.name}[Sheet1]: 底版断面 As比の「前... / 後...」表記が見つかりません`
    );

    // (B) Sheet 2: カードグリッド領域 x=[14, 268], y=[14, 275] 内のスケッチ線分と辺寸法テキスト非交差
    const sh2 = sheets[1];
    const cardSketchSegs = [];
    for (const ent of sh2.entities) {
      if (!sketchLayers.has(ent.layer)) continue;
      for (const seg of collectEntitySegments(ent)) {
        if (seg[0] <= 269 && seg[2] <= 269) {
          cardSketchSegs.push({ ent, seg });
        }
      }
    }
    const cardDimTexts = sh2.entities.filter(
      (e) => e.type === 'text' && e.x <= 269 && (e.layer === 'DIM' || /^R=\d+/.test(e.textJa))
    );
    assert.ok(cardDimTexts.length >= 10, `${sc.name}[Sheet2]: 辺寸法ラベル抽出不足`);
    const pad2 = 0.25; // 線太さ半幅分の安全クリアランス (mm)
    for (const t of cardDimTexts) {
      const [bx0, by0, bx1, by1] = estimateTextBounds(t);
      for (const { ent, seg } of cardSketchSegs) {
        const hit = segmentIntersectsRect(
          seg[0], seg[1], seg[2], seg[3],
          bx0 - pad2, by0 - pad2, bx1 + pad2, by1 + pad2
        );
        assert.ok(
          !hit,
          `${sc.name}[Sheet2]: 辺寸法 "${t.textJa}" BBox[${bx0.toFixed(1)},${by0.toFixed(1)}..${bx1.toFixed(1)},${by1.toFixed(1)}] が ${ent.layer} 線分 (${seg[0].toFixed(1)},${seg[1].toFixed(1)})-(${seg[2].toFixed(1)},${seg[3].toFixed(1)}) と交差/接触`
        );
      }
    }

    // (C) Sheet 3: 右エリア Hp=... 寸法文字と引出線の非交差 & 左エリア翼壁段番 #1..#N と外形線・寸法線の非交差
    const sh3 = sheets[2];
    const hpTexts = sh3.entities.filter(
      (e) => e.type === 'text' && e.x >= 208 && /^Hp=\d+/.test(e.textJa)
    );
    assert.equal(hpTexts.length, 1, `${sc.name}[Sheet3]: 右エリア Hp 寸法文字が1件存在すること`);
    const [hx0, hy0, hx1, hy1] = estimateTextBounds(hpTexts[0]);
    const rightLeaderSegs = sh3.entities
      .filter((e) => e.layer === 'TEXT' && (e.type === 'line' || e.type === 'polyline'))
      .flatMap(collectEntitySegments)
      .filter((s) => s[0] >= 206 || s[2] >= 206);
    for (const s of rightLeaderSegs) {
      assert.ok(
        !segmentIntersectsRect(s[0], s[1], s[2], s[3], hx0 - 0.3, hy0 - 0.3, hx1 + 0.3, hy1 + 0.3),
        `${sc.name}[Sheet3]: Hp寸法文字 "${hpTexts[0].textJa}" と引出線 (${s[0].toFixed(1)},${s[1].toFixed(1)})-(${s[2].toFixed(1)},${s[3].toFixed(1)}) が交差`
      );
    }

    if (model.geom.Lw > 0) {
      const wingStepTexts = sh3.entities.filter(
        (e) => e.type === 'text' && e.x < 205 && /^#\d+$/.test(e.textJa)
      );
      assert.ok(wingStepTexts.length >= 2, `${sc.name}[Sheet3]: 翼壁段番ラベルが2件以上存在すること`);
      const wingCheckLayers = new Set(['CONCRETE', 'DIM', 'CENTER']);
      const wingBoundarySegs = sh3.entities
        .filter((e) => wingCheckLayers.has(e.layer))
        .flatMap((e) => collectEntitySegments(e).map((seg) => ({ layer: e.layer, seg })))
        .filter(({ seg }) => seg[0] < 205 && seg[2] < 205);

      for (const wt of wingStepTexts) {
        const [wx0, wy0, wx1, wy1] = estimateTextBounds(wt);
        for (const { layer, seg } of wingBoundarySegs) {
          assert.ok(
            !segmentIntersectsRect(seg[0], seg[1], seg[2], seg[3], wx0 - 0.25, wy0 - 0.25, wx1 + 0.25, wy1 + 0.25),
            `${sc.name}[Sheet3]: 翼壁段番 "${wt.textJa}" BBox[${wx0.toFixed(1)},${wy0.toFixed(1)}..${wx1.toFixed(1)},${wy1.toFixed(1)}] が ${layer} 線分 (${seg[0].toFixed(1)},${seg[1].toFixed(1)})-(${seg[2].toFixed(1)},${seg[3].toFixed(1)}) と交差/接触`
          );
        }
      }
    }
  }
});

console.log('====================================================================');
console.log(` 結果: PASS ${passed} / FAIL ${failed} (計 ${passed + failed} テスト)`);
console.log('====================================================================');

if (failed > 0) {
  process.exit(1);
}
