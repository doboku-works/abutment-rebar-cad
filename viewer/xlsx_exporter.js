// ============================================================================
// ABUTMENT REBAR CAD — 計算式入り Excel 数量計算書・3案比較ブック エクスポータ
// (viewer/xlsx_exporter.js)
// ----------------------------------------------------------------------------
// ・外部CDN・npmパッケージ依存ゼロの純粋 ES Module（ブラウザ＆Node.js 両対応）。
// ・OOXML (SpreadsheetML) 準拠の 4 シート構成 .xlsx を純 JS (ZIP STORE + CRC32)
//   で生成し、すべての集計・求積・単価計算・SUMIF・シート間参照を生数式 (<f>)
//   と計算済みキャッシュ値 (<v>) の両付きで出力する。
// ・本出力は個人の学習・概略検討用の参考数量計算書であり、実務設計・積算の
//   最終根拠には使用できません。
// ============================================================================

/** 概算直接工事費 デフォルト単価（目安値） */
export const DEFAULT_UNIT_RATES = Object.freeze({
  concretePerM3: 24000,   // 円/m³
  rebarPerTon: 215000,    // 円/t
  formworkPerM2: 9500,    // 円/m²
  bearingPerUnit: 850000, // 円/基
  pilePerMByDia: Object.freeze({
    800: 65000,
    1000: 85000,
    1200: 110000,
  }),
});

/** 全シート共通の誠実注記 */
const DISCLAIMER_TEXT =
  '※本計算書は個人の学習・概略検討用の参考数量計算書であり、概算単価は目安値です。実務設計・積算の最終根拠には使用しないでください。';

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
  BENT: '曲げ加工筋',
  HOOK: 'フック付',
  SPIRAL: '帯・らせん筋',
});

/** 呼び径標準一覧（昇順）と単位質量 [kg/m] */
const STANDARD_REBAR_DIAS = Object.freeze([
  { dia: 13, label: 'D13', unitWeight: 0.995 },
  { dia: 16, label: 'D16', unitWeight: 1.56 },
  { dia: 19, label: 'D19', unitWeight: 2.25 },
  { dia: 22, label: 'D22', unitWeight: 3.04 },
  { dia: 25, label: 'D25', unitWeight: 3.98 },
  { dia: 29, label: 'D29', unitWeight: 5.04 },
  { dia: 32, label: 'D32', unitWeight: 6.23 },
]);

const SHEET_NAMES = Object.freeze([
  '数量総括・概算工費',
  'コンクリート求積',
  '鉄筋明細表',
  '3案比較表',
]);

// ============================================================================
// 数値・文字列ユーティリティ
// ============================================================================

function toNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** Excel の ROUND(x, digits) 準拠の四捨五入（0から遠い方へ丸め・2進誤差補正付） */
function excelRound(v, digits = 0) {
  const n = toNum(v, 0);
  if (n === 0) return 0;
  const factor = Math.pow(10, digits);
  const rounded = Math.floor(Math.abs(n) * factor + 0.5 + 1e-11) / factor;
  return rounded === 0 ? 0 : (n < 0 ? -rounded : rounded);
}

function round0(v) {
  return excelRound(v, 0);
}

function round1(v) {
  return excelRound(v, 1);
}

function round2(v) {
  return excelRound(v, 2);
}

function round3(v) {
  return excelRound(v, 3);
}

/** XML 1.0 禁止制御文字を除去し 5 文字を厳密エスケープ */
function xmlEsc(raw) {
  return String(raw ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** 1-based 列番号 -> Excel 列記号 (1='A', 27='AA') */
function colToLetter(col) {
  let n = col;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** セル参照文字列生成 (1-based) */
function cellRef(row, col, absCol = false, absRow = false) {
  return `${absCol ? '$' : ''}${colToLetter(col)}${absRow ? '$' : ''}${row}`;
}

/** シート名クォート（数式用） */
function quoteSheet(sheetName) {
  return `'${String(sheetName).replace(/'/g, "''")}'`;
}

/** 日付文字列 YYYY-MM-DD */
function formatDate(rawDate) {
  if (typeof rawDate === 'string' && rawDate.trim().length > 0) {
    return rawDate.trim();
  }
  const d = rawDate instanceof Date && !Number.isNaN(rawDate.getTime()) ? rawDate : new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** ファイル名に使えない文字を安全置換 */
function sanitizeFilenamePart(raw, fallback = 'A1橋台') {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1F]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 40);
  return cleaned || fallback;
}

/** 形状ラベルを日本語化 */
function shapeLabelJa(shapeType) {
  const s = String(shapeType || '');
  if (!s) return '-';
  if (SHAPE_JA[s]) return SHAPE_JA[s];
  return s
    .split('/')
    .map((part) => SHAPE_JA[part] || part)
    .join(' / ');
}

/** 単価オプションのマージと正規化 */
function resolveUnitRates(options = {}) {
  const compRates = options?.comparison?.unitRates || {};
  const optRates = options?.unitRates || {};
  const pileMap = {
    ...DEFAULT_UNIT_RATES.pilePerMByDia,
    ...(compRates.pilePerMByDia || {}),
    ...(optRates.pilePerMByDia || {}),
  };
  return {
    concretePerM3: Math.max(0, round0(optRates.concretePerM3 ?? compRates.concretePerM3 ?? DEFAULT_UNIT_RATES.concretePerM3)),
    rebarPerTon: Math.max(0, round0(optRates.rebarPerTon ?? compRates.rebarPerTon ?? DEFAULT_UNIT_RATES.rebarPerTon)),
    formworkPerM2: Math.max(0, round0(optRates.formworkPerM2 ?? compRates.formworkPerM2 ?? DEFAULT_UNIT_RATES.formworkPerM2)),
    bearingPerUnit: Math.max(0, round0(optRates.bearingPerUnit ?? compRates.bearingPerUnit ?? DEFAULT_UNIT_RATES.bearingPerUnit)),
    pilePerMByDia: pileMap,
  };
}

function getPileRatePerM(unitRates, pileDia) {
  const d = round0(pileDia || 1000);
  const map = unitRates.pilePerMByDia || DEFAULT_UNIT_RATES.pilePerMByDia;
  if (Number.isFinite(Number(map[d]))) return round0(map[d]);
  if (d <= 850) return round0(map[800] ?? 65000);
  if (d >= 1150) return round0(map[1200] ?? 110000);
  return round0(map[1000] ?? 85000);
}

/** モデルから杭基礎情報を安全に抽出 */
function extractPileInfo(model) {
  const p = model?.params || {};
  const g = model?.geom || {};
  const q = model?.quantities || {};
  const pilesArr = Array.isArray(g.piles) ? g.piles : [];
  const isPile =
    p.foundationType === 'pile' ||
    pilesArr.length > 0 ||
    toNum(q.pileCount, 0) > 0;

  if (!isPile) {
    return {
      isPile: false,
      pileDia: round0(p.pileDia || 1000),
      pileRowsX: 0,
      pileColsZ: 0,
      pileCount: 0,
      pileDesignLenM: 0,
      pileTotalLenM: 0,
      pileVolM3: 0,
    };
  }

  const pileDia = round0(pilesArr[0]?.dia ?? p.pileDia ?? 1000);
  const pileRowsX = Math.max(1, round0(p.pileRowsX ?? 2));
  const pileColsZ = Math.max(1, round0(p.pileColsZ ?? 4));
  const pileCount = pilesArr.length > 0
    ? pilesArr.length
    : (toNum(q.pileCount, 0) > 0 ? round0(q.pileCount) : pileRowsX * pileColsZ);
  const pileDesignLenM = toNum(
    p.pileDesignLenM,
    toNum(q.pileTotalLenM, 0) > 0 && pileCount > 0 ? q.pileTotalLenM / pileCount : 12
  );
  const pileTotalLenM = round2(pileCount * pileDesignLenM);
  const pileLenMm = round0(pileDesignLenM * 1000);
  const pileVolM3 = round3(
    (Math.PI * Math.pow(pileDia / 2, 2) * pileLenMm * pileCount) / 1e9
  );

  return {
    isPile: true,
    pileDia,
    pileRowsX,
    pileColsZ,
    pileCount,
    pileDesignLenM: round2(pileDesignLenM),
    pileTotalLenM,
    pileVolM3,
  };
}

/** モデルから躯体コンクリート・型枠求積の個別明細を算出 */
function extractConcreteBreakdown(model) {
  const p = model?.params || {};
  const g = model?.geom || {};

  const W = toNum(g.W ?? p.W, 8000);
  const Bf = toNum(g.Bf ?? p.Bf, 4500);
  const tf = toNum(g.tf ?? p.tf, 1100);
  const ts = toNum(g.ts ?? p.ts, 1550);
  const Hs = toNum(g.Hs ?? p.Hs, 3800);
  const tp = toNum(g.tp ?? p.tp, 500);
  const Hp = toNum(g.Hp ?? p.Hp, 1600);
  const H = toNum(g.H, tf + Hs + Hp);
  const Lw = toNum(g.Lw ?? p.Lw, 0);
  const tw = toNum(g.tw ?? p.tw, 450);
  const haunchSize = toNum(g.haunchSize, 80);
  const backHaunchSize = toNum(g.backHaunchSize, 0);

  const yWingTipBot = toNum(g.yWingTipBot, H - 400);
  const yWingRootBot = toNum(
    g.yWingRootBot,
    Math.round(Math.max(tf + 200, Math.min(tf + Hs - 400, H - Math.max(2200, Lw * 1.35))) / 50) * 50
  );
  const hWingRoot = Math.max(0, round1(H - yWingRootBot));
  const hWingTip = Math.max(0, round1(H - yWingTipBot));
  const hWingAvg = round1((hWingRoot + hWingTip) * 0.5);

  const pedestals = Array.isArray(g.pedestals) ? g.pedestals : [];
  const nBearings = pedestals.length > 0 ? pedestals.length : round0(p.nBearings ?? 2);
  const pedLenX = toNum(pedestals[0]?.lenX ?? g.pedLenX, 700);
  const pedWidZ = toNum(pedestals[0]?.widZ ?? g.pedWidZ, 900);
  const Hped = toNum(pedestals[0]?.h ?? g.Hped, 250);

  const items = [];

  // 1. フーチング（底版）
  items.push({
    no: 1,
    name: 'フーチング（底版）',
    bMm: Bf,
    hMm: tf,
    lMm: W,
    n: 1,
    volFormulaFn: (r) => `ROUND(C${r}*D${r}*E${r}*F${r}/1000000000,3)`,
    volVal: round3((Bf * tf * W * 1) / 1e9),
    formFormulaFn: (r) => `ROUND(2*(C${r}+E${r})*D${r}*F${r}/1000000,2)`,
    formVal: round2((2 * (Bf + W) * tf * 1) / 1e6),
    note: '直方体：B=Bf, H=tf, L=W｜型枠：外周4側面',
  });

  // 2. 竪壁（躯体壁）
  items.push({
    no: 2,
    name: '竪壁（躯体壁）',
    bMm: ts,
    hMm: Hs,
    lMm: W,
    n: 1,
    volFormulaFn: (r) => `ROUND(C${r}*D${r}*E${r}*F${r}/1000000000,3)`,
    volVal: round3((ts * Hs * W * 1) / 1e9),
    formFormulaFn: (r) => `ROUND(2*(C${r}+E${r})*D${r}*F${r}/1000000,2)`,
    formVal: round2((2 * (ts + W) * Hs * 1) / 1e6),
    note: '直方体：B=ts, H=Hs, L=W｜型枠：前後面＋両側面',
  });

  // 3. 胸壁（パラペット本体）
  items.push({
    no: 3,
    name: '胸壁（パラペット本体）',
    bMm: tp,
    hMm: Hp,
    lMm: W,
    n: 1,
    volFormulaFn: (r) => `ROUND(C${r}*D${r}*E${r}*F${r}/1000000000,3)`,
    volVal: round3((tp * Hp * W * 1) / 1e9),
    formFormulaFn: (r) => `ROUND(2*(C${r}+E${r})*D${r}*F${r}/1000000,2)`,
    formVal: round2((2 * (tp + W) * Hp * 1) / 1e6),
    note: '直方体：B=tp, H=Hp, L=W｜型枠：前後面＋両側面',
  });

  // 4. 胸壁桁座ハンチ（三角柱）
  items.push({
    no: 4,
    name: '胸壁桁座ハンチ（入隅三角柱）',
    bMm: haunchSize,
    hMm: haunchSize,
    lMm: W,
    n: haunchSize > 0 ? 1 : 0,
    volFormulaFn: (r) => `ROUND(0.5*C${r}*D${r}*E${r}*F${r}/1000000000,3)`,
    volVal: round3((0.5 * haunchSize * haunchSize * W * (haunchSize > 0 ? 1 : 0)) / 1e9),
    formFormulaFn: null,
    formVal: 0,
    note: `三角柱 0.5×${haunchSize}×${haunchSize}×W｜型枠は胸壁に含む`,
  });

  // 背面ハンチが存在する場合のみ自動追加
  if (backHaunchSize > 0) {
    items.push({
      no: items.length + 1,
      name: '竪壁背面ハンチ（三角柱）',
      bMm: backHaunchSize,
      hMm: backHaunchSize,
      lMm: W,
      n: 1,
      volFormulaFn: (r) => `ROUND(0.5*C${r}*D${r}*E${r}*F${r}/1000000000,3)`,
      volVal: round3((0.5 * backHaunchSize * backHaunchSize * W) / 1e9),
      formFormulaFn: null,
      formVal: 0,
      note: `三角柱 0.5×${backHaunchSize}×${backHaunchSize}×W`,
    });
  }

  // 5. 翼壁（左右片持ちウイング・台形断面）
  const hasWing = Lw > 0;
  const wingSlopeLen = hasWing ? Math.hypot(Lw, hWingRoot - hWingTip) : 0;
  const wingFormVal = hasWing
    ? round2(((2 * hWingAvg * Lw + tw * hWingTip + tw * wingSlopeLen) * 2) / 1e6)
    : 0;
  const wingVolVal = hasWing ? round3((tw * hWingAvg * Lw * 2) / 1e9) : 0;

  items.push({
    no: items.length + 1,
    name: '翼壁（左右片持ちウイング）',
    bMm: tw,
    hMm: hasWing ? hWingAvg : 0,
    hFormula: hasWing ? `(${hWingRoot}+${hWingTip})/2` : null,
    lMm: Lw,
    n: hasWing ? 2 : 0,
    volFormulaFn: (r) => `ROUND(C${r}*D${r}*E${r}*F${r}/1000000000,3)`,
    volVal: wingVolVal,
    formFormulaFn: hasWing
      ? (r) =>
          `ROUND((2*D${r}*E${r}+C${r}*${hWingTip}+C${r}*SQRT(POWER(E${r},2)+POWER(${round1(hWingRoot - hWingTip)},2)))*F${r}/1000000,2)`
      : null,
    formVal: wingFormVal,
    note: hasWing
      ? `左右2枚・台形平均高=(根元${hWingRoot}+先端${hWingTip})/2｜型枠：内外側面+先端+斜め底面`
      : '翼壁なし（Lw=0mm）',
  });

  // 6. 支承台座（ペデスタル）
  items.push({
    no: items.length + 1,
    name: '支承台座（ペデスタル）',
    bMm: pedLenX,
    hMm: Hped,
    lMm: pedWidZ,
    n: nBearings,
    volFormulaFn: (r) => `ROUND(C${r}*D${r}*E${r}*F${r}/1000000000,3)`,
    volVal: round3((pedLenX * Hped * pedWidZ * nBearings) / 1e9),
    formFormulaFn: (r) => `ROUND(2*(C${r}+E${r})*D${r}*F${r}/1000000,2)`,
    formVal: round2((2 * (pedLenX + pedWidZ) * Hped * nBearings) / 1e6),
    note: `直方体：${pedLenX}×${pedWidZ}×H${Hped}×${nBearings}基｜型枠：外周4側面`,
  });

  const totalVolM3 = round3(items.reduce((s, it) => s + it.volVal, 0));
  const totalFormM2 = round2(items.reduce((s, it) => s + it.formVal, 0));

  return {
    items,
    totalVolM3,
    totalFormM2,
    nBearings,
  };
}

// ============================================================================
// UTF-8 エンコーダ & 純 JS ZIP (STORE) パッケージャ
// ============================================================================

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function encodeUtf8(str) {
  if (utf8Encoder) {
    return utf8Encoder.encode(str);
  }
  // フォールバック純JS UTF-8 エンコーダ
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    let cp = str.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = ((cp - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    }
  }
  return new Uint8Array(bytes);
}

/** IEEE 802.3 CRC-32 ルックアップテーブル */
const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function getDosDateTime(date = new Date()) {
  const y = Math.min(2107, Math.max(1980, date.getFullYear()));
  const dosDate = ((y - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  return { dosDate, dosTime };
}

/**
 * 標準 ZIP (STORE 無圧縮・UTF-8 フラグ 0x0800・CRC-32 準拠) を構築する。
 * @param {Array<{ name: string, content: string | Uint8Array }>} files
 * @returns {Uint8Array}
 */
function buildZipStore(files, timestampDate = new Date()) {
  const { dosDate, dosTime } = getDosDateTime(timestampDate);
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encodeUtf8(file.name);
    const dataBytes = typeof file.content === 'string' ? encodeUtf8(file.content) : file.content;
    const crc = crc32(dataBytes);
    const size = dataBytes.length >>> 0;
    const nameLen = nameBytes.length;

    // Local File Header (30 + nameLen)
    const lfh = new Uint8Array(30 + nameLen);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true);         // version needed (2.0)
    lv.setUint16(6, 0x0800, true);     // UTF-8 filename flag
    lv.setUint16(8, 0, true);          // method: STORE
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameLen, true);
    lv.setUint16(28, 0, true);         // extra length
    lfh.set(nameBytes, 30);

    localChunks.push(lfh, dataBytes);

    // Central Directory File Header (46 + nameLen)
    const cdh = new Uint8Array(46 + nameLen);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true); // signature
    cv.setUint16(4, 20, true);         // version made by
    cv.setUint16(6, 20, true);         // version needed
    cv.setUint16(8, 0x0800, true);     // UTF-8 filename flag
    cv.setUint16(10, 0, true);         // method: STORE
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameLen, true);
    cv.setUint16(30, 0, true);         // extra length
    cv.setUint16(32, 0, true);         // comment length
    cv.setUint16(34, 0, true);         // disk number start
    cv.setUint16(36, 0, true);         // internal file attributes
    cv.setUint32(38, 0, true);         // external file attributes
    cv.setUint32(42, offset >>> 0, true); // relative offset of local header
    cdh.set(nameBytes, 46);

    centralChunks.push(cdh);
    offset += lfh.length + dataBytes.length;
  }

  let cdSize = 0;
  for (const c of centralChunks) cdSize += c.length;

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize >>> 0, true);
  ev.setUint32(16, offset >>> 0, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const chunk of localChunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  for (const chunk of centralChunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  out.set(eocd, pos);
  return out;
}

// ============================================================================
// OOXML 共有文字列テーブル (xl/sharedStrings.xml)
// ============================================================================

class SharedStringsTable {
  constructor() {
    this.map = new Map();
    this.list = [];
    this.totalCount = 0;
  }

  add(raw) {
    const s = String(raw ?? '');
    this.totalCount += 1;
    if (this.map.has(s)) {
      return this.map.get(s);
    }
    const idx = this.list.length;
    this.map.set(s, idx);
    this.list.push(s);
    return idx;
  }

  toXml() {
    const items = this.list
      .map((s) => {
        const escaped = xmlEsc(s);
        const needsPreserve = /^\s|\s$|\r|\n/.test(s);
        return needsPreserve
          ? `<si><t xml:space="preserve">${escaped}</t></si>`
          : `<si><t>${escaped}</t></si>`;
      })
      .join('');
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${this.totalCount}" uniqueCount="${this.list.length}">` +
      items +
      `</sst>`
    );
  }
}

