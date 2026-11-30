// ============================================================================
// ABUTMENT REBAR CAD — 安定計算・断面照査計算書 & A3配筋図セット HTMLジェネレータ
// (viewer/report_generator.js)
// ----------------------------------------------------------------------------
// ・アプリ内「📄 安定計算書」タブ用のスコープ付きHTML断片 (.calc-report-doc) と、
//   付図（A3ベクタ配筋図3シート）付きの完全自己完結スタンドアロンHTMLを生成する。
// ・外部CDN依存ゼロ、実在商用名・個人情報・ローカルパス一切なし。
// ============================================================================

import { DEFAULT_PARAMS, REBAR_SPECS, generateAbutmentModel } from './rebar_engine.js';
import {
  DEFAULT_STABILITY_PARAMS,
  STABILITY_METADATA,
  sanitizeStabilityParams,
  computeAbutmentStability,
} from './stability_engine.js';
import { composeAllAbutmentSheets, extractBarBendingDetails } from './sheet_composer.js';
import { renderSheetToSvgString, normalizeSheetPaletteKey } from './sheet_renderer.js';

const REPORT_FONT_SANS =
  "'Yu Gothic UI', 'Meiryo', 'Hiragino Kaku Gothic ProN', 'BIZ UDPGothic', sans-serif";
const REPORT_FONT_MONO = "'Consolas', 'Cascadia Mono', 'Yu Gothic UI', monospace";

const INLINE_FAVICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'%3E%3Crect width='28' height='28' rx='5' fill='%230f172a'/%3E%3Cpath d='M3 21h22v4H3z' fill='%2338bdf8'/%3E%3Cpath d='M9 6h10v15H9z' fill='%231e293b' stroke='%2394a3b8' stroke-width='1.5'/%3E%3C/svg%3E";

