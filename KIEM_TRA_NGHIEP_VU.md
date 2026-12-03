# Báo cáo Kiểm tra Nghiệp vụ & Lỗi Logic — GameVault

Tài liệu tổng hợp các điểm bất hợp lý về nghiệp vụ, sai lệch số liệu và lỗ hổng logic/bảo mật phát hiện trực tiếp khi rà soát mã nguồn

---

## I. 4 Vấn đề nghiệp vụ trọng tâm

### 1. Đăng ký tài khoản: Chỉ check domain MX, không xác thực email thật & check định dạng lỏng lẻo

* **Hiện trạng trong code:**
  * **Backend** (`backend/src/GameVault.Infrastructure/Services/AuthService.cs`):
    * `RegisterAsync` (dòng 17–51) chỉ dùng `System.Net.Mail.MailAddress` kết hợp `DnsClient` (`IsRealEmailDomain`) để kiểm tra bản ghi DNS MX của tên miền (đồng thời bỏ qua `gamevault.com` và `localhost`), kiểm tra `Password.Length >= 6`, sau đó tạo ngay `User` với `IsEmailVerified = false` và **cấp JWT cho đăng nhập luôn**.
    * `LoginAsync` (dòng 86–113) **không kiểm tra `user.IsEmailVerified`**.
    * `ResendVerificationEmailAsync` (dòng 134–202) thực chất chỉ gửi lại email chào mừng, không có token/OTP xác nhận tài khoản.
  * **Frontend** (`frontend/src/app/[locale]/register/page.tsx`, dòng 87–108 & 174–180): chỉ dùng `<input type="email" required />` mặc định của trình duyệt và kiểm tra `password.length < 6`.
* **Tại sao bất hợp lý:**
  * Tên miền `@gmail.com` luôn có bản ghi MX hợp lệ, nên người dùng nhập bừa `abc123456xyz@gmail.com` vẫn vượt qua `IsRealEmailDomain` và tạo được tài khoản dù hộp thư không tồn tại hoặc không phải của họ.
  * `MailAddress` của .NET chấp nhận nhiều chuỗi định dạng lỏng lẻo hơn chuẩn email người dùng thông thường.
* **Hướng xử lý chuẩn nghiệp vụ:**
  * Kiểm tra chặt định dạng email ở cả FE & BE (regex chuẩn, không khoảng trắng, domain hợp lệ).
  * Gửi **mã OTP hoặc link xác thực** về email thật khi đăng ký; chỉ đánh dấu `IsEmailVerified = true` (và cho đăng nhập/mua hàng) sau khi xác thực thành công.

---

### 2. Admin xóa game khi đã có người mua (sai nghiệp vụ & làm lệch báo cáo doanh thu)

* **Hiện trạng trong code:**
  * **Backend** (`backend/src/GameVault.Infrastructure/Services/AdminNotificationServices.cs`, `DeleteGameAsync`, dòng 206–349): **không kiểm tra** game đã phát sinh đơn `Paid` (`OrderItems`) hay có người sở hữu (`UserGames`) chưa, mà xóa cứng thẳng `OrderItems`, `UserGames`, `Reviews`, `GameFiles`, thư mục tệp cài đặt vật lý (`wwwroot`) và tệp trên Google Drive (chỉ gửi thông báo *"Game đã bị gỡ..."*).
  * **Frontend** (`frontend/src/components/admin/GamesTab.tsx`, dòng 432–443 & 2040–2048): nút xóa (`Trash2`) hiển thị cho mọi game kể cả trạng thái `Published`, xác nhận là xóa vĩnh viễn.
* **Tại sao bất hợp lý:**
  * **Mất quyền lợi người mua:** Khách hàng vừa trả tiền thật qua VietQR nhưng bản ghi `UserGames` bị xóa → mất game khỏi thư viện.
  * **Sai lệch sổ kế toán / thống kê doanh thu:** `DeleteGameAsync` xóa hết các `OrderItems` của game đó nhưng bản ghi `Order` cha (vẫn giữ `TotalAmount`) không bị xóa → tổng doanh thu từ `Orders` sẽ **không khớp** với tổng doanh thu cộng lại theo từng game (`GameRevenue`).
