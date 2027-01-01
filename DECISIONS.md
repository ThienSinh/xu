# DECISIONS — Architectural Decision Records (ADR)

Các quyết định kỹ thuật đã được Carbon đề xuất và Product Owner phê duyệt tính đến Phase 2.

---

## ADR-01: Giữ nguyên Vanilla ES Modules Zero-Build PWA + GitHub Pages
- **Bối cảnh:** Master Prompt nêu giả định ban đầu là Next.js + TypeScript + Vercel, nhưng repo thực tế (`xu-chi-tieu`) đang chạy Vanilla HTML/CSS/ES Modules + Firebase CDN + GitHub Pages rất nhẹ và ổn định.
- **Quyết định:** Tiếp tục nâng cấp trực tiếp trên nền tảng hiện tại; **không** chuyển đổi sang Next.js/TypeScript/Vercel.
- **Lý do:** Giữ tốc độ tải tức thì, zero-build dễ bảo trì, không phát sinh dependency hay nguy cơ gãy PWA đang chạy; tận dụng `node --test` (built-in Node.js) để kiểm thử logic.
- **Phương án đã loại bỏ:** Viết lại dự án bằng Next.js + Vercel.

## ADR-02: Số dư Ví Suy dẫn Tất định (Derived Ledger Balance)
- **Bối cảnh:** Khi hỗ trợ nhiều ví, chuyển ví và sửa/xóa giao dịch offline từ nhiều thiết bị, việc cộng/trừ thủ công vào một trường `balance` dễ gây lệch số dư do xung đột ghi đè.
- **Quyết định:** Chỉ lưu `initialBalance` trên document Ví; số dư hiện tại được tính thuần khiết trong `js/domain/ledger.js` từ `initialBalance` + toàn bộ luồng `income` / `expense` / `transfer`.
- **Lý do:** Đảm bảo 100% nhất quán giữa số dư và sổ giao dịch; với quy mô cá nhân (vài nghìn giao dịch/năm), phép tính chạy `< 1ms`.
- **Phương án đã loại bỏ:** Lưu cứng trường `balance` biến đổi và cập nhật bằng transaction/increment.

## ADR-03: Chuyển sạch sang Schema Firestore v2.0 + Khóa `entries/` cũ
- **Bối cảnh:** App chưa có dữ liệu thật (chỉ 1 người dùng), trong khi client v1.x cũ có nguy cơ ghi đè mất `type` và `walletId` nếu dùng chung collection `entries/`.
- **Quyết định:** Không viết migration v1→v2; chuyển sang `users/{uid}` (kèm `schemaVersion: 2`, `minClientSchema: 2`), `wallets/{walletId}` và `transactions/{txId}`, đồng thời khóa deny-all đường dẫn `entries/`. Kết hợp Anti-Downgrade (`schemaVersion >= resource.schemaVersion`), Monotonic `updatedAt` và Client Runtime Version Fence (`minClientSchema`).
- **Lý do:** Cấu trúc sạch, tách biệt rõ ràng, chặn tuyệt đối client v1.x cũ làm hỏng dữ liệu mới.
- **Phương án đã loại bỏ:** Dùng chung collection `entries/` với trường optional tương thích ngược.

## ADR-04: Dùng Hàng đợi Offline gốc của Firestore + `updateDoc` + Cô lập Lỗi từng Lệnh (Bỏ `pendingQueue` riêng)
- **Bối cảnh:** Sau khi rà soát theo yêu cầu Điều kiện 3 của Product Owner, việc xây thêm `pendingQueue` bền vững riêng trong `localStorage` trùng lặp với hàng đợi IndexedDB sẵn có của Firestore (`persistentLocalCache`), tăng rủi ro double-replay và vượt hạn mức 5 MB của Safari iOS. Ngoài ra, `writeBatch` nguyên tử khiến 1 bản ghi bị rules từ chối làm kẹt cả batch.
- **Quyết định:**
  1. Dựa vào hàng đợi offline gốc của Firestore cho mọi phiên đã đăng nhập (`ownerUid === user.uid`), không tạo `pendingQueue` bền vững thứ hai trong `localStorage`.
  2. Tách bạch thao tác `create` (`setDoc`), `update` (`updateDoc` kèm precondition `exists: true`), `delete` (`deleteDoc`); dùng `bootQueue` trong bộ nhớ (kèm `coalesceOps`) chỉ cho ~200ms Auth hydration.
  3. Chạy mọi thao tác hàng loạt qua `runIsolatedOps` (`Promise.allSettled` từng lệnh), tách riêng các lệnh bị từ chối vào `xu.sync.rejected.v2` và hiển thị banner `#syncAlert` trên màn hình.
  4. Dùng phân vùng `ownerUid` + `getDocsFromServer` trước khi gắn `onSnapshot` khi chuyển từ Khách → Cloud để không bao giờ bị snapshot rỗng ghi đè dữ liệu Khách hay trộn nhầm giữa 2 tài khoản.
- **Lý do:** Đơn giản hơn, ít bug trạng thái kép, chặn tuyệt đối hồi sinh khoản đã xoá và không kẹt batch khi 1 mục lỗi.
- **Phương án đã loại bỏ:** Duy trì `xu.sync.pending.v2` song song với IndexedDB của Firestore và dùng `writeBatch` nguyên tử cho các thao tác hàng loạt.

