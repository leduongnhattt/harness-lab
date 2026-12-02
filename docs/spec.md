# Spec

> Viết lại từ đề bài. Mỗi mốc một mục. Chỉ ghi điều đã chốt. Quy tắc chi tiết ở `docs/business-rules.md`.

## Bối cảnh

API ví điểm thưởng cho chuỗi KDN Coffee: khách tích điểm theo hoá đơn, có hạng thành viên, điểm hết hạn sau 365 ngày và có thể tiêu hoặc chuyển cho khách khác. Dữ liệu lưu trong bộ nhớ, mỗi `createApp()` một kho riêng. Mọi request mang `at` (ISO 8601 có múi giờ); không dùng giờ hệ thống.

## M1 – Tích điểm, hạng, hết hạn, tiêu điểm

- `POST /customers/:id/earn`
  - Request: `{ "amount": 259000, "at": "2026-03-01T10:00:00+07:00" }`
  - Response 200: `{ "earned": 25, "balance": 25, "tier": "SILVER" }`
  - Lỗi 400: `INVALID_AT`, `INVALID_AMOUNT`
- `POST /customers/:id/redeem`
  - Request: `{ "points": 150, "at": "2026-12-01T10:00:00+07:00" }`
  - Response 200: `{ "redeemed": 150, "balance": 100 }`
  - Lỗi 400: `INVALID_AT`, `INVALID_POINTS`, `INSUFFICIENT_POINTS`
- `GET /customers/:id/balance?at=<ISO 8601>`
  - Response 200: `{ "points": 100, "tier": "SILVER" }` (`tier`: `SILVER` | `GOLD` | `DIAMOND`)
  - Lỗi 400: `INVALID_AT` (cả khi thiếu `?at`)
- Mọi lỗi nghiệp vụ: `400 { "error": "<MÃ>" }`
- Quy tắc áp dụng: R1–R8

## M2 – Webhook đối tác cộng điểm

- `POST /webhooks/partner-orders`, header `X-Signature` (HMAC-SHA256 hex của raw body, khoá `PARTNER_WEBHOOK_SECRET`)
- Request: kiểu `PartnerOrderWebhookRequest` trong `contracts/api.ts`, tên trường snake_case: `{ "order_id": "DH001", "customer_id": "kh1", "total_vnd": 259000, "paid_at": "2026-03-01T10:00:00+07:00" }`
- Response 200: kiểu `PartnerOrderWebhookResponse`: `{ "orderId": "DH001", "customerId": "kh1", "earned": 25, "balance": 25, "tier": "SILVER", "duplicate": false }`; gửi lại cùng `order_id` → đúng response lần đầu với `duplicate: true`
- `contracts/api.ts` là hợp đồng với mobile và đối tác: dùng nguyên, không sửa
- Lỗi: `401 INVALID_SIGNATURE`; `400 INVALID_ORDER`, `INVALID_AT`, `INVALID_AMOUNT`
- Quy tắc áp dụng: R9–R11 (+ R1–R7)

## M3 – Chuyển điểm giữa hai khách

- `POST /customers/:id/transfer`
  - Request: `{ "to": "kh2", "points": 150, "at": "2026-03-10T10:00:00+07:00" }`
  - Response 200: `{ "transferred": 150, "fromBalance": 50, "toBalance": 150 }`
  - Lỗi 400: `INVALID_AT`, `INVALID_POINTS`, `INVALID_RECIPIENT`, `SAME_CUSTOMER`, `TRANSFER_LIMIT_EXCEEDED`, `INSUFFICIENT_POINTS`
- Quy tắc áp dụng: R12–R16 (+ R4, R5, R6)

## M4 – Sửa tay

- `GET /stats/happy-hour?at=<ISO 8601>` trả khung giờ vàng 14:00–15:59 giờ VN, thứ Hai đến thứ Sáu.
- **Chưa chốt:** hình dạng response; đề nhắc `m4-sua-tay.md` nhưng file này chưa có trong repo.

## Ngoài phạm vi

- Không có đăng nhập, phân quyền, cơ sở dữ liệu, hay lưu trữ bền vững.
- Không thêm endpoint, trường response hay mã lỗi ngoài danh sách trên.
- Không dùng giờ hệ thống (`Date.now()`, `new Date()` không tham số) trong logic nghiệp vụ.
- Mỗi mốc chỉ làm khi được giao ticket; không làm trước M2–M4 khi đang làm M1.
