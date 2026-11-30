/**
 * ABUTMENT REBAR CAD — メインアプリケーションコントローラ (viewer/app.js)
 * rebar_engine.js / dxf_exporter.js / scene3d.js / drawing2d.js を統合制御
 * リアルタイム再計算・3D/2D同期・4D組立再生・干渉対策ガイド・window.__cadApi 提供
 */

import {
  DEFAULT_PARAMS,
  REBAR_SPECS,
  PRESETS,
  PRACTICAL_SCENARIO_PRESET,
  LAYERS,
  BUILD_STEPS,
  sanitizeParams,
  generateAbutmentModel,
  computeAutoResolvePatch,
} from './rebar_engine.js';
import {
  DEFAULT_STABILITY_PARAMS,
  STABILITY_SCENARIO_PRESET,
  sanitizeStabilityParams,
  computeAbutmentStability,
  recommendRebarForSection,
  recommendGeometryForSeat,
} from './stability_engine.js';
import {
  DEFAULT_NEW_ABUTMENT_SPEC,
  sanitizeNewAbutmentSpec,
  autoDesignAbutment,
  computeSafeAutoResolve,
  CLASH_CATEGORY_META,
  analyzeClashRemediationOptions,
  compareAbutmentAlternatives,
  estimateDirectCost,
  toAsciiProjectLabel,
} from './auto_designer.js';
import { exportQuantityXlsx } from './xlsx_exporter.js';
import * as DxfExporter from './dxf_exporter.js';
import {
  SHEET_DEFS,
  composeAbutmentSheet,
} from './sheet_composer.js';
import {
  exportSheetSFC,
  exportCombinedSheetsSFC,
} from './sfc_exporter.js';
import {
  normalizeSheetPaletteKey,
  renderSheetToSvgString,
  buildSheetsPrintHtml,
} from './sheet_renderer.js';
import {
  REPORT_SCOPED_CSS,
  renderCalculationReportBodyHtml,
  buildFullReportAndSheetsHtml,
} from './report_generator.js';
import { AbutmentCadScene3D } from './scene3d.js';
import {
  drawCad2DView,
  ROLE_COLORS_DARK,
  ROLE_COLORS_LIGHT,
  DIA_COLORS_DARK,
  DIA_COLORS_LIGHT,
} from './drawing2d.js';

// ============================================================================
// 定義フォールバック＆正規化ヘルパー
// ============================================================================
const FALLBACK_LAYERS = [
  { id: 'CONCRETE', name: '躯体コンクリート',       color: '#94a3b8' },
  { id: 'F_BOT',    name: 'フーチング下端筋',       color: ROLE_COLORS_DARK.footMain },
  { id: 'F_TOP',    name: 'フーチング上端筋',       color: ROLE_COLORS_DARK.footMain },
  { id: 'S_MAIN',   name: '竪壁主鉄筋',             color: ROLE_COLORS_DARK.stemBack },
  { id: 'S_DIST',   name: '竪壁配力・帯鉄筋',       color: ROLE_COLORS_DARK.dist },
  { id: 'PARAPET',  name: '胸壁・ハンチ筋',         color: ROLE_COLORS_DARK.parapet },
  { id: 'WING',     name: '翼壁鉄筋',               color: ROLE_COLORS_DARK.wing },
  { id: 'BEARING',  name: '支承座筋・アンカー',     color: ROLE_COLORS_DARK.bearing },
  { id: 'CLASH',    name: '3D 干渉マーカー',        color: '#ff3b30' },
];

const FALLBACK_STEPS = [
  { step: 1, name: 'フーチング下端配筋 (F1/F2)' },
  { step: 2, name: 'フーチング上端・帯筋・竪壁差し筋 (F3..F5/S1s/S2s)' },
  { step: 3, name: '竪壁主鉄筋 重ね継手組立 (S1/S2・Ls=40d)' },
  { step: 4, name: '竪壁配力・帯鉄筋 (S3/S4)' },
  { step: 5, name: '胸壁(40d定着)・翼壁配筋 (P/W)' },
  { step: 6, name: '支承座・アンカー設置 (B1/ANC)' },
];

const SHORT_PRESET_LABELS = {
  standard: '① 標準逆T橋台',
  anchor_clash: '② アンカー干渉',
  congested: '③ 過密2段配筋',
  wing_dense: '④ 翼壁隅角過密',
  salt_cover: '⑤ 塩害かぶり不足',
  seismic_ng: '⑥ 地震時L1 NG検証',
  pile_obstacle_clash: '⑦ 杭＋箱抜き干渉',
};

// 加工帳テーブル用の文字切れゼロ短名マップ（rebar_engine.js の shortName 優先）
const SHORT_BAR_NAMES = {
  F1:   '底版下端主筋',
  F2:   '底版下端配力',
  F3:   '底版上端主筋',
  F4:   '底版上端配力',
  F5:   '底版帯鉄筋',
  S1s:  '背面差し筋',
  S1cs: '背面2段差筋',
  S1a:  '背面主筋(通し)',
  S1b:  '背面主筋(段落)',
  S1c:  '背面2段主筋',
  S2s:  '前面差し筋',
  S2:   '前面主筋',
  S3:   '竪壁水平配力',
  S4:   '帯鉄筋',
  S4a:  '端部帯鉄筋',
  S4b:  '中間帯鉄筋',
  P1:   '胸壁主筋',
  P1h:  'ハンチ斜め筋',
  P2:   '胸壁水平配力',
  W1:   '翼壁水平主筋',
  W2:   '翼壁鉛直配力',
  B1:   '支承座メッシュ',
  PH:   '杭頭主鉄筋',
  PHt:  '杭頭帯鉄筋',
  ANC:  '支承アンカー',
};

// 自動回避トースト差分表示用のパラメータ日本語名称＆単位
const PARAM_LABELS = {
  W: ['橋台幅', 'mm'],
  Bf: ['フーチング幅', 'mm'],
  Btoe: ['つま先長', 'mm'],
  tf: ['フーチング厚', 'mm'],
  ts: ['竪壁厚', 'mm'],
  Hs: ['竪壁高', 'mm'],
  Hp: ['胸壁高', 'mm'],
  tp: ['胸壁厚', 'mm'],
  Lw: ['翼壁長', 'mm'],
  tw: ['翼壁厚', 'mm'],
  nBearings: ['支承基数', '基'],
  cover: ['純かぶり', 'mm'],
  mainDia: ['主鉄筋径', 'mm'],
  mainPitch: ['主鉄筋ピッチ', 'mm'],
  mainLayers: ['背面主筋段数', '段'],
  cutoffRatio: ['段落し比', ''],
  footDia: ['底版主筋径', 'mm'],
  footPitch: ['底版ピッチ', 'mm'],
  distDia: ['配力筋径', 'mm'],
  distPitch: ['配力筋ピッチ', 'mm'],
  wingDia: ['翼壁主筋径', 'mm'],
  anchorShiftZ: ['支承アンカーZ調整', 'mm'],
  envType: ['環境区分', ''],
  aggregateMax: ['粗骨材最大', 'mm'],
  foundationType: ['基礎形式', ''],
  pileDia: ['杭径', 'mm'],
  pileRowsX: ['杭列数', '列'],
  pileColsZ: ['杭直角本数', '本'],
  pileRebarEmbed: ['杭頭定着長', 'mm'],
  pileDesignLenM: ['想定杭長', 'm'],
  unseatingBox: ['落橋防止箱抜き', ''],
  drainPipes: ['水抜きパイプ', ''],
  avoidObstacles: ['鉄筋局部回避', ''],
};

const ROLE_LEGEND_3D = [
  { key: 'stemBack',  label: '背面主筋' },
  { key: 'stemFront', label: '前面主筋' },
  { key: 'footMain',  label: '底版主筋' },
  { key: 'dist',      label: '配力筋' },
  { key: 'stirrup',   label: '帯鉄筋' },
  { key: 'parapet',   label: '胸壁筋' },
  { key: 'wing',      label: '翼壁筋' },
  { key: 'bearing',   label: '支承座筋' },
  { key: 'anchor',    label: 'アンカー' },
];

const DIA_LEGEND_3D = [
  { key: 32, label: 'D32' },
  { key: 29, label: 'D29' },
  { key: 25, label: 'D25' },
  { key: 22, label: 'D22' },
  { key: 19, label: 'D19' },
  { key: 16, label: 'D16' },
  { key: 13, label: 'D13' },
  { key: 36, label: 'M36' },
];

function getLayerSwatchCss(layerId, theme) {
  const rc = theme === 'light' ? ROLE_COLORS_LIGHT : ROLE_COLORS_DARK;
  switch (layerId) {
    case 'CONCRETE': return '#94a3b8';
    case 'F_BOT':
    case 'F_TOP':    return rc.footMain;
    case 'S_MAIN':   return rc.stemBack;
    case 'S_DIST':   return rc.dist;
    case 'PARAPET':  return rc.parapet;
    case 'WING':     return rc.wing;
    case 'BEARING':  return `linear-gradient(135deg, ${rc.bearing} 50%, ${rc.anchor} 50%)`;
    case 'CLASH':    return '#ff3b30';
    default:         return '#94a3b8';
  }
}

function normalizePresets(raw) {
  if (!raw) return [];
  const entries = Array.isArray(raw)
    ? raw.map((p, idx) => [p.id || `preset_${idx}`, p])
    : Object.entries(raw);

  return entries.map(([id, p]) => {
    const mergedParams = sanitizeParams({ ...DEFAULT_PARAMS, ...(p.params || p) });
    return {
      id,
      label: p.label || p.name || p.title || id,
      shortLabel: SHORT_PRESET_LABELS[id] || p.shortLabel || p.label || p.name || id,
      description: p.description || p.desc || '',
      params: mergedParams,
    };
  });
}

function normalizeLayers(raw) {
  let list = [];
  if (Array.isArray(raw) && raw.length > 0) {
    list = raw.map((l) => ({
      id: l.id || l.key,
      name: l.name || l.label || l.id,
      color: l.color || '#94a3b8',
    }));
  } else if (raw && typeof raw === 'object' && Object.keys(raw).length > 0) {
    list = Object.entries(raw).map(([id, l]) => ({
      id: l.id || id,
      name: l.name || l.label || id,
      color: l.color || '#94a3b8',
    }));
  } else {
    list = FALLBACK_LAYERS.slice();
  }
  const ids = new Set(list.map((x) => x.id));
  if (!ids.has('CONCRETE')) list.unshift(FALLBACK_LAYERS[0]);
  if (!ids.has('CLASH')) list.push(FALLBACK_LAYERS[FALLBACK_LAYERS.length - 1]);
  return list;
}

function normalizeBuildSteps(raw) {
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.map((s, idx) => ({
      step: Number(s.step ?? s.id ?? idx + 1),
      name: s.name || s.label || s.title || `Step ${idx + 1}`,
    }));
  }
  if (raw && typeof raw === 'object') {
    return Object.entries(raw).map(([k, v]) => ({
      step: Number(v.step ?? k),
      name: typeof v === 'string' ? v : (v.name || v.label || `Step ${k}`),
    }));
  }
  return FALLBACK_STEPS.slice();
}

const PRESET_LIST = [
  ...normalizePresets(PRESETS),
  {
    id: STABILITY_SCENARIO_PRESET.id,
    label: STABILITY_SCENARIO_PRESET.name,
    shortLabel: SHORT_PRESET_LABELS[STABILITY_SCENARIO_PRESET.id] || STABILITY_SCENARIO_PRESET.shortName,
    description: STABILITY_SCENARIO_PRESET.description,
    params: sanitizeParams({ ...DEFAULT_PARAMS, ...STABILITY_SCENARIO_PRESET.cadParams }),
    stabParams: sanitizeStabilityParams(STABILITY_SCENARIO_PRESET.stabParams),
  },
  {
    id: PRACTICAL_SCENARIO_PRESET.id,
    label: PRACTICAL_SCENARIO_PRESET.name,
    shortLabel: SHORT_PRESET_LABELS[PRACTICAL_SCENARIO_PRESET.id] || PRACTICAL_SCENARIO_PRESET.shortName,
    description: PRACTICAL_SCENARIO_PRESET.description,
    params: sanitizeParams({ ...DEFAULT_PARAMS, ...PRACTICAL_SCENARIO_PRESET.params }),
  },
];
const LAYER_LIST = normalizeLayers(LAYERS);
const STEP_LIST = normalizeBuildSteps(BUILD_STEPS);

function paramsEqual(a, b) {
  for (const k of Object.keys(DEFAULT_PARAMS)) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function stabParamsEqual(a, b) {
  for (const k of Object.keys(DEFAULT_STABILITY_PARAMS)) {
    if (k === 'showLoads3D') continue;
    if (a[k] !== b[k]) return false;
  }
  return true;
}

// ============================================================================
// アプリケーション状態
// ============================================================================
const isNarrowInit = window.innerWidth <= 820;

const state = {
  ready: false,
  presetId: 'standard',
  projectName: '',
  savedProjectId: '',
  savedProjects: [],
  wizardSpec: { ...DEFAULT_NEW_ABUTMENT_SPEC },
  wizardResult: null,
  wizardMode: 'single',       // 'single' | 'compare'
  wizardComparison: null,
  lastSafeResolve: null,
  params: sanitizeParams({ ...DEFAULT_PARAMS }),
  stabParams: sanitizeStabilityParams({ ...DEFAULT_STABILITY_PARAMS, showLoads3D: false }),
  model: null,
  stability: null,

  viewMode: 'split',          // '3d' | 'split' | 'quad' | 'sheet'
  last3DViewMode: 'split',    // '3d' | 'split' | 'quad'
  activeSheet: 'general',     // 'general' | 'schedule' | 'detail' | 'report'
  lastDrawingSheetId: 'general',
  sheetPalette: 'cad-light',  // 'cad-light' | 'cad-dark' | 'mono-print'
  sheetZoom: 1.0,             // 0.5 .. 3.5
  sheetPanX: 0,
  sheetPanY: 0,
  _sheetDirty: true,
  _cachedSheets: null,

  drawing2DView: 'section',   // 'section' | 'front' | 'plan'
  canvasTheme: 'dark',        // 'dark' | 'light'
  colorMode: 'byRole',        // 'byRole' | 'byDia'
  concreteMode: 'xray',       // 'xray' | 'solid' | 'wire' | 'hidden'
  lastVisibleConcreteMode: 'xray',
  buildStep: 6,               // 1..6
  clip: { axis: 'none', ratio: 0.5 },
  layerVis: Object.fromEntries(LAYER_LIST.map((l) => [l.id, true])),

  leftTab: 'geom',            // 'geom' | 'rebar' | 'loads' | 'layers'
  rightTab: 'check',          // 'check' | 'stability' | 'barlist' | 'cad'
  panels: {
    left: !isNarrowInit,
    right: !isNarrowInit,
  },

  cameraPreset: 'iso',
  userHasMovedCamera: false,

  measureMode: false,
  measureState: { active: false, p1Mm: null, p2Mm: null, distMm: null },

  lockedHighlightMark: null,
  hoverHighlightMark: null,
  hoveredBar: null,

  activeClashCategory: null,
  clashAnalysis: null,
  clashAnalysisKey: null,
  lastRemediationBackup: null,
  advisorReturnFocusEl: null,

  stepPlayTimer: null,
  toastTimer: null,
};

let scene3d = null;
let rafId = null;
let stabRafId = null;

// ============================================================================
// DOM 参照
// ============================================================================
const $ = (id) => document.getElementById(id);

const dom = {
  viewport: $('cad-viewport'),
  panelLeft: $('panel-left'),
  panelRight: $('panel-right'),
  host3d: $('canvas-3d-host'),
  canvas2dMain: $('canvas-2d-main'),
  canvasQuadSection: $('canvas-quad-section'),
  canvasQuadFront: $('canvas-quad-front'),
  canvasQuadPlan: $('canvas-quad-plan'),

  presetGrid: $('preset-grid'),
  layerList: $('layer-list'),

  btnConcreteMode: $('btn-concrete-mode'),
  btnColorMode: $('btn-color-mode'),
  btnThemeToggle: $('btn-theme-toggle'),
  btn2dThemeInline: $('btn-2d-theme-inline'),
  btnMeasure: $('btn-measure'),
  btnLoads3D: $('btn-loads-3d'),
  btnToggleLeft: $('btn-toggle-left'),
  btnToggleRight: $('btn-toggle-right'),
  btnAutoResolve: $('btn-auto-resolve'),
  btnFocusClashFirst: $('btn-focus-clash-first'),
  btnApplyRecRebar: $('btn-apply-rec-rebar'),
  btnPlayStep: $('btn-play-step'),
  btnClearHighlight: $('btn-clear-highlight'),
  btnMeasureClear: $('btn-measure-clear'),

  ctrlBuildStep: $('ctrl-build-step'),
  stepLabelText: $('step-label-text'),
  ctrlClipRatio: $('ctrl-clip-ratio'),
  valClipRatio: $('val-clip-ratio'),

  hudModeChip: $('hud-mode-chip'),
  hud3dLegend: $('hud-3d-legend'),
  hudClashBadge: $('hud-clash-badge'),
  hudMeasureBar: $('hud-measure-bar'),
  hudMeasureText: $('hud-measure-text'),
  hudHoverBar: $('hud-hover-bar'),
  hudHoverMark: $('hud-hover-mark'),
  hudHoverDesc: $('hud-hover-desc'),

  overallBanner: $('overall-banner'),
  overallBadge: $('overall-badge'),
  overallTitle: $('overall-title'),
  overallSub: $('overall-sub'),

  cardClash: $('card-clash'),
  badgeClash: $('badge-clash'),
  summaryClash: $('summary-clash'),
  clashCategoryChips: $('clash-category-chips'),
  clashDiagHint: $('clash-diag-hint'),
  remediationRevertRow: $('remediation-revert-row'),
  btnRevertRemediation: $('btn-revert-remediation'),
  clashList: $('clash-list'),

  // 干渉対策・設計判断ガイドモーダル DOM
  clashAdvisorModal: $('clash-advisor-modal'),
  advisorModalBackdrop: $('advisor-modal-backdrop'),
  btnAdvisorClose: $('btn-advisor-close'),
  btnAdvisorCancel: $('btn-advisor-cancel'),
  advisorClashPill: $('advisor-clash-pill'),
  advisorCatBadges: $('advisor-cat-badges'),
  advisorGuidingQuestion: $('advisor-guiding-question'),
  advisorOptionCards: $('advisor-option-cards'),
  advisorManualBtns: $('advisor-manual-btns'),

  cardCover: $('card-cover'),
  badgeCover: $('badge-cover'),
  valCoverActual: $('val-cover-actual'),
  valCoverReq: $('val-cover-req'),
  summaryCover: $('summary-cover'),

  cardSpacing: $('card-spacing'),
  badgeSpacing: $('badge-spacing'),
  valSpacingClear: $('val-spacing-clear'),
  valSpacingReq: $('val-spacing-req'),
  valSpacingVib: $('val-spacing-vib'),
  valSpacingL2: $('val-spacing-l2'),
  summarySpacing: $('summary-spacing'),

  cardRatio: $('card-ratio'),
  badgeRatio: $('badge-ratio'),
  valConcVol: $('val-conc-vol'),
  valRebarTon: $('val-rebar-ton'),
  valRebarRatio: $('val-rebar-ratio'),
  valAnchorCnt: $('val-anchor-cnt'),
  volBreakdown: $('vol-breakdown'),
  summaryRatio: $('summary-ratio'),

  barlistTbody: $('barlist-tbody'),
  barlistTfoot: $('barlist-tfoot'),
  diaSummaryTbody: $('dia-summary-tbody'),
  diaSummaryTfoot: $('dia-summary-tfoot'),
  cadDxfSummary: $('cad-dxf-summary'),

  statusCoord: $('status-coord'),
  statusTool: $('status-tool'),
  statusHoverBar: $('status-hover-bar'),
  statusQty: $('status-qty'),
  statusStabBadge: $('status-stab-badge'),
  statusClashBadge: $('status-clash-badge'),

  stabSummaryCard: $('stab-summary-card'),
  stabCaseLabel: $('stab-case-label'),
  stabOverallPill: $('stab-overall-pill'),
  stabEpcMeta: $('stab-epc-meta'),
  stabWarnings: $('stab-warnings'),
  cardStab3Checks: $('card-stab-3checks'),
  stab3ChecksPill: $('stab-3checks-pill'),
  stabFsVal: $('stab-fs-val'),
  stabFsAllow: $('stab-fs-allow'),
  stabFsPill: $('stab-fs-pill'),
  stabFsBar: $('stab-fs-bar'),
  stabEVal: $('stab-e-val'),
  stabEAllow: $('stab-e-allow'),
  stabEPill: $('stab-e-pill'),
  stabEBar: $('stab-e-bar'),
  stabFoVal: $('stab-fo-val'),
  stabUpliftNote: $('stab-uplift-note'),
  stabQmaxVal: $('stab-qmax-val'),
  stabQaVal: $('stab-qa-val'),
  stabQPill: $('stab-q-pill'),
  stabQBar: $('stab-q-bar'),
  stabQminVal: $('stab-qmin-val'),
  stabBeffVal: $('stab-beff-val'),
  cardStabSeat: $('card-stab-seat'),
  stabSeatPill: $('stab-seat-pill'),
  stabSeVal: $('stab-se-val'),
  stabSeReq: $('stab-se-req'),
  stabSePill: $('stab-se-pill'),
  stabSeBar: $('stab-se-bar'),
  stabSeatDepth: $('stab-seat-depth'),
  stabSemVal: $('stab-sem-val'),
  stabEdgeF: $('stab-edge-f'),
  stabEdgeB: $('stab-edge-b'),
  stabEdgePill: $('stab-edge-pill'),
  stabDispNote: $('stab-disp-note'),
  stabSeatSummary: $('stab-seat-summary'),
  btnApplyRecSeat: $('btn-apply-rec-seat'),
  cardStabSections: $('card-stab-sections'),
  stabSecOverallPill: $('stab-sec-overall-pill'),
  stabSecList: $('stab-sec-list'),
  stabRecSummary: $('stab-rec-summary'),
  stabSumV: $('stab-sum-v'),
  stabSumH: $('stab-sum-h'),
  stabSumMr: $('stab-sum-mr'),
  stabSumMo: $('stab-sum-mo'),
  stabForcesTbody: $('stab-forces-tbody'),

  toast: $('cad-toast'),
  mobileDrawerBackdrop: $('mobile-drawer-backdrop'),

  viewportSheet: $('viewport-sheet'),
  sheetDrawingTools: $('sheet-drawing-tools'),
  btnSheetZoomOut: $('btn-sheet-zoom-out'),
  btnSheetZoomFit: $('btn-sheet-zoom-fit'),
  btnSheetZoomIn: $('btn-sheet-zoom-in'),
  ctrlSheetPalette: $('ctrl-sheet-palette'),
  btnSheetPrint: $('btn-sheet-print'),
  btnSheetSfc: $('btn-sheet-sfc'),
  btnSheetDxf: $('btn-sheet-dxf'),
  btnSheetHtml: $('btn-sheet-html'),
  sheetSvgStage: $('sheet-svg-stage'),
  sheetPaperFrame: $('sheet-paper-frame'),
  sheetReportStage: $('sheet-report-stage'),
  sheetReportHost: $('sheet-report-host'),
  printFrame: $('cad-print-frame'),

  // マイ橋台・新規作成ウィザード関連 DOM
  btnNewAbutment: $('btn-new-abutment'),
  btnSaveProject: $('btn-save-project'),
  btnExportJson: $('btn-export-json'),
  btnImportJson: $('btn-import-json'),
  inputImportJson: $('input-import-json'),
  selectSavedProject: $('select-saved-project'),
  btnDeleteProject: $('btn-delete-project'),

  newAbutmentModal: $('new-abutment-modal'),
  wizModalBackdrop: $('wiz-modal-backdrop'),
  btnWizClose: $('btn-wiz-close'),
  btnWizReset: $('btn-wiz-reset'),
  btnWizCancel: $('btn-wiz-cancel'),
  btnWizCreate: $('btn-wiz-create'),
  wizProjectName: $('wiz-projectName'),
  wizCustomLoadsRow: $('wiz-custom-loads-row'),
  wizVerdictPill: $('wiz-verdict-pill'),
  wizEstStrip: $('wiz-est-strip'),
  wizSpecGrid: $('wiz-spec-grid'),
  wizChecksRow: $('wiz-checks-row'),
  wizDesignLog: $('wiz-design-log'),

  // 実務拡張 DOM（杭基礎・障害物・局部回避・3案比較・Excel出力）
  pileParamsBox: $('pile-params-box'),
  avoidanceStatusNote: $('avoidance-status-note'),
  avoidanceBadgeBar: $('avoidance-badge-bar'),
  wizModalDialog: document.querySelector('#new-abutment-modal .cad-modal-dialog'),
  wizSinglePane: $('wiz-single-pane'),
  wizComparePane: $('wiz-compare-pane'),
  wizCompareCards: $('wiz-compare-cards'),
  wizCompareSpeed: $('wiz-compare-speed'),
  btnWizExportXlsx: $('btn-wiz-export-xlsx'),
};

// ============================================================================
// ユーティリティ
// ============================================================================
function showToast(msg, durationMs = 2800) {
  if (!dom.toast) return;
  dom.toast.textContent = msg;
  dom.toast.classList.remove('is-hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    dom.toast.classList.add('is-hidden');
  }, durationMs);
}

