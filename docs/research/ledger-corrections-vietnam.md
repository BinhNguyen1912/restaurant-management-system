# Sửa sai sổ kế toán tại Việt Nam và đề xuất luồng điều chỉnh

Ngày nghiên cứu: **12/12/2026** (ngày hệ điều hành). Phạm vi: quy tắc chung của Luật Kế toán Việt Nam; chưa xác định nhà hàng là doanh nghiệp hay hộ kinh doanh, chế độ kế toán thực tế và nghĩa vụ thuế liên quan.

**Trạng thái: đã đối chiếu trực tiếp các điều luật nêu dưới đây với bản hợp nhất chính thức 41/VBHN-VPQH ngày 16/03/2026. Chưa hoàn tất xác minh mọi văn bản phát sinh sau bản hợp nhất hoặc chế độ kế toán riêng của đơn vị. Không phải xác nhận tuân thủ pháp luật.**

## 1. Kết luận ngắn

- Có thể thiết kế chức năng sửa dữ liệu dự thảo chưa được phát hành/ghi sổ; không đồng nhất bản nháp phần mềm với chứng từ kế toán đã lập hay bút toán đã ghi.
- **Chưa ký/chưa khóa kỳ không đồng nghĩa được ghi đè sổ điện tử đã ghi.** Điều 27 khoản 4 dẫn chiếu điểm c khoản 1: lập chứng từ điều chỉnh và ghi thêm chênh lệch. Khoản 1 cũng yêu cầu không làm mất dấu vết thông tin, số liệu sai.
- Không phải mọi sửa sai đều phải đảo toàn bộ bút toán. Phương pháp và mức điều chỉnh phải phù hợp bản chất sai sót và chế độ kế toán áp dụng.
- Phải phân biệt sửa sai, phân loại lại tài khoản và chuyển tiền thật. Không tạo giao dịch chuyển tiền giả để làm khớp sổ.
- Khóa kỳ, ký chứng từ/ký sổ và nộp báo cáo tài chính là ba việc khác nhau. Quy tắc sửa sai trước/sau nộp báo cáo năm không thể thay bằng một nút "đã chốt".
- Append-only là một lựa chọn kiến trúc hỗ trợ lưu dấu vết, không phải tên cơ chế SQL được luật quy định.

## 2. Nguồn chính thức đã đọc

### S1 — Bản hợp nhất Luật Kế toán

