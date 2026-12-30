# ROLLBACK — Hướng dẫn quay lui về bản ổn định `21cc188` (`v1.2.1`)

Tài liệu này mô tả chính xác các bước quay lui ứng dụng **Xu** (`xu-chi-tieu`) và `firestore.rules` về trạng thái ổn định trước Đợt 1 (`21cc188` / `v1.2.1`), giữ nguyên lịch sử Git (không dùng `git reset --hard`).

---

## 1. Sao lưu dữ liệu trước khi rollback (nếu đã phát sinh dữ liệu v2)

1. Mở ứng dụng Xu → **Cài đặt** → **Xuất** để tải file `xu-backup-YYYY-MM-DD.json`.
2. Nếu có cảnh báo trên banner đỏ `#syncAlert`, nhấn **Xuất lỗi** để lưu `xu-sync-errors-YYYY-MM-DD.json`.
3. Lưu ý tách biệt dữ liệu:
   - Bản **v1.2.1 (`21cc188`)** đọc/ghi `localStorage['xu.v1']` và Firestore `users/{uid}/entries/`.
   - Bản **v2.0 (`Đợt 1`)** đọc/ghi `localStorage['xu.v2']` và Firestore `users/{uid}/wallets/` + `users/{uid}/transactions/`.
   - Rollback code **không tự xoá** dữ liệu trong `users/{uid}/transactions/` hoặc `users/{uid}/wallets/` trên Firestore; khi deploy lại `firestore.rules` của `21cc188`, đường dẫn `transactions/` và `wallets/` sẽ bị default-deny (an toàn không bị ghi đè sai).

---

## 2. Tương thích file sao lưu JSON giữa v2 và app cũ v1.2.1 (`21cc188`)

**App cũ `21cc188` KHÔNG đọc trực tiếp được file JSON xuất từ v2.**
- Trong `21cc188:js/store.js`, hàm `importJSON()` bắt buộc file phải có mảng `entries`:
  ```js
  if (!s || !Array.isArray(s.entries)) throw new Error('File không đúng định dạng');
  ```
- Bản v2 xuất mảng `transactions[]` (kèm `wallets[]`, `type`, `walletId`, `toWalletId`, `createdAt`, `updatedAt`), không có khóa `entries`.

Nếu cần nhập lại dữ liệu chi tiêu đã xuất từ v2 vào bản `21cc188`, hãy chuyển đổi trước bằng PowerShell (chỉ giữ các giao dịch `type = 'expense'`; giao dịch `income`/`transfer` từ Đợt 2+ không thể biểu diễn trong v1):

```powershell
$inFile  = "xu-backup-YYYY-MM-DD.json"
$outFile = "xu-backup-v1.json"

$v2 = Get-Content $inFile -Raw | ConvertFrom-Json
$entries = @($v2.transactions | Where-Object { -not $_.type -or $_.type -eq 'expense' } | ForEach-Object {
  [ordered]@{
    id        = $_.id
    amount    = [int64]$_.amount
    cat       = $_.cat
    note      = if ($null -ne $_.note) { [string]$_.note } else { "" }
    ts        = [int64]$_.ts
    updatedAt = [int64]$_.updatedAt
  }
})

[ordered]@{
  app        = "xu"
  v          = 1
  exportedAt = (Get-Date).ToUniversalTime().ToString("o")
  budget     = if ($null -ne $v2.budget) { [int64]$v2.budget } else { 0 }
  entries    = $entries
} | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8 $outFile
```

> Chiều ngược lại (v1 → v2): bản **v2** đọc được cả file JSON v1 cũ có `entries[]` và tự chuẩn hóa sang `transactions[]`.

---

## 3. Quay lui `firestore.rules` về `21cc188`

Chạy trong PowerShell tại thư mục gốc `C:\Users\Thien Sinh\.gemini\antigravity\scratch\xu-chi-tieu`:

```powershell
# 1. Lấy đúng nội dung firestore.rules cũ từ commit 21cc188
git show 21cc188:firestore.rules | Set-Content -Encoding utf8 firestore.rules

# 2. Deploy lại rules cũ lên project production xu-chi-tieu-ts
npx -y firebase-tools@15.40.0 deploy --only firestore:rules --project xu-chi-tieu-ts
```

---

## 4. Quay lui mã nguồn & Service Worker (`sw.js`) trên GitHub Pages

Tạo commit rollback an toàn (bảo toàn lịch sử Git, không viết lại nhánh `main`):

```powershell
# 1. Khôi phục toàn bộ file đã theo dõi về trạng thái 21cc188
git checkout 21cc188 -- .

# 2. Gỡ các file mới chỉ thuộc v2 (nếu đã commit ở Đợt 1; kiểm tra kỹ trước khi chạy)
git rm -rf js/domain/ledger.js tests/ .gitignore 2>$null

# 3. BẮT BUỘC tăng tên cache trong sw.js (ví dụ từ 'xu-v4' -> 'xu-v6')
#    để mọi máy iPhone / Desktop PWA đang giữ cache 'xu-v5' xoá cache cũ ngay lập tức!
(Get-Content sw.js -Raw) -replace "const CACHE = 'xu-v\d+';", "const CACHE = 'xu-v6';" |
  Set-Content -Encoding utf8 -NoNewline sw.js

# 4. Kiểm tra diff và commit + push
git status
git add -A
git commit -m "rollback: revert Xu to stable v1.2.1 (21cc188) and bump SW cache to xu-v6"
git push origin main
```

---

## 5. Checklist xác minh sau khi rollback

1. Chờ GitHub Pages build xong (~1–2 phút) tại `https://github.com/ThienSinh/xu/actions`.
2. Mở `https://thiensinh.github.io/xu/` trên máy tính (tải lại cứng `Ctrl+Shift+R`) và iPhone (vuốt đóng app PWA rồi mở lại 2 lần để kích hoạt `xu-v6`).
3. Xác nhận footer trong **Cài đặt** hiển thị phiên bản cũ và không còn banner `#syncAlert` hoặc lỗi console đỏ.
4. Xác nhận trên Firebase Console (`xu-chi-tieu-ts` → Firestore → Rules) bản rules đang active khớp với `git show 21cc188:firestore.rules`.
5. Giữ lại file `xu-backup-*.json` (và `xu-backup-v1.json` nếu có chuyển đổi) cho tới khi xác nhận hoạt động ổn định.