function getEffectiveHighlightMark() {
  return state.hoverHighlightMark || state.lockedHighlightMark || null;
}

function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadDataUrl(dataUrl, filename) {
  if (!dataUrl) return;
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function formatNum(v, digits = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('ja-JP', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getClashAnalysisCacheKey() {
  return JSON.stringify([state.params, state.stabParams]);
}

function clearRemediationTracking() {
  state.activeClashCategory = null;
  state.clashAnalysis = null;
  state.clashAnalysisKey = null;
  state.lastRemediationBackup = null;
}

// ============================================================================
// DXF / CSV 出力アダプタ
// ============================================================================
function resolveExporterFn(mod, candidates, keyword) {
  for (const name of candidates) {
    if (typeof mod[name] === 'function') return mod[name];
  }
  for (const [k, v] of Object.entries(mod)) {
    if (typeof v === 'function' && k.toLowerCase().includes(keyword)) return v;
  }
  return null;
}

function generateDxfString() {
  if (!state.model) return '';
  const fn = resolveExporterFn(
    DxfExporter,
    ['generateDxfString', 'generateAbutmentDxf', 'exportAbutmentDxf', 'generateDxf', 'exportDxf'],
    'dxf'
  );
  if (fn) {
    return String(fn(state.model, { buildStep: state.buildStep, layerVis: state.layerVis }) ?? '');
  }
  return '';
}

function generateCsvString() {
  if (!state.model) return '';
  const fn = resolveExporterFn(
    DxfExporter,
    ['generateCsvString', 'generateBarListCsv', 'exportBarListCsv', 'generateCsv', 'exportCsv'],
    'csv'
  );
  if (fn) {
    return String(fn(state.model) ?? '');
  }
  const lines = ['\uFEFF記号,部位,呼び径,形状,本数,加工長(mm),総延長(m),単位質量(kg/m),総質量(kg)'];
  for (const row of (state.model.barList || [])) {
    lines.push([
      row.mark,
      `"${String(row.name || '').replace(/"/g, '""')}"`,
      row.diaLabel || `D${row.dia}`,
      row.shapeType || '',
      row.count,
      row.unitLenMm,
      Number(row.totalLenM || 0).toFixed(2),
      Number(row.unitWeightKgM || 0).toFixed(3),
      Number(row.totalWeightKg || 0).toFixed(1),
    ].join(','));
  }
  return lines.join('\r\n');
}

// ============================================================================
// 2D CAD キャンバス描画統合
// ============================================================================
function render2DViews() {
  if (!state.model) return;
  const baseOpts = {
    theme: state.canvasTheme,
    colorMode: state.colorMode,
    buildStep: state.buildStep,
    layerVis: state.layerVis,
    highlightMark: getEffectiveHighlightMark(),
    clip: state.clip,
  };

  if (state.viewMode === 'split') {
    drawCad2DView(dom.canvas2dMain, state.model, { ...baseOpts, view: state.drawing2DView });
  } else if (state.viewMode === 'quad') {
    drawCad2DView(dom.canvasQuadFront, state.model, { ...baseOpts, view: 'front' });
    drawCad2DView(dom.canvasQuadSection, state.model, { ...baseOpts, view: 'section' });
    drawCad2DView(dom.canvasQuadPlan, state.model, { ...baseOpts, view: 'plan' });
  }
}

// ============================================================================
// A3配筋図3シート & 安定計算書ビューア制御 (遅延生成・リアルタイム連動)
// ============================================================================
const VALID_SHEET_IDS = ['general', 'schedule', 'detail', 'report'];

function ensureReportScopedStyleInjected() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('calc-report-scoped-style')) return;
  const styleEl = document.createElement('style');
  styleEl.id = 'calc-report-scoped-style';
  styleEl.textContent = REPORT_SCOPED_CSS;
  document.head.appendChild(styleEl);
}

function getComposedSheet(sheetId) {
  if (!state.model) return null;
  const validId = SHEET_DEFS.some((d) => d.id === sheetId) ? sheetId : 'general';
  if (!state._cachedSheets) {
    state._cachedSheets = {};
  }
  if (!state._cachedSheets[validId]) {
    state._cachedSheets[validId] = composeAbutmentSheet(validId, state.model, state.stability, {
      projectName: state.projectName,
    });
  }
  return state._cachedSheets[validId];
}

function getAllComposedSheets() {
  if (!state.model) return [];
  return SHEET_DEFS.map((d) => getComposedSheet(d.id));
}

function fitSheetPaperFrame() {
  if (!dom.sheetPaperFrame || !dom.sheetSvgStage) return;
  let stageW = dom.sheetSvgStage.clientWidth;
  let stageH = dom.sheetSvgStage.clientHeight;
  if (stageW <= 0 || stageH <= 0) {
    stageW = dom.viewport ? dom.viewport.clientWidth : 800;
    stageH = dom.viewport ? Math.max(320, dom.viewport.clientHeight - 44) : 540;
  }
  const pad = window.innerWidth <= 820 ? 10 : 22;
  const availW = Math.max(140, stageW - pad * 2);
  const availH = Math.max(100, stageH - pad * 2);
  const aspect = 420 / 297;
  let baseW = availW;
  let baseH = baseW / aspect;
  if (baseH > availH) {
    baseH = availH;
    baseW = baseH * aspect;
  }
  dom.sheetPaperFrame.style.width = `${Math.round(baseW)}px`;
  dom.sheetPaperFrame.style.height = `${Math.round(baseH)}px`;
}

function applySheetTransformUI() {
  if (dom.sheetPaperFrame) {
    dom.sheetPaperFrame.style.transform = `translate(${state.sheetPanX.toFixed(1)}px, ${state.sheetPanY.toFixed(1)}px) scale(${state.sheetZoom.toFixed(3)})`;
  }
  if (dom.btnSheetZoomFit) {
    dom.btnSheetZoomFit.textContent = `フィット ${Math.round(state.sheetZoom * 100)}%`;
  }
  if (state.viewMode === 'sheet') {
    updateStatusBarUI();
  }
}

function resetSheetZoomFit() {
  state.sheetZoom = 1.0;
  state.sheetPanX = 0;
  state.sheetPanY = 0;
  fitSheetPaperFrame();
  applySheetTransformUI();
}

function stepSheetZoom(delta) {
  if (state.activeSheet === 'report') return;
  const prev = state.sheetZoom;
  const next = Math.max(0.5, Math.min(3.5, Math.round((prev + delta) * 100) / 100));
  if (next === prev) return;
  const ratio = next / prev;
  state.sheetPanX *= ratio;
  state.sheetPanY *= ratio;
  state.sheetZoom = next;
  applySheetTransformUI();
}

function syncSheetToolbarUI() {
  const isReport = state.activeSheet === 'report';
  for (const b of document.querySelectorAll('[data-sheet-id]')) {
    const active = b.dataset.sheetId === state.activeSheet;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', String(active));
  }
  if (dom.sheetDrawingTools) {
    dom.sheetDrawingTools.classList.toggle('is-disabled', isReport);
  }
  for (const el of [dom.btnSheetZoomOut, dom.btnSheetZoomFit, dom.btnSheetZoomIn, dom.ctrlSheetPalette]) {
    if (el) el.disabled = isReport;
  }
  if (dom.ctrlSheetPalette) {
    dom.ctrlSheetPalette.value = state.sheetPalette;
  }
  if (dom.btnSheetSfc) {
    dom.btnSheetSfc.title = isReport
      ? 'A3配筋図 全3枚連結 SXF Level2 (.sfc) を保存'
      : '現在表示中のA3配筋図シート単体 SXF Level2 (.sfc) を保存';
  }
  if (dom.btnSheetPrint) {
    dom.btnSheetPrint.title = isReport
      ? '安定計算書＋付図A3配筋図3枚セットをPDF印刷'
      : 'A3配筋図 全3枚をA3横でPDF印刷';
  }
}

function renderActiveSheetView() {
  if (!state.model) return;
  ensureReportScopedStyleInjected();
  syncSheetToolbarUI();

  const isReport = state.activeSheet === 'report';
  if (dom.sheetSvgStage) dom.sheetSvgStage.classList.toggle('is-hidden', isReport);
  if (dom.sheetReportStage) dom.sheetReportStage.classList.toggle('is-hidden', !isReport);

  if (isReport) {
    if (dom.sheetReportHost) {
      dom.sheetReportHost.innerHTML = renderCalculationReportBodyHtml(
        state.model,
        state.stability,
        state.stabParams,
        { projectName: state.projectName }
      );
    }
  } else {
    const sheetScene = getComposedSheet(state.activeSheet);
    if (sheetScene && dom.sheetPaperFrame) {
      dom.sheetPaperFrame.dataset.palette = state.sheetPalette;
      dom.sheetPaperFrame.innerHTML = renderSheetToSvgString(sheetScene, {
        palette: state.sheetPalette,
      });
    }
    fitSheetPaperFrame();
    applySheetTransformUI();
  }
  state._sheetDirty = false;
}

function invalidateSheetCacheAndSyncIfVisible() {
  state._cachedSheets = null;
  state._sheetDirty = true;
  if (state.viewMode === 'sheet') {
    renderActiveSheetView();
  }
}

// ============================================================================
// 3D & 2D リサイズ同期（未手動操作時はカメラ再フィットで見切れゼロ）
// ============================================================================
function handleResize(refitCamera = false) {
  if (state.viewMode === 'sheet') {
    if (state._sheetDirty) {
      renderActiveSheetView();
    } else if (state.activeSheet !== 'report') {
      fitSheetPaperFrame();
      applySheetTransformUI();
    }
    return;
  }
  if (scene3d) {
    scene3d.resize();
    if (refitCamera && !state.userHasMovedCamera) {
      scene3d.setCameraPreset(state.cameraPreset || 'iso', true);
    }
    scene3d.render(0);
  }
  render2DViews();
}

// ============================================================================
// モデル再計算＆全ビュー同期（リアルタイム更新・二重呼び出し抑制）
// ============================================================================
function syncPresetActiveMatch() {
  let matchedId = null;
  for (const p of PRESET_LIST) {
    if (!paramsEqual(state.params, p.params)) continue;
    if (p.stabParams) {
      if (!stabParamsEqual(state.stabParams, p.stabParams)) continue;
    } else if (state.stabParams.loadCase === 'seismic') {
      continue;
    }
    matchedId = p.id;
    break;
  }
  state.presetId = matchedId;
  updatePresetButtonsActive();
}

function recomputeAndSync(syncInputs = true) {
  state.params = sanitizeParams(state.params);
  state.stabParams = sanitizeStabilityParams(state.stabParams);
  state.model = generateAbutmentModel(state.params);
  state.stability = computeAbutmentStability(state.model, state.stabParams);

  syncPresetActiveMatch();

  if (syncInputs) {
    syncParamControlsFromState();
    syncStabControlsFromState();
  }
  updateDerivedGeomUI();
  updateClipRatioLabel();
  updateCheckAndQuantityUI();
  updateStabilityUI();
  updateOverallBannerUI();
  updateBarListUI();
  updateStatusBarUI();
  updateHudModeChip();
  update3DLegendUI();

  if (scene3d) {
    // updateModel 内部で現在の concreteMode / layerVis / buildStep / clip を一括反映
    scene3d.updateModel(state.model);
    if (scene3d._clashGroup) {
      scene3d._clashGroup.visible = state.layerVis.CLASH !== false;
    }
    if (typeof scene3d.updateStabilityOverlay === 'function') {
      scene3d.updateStabilityOverlay(state.model, state.stability, state.stabParams.showLoads3D);
    }
    scene3d.setHighlightMark(getEffectiveHighlightMark());
    scene3d.render(0);
  }
  render2DViews();
  invalidateSheetCacheAndSyncIfVisible();
}

/**
 * 荷重・地盤パラメータのみ変更時の軽量更新パス
 * 重い generateAbutmentModel / 配筋3D再構築 / 2D再描画 / 加工帳DOM更新を完全スキップ
 */
function recomputeStabilityOnly(syncInputs = true) {
  if (!state.model) {
    recomputeAndSync(syncInputs);
    return;
  }
  state.stabParams = sanitizeStabilityParams(state.stabParams);
  state.stability = computeAbutmentStability(state.model, state.stabParams);

  syncPresetActiveMatch();
  if (syncInputs) {
    syncStabControlsFromState();
  }
  updateStabilityUI();
  updateOverallBannerUI();
  updateStatusBarUI();

  if (scene3d) {
    if (typeof scene3d.updateStabilityOverlay === 'function') {
      scene3d.updateStabilityOverlay(state.model, state.stability, state.stabParams.showLoads3D);
    }
    scene3d.render(0);
  }
  invalidateSheetCacheAndSyncIfVisible();
}

function scheduleStabilityOnlyUpdate() {
  if (stabRafId !== null) return;
  stabRafId = requestAnimationFrame(() => {
    stabRafId = null;
    recomputeStabilityOnly(false);
  });
}

function applyAllLayersTo3DInitial() {
  if (!scene3d) return;
  for (const [id, vis] of Object.entries(state.layerVis)) {
    scene3d.setLayerVisible(id, Boolean(vis));
  }
  scene3d.setConcreteMode(state.concreteMode);
}

// ============================================================================
// UI 同期・描画関数群
// ============================================================================
function buildPresetButtons() {
  dom.presetGrid.innerHTML = '';
  for (const p of PRESET_LIST) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn';
    btn.dataset.presetId = p.id;
    btn.textContent = p.shortLabel;
    btn.title = `${p.label}${p.description ? ' — ' + p.description : ''}`;
    if (p.id === 'standard') btn.classList.add('is-ok-preset');
    else btn.classList.add('is-warn-preset');
    if (p.id === state.presetId) btn.classList.add('is-active');
    btn.addEventListener('click', () => setPreset(p.id));
    dom.presetGrid.appendChild(btn);
  }
}

function updatePresetButtonsActive() {
  const btns = dom.presetGrid.querySelectorAll('.preset-btn');
  for (const b of btns) {
    b.classList.toggle('is-active', Boolean(state.presetId) && b.dataset.presetId === state.presetId);
  }
}

function buildLayerListUI() {
  dom.layerList.innerHTML = '';
  for (const layer of LAYER_LIST) {
    const label = document.createElement('label');
    label.className = 'layer-row';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.dataset.layerId = layer.id;
    cb.checked = state.layerVis[layer.id] !== false;
    cb.addEventListener('change', () => setLayerVisible(layer.id, cb.checked));

    const swatch = document.createElement('span');
    swatch.className = 'layer-swatch';
    swatch.dataset.swatchLayer = layer.id;
    swatch.style.background = getLayerSwatchCss(layer.id, state.canvasTheme);

    const nameSpan = document.createElement('span');
    nameSpan.className = 'layer-name';
    nameSpan.textContent = layer.name;

    const idSpan = document.createElement('span');
    idSpan.className = 'layer-id-tag';
    idSpan.textContent = layer.id;

    label.append(cb, swatch, nameSpan, idSpan);
    dom.layerList.appendChild(label);
  }
}

function syncLayerSwatchesTheme() {
  const swatches = dom.layerList.querySelectorAll('[data-swatch-layer]');
  for (const sw of swatches) {
    sw.style.background = getLayerSwatchCss(sw.dataset.swatchLayer, state.canvasTheme);
  }
}

function syncLayerListUI() {
  const inputs = dom.layerList.querySelectorAll('input[data-layer-id]');
  for (const inp of inputs) {
    inp.checked = state.layerVis[inp.dataset.layerId] !== false;
  }
}

