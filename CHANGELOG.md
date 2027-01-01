# CHANGELOG — Xu (`xu-chi-tieu`)

## v2.0-r8 (02/01/2027) — Giao diện Tactile Obsidian
- Nền phẳng `#0B0D10`, màu nhấn hổ phách `#F59E0B`; bỏ nền aurora.
- Header gộp: ví, tổng Chi/Thu tháng và ngân sách nằm cạnh hai nút.
- Phím số 48px (máy thấp: 44px); xem trước số dư khi đang nhập; ví ở header nháy khi lưu.
- Không đổi dữ liệu, sync, rules. Cache `xu-v14`.

## v2.0-r7 (01/01/2027) — Tiếp cận đợt 2 + biến màu
- Vùng chạm >= 44px; nhãn cho ô ghi chú, ô tìm, tiêu đề sheet; viền focus bàn phím.
- Nhãn `TB` không còn đè dòng "Chạm cột để xem".
- Nền aurora còn 45% và `--dim` sáng hơn để chữ phụ đạt >= 4.5:1.
- Màu trong `styles.css` gom thành biến. Không đổi dữ liệu, sync, rules. Cache `xu-v13`.

## v2.0-r6 (01/01/2027) — Tiếp cận (Đợt 3)
- Cho phép phóng to màn hình (bỏ `user-scalable=no`); ô chọn ví/ngày dùng chữ 16px.
- Sheet: khoá nền khi mở, đưa focus vào sheet, trả focus khi đóng.
- Màu chữ phụ `--dim` đạt tương phản ≥ 4.5:1.
- Không đổi dữ liệu, sync, rules. Cache `xu-v12`.

## v2.0-r5 (01/01/2027) — Nhập JSON / Xoá toàn bộ khi mất mạng
- Gửi hết `writeBatch` (≤ 450 lệnh) rồi mới chờ server, không còn gom lô 20.
- Nhập JSON giữ `createdAt` của dữ liệu đang có và đặt `updatedAt` mới, để bản sao lưu cũ không bị rules từ chối.
- Không đổi schema hay rules. Cache `xu-v11`.

## v2.0-r4 (31/12/2026) — Xoá ví
- Xoá ví cùng khoản thu/chi; giữ khoản chuyển với ví còn lại.
- Ví đã xoá là bia mộ (`archived` + `order: 1000`), không đổi schema hay rules. Cache `xu-v10`.

## v2.0-r3 (31/12/2026) — Redesign UI/UX
- Icon SVG thay emoji (`js/icons.js`); hiệu ứng hover, glow.
- Dashboard cho laptop/tablet (từ 820px), 3 cột từ 1280px.
- Cache `xu-v7`. Không đổi dữ liệu, sync, rules (schema vẫn 3).

Mọi thay đổi đáng chú ý của dự án được ghi lại theo trình tự thời gian mới nhất ở trên.