* **Hướng xử lý chuẩn nghiệp vụ:**
  * Hệ thống **đã có sẵn trạng thái `Archived`** (`AdminController.UpdateGameStatus` dòng 85–88 và `GameService.GetBySlugAsync` dòng 102).
  * Game **đã có người mua / phát sinh đơn `Paid` thì cấm xóa cứng**, chỉ cho phép chuyển sang `Archived` (ẩn khỏi gian hàng bán mới, nhưng người đã mua vẫn giữ game trong thư viện và lịch sử đơn hàng được bảo toàn).
  * Chỉ cho xóa cứng khi game còn ở trạng thái `Draft` hoặc chưa có bất kỳ đơn hàng / người sở hữu nào.

---

### 3. Thiếu số lượng đã mua theo từng game (`PurchaseCount`)

* **Hiện trạng trong code:**
  * Entity `Game` (`backend/src/GameVault.Domain/Entities/Entities.cs`, dòng 77–118) và các DTO (`GameListDto`, `GameDetailDto`, `TopGameDto`, `AdminGameListDto`, `DetailedGameStatDto` trong `backend/src/GameVault.Application/DTOs/Dtos.cs`, dòng 21–33, 143, 183–187, 207–217) chỉ theo dõi `DownloadCount`, `DemoPlayCount`, `WishlistCount`, `ReviewCount` — **chưa có trường `PurchaseCount` / `SoldCount`**.
  * Trong Admin Dashboard (`GetStatsAsync` — `AdminNotificationServices.cs`, dòng 368), bảng Top Game đang dùng `DownloadCount` để xếp hạng/hiển thị.
  * Trong khi đó, `GetDownloadLinkAsync` (`OrderPaymentLibraryServices.cs`, dòng 652) lại tăng `game.DownloadCount` **mỗi lần người dùng bấm tải**, nên 1 người tải lại 5 lần sẽ làm `DownloadCount` tăng 5.
* **Hướng xử lý chuẩn nghiệp vụ:**
  * Bổ sung thống kê `PurchaseCount` cho từng game (đếm từ `OrderItems` có `Order.Status == Paid` hoặc `UserGames`, hoặc cập nhật cột `PurchaseCount` khi thanh toán thành công).
  * Tách bạch **Số lượt mua (`PurchaseCount`)** với **Số lượt bấm tải (`DownloadCount`)** trên trang Store và Admin Dashboard.

---

### 4. Không cho phép xóa cứng bừa bãi User / Order (chỉ xóa khi spam / chưa phát sinh giao dịch)

* **Hiện trạng trong code:**
  * **`DeleteUserAsync`** (`AdminNotificationServices.cs` dòng 751–791; `AdminController.cs` dòng 948–958; `frontend/src/components/admin/UsersTab.tsx` dòng 56–78): Chỉ chặn tự xóa chính mình (`currentUserId == userId`), còn lại **cho xóa cứng bất kỳ tài khoản nào** (kể cả Admin khác hoặc khách hàng đã thanh toán `Paid`), kéo theo xóa sạch `Orders`, `Payments`, `UserGames`, `Reviews`, `DemoPlayHistories`.
  * **`DeleteOrderAsync`** (`AdminNotificationServices.cs` dòng 736–749; `frontend/src/components/admin/OrdersTab.tsx` dòng 288–294): Nút xóa vĩnh viễn hiển thị cho **mọi đơn hàng**, cho phép xóa cả đơn `Paid` (xóa mất chứng từ giao dịch & thu hồi `UserGames`).
