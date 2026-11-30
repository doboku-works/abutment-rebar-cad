// ============================================================================
// ABUTMENT REBAR CAD — Three.js 3D CAD ビューア (viewer/scene3d.js)
// 逆T式橋台コンクリート躯体・高速InstancedMesh配筋・自由断面スライス・
// 3D干渉ターゲットスコープ可視化・2点間距離計測・レイキャスト選択・テーマ切替
// ============================================================================

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const MM_TO_M = 0.001;
const M_TO_MM = 1000;

/** 役割別鉄筋カラーパレット (ダークテーマ: 3D・2D・レイヤーパネル統一HEX) */
export const ROLE_COLORS_DARK = {
  footMain:  0x38bdf8, // #38bdf8 フーチング主鉄筋
  stemBack:  0xf87171, // #f87171 竪壁背面主鉄筋 1段目
  stemBack2: 0xfb7185, // #fb7185 竪壁背面主鉄筋 2段目
  stemFront: 0xfb923c, // #fb923c 竪壁前面主鉄筋
  dist:      0x22d3ee, // #22d3ee 配力筋
  stirrup:   0x34d399, // #34d399 帯鉄筋・タイバー
  parapet:   0xc084fc, // #c084fc 胸壁主筋・配力筋・ハンチ筋
  wing:      0xfbbf24, // #fbbf24 翼壁主筋・配力筋
  bearing:   0xf472b6, // #f472b6 支承座補強メッシュ
  anchor:    0xfde047, // #fde047 支承アンカーボルト (メタリックゴールド)
};

/** 役割別鉄筋カラーパレット (ライトテーマ: 3D・2D・レイヤーパネル統一HEX) */
export const ROLE_COLORS_LIGHT = {
  footMain:  0x2563eb, // #2563eb
  stemBack:  0xdc2626, // #dc2626
  stemBack2: 0xe11d48, // #e11d48
  stemFront: 0xea580c, // #ea580c
  dist:      0x0891b2, // #0891b2
  stirrup:   0x059669, // #059669
  parapet:   0x7c3aed, // #7c3aed
  wing:      0xd97706, // #d97706
  bearing:   0xdb2777, // #db2777
  anchor:    0xca8a04, // #ca8a04
};

/** 鉄筋径別カラーパレット (ダークテーマ: 統一HEX) */
export const DIA_COLORS_DARK = {
  32: 0xef4444, // #ef4444 D32
  29: 0xf97316, // #f97316 D29
  25: 0x3b82f6, // #3b82f6 D25
  22: 0xa855f7, // #a855f7 D22
  19: 0x10b981, // #10b981 D19
  16: 0x06b6d4, // #06b6d4 D16
  13: 0x94a3b8, // #94a3b8 D13
  36: 0xfde047, // #fde047 M36 (支承アンカー)
};

/** 鉄筋径別カラーパレット (ライトテーマ: 統一HEX) */
export const DIA_COLORS_LIGHT = {
  32: 0xb91c1c, // #b91c1c D32
  29: 0xc2410c, // #c2410c D29
  25: 0x1d4ed8, // #1d4ed8 D25
  22: 0x7e22ce, // #7e22ce D22
  19: 0x047857, // #047857 D19
  16: 0x0e7490, // #0e7490 D16
  13: 0x475569, // #475569 D13
  36: 0xa16207, // #a16207 M36 (支承アンカー)
};

/** 後方互換用エクスポート */
export const ROLE_COLORS = ROLE_COLORS_DARK;
export const DIA_COLORS = DIA_COLORS_DARK;

/** テーマ別配色設定 */
const THEME_CONFIGS = {
  dark: {
    bg: 0x0b1220,
    gridMajor: 0x253852,
    gridMinor: 0x162235,
    axisAccentX: 0x7f1d1d,
    axisAccentZ: 0x1e3a5f,
    concreteXrayColor: 0x8ea9c6,
    concreteXrayOpacity: 0.15,
    concreteSolidColor: 0x8d99a8,
    edgeXrayColor: 0x72b6e3,
    edgeXrayOpacity: 0.72,
    edgeSolidColor: 0x1e293b,
    edgeSolidOpacity: 0.65,
    edgeWireColor: 0x7dd3fc,
    edgeWireOpacity: 0.9,
    steelColor: 0x475569,
    steelEdgeColor: 0x94a3b8,
    dimBaseColor: 0x253244,
    hemiSky: 0xdbeafe,
    hemiGround: 0x1e293b,
    hemiIntensity: 0.95,
    keyIntensity: 1.25,
    fillIntensity: 0.55,
    ambientIntensity: 0.28,
  },
  light: {
    bg: 0xf1f5f9,
    gridMajor: 0x94a3b8,
    gridMinor: 0xcbd5e1,
    axisAccentX: 0xfca5a5,
    axisAccentZ: 0x93c5fd,
    concreteXrayColor: 0x7a8a9c,
    concreteXrayOpacity: 0.18,
    concreteSolidColor: 0xbac4cf,
    edgeXrayColor: 0x334155,
    edgeXrayOpacity: 0.72,
    edgeSolidColor: 0x334155,
    edgeSolidOpacity: 0.75,
    edgeWireColor: 0x1e293b,
    edgeWireOpacity: 0.9,
    steelColor: 0x64748b,
    steelEdgeColor: 0x1e293b,
    dimBaseColor: 0xcbd5e1,
    hemiSky: 0xffffff,
    hemiGround: 0x94a3b8,
    hemiIntensity: 1.12,
    keyIntensity: 1.15,
    fillIntensity: 0.5,
    ambientIntensity: 0.32,
  },
};

// 再利用用の一時オブジェクト（GC抑制）
const _upY = new THREE.Vector3(0, 1, 0);
const _axisX = new THREE.Vector3(1, 0, 0);
const _tmpV1 = new THREE.Vector3();
const _tmpV2 = new THREE.Vector3();
const _tmpMid = new THREE.Vector3();
const _tmpDir = new THREE.Vector3();
const _tmpScale = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpMat4 = new THREE.Matrix4();
const _tmpSize = new THREE.Vector2();
const _tmpColor = new THREE.Color();
const _tmpColor2 = new THREE.Color();
const _highlightColor = new THREE.Color(0xffe600);
const _selectColor = new THREE.Color(0x00f5ff);
const _whiteColor = new THREE.Color(0xffffff);
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

// 標準等角視点の正規化方向ベクトル（前面 -X 側・+Z 斜め上から橋台全体を一望）
const _isoDir = new THREE.Vector3(-0.72, 0.44, 0.74).normalize();

/** 配列 [x,y,z] または {x,y,z} を Vector3 に変換 */
function toVec3(v, target = new THREE.Vector3()) {
  if (Array.isArray(v)) {
    return target.set(Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0);
  }
  if (v && typeof v === 'object') {
    return target.set(Number(v.x) || 0, Number(v.y) || 0, Number(v.z) || 0);
  }
  return target.set(0, 0, 0);
}

/** 値クランプ */
function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