## ADR-05: Quy tắc Ví Chỉ Lưu Trữ (Archive-Only) & Chuyển ví (`transfer`)
- **Bối cảnh:** Khi hai thiết bị hoạt động offline (ví dụ A xoá ví trống trong khi B offline ghi giao dịch vào ví đó), xóa cứng ví gây giao dịch mồ côi và xung đột đồng bộ.
- **Quyết định (cập nhật Đợt 2):**
  1. **Chỉ lưu trữ (`archived: true` / khôi phục `archived: false`), CẤM xoá cứng ví** ở cả UI lẫn `firestore.rules` (`allow delete: if false;` trên `wallets/`).
  2. Mặc định khởi tạo **1 ví duy nhất**: `id: 'cash'` (*Tiền mặt*).
  3. Nếu 2 máy offline cùng lưu trữ 2 ví cuối cùng khiến không còn ví hoạt động nào, `ensureActiveCashWallet()` tự động khôi phục ví `'cash'` (`archived: false`) cả cục bộ lẫn lên Cloud.
  4. Giao dịch `transfer` (`walletId !== toWalletId`) tách riêng khỏi tổng Thu/Chi.
- **Lý do:** Bảo toàn toàn vẹn sổ cái, loại bỏ hoàn toàn xung đột delete-vs-write offline trên ví.
- **Phương án đã loại bỏ:** Cho phép xoá cứng ví có `txCount === 0`, xoá cascade giao dịch, hoặc coi chuyển ví là cặp Thu/Chi.

## ADR-07: Cô lập Sổ cái Đợt 2 (`ledger/` + `migrated_r1/` + `xu.v3` + `schemaVersion: 3`)
- **Bối cảnh:** Bản `r1` (`f74fdeb`) coi mọi phần tử trong `users/{uid}/transactions/` là khoản chi và không tự ngắt listener khi `versionBlocked = true`. Nếu Đợt 2 ghi khoản Thu chung vào `transactions/`, máy chưa reload sang `xu-v6` sẽ hiện Thu thành Chi.
- **Quyết định:**
  1. Nâng `SCHEMA_VERSION = 3`, `minClientSchema = 3`; chuyển sổ cái Đợt 2 sang `users/{uid}/ledger/{txId}` và `localStorage['xu.v3']`.
  2. Khóa ghi hoàn toàn `users/{uid}/transactions/` (`allow read; allow write: if false;`).
  3. Di trú `transactions/ → ledger/` chạy lại an toàn (idempotent) bằng biên lai vĩnh viễn `users/{uid}/migrated_r1/{txId}` (`allow delete: if false;`), **ghi cùng `writeBatch`** với lệnh tạo/sửa `ledger/` (và cả khi xoá khoản gốc `r1` ở `r2`).
  4. Với tài khoản đã đăng nhập, nâng cấp `xu.v2 → xu.v3` **chỉ cứu thao tác từ hàng đợi chưa gửi** (`inflight.v2`, `rejected.v2` hợp lệ, `pending_backups.v2`), tuyệt đối không diff `xu.v2.transactions` với Cloud để tránh hồi sinh khoản đã xoá.
- **Lý do:** Chặn tuyệt đối máy `r1` hiển thị sai khoản Thu hoặc ghi đè dữ liệu Đợt 2; bảo đảm không mất khoản offline, không nhân đôi, không hồi sinh khoản đã xoá kể cả khi rollback rồi nâng cấp lại.
- **Phương án đã loại bỏ:** Ghi chung `transactions/` hoặc dùng cờ cục bộ "copy một lần".

## ADR-06: Phát hành 3 Đợt Độc lập & Bộ Danh mục Thu Cố định
- **Bối cảnh:** Gộp sửa lỗi dữ liệu, tính năng Thu/Ví và Redesign UI/UX vào 1 bản cập nhật lớn gây khó review và rủi ro cao.
- **Quyết định:** Tách 3 đợt phát hành rõ ràng: (1) Sửa lỗi dữ liệu & Schema v2 → (2) Thu + Đa ví + Chuyển ví → (3) Redesign UI/UX & Design System. Danh mục Thu dùng 6 danh mục cố định (`salary`, `bonus`, `invest`, `side`, `gift`, `income_other`) trước.
- **Lý do:** Giảm bán kính ảnh hưởng, kiểm thử độc lập từng tầng, giữ phạm vi gọn và đúng nhu cầu thực tế.
- **Phương án đã loại bỏ:** Triển khai đồng thời cả 3 đợt và xây CRUD danh mục Thu tùy chỉnh ngay từ đầu.

## ADR: Xoá ví bằng bia mộ (31/12/2026, bổ sung ADR-05)
- Người dùng chọn xoá ví kèm giao dịch. Document ví vẫn không xoá cứng (`archived: true`, `order: 1000`).
- Khoản chuyển với ví còn lại được giữ. Khoản ghi offline vào ví đã xoá vẫn hiện trong Lịch sử, không tính vào tổng tài sản.
- v2.0-r4: deleteWallet dùng writeBatch ≤ 450 lệnh, gửi hết rồi mới chờ ack (commit() chỉ resolve khi server xác nhận). importJSON/clearAll vẫn gom lô 20 (lỗi ngoại tuyến đã biết).

## ADR: Thao tác hàng loạt dùng writeBatch (01/01/2027, bổ sung ADR-04)
- importJSON và clearAll xếp hết batch (≤ 450 lệnh) rồi mới chờ ack.
- Đánh đổi: một document bị rules từ chối thì cả batch bị từ chối (trước đây chỉ mục đó).
- Trên 450 lệnh chia nhiều batch, không còn nguyên tử.