// ============================================================================
// OOXML スタイル定義 (xl/styles.xml)
// ============================================================================

/** スタイルID定数（cellXfs の 0-based インデックスと完全一致） */
const ST = Object.freeze({
  DEFAULT: 0,       // 標準
  TITLE: 1,         // タイトルバナー（濃紺・白太字14pt）
  SUBTITLE: 2,      // サブタイトル（淡灰・濃灰9.5pt）
  SECTION: 3,       // セクション見出し（淡青・太字10.5pt）
  TH: 4,            // テーブルヘッダ中央（濃紺・白太字）
  TH_LEFT: 5,       // テーブルヘッダ左寄せ
  TH_RIGHT: 6,      // テーブルヘッダ右寄せ
  LABEL: 7,         // 項目ラベル（淡灰・太字・細枠）
  TEXT: 8,          // 本文左寄せ（細枠）
  TEXT_C: 9,        // 本文中央（細枠）
  TEXT_WRAP: 10,    // 本文左寄せ折返し（細枠）
  TEXT_ZEBRA: 11,   // ゼブラ行左寄せ（極淡灰・細枠）
  INT: 12,          // 整数 #,##0
  DEC1: 13,         // 小数1桁 #,##0.0
  DEC2: 14,         // 小数2桁 #,##0.00
  DEC3: 15,         // 小数3桁 #,##0.000
  PCT: 16,          // 割合 0.0"%"
  DIFF_INT: 17,     // 差額 +#,##0;-#,##0;0
  DIFF_PCT: 18,     // 差率 +0.0"%";-0.0"%";0.0"%"
  TOT_LABEL: 19,    // 合計ラベル（淡黄・太字・二重下線）
  TOT_INT: 20,      // 合計整数（淡黄・太字・二重下線）
  TOT_DEC1: 21,     // 合計小数1桁
  TOT_DEC2: 22,     // 合計小数2桁
  TOT_DEC3: 23,     // 合計小数3桁
  TOT_PCT: 24,      // 合計割合
  TOT_TEXT: 25,     // 合計備考左寄せ
  ACC_LABEL: 26,    // 強調指標ラベル（淡青・太字）
  ACC_INT: 27,      // 強調整数（淡青・青太字）
  ACC_DEC1: 28,     // 強調小数1桁（淡青・青太字）
  ACC_DEC2: 29,     // 強調小数2桁（淡青・青太字）
  ACC_DEC3: 30,     // 強調小数3桁（淡青・青太字）
  OK: 31,           // OK バッジ（淡緑・濃緑太字・中央）
  NG: 32,           // NG バッジ（淡赤・濃赤太字・中央）
  WARN: 33,         // 注意バッジ（淡琥珀・濃琥珀太字・中央）
  NOTE: 34,         // 誠実注記ボックス（淡琥珀・琥珀枠・折返し）
  MUTED: 35,        // 補足薄字（細枠・左寄せ）
  REC_TH: 36,       // 推奨案ヘッダ（濃青緑・白太字）
  SUB_TEXT_C: 37,   // 中央太字（細枠）
});

