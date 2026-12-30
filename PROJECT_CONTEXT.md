# PROJECT CONTEXT — Xu (`xu-chi-tieu`)

> **Tài liệu duy trì context dùng chung giữa Carbon (Orchestrator/Planner) và Neon (Executor/Developer).**  
> Cập nhật lần cuối: Phase 2 — Architecture & Design (2026-12-30).

## 1. Tổng quan Dự án
- **Tên ứng dụng:** **Xu** — Quản lý thu chi & đa ví cá nhân (PWA, local-first + đồng bộ đám mây realtime).
- **Đối tượng & Mục tiêu:** Cá nhân chủ dự án sử dụng hằng ngày trên **iPhone 14 Pro Max** (ưu tiên ghi giao dịch cực nhanh trong 2–3 chạm bằng một tay) và **Laptop / Tablet** (không gian quản trị tài chính đa cột trực quan).
- **Trạng thái dữ liệu hiện tại:** Chưa có dữ liệu thật (điều kiện chuyển tiếp sạch sang Schema v2.0). Mọi dữ liệu ghi từ **Đợt 1 (v2.0-r1)** trở đi bắt buộc được bảo toàn tuyệt đối qua các đợt sau.

## 2. Stack Công nghệ Thực tế (Cố định — Không chuyển đổi)
| Lớp | Công nghệ thực tế | Ghi chú |
| :--- | :--- | :--- |
| **Frontend** | Vanilla HTML5 + CSS3 + ES Modules JS | Zero-build, không bundler, không npm runtime dependencies |
| **Testing** | `node --test` + `node --check` + Browser QA | Không cần cài thư viện test bên ngoài |
| **Auth** | Firebase Authentication v11.6.1 (CDN) | Google Sign-In (`signInWithPopup`) |
| **Database & Sync** | Cloud Firestore Standard Edition (`xu-chi-tieu-ts`, `asia-southeast1`) | IndexedDB `persistentLocalCache` + `persistentMultipleTabManager` + `localStorage` |
| **PWA** | `manifest.webmanifest` + `sw.js` | Network-first với `cache: 'no-cache'`, hỗ trợ offline sau lần mở đầu |
| **Source & Hosting** | GitHub `https://github.com/ThienSinh/xu` (`main`) → GitHub Pages | Live URL: `https://thiensinh.github.io/xu/` |

## 3. Cấu trúc Thư mục

### Hiện tại (v1.2 — commit `21cc188`)
```text
xu-chi-tieu/
├── index.html               # App shell 3 tab (Ghi, Thống kê, Lịch sử), bottom sheet, toast, #fx
├── styles.css               # Dark glassmorphism + aurora + khung giả lập 430px trên ≥700px
├── sw.js                    # Service Worker (CACHE = 'xu-v4')
├── manifest.webmanifest     # Cấu hình PWA
├── firestore.rules          # Security Rules v1 (khóa cứng schema 5 trường cho entries/)
├── firestore.indexes.json   # Indexes (trống)
├── firebase.json            # Cấu hình Firestore (default), asia-southeast1
├── .firebaserc              # Project ID: xu-chi-tieu-ts
├── .nojekyll                # Tắt Jekyll trên GitHub Pages
├── icons/                   # apple-touch-icon.png, icon-192.png, icon-512.png
├── tools/make-icons.ps1     # Script sinh PNG icon
└── js/
    ├── app.js               # Monolith UI controller (~845 dòng)
    ├── store.js             # State localStorage (xu.v1), 7 danh mục chi, sync hook
    ├── sync.js              # Firebase Auth + Firestore onSnapshot + merge
    ├── charts.js            # SVG/HTML bar chart, donut, heatmap 15 tuần
    ├── utils.js             # Format tiền VND, thời gian, animateNumber, norm
    └── firebase-config.js   # SDK config công khai của Firebase project xu-chi-tieu-ts
```

