# ARCHITECTURE — Xu v2.0 Specification

> **Trạng thái:** Bản thiết kế Phase 2 (chờ Carbon review phản biện của Neon & Product Owner phê duyệt).  
> Không thay đổi code ứng dụng cho tới khi bản thiết kế này được duyệt.

---

## 1. Cấu trúc Firestore v2.0 (Đề xuất sạch — không migration v1)

Vì ứng dụng chưa có dữ liệu thật, toàn bộ đường dẫn v2 được thiết kế gọn và chặt chẽ từ đầu. Đường dẫn cũ `users/{userId}/entries/{entryId}` bị khóa hoàn toàn (deny-all) để chặn client v1.x cũ.

### 1.1 `users/{userId}` (Profile & Cấu hình đồng bộ)
- **Quyền:** Chỉ chủ tài khoản (`request.auth != null && request.auth.uid == userId`). Không lưu PII (email/tên/ảnh chỉ lấy từ Firebase Auth).
- **Strict schema (bắt buộc & duy nhất):**
  | Trường | Kiểu | Ràng buộc | Ý nghĩa |
  | :--- | :--- | :--- | :--- |
  | `schemaVersion` | `number` (int) | `== 2` (hoặc `>= resource.schemaVersion` khi update) | Phiên bản schema document |
  | `minClientSchema` | `number` (int) | `>= 2` | Mốc chặn client cũ (version fence) |
  | `budget` | `number` | `0..1000000000000` | Hạn mức chi tháng (VND, `0` = chưa đặt) |
  | `defaultWalletId` | `string` | `1..40` ký tự | Ví mặc định trên màn Ghi (mặc định `'cash'`) |
  | `updatedAt` | `number` | epoch ms `1..8640000000000000` | Mốc cập nhật cuối (monotonic trên update) |

### 1.2 `users/{userId}/wallets/{walletId}` (Danh sách Ví)
- **Quyền:** Chủ tài khoản. Không bắt buộc `users/{userId}` đã tồn tại (hỗ trợ offline-first).
- **Strict schema (bắt buộc & duy nhất):**
  | Trường | Kiểu | Ràng buộc | Ý nghĩa |
  | :--- | :--- | :--- | :--- |
  | `schemaVersion` | `number` (int) | `== 2` | Phiên bản schema |
  | `name` | `string` | `1..40` ký tự | Tên ví (VD: Tiền mặt, Vietcombank, MoMo) |
  | `icon` | `string` | enum: `cash \| bank \| card \| ewallet \| piggy \| vault \| wallet` | Khóa SVG icon |
  | `color` | `string` | regex `^#[0-9A-Fa-f]{6}$` | Màu nhận diện ví |
  | `initialBalance` | `number` | số nguyên `0..1000000000000` | Số dư ban đầu khi tạo ví |
  | `archived` | `boolean` | `true \| false` | `true` = đã lưu trữ (ẩn khỏi màn Ghi nhanh, giữ nguyên lịch sử) |
  | `order` | `number` | `0..1000` | Thứ tự hiển thị |
  | `createdAt` | `number` | epoch ms `1..8640000000000000` | Thời điểm tạo (bất biến khi update) |
  | `updatedAt` | `number` | epoch ms `1..8640000000000000` | Mốc cập nhật cuối |

### 1.3 `users/{userId}/transactions/{txId}` (Sổ cái Thu / Chi / Chuyển ví)
- **Quyền:** Chủ tài khoản. Không bắt buộc `users/{userId}` đã tồn tại.
- **Strict schema (bắt buộc & duy nhất):**
  | Trường | Kiểu | Ràng buộc | Ý nghĩa |
  | :--- | :--- | :--- | :--- |
  | `schemaVersion` | `number` (int) | `== 2` | Phiên bản schema |
  | `type` | `string` | enum: `expense \| income \| transfer` | Loại giao dịch |
  | `amount` | `number` | số nguyên `> 0 && <= 99999999999` | Số tiền giao dịch (VND) |
  | `walletId` | `string` | `1..40` ký tự | Ví nguồn (`expense`/`transfer`) hoặc ví nhận (`income`) |
  | `toWalletId` | `string \| null` | `null` với `expense`/`income`; `string` `1..40` và `!= walletId` với `transfer` | Ví đích khi chuyển ví |
  | `cat` | `string` | Phụ thuộc `type` (xem bảng dưới) | Mã danh mục |
  | `note` | `string` | `0..60` ký tự | Ghi chú |
  | `ts` | `number` | epoch ms `1..8640000000000000` | Ngày giờ giao dịch |
  | `createdAt` | `number` | epoch ms `1..8640000000000000` | Thời điểm tạo (bất biến khi update) |
  | `updatedAt` | `number` | epoch ms `1..8640000000000000` | Mốc cập nhật cuối |

