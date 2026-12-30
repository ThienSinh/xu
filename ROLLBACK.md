# ROLLBACK — Hướng dẫn quay lui ứng dụng Xu

Tài liệu này mô tả cách quay lui an toàn (giữ nguyên lịch sử Git, **không dùng `git reset --hard`**) cho cả hai mốc:
- **Đợt 2 (`v2.0-r2` / `xu-v6`) → Đợt 1 (`f74fdeb` / `v2.0-r1`)**
- **Đợt 1 (`v2.0-r1` / `xu-v5`) → bản cũ (`21cc188` / `v1.2.1`)**

---

## A. Rollback Đợt 2 (`v2.0-r2` / `xu-v6`) về Đợt 1 (`f74fdeb` / `v2.0-r1`)

### A.1 Lưu ý quan trọng trước khi rollback (BẮT BUỘC ĐỌC)
1. **TẤT CẢ giao dịch nhập ở Đợt 2 — bao gồm cả KHOẢN CHI (`Chi`), KHOẢN THU (`Thu`) và CHUYỂN VÍ (`Chuyển ví`)** — đều được lưu trong `users/{uid}/ledger/` (Cloud) và `localStorage['xu.v3']` (máy). Khi quay về `f74fdeb`, **không khoản nào trong số này hiện trên `r1`** (`r1` chỉ đọc `users/{uid}/transactions/` và `localStorage['xu.v2']`).
2. **Khoản Thu/Chi/Chuyển ví trong `users/{uid}/ledger/` KHÔNG bị xoá** khi rollback: dưới `firestore.rules` của `f74fdeb`, đường dẫn `ledger/` và `migrated_r1/` tự rơi về default-deny (đóng băng an toàn).
3. **Khoản bị xoá trên `r1` trong lúc rollback vẫn còn trong `users/{uid}/ledger/` và SẼ HIỆN LẠI khi nâng cấp lại Đợt 2** (vì `r1` chỉ xoá trong `users/{uid}/transactions/`, không đụng tới `ledger/`).
4. **Khoản CHI mới nhập trên `r1` trong lúc rollback** sẽ tự được di trú sang `ledger/` khi nâng cấp lại Đợt 2 nhờ biên lai `migrated_r1/{txId}`.
5. **⚠️ CẢNH BÁO — Rollback về `f74fdeb` sẽ làm LỖI XOÁ GIAO DỊCH quay lại:** trong `f74fdeb:js/sync.js`, `executeSingleOp()` gọi `toTransactionDoc(evt.data)` trước nhánh `if (evt.op === 'delete')`, gây `TypeError: Cannot read properties of undefined (reading 'type')` mỗi khi xoá giao dịch (khoản vẫn còn trên Cloud và rơi vào `xu.sync.rejected.v2`). Chỉ nên rollback về `f74fdeb` tạm thời — hoặc nếu buộc phải chạy lâu dài thì vá thêm `const payload = evt.op === 'delete' ? null : ...` trước khi push commit rollback.

### A.2 Sao lưu JSON v3 trước khi rollback
1. Mở app Đợt 2 → **Cài đặt** → **Xuất** (`xu-backup-YYYY-MM-DD.json` chứa đầy đủ `wallets[]`, `expense`, `income`, `transfer`, `budget`).
2. Nếu có cảnh báo trên `#syncAlert`, nhấn **Xuất lỗi**.

### A.3 Deploy lại `firestore.rules` của `f74fdeb`
```powershell
cd "C:\Users\Thien Sinh\.gemini\antigravity\scratch\xu-chi-tieu"
git show f74fdeb:firestore.rules | Set-Content -Encoding utf8 firestore.rules
npx -y firebase-tools@15.40.0 deploy --only firestore:rules --project xu-chi-tieu-ts
```

### A.4 Hạ `schemaVersion` từ `3 → 2` (BẮT BUỘC dùng quyền Admin — token người dùng thường sẽ bị rules chặn `403`!)
> **Vì sao?** Hàm `isNonDowngrading()` trong cả `firestore.rules` v3 lẫn `f74fdeb` đều chặn mọi lệnh ghi làm giảm `schemaVersion`. Vì vậy phải sửa bằng **Firebase Console** hoặc **Admin OAuth token của `firebase-tools`**, áp dụng cho **cả `users/{uid}` lẫn TẤT CẢ document trong `users/{uid}/wallets/*`**.

#### Cách 1 — Qua Firebase Console (trực quan)
1. Mở `https://console.firebase.google.com/project/xu-chi-tieu-ts/firestore`.
2. Chọn `users/{uid}` → sửa **`schemaVersion` = `2`** và **`minClientSchema` = `2`** (giữ nguyên `budget`, `defaultWalletId`, `updatedAt`).
3. Mở subcollection `wallets` → với **từng ví**, sửa **`schemaVersion` = `2`** (giữ nguyên `name`, `icon`, `color`, `initialBalance`, `archived`, `order`, `createdAt`, `updatedAt`).
4. **Không xoá** `ledger/` hay `migrated_r1/`.

