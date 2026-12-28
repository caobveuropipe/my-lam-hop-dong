# Công cụ tạo hợp đồng dịch vụ (AFT Long Tín)

Người dùng tải lên hồ sơ khách hàng và báo giá (**PDF, ảnh, Excel, Word**, hoặc dán **link Google Docs/Sheets**).
Gemini đọc và điền sẵn vào form. Người dùng soát lại rồi tải hợp đồng `.docx` theo đúng mẫu gốc.

```
public/index.html, style.css, app.js   Giao diện (chạy trên trình duyệt)
public/lib.js                          Điền mẫu .docx + đọc số tiền thành chữ
public/template.docx                   Mẫu hợp đồng có ký hiệu {{...}}
api/extract.js                         Hàm serverless: gọi Gemini, đọc link Google (giữ khóa API)
test/extract.test.js                   Kiểm tra tự động (npm test)
```

## Triển khai (GitHub + Vercel)

1. Tạo repo mới trên GitHub (chọn chế độ **Private**, vì `public/template.docx` chứa thông tin công ty Bên B) và đẩy toàn bộ thư mục này lên:
   ```bash
   git init && git add . && git commit -m "init"
   git branch -M main
   git remote add origin https://github.com/<tai-khoan>/<ten-repo>.git
   git push -u origin main
   ```
2. Vào https://vercel.com/new, chọn repo vừa tạo, bấm **Deploy** (không cần chỉnh Framework hay Build Command; để **Output Directory** là `public` nếu Vercel hỏi).
3. Lấy khóa Gemini tại https://aistudio.google.com/apikey.
4. Trong Vercel: **Project → Settings → Environment Variables**, thêm:

   | Tên | Giá trị | Bắt buộc |
   |---|---|---|
   | `GEMINI_API_KEY` | khóa ở bước 3 | Có |
   | `GEMINI_MODEL` | mặc định `gemini-flash-latest` (tự theo bản Flash mới nhất, tự chọn model thay thế nếu model cũ bị ngừng hỗ trợ) | Không |
   | `ACCESS_CODE` | một mã bí mật, nhân viên nhập khi đọc file | Nên đặt |

5. **Deployments → Redeploy** để biến môi trường có hiệu lực.

### Theo dõi người dùng, lịch sử, lỗi & khóa hạn mức Gemini miễn phí

Dự án đã tích hợp sẵn **Đăng nhập Google (nhớ 90 ngày)**, **lưu lịch sử & lỗi cả 4 chức năng vào Google Sheets**, và **khóa hạn mức Gemini tier free** (chỉ dùng Flash/Flash-Lite + giới hạn lượt/ngày toàn hệ thống & mỗi người + fail-closed).

Xem hướng dẫn từng bước tại [HUONG_DAN_CAI_DAT.md](HUONG_DAN_CAI_DAT.md) (kèm script [scripts/google-apps-script.gs](scripts/google-apps-script.gs)).

Chạy thử trên máy: `npm i -g vercel`, tạo file `.env` theo `.env.example`, rồi `vercel dev`.

## Giới hạn cần biết

- Hàm serverless của Vercel nhận tối đa khoảng **4,5 MB** mỗi lần gửi. Ảnh được tự thu nhỏ trước khi gửi; **PDF tổng cộng nên dưới ~3 MB** (file lớn hơn: nén hoặc chỉ gửi các trang cần thiết).
- Link Google chỉ đọc được khi tài liệu chia sẻ **"Bất kỳ ai có đường liên kết"**. Google Sheets chỉ đọc trang tính đầu tiên của link. Muốn đọc nhiều trang tính thì tải file `.xlsx` lên.
- File `.doc` đời cũ không đọc được: mở bằng Word, lưu lại thành `.docx`.
- Gemini có thể đọc sai (nhất là số tiền, mã số thuế, chữ mờ). Các ô tự điền được **tô vàng** để người dùng soát lại. Không bỏ bước này.

## Bảo mật và dữ liệu khách hàng

- Khóa Gemini chỉ nằm trong biến môi trường của Vercel, không lộ ra trình duyệt.
- **Hãy đặt `ACCESS_CODE`**: nếu không, bất kỳ ai biết địa chỉ trang web đều gọi được Gemini bằng hạn mức của anh/chị.
- Hồ sơ khách (tên, MST, địa chỉ, CCCD…) được gửi tới Google Gemini để xử lý. Điều khoản dữ liệu khác nhau giữa gói miễn phí và gói trả phí của Gemini API (gói miễn phí có thể dùng dữ liệu để cải thiện sản phẩm). Với dữ liệu khách hàng thật, nên dùng gói trả phí và kiểm tra điều khoản hiện hành của Google.

## Sửa mẫu hợp đồng

`public/template.docx` là file Word thật. Mở bằng Word và sửa chữ bình thường. Chỉ cần **giữ nguyên các ký hiệu `{{...}}`**, và khi gõ thêm ký hiệu mới thì gõ liền một mạch, đừng đổi định dạng giữa chừng.

| Ký hiệu | Ý nghĩa |
|---|---|
| `{{SO_HD}}` `{{NGAY}}` `{{THANG}}` `{{NAM}}` | Số hợp đồng, ngày ký |
| `{{A_TEN}}` `{{A_DIACHI}}` `{{A_DAIDIEN}}` `{{A_CHUCVU}}` `{{A_DIENTHOAI}}` `{{A_MST}}` `{{A_TAIKHOAN}}` | Thông tin Bên A |
| `{{PHI}}` `{{PHI_CHU}}` | Phí (số) và phí (bằng chữ), tự tính |
| `{{TU_PCT}}` `{{TU_NGAY}}` `{{L1_PCT}}` `{{LUYKE_PCT}}` `{{BAN_GIAO}}` | Điều khoản thanh toán |

Nếu muốn thêm một trường mới: thêm ký hiệu vào mẫu, thêm ô nhập trong `index.html`, và thêm tên ô vào `KEYS` (và `MAP` nếu muốn Gemini tự điền, cùng `SCHEMA` trong `api/extract.js`).
