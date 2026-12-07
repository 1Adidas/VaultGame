using System.Security.Claims;
using System.Text.Json;
using System.IO;
using System.IO.Compression;
using GameVault.Application.Common;
using GameVault.Application.DTOs;
using GameVault.Application.Interfaces;
using GameVault.Infrastructure.Persistence;
using GameVault.Infrastructure.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Hosting;

namespace GameVault.API.Controllers;

[ApiController]
[Authorize]
[Route("api/v1/orders")]
public class OrdersController(IOrderService orders, IPaymentService payments, IGoogleDriveService drive, AppDbContext db) : ControllerBase
{
    private Guid UserId => Guid.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

    [HttpPost]
    [EnableRateLimiting("orders-create")]
    public async Task<ActionResult<ApiResponse<OrderDto>>> Create(CreateOrderRequest request, CancellationToken ct)
        => Ok(ApiResponse<OrderDto>.Ok(await orders.CreateAsync(UserId, request, ct)));

    [HttpGet]
    public async Task<ActionResult<ApiResponse<IReadOnlyList<OrderDto>>>> List(CancellationToken ct)
        => Ok(ApiResponse<IReadOnlyList<OrderDto>>.Ok(await orders.GetByUserAsync(UserId, ct)));

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<ApiResponse<OrderDto>>> Get(Guid id, CancellationToken ct)
    {
        var order = await orders.GetByIdAsync(UserId, id, ct);
        return order is null ? NotFound() : Ok(ApiResponse<OrderDto>.Ok(order));
    }

    [HttpPost("{id:guid}/pay")]
    public async Task<ActionResult<ApiResponse<PaymentDto>>> Pay(Guid id, CancellationToken ct)
        => Ok(ApiResponse<PaymentDto>.Ok(await payments.InitiatePaymentAsync(UserId, id, ct)));

    [HttpPost("{id:guid}/resend")]
    [EnableRateLimiting("email-otp")]
    public async Task<ActionResult<ApiResponse<object>>> ResendReceipt(Guid id, CancellationToken ct)
    {
        await orders.ResendReceiptEmailAsync(UserId, id, ct);
        return Ok(ApiResponse<object>.Ok(new { success = true }));
    }

    [HttpPost("{id:guid}/cancel-request")]
    public async Task<ActionResult<ApiResponse<object>>> RequestCancellation(Guid id, RequestCancellationRequest request, CancellationToken ct)
    {
        await orders.RequestCancellationAsync(UserId, id, request, ct);
        return Ok(ApiResponse<object>.Ok(new { success = true }));
    }

    [HttpPost("{id:guid}/refund-bank-info")]
    public async Task<ActionResult<ApiResponse<object>>> SubmitRefundBankInfo(Guid id, SubmitRefundBankInfoRequest request, CancellationToken ct)
    {
        await orders.SubmitRefundBankInfoAsync(UserId, id, request, ct);
        return Ok(ApiResponse<object>.Ok(new { success = true }));
    }

    [HttpPost("{id:guid}/cancel")]
    public async Task<ActionResult<ApiResponse<object>>> CancelPending(Guid id, CancellationToken ct)
    {
        await orders.CancelPendingOrderAsync(UserId, id, ct);
        return Ok(ApiResponse<object>.Ok(new { success = true }));
    }

    [HttpPost("{id:guid}/cancel-evidence")]
    [RequestSizeLimit(5_242_880)]
    public async Task<ActionResult<ApiResponse<object>>> UploadCancelEvidence(Guid id, IFormFile file, CancellationToken ct)
    {
        if (file == null || file.Length == 0)
            return BadRequest(ApiResponse<object>.Fail("FILE_EMPTY", "Tệp ảnh không được để trống."));
        if (file.Length > 5_242_880)
            return BadRequest(ApiResponse<object>.Fail("FILE_TOO_LARGE", "Ảnh đính kèm tối đa 5MB."));

        var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
        string[] allowedExt = [".png", ".jpg", ".jpeg", ".webp"];
        if (!allowedExt.Contains(ext) || !(file.ContentType ?? "").StartsWith("image/", StringComparison.OrdinalIgnoreCase))
            return BadRequest(ApiResponse<object>.Fail("INVALID_IMAGE_FORMAT", "Chỉ hỗ trợ định dạng ảnh PNG, JPG, JPEG hoặc WEBP."));

        var order = await db.Orders.AsNoTracking().FirstOrDefaultAsync(o => o.Id == id && o.UserId == UserId, ct);
        if (order is null)
            return NotFound(ApiResponse<object>.Fail("ORDER_NOT_FOUND", "Không tìm thấy đơn hàng."));

        await using var stream = file.OpenReadStream();
        var (fileId, url) = await drive.UploadAsync(stream, $"evidence_{Guid.NewGuid():N}{ext}", file.ContentType!, $"orders/{order.OrderCode}/evidence", ct, makePublic: true);
        return Ok(ApiResponse<object>.Ok(new { fileId, url }));
    }
}