#### Cách 2 — Qua PowerShell/Node dùng Admin OAuth token của `firebase-tools`
```powershell
# Đảm bảo token CLI còn hạn
npx -y firebase-tools@15.40.0 projects:list --json | Out-Null

node -e "
import('fs').then(async fs => {
  const os = await import('os');
  const path = await import('path');
  const cfgPath = path.join(os.homedir(), '.config', 'configstore', 'firebase-tools.json');
  const token = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))?.tokens?.access_token;
  if (!token) throw new Error('No admin token');
  const base = 'https://firestore.googleapis.com/v1/projects/xu-chi-tieu-ts/databases/(default)/documents';
  const hdr = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const users = (await (await fetch(base + '/users?pageSize=100', { headers: hdr })).json()).documents || [];
  for (const u of users) {
    const uid = u.name.split('/').pop();
    // 1. Hạ users/{uid}: schemaVersion=2, minClientSchema=2
    await fetch(base + '/users/' + uid + '?updateMask.fieldPaths=schemaVersion&updateMask.fieldPaths=minClientSchema', {
      method: 'PATCH', headers: hdr,
      body: JSON.stringify({ fields: { schemaVersion: { integerValue: '2' }, minClientSchema: { integerValue: '2' } } }),
    });
    // 2. Hạ toàn bộ wallets/*: schemaVersion=2
    const wallets = (await (await fetch(base + '/users/' + uid + '/wallets?pageSize=100', { headers: hdr })).json()).documents || [];
    for (const w of wallets) {
      const wid = w.name.split('/').pop();
      await fetch(base + '/users/' + uid + '/wallets/' + wid + '?updateMask.fieldPaths=schemaVersion', {
        method: 'PATCH', headers: hdr,
        body: JSON.stringify({ fields: { schemaVersion: { integerValue: '2' } } }),
      });
    }
    console.log('DOWNGRADED uid=' + uid + ' wallets=' + wallets.length);
  }
});
"
```

### A.5 Quay lui mã nguồn về `f74fdeb` & tăng cache `sw.js` lên `xu-v7`
```powershell
git checkout f74fdeb -- .
# BẮT BUỘC nâng CACHE từ 'xu-v5' -> 'xu-v7' để mọi iPhone/Desktop xoá sạch cache 'xu-v6' của Đợt 2!
(Get-Content sw.js -Raw) -replace "const CACHE = 'xu-v\d+';", "const CACHE = 'xu-v7';" |
  Set-Content -Encoding utf8 -NoNewline sw.js
git status
git add -A
git commit -m "rollback: revert Wave 2 to f74fdeb (v2.0-r1) and bump SW cache to xu-v7"
git push origin main
```

### A.6 Tương thích JSON backup v3 → `r1` (`f74fdeb`)
- Nếu muốn nạp tạm các **khoản chi** từ file JSON v3 vào `r1`, lọc riêng `type === 'expense'` (tuyệt đối **không** đưa `income`/`transfer` vào `r1` vì `r1` sẽ hiển thị chúng thành khoản chi âm):
```powershell
$inFile  = "xu-backup-YYYY-MM-DD.json"
$outFile = "xu-backup-r1-expense-only.json"
$v3 = Get-Content $inFile -Raw | ConvertFrom-Json
$tx = @($v3.transactions | Where-Object { -not $_.type -or $_.type -eq 'expense' } | ForEach-Object {
  $_ | Select-Object id, @{n='schemaVersion';e={2}}, type, amount, walletId, toWalletId, cat, note, ts, createdAt, updatedAt
})
$wallets = @($v3.wallets | ForEach-Object {
  $_ | Select-Object id, @{n='schemaVersion';e={2}}, name, icon, color, initialBalance, archived, order, createdAt, updatedAt
})
[ordered]@{
  app = "xu"; v = 2; schemaVersion = 2;
  exportedAt = (Get-Date).ToUniversalTime().ToString("o");
  budget = [int64]($v3.budget ?? 0);
  defaultWalletId = [string]($v3.defaultWalletId ?? "cash");
  wallets = $wallets; transactions = $tx
} | ConvertTo-Json -Depth 6 | Set-Content -Encoding utf8 $outFile
```

---

## B. Rollback Đợt 1 (`v2.0-r1` / `xu-v5`) về bản cũ (`21cc188` / `v1.2.1`)

### B.1 Sao lưu & tách biệt dữ liệu
- Xuất JSON trước khi rollback. Bản `21cc188` đọc/ghi `localStorage['xu.v1']` và `users/{uid}/entries/`.
- **App cũ `21cc188` KHÔNG đọc trực tiếp được file JSON xuất từ v2/v3**, vì `21cc188:js/store.js` (`importJSON`) bắt buộc phải có mảng `entries[]`. Dùng script sau để chuyển các khoản chi:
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

### B.2 Deploy lại `firestore.rules` của `21cc188` & mã nguồn
```powershell
git show 21cc188:firestore.rules | Set-Content -Encoding utf8 firestore.rules
npx -y firebase-tools@15.40.0 deploy --only firestore:rules --project xu-chi-tieu-ts

git checkout 21cc188 -- .
git rm -rf js/domain/ledger.js tests/ .gitignore 2>$null
(Get-Content sw.js -Raw) -replace "const CACHE = 'xu-v\d+';", "const CACHE = 'xu-v6';" |
  Set-Content -Encoding utf8 -NoNewline sw.js
git status
git add -A
git commit -m "rollback: revert Xu to stable v1.2.1 (21cc188) and bump SW cache to xu-v6"
git push origin main
```

---

## C. Checklist xác minh sau khi rollback
1. Chờ GitHub Pages build xong (~1–2 phút) tại `https://github.com/ThienSinh/xu/actions`.
2. Mở `https://thiensinh.github.io/xu/` trên máy tính (`Ctrl+Shift+R`) và iPhone (vuốt đóng app PWA rồi mở lại 2 lần để nạp cache mới).
3. Xác nhận footer trong **Cài đặt** hiển thị đúng phiên bản rollback và 0 lỗi console.
4. Xác nhận trên Firebase Console (`xu-chi-tieu-ts` → Firestore → Rules) bản rules đang active khớp đúng commit mục tiêu.
5. Giữ lại file `xu-backup-*.json` cho tới khi xác nhận hoạt động ổn định.
