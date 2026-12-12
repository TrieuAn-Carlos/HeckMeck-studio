# Activity & polish

Nhánh `codex/activity-and-polish` · [Ảnh trước/sau](activity-polish/index.html) · [Audit](activity-polish/audit.md) · [DESIGN.md](../DESIGN.md)

**Owner cần triển khai [firestore.rules](../firestore.rules) và thêm hai [index](../firestore.indexes.json) cho activity trước khi phát hành app, Node hay Worker.** Chờ cả hai index sẵn sàng. Rules cũ sẽ từ chối các batch có event. Chưa push, deploy hay ghi Firestore thật.

## Thay đổi

- Mở [Activity](activity-polish/activity-390.png) trên Overview để xem 10 mốc. Nút History trên task, class, diagram, spec và note đọc 20 mốc. Process Story có thể lấy lần thay đổi gần nhất của mỗi nguồn trong 80 event, nếu thiếu thì dùng ngày tạo. Không cần backfill.
- Ghi UID, tên, hành động, đối tượng, tiêu đề, field, rev và giờ server. Chỉ status, owner, liên kết có giá trị chuyển đổi. Apply và rollback ghi cùng batch, kèm proposal ID. Practice chỉ dùng bộ nhớ. Thành viên đã xác minh chỉ thêm được event của mình. Không ai sửa hay xoá được.
- Sáu khu dùng chung token. Ở 390 px, Work vừa màn hình, Canvas tách các nhóm công cụ, ba sidebar tài liệu xếp trên editor. Giữ StudioSelect, tour và ba font.

## Quota và giới hạn

Giả sử mỗi người có 90 lần lưu nội dung gom thành 30 đợt, 18 thay đổi riêng và cả nhóm áp dụng một proposal 6 đối tượng. Nhật ký thêm **3 × (30 + 18) + 6 = 150 writes/ngày**. Cộng 330 lượt ghi nguồn là khoảng 480, chưa tính quản trị và audit. Đây là mô hình ước tính. Không có listener Firestore mới.

Gộp trong từng tab sau 45 giây yên, tối đa 2 phút. Đóng đột ngột có thể mất event đang chờ. Giá trị trước và rev của cập nhật thường dựa vào cache, có thể lệch khi sửa đồng thời. Rev 0 báo thiếu phiên bản, kể cả metadata diagram. Log không chứng minh mọi thay đổi, không ghi tài khoản hay lời mời. Danh sách dài dùng Δ cho ID bỏ/thêm, tối đa ba mỗi phía.

## MCP

Kết quả thật từ MCP SDK với dữ liệu mẫu. Gọi `list_activity` theo người trước, rồi lọc chi tiết bằng UID, ngày, entity hoặc action. Digest tính theo trang. Theo `nextCursor` kể cả khi trang rỗng. `get_entity_context` kèm tối đa ba dòng.

```json
{"mode":"person","count":2,"lines":["Minh [u1]: 1 Java edit, 1 task → done"],"nextCursor":null}
{"mode":"detail","count":2,"lines":["2026-12-11T14:23:00Z Minh [u1] edit Java arch_cls_grill Grill r4 methods","2026-12-11T13:15:00Z Minh [u1] status task w1 Review UML r7 status=review→done"],"nextCursor":null}
```

## Bàn giao

Đạt lint, build, verify, bundle Worker và kiểm tra Chrome Practice. Emulator kiểm tra rules, CAS, gộp event và cursor trùng giờ. Vite còn cảnh báo chunk lớn. Chưa chạy CI từ xa hay thử ba máy thật.

1. **P0** Owner triển khai rules và indexes theo thứ tự trên, kiểm tra ở staging trước khi phát hành.
2. **P1** Thử ba phiên đồng thời và mất mạng. Đo quota thực tế, cân nhắc lưu bền các event đang chờ.
3. **P2** Kiểm tra thiết bị cảm ứng thật, tối ưu bundle và chốt thời gian giữ log.
