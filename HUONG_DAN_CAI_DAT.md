# Hướng dẫn cài đặt Google OAuth, Google Sheets & Khóa hạn mức Gemini miễn phí

Toàn bộ phần mềm đã được tích hợp sẵn:
- **Đăng nhập Google (OAuth)** 1 lần duy nhất (tự nhớ **90 ngày** bằng cookie bảo mật), hiện tên người dùng ở góc trên.
- **Lưu lịch sử & lỗi vào Google Sheets** cho đủ 4 chức năng: `Làm hợp đồng`, `Check HĐ mua vào`, `Check HĐ bán ra`, `Gộp file Excel` (tuyệt đối **không lưu** nội dung file hay thông tin khách hàng).
- **Khóa chặt API Gemini ở gói miễn phí (0đ)**:
  1. Chỉ cho phép gọi model **Flash / Flash-Lite**, chặn cứng model trả phí (Pro/Ultra).
  2. Bộ đếm hạn mức bền vững trên Google Sheets (theo ngày giờ Mỹ/Pacific Time — trùng giờ reset của Google Gemini): giới hạn **toàn hệ thống/ngày**, **mỗi người/ngày**, và **số lượt/phút (RPM)**.
  3. **Fail-closed**: nếu tạm thời không kiểm tra được bộ đếm trên Google Sheets thì hệ thống tự tạm khóa gọi AI để tránh lỡ tay vượt tier free.
  4. **Công tắc khóa khẩn cấp**: đặt `GEMINI_DAILY_LIMIT=0` trên Vercel là khóa hẳn AI ngay lập tức.

---

## Bước 1: Tạo Google Sheet lưu lịch sử & bộ đếm hạn mức (~2 phút)

1. Tạo một file **Google Sheet** mới (ví dụ: `Lich su phan mem ta.miee`).
2. Trên thanh menu, chọn **Tiện ích mở rộng (Extensions) → Apps Script**.
3. Xóa đoạn code mặc định, copy toàn bộ nội dung file [scripts/google-apps-script.gs](scripts/google-apps-script.gs) dán vào.
4. Sửa dòng đầu tiên:
   ```js
   const WEBHOOK_SECRET = 'THAY_CHUOI_BI_MAT_CUA_ANH_VAO_DAY';
   ```
   Thành 1 chuỗi bí mật bất kỳ (ví dụ: `cun-iu-2026-abcxyz987654`). Ghi nhớ chuỗi này để dán vào Vercel.
5. Bấm **Lưu (Ctrl+S)**.
6. Ở thanh công cụ phía trên, chọn hàm **`setupSheets`** rồi bấm **Chạy (Run)** (chấp nhận cấp quyền khi Google hỏi). Quay lại Google Sheet anh sẽ thấy 2 tab **`LichSu`** và **`TongHop`** đã được tạo sẵn cùng công thức thống kê.
7. Bấm **Triển khai (Deploy) → Triển khai mới (New deployment)**:
   - Chọn loại (biểu tượng bánh răng): **Ứng dụng web (Web app)**
   - **Thực thi với tư cách (Execute as):** `Tôi (Me)`
   - **Người có quyền truy cập (Who has access):** `Bất kỳ ai (Anyone)`
8. Bấm **Triển khai**, copy đường link **URL ứng dụng web** (`https://script.google.com/macros/s/.../exec`).

> **Mẹo kiểm tra nhanh:** Dán URL đó lên trình duyệt — nếu hiện `{"ok":true,"status":"ready"}` là thành công.

---

## Bước 2: Tạo Google OAuth Client ID (~5 phút)

1. Vào https://console.cloud.google.com/ (tạo 1 project mới nếu chưa có).
2. Vào **APIs & Services → OAuth consent screen**:
   - User Type: **External** → điền tên app (vd: `Phần mềm của ta.miee`) và email của anh → Lưu.
   - Không cần thêm scope đặc biệt (mặc định đã có email & profile).
   - **Quan trọng để mọi Gmail đều đăng nhập được:** vào mục **Audience / Publishing status** bấm **Publish App** (chế độ *In production*). Vì app chỉ lấy tên & email cơ bản nên không cần Google xét duyệt phức tạp.
3. Vào **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - **Authorized JavaScript origins:** dán đúng tên miền Vercel cố định của anh (không có dấu `/` ở cuối), ví dụ:
     ```
     https://ten-app-cua-anh.vercel.app
     ```
     *(Nếu muốn test trên máy thì thêm `http://localhost:3000`)*