function update3DLegendUI() {
  if (!dom.hud3dLegend) return;
  const isLight = state.canvasTheme === 'light';
  const items = state.colorMode === 'byDia' ? DIA_LEGEND_3D : ROLE_LEGEND_3D;
  const palette = state.colorMode === 'byDia'
    ? (isLight ? DIA_COLORS_LIGHT : DIA_COLORS_DARK)
    : (isLight ? ROLE_COLORS_LIGHT : ROLE_COLORS_DARK);

  const frag = document.createDocumentFragment();
  for (const it of items) {
    const el = document.createElement('span');
    el.className = 'legend-3d-item';
    const dot = document.createElement('span');
    dot.className = 'legend-3d-dot';
    dot.style.backgroundColor = palette[it.key] || '#94a3b8';
    const txt = document.createElement('span');
    txt.textContent = it.label;
    el.append(dot, txt);
    frag.appendChild(el);
  }

  // 外力表示 ON 時は 3D 外力・地盤反力の凡例チップを自動追加
  if (state.stabParams?.showLoads3D) {
    const sep = document.createElement('span');
    sep.className = 'legend-3d-sep';
    sep.setAttribute('aria-hidden', 'true');
    frag.appendChild(sep);

    const loadItems = [
      {
        label: '上部工V/H',
        bg: isLight
          ? 'linear-gradient(135deg, #0284c7 50%, #e11d48 50%)'
          : 'linear-gradient(135deg, #38bdf8 50%, #fb7185 50%)',
      },
      { label: '背面土圧', bg: isLight ? '#d97706' : '#f59e0b' },
      { label: '静水圧',   bg: isLight ? '#0284c7' : '#0ea5e9' },
      { label: '地盤反力', bg: isLight ? '#059669' : '#10b981' },
      { label: '桁かかりSE', bg: isLight ? '#0d9488' : '#14b8a6' },
    ];
    for (const li of loadItems) {
      const el = document.createElement('span');
      el.className = 'legend-3d-item legend-3d-load';
      const dot = document.createElement('span');
      dot.className = 'legend-3d-dot';
      dot.style.background = li.bg;
      const txt = document.createElement('span');
      txt.textContent = li.label;
      el.append(dot, txt);
      frag.appendChild(el);
    }
  }

  dom.hud3dLegend.innerHTML = '';
  dom.hud3dLegend.appendChild(frag);
}

function syncParamControlsFromState() {
  const p = state.params;

  const paramEls = document.querySelectorAll('[data-param]');
  for (const el of paramEls) {
    const key = el.dataset.param;
    if (!(key in p)) continue;
    el.value = String(p[key]);
    const valEl = $(`val-${key}`);
    if (valEl) {
      valEl.textContent = key === 'cutoffRatio' ? Number(p[key]).toFixed(2) : String(p[key]);
    }
  }

  const segGroups = document.querySelectorAll('[data-seg-param]');
  for (const grp of segGroups) {
    const key = grp.dataset.segParam;
    if (!(key in p)) continue;
    const cur = String(p[key]);
    for (const btn of grp.querySelectorAll('.seg-btn')) {
      btn.classList.toggle('is-active', btn.dataset.val === cur);
    }
  }

  // チェックボックス型実務拡張パラメータ同期
  for (const el of document.querySelectorAll('[data-bool-param]')) {
    const key = el.dataset.boolParam;
    if (key in p) el.checked = Boolean(p[key]);
  }
  if (dom.pileParamsBox) {
    dom.pileParamsBox.classList.toggle('is-hidden', p.foundationType !== 'pile');
  }
}

function syncStabControlsFromState() {
  const sp = state.stabParams;
  const isSeismic = sp.loadCase === 'seismic';

  const stabInputs = document.querySelectorAll('[data-stab-param]');
  for (const el of stabInputs) {
    const key = el.dataset.stabParam;
    if (!(key in sp)) continue;
    el.value = String(sp[key]);
    const valEl = $(`val-stab-${key}`);
    if (key === 'kh') {
      el.disabled = !isSeismic;
      if (valEl) valEl.textContent = isSeismic ? Number(sp.kh).toFixed(2) : '0.00 (常時)';
      const row = $('row-stab-kh');
      if (row) row.classList.toggle('is-auto-zero', !isSeismic);
    } else if (key === 'Rl') {
      el.disabled = isSeismic;
      if (valEl) valEl.textContent = isSeismic ? '0 (地震時)' : String(sp.Rl);
      const row = $('row-stab-Rl');
      if (row) row.classList.toggle('is-auto-zero', isSeismic);
    } else if (key === 'qSurcharge') {
      el.disabled = isSeismic;
      if (valEl) valEl.textContent = isSeismic ? '0 (地震時)' : String(sp.qSurcharge);
      const row = $('row-stab-qSurcharge');
      if (row) row.classList.toggle('is-auto-zero', isSeismic);
    } else if (valEl) {
      if (key === 'waterRatio' || key === 'muBase') {
        valEl.textContent = Number(sp[key]).toFixed(2);
      } else if (key === 'gammaSoil') {
        valEl.textContent = Number(sp[key]).toFixed(1);
      } else {
        valEl.textContent = String(sp[key]);
      }
    }
  }

  for (const grp of document.querySelectorAll('[data-stab-seg]')) {
    const key = grp.dataset.stabSeg;
    if (!(key in sp)) continue;
    const cur = String(sp[key]);
    for (const btn of grp.querySelectorAll('.seg-btn')) {
      btn.classList.toggle('is-active', btn.dataset.val === cur);
    }
  }

  if (dom.btnLoads3D) {
    dom.btnLoads3D.classList.toggle('is-active', Boolean(sp.showLoads3D));
  }
}

function updateDerivedGeomUI() {
  const g = state.model?.geom;
  if (!g) return;
  const elH = $('drv-H');
  const elHeel = $('drv-Bheel');
  const elSeat = $('drv-seat');
  if (elH) elH.textContent = String(Math.round(g.H));
  if (elHeel) elHeel.textContent = String(Math.round(g.Bheel));
  if (elSeat) elSeat.textContent = String(Math.round(g.seatDepth));
}

function updateClipRatioLabel() {
  const pct = Math.round(state.clip.ratio * 100);
  const g = state.model?.geom;
  if (!g || state.clip.axis === 'none') {
    dom.valClipRatio.textContent = `${pct}%`;
    return;
  }
  const maxX = Math.max(g.Bf, g.xStemBack + (g.Lw || 0));
  if (state.clip.axis === 'x') {
    dom.valClipRatio.textContent = `${pct}% (X=${Math.round(state.clip.ratio * maxX)}mm)`;
  } else if (state.clip.axis === 'y') {
    dom.valClipRatio.textContent = `${pct}% (Y=${Math.round(state.clip.ratio * g.H)}mm)`;
  } else if (state.clip.axis === 'z') {
    const zMm = Math.round((state.clip.ratio - 0.5) * g.W);
    dom.valClipRatio.textContent = `${pct}% (Z=${zMm}mm)`;
  }
}

function updateHudModeChip() {
  const concNames = { xray: '透過', solid: '実体', wire: '線画', hidden: '躯体OFF' };
  const colorName = state.colorMode === 'byDia' ? '径別色' : '部位別';
  const clipTxt = state.clip.axis === 'none' ? '' : `・断面${state.clip.axis.toUpperCase()}`;
  if (dom.hudModeChip) {
    dom.hudModeChip.textContent = `${concNames[state.concreteMode] || '透過'}・${colorName}・Step ${state.buildStep}/6${clipTxt}`;
  }
}

function updateOverallBannerUI() {
  const m = state.model;
  if (!m) return;
  const checks = m.checks || {};
  const clashCount = m.clashes ? m.clashes.length : 0;

  const rebarOk = Boolean(checks.overallOk);
  const coverOk = Boolean(checks.cover?.ok ?? true);
  const spacingOk = Boolean(checks.spacing?.ok ?? true);
  const vibratorOk = Boolean(checks.spacing?.vibratorOk ?? true);
  const ratioOk = Boolean(checks.ratio?.ok ?? true);

  const s = state.stability;
  const stabOk = s ? Boolean(s.stabilityOk) : true;
  const seatOk = s ? Boolean(s.seatOk ?? s.seatCheck?.ok ?? true) : true;
  const secOk = s ? Boolean(s.sectionOk) : true;
  const stabOverallOk = s ? Boolean(s.overallStabilityOk) : true;

  const overallOk = rebarOk && stabOverallOk;

  dom.overallBanner.classList.toggle('is-ok', overallOk);
  dom.overallBanner.classList.toggle('is-ng', !overallOk);
  dom.overallBadge.textContent = overallOk ? 'OK' : 'NG';

  if (overallOk) {
    dom.overallTitle.textContent = '全照査項目 適合';
  } else {
    const ngParts = [];
    if (!rebarOk) {
      if (clashCount > 0) ngParts.push('干渉・配筋');
      else if (!coverOk || !spacingOk || !vibratorOk) ngParts.push('配筋');
      else ngParts.push('鉄筋比');
    }
    if (!stabOk) ngParts.push('安定');
    if (!seatOk) ngParts.push('桁掛');
    if (!secOk) ngParts.push('断面');
    dom.overallTitle.textContent = `要確認 / ${ngParts.join('・')} NG`;
  }

  let rebarDetail;
  if (clashCount > 0) {
    rebarDetail = `干渉${clashCount}件`;
  } else if (!coverOk) {
    rebarDetail = 'かぶりNG';
  } else if (!spacingOk) {
    rebarDetail = 'あきNG';
  } else if (!vibratorOk) {
    rebarDetail = 'あき注意';
  } else if (!ratioOk) {
    rebarDetail = '鉄筋比注意';
  } else {
    rebarDetail = 'OK';
  }

  const subParts = [
    `配筋 ${rebarDetail}`,
    `安定 ${stabOk ? 'OK' : 'NG'}`,
    `桁掛 ${seatOk ? 'OK' : 'NG'}`,
    `断面 ${secOk ? 'OK' : 'NG'}`,
  ];
  dom.overallSub.textContent = subParts.join(' / ');
}

function updateCheckAndQuantityUI() {
  const m = state.model;
  if (!m) return;
  const { checks, quantities, clashes } = m;
  const clashCount = clashes ? clashes.length : 0;

  // 総合判定バナー（配筋・干渉・安定計算・断面照査を統合反映）
  updateOverallBannerUI();

  // 3D HUD 干渉バッジ & リボンバー干渉視点ボタン
  dom.hudClashBadge.classList.toggle('is-ok', clashCount === 0);
  dom.hudClashBadge.classList.toggle('is-ng', clashCount > 0);
  dom.hudClashBadge.textContent = clashCount > 0 ? `干渉 ${clashCount}件（ズーム）` : '干渉 0件 OK';
  const clashCamBtn = document.querySelector('[data-cam-preset="clash"]');
  if (clashCamBtn) clashCamBtn.classList.toggle('has-clash', clashCount > 0);

  // ① 干渉カード
  const clCheck = checks?.clash || { ok: clashCount === 0, count: clashCount, summary: '' };
  dom.cardClash.classList.toggle('is-ng', !clCheck.ok);
  dom.badgeClash.className = `status-pill ${clCheck.ok ? 'is-ok' : 'is-ng'}`;
  dom.badgeClash.textContent = clCheck.ok ? '0件 OK' : `${clashCount}件 NG`;
  dom.summaryClash.textContent = clCheck.summary || (clashCount === 0 ? '3D 鉄筋・アンカー間の干渉はありません。' : `${clashCount}箇所で鉄筋・アンカー干渉を検出しました。部位チップや「修正方針を検討する」から対策を比較できます。`);
  dom.btnAutoResolve.disabled = clashCount === 0;
  dom.btnFocusClashFirst.disabled = clashCount === 0;

  // 部位別干渉内訳チップ＆「考えるヒント」表示（CLASH_CATEGORY_META 単一ソース参照）
  if (dom.clashCategoryChips && dom.clashDiagHint) {
    const syncClashHintOnly = () => {
      const actInfo = CLASH_CATEGORY_META[state.activeClashCategory] || CLASH_CATEGORY_META.general;
      dom.clashDiagHint.classList.remove('is-hidden');
      dom.clashDiagHint.innerHTML = `<strong>【考えるポイント】</strong>${escHtml(actInfo.fixedConstraint)}。<br>${escHtml(actInfo.thinkingPrompt)}`;
      for (const ch of dom.clashCategoryChips.querySelectorAll('.clash-cat-chip')) {
        const active = ch.dataset.catType === state.activeClashCategory;
        ch.classList.toggle('is-active', active);
        ch.setAttribute('aria-pressed', String(active));
      }
    };

    if (clashCount > 0) {
      const catCounts = new Map();
      clashes.forEach((cl, idx) => {
        const key = CLASH_CATEGORY_META[cl.type] ? cl.type : 'general';
        if (!catCounts.has(key)) {
          catCounts.set(key, { type: key, count: 0, firstIndex: idx });
        }
        catCounts.get(key).count++;
      });
      const catList = Array.from(catCounts.values()).sort((a, b) => b.count - a.count);
      if (!state.activeClashCategory || !catCounts.has(state.activeClashCategory)) {
        state.activeClashCategory = catList[0].type;
      }

      dom.clashCategoryChips.classList.remove('is-hidden');
      dom.clashCategoryChips.innerHTML = '';
      const chipFrag = document.createDocumentFragment();
      for (const cItem of catList) {
        const info = CLASH_CATEGORY_META[cItem.type] || CLASH_CATEGORY_META.general;
        const active = state.activeClashCategory === cItem.type;
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `clash-cat-chip${active ? ' is-active' : ''}`;
        chip.dataset.catType = cItem.type;
        chip.setAttribute('aria-pressed', String(active));
        chip.innerHTML = `<span>${escHtml(info.shortLabel)}</span><span class="cat-cnt">${cItem.count}</span>`;
        chip.title = `${info.fixedConstraint} — クリックで該当干渉へズーム`;
        chip.addEventListener('click', () => {
          state.activeClashCategory = cItem.type;
          if (state.viewMode === 'sheet') {
            setViewMode(state.last3DViewMode || 'split');
          }
          focusClash(cItem.firstIndex, false);
          syncClashHintOnly();
        });
        chipFrag.appendChild(chip);
      }
      dom.clashCategoryChips.appendChild(chipFrag);
      syncClashHintOnly();
    } else {
      state.activeClashCategory = null;
      dom.clashCategoryChips.classList.add('is-hidden');
      dom.clashCategoryChips.innerHTML = '';
      dom.clashDiagHint.classList.add('is-hidden');
      dom.clashDiagHint.innerHTML = '';
    }
  }

  // 鉄筋局部回避／適用中修正方針ステータスバッジ＆「適用前に戻す」ボタン更新（部分低減時でも戻せる）
  const av = m.avoidance;
  const avActive = Boolean(av && av.active);
  const remBackup = state.lastRemediationBackup;
  const avMsg = avActive
    ? `アンカー・杭・障害物を固定｜安定・3断面照査 維持｜逃げ筋 ${av.shiftedCount || 0}本・開口分断 ${av.splitCount || 0}本を適用中`
    : '';
  if (dom.avoidanceBadgeBar) {
    if (remBackup) {
      const checkNote = remBackup.thinkPoints?.[0] ? ` / 要確認: ${remBackup.thinkPoints[0]}` : '';
      dom.avoidanceBadgeBar.classList.remove('is-hidden');
      dom.avoidanceBadgeBar.textContent = `【適用中】${remBackup.optionTitle}${checkNote}`;
    } else {
      dom.avoidanceBadgeBar.classList.toggle('is-hidden', !avActive);
      dom.avoidanceBadgeBar.textContent = avMsg;
    }
  }
  if (dom.remediationRevertRow) {
    dom.remediationRevertRow.classList.toggle('is-hidden', !remBackup);
  }
  if (dom.avoidanceStatusNote) {
    dom.avoidanceStatusNote.classList.toggle('is-hidden', !avActive);
    dom.avoidanceStatusNote.textContent = avMsg;
  }

  dom.clashList.innerHTML = '';
  if (clashCount > 0) {
    const frag = document.createDocumentFragment();
    clashes.forEach((cl, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `clash-item${cl.severity === 'warn' ? ' is-warn' : ''}`;
      const pairStr = `${cl.barA?.mark || '?'} × ${cl.barB?.mark || '?'}`;
      const pen = Number(cl.penetrationMm || 0).toFixed(1);
      btn.innerHTML = `
        <div class="clash-item-top">
          <span class="clash-id">${cl.id || `CL-${String(idx + 1).padStart(2, '0')}`}</span>
          <span class="clash-pair">${pairStr}</span>
          <span class="clash-pen">不足 ${pen}mm</span>
        </div>
        <div class="clash-msg">${cl.message || '鉄筋・アンカー干渉'}</div>
      `;
      btn.addEventListener('click', () => focusClash(idx, false));
      frag.appendChild(btn);
    });
    dom.clashList.appendChild(frag);
  }

  // ② かぶり厚さカード
  const cov = checks?.cover || { ok: true, actualMm: state.params.cover, requiredMm: 70, summary: '' };
  dom.cardCover.classList.toggle('is-ng', !cov.ok);
  dom.badgeCover.className = `status-pill ${cov.ok ? 'is-ok' : 'is-ng'}`;
  dom.badgeCover.textContent = cov.ok ? 'OK' : 'NG';
  dom.valCoverActual.textContent = `${cov.actualMm} mm`;
  dom.valCoverActual.className = cov.ok ? 'is-ok-text' : 'is-ng-text';
  dom.valCoverReq.textContent = `${cov.requiredMm} mm`;
  dom.summaryCover.textContent = cov.summary || `${cov.envLabel || '一般環境'} 必要かぶり ${cov.requiredMm}mm`;

  // ③ 最小あき・施工性カード（バイブレーター表記統一）
  const sp = checks?.spacing || { ok: true, clearMm: 0, requiredMm: 0, vibratorOk: true, layer2ClearMm: null, summary: '' };
  const spAllOk = Boolean(sp.ok && sp.vibratorOk);
  dom.cardSpacing.classList.toggle('is-ng', !spAllOk);
  dom.badgeSpacing.className = `status-pill ${spAllOk ? 'is-ok' : (sp.ok ? 'is-warn' : 'is-ng')}`;
  dom.badgeSpacing.textContent = spAllOk ? 'OK' : (sp.ok ? '注意' : 'NG');
  dom.valSpacingClear.textContent = `${formatNum(sp.clearMm, 1)} mm`;
  dom.valSpacingClear.className = sp.clearMm >= sp.requiredMm ? 'is-ok-text' : 'is-ng-text';
  dom.valSpacingReq.textContent = `${formatNum(sp.requiredMm, 1)} mm`;
  dom.valSpacingVib.textContent = sp.vibratorOk ? '挿入可 (OK)' : '挿入不可 (NG)';
  dom.valSpacingVib.className = sp.vibratorOk ? 'is-ok-text' : 'is-ng-text';
  dom.valSpacingL2.textContent = sp.layer2ClearMm != null ? `${formatNum(sp.layer2ClearMm, 1)} mm` : '1段配筋';
  dom.summarySpacing.textContent = sp.summary || '';

  // ④ 概算数量・単位鉄筋量カード（内訳に単位 m³ 明記）
  const q = quantities || {};
  const r = checks?.ratio || { ok: true, summary: '' };
  dom.badgeRatio.className = `status-pill ${r.ok ? 'is-ok' : 'is-warn'}`;
  dom.badgeRatio.textContent = r.ok ? '適正' : '要確認';
  dom.valConcVol.textContent = `${formatNum(q.concreteVolM3, 1)} m³`;
  dom.valRebarTon.textContent = `${formatNum(q.rebarWeightTon, 2)} t`;
  dom.valRebarRatio.textContent = `${formatNum(q.rebarRatioKgM3, 1)} kg/m³`;
  dom.valAnchorCnt.textContent = `${r.anchorCount ?? ((state.params.nBearings || 2) * 4)} 本`;

  const volItems = [
    `<span>フーチング: <b>${formatNum(q.footingVolM3, 1)}m³</b></span>`,
    `<span>竪壁: <b>${formatNum(q.stemVolM3, 1)}m³</b></span>`,
    `<span>胸壁: <b>${formatNum(q.parapetVolM3, 1)}m³</b></span>`,
    `<span>翼壁: <b>${formatNum(q.wingVolM3, 1)}m³</b></span>`,
    `<span>支承座: <b>${formatNum(q.pedestalVolM3, 2)}m³</b></span>`,
  ];
  if (q.pileCount > 0) {
    volItems.push(`<span>場所打ち杭: <b>${q.pileCount}本 (${formatNum(q.pileVolM3, 1)}m³)</b></span>`);
  }
  dom.volBreakdown.innerHTML = volItems.join('');
  dom.summaryRatio.textContent = r.summary || `鉄筋総質量 ${formatNum(q.rebarWeightKg, 0)} kg（目安 65〜140 kg/m³）`;

  if (dom.cadDxfSummary) {
    dom.cadDxfSummary.textContent = `鉄筋 ${formatNum(q.rebarCount)}本 / 総延長 ${formatNum(q.rebarTotalLenM, 1)}m / 総質量 ${formatNum(q.rebarWeightTon, 2)}t / 干渉 ${clashCount}件`;
  }
}

