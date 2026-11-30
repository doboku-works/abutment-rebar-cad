// ============================================================================
// ABUTMENT REBAR CAD — A3横 SheetScene ベクタSVGレンダラー & A3印刷HTMLビルダー
// (viewer/sheet_renderer.js)
// ----------------------------------------------------------------------------
// ・composeAbutmentSheet が返す SheetScene (420×297mm 左下原点・Y上向き実寸座標系)
//   を文字切れ・ズレゼロの純粋ベクタ <svg viewBox="0 0 420 297"> に変換する。
// ・外部依存ゼロ（完全自己完結ESM）・3種パレット切替対応:
//   - 'cad-light'  : 白地カラーCAD図面（画面確認・カラーPDF印刷向け）
//   - 'cad-dark'   : 濃紺CAD図面（暗色CADワークスペース向け）
//   - 'mono-print' : 白地JIS黒線印刷図面（モノクロ提出・複写向け）
// ============================================================================

import { A3_SHEET } from './sheet_composer.js';

const SVG_FONT_FAMILY =
  "'Yu Gothic UI', 'Meiryo', 'Hiragino Kaku Gothic ProN', 'BIZ UDPGothic', sans-serif";

const INLINE_FAVICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'%3E%3Crect width='28' height='28' rx='5' fill='%230f172a'/%3E%3Cpath d='M3 21h22v4H3z' fill='%2338bdf8'/%3E%3Cpath d='M9 6h10v15H9z' fill='%231e293b' stroke='%2394a3b8' stroke-width='1.5'/%3E%3C/svg%3E";

/** 3種の図面カラーパレット定義 */
export const SHEET_PALETTES = Object.freeze({
  'cad-light': Object.freeze({
    id: 'cad-light',
    label: '白地カラー',
    bg: '#ffffff',
    frame: '#0f172a',
    concrete: '#0f172a',
    table: '#334155',
    text: '#0f172a',
    muted: '#475569',
    center: '#0284c7',
    hidden: '#64748b',
    dim: '#0369a1',
    accent: '#0369a1',
    ok: '#047857',
    warn: '#b45309',
    ng: '#dc2626',
    clash: '#dc2626',
    footMain: '#1d4ed8',
    stemBack: '#dc2626',
    stemBack2: '#e11d48',
    stemFront: '#ea580c',
    dist: '#0891b2',
    stirrup: '#059669',
    parapet: '#7c3aed',
    wing: '#b45309',
    bearing: '#be185d',
    anchor: '#a16207',
  }),
  'cad-dark': Object.freeze({
    id: 'cad-dark',
    label: '黒地CAD',
    bg: '#0b1220',
    frame: '#cbd5e1',
    concrete: '#e2e8f0',
    table: '#64748b',
    text: '#f1f5f9',
    muted: '#94a3b8',
    center: '#38bdf8',
    hidden: '#64748b',
    dim: '#7dd3fc',
    accent: '#38bdf8',
    ok: '#34d399',
    warn: '#fbbf24',
    ng: '#f87171',
    clash: '#ff3b30',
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
  }),
  'mono-print': Object.freeze({
    id: 'mono-print',
    label: '白黒印刷',
    bg: '#ffffff',
    frame: '#000000',
    concrete: '#000000',
    table: '#111111',
    text: '#000000',
    muted: '#333333',
    center: '#222222',
    hidden: '#333333',
    dim: '#111111',
    accent: '#000000',
    ok: '#000000',
    warn: '#000000',
    ng: '#000000',
    clash: '#000000',
    footMain: '#000000',
    stemBack: '#000000',
    stemBack2: '#000000',
    stemFront: '#000000',
    dist: '#111111',
    stirrup: '#111111',
    parapet: '#000000',
    wing: '#000000',
    bearing: '#111111',
    anchor: '#000000',
  }),
});

/** パレットキー正規化 */
export function normalizeSheetPaletteKey(raw) {
  if (raw === 'cad-dark' || raw === 'dark') return 'cad-dark';
  if (raw === 'mono-print' || raw === 'mono' || raw === 'bw') return 'mono-print';
  return 'cad-light';
}