- **Danh mục theo `type`:**
  - `expense` (7 danh mục hiện có): `food`, `move`, `shop`, `bill`, `fun`, `health`, `other`.
  - `income` (6 danh mục cố định — Đợt 2): `salary` (Lương), `bonus` (Thưởng), `invest` (Đầu tư/Lãi), `side` (Thu phụ), `gift` (Quà/Hoàn tiền), `income_other` (Thu khác).
  - `transfer`: bắt buộc `cat == 'transfer'`.

### 1.4 `users/{userId}/entries/{entryId}` (Đường dẫn cũ v1.x)
- Khóa hoàn toàn bằng default deny (`allow read, write: if false;`).

---

## 2. Cơ chế Chặn Client cũ Ghi đè Mất `type` / `walletId` (3 Lớp Phòng thủ)

1. **Lớp 1 — Path & Strict Schema Isolation (`firestore.rules`):**
   - Client v1.x chỉ biết ghi vào `entries/` (bị chặn deny-all) và `users/{uid}` thiếu `schemaVersion`/`minClientSchema`/`defaultWalletId` (bị `isValidProfile` từ chối).
   - Mọi lệnh `create`/`update` trên `transactions/{txId}` bắt buộc đủ 10 trường (bao gồm `schemaVersion`, `type`, `walletId`, `toWalletId`, `createdAt`, `updatedAt`). Không payload thiếu `type` hoặc `walletId` nào có thể lọt qua.
2. **Lớp 2 — Anti-Downgrade & Monotonic Timestamp (`firestore.rules` trên `update`):**
   - `request.resource.data.schemaVersion >= resource.data.schemaVersion`: chặn client thấp hơn hạ cấp tài liệu của phiên bản mới hơn trong tương lai (`v2 → v3`).
   - `request.resource.data.updatedAt >= resource.data.updatedAt`: chặn gói tin cũ/trễ ghi đè bản sửa mới hơn.
3. **Lớp 3 — Client Runtime Version Fence (`minClientSchema`):**
   - Khi `sync.js` đọc `users/{uid}` thấy `minClientSchema > CLIENT_SCHEMA_VERSION` (`2`), client chuyển ngay sang `readOnlyFence = true`, khóa mọi thao tác ghi lên Cloud, hiển thị banner yêu cầu tải lại bản mới và kích hoạt cập nhật Service Worker.

---

## 3. Kiến trúc Đồng bộ An toàn & Khắc phục 3 Lỗi Dữ liệu (Đợt 1 — Đơn giản hóa theo Điều kiện 3)

### 3.1 Vì sao KHÔNG dùng `pendingQueue` riêng trong `localStorage`?
Khi đã đăng nhập (`ownerUid === user.uid`), bộ đệm ngoại tuyến IndexedDB tích hợp sẵn của Firestore (`persistentLocalCache` + `persistentMultipleTabManager`) **đã tự động**:
- Lưu bền vững hàng đợi ghi theo đúng thứ tự qua các lần reload / mất mạng.
- Phát ngay trạng thái lạc quan (optimistic state) qua `onSnapshot({ includeMetadataChanges: true })` kèm cờ `hasPendingWrites`.
- Phân biệt rạch ròi **Create (`setDoc`)**, **Update (`updateDoc` → wire precondition `currentDocument.exists = true`)** và **Delete (`deleteDoc`)**.