/** HTML 特殊文字エスケープ */
function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 安全な数値整形（NaN / Infinity 完全ガード） */
function fmt(v, digits = 2, fallback = '0.00') {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return n.toLocaleString('ja-JP', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function fmtPlain(v, digits = 2, fallback = '0') {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return n.toFixed(digits);
}

/** 現在日時の整形 (YYYY-MM-DD HH:mm) */
function formatTimestamp(rawDate) {
  if (typeof rawDate === 'string' && rawDate.trim().length > 0) {
    return rawDate.trim();
  }
  const d = rawDate instanceof Date && !Number.isNaN(rawDate.getTime()) ? rawDate : new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 形状コードの日本語ラベル */
const SHAPE_JA = Object.freeze({
  U_HOOK: 'U形フック(上)',
  U_HOOK_DOWN: 'U形フック(下)',
  STRAIGHT: '直筋',
  L_HOOK: '片L形フック',
  L_BOTH: '両端L形定着',
  CLOSED_TIE: '閉合帯鉄筋',
  TIE: '中間帯鉄筋',
  DIAG: 'ハンチ斜め筋',
  GRID: '格子メッシュ',
  BOLT: 'アンカーボルト',
});

function statusBadgeHtml(ok, okLabel = 'OK', ngLabel = 'NG') {
  const cls = ok ? 'cr-pill is-ok' : 'cr-pill is-ng';
  return `<span class="${cls}">${esc(ok ? okLabel : ngLabel)}</span>`;
}

/**
 * `.calc-report-doc` スコープ付きスタイルシート文字列
 * アプリ内プレビューと単体HTML出力の双方で共通利用可能。
 */
export const REPORT_SCOPED_CSS = `
.calc-report-doc {
  background: #ffffff;
  color: #0f172a;
  font-family: ${REPORT_FONT_SANS};
  font-size: 12px;
  line-height: 1.55;
  max-width: 960px;
  margin: 0 auto;
  padding: 24px 28px 32px;
  border-radius: 6px;
  box-shadow: 0 6px 24px rgba(2, 6, 23, 0.28);
}
.calc-report-doc *,
.calc-report-doc *::before,
.calc-report-doc *::after {
  box-sizing: border-box;
}
.calc-report-doc .cr-cover {
  border: 2px solid #0f172a;
  border-radius: 4px;
  padding: 14px 18px;
  margin-bottom: 14px;
  background: linear-gradient(180deg, #f8fafc 0%, #ffffff 100%);
}
.calc-report-doc .cr-cover-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.calc-report-doc .cr-doc-kicker {
  font-size: 10.5px;
  font-weight: 700;
  color: #0369a1;
  letter-spacing: 0.05em;
  margin-bottom: 2px;
}
.calc-report-doc .cr-doc-title {
  margin: 0;
  font-size: 17px;
  font-weight: 800;
  color: #0f172a;
  line-height: 1.3;
}
.calc-report-doc .cr-doc-sub {
  margin: 4px 0 0;
  font-size: 11.5px;
  color: #475569;
}
.calc-report-doc .cr-verdict-box {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  flex-shrink: 0;
}
.calc-report-doc .cr-verdict-main {
  padding: 5px 14px;
  border-radius: 5px;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.03em;
}
.calc-report-doc .cr-verdict-main.is-ok {
  background: #dcfce7;
  border: 1.5px solid #16a34a;
  color: #14532d;
}
.calc-report-doc .cr-verdict-main.is-ng {
  background: #fee2e2;
  border: 1.5px solid #dc2626;
  color: #7f1d1d;
}
.calc-report-doc .cr-meta-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid #cbd5e1;
  font-size: 11px;
  color: #334155;
}
.calc-report-doc .cr-meta-strip strong {
  font-family: ${REPORT_FONT_MONO};
  color: #0f172a;
}
.calc-report-doc .cr-disclaimer {
  background: #fffbeb;
  border: 1px solid #f59e0b;
  border-left: 4px solid #d97706;
  border-radius: 4px;
  padding: 9px 12px;
  margin-bottom: 18px;
  font-size: 11px;
  color: #78350f;
  line-height: 1.5;
}
.calc-report-doc .cr-disclaimer strong {
  color: #92400e;
}
.calc-report-doc .cr-sec {
  margin-bottom: 20px;
  break-inside: avoid-page;
}
.calc-report-doc .cr-sec-title {
  margin: 0 0 8px;
  padding: 5px 10px;
  background: #0f172a;
  color: #f8fafc;
  font-size: 13px;
  font-weight: 800;
  border-radius: 3px;
  letter-spacing: 0.02em;
}
.calc-report-doc .cr-sub-title {
  margin: 10px 0 5px;
  font-size: 11.8px;
  font-weight: 800;
  color: #1e293b;
  border-left: 3px solid #0284c7;
  padding-left: 7px;
}
.calc-report-doc .cr-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.calc-report-doc .cr-table-wrap {
  width: 100%;
  overflow-x: auto;
  margin-bottom: 8px;
}
.calc-report-doc table.cr-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11px;
}
.calc-report-doc table.cr-table th,
.calc-report-doc table.cr-table td {
  border: 1px solid #cbd5e1;
  padding: 4.5px 7px;
  text-align: left;
  vertical-align: middle;
}
.calc-report-doc table.cr-table th {
  background: #f1f5f9;
  color: #1e293b;
  font-weight: 700;
  white-space: nowrap;
}
.calc-report-doc table.cr-table td.num,
.calc-report-doc table.cr-table th.num {
  text-align: right;
  font-family: ${REPORT_FONT_MONO};
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.calc-report-doc table.cr-table td.center,
.calc-report-doc table.cr-table th.center {
  text-align: center;
  white-space: nowrap;
}
.calc-report-doc table.cr-table tr.cr-group-row td {
  background: #e0f2fe;
  color: #0c4a6e;
  font-weight: 700;
  font-size: 10.8px;
}
.calc-report-doc table.cr-table tr.cr-total-row td {
  background: #f8fafc;
  border-top: 2px solid #334155;
  font-weight: 800;
  color: #0f172a;
}
.calc-report-doc table.cr-table tr.cr-sub-row td {
  background: #f8fafc;
  color: #475569;
  font-size: 10.5px;
}
.calc-report-doc .cr-pill {
  display: inline-block;
  padding: 1px 8px;
  border-radius: 99px;
  font-family: ${REPORT_FONT_MONO};
  font-size: 10.5px;
  font-weight: 800;
  white-space: nowrap;
}
.calc-report-doc .cr-pill.is-ok {
  background: #dcfce7;
  border: 1px solid #16a34a;
  color: #15803d;
}
.calc-report-doc .cr-pill.is-ng {
  background: #fee2e2;
  border: 1px solid #dc2626;
  color: #b91c1c;
}
.calc-report-doc .cr-pill.is-warn {
  background: #fef3c7;
  border: 1px solid #d97706;
  color: #92400e;
}
.calc-report-doc .cr-formula-box {
  background: #f8fafc;
  border: 1px solid #cbd5e1;
  border-radius: 4px;
  padding: 8px 12px;
  margin-bottom: 8px;
  font-size: 11.2px;
  color: #1e293b;
}
.calc-report-doc .cr-formula-line {
  font-family: ${REPORT_FONT_MONO};
  font-size: 11.2px;
  color: #0f172a;
  margin: 3px 0;
  overflow-x: auto;
}
.calc-report-doc .cr-warn-alert {
  background: #fef2f2;
  border: 1px solid #f87171;
  border-radius: 4px;
  padding: 7px 10px;
  margin: 6px 0;
  font-size: 11px;
  color: #991b1b;
  font-weight: 600;
}
.calc-report-doc .cr-note {
  margin: 5px 0 0;
  font-size: 10.8px;
  color: #475569;
}
.calc-report-doc .cr-sub-num {
  color: #475569;
  font-size: 10px;
}
.calc-report-doc td.cr-shape-cell,
.calc-report-doc .cr-nowrap {
  white-space: nowrap;
}
@container reportstage (max-width: 860px) {
  .calc-report-doc {
    padding: 14px 14px 24px;
  }
  .calc-report-doc .cr-grid-2 {
    grid-template-columns: 1fr;
  }
  .calc-report-doc table.cr-table {
    font-size: 11px;
  }
  .calc-report-doc table.cr-table th,
  .calc-report-doc table.cr-table td {
    padding: 4px 5px;
  }
  .calc-report-doc table.cr-table th,
  .calc-report-doc table.cr-table th.num,
  .calc-report-doc table.cr-table th.center {
    white-space: normal;
    word-break: keep-all;
    overflow-wrap: anywhere;
    line-height: 1.25;
    font-size: 10.2px;
  }
  .calc-report-doc table.cr-table td:not(.num):not(.center):not(.cr-shape-cell) {
    white-space: normal;
    word-break: break-word;
    overflow-wrap: anywhere;
  }
  .calc-report-doc table.cr-table td.num {
    white-space: normal;
    word-break: keep-all;
  }
  .calc-report-doc table.cr-table .cr-formula-line {
    white-space: normal;
    word-break: break-word;
    overflow-wrap: anywhere;
    font-size: 10.2px;
  }
}
@media (max-width: 900px) {
  .calc-report-doc {
    padding: 14px 14px 24px;
  }
  .calc-report-doc .cr-grid-2 {
    grid-template-columns: 1fr;
  }
  .calc-report-doc table.cr-table {
    font-size: 11px;
  }
  .calc-report-doc table.cr-table th,
  .calc-report-doc table.cr-table td {
    padding: 4px 5px;
  }
  .calc-report-doc table.cr-table th,
  .calc-report-doc table.cr-table th.num,
  .calc-report-doc table.cr-table th.center {
    white-space: normal;
    word-break: keep-all;
    overflow-wrap: anywhere;
    line-height: 1.25;
    font-size: 10.2px;
  }
  .calc-report-doc table.cr-table td:not(.num):not(.center):not(.cr-shape-cell) {
    white-space: normal;
    word-break: break-word;
    overflow-wrap: anywhere;
  }
  .calc-report-doc table.cr-table td.num {
    white-space: normal;
    word-break: keep-all;
  }
  .calc-report-doc table.cr-table .cr-formula-line {
    white-space: normal;
    word-break: break-word;
    overflow-wrap: anywhere;
    font-size: 10.2px;
  }
}
@media (max-width: 720px) {
  .calc-report-doc {
    padding: 12px 10px 20px;
  }
  .calc-report-doc .cr-doc-title {
    font-size: 14.5px;
  }
}
`;

/**
 * 逆T式橋台 安定計算・断面照査計算書の HTML ボディ断片（`.calc-report-doc`）を生成する。
 *
 * @param {ReturnType<typeof generateAbutmentModel>} model
 * @param {ReturnType<typeof computeAbutmentStability>|null} [stability]
 * @param {Partial<typeof DEFAULT_STABILITY_PARAMS>} [stabParams]
 * @param {{ createdAt?: string | Date }} [options]
 * @returns {string}
 */
export function renderCalculationReportBodyHtml(model, stability, stabParams = {}, options = {}) {
  const safeModel =
    model && model.geom && model.params && model.quantities
      ? model
      : generateAbutmentModel(DEFAULT_PARAMS);

  const sp = sanitizeStabilityParams(
    stabParams && Object.keys(stabParams).length > 0
      ? stabParams
      : stability?.params || DEFAULT_STABILITY_PARAMS
  );
  const safeStab =
    stability && stability.stability && stability.sections && stability.forces
      ? stability
      : computeAbutmentStability(safeModel, sp);

  const g = safeModel.geom;
  const cp = safeModel.params;
  const q = safeModel.quantities;
  const checks = safeModel.checks || {};
  const clashCount = safeModel.clashes ? safeModel.clashes.length : 0;

  const isSeismic = Boolean(safeStab.isSeismic);
  const eff = safeStab.effectiveInputs;
  const ep = safeStab.earthPressure;
  const f = safeStab.forces;
  const st = safeStab.stability;
  const sec = safeStab.sections;
  const sc = safeStab.seatCheck || {
    spanL: sp.spanL ?? 30,
    girderGap: sp.girderGap ?? 100,
    soilClass: sp.soilClass ?? 'II',
    epsilonG: 0.00375,
    seatDepthMm: g.seatDepth,
    seActualMm: Math.max(0, g.seatDepth - (sp.girderGap ?? 100)),
    semReqMm: Math.round(700 + 5 * (sp.spanL ?? 30)),
    uGMm: Math.round(0.00375 * (sp.spanL ?? 30) * 1000),
    uRMm: sp.bearingType === 'movable' ? 250 : 150,
    seDispMm: Math.round(0.00375 * (sp.spanL ?? 30) * 1000) + (sp.bearingType === 'movable' ? 250 : 150),
    seReqMm: Math.round(700 + 5 * (sp.spanL ?? 30)),
    seatDepthReqMm: Math.round(700 + 5 * (sp.spanL ?? 30)) + (sp.girderGap ?? 100),
    pedFrontEdgeMm: 150,
    pedBackClearMm: 100,
    minFrontEdgeMm: 150,
    minBackClearMm: 100,
    seOk: true,
    edgeOk: true,
    ok: true,
    marginMm: 0,
  };

  const rebarAllOk = Boolean(checks.overallOk);
  const grandOk = Boolean(rebarAllOk && safeStab.overallStabilityOk);
  const createdStr = formatTimestamp(options.createdAt);

  const envLabel = cp.envType === 'coastal' ? '塩害環境（必要純かぶり 90mm）' : '一般環境（必要純かぶり 70mm）';
  const brgLabel = sp.bearingType === 'movable' ? '可動支承' : '固定支承';
  const soilClassLabel = sc.soilClass === 'I' ? 'I種（良好地盤）' : sc.soilClass === 'III' ? 'III種（軟弱地盤）' : 'II種（標準地盤）';
  const loadCaseTitle = isSeismic
    ? `地震時 レベル1 震度法（設計水平震度 kh = ${fmtPlain(eff.khEff, 2)}）`
    : '常時（許容応力度法・概略モデル）';

  // ---- 第3章：鉛直・水平荷重テーブル行 ----
  const vRowsHtml = f.verticalLoads
    .map((item) => {
      const isUplift = item.id === 'U';
      const mrCell = isUplift ? '—' : fmt(item.Mr, 2);
      const moCell = isUplift ? fmt(item.Mo || 0, 2) : '—';
      const note = isUplift ? '上向き揚圧力（転倒側 Mo に計上）' : '下向き鉛直力（抵抗側 Mr に計上）';
      return `
          <tr>
            <td>${esc(item.name)} <span style="color:#64748b;font-size:10px;">(${esc(item.id)})</span></td>
            <td class="num">${fmt(item.V, 2)}</td>
            <td class="num">${fmtPlain(item.x, 3)}</td>
            <td class="num">${mrCell}</td>
            <td class="num">${moCell}</td>
            <td>${esc(note)}</td>
          </tr>`;
    })
    .join('');

  const hRowsHtml = f.horizontalLoads
    .map((item) => {
      return `
          <tr>
            <td>${esc(item.name)} <span style="color:#64748b;font-size:10px;">(${esc(item.id)})</span></td>
            <td class="num">${fmt(item.H, 2)}</td>
            <td class="num">${fmtPlain(item.y, 3)}</td>
            <td class="num">—</td>
            <td class="num">${fmt(item.Mo, 2)}</td>
            <td>水平外力（底面高さ y）</td>
          </tr>`;
    })
    .join('');

  // ---- 第4章：安定照査算定過程 ----
  const sl = st.sliding;
  const ov = st.overturning;
  const br = st.bearing;
  const BfM = g.Bf / 1000;

  const fsSubStr =
    f.sumH > 1e-6
      ? `Fs = (${fmtPlain(sp.muBase, 2)} × ${fmtPlain(f.sumV, 2)}) / ${fmtPlain(f.sumH, 2)} = ${fmtPlain(sl.resist, 2)} / ${fmtPlain(sl.drive, 2)} = ${sl.Fs >= 99 ? '99.99+' : fmtPlain(sl.Fs, 2)}`
      : `水平力 ΣH = 0.00 kN/m のため Fs = ∞`;

  const otSubStr = ov.overturned
    ? `xR = (${fmtPlain(f.Mr, 2)} - ${fmtPlain(f.Mo, 2)}) / ${fmtPlain(f.sumV, 2)} = ${fmtPlain(ov.xR, 3)} m → 基礎底面外 (|e| >= Bf/2) 転倒極限超過`
    : `xR = (${fmtPlain(f.Mr, 2)} - ${fmtPlain(f.Mo, 2)}) / ${fmtPlain(f.sumV, 2)} = ${fmtPlain(ov.xR, 3)} m,  e = ${fmtPlain(BfM * 0.5, 3)} - (${fmtPlain(ov.xR, 3)}) = ${fmtPlain(ov.e, 3)} m (|e| = ${fmtPlain(ov.eAbs, 3)} m)`;

  let brFormulaLine = '';
  let brSubLine = '';
  if (br.overturned) {
    brFormulaLine = '転倒極限超過 (|e| >= Bf/2) のため有効接地幅 Beff = 0 m（支持力照査 NG）';
    brSubLine = `qmax = 超過  >  許容支持力度 qa' = ${fmt(br.qaEff, 1)} kN/m²`;
  } else if (!br.uplift) {
    brFormulaLine = '全幅圧縮（|e| <= Bf/6・台形分布）:  q = (ΣV / Bf) × (1 ± 6e / Bf),  Beff = Bf';
    brSubLine = `qtoe = (${fmtPlain(f.sumV, 2)} / ${fmtPlain(BfM, 2)}) × (1 + 6×(${fmtPlain(ov.e, 3)})/${fmtPlain(BfM, 2)}) = ${fmt(br.qToe, 1)} kN/m²,  qheel = ${fmt(br.qHeel, 1)} kN/m²`;
  } else {
    brFormulaLine = '一部浮き上がり（Bf/6 < |e| < Bf/2・三角形分布）:  Beff = 3 × (Bf/2 - |e|),  qmax = (2 × ΣV) / Beff';
    brSubLine = `Beff = 3 × (${fmtPlain(BfM * 0.5, 3)} - ${fmtPlain(ov.eAbs, 3)}) = ${fmtPlain(br.bEff, 3)} m,  qmax = (2 × ${fmtPlain(f.sumV, 2)}) / ${fmtPlain(br.bEff, 3)} = ${fmt(br.qMax, 1)} kN/m²`;
  }

  // ---- 第5章：部材断面照査 ----
  const sectionRows = [
    {
      pos: '竪壁付け根 (Y = tf)',
      tensionFace: '背面側引張 (S1)',
      data: sec.stem,
    },
    {
      pos: 'つま先版付け根 (X = Btoe)',
      tensionFace: '底面下端引張 (F1)',
      data: sec.toe,
    },
    {
      pos: 'かかと版付け根 (X = Btoe + ts)',
      tensionFace: '上面上端引張 (F3)',
      data: sec.heel,
    },
  ]
    .map(({ pos, tensionFace, data }) => {
      const sigmaAct = data.AsProv > 0 ? sec.sigmaSa * data.utilRatio : 9999;
      const specParts = String(data.rebarSpec || '').match(/^([^\s(]+)\s*(.*)$/);
      const specHtml = specParts
        ? `<strong class="cr-nowrap">${esc(specParts[1])}</strong>${specParts[2] ? ` <span class="cr-nowrap" style="font-size:10px;color:#475569;">${esc(specParts[2])}</span>` : ''}`
        : `<strong>${esc(data.rebarSpec)}</strong>`;
      return `
          <tr>
            <td><strong>${esc(pos)}</strong><br /><span style="color:#64748b;font-size:10px;">${esc(tensionFace)}</span></td>
            <td class="num">${fmt(data.M, 2)}</td>
            <td class="num">${fmt(data.dMm, 1)}</td>
            <td class="num">${fmt(data.AsReq, 1)}</td>
            <td>${specHtml}</td>
            <td class="num">${fmt(data.AsProv, 1)}</td>
            <td class="num">${fmt(sigmaAct, 1)} / ${sec.sigmaSa}<br /><span style="color:#475569;">(${fmtPlain(data.utilRatio, 3)} / ${(data.utilRatio * 100).toFixed(1)}%)</span></td>
            <td class="center">${statusBadgeHtml(data.ok)}</td>
          </tr>`;
    })
    .join('');

  const sbk = sec.stem.breakdown || {};

  // ---- 第6章：コンクリート・鉄筋材料集計表 ----
  const details = extractBarBendingDetails(safeModel);
  let anchorItem = null;
  const barSummaryRows = details
    .map((d) => {
      if (d.isAnchor || d.mark === 'ANC') anchorItem = d;
      const lenLabelHtml = d.isVariable
        ? `<span class="cr-nowrap">${esc(Math.round(d.minLenMm).toLocaleString('ja-JP'))}〜${esc(Math.round(d.maxLenMm).toLocaleString('ja-JP'))}</span><br /><span class="cr-sub-num">(平均 ${esc(Math.round(d.unitLenMm).toLocaleString('ja-JP'))})</span>`
        : esc(Math.round(d.unitLenMm).toLocaleString('ja-JP'));
      const segTxt = (d.legLabels || []).join(', ');
      return `
          <tr>
            <td class="center"><strong>${esc(d.mark)}</strong></td>
            <td>${esc(d.name || d.shortName)}</td>
            <td class="center">${esc(d.diaLabel)}</td>
            <td class="cr-shape-cell">${esc(SHAPE_JA[d.shapeType] || d.shapeType)}</td>
            <td style="font-family:${REPORT_FONT_MONO};font-size:10.2px;">${esc(segTxt)}</td>
            <td class="num">${lenLabelHtml}</td>
            <td class="num">${fmt(d.count, 0)}</td>
            <td class="num">${fmt(d.totalLenM, 2)}</td>
            <td class="num">${fmt(d.unitWeightKgM, 3)}</td>
            <td class="num">${fmt(d.totalWeightKg, 1)}</td>
          </tr>`;
    })
    .join('');

  const diaRows = (q.byDia || [])
    .map((d) => {
      const spec = REBAR_SPECS[d.dia] || REBAR_SPECS[16];
      const sharePct = q.rebarWeightKg > 0 ? (d.totalWeightKg / q.rebarWeightKg) * 100 : 0;
      return `
          <tr>
            <td class="center"><strong>${esc(d.diaLabel)}</strong></td>
            <td class="num">${fmt(spec.unitWeight, 3)}</td>
            <td class="num">${fmt(d.count, 0)}</td>
            <td class="num">${fmt(d.totalLenM, 2)}</td>
            <td class="num">${fmt(d.totalWeightKg, 1)}</td>
            <td class="num">${fmt(sharePct, 1)}%</td>
          </tr>`;
    })
    .join('');

  const warningsHtml =
    safeStab.warnings && safeStab.warnings.length > 0
      ? `<div class="cr-warn-alert">⚠️ 計算上の注意・限界超過: ${esc(safeStab.warnings.join(' ／ '))}</div>`
      : '';

  const projName = String(options?.projectName || '').trim();
  const reportTitleStr = projName
    ? `【${projName}】逆T式橋台 概略安定計算・配筋断面照査書`
    : '逆T式橋台 概略安定計算・配筋断面照査書';

  return `<article class="calc-report-doc" aria-label="${esc(reportTitleStr)}">
  <!-- 表紙ヘッダ -->
  <header class="cr-cover">
    <div class="cr-cover-top">
      <div>
        <div class="cr-doc-kicker">ABUTMENT REBAR CAD — STRUCTURAL &amp; REBAR VERIFICATION REPORT</div>
        <h1 class="cr-doc-title">${esc(reportTitleStr)}</h1>
        <p class="cr-doc-sub">個人の学習・概略検討用モデル ／ 検討ケース：<strong>${esc(loadCaseTitle)}</strong></p>
      </div>
      <div class="cr-verdict-box">
        <div class="cr-verdict-main ${grandOk ? 'is-ok' : 'is-ng'}">
          総合判定：${grandOk ? '適合 (OK)' : '要見直し (NG)'}
        </div>
        <div style="font-size:10.5px;color:#475569;">作成日時：${esc(createdStr)}</div>
      </div>
    </div>
    <div class="cr-meta-strip">
      <span>外的安定（滑動・転倒・支持力）：${statusBadgeHtml(st.ok)}</span>
      <span>桁かかり長・桁座（SE=${fmt(sc.seActualMm, 0)}/${fmt(sc.seReqMm, 0)}mm）：${statusBadgeHtml(sc.ok)}</span>
      <span>部材断面照査（竪壁・底版）：${statusBadgeHtml(sec.ok)}</span>
      <span>3D配筋干渉（${clashCount}件）：${statusBadgeHtml(clashCount === 0)}</span>
      <span>純かぶり・最小あき：${statusBadgeHtml(Boolean(checks.cover?.ok ?? true) && Boolean(checks.spacing?.ok ?? true))}</span>
      <span>コンクリート量：<strong>${fmt(q.concreteVolM3, 2)} m³</strong></span>
      <span>鉄筋総質量：<strong>${fmt(q.rebarWeightTon, 3)} t</strong> (${fmt(q.rebarRatioKgM3, 1)} kg/m³)</span>
    </div>
  </header>

  <!-- 誠実注記 -->
  <div class="cr-disclaimer">
    <strong>【誠実注記：個人の学習・概略検討用参考モデル】</strong><br />
    ※本計算書および付図（A3配筋図）は、道路橋示方書・コンクリート標準示方書等の一般的な考え方を参考にした<strong>個人の学習・概略検討用の簡易計算モデル</strong>です。
    地震時保有水平耐力法（レベル2地震動）、杭基礎・液状化検討、鉄筋の厳密な定着長・継手設計、現場施工条件等の最終照査には対応していないため、実務の設計・施工には公的基準に基づく専門検討が必要です。
  </div>

  ${warningsHtml}

  <!-- 1. 設計条件・構造諸元 -->
  <section class="cr-sec">
    <h2 class="cr-sec-title">1. 設計条件・構造諸元</h2>
    <div class="cr-grid-2">
      <div>
        <h3 class="cr-sub-title">1.1 躯体構造寸法</h3>
        <div class="cr-table-wrap">
          <table class="cr-table">
            <thead>
              <tr><th>部位・記号</th><th class="num">設定値</th><th>備考</th></tr>
            </thead>
            <tbody>
              <tr><td>橋台全幅 W</td><td class="num">${fmt(g.W, 0)} mm (${fmtPlain(g.W / 1000, 2)} m)</td><td>橋軸直角方向幅</td></tr>
              <tr><td>橋台全高 H (= tf + Hs + Hp)</td><td class="num">${fmt(g.H, 0)} mm (${fmtPlain(g.H / 1000, 2)} m)</td><td>底面〜胸壁天端</td></tr>
              <tr><td>フーチング幅 Bf</td><td class="num">${fmt(g.Bf, 0)} mm (${fmtPlain(g.Bf / 1000, 2)} m)</td><td>つま先 ${fmt(g.Btoe, 0)} + 竪壁 ${fmt(g.ts, 0)} + かかと ${fmt(g.Bheel, 0)}</td></tr>
              <tr><td>フーチング厚 tf</td><td class="num">${fmt(g.tf, 0)} mm (${fmtPlain(g.tf / 1000, 2)} m)</td><td>底版厚さ</td></tr>
              <tr><td>竪壁厚 ts ／ 竪壁高 Hs</td><td class="num">${fmt(g.ts, 0)} mm ／ ${fmt(g.Hs, 0)} mm</td><td>桁座奥行 ${fmt(g.seatDepth, 0)} mm</td></tr>
              <tr><td>胸壁厚 tp ／ 胸壁高 Hp</td><td class="num">${fmt(g.tp, 0)} mm ／ ${fmt(g.Hp, 0)} mm</td><td>前面入隅ハンチ ${fmt(g.haunchSize, 0)}×${fmt(g.haunchSize, 0)} mm</td></tr>
              <tr><td>片持ち翼壁長 Lw ／ 翼壁厚 tw</td><td class="num">${fmt(g.Lw, 0)} mm ／ ${fmt(g.tw, 0)} mm</td><td>${g.Lw > 0 ? `左右各1基・先端高 ${fmt(g.wingTipDepth, 0)} mm` : '翼壁なし設定'}</td></tr>
              <tr><td>支承座・アンカーボルト</td><td class="num">${fmt(g.pedestals.length, 0)} 基（M36×${fmt(g.pedestals.length * 4, 0)}本）</td><td>台座 ${fmt(g.pedLenX, 0)}×${fmt(g.pedWidZ, 0)}×H${fmt(g.Hped, 0)} mm</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <h3 class="cr-sub-title">1.2 使用材料・地盤・荷重条件</h3>
        <div class="cr-table-wrap">
          <table class="cr-table">
            <thead>
              <tr><th>設計項目</th><th class="num">採用値</th><th>適用区分・備考</th></tr>
            </thead>
            <tbody>
              <tr><td>鉄筋コンクリート単位重量 γc</td><td class="num">${fmtPlain(STABILITY_METADATA.constants.gammaConcrete, 1)} kN/m³</td><td>水の単位重量 γw = ${fmtPlain(STABILITY_METADATA.constants.gammaWater, 2)} kN/m³</td></tr>
              <tr><td>鉄筋材質・許容応力度 σsa</td><td class="num">SD345 / ${fmt(sec.sigmaSa, 0)} N/mm²</td><td>${isSeismic ? '地震時割増 (180×1.5=270)' : '常時許容引張応力度'}・j = 7/8</td></tr>
              <tr><td>環境区分・純かぶり c</td><td class="num">c = ${fmt(cp.cover, 0)} mm</td><td>${esc(envLabel)}・粗骨材 ${cp.aggregateMax}mm</td></tr>
              <tr><td>裏込め土 γs ／ 内部摩擦角 φ</td><td class="num">${fmtPlain(sp.gammaSoil, 1)} kN/m³ ／ ${fmt(sp.phi, 0)}°</td><td>水中単位重量 γ' = ${fmtPlain(eff.gammaSub, 2)} kN/m³</td></tr>
              <tr><td>底面摩擦係数 μ ／ 許容支持力 qa</td><td class="num">μ = ${fmtPlain(sp.muBase, 2)} ／ qa = ${fmt(sp.qaAllow, 0)} kN/m²</td><td>検討許容値 qa' = ${fmt(br.qaEff, 0)} kN/m²</td></tr>
              <tr><td>上部工反力 Rd ／ Rl (全幅)</td><td class="num">Rd=${fmt(sp.Rd, 0)} kN ／ Rl=${fmt(eff.RlEff, 0)} kN</td><td>${esc(brgLabel)}（作用位置 x = ${fmtPlain(eff.xBrg, 3)} m）</td></tr>
              <tr><td>背面活荷重 q ／ 設計水平震度 kh</td><td class="num">q=${fmtPlain(eff.qEff, 1)} kN/m² ／ kh=${fmtPlain(eff.khEff, 2)}</td><td>${isSeismic ? '地震時は Rl=0, q=0 として算定' : '常時は kh=0 として算定'}</td></tr>
              <tr><td>地下水位比 Hw/H（水位高 Hw）</td><td class="num">${fmtPlain(sp.waterRatio, 2)}（Hw = ${fmtPlain(eff.Hw, 2)} m）</td><td>${eff.Hw > 0 ? '静水圧 Pw・底面揚圧力 U を考慮' : '地下水位なし（乾燥背面）'}</td></tr>
              <tr><td>落橋防止 支間長 L ／ 桁端遊間 g</td><td class="num">L = ${fmt(sc.spanL, 0)} m ／ g = ${fmt(sc.girderGap, 0)} mm</td><td>${esc(soilClassLabel)}（地盤ひずみ εG = ${fmtPlain(sc.epsilonG, 5)}）</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </section>

  <!-- 2. 土圧係数・作用外力の算定 -->
  <section class="cr-sec">
    <h2 class="cr-sec-title">2. 土圧係数・作用外力の算定（仮想背面 X = Bf = ${fmtPlain(BfM, 2)} m）</h2>
    <div class="cr-formula-box">
      <div><strong>● 主働土圧係数の算定式</strong>（鉛直仮想背面 α = 0°、水平地表面 i = 0°、壁面摩擦角 δ = φ/2 = ${fmtPlain(ep.deltaDeg, 1)}°）</div>
      <div class="cr-formula-line">・常時クーロン式:  Ka = cos²φ / [ cosδ · (1 + √( sin(φ+δ)·sinφ / cosδ ))² ] = <strong>${fmtPlain(ep.Ka, 4)}</strong></div>
      <div class="cr-formula-line">・地震時 物部・岡部式:  Kae = cos²(φ-θ) / [ cosθ · cos(δ+θ) · (1 + √( sin(φ+δ)·sin(φ-θ) / cos(δ+θ) ))² ] = <strong>${fmtPlain(ep.Kae, 4)}</strong>  (θ = arctan(kh) = ${fmtPlain(ep.thetaEffDeg, 2)}°)</div>
      <div style="margin-top:4px;font-size:11px;color:#0369a1;font-weight:700;">
        ⇒ 検討ケース採用係数：${isSeismic ? `K = Kae = ${fmtPlain(ep.K, 4)}` : `K = Ka = ${fmtPlain(ep.K, 4)}`}
      </div>
    </div>

    <div class="cr-table-wrap">
      <table class="cr-table">
        <thead>
          <tr>
            <th>作用外力項目（単位幅 1.0m あたり）</th>
            <th class="num">算定値</th>
            <th class="num">作用位置 [m]</th>
            <th>算定根拠・備考</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>背面主働土圧 水平成分 Pah ／ 鉛直成分 Pav</td>
            <td class="num">Pah = ${fmt(ep.Pah, 2)} kN/m ／ Pav = ${fmt(ep.Pav, 2)} kN/m</td>
            <td class="num">y = ${fmtPlain(ep.yPa, 3)} m / x = ${fmtPlain(BfM, 3)} m</td>
            <td>Pah = Pa·cosδ, Pav = (Pa+Paq)·sinδ（水位上下の有効土圧積分）</td>
          </tr>
          <tr>
            <td>背面活荷重土圧 水平成分 Paqh</td>
            <td class="num">${fmt(ep.Paqh, 2)} kN/m</td>
            <td class="num">y = ${fmtPlain((g.H / 1000) * 0.5, 3)} m</td>
            <td>Paqh = (K · q · H) · cosδ（q = ${fmtPlain(eff.qEff, 1)} kN/m²）</td>
          </tr>
          <tr>
            <td>背面静水圧 Pw ／ 底面揚圧力 U</td>
            <td class="num">Pw = ${fmt(ep.Pw, 2)} kN/m ／ U = ${fmt(f.upliftForce, 2)} kN/m</td>
            <td class="num">yPw = ${fmtPlain(ep.yPw, 3)} m / xU = ${fmtPlain((2 / 3) * BfM, 3)} m</td>
            <td>Pw = 1/2·γw·Hw², U = 1/2·γw·Hw·Bf（Hw = ${fmtPlain(eff.Hw, 2)} m）</td>
          </tr>
          <tr>
            <td>上部工鉛直反力 Vsup ／ 上部工水平力 Hsup</td>
            <td class="num">Vsup = ${fmt(f.Vsup, 2)} kN/m ／ Hsup = ${fmt(f.Hsup, 2)} kN/m</td>
            <td class="num">x = ${fmtPlain(eff.xBrg, 3)} m / y = ${fmtPlain(g.ySeat / 1000, 3)} m</td>
            <td>Vsup = (Rd+Rl)/W, Hsup = ${!isSeismic ? '0.05·Rd/W（常時制動等）' : sp.bearingType === 'fixed' ? 'kh·Rd/W（固定支承地震力）' : '0.10·Rd/W（可動支承摩擦）'}</td>
          </tr>
          <tr>
            <td>躯体地震時慣性力合計 Hinert</td>
            <td class="num">${fmt(f.Hinert, 2)} kN/m</td>
            <td class="num">y = ${fmtPlain(f.yInert, 3)} m</td>
            <td>フーチング・竪壁・胸壁自重 × kh（kh = ${fmtPlain(eff.khEff, 2)}）</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <!-- 3. 荷重・モーメント集計表 -->
  <section class="cr-sec">
    <h2 class="cr-sec-title">3. 荷重・モーメント集計表（単位幅 1.0m あたり・モーメント原点：つま先先端 X=0, Y=0）</h2>
    <div class="cr-table-wrap">
      <table class="cr-table">
        <thead>
          <tr>
            <th>荷重項目</th>
            <th class="num">荷重値 [kN/m]</th>
            <th class="num">作用腕長 x, y [m]</th>
            <th class="num">抵抗モーメント Mr [kN·m/m]</th>
            <th class="num">転倒モーメント Mo [kN·m/m]</th>
            <th>区分・備考</th>
          </tr>
        </thead>
        <tbody>
          <tr class="cr-group-row"><td colspan="6">（1）鉛直荷重 V および抵抗モーメント Mr（下向き正）</td></tr>
          ${vRowsHtml}
          <tr class="cr-group-row"><td colspan="6">（2）水平荷重 H および転倒モーメント Mo（前面向き正）</td></tr>
          ${hRowsHtml}
          <tr class="cr-total-row">
            <td>合計（ΣV, ΣH, ΣMr, ΣMo）</td>
            <td class="num">ΣV = ${fmt(f.sumV, 2)}<br />ΣH = ${fmt(f.sumH, 2)}</td>
            <td class="num">—</td>
            <td class="num">${fmt(f.Mr, 2)}</td>
            <td class="num">${fmt(f.Mo, 2)}</td>
            <td>下向き計 ${fmt(f.sumVDown, 2)} - 揚圧力 ${fmt(f.upliftForce, 2)} kN/m</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <!-- 4. 安定・桁かかり長照査結果 -->
  <section class="cr-sec">
    <h2 class="cr-sec-title">4. 安定・桁かかり長照査結果（滑動・転倒・支持力・落橋防止）</h2>
    <div class="cr-table-wrap">
      <table class="cr-table">
        <thead>
          <tr>
            <th>照査項目</th>
            <th>算定式および数値代入過程</th>
            <th class="num">算出値</th>
            <th class="num">許容値（基準）</th>
            <th class="center">判定</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>① 滑動に対する安定</strong></td>
            <td>
              <div>Fs = (μ · ΣV) / ΣH</div>
              <div class="cr-formula-line">${esc(fsSubStr)}</div>
            </td>
            <td class="num">Fs = <strong>${sl.Fs >= 99 ? '99.99+' : fmtPlain(sl.Fs, 2)}</strong></td>
            <td class="num">Fsa ≥ ${fmtPlain(sl.FsAllow, 2)}<br /><span style="color:#64748b;font-size:10px;">(${isSeismic ? '地震時' : '常時'})</span></td>
            <td class="center">${statusBadgeHtml(sl.ok)}</td>
          </tr>
          <tr>
            <td><strong>② 転倒に対する安定</strong><br /><span style="color:#64748b;font-size:10px;">(合力偏心量 |e|)</span></td>
            <td>
              <div>xR = (Mr - Mo) / ΣV,  e = Bf/2 - xR  （参考安全率 Fo = Mr / Mo = ${ov.Fo >= 99 ? '99+' : fmtPlain(ov.Fo, 2)}）</div>
              <div class="cr-formula-line">${esc(otSubStr)}</div>
            </td>
            <td class="num">|e| = <strong>${fmtPlain(ov.eAbs, 3)} m</strong></td>
            <td class="num">ea ≤ ${fmtPlain(ov.eAllow, 3)} m<br /><span style="color:#64748b;font-size:10px;">(${isSeismic ? 'Bf / 3' : 'Bf / 6'})</span></td>
            <td class="center">${statusBadgeHtml(ov.ok)}</td>
          </tr>
          <tr>
            <td><strong>③ 地盤支持力の照査</strong><br /><span style="color:#64748b;font-size:10px;">(接地幅 Beff = ${fmtPlain(br.bEff, 2)}m)</span></td>
            <td>
              <div>${esc(brFormulaLine)}</div>
              <div class="cr-formula-line">${esc(brSubLine)}</div>
            </td>
            <td class="num">qmax = <strong>${br.overturned ? '超過' : `${fmt(br.qMax, 1)}`}</strong> kN/m²<br /><span style="color:#64748b;font-size:10px;">(qmin = ${fmt(br.qMin, 1)})</span></td>
            <td class="num">qa' ≤ ${fmt(br.qaEff, 1)} kN/m²<br /><span style="color:#64748b;font-size:10px;">(${isSeismic ? '常時×1.5' : '常時許容'})</span></td>
            <td class="center">${statusBadgeHtml(br.ok)}</td>
          </tr>
          <tr>
            <td><strong>④ 桁かかり長・桁座縁端</strong><br /><span style="color:#64748b;font-size:10px;">(落橋防止・道示V参考)</span></td>
            <td>
              <div>SE = (ts - tp) - g = (${fmt(g.ts, 0)} - ${fmt(g.tp, 0)}) - ${fmt(sc.girderGap, 0)} = ${fmt(sc.seActualMm, 0)} mm（余裕 ${sc.marginMm >= 0 ? '+' : ''}${fmt(sc.marginMm, 0)} mm）</div>
              <div class="cr-formula-line">SEM = 700 + 5×${fmt(sc.spanL, 0)} = ${fmt(sc.semReqMm, 0)} mm,  uR+uG = ${fmt(sc.uRMm, 0)}+${fmt(sc.uGMm, 0)} = ${fmt(sc.seDispMm, 0)} mm → 必要 SE,req = ${fmt(sc.seReqMm, 0)} mm ／ 台座縁端 前ef=${fmt(sc.pedFrontEdgeMm, 0)}mm(≥${sc.minFrontEdgeMm}), 後eb=${fmt(sc.pedBackClearMm, 0)}mm(≥${sc.minBackClearMm})</div>
            </td>
            <td class="num">SE = <strong>${fmt(sc.seActualMm, 0)} mm</strong><br /><span style="color:#64748b;font-size:10px;">(ef=${fmt(sc.pedFrontEdgeMm, 0)} / eb=${fmt(sc.pedBackClearMm, 0)})</span></td>
            <td class="num">SE ≥ ${fmt(sc.seReqMm, 0)} mm<br /><span style="color:#64748b;font-size:10px;">(ef≥${sc.minFrontEdgeMm} / eb≥${sc.minBackClearMm})</span></td>
            <td class="center">${statusBadgeHtml(sc.ok)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <!-- 5. 配筋連動 部材断面照査結果 -->
  <section class="cr-sec">
    <h2 class="cr-sec-title">5. 配筋CAD連動 部材断面照査結果（許容応力度法簡易照査・単位幅 1.0m あたり）</h2>
    <div class="cr-formula-box">
      <div class="cr-formula-line">必要鉄筋量算定式:  As,req = (M × 10⁶) / (σsa · j · d)  [mm²/m]   （ここに σsa = ${sec.sigmaSa} N/mm², j = 7/8 = 0.875）</div>
      <div style="font-size:10.8px;color:#475569;margin-top:2px;">
        竪壁付け根曲げモーメント内訳: 主働土圧 ${fmt(sbk.earth, 1)} + 活荷重土圧 ${fmt(sbk.surcharge, 1)} + 静水圧 ${fmt(sbk.water, 1)} + 上部工水平 ${fmt(sbk.Hsup, 1)} + 偏心 ${fmt((sbk.VsupEcc || 0) + (sbk.parapetEcc || 0), 1)} + 慣性力 ${fmt(sbk.inert, 1)} = <strong>${fmt(sec.stem.M, 2)} kN·m/m</strong>
      </div>
    </div>
    <div class="cr-table-wrap">
      <table class="cr-table">
        <thead>
          <tr>
            <th>照査断面位置</th>
            <th class="num">設計曲げ M [kN·m/m]</th>
            <th class="num">有効高 d [mm]</th>
            <th class="num">必要鉄筋量 As,req [mm²/m]</th>
            <th>現在CAD配置筋</th>
            <th class="num">配置鉄筋量 As,prov [mm²/m]</th>
            <th class="num">応力度 σs / σsa [N/mm²] (比率)</th>
            <th class="center">判定</th>
          </tr>
        </thead>
        <tbody>
          ${sectionRows}
        </tbody>
      </table>
    </div>
    <p class="cr-note">
      <strong>● 配筋照査・施工性コメント：</strong>
      ${esc(safeStab.recommendation?.summary || '全断面適合')} ／
      純かぶり照査：実際 ${fmt(checks.cover?.actualMm ?? cp.cover, 0)}mm（必要 ${fmt(checks.cover?.requiredMm ?? 70, 0)}mm・${checks.cover?.ok !== false ? 'OK' : 'NG'}） ／
      主筋純あき：${fmt(checks.spacing?.clearMm ?? 0, 1)}mm（バイブレーター60mm挿入：${checks.spacing?.vibratorOk !== false ? '可' : '不可'}） ／
      3D鉄筋・アンカー干渉：${clashCount}件（${clashCount === 0 ? 'OK' : 'NG'}）
    </p>
  </section>

  <!-- 6. コンクリート数量・鉄筋材料集計表 -->
  <section class="cr-sec">
    <h2 class="cr-sec-title">6. コンクリート数量・鉄筋材料集計表</h2>

    <h3 class="cr-sub-title">6.1 部位別コンクリート体積集計</h3>
    <div class="cr-table-wrap">
      <table class="cr-table">
        <thead>
          <tr>
            <th class="num">フーチング [m³]</th>
            <th class="num">竪壁 [m³]</th>
            <th class="num">胸壁・ハンチ [m³]</th>
            <th class="num">片持ち翼壁(2基) [m³]</th>
            <th class="num">支承座(${g.pedestals.length}基) [m³]</th>
            <th class="num">合計体積 Vc [m³]</th>
            <th class="num">単位鉄筋量 [kg/m³]</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="num">${fmt(q.footingVolM3, 2)}</td>
            <td class="num">${fmt(q.stemVolM3, 2)}</td>
            <td class="num">${fmt(q.parapetVolM3, 2)}</td>
            <td class="num">${fmt(q.wingVolM3, 2)}</td>
            <td class="num">${fmt(q.pedestalVolM3, 3)}</td>
            <td class="num"><strong>${fmt(q.concreteVolM3, 2)}</strong></td>
            <td class="num"><strong>${fmt(q.rebarRatioKgM3, 1)}</strong></td>
          </tr>
        </tbody>
      </table>
    </div>

    <h3 class="cr-sub-title">6.2 全マーク鉄筋加工帳サマリー（全 ${details.length} マーク）</h3>
    <div class="cr-table-wrap">
      <table class="cr-table">
        <thead>
          <tr>
            <th class="center">記号</th>
            <th>部材名称</th>
            <th class="center">呼び径</th>
            <th>形状区分</th>
            <th>辺寸法内訳 [mm]</th>
            <th class="num">1本加工長 [mm]</th>
            <th class="num">本数</th>
            <th class="num">総延長 [m]</th>
            <th class="num">単重 [kg/m]</th>
            <th class="num">総質量 [kg]</th>
          </tr>
        </thead>
        <tbody>
          ${barSummaryRows}
          <tr class="cr-total-row">
            <td colspan="6">鉄筋合計（SD345 異形棒鋼・アンカーボルト除く）</td>
            <td class="num">${fmt(q.rebarCount, 0)}</td>
            <td class="num">${fmt(q.rebarTotalLenM, 2)}</td>
            <td class="num">—</td>
            <td class="num">${fmt(q.rebarWeightKg, 1)}<br /><span class="cr-sub-num">(${fmt(q.rebarWeightTon, 3)} t)</span></td>
          </tr>
          ${
            anchorItem
              ? `<tr class="cr-sub-row">
            <td colspan="6">参考計上：支承アンカーボルト（${esc(anchorItem.diaLabel)}）</td>
            <td class="num">${fmt(anchorItem.count, 0)}</td>
            <td class="num">${fmt(anchorItem.totalLenM, 2)}</td>
            <td class="num">${fmt(anchorItem.unitWeightKgM, 3)}</td>
            <td class="num">${fmt(anchorItem.totalWeightKg, 1)}</td>
          </tr>`
              : ''
          }
        </tbody>
      </table>
    </div>

    <h3 class="cr-sub-title">6.3 呼び径別 鉄筋材料集計表</h3>
    <div class="cr-table-wrap">
      <table class="cr-table">
        <thead>
          <tr>
            <th class="center">呼び径</th>
            <th class="num">単位質量 [kg/m]</th>
            <th class="num">本数</th>
            <th class="num">総延長 [m]</th>
            <th class="num">総質量 [kg]</th>
            <th class="num">質量構成比</th>
          </tr>
        </thead>
        <tbody>
          ${diaRows}
          <tr class="cr-total-row">
            <td class="center">合計 (SD345)</td>
            <td class="num">—</td>
            <td class="num">${fmt(q.rebarCount, 0)}</td>
            <td class="num">${fmt(q.rebarTotalLenM, 2)}</td>
            <td class="num">${fmt(q.rebarWeightKg, 1)}</td>
            <td class="num">100.0%</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</article>`;
}

/**
 * 「安定計算書」＋末尾「付図：A3配筋図3シート（ベクタSVG）」を統合した
 * 完全自己完結スタンドアロン HTML 文字列を生成する。
 *
 * @param {ReturnType<typeof generateAbutmentModel>} model
 * @param {ReturnType<typeof computeAbutmentStability>|null} [stability]
 * @param {Partial<typeof DEFAULT_STABILITY_PARAMS>} [stabParams]
 * @param {Array<ReturnType<import('./sheet_composer.js').composeAbutmentSheet>>|null} [sheets]
 * @param {{ palette?: 'cad-light' | 'cad-dark' | 'mono-print', createdAt?: string | Date, title?: string }} [options]
 * @returns {string}
 */
export function buildFullReportAndSheetsHtml(
  model,
  stability,
  stabParams = {},
  sheets = null,
  options = {}
) {
  const safeModel =
    model && model.geom && model.params
      ? model
      : generateAbutmentModel(DEFAULT_PARAMS);

  const sp = sanitizeStabilityParams(
    stabParams && Object.keys(stabParams).length > 0
      ? stabParams
      : stability?.params || DEFAULT_STABILITY_PARAMS
  );
  const safeStab =
    stability && stability.stability && stability.sections
      ? stability
      : computeAbutmentStability(safeModel, sp);

  const sheetList =
    Array.isArray(sheets) && sheets.length > 0
      ? sheets
      : composeAllAbutmentSheets(safeModel, safeStab, options);

  const paletteKey = normalizeSheetPaletteKey(options.palette || 'cad-light');
  const reportBody = renderCalculationReportBodyHtml(safeModel, safeStab, sp, options);

  const projTag = String(options?.projectName || '').trim();
  const docTitle = esc(
    options.title ||
      (projTag
        ? `【${projTag}】逆T式橋台 安定計算・断面照査書 ＆ A3配筋図セット — ABUTMENT REBAR CAD`
        : '逆T式橋台 安定計算・断面照査書 ＆ A3配筋図セット — ABUTMENT REBAR CAD')
  );

  const appendixHtml = sheetList
    .map((sh, idx) => {
      const svg = renderSheetToSvgString(sh, { palette: paletteKey });
      const cap = esc(`付図 ${idx + 1}（図番 ${sh.sheetNo}）：${sh.titleJa}`);
      return `    <section class="appendix-sheet-page" id="appendix-sheet-${idx + 1}" aria-label="${cap}">
      <div class="appendix-caption no-print">${cap}</div>
      <div class="appendix-svg-frame">
${svg}
      </div>
    </section>`;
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
      margin: 10mm;
    }
    @page a3full {
      size: A3 landscape;
      margin: 0;
    }
    *, *::before, *::after {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #1e293b;
      color: #0f172a;
      font-family: ${REPORT_FONT_SANS};
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .bundle-toolbar {
      position: sticky;
      top: 0;
      z-index: 60;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
      padding: 10px 18px;
      background: #0f172a;
      color: #f8fafc;
      border-bottom: 1px solid #334155;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.38);
    }
    .bundle-toolbar-title {
      font-size: 13.5px;
      font-weight: 800;
    }
    .bundle-toolbar-sub {
      font-size: 11px;
      color: #94a3b8;
    }
    .bundle-actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    .b-btn {
      height: 32px;
      padding: 0 12px;
      border-radius: 5px;
      border: 1px solid #475569;
      background: #1e293b;
      color: #f8fafc;
      font-family: inherit;
      font-size: 12px;
      font-weight: 700;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      cursor: pointer;
    }
    .b-btn:hover {
      background: #334155;
    }
    .b-btn-primary {
      background: #0284c7;
      border-color: #38bdf8;
      color: #ffffff;
    }
    .b-btn-primary:hover {
      background: #0369a1;
    }
    .bundle-main {
      padding: 22px 14px 40px;
    }
    .report-section-wrap {
      margin-bottom: 28px;
    }
    .appendix-section-wrap {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 22px;
    }
    .appendix-sheet-page {
      width: min(96vw, 1260px);
    }
    .appendix-caption {
      color: #e2e8f0;
      font-size: 12.5px;
      font-weight: 700;
      margin-bottom: 6px;
      padding-left: 4px;
    }
    .appendix-svg-frame {
      width: 100%;
      aspect-ratio: 420 / 297;
      background: #ffffff;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
      border-radius: 3px;
      overflow: hidden;
    }
    .appendix-svg-frame > svg {
      display: block;
      width: 100%;
      height: 100%;
    }
    ${REPORT_SCOPED_CSS}
    @media print {
      html, body {
        background: #ffffff;
      }
      .no-print, .bundle-toolbar {
        display: none !important;
      }
      .bundle-main {
        padding: 0;
        margin: 0;
      }
      .report-section-wrap {
        margin: 0;
      }
      .calc-report-doc {
        max-width: none;
        box-shadow: none;
        padding: 0;
        border-radius: 0;
      }
      .appendix-section-wrap {
        display: block;
      }
      .appendix-sheet-page {
        page: a3full;
        width: 420mm !important;
        height: 297mm !important;
        max-width: none !important;
        margin: 0 !important;
        padding: 0 !important;
        page-break-before: always;
        break-before: page;
        overflow: hidden;
      }
      .appendix-svg-frame {
        width: 420mm !important;
        height: 297mm !important;
        aspect-ratio: auto !important;
        box-shadow: none !important;
        border-radius: 0 !important;
      }
      .appendix-svg-frame > svg {
        width: 420mm !important;
        height: 297mm !important;
      }
    }
  </style>
</head>
<body>
  <header class="bundle-toolbar no-print">
    <div>
      <div class="bundle-toolbar-title">${docTitle}</div>
      <div class="bundle-toolbar-sub">※安定計算書＋付図A3配筋図3枚セット（個人の学習・概略検討用参考資料）</div>
    </div>
    <div class="bundle-actions">
      <a class="b-btn" href="#report-top">📄 安定計算書</a>
      <a class="b-btn" href="#appendix-sheet-1">📐 付図1〜3（A3配筋図）</a>
      <button type="button" class="b-btn b-btn-primary" onclick="window.print()">🖨️ PDF保存 / 印刷する</button>
      <button type="button" class="b-btn" onclick="window.close()">閉じる</button>
    </div>
  </header>

  <main class="bundle-main">
    <div id="report-top" class="report-section-wrap">
${reportBody}
    </div>

    <div class="appendix-section-wrap">
${appendixHtml}
    </div>
  </main>
</body>
</html>
`;
}