## [2.0.0-r2] — 2026-12-30 (Deployed)
### Added
- Chức năng **Thu** (6 danh mục cố định), **Đa ví** (mặc định 1 ví `cash` *Tiền mặt*, chỉ lưu trữ — cấm xoá cứng) và **Chuyển ví** (`transfer`, tách riêng khỏi Thu/Chi).
- Collection Firestore mới `users/{uid}/ledger/{txId}` (`schemaVersion: 3`) và biên lai di trú vĩnh viễn `users/{uid}/migrated_r1/{txId}` (atomic `writeBatch` khi di trú và khi xoá khoản gốc `r1` ở `r2`).
- Tự cứu khoản `r1` chưa đồng bộ chỉ từ hàng đợi (`inflight.v2`, `rejected.v2` hợp lệ, `pending_backups.v2`) — không diff `xu.v2.transactions` với Cloud.
- Tự khôi phục ví `cash` (`ensureActiveCashWallet`) khi hai máy offline cùng lưu trữ hai ví cuối cùng.
- Thanh 4 tab (`Ghi`, `Ví`, `Thống kê`, `Lịch sử`), chuyển nhanh `Chi | Thu | ⇄ Chuyển ví`, chọn ví nhanh, bố cục màn `Ghi` gọn không cuộn trên `430×932` PWA (`--sat: 59px; --sab: 34px`).
- Hướng dẫn rollback Đợt 2 → `f74fdeb` trong `ROLLBACK.md` (quyền Admin hạ `schemaVersion` cho `users` & `wallets`, lưu ý khoản xoá lúc rollback, khoản Chi Đợt 2 không hiện trên `r1`, và cảnh báo lỗi xoá quay lại trên `f74fdeb`).
### Fixed
- Sửa lỗi `executeSingleOp()` (có sẵn từ `f74fdeb`) gọi `toTransactionDoc(evt.data)` trước nhánh `delete` gây `TypeError`.
- Bổ sung cứu các lệnh xoá bị kẹt từ `f74fdeb` trong `xu.sync.rejected.v2` (`code: 'error'`, giữ nguyên khoản đã được Hoàn tác/sửa lại sau thời điểm lỗi xoá).
### Changed
- Nâng `SCHEMA_VERSION` / `minClientSchema` lên `3`; `localStorage` sang `xu.v3`; `sw.js` sang `xu-v6`; `users/{uid}/transactions/` chuyển sang chỉ đọc (`allow write: if false;`), `wallets/` và `migrated_r1/` cấm `DELETE`.

## [2.0.0-r1] — 2026-12-30 (Deployed)
### Added
- Module nghiệp vụ thuần `js/domain/ledger.js` (Schema v2, Lamport `nextTimestamp`, `coalesceOps`, `isDuplicateSubmission`, `computeWalletBalances`, `runIsolatedOps`, `upsertInflightReceipt`, `reconcileInflightWithServer`).
- Bộ test tự động: `tests/ledger.test.js`, `tests/sync-reconcile.test.js`, `tests/emulator.test.js`, và `tests/sync-emulator.html` (chạy trực tiếp `js/sync.js` + Firebase Web SDK trên Emulator `demo-xu-test`, bao gồm reload trang thật).
- Biên lai theo dõi xuyên phiên `xu.sync.inflight.v2` để `#syncAlert` vẫn báo lỗi khi lệnh ngoại tuyến bị rules từ chối sau khi đóng/mở lại app.
- Bản sao lưu chờ đồng bộ theo UID `xu.sync.pending_backups.v2` và cơ chế chặn đăng xuất mặc định (`xu/unsynced-writes`) kèm hộp thoại **Ở lại chờ đồng bộ / Sao lưu JSON & Đăng xuất an toàn**.
- Tài liệu `ROLLBACK.md` hướng dẫn quay lui chính xác về `21cc188` và `firestore.rules` cũ.
- Banner cảnh báo đồng bộ `#syncAlert` (`index.html`, `styles.css`, `js/app.js`), hộp thoại xử lý xung đột Khách vs. Cloud, nút Xuất lỗi & Đóng cho `xu.sync.rejected.v2`.
- `.gitignore` chặn các file debug log của Firebase Emulator.
### Fixed
- **Guest-into-Cloud merge collision (`js/sync.js`):** Khi phát hiện qua bài test thật trên Emulator, việc gộp dữ liệu Khách vào tài khoản Cloud đã tồn tại bị Firestore Rules từ chối ở ví mặc định `wallets/cash` do ghi đè `createdAt` bất biến. Đã sửa `attemptGuestHandoff` / `uploadGuestWorkspaceAndAttach` chỉ tạo ví/giao dịch chưa tồn tại trên Cloud và không ghi đè `profile` cũ của tài khoản bằng giá trị mặc định của Khách.
- Thêm 1 lượt retry tự động (400ms) cho lỗi tạm thời `unavailable`/`deadline-exceeded` trong `retryGuestHandoff()` khi vừa có mạng lại.
### Changed
- `firestore.rules` nâng cấp lên Schema v2 (`users`, `wallets`, `transactions`), khóa hoàn toàn đường dẫn cũ `entries/`, bất biến `createdAt`, anti-downgrade `schemaVersion` & monotonic `updatedAt` (0 lỗi, 0 cảnh báo).
- `js/store.js` chuyển sang `xu.v2`, gắn `ownerUid`, phát riêng `create`/`update`/`delete`, gỡ `DEFAULT_SETTINGS.quickK`, khóa `seedDemo` khi đang đăng nhập Cloud.
- `js/sync.js` bỏ `pendingQueue` riêng (tận dụng hàng đợi IndexedDB gốc của Firestore + `bootQueue`), dùng `updateDoc` (không hồi sinh khoản đã xoá; phân biệt `403` do doc bị xoá qua `getDocFromServer`), chạy tác vụ hàng loạt qua `runIsolatedOps` (1 lệnh lỗi không kẹt các lệnh khác), version fence `minClientSchema`, và hỗ trợ chế độ `?emulator=1`.
- `firebase.json` bổ sung cấu hình Emulator local (`9099` / `8080`); `sw.js` nâng cache lên `xu-v5` (thêm `js/domain/ledger.js`).