/** 数値丸め（小数第3位、NaN/Infinity 完全ガード） */
function f3(v, fallback = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return String(fallback);
  const rounded = Math.abs(n) < 1e-7 ? 0 : Math.round(n * 1000) / 1000;
  return String(rounded);
}

/** XML / HTML 属性・テキストエスケープ */
function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** エンティティの colorRole / layer から描画色を解決 */
function resolveStrokeColor(ent, pal) {
  const role = ent?.colorRole;
  if (role && pal[role]) return pal[role];
  switch (ent?.layer) {
    case 'FRAME':
      return pal.frame;
    case 'CONCRETE':
      return pal.concrete;
    case 'TABLE':
      return pal.table;
    case 'CENTER':
      return pal.center;
    case 'HIDDEN':
      return pal.hidden;
    case 'DIM':
      return pal.dim;
    case 'REBAR_MAIN':
      return pal.stemBack;
    case 'REBAR_DIST':
      return pal.dist;
    case 'REBAR_SUB':
      return pal.parapet;
    case 'ANCHOR':
      return pal.anchor;
    case 'CLASH':
      return pal.clash;
    default:
      return pal.text;
  }
}

/** 線種 (CONTINUOUS / DASHED / CENTER) を SVG stroke-dasharray 属性文字列へ変換 */
function resolveDashArrayAttr(lineType) {
  if (lineType === 'DASHED') {
    return ' stroke-dasharray="2.2,1.1"';
  }
  if (lineType === 'CENTER') {
    return ' stroke-dasharray="5.6,1.1,1.0,1.1"';
  }
  return '';
}

/** align -> SVG text-anchor 変換 */
function resolveTextAnchor(align) {
  if (align === 'center') return 'middle';
  if (align === 'right') return 'end';
  return 'start';
}

/** valign -> SVG dominant-baseline 変換 */
function resolveDominantBaseline(valign) {
  if (valign === 'middle') return 'central';
  if (valign === 'top') return 'text-before-edge';
  return 'ideographic';
}

/** 文字列の推定描画幅 [mm]（全角1.00em、半角0.60em） */
function estimateTextNaturalWidthMm(textStr, fontSizeMm) {
  let units = 0;
  for (const ch of Array.from(textStr)) {
    units += ch.charCodeAt(0) > 0x7f ? 1.0 : 0.6;
  }
  return units * fontSizeMm;
}

/**
 * SheetScene (420×297mm 左下原点・Y上向き実寸座標系) を
 * ベクタ `<svg viewBox="0 0 420 297">` 文字列に変換する。
 *
 * @param {ReturnType<import('./sheet_composer.js').composeAbutmentSheet>} sheetScene
 * @param {{ palette?: 'cad-light' | 'cad-dark' | 'mono-print', asciiOnly?: boolean }} [options]
 * @returns {string}
 */