* **Tại sao bất hợp lý:**
  * Tài khoản đã có giao dịch thành công hoặc đơn hàng đã thu tiền (`OrderStatus.Paid`) là dữ liệu tài chính/đối soát. Xóa cứng sẽ làm bay mất lịch sử dòng tiền, sai lệch doanh thu và khiếu nại về sau.
* **Hướng xử lý chuẩn nghiệp vụ:**
  * **User đã từng phát sinh đơn `Paid`:** Không cho xóa cứng; nếu vi phạm chỉ cho **Khóa tài khoản** (`ToggleUserActiveAsync` → `IsActive = false`). Chỉ cho xóa cứng User khi đó là tài khoản rác/spam (chưa từng có giao dịch thành công, và không cho xóa Admin khác).
  * **Order đã `Paid`:** Cấm xóa cứng (nếu hoàn/hủy phải giữ bản ghi ở trạng thái `Cancelled`). Chỉ cho phép xóa đơn rác `Pending` / `Cancelled` do spam hệ thống.

---

## II. Các lỗi logic & lỗ hổng nghiệp vụ khác phát hiện trong code

1. **Lỗ hổng xác thực nghiêm trọng ở Google Login** (`backend/src/GameVault.Infrastructure/Services/AuthService.cs`, `LoginWithGoogleAsync`, dòng 224–250)
   * Khi `GoogleJsonWebSignature.ValidateAsync` ném ngoại lệ (token không hợp lệ hoặc giả mạo), khối `catch` lại fallback sang `handler.ReadJwtToken(request.IdToken)` để đọc payload **mà không kiểm tra chữ ký số**, chỉ kiểm tra `issuer.Contains("accounts.google.com")`.
   * *Rủi ro:* Bất kỳ ai cũng có thể tự tạo một JWT chưa ký có `iss = "https://accounts.google.com"` và `email = "<email của nạn nhân/Admin>"` để đăng nhập trái phép.

2. **Webhook thanh toán không kiểm tra đơn hết hạn hoặc đã hủy** (`backend/src/GameVault.Infrastructure/Services/OrderPaymentLibraryServices.cs`, `HandleWebhookAsync`, dòng 431–458)
   * Hàm kiểm tra `if (payment.Status == PaymentStatus.Success) return;`, nhưng **không kiểm tra `payment.ExpiresAt < DateTime.UtcNow`** và cũng **không chặn trường hợp `order.Status == OrderStatus.Cancelled`**.
   * *Hệ quả:* Nếu người dùng tạo mã QR, hủy đơn (hoặc để quá hạn), rồi chuyển khoản đúng nội dung cũ, webhook trả về vẫn có thể kích hoạt đơn sang `Paid`.

3. **Cho phép tạo nhiều đơn `Pending` trùng cho cùng một game** (`OrderPaymentLibraryServices.cs`, `OrderService.CreateAsync`, dòng 18–62)
   * Kiểm tra `ALREADY_OWNED` chỉ dựa vào bảng `UserGames` (mà `UserGames` chỉ được ghi khi đơn chuyển sang `Paid`).
   * *Hệ quả:* Người dùng có thể tạo 2–3 đơn `Pending` cho cùng một game. Nếu thanh toán cả 2 đơn, `CompletePayment` bắt lỗi trùng khóa (`MySqlException 1062`) để không thêm trùng vào `UserGames`, nhưng đơn thứ 2 vẫn chuyển thành `Paid` (thu tiền 2 lần cho 1 game).

4. **User tự xóa vĩnh viễn game đã mua khỏi Thư viện** (`OrderPaymentLibraryServices.cs`, `RemoveFromLibraryAsync`, dòng 664–670; `frontend/src/app/[locale]/library/page.tsx`, dòng 81–99)
   * Nút *"Gỡ game khỏi thư viện"* gọi `DELETE /api/v1/library/{gameId}` và **xóa thẳng bản ghi `UserGame` khỏi database** trong khi đơn hàng vẫn là `Paid`.
   * *Hệ quả:* Vì kiểm tra sở hữu dựa vào `UserGames`, sau khi gỡ, user muốn chơi lại sẽ bị hệ thống yêu cầu **mua lại từ đầu** (đúng ra chỉ nên cho *Ẩn/Hide* game khỏi danh sách hiển thị).