function buildStylesXml() {
  const numFmts = [
    `<numFmt numFmtId="164" formatCode="#,##0"/>`,
    `<numFmt numFmtId="165" formatCode="#,##0.0"/>`,
    `<numFmt numFmtId="166" formatCode="#,##0.00"/>`,
    `<numFmt numFmtId="167" formatCode="#,##0.000"/>`,
    `<numFmt numFmtId="168" formatCode="0.0&quot;%&quot;"/>`,
    `<numFmt numFmtId="169" formatCode="+#,##0;-#,##0;0"/>`,
    `<numFmt numFmtId="170" formatCode="+0.0&quot;%&quot;;-0.0&quot;%&quot;;0.0&quot;%&quot;"/>`,
  ];

  const makeFont = (sz, colorRgb, bold = false) =>
    `<font>${bold ? '<b/>' : ''}<sz val="${sz}"/><color rgb="${colorRgb}"/><name val="Yu Gothic UI"/><family val="2"/><charset val="128"/></font>`;

  const fonts = [
    makeFont(10, 'FF0F172A', false),  // 0: 標準
    makeFont(13.5, 'FFFFFFFF', true), // 1: タイトル白太字
    makeFont(9.5, 'FF475569', false), // 2: サブタイトル
    makeFont(10.5, 'FF0F172A', true), // 3: セクション見出し
    makeFont(10, 'FFFFFFFF', true),   // 4: テーブルヘッダ白太字
    makeFont(10, 'FF0F172A', true),   // 5: 合計・ラベル太字
    makeFont(10, 'FF0369A1', true),   // 6: 強調青太字
    makeFont(10, 'FF14532D', true),   // 7: OK 緑太字
    makeFont(10, 'FF7F1D1D', true),   // 8: NG 赤太字
    makeFont(9.5, 'FF78350F', true),  // 9: 注意 琥珀太字
    makeFont(9, 'FF64748B', false),   // 10: 薄字補足
  ];

  const solidFill = (rgb) =>
    `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;

  // 0: none, 1: gray125 は OOXML/Excel 必須予約
  const fills = [
    `<fill><patternFill patternType="none"/></fill>`,
    `<fill><patternFill patternType="gray125"/></fill>`,
    solidFill('FF0F172A'), // 2: 濃紺タイトル
    solidFill('FF1E3A5F'), // 3: 濃紺ヘッダ
    solidFill('FFDBEAFE'), // 4: セクション淡青
    solidFill('FFF1F5F9'), // 5: ラベル淡灰
    solidFill('FFFEF3C7'), // 6: 合計ハイライト淡黄
    solidFill('FFE0F2FE'), // 7: 強調淡青
    solidFill('FFDCFCE7'), // 8: OK淡緑
    solidFill('FFFEE2E2'), // 9: NG淡赤
    solidFill('FFFFFBEB'), // 10: 注記淡琥珀
    solidFill('FFF8FAFC'), // 11: ゼブラ極淡灰
    solidFill('FF0F766E'), // 12: 推奨案ヘッダ濃青緑
  ];

  const borders = [
    // 0: なし
    `<border><left/><right/><top/><bottom/><diagonal/></border>`,
    // 1: 全辺細罫線
    `<border>` +
      `<left style="thin"><color rgb="FFCBD5E1"/></left>` +
      `<right style="thin"><color rgb="FFCBD5E1"/></right>` +
      `<top style="thin"><color rgb="FFCBD5E1"/></top>` +
      `<bottom style="thin"><color rgb="FFCBD5E1"/></bottom>` +
      `<diagonal/></border>`,
    // 2: 合計行（上細濃灰・下二重線）
    `<border>` +
      `<left style="thin"><color rgb="FFCBD5E1"/></left>` +
      `<right style="thin"><color rgb="FFCBD5E1"/></right>` +
      `<top style="thin"><color rgb="FF334155"/></top>` +
      `<bottom style="double"><color rgb="FF0F172A"/></bottom>` +
      `<diagonal/></border>`,
    // 3: 注記枠（琥珀細罫線）
    `<border>` +
      `<left style="medium"><color rgb="FFD97706"/></left>` +
      `<right style="thin"><color rgb="FFF59E0B"/></right>` +
      `<top style="thin"><color rgb="FFF59E0B"/></top>` +
      `<bottom style="thin"><color rgb="FFF59E0B"/></bottom>` +
      `<diagonal/></border>`,
    // 4: ヘッダ枠
    `<border>` +
      `<left style="thin"><color rgb="FF334155"/></left>` +
      `<right style="thin"><color rgb="FF334155"/></right>` +
      `<top style="thin"><color rgb="FF0F172A"/></top>` +
      `<bottom style="thin"><color rgb="FF0F172A"/></bottom>` +
      `<diagonal/></border>`,
  ];

  const xf = (numFmtId, fontId, fillId, borderId, hAlign = null, wrap = false) => {
    const attrs =
      `numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"` +
      (numFmtId > 0 ? ' applyNumberFormat="1"' : '') +
      (fontId > 0 ? ' applyFont="1"' : '') +
      (fillId > 0 ? ' applyFill="1"' : '') +
      (borderId > 0 ? ' applyBorder="1"' : '') +
      ' applyAlignment="1"';
    const al =
      `<alignment${hAlign ? ` horizontal="${hAlign}"` : ''} vertical="center"${wrap ? ' wrapText="1"' : ''}/>`;
    return `<xf ${attrs}>${al}</xf>`;
  };

  // ST 定数の順序と完全一致させること (0..37)
  const cellXfs = [
    xf(0, 0, 0, 0, 'left', false),    // 0: DEFAULT
    xf(0, 1, 2, 0, 'left', false),    // 1: TITLE
    xf(0, 2, 5, 1, 'left', false),    // 2: SUBTITLE
    xf(0, 3, 4, 1, 'left', false),    // 3: SECTION
    xf(0, 4, 3, 4, 'center', true),   // 4: TH
    xf(0, 4, 3, 4, 'left', true),     // 5: TH_LEFT
    xf(0, 4, 3, 4, 'right', true),    // 6: TH_RIGHT
    xf(0, 5, 5, 1, 'left', false),    // 7: LABEL
    xf(0, 0, 0, 1, 'left', false),    // 8: TEXT
    xf(0, 0, 0, 1, 'center', false),  // 9: TEXT_C
    xf(0, 0, 0, 1, 'left', true),     // 10: TEXT_WRAP
    xf(0, 0, 11, 1, 'left', false),   // 11: TEXT_ZEBRA
    xf(164, 0, 0, 1, 'right', false), // 12: INT
    xf(165, 0, 0, 1, 'right', false), // 13: DEC1
    xf(166, 0, 0, 1, 'right', false), // 14: DEC2
    xf(167, 0, 0, 1, 'right', false), // 15: DEC3
    xf(168, 0, 0, 1, 'right', false), // 16: PCT
    xf(169, 0, 0, 1, 'right', false), // 17: DIFF_INT
    xf(170, 0, 0, 1, 'right', false), // 18: DIFF_PCT
    xf(0, 5, 6, 2, 'center', false),  // 19: TOT_LABEL
    xf(164, 5, 6, 2, 'right', false), // 20: TOT_INT
    xf(165, 5, 6, 2, 'right', false), // 21: TOT_DEC1
    xf(166, 5, 6, 2, 'right', false), // 22: TOT_DEC2
    xf(167, 5, 6, 2, 'right', false), // 23: TOT_DEC3
    xf(168, 5, 6, 2, 'right', false), // 24: TOT_PCT
    xf(0, 5, 6, 2, 'left', false),    // 25: TOT_TEXT
    xf(0, 5, 7, 1, 'left', false),    // 26: ACC_LABEL
    xf(164, 6, 7, 1, 'right', false), // 27: ACC_INT
    xf(165, 6, 7, 1, 'right', false), // 28: ACC_DEC1
    xf(166, 6, 7, 1, 'right', false), // 29: ACC_DEC2
    xf(167, 6, 7, 1, 'right', false), // 30: ACC_DEC3
    xf(0, 7, 8, 1, 'center', false),  // 31: OK
    xf(0, 8, 9, 1, 'center', false),  // 32: NG
    xf(0, 9, 10, 1, 'center', false), // 33: WARN
    xf(0, 9, 10, 3, 'left', true),    // 34: NOTE
    xf(0, 10, 0, 1, 'left', true),    // 35: MUTED
    xf(0, 4, 12, 4, 'center', true),  // 36: REC_TH
    xf(0, 5, 0, 1, 'center', false),  // 37: SUB_TEXT_C
  ];

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="${numFmts.length}">${numFmts.join('')}</numFmts>` +
    `<fonts count="${fonts.length}">${fonts.join('')}</fonts>` +
    `<fills count="${fills.length}">${fills.join('')}</fills>` +
    `<borders count="${borders.length}">${borders.join('')}</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="${cellXfs.length}">${cellXfs.join('')}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `<dxfs count="0"/>` +
    `<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>` +
    `</styleSheet>`
  );
}

// ============================================================================
// ワークシート行ビルダー（動的トラッキングでセル参照ズレを構造的に防止）
// ============================================================================

/** セルヘルパ */
const cStr = (v, s = ST.TEXT) => ({ type: 's', v: String(v ?? ''), s });
const cNum = (v, s = ST.DEC2) => ({ type: 'n', v: toNum(v, 0), s });
const cFml = (f, v, s = ST.DEC2) => ({
  type: 'f',
  f: String(f || '').replace(/^=/, ''), // OOXML仕様: <f> 内に先頭 = を付けない
  v: toNum(v, 0),
  s,
});
const cPad = (s = ST.TEXT) => ({ type: 'empty', s });

class SheetBuilder {
  constructor(name, colWidths = []) {
    this.name = name;
    this.colWidths = colWidths;
    this.rows = [];
    this.merges = [];
    this.maxCol = colWidths.length || 1;
    this.formulaCount = 0;
  }

  get currentRow() {
    return this.rows.length;
  }

  addRow(cells = [], opts = {}) {
    const rowNum = this.rows.length + 1;
    const cellEntries = [];
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      if (!cell) continue;
      const col = i + 1;
      if (col > this.maxCol) this.maxCol = col;
      if (cell.type === 'f') this.formulaCount += 1;
      cellEntries.push({ col, ...cell });
    }
    this.rows.push({
      rowNum,
      height: opts.height ?? null,
      cells: cellEntries,
    });
    return rowNum;
  }

  addBlankRow(height = 9) {
    return this.addRow([], { height });
  }

  merge(r1, c1, r2, c2) {
    if (r1 === r2 && c1 === c2) return;
    this.merges.push({ r1, c1, r2, c2 });
  }

  addMergedRow(text, colSpan, styleId, height = 22) {
    const cells = [cStr(text, styleId)];
    for (let c = 2; c <= colSpan; c++) {
      cells.push(cPad(styleId));
    }
    const r = this.addRow(cells, { height });
    this.merge(r, 1, r, colSpan);
    return r;
  }

  addDisclaimerRow(colSpan) {
    this.addBlankRow(8);
    return this.addMergedRow(DISCLAIMER_TEXT, colSpan, ST.NOTE, 30);
  }

  toXml(sst, isFirstSheet = false) {
    const maxRow = Math.max(1, this.rows.length);
    const dimRef = `A1:${cellRef(maxRow, Math.max(1, this.maxCol))}`;
    const tabSelAttr = isFirstSheet ? ' tabSelected="1"' : '';

    const colsXml = this.colWidths.length > 0
      ? `<cols>` +
        this.colWidths
          .map((w, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`)
          .join('') +
        `</cols>`
      : '';

    const rowsXml = this.rows
      .map((row) => {
        const htAttr = row.height != null ? ` ht="${row.height}" customHeight="1"` : '';
        if (row.cells.length === 0) {
          return `<row r="${row.rowNum}"${htAttr}/>`;
        }
        const cellsXml = row.cells
          .map((cell) => {
            const ref = cellRef(row.rowNum, cell.col);
            const sAttr = cell.s != null ? ` s="${cell.s}"` : '';
            if (cell.type === 'empty') {
              return `<c r="${ref}"${sAttr}/>`;
            }
            if (cell.type === 's') {
              const idx = sst.add(cell.v);
              return `<c r="${ref}"${sAttr} t="s"><v>${idx}</v></c>`;
            }
            if (cell.type === 'n') {
              const numVal = Number.isFinite(cell.v) ? cell.v : 0;
              return `<c r="${ref}"${sAttr}><v>${numVal}</v></c>`;
            }
            if (cell.type === 'f') {
              const numVal = Number.isFinite(cell.v) ? cell.v : 0;
              return `<c r="${ref}"${sAttr}><f>${xmlEsc(cell.f)}</f><v>${numVal}</v></c>`;
            }
            return `<c r="${ref}"${sAttr}/>`;
          })
          .join('');
        return `<row r="${row.rowNum}"${htAttr}>${cellsXml}</row>`;
      })
      .join('');

    const mergesXml = this.merges.length > 0
      ? `<mergeCells count="${this.merges.length}">` +
        this.merges
          .map((m) => `<mergeCell ref="${cellRef(m.r1, m.c1)}:${cellRef(m.r2, m.c2)}"/>`)
          .join('') +
        `</mergeCells>`
      : '';

    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
      `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
      `<dimension ref="${dimRef}"/>` +
      `<sheetViews><sheetView${tabSelAttr} workbookViewId="0" showGridLines="1"/></sheetViews>` +
      `<sheetFormatPr defaultRowHeight="20"/>` +
      colsXml +
      `<sheetData>${rowsXml}</sheetData>` +
      mergesXml +
      `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>` +
      `<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>` +
      `</worksheet>`
    );
  }
}

// ============================================================================
// シート2: コンクリート求積
// ============================================================================