Việc duy trì thêm một `pendingQueue` thứ hai trong `localStorage` gây trùng lặp hàng đợi, rủi ro double-replay nếu đóng tab trước khi ACK, và nguy cơ chạm trần 5 MB của Safari iOS. Nguyên nhân thực sự gây lỗi ở v1.2 là: (a) dùng `setDoc` vô điều kiện cho cả `update`, (b) chạy vòng lặp merge lại từ `localStorage` mỗi lần reload dù cùng `ownerUid`, (c) bỏ sót thao tác trong ~200ms Auth boot, và (d) gom nhiều bản ghi vào `writeBatch` nguyên tử khiến 1 bản ghi lỗi chặn cả batch.

### 3.2 Thiết kế Thay thế (3 cơ chế gọn nhẹ quanh hàng đợi gốc của Firestore)
1. **Phân biệt rõ Create / Update / Delete (Sửa `SYNC-01` & Điều kiện 1):**
   - `op === 'create'` → `setDoc(ref, doc)`
   - `op === 'update'` → **`updateDoc(ref, doc)`** (mang điều kiện `currentDocument.exists = true` ở tầng wire)
   - `op === 'delete'` → `deleteDoc(ref)`
   - Nếu Thiết bị A xoá `tx1` trong khi Thiết bị B sửa `tx1` ngoại tuyến (`updateDoc`), khi Thiết bị B có mạng lại Firestore từ chối bằng `not-found`, hoàn tác cục bộ qua `removeLocalTransactionSilently(id)` và hiện thông báo nhẹ — **tuyệt đối không tự hồi sinh `tx1`**.
2. **Cô lập lỗi từng thao tác & Cảnh báo màn hình `#syncAlert` (Điều kiện 2):**
   - Không gom nhiều giao dịch/ví vào một `writeBatch` nguyên tử. Mọi tác vụ hàng loạt (gộp Guest, `importJSON`, `clearAll`) chạy từng lệnh độc lập qua `runIsolatedOps` (`Promise.allSettled`, giới hạn song song 20 ops).
   - Bất kỳ thao tác nào bị Firestore Rules từ chối (`permission-denied` / `invalid-argument`, trừ `not-found` của `updateDoc`/`deleteDoc`) sẽ được tách ra, lưu vào `xu.sync.rejected.v2` (tối đa 50 mục) và hiển thị ngay trên banner `#syncAlert` kèm nút **Xuất lỗi** / **Đóng**. Các thao tác còn lại vẫn chạy thành công bình thường.
3. **`bootQueue` trong bộ nhớ (~200ms Auth hydration) & Cổng chuyển giao Khách → Cloud:**
   - Thao tác phát sinh trước khi `onAuthStateChanged` hoàn tất được giữ trong `bootQueue` và gộp bằng `coalesceOps` (`create+update → create`; `create+delete → bỏ qua`; `update+update → update` — **không bao giờ nâng cấp `update` thành `create`**; `update+delete → delete`).
   - Khi đang ở chế độ Khách (`ownerUid === null`) và đăng nhập: **không gắn `onSnapshot` trước**; kiểm tra Cloud bằng `getDocFromServer` / `getDocsFromServer` (tránh bẫy `fromCache: true` rỗng). Nếu rớt mạng lúc kiểm tra → giữ nguyên dữ liệu Khách và hiện nút **Thử gộp lại**. Nếu Cloud đã có dữ liệu → hiện hộp thoại chọn rõ **(1) Gộp dữ liệu máy vào tài khoản** hoặc **(2) Dùng dữ liệu đám mây (tải JSON sao lưu máy trước)**.
   - Khi Đăng xuất: cảnh báo nếu `hasPendingWrites === true`, rồi đưa màn hình về không gian Khách sạch (`ownerUid: null`) để không rò rỉ dữ liệu giữa 2 tài khoản.
   - Khóa `seedDemo` khi `ownerUid !== null` để không trộn dữ liệu giả vào Cloud thật.