5. **Admin hủy trực tiếp đơn đã `Paid` không qua quy trình hoàn tiền** (`AdminNotificationServices.cs`, `CancelOrderAsync`, dòng 526–599; `OrdersTab.tsx`, dòng 280–287)
   * Song song với luồng duyệt yêu cầu hủy của khách (`CancellationPending` → `ApproveCancellationAsync`), `CancelOrderAsync` cho phép Admin hủy thẳng đơn `Paid` bất kỳ lúc nào (dù quá 14 ngày hay đã tải game) và xóa luôn `UserGames` của khách.

6. **Token đặt lại mật khẩu lưu trong RAM** (`AuthService.cs`, dòng 134–202)
   * `_passwordResetTokens` sử dụng `ConcurrentDictionary` lưu trong bộ nhớ tiến trình. Nếu backend restart hoặc deploy lại, toàn bộ mã xác nhận đã gửi cho người dùng sẽ mất hiệu lực.

7. **Endpoint `ResetData` quá rủi ro** (`AdminController.cs`, dòng 893)
   * Cho phép xóa toàn bộ dữ liệu chính (games, orders, payments, user games, reviews, AI chat history) chỉ qua một endpoint Admin mà không giới hạn môi trường `Development` hay có lớp xác nhận bổ sung ở backend.

---

## III. Các bất hợp lý & lỗ hổng nghiệp vụ phát hiện khi rà soát sâu hơn

### A. Bảo mật & Phân quyền nghiệp vụ

8. **Lộ toàn bộ game `Draft` / `Archived` qua API tìm kiếm công khai** (`backend/src/GameVault.API/Controllers/GamesController.cs`, dòng 24–33; `backend/src/GameVault.Infrastructure/Services/GameService.cs`, `GetGamesAsync`, dòng 12–75)
   * Endpoint `GET /api/v1/games` là công khai, nhưng lấy thẳng `f.Status ?? GameStatus.Published`.
   * *Hệ quả:* Người dùng ẩn danh chỉ cần gọi `?status=Draft` là lấy được toàn bộ danh sách game nháp chưa phát hành; đồng thời `Page` / `PageSize` không được giới hạn trần (`Math.Clamp`), có thể truyền `pageSize=100000`.

9. **Khóa tài khoản (`IsActive = false`) nhưng không chặn được Refresh Token** (`backend/src/GameVault.Infrastructure/Services/AdminNotificationServices.cs`, `ToggleUserActiveAsync`, dòng 449–454; `backend/src/GameVault.Infrastructure/Services/AuthService.cs`, `RefreshAsync`, dòng 115–123)
   * `ToggleUserActiveAsync` chỉ đảo cờ `user.IsActive`, **không xóa `RefreshTokenHash`**.
   * `RefreshAsync` chỉ kiểm tra `RefreshTokenHash` và `RefreshTokenExpiresAt`, **quên kiểm tra `user.IsActive`**.
   * *Hệ quả:* Tài khoản đã bị Admin khóa vẫn tự làm mới Access Token và tiếp tục thao tác cho đến khi Refresh Token hết hạn.