/** 線形補間 */
function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** イージング (easeOutCubic) */
function easeOutCubic(t) {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

/** マテリアルのシェーダー再コンパイル対象プロパティのみ差分ガード更新 */
function updateMaterialRenderFlags(mat, { transparent, depthWrite, wireframe = false }) {
  const nextTransparent = Boolean(transparent);
  const nextDepthWrite = Boolean(depthWrite);
  const nextWireframe = Boolean(wireframe);
  const changed =
    mat.transparent !== nextTransparent ||
    mat.depthWrite !== nextDepthWrite ||
    ('wireframe' in mat && Boolean(mat.wireframe) !== nextWireframe);

  mat.transparent = nextTransparent;
  mat.depthWrite = nextDepthWrite;
  if ('wireframe' in mat) mat.wireframe = nextWireframe;
  if (changed) {
    mat.needsUpdate = true;
  }
}

/** Canvas テクスチャによるクリアな CAD 軸ラベルスプライト生成 */
function createBadgeSprite(text, bgCss, fgCss = '#ffffff', size = 64, scale = 0.32) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, size, size);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.42, 0, Math.PI * 2);
  ctx.fillStyle = bgCss;
  ctx.fill();
  ctx.lineWidth = Math.max(2, size * 0.05);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.stroke();

  ctx.fillStyle = fgCss;
  ctx.font = `700 ${Math.round(size * 0.48)}px "Segoe UI", "Meiryo", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, size / 2, size / 2 + size * 0.03);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(scale, scale, 1);
  return sprite;
}

/** 円周 LineLoop 用の頂点ジオメトリ生成 */
function createCircleLoopGeometry(radius = 1, segments = 40) {
  const pts = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, 0));
  }
  return new THREE.BufferGeometry().setFromPoints(pts);
}

/** 干渉ターゲットスコープ用の十字レチクルティックジオメトリ生成 */
function createScopeTicksGeometry(innerR = 0.065, outerR = 0.088) {
  const verts = [
    innerR, 0, 0, outerR, 0, 0,
    -innerR, 0, 0, -outerR, 0, 0,
    0, innerR, 0, 0, outerR, 0,
    0, -innerR, 0, 0, -outerR, 0,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return geo;
}

/**
 * 逆T式橋台 3D CAD ビューアクラス
 */
export class AbutmentCadScene3D {
  /**
   * @param {HTMLElement} containerEl 描画先コンテナ要素
   * @param {object} callbacks コールバック群
   *   { onHoverBar(barOrNull, worldPointMmOrNull), onSelectBar(barOrNull),
   *     onMeasureUpdate(state), onClashClick(index) }
   */
  constructor(containerEl, callbacks = {}) {
    if (!containerEl) {
      throw new Error('AbutmentCadScene3D: containerEl が指定されていません');
    }

    this.containerEl = containerEl;
    this.callbacks = callbacks || {};

    // 表示・ツール状態
    this._model = null;
    this._hasInitialCamera = false;
    this._activePreset = 'iso';
    this._concreteMode = 'xray';
    this._colorMode = 'byRole';
    this._theme = 'dark';
    this._buildStep = 6;
    this._layerVisibility = new Map();
    this._clip = { axis: 'none', ratio: 0.5 };
    this._highlightMark = null;
    this._hoveredBarId = null;
    this._selectedBarId = null;
    this._lastEnvKey = '';

    // 2点間距離計測状態
    this._measureMode = false;
    this._measureP1 = null;
    this._measureP2 = null;
    this._measureHoverPt = null;

    // モデル空間バウンディング（単位: m）
    this._bounds = {
      minX: 0,
      maxX: 5.0,
      minY: 0,
      maxY: 6.5,
      minZ: -4.0,
      maxZ: 4.0,
      center: new THREE.Vector3(2.5, 3.0, 0),
      radius: 5.5,
    };

    // カメラ補間アニメーション状態
    this._camAnim = null;
    this._elapsed = 0;
    this._lastTimeMs = performance.now();
    this._disposed = false;

    // レンダラ初期化（preserveDrawingBuffer: true で PNG 出力対応）
    const initW = Math.max(containerEl.clientWidth || 0, 1);
    const initH = Math.max(containerEl.clientHeight || 0, 1);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(initW, initH, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.localClippingEnabled = true;
    this.renderer.autoClear = false;

    const dom = this.renderer.domElement;
    dom.style.width = '100%';
    dom.style.height = '100%';
    dom.style.display = 'block';
    dom.style.outline = 'none';
    dom.style.touchAction = 'none';
    containerEl.appendChild(dom);

    // メインシーン・カメラ・コントロール
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, initW / initH, 0.05, 300);
    this.camera.position.set(-10.0, 7.2, 10.5);

    this.controls = new OrbitControls(this.camera, dom);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxDistance = 110;
    this.controls.minDistance = 0.25;
    this.controls.target.set(2.4, 2.8, 0);
    this.controls.update();

    // ユーザーがカメラを手動操作したら自動補間と自動リフィットプリセットを解除
    this._onControlStart = () => {
      this._camAnim = null;
      this._activePreset = null;
    };
    this.controls.addEventListener('start', this._onControlStart);

    // 共有クリッピング平面（常設してシェーダー再コンパイルを完全回避）
    this._clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6);
    this._clipPlanes = [this._clipPlane];
    // コンクリート打設ステップ専用クリッピング平面（通常時は constant=1e6 で完全無効）
    this._pourPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6);
    this._concreteClipPlanes = [this._clipPlane, this._pourPlane];
    this._pourElevationMm = null;
    this._pourOpacityOverride = null;

    // ライティング構築
    this._initLights();

    // 共有ジオメトリ＆マテリアル構築
    this._initSharedResources();

    // シーングループ構築
    this._envGroup = new THREE.Group();
    this._envGroup.name = 'EnvironmentGroup';
    this.scene.add(this._envGroup);

    this._concreteGroup = new THREE.Group();
    this._concreteGroup.name = 'ConcreteGroup';
    this.scene.add(this._concreteGroup);

    // 鋼製支承ベースプレート＆シュー専用グループ（Step 6 ＆ BEARING レイヤー連動）
    this._bearingSteelGroup = new THREE.Group();
    this._bearingSteelGroup.name = 'BearingSteelGroup';
    this.scene.add(this._bearingSteelGroup);

    this._rebarGroup = new THREE.Group();
    this._rebarGroup.name = 'RebarGroup';
    this.scene.add(this._rebarGroup);

    this._clashGroup = new THREE.Group();
    this._clashGroup.name = 'ClashGroup';
    this.scene.add(this._clashGroup);

    // 3D 障害物（落橋防止箱抜き・水抜きパイプ等）専用グループ
    this._obstacleGroup = new THREE.Group();
    this._obstacleGroup.name = 'ObstacleGroup';
    this.scene.add(this._obstacleGroup);

    this._clipFrameGroup = this._createClipFrameGroup();
    this._clipFrameGroup.visible = false;
    this.scene.add(this._clipFrameGroup);

    this._measureGroup = this._createMeasureGroup();
    this.scene.add(this._measureGroup);

    // リアルタイム安定計算 3D 外力・地盤反力オーバーレイグループ
    this._stabilityGroup = new THREE.Group();
    this._stabilityGroup.name = 'StabilityOverlayGroup';
    this._stabilityGroup.visible = false;
    this.scene.add(this._stabilityGroup);
    this._stabilityVisible = false;
    this._lastStabilityModel = null;
    this._lastStabilityData = null;
    this._stabilityDirty = false;

    // 左下オーバーレイ用 3D 座標軸ギズモ（カメラ姿勢と完全同期）
    this._initAxisGizmo();

    // モデル固有ランタイム参照
    this._concreteMeshes = [];
    this._concreteEdgeLines = [];
    this._steelMeshes = [];
    this._steelEdgeLines = [];

    this._rebarSegRecords = [];
    this._rebarJointRecords = [];
    this._anchorShaftRecords = [];
    this._anchorNutRecords = [];
    this._anchorWasherRecords = [];

    this._rebarSegMesh = null;
    this._rebarJointMesh = null;
    this._anchorShaftMesh = null;
    this._anchorNutMesh = null;
    this._anchorWasherMesh = null;

    this._rebarSegToBar = [];
    this._rebarJointToBar = [];
    this._anchorShaftToBar = [];
    this._anchorNutToBar = [];
    this._anchorWasherToBar = [];

    this._clashItems = [];
    this._clashHitMeshes = [];

    // レイキャスター＆ポインタ操作
    this._raycaster = new THREE.Raycaster();
    this._pointerNdc = new THREE.Vector2();
    this._pointerDownPos = { x: 0, y: 0 };
    this._isPointerDown = false;
    this._activeButtons = 0;

    this._bindEvents();

    // 初期テーマ＆デフォルト環境反映
    this.setCanvasTheme(this._theme);
  }

  // --------------------------------------------------------------------------
  // 初期化ヘルパー
  // --------------------------------------------------------------------------

  _initLights() {
    this._hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.95);
    this._hemiLight.position.set(0, 20, 0);
    this.scene.add(this._hemiLight);

    this._keyLight = new THREE.DirectionalLight(0xffffff, 1.25);
    this._keyLight.position.set(-10, 18, 14);
    this.scene.add(this._keyLight);

    this._fillLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    this._fillLight.position.set(14, 8, -12);
    this.scene.add(this._fillLight);

    this._ambientLight = new THREE.AmbientLight(0xffffff, 0.28);
    this.scene.add(this._ambientLight);
  }

  _initSharedResources() {
    // 鉄筋・アンカー用共有ユニットジオメトリ
    this._geoRebarCyl = new THREE.CylinderGeometry(1, 1, 1, 8, 1, false);
    this._geoRebarJoint = new THREE.SphereGeometry(1, 8, 6);
    this._geoAnchorCyl = new THREE.CylinderGeometry(1, 1, 1, 12, 1, false);
    this._geoAnchorNut = new THREE.CylinderGeometry(1, 1, 1, 6, 1, false);
    this._geoAnchorWasher = new THREE.CylinderGeometry(1, 1, 1, 12, 1, false);

    // 干渉ターゲットスコープ用共有ジオメトリ（小径半透明コア＋鋭い細リング＋十字ティック）
    this._geoClashCore = new THREE.SphereGeometry(0.022, 16, 12);
    this._geoClashRingBand = new THREE.RingGeometry(0.052, 0.065, 40);
    this._geoClashRingInner = createCircleLoopGeometry(0.052, 40);
    this._geoClashRingOuter = createCircleLoopGeometry(0.065, 40);
    this._geoClashTicks = createScopeTicksGeometry(0.065, 0.088);
    this._geoClashRipple = createCircleLoopGeometry(0.068, 36);
    this._geoClashHit = new THREE.SphereGeometry(0.11, 12, 8);

    // 共有マテリアル（クリッピング平面常設）
    // ※ InstancedMesh.setColorAt を使うため color は 0xffffff 固定
    this._matRebar = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.42,
      clippingPlanes: this._clipPlanes,
      clipShadows: false,
    });

    this._matAnchor = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.24,
      metalness: 0.76,
      clippingPlanes: this._clipPlanes,
      clipShadows: false,
    });

    this._matConcrete = new THREE.MeshStandardMaterial({
      color: 0x8ea9c6,
      roughness: 0.5,
      metalness: 0.04,
      transparent: true,
      opacity: 0.15,
      depthWrite: false,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      clippingPlanes: this._concreteClipPlanes,
    });

    this._matConcreteEdge = new THREE.LineBasicMaterial({
      color: 0x72b6e3,
      transparent: true,
      opacity: 0.72,
      clippingPlanes: this._concreteClipPlanes,
    });

    this._matSteel = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.34,
      metalness: 0.68,
      transparent: true,
      opacity: 0.72,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      clippingPlanes: this._clipPlanes,
    });

    this._matSteelEdge = new THREE.LineBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.8,
      clippingPlanes: this._clipPlanes,
    });

    // 環境グリッド＆基準線＆原点クロス用の共有マテリアル（再生成ゼロでシェーダー負荷排除）
    this._matGridMinor = new THREE.LineBasicMaterial({
      color: 0x162235,
      transparent: true,
      opacity: 0.72,
    });
    this._matGridMajor = new THREE.LineBasicMaterial({
      color: 0x253852,
      transparent: true,
      opacity: 0.9,
    });
    this._matAxisAccentX = new THREE.LineDashedMaterial({
      color: 0x7f1d1d,
      dashSize: 0.45,
      gapSize: 0.2,
      transparent: true,
      opacity: 0.85,
    });
    this._matAxisAccentZ = new THREE.LineDashedMaterial({
      color: 0x1e3a5f,
      dashSize: 0.45,
      gapSize: 0.2,
      transparent: true,
      opacity: 0.85,
    });
    this._matOriginCrossX = new THREE.LineBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.75,
    });
    this._matOriginCrossY = new THREE.LineBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.75,
    });
    this._matOriginCrossZ = new THREE.LineBasicMaterial({
      color: 0x3b82f6,
      transparent: true,
      opacity: 0.75,
    });

    // 干渉スコープ用の共有マテリアル（色種別ごとに再利用してマテリアル乱造を防止）
    this._matClashCoreError = new THREE.MeshBasicMaterial({
      color: 0xff1f44,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this._matClashCoreWarn = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this._matClashBandError = new THREE.MeshBasicMaterial({
      color: 0xff2a4b,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    });
    this._matClashBandWarn = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    });
    this._matClashWhiteEdge = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.94,
      depthTest: false,
    });
    this._matClashHit = new THREE.MeshBasicMaterial({
      visible: false,
    });

    // 3D 障害物（落橋防止箱抜き・水抜きパイプ）用の共有マテリアル
    this._matObsBox = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.45,
      metalness: 0.1,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
      clippingPlanes: this._clipPlanes,
    });
    this._matObsBoxEdge = new THREE.LineBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.95,
      clippingPlanes: this._clipPlanes,
    });
    this._matObsPipe = new THREE.MeshStandardMaterial({
      color: 0x06b6d4,
      roughness: 0.35,
      metalness: 0.25,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
      side: THREE.DoubleSide,
      clippingPlanes: this._clipPlanes,
    });
    this._matObsPipeEdge = new THREE.LineBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.92,
      clippingPlanes: this._clipPlanes,
    });
  }

  /** CAD 断面スライス用の半透明シアンフレーム群を生成 */
  _createClipFrameGroup() {
    const group = new THREE.Group();
    group.name = 'ClipFrameGroup';

    const planeGeo = new THREE.PlaneGeometry(1, 1);
    const planeMat = new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.075,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const planeMesh = new THREE.Mesh(planeGeo, planeMat);
    planeMesh.renderOrder = 10;
    group.add(planeMesh);

    const borderPts = [
      new THREE.Vector3(-0.5, -0.5, 0),
      new THREE.Vector3(0.5, -0.5, 0),
      new THREE.Vector3(0.5, 0.5, 0),
      new THREE.Vector3(-0.5, 0.5, 0),
    ];
    const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
    const borderMat = new THREE.LineBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.88,
    });
    const borderLoop = new THREE.LineLoop(borderGeo, borderMat);
    borderLoop.renderOrder = 11;
    group.add(borderLoop);

    const c = 0.08;
    const h = 0.5;
    const accentVerts = [
      -h, -h + c, 0, -h, -h, 0, -h, -h, 0, -h + c, -h, 0,
      h - c, -h, 0, h, -h, 0, h, -h, 0, h, -h + c, 0,
      h, h - c, 0, h, h, 0, h, h, 0, h - c, h, 0,
      -h + c, h, 0, -h, h, 0, -h, h, 0, -h, h - c, 0,
      -0.035, 0, 0, 0.035, 0, 0,
      0, -0.035, 0, 0, 0.035, 0,
    ];
    const accentGeo = new THREE.BufferGeometry();
    accentGeo.setAttribute('position', new THREE.Float32BufferAttribute(accentVerts, 3));
    const accentMat = new THREE.LineBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.95,
    });
    const accentLines = new THREE.LineSegments(accentGeo, accentMat);
    accentLines.renderOrder = 12;
    group.add(accentLines);

    return group;
  }

  /** 2点間距離計測ビジュアル要素を生成 */
  _createMeasureGroup() {
    const group = new THREE.Group();
    group.name = 'MeasureGroup';

    const markerGeo = new THREE.SphereGeometry(0.048, 16, 12);
    const markerMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      depthTest: false,
      transparent: true,
      opacity: 0.96,
    });
    const ringGeo = createCircleLoopGeometry(0.085, 28);
    const ringMat = new THREE.LineBasicMaterial({
      color: 0x00f5ff,
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    });

    const makeMarker = () => {
      const m = new THREE.Group();
      const sphere = new THREE.Mesh(markerGeo, markerMat);
      sphere.renderOrder = 31;
      const ring = new THREE.LineLoop(ringGeo, ringMat);
      ring.renderOrder = 32;
      m.add(sphere, ring);
      m.userData.ring = ring;
      m.visible = false;
      return m;
    };

    this._mMarker1 = makeMarker();
    this._mMarker2 = makeMarker();
    this._mMarkerHover = makeMarker();
    this._mMarkerHover.scale.setScalar(0.65);

    const mainLineGeo = new THREE.BufferGeometry();
    mainLineGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
    const mainLineMat = new THREE.LineBasicMaterial({
      color: 0x00f5ff,
      depthTest: false,
      transparent: true,
      opacity: 0.96,
    });
    this._mMainLine = new THREE.Line(mainLineGeo, mainLineMat);
    this._mMainLine.renderOrder = 30;
    this._mMainLine.visible = false;

    const prevLineGeo = new THREE.BufferGeometry();
    prevLineGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
    const prevLineMat = new THREE.LineDashedMaterial({
      color: 0xfde047,
      dashSize: 0.08,
      gapSize: 0.05,
      depthTest: false,
      transparent: true,
      opacity: 0.9,
    });
    this._mPreviewLine = new THREE.Line(prevLineGeo, prevLineMat);
    this._mPreviewLine.renderOrder = 29;
    this._mPreviewLine.visible = false;

    const makeAxisGuide = (hex) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
      const mat = new THREE.LineDashedMaterial({
        color: hex,
        dashSize: 0.06,
        gapSize: 0.04,
        depthTest: false,
        transparent: true,
        opacity: 0.62,
      });
      const line = new THREE.Line(geo, mat);
      line.renderOrder = 28;
      line.visible = false;
      return line;
    };
    this._mGuideX = makeAxisGuide(0xf87171);
    this._mGuideY = makeAxisGuide(0x4ade80);
    this._mGuideZ = makeAxisGuide(0x60a5fa);

    group.add(
      this._mMarker1,
      this._mMarker2,
      this._mMarkerHover,
      this._mMainLine,
      this._mPreviewLine,
      this._mGuideX,
      this._mGuideY,
      this._mGuideZ
    );
    return group;
  }

  /** 左下オーバーレイ用の 3D 座標軸ギズモ（カメラ回転に常時連動） */
  _initAxisGizmo() {
    this._gizmoScene = new THREE.Scene();
    this._gizmoCamera = new THREE.PerspectiveCamera(42, 1, 0.1, 20);
    this._gizmoCamera.position.set(0, 0, 3.6);

    const root = new THREE.Group();
    this._gizmoRoot = root;
    this._gizmoScene.add(root);

    const core = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 14, 12),
      new THREE.MeshBasicMaterial({ color: 0xe2e8f0 })
    );
    root.add(core);

    const buildAxis = (dirVec, colorHex, label, badgeCss) => {
      const len = 0.92;
      const shaftGeo = new THREE.CylinderGeometry(0.038, 0.038, len, 10);
      const headGeo = new THREE.ConeGeometry(0.095, 0.24, 12);
      const mat = new THREE.MeshBasicMaterial({ color: colorHex });

      const quat = new THREE.Quaternion().setFromUnitVectors(_upY, dirVec);

      const shaft = new THREE.Mesh(shaftGeo, mat);
      shaft.position.copy(dirVec).multiplyScalar(len * 0.5);
      shaft.quaternion.copy(quat);

      const head = new THREE.Mesh(headGeo, mat);
      head.position.copy(dirVec).multiplyScalar(len + 0.1);
      head.quaternion.copy(quat);

      const sprite = createBadgeSprite(label, badgeCss, '#ffffff', 64, 0.44);
      sprite.position.copy(dirVec).multiplyScalar(len + 0.36);

      root.add(shaft, head, sprite);
    };

    buildAxis(new THREE.Vector3(1, 0, 0), 0xef4444, 'X', '#dc2626');
    buildAxis(new THREE.Vector3(0, 1, 0), 0x22c55e, 'Y', '#16a34a');
    buildAxis(new THREE.Vector3(0, 0, 1), 0x3b82f6, 'Z', '#2563eb');
  }

  // --------------------------------------------------------------------------
  // ポインタイベント登録＆解除
  // --------------------------------------------------------------------------

  _bindEvents() {
    const dom = this.renderer.domElement;
    this._handlePointerMove = (e) => this._onPointerMove(e);
    this._handlePointerDown = (e) => this._onPointerDown(e);
    this._handlePointerUp = (e) => this._onPointerUp(e);
    this._handlePointerLeave = () => this._onPointerLeave();

    dom.addEventListener('pointermove', this._handlePointerMove);
    dom.addEventListener('pointerdown', this._handlePointerDown);
    dom.addEventListener('pointerup', this._handlePointerUp);
    dom.addEventListener('pointerleave', this._handlePointerLeave);
  }

  _unbindEvents() {
    const dom = this.renderer?.domElement;
    if (!dom) return;
    dom.removeEventListener('pointermove', this._handlePointerMove);
    dom.removeEventListener('pointerdown', this._handlePointerDown);
    dom.removeEventListener('pointerup', this._handlePointerUp);
    dom.removeEventListener('pointerleave', this._handlePointerLeave);
  }

  // --------------------------------------------------------------------------
  // モデル更新（躯体・鉄筋・アンカー・干渉・環境グリッドの一括再構築）
  // --------------------------------------------------------------------------

  updateModel(model) {
    if (this._disposed) return;

    this._model = model || null;
    this._hoveredBarId = null;

    if (this._selectedBarId && model?.bars) {
      const stillExists = model.bars.some((b) => b.id === this._selectedBarId);
      if (!stillExists) this._selectedBarId = null;
    } else {
      this._selectedBarId = null;
    }

    // 躯体・支承鋼材・干渉のみクリア（鉄筋 InstancedMesh は容量十分なら GPU バッファ再利用）
    this._clearConcreteAndClashResources();

    if (!model || !model.geom) {
      this._disposeRebarMeshes();
      this._buildEnvironment(null);
      return;
    }

    const geom = model.geom;
    this._computeModelBounds(geom);
    this._buildEnvironment(geom);
    this._buildConcrete(geom);
    this._buildObstacles(geom);
    this._buildRebars(Array.isArray(model.bars) ? model.bars : []);
    this._buildClashes(Array.isArray(model.clashes) ? model.clashes : []);

    // 現在の表示モード・鋼製支承表示・断面スライスを適用（シェーダー再コンパイルなし）
    this._applyConcreteVisualMode();
    this._updateBearingSteelVisibility();
    this._applyClip();

    // 初回モデル読み込み時のみ即座に最新 aspect で等角俯瞰視点へ自動フィット
    if (!this._hasInitialCamera) {
      this._hasInitialCamera = true;
      this.setCameraPreset('iso', true);
    }
  }

  /** コンクリート・鋼製支承・干渉マーカー固有のジオメトリ／マテリアルを解放 */
  _clearConcreteAndClashResources() {
    const sharedGeos = new Set([
      this._geoClashCore,
      this._geoClashRingBand,
      this._geoClashRingInner,
      this._geoClashRingOuter,
      this._geoClashTicks,
      this._geoClashRipple,
      this._geoClashHit,
    ]);
    const sharedMats = new Set([
      this._matConcrete,
      this._matConcreteEdge,
      this._matSteel,
      this._matSteelEdge,
      this._matClashCoreError,
      this._matClashCoreWarn,
      this._matClashBandError,
      this._matClashBandWarn,
      this._matClashWhiteEdge,
      this._matClashHit,
      this._matObsBox,
      this._matObsBoxEdge,
      this._matObsPipe,
      this._matObsPipeEdge,
    ]);

    const clearGroup = (group) => {
      while (group.children.length > 0) {
        const child = group.children[0];
        group.remove(child);
        child.traverse((obj) => {
          if (obj.geometry && !sharedGeos.has(obj.geometry)) {
            obj.geometry.dispose();
          }
          if (obj.material) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) {
              if (!sharedMats.has(m)) {
                if (m.map) m.map.dispose();
                m.dispose();
              }
            }
          }
        });
      }
    };

    clearGroup(this._concreteGroup);
    clearGroup(this._bearingSteelGroup);
    clearGroup(this._obstacleGroup);
    clearGroup(this._clashGroup);

    this._concreteMeshes = [];
    this._concreteEdgeLines = [];
    this._steelMeshes = [];
    this._steelEdgeLines = [];

    this._clashItems = [];
    this._clashHitMeshes = [];
  }

  /** 鉄筋 InstancedMesh 群を完全解放（dispose 時・モデルクリア時用） */
  _disposeRebarMeshes() {
    while (this._rebarGroup.children.length > 0) {
      const child = this._rebarGroup.children[0];
      this._rebarGroup.remove(child);
      if (child.isInstancedMesh && typeof child.dispose === 'function') {
        child.dispose();
      }
    }
    this._rebarSegRecords = [];
    this._rebarJointRecords = [];
    this._anchorShaftRecords = [];
    this._anchorNutRecords = [];
    this._anchorWasherRecords = [];

    this._rebarSegMesh = null;
    this._rebarJointMesh = null;
    this._anchorShaftMesh = null;
    this._anchorNutMesh = null;
    this._anchorWasherMesh = null;

    this._rebarSegToBar = [];
    this._rebarJointToBar = [];
    this._anchorShaftToBar = [];
    this._anchorNutToBar = [];
    this._anchorWasherToBar = [];
  }

  /** 環境グリッドのジオメトリを解放（マテリアルは共有再利用） */
  _clearEnvironmentGeometries() {
    while (this._envGroup.children.length > 0) {
      const ch = this._envGroup.children[0];
      this._envGroup.remove(ch);
      ch.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
      });
    }
    this._lastEnvKey = '';
  }

  /** 橋台モデルの全体バウンディングボックス [m] を算出 */
  _computeModelBounds(geom) {
    const W = (geom.W || 8000) * MM_TO_M;
    const Bf = (geom.Bf || 4500) * MM_TO_M;
    const H = (geom.H || 6500) * MM_TO_M;
    const xStemBack = (geom.xStemBack ?? ((geom.Btoe || 1200) + (geom.ts || 1400))) * MM_TO_M;
    const Lw = (geom.Lw || 0) * MM_TO_M;

    const minX = 0;
    const maxX = Math.max(Bf, xStemBack + Lw);
    const hasPiles = Array.isArray(geom.piles) && geom.piles.length > 0;
    const pileBotM = hasPiles ? Math.min(0, ...geom.piles.map((pl) => (pl.yBot || -3000) * MM_TO_M)) : 0;
    const minY = hasPiles ? pileBotM * 0.5 : 0;
    const maxY = H;
    const minZ = -W * 0.5;
    const maxZ = W * 0.5;

    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = 0;
    const radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5;

    this._bounds = {
      minX,
      maxX,
      minY,
      maxY,
      minZ,
      maxZ,
      center: new THREE.Vector3(cx, cy, cz),
      radius: Math.max(radius, 2.0),
    };
  }

  // --------------------------------------------------------------------------
  // 基準地盤グリッド＋原点極細クロス印の構築（共有マテリアル・差分再構築）
  // --------------------------------------------------------------------------

  _buildEnvironment() {
    const b = this._bounds;
    const spanX = Math.max(14, Math.ceil((b.maxX - b.minX) * 2.2));
    const spanZ = Math.max(16, Math.ceil((b.maxZ - b.minZ) * 1.9));
    const gridSize = Math.ceil(Math.max(spanX, spanZ) / 2) * 2;
    const centerX = Math.round(b.center.x);

    // 同一グリッド寸法ならジオメトリ再構築を完全スキップ（スライダー高速化）
    const envKey = `${gridSize}:${centerX}`;
    if (this._lastEnvKey === envKey && this._envGroup.children.length > 0) {
      return;
    }

    this._clearEnvironmentGeometries();
    this._lastEnvKey = envKey;

    const half = gridSize * 0.5;
    const yGrid = -0.003; // フーチング底面 Y=0 との Z-fighting 防止

    const majorVerts = [];
    const minorVerts = [];
    const step = 0.5;

    for (let x = centerX - half; x <= centerX + half + 1e-6; x += step) {
      const isMajor = Math.abs(Math.round(x) - x) < 1e-3;
      const arr = isMajor ? majorVerts : minorVerts;
      arr.push(x, yGrid, -half, x, yGrid, half);
    }
    for (let z = -half; z <= half + 1e-6; z += step) {
      const isMajor = Math.abs(Math.round(z) - z) < 1e-3;
      const arr = isMajor ? majorVerts : minorVerts;
      arr.push(centerX - half, yGrid, z, centerX + half, yGrid, z);
    }

    const minorGeo = new THREE.BufferGeometry();
    minorGeo.setAttribute('position', new THREE.Float32BufferAttribute(minorVerts, 3));
    this._envGroup.add(new THREE.LineSegments(minorGeo, this._matGridMinor));

    const majorGeo = new THREE.BufferGeometry();
    majorGeo.setAttribute('position', new THREE.Float32BufferAttribute(majorVerts, 3));
    this._envGroup.add(new THREE.LineSegments(majorGeo, this._matGridMajor));

    // 橋台中心線 (Z=0) およびフーチング前面基準線 (X=0) アクセント
    const centerLineGeo = new THREE.BufferGeometry();
    centerLineGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        centerX - half, yGrid + 0.001, 0,
        centerX + half, yGrid + 0.001, 0,
      ], 3)
    );
    const centerLine = new THREE.Line(centerLineGeo, this._matAxisAccentX);
    centerLine.computeLineDistances();
    this._envGroup.add(centerLine);

    const frontLineGeo = new THREE.BufferGeometry();
    frontLineGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        0, yGrid + 0.001, -half,
        0, yGrid + 0.001, half,
      ], 3)
    );
    const frontLine = new THREE.Line(frontLineGeo, this._matAxisAccentZ);
    frontLine.computeLineDistances();
    this._envGroup.add(frontLine);

    // 原点 (0, 0, 0) の控えめな極細 CAD 原点クロス印（左下ギズモとの重複を排除）
    const crossArm = 0.28;
    const yCross = 0.002;

    const geoOX = new THREE.BufferGeometry();
    geoOX.setAttribute('position', new THREE.Float32BufferAttribute([-crossArm, yCross, 0, crossArm, yCross, 0], 3));
    this._envGroup.add(new THREE.Line(geoOX, this._matOriginCrossX));

    const geoOZ = new THREE.BufferGeometry();
    geoOZ.setAttribute('position', new THREE.Float32BufferAttribute([0, yCross, -crossArm, 0, yCross, crossArm], 3));
    this._envGroup.add(new THREE.Line(geoOZ, this._matOriginCrossZ));

    const geoOY = new THREE.BufferGeometry();
    geoOY.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, crossArm, 0], 3));
    this._envGroup.add(new THREE.Line(geoOY, this._matOriginCrossY));
  }

  // --------------------------------------------------------------------------
  // コンクリート躯体＆鋼製支承ベースプレートの精密 3D モデリング
  // （rebar_engine.js の geom.haunchSize のみを厳密採用し 2D/DXF/体積と 100% 一致）
  // --------------------------------------------------------------------------

  _buildConcrete(geom) {
    const W = (geom.W || 8000) * MM_TO_M;
    const Bf = (geom.Bf || 4500) * MM_TO_M;
    const tf = (geom.tf || 1100) * MM_TO_M;
    const H = (geom.H ?? ((geom.tf || 1100) + (geom.Hs || 3800) + (geom.Hp || 1600))) * MM_TO_M;
    const xStemFront = (geom.xStemFront ?? geom.Btoe ?? 1200) * MM_TO_M;
    const xStemBack = (geom.xStemBack ?? ((geom.Btoe ?? 1200) + (geom.ts ?? 1400))) * MM_TO_M;
    const xParapetFront = (geom.xParapetFront ?? (xStemBack * M_TO_MM - (geom.tp ?? 500))) * MM_TO_M;
    const ySeat = (geom.ySeat ?? ((geom.tf || 1100) + (geom.Hs || 3800))) * MM_TO_M;
    const Lw = (geom.Lw ?? 0) * MM_TO_M;
    const tw = (geom.tw ?? 450) * MM_TO_M;
    const yWingTop = (geom.yWingTop ?? (H * M_TO_MM)) * MM_TO_M;
    const yWingRootBot = (geom.yWingRootBot ?? geom.yWingBot ?? geom.tf ?? 1100) * MM_TO_M;
    const yWingTipBot = (geom.yWingTipBot ?? (H * M_TO_MM - 400)) * MM_TO_M;

    // 桁座側の胸壁前面入隅ハンチのみを rebar_engine.js の geom.haunchSize から厳密取得
    const parapetHaunch = Math.max(0, Number(geom.haunchSize) || 0) * MM_TO_M;

    const pedestals = Array.isArray(geom.pedestals) ? geom.pedestals : [];

    // 1. 逆T型本体（フーチング＋竪壁＋胸壁＋桁座側入隅ハンチを単一断面から一体押出し）
    const bodyShape = new THREE.Shape();
    bodyShape.moveTo(0, 0);
    bodyShape.lineTo(Bf, 0);
    bodyShape.lineTo(Bf, tf);
    bodyShape.lineTo(xStemBack, tf);
    bodyShape.lineTo(xStemBack, H);
    bodyShape.lineTo(xParapetFront, H);

    if (parapetHaunch > 1e-4) {
      bodyShape.lineTo(xParapetFront, ySeat + parapetHaunch);
      bodyShape.lineTo(xParapetFront - parapetHaunch, ySeat);
    } else {
      bodyShape.lineTo(xParapetFront, ySeat);
    }

    bodyShape.lineTo(xStemFront, ySeat);
    bodyShape.lineTo(xStemFront, tf);
    bodyShape.lineTo(0, tf);
    bodyShape.closePath();

    const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
      depth: W,
      bevelEnabled: false,
      curveSegments: 1,
    });
    bodyGeo.translate(0, 0, -W * 0.5);
    bodyGeo.computeVertexNormals();
    this._addConcreteSolid(bodyGeo);

    // 2. 左右の片持ち翼壁（上辺はパラペット天端と完全水平、下辺は付け根から先端へ斜め切上げ）
    if (Lw > 0.05 && tw > 0.05) {
      const wingShape = new THREE.Shape();
      const topY = yWingTop;
      const rootBotY = Math.min(yWingRootBot, topY - 0.05);
      const tipBotY = clamp(yWingTipBot, rootBotY, topY);

      wingShape.moveTo(xStemBack, rootBotY);
      wingShape.lineTo(xStemBack + Lw, tipBotY);
      if (topY - tipBotY > 1e-4) {
        wingShape.lineTo(xStemBack + Lw, topY);
      }
      wingShape.lineTo(xStemBack, topY);
      wingShape.closePath();

      // 左翼壁 (-Z側: Z ∈ [-W/2, -W/2 + tw])
      const leftWingGeo = new THREE.ExtrudeGeometry(wingShape, {
        depth: tw,
        bevelEnabled: false,
        curveSegments: 1,
      });
      leftWingGeo.translate(0, 0, -W * 0.5);
      leftWingGeo.computeVertexNormals();
      this._addConcreteSolid(leftWingGeo);

      // 右翼壁 (+Z側: Z ∈ [+W/2 - tw, +W/2])
      const rightWingGeo = new THREE.ExtrudeGeometry(wingShape, {
        depth: tw,
        bevelEnabled: false,
        curveSegments: 1,
      });
      rightWingGeo.translate(0, 0, W * 0.5 - tw);
      rightWingGeo.computeVertexNormals();
      this._addConcreteSolid(rightWingGeo);
    }

    // 3. 支承座（沓座）台座 ＋ 支承鋼製ベースプレート＆上部シュー（専用グループ分離）
    const defaultHped = (geom.Hped ?? 250) * MM_TO_M;
    for (const ped of pedestals) {
      const pedLenX = (ped.lenX ?? geom.pedLenX ?? 560) * MM_TO_M;
      const pedWidZ = (ped.widZ ?? geom.pedWidZ ?? 900) * MM_TO_M;
      const pedH = (ped.h ?? defaultHped * M_TO_MM) * MM_TO_M;
      const cx = (ped.cx ?? 0) * MM_TO_M;
      const cz = (ped.cz ?? 0) * MM_TO_M;
      const cy = ySeat + pedH * 0.5;
      const yPedTop = ySeat + pedH;

      // コンクリート支承座台座
      const pedGeo = new THREE.BoxGeometry(pedLenX, pedH, pedWidZ);
      pedGeo.translate(cx, cy, cz);
      this._addConcreteSolid(pedGeo);

      // 支承鋼製ベースプレート（下沓板）
      const baseThk = 0.036;
      const baseLenX = pedLenX * 0.84;
      const baseWidZ = pedWidZ * 0.82;
      const baseGeo = new THREE.BoxGeometry(baseLenX, baseThk, baseWidZ);
      baseGeo.translate(cx, yPedTop + baseThk * 0.5, cz);
      this._addSteelSolid(baseGeo);

      // 支承上部シュー
      const shoeThk = 0.044;
      const shoeLenX = baseLenX * 0.62;
      const shoeWidZ = baseWidZ * 0.6;
      const shoeGeo = new THREE.BoxGeometry(shoeLenX, shoeThk, shoeWidZ);
      shoeGeo.translate(cx, yPedTop + baseThk + shoeThk * 0.5, cz);
      this._addSteelSolid(shoeGeo);
    }

    // 4. 場所打ち杭基礎コンクリート（foundationType === 'pile' 時のみ描画）
    const piles = Array.isArray(geom.piles) ? geom.piles : [];
    for (const pile of piles) {
      const rM = (pile.radius ?? (pile.dia || 1000) * 0.5) * MM_TO_M;
      const yTopM = (pile.yTop ?? 100) * MM_TO_M;
      const yBotM = (pile.yBot ?? -3000) * MM_TO_M;
      const lenM = Math.max(0.2, yTopM - yBotM);
      const pileGeo = new THREE.CylinderGeometry(rM, rM, lenM, 24);
      pileGeo.translate((pile.cx || 0) * MM_TO_M, (yTopM + yBotM) * 0.5, (pile.cz || 0) * MM_TO_M);
      this._addConcreteSolid(pileGeo);
    }
  }

  /** 3D 障害物（落橋防止 胸壁貫通孔＋背面定着箱抜き・竪壁水抜きパイプ等）の描画 */
  _buildObstacles(geom) {
    const obstacles = Array.isArray(geom?.obstacles) ? geom.obstacles : [];
    for (const obs of obstacles) {
      const isUnseating = obs.category === 'unseating_through' || obs.category === 'unseating_box' || obs.code === 'OBS-U';
      const fillMat = isUnseating ? this._matObsBox : this._matObsPipe;
      const edgeMat = isUnseating ? this._matObsBoxEdge : this._matObsPipeEdge;
      if (obs.kind === 'cylinder_x') {
        const rM = (obs.radius || 57) * MM_TO_M;
        const lenM = Math.max(0.1, (obs.lenX || (obs.maxX - obs.minX) || 1200) * MM_TO_M);
        const geo = new THREE.CylinderGeometry(rM, rM, lenM, 20);
        geo.rotateZ(Math.PI * 0.5); // X軸方向に寝かせる
        geo.translate((obs.cx || 0) * MM_TO_M, (obs.cy || 0) * MM_TO_M, (obs.cz || 0) * MM_TO_M);
        const mesh = new THREE.Mesh(geo, fillMat);
        mesh.renderOrder = 6;
        this._obstacleGroup.add(mesh);

        const edgeGeo = new THREE.EdgesGeometry(geo, 22);
        const edgeLine = new THREE.LineSegments(edgeGeo, edgeMat);
        edgeLine.renderOrder = 7;
        this._obstacleGroup.add(edgeLine);
      } else {
        const lx = Math.max(0.05, (obs.lenX || (obs.maxX - obs.minX) || 320) * MM_TO_M);
        const ly = Math.max(0.05, (obs.lenY || (obs.maxY - obs.minY) || 400) * MM_TO_M);
        const lz = Math.max(0.05, (obs.lenZ || (obs.maxZ - obs.minZ) || 320) * MM_TO_M);
        const geo = new THREE.BoxGeometry(lx, ly, lz);
        geo.translate((obs.cx || 0) * MM_TO_M, (obs.cy || 0) * MM_TO_M, (obs.cz || 0) * MM_TO_M);
        const mesh = new THREE.Mesh(geo, fillMat);
        mesh.renderOrder = 6;
        this._obstacleGroup.add(mesh);

        const edgeGeo = new THREE.EdgesGeometry(geo, 15);
        const edgeLine = new THREE.LineSegments(edgeGeo, edgeMat);
        edgeLine.renderOrder = 7;
        this._obstacleGroup.add(edgeLine);
      }
    }
  }

  _addConcreteSolid(geometry) {
    const mesh = new THREE.Mesh(geometry, this._matConcrete);
    mesh.renderOrder = 2;
    this._concreteGroup.add(mesh);
    this._concreteMeshes.push(mesh);

    const edgeGeo = new THREE.EdgesGeometry(geometry, 15);
    const edgeLine = new THREE.LineSegments(edgeGeo, this._matConcreteEdge);
    edgeLine.renderOrder = 3;
    this._concreteGroup.add(edgeLine);
    this._concreteEdgeLines.push(edgeLine);
  }

  _addSteelSolid(geometry) {
    const mesh = new THREE.Mesh(geometry, this._matSteel);
    mesh.renderOrder = 4;
    this._bearingSteelGroup.add(mesh);
    this._steelMeshes.push(mesh);

    const edgeGeo = new THREE.EdgesGeometry(geometry, 20);
    const edgeLine = new THREE.LineSegments(edgeGeo, this._matSteelEdge);
    edgeLine.renderOrder = 5;
    this._bearingSteelGroup.add(edgeLine);
    this._steelEdgeLines.push(edgeLine);
  }

  // --------------------------------------------------------------------------
  // 高速 3D 鉄筋＆支承アンカーボルト InstancedMesh 構築（バッファ再利用対応）
  // --------------------------------------------------------------------------

  _ensureInstancedMesh(currentMesh, geo, mat, neededCount, name) {
    if (neededCount <= 0) {
      if (currentMesh) {
        currentMesh.count = 0;
        currentMesh.visible = false;
      }
      return currentMesh;
    }

    // 既存 InstancedMesh の容量が足りていれば GPU バッファを再確保せずそのまま再利用
    if (currentMesh && currentMesh.instanceMatrix.count >= neededCount) {
      return currentMesh;
    }

    if (currentMesh) {
      this._rebarGroup.remove(currentMesh);
      currentMesh.dispose();
    }

    // パラメータ連続操作時の再確保回数を減らすため 25% 余裕を確保
    const capacity = Math.max(neededCount, Math.ceil(neededCount * 1.25));
    const mesh = new THREE.InstancedMesh(geo, mat, capacity);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.setColorAt(0, _whiteColor);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (mesh.instanceColor) mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    this._rebarGroup.add(mesh);
    return mesh;
  }

  _buildRebars(bars) {
    const segRecords = [];
    const jointRecords = [];
    const anchorShaftRecords = [];
    const anchorNutRecords = [];
    const anchorWasherRecords = [];

    for (let bIdx = 0; bIdx < bars.length; bIdx++) {
      const bar = bars[bIdx];
      const pts = bar?.pts;
      if (!Array.isArray(pts) || pts.length < 2) continue;

      const isAnchor = Boolean(bar.isAnchor || bar.role === 'anchor' || bar.mark === 'ANC');
      const diaM = (Number(bar.dia) || (isAnchor ? 36 : 16)) * MM_TO_M;
      const radius = diaM * 0.5;
      const step = Number(bar.step) || 1;
      const layer = bar.layer || 'UNKNOWN';

      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        _tmpV1.set(a[0] * MM_TO_M, a[1] * MM_TO_M, a[2] * MM_TO_M);
        _tmpV2.set(b[0] * MM_TO_M, b[1] * MM_TO_M, b[2] * MM_TO_M);

        _tmpDir.subVectors(_tmpV2, _tmpV1);
        const len = _tmpDir.length();
        if (len < 1e-5) continue;

        _tmpDir.divideScalar(len);
        _tmpMid.addVectors(_tmpV1, _tmpV2).multiplyScalar(0.5);

        if (_tmpDir.y < -0.999999) {
          _tmpQuat.setFromAxisAngle(_axisX, Math.PI);
        } else {
          _tmpQuat.setFromUnitVectors(_upY, _tmpDir);
        }
        _tmpScale.set(radius, len, radius);

        const mat4 = new THREE.Matrix4().compose(_tmpMid, _tmpQuat, _tmpScale);
        const rec = { bar, step, layer, isAnchor, matrix: mat4 };

        if (isAnchor) {
          anchorShaftRecords.push(rec);
        } else {
          segRecords.push(rec);
        }
      }

      // 折れ点（内部頂点）の球ジョイントで曲線フック・折り曲げを滑らかに結合
      if (!isAnchor && pts.length > 2) {
        for (let i = 1; i < pts.length - 1; i++) {
          const p = pts[i];
          _tmpMid.set(p[0] * MM_TO_M, p[1] * MM_TO_M, p[2] * MM_TO_M);
          _tmpQuat.identity();
          _tmpScale.set(radius * 1.02, radius * 1.02, radius * 1.02);
          const mat4 = new THREE.Matrix4().compose(_tmpMid, _tmpQuat, _tmpScale);
          jointRecords.push({ bar, step, layer, isAnchor: false, matrix: mat4 });
        }
      }

      // 支承アンカーボルト上端の座金＋六角ダブルナット
      if (isAnchor) {
        let topPt = pts[0];
        let botPt = pts[0];
        for (let i = 1; i < pts.length; i++) {
          if (pts[i][1] > topPt[1]) topPt = pts[i];
          if (pts[i][1] < botPt[1]) botPt = pts[i];
        }
        const tx = topPt[0] * MM_TO_M;
        const ty = topPt[1] * MM_TO_M;
        const tz = topPt[2] * MM_TO_M;
        const totalLen = Math.max(0.1, (topPt[1] - botPt[1]) * MM_TO_M);

        const washerY = ty - Math.min(0.08, totalLen * 0.14);
        const nutY = washerY + 0.022;
        const nut2Y = nutY + 0.028;

        _tmpQuat.identity();

        anchorWasherRecords.push({
          bar, step, layer, isAnchor: true,
          matrix: new THREE.Matrix4().compose(
            _tmpMid.set(tx, washerY, tz), _tmpQuat, _tmpScale.set(radius * 2.15, 0.012, radius * 2.15)
          ),
        });
        anchorNutRecords.push({
          bar, step, layer, isAnchor: true,
          matrix: new THREE.Matrix4().compose(
            _tmpMid.set(tx, nutY, tz), _tmpQuat, _tmpScale.set(radius * 1.78, 0.032, radius * 1.78)
          ),
        });
        anchorNutRecords.push({
          bar, step, layer, isAnchor: true,
          matrix: new THREE.Matrix4().compose(
            _tmpMid.set(tx, nut2Y, tz), _tmpQuat, _tmpScale.set(radius * 1.62, 0.02, radius * 1.62)
          ),
        });
      }
    }

    this._rebarSegRecords = segRecords;
    this._rebarJointRecords = jointRecords;
    this._anchorShaftRecords = anchorShaftRecords;
    this._anchorNutRecords = anchorNutRecords;
    this._anchorWasherRecords = anchorWasherRecords;

    this._rebarSegMesh = this._ensureInstancedMesh(
      this._rebarSegMesh, this._geoRebarCyl, this._matRebar, segRecords.length, 'RebarSegments'
    );
    this._rebarJointMesh = this._ensureInstancedMesh(
      this._rebarJointMesh, this._geoRebarJoint, this._matRebar, jointRecords.length, 'RebarJoints'
    );
    this._anchorShaftMesh = this._ensureInstancedMesh(
      this._anchorShaftMesh, this._geoAnchorCyl, this._matAnchor, anchorShaftRecords.length, 'AnchorShafts'
    );
    this._anchorNutMesh = this._ensureInstancedMesh(
      this._anchorNutMesh, this._geoAnchorNut, this._matAnchor, anchorNutRecords.length, 'AnchorNuts'
    );
    this._anchorWasherMesh = this._ensureInstancedMesh(
      this._anchorWasherMesh, this._geoAnchorWasher, this._matAnchor, anchorWasherRecords.length, 'AnchorWashers'
    );

    this._refreshRebarVisibility();
  }

  /** 鉄筋の表示判定（組立ステップ＆レイヤー表示状態） */
  _isRecordVisible(rec) {
    if (rec.step > this._buildStep) return false;
    if (rec.isAnchor && this._layerVisibility.get('ANCHOR') === false) {
      return false;
    }
    if (this._layerVisibility.has(rec.layer) && this._layerVisibility.get(rec.layer) === false) {
      return false;
    }
    return true;
  }

  /** 現在のテーマ・カラーモード・ハイライト・選択・ホバーに応じた鉄筋色を算出 */
  _computeBarColor(bar, isAnchor, outColor) {
    const isLight = this._theme === 'light';
    const rolePalette = isLight ? ROLE_COLORS_LIGHT : ROLE_COLORS_DARK;
    const diaPalette = isLight ? DIA_COLORS_LIGHT : DIA_COLORS_DARK;

    let baseHex;
    if (isAnchor) {
      baseHex = rolePalette.anchor;
    } else if (this._colorMode === 'byDia') {
      baseHex = diaPalette[bar.dia] ?? (isLight ? 0x475569 : 0x94a3b8);
    } else {
      baseHex = rolePalette[bar.role] ?? (isLight ? 0x475569 : 0x94a3b8);
    }

    outColor.setHex(baseHex);

    if (this._highlightMark) {
      if (bar.mark === this._highlightMark) {
        outColor.lerp(_highlightColor, isLight ? 0.35 : 0.55);
      } else {
        const cfg = THEME_CONFIGS[this._theme] || THEME_CONFIGS.dark;
        _tmpColor2.setHex(cfg.dimBaseColor);
        outColor.lerp(_tmpColor2, isLight ? 0.72 : 0.78);
      }
    }

    if (this._selectedBarId && bar.id === this._selectedBarId) {
      outColor.copy(_selectColor);
    } else if (this._hoveredBarId && bar.id === this._hoveredBarId) {
      outColor.lerp(_whiteColor, isLight ? 0.42 : 0.58);
    }

    return outColor;
  }

  /** 表示対象インスタンスのみ詰め直して行列＋色＋逆引きテーブルを高速更新 */
  _refreshRebarVisibility() {
    const syncMesh = (mesh, records, lookupArr) => {
      lookupArr.length = 0;
      if (!mesh) return;

      let writeIdx = 0;
      for (let i = 0; i < records.length; i++) {
        const rec = records[i];
        if (!this._isRecordVisible(rec)) continue;

        mesh.setMatrixAt(writeIdx, rec.matrix);
        this._computeBarColor(rec.bar, rec.isAnchor, _tmpColor);
        mesh.setColorAt(writeIdx, _tmpColor);
        lookupArr[writeIdx] = rec.bar;
        writeIdx++;
      }

      mesh.count = writeIdx;
      mesh.visible = writeIdx > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      if (writeIdx > 0) {
        mesh.computeBoundingSphere();
      } else {
        mesh.boundingSphere = null;
      }
    };

    syncMesh(this._rebarSegMesh, this._rebarSegRecords, this._rebarSegToBar);
    syncMesh(this._rebarJointMesh, this._rebarJointRecords, this._rebarJointToBar);
    syncMesh(this._anchorShaftMesh, this._anchorShaftRecords, this._anchorShaftToBar);
    syncMesh(this._anchorNutMesh, this._anchorNutRecords, this._anchorNutToBar);
    syncMesh(this._anchorWasherMesh, this._anchorWasherRecords, this._anchorWasherToBar);
  }

  /** 色のみ高速再塗装（行列計算ゼロ） */
  _refreshRebarColorsOnly() {
    const recolorMesh = (mesh, lookupArr, isAnchor) => {
      if (!mesh || mesh.count <= 0) return;
      for (let i = 0; i < mesh.count; i++) {
        const bar = lookupArr[i];
        if (!bar) continue;
        this._computeBarColor(bar, isAnchor, _tmpColor);
        mesh.setColorAt(i, _tmpColor);
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };

    recolorMesh(this._rebarSegMesh, this._rebarSegToBar, false);
    recolorMesh(this._rebarJointMesh, this._rebarJointToBar, false);
    recolorMesh(this._anchorShaftMesh, this._anchorShaftToBar, true);
    recolorMesh(this._anchorNutMesh, this._anchorNutToBar, true);
    recolorMesh(this._anchorWasherMesh, this._anchorWasherToBar, true);
  }

  // --------------------------------------------------------------------------
  // 3D 干渉ターゲットスコープ可視化の構築（貫通現場を隠さない精密スコープ）
  // --------------------------------------------------------------------------

  _buildClashes(clashes) {
    this._clashItems = [];
    this._clashHitMeshes = [];

    for (let i = 0; i < clashes.length; i++) {
      const clash = clashes[i];
      if (!clash?.pointMm) continue;

      const [px, py, pz] = clash.pointMm;
      const isWarn = clash.severity === 'warn';
      const colorHex = isWarn ? 0xf59e0b : 0xff1f44;

      const group = new THREE.Group();
      group.position.set(px * MM_TO_M, py * MM_TO_M, pz * MM_TO_M);
      group.userData.clashIndex = i;

      // 1. 小径半透明コア（基準半径 0.022m, opacity 0.45 — 貫通部を透過視認可能）
      const coreMesh = new THREE.Mesh(
        this._geoClashCore,
        isWarn ? this._matClashCoreWarn : this._matClashCoreError
      );
      coreMesh.renderOrder = 20;

      // 2. カメラ正対ターゲットスコープ（外半径 0.065m / 内半径 0.052m 細帯リング＋白エッジ＋十字レチクル）
      const scopeGroup = new THREE.Group();

      const bandMesh = new THREE.Mesh(
        this._geoClashRingBand,
        isWarn ? this._matClashBandWarn : this._matClashBandError
      );
      bandMesh.renderOrder = 21;

      const innerWhite = new THREE.LineLoop(this._geoClashRingInner, this._matClashWhiteEdge);
      innerWhite.renderOrder = 22;

      const outerWhite = new THREE.LineLoop(this._geoClashRingOuter, this._matClashWhiteEdge);
      outerWhite.renderOrder = 22;

      const ticks = new THREE.LineSegments(this._geoClashTicks, this._matClashWhiteEdge);
      ticks.renderOrder = 22;

      scopeGroup.add(bandMesh, innerWhite, outerWhite, ticks);

      // 3. 控えめな拡散リップルリング
      const rippleMat = new THREE.LineBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.45,
        depthTest: false,
      });
      const rippleRing = new THREE.LineLoop(this._geoClashRipple, rippleMat);
      rippleRing.renderOrder = 21;

      // 4. レイキャストクリック用ヒットスフィア
      const hitMesh = new THREE.Mesh(this._geoClashHit, this._matClashHit);
      hitMesh.userData.clashIndex = i;

      group.add(coreMesh, scopeGroup, rippleRing, hitMesh);
      this._clashGroup.add(group);

      this._clashHitMeshes.push(hitMesh);
      this._clashItems.push({
        index: i,
        group,
        coreMesh,
        scopeGroup,
        rippleRing,
        rippleMat,
      });
    }
  }

  // --------------------------------------------------------------------------
  // 公開メソッド群：表示・テーマ・ステップ・レイヤー・断面・ハイライト
  // --------------------------------------------------------------------------

  setConcreteMode(mode) {
    const valid = mode === 'xray' || mode === 'solid' || mode === 'wire' || mode === 'hidden';
    const next = valid ? mode : 'xray';
    this._concreteMode = next;
    this._applyConcreteVisualMode();
    this._updateBearingSteelVisibility();
  }

  /**
   * コンクリート躯体のみの打設天端標高 (mm) を指定する 4D 打設ステップ制御。
   * null / undefined を渡すと制限解除（通常表示へ復帰）。
   */
  setConcretePourElevation(yMm = null, options = {}) {
    if (yMm === null || yMm === undefined || !Number.isFinite(Number(yMm))) {
      this._pourElevationMm = null;
      this._pourOpacityOverride = null;
      this._pourPlane.constant = 1e6;
      this._matConcrete.side = THREE.FrontSide;
      this._applyConcreteVisualMode();
      this._updateBearingSteelVisibility();
      return;
    }
    const elevMm = Number(yMm);
    this._pourElevationMm = elevMm;
    this._pourPlane.constant = elevMm * MM_TO_M;
    this._matConcrete.side = THREE.DoubleSide;
    this._pourOpacityOverride = Number.isFinite(Number(options?.opacity))
      ? clamp(Number(options.opacity), 0, 1)
      : null;
    this._applyConcreteVisualMode();
    if (this._pourOpacityOverride !== null && this._concreteMode !== 'hidden') {
      const op = this._pourOpacityOverride;
      this._matConcrete.opacity = op;
      updateMaterialRenderFlags(this._matConcrete, {
        transparent: op < 0.99,
        depthWrite: op >= 0.45,
        wireframe: false,
      });
    }
    this._updateBearingSteelVisibility();
  }

  _applyConcreteVisualMode() {
    const cfg = THEME_CONFIGS[this._theme] || THEME_CONFIGS.dark;
    const mode = this._concreteMode;
    const concLayerOn = this._layerVisibility.get('CONCRETE') !== false;

    if (mode === 'hidden' || !concLayerOn) {
      this._concreteGroup.visible = false;
      return;
    }

    this._concreteGroup.visible = true;

    const showSolid = mode === 'xray' || mode === 'solid';
    for (const m of this._concreteMeshes) m.visible = showSolid;
    for (const l of this._concreteEdgeLines) l.visible = true;
    for (const m of this._steelMeshes) m.visible = showSolid;
    for (const l of this._steelEdgeLines) l.visible = true;

    if (mode === 'xray') {
      this._matConcrete.color.setHex(cfg.concreteXrayColor);
      this._matConcrete.opacity = cfg.concreteXrayOpacity;
      this._matConcrete.roughness = 0.48;
      updateMaterialRenderFlags(this._matConcrete, {
        transparent: true,
        depthWrite: false,
        wireframe: false,
      });

      this._matConcreteEdge.color.setHex(cfg.edgeXrayColor);
      this._matConcreteEdge.opacity = cfg.edgeXrayOpacity;

      this._matSteel.opacity = 0.72;
      updateMaterialRenderFlags(this._matSteel, {
        transparent: true,
        depthWrite: true,
        wireframe: false,
      });
      this._matSteelEdge.opacity = 0.8;
    } else if (mode === 'solid') {
      this._matConcrete.color.setHex(cfg.concreteSolidColor);
      this._matConcrete.opacity = 1.0;
      this._matConcrete.roughness = 0.88;
      updateMaterialRenderFlags(this._matConcrete, {
        transparent: false,
        depthWrite: true,
        wireframe: false,
      });

      this._matConcreteEdge.color.setHex(cfg.edgeSolidColor);
      this._matConcreteEdge.opacity = cfg.edgeSolidOpacity;

      this._matSteel.opacity = 1.0;
      updateMaterialRenderFlags(this._matSteel, {
        transparent: false,
        depthWrite: true,
        wireframe: false,
      });
      this._matSteelEdge.opacity = 0.85;
    } else if (mode === 'wire') {
      this._matConcreteEdge.color.setHex(cfg.edgeWireColor);
      this._matConcreteEdge.opacity = cfg.edgeWireOpacity;
      this._matSteelEdge.opacity = cfg.edgeWireOpacity;
    }
  }

  /** 鋼製支承ベースプレート＆シューの表示制御（Step 6 かつ BEARING ON 時のみ表示） */
  _updateBearingSteelVisibility() {
    const pourTopOk =
      this._pourElevationMm === null ||
      this._pourElevationMm >= ((this._model?.geom?.ySeat ?? 4900) + (this._model?.geom?.Hped ?? 250) - 5);
    const show =
      this._buildStep >= 6 &&
      pourTopOk &&
      this._layerVisibility.get('BEARING') !== false &&
      this._concreteMode !== 'hidden' &&
      this._layerVisibility.get('CONCRETE') !== false;
    this._bearingSteelGroup.visible = show;
  }

  setColorMode(mode) {
    const next = mode === 'byDia' ? 'byDia' : 'byRole';
    if (next === this._colorMode) return;
    this._colorMode = next;
    this._refreshRebarColorsOnly();
  }

  setCanvasTheme(theme) {
    this._theme = theme === 'light' ? 'light' : 'dark';
    const cfg = THEME_CONFIGS[this._theme];

    this.scene.background = new THREE.Color(cfg.bg);
    this._hemiLight.color.setHex(cfg.hemiSky);
    this._hemiLight.groundColor.setHex(cfg.hemiGround);
    this._hemiLight.intensity = cfg.hemiIntensity;
    this._keyLight.intensity = cfg.keyIntensity;
    this._fillLight.intensity = cfg.fillIntensity;
    this._ambientLight.intensity = cfg.ambientIntensity;

    this._matSteel.color.setHex(cfg.steelColor);
    this._matSteelEdge.color.setHex(cfg.steelEdgeColor);

    // 共有グリッドマテリアルの色だけ即時更新（ジオメトリ再構築＆シェーダー再コンパイルなし）
    this._matGridMinor.color.setHex(cfg.gridMinor);
    this._matGridMajor.color.setHex(cfg.gridMajor);
    this._matAxisAccentX.color.setHex(cfg.axisAccentX);
    this._matAxisAccentZ.color.setHex(cfg.axisAccentZ);

    this._applyConcreteVisualMode();
    this._updateBearingSteelVisibility();
    this._refreshRebarColorsOnly();

    // 3D 外力・地盤反力オーバーレイもテーマ配色に即時同期
    if (this._stabilityVisible && this._lastStabilityModel?.geom && this._lastStabilityData?.viz) {
      this._clearStabilityOverlay();
      this._buildStabilityOverlay(this._lastStabilityModel, this._lastStabilityData);
      this._stabilityGroup.visible = true;
      this._stabilityDirty = false;
    } else if (this._lastStabilityData) {
      this._stabilityDirty = true;
    }

    if (this._envGroup.children.length === 0) {
      this._buildEnvironment();
    }
  }

  setBuildStep(step) {
    const s = clamp(Math.round(Number(step) || 6), 1, 6);
    if (s === this._buildStep) return;
    this._buildStep = s;
    this._refreshRebarVisibility();
    this._updateBearingSteelVisibility();
  }

  setLayerVisible(layerId, visible) {
    if (!layerId) return;
    const flag = Boolean(visible);
    if (this._layerVisibility.get(layerId) === flag) return;
    this._layerVisibility.set(layerId, flag);

    if (layerId === 'CONCRETE') {
      this._applyConcreteVisualMode();
      this._updateBearingSteelVisibility();
      return;
    }
    if (layerId === 'CLASH') {
      this._clashGroup.visible = flag;
      return;
    }
    if (layerId === 'GRID') {
      this._envGroup.visible = flag;
      return;
    }
    if (layerId === 'BEARING') {
      this._updateBearingSteelVisibility();
    }
    this._refreshRebarVisibility();
  }

  setClip(clipObj) {
    const axis = clipObj?.axis;
    const validAxis = axis === 'x' || axis === 'y' || axis === 'z' ? axis : 'none';
    const ratio = clamp(Number(clipObj?.ratio ?? 0.5), 0, 1);
    this._clip = { axis: validAxis, ratio };
    this._applyClip();
  }

  _applyClip() {
    const { axis, ratio } = this._clip;
    const b = this._bounds;
    const pad = 0.45;

    if (axis === 'none') {
      this._clipPlane.set(new THREE.Vector3(0, -1, 0), 1e6);
      this._clipFrameGroup.visible = false;
      return;
    }

    const spanX = (b.maxX - b.minX) + pad * 2;
    const spanY = (b.maxY - b.minY) + pad * 2;
    const spanZ = (b.maxZ - b.minZ) + pad * 2;
    const midX = (b.minX + b.maxX) * 0.5;
    const midY = (b.minY + b.maxY) * 0.5;
    const midZ = (b.minZ + b.maxZ) * 0.5;

    this._clipFrameGroup.visible = true;

    if (axis === 'x') {
      const pos = lerp(b.minX - 0.08, b.maxX + 0.08, ratio);
      this._clipPlane.set(new THREE.Vector3(-1, 0, 0), pos);
      this._clipFrameGroup.position.set(pos, midY, midZ);
      this._clipFrameGroup.rotation.set(0, Math.PI * 0.5, 0);
      this._clipFrameGroup.scale.set(spanZ, spanY, 1);
    } else if (axis === 'y') {
      const pos = lerp(b.minY - 0.04, b.maxY + 0.12, ratio);
      this._clipPlane.set(new THREE.Vector3(0, -1, 0), pos);
      this._clipFrameGroup.position.set(midX, pos, midZ);
      this._clipFrameGroup.rotation.set(-Math.PI * 0.5, 0, 0);
      this._clipFrameGroup.scale.set(spanX, spanZ, 1);
    } else if (axis === 'z') {
      const pos = lerp(b.minZ - 0.08, b.maxZ + 0.08, ratio);
      this._clipPlane.set(new THREE.Vector3(0, 0, -1), pos);
      this._clipFrameGroup.position.set(midX, midY, pos);
      this._clipFrameGroup.rotation.set(0, 0, 0);
      this._clipFrameGroup.scale.set(spanX, spanY, 1);
    }
  }

  setHighlightMark(markOrNull) {
    const next = markOrNull ? String(markOrNull) : null;
    if (next === this._highlightMark) return;
    this._highlightMark = next;
    this._refreshRebarColorsOnly();
  }

  // --------------------------------------------------------------------------
  // リアルタイム安定計算 3D 外力・地盤反力オーバーレイ可視化
  // --------------------------------------------------------------------------

  /**
   * 安定計算結果に基づく 3D 外力・土圧・静水圧・底面地盤反力・合力点 xR / 核範囲オーバーレイを更新する。
   * @param {object} model generateAbutmentModel() の戻り値
   * @param {object} stability computeAbutmentStability() の戻り値
   * @param {boolean} visible 表示フラグ（false のときは即座に非表示化し描画負荷ゼロ）
   */
  updateStabilityOverlay(model, stability, visible = true) {
    if (this._disposed) return;

    this._lastStabilityModel = model || this._model || null;
    this._lastStabilityData = stability || null;
    this._stabilityVisible = Boolean(visible);

    if (!this._stabilityVisible) {
      this._stabilityGroup.visible = false;
      this._stabilityDirty = true;
      return;
    }

    this._clearStabilityOverlay();
    if (!this._lastStabilityModel?.geom || !this._lastStabilityData?.viz) {
      this._stabilityGroup.visible = false;
      this._stabilityDirty = false;
      return;
    }

    this._buildStabilityOverlay(this._lastStabilityModel, this._lastStabilityData);
    this._stabilityGroup.visible = true;
    this._stabilityDirty = false;
  }

  /**
   * 3D 外力・地盤反力オーバーレイの表示/非表示を切り替える。
   * @param {boolean} visible
   */
  setStabilityOverlayVisible(visible) {
    if (this._disposed) return;
    const next = Boolean(visible);
    this._stabilityVisible = next;

    if (!next) {
      this._stabilityGroup.visible = false;
      return;
    }

    if (this._stabilityDirty || this._stabilityGroup.children.length === 0) {
      if (this._lastStabilityModel?.geom && this._lastStabilityData?.viz) {
        this._clearStabilityOverlay();
        this._buildStabilityOverlay(this._lastStabilityModel, this._lastStabilityData);
        this._stabilityDirty = false;
      }
    }
    this._stabilityGroup.visible = this._stabilityGroup.children.length > 0;
  }

  /** 安定計算オーバーレイの全子メッシュのジオメトリ＆マテリアルを確実に解放 */
  _clearStabilityOverlay() {
    if (!this._stabilityGroup) return;
    const disposedGeos = new Set();
    const disposedMats = new Set();

    while (this._stabilityGroup.children.length > 0) {
      const child = this._stabilityGroup.children[0];
      this._stabilityGroup.remove(child);
      child.traverse((obj) => {
        if (obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m && !disposedMats.has(m)) {
              disposedMats.add(m);
              if (m.map) m.map.dispose();
              m.dispose();
            }
          }
        }
      });
    }
  }

  /** 安定計算オーバーレイの 3D 矢印（軸＋円錐ヘッド）を生成して group に追加 */
  _addStabilityArrow(parent, start, end, shaftGeo, headGeo, mat, shaftR, headR, headLen, renderOrder = 14) {
    _tmpDir.subVectors(end, start);
    const totalLen = _tmpDir.length();
    if (totalLen < 0.04) return;
    _tmpDir.divideScalar(totalLen);

    const effHeadLen = Math.min(headLen, totalLen * 0.48);
    const shaftLen = Math.max(0.01, totalLen - effHeadLen);

    if (_tmpDir.y < -0.999999) {
      _tmpQuat.setFromAxisAngle(_axisX, Math.PI);
    } else {
      _tmpQuat.setFromUnitVectors(_upY, _tmpDir);
    }

    const shaft = new THREE.Mesh(shaftGeo, mat);
    shaft.position.copy(start).addScaledVector(_tmpDir, shaftLen * 0.5);
    shaft.quaternion.copy(_tmpQuat);
    shaft.scale.set(shaftR, shaftLen, shaftR);
    shaft.renderOrder = renderOrder;

    const head = new THREE.Mesh(headGeo, mat);
    head.position.copy(start).addScaledVector(_tmpDir, shaftLen + effHeadLen * 0.5);
    head.quaternion.copy(_tmpQuat);
    head.scale.set(headR, effHeadLen, headR);
    head.renderOrder = renderOrder;

    parent.add(shaft, head);
  }

  /** 安定計算 3D オーバーレイ（上部工反力・背面土圧/静水圧・底面地盤反力・xR/核範囲）を構築 */
  _buildStabilityOverlay(model, stability) {
    const geom = model.geom;
    const viz = stability.viz;
    if (!geom || !viz) return;

    const W = (geom.W || 8000) * MM_TO_M;
    const Bf = (geom.Bf || 4500) * MM_TO_M;
    const H = (geom.H ?? ((geom.tf || 1100) + (geom.Hs || 3800) + (geom.Hp || 1600))) * MM_TO_M;
    const ySeat = (geom.ySeat ?? ((geom.tf || 1100) + (geom.Hs || 3800))) * MM_TO_M;
    const defaultHped = (geom.Hped ?? 250) * MM_TO_M;
    const isLight = this._theme === 'light';

    // オーバーレイ内で共有する軽量ユニットジオメトリ（_clearStabilityOverlay で一括解放）
    const unitShaftGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, false);
    const unitHeadGeo = new THREE.ConeGeometry(1, 1, 12, 1, false);
    let usedArrowGeo = false;
    const addArrow = (start, end, mat, shaftR, headR, headLen, renderOrder) => {
      usedArrowGeo = true;
      this._addStabilityArrow(this._stabilityGroup, start, end, unitShaftGeo, unitHeadGeo, mat, shaftR, headR, headLen, renderOrder);
    };

    // ------------------------------------------------------------------------
    // 1. 上部工反力矢印（各支承位置 geom.pedestals の上端）
    // ------------------------------------------------------------------------
    const sup = viz.superstructure || {};
    const Vsup = Math.max(0, Number(sup.V) || 0);
    const Hsup = Math.max(0, Number(sup.H) || 0);
    const pedestals = Array.isArray(geom.pedestals) && geom.pedestals.length > 0
      ? geom.pedestals
      : [{ cx: (sup.xBrg ?? (Bf * 0.35)) * M_TO_MM, cz: 0, h: defaultHped * M_TO_MM }];

    if (Vsup > 1.0) {
      const matV = new THREE.MeshStandardMaterial({
        color: isLight ? 0x0284c7 : 0x38bdf8,
        emissive: isLight ? 0x0369a1 : 0x0284c7,
        emissiveIntensity: isLight ? 0.18 : 0.32,
        roughness: 0.35,
        metalness: 0.15,
        transparent: true,
        opacity: isLight ? 0.96 : 0.92,
      });
      const arrowLenV = clamp(0.68 + (Vsup / 600) * 0.85, 0.68, 2.0);
      for (const ped of pedestals) {
        const cx = (ped.cx ?? 0) * MM_TO_M;
        const cz = (ped.cz ?? 0) * MM_TO_M;
        const pedH = (ped.h ?? defaultHped * M_TO_MM) * MM_TO_M;
        // コンクリート支承座＋鋼製ベースプレート(0.036m)＋上部シュー(0.044m)の直上
        const yTip = ySeat + pedH + 0.12;
        const start = new THREE.Vector3(cx, yTip + arrowLenV, cz);
        const end = new THREE.Vector3(cx, yTip, cz);
        addArrow(start, end, matV, 0.052, 0.135, 0.28, 15);
      }
    }

    if (Hsup > 5.0) {
      const matH = new THREE.MeshStandardMaterial({
        color: isLight ? 0xe11d48 : 0xfb7185,
        emissive: isLight ? 0xbe123c : 0xe11d48,
        emissiveIntensity: isLight ? 0.2 : 0.35,
        roughness: 0.35,
        metalness: 0.15,
        transparent: true,
        opacity: isLight ? 0.96 : 0.94,
      });
      const arrowLenH = clamp(0.58 + (Hsup / 180) * 0.92, 0.58, 1.85);
      for (const ped of pedestals) {
        const cx = (ped.cx ?? 0) * MM_TO_M;
        const cz = (ped.cz ?? 0) * MM_TO_M;
        const pedH = (ped.h ?? defaultHped * M_TO_MM) * MM_TO_M;
        const yH = ySeat + pedH + 0.22;
        const start = new THREE.Vector3(cx, yH, cz);
        const end = new THREE.Vector3(cx - arrowLenH, yH, cz);
        addArrow(start, end, matH, 0.044, 0.115, 0.24, 15);
      }
    }

    // ------------------------------------------------------------------------
    // 2. 背面主働土圧分布（＋静水圧）: 仮想背面 X = Bf の外側 (+X側)
    // ------------------------------------------------------------------------
    const ep = viz.earthPressure || {};
    const xBack = Number.isFinite(ep.xBack) ? ep.xBack : Bf;
    const hEp = Number.isFinite(ep.H) && ep.H > 0 ? ep.H : H;
    const Hw = clamp(Number(ep.Hw) || 0, 0, hEp);
    const pTop = Math.max(0, Number(ep.pTop) || 0);
    const pAtWater = Math.max(0, Number(ep.pAtWater) || 0);
    const pBot = Math.max(0, Number(ep.pBot) || 0);
    const pWaterBot = Math.max(0, Number(ep.pWaterBot) || 0);

    const pMaxRef = Math.max(pTop, pAtWater, pBot, pWaterBot, 10);
    const maxOutX = clamp(hEp * 0.34, 1.1, 2.3);
    const pScale = Math.min(maxOutX / pMaxRef, 0.024);

    // 3D配筋やウイングの視認性を妨げないよう橋台幅の中央 55% に抑える
    const epWidth = W * 0.55;
    const x0 = xBack + 0.03; // 躯体背面との Z-fighting 回避

    if (pBot > 0.5 || pTop > 0.5) {
      const epShape = new THREE.Shape();
      epShape.moveTo(x0, 0);
      epShape.lineTo(x0 + Math.max(0.02, pBot * pScale), 0);
      if (Hw > 0.03 && Hw < hEp - 0.03) {
        epShape.lineTo(x0 + Math.max(0.02, pAtWater * pScale), Hw);
      }
      epShape.lineTo(x0 + Math.max(0.02, pTop * pScale), hEp);
      epShape.lineTo(x0, hEp);
      epShape.closePath();

      const epGeo = new THREE.ExtrudeGeometry(epShape, {
        depth: epWidth,
        bevelEnabled: false,
        curveSegments: 1,
      });
      epGeo.translate(0, 0, -epWidth * 0.5);
      epGeo.computeVertexNormals();

      const matEpFill = new THREE.MeshStandardMaterial({
        color: isLight ? 0xd97706 : 0xf59e0b,
        emissive: isLight ? 0xb45309 : 0xd97706,
        emissiveIntensity: isLight ? 0.14 : 0.16,
        roughness: 0.55,
        metalness: 0.05,
        transparent: true,
        opacity: isLight ? 0.38 : 0.26,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const epMesh = new THREE.Mesh(epGeo, matEpFill);
      epMesh.renderOrder = 11;
      this._stabilityGroup.add(epMesh);

      const epEdgeGeo = new THREE.EdgesGeometry(epGeo, 15);
      const matEpEdge = new THREE.LineBasicMaterial({
        color: isLight ? 0xb45309 : 0xfbbf24,
        transparent: true,
        opacity: isLight ? 0.96 : 0.82,
      });
      const epEdge = new THREE.LineSegments(epEdgeGeo, matEpEdge);
      epEdge.renderOrder = 12;
      this._stabilityGroup.add(epEdge);

      // 水平押し矢印（-X向き、5段 × Z方向2列）
      const matEpArrow = new THREE.MeshStandardMaterial({
        color: isLight ? 0xd97706 : 0xf59e0b,
        emissive: isLight ? 0x92400e : 0xb45309,
        emissiveIntensity: isLight ? 0.18 : 0.25,
        roughness: 0.4,
        metalness: 0.1,
        transparent: true,
        opacity: isLight ? 0.96 : 0.9,
      });
      const zCols = epWidth > 2.2 ? [-epWidth * 0.26, epWidth * 0.26] : [0];
      const nRows = 5;
      for (let i = 0; i < nRows; i++) {
        const ratio = 0.1 + 0.2 * i;
        const y = hEp * ratio;
        let pAtY;
        if (Hw > 0.03 && y < Hw) {
          pAtY = lerp(pBot, pAtWater, y / Hw);
        } else {
          const drySpan = Math.max(1e-4, hEp - Hw);
          pAtY = lerp(Hw > 0.03 ? pAtWater : pBot, pTop, clamp((y - Hw) / drySpan, 0, 1));
        }
        const lenX = Math.max(0.32, pAtY * pScale);
        for (const zc of zCols) {
          const start = new THREE.Vector3(x0 + lenX + 0.04, y, zc);
          const end = new THREE.Vector3(x0 + 0.02, y, zc);
          addArrow(start, end, matEpArrow, 0.028, 0.075, 0.17, 13);
        }
      }
    }

    // 静水圧プリズム（Hw > 0 のとき青いプリズムを重ね描画）
    if (Hw > 0.03 && pWaterBot > 0.5) {
      const waterW = epWidth * 0.72;
      const xW0 = x0 + 0.015;
      const wShape = new THREE.Shape();
      wShape.moveTo(xW0, 0);
      wShape.lineTo(xW0 + Math.max(0.04, pWaterBot * pScale), 0);
      wShape.lineTo(xW0, Hw);
      wShape.closePath();

      const wGeo = new THREE.ExtrudeGeometry(wShape, {
        depth: waterW,
        bevelEnabled: false,
        curveSegments: 1,
      });
      wGeo.translate(0, 0, -waterW * 0.5);
      wGeo.computeVertexNormals();

      const matWaterFill = new THREE.MeshStandardMaterial({
        color: isLight ? 0x0284c7 : 0x0ea5e9,
        emissive: isLight ? 0x0369a1 : 0x0284c7,
        emissiveIntensity: isLight ? 0.16 : 0.22,
        roughness: 0.35,
        metalness: 0.1,
        transparent: true,
        opacity: isLight ? 0.42 : 0.36,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const wMesh = new THREE.Mesh(wGeo, matWaterFill);
      wMesh.renderOrder = 12;
      this._stabilityGroup.add(wMesh);

      const wEdgeGeo = new THREE.EdgesGeometry(wGeo, 15);
      const matWaterEdge = new THREE.LineBasicMaterial({
        color: isLight ? 0x0369a1 : 0x38bdf8,
        transparent: true,
        opacity: isLight ? 0.96 : 0.92,
      });
      const wEdge = new THREE.LineSegments(wEdgeGeo, matWaterEdge);
      wEdge.renderOrder = 13;
      this._stabilityGroup.add(wEdge);

      // 地下水位ライン (Y = Hw)
      const wlGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(xW0, Hw, -epWidth * 0.55),
        new THREE.Vector3(xW0, Hw, epWidth * 0.55),
      ]);
      const wlMat = new THREE.LineBasicMaterial({
        color: isLight ? 0x0284c7 : 0x38bdf8,
        transparent: true,
        opacity: 0.95,
      });
      const wlLine = new THREE.Line(wlGeo, wlMat);
      wlLine.renderOrder = 14;
      this._stabilityGroup.add(wlLine);

      // 静水圧の水平押し矢印（中央列、2〜3段）
      const matWArrow = new THREE.MeshStandardMaterial({
        color: isLight ? 0x0284c7 : 0x38bdf8,
        emissive: 0x0369a1,
        emissiveIntensity: isLight ? 0.18 : 0.28,
        roughness: 0.35,
        metalness: 0.1,
        transparent: true,
        opacity: 0.94,
      });
      const nWaterArrows = Hw > 2.0 ? 3 : 2;
      for (let i = 0; i < nWaterArrows; i++) {
        const y = Hw * ((i + 0.5) / (nWaterArrows + 0.5));
        const pwY = pWaterBot * (1 - y / Hw);
        const lenX = Math.max(0.24, pwY * pScale);
        const start = new THREE.Vector3(xW0 + lenX + 0.04, y, 0);
        const end = new THREE.Vector3(xW0 + 0.02, y, 0);
        addArrow(start, end, matWArrow, 0.024, 0.064, 0.14, 14);
      }
    }

    // ------------------------------------------------------------------------
    // 3. 底面地盤反力分布（Y = 0 直下）
    // ------------------------------------------------------------------------
    const bp = viz.bearingPressure || {};
    const bpBf = Number.isFinite(bp.Bf) && bp.Bf > 0 ? bp.Bf : Bf;
    const qaEff = Math.max(50, Number(bp.qaEff) || 350);
    const uplift = Boolean(bp.uplift);
    const overturned = Boolean(bp.overturned);
    const bearingOk = stability.stability?.bearing?.ok ?? (!overturned && (Number(bp.qMax) || 0) <= qaEff);

    let bpColorHex;
    let bpEdgeHex;
    if (!bearingOk || overturned) {
      bpColorHex = isLight ? 0xdc2626 : 0xef4444; // クリムゾン赤警告系
      bpEdgeHex = isLight ? 0x991b1b : 0xf87171;
    } else if (uplift) {
      bpColorHex = isLight ? 0xd97706 : 0xf59e0b; // アンバー警告系
      bpEdgeHex = isLight ? 0xb45309 : 0xfbbf24;
    } else {
      bpColorHex = isLight ? 0x059669 : 0x10b981; // エメラルドグリーン系
      bpEdgeHex = isLight ? 0x047857 : 0x34d399;
    }

    const bearingW = W * 0.72;
    const yBase = -0.02;
    const maxDepth = clamp(bpBf * 0.42, 1.05, 2.1);
    const qMaxRaw = Math.max(0, Number(bp.qMax) || 0);
    const qScale = maxDepth / Math.max(qaEff, Math.min(qMaxRaw, qaEff * 2.0), 100);

    let xStart = clamp(Number(bp.xToe ?? 0), 0, bpBf);
    let xEnd = clamp(Number(bp.xHeel ?? bpBf), xStart, bpBf);
    let dStart = clamp((Number(bp.qToe) || 0) * qScale, 0, maxDepth * 1.15);
    let dEnd = clamp((Number(bp.qHeel) || 0) * qScale, 0, maxDepth * 1.15);

    if (overturned || xEnd - xStart < 0.05) {
      // 転倒極限超過時は接地端側に赤い警告くさびを表示
      const atToe = (Number(bp.xR) || 0) < bpBf * 0.5;
      xStart = atToe ? 0 : Math.max(0, bpBf - 0.36);
      xEnd = atToe ? Math.min(bpBf, 0.36) : bpBf;
      dStart = atToe ? maxDepth * 1.05 : 0;
      dEnd = atToe ? 0 : maxDepth * 1.05;
    }

    if (xEnd - xStart >= 0.04 && (dStart > 0.02 || dEnd > 0.02)) {
      const bpShape = new THREE.Shape();
      bpShape.moveTo(xStart, yBase);
      bpShape.lineTo(xEnd, yBase);
      bpShape.lineTo(xEnd, yBase - dEnd);
      bpShape.lineTo(xStart, yBase - dStart);
      bpShape.closePath();

      const bpGeo = new THREE.ExtrudeGeometry(bpShape, {
        depth: bearingW,
        bevelEnabled: false,
        curveSegments: 1,
      });
      bpGeo.translate(0, 0, -bearingW * 0.5);
      bpGeo.computeVertexNormals();

      const matBpFill = new THREE.MeshStandardMaterial({
        color: bpColorHex,
        emissive: bpColorHex,
        emissiveIntensity: isLight ? 0.14 : 0.18,
        roughness: 0.5,
        metalness: 0.05,
        transparent: true,
        opacity: isLight ? 0.38 : 0.3,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const bpMesh = new THREE.Mesh(bpGeo, matBpFill);
      bpMesh.renderOrder = 11;
      this._stabilityGroup.add(bpMesh);

      const bpEdgeGeo = new THREE.EdgesGeometry(bpGeo, 15);
      const matBpEdge = new THREE.LineBasicMaterial({
        color: bpEdgeHex,
        transparent: true,
        opacity: isLight ? 0.96 : 0.88,
      });
      const bpEdge = new THREE.LineSegments(bpEdgeGeo, matBpEdge);
      bpEdge.renderOrder = 12;
      this._stabilityGroup.add(bpEdge);

      // 上向き地盤反力矢印群
      const matBpArrow = new THREE.MeshStandardMaterial({
        color: bpColorHex,
        emissive: bpColorHex,
        emissiveIntensity: isLight ? 0.18 : 0.25,
        roughness: 0.38,
        metalness: 0.1,
        transparent: true,
        opacity: 0.94,
      });
      const span = xEnd - xStart;
      const nArrowsX = clamp(Math.round(span / 0.72) + 1, 3, 6);
      const zColsBp = bearingW > 2.5 ? [-bearingW * 0.26, bearingW * 0.26] : [0];

      for (let i = 0; i < nArrowsX; i++) {
        const u = nArrowsX === 1 ? 0.5 : (i + 0.5) / nArrowsX;
        const x = lerp(xStart, xEnd, u);
        const depth = lerp(dStart, dEnd, u);
        if (depth < 0.14) continue;
        for (const zc of zColsBp) {
          const start = new THREE.Vector3(x, yBase - depth, zc);
          const end = new THREE.Vector3(x, yBase - 0.01, zc);
          addArrow(start, end, matBpArrow, 0.028, 0.072, 0.16, 13);
        }
      }
    }

    // 浮き上がり発生時（uplift / overturned）：非接地領域に赤い破線枠＆ハッチアウトラインを描画
    if (uplift || overturned) {
      const gapRegions = [];
      if (xEnd < bpBf - 0.04) gapRegions.push([xEnd, bpBf]);
      if (xStart > 0.04) gapRegions.push([0, xStart]);
      if (gapRegions.length > 0) {
        const yGap = yBase - 0.016;
        const halfW = bearingW * 0.5;
        const matUpliftDash = new THREE.LineDashedMaterial({
          color: isLight ? 0xdc2626 : 0xf87171,
          dashSize: 0.18,
          gapSize: 0.1,
          transparent: true,
          opacity: 0.95,
        });
        for (const [gx1, gx2] of gapRegions) {
          // 非接地領域の外周破線枠
          const borderPts = [
            new THREE.Vector3(gx1, yGap, -halfW),
            new THREE.Vector3(gx2, yGap, -halfW),
            new THREE.Vector3(gx2, yGap, halfW),
            new THREE.Vector3(gx1, yGap, halfW),
            new THREE.Vector3(gx1, yGap, -halfW),
          ];
          const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
          const borderLine = new THREE.Line(borderGeo, matUpliftDash);
          borderLine.computeLineDistances();
          borderLine.renderOrder = 15;
          this._stabilityGroup.add(borderLine);

          // 対角クロスの破線（非接地＝浮き上がりゾーンを視覚的に明示）
          const diagPts = [
            new THREE.Vector3(gx1, yGap, -halfW),
            new THREE.Vector3(gx2, yGap, halfW),
            new THREE.Vector3(gx2, yGap, -halfW),
            new THREE.Vector3(gx1, yGap, halfW),
          ];
          const diagGeo = new THREE.BufferGeometry().setFromPoints(diagPts);
          const diagLines = new THREE.LineSegments(diagGeo, matUpliftDash);
          diagLines.computeLineDistances();
          diagLines.renderOrder = 15;
          this._stabilityGroup.add(diagLines);
        }
      }
    }

    // ------------------------------------------------------------------------
    // 4. 底面合力作用点 xR マーカー（黄色）＆ 核範囲 (B/6) ガイド（シアン）
    // ------------------------------------------------------------------------
    const kernW = bpBf / 3; // 中央 B/3 = [B/2 - B/6, B/2 + B/6]
    const guideSpanZ = W + 0.56; // 橋台全幅の外側（+Z / -Z 双方）へ突出させ等角視点から一目で視認可能
    const yKern = yBase - 0.03;

    // 核範囲 (B/3) シアンガイドバー
    const kernBarGeo = new THREE.BoxGeometry(kernW, 0.024, guideSpanZ);
    const matKern = new THREE.MeshBasicMaterial({
      color: isLight ? 0x0891b2 : 0x22d3ee,
      transparent: true,
      opacity: isLight ? 0.34 : 0.42,
      depthWrite: false,
    });
    const kernBar = new THREE.Mesh(kernBarGeo, matKern);
    kernBar.position.set(bpBf * 0.5, yKern, 0);
    kernBar.renderOrder = 14;
    this._stabilityGroup.add(kernBar);

    const kernEdgeGeo = new THREE.EdgesGeometry(kernBarGeo, 15);
    const matKernEdge = new THREE.LineBasicMaterial({
      color: isLight ? 0x0e7490 : 0x22d3ee,
      transparent: true,
      opacity: 0.94,
    });
    const kernEdge = new THREE.LineSegments(kernEdgeGeo, matKernEdge);
    kernEdge.position.copy(kernBar.position);
    kernEdge.renderOrder = 15;
    this._stabilityGroup.add(kernEdge);

    // フーチング中心線 (X = Bf/2) 細ライン
    const centerLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(bpBf * 0.5, yKern - 0.014, -guideSpanZ * 0.54),
      new THREE.Vector3(bpBf * 0.5, yKern - 0.014, guideSpanZ * 0.54),
    ]);
    const matCenterLine = new THREE.LineBasicMaterial({
      color: isLight ? 0x0369a1 : 0xa5f3fc,
      transparent: true,
      opacity: 0.88,
    });
    const centerLine = new THREE.Line(centerLineGeo, matCenterLine);
    centerLine.renderOrder = 15;
    this._stabilityGroup.add(centerLine);

    // 合力作用点 xR 黄色マーカー（ロッド＋両端（+Z / -Z 突出側）・中央の円錐＆球マーカー）
    const xRClamped = clamp(Number.isFinite(bp.xR) ? bp.xR : bpBf * 0.5, -bpBf * 0.35, bpBf * 1.35);
    const matXR = new THREE.MeshStandardMaterial({
      color: isLight ? 0xeab308 : 0xfacc15,
      emissive: isLight ? 0xb45309 : 0xeab308,
      emissiveIntensity: isLight ? 0.28 : 0.45,
      roughness: 0.28,
      metalness: 0.2,
    });

    const xRRodLen = guideSpanZ + 0.36;
    const xRRodGeo = new THREE.CylinderGeometry(0.032, 0.032, xRRodLen, 12);
    xRRodGeo.rotateX(Math.PI * 0.5);
    const xRRod = new THREE.Mesh(xRRodGeo, matXR);
    xRRod.position.set(xRClamped, yKern - 0.03, 0);
    xRRod.renderOrder = 16;
    this._stabilityGroup.add(xRRod);

    const xRConeGeo = new THREE.ConeGeometry(0.115, 0.26, 16);
    const xRSphereGeo = new THREE.SphereGeometry(0.082, 14, 10);
    const markerZs = [-xRRodLen * 0.5, 0, xRRodLen * 0.5];
    for (const zm of markerZs) {
      const cone = new THREE.Mesh(xRConeGeo, matXR);
      cone.position.set(xRClamped, yKern - 0.17, zm);
      cone.renderOrder = 16;
      this._stabilityGroup.add(cone);

      const sphere = new THREE.Mesh(xRSphereGeo, matXR);
      sphere.position.set(xRClamped, yKern - 0.03, zm);
      sphere.renderOrder = 16;
      this._stabilityGroup.add(sphere);
    }

    // ------------------------------------------------------------------------
    // 5. 桁かかり長 SE ＆ 桁端遊間 g ゾーン可視化（桁座上面 Y = ySeat）
    // ------------------------------------------------------------------------
    const seatViz = viz.seat;
    if (seatViz && Number.isFinite(seatViz.xStemFront) && Number.isFinite(seatViz.xParapetFront)) {
      const xSeatF = seatViz.xStemFront;
      const xSeatB = seatViz.xParapetFront;
      const ySeatPlane = (Number.isFinite(seatViz.ySeat) ? seatViz.ySeat : g.ySeat * 0.001) + 0.016;
      const gapM = Math.max(0, Number(seatViz.girderGap || 0) * 0.001);
      const xSeEnd = Math.max(xSeatF + 0.02, xSeatB - gapM);
      const seLenM = Math.max(0, xSeEnd - xSeatF);
      const seatOk = Boolean(seatViz.ok);
      const seOk = Boolean(seatViz.seOk);
      const seatBandZ = W * 0.90;

      // 有効桁かかり長 SE ゾーン（OK: シアンエメラルド / 縁端注意: アンバー / SE不足NG: クリムゾン赤）
      if (seLenM > 0.02) {
        const seHex = !seOk
          ? (isLight ? 0xdc2626 : 0xef4444)
          : !seatOk
            ? (isLight ? 0xd97706 : 0xf59e0b)
            : (isLight ? 0x0d9488 : 0x14b8a6);
        const seEdgeHex = !seOk
          ? (isLight ? 0x991b1b : 0xfca5a5)
          : !seatOk
            ? (isLight ? 0xb45309 : 0xfcd34d)
            : (isLight ? 0x0f766e : 0x5eead4);

        const seGeo = new THREE.BoxGeometry(seLenM, 0.026, seatBandZ);
        const matSeFill = new THREE.MeshBasicMaterial({
          color: seHex,
          transparent: true,
          opacity: isLight ? 0.34 : 0.30,
          depthWrite: false,
        });
        const seMesh = new THREE.Mesh(seGeo, matSeFill);
        seMesh.position.set(xSeatF + seLenM * 0.5, ySeatPlane, 0);
        seMesh.renderOrder = 13;
        this._stabilityGroup.add(seMesh);

        const seEdgeGeo = new THREE.EdgesGeometry(seGeo, 15);
        const matSeEdge = new THREE.LineBasicMaterial({
          color: seEdgeHex,
          transparent: true,
          opacity: 0.95,
        });
        const seEdge = new THREE.LineSegments(seEdgeGeo, matSeEdge);
        seEdge.position.copy(seMesh.position);
        seEdge.renderOrder = 14;
        this._stabilityGroup.add(seEdge);

        // 側面外側の SE 範囲バー（等角視点で桁かかり長が一目で分かるインジケータ）
        const yBar = ySeatPlane + 0.04;
        const matSeArrow = new THREE.MeshStandardMaterial({
          color: seHex,
          emissive: seHex,
          emissiveIntensity: isLight ? 0.22 : 0.38,
          roughness: 0.32,
          metalness: 0.15,
        });
        for (const zSide of [-seatBandZ * 0.52, seatBandZ * 0.52]) {
          const rodGeo = new THREE.CylinderGeometry(0.022, 0.022, seLenM, 10);
          rodGeo.rotateZ(Math.PI * 0.5);
          const rod = new THREE.Mesh(rodGeo, matSeArrow);
          rod.position.set(xSeatF + seLenM * 0.5, yBar, zSide);
          rod.renderOrder = 15;
          this._stabilityGroup.add(rod);

          // 両端の目印ディスク
          const capGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.022, 12);
          capGeo.rotateZ(Math.PI * 0.5);
          const cap1 = new THREE.Mesh(capGeo, matSeArrow);
          cap1.position.set(xSeatF, yBar, zSide);
          cap1.renderOrder = 15;
          this._stabilityGroup.add(cap1);
          const cap2 = new THREE.Mesh(capGeo, matSeArrow);
          cap2.position.set(xSeEnd, yBar, zSide);
          cap2.renderOrder = 15;
          this._stabilityGroup.add(cap2);
        }
      }

      // 桁端遊間 g ゾーン（スレートグレー半透明帯）
      const actualGapM = Math.max(0, xSeatB - xSeEnd);
      if (actualGapM > 0.01) {
        const gapGeo = new THREE.BoxGeometry(actualGapM, 0.024, seatBandZ);
        const matGap = new THREE.MeshBasicMaterial({
          color: isLight ? 0x64748b : 0x94a3b8,
          transparent: true,
          opacity: isLight ? 0.42 : 0.34,
          depthWrite: false,
        });
        const gapMesh = new THREE.Mesh(gapGeo, matGap);
        gapMesh.position.set(xSeEnd + actualGapM * 0.5, ySeatPlane, 0);
        gapMesh.renderOrder = 13;
        this._stabilityGroup.add(gapMesh);
      }
    }

    if (!usedArrowGeo) {
      unitShaftGeo.dispose();
      unitHeadGeo.dispose();
    }
  }

  // --------------------------------------------------------------------------
  // 2点間距離計測（定規モード）
  // --------------------------------------------------------------------------

  setMeasureMode(enabled) {
    this._measureMode = Boolean(enabled);
    this.renderer.domElement.style.cursor = this._measureMode ? 'crosshair' : 'default';
    if (!this._measureMode) {
      this._measureHoverPt = null;
      this._updateMeasureVisuals();
    }
    this._emitMeasureState();
  }

  clearMeasure() {
    this._measureP1 = null;
    this._measureP2 = null;
    this._measureHoverPt = null;
    this._updateMeasureVisuals();
    this._emitMeasureState();
  }

  _updateMeasureVisuals() {
    const p1 = this._measureP1;
    const p2 = this._measureP2;
    const hover = this._measureMode && p1 && !p2 ? this._measureHoverPt : null;

    this._mMarker1.visible = Boolean(p1);
    if (p1) this._mMarker1.position.copy(p1);

    this._mMarker2.visible = Boolean(p2);
    if (p2) this._mMarker2.position.copy(p2);

    this._mMarkerHover.visible = Boolean(this._measureMode && this._measureHoverPt);
    if (this._measureHoverPt) this._mMarkerHover.position.copy(this._measureHoverPt);

    const setLineCoords = (line, a, b, needsDist = false) => {
      const attr = line.geometry.getAttribute('position');
      attr.setXYZ(0, a.x, a.y, a.z);
      attr.setXYZ(1, b.x, b.y, b.z);
      attr.needsUpdate = true;
      line.geometry.computeBoundingSphere();
      if (needsDist) line.computeLineDistances();
    };

    if (p1 && p2) {
      this._mMainLine.visible = true;
      setLineCoords(this._mMainLine, p1, p2, false);

      const cX = _tmpV1.set(p2.x, p1.y, p1.z);
      const cXZ = _tmpV2.set(p2.x, p1.y, p2.z);

      this._mGuideX.visible = Math.abs(p2.x - p1.x) > 0.005;
      setLineCoords(this._mGuideX, p1, cX, true);

      this._mGuideZ.visible = Math.abs(p2.z - p1.z) > 0.005;
      setLineCoords(this._mGuideZ, cX, cXZ, true);

      this._mGuideY.visible = Math.abs(p2.y - p1.y) > 0.005;
      setLineCoords(this._mGuideY, cXZ, p2, true);

      this._mPreviewLine.visible = false;
    } else {
      this._mMainLine.visible = false;
      this._mGuideX.visible = false;
      this._mGuideY.visible = false;
      this._mGuideZ.visible = false;

      if (p1 && hover) {
        this._mPreviewLine.visible = true;
        setLineCoords(this._mPreviewLine, p1, hover, true);
      } else {
        this._mPreviewLine.visible = false;
      }
    }
  }

  _emitMeasureState() {
    if (typeof this.callbacks.onMeasureUpdate !== 'function') return;
    const p1 = this._measureP1;
    const p2 = this._measureP2;

    const toMm = (v) => (v ? [Math.round(v.x * M_TO_MM), Math.round(v.y * M_TO_MM), Math.round(v.z * M_TO_MM)] : null);

    this.callbacks.onMeasureUpdate({
      active: this._measureMode,
      p1Mm: toMm(p1),
      p2Mm: toMm(p2),
      distMm: p1 && p2 ? Math.round(p1.distanceTo(p2) * M_TO_MM) : null,
      dxMm: p1 && p2 ? Math.round(Math.abs(p2.x - p1.x) * M_TO_MM) : null,
      dyMm: p1 && p2 ? Math.round(Math.abs(p2.y - p1.y) * M_TO_MM) : null,
      dzMm: p1 && p2 ? Math.round(Math.abs(p2.z - p1.z) * M_TO_MM) : null,
    });
  }

  // --------------------------------------------------------------------------
  // カメラ制御＆動的 FOV 距離補正＆干渉フォーカス
  // --------------------------------------------------------------------------

  /** 最新のコンテナ寸法からカメラのアスペクト比を同期 */
  _syncAspectFromContainer() {
    const w = this.containerEl.clientWidth;
    const h = this.containerEl.clientHeight;
    if (w > 0 && h > 0) {
      const actualAspect = w / h;
      if (Math.abs(this.camera.aspect - actualAspect) > 1e-4) {
        this.camera.aspect = actualAspect;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(w, h, false);
      }
    }
  }

  /** 縦長・横長いずれのビューポートでも橋台全体が見切れない最適カメラ距離を算出 */
  _computeFitDistance() {
    const b = this._bounds;
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const aspect = clamp(this.camera.aspect || 1, 0.2, 5.0);
    const hFov = 2 * Math.atan(Math.tan(vFov * 0.5) * aspect);
    const effectiveFov = Math.min(vFov, hFov);
    const sinHalf = Math.max(Math.sin(effectiveFov * 0.5), 0.08);
    const d = (b.radius / sinHalf) * 1.12;
    this.controls.maxDistance = Math.max(110, d * 3.2);
    return Math.max(d, 6.2);
  }

  setCameraPreset(name, instant = false) {
    // 最新のビューポート aspect を必ず反映してから距離計算
    this._syncAspectFromContainer();

    const b = this._bounds;
    const g = this._model?.geom;
    const d = this._computeFitDistance();
    const cx = b.center.x;
    const cy = b.center.y;

    let pos = new THREE.Vector3();
    let tgt = new THREE.Vector3(cx, cy, 0);

    switch (name) {
      case 'front': {
        // 正面図：前面 (-X) 側から橋台幅方向全体を見切れなく一望
        const xFront = g ? (g.xStemFront ?? g.Btoe ?? 1200) * MM_TO_M : cx;
        tgt.set(xFront, cy, 0);
        pos.set(xFront - d, cy, 0);
        this._activePreset = 'front';
        break;
      }
      case 'side': {
        // 側面図：+Z 側から見て 左=つま先(-X), 右=背面(+X) に一致
        tgt.set(cx, cy, 0);
        pos.set(cx, cy, d);
        this._activePreset = 'side';
        break;
      }
      case 'top': {
        // 平面図：真上 (+Y) から全体を見下ろし
        tgt.set(cx, cy * 0.5, 0);
        pos.set(cx - 0.02, cy * 0.5 + d, 0.02);
        this._activePreset = 'top';
        break;
      }
      case 'bearing': {
        // 支承座＆アンカーボルト群クローズアップ
        const peds = g?.pedestals;
        if (Array.isArray(peds) && peds.length > 0) {
          const ped = peds.reduce((best, cur) => (cur.cz >= best.cz ? cur : best), peds[0]);
          const ySeat = (g.ySeat ?? ((g.tf || 1100) + (g.Hs || 3800))) * MM_TO_M;
          const pedH = (ped.h ?? g.Hped ?? 250) * MM_TO_M;
          tgt.set(ped.cx * MM_TO_M, ySeat + pedH * 0.4, ped.cz * MM_TO_M);
          pos.set(tgt.x - 1.55, tgt.y + 1.05, tgt.z + 1.45);
        } else {
          tgt.set(cx, b.maxY * 0.72, 0);
          pos.set(cx - 2.4, b.maxY + 1.4, 2.6);
        }
        this._activePreset = 'bearing';
        break;
      }
      case 'clash': {
        if (this._model?.clashes?.length > 0) {
          this.focusClash(0, instant);
          return;
        }
        this.setCameraPreset('bearing', instant);
        return;
      }
      case 'iso':
      default: {
        // 等角俯瞰：縦長 split・モバイル・横長 3D いずれでも左右翼壁〜フーチング両端が見切れゼロ
        tgt.set(cx, cy * 0.94, 0);
        pos.copy(tgt).addScaledVector(_isoDir, d);
        this._activePreset = 'iso';
        break;
      }
    }

    if (instant) {
      this._camAnim = null;
      this.camera.position.copy(pos);
      this.controls.target.copy(tgt);
      this.camera.updateMatrixWorld();
      this.controls.update();
    } else {
      this._startCameraAnim(pos, tgt, 0.45);
    }
  }

  setCamera(pos, tgt) {
    this._camAnim = null;
    this._activePreset = null;
    if (pos) toVec3(pos, this.camera.position);
    if (tgt) toVec3(tgt, this.controls.target);
    this.camera.updateMatrixWorld();
    this.controls.update();
  }

  getCamera() {
    const p = [
      Number(this.camera.position.x.toFixed(4)),
      Number(this.camera.position.y.toFixed(4)),
      Number(this.camera.position.z.toFixed(4)),
    ];
    const t = [
      Number(this.controls.target.x.toFixed(4)),
      Number(this.controls.target.y.toFixed(4)),
      Number(this.controls.target.z.toFixed(4)),
    ];
    return { pos: p, tgt: t, position: p, target: t };
  }

  focusClash(index, instant = false) {
    const clashes = this._model?.clashes;
    if (!Array.isArray(clashes) || clashes.length === 0) return;

    const idx = clamp(Math.round(Number(index) || 0), 0, clashes.length - 1);
    const clash = clashes[idx];
    if (!clash?.pointMm) return;

    this._activePreset = null;

    const tgt = new THREE.Vector3(
      clash.pointMm[0] * MM_TO_M,
      clash.pointMm[1] * MM_TO_M,
      clash.pointMm[2] * MM_TO_M
    );

    // 貫通部位が最も鮮明に観察できる近接アングルへフォーカス
    const zSign = tgt.z >= 0 ? 1 : -1;
    const offset = new THREE.Vector3(-0.78, 0.56, 0.76 * zSign);
    const pos = tgt.clone().add(offset);

    if (instant) {
      this._camAnim = null;
      this.camera.position.copy(pos);
      this.controls.target.copy(tgt);
      this.camera.updateMatrixWorld();
      this.controls.update();
    } else {
      this._startCameraAnim(pos, tgt, 0.48);
    }
  }

  _startCameraAnim(toPos, toTgt, duration = 0.45) {
    this._camAnim = {
      fromPos: this.camera.position.clone(),
      fromTgt: this.controls.target.clone(),
      toPos: toPos.clone(),
      toTgt: toTgt.clone(),
      elapsed: 0,
      duration: Math.max(0.05, duration),
    };
  }

  // --------------------------------------------------------------------------
  // レイキャスト＆ポインタインタラクション
  // --------------------------------------------------------------------------

  _updateRaycasterFromEvent(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    this._pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this._pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(this._pointerNdc, this.camera);
    return true;
  }

  /** クリッピング平面の可視側にある点かを判定 */
  _isPointUnclipped(point) {
    if (this._clip.axis === 'none') return true;
    return this._clipPlane.distanceToPoint(point) >= -1e-4;
  }

  /** 表示中の鉄筋＆アンカーへのレイキャスト（instanceId -> bar 逆引き） */
  _raycastBars() {
    const targets = [];
    const lookupMap = new Map();

    const register = (mesh, lookup) => {
      if (mesh && mesh.visible && mesh.count > 0) {
        targets.push(mesh);
        lookupMap.set(mesh, lookup);
      }
    };

    register(this._rebarSegMesh, this._rebarSegToBar);
    register(this._rebarJointMesh, this._rebarJointToBar);
    register(this._anchorShaftMesh, this._anchorShaftToBar);
    register(this._anchorNutMesh, this._anchorNutToBar);
    register(this._anchorWasherMesh, this._anchorWasherToBar);

    if (targets.length === 0) return null;

    const hits = this._raycaster.intersectObjects(targets, false);
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      if (!this._isPointUnclipped(hit.point)) continue;
      if (hit.instanceId === undefined || hit.instanceId === null) continue;
      const lookup = lookupMap.get(hit.object);
      const bar = lookup ? lookup[hit.instanceId] : null;
      if (bar) {
        return { bar, point: hit.point };
      }
    }
    return null;
  }

  /** コンクリート表面・鋼製支承表面または基準地盤面(Y=0)上の3D座標を取得 */
  _raycastConcreteOrGround() {
    const concLayerOn = this._layerVisibility.get('CONCRETE') !== false;
    if (concLayerOn && this._concreteMode !== 'hidden' && this._concreteMeshes.length > 0) {
      const meshes = this._bearingSteelGroup.visible
        ? this._concreteMeshes.concat(this._steelMeshes)
        : this._concreteMeshes;
      const hits = this._raycaster.intersectObjects(meshes, false);
      for (let i = 0; i < hits.length; i++) {
        if (this._isPointUnclipped(hits[i].point)) {
          return hits[i].point;
        }
      }
    }

    const pt = new THREE.Vector3();
    if (this._raycaster.ray.intersectPlane(_groundPlane, pt)) {
      if (Number.isFinite(pt.x) && Number.isFinite(pt.z) && pt.lengthSq() < 2500) {
        return pt;
      }
    }
    return null;
  }

  /** 干渉マーカーへのレイキャスト */
  _raycastClash() {
    if (!this._clashGroup.visible || this._clashHitMeshes.length === 0) return -1;
    const hits = this._raycaster.intersectObjects(this._clashHitMeshes, false);
    if (hits.length > 0 && typeof hits[0].object.userData.clashIndex === 'number') {
      return hits[0].object.userData.clashIndex;
    }
    return -1;
  }

  _onPointerDown(event) {
    this._isPointerDown = true;
    this._activeButtons = event.buttons;
    this._pointerDownPos.x = event.clientX;
    this._pointerDownPos.y = event.clientY;
  }

  _onPointerMove(event) {
    if (this._isPointerDown && event.buttons !== 0) return;
    if (!this._updateRaycasterFromEvent(event)) return;

    const barHit = this._raycastBars();
    const worldPt = barHit ? barHit.point : this._raycastConcreteOrGround();

    if (this._measureMode) {
      this._measureHoverPt = worldPt ? worldPt.clone() : null;
      this._updateMeasureVisuals();
    } else {
      const clashIdx = this._raycastClash();
      this.renderer.domElement.style.cursor = (clashIdx >= 0 || barHit) ? 'pointer' : 'default';
    }

    const nextHoverId = barHit ? barHit.bar.id : null;
    if (nextHoverId !== this._hoveredBarId) {
      this._hoveredBarId = nextHoverId;
      this._refreshRebarColorsOnly();
    }

    if (typeof this.callbacks.onHoverBar === 'function') {
      const worldPointMm = worldPt
        ? [
            Math.round(worldPt.x * M_TO_MM),
            Math.round(worldPt.y * M_TO_MM),
            Math.round(worldPt.z * M_TO_MM),
          ]
        : null;
      this.callbacks.onHoverBar(barHit ? barHit.bar : null, worldPointMm);
    }
  }

  _onPointerUp(event) {
    const wasDown = this._isPointerDown;
    this._isPointerDown = false;
    this._activeButtons = event.buttons;

    if (!wasDown || event.button !== 0) return;
    const dx = event.clientX - this._pointerDownPos.x;
    const dy = event.clientY - this._pointerDownPos.y;
    if (dx * dx + dy * dy > 25) return;

    if (!this._updateRaycasterFromEvent(event)) return;

    // 1. 2点間距離計測（定規モード）
    if (this._measureMode) {
      const barHit = this._raycastBars();
      const pt = barHit ? barHit.point : this._raycastConcreteOrGround();
      if (!pt) return;

      if (!this._measureP1 || (this._measureP1 && this._measureP2)) {
        this._measureP1 = pt.clone();
        this._measureP2 = null;
      } else {
        this._measureP2 = pt.clone();
      }
      this._updateMeasureVisuals();
      this._emitMeasureState();
      return;
    }

    // 2. 干渉マーカークリック優先判定
    const clashIdx = this._raycastClash();
    if (clashIdx >= 0) {
      this.focusClash(clashIdx);
      if (typeof this.callbacks.onClashClick === 'function') {
        this.callbacks.onClashClick(clashIdx);
      }
      return;
    }

    // 3. 鉄筋クリック選択
    const barHit = this._raycastBars();
    if (barHit) {
      if (this._selectedBarId === barHit.bar.id) {
        this._selectedBarId = null;
        this._refreshRebarColorsOnly();
        if (typeof this.callbacks.onSelectBar === 'function') {
          this.callbacks.onSelectBar(null);
        }
      } else {
        this._selectedBarId = barHit.bar.id;
        this._refreshRebarColorsOnly();
        if (typeof this.callbacks.onSelectBar === 'function') {
          this.callbacks.onSelectBar(barHit.bar);
        }
      }
    } else if (this._selectedBarId !== null) {
      this._selectedBarId = null;
      this._refreshRebarColorsOnly();
      if (typeof this.callbacks.onSelectBar === 'function') {
        this.callbacks.onSelectBar(null);
      }
    }
  }

  _onPointerLeave() {
    this._isPointerDown = false;
    if (this._hoveredBarId !== null) {
      this._hoveredBarId = null;
      this._refreshRebarColorsOnly();
    }
    if (this._measureHoverPt) {
      this._measureHoverPt = null;
      this._updateMeasureVisuals();
    }
    if (typeof this.callbacks.onHoverBar === 'function') {
      this.callbacks.onHoverBar(null, null);
    }
  }

  // --------------------------------------------------------------------------
  // リサイズ・フレーム描画・PNG 書き出し・破棄
  // --------------------------------------------------------------------------

  resize() {
    if (this._disposed) return;
    const w = this.containerEl.clientWidth;
    const h = this.containerEl.clientHeight;
    if (w <= 0 || h <= 0) return;

    const prevAspect = this.camera.aspect || 1;
    const nextAspect = w / h;

    this.camera.aspect = nextAspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);

    // ビューモード切替やウィンドウリサイズで aspect が大きく変化した際、
    // 全体プリセット維持中であれば最新の aspect に合わせて即座に最適距離へ再フィット
    if (
      this._model &&
      this._activePreset &&
      (this._activePreset === 'iso' ||
        this._activePreset === 'front' ||
        this._activePreset === 'side' ||
        this._activePreset === 'top') &&
      Math.abs(nextAspect - prevAspect) / Math.max(prevAspect, 0.1) > 0.04
    ) {
      this.setCameraPreset(this._activePreset, true);
    }
  }

  render(dt) {
    if (this._disposed) return;

    const now = performance.now();
    let delta = typeof dt === 'number' && Number.isFinite(dt) ? dt : (now - this._lastTimeMs) * 0.001;
    this._lastTimeMs = now;
    delta = clamp(delta, 0, 0.1);
    this._elapsed += delta;

    // カメラ補間アニメーション更新
    if (this._camAnim) {
      this._camAnim.elapsed += delta;
      const t = easeOutCubic(this._camAnim.elapsed / this._camAnim.duration);
      this.camera.position.lerpVectors(this._camAnim.fromPos, this._camAnim.toPos, t);
      this.controls.target.lerpVectors(this._camAnim.fromTgt, this._camAnim.toTgt, t);
      if (this._camAnim.elapsed >= this._camAnim.duration) {
        this._camAnim = null;
      }
    }

    this.controls.update();

    // 3D 干渉ターゲットスコープの距離適応スケーリング＆控えめなパルス・リップル更新
    const t = this._elapsed;
    for (let i = 0; i < this._clashItems.length; i++) {
      const item = this._clashItems[i];
      const dist = this.camera.position.distanceTo(item.group.position);

      // 近接ズーム (dist < 1.5m) は小ぶりで貫通部丸見え、遠景 (dist > 8m) は緩やかに拡大
      let distScale;
      if (dist < 1.5) {
        distScale = lerp(0.55, 0.78, clamp(dist / 1.5, 0, 1));
      } else if (dist <= 8.0) {
        distScale = lerp(0.78, 1.45, (dist - 1.5) / 6.5);
      } else {
        distScale = clamp(1.45 + (dist - 8.0) * 0.08, 1.45, 2.8);
      }
      item.group.scale.setScalar(distScale);

      const phase = t * 4.2 + i * 0.65;
      const corePulse = 1.0 + 0.14 * Math.sin(phase);
      item.coreMesh.scale.setScalar(corePulse);

      // ターゲットスコープは常にカメラへ正対
      item.scopeGroup.quaternion.copy(this.camera.quaternion);
      item.scopeGroup.scale.setScalar(1.0 + 0.05 * Math.sin(phase));

      // 控えめな拡散リップル
      const ripplePhase = (t * 0.75 + i * 0.23) % 1.0;
      item.rippleRing.quaternion.copy(this.camera.quaternion);
      item.rippleRing.scale.setScalar(0.95 + ripplePhase * 1.1);
      item.rippleMat.opacity = (1.0 - ripplePhase) * 0.48;
    }

    // 計測マーカーリングのカメラ正対＆距離適応スケール
    const updateMarkerBillboards = (marker, baseScale = 1) => {
      if (!marker.visible) return;
      const dist = this.camera.position.distanceTo(marker.position);
      const s = clamp(dist * 0.11, 0.45, 2.1) * baseScale;
      marker.scale.setScalar(s);
      marker.userData.ring.quaternion.copy(this.camera.quaternion);
    };
    updateMarkerBillboards(this._mMarker1, 1.0);
    updateMarkerBillboards(this._mMarker2, 1.0);
    updateMarkerBillboards(this._mMarkerHover, 0.65);

    // メインビュー描画
    const size = this.renderer.getSize(_tmpSize);
    const w = size.x;
    const h = size.y;
    if (w <= 0 || h <= 0) return;

    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
    this.renderer.clear(true, true, true);
    this.renderer.render(this.scene, this.camera);

    // 左下オーバーレイ 3D 座標軸ギズモ描画（style.css の .hud-hover-bar left:104px と完全調和）
    const gizmoPx = Math.round(clamp(Math.min(w, h) * 0.16, 60, 82));
    const margin = 10;
    if (w > gizmoPx + margin * 2 && h > gizmoPx + margin * 2) {
      this._gizmoRoot.quaternion.copy(this.camera.quaternion).invert();
      this.renderer.clearDepth();
      this.renderer.setScissorTest(true);
      this.renderer.setScissor(margin, margin, gizmoPx, gizmoPx);
      this.renderer.setViewport(margin, margin, gizmoPx, gizmoPx);
      this.renderer.render(this._gizmoScene, this._gizmoCamera);
      this.renderer.setScissorTest(false);
    }
  }

  exportPngDataUrl() {
    if (this._disposed) return '';
    this.render(0);
    return this.renderer.domElement.toDataURL('image/png');
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    this._unbindEvents();
    this.controls.removeEventListener('start', this._onControlStart);
    this.controls.dispose();

    this._clearConcreteAndClashResources();
    this._clearStabilityOverlay();
    this._disposeRebarMeshes();
    this._clearEnvironmentGeometries();

    const disposeTree = (root) => {
      if (!root) return;
      root.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m.map) m.map.dispose();
            m.dispose();
          }
        }
      });
    };

    disposeTree(this._clipFrameGroup);
    disposeTree(this._measureGroup);
    disposeTree(this._gizmoScene);

    const sharedGeos = [
      this._geoRebarCyl,
      this._geoRebarJoint,
      this._geoAnchorCyl,
      this._geoAnchorNut,
      this._geoAnchorWasher,
      this._geoClashCore,
      this._geoClashRingBand,
      this._geoClashRingInner,
      this._geoClashRingOuter,
      this._geoClashTicks,
      this._geoClashRipple,
      this._geoClashHit,
    ];
    for (const g of sharedGeos) g?.dispose();

    const sharedMats = [
      this._matRebar,
      this._matAnchor,
      this._matConcrete,
      this._matConcreteEdge,
      this._matSteel,
      this._matSteelEdge,
      this._matGridMinor,
      this._matGridMajor,
      this._matAxisAccentX,
      this._matAxisAccentZ,
      this._matOriginCrossX,
      this._matOriginCrossY,
      this._matOriginCrossZ,
      this._matClashCoreError,
      this._matClashCoreWarn,
      this._matClashBandError,
      this._matClashBandWarn,
      this._matClashWhiteEdge,
      this._matClashHit,
      this._matObsBox,
      this._matObsBoxEdge,
      this._matObsPipe,
      this._matObsPipeEdge,
    ];
    for (const m of sharedMats) m?.dispose();

    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.containerEl) {
      this.containerEl.removeChild(this.renderer.domElement);
    }
  }
}