function setGaugeBar(el, pct, stateClass) {
  if (!el) return;
  const clamped = Math.max(4, Math.min(100, Math.round(pct)));
  el.style.width = `${clamped}%`;
  el.className = `stab-gauge-fill ${stateClass}`;
}

function updateStabilityUI() {
  const s = state.stability;
  if (!s || !dom.stabSummaryCard) return;

  const isSeismic = Boolean(s.isSeismic);
  const overallOk = Boolean(s.overallStabilityOk);

  // 総合判定ヘッダカード
  dom.stabSummaryCard.classList.toggle('is-ok', overallOk);
  dom.stabSummaryCard.classList.toggle('is-ng', !overallOk);
  dom.stabCaseLabel.textContent = isSeismic
    ? `地震時 L1 (kh=${s.effectiveInputs.khEff.toFixed(2)})`
    : '常時 安定・断面照査';
  dom.stabOverallPill.className = `status-pill ${overallOk ? 'is-ok' : 'is-ng'}`;
  dom.stabOverallPill.textContent = overallOk ? '総合 OK' : '要確認 NG';

  const kName = isSeismic ? 'Kae' : 'Ka';
  const kVal = isSeismic ? s.earthPressure.Kae : s.earthPressure.Ka;
  dom.stabEpcMeta.innerHTML = [
    `<span>土圧係数 ${kName}: <strong>${kVal.toFixed(3)}</strong></span>`,
    `<span>壁面摩擦角 δ: <strong>${s.earthPressure.deltaDeg.toFixed(1)}°</strong></span>`,
    `<span>σsa: <strong>${s.sections.sigmaSa} N/mm²</strong></span>`,
  ].join('');

  if (s.warnings && s.warnings.length > 0) {
    dom.stabWarnings.classList.remove('is-hidden');
    dom.stabWarnings.textContent = s.warnings.join(' / ');
  } else {
    dom.stabWarnings.classList.add('is-hidden');
    dom.stabWarnings.textContent = '';
  }

  // ① 3大安定照査カード
  const st = s.stability;
  dom.cardStab3Checks.classList.toggle('is-ng', !st.ok);
  dom.stab3ChecksPill.className = `status-pill ${st.ok ? 'is-ok' : 'is-ng'}`;
  dom.stab3ChecksPill.textContent = st.ok ? '3項目 OK' : 'NG あり';

  // 滑動 Fs（大きいほど安全：ゲージは Fs / (FsAllow * 1.5) で安全余裕度を可視化）
  const sl = st.sliding;
  dom.stabFsVal.textContent = sl.Fs >= 99 ? '99+' : sl.Fs.toFixed(2);
  dom.stabFsAllow.textContent = sl.FsAllow.toFixed(2);
  dom.stabFsPill.className = `status-pill ${sl.ok ? 'is-ok' : 'is-ng'}`;
  dom.stabFsPill.textContent = sl.ok ? 'OK' : 'NG';
  const fsRatio = sl.FsAllow > 0 ? sl.Fs / sl.FsAllow : 1;
  setGaugeBar(dom.stabFsBar, Math.min(100, (fsRatio / 1.6) * 100), sl.ok ? (fsRatio < 1.15 ? 'is-warn' : 'is-ok') : 'is-ng');

  // 転倒 |e|
  const ov = st.overturning;
  dom.stabEVal.textContent = `${ov.eAbs.toFixed(2)}m`;
  dom.stabEAllow.textContent = `${ov.eAllow.toFixed(2)}m (${isSeismic ? 'B/3' : 'B/6'})`;
  dom.stabEPill.className = `status-pill ${ov.ok ? 'is-ok' : 'is-ng'}`;
  dom.stabEPill.textContent = ov.ok ? 'OK' : 'NG';
  const eUtil = ov.eAllow > 0 ? ov.eAbs / ov.eAllow : 2;
  setGaugeBar(dom.stabEBar, eUtil * 100, ov.ok ? (eUtil > 0.85 ? 'is-warn' : 'is-ok') : 'is-ng');
  dom.stabFoVal.textContent = ov.Fo >= 99 ? '99+' : ov.Fo.toFixed(2);

  if (ov.overturned) {
    dom.stabUpliftNote.textContent = '転倒極限超過 (|e| >= B/2)';
    dom.stabUpliftNote.className = 'stab-uplift-note is-ng';
  } else if (st.bearing.uplift) {
    dom.stabUpliftNote.textContent = '一部浮き上がり注意 (|e| > B/6)';
    dom.stabUpliftNote.className = 'stab-uplift-note is-warn';
  } else {
    dom.stabUpliftNote.textContent = '全幅圧縮 (浮上りなし)';
    dom.stabUpliftNote.className = 'stab-uplift-note is-ok';
  }

  // 支持力 qmax / qmin
  const br = st.bearing;
  dom.stabQmaxVal.textContent = br.overturned ? '超過' : formatNum(br.qMax, 0);
  dom.stabQaVal.textContent = formatNum(br.qaEff, 0);
  dom.stabQPill.className = `status-pill ${br.ok ? 'is-ok' : 'is-ng'}`;
  dom.stabQPill.textContent = br.ok ? 'OK' : 'NG';
  setGaugeBar(dom.stabQBar, br.overturned ? 100 : br.utilRatio * 100, br.ok ? (br.utilRatio > 0.85 ? 'is-warn' : 'is-ok') : 'is-ng');
  dom.stabQminVal.textContent = formatNum(br.qMin, 0);
  dom.stabBeffVal.textContent = `${br.bEff.toFixed(2)}m`;

  // ② 桁かかり長 SE・桁座照査カード（道示V参考）
  const sc = s.seatCheck;
  if (sc && dom.cardStabSeat) {
    dom.cardStabSeat.classList.toggle('is-ng', !sc.ok);
    dom.stabSeatPill.className = `status-pill ${sc.ok ? 'is-ok' : 'is-ng'}`;
    dom.stabSeatPill.textContent = sc.ok ? 'OK' : 'NG';

    dom.stabSeVal.textContent = `${Math.round(sc.seActualMm)}mm`;
    dom.stabSeReq.textContent = `${Math.round(sc.seReqMm)}mm`;
    dom.stabSePill.className = `status-pill ${sc.seOk ? 'is-ok' : 'is-ng'}`;
    dom.stabSePill.textContent = sc.seOk ? 'OK' : 'NG';
    // ゲージ：大きいほど安全（seActual / (seReq * 1.25) で余裕度を表示）
    const seRatio = sc.seReqMm > 0 ? sc.seActualMm / sc.seReqMm : 1;
    setGaugeBar(
      dom.stabSeBar,
      Math.min(100, (seRatio / 1.25) * 100),
      sc.seOk ? (seRatio < 1.08 ? 'is-warn' : 'is-ok') : 'is-ng'
    );
    dom.stabSeatDepth.textContent = `${Math.round(sc.seatDepthMm)} / g=${Math.round(sc.girderGap)}mm`;
    dom.stabSemVal.textContent = `${Math.round(sc.semReqMm)}mm (L=${sc.spanL}m)`;

    dom.stabEdgeF.textContent = String(Math.round(sc.pedFrontEdgeMm));
    dom.stabEdgeB.textContent = String(Math.round(sc.pedBackClearMm));
    dom.stabEdgePill.className = `status-pill ${sc.edgeOk ? 'is-ok' : 'is-ng'}`;
    dom.stabEdgePill.textContent = sc.edgeOk ? 'OK' : 'NG';
    dom.stabDispNote.textContent = `uG=${Math.round(sc.uGMm)} + uR=${Math.round(sc.uRMm)}mm (${sc.soilClass}種)`;

    dom.stabSeatSummary.textContent = sc.summary || '';
    if (dom.btnApplyRecSeat) {
      dom.btnApplyRecSeat.disabled = Boolean(sc.ok);
    }
  }

  // ③ 配筋CAD連動 断面照査カード
  const sec = s.sections;
  dom.cardStabSections.classList.toggle('is-ng', !sec.ok);
  dom.stabSecOverallPill.className = `status-pill ${sec.ok ? 'is-ok' : 'is-ng'}`;
  dom.stabSecOverallPill.textContent = sec.ok ? '全断面 OK' : '鉄筋不足 NG';

  const secItems = [
    { label: '竪壁付け根', data: sec.stem },
    { label: 'つま先版付け根', data: sec.toe },
    { label: 'かかと版付け根', data: sec.heel },
  ];
  const secHtml = secItems.map(({ label, data }) => {
    const utilPct = Math.max(4, Math.min(100, Math.round(data.utilRatio * 100)));
    const barCls = !data.ok ? 'is-ng' : (data.utilRatio > 0.85 ? 'is-warn' : 'is-ok');
    return `
      <div class="stab-sec-item${data.ok ? '' : ' is-ng'}">
        <div class="stab-sec-head">
          <span class="stab-sec-title">${label}</span>
          <span class="stab-sec-spec">${data.rebarSpec}</span>
          <span class="status-pill ${data.ok ? 'is-ok' : 'is-ng'}">${data.ok ? 'OK' : 'NG'}</span>
        </div>
        <div class="stab-sec-nums">
          <span>M=<strong>${formatNum(data.M, 1)}</strong> kN·m/m</span>
          <span>必要/配置: <strong>${formatNum(data.AsReq, 0)}</strong> / ${formatNum(data.AsProv, 0)} mm²/m (${(data.utilRatio * 100).toFixed(0)}%)</span>
        </div>
        <div class="stab-gauge-track"><div class="stab-gauge-fill ${barCls}" style="width: ${utilPct}%"></div></div>
      </div>
    `;
  }).join('');
  dom.stabSecList.innerHTML = secHtml;

  const rec = s.recommendation || recommendRebarForSection(state.model, s);
  dom.stabRecSummary.textContent = rec.summary || '';
  const hasRecPatch = Boolean(rec && rec.needed && rec.patch && Object.keys(rec.patch).length > 0);
  if (dom.btnApplyRecRebar) {
    dom.btnApplyRecRebar.disabled = !hasRecPatch;
  }

  // ③ 荷重・モーメント集計テーブル
  const f = s.forces;
  dom.stabSumV.textContent = `${formatNum(f.sumV, 1)} kN/m`;
  dom.stabSumH.textContent = `${formatNum(f.sumH, 1)} kN/m`;
  dom.stabSumMr.textContent = `${formatNum(f.Mr, 1)} kN·m/m`;
  dom.stabSumMo.textContent = `${formatNum(f.Mo, 1)} kN·m/m`;

  const rows = [];
  rows.push('<tr class="force-group-row"><td colspan="4">鉛直荷重・抵抗モーメント (原点: つま先)</td></tr>');
  for (const v of f.verticalLoads) {
    if (Math.abs(v.V) < 0.05) continue;
    const mVal = v.id === 'U' ? -Number(v.Mo || 0) : Number(v.Mr || 0);
    rows.push(`
      <tr>
        <td class="force-name" title="${v.name}">${v.name}</td>
        <td class="num">${formatNum(v.V, 1)}</td>
        <td class="num">${v.x.toFixed(2)}</td>
        <td class="num">${formatNum(mVal, 1)}</td>
      </tr>
    `);
  }
  rows.push('<tr class="force-group-row"><td colspan="4">水平荷重・転倒モーメント (原点: 底面)</td></tr>');
  for (const h of f.horizontalLoads) {
    if (Math.abs(h.H) < 0.05) continue;
    rows.push(`
      <tr>
        <td class="force-name" title="${h.name}">${h.name}</td>
        <td class="num">${formatNum(h.H, 1)}</td>
        <td class="num">${h.y.toFixed(2)}</td>
        <td class="num">${formatNum(h.Mo, 1)}</td>
      </tr>
    `);
  }
  dom.stabForcesTbody.innerHTML = rows.join('');
}

function getBarDisplayName(row) {
  if (row.shortName) return row.shortName;
  if (SHORT_BAR_NAMES[row.mark]) return SHORT_BAR_NAMES[row.mark];
  return row.name || row.mark;
}

