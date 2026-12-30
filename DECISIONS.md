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

## ADR-05: Quy tắc Bất biến Ví & Chuyển ví (`transfer`)
- **Bối cảnh:** Xóa cứng một ví đã có giao dịch sẽ tạo giao dịch mồ côi làm sai lệch tổng tài sản và báo cáo.
- **Quyết định:** Cho phép tạo/sửa/xóa nhiều ví tùy ý, nhưng ví có `txCount > 0` **chỉ cho phép lưu trữ (`archived: true`)**, cấm xóa cứng. Chỉ xóa cứng ví có `txCount === 0` và còn ít nhất 1 ví đang hoạt động. Giao dịch `transfer` (`walletId !== toWalletId`) tách riêng khỏi tổng Thu/Chi.
- **Lý do:** Bảo toàn toàn vẹn sổ cái và phản ánh đúng dòng tiền thực.
- **Phương án đã loại bỏ:** Xóa cascade giao dịch theo ví hoặc coi chuyển ví là một cặp Thu/Chi.

## ADR-06: Phát hành 3 Đợt Độc lập & Bộ Danh mục Thu Cố định
- **Bối cảnh:** Gộp sửa lỗi dữ liệu, tính năng Thu/Ví và Redesign UI/UX vào 1 bản cập nhật lớn gây khó review và rủi ro cao.
- **Quyết định:** Tách 3 đợt phát hành rõ ràng: (1) Sửa lỗi dữ liệu & Schema v2 → (2) Thu + Đa ví + Chuyển ví → (3) Redesign UI/UX & Design System. Danh mục Thu dùng 6 danh mục cố định (`salary`, `bonus`, `invest`, `side`, `gift`, `income_other`) trước.
- **Lý do:** Giảm bán kính ảnh hưởng, kiểm thử độc lập từng tầng, giữ phạm vi gọn và đúng nhu cầu thực tế.
- **Phương án đã loại bỏ:** Triển khai đồng thời cả 3 đợt và xây CRUD danh mục Thu tùy chỉnh ngay từ đầu.