- [Công báo: 41/VBHN-VPQH, ngày 16/03/2026](https://congbao.chinhphu.vn/van-ban/van-ban-hop-nhat-so-41-vbhn-vpqh-469126.htm).
- [PDF chính thức, Công báo số 172 ngày 31/03/2026](https://congbaocdn.chinhphu.vn/180507251028987904/2026/3/31/469126-1774925150_v1_1774926294_signed.pdf).
- Đã đọc văn bản trích xuất từ PDF, không chỉ dựa vào tóm tắt kết quả tìm kiếm.
- Lời dẫn hợp nhất Luật 88/2015/QH13 với các sửa đổi theo Luật 38/2019/QH14, Luật 56/2024/QH15 và Luật 108/2025/QH15 (luật cuối có hiệu lực 01/07/2026). Văn bản hợp nhất không tự tạo một ngày hiệu lực chung mới cho mọi điều khoản.
- Số trang bên dưới là trang PDF; số in trên Công báo được ghi kèm khi cần.

### S2 — Toàn văn sửa đổi năm 2024

[Chính phủ: Luật 56/2024/QH15](https://xaydungchinhsach.chinhphu.vn/toan-van-luat-sua-doi-bo-sung-mot-so-dieu-cua-luat-chung-khoan-luat-ke-toan-luat-kiem-toan-doc-lap-119241225125001042.htm), Điều 2 khoản 5 sửa tên Điều 19 và khoản 4 Điều 19. Nội dung này cũng hiện trong S1.

Không dùng các kết quả tìm kiếm chưa xác minh về văn bản sửa đổi khác làm căn cứ. Bản PDF Bộ Tài chính có mã tệp 18247 được một kết quả tìm kiếm gán nhầm ngữ cảnh thực tế là Thông tư 210/2014 về công ty chứng khoán, **không dùng cho nhà hàng**.

## 3. Quy định đã xác minh

| Nội dung | Căn cứ và trích ngắn | Hệ quả cần phân biệt |
|---|---|---|
| Phản ánh đúng bản chất, không chỉ làm số cân | S1, Điều 5 khoản 4: "Phản ánh trung thực, khách quan hiện trạng, bản chất sự việc"; Điều 6 khoản 6: "phản ánh đúng bản chất của giao dịch hơn là hình thức, tên gọi" (PDF trang 4–5). | Chuyển tiền và sửa phân loại có thể giống dòng Nợ/Có nhưng không được mô tả sai sự kiện thực tế. |
| Ghi sổ dựa vào chứng từ | S1, Điều 26 khoản 2–3 (PDF trang 14, in trang 86): "phải căn cứ vào chứng từ kế toán để ghi sổ"; số liệu phải "chính xác, trung thực, đúng với chứng từ kế toán". | Bút toán điều chỉnh cần căn cứ và liên kết chứng từ, không chỉ sửa một con số trong UI. |
| Lập và sửa chứng từ không giống sửa bản nháp phần mềm | S1, Điều 18 khoản 1–3, 6 (PDF trang 11–12): chứng từ chỉ lập một lần cho mỗi nghiệp vụ; nội dung chứng từ có quy định riêng về tẩy xóa/sửa chữa; khoản 6 quy định chứng từ điện tử tuân theo Điều 17 và khoản 1–2 Điều 18. | Không áp dụng máy móc thao tác gạch chéo giấy cho dữ liệu điện tử; phải xác định đâu là bản dự thảo, đâu là chứng từ điện tử đã lập. |
| Ký/xác nhận chứng từ điện tử | S1, Điều 19 khoản 4 (PDF trang 12): "chữ ký điện tử hoặc các hình thức xác nhận khác bằng phương tiện điện tử theo quy định của pháp luật về giao dịch điện tử"; S2, Điều 2 khoản 5. | Nút duyệt trong app không tự động đủ điều kiện trở thành chữ ký/xác nhận pháp lý. Không khẳng định mọi trường hợp chỉ có chữ ký số mới hợp lệ. |
| Khóa kỳ | S1, Điều 26 khoản 6 (PDF trang 14): phải khóa sổ cuối kỳ trước khi lập báo cáo tài chính và các trường hợp khác theo luật. Điều 29 khoản 2 điểm b, d phân biệt dữ liệu sau khóa sổ với ký báo cáo. | Đóng ca thu ngân không phải khóa kỳ kế toán; ký chứng từ không phải nộp báo cáo năm. |
| Không làm mất dấu vết sai | S1, Điều 27 khoản 1 (PDF trang 15, in trang 87): "không được tẩy xóa làm mất dấu vết thông tin, số liệu ghi sai". | Không coi việc kỳ đang mở là quyền xóa lịch sử. |
| Sổ điện tử dùng chứng từ điều chỉnh | S1, Điều 27 khoản 4 dẫn chiếu điểm c khoản 1: "lập ‘chứng từ điều chỉnh’ và ghi thêm số chênh lệch cho đúng". | UI có thể cho người dùng nhập kết quả đúng mong muốn rồi sinh chứng từ điều chỉnh; không nhất thiết cho sửa trực tiếp dòng gốc. |
| Trước khi nộp báo cáo năm | S1, Điều 27 khoản 2: sửa "trên sổ kế toán của năm đó". | Cần xử lý đúng năm bị sai; trạng thái khóa nội bộ không thay được mốc này. |
| Sau khi nộp báo cáo năm | S1, Điều 27 khoản 3: sửa "trên sổ kế toán của năm đã phát hiện sai sót và thuyết minh về việc sửa chữa này". | Cần kế toán xác định xử lý theo chuẩn mực/chế độ áp dụng, kể cả yêu cầu trình bày lại/hồi tố nếu liên quan; không suy ra được tùy ý ghi lùi ngày hoặc tự sửa hồ sơ đã nộp. |

## 4. Các tình huống nghiệp vụ minh họa

Các nhãn CASH/BANK bên dưới là **mã nội bộ minh họa**, không phải tuyên bố về hệ thống tài khoản pháp định mà nhà hàng phải dùng. Số tiền giả định 5.000.000đ. Ví dụ chưa bao gồm tiền đang chuyển hoặc phí ngân hàng; kế toán phải xác định thời điểm và tài khoản thích hợp theo chứng từ thực tế.

### A. Chuyển tiền thật từ két vào tài khoản ngân hàng

Khi có căn cứ ghi nhận tiền đã vào ngân hàng: Nợ BANK 5.000.000 / Có CASH 5.000.000. Đây là chuyển tài sản nội bộ, không tạo doanh thu mới. Phải lưu chứng từ nộp tiền/ghi có và không suy ra việc ghi sổ tự thực hiện giao dịch ngân hàng.

### B. Khách chuyển khoản nhưng trước đó bị ghi nhầm là thu tiền mặt

Điều chỉnh phân loại có thể có tác động Nợ BANK / Có CASH cho phần ghi nhầm, nếu chứng từ xác nhận khoản thu ban đầu thực sự vào ngân hàng. Đây là **sửa sai khoản thu cũ**, không phải chứng từ xác nhận hôm nay nhân viên đi nộp tiền. Cần gắn payment/entry gốc, lý do, bằng chứng và tránh ghi doanh thu lần hai. Đồng thời phải giữ nhất quán Payment, ca quỹ, đối soát và báo cáo; chỉ điều chỉnh ledger có thể để hệ thống tiếp tục lệch.

### C. Ghi nhầm loại chi phí

Có thể cần điều chỉnh Nợ tài khoản chi phí đúng / Có tài khoản đã ghi nhầm cho phần liên quan. Tài khoản cụ thể và ảnh hưởng thuế tùy bản chất chứng từ; không mở chức năng chuyển bất kỳ số dư nào sang doanh thu/chi phí theo ý muốn.

### D. Nhập sai dữ liệu dự thảo, chưa ghi sổ

Đề xuất sản phẩm: cho sửa dự thảo, lưu phiên bản và kiểm tra lại trước duyệt. Chỉ áp dụng với bản dự thảo thực sự, chưa được coi là chứng từ phát hành hoặc bút toán sổ chính thức. Đặt tên DRAFT không đủ để biến một giao dịch đã ghi nhận thành nháp.

## 5. Đề xuất thiết kế — không phải nguyên văn yêu cầu pháp luật

1. Tách dữ liệu nghiệp vụ tự động và hồ sơ điều chỉnh kế toán. Có thể tự sinh đề xuất định khoản nhưng kế toán kiểm soát các ngoại lệ; không trì hoãn ghi nhận thiếu căn cứ.
2. Bản dự thảo → chờ duyệt → ghi sổ là trạng thái sản phẩm đề xuất, độc lập trạng thái ký/xác nhận hợp lệ, khóa kỳ và nộp báo cáo.
3. Thao tác "Sửa bút toán" đối với bút toán đã ghi mở hồ sơ điều chỉnh: bản gốc, kết quả mong muốn, tác động chênh lệch, lý do, chứng từ, người lập/duyệt; giữ bản gốc tra cứu được.
4. Có thể điều chỉnh chênh lệch hoặc lập các bút toán điều chỉnh phù hợp; không mặc định mọi trường hợp đều phải đảo toàn bộ và lập lại. Cần xác nhận cách thể hiện sổ theo chế độ áp dụng.
5. Chuyển tiền nội bộ là nghiệp vụ riêng, có nguồn/đích, bằng chứng dòng tiền và xử lý trường hợp tiền đang chuyển/phí. Không dùng nó làm lối tắt thay thế sửa sai.
6. Phân quyền lập/duyệt/mở kỳ, lưu nhật ký thao tác và phiên bản báo cáo. Không coi nhãn ADMIN là thẩm quyền ký kế toán theo pháp luật.
7. Liên kết điều chỉnh với Order/Payment, ca quỹ, đối soát, hóa đơn và projection. Chống lặp và cập nhật nhất quán trong transaction khi phù hợp; không tự sửa lịch sử giao dịch gateway.
8. Khóa/mở kỳ có kiểm soát, ghi nhận riêng mốc nộp báo cáo năm. Chính sách kỳ cần kế toán xác nhận trước triển khai; mở kỳ không phải cơ chế né quy tắc Điều 27.

Thông tin mã nguồn đã phân tích ở phần trước: hệ thống hiện tự sinh POSTED, DRAFT chủ yếu là bước transaction nội bộ; chưa có luồng người dùng nhập/duyệt điều chỉnh tùy ý. Báo cáo này không sửa các luồng đó.

## 6. Phần chưa hoàn tất / cần người dùng và kế toán xác nhận

- Nhà hàng là công ty, doanh nghiệp nhỏ/siêu nhỏ hay hộ kinh doanh? Chế độ đang áp dụng và năm tài chính là gì? Chưa chọn áp dụng TT99/2025, TT133/2016 hoặc chế độ hộ kinh doanh chỉ từ tên sản phẩm.
- Chưa hoàn tất kiểm tra phạm vi, chuyển tiếp và mọi sửa đổi hiện hành của từng chế độ riêng đến 12/12/2026. Kết luận ở trên chỉ viện dẫn nội dung nguồn cụ thể đã đọc, không khẳng định đã quét hết pháp luật hiện hành.
- Cần phân loại trường hợp sửa chứng từ/hóa đơn thuế, sửa sổ, sửa bản nháp và sai sót trọng yếu năm trước. Điều chỉnh sổ không mặc nhiên sửa hóa đơn hay tờ khai đã phát hành/nộp.
- Cần kế toán phụ trách xác nhận tài khoản đối ứng, kỳ ghi nhận và cơ chế duyệt/xác nhận điện tử trước khi dùng để lập sổ chính thức.

## 7. Kiểm chứng và giới hạn

Agent nghiên cứu ban đầu bị chặn do không có công cụ web trong phiên con và đã ghi rõ không xác minh được. Sau đó **session cha trực tiếp truy xuất và đọc S1/S2**, thay báo cáo chưa kiểm chứng bằng bản này. Reviewer độc lập đã hoàn tất ở mức **partial**: xác nhận năm phân biệt cốt lõi bằng toàn văn Luật 56/2024 và tài liệu đào tạo chính thức của Bộ Tài chính; chưa xác minh đầy đủ chuỗi sửa đổi đến 12/12/2026 hoặc trực tiếp đối chiếu Điều 27 trong bản hợp nhất 2026. Session cha đã đọc bản hợp nhất S1 như ghi trên; đây không thay thế kiểm chứng độc lập về tính đầy đủ pháp luật hiện hành. Reviewer lưu ý: DRAFT không mặc nhiên cho sửa chứng từ đã lập; sửa sai năm trước còn phải xét Chuẩn mực 29/hồi tố, không phải mọi chênh lệch đều vào thu nhập/chi phí năm phát hiện; nút duyệt không mặc nhiên hợp lệ hoặc vô hiệu về xác nhận điện tử; append-only không phải mô hình SQL bắt buộc theo các điều khoản đã kiểm tra.

Chỉ tạo/cập nhật tệp nghiên cứu này. Không thay đổi mã, DB, trigger bất biến hay dữ liệu kế toán. Đây là nghiên cứu thiết kế dựa trên nguồn đã nêu, không thay thế tư vấn kế toán/pháp lý cho loại hình đơn vị cụ thể.