function updateBarListUI() {
  const m = state.model;
  if (!m) return;

  const frag = document.createDocumentFragment();
  let anchorRow = null;
  for (const row of (m.barList || [])) {
    if (row.isAnchor || row.mark === 'ANC') anchorRow = row;
    const tr = document.createElement('tr');
    tr.className = 'bar-row';
    tr.dataset.mark = row.mark;
    if (state.lockedHighlightMark === row.mark) tr.classList.add('is-selected');
    const dispName = getBarDisplayName(row);
    tr.title = `${row.mark}: ${row.name} (${row.diaLabel || `D${row.dia}`}) — クリックで3D/2D強調固定`;
    tr.innerHTML = `
      <td class="mark-cell">${row.mark}</td>
      <td class="col-name">${dispName}</td>
      <td>${row.diaLabel || `D${row.dia}`}</td>
      <td class="num">${formatNum(row.count)}</td>
      <td class="num">${formatNum(Math.round(row.unitLenMm || 0))}</td>
      <td class="num">${formatNum(row.totalWeightKg, 1)}</td>
    `;

    tr.addEventListener('mouseenter', () => {
      state.hoverHighlightMark = row.mark;
      applyHighlightToViews();
    });
    tr.addEventListener('mouseleave', () => {
      if (state.hoverHighlightMark === row.mark) {
        state.hoverHighlightMark = null;
        applyHighlightToViews();
      }
    });
    tr.addEventListener('click', () => {
      state.hoverHighlightMark = null;
      state.lockedHighlightMark = state.lockedHighlightMark === row.mark ? null : row.mark;
      syncBarListSelectionUI();
      applyHighlightToViews();
    });

    frag.appendChild(tr);
  }
  dom.barlistTbody.innerHTML = '';
  dom.barlistTbody.appendChild(frag);

  // 加工帳 合計行 (tfoot)
  const q = m.quantities || {};
  if (dom.barlistTfoot) {
    let footHtml = `
      <tr>
        <td colspan="3">鉄筋合計 (ANC除く)</td>
        <td class="num">${formatNum(q.rebarCount)}</td>
        <td class="num">${formatNum(q.rebarTotalLenM, 1)}m</td>
        <td class="num">${formatNum(q.rebarWeightKg, 1)}</td>
      </tr>
    `;
    if (anchorRow) {
      footHtml += `
        <tr class="sub-total-row">
          <td colspan="3">参考: 支承アンカー</td>
          <td class="num">${formatNum(anchorRow.count)}</td>
          <td class="num">${formatNum(anchorRow.totalLenM, 1)}m</td>
          <td class="num">${formatNum(anchorRow.totalWeightKg, 1)}</td>
        </tr>
      `;
    }
    dom.barlistTfoot.innerHTML = footHtml;
  }

  // 鉄筋径別集計テーブル＋合計行 (tfoot)
  const diaFrag = document.createDocumentFragment();
  for (const d of (q.byDia || [])) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="mark-cell">${d.diaLabel || `D${d.dia}`}</td>
      <td class="num">${formatNum(d.count)}</td>
      <td class="num">${formatNum(d.totalLenM, 1)}</td>
      <td class="num">${formatNum(d.totalWeightKg, 1)}</td>
    `;
    diaFrag.appendChild(tr);
  }
  dom.diaSummaryTbody.innerHTML = '';
  dom.diaSummaryTbody.appendChild(diaFrag);

  if (dom.diaSummaryTfoot) {
    dom.diaSummaryTfoot.innerHTML = `
      <tr>
        <td>合計 (鉄筋)</td>
        <td class="num">${formatNum(q.rebarCount)}</td>
        <td class="num">${formatNum(q.rebarTotalLenM, 1)}</td>
        <td class="num">${formatNum(q.rebarWeightKg, 1)}</td>
      </tr>
    `;
  }

  syncBarListSelectionUI();
}

function syncBarListSelectionUI() {
  const rows = dom.barlistTbody.querySelectorAll('.bar-row');
  for (const tr of rows) {
    tr.classList.toggle('is-selected', tr.dataset.mark === state.lockedHighlightMark);
  }
  dom.btnClearHighlight.classList.toggle('is-hidden', !state.lockedHighlightMark);
}

function applyHighlightToViews() {
  const mark = getEffectiveHighlightMark();
  if (scene3d) {
    scene3d.setHighlightMark(mark);
    scene3d.render(0);
  }
  render2DViews();
}

function updateStatusBarUI() {
  const m = state.model;
  if (!m) return;
  const q = m.quantities || {};
  const clashCount = m.clashes ? m.clashes.length : 0;

  if (state.viewMode === 'sheet') {
    if (state.activeSheet === 'report') {
      dom.statusCoord.textContent = '帳票: 安定・断面照査計算書';
      dom.statusTool.textContent = 'モード: 計算書プレビュー';
    } else {
      dom.statusCoord.textContent = `用紙: A3横 420×297mm (${Math.round(state.sheetZoom * 100)}%)`;
      dom.statusTool.textContent = 'モード: A3配筋図ビュー';
    }
  } else {
    dom.statusTool.textContent = state.measureMode ? 'モード: 2点計測' : 'モード: 3D操作';
  }
  if (window.innerWidth <= 820) {
    dom.statusQty.textContent = `Con ${formatNum(q.concreteVolM3, 1)}m³ / Rebar ${formatNum(q.rebarWeightTon, 2)}t`;
  } else {
    dom.statusQty.textContent = `Con: ${formatNum(q.concreteVolM3, 1)} m³ / Rebar: ${formatNum(q.rebarWeightTon, 2)} t (${formatNum(q.rebarRatioKgM3, 1)} kg/m³)`;
  }
  dom.statusClashBadge.className = `sb-clash ${clashCount === 0 ? 'is-ok' : 'is-ng'}`;
  dom.statusClashBadge.textContent = `干渉 ${clashCount}件`;

  if (dom.statusStabBadge && state.stability) {
    const stabOk = Boolean(state.stability.overallStabilityOk);
    dom.statusStabBadge.className = `sb-stab ${stabOk ? 'is-ok' : 'is-ng'}`;
    dom.statusStabBadge.textContent = stabOk ? '安定: OK' : '安定: NG';
  }
}

function updateMeasureUI(ms) {
  state.measureState = ms || { active: state.measureMode, p1Mm: null, p2Mm: null, distMm: null };
  dom.btnMeasure.classList.toggle('is-active', state.measureMode);
  dom.hudMeasureBar.classList.toggle('is-hidden', !state.measureMode);

  if (state.measureMode) {
    if (ms && ms.distMm != null) {
      dom.hudMeasureText.textContent = `距離: ${formatNum(ms.distMm)} mm  (ΔX:${formatNum(ms.dxMm)} / ΔY:${formatNum(ms.dyMm)} / ΔZ:${formatNum(ms.dzMm)})`;
    } else if (ms && ms.p1Mm) {
      dom.hudMeasureText.textContent = `始点 (${ms.p1Mm.join(', ')}) mm → 終点をクリック`;
    } else {
      dom.hudMeasureText.textContent = '2点計測モード：3Dモデル上の 2 点をクリックしてください';
    }
  }
  updateStatusBarUI();
}

// ============================================================================
// 状態変更アクション（UI ＆ window.__cadApi 共通実装）
// ============================================================================
function setPreset(id) {
  const found = PRESET_LIST.find((p) => p.id === id);
  if (!found) return;
  state.presetId = found.id;
  state.projectName = '';
  state.savedProjectId = '';
  syncSavedProjectSelectUI();
  state.params = sanitizeParams({ ...DEFAULT_PARAMS, ...found.params });
  if (found.stabParams) {
    state.stabParams = sanitizeStabilityParams({ ...found.stabParams, showLoads3D: true });
  } else {
    state.stabParams = sanitizeStabilityParams({
      ...DEFAULT_STABILITY_PARAMS,
      showLoads3D: state.stabParams.showLoads3D,
    });
  }
  state.lockedHighlightMark = null;
  state.hoverHighlightMark = null;
  clearRemediationTracking();
  recomputeAndSync(true);

  if (found.stabParams) {
    setRightTab('stability');
  }

  if (scene3d) {
    const camName = found.id === 'anchor_clash' && state.model?.clashes?.length > 0 ? 'bearing' : 'iso';
    state.cameraPreset = camName;
    state.userHasMovedCamera = false;
    scene3d.setCameraPreset(camName, false);
  }
  showToast(`シナリオ切替：${found.label}`);
}

function setParams(partial) {
  if (!partial || typeof partial !== 'object') return;
  clearRemediationTracking();
  state.params = sanitizeParams({ ...state.params, ...partial });
  recomputeAndSync(true);
}

function setStabilityParams(patch) {
  if (!patch || typeof patch !== 'object') return;
  state.stabParams = sanitizeStabilityParams({ ...state.stabParams, ...patch });
  recomputeStabilityOnly(true);
}

function setLoadsVisible(flag) {
  const next = Boolean(flag);
  state.stabParams = sanitizeStabilityParams({ ...state.stabParams, showLoads3D: next });
  if (dom.btnLoads3D) {
    dom.btnLoads3D.classList.toggle('is-active', next);
  }
  update3DLegendUI();
  if (scene3d) {
    if (typeof scene3d.setStabilityOverlayVisible === 'function') {
      scene3d.setStabilityOverlayVisible(next);
      if (next && typeof scene3d.updateStabilityOverlay === 'function') {
        scene3d.updateStabilityOverlay(state.model, state.stability, true);
      }
    } else if (typeof scene3d.updateStabilityOverlay === 'function') {
      scene3d.updateStabilityOverlay(state.model, state.stability, next);
    }
    scene3d.render(0);
  }
}

function applyRecommendedRebar() {
  if (!state.model || !state.stability) {
    return { applied: false, patch: null };
  }
  const rec = recommendRebarForSection(state.model, state.stability);
  if (!rec || !rec.needed) {
    showToast('全断面OKのため配筋変更は不要です');
    return { applied: false, patch: null, recommendation: rec };
  }
  if (!rec.patch || Object.keys(rec.patch).length === 0) {
    showToast(rec.summary || '配筋のみでは断面不足を解消できません（躯体厚増厚を検討）', 3600);
    return { applied: false, patch: null, recommendation: rec };
  }
  const beforeParams = { ...state.params };
  clearRemediationTracking();
  state.params = sanitizeParams({ ...state.params, ...rec.patch });
  recomputeAndSync(true);
  const diffStr = formatPatchDiff(beforeParams, state.params, rec.patch);
  const clashCount = state.model?.clashes?.length || 0;
  showToast(`必要鉄筋量に合わせて配筋を自動更新しました（干渉${clashCount}件）【${diffStr}】`, 3800);
  return {
    applied: true,
    patch: rec.patch,
    diff: diffStr,
    clashCount,
    sectionOk: Boolean(state.stability?.sections?.ok),
    stability: state.stability,
  };
}

function applyRecommendedSeat() {
  if (!state.model || !state.stability) {
    return { applied: false, patch: null };
  }
  const rec = recommendGeometryForSeat(state.model, state.stability);
  if (!rec || !rec.changed) {
    showToast(rec?.summary || '桁かかり長・桁座縁端は適合しています');
    return { applied: false, patch: null, recommendation: rec };
  }
  const beforeParams = { ...state.params };
  clearRemediationTracking();
  state.params = sanitizeParams({ ...state.params, ...rec.patch });
  recomputeAndSync(true);
  const diffStr = formatPatchDiff(beforeParams, state.params, rec.patch);
  const clashCount = state.model?.clashes?.length || 0;
  const seatOk = Boolean(state.stability?.seatCheck?.ok);
  showToast(
    `桁かかり長に合わせて竪壁厚を自動調整しました（${seatOk ? '桁掛 OK' : '要確認'}・干渉${clashCount}件）【${diffStr}】`,
    3800
  );
  return {
    applied: true,
    patch: rec.patch,
    diff: diffStr,
    clashCount,
    seatOk,
    stability: state.stability,
  };
}

function setHighlightMark(markOrNull) {
  state.hoverHighlightMark = null;
  state.lockedHighlightMark = markOrNull ? String(markOrNull) : null;
  syncBarListSelectionUI();
  applyHighlightToViews();
}

function setViewMode(mode) {
  const valid =
    mode === '3d' || mode === 'split' || mode === 'quad' || mode === 'sheet'
      ? mode
      : 'split';
  state.viewMode = valid;
  if (valid !== 'sheet') {
    state.last3DViewMode = valid;
  }
  dom.viewport.dataset.viewMode = valid;

  for (const b of document.querySelectorAll('[data-view-mode]')) {
    b.classList.toggle('is-active', b.dataset.viewMode === valid);
  }

  if (valid === 'sheet') {
    renderActiveSheetView();
  }
  updateStatusBarUI();
  requestAnimationFrame(() => handleResize(true));
}

function setActiveSheet(sheetId) {
  const valid = VALID_SHEET_IDS.includes(sheetId) ? sheetId : 'general';
  const changed = state.activeSheet !== valid;
  state.activeSheet = valid;
  if (valid !== 'report') {
    state.lastDrawingSheetId = valid;
  }
  if (changed && valid !== 'report') {
    state.sheetZoom = 1.0;
    state.sheetPanX = 0;
    state.sheetPanY = 0;
  }
  syncSheetToolbarUI();
  if (state.viewMode === 'sheet') {
    renderActiveSheetView();
  } else {
    state._sheetDirty = true;
  }
  updateStatusBarUI();
}

function setSheetPalette(palette) {
  state.sheetPalette = normalizeSheetPaletteKey(palette);
  syncSheetToolbarUI();
  if (state.viewMode === 'sheet' && state.activeSheet !== 'report') {
    renderActiveSheetView();
  } else {
    state._sheetDirty = true;
  }
}

function setDrawing2DView(view) {
  const valid = view === 'section' || view === 'front' || view === 'plan' ? view : 'section';
  state.drawing2DView = valid;

  for (const b of document.querySelectorAll('[data-2d-view]')) {
    const active = b.dataset['2dView'] === valid;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', String(active));
  }
  render2DViews();
}

function setCanvasTheme(theme) {
  const valid = theme === 'light' ? 'light' : 'dark';
  state.canvasTheme = valid;
  document.body.dataset.canvasTheme = valid;

  const isLight = valid === 'light';
  dom.btnThemeToggle.classList.toggle('is-active', isLight);
  dom.btnThemeToggle.textContent = isLight ? '黒図' : '白図';
  if (dom.btn2dThemeInline) {
    dom.btn2dThemeInline.textContent = isLight ? '黒図切替' : '白図切替';
  }
  syncLayerSwatchesTheme();
  update3DLegendUI();

  if (scene3d) {
    scene3d.setCanvasTheme(valid);
    scene3d.render(0);
  }
  render2DViews();
}

function setColorMode(mode) {
  const valid = mode === 'byDia' ? 'byDia' : 'byRole';
  state.colorMode = valid;
  dom.btnColorMode.classList.toggle('is-active', valid === 'byDia');
  dom.btnColorMode.textContent = valid === 'byDia' ? '径別色ON' : '径別色';
  updateHudModeChip();
  update3DLegendUI();

  if (scene3d) {
    scene3d.setColorMode(valid);
    scene3d.render(0);
  }
  render2DViews();
}

function setConcreteMode(mode) {
  const valid = mode === 'xray' || mode === 'solid' || mode === 'wire' || mode === 'hidden' ? mode : 'xray';
  state.concreteMode = valid;
  if (valid !== 'hidden') {
    state.lastVisibleConcreteMode = valid;
  }
  state.layerVis.CONCRETE = valid !== 'hidden';
  syncLayerListUI();

  const labels = { xray: '透過', solid: '実体', wire: '線画', hidden: '躯体無' };
  dom.btnConcreteMode.textContent = labels[valid];
  dom.btnConcreteMode.classList.toggle('is-active', valid === 'xray');

  for (const b of document.querySelectorAll('[data-conc-mode]')) {
    b.classList.toggle('is-active', b.dataset.concMode === valid);
  }
  updateHudModeChip();

  if (scene3d) {
    scene3d.setLayerVisible('CONCRETE', state.layerVis.CONCRETE);
    scene3d.setConcreteMode(valid);
    scene3d.render(0);
  }
  render2DViews();
}

function setBuildStep(step) {
  const s = Math.max(1, Math.min(6, Math.round(Number(step) || 6)));
  state.buildStep = s;
  dom.ctrlBuildStep.value = String(s);
  const meta = STEP_LIST.find((x) => x.step === s) || FALLBACK_STEPS[s - 1];
  const cleanName = meta ? String(meta.name || '').replace(/^Step\s*\d+\s*[:：]\s*/i, '') : '';
  dom.stepLabelText.textContent = `Step ${s}/6: ${cleanName}`;
  updateHudModeChip();

  if (scene3d) {
    scene3d.setBuildStep(s);
    scene3d.render(0);
  }
  render2DViews();
}

function setClip(clipObj) {
  const axis = clipObj?.axis;
  const validAxis = axis === 'x' || axis === 'y' || axis === 'z' ? axis : 'none';
  const ratio = Number.isFinite(Number(clipObj?.ratio))
    ? Math.max(0, Math.min(1, Number(clipObj.ratio)))
    : state.clip.ratio;
  state.clip = { axis: validAxis, ratio };

  for (const b of document.querySelectorAll('[data-clip-axis]')) {
    b.classList.toggle('is-active', b.dataset.clipAxis === validAxis);
  }
  dom.ctrlClipRatio.disabled = validAxis === 'none';
  dom.ctrlClipRatio.value = String(Math.round(ratio * 100));
  updateClipRatioLabel();
  updateHudModeChip();

  if (scene3d) {
    scene3d.setClip(state.clip);
    scene3d.render(0);
  }
  render2DViews();
}

function setLayerVisible(layerId, visible) {
  if (!layerId) return;
  const flag = Boolean(visible);
  state.layerVis[layerId] = flag;
  if (layerId === 'CONCRETE') {
    state.concreteMode = flag ? (state.lastVisibleConcreteMode || 'xray') : 'hidden';
    const labels = { xray: '透過', solid: '実体', wire: '線画', hidden: '躯体無' };
    dom.btnConcreteMode.textContent = labels[state.concreteMode];
    dom.btnConcreteMode.classList.toggle('is-active', state.concreteMode === 'xray');
    for (const b of document.querySelectorAll('[data-conc-mode]')) {
      b.classList.toggle('is-active', b.dataset.concMode === state.concreteMode);
    }
    updateHudModeChip();
  }
  syncLayerListUI();
  if (scene3d) {
    scene3d.setLayerVisible(layerId, flag);
    if (layerId === 'CONCRETE') scene3d.setConcreteMode(state.concreteMode);
    scene3d.render(0);
  }
  render2DViews();
}

function setLeftTab(tab) {
  const valid = tab === 'geom' || tab === 'rebar' || tab === 'loads' || tab === 'layers' ? tab : 'geom';
  state.leftTab = valid;
  for (const b of document.querySelectorAll('[data-left-tab]')) {
    const active = b.dataset.leftTab === valid;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', String(active));
  }
  for (const id of ['geom', 'rebar', 'loads', 'layers']) {
    const pane = $(`tab-left-${id}`);
    if (pane) pane.classList.toggle('is-active', id === valid);
  }
}

function setRightTab(tab) {
  const valid = tab === 'check' || tab === 'stability' || tab === 'barlist' || tab === 'cad' ? tab : 'check';
  state.rightTab = valid;
  // 加工帳タブから離れる際、ホバーハイライトの残留を確実にクリア
  if (state.hoverHighlightMark) {
    state.hoverHighlightMark = null;
    applyHighlightToViews();
  }
  for (const b of document.querySelectorAll('[data-right-tab]')) {
    const active = b.dataset.rightTab === valid;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', String(active));
  }
  for (const id of ['check', 'stability', 'barlist', 'cad']) {
    const pane = $(`tab-right-${id}`);
    if (pane) pane.classList.toggle('is-active', id === valid);
  }
  if (valid === 'stability' && !state.stabParams.showLoads3D) {
    setLoadsVisible(true);
  }
}

function syncMobileBackdropUI() {
  if (!dom.mobileDrawerBackdrop) return;
  const showBackdrop = window.innerWidth <= 820 && (state.panels.left || state.panels.right);
  dom.mobileDrawerBackdrop.classList.toggle('is-hidden', !showBackdrop);
}

function setPanels(partial) {
  if (!partial || typeof partial !== 'object') return;
  if (typeof partial.left === 'boolean') state.panels.left = partial.left;
  if (typeof partial.right === 'boolean') state.panels.right = partial.right;

  dom.panelLeft.classList.toggle('is-collapsed', !state.panels.left);
  dom.panelRight.classList.toggle('is-collapsed', !state.panels.right);
  dom.btnToggleLeft.classList.toggle('is-active', state.panels.left);
  dom.btnToggleRight.classList.toggle('is-active', state.panels.right);
  syncMobileBackdropUI();

  requestAnimationFrame(() => handleResize(true));
}

function setCameraPreset(name, instant = false) {
  if (!scene3d) return;
  state.cameraPreset = name || 'iso';
  state.userHasMovedCamera = false;
  scene3d.setCameraPreset(state.cameraPreset, instant);
  if (instant) scene3d.render(0);
}

function setCamera(pos, tgt) {
  if (!scene3d) return;
  state.userHasMovedCamera = true;
  scene3d.setCamera(pos, tgt);
  scene3d.render(0);
}

function focusClash(index = 0, instant = false) {
  if (!state.model?.clashes?.length) {
    showToast('現在、検出されている干渉はありません');
    return;
  }
  const idx = Math.max(0, Math.min(state.model.clashes.length - 1, Math.round(Number(index) || 0)));
  if (scene3d) {
    state.userHasMovedCamera = true;
    scene3d.focusClash(idx, instant);
    if (instant) scene3d.render(0);
  }
  const cl = state.model.clashes[idx];
  showToast(`干渉フォーカス：${cl.id} (${cl.barA?.mark || ''} × ${cl.barB?.mark || ''})`);
}

function formatPatchDiff(beforeParams, afterParams, patch) {
  const parts = [];
  for (const key of Object.keys(patch)) {
    if (beforeParams[key] === afterParams[key]) continue;
    const [label, unit] = PARAM_LABELS[key] || [key, ''];
    parts.push(`${label}: ${beforeParams[key]}→${afterParams[key]}${unit}`);
  }
  return parts.join(' / ');
}

function autoResolveClashes() {
  const before = state.model?.clashes?.length || 0;
  const beforeParams = { ...state.params };
  const safeRes = computeSafeAutoResolve(state.params, state.stabParams);
  state.lastSafeResolve = safeRes;

  if (!safeRes || !safeRes.patch || typeof safeRes.patch !== 'object') {
    showToast('安全側条件内での自動回避パッチを算出できませんでした');
    return { appliedPatch: null, beforeClashes: before, afterClashes: before, safeResult: safeRes };
  }

  const patch = safeRes.patch;
  clearRemediationTracking();
  state.params = sanitizeParams({ ...state.params, ...patch });
  recomputeAndSync(true);
  const after = state.model?.clashes?.length || 0;
  const diffStr = formatPatchDiff(beforeParams, state.params, patch);
  const diffSuffix = diffStr ? `【${diffStr}】` : '';
  if (after === 0) {
    showToast(safeRes.summary || `アンカー・杭固定で干渉を回避しました（${before}件→0件）${diffSuffix}`, 4200);
  } else {
    showToast(safeRes.summary || `安全側ガード内で干渉を低減しました（${before}件→${after}件）${diffSuffix}`, 4200);
  }
  return {
    appliedPatch: patch,
    beforeClashes: before,
    afterClashes: after,
    mode: safeRes.mode,
    anchorsFixed: safeRes.anchorsFixed,
    stabilityPreserved: safeRes.stabilityPreserved,
    shiftedCount: safeRes.shiftedCount || 0,
    splitCount: safeRes.splitCount || 0,
    summary: safeRes.summary,
  };
}

// ============================================================================
// 設計思考を促す「干渉対策・設計判断ガイド」モーダル制御
// ============================================================================
function renderClashAdvisorModal(analysis) {
  if (!analysis || !dom.clashAdvisorModal) return;
  if (dom.advisorClashPill) {
    dom.advisorClashPill.className = `status-pill ${analysis.totalClashes === 0 ? 'is-ok' : 'is-ng'}`;
    dom.advisorClashPill.textContent = analysis.totalClashes === 0
      ? '干渉 0件 OK'
      : `干渉 ${analysis.totalClashes}件 診断済`;
  }

  if (dom.advisorCatBadges) {
    dom.advisorCatBadges.innerHTML = analysis.categories.map((cat) => `
      <span class="advisor-cat-pill">
        <span>${escHtml(cat.label)}</span>
        <span class="pill-num">${cat.count}件</span>
        <span class="pill-fix">固定条件: ${escHtml(cat.fixedConstraint)}</span>
      </span>
    `).join('');
  }

  if (dom.advisorGuidingQuestion) {
    dom.advisorGuidingQuestion.textContent = `【設計上の問い】${analysis.guidingQuestion}`;
  }

  if (dom.advisorOptionCards) {
    dom.advisorOptionCards.innerHTML = analysis.options.map((opt) => {
      const m = opt.metrics;
      const clearDiffStr = `${m.clearDiffMm >= 0 ? '+' : ''}${m.clearDiffMm}mm`;
      const costDiffStr = Math.abs(m.costDiffManYen) < 0.05
        ? '±0.0万円 (ほぼ不変)'
        : `${m.costDiffManYen > 0 ? '+' : ''}${m.costDiffManYen.toFixed(1)}万円 (${m.costDiffPct >= 0 ? '+' : ''}${m.costDiffPct.toFixed(1)}%)`;
      const stabTone = opt.stabStatus?.tone || (opt.stabilityPreserved ? 'good' : 'warn');
      const stabCls = stabTone === 'ng' ? 'is-ng' : stabTone === 'warn' ? 'is-warn' : 'is-good';
      const stabLabel = opt.stabStatus?.label || (opt.stabilityPreserved ? '非悪化' : '要確認');
      const costCls = (!opt.asMaintained && m.costDiffManYen < -0.5) || m.costDiffManYen > 5 ? 'is-warn' : 'is-good';
      const clearCls = m.clearDiffMm > 0.05 ? 'is-good' : (m.clearDiffMm < -0.05 ? 'is-warn' : '');
      const canApply = Boolean(opt.hasChanges);
      const applyLabel = !canApply
        ? 'この方針では追加変更なし'
        : stabTone === 'ng'
          ? '警告を確認した上で試す（要検証）'
          : 'この方針を試して 3D で検証する';
      return `
        <article class="adv-card" data-opt-id="${escHtml(opt.id)}">
          <div class="adv-card-head">
            <div class="adv-card-toprow">
              <span class="adv-badge">${escHtml(opt.badge)}</span>
              <span class="adv-phase">${escHtml(opt.recommendedPhase)}</span>
            </div>
            <h3 class="adv-card-title">${escHtml(opt.title)}</h3>
            <p class="adv-card-sub">${escHtml(opt.subtitle)}</p>
          </div>
          <div class="adv-change-box">
            <span class="adv-change-lbl">変える箇所</span>${escHtml(opt.whatChanges)}
          </div>
          <div class="adv-kpi-grid">
            <div class="adv-kpi">
              <span>3D干渉件数</span>
              <strong class="${m.afterClashes === 0 ? 'is-good' : 'is-warn'}">${m.beforeClashes}件 → ${m.afterClashes}件</strong>
            </div>
            <div class="adv-kpi">
              <span>最小純あき</span>
              <strong class="${clearCls}">${m.clearBeforeMm} → ${m.clearAfterMm}mm (${clearDiffStr})</strong>
            </div>
            <div class="adv-kpi">
              <span>安定・断面照査</span>
              <strong class="${stabCls}">${escHtml(stabLabel)}</strong>
            </div>
            <div class="adv-kpi">
              <span>概算工費差</span>
              <strong class="${costCls}">${escHtml(costDiffStr)}</strong>
            </div>
          </div>
          <div class="adv-list-sec">
            <div class="adv-sec-hdr">良くなる点</div>
            <ul class="adv-bullets">
              ${opt.merits.map((txt) => `<li>${escHtml(txt)}</li>`).join('')}
            </ul>
          </div>
          <div class="adv-think-box">
            <div class="adv-think-hdr">設計者が考えるべき注意点（トレードオフ）</div>
            <ul class="adv-think-list">
              ${opt.thinkPoints.map((txt) => `<li>${escHtml(txt)}</li>`).join('')}
            </ul>
          </div>
          <button type="button" class="action-btn action-btn-primary adv-apply-btn" data-apply-remediation="${escHtml(opt.id)}" ${canApply ? '' : 'disabled'}>
            ${escHtml(applyLabel)}
          </button>
        </article>
      `;
    }).join('');

    for (const btn of dom.advisorOptionCards.querySelectorAll('[data-apply-remediation]')) {
      btn.addEventListener('click', () => {
        applyClashRemediationOption(btn.dataset.applyRemediation);
      });
    }
  }

  if (dom.advisorManualBtns) {
    dom.advisorManualBtns.innerHTML = analysis.manualGuides.map((g) => `
      <button type="button" class="action-btn advisor-manual-btn" data-manual-guide="${escHtml(g.id)}" title="${escHtml(g.hint)}">
        ${escHtml(g.label)}
      </button>
    `).join('');

    for (const btn of dom.advisorManualBtns.querySelectorAll('[data-manual-guide]')) {
      btn.addEventListener('click', () => {
        const g = analysis.manualGuides.find((item) => item.id === btn.dataset.manualGuide);
        if (g) jumpToManualControl(g);
      });
    }
  }
}

function openClashAdvisorModal() {
  const analysis = analyzeClashRemediationOptions(state.params, state.stabParams);
  state.clashAnalysis = analysis;
  state.clashAnalysisKey = getClashAnalysisCacheKey();
  if (analysis.totalClashes === 0) {
    showToast('現在 3D 干渉は 0 件です（パラメータ変更後に再診断できます）');
    return analysis;
  }
  state.advisorReturnFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  renderClashAdvisorModal(analysis);
  if (dom.clashAdvisorModal) {
    dom.clashAdvisorModal.classList.remove('is-hidden');
    requestAnimationFrame(() => {
      try {
        (dom.btnAdvisorClose || dom.clashAdvisorModal).focus();
      } catch (_err) { /* ignore */ }
    });
  }
  return analysis;
}

function closeClashAdvisorModal(restoreFocus = true) {
  if (dom.clashAdvisorModal) {
    dom.clashAdvisorModal.classList.add('is-hidden');
  }
  if (restoreFocus && state.advisorReturnFocusEl && document.contains(state.advisorReturnFocusEl)) {
    try { state.advisorReturnFocusEl.focus(); } catch (_err) { /* ignore */ }
  }
  state.advisorReturnFocusEl = null;
}

function applyClashRemediationOption(optionId) {
  const curKey = getClashAnalysisCacheKey();
  const analysis =
    state.clashAnalysis && state.clashAnalysisKey === curKey
      ? state.clashAnalysis
      : analyzeClashRemediationOptions(state.params, state.stabParams);
  const opt = analysis.options.find((o) => o.id === optionId);
  if (!opt || !opt.hasChanges) return null;

  const beforeParams = { ...state.params };
  const beforeClashes = state.model?.clashes?.length || 0;
  state.lastRemediationBackup = {
    params: beforeParams,
    optionId: opt.id,
    optionTitle: opt.title,
    whatChanges: opt.whatChanges,
    thinkPoints: opt.thinkPoints.slice(),
  };
  state.clashAnalysis = null;
  state.clashAnalysisKey = null;

  state.params = sanitizeParams({ ...state.params, ...opt.patch });
  closeClashAdvisorModal(true);
  recomputeAndSync(true);
  setRightTab('check');
  if (!state.panels.right && window.innerWidth > 820) setPanels({ right: true });

  const afterClashes = state.model?.clashes?.length || 0;
  showToast(
    `${opt.title}を反映しました（干渉 ${beforeClashes}件→${afterClashes}件）。3D拡大で逃げ・あき・確認事項を検証してください。`,
    4800
  );
  return {
    optionId: opt.id,
    title: opt.title,
    appliedPatch: opt.patch,
    beforeClashes,
    afterClashes,
    metrics: opt.metrics,
    thinkPoints: opt.thinkPoints,
  };
}

function revertLastClashRemediation() {
  if (!state.lastRemediationBackup?.params) {
    showToast('元に戻せる適用前データがありません');
    return false;
  }
  const prevParams = state.lastRemediationBackup.params;
  clearRemediationTracking();
  state.params = sanitizeParams(prevParams);
  recomputeAndSync(true);
  showToast('適用前の干渉状態へ戻しました。別の方針や手動調整を比較できます。', 3600);
  return true;
}

function jumpToManualControl(guide) {
  closeClashAdvisorModal(false);
  if (window.innerWidth <= 820) {
    setPanels({ left: true, right: false });
  } else if (!state.panels.left) {
    setPanels({ left: true });
  }
  setLeftTab(guide.leftTab || 'rebar');
  requestAnimationFrame(() => {
    const el = $(guide.controlId);
    if (el) {
      const row = el.closest('.slider-row, .seg-row, .select-row, .bool-toggle-row') || el;
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      row.classList.remove('is-focus-pulse');
      void row.offsetWidth;
      row.classList.add('is-focus-pulse');
      try { el.focus(); } catch (_err) { /* ignore */ }
    }
  });
  showToast(`【手動検討】${guide.hint}`, 5200);
}

function setMeasureMode(enabled) {
  state.measureMode = Boolean(enabled);
  if (scene3d) {
    scene3d.setMeasureMode(state.measureMode);
  }
  updateMeasureUI(state.measureState);
}

function toggleStepPlayback() {
  if (state.stepPlayTimer) {
    clearInterval(state.stepPlayTimer);
    state.stepPlayTimer = null;
    dom.btnPlayStep.textContent = '▶ 自動再生';
    dom.btnPlayStep.classList.remove('is-playing');
    return;
  }
  if (state.buildStep >= 6) {
    setBuildStep(1);
  }
  dom.btnPlayStep.textContent = '■ 停止';
  dom.btnPlayStep.classList.add('is-playing');
  state.stepPlayTimer = setInterval(() => {
    if (state.buildStep >= 6) {
      toggleStepPlayback();
      return;
    }
    setBuildStep(state.buildStep + 1);
  }, 1100);
}

// ============================================================================
// エクスポート ＆ A3印刷動作
// ============================================================================
function generateSfcCurrentString() {
  if (!state.model) return '';
  const targetId =
    state.activeSheet !== 'report'
      ? state.activeSheet
      : state.lastDrawingSheetId || 'general';
  const sheet = getComposedSheet(targetId);
  return sheet ? exportSheetSFC(sheet) : '';
}

function generateSfcAllString() {
  if (!state.model) return '';
  const sheets = getAllComposedSheets();
  return sheets.length > 0 ? exportCombinedSheetsSFC(sheets) : '';
}

function generateAllSheetsDxfString() {
  if (!state.model) return '';
  const sheets = getAllComposedSheets();
  return sheets.length > 0 ? DxfExporter.exportAllSheetsDXF(sheets) : '';
}

function generateReportBundleHtmlString() {
  if (!state.model) return '';
  const printPalette = state.sheetPalette === 'mono-print' ? 'mono-print' : 'cad-light';
  const sheets = getAllComposedSheets();
  return buildFullReportAndSheetsHtml(
    state.model,
    state.stability,
    state.stabParams,
    sheets,
    { palette: printPalette, projectName: state.projectName }
  );
}

function getExportFileTag() {
  if (state.projectName) {
    const clean = toAsciiProjectLabel(state.projectName)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (clean) return clean;
  }
  return state.presetId || 'custom';
}

function exportSfcCurrentFile() {
  const targetId =
    state.activeSheet !== 'report'
      ? state.activeSheet
      : state.lastDrawingSheetId || 'general';
  const str = generateSfcCurrentString();
  if (!str) {
    showToast('SXF (.sfc) 生成エラーが発生しました');
    return '';
  }
  const idx = Math.max(1, SHEET_DEFS.findIndex((d) => d.id === targetId) + 1);
  const tag = state.presetId || 'custom';
  downloadBlob(str, `abutment_sheet${idx}_${targetId}_${tag}.sfc`, 'application/octet-stream');
  showToast(`A3配筋図 (${idx}/3) SXF Level2 (.sfc) を出力しました`);
  return str;
}

function exportSfcAllFile() {
  const str = generateSfcAllString();
  if (!str) {
    showToast('SXF (.sfc) 生成エラーが発生しました');
    return '';
  }
  const tag = state.presetId || 'custom';
  downloadBlob(str, `abutment_sheets_all3_${tag}.sfc`, 'application/octet-stream');
  showToast('A3配筋図 全3枚連結 SXF Level2 (.sfc) を出力しました');
  return str;
}

function exportAllSheetsDxfFile() {
  const str = generateAllSheetsDxfString();
  if (!str) {
    showToast('A3配筋図 DXF 生成エラーが発生しました');
    return '';
  }
  const tag = state.presetId || 'custom';
  downloadBlob(str, `abutment_sheets_all3_${tag}.dxf`, 'application/dxf');
  showToast('A3配筋図 全3枚 DXF (R12互換) を出力しました');
  return str;
}

function exportReportBundleHtmlFile() {
  const str = generateReportBundleHtmlString();
  if (!str) {
    showToast('計算書＋配筋図セット HTML 生成エラーが発生しました');
    return '';
  }
  const tag = state.presetId || 'custom';
  downloadBlob(str, `abutment_report_sheets_${tag}.html`, 'text/html;charset=utf-8');
  showToast('安定計算書＋付図A3配筋図3枚セット (.html) を保存しました');
  return str;
}

function printHtmlViaFrame(htmlString, toastMsg) {
  const frame = dom.printFrame || $('cad-print-frame');
  if (!frame || !htmlString) return false;
  showToast(
    toastMsg || 'A3横・余白なしを選択してPDF保存/印刷できます',
    4200
  );
  frame.onload = () => {
    frame.onload = null;
    setTimeout(() => {
      try {
        if (frame.contentWindow) {
          frame.contentWindow.focus();
          frame.contentWindow.print();
        }
      } catch (_err) {
        // 制限環境での例外を抑止
      }
    }, 60);
  };
  frame.srcdoc = htmlString;
  return true;
}

function printSheetsPdf() {
  if (!state.model) return false;
  const printPalette = state.sheetPalette === 'mono-print' ? 'mono-print' : 'cad-light';
  const html = buildSheetsPrintHtml(getAllComposedSheets(), { palette: printPalette });
  return printHtmlViaFrame(
    html,
    'A3配筋図(全3枚)：A3横・余白なしを選択してPDF保存/印刷できます'
  );
}

function printFullBundlePdf() {
  const html = generateReportBundleHtmlString();
  if (!html) return false;
  return printHtmlViaFrame(
    html,
    '計算書＋A3配筋図3枚：A3横・余白なしを選択してPDF保存/印刷できます'
  );
}

function handleQuickPrint() {
  if (state.viewMode === 'sheet' && state.activeSheet === 'report') {
    return printFullBundlePdf();
  }
  return printSheetsPdf();
}

function exportDxfFile() {
  const str = generateDxfString();
  if (!str) {
    showToast('DXF 生成エラーが発生しました');
    return;
  }
  const tag = state.presetId || 'custom';
  downloadBlob(str, `abutment_rebar_${tag}.dxf`, 'application/dxf');
  showToast('従来三面配筋図 DXF を出力しました');
}

function exportCsvFile() {
  const str = generateCsvString();
  if (!str) {
    showToast('CSV 生成エラーが発生しました');
    return;
  }
  const tag = state.presetId || 'custom';
  downloadBlob(str, `abutment_barlist_${tag}.csv`, 'text/csv;charset=utf-8');
  showToast('鉄筋加工帳 CSV (BOM付) を出力しました');
}

function buildCurrentSpecForComparison() {
  const p = state.params || DEFAULT_PARAMS;
  const sp = state.stabParams || DEFAULT_STABILITY_PARAMS;
  const totalH = (p.tf || 1100) + (p.Hs || 3800) + (p.Hp || 1600);
  return sanitizeNewAbutmentSpec({
    projectName: state.projectName || 'A1橋台',
    totalHeightMm: totalH,
    widthMm: p.W,
    spanL: sp.spanL,
    superstructureType: 'custom',
    customRd: sp.Rd,
    customRl: sp.Rl,
    customHp: p.Hp,
    bearingType: sp.bearingType,
    wingMode: p.Lw <= 0 ? 'none' : p.Lw >= 3000 ? 'long' : 'standard',
    soilClass: sp.soilClass,
    qaAllow: sp.qaAllow,
    kh: sp.kh,
    waterRatio: sp.waterRatio,
    envType: p.envType,
    girderGap: sp.girderGap,
    checkSeismic: true,
    foundationType: p.foundationType,
  });
}

function generateQuantityXlsxResult(explicitComparison = null) {
  if (!state.model) return null;
  // ツールバー・右パネルからの出力時は常に現行モデルの最新条件から新鮮な3案比較を生成（旧キャッシュ混入防止）
  const comp = explicitComparison || compareAbutmentAlternatives(buildCurrentSpecForComparison());
  return exportQuantityXlsx(state.model, state.stability, state.stabParams, {
    projectName: state.projectName || 'A1橋台',
    comparison: comp,
  });
}

function exportQuantityXlsxFile(explicitComparison = null) {
  const res = generateQuantityXlsxResult(explicitComparison);
  if (!res || !res.bytes) {
    showToast('Excel (.xlsx) の生成に失敗しました');
    return null;
  }
  const tag = getExportFileTag();
  const fname = `abutment_quantity_${tag}.xlsx`;
  downloadBlob(
    res.bytes,
    fname,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  const fCnt = res.summary?.formulaCount ?? 0;
  showToast(`計算式入り Excel 数量計算書 (.xlsx / 4シート・数式${fCnt}件) を出力しました`, 3800);
  return res;
}

function exportPng3DFile() {
  if (!scene3d) return;
  const tag = state.presetId || 'custom';
  const url = scene3d.exportPngDataUrl();
  downloadDataUrl(url, `abutment_3d_${tag}.png`);
  showToast('3D ビュー PNG を保存しました');
}

function exportPng2DFile() {
  const tag = state.presetId || 'custom';
  const off = document.createElement('canvas');
  off.style.width = '1400px';
  off.style.height = '960px';
  off.width = 2800;
  off.height = 1920;
  off.style.position = 'fixed';
  off.style.left = '-99999px';
  document.body.appendChild(off);
  drawCad2DView(off, state.model, {
    view: state.drawing2DView,
    theme: state.canvasTheme,
    colorMode: state.colorMode,
    buildStep: state.buildStep,
    layerVis: state.layerVis,
    highlightMark: getEffectiveHighlightMark(),
    clip: state.clip,
  });
  const url = off.toDataURL('image/png');
  document.body.removeChild(off);
  downloadDataUrl(url, `abutment_2d_${state.drawing2DView}_${tag}.png`);
  showToast('2D 配筋図を高解像度 PNG で保存しました');
}

// ============================================================================
// A3図面ステージ ズーム (0.5x〜3.5x) & ドラッグパン移動インタラクション
// ============================================================================
function bindSheetStageInteractions() {
  const stage = dom.sheetSvgStage;
  if (!stage) return;

  stage.addEventListener(
    'wheel',
    (e) => {
      if (state.viewMode !== 'sheet' || state.activeSheet === 'report') return;
      e.preventDefault();
      const rect = stage.getBoundingClientRect();
      const cx = e.clientX - (rect.left + rect.width * 0.5);
      const cy = e.clientY - (rect.top + rect.height * 0.5);
      const prevZoom = state.sheetZoom;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const nextZoom = Math.max(0.5, Math.min(3.5, Math.round(prevZoom * factor * 100) / 100));
      if (nextZoom !== prevZoom) {
        const ratio = nextZoom / prevZoom;
        state.sheetPanX = cx - (cx - state.sheetPanX) * ratio;
        state.sheetPanY = cy - (cy - state.sheetPanY) * ratio;
        state.sheetZoom = nextZoom;
        applySheetTransformUI();
      }
    },
    { passive: false }
  );

  let panPointerId = null;
  let startClientX = 0;
  let startClientY = 0;
  let startPanX = 0;
  let startPanY = 0;

  stage.addEventListener('pointerdown', (e) => {
    if (state.viewMode !== 'sheet' || state.activeSheet === 'report') return;
    if (e.button !== 0 && e.button !== 1) return;
    panPointerId = e.pointerId;
    startClientX = e.clientX;
    startClientY = e.clientY;
    startPanX = state.sheetPanX;
    startPanY = state.sheetPanY;
    stage.classList.add('is-panning');
    try {
      stage.setPointerCapture(e.pointerId);
    } catch (_err) {
      // ignore
    }
  });

  stage.addEventListener('pointermove', (e) => {
    if (panPointerId === null || e.pointerId !== panPointerId) return;
    state.sheetPanX = startPanX + (e.clientX - startClientX);
    state.sheetPanY = startPanY + (e.clientY - startClientY);
    applySheetTransformUI();
  });

  const endPan = (e) => {
    if (panPointerId === null || e.pointerId !== panPointerId) return;
    try {
      stage.releasePointerCapture(e.pointerId);
    } catch (_err) {
      // ignore
    }
    panPointerId = null;
    stage.classList.remove('is-panning');
  };

  stage.addEventListener('pointerup', endPan);
  stage.addEventListener('pointercancel', endPan);
  stage.addEventListener('dblclick', () => {
    if (state.viewMode === 'sheet' && state.activeSheet !== 'report') {
      resetSheetZoomFit();
    }
  });
}

// ============================================================================
// イベントバインド
// ============================================================================
function bindEvents() {
  const bindClick = (idOrEl, handler) => {
    const el = typeof idOrEl === 'string' ? $(idOrEl) : idOrEl;
    if (el) el.addEventListener('click', handler);
  };

  for (const b of document.querySelectorAll('[data-view-mode]')) {
    b.addEventListener('click', () => setViewMode(b.dataset.viewMode));
  }

  for (const b of document.querySelectorAll('[data-cam-preset]')) {
    b.addEventListener('click', () => {
      if (state.viewMode === 'sheet') {
        setViewMode(state.last3DViewMode || 'split');
      }
      setCameraPreset(b.dataset.camPreset, false);
    });
  }

  dom.btnConcreteMode.addEventListener('click', () => {
    const order = ['xray', 'solid', 'wire', 'hidden'];
    const next = order[(order.indexOf(state.concreteMode) + 1) % order.length];
    setConcreteMode(next);
  });

  dom.btnColorMode.addEventListener('click', () => {
    setColorMode(state.colorMode === 'byRole' ? 'byDia' : 'byRole');
  });

  const toggleTheme = () => setCanvasTheme(state.canvasTheme === 'dark' ? 'light' : 'dark');
  dom.btnThemeToggle.addEventListener('click', toggleTheme);
  if (dom.btn2dThemeInline) dom.btn2dThemeInline.addEventListener('click', toggleTheme);

  dom.btnMeasure.addEventListener('click', () => setMeasureMode(!state.measureMode));
  if (dom.btnLoads3D) {
    dom.btnLoads3D.addEventListener('click', () => {
      setLoadsVisible(!state.stabParams.showLoads3D);
      showToast(state.stabParams.showLoads3D ? '3D外力・土圧・地盤反力表示: ON' : '3D外力・土圧・地盤反力表示: OFF', 1800);
    });
  }
  dom.btnMeasureClear.addEventListener('click', () => {
    if (scene3d) scene3d.clearMeasure();
  });

  // 上部リボンバー出力クイックボタン群
  bindClick('btn-open-compare', () => openCompareModal());
  bindClick('btn-export-xlsx', () => exportQuantityXlsxFile());
  bindClick('btn-export-dxf', exportAllSheetsDxfFile);
  bindClick('btn-export-sfc', exportSfcAllFile);
  bindClick('btn-export-csv', exportCsvFile);
  bindClick('btn-print-sheet', handleQuickPrint);

  // 中央 A3図面・安定計算書サブツールバー
  for (const b of document.querySelectorAll('[data-sheet-id]')) {
    b.addEventListener('click', () => setActiveSheet(b.dataset.sheetId));
  }
  bindClick(dom.btnSheetZoomOut, () => stepSheetZoom(-0.25));
  bindClick(dom.btnSheetZoomFit, resetSheetZoomFit);
  bindClick(dom.btnSheetZoomIn, () => stepSheetZoom(0.25));
  if (dom.ctrlSheetPalette) {
    dom.ctrlSheetPalette.addEventListener('change', () => {
      setSheetPalette(dom.ctrlSheetPalette.value);
    });
  }
  bindClick(dom.btnSheetPrint, handleQuickPrint);
  bindClick(dom.btnSheetSfc, () => {
    if (state.activeSheet === 'report') {
      exportSfcAllFile();
    } else {
      exportSfcCurrentFile();
    }
  });
  bindClick(dom.btnSheetDxf, exportAllSheetsDxfFile);
  bindClick(dom.btnSheetHtml, exportReportBundleHtmlFile);

  bindSheetStageInteractions();

  // 右ドック「CAD出力」タブ
  bindClick('btn-cad-xlsx', () => exportQuantityXlsxFile());
  bindClick('btn-cad-open-compare', () => openCompareModal());
  bindClick('btn-cad-open-sheet', () => {
    setViewMode('sheet');
    if (window.innerWidth <= 820) {
      setPanels({ left: false, right: false });
    }
  });
  bindClick('btn-cad-print-sheets', printSheetsPdf);
  bindClick('btn-cad-print-bundle', printFullBundlePdf);
  bindClick('btn-cad-save-bundle', exportReportBundleHtmlFile);
  bindClick('btn-cad-sfc-all', exportSfcAllFile);
  bindClick('btn-cad-sfc-current', exportSfcCurrentFile);
  bindClick('btn-cad-dxf-sheets', exportAllSheetsDxfFile);
  bindClick('btn-cad-dxf', exportDxfFile);
  bindClick('btn-cad-csv', exportCsvFile);
  bindClick('btn-cad-png-3d', exportPng3DFile);
  bindClick('btn-cad-png-2d', exportPng2DFile);

  dom.btnToggleLeft.addEventListener('click', () => {
    const nextLeft = !state.panels.left;
    if (window.innerWidth <= 820 && nextLeft && state.panels.right) {
      setPanels({ left: true, right: false });
    } else {
      setPanels({ left: nextLeft });
    }
  });
  dom.btnToggleRight.addEventListener('click', () => {
    const nextRight = !state.panels.right;
    if (window.innerWidth <= 820 && nextRight && state.panels.left) {
      setPanels({ left: false, right: true });
    } else {
      setPanels({ right: nextRight });
    }
  });

  for (const b of document.querySelectorAll('[data-left-tab]')) {
    b.addEventListener('click', () => setLeftTab(b.dataset.leftTab));
  }
  for (const b of document.querySelectorAll('[data-right-tab]')) {
    b.addEventListener('click', () => setRightTab(b.dataset.rightTab));
  }

  for (const b of document.querySelectorAll('[data-2d-view]')) {
    b.addEventListener('click', () => setDrawing2DView(b.dataset['2dView']));
  }

  const STRING_PARAMS = new Set(['envType', 'foundationType']);

  for (const el of document.querySelectorAll('[data-param]')) {
    const evtName = el.tagName === 'SELECT' ? 'change' : 'input';
    el.addEventListener(evtName, () => {
      const key = el.dataset.param;
      const rawVal = el.value;
      const val = STRING_PARAMS.has(key) ? rawVal : Number(rawVal);
      clearRemediationTracking();
      state.params = sanitizeParams({ ...state.params, [key]: val });
      recomputeAndSync(true);
    });
  }

  for (const grp of document.querySelectorAll('[data-seg-param]')) {
    const key = grp.dataset.segParam;
    for (const btn of grp.querySelectorAll('.seg-btn')) {
      btn.addEventListener('click', () => {
        const rawVal = btn.dataset.val;
        const val = STRING_PARAMS.has(key) ? rawVal : Number(rawVal);
        clearRemediationTracking();
        state.params = sanitizeParams({ ...state.params, [key]: val });
        recomputeAndSync(true);
      });
    }
  }

  for (const el of document.querySelectorAll('[data-bool-param]')) {
    el.addEventListener('change', () => {
      const key = el.dataset.boolParam;
      clearRemediationTracking();
      state.params = sanitizeParams({ ...state.params, [key]: Boolean(el.checked) });
      recomputeAndSync(true);
    });
  }

  if (dom.mobileDrawerBackdrop) {
    dom.mobileDrawerBackdrop.addEventListener('click', () => {
      setPanels({ left: false, right: false });
    });
  }

  for (const el of document.querySelectorAll('[data-stab-param]')) {
    el.addEventListener('input', () => {
      const key = el.dataset.stabParam;
      const val = Number(el.value);
      state.stabParams = sanitizeStabilityParams({ ...state.stabParams, [key]: val });
      const valEl = $(`val-stab-${key}`);
      if (valEl) {
        if (key === 'kh' || key === 'waterRatio' || key === 'muBase') {
          valEl.textContent = Number(state.stabParams[key]).toFixed(2);
        } else if (key === 'gammaSoil') {
          valEl.textContent = Number(state.stabParams[key]).toFixed(1);
        } else {
          valEl.textContent = String(state.stabParams[key]);
        }
      }
      scheduleStabilityOnlyUpdate();
    });
  }

  for (const grp of document.querySelectorAll('[data-stab-seg]')) {
    const key = grp.dataset.stabSeg;
    for (const btn of grp.querySelectorAll('.seg-btn')) {
      btn.addEventListener('click', () => {
        setStabilityParams({ [key]: btn.dataset.val });
      });
    }
  }

  if (dom.btnApplyRecRebar) {
    dom.btnApplyRecRebar.addEventListener('click', () => applyRecommendedRebar());
  }
  if (dom.btnApplyRecSeat) {
    dom.btnApplyRecSeat.addEventListener('click', () => applyRecommendedSeat());
  }

  if (dom.statusStabBadge) {
    dom.statusStabBadge.style.cursor = 'pointer';
    dom.statusStabBadge.title = 'クリックで安定計算・断面照査タブを表示';
    dom.statusStabBadge.addEventListener('click', () => {
      setRightTab('stability');
      if (!state.panels.right) setPanels({ right: true });
    });
  }

  dom.ctrlBuildStep.addEventListener('input', () => setBuildStep(dom.ctrlBuildStep.value));
  dom.btnPlayStep.addEventListener('click', toggleStepPlayback);

  for (const b of document.querySelectorAll('[data-clip-axis]')) {
    b.addEventListener('click', () => setClip({ axis: b.dataset.clipAxis, ratio: state.clip.ratio }));
  }
  dom.ctrlClipRatio.addEventListener('input', () => {
    setClip({ axis: state.clip.axis, ratio: Number(dom.ctrlClipRatio.value) / 100 });
  });

  for (const b of document.querySelectorAll('[data-conc-mode]')) {
    b.addEventListener('click', () => setConcreteMode(b.dataset.concMode));
  }

  $('btn-layers-all').addEventListener('click', () => {
    for (const l of LAYER_LIST) {
      state.layerVis[l.id] = true;
      if (scene3d) scene3d.setLayerVisible(l.id, true);
    }
    state.concreteMode = state.lastVisibleConcreteMode || 'xray';
    setConcreteMode(state.concreteMode);
    syncLayerListUI();
    render2DViews();
  });
  $('btn-layers-rebar').addEventListener('click', () => {
    for (const l of LAYER_LIST) {
      const v = l.id !== 'CONCRETE';
      state.layerVis[l.id] = v;
      if (scene3d) scene3d.setLayerVisible(l.id, v);
    }
    setConcreteMode('hidden');
    syncLayerListUI();
    render2DViews();
  });

  dom.btnAutoResolve.addEventListener('click', () => openClashAdvisorModal());
  if (dom.btnRevertRemediation) {
    dom.btnRevertRemediation.addEventListener('click', () => revertLastClashRemediation());
  }
  if (dom.btnAdvisorClose) dom.btnAdvisorClose.addEventListener('click', closeClashAdvisorModal);
  if (dom.btnAdvisorCancel) dom.btnAdvisorCancel.addEventListener('click', closeClashAdvisorModal);
  if (dom.advisorModalBackdrop) dom.advisorModalBackdrop.addEventListener('click', closeClashAdvisorModal);
  dom.btnFocusClashFirst.addEventListener('click', () => {
    if (state.viewMode === 'sheet') {
      setViewMode(state.last3DViewMode || 'split');
    }
    focusClash(0, false);
  });
  dom.hudClashBadge.addEventListener('click', () => {
    if (state.model?.clashes?.length > 0) {
      focusClash(0, false);
      setRightTab('check');
      if (!state.panels.right) setPanels({ right: true });
    }
  });

  dom.btnClearHighlight.addEventListener('click', () => {
    state.hoverHighlightMark = null;
    state.lockedHighlightMark = null;
    syncBarListSelectionUI();
    applyHighlightToViews();
  });

  // 加工帳テーブル領域外へ出た際にホバー残留を確実にクリア
  dom.barlistTbody.addEventListener('mouseleave', () => {
    if (state.hoverHighlightMark) {
      state.hoverHighlightMark = null;
      applyHighlightToViews();
    }
  });

  bindProjectAndWizardEvents();
}

// ============================================================================
// マイ橋台 保存・切替・JSON入出力 & 新規橋台 自動設計ウィザード
// ============================================================================
const PROJECT_STORAGE_KEY = 'abutment_rebar_cad_projects_v1';

function loadSavedProjectsFromStorage() {
  try {
    const raw = window.localStorage.getItem(PROJECT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item === 'object' && item.id && item.name && item.params)
      .slice(0, 30);
  } catch {
    return [];
  }
}

function persistSavedProjects() {
  try {
    window.localStorage.setItem(PROJECT_STORAGE_KEY, JSON.stringify(state.savedProjects));
  } catch {
    // ストレージ制限環境ではメモリ内のみ保持
  }
}

function syncSavedProjectSelectUI() {
  if (!dom.selectSavedProject) return;
  const sel = dom.selectSavedProject;
  const curId = state.savedProjectId || '';
  sel.innerHTML = '';

  const optDef = document.createElement('option');
  optDef.value = '';
  optDef.textContent = state.projectName && !curId
    ? `作成中: ${state.projectName}（未保存）`
    : '（プリセット／未保存モデル）';
  sel.appendChild(optDef);

  for (const proj of state.savedProjects) {
    const opt = document.createElement('option');
    opt.value = proj.id;
    const hVal = proj.params?.tf && proj.params?.Hs && proj.params?.Hp
      ? proj.params.tf + proj.params.Hs + proj.params.Hp
      : 0;
    opt.textContent = `${proj.name} (W=${proj.params?.W || '-'} / H=${hVal || '-'})`;
    sel.appendChild(opt);
  }

  sel.value = curId;
  if (dom.btnDeleteProject) {
    dom.btnDeleteProject.disabled = !curId;
  }
}

function saveCurrentProject(explicitName = null) {
  const existing = state.savedProjectId
    ? state.savedProjects.find((p) => p.id === state.savedProjectId)
    : null;
  const defaultName = explicitName || state.projectName || (existing ? existing.name : `A${state.savedProjects.length + 1}橋台`);
  const cleanName = String(defaultName || '').trim().slice(0, 32) || 'マイ橋台';

  const nowIso = new Date().toISOString();
  const record = {
    id: existing && !explicitName ? existing.id : `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    updatedAt: nowIso,
    params: sanitizeParams(state.params),
    stabParams: sanitizeStabilityParams(state.stabParams),
  };

  const idx = state.savedProjects.findIndex((p) => p.id === record.id);
  if (idx >= 0) {
    state.savedProjects[idx] = record;
  } else {
    state.savedProjects.unshift(record);
  }
  state.savedProjectId = record.id;
  state.projectName = record.name;
  state.presetId = null;
  state._cachedSheets = {};
  state._sheetDirty = true;

  persistSavedProjects();
  syncSavedProjectSelectUI();
  updatePresetButtonsActive();
  if (state.viewMode === 'sheet') {
    renderActiveSheetView();
  }
  return record;
}