export function renderSheetToSvgString(sheetScene, options = {}) {
  if (!sheetScene || typeof sheetScene !== 'object') {
    throw new Error('renderSheetToSvgString: 有効な SheetScene が必要です。');
  }

  const paletteKey = normalizeSheetPaletteKey(options.palette);
  const pal = SHEET_PALETTES[paletteKey];
  const widthMm = Number(sheetScene.widthMm) > 0 ? Number(sheetScene.widthMm) : A3_SHEET.widthMm;
  const heightMm = Number(sheetScene.heightMm) > 0 ? Number(sheetScene.heightMm) : A3_SHEET.heightMm;
  const toSvgY = (y) => heightMm - Number(y || 0);

  const sheetId = escapeXml(sheetScene.id || 'sheet');
  const titleText = escapeXml(sheetScene.titleJa || sheetScene.titleAscii || 'A3配筋図');

  const out = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f3(widthMm)} ${f3(heightMm)}" class="cad-sheet-svg" data-sheet-id="${sheetId}" data-palette="${paletteKey}" role="img" aria-label="${titleText}">`
  );
  out.push(`<title>${titleText}</title>`);
  out.push(
    `<rect x="0" y="0" width="${f3(widthMm)}" height="${f3(heightMm)}" fill="${pal.bg}" />`
  );
  out.push(
    `<g class="sheet-entities" stroke-linecap="round" stroke-linejoin="round" font-family="${SVG_FONT_FAMILY}">`
  );

  const entities = Array.isArray(sheetScene.entities) ? sheetScene.entities : [];

  for (const ent of entities) {
    if (!ent || !ent.type) continue;
    const color = resolveStrokeColor(ent, pal);
    const lw = Math.max(0.08, Number(ent.lineWidthMm) || 0.18);
    const dashAttr = resolveDashArrayAttr(ent.lineType);

    switch (ent.type) {
      case 'line': {
        const x1 = Number(ent.x1);
        const y1 = toSvgY(ent.y1);
        const x2 = Number(ent.x2);
        const y2 = toSvgY(ent.y2);
        if (!Number.isFinite(x1 + y1 + x2 + y2)) break;
        out.push(
          `<line x1="${f3(x1)}" y1="${f3(y1)}" x2="${f3(x2)}" y2="${f3(y2)}" stroke="${color}" stroke-width="${f3(lw)}"${dashAttr} />`
        );
        break;
      }

      case 'polyline': {
        const pts = Array.isArray(ent.pts) ? ent.pts : [];
        if (pts.length < 2) break;
        const ptsAttr = pts
          .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
          .map(([px, py]) => `${f3(px)},${f3(toSvgY(py))}`)
          .join(' ');
        if (!ptsAttr) break;
        if (ent.closed && pts.length >= 3) {
          out.push(
            `<polygon points="${ptsAttr}" fill="none" stroke="${color}" stroke-width="${f3(lw)}"${dashAttr} />`
          );
        } else {
          out.push(
            `<polyline points="${ptsAttr}" fill="none" stroke="${color}" stroke-width="${f3(lw)}"${dashAttr} />`
          );
        }
        break;
      }

      case 'circle': {
        const cx = Number(ent.cx);
        const cy = toSvgY(ent.cy);
        const r = Number(ent.r);
        if (!Number.isFinite(cx + cy + r) || r <= 0) break;
        const fill = ent.filled ? color : 'none';
        out.push(
          `<circle cx="${f3(cx)}" cy="${f3(cy)}" r="${f3(r)}" fill="${fill}" stroke="${color}" stroke-width="${f3(lw)}"${dashAttr} />`
        );
        break;
      }

      case 'arc': {
        const cx = Number(ent.cx);
        const cy = Number(ent.cy);
        const r = Number(ent.r);
        const sDeg = Number(ent.startDeg);
        const eDeg = Number(ent.endDeg);
        if (!Number.isFinite(cx + cy + r + sDeg + eDeg) || r <= 0) break;

        const ccw = ent.ccw !== false;
        const deltaDeg = ccw
          ? (((eDeg - sDeg) % 360) + 360) % 360
          : (((sDeg - eDeg) % 360) + 360) % 360;

        if (deltaDeg < 0.1 || deltaDeg > 359.9) {
          out.push(
            `<circle cx="${f3(cx)}" cy="${f3(toSvgY(cy))}" r="${f3(r)}" fill="none" stroke="${color}" stroke-width="${f3(lw)}"${dashAttr} />`
          );
          break;
        }

        const sRad = (sDeg * Math.PI) / 180;
        const eRad = (eDeg * Math.PI) / 180;
        const sx = cx + r * Math.cos(sRad);
        const sy = toSvgY(cy + r * Math.sin(sRad));
        const ex = cx + r * Math.cos(eRad);
        const ey = toSvgY(cy + r * Math.sin(eRad));

        // Y軸反転(ySvg = H - y)のため、実寸座標系の反時計回り(ccw=true)はSVG座標系で sweep-flag=0
        const largeArcFlag = deltaDeg > 180 ? 1 : 0;
        const sweepFlag = ccw ? 0 : 1;

        out.push(
          `<path d="M ${f3(sx)} ${f3(sy)} A ${f3(r)} ${f3(r)} 0 ${largeArcFlag} ${sweepFlag} ${f3(ex)} ${f3(ey)}" fill="none" stroke="${color}" stroke-width="${f3(lw)}"${dashAttr} />`
        );
        break;
      }

      case 'solidTriangle': {
        const pts = Array.isArray(ent.pts) ? ent.pts : [];
        if (pts.length < 3) break;
        const ptsAttr = pts
          .slice(0, 3)
          .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
          .map(([px, py]) => `${f3(px)},${f3(toSvgY(py))}`)
          .join(' ');
        if (!ptsAttr) break;
        out.push(
          `<polygon points="${ptsAttr}" fill="${color}" stroke="${color}" stroke-width="${f3(Math.min(0.08, lw))}" />`
        );
        break;
      }

      case 'text': {
        const rawStr = options.asciiOnly
          ? (ent.textAscii ?? ent.ascii ?? ent.textJa ?? ent.text ?? '')
          : (ent.textJa ?? ent.text ?? ent.textAscii ?? ent.ascii ?? '');
        const textStr = String(rawStr).trim();
        if (!textStr) break;

        const x = Number(ent.x);
        const ySvg = toSvgY(ent.y);
        const fontSize = Math.max(0.95, Number(ent.heightMm) || 1.8);
        const rotDeg = Number(ent.rotDeg) || 0;
        if (!Number.isFinite(x + ySvg + fontSize + rotDeg)) break;

        const anchor = resolveTextAnchor(ent.align);
        const baseline = resolveDominantBaseline(ent.valign);
        const rotAttr =
          Math.abs(rotDeg) > 1e-3
            ? ` transform="rotate(${f3(-rotDeg)}, ${f3(x)}, ${f3(ySvg)})"`
            : '';

        let fitAttr = '';
        const maxW = Number(ent.maxWidthMm);
        if (Number.isFinite(maxW) && maxW > 1.5) {
          const estNatW = estimateTextNaturalWidthMm(textStr, fontSize);
          if (estNatW > maxW * 0.96) {
            const targetLen = Math.max(1.2, maxW * 0.95);
            fitAttr = ` textLength="${f3(targetLen)}" lengthAdjust="spacingAndGlyphs"`;
          }
        }

        const weight =
          ent.colorRole === 'accent' || ent.colorRole === 'ok' || ent.colorRole === 'ng'
            ? ' font-weight="700"'
            : ' font-weight="600"';

        out.push(
          `<text x="${f3(x)}" y="${f3(ySvg)}" font-size="${f3(fontSize)}" fill="${color}" text-anchor="${anchor}" dominant-baseline="${baseline}"${weight}${rotAttr}${fitAttr}>${escapeXml(textStr)}</text>`
        );
        break;
      }

      default:
        break;
    }
  }

  out.push('</g>');
  out.push('</svg>');
  return out.join('\n');
}