4. Bấm **Create** → copy **Client ID** (dạng `123456789-xxxx.apps.googleusercontent.com`).

---

## Bước 3: Chắc chắn khóa Gemini không phát sinh tiền

Trên https://aistudio.google.com/apikey :
- Kiểm tra API Key của anh đang ở cột **Plan: Free tier** (chưa gắn Billing/thẻ thanh toán). Nếu chưa gắn thẻ thì về phía Google cũng **không thể trừ tiền được** khi chạm giới hạn.
- Trên phần mềm, bộ biến mặc định dưới đây giữ lượng gọi thấp hơn mức free hằng ngày để không bao giờ bị lỗi `429` liên tục:
  - `GEMINI_FREE_ONLY=true` *(chặn cứng model Pro/Ultra)*
  - `GEMINI_DAILY_LIMIT=18` *(tối đa 18 lượt/ngày toàn hệ thống; đặt `0` để khóa hẳn AI)*
  - `GEMINI_USER_DAILY_LIMIT=5` *(tối đa 5 lượt/ngày cho mỗi email)*
  - `GEMINI_MAX_RPM=5` *(tối đa 5 lượt/phút)*
  - `GEMINI_QUOTA_FAIL_CLOSED=true` *(lỗi kiểm tra hạn mức thì tạm khóa gọi AI)*

*(Nếu sau này Google đổi hạn mức free của model anh dùng, anh chỉ cần chỉnh lại số trong Vercel → Redeploy, không cần sửa code.)*

---

## Bước 4: Khai báo biến môi trường trên Vercel & Redeploy

Vào **Vercel → Project → Settings → Environment Variables**, thêm các biến sau:

| Tên biến | Giá trị | Ghi chú |
|---|---|---|
| `GEMINI_API_KEY` | Khóa Gemini hiện tại | Giữ nguyên |
| `GEMINI_MODEL` | `gemini-flash-latest` | Mặc định |
| `GEMINI_FREE_ONLY` | `true` | Chặn model Pro/Ultra |
| `GEMINI_DAILY_LIMIT` | `18` | Tổng lượt AI/ngày toàn hệ thống (`0` = khóa) |
| `GEMINI_USER_DAILY_LIMIT` | `5` | Lượt AI/ngày mỗi người (`0` = không giới hạn riêng) |
| `GEMINI_MAX_RPM` | `5` | Tối đa lượt/phút |
| `GEMINI_QUOTA_FAIL_CLOSED` | `true` | Tạm khóa AI nếu Sheet lỗi |
| `GOOGLE_CLIENT_ID` | Client ID ở Bước 2 | Bật đăng nhập Google |
| `SESSION_SECRET` | Chuỗi ngẫu nhiên dài (vd 32+ ký tự) | Ký bảo mật cookie 90 ngày |
| `LOG_WEBHOOK_URL` | URL Web App ở Bước 1 | Ghi lịch sử & hạn mức |
| `LOG_WEBHOOK_SECRET` | Chuỗi bí mật ở Bước 1 | Khớp với Apps Script |
| `ALLOWED_EMAILS` | *(để trống)* | Hiện mở cho mọi Gmail. Sau này muốn giới hạn thì điền danh sách email cách nhau dấu phẩy |

*(Có thể tạo nhanh `SESSION_SECRET` bằng cách mở terminal chạy: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)*

Sau khi lưu đủ biến môi trường → vào **Deployments → Redeploy** bản mới nhất để áp dụng.

---

## Cách kiểm tra sau khi triển khai

1. Mở trang web chính → sẽ hiện hộp thoại **Đăng nhập bằng Google**.
2. Đăng nhập thử bằng 1 Gmail → góc trên hiện tên & avatar, ô "Mã truy cập" cũ tự ẩn, hiện dòng **"Hạn mức đọc AI miễn phí hôm nay: X/18 lượt (của bạn: Y/5)"**.
3. Thao tác thử chuyển tab, đối chiếu hoá đơn, gộp file Excel, đọc AI hợp đồng.
4. Mở Google Sheet → tab **`LichSu`** có ngay từng dòng chi tiết (ai, dùng gì, lỗi gì, bao nhiêu ms); tab **`TongHop`** tự cộng KPI, bảng theo nhân viên × chức năng, và 20 lỗi gần nhất.
5. Nếu muốn tạm khóa gấp API Gemini: sửa `GEMINI_DAILY_LIMIT` thành `0` trên Vercel → Redeploy.