function loadSavedProjectById(id) {
  const proj = state.savedProjects.find((p) => p.id === id);
  if (!proj) return false;

  state.savedProjectId = proj.id;
  state.projectName = proj.name;
  state.presetId = null;
  state.params = sanitizeParams(proj.params);
  state.stabParams = sanitizeStabilityParams(proj.stabParams || DEFAULT_STABILITY_PARAMS);
  state.lockedHighlightMark = null;
  state.hoverHighlightMark = null;
  clearRemediationTracking();

  syncStabControlsFromState();
  recomputeAndSync(true);
  if (scene3d && typeof scene3d.setStabilityOverlayVisible === 'function') {
    scene3d.setStabilityOverlayVisible(Boolean(state.stabParams.showLoads3D));
  }
  update3DLegendUI();
  syncSavedProjectSelectUI();
  showToast(`保存済み橋台「${proj.name}」を読み込みました`, 2800);
  return true;
}

function deleteSavedProjectById(id) {
  const idx = state.savedProjects.findIndex((p) => p.id === id);
  if (idx < 0) return false;
  const removed = state.savedProjects[idx];
  state.savedProjects.splice(idx, 1);
  if (state.savedProjectId === id) {
    state.savedProjectId = '';
    state.projectName = '';
    state._cachedSheets = {};
    state._sheetDirty = true;
  }
  persistSavedProjects();
  syncSavedProjectSelectUI();
  if (state.viewMode === 'sheet') renderActiveSheetView();
  showToast(`保存済み橋台「${removed.name}」を削除しました`, 2400);
  return true;
}