4. **Phát hiện lỗi rules qua các lần đóng/mở lại app (`xu.sync.inflight.v2`):**
   - Firestore offline cache vẫn phát lại lệnh đã xếp hàng sau khi đóng/mở lại app, nhưng JS `Promise` của phiên trước không còn tồn tại trong RAM.
   - Do đó `sync.js` lưu biên lai tối thiểu `xu.sync.inflight.v2` (tối đa 50 mục, KHÔNG phải hàng đợi ghi trùng lặp) cho mỗi lệnh vừa gửi. Khi mở lại app và nhận server snapshot sạch đầu tiên (`!fromCache && !hasPendingWrites`), `reconcileInflightWithServer()` tự phát hiện: `create` thiếu trên server → đưa vào `rejectedItems` → hiện `#syncAlert`; `update` trên doc bị xoá → hoàn tác im lặng + thông báo (Điều kiện 1); `update` trên doc vẫn còn nhưng `remote.updatedAt < receipt.updatedAt` → đưa vào `rejectedItems` → hiện `#syncAlert` (Điều kiện 2).
5. **Chống mất dữ liệu khi đăng xuất còn khoản ngoại tuyến (`xu.sync.pending_backups.v2`):**
   - `signOutGoogle()` mặc định **chặn** đăng xuất (`code: 'xu/unsynced-writes'`) nếu còn khoản chưa đồng bộ. Trên UI, người dùng chọn **Ở lại chờ đồng bộ** hoặc **Sao lưu JSON & Đăng xuất an toàn** (lưu thêm bản dự phòng theo UID để tự khôi phục khi đăng nhập lại tài khoản cũ, không rò rỉ sang tài khoản khác).

> **Quy trình Rollback:** Xem chi tiết tại [`ROLLBACK.md`](./ROLLBACK.md).

---

## 4. Logic Nghiệp vụ Tài chính & Số dư Ví (`js/domain/ledger.js`)

### 4.1 Số dư Suy dẫn Tất định (Derived Ledger Balance)
Không lưu trường `balance` biến đổi trên document Ví. Với mỗi ví $w$:

$$\text{Balance}(w) = w.\text{initialBalance} + \sum_{\substack{t.\text{type}=\text{'income'} \\ t.\text{walletId}=w.\text{id}}} t.\text{amount} - \sum_{\substack{t.\text{type}=\text{'expense'} \\ t.\text{walletId}=w.\text{id}}} t.\text{amount} + \sum_{\substack{t.\text{type}=\text{'transfer'} \\ t.\text{toWalletId}=w.\text{id}}} t.\text{amount} - \sum_{\substack{t.\text{type}=\text{'transfer'} \\ t.\text{walletId}=w.\text{id}}} t.\text{amount}$$

- **Tổng tài sản (Net Worth):** Tổng `Balance(w)` của mọi ví (mặc định gồm cả ví đang lưu trữ có số dư khác 0 để khớp dòng tiền thực).
- **Tổng Thu / Tổng Chi / Dòng tiền ròng (Net Cashflow):** Chỉ tính `income` và `expense`; giao dịch `transfer` **không** làm phồng Thu hay Chi.
- Mọi thao tác sửa đồng thời `amount`, `type`, `walletId`, `toWalletId` hoặc xóa/hoàn tác đều cho kết quả số dư chính xác 100% ở mọi thiết bị.

### 4.2 Quy tắc Ví & Chống trùng Giao dịch
- **Ví mặc định khởi tạo lần đầu:** `'cash'` (*Tiền mặt*), `'bank'` (*Ngân hàng*), `'ewallet'` (*Ví điện tử*).
- **Xóa vs. Lưu trữ ví:**
  - `txCount(walletId) > 0` (đóng vai trò `walletId` hoặc `toWalletId` trong bất kỳ giao dịch nào): **cấm xóa cứng**, chỉ cho phép `archived: true` / khôi phục `archived: false`.
  - `txCount(walletId) === 0`: cho phép xóa cứng nếu vẫn còn ít nhất **1 ví đang hoạt động (`!archived`)**.