### Mục tiêu v2.0 (triển khai dần qua 3 đợt)
```text
xu-chi-tieu/
├── PROJECT_CONTEXT.md       # Tổng quan dự án (file này)
├── ARCHITECTURE.md          # Kiến trúc, Data Model v2, Sync Hardening, Design System
├── DECISIONS.md             # Architectural Decision Records (ADR)
├── TASKS.md                 # Bảng nhiệm vụ theo 3 đợt phát hành
├── CHANGELOG.md             # Nhật ký thay đổi
├── css/                     # (Đợt 3) Design System 3 tầng: tokens.css, components.css, layouts.css
├── js/
│   ├── domain/ledger.js     # (Đợt 1 & 2) Pure financial core: schema v2, số dư ví, thống kê, dedup
│   ├── icons.js             # (Đợt 3) Hệ thống Vector SVG icons thống nhất
│   ├── store.js             # Quản lý state local (xu.v2) & phát op create/update/delete riêng biệt
│   ├── sync.js              # Hàng đợi offline gốc của Firestore, bootQueue, xu.sync.rejected.v2, version fence
│   ├── charts.js            # Nâng cấp biểu đồ dòng tiền Thu–Chi (Đợt 3)
│   ├── utils.js             # Tiện ích định dạng & thời gian
│   ├── firebase-config.js   # Không đổi
│   └── app.js               # Gọn lại, tách khỏi business logic
└── tests/
    ├── ledger.test.js       # Unit tests nghiệp vụ tài chính & số dư (node --test)
    └── sync-reconcile.test.js # Unit tests reconcile, pendingQueue, overlayPending, đổi tài khoản
```

## 4. Chiến lược Phát hành 3 Đợt (Release Waves)
1. **Đợt 1 (`v2.0-r1` — Data Integrity, Sync Hardening & Schema v2 Foundation):**
   Chuyển sạch sang Schema v2 (`users/{uid}`, `wallets/{walletId}`, `transactions/{txId}`), khóa đường dẫn cũ `entries/`, sửa triệt để `SYNC-01`, lỗi snapshot ghi đè khi initial merge thất bại, lỗi cô lập khi đổi tài khoản, khóa chặn client cũ v1.x ghi đè mất `type`/`walletId`, chống trùng giao dịch, khóa `seedDemo` khi đang đăng nhập Cloud.
2. **Đợt 2 (`v2.0-r2` — Income, Multi-Wallet & Transfers):**
   Nghiệp vụ Thu (6 danh mục thu cố định), tạo/sửa/xóa/lưu trữ nhiều ví (ví đã có giao dịch chỉ cho phép **lưu trữ** `archived: true`, ví 0 giao dịch được xóa cứng), chuyển tiền giữa các ví (`transfer`), số dư suy dẫn tất định (Derived Ledger Balance), thống kê Thu – Chi – Dòng tiền ròng theo Ngày/Tuần/Tháng/Năm & theo Ví, backup/restore JSON v2.
3. **Đợt 3 (`v2.0-r3` — Comprehensive UI/UX Redesign & Design System):**
   Design System 3 tầng (Primitive → Semantic → Component), Vector SVG icons đồng nhất, Adaptive Bento Financial Workspace cho Desktop/Tablet (`≥768px` / `≥1024px`) + tối ưu 1-thumb trên iPhone 14 Pro Max, biểu đồ đôi Thu–Chi, trạng thái Loading/Syncing/Empty/Error, Accessibility WCAG 2.2 AA.

## 5. Quy tắc Vận hành Ngắn gọn
- **Carbon:** Orchestrator / Architect / Code & UX Reviewer (Plan Mode).
- **Neon:** Executor / Full-stack Developer / Tester (Execute Mode).
- Mọi thay đổi `firestore.rules` bắt buộc giao cho subagent `firestore-rules-author`.
- Không `commit`, `push`, `firebase deploy` hoặc xóa dữ liệu khi chưa có phê duyệt rõ ràng từ Product Owner.
