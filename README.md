# ABUTMENT REBAR CAD

逆T式橋台の 3D パラメトリック配筋・干渉診断・概略検討を行う、ブラウザ完結型（外部 CDN 依存ゼロ）のプロトタイプツールです。

- **デモ（GitHub Pages）**: https://doboku-works.github.io/abutment-rebar-cad/

> **ご注意（学習・概略検討用モデル）**
> 本ツールは個人の学習・概略検討用の参考モデルです。実務の設計・施工・積算の最終照査には、道路橋示方書等の公的基準に基づく専門検討が必要です。

## 主な機能

- **3D/2D 連動配筋モデル**：逆T式橋台のフーチング・竪壁・胸壁・片持ち翼壁・支承座・場所打ち杭（杭頭定着筋 `PH`/`PHt`）の 3D 鉄筋モデルと 2D 三面図をリアルタイム生成
- **3D 干渉検知＆設計判断ガイド**：
  - 場所打ち杭頭定着筋・落橋防止（胸壁貫通孔 φ150＋背面定着箱抜き）・水抜きパイプ・支承アンカーの 3D 干渉を部位別に可視化
  - 自動適用に丸投げせず、「鉄筋側の局部逃げ筋・開口分断」「配筋ピッチ拡大＋径アップ」「躯体寸法の見直し（予備設計向け）」の3方針とトレードオフを比較・検証し、手動パラメータ調整や適用前へのやり直しも可能
- **簡易安定計算・断面照査・桁かかり長照査**：常時・地震時 L1 の滑動／転倒／支持力・3断面必要鉄筋量・桁かかり長 `SE` を概略照査
- **各種エクスポート**：
  - 生数式入り Excel 数量計算書（`.xlsx` / 4シート・`=SUM`/`=ROUND`/`=SUMIF`・シート間参照）
  - A3 配筋図 3シート プレビュー・PDF 印刷・SXF Level 2 形式（`.sfc`・簡易出力）・ASCII DXF（`.dxf`）・鉄筋加工帳 CSV（`.csv`）

## ローカル起動方法

ES Modules（Import Map）を使用するため、プロジェクトルートで簡易 HTTP サーバーを起動して開いてください。

```powershell
python -m http.server 8000
```

ブラウザで `http://127.0.0.1:8000/viewer/index.html` を開きます。

## 自動検証テスト

Node.js（v18+）で各テストスイートを実行できます。

```powershell
node tests/verify_cad.mjs
node tests/verify_stability.mjs
node tests/verify_sheets_sfc.mjs
node tests/verify_auto_designer.mjs
node tests/verify_practical_features.mjs
```

## サードパーティライセンス

- [Three.js](https://threejs.org/) — MIT License（[libs/three/LICENSE](libs/three/LICENSE)）
