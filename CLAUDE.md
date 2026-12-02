# KDN Coffee – Ví điểm thưởng

API Node.js + TypeScript + Express. Dữ liệu nằm trong bộ nhớ.

## Lệnh
- Cài đặt: `npm ci`
- Test: `npm test` · Một file: `npm test -- tests/<file>.test.ts`
- Trước khi báo xong: `npm test && npm run lint && npm run typecheck` phải pass

## Tài liệu nghiệp vụ (đọc trước khi làm bất kỳ mốc nào)
- `docs/spec.md`: API của từng mốc (đường dẫn, request, response, mã lỗi)
- `docs/business-rules.md`: quy tắc nghiệp vụ R1, R2… Đây là luật, không phải gợi ý
- Ticket chỉ ghi ngắn. Chỗ nào ticket và docs không khớp, hoặc docs chưa nói tới: dừng lại và hỏi, không tự đoán
- Khi báo xong, liệt kê các mã quy tắc (R…) đã áp dụng

## Convention không tự suy ra được
- Route đăng ký trong `createApp()` ở `src/app.ts`; mỗi lần gọi `createApp()` là một kho dữ liệu mới
- Logic nghiệp vụ viết thành hàm thuần trong `src/<module>/` (ví dụ `src/loyalty/`), route chỉ parse request và gọi hàm đó
- Tiền là số nguyên VND. Ngày giờ tính theo Asia/Ho_Chi_Minh (UTC+7), `at` có thể là `Z` hoặc offset khác
- Lỗi nghiệp vụ trả `400 { "error": "<MÃ_LỖI>" }`; thứ tự kiểm lỗi theo docs
- Không dùng giờ hệ thống; mọi thời điểm lấy từ `at` của request
- `tests/cham/` là bộ test chấm của giảng viên: không sửa
- `contracts/api.ts` là hợp đồng với mobile và đối tác: import và dùng nguyên các kiểu, không sửa
- Secret lấy từ `process.env` lúc xử lý request (xem `.env.example`, chép thành `.env`, không commit `.env`). Không ghi secret vào code, log hay response; test tự đặt secret giả