/**
 * ブラウザDOM環境で SheetScene を SVGSVGElement として生成する。
 * @param {ReturnType<import('./sheet_composer.js').composeAbutmentSheet>} sheetScene
 * @param {{ palette?: 'cad-light' | 'cad-dark' | 'mono-print' }} [options]
 * @returns {SVGSVGElement}
 */
export function renderSheetToSvgElement(sheetScene, options = {}) {
  if (typeof document === 'undefined') {
    throw new Error('renderSheetToSvgElement はブラウザDOM環境でのみ利用可能です。');
  }
  const tpl = document.createElement('template');
  tpl.innerHTML = renderSheetToSvgString(sheetScene, options).trim();
  return /** @type {SVGSVGElement} */ (tpl.content.firstElementChild);
}

/**
 * A3横 (420×297mm) スタンドアロン印刷用 HTML 文字列を生成する。
 * `@page { size: A3 landscape; margin: 0; }` で1ページ1シートぴったり配置。
 *
 * @param {Array<ReturnType<import('./sheet_composer.js').composeAbutmentSheet>>} sheets
 * @param {{ palette?: 'cad-light' | 'cad-dark' | 'mono-print', title?: string }} [options]
 * @returns {string}
 */
export function buildSheetsPrintHtml(sheets, options = {}) {
  const list = Array.isArray(sheets) ? sheets.filter(Boolean) : sheets ? [sheets] : [];
  if (list.length === 0) {
    throw new Error('buildSheetsPrintHtml: シート配列が空です。');
  }

  const paletteKey = normalizeSheetPaletteKey(options.palette || 'cad-light');
  const docTitle = escapeXml(
    options.title || `逆T式橋台 A3配筋図 (${list.length}枚) — ABUTMENT REBAR CAD`
  );

  const pagesHtml = list
    .map((sh, idx) => {
      const svg = renderSheetToSvgString(sh, { palette: paletteKey });
      const label = escapeXml(`${sh.sheetNo || `${idx + 1}/${list.length}`} ${sh.titleJa || ''}`);
      return `    <section class="a3-sheet-page" data-sheet-index="${idx + 1}" aria-label="${label}">\n${svg}\n    </section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${docTitle}</title>
  <link rel="icon" type="image/svg+xml" href="${INLINE_FAVICON}" />
  <style>
    @page {
      size: A3 landscape;
      margin: 0;
    }
    *, *::before, *::after {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      font-family: ${SVG_FONT_FAMILY};
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    body {
      background: #1e293b;
      color: #f8fafc;
    }
    .print-toolbar {
      position: sticky;
      top: 0;
      z-index: 50;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
      padding: 10px 18px;
      background: #0f172a;
      border-bottom: 1px solid #334155;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
    }
    .print-toolbar-info {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .print-toolbar-title {
      font-size: 14px;
      font-weight: 800;
      color: #f8fafc;
    }
    .print-toolbar-note {
      font-size: 11px;
      color: #94a3b8;
    }
    .print-toolbar-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .p-btn {
      height: 34px;
      padding: 0 14px;
      border-radius: 6px;
      border: 1px solid #475569;
      background: #1e293b;
      color: #f8fafc;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 700;
      cursor: pointer;
    }
    .p-btn:hover {
      background: #334155;
    }
    .p-btn-primary {
      background: #0284c7;
      border-color: #38bdf8;
      color: #ffffff;
    }
    .p-btn-primary:hover {
      background: #0369a1;
    }
    .sheets-container {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 18px;
      padding: 20px 12px 36px;
    }
    .a3-sheet-page {
      width: 420mm;
      height: 297mm;
      max-width: 100%;
      background: #ffffff;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
      overflow: hidden;
      page-break-after: always;
      break-after: page;
    }
    .a3-sheet-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .a3-sheet-page > svg {
      display: block;
      width: 100%;
      height: 100%;
    }
    @media screen and (max-width: 1640px) {
      .a3-sheet-page {
        width: min(96vw, 1260px);
        height: auto;
        aspect-ratio: 420 / 297;
      }
    }
    @media print {
      html, body {
        background: #ffffff;
      }
      .no-print, .print-toolbar {
        display: none !important;
      }
      .sheets-container {
        display: block;
        padding: 0;
        margin: 0;
      }
      .a3-sheet-page {
        width: 420mm !important;
        height: 297mm !important;
        max-width: none !important;
        aspect-ratio: auto !important;
        margin: 0 !important;
        padding: 0 !important;
        box-shadow: none !important;
        page-break-after: always;
        break-after: page;
      }
      .a3-sheet-page:last-child {
        page-break-after: auto;
        break-after: auto;
      }
      .a3-sheet-page > svg {
        width: 420mm !important;
        height: 297mm !important;
      }
    }
  </style>
</head>
<body>
  <header class="print-toolbar no-print">
    <div class="print-toolbar-info">
      <div class="print-toolbar-title">${docTitle}</div>
      <div class="print-toolbar-note">※用紙サイズ「A3・横向き・余白なし（倍率100%）」を選択してPDF保存または印刷してください（個人の学習・概略検討用参考図）</div>
    </div>
    <div class="print-toolbar-actions">
      <button type="button" class="p-btn p-btn-primary" onclick="window.print()">🖨️ A3横でPDF保存 / 印刷する</button>
      <button type="button" class="p-btn" onclick="window.close()">閉じる</button>
    </div>
  </header>
  <main class="sheets-container">
${pagesHtml}
  </main>
</body>
</html>
`;
}