10. **Phơi file cài đặt game trả phí công khai qua `wwwroot` & hardcode khóa Launcher** (`backend/src/GameVault.API/Program.cs`, dòng 124–143; `backend/src/GameVault.API/Controllers/LibraryController.cs`, dòng 24–49; `launcher/Services/ApiService.cs`, dòng 42–43; `backend/src/GameVault.API/Controllers/AdminController.cs`, `DeleteInstaller`, dòng 365–380)
    * `Program.cs` bật `app.UseStaticFiles()` với `ServeUnknownFileTypes = true` cho toàn bộ `wwwroot/` (nơi chứa `/uploads/games/<slug>/installer/...`).
    * Khóa mặc định `"GV-Launcher-2026-Secret"` bị hardcode công khai ở cả Backend và Launcher, và link tải trả về là URL tĩnh ai cũng tải được mà **không cần đăng nhập, không cần mua game, không cần Launcher**.
    * `AdminController.DeleteInstaller` xóa DB và Drive nhưng **không xóa file local trên `wwwroot`**, đồng thời cho phép xóa sạch file cài đặt của game đang `Published` dù đã có người mua.

11. **Lộ thông tin cá nhân (PII) ở Profile công khai & Upload Avatar không kiểm duyệt** (`backend/src/GameVault.API/Controllers/UsersController.cs`, `GetPublicProfile` dòng 84–98 & `UploadAvatar` dòng 69–82)
    * `GET /api/v1/users/profile/{id}` trả về `UserProfileDto` chứa cả **`user.Email`**, **`user.DateOfBirth`** (ngày sinh) và **`roles`** của bất kỳ user nào cho mọi tài khoản đã đăng nhập.
    * `POST /api/v1/users/avatar` không kiểm tra phần mở rộng, MIME type hay dung lượng file (có thể upload file `.exe`, `.html`, `.svg` hoặc file kích thước lớn).

### B. Mua hàng, Hoàn/Hủy đơn & Quản lý Game

12. **Không check `IsActive`, và lỗi khi gửi trùng `GameId`** (`backend/src/GameVault.Infrastructure/Services/OrderPaymentLibraryServices.cs`, `OrderService.CreateAsync`, dòng 18–62)
    * Nếu `request.GameIds` gửi trùng ID (`[id1, id1]`), `games.Count != request.GameIds.Count` sẽ ném nhầm lỗi 404 `"One or more games not found"` thay vì khử trùng (`Distinct`).
    * Không kiểm tra `user.IsActive` trước khi tạo đơn hàng; chỉ kiểm tra `order.TotalAmount == 0` (dòng 46) nên nếu giá bị cấu hình âm thì vẫn tạo đơn/QR số tiền âm.

13. **Nhiều điểm mâu thuẫn trong quy trình Xin hủy / Hoàn tiền** (`OrderPaymentLibraryServices.cs`, `RequestCancellationAsync`, dòng 114–160; `AdminNotificationServices.cs`, `ApproveCancellationAsync` dòng 601–624 & `RejectCancellationAsync` dòng 674–700)
    * **Đơn 0 VND (game miễn phí) vẫn gửi được yêu cầu hủy & hoàn tiền** (không kiểm tra `order.TotalAmount > 0`).
    * **Mốc 14 ngày tính từ `order.CreatedAt` thay vì `order.CompletedAt`** (dòng 134): tạo đơn `Pending` trước đó rồi quá 14 ngày mới thanh toán thì vừa trả tiền xong đã bị từ chối quyền hoàn tiền.
    * **Đơn `Pending` đi nhầm vào luồng chờ Admin duyệt:** không chặn `order.Status == Pending` ở `RequestCancellationAsync` dù đã có `CancelPendingOrderAsync`.
    * **Cho spam yêu cầu hủy sau khi bị từ chối:** `RejectCancellationAsync` đưa đơn về `Paid`, khách vẫn gửi lại `RequestCancellationAsync` vô hạn lần để spam Admin.
    * **Hoàn tiền chỉ là đổi trạng thái DB:** `ApproveCancellationAsync` gán `PaymentStatus.Refunded` mà không có giao dịch/chứng từ hoàn tiền thực tế, và xóa `UserGames` chỉ lọc theo `(UserId, GameId)` chứ không lọc `ug.OrderId == order.Id`.