- **Chống trùng giao dịch:** Dùng `crypto.randomUUID()` sinh ID giao dịch; khóa chống double-tap `350ms` theo fingerprint giao dịch trong `commit()`; backup/restore JSON v2 đầy đủ (`version`, `wallets`, `transactions`, `budget`, `defaultWalletId`).

---

## 5. Đặc tả Design System 3 Tầng & Adaptive UI/UX (Đợt 3)

### 5.1 Token Architecture
- **Primitive Tokens:** Bảng màu gốc (Obsidian `#07070D`..`#1E1E2E`, Violet `#7C5CFF`, Emerald `#10B981`/`#34D399`, Coral/Rose `#F43F5E`/`#FB7185`, Sky/Cyan `#06B6D4`/`#38BDF8`, Amber `#F59E0B`, Neutral Slate), spacing bội số `4px/8px` (`--sp-1: 4px` .. `--sp-8: 32px`), bo góc (`--rad-sm: 10px` .. `--rad-xl: 24px`), typography `Be Vietnam Pro` (`12px`..`48px`, `tabular-nums`).
- **Semantic Tokens:**
  - Thu: `--color-income`, `--bg-income-subtle`, `--border-income` (Emerald, luôn kèm `+` & icon thu).
  - Chi: `--color-expense`, `--bg-expense-subtle`, `--border-expense` (Rose/Coral, luôn kèm `−` & icon chi).
  - Chuyển ví: `--color-transfer`, `--bg-transfer-subtle` (Sky/Indigo, kèm `⇄`).
  - Nền & chữ: `--surface-base`, `--surface-raised`, `--surface-overlay`, `--text-primary`, `--text-secondary` (`≥ 7:1`), `--text-tertiary: #8E8EA8` (`≥ 4.6:1`, thay `--dim` `3.1:1`), `--focus-ring: 2px solid #A78BFA`.
- **Component Tokens:** Segmented Mode Switcher (`Chi | Thu | Chuyển ví`), Wallet Pill Picker, Wallet Card, Dual Cashflow Bar Chart (cột đôi Thu vs. Chi), Accessible Sheet/Modal (focus trap, `aria-labelledby`, trả focus), Sync Status Banner (`syncing` / `offline` kèm số mục chờ / `error` kèm nút Thử lại), Vector SVG Icons (`stroke-width="1.8"`).

### 5.2 Adaptive Responsive Layout
- **Mobile (`< 768px`, chuẩn iPhone 14 Pro Max `430×932` & `375px`):** Ưu tiên 1 tay trên tab **Ghi** (chuyển `Chi / Thu / Chuyển` + chip chọn Ví + bàn phím số vừa khít không cuộn); 4 tab dưới cùng: `Ghi` · `Ví` · `Thống kê` · `Sổ giao dịch`.
- **Tablet (`768px–1023px`):** 2 cột (Cột trái cố định: Ghi nhanh + Tổng quan Ví; Cột phải: Thống kê Dòng tiền / Sổ giao dịch).
- **Desktop (`≥ 1024px`):** Bỏ khung giả lập `430px`; hiển thị **Bento Financial Workspace** (`max-width: 1280px`): Nav Rail/Header + dải Tổng tài sản & Ví + cột Ghi nhanh cố định bên trái + vùng chính chuyển giữa Dashboard Phân tích Thu–Chi (Ngày/Tuần/Tháng/Năm) và Sổ giao dịch đa bộ lọc (Loại · Ví · Danh mục · Tìm kiếm).

### 5.3 Accessibility (WCAG 2.2 AA)
- Gỡ bỏ `user-scalable=no`.
- Vùng chạm tối thiểu `44×44px` trên thiết bị cảm ứng.
- Dòng giao dịch và cột biểu đồ dùng `<button>` hoặc `tabindex="0"` + `role`/`aria-label`, điều khiển được bằng `Tab`/`Enter`/`Space`.
- Modal/Bottom Sheet chuyển focus vào trong khi mở, giữ focus (`focus trap`), đóng bằng `Escape` và trả focus về phần tử gọi.
- Tôn trọng `prefers-reduced-motion`.