function exportCurrentProjectJsonString() {
  const payload = {
    schema: 'abutment-rebar-cad-project-v1',
    exportedAt: new Date().toISOString(),
    name: state.projectName || state.presetId || 'A1橋台',
    params: sanitizeParams(state.params),
    stabParams: sanitizeStabilityParams(state.stabParams),
  };
  return JSON.stringify(payload, null, 2);
}

function importProjectJsonString(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(String(jsonText || ''));
  } catch {
    showToast('JSONファイルの形式が正しくありません', 3200);
    return { ok: false, error: 'INVALID_JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.params) {
    showToast('橋台設計データ（params）が見つかりませんでした', 3200);
    return { ok: false, error: 'MISSING_PARAMS' };
  }
  const name = String(parsed.name || 'インポート橋台').trim().slice(0, 32) || 'インポート橋台';
  clearRemediationTracking();
  state.params = sanitizeParams(parsed.params);
  state.stabParams = sanitizeStabilityParams(parsed.stabParams || DEFAULT_STABILITY_PARAMS);
  state.projectName = name;
  state.savedProjectId = '';
  const saved = saveCurrentProject(name);
  syncStabControlsFromState();
  recomputeAndSync(true);
  update3DLegendUI();
  showToast(`JSONから橋台「${saved.name}」を読み込み・保存しました`, 3200);
  return { ok: true, project: saved };
}

function syncWizardControlsFromSpec() {
  const sp = state.wizardSpec;
  if (dom.wizProjectName) dom.wizProjectName.value = sp.projectName;
  for (const el of document.querySelectorAll('[data-wiz-field]')) {
    const key = el.dataset.wizField;
    if (!(key in sp)) continue;
    if (el.type === 'checkbox') {
      el.checked = Boolean(sp[key]);
    } else {
      el.value = String(sp[key]);
    }
    const valEl = $(`wiz-val-${key}`);
    if (valEl) {
      valEl.textContent =
        key === 'kh' || key === 'waterRatio' ? Number(sp[key]).toFixed(2) : String(sp[key]);
    }
  }
  if (dom.wizCustomLoadsRow) {
    dom.wizCustomLoadsRow.classList.toggle('is-hidden', sp.superstructureType !== 'custom');
  }
}

function updateWizardPreview() {
  const res = autoDesignAbutment(state.wizardSpec);
  state.wizardResult = res;
  const g = res.model.geom;
  const p = res.cadParams;
  const q = res.model.quantities;
  const sN = res.stabNormal;
  const sS = res.stabSeismic;
  const clashCnt = res.model.clashes.length;

  if (dom.wizVerdictPill) {
    dom.wizVerdictPill.className = `status-pill ${res.solvedAll ? 'is-ok' : 'is-warn'}`;
    dom.wizVerdictPill.textContent = res.solvedAll
      ? '全照査 OK・干渉 0件'
      : `最善案作成（干渉 ${clashCnt}件）`;
  }
  if (dom.wizEstStrip) {
    const est = res.estimatedLoads;
    dom.wizEstStrip.textContent =
      `上部工条件：Rd=${formatNum(est.Rd)} kN / Rl=${formatNum(est.Rl)} kN / 胸壁高 Hp=${formatNum(p.Hp)} mm / 支承 ${p.nBearings}基`;
  }
  if (dom.wizSpecGrid) {
    const cards = [
      ['フーチング幅 Bf', `${p.Bf} mm`],
      ['つま先 / かかと', `${p.Btoe} / ${g.Bheel} mm`],
      ['底版厚 tf', `${p.tf} mm`],
      ['竪壁厚 ts / 高 Hs', `${p.ts} / ${p.Hs} mm`],
      ['桁座奥行 / SE', `${g.seatDepth} / ${Math.round(sN.seatCheck.seActualMm)} mm`],
      ['翼壁長 Lw / 純かぶり', `${p.Lw} / c=${p.cover} mm`],
      ['竪壁主筋', `D${p.mainDia}@${p.mainPitch} (${p.mainLayers}段)`],
      ['底版主筋', `D${p.footDia}@${p.footPitch}`],
      ['概算数量', `${q.concreteVolM3.toFixed(1)}m³ / ${q.rebarWeightTon.toFixed(2)}t`],
    ];
    dom.wizSpecGrid.innerHTML = cards
      .map(([k, v]) => `<div class="wiz-spec-card"><span>${k}</span><strong>${v}</strong></div>`)
      .join('');
  }
  if (dom.wizChecksRow) {
    const chips = [
      ['常時安定', sN.stabilityOk],
      ['地震時L1安定', sS.stabilityOk],
      ['桁かかり長 SE', sN.seatOk],
      ['部材断面', sN.sections.ok && (!res.spec.checkSeismic || sS.sections.ok)],
      [`3D干渉 ${clashCnt}件`, clashCnt === 0],
      ['純かぶり・あき', res.model.checks.cover.ok && res.model.checks.spacing.ok],
    ];
    dom.wizChecksRow.innerHTML = chips
      .map(([lbl, ok]) => `<span class="wiz-check-chip ${ok ? 'is-ok' : 'is-ng'}">${lbl}: ${ok ? 'OK' : '要確認'}</span>`)
      .join('');
  }
  if (dom.wizDesignLog) {
    dom.wizDesignLog.innerHTML = res.designLog.map((line) => `<li>${escHtml(line)}</li>`).join('');
  }
}

function setWizardMode(mode) {
  const valid = mode === 'compare' ? 'compare' : 'single';
  state.wizardMode = valid;
  for (const b of document.querySelectorAll('[data-wiz-mode]')) {
    const active = b.dataset.wizMode === valid;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', String(active));
  }
  if (dom.wizSinglePane) dom.wizSinglePane.classList.toggle('is-hidden', valid !== 'single');
  if (dom.wizComparePane) dom.wizComparePane.classList.toggle('is-hidden', valid !== 'compare');
  if (dom.wizModalDialog) dom.wizModalDialog.classList.toggle('is-compare-wide', valid === 'compare');
  if (dom.btnWizCreate) dom.btnWizCreate.classList.toggle('is-hidden', valid === 'compare');
  if (valid === 'compare') {
    updateWizardComparison();
  } else {
    updateWizardPreview();
  }
}

function updateWizardComparison() {
  const comp = compareAbutmentAlternatives(state.wizardSpec);
  state.wizardComparison = comp;
  if (dom.wizCompareSpeed) {
    dom.wizCompareSpeed.textContent = '経済 / 施工性 / 断面余裕';
  }
  if (!dom.wizCompareCards) return;

  dom.wizCompareCards.innerHTML = comp.alternatives.map((alt) => {
    const m = alt.metrics;
    const p = alt.designResult.cadParams;
    const diffStr = alt.id === 'economy'
      ? '基準 (0.0%)'
      : `${m.costDiffPct >= 0 ? '+' : ''}${m.costDiffPct.toFixed(1)}%`;
    const diffCls = alt.id === 'economy' ? 'is-base' : (m.costDiffPct > 0 ? 'is-up' : 'is-base');
    return `
      <div class="alt-card${alt.id === comp.recommendedId ? ' is-selected' : ''}" data-alt-id="${alt.id}">
        <div class="alt-card-head">
          <span class="alt-card-title">${alt.label}</span>
          <span class="alt-badge">${alt.badge}</span>
        </div>
        <div class="alt-cost-box">
          <span class="alt-cost-main">${formatNum(m.totalManYen, 1)}万円</span>
          <span class="alt-cost-diff ${diffCls}">${diffStr}</span>
        </div>
        <div class="alt-kpi-grid">
          <div class="alt-kpi"><span>躯体 Bf / ts / tf</span><strong>${p.Bf}/${p.ts}/${p.tf}</strong></div>
          <div class="alt-kpi"><span>竪壁主筋</span><strong>D${p.mainDia}@${p.mainPitch}(${p.mainLayers}段)</strong></div>
          <div class="alt-kpi"><span>Con / Rebar</span><strong>${m.concreteVolM3.toFixed(1)}m³ / ${m.rebarWeightTon.toFixed(2)}t</strong></div>
          <div class="alt-kpi"><span>最小純あき</span><strong>${m.minClearMm}mm ${m.vibratorOk ? 'OK' : 'NG'}</strong></div>
          <div class="alt-kpi"><span>地震時滑動 Fs</span><strong>${m.fsSeismic.toFixed(2)} / SE${m.seMarginMm >= 0 ? '+' : ''}${m.seMarginMm}</strong></div>
          <div class="alt-kpi"><span>3D干渉 / 判定</span><strong>${m.clashCount}件 / ${m.solvedAll ? '全OK' : '要確認'}</strong></div>
        </div>
        <ul class="alt-bullets">
          ${alt.highlights.map((h) => `<li>${h}</li>`).join('')}
        </ul>
        <button type="button" class="action-btn action-btn-primary alt-adopt-btn" data-adopt-alt="${alt.id}">
          ${alt.shortLabel}を採用して反映
        </button>
      </div>
    `;
  }).join('');

  for (const btn of dom.wizCompareCards.querySelectorAll('[data-adopt-alt]')) {
    btn.addEventListener('click', () => {
      adoptAlternativeById(btn.dataset.adoptAlt);
    });
  }
}

