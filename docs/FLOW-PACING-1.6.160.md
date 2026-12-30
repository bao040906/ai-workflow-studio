# Kiểm tra nhịp chạy Canvas / Agent

Phạm vi: rà mã nguồn extension 1.6.159 và bộ chạy Canvas Web; sửa thành 1.6.160. Đây là nhịp thao tác do ứng dụng điều khiển, không phải bản ghi toàn bộ lưu lượng mạng của trang Google Flow. Không gửi job tạo ảnh/video khi kiểm tra.

| Hoạt động | Trước sửa | Bản 1.6.160 |
| --- | --- | --- |
| Node Text, nối dữ liệu, Output | Chuyển tiếp khi xử lý xong; không có nghỉ mặc định | Giữ nguyên vì đây là xử lý nội bộ |
| Từ một kết quả Flow sang yêu cầu tạo ảnh/video tiếp theo | Không có nghỉ tối thiểu bắt buộc; có thể chuyển ngay sau khi đọc xong kết quả | Nghỉ ít nhất 30 giây sau khi đọc kết quả hoàn tất, trước khi gửi yêu cầu Flow tiếp theo |
| Các lần gửi Flow liên tiếp | Chống trùng trong một tab; không có nhịp nghỉ tối thiểu | Đặt mốc cách tối thiểu 30 giây giữa các lần đưa yêu cầu sang Flow; trạng thái lưu trong extension |
| Kiểm tra kết quả ảnh | Khoảng 0,75 giây/lần | 3 giây/lần |
| Kiểm tra kết quả video Flow | Khoảng 3 giây/lần | 3 giây/lần |
| Kiểm tra kết quả Muse | Khoảng 3 giây/lần, lỗi kết nối tạm thời 5 giây | Giữ nguyên; khoảng nghỉ 30 giây chỉ áp dụng Flow |
| Xem lại lần Generate chưa có xác nhận | Có thể xét từ mốc 5 giây, sau hai lần thấy cùng nháp và nút Generate rảnh | Chỉ xét từ mốc 30 giây, vẫn cần hai lần kiểm tra cùng nháp và chỉ tối đa một lần thử lại có kiểm chứng |
| Chuyển sản phẩm sau khi lưu video | Worker được đánh thức sau khoảng 1 giây | Giữ lịch đánh thức; yêu cầu gửi Flow vẫn chịu nhịp nghỉ ở trên |
| Chọn khung đầu/cuối video | Nghỉ 700 ms sau khi mở picker; chờ tên, nguồn và thumbnail ổn định | Giữ nguyên; đây là chờ giao diện, không phải khoảng nghỉ giữa các lần tạo |
| Kiểm tra DOM / chờ ảnh tải | Có những vòng kiểm tra giao diện mỗi 100 ms | Giữ nguyên; kiểm tra DOM không đồng nghĩa gửi yêu cầu tạo mới |
| Giới hạn / xác minh từ Flow | Dừng node, nhưng workflow có thể tiếp tục nhánh khác nếu tắt Stop on error | Dừng workflow trên mã giới hạn/xác minh; tạm ngăn gửi Flow thêm tối thiểu 15 phút trong ứng dụng; không tự chạy lại khi hết thời gian |

## Cách tính khoảng nghỉ

Ví dụ: Flow hoàn tất ảnh thứ nhất và Agent đọc được kết quả lúc 10:00:00. Yêu cầu tạo ảnh tiếp theo sớm nhất được đưa sang Flow lúc 10:00:30. Nếu khâu chuẩn bị ảnh mất thêm thời gian, nút Generate sẽ được bấm muộn hơn. Khoảng 30 giây không bao gồm thời gian Flow thật sự tạo nội dung.

Mốc nghỉ được lưu cục bộ trong profile extension để việc worker khởi động lại không bỏ mất nó. Mở nhiều máy/profile không tạo ra một bộ điều phối chung giữa các máy. Việc thao tác trực tiếp trên trang Flow cũng không đi qua nhịp nghỉ của extension.

Nếu dừng batch Agent file trong lúc chờ, ứng dụng kiểm tra trạng thái dừng trước khi gửi. Đọc lại cùng một kết quả không kéo dài thêm khoảng nghỉ 30 giây.

## Giới hạn thực tế

30 giây là lựa chọn thận trọng của ứng dụng, không phải giới hạn được Google công bố và không bảo đảm tài khoản sẽ không bị giới hạn. Khoảng nghỉ 15 phút cũng không thay thế thời gian chờ/reset mà Google thông báo. Khi gặp xác minh, hết tín dụng hoặc hạn mức tài khoản, cần xử lý đúng thông báo trên Flow trước khi chủ động chạy tiếp.

Google cho biết có thể giới hạn số lượt tạo để phân bổ tài nguyên và các giới hạn có thể được điều chỉnh. Tín dụng Flow được dùng chung trên tài khoản giữa các thiết bị.

- https://support.google.com/flow/answer/16353333?hl=en
- https://support.google.com/flow/answer/16526234?hl=en

## Kiểm tra đã thực hiện

Build extension thành công. 9 kiểm tra tự động đã qua, gồm: nhịp 30 giây, khoảng nghỉ sau khi hoàn tất, không kéo dài nghỉ khi đọc lại kết quả, các yêu cầu chờ đồng thời, lưu thời gian nghỉ qua lần worker tải lại, hủy lượt đang chờ khi batch dừng, và dừng workflow khi bị giới hạn dù Stop on error đang tắt. Các kiểm tra dùng mô phỏng; chưa đo tỷ lệ bị giới hạn trên tài khoản Google thật.
