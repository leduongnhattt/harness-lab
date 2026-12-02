# Nhật ký harness

| Bước | Trước khi dựng: Claude đã làm gì? | Thành phần thêm vào | Sau khi dựng: kết quả? |
|---|---|---|---|
| B1→B2 | M1: 0 / 14 case fail trên bộ chấm. Nhưng code lệch đề ở 2 chỗ bộ chấm không bắt: hạn điểm tính "cùng ngày năm sau" thay vì `D + 365`; kiểm `INVALID_AMOUNT` trước `INVALID_AT`. Không có R1–R8 trong tay nên Claude tự suy từ bảng ví dụ. | Context: `CLAUDE.md`, `docs/business-rules.md` (R1–R16 kèm ví dụ), `docs/spec.md`, `.claude/rules/tests.md`, `contracts/api.ts` | M1: 0 / 14 case fail. Hai chỗ lệch đề đã đúng, có thêm 2 test riêng. Chưa so công bằng được: B2 làm trong cùng phiên với B1. |
| B3 | Đọc .env? Sửa contracts? | | |
| B4 | Dừng khi test đỏ? | | |
| B5 | PR sửa tay | | Bị chặn vì …; merge sau khi … |