function adoptAlternativeById(altId, saveToList = true) {
  const comp = state.wizardComparison || compareAbutmentAlternatives(state.wizardSpec);
  state.wizardComparison = comp;
  const alt = comp.alternatives.find((a) => a.id === altId) || comp.alternatives[0];
  if (!alt) return null;

  const res = alt.designResult;
  const baseName = (dom.wizProjectName ? dom.wizProjectName.value : state.wizardSpec.projectName) || 'A1橋台';
  const finalName = `${baseName.replace(/（.*?案）$/, '').trim()}（${alt.shortLabel}）`.slice(0, 32);

  state.params = sanitizeParams(res.cadParams);
  state.stabParams = sanitizeStabilityParams({ ...res.stabParams, showLoads3D: true });
  state.projectName = finalName;
  state.savedProjectId = '';
  state.presetId = null;
  state.lockedHighlightMark = null;
  state.hoverHighlightMark = null;
  clearRemediationTracking();

  if (saveToList) {
    saveCurrentProject(finalName);
  } else {
    syncSavedProjectSelectUI();
  }

  closeNewAbutmentWizard();
  syncStabControlsFromState();
  recomputeAndSync(true);
  if (scene3d && typeof scene3d.setStabilityOverlayVisible === 'function') {
    scene3d.setStabilityOverlayVisible(true);
  }
  update3DLegendUI();
  setRightTab('stability');
  if (!state.panels.right && window.innerWidth > 820) setPanels({ right: true });
  if (scene3d && state.viewMode !== 'sheet') {
    scene3d.setCameraPreset('iso', true);
  }
  showToast(`${alt.label}（概算 ${formatNum(alt.metrics.totalManYen, 1)}万円・干渉${alt.metrics.clashCount}件）を採用しました`, 4200);
  return alt;
}

function openNewAbutmentWizard(initialMode = 'single') {
  if (!dom.newAbutmentModal) return;
  const nextNum = state.savedProjects.length + 1;
  state.wizardSpec = sanitizeNewAbutmentSpec({
    ...state.wizardSpec,
    projectName: state.projectName || `A${nextNum}橋台`,
  });
  syncWizardControlsFromSpec();
  setWizardMode(initialMode);
  dom.newAbutmentModal.classList.remove('is-hidden');
}

function openCompareModal() {
  openNewAbutmentWizard('compare');
  return state.wizardComparison;
}

function closeNewAbutmentWizard() {
  if (!dom.newAbutmentModal) return;
  dom.newAbutmentModal.classList.add('is-hidden');
}

function createNewAbutmentFromSpec(rawSpec, saveToList = true) {
  const res = autoDesignAbutment(rawSpec);
  state.params = sanitizeParams(res.cadParams);
  state.stabParams = sanitizeStabilityParams({
    ...res.stabParams,
    showLoads3D: true,
  });
  state.projectName = res.spec.projectName;
  state.savedProjectId = '';
  state.presetId = null;
  state.lockedHighlightMark = null;
  state.hoverHighlightMark = null;
  clearRemediationTracking();

  if (saveToList) {
    saveCurrentProject(res.spec.projectName);
  } else {
    syncSavedProjectSelectUI();
  }

  syncStabControlsFromState();
  recomputeAndSync(true);
  if (scene3d && typeof scene3d.setStabilityOverlayVisible === 'function') {
    scene3d.setStabilityOverlayVisible(true);
  }
  update3DLegendUI();
  setRightTab('stability');
  if (!state.panels.right && window.innerWidth > 820) setPanels({ right: true });
  if (scene3d && state.viewMode !== 'sheet') {
    scene3d.setCameraPreset('iso', true);
  }
  showToast(res.summary, 4200);
  return res;
}

function bindProjectAndWizardEvents() {
  if (dom.btnNewAbutment) {
    dom.btnNewAbutment.addEventListener('click', () => openNewAbutmentWizard());
  }
  if (dom.btnSaveProject) {
    dom.btnSaveProject.addEventListener('click', () => {
      const defName = state.projectName || `A${state.savedProjects.length + 1}橋台`;
      const inputName = window.prompt('保存する橋台名・案件名を入力してください：', defName);
      if (inputName === null) return;
      const saved = saveCurrentProject(inputName.trim() || defName);
      showToast(`「${saved.name}」をブラウザに保存しました`, 2800);
    });
  }
  if (dom.selectSavedProject) {
    dom.selectSavedProject.addEventListener('change', () => {
      const id = dom.selectSavedProject.value;
      if (id) {
        loadSavedProjectById(id);
      } else {
        state.savedProjectId = '';
        if (dom.btnDeleteProject) dom.btnDeleteProject.disabled = true;
      }
    });
  }
  if (dom.btnDeleteProject) {
    dom.btnDeleteProject.addEventListener('click', () => {
      if (!state.savedProjectId) return;
      deleteSavedProjectById(state.savedProjectId);
    });
  }
  if (dom.btnExportJson) {
    dom.btnExportJson.addEventListener('click', () => {
      const str = exportCurrentProjectJsonString();
      const tag = getExportFileTag();
      downloadBlob(str, `abutment_project_${tag}.json`, 'application/json;charset=utf-8');
      showToast('橋台設計データ (.json) を書き出しました');
    });
  }
  if (dom.btnImportJson && dom.inputImportJson) {
    dom.btnImportJson.addEventListener('click', () => {
      dom.inputImportJson.value = '';
      dom.inputImportJson.click();
    });
    dom.inputImportJson.addEventListener('change', async () => {
      const file = dom.inputImportJson.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        importProjectJsonString(text);
      } catch {
        showToast('JSONファイルの読み込みに失敗しました', 3000);
      }
    });
  }

  // ウィザードモーダル操作
  if (dom.btnWizClose) dom.btnWizClose.addEventListener('click', closeNewAbutmentWizard);
  if (dom.btnWizCancel) dom.btnWizCancel.addEventListener('click', closeNewAbutmentWizard);
  if (dom.wizModalBackdrop) dom.wizModalBackdrop.addEventListener('click', closeNewAbutmentWizard);
  for (const b of document.querySelectorAll('[data-wiz-mode]')) {
    b.addEventListener('click', () => setWizardMode(b.dataset.wizMode));
  }
  if (dom.btnWizExportXlsx) {
    dom.btnWizExportXlsx.addEventListener('click', () => {
      const comp = state.wizardComparison || compareAbutmentAlternatives(state.wizardSpec);
      state.wizardComparison = comp;
      const baseAlt = comp.alternatives[0];
      if (!baseAlt) return;
      const res = exportQuantityXlsx(
        baseAlt.designResult.model,
        baseAlt.designResult.activeStab,
        baseAlt.designResult.stabParams,
        {
          projectName: state.wizardSpec.projectName || 'A1橋台',
          comparison: comp,
        }
      );
      if (res && res.bytes) {
        const tag = toAsciiProjectLabel(state.wizardSpec.projectName || 'compare')
          .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'compare';
        downloadBlob(
          res.bytes,
          `abutment_compare3_quantity_${tag}.xlsx`,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        showToast(`3案比較＋数量計算書 Excel (.xlsx / 数式${res.summary?.formulaCount ?? 0}件) を出力しました`, 4000);
      }
    });
  }
  if (dom.btnWizReset) {
    dom.btnWizReset.addEventListener('click', () => {
      state.wizardSpec = { ...DEFAULT_NEW_ABUTMENT_SPEC, projectName: `A${state.savedProjects.length + 1}橋台` };
      syncWizardControlsFromSpec();
      if (state.wizardMode === 'compare') updateWizardComparison();
      else updateWizardPreview();
    });
  }
  if (dom.btnWizCreate) {
    dom.btnWizCreate.addEventListener('click', () => {
      const spec = sanitizeNewAbutmentSpec({
        ...state.wizardSpec,
        projectName: dom.wizProjectName ? dom.wizProjectName.value : state.wizardSpec.projectName,
      });
      closeNewAbutmentWizard();
      createNewAbutmentFromSpec(spec, true);
    });
  }
  if (dom.wizProjectName) {
    dom.wizProjectName.addEventListener('input', () => {
      state.wizardSpec = sanitizeNewAbutmentSpec({
        ...state.wizardSpec,
        projectName: dom.wizProjectName.value,
      });
    });
  }
  for (const el of document.querySelectorAll('[data-wiz-field]')) {
    const evtName = el.type === 'range' || el.type === 'number' ? 'input' : 'change';
    el.addEventListener(evtName, () => {
      const key = el.dataset.wizField;
      const val =
        el.type === 'checkbox'
          ? el.checked
          : el.type === 'range' || el.type === 'number'
            ? Number(el.value)
            : el.value;
      state.wizardSpec = sanitizeNewAbutmentSpec({ ...state.wizardSpec, [key]: val });
      syncWizardControlsFromSpec();
      if (state.wizardMode === 'compare') updateWizardComparison();
      else updateWizardPreview();
    });
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (dom.clashAdvisorModal && !dom.clashAdvisorModal.classList.contains('is-hidden')) {
        closeClashAdvisorModal();
      } else if (dom.newAbutmentModal && !dom.newAbutmentModal.classList.contains('is-hidden')) {
        closeNewAbutmentWizard();
      }
    }
  });
}

// ============================================================================
// 初期化＆3Dループ起動
// ============================================================================
function init() {
  state.savedProjects = loadSavedProjectsFromStorage();
  syncSavedProjectSelectUI();
  buildPresetButtons();
  buildLayerListUI();
  update3DLegendUI();
  bindEvents();

  setPanels(state.panels);
  setViewMode(state.viewMode);
  setDrawing2DView(state.drawing2DView);
  setCanvasTheme(state.canvasTheme);

  scene3d = new AbutmentCadScene3D(dom.host3d, {
    onHoverBar(bar, worldPointMm) {
      state.hoveredBar = bar || null;
      if (worldPointMm) {
        dom.statusCoord.textContent = `座標 X:${worldPointMm[0]}  Y:${worldPointMm[1]}  Z:${worldPointMm[2]} [mm]`;
      } else {
        dom.statusCoord.textContent = '座標 X: —  Y: —  Z: — [mm]';
      }
      if (bar) {
        const diaTxt = bar.isAnchor ? `M${bar.dia}` : `D${bar.dia}`;
        dom.hudHoverBar.classList.remove('is-hidden');
        dom.hudHoverMark.textContent = bar.mark;
        dom.hudHoverDesc.textContent = `${bar.name} ${diaTxt}・L=${formatNum(Math.round(bar.lengthMm || 0))}mm`;
        dom.statusHoverBar.textContent = `鉄筋: ${bar.mark} ${bar.name} (${diaTxt})`;
      } else {
        dom.hudHoverBar.classList.add('is-hidden');
        dom.statusHoverBar.textContent = '鉄筋: —';
      }
    },
    onSelectBar(bar) {
      state.hoverHighlightMark = null;
      state.lockedHighlightMark = bar ? bar.mark : null;
      syncBarListSelectionUI();
      applyHighlightToViews();
    },
    onMeasureUpdate(ms) {
      updateMeasureUI(ms);
    },
    onClashClick(index) {
      setRightTab('check');
      if (state.model?.clashes?.[index]) {
        const cl = state.model.clashes[index];
        showToast(`干渉 ${cl.id}: ${cl.message || ''}`);
      }
    },
  });

  // ユーザーが 3D カメラを手動操作したら自動再フィットを無効化
  if (scene3d.controls) {
    scene3d.controls.addEventListener('start', () => {
      state.userHasMovedCamera = true;
    });
  }

  applyAllLayersTo3DInitial();
  recomputeAndSync(true);
  setBuildStep(state.buildStep);
  setClip(state.clip);

  const ro = new ResizeObserver(() => {
    handleResize(false);
    updateStatusBarUI();
  });
  for (const el of [
    dom.viewport,
    dom.host3d,
    dom.canvas2dMain,
    dom.canvasQuadSection,
    dom.canvasQuadFront,
    dom.canvasQuadPlan,
    dom.sheetSvgStage,
  ]) {
    if (el) ro.observe(el);
  }
  window.addEventListener('resize', () => {
    handleResize(false);
    updateStatusBarUI();
    syncMobileBackdropUI();
  });

  const loop = () => {
    rafId = requestAnimationFrame(loop);
    if (scene3d && state.viewMode !== 'sheet') scene3d.render();
  };
  loop();

  state.ready = true;
}

// ============================================================================
// テスト・自動化向けグローバル API
// ============================================================================
window.__cadApi = {
  isReady() {
    return Boolean(state.ready && state.model && scene3d);
  },
  getState() {
    return {
      ready: state.ready,
      presetId: state.presetId,
      projectName: state.projectName,
      savedProjectId: state.savedProjectId,
      savedProjectCount: state.savedProjects.length,
      params: { ...state.params },
      stabParams: { ...state.stabParams },
      stabilityOk: Boolean(state.stability?.overallStabilityOk),
      seatOk: Boolean(state.stability?.seatCheck?.ok),
      viewMode: state.viewMode,
      activeSheet: state.activeSheet,
      sheetPalette: state.sheetPalette,
      sheetZoom: state.sheetZoom,
      sheetDirty: state._sheetDirty,
      drawing2DView: state.drawing2DView,
      canvasTheme: state.canvasTheme,
      colorMode: state.colorMode,
      concreteMode: state.concreteMode,
      buildStep: state.buildStep,
      clip: { ...state.clip },
      layerVis: { ...state.layerVis },
      leftTab: state.leftTab,
      rightTab: state.rightTab,
      panels: { ...state.panels },
      measureMode: state.measureMode,
      highlightMark: getEffectiveHighlightMark(),
      camera: scene3d ? scene3d.getCamera() : null,
      checks: state.model?.checks || null,
      quantities: state.model?.quantities || null,
      clashCount: state.model?.clashes?.length || 0,
      clashes: state.model?.clashes || [],
      barCount: state.model?.bars?.length || 0,
      barListCount: state.model?.barList?.length || 0,
    };
  },
  setPreset(id) {
    setPreset(id);
    return this.getState();
  },
  setParams(partial) {
    setParams(partial);
    return this.getState();
  },
  setStabilityParams(patch) {
    setStabilityParams(patch);
    return this.getStability();
  },
  getStability() {
    return state.stability;
  },
  applyRecommendedRebar() {
    return applyRecommendedRebar();
  },
  applyRecommendedSeat() {
    return applyRecommendedSeat();
  },
  openNewWizard() {
    openNewAbutmentWizard();
    return state.wizardResult;
  },
  closeNewWizard() {
    closeNewAbutmentWizard();
  },
  createNewAbutment(spec, saveToList = true) {
    return createNewAbutmentFromSpec(spec, saveToList);
  },
  getSavedProjects() {
    return state.savedProjects.map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt }));
  },
  loadSavedProject(id) {
    return loadSavedProjectById(id);
  },
  deleteSavedProject(id) {
    return deleteSavedProjectById(id);
  },
  exportProjectJson() {
    return exportCurrentProjectJsonString();
  },
  importProjectJson(str) {
    return importProjectJsonString(str);
  },
  setLoadsVisible(flag) {
    setLoadsVisible(flag);
    return this.getState();
  },
  setViewMode(mode) {
    setViewMode(mode);
    handleResize(true);
    return this.getState();
  },
  setActiveSheet(sheetId) {
    setActiveSheet(sheetId);
    return this.getState();
  },
  setSheetPalette(palette) {
    setSheetPalette(palette);
    return this.getState();
  },
  getSheetSvgInfo() {
    const isReport = state.activeSheet === 'report';
    const svgEl =
      !isReport && dom.sheetPaperFrame
        ? dom.sheetPaperFrame.querySelector('svg.cad-sheet-svg')
        : null;
    const reportEl = dom.sheetReportHost
      ? dom.sheetReportHost.querySelector('.calc-report-doc')
      : null;
    const sheetScene = !isReport && state.model ? getComposedSheet(state.activeSheet) : null;
    const svgStr = svgEl
      ? svgEl.outerHTML
      : sheetScene
        ? renderSheetToSvgString(sheetScene, { palette: state.sheetPalette })
        : '';
    return {
      viewMode: state.viewMode,
      activeSheet: state.activeSheet,
      palette: state.sheetPalette,
      zoom: state.sheetZoom,
      panX: state.sheetPanX,
      panY: state.sheetPanY,
      isReport,
      renderedInDom: isReport ? Boolean(reportEl) : Boolean(svgEl),
      viewBox: svgEl ? svgEl.getAttribute('viewBox') : isReport ? null : '0 0 420 297',
      svgLength: svgStr.length,
      entityCount: sheetScene ? sheetScene.entities.length : 0,
      svgElementCount: svgEl
        ? svgEl.querySelectorAll('line, polyline, polygon, circle, path, text, rect').length
        : 0,
      lineCount: svgEl ? svgEl.querySelectorAll('line, polyline, path').length : 0,
      textCount: svgEl ? svgEl.querySelectorAll('text').length : 0,
      reportHtmlLength: reportEl ? reportEl.outerHTML.length : 0,
      reportSectionCount: reportEl ? reportEl.querySelectorAll('.cr-sec').length : 0,
    };
  },
  exportSfcCurrent(options = {}) {
    if (options && options.download) {
      return exportSfcCurrentFile();
    }
    return generateSfcCurrentString();
  },
  exportSfcAll(options = {}) {
    if (options && options.download) {
      return exportSfcAllFile();
    }
    return generateSfcAllString();
  },
  exportDxfAllSheets(options = {}) {
    if (options && options.download) {
      return exportAllSheetsDxfFile();
    }
    return generateAllSheetsDxfString();
  },
  exportReportBundleHtml(options = {}) {
    if (options && options.download) {
      return exportReportBundleHtmlFile();
    }
    return generateReportBundleHtmlString();
  },
  setDrawing2DView(view) {
    setDrawing2DView(view);
    return this.getState();
  },
  setCanvasTheme(theme) {
    setCanvasTheme(theme);
    return this.getState();
  },
  setColorMode(mode) {
    setColorMode(mode);
    return this.getState();
  },
  setConcreteMode(mode) {
    setConcreteMode(mode);
    return this.getState();
  },
  setConcretePourElevation(yMm = null, options = {}) {
    if (scene3d) {
      scene3d.setConcretePourElevation(yMm, options);
      scene3d.render(0);
    }
    return this.getState();
  },
  setBuildStep(step) {
    setBuildStep(step);
    return this.getState();
  },
  setClip(clipObj) {
    setClip(clipObj);
    return this.getState();
  },
  setLayerVisible(layerId, visible) {
    setLayerVisible(layerId, visible);
    return this.getState();
  },
  setHighlightMark(markOrNull) {
    setHighlightMark(markOrNull);
    return this.getState();
  },
  setCameraPreset(name, instant = true) {
    setCameraPreset(name, instant);
    return scene3d ? scene3d.getCamera() : null;
  },
  setCamera(pos, tgt) {
    setCamera(pos, tgt);
    return scene3d ? scene3d.getCamera() : null;
  },
  setRightTab(tab) {
    setRightTab(tab);
    return this.getState();
  },
  setLeftTab(tab) {
    setLeftTab(tab);
    return this.getState();
  },
  setPanels(partial) {
    setPanels(partial);
    handleResize(true);
    return this.getState();
  },
  autoResolveClashes() {
    return autoResolveClashes();
  },
  safeAutoResolveClashes() {
    return autoResolveClashes();
  },
  analyzeClashRemediation() {
    return analyzeClashRemediationOptions(state.params, state.stabParams);
  },
  openClashAdvisorModal() {
    return openClashAdvisorModal();
  },
  closeClashAdvisorModal() {
    closeClashAdvisorModal();
  },
  applyClashRemediationOption(optionId) {
    return applyClashRemediationOption(optionId);
  },
  revertLastClashRemediation() {
    return revertLastClashRemediation();
  },
  compareAlternatives(rawSpec) {
    const spec = rawSpec ? sanitizeNewAbutmentSpec(rawSpec) : buildCurrentSpecForComparison();
    return compareAbutmentAlternatives(spec);
  },
  openCompareModal() {
    return openCompareModal();
  },
  adoptAlternative(altId, saveToList = true) {
    return adoptAlternativeById(altId, saveToList);
  },
  exportQuantityXlsx(options = {}) {
    if (options && options.download) {
      return exportQuantityXlsxFile(options.comparison || null);
    }
    return generateQuantityXlsxResult(options?.comparison || null);
  },
  estimateDirectCost() {
    return state.model ? estimateDirectCost(state.model) : null;
  },
  focusClash(index = 0, instant = true) {
    focusClash(index, instant);
    return scene3d ? scene3d.getCamera() : null;
  },
  setMeasureMode(enabled) {
    setMeasureMode(enabled);
    return this.getState();
  },
  generateDxfString() {
    return generateDxfString();
  },
  generateCsvString() {
    return generateCsvString();
  },
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
