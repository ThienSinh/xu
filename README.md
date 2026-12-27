# Xu · Chi tiêu

Ứng dụng quản lý chi tiêu cá nhân dạng PWA, tối ưu cho việc ghi nhanh trong vài giây cùng thống kê trực quan. Chạy bằng HTML/CSS/JS thuần, không cần cài đặt thư viện hay build.

## Bản online (HTTPS, hỗ trợ offline)

Mở trực tiếp trên desktop hoặc iPhone (Safari → **Chia sẻ** → **Thêm vào MH chính**):

- **Live URL:** https://thiensinh.github.io/xu/

## Chạy trên máy tính (Desktop)

Mở PowerShell trong thư mục dự án và chạy:

```powershell
python -m http.server 5173 --bind 0.0.0.0
```

Sau đó mở trình duyệt tại: http://localhost:5173

> **Lưu ý:** Không mở trực tiếp file `index.html` bằng `file://` vì ES modules yêu cầu chạy qua HTTP server.

## Mở trên iPhone (14 Pro Max)

1. Kết nối iPhone và máy tính cùng một mạng Wi-Fi.
2. Mở Safari trên iPhone và truy cập `http://<IP-máy-tính>:5173` (nếu Windows Firewall hỏi, cho phép Python trên mạng Private).
3. Bấm nút **Chia sẻ** (biểu tượng mũi tên hướng lên) → chọn **Thêm vào MH chính** để có icon app và chạy toàn màn hình.

## Đồng bộ đa thiết bị (Firebase)

Mở icon đám mây ở góc trên bên phải (hoặc **Cài đặt**) → **Đăng nhập bằng Google** để tự động đồng bộ chi tiêu giữa iPhone và máy tính qua Cloud Firestore (`xu-chi-tieu-ts`, khu vực `asia-southeast1`). Hỗ trợ hoạt động ngoại tuyến (IndexedDB cache) và tự động đồng bộ lại khi có mạng.

## Dữ liệu & sao lưu

- Dữ liệu chi tiêu được lưu cục bộ trên từng thiết bị và theo từng địa chỉ (origin).
- Nếu máy tính đổi địa chỉ IP, iPhone sẽ thấy app trống ở địa chỉ mới (dữ liệu cũ vẫn nằm ở địa chỉ cũ).
- Hãy thường xuyên sao lưu bằng cách vào **Cài đặt** (góc trên bên phải) → **Xuất** để tải file JSON, và **Nhập** để khôi phục khi cần.