## [1.2.1] — `21cc188` (2026-12-27)
### Removed
- Xóa danh mục `Cà phê` (`coffee`) khỏi `js/store.js` (`CATEGORIES`, `seedDemo`) và `firestore.rules`. Dữ liệu cũ (nếu có) tự rơi về `Khác` (`other`).
### Changed
- Nâng Service Worker cache (`sw.js`) lên `xu-v4`.

## [1.2.0] — `5a60afc` (2026-12-27)
### Added
- Tích hợp đồng bộ đa thiết bị qua **Firebase Auth (Google Sign-In)** + **Cloud Firestore Standard Edition** (`xu-chi-tieu-ts`, `asia-southeast1`) với `persistentLocalCache` & `persistentMultipleTabManager` (`js/firebase-config.js`, `js/sync.js`).
- Deploy `firestore.rules` (strict schema, deny-all mặc định, cô lập theo UID) và `firestore.indexes.json`.
- Thêm nút đám mây/avatar `#btnSync` trên topbar và thẻ `Đồng bộ đa thiết bị` trong Cài đặt.
### Changed
- Bổ sung `updatedAt` và hook `setSyncHandler` vào `js/store.js`.
- Nâng Service Worker cache (`sw.js`) lên `xu-v3`.

## [1.1.1] — `d4d4f06` (2026-12-27)
### Changed
- Bổ sung Live URL GitHub Pages (`https://thiensinh.github.io/xu/`) vào `README.md`.

## [1.1.0] — `908d0bc` (2026-12-27)
### Added
- Thêm `.nojekyll` phục vụ triển khai GitHub Pages.
- Thêm `@media (max-height:880px)` cho màn hình laptop và iPhone Safari có thanh công cụ.
### Changed
- Gỡ bỏ chế độ nhập nhanh `×1.000`.
- Đổi gợi ý số tiền sang các mốc chẵn cố định (`5k`–`500k`) có cơ chế cộng dồn khi đã có số tiền.
- Sửa khoảng cách giữa `.meta-row` và `#quickRow`; thêm `cache: 'no-cache'` vào fetch của `sw.js` (`xu-v2`).

## [1.0.1] — `6a139cc` (2026-12-26)
### Fixed
- Khắc phục xung đột CSS `.empty` giữa lịch sử trống và `#amount.empty` làm đội 120px padding dọc trên màn hình Ghi.

## [1.0.0] — `9bfc119` (2026-12-26)
### Added
- Bản khung PWA **Xu** đầu tiên (HTML/CSS/ES Modules JS thuần, không dependency): 3 tab (`Ghi`, `Thống kê`, `Lịch sử`), bàn phím số tùy chỉnh, ngân sách tháng, biểu đồ cột/donut/heatmap 15 tuần, tìm kiếm không dấu, vuốt trái xóa kèm Hoàn tác, xuất/nhập JSON, bộ icon PNG.
