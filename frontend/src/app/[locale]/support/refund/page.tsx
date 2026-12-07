"use client";

import { useLocale } from "next-intl";
import Link from "next/link";
import { ArrowLeft, RotateCcw } from "lucide-react";

export default function RefundPolicyPage() {
  const locale = useLocale();
  const isVi = locale === "vi";
  const isZh = locale === "zh";

  return (
    <div className="max-w-3xl mx-auto space-y-8 py-8 px-4">
      <Link 
        href={`/${locale}/support`}
        className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-400 hover:text-white transition-colors"
      >
        <ArrowLeft className="size-3.5" />
        <span>{isVi ? "Quay lại Trung tâm hỗ trợ" : isZh ? "返回支持中心" : "Back to Support Hub"}</span>
      </Link>

      <div className="space-y-3">
        <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-0.5 text-xs font-semibold text-zinc-300">
          <RotateCcw className="size-3.5" />
          <span>{isVi ? "Quyền lợi khách hàng" : isZh ? "买家保障" : "Buyer Protection"}</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-black text-white tracking-tight">
          {isVi ? "Chính Sách Hoàn Tiền" : isZh ? "退款政策" : "Refund Policy"}
        </h1>
        <p className="text-xs text-zinc-500">
          {isVi ? "Tiêu chuẩn bảo vệ quyền lợi người mua minh bạch và tự động hóa tại Game Vault." : isZh ? "Game Vault 透明、自动化的买家权益保障标准。" : "Transparent and automated buyer protection standards at Game Vault."}
        </p>
      </div>
      
      <div className="rounded-2xl border border-white/[0.08] bg-[#0E131E] p-6 sm:p-8 space-y-6 text-sm text-zinc-300 leading-relaxed shadow-xl">
        {isVi ? (
          <>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span className="size-5 rounded-full bg-white/10 text-[11px] flex items-center justify-center font-bold">1</span>
                Điều kiện yêu cầu hoàn tiền
              </h2>
              <p className="text-zinc-400">Khách hàng có quyền gửi yêu cầu hủy đơn hàng và nhận hoàn tiền đối với các tựa game đã mua trả phí (&gt; 0 VND) nếu đáp ứng đồng thời các điều kiện sau:</p>
              <ul className="list-disc pl-5 space-y-1.5 text-zinc-400">
                <li>Yêu cầu được gửi trong vòng <strong className="text-white">14 ngày</strong> kể từ ngày thanh toán đơn hàng.</li>
                <li>Tựa game <strong className="text-white">chưa từng được tải xuống</strong> (hoặc khởi chạy qua Launcher) kể từ thời điểm thanh toán.</li>
                <li>Mỗi đơn hàng được phép gửi tối đa <strong className="text-white">3 lần</strong> yêu cầu xem xét hoàn tiền (trường hợp bị từ chối có thể bổ sung lý do và gửi lại nếu còn lượt).</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span className="size-5 rounded-full bg-white/10 text-[11px] flex items-center justify-center font-bold">2</span>
                Quy trình gửi và xử lý yêu cầu
              </h2>
              <p className="text-zinc-400">Quy trình hủy đơn hàng được thực hiện khép kín ngay trên hệ thống Game Vault:</p>
              <ul className="list-disc pl-5 space-y-1.5 text-zinc-400">
                <li><strong className="text-white">Gửi yêu cầu</strong>: Truy cập trang Lịch sử đơn hàng, chọn đơn hàng đủ điều kiện, nhấn &quot;Yêu Cầu Hoàn Tiền&quot; và nhập lý do.</li>
                <li><strong className="text-white">Trạng thái chờ duyệt</strong>: Trạng thái đơn hàng sẽ chuyển sang &quot;Chờ Duyệt Hoàn Tiền&quot;.</li>
                <li><strong className="text-white">Kiểm duyệt</strong>: Đội ngũ quản trị viên Game Vault sẽ xem xét lý do để quyết định Chấp nhận hoặc Từ chối yêu cầu.</li>
                <li><strong className="text-white">Thông báo kết quả</strong>: Kết quả duyệt và mã tham chiếu hoàn tiền sẽ được gửi qua thông báo in-app và email của bạn.</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span className="size-5 rounded-full bg-white/10 text-[11px] flex items-center justify-center font-bold">3</span>
                Thu hồi game sau khi hoàn tiền
              </h2>
              <p className="text-zinc-400">Khi yêu cầu hoàn tiền được phê duyệt thành công:</p>
              <ul className="list-disc pl-5 space-y-1.5 text-zinc-400">
                <li>Các tựa game thuộc đơn hàng bị hủy sẽ ngay lập tức được thu hồi và tự động xóa khỏi Thư viện game sở hữu của bạn.</li>
                <li>Số tiền thanh toán sẽ được hoàn trả lại cho bạn theo phương thức đã đối soát.</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span className="size-5 rounded-full bg-white/10 text-[11px] flex items-center justify-center font-bold">4</span>
                Thu hồi trò chơi do vi phạm chính sách
              </h2>
              <p className="text-zinc-400">
                Trong trường hợp trò chơi bị gỡ khỏi nền tảng do vi phạm bản quyền (DMCA), bảo mật hoặc chính sách phát hành:
              </p>
              <ul className="list-disc pl-5 space-y-1.5 text-zinc-400">
                <li>Quyền tải bộ cài và khởi chạy trò chơi trên GameVault sẽ bị thu hồi ngay lập tức đối với toàn bộ tài khoản sở hữu.</li>
                <li>Các đơn hàng trả phí chứa trò chơi bị thu hồi sẽ tự động được chuyển sang hàng đợi hoàn tiền theo đúng số tiền bạn đã thanh toán cho trò chơi đó (không tính phí nhận miễn phí/tặng).</li>
              </ul>
            </section>
          </>
        ) : isZh ? (
          <>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span className="size-5 rounded-full bg-white/10 text-[11px] flex items-center justify-center font-bold">1</span>
                退款申请条件
              </h2>
              <p className="text-zinc-400">对于已支付的付费游戏订单（&gt; 0 VND），需同时满足以下条件方可提交退款申请：</p>
              <ul className="list-disc pl-5 space-y-1.5 text-zinc-400">
                <li>在订单付款完成后的 <strong className="text-white">14 天</strong> 内提交申请。</li>
                <li>订单中的游戏自付款以来 <strong className="text-white">尚未进行下载或启动游玩</strong>。</li>
                <li>每笔订单最多支持提交 <strong className="text-white">3 次</strong> 退款审核申请（0 元免费领取订单不支持退款）。</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span className="size-5 rounded-full bg-white/10 text-[11px] flex items-center justify-center font-bold">2</span>
                提交与审核流程
              </h2>
              <p className="text-zinc-400">退款流程全部在 Game Vault 平台内完成：</p>
              <ul className="list-disc pl-5 space-y-1.5 text-zinc-400">
                <li><strong className="text-white">提交申请</strong>：在“订单记录”页面选择符合条件的订单，点击“申请退款”并填写理由。</li>
                <li><strong className="text-white">等待审核</strong>：订单状态变更为“退款审核中”。</li>
                <li><strong className="text-white">管理员审批</strong>：管理员核对后决定批准或拒绝您的申请。</li>
                <li><strong className="text-white">结果通知</strong>：审批结果和退款流水号将通过站内通知和电子邮件发送给您。</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span className="size-5 rounded-full bg-white/10 text-[11px] flex items-center justify-center font-bold">3</span>
                退款后的授权回收
              </h2>
              <p className="text-zinc-400">当退款申请获批后：</p>
              <ul className="list-disc pl-5 space-y-1.5 text-zinc-400">
                <li>对应订单的游戏数字授权将被立即收回并从您的个人游戏库中移除。</li>
                <li>款项将按照确认的结算方式原路退还。</li>
              </ul>
            </section>
          </>
        ) : (
          <>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span className="size-5 rounded-full bg-white/10 text-[11px] flex items-center justify-center font-bold">1</span>
                Refund Eligibility
              </h2>
              <p className="text-zinc-400">Customers may request a refund and order cancellation for paid purchases (&gt; 0 VND) when all of the following conditions are met:</p>
              <ul className="list-disc pl-5 space-y-1.5 text-zinc-400">
                <li>The request is submitted within <strong className="text-white">14 days</strong> of payment completion.</li>
                <li>The game installation files have <strong className="text-white">not been downloaded or launched</strong> since purchase.</li>
                <li>Up to <strong className="text-white">3 review attempts</strong> are allowed per eligible paid order.</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span className="size-5 rounded-full bg-white/10 text-[11px] flex items-center justify-center font-bold">2</span>
                Process & Approvals
              </h2>
              <p className="text-zinc-400">Order cancellation requests are processed directly within the Game Vault portal:</p>
              <ul className="list-disc pl-5 space-y-1.5 text-zinc-400">
                <li><strong className="text-white">Submit</strong>: Navigate to Order History, select your eligible order, click &quot;Request Refund&quot; and specify your reason.</li>
                <li><strong className="text-white">Pending State</strong>: Your order status changes to &quot;Cancellation Pending&quot;.</li>
                <li><strong className="text-white">Admin Review</strong>: Game Vault administrators will inspect the request and choose to Approve or Reject it.</li>
                <li><strong className="text-white">Feedback</strong>: You will receive real-time updates regarding the decision and the admin&apos;s note.</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span className="size-5 rounded-full bg-white/10 text-[11px] flex items-center justify-center font-bold">3</span>
                Game Revocation
              </h2>
              <p className="text-zinc-400">Upon successful cancellation approval:</p>
              <ul className="list-disc pl-5 space-y-1.5 text-zinc-400">
                <li>The purchased games in the cancelled order will be immediately revoked and removed from your Game Library.</li>
                <li>The order payment will be refunded to you based on the configured settlement.</li>
              </ul>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