14. **Admin tạo/sửa game không validate giá và trạng thái; Frontend im lặng khi lỗi mua game `Archived`** (`AdminNotificationServices.cs`, `CreateGameAsync` & `UpdateGameAsync`, dòng 48–204; `frontend/src/app/[locale]/game/[slug]/page.tsx`, dòng 407–425)
    * Backend không kiểm tra `Price >= 0`, `DiscountPrice >= 0`, `DiscountPrice <= Price`, `MinAge >= 0`, trùng `Slug` hay tập giá trị hợp lệ của `Status`.
    * `GetBySlugAsync` cho xem cả game `Archived`, nhưng khi user bấm Mua ở Frontend và bị backend từ chối thì `catch` chỉ `console.error(error)` — không hiện thông báo lỗi cho người dùng.

### C. Đánh giá (Review), Demo & Thống kê (Analytics)

15. **Đánh giá sao không kiểm tra khoảng `1..5`, cho review game `Draft`, và cho reply chéo game** (`backend/src/GameVault.Infrastructure/Services/ReviewWishlistServices.cs`, `CreateAsync` dòng 28–60 & `UpdateAsync` dòng 127–154)
    * `Rating` là `byte?` nhưng **không kiểm tra `1 <= Rating <= 5`** — client có thể gửi `rating = 255` làm `Game.AvgRating` nhảy lên `255.0` sao.
    * Không kiểm tra `game.Status == GameStatus.Published` — cho phép đánh giá cả game `Draft` hoặc `Archived`.
    * Không kiểm tra `parentReview.GameId == gameId` khi có `ParentId` — reply có thể gắn nhầm sang bình luận của game khác.

16. **Thống kê chơi Demo mở công khai và dễ bị bơm số liệu ảo** (`GameService.cs`, `IncrementDemoPlayAsync` & `UpdateDemoPlayDurationAsync`, dòng 118–142; `GamesController.cs`, dòng 56–69)
    * Cả hai endpoint đều `[AllowAnonymous]`, không kiểm tra game có `UnityDemo` hoạt động hay không, không kiểm tra quyền sở hữu `historyId`, và không chặn `durationSeconds < 0` hay giá trị cực lớn — làm sai lệch `AveragePlayTimeSeconds`.

17. **Thống kê Download & Analytics đếm lệch khi tải lại hoặc gỡ game** (`AdminNotificationServices.cs`, `GetAnalyticsAsync`, dòng 874–878 & 954–1070)
    * Lượt tải theo ngày chỉ dựa vào `UserGames.LastDownloadAt` (mỗi user chỉ có 1 mốc thời gian bị ghi đè mỗi lần bấm tải lại), nên tải ngày 1 rồi tải lại ngày 10 thì thống kê ngày 1 biến mất.
    * Phân nhóm khách hàng `VIP` / `Active` / `New` (dòng 964–976) tính theo khoảng lọc `SelectedPeriod` chứ không theo tổng tích lũy, và lấy `purchasedCount` từ `UserGames` (nếu user gỡ game qua `RemoveFromLibraryAsync` thì `TotalSpent > 0` nhưng `purchasedCount = 0`).
    * Vòng lặp `foreach` trên từng `user` và từng `game` (dòng 954–1070) thực hiện hàng loạt query riêng lẻ (N+1 query nặng).

### D. Launcher & DRM

18. **Launcher cho khởi chạy game cài sẵn mà không kiểm tra lại quyền sở hữu khi bấm Play** (`launcher/MainWindow.xaml.cs`, `BtnCardPlay_Click`, dòng 983–1003; `launcher/Services/GameManagerService.cs`, `LaunchGame`, dòng 18 & 492–535)
    * Khi bấm Play, Launcher khởi chạy từ danh sách đã cache trên máy mà không xác thực lại với API xem game đã bị hoàn tiền/thu hồi quyền hay chưa; đồng thời `DRM_AUTH_ARGUMENT = "--gv-auth-key=GameVaultSecret2026"` là chuỗi tĩnh dùng chung cho mọi game.