function buildConcreteSheet(model, meta) {
  const sb = new SheetBuilder(SHEET_NAMES[1], [7, 28, 13, 14, 13, 10, 15, 15, 44]);
  const colSpan = 9;

  sb.addMergedRow(`コンクリート体積・型枠面積 求積計算書（${meta.projectName}）`, colSpan, ST.TITLE, 28);
  sb.addMergedRow(
    `全高 H=${meta.H}mm / 橋台幅 W=${meta.W}mm / フーチング Bf=${meta.Bf}mm × tf=${meta.tf}mm / 作成日: ${meta.dateStr}`,
    colSpan,
    ST.SUBTITLE,
    20
  );
  sb.addBlankRow(8);

  // セクション1: 躯体コンクリート・型枠求積表
  sb.addMergedRow('1. 橋台躯体 コンクリート体積・型枠面積 求積表', colSpan, ST.SECTION, 22);

  sb.addRow(
    [
      cStr('No', ST.TH),
      cStr('部位名称', ST.TH_LEFT),
      cStr('幅 / 厚 B\n[mm]', ST.TH),
      cStr('高 / 平均高 H\n[mm]', ST.TH),
      cStr('延長 / 奥行 L\n[mm]', ST.TH),
      cStr('数量 n', ST.TH),
      cStr('コンクリート体積\n[m³]', ST.TH),
      cStr('型枠面積\n[m²]', ST.TH),
      cStr('算出式・備考', ST.TH_LEFT),
    ],
    { height: 30 }
  );

  const breakdown = extractConcreteBreakdown(model);
  const bodyStartRow = sb.currentRow + 1;

  for (const it of breakdown.items) {
    const r = sb.currentRow + 1;
    const hCell = it.hFormula ? cFml(it.hFormula, it.hMm, ST.DEC1) : cNum(it.hMm, ST.INT);
    const volCell = cFml(it.volFormulaFn(r), it.volVal, ST.DEC3);
    const formCell = it.formFormulaFn
      ? cFml(it.formFormulaFn(r), it.formVal, ST.DEC2)
      : cNum(it.formVal, ST.DEC2);

    sb.addRow(
      [
        cNum(it.no, ST.TEXT_C),
        cStr(it.name, ST.TEXT),
        cNum(it.bMm, ST.INT),
        hCell,
        cNum(it.lMm, ST.INT),
        cNum(it.n, ST.INT),
        volCell,
        formCell,
        cStr(it.note, ST.TEXT_WRAP),
      ],
      { height: 22 }
    );
  }
  const bodyEndRow = sb.currentRow;

  // 躯体合計行
  const totalRow = sb.addRow(
    [
      cStr('躯体合計（シート「数量総括・概算工費」連動）', ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cFml(`SUM(G${bodyStartRow}:G${bodyEndRow})`, breakdown.totalVolM3, ST.TOT_DEC3),
      cFml(`SUM(H${bodyStartRow}:H${bodyEndRow})`, breakdown.totalFormM2, ST.TOT_DEC2),
      cStr('躯体コンクリート量・型枠面積の合計（杭コンクリートは別途下段記載）', ST.TOT_TEXT),
    ],
    { height: 24 }
  );
  sb.merge(totalRow, 1, totalRow, 6);

  // 型枠比（参考指標）
  const formRatioVal = breakdown.totalVolM3 > 0
    ? round2(breakdown.totalFormM2 / breakdown.totalVolM3)
    : 0;
  const formRatioRow = sb.addRow(
    [
      cStr('参考指標：躯体コンクリート 1m³ あたり型枠面積 [m²/m³]', ST.ACC_LABEL),
      cPad(ST.ACC_LABEL),
      cPad(ST.ACC_LABEL),
      cPad(ST.ACC_LABEL),
      cPad(ST.ACC_LABEL),
      cPad(ST.ACC_LABEL),
      cStr('-', ST.TEXT_C),
      cFml(`IF(G${totalRow}>0,ROUND(H${totalRow}/G${totalRow},2),0)`, formRatioVal, ST.ACC_DEC2),
      cStr('逆T式橋台の標準目安：1.3〜1.9 m²/m³ 程度', ST.MUTED),
    ],
    { height: 21 }
  );
  sb.merge(formRatioRow, 1, formRatioRow, 6);

  // セクション2: 杭基礎時の場所打ち杭コンクリート求積（躯体と厳密分離）
  const pileInfo = extractPileInfo(model);
  let pileVolRow = null;
  if (pileInfo.isPile && pileInfo.pileCount > 0) {
    sb.addBlankRow(10);
    sb.addMergedRow('2. 参考：場所打ち杭 コンクリート求積（躯体コンクリート量と分離計上）', colSpan, ST.SECTION, 22);
    sb.addRow(
      [
        cStr('No', ST.TH),
        cStr('部位名称', ST.TH_LEFT),
        cStr('杭径 D\n[mm]', ST.TH),
        cStr('想定杭長 L\n[mm]', ST.TH),
        cStr('配列\n(橋軸×直角)', ST.TH),
        cStr('本数 n', ST.TH),
        cStr('杭コンクリート\n[m³]', ST.TH),
        cStr('型枠面積\n[m²]', ST.TH),
        cStr('算出式・備考', ST.TH_LEFT),
      ],
      { height: 28 }
    );
    const r = sb.currentRow + 1;
    const pileLenMm = round0(pileInfo.pileDesignLenM * 1000);
    pileVolRow = sb.addRow(
      [
        cStr('P-1', ST.TEXT_C),
        cStr(`場所打ち杭（φ${pileInfo.pileDia}）`, ST.TEXT),
        cNum(pileInfo.pileDia, ST.INT),
        cNum(pileLenMm, ST.INT),
        cStr(`${pileInfo.pileRowsX}列×${pileInfo.pileColsZ}本`, ST.TEXT_C),
        cNum(pileInfo.pileCount, ST.INT),
        cFml(`ROUND(PI()*POWER(C${r}/2,2)*D${r}*F${r}/1000000000,3)`, pileInfo.pileVolM3, ST.DEC3),
        cNum(0, ST.DEC2),
        cStr(
          `円柱 π×(D/2)²×L×n（杭長 L=${pileInfo.pileDesignLenM}m・場所打ち杭工の工費に別途計上）`,
          ST.TEXT_WRAP
        ),
      ],
      { height: 24 }
    );
  }

  sb.addDisclaimerRow(colSpan);

  return {
    builder: sb,
    refs: {
      bodyStartRow,
      bodyEndRow,
      totalRow,
      pileVolRow,
    },
    values: {
      concreteVolM3: breakdown.totalVolM3,
      formworkAreaM2: breakdown.totalFormM2,
      nBearings: breakdown.nBearings,
      pileInfo,
    },
  };
}

// ============================================================================
// シート3: 鉄筋明細表
// ============================================================================

function buildRebarSheet(model, meta) {
  const sb = new SheetBuilder(SHEET_NAMES[2], [9, 30, 10, 16, 11, 14, 13, 12, 14]);
  const colSpan = 9;

  sb.addMergedRow(`鉄筋明細表・呼び径別自動集計表（${meta.projectName}）`, colSpan, ST.TITLE, 28);
  sb.addMergedRow(
    `竪壁主筋 D${meta.mainDia}@${meta.mainPitch}(${meta.mainLayers}段) / 底版主筋 D${meta.footDia}@${meta.footPitch} / 配力筋 D${meta.distDia}@${meta.distPitch} / 純かぶり ${meta.cover}mm`,
    colSpan,
    ST.SUBTITLE,
    20
  );
  sb.addBlankRow(8);

  const barList = Array.isArray(model?.barList) ? model.barList : [];
  const rebarBars = barList.filter((b) => !b.isAnchor);
  const anchorBars = barList.filter((b) => b.isAnchor);

  // 1. 鉄筋明細表（異形棒鋼）
  sb.addMergedRow('1. 異形棒鋼 鉄筋明細表（支承アンカーボルトを除く）', colSpan, ST.SECTION, 22);
  sb.addRow(
    [
      cStr('記号', ST.TH),
      cStr('部位名称', ST.TH_LEFT),
      cStr('呼び径', ST.TH),
      cStr('加工形状', ST.TH),
      cStr('本数\n[本]', ST.TH),
      cStr('1本加工長\n[mm]', ST.TH),
      cStr('総延長\n[m]', ST.TH),
      cStr('単位質量\n[kg/m]', ST.TH),
      cStr('総質量\n[kg]', ST.TH),
    ],
    { height: 28 }
  );

  const rebarStartRow = sb.currentRow + 1;
  const computedRebarRows = [];

  if (rebarBars.length === 0) {
    const r = sb.currentRow + 1;
    sb.addRow([
      cStr('-', ST.TEXT_C),
      cStr('鉄筋データなし', ST.TEXT),
      cStr('-', ST.TEXT_C),
      cStr('-', ST.TEXT_C),
      cNum(0, ST.INT),
      cNum(0, ST.DEC1),
      cFml(`ROUND(E${r}*F${r}/1000,2)`, 0, ST.DEC2),
      cNum(0, ST.DEC3),
      cFml(`ROUND(G${r}*H${r},1)`, 0, ST.DEC1),
    ]);
    computedRebarRows.push({ diaLabel: '-', dia: 0, count: 0, totalLenM: 0, totalWeightKg: 0, unitWeight: 0 });
  } else {
    for (const b of rebarBars) {
      const r = sb.currentRow + 1;
      const count = round0(b.count);
      const unitLenMm = round1(b.unitLenMm);
      const totalLenM = round2((count * unitLenMm) / 1000);
      const unitWt = toNum(b.unitWeightKgM, 0);
      const totalWtKg = round1(totalLenM * unitWt);
      const diaLabel = String(b.diaLabel || `D${b.dia}`);

      sb.addRow(
        [
          cStr(b.mark, ST.SUB_TEXT_C),
          cStr(b.name || b.shortName || b.mark, ST.TEXT),
          cStr(diaLabel, ST.TEXT_C),
          cStr(shapeLabelJa(b.shapeType), ST.TEXT_C),
          cNum(count, ST.INT),
          cNum(unitLenMm, ST.DEC1),
          cFml(`ROUND(E${r}*F${r}/1000,2)`, totalLenM, ST.DEC2),
          cNum(unitWt, ST.DEC3),
          cFml(`ROUND(G${r}*H${r},1)`, totalWtKg, ST.DEC1),
        ],
        { height: 20 }
      );

      computedRebarRows.push({
        diaLabel,
        dia: round0(b.dia),
        count,
        totalLenM,
        totalWeightKg: totalWtKg,
        unitWeight: unitWt,
      });
    }
  }
  const rebarEndRow = sb.currentRow;

  const rebarTotalCount = computedRebarRows.reduce((s, x) => s + x.count, 0);
  const rebarTotalLenM = round2(computedRebarRows.reduce((s, x) => s + x.totalLenM, 0));
  const rebarTotalWeightKg = round1(computedRebarRows.reduce((s, x) => s + x.totalWeightKg, 0));
  const rebarTotalWeightTon = round3(rebarTotalWeightKg / 1000);

  // 鉄筋合計行
  const rebarSumRow = sb.addRow(
    [
      cStr('鉄筋合計（異形棒鋼）', ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cFml(`SUM(E${rebarStartRow}:E${rebarEndRow})`, rebarTotalCount, ST.TOT_INT),
      cStr('-', ST.TOT_LABEL),
      cFml(`SUM(G${rebarStartRow}:G${rebarEndRow})`, rebarTotalLenM, ST.TOT_DEC2),
      cStr('-', ST.TOT_LABEL),
      cFml(`SUM(I${rebarStartRow}:I${rebarEndRow})`, rebarTotalWeightKg, ST.TOT_DEC1),
    ],
    { height: 23 }
  );
  sb.merge(rebarSumRow, 1, rebarSumRow, 4);

  // トン換算行
  const rebarTonRow = sb.addRow(
    [
      cStr('鉄筋総質量 [t] 換算（数量総括表連動）', ST.ACC_LABEL),
      cPad(ST.ACC_LABEL),
      cPad(ST.ACC_LABEL),
      cPad(ST.ACC_LABEL),
      cPad(ST.ACC_LABEL),
      cPad(ST.ACC_LABEL),
      cPad(ST.ACC_LABEL),
      cStr('t', ST.TEXT_C),
      cFml(`ROUND(I${rebarSumRow}/1000,3)`, rebarTotalWeightTon, ST.ACC_DEC3),
    ],
    { height: 22 }
  );
  sb.merge(rebarTonRow, 1, rebarTonRow, 7);

  // 2. 呼び径別自動集計表 (SUMIF)
  sb.addBlankRow(10);
  sb.addMergedRow('2. 呼び径別 鉄筋数量集計表（SUMIF 自動集計）', colSpan, ST.SECTION, 22);
  sb.addRow(
    [
      cStr('呼び径', ST.TH),
      cStr('規格目安', ST.TH_LEFT),
      cStr('呼び径\nコード', ST.TH),
      cStr('単位質量\n[kg/m]', ST.TH),
      cStr('本数\n[本]', ST.TH),
      cStr('平均加工長\n[mm]', ST.TH),
      cStr('総延長\n[m]', ST.TH),
      cStr('質量構成比\n[%]', ST.TH),
      cStr('総質量\n[kg]', ST.TH),
    ],
    { height: 28 }
  );

  // 使用されている呼び径を標準昇順で抽出（規格外径があっても拾い上げ）
  const usedDiaMap = new Map();
  for (const row of computedRebarRows) {
    if (row.count <= 0) continue;
    if (!usedDiaMap.has(row.diaLabel)) {
      usedDiaMap.set(row.diaLabel, {
        dia: row.dia,
        label: row.diaLabel,
        unitWeight: row.unitWeight,
        count: 0,
        totalLenM: 0,
        totalWeightKg: 0,
      });
    }
    const g = usedDiaMap.get(row.diaLabel);
    g.count += row.count;
    g.totalLenM = round2(g.totalLenM + row.totalLenM);
    g.totalWeightKg = round1(g.totalWeightKg + row.totalWeightKg);
  }

  const orderedDias = [];
  for (const spec of STANDARD_REBAR_DIAS) {
    if (usedDiaMap.has(spec.label)) {
      orderedDias.push(usedDiaMap.get(spec.label));
      usedDiaMap.delete(spec.label);
    }
  }
  for (const extra of Array.from(usedDiaMap.values()).sort((a, b) => a.dia - b.dia)) {
    orderedDias.push(extra);
  }
  if (orderedDias.length === 0) {
    orderedDias.push({ dia: 16, label: 'D16', unitWeight: 1.56, count: 0, totalLenM: 0, totalWeightKg: 0 });
  }

  const diaStartRow = sb.currentRow + 1;
  const diaSumRowProjected = diaStartRow + orderedDias.length;
  const cRange = `$C$${rebarStartRow}:$C$${rebarEndRow}`;
  const eRange = `$E$${rebarStartRow}:$E$${rebarEndRow}`;
  const gRange = `$G$${rebarStartRow}:$G$${rebarEndRow}`;
  const iRange = `$I$${rebarStartRow}:$I$${rebarEndRow}`;

  let diaPctSum = 0;
  for (const d of orderedDias) {
    const r = sb.currentRow + 1;
    const avgLenMm = d.count > 0 ? round1((d.totalLenM * 1000) / d.count) : 0;
    const wtPct = rebarTotalWeightKg > 0 ? round1((d.totalWeightKg / rebarTotalWeightKg) * 100) : 0;
    diaPctSum = round1(diaPctSum + wtPct);
    const gradeText = d.dia >= 22 ? 'SD345 相当（主鉄筋系）' : 'SD295A / SD345 相当（配力・補強系）';

    sb.addRow(
      [
        cStr(d.label, ST.SUB_TEXT_C),
        cStr(gradeText, ST.TEXT),
        cStr(d.label, ST.TEXT_C),
        cNum(d.unitWeight, ST.DEC3),
        cFml(`SUMIF(${cRange},"${d.label}",${eRange})`, d.count, ST.INT),
        cFml(`IF(E${r}>0,ROUND(G${r}*1000/E${r},1),0)`, avgLenMm, ST.DEC1),
        cFml(`SUMIF(${cRange},"${d.label}",${gRange})`, d.totalLenM, ST.DEC2),
        cFml(`IF($I$${diaSumRowProjected}>0,ROUND(I${r}/$I$${diaSumRowProjected}*100,1),0)`, wtPct, ST.PCT),
        cFml(`SUMIF(${cRange},"${d.label}",${iRange})`, d.totalWeightKg, ST.DEC1),
      ],
      { height: 21 }
    );
  }
  const diaEndRow = sb.currentRow;
  const diaSumRow = sb.addRow(
    [
      cStr('呼び径別 集計合計', ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cFml(`SUM(E${diaStartRow}:E${diaEndRow})`, rebarTotalCount, ST.TOT_INT),
      cStr('-', ST.TOT_LABEL),
      cFml(`SUM(G${diaStartRow}:G${diaEndRow})`, rebarTotalLenM, ST.TOT_DEC2),
      cFml(`SUM(H${diaStartRow}:H${diaEndRow})`, diaPctSum, ST.TOT_PCT),
      cFml(`SUM(I${diaStartRow}:I${diaEndRow})`, rebarTotalWeightKg, ST.TOT_DEC1),
    ],
    { height: 23 }
  );
  sb.merge(diaSumRow, 1, diaSumRow, 4);

  // 3. 別表：支承アンカーボルト明細（鉄筋合計とは分離）
  sb.addBlankRow(10);
  sb.addMergedRow('3. 別表：支承アンカーボルト明細（鋼材・鉄筋工数量とは分離計上）', colSpan, ST.SECTION, 22);
  sb.addRow(
    [
      cStr('記号', ST.TH),
      cStr('名称', ST.TH_LEFT),
      cStr('呼び径', ST.TH),
      cStr('形状', ST.TH),
      cStr('本数\n[本]', ST.TH),
      cStr('1本長さ\n[mm]', ST.TH),
      cStr('総延長\n[m]', ST.TH),
      cStr('単位質量\n[kg/m]', ST.TH),
      cStr('総質量\n[kg]', ST.TH),
    ],
    { height: 26 }
  );

  let anchorTotalCount = 0;
  let anchorTotalLenM = 0;
  let anchorTotalWtKg = 0;

  if (anchorBars.length === 0) {
    sb.addMergedRow('支承アンカーボルト明細なし', colSpan, ST.MUTED, 20);
  } else {
    const ancStartRow = sb.currentRow + 1;
    for (const a of anchorBars) {
      const r = sb.currentRow + 1;
      const count = round0(a.count);
      const unitLenMm = round1(a.unitLenMm);
      const totalLenM = round2((count * unitLenMm) / 1000);
      const unitWt = toNum(a.unitWeightKgM, 7.99);
      const totalWtKg = round1(totalLenM * unitWt);

      anchorTotalCount += count;
      anchorTotalLenM = round2(anchorTotalLenM + totalLenM);
      anchorTotalWtKg = round1(anchorTotalWtKg + totalWtKg);

      sb.addRow(
        [
          cStr(a.mark || 'ANC', ST.SUB_TEXT_C),
          cStr(a.name || '支承アンカーボルト群（鋼材）', ST.TEXT),
          cStr(a.diaLabel || `M${a.dia || 36}`, ST.TEXT_C),
          cStr(shapeLabelJa(a.shapeType || 'BOLT'), ST.TEXT_C),
          cNum(count, ST.INT),
          cNum(unitLenMm, ST.DEC1),
          cFml(`ROUND(E${r}*F${r}/1000,2)`, totalLenM, ST.DEC2),
          cNum(unitWt, ST.DEC3),
          cFml(`ROUND(G${r}*H${r},1)`, totalWtKg, ST.DEC1),
        ],
        { height: 21 }
      );
    }
    const ancEndRow = sb.currentRow;
    const ancSumRow = sb.addRow(
      [
        cStr('支承アンカーボルト合計（支承工に含む）', ST.TOT_LABEL),
        cPad(ST.TOT_LABEL),
        cPad(ST.TOT_LABEL),
        cPad(ST.TOT_LABEL),
        cFml(`SUM(E${ancStartRow}:E${ancEndRow})`, anchorTotalCount, ST.TOT_INT),
        cStr('-', ST.TOT_LABEL),
        cFml(`SUM(G${ancStartRow}:G${ancEndRow})`, anchorTotalLenM, ST.TOT_DEC2),
        cStr('-', ST.TOT_LABEL),
        cFml(`SUM(I${ancStartRow}:I${ancEndRow})`, anchorTotalWtKg, ST.TOT_DEC1),
      ],
      { height: 22 }
    );
    sb.merge(ancSumRow, 1, ancSumRow, 4);
  }

  // 4. 鉄筋局部回避（逃げ筋）サマリー（有効時のみ記載）
  const av = model?.avoidance;
  if (av && av.active) {
    sb.addBlankRow(8);
    sb.addMergedRow('4. 鉄筋局部回避（逃げ筋）処理サマリー', colSpan, ST.SECTION, 22);
    const fixedTargets = [];
    if (av.anchorsFixed !== false) fixedTargets.push('支承アンカー固定');
    if (av.pilesFixed) fixedTargets.push('場所打ち杭固定');
    if (model?.params?.unseatingBox) fixedTargets.push('落橋防止箱抜き固定');
    if (model?.params?.drainPipes) fixedTargets.push('水抜きパイプ固定');

    const avNote =
      `局部回避（逃げ筋）有効：${fixedTargets.join('・') || '障害物固定'} の条件で、` +
      `鉄筋位置シフト ${round0(av.shiftedCount)} 本 / 開口部切断分割 ${round0(av.splitCount)} 本を自動適用済み。`;
    sb.addMergedRow(avNote, colSpan, ST.ACC_LABEL, 24);
  }

  sb.addDisclaimerRow(colSpan);

  return {
    builder: sb,
    refs: {
      rebarStartRow,
      rebarEndRow,
      rebarSumRow,
      rebarTonRow,
      diaStartRow,
      diaEndRow,
      diaSumRow,
    },
    values: {
      rebarTotalCount,
      rebarTotalLenM,
      rebarTotalWeightKg,
      rebarTotalWeightTon,
      anchorTotalCount,
    },
  };
}

// ============================================================================
// シート1: 数量総括・概算工費
// ============================================================================

function buildSummarySheet(model, stability, stabParams, sheet2, sheet3, unitRates, meta) {
  const sb = new SheetBuilder(SHEET_NAMES[0], [7, 27, 14, 9, 14, 17, 38]);
  const colSpan = 7;

  const p = model?.params || {};
  const g = model?.geom || {};
  const checks = model?.checks || {};
  const pileInfo = sheet2.values.pileInfo;
  const foundationLabel = pileInfo.isPile
    ? `場所打ち杭基礎（φ${pileInfo.pileDia}mm × ${pileInfo.pileCount}本 × L=${pileInfo.pileDesignLenM}m）`
    : '直接基礎（拡がり基礎）';

  sb.addMergedRow(`逆T式橋台 数量総括表・概算直接工事費（${meta.projectName}）`, colSpan, ST.TITLE, 30);
  sb.addMergedRow(
    `案件名: ${meta.projectName} ｜ 基礎形式: ${foundationLabel} ｜ 作成日: ${meta.dateStr}`,
    colSpan,
    ST.SUBTITLE,
    21
  );
  sb.addBlankRow(8);

  // 1. 基本諸元・配筋条件
  sb.addMergedRow('1. 橋台基本諸元・配筋仕様', colSpan, ST.SECTION, 22);

  const addSpecPairRow = (k1, v1, k2, v2) => {
    const r = sb.addRow(
      [
        cStr(k1, ST.LABEL),
        cPad(ST.LABEL),
        cStr(v1, ST.TEXT),
        cPad(ST.TEXT),
        cStr(k2, ST.LABEL),
        cStr(v2, ST.TEXT),
        cPad(ST.TEXT),
      ],
      { height: 21 }
    );
    sb.merge(r, 1, r, 2);
    sb.merge(r, 3, r, 4);
    sb.merge(r, 6, r, 7);
    return r;
  };

  addSpecPairRow(
    '橋台全高 H / 幅 W',
    `H = ${meta.H} mm / W = ${meta.W} mm`,
    '基礎形式',
    foundationLabel
  );
  addSpecPairRow(
    'フーチング Bf × tf（つま先 Btoe）',
    `${meta.Bf} × ${meta.tf} mm（Btoe=${toNum(g.Btoe ?? p.Btoe, 1200)} mm）`,
    '竪壁主鉄筋（背面）',
    `D${meta.mainDia}@${meta.mainPitch}（${meta.mainLayers}段）`
  );
  addSpecPairRow(
    '竪壁厚 ts × 高 Hs',
    `${toNum(g.ts ?? p.ts, 1550)} × ${toNum(g.Hs ?? p.Hs, 3800)} mm`,
    '底版主鉄筋 / 配力筋',
    `底版 D${meta.footDia}@${meta.footPitch} / 配力 D${meta.distDia}@${meta.distPitch}`
  );
  addSpecPairRow(
    '胸壁厚 tp × 高 Hp / 翼壁 Lw × tw',
    `胸壁 ${toNum(g.tp ?? p.tp, 500)}×${toNum(g.Hp ?? p.Hp, 1600)} / 翼壁 ${toNum(g.Lw ?? p.Lw, 0)}×${toNum(g.tw ?? p.tw, 450)} mm`,
    '純かぶり / 環境条件',
    `${meta.cover} mm（${p.envType === 'coastal' ? '塩害環境' : '一般環境'}）`
  );

  const optsDesc = [];
  if (p.unseatingBox) optsDesc.push('落橋防止箱抜き ON');
  if (p.drainPipes) optsDesc.push('水抜きパイプ ON');
  if (p.avoidObstacles || model?.avoidance?.active) optsDesc.push('鉄筋局部回避(逃げ筋) ON');
  addSpecPairRow(
    '支承基数 / 翼壁主鉄筋',
    `${sheet2.values.nBearings} 基 / D${toNum(p.wingDia, 22)}`,
    '実務付属・干渉回避設定',
    optsDesc.length > 0 ? optsDesc.join('・') : '標準構成（付属箱抜きなし）'
  );

  sb.addBlankRow(8);

  // 2. 照査判定サマリー
  sb.addMergedRow('2. 配筋・安定照査 判定サマリー', colSpan, ST.SECTION, 22);
  sb.addRow(
    [
      cStr('No', ST.TH),
      cStr('照査項目', ST.TH_LEFT),
      cStr('判定', ST.TH),
      cStr('照査内容・根拠サマリー', ST.TH_LEFT),
      cPad(ST.TH_LEFT),
      cPad(ST.TH_LEFT),
      cPad(ST.TH_LEFT),
    ],
    { height: 24 }
  );
  sb.merge(sb.currentRow, 4, sb.currentRow, 7);

  const addCheckRow = (no, itemName, okState, detailText) => {
    const badgeText = okState === true ? 'OK' : okState === 'warn' ? '注意' : okState === false ? 'NG' : '参考';
    const badgeStyle = okState === true ? ST.OK : okState === 'warn' ? ST.WARN : okState === false ? ST.NG : ST.TEXT_C;
    const r = sb.addRow(
      [
        cNum(no, ST.TEXT_C),
        cStr(itemName, ST.TEXT),
        cStr(badgeText, badgeStyle),
        cStr(detailText, ST.TEXT_WRAP),
        cPad(ST.TEXT_WRAP),
        cPad(ST.TEXT_WRAP),
        cPad(ST.TEXT_WRAP),
      ],
      { height: 21 }
    );
    sb.merge(r, 4, r, 7);
    return r;
  };

  let chkIdx = 1;
  addCheckRow(
    chkIdx++,
    '3D鉄筋幾何干渉照査',
    checks?.clash?.ok ?? true,
    checks?.clash?.summary || `干渉 ${toNum(checks?.clash?.count, 0)} 件`
  );
  addCheckRow(
    chkIdx++,
    '純かぶり照査',
    checks?.cover?.ok ?? true,
    checks?.cover?.summary || `純かぶり ${meta.cover} mm`
  );
  const spOk = checks?.spacing ? (checks.spacing.ok && checks.spacing.vibratorOk ? true : (checks.spacing.ok ? 'warn' : false)) : true;
  addCheckRow(
    chkIdx++,
    '最小あき・施工性（バイブレーター）',
    spOk,
    checks?.spacing?.summary || `最小純あき ${toNum(checks?.spacing?.clearMm, 0)} mm`
  );
  addCheckRow(
    chkIdx++,
    '単位鉄筋量（鉄筋比目安）',
    checks?.ratio?.ok === false ? 'warn' : true,
    checks?.ratio?.summary || `単位鉄筋量 ${toNum(checks?.ratio?.rebarRatioKgM3, 0)} kg/m³`
  );

  if (stability && typeof stability === 'object') {
    const loadCaseLabel = (stabParams?.loadCase || stability?.params?.loadCase) === 'seismic'
      ? '地震時L1'
      : '常時';
    const stabOk = stability.stabilityOk ?? stability.stability?.ok ?? null;
    const fs = stability.stability?.sliding?.Fs;
    const eAbs = stability.stability?.overturning?.eAbs;
    const qMax = stability.stability?.bearing?.qMax;
    const qaEff = stability.stability?.bearing?.qaEff;
    addCheckRow(
      chkIdx++,
      `全体安定照査（${loadCaseLabel}）`,
      stabOk,
      `滑動 Fs=${toNum(fs, 0).toFixed(2)} / 転倒 |e|=${toNum(eAbs, 0).toFixed(3)}m / 地盤反力 qmax=${toNum(qMax, 0).toFixed(1)} (許容 ${toNum(qaEff, 0).toFixed(1)} kN/m²)`
    );

    const secOk = stability.sectionOk ?? stability.sections?.ok ?? null;
    const uStem = toNum(stability.sections?.stem?.utilRatio, 0);
    const uToe = toNum(stability.sections?.toe?.utilRatio, 0);
    const uHeel = toNum(stability.sections?.heel?.utilRatio, 0);
    addCheckRow(
      chkIdx++,
      `主要断面照査（${loadCaseLabel}）`,
      secOk,
      `竪壁比率=${uStem.toFixed(2)} / つま先版=${uToe.toFixed(2)} / かかと版=${uHeel.toFixed(2)}（1.00以下でOK）`
    );

    if (stability.seatCheck || stability.viz?.seat) {
      const seat = stability.seatCheck || stability.viz.seat;
      addCheckRow(
        chkIdx++,
        '桁かかり長 SE・縁端距離照査',
        seat.ok ?? stability.seatOk ?? null,
        `実桁かかり長 SE=${round0(seat.seActualMm)}mm（必要 ${round0(seat.seReqMm)}mm・余裕 ${round0(toNum(seat.seActualMm, 0) - toNum(seat.seReqMm, 0))}mm）`
      );
    }
  } else {
    addCheckRow(
      chkIdx++,
      '安定・断面照査連携',
      null,
      '安定計算結果未指定のため配筋モデル単体で数量集計しています'
    );
  }

  sb.addBlankRow(9);

  // 3. 工種別数量・概算直接工事費 総括表
  sb.addMergedRow('3. 工種別数量・概算直接工事費 総括表（シート間ライブ数式連動）', colSpan, ST.SECTION, 22);
  sb.addRow(
    [
      cStr('No', ST.TH),
      cStr('工種・細別', ST.TH_LEFT),
      cStr('数量', ST.TH),
      cStr('単位', ST.TH),
      cStr('概算単価\n[円]', ST.TH),
      cStr('概算金額\n[円]', ST.TH),
      cStr('算出根拠・連動参照先', ST.TH_LEFT),
    ],
    { height: 28 }
  );

  const s2Q = quoteSheet(SHEET_NAMES[1]);
  const s3Q = quoteSheet(SHEET_NAMES[2]);

  // 行1: コンクリート工
  const concQty = sheet2.values.concreteVolM3;
  const concRate = unitRates.concretePerM3;
  const concYen = round0(concQty * concRate);
  const rConc = sb.currentRow + 1;
  sb.addRow(
    [
      cNum(1, ST.TEXT_C),
      cStr('コンクリート工（躯体）', ST.TEXT),
      cFml(`${s2Q}!G${sheet2.refs.totalRow}`, concQty, ST.DEC3),
      cStr('m³', ST.TEXT_C),
      cNum(concRate, ST.INT),
      cFml(`ROUND(C${rConc}*E${rConc},0)`, concYen, ST.INT),
      cStr(`シート「${SHEET_NAMES[1]}」躯体合計セルより自動参照`, ST.TEXT),
    ],
    { height: 22 }
  );

  // 行2: 鉄筋工
  const rebarTon = sheet3.values.rebarTotalWeightTon;
  const rebarRate = unitRates.rebarPerTon;
  const rebarYen = round0(rebarTon * rebarRate);
  const rRebar = sb.currentRow + 1;
  sb.addRow(
    [
      cNum(2, ST.TEXT_C),
      cStr('鉄筋工（異形棒鋼・加工組立）', ST.TEXT),
      cFml(`ROUND(${s3Q}!I${sheet3.refs.rebarSumRow}/1000,3)`, rebarTon, ST.DEC3),
      cStr('t', ST.TEXT_C),
      cNum(rebarRate, ST.INT),
      cFml(`ROUND(C${rRebar}*E${rRebar},0)`, rebarYen, ST.INT),
      cStr(`シート「${SHEET_NAMES[2]}」総質量(kg)÷1000（支承アンカー除く）`, ST.TEXT),
    ],
    { height: 22 }
  );

  // 行3: 型枠工
  const formM2 = sheet2.values.formworkAreaM2;
  const formRate = unitRates.formworkPerM2;
  const formYen = round0(formM2 * formRate);
  const rForm = sb.currentRow + 1;
  sb.addRow(
    [
      cNum(3, ST.TEXT_C),
      cStr('型枠工（躯体一般・翼壁型枠）', ST.TEXT),
      cFml(`${s2Q}!H${sheet2.refs.totalRow}`, formM2, ST.DEC2),
      cStr('m²', ST.TEXT_C),
      cNum(formRate, ST.INT),
      cFml(`ROUND(C${rForm}*E${rForm},0)`, formYen, ST.INT),
      cStr(`シート「${SHEET_NAMES[1]}」型枠面積合計セルより自動参照`, ST.TEXT),
    ],
    { height: 22 }
  );

  // 行4: 支承工
  const nBearings = sheet2.values.nBearings;
  const bearingRate = unitRates.bearingPerUnit;
  const bearingYen = round0(nBearings * bearingRate);
  const rBearing = sb.currentRow + 1;
  sb.addRow(
    [
      cNum(4, ST.TEXT_C),
      cStr('支承工（製作・据付概算）', ST.TEXT),
      cNum(nBearings, ST.INT),
      cStr('基', ST.TEXT_C),
      cNum(bearingRate, ST.INT),
      cFml(`ROUND(C${rBearing}*E${rBearing},0)`, bearingYen, ST.INT),
      cStr(`支承台座 ${nBearings} 基分（支承アンカーボルト含む概算）`, ST.TEXT),
    ],
    { height: 22 }
  );

  // 行5: 場所打ち杭工
  const pileRate = getPileRatePerM(unitRates, pileInfo.pileDia);
  const pileQty = pileInfo.isPile ? pileInfo.pileTotalLenM : 0;
  const pileYen = round0(pileQty * pileRate);
  const rPile = sb.currentRow + 1;
  sb.addRow(
    [
      cNum(5, ST.TEXT_C),
      cStr(pileInfo.isPile ? `場所打ち杭工（φ${pileInfo.pileDia}mm）` : '場所打ち杭工', ST.TEXT),
      pileInfo.isPile
        ? cFml(`${pileInfo.pileCount}*${pileInfo.pileDesignLenM}`, pileQty, ST.DEC1)
        : cNum(0, ST.DEC1),
      cStr('m', ST.TEXT_C),
      cNum(pileRate, ST.INT),
      cFml(`ROUND(C${rPile}*E${rPile},0)`, pileYen, ST.INT),
      cStr(
        pileInfo.isPile
          ? `杭 ${pileInfo.pileCount}本 × 想定長 ${pileInfo.pileDesignLenM}m（参考杭Con ${pileInfo.pileVolM3.toFixed(3)}m³）`
          : '直接基礎のため対象外',
        ST.TEXT
      ),
    ],
    { height: 22 }
  );

  // 概算直接工事費 合計行
  const totalCostYen = concYen + rebarYen + formYen + bearingYen + pileYen;
  const rCostTotal = sb.addRow(
    [
      cStr('概算直接工事費 合計（税抜目安）', ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cPad(ST.TOT_LABEL),
      cFml(`SUM(F${rConc}:F${rPile})`, totalCostYen, ST.TOT_INT),
      cStr('仮設費・土工費・共通仮設費・現場管理費・消費税は別途', ST.TOT_TEXT),
    ],
    { height: 25 }
  );
  sb.merge(rCostTotal, 1, rCostTotal, 5);

  sb.addBlankRow(8);

  // 4. 主要設計・積算指標（シート間連動）
  sb.addMergedRow('4. 主要設計・数量指標（自動連動）', colSpan, ST.SECTION, 22);

  const rebarRatioVal = concQty > 0 ? round1(sheet3.values.rebarTotalWeightKg / concQty) : 0;
  const rRatio = sb.addRow(
    [
      cStr('単位鉄筋量（鉄筋比）', ST.ACC_LABEL),
      cPad(ST.ACC_LABEL),
      cFml(`IF(${s2Q}!G${sheet2.refs.totalRow}>0,ROUND(${s3Q}!I${sheet3.refs.rebarSumRow}/${s2Q}!G${sheet2.refs.totalRow},1),0)`, rebarRatioVal, ST.ACC_DEC1),
      cStr('kg/m³', ST.TEXT_C),
      cStr('推奨目安', ST.LABEL),
      cStr('65.0 〜 140.0 kg/m³', ST.TEXT_C),
      cStr('鉄筋総質量(kg) ÷ 躯体コンクリート体積(m³)', ST.MUTED),
    ],
    { height: 22 }
  );
  sb.merge(rRatio, 1, rRatio, 2);

  const unitCostPerM3 = concQty > 0 ? round0(totalCostYen / concQty) : 0;
  const rUnitCost = sb.addRow(
    [
      cStr('躯体 1m³ あたり概算直接工事費', ST.ACC_LABEL),
      cPad(ST.ACC_LABEL),
      cFml(`IF(C${rConc}>0,ROUND(F${rCostTotal}/C${rConc},0),0)`, unitCostPerM3, ST.ACC_INT),
      cStr('円/m³', ST.TEXT_C),
      cStr('鉄筋総本数 / 総延長', ST.LABEL),
      cFml(`${s3Q}!E${sheet3.refs.rebarSumRow}`, sheet3.values.rebarTotalCount, ST.INT),
      cStr(`鉄筋総延長 ${sheet3.values.rebarTotalLenM.toFixed(2)} m（支承アンカー ${sheet3.values.anchorTotalCount} 本別計上）`, ST.MUTED),
    ],
    { height: 22 }
  );
  sb.merge(rUnitCost, 1, rUnitCost, 2);

  sb.addDisclaimerRow(colSpan);

  return {
    builder: sb,
    refs: {
      rConc,
      rRebar,
      rForm,
      rBearing,
      rPile,
      rCostTotal,
      rRatio,
      rUnitCost,
    },
    values: {
      concreteVolM3: concQty,
      formworkAreaM2: formM2,
      rebarWeightTon: rebarTon,
      totalCostYen,
      rebarRatioKgM3: rebarRatioVal,
    },
  };
}

// ============================================================================
// シート4: 3案比較表
// ============================================================================

function computeRebarWeightTonLikeSheet3(model) {
  const barList = Array.isArray(model?.barList) ? model.barList : [];
  const rebarBars = barList.filter((b) => !b?.isAnchor && b?.mark !== 'ANC');
  if (rebarBars.length === 0) return null;
  let sumKg = 0;
  for (const b of rebarBars) {
    const count = round0(b.count);
    const unitLenMm = round1(b.unitLenMm);
    const totalLenM = round2((count * unitLenMm) / 1000);
    const unitWt = toNum(b.unitWeightKgM, 0);
    sumKg += round1(totalLenM * unitWt);
  }
  return round3(round1(sumKg) / 1000);
}

function normalizeAlternativeEntry(alt, idx, unitRates, recommendedId) {
  const dr = alt?.designResult || {};
  const m = dr.model || alt?.model || {};
  const p = dr.cadParams || m.params || {};
  const g = m.geom || {};
  const q = m.quantities || {};
  const metrics = alt?.metrics || {};

  const hasModelGeom = Boolean(m && m.geom && m.geom.Bf);
  const bd = extractConcreteBreakdown(m);
  const pileInfo = extractPileInfo(m);
  const sheet3RebarTon = computeRebarWeightTonLikeSheet3(m);

  // シート1/2/3と同一丸め基準を優先してブック内の金額・数量を1円単位で完全一致させる
  const concreteVolM3 = round3(
    hasModelGeom ? bd.totalVolM3 : (metrics.concreteVolM3 != null ? toNum(metrics.concreteVolM3) : bd.totalVolM3)
  );
  const formworkAreaM2 = round2(
    hasModelGeom ? bd.totalFormM2 : (metrics.formworkAreaM2 != null ? toNum(metrics.formworkAreaM2) : bd.totalFormM2)
  );
  const rebarWeightTon = round3(
    sheet3RebarTon != null ? sheet3RebarTon : (metrics.rebarWeightTon != null ? toNum(metrics.rebarWeightTon) : toNum(q.rebarWeightTon, 0))
  );
  const nBearings = bd.nBearings;
  const pileLenM = pileInfo.isPile ? pileInfo.pileTotalLenM : 0;
  const pileRate = getPileRatePerM(unitRates, pileInfo.pileDia);

  const stabN = dr.stabNormal || null;
  const stabS = dr.stabSeismic || null;

  const fsNormal = metrics.fsNormal ?? stabN?.stability?.sliding?.Fs ?? null;
  const fsSeismic = metrics.fsSeismic ?? stabS?.stability?.sliding?.Fs ?? null;
  const seMarginMm =
    metrics.seMarginMm ??
    (stabS?.seatCheck
      ? round0(toNum(stabS.seatCheck.seActualMm) - toNum(stabS.seatCheck.seReqMm))
      : stabN?.seatCheck
        ? round0(toNum(stabN.seatCheck.seActualMm) - toNum(stabN.seatCheck.seReqMm))
        : null);

  const calcMaxUtil = (s) => {
    if (!s?.sections) return null;
    return Math.max(
      toNum(s.sections.stem?.utilRatio, 0),
      toNum(s.sections.toe?.utilRatio, 0),
      toNum(s.sections.heel?.utilRatio, 0)
    );
  };
  const maxSectionUtil =
    metrics.maxSectionUtil ??
    (stabS && stabN
      ? round2(Math.max(calcMaxUtil(stabN) || 0, calcMaxUtil(stabS) || 0))
      : calcMaxUtil(stabS || stabN));

  const minClearMm = metrics.minClearMm ?? m.checks?.spacing?.clearMm ?? null;
  const clashCount = metrics.clashCount ?? m.checks?.clash?.count ?? (Array.isArray(m.clashes) ? m.clashes.length : 0);
  const solvedAll =
    metrics.solvedAll != null
      ? Boolean(metrics.solvedAll)
      : Boolean(m.checks?.overallOk && (!stabN || stabN.overallStabilityOk) && (!stabS || stabS.overallStabilityOk));

  const isRecommended = Boolean(recommendedId && alt?.id && alt.id === recommendedId);
  const fallbackLabel = `案${String.fromCharCode(65 + idx)}`;

  return {
    id: alt?.id || `alt_${idx + 1}`,
    label: alt?.label || fallbackLabel,
    badge: alt?.badge || '',
    tagline: alt?.tagline || '',
    highlights: Array.isArray(alt?.highlights) ? alt.highlights : [],
    isRecommended,
    H: round0(g.H ?? toNum(p.tf, 1100) + toNum(p.Hs, 3800) + toNum(p.Hp, 1600)),
    W: round0(g.W ?? p.W ?? 8000),
    Bf: round0(g.Bf ?? p.Bf ?? 4500),
    Btoe: round0(g.Btoe ?? p.Btoe ?? 1200),
    tf: round0(g.tf ?? p.tf ?? 1100),
    ts: round0(g.ts ?? p.ts ?? 1550),
    Hs: round0(g.Hs ?? p.Hs ?? 3800),
    Hp: round0(g.Hp ?? p.Hp ?? 1600),
    mainSpec: `D${toNum(p.mainDia, 29)}@${toNum(p.mainPitch, 150)}(${toNum(p.mainLayers, 1)}段)`,
    footSpec: `D${toNum(p.footDia, 25)}@${toNum(p.footPitch, 150)}`,
    cover: round0(p.cover ?? 80),
    foundationLabel: pileInfo.isPile ? `杭基礎 φ${pileInfo.pileDia}×${pileInfo.pileCount}本` : '直接基礎',
    concreteVolM3,
    formworkAreaM2,
    rebarWeightTon,
    nBearings,
    pileLenM,
    pileRate,
    minClearMm,
    clashCount: round0(clashCount),
    fsNormal,
    fsSeismic,
    seMarginMm,
    maxSectionUtil,
    solvedAll,
  };
}

function buildComparisonSheet(model, stability, stabParams, sheet1, sheet2, sheet3, unitRates, options, meta) {
  const comp = options?.comparison;
  const hasComparison = Boolean(comp && Array.isArray(comp.alternatives) && comp.alternatives.length > 0);

  let entries;
  if (hasComparison) {
    entries = comp.alternatives.map((alt, idx) =>
      normalizeAlternativeEntry(alt, idx, unitRates, comp.recommendedId)
    );
  } else {
    // 単一案フォールバック（4シート構成を厳守）
    const loadCase = stabParams?.loadCase || stability?.params?.loadCase || 'normal';
    const singleAlt = {
      id: 'current',
      label: '現在設計案',
      badge: '現行モデル',
      tagline: '現在表示中の逆T式橋台パラメータによる設計モデル',
      highlights: [
        `全高 H=${meta.H}mm / 橋台幅 W=${meta.W}mm / フーチング Bf=${meta.Bf}mm`,
        `竪壁主筋 D${meta.mainDia}@${meta.mainPitch}(${meta.mainLayers}段) / 底版主筋 D${meta.footDia}@${meta.footPitch}`,
        '3案自動比較を実行すると、経済断面案・施工性重視案・断面余裕案の横並び比較が出力されます。',
      ],
      designResult: {
        cadParams: model?.params || {},
        model,
        stabNormal: loadCase === 'normal' ? stability : null,
        stabSeismic: loadCase === 'seismic' ? stability : null,
      },
      metrics: {
        concreteVolM3: sheet2.values.concreteVolM3,
        formworkAreaM2: sheet2.values.formworkAreaM2,
        rebarWeightTon: sheet3.values.rebarTotalWeightTon,
        rebarRatioKgM3: sheet1.values.rebarRatioKgM3,
        totalCostYen: sheet1.values.totalCostYen,
        minClearMm: model?.checks?.spacing?.clearMm ?? null,
        clashCount: model?.checks?.clash?.count ?? (Array.isArray(model?.clashes) ? model.clashes.length : 0),
        solvedAll: Boolean(model?.checks?.overallOk && (!stability || stability.overallStabilityOk)),
      },
    };
    entries = [normalizeAlternativeEntry(singleAlt, 0, unitRates, null)];
  }

  const nAlts = entries.length;
  const colWidths = [26, 10, ...entries.map(() => 22), 34];
  const colSpan = 2 + nAlts + 1;
  const sb = new SheetBuilder(SHEET_NAMES[3], colWidths);

  sb.addMergedRow(
    hasComparison
      ? `逆T式橋台 3案比較検討表（${meta.projectName}）`
      : `逆T式橋台 設計案整理表・比較シート（${meta.projectName}）`,
    colSpan,
    ST.TITLE,
    28
  );
  sb.addMergedRow(
    hasComparison
      ? `比較案数: ${nAlts} 案（基準案: ${entries[0].label}）｜ 作成日: ${meta.dateStr}`
      : `現在設計案の単独出力（3案比較未実行時フォールバック）｜ 作成日: ${meta.dateStr}`,
    colSpan,
    ST.SUBTITLE,
    20
  );
  sb.addBlankRow(8);

  // ヘッダ行
  const headerCells = [
    cStr('比較項目', ST.TH_LEFT),
    cStr('単位', ST.TH),
    ...entries.map((e) =>
      cStr(
        `${e.label}${e.isRecommended ? ' ★推奨' : ''}${e.badge ? `\n(${e.badge})` : ''}`,
        e.isRecommended ? ST.REC_TH : ST.TH
      )
    ),
    cStr('比較基準・備考', ST.TH_LEFT),
  ];
  sb.addRow(headerCells, { height: 32 });

  // 1. 案の概要
  sb.addMergedRow('1. 設計方針・選定概要', colSpan, ST.SECTION, 21);
  sb.addRow(
    [
      cStr('選定方針・特徴', ST.LABEL),
      cStr('-', ST.TEXT_C),
      ...entries.map((e) => cStr(e.tagline || '-', ST.TEXT_WRAP)),
      cStr('各案の設計コンセプト', ST.MUTED),
    ],
    { height: 34 }
  );
  sb.addRow(
    [
      cStr('推奨区分', ST.LABEL),
      cStr('-', ST.TEXT_C),
      ...entries.map((e) => cStr(e.isRecommended ? '★ 推奨案' : (hasComparison ? '比較案' : '現在案'), e.isRecommended ? ST.OK : ST.TEXT_C)),
      cStr('総合バランス評価', ST.MUTED),
    ],
    { height: 22 }
  );

  // 2. 断面・配筋諸元
  sb.addMergedRow('2. 主要断面寸法・配筋仕様', colSpan, ST.SECTION, 21);
  const addSimpleCompRow = (label, unit, getter, style, note = '') => {
    sb.addRow(
      [
        cStr(label, ST.LABEL),
        cStr(unit, ST.TEXT_C),
        ...entries.map((e) => {
          const val = getter(e);
          if (val === null || val === undefined || val === '') return cStr('-', ST.TEXT_C);
          return typeof val === 'number' ? cNum(val, style) : cStr(val, style);
        }),
        cStr(note, ST.MUTED),
      ],
      { height: 21 }
    );
  };

  addSimpleCompRow('橋台全高 H', 'mm', (e) => e.H, ST.INT, 'tf + Hs + Hp');
  addSimpleCompRow('橋台幅 W', 'mm', (e) => e.W, ST.INT, '橋軸直角方向全幅');
  addSimpleCompRow('フーチング幅 Bf', 'mm', (e) => e.Bf, ST.INT, '底版全長');
  addSimpleCompRow('つま先長 Btoe / 底版厚 tf', 'mm', (e) => `${e.Btoe} / ${e.tf}`, ST.TEXT_C, 'つま先突出・底版厚');
  addSimpleCompRow('竪壁厚 ts / 竪壁高 Hs', 'mm', (e) => `${e.ts} / ${e.Hs}`, ST.TEXT_C, '躯体壁諸元');
  addSimpleCompRow('基礎形式', '-', (e) => e.foundationLabel, ST.TEXT_C, '直接基礎 / 場所打ち杭');
  addSimpleCompRow('竪壁背面主鉄筋', '-', (e) => e.mainSpec, ST.TEXT_C, '径@ピッチ(段数)');
  addSimpleCompRow('底版主鉄筋 / 純かぶり', '-', (e) => `${e.footSpec} / c=${e.cover}mm`, ST.TEXT_C, '底版配筋・かぶり');

  // 3. 主要数量比較
  sb.addMergedRow('3. 主要数量比較', colSpan, ST.SECTION, 21);
  const rVol = sb.addRow(
    [
      cStr('躯体コンクリート量', ST.LABEL),
      cStr('m³', ST.TEXT_C),
      ...entries.map((e) => cNum(e.concreteVolM3, ST.DEC3)),
      cStr('フーチング〜支承台座合計', ST.MUTED),
    ],
    { height: 21 }
  );
  const rForm = sb.addRow(
    [
      cStr('型枠面積', ST.LABEL),
      cStr('m²', ST.TEXT_C),
      ...entries.map((e) => cNum(e.formworkAreaM2, ST.DEC2)),
      cStr('躯体側面・翼壁型枠合計', ST.MUTED),
    ],
    { height: 21 }
  );
  const rRebar = sb.addRow(
    [
      cStr('鉄筋質量（異形棒鋼）', ST.LABEL),
      cStr('t', ST.TEXT_C),
      ...entries.map((e) => cNum(e.rebarWeightTon, ST.DEC3)),
      cStr('支承アンカーボルト除く', ST.MUTED),
    ],
    { height: 21 }
  );
  // 単位鉄筋量（ライブ数式）
  sb.addRow(
    [
      cStr('単位鉄筋量（鉄筋比）', ST.LABEL),
      cStr('kg/m³', ST.TEXT_C),
      ...entries.map((e, idx) => {
        const col = colToLetter(3 + idx);
        const val = e.concreteVolM3 > 0 ? round1((e.rebarWeightTon * 1000) / e.concreteVolM3) : 0;
        return cFml(`IF(${col}${rVol}>0,ROUND(${col}${rRebar}*1000/${col}${rVol},1),0)`, val, ST.DEC1);
      }),
      cStr('鉄筋質量(kg) ÷ コンクリート量(m³)', ST.MUTED),
    ],
    { height: 21 }
  );
  const rBrg = sb.addRow(
    [
      cStr('支承基数', ST.LABEL),
      cStr('基', ST.TEXT_C),
      ...entries.map((e) => cNum(e.nBearings, ST.INT)),
      cStr('ペデスタル・支承装置基数', ST.MUTED),
    ],
    { height: 21 }
  );
  const rPile = sb.addRow(
    [
      cStr('場所打ち杭 総延長', ST.LABEL),
      cStr('m', ST.TEXT_C),
      ...entries.map((e) => cNum(e.pileLenM, ST.DEC1)),
      cStr('直接基礎案は 0.0 m', ST.MUTED),
    ],
    { height: 21 }
  );

  // 4. 概算直接工事費比較（すべてライブ数式）
  sb.addMergedRow('4. 概算直接工事費比較（ライブ数式算出・税抜目安）', colSpan, ST.SECTION, 21);

  const concYens = entries.map((e) => round0(e.concreteVolM3 * unitRates.concretePerM3));
  const rebarYens = entries.map((e) => round0(e.rebarWeightTon * unitRates.rebarPerTon));
  const formYens = entries.map((e) => round0(e.formworkAreaM2 * unitRates.formworkPerM2));
  const brgYens = entries.map((e) => round0(e.nBearings * unitRates.bearingPerUnit));
  const pileYens = entries.map((e) => round0(e.pileLenM * e.pileRate));
  const totalYens = entries.map((_, i) => concYens[i] + rebarYens[i] + formYens[i] + brgYens[i] + pileYens[i]);

  const rCostConc = sb.addRow(
    [
      cStr('コンクリート工', ST.LABEL),
      cStr('円', ST.TEXT_C),
      ...entries.map((_, idx) => {
        const col = colToLetter(3 + idx);
        return cFml(`ROUND(${col}${rVol}*${unitRates.concretePerM3},0)`, concYens[idx], ST.INT);
      }),
      cStr(`単価 ${unitRates.concretePerM3.toLocaleString('ja-JP')} 円/m³`, ST.MUTED),
    ],
    { height: 21 }
  );
  sb.addRow(
    [
      cStr('鉄筋工', ST.LABEL),
      cStr('円', ST.TEXT_C),
      ...entries.map((_, idx) => {
        const col = colToLetter(3 + idx);
        return cFml(`ROUND(${col}${rRebar}*${unitRates.rebarPerTon},0)`, rebarYens[idx], ST.INT);
      }),
      cStr(`単価 ${unitRates.rebarPerTon.toLocaleString('ja-JP')} 円/t`, ST.MUTED),
    ],
    { height: 21 }
  );
  sb.addRow(
    [
      cStr('型枠工', ST.LABEL),
      cStr('円', ST.TEXT_C),
      ...entries.map((_, idx) => {
        const col = colToLetter(3 + idx);
        return cFml(`ROUND(${col}${rForm}*${unitRates.formworkPerM2},0)`, formYens[idx], ST.INT);
      }),
      cStr(`単価 ${unitRates.formworkPerM2.toLocaleString('ja-JP')} 円/m²`, ST.MUTED),
    ],
    { height: 21 }
  );
  sb.addRow(
    [
      cStr('支承工', ST.LABEL),
      cStr('円', ST.TEXT_C),
      ...entries.map((_, idx) => {
        const col = colToLetter(3 + idx);
        return cFml(`ROUND(${col}${rBrg}*${unitRates.bearingPerUnit},0)`, brgYens[idx], ST.INT);
      }),
      cStr(`単価 ${unitRates.bearingPerUnit.toLocaleString('ja-JP')} 円/基`, ST.MUTED),
    ],
    { height: 21 }
  );
  const rCostPile = sb.addRow(
    [
      cStr('場所打ち杭工', ST.LABEL),
      cStr('円', ST.TEXT_C),
      ...entries.map((e, idx) => {
        const col = colToLetter(3 + idx);
        return cFml(`ROUND(${col}${rPile}*${e.pileRate},0)`, pileYens[idx], ST.INT);
      }),
      cStr('杭径別単価 × 杭総延長（直接基礎は0円）', ST.MUTED),
    ],
    { height: 21 }
  );

  // 概算直接工事費 合計行
  const rCostTotal = sb.addRow(
    [
      cStr('概算直接工事費 合計', ST.TOT_LABEL),
      cStr('円', ST.TOT_LABEL),
      ...entries.map((_, idx) => {
        const col = colToLetter(3 + idx);
        return cFml(`SUM(${col}${rCostConc}:${col}${rCostPile})`, totalYens[idx], ST.TOT_INT);
      }),
      cStr('5工種合計（税抜・概算目安）', ST.TOT_TEXT),
    ],
    { height: 24 }
  );

  // 基準案比 コスト差 [円] & コスト差率 [%]
  const baseTotal = totalYens[0] || 0;
  sb.addRow(
    [
      cStr(`基準案（${entries[0].label}）比 コスト差`, ST.ACC_LABEL),
      cStr('円', ST.TEXT_C),
      ...entries.map((_, idx) => {
        const col = colToLetter(3 + idx);
        const diff = totalYens[idx] - baseTotal;
        return cFml(`${col}${rCostTotal}-$C$${rCostTotal}`, diff, ST.DIFF_INT);
      }),
      cStr('各案合計 − 基準案合計', ST.MUTED),
    ],
    { height: 21 }
  );
  sb.addRow(
    [
      cStr(`基準案（${entries[0].label}）比 コスト差率`, ST.ACC_LABEL),
      cStr('%', ST.TEXT_C),
      ...entries.map((_, idx) => {
        const col = colToLetter(3 + idx);
        const diffPct = baseTotal > 0 ? round1(((totalYens[idx] - baseTotal) / baseTotal) * 100) : 0;
        return cFml(
          `IF($C$${rCostTotal}>0,ROUND((${col}${rCostTotal}-$C$${rCostTotal})/$C$${rCostTotal}*100,1),0)`,
          diffPct,
          ST.DIFF_PCT
        );
      }),
      cStr('基準案を 0.0% とした増減率', ST.MUTED),
    ],
    { height: 21 }
  );

  // 5. 施工性・安全性照査比較
  sb.addMergedRow('5. 施工性・安定・断面照査 比較', colSpan, ST.SECTION, 21);
  addSimpleCompRow('最小鉄筋純あき', 'mm', (e) => e.minClearMm, ST.DEC1, 'バイブレーター推奨 60mm以上');
  addSimpleCompRow('3D鉄筋干渉件数', '件', (e) => e.clashCount, ST.INT, '0件でOK');
  addSimpleCompRow('常時 滑動安全率 Fs', '-', (e) => e.fsNormal, ST.DEC2, '許容目安 1.50以上');
  addSimpleCompRow('地震時L1 滑動安全率 Fs', '-', (e) => e.fsSeismic, ST.DEC2, '許容目安 1.20以上');
  addSimpleCompRow('桁かかり長 SE 余裕', 'mm', (e) => e.seMarginMm, ST.INT, '実SE − 必要SE（0mm以上）');
  addSimpleCompRow('断面照査 最大利用率', '-', (e) => e.maxSectionUtil, ST.DEC2, '1.00以下でOK');

  sb.addRow(
    [
      cStr('総合照査判定', ST.LABEL),
      cStr('-', ST.TEXT_C),
      ...entries.map((e) => cStr(e.solvedAll ? '全照査 OK' : '要確認', e.solvedAll ? ST.OK : ST.NG)),
      cStr('配筋・干渉・安定・断面総合判定', ST.MUTED),
    ],
    { height: 23 }
  );

  // 6. 各案ハイライト
  sb.addMergedRow('6. 各案の主な特徴・技術所見', colSpan, ST.SECTION, 21);
  sb.addRow(
    [
      cStr('特徴・評価ポイント', ST.LABEL),
      cStr('-', ST.TEXT_C),
      ...entries.map((e) =>
        cStr(
          e.highlights.length > 0 ? e.highlights.map((h) => `・${h}`).join('\n') : '-',
          ST.TEXT_WRAP
        )
      ),
      cStr('概略検討時の比較所見', ST.MUTED),
    ],
    { height: 58 }
  );

  sb.addDisclaimerRow(colSpan);

  return {
    builder: sb,
    refs: {
      rVol,
      rForm,
      rRebar,
      rBrg,
      rPile,
      rCostConc,
      rCostPile,
      rCostTotal,
    },
    values: {
      alternativeCount: nAlts,
      hasComparison,
      totalYens,
    },
  };
}

// ============================================================================
// OOXML パッケージ周辺 XML 生成
// ============================================================================

function buildContentTypesXml(sheetCount) {
  const sheetOverrides = [];
  for (let i = 1; i <= sheetCount; i++) {
    sheetOverrides.push(
      `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    );
  }
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
    sheetOverrides.join('') +
    `</Types>`
  );
}

function buildRootRelsXml() {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`
  );
}

function buildWorkbookXml(sheetNames) {
  const sheetsXml = sheetNames
    .map(
      (name, idx) =>
        `<sheet name="${xmlEsc(name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
    )
    .join('');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="14400"/></bookViews>` +
    `<sheets>${sheetsXml}</sheets>` +
    `<calcPr calcId="191029" fullCalcOnLoad="1"/>` +
    `</workbook>`
  );
}

function buildWorkbookRelsXml(sheetCount) {
  const rels = [];
  for (let i = 1; i <= sheetCount; i++) {
    rels.push(
      `<Relationship Id="rId${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i}.xml"/>`
    );
  }
  rels.push(
    `<Relationship Id="rId${sheetCount + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
  );
  rels.push(
    `<Relationship Id="rId${sheetCount + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`
  );
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    rels.join('') +
    `</Relationships>`
  );
}

// ============================================================================
// 公開 API
// ============================================================================

/**
 * 逆T式橋台モデル・安定照査結果・3案比較結果から、4シート構成ワークブックの
 * 論理データおよびサマリーを構築する。
 *
 * @param {object} model - generateAbutmentModel() の戻り値
 * @param {object | null} stability - computeAbutmentStability() の戻り値（null 可）
 * @param {object | null} stabParams - 安定計算パラメータ（null 可）
 * @param {object} options - { projectName, comparison, unitRates, date }
 */
export function buildQuantityWorkbookData(model, stability = null, stabParams = null, options = {}) {
  const safeModel = model && typeof model === 'object' ? model : {};
  const p = safeModel.params || {};
  const g = safeModel.geom || {};
  const unitRates = resolveUnitRates(options);

  const projectName = String(
    options?.projectName || options?.comparison?.spec?.projectName || 'A1橋台'
  ).trim() || 'A1橋台';

  const dateStr = formatDate(options?.date);
  const meta = {
    projectName,
    dateStr,
    H: round0(g.H ?? toNum(p.tf, 1100) + toNum(p.Hs, 3800) + toNum(p.Hp, 1600)),
    W: round0(g.W ?? p.W ?? 8000),
    Bf: round0(g.Bf ?? p.Bf ?? 4500),
    tf: round0(g.tf ?? p.tf ?? 1100),
    mainDia: round0(p.mainDia ?? 29),
    mainPitch: round0(p.mainPitch ?? 150),
    mainLayers: round0(p.mainLayers ?? 1),
    footDia: round0(p.footDia ?? 25),
    footPitch: round0(p.footPitch ?? 150),
    distDia: round0(p.distDia ?? 16),
    distPitch: round0(p.distPitch ?? 200),
    cover: round0(p.cover ?? 80),
  };

  // 参照先（シート2・シート3）を先に構築し、シート間数式参照の行番号を厳密確定する
  const sheet2 = buildConcreteSheet(safeModel, meta);
  const sheet3 = buildRebarSheet(safeModel, meta);
  const sheet1 = buildSummarySheet(safeModel, stability, stabParams, sheet2, sheet3, unitRates, meta);
  const sheet4 = buildComparisonSheet(safeModel, stability, stabParams, sheet1, sheet2, sheet3, unitRates, options, meta);

  const builders = [sheet1.builder, sheet2.builder, sheet3.builder, sheet4.builder];
  const formulaCount = builders.reduce((s, b) => s + b.formulaCount, 0);
  const safeFilePart = sanitizeFilenamePart(projectName, 'A1橋台');
  const suffix = sheet4.values.hasComparison ? '数量計算書_3案比較' : '数量計算書';
  const filenameSuggestion = `${safeFilePart}_${suffix}.xlsx`;

  const summary = {
    concreteVolM3: sheet1.values.concreteVolM3,
    formworkAreaM2: sheet1.values.formworkAreaM2,
    rebarWeightTon: sheet1.values.rebarWeightTon,
    totalCostYen: sheet1.values.totalCostYen,
    sheetCount: builders.length,
    formulaCount,
  };

  return {
    meta,
    unitRates,
    sheetNames: [...SHEET_NAMES],
    filenameSuggestion,
    summary,
    sheets: {
      summary: sheet1,
      concrete: sheet2,
      rebar: sheet3,
      comparison: sheet4,
    },
    builders,
  };
}

/**
 * 計算式入り Excel 数量計算書・3案比較ブック (.xlsx) をバイナリ (Uint8Array) として出力する。
 *
 * @param {object} model - generateAbutmentModel() の戻り値
 * @param {object | null} stability - computeAbutmentStability() の戻り値（null 可）
 * @param {object | null} stabParams - 安定計算パラメータ（null 可）
 * @param {object} options - { projectName, comparison, unitRates, date }
 * @returns {{
 *   bytes: Uint8Array,
 *   sheetNames: string[],
 *   filenameSuggestion: string,
 *   summary: {
 *     concreteVolM3: number,
 *     formworkAreaM2: number,
 *     rebarWeightTon: number,
 *     totalCostYen: number,
 *     sheetCount: number,
 *     formulaCount: number
 *   }
 * }}
 */
export function exportQuantityXlsx(model, stability = null, stabParams = null, options = {}) {
  const wb = buildQuantityWorkbookData(model, stability, stabParams, options);
  const sst = new SharedStringsTable();

  const sheetXmlFiles = wb.builders.map((builder, idx) => ({
    name: `xl/worksheets/sheet${idx + 1}.xml`,
    content: builder.toXml(sst, idx === 0),
  }));

  const zipEntries = [
    { name: '[Content_Types].xml', content: buildContentTypesXml(wb.builders.length) },
    { name: '_rels/.rels', content: buildRootRelsXml() },
    { name: 'xl/workbook.xml', content: buildWorkbookXml(wb.sheetNames) },
    { name: 'xl/_rels/workbook.xml.rels', content: buildWorkbookRelsXml(wb.builders.length) },
    { name: 'xl/styles.xml', content: buildStylesXml() },
    { name: 'xl/sharedStrings.xml', content: sst.toXml() },
    ...sheetXmlFiles,
  ];

  const timestampDate =
    options?.date instanceof Date && !Number.isNaN(options.date.getTime())
      ? options.date
      : new Date();
  const bytes = buildZipStore(zipEntries, timestampDate);

  return {
    bytes,
    sheetNames: wb.sheetNames,
    filenameSuggestion: wb.filenameSuggestion,
    summary: wb.summary,
  };
}
