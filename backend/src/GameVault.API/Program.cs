using System.Security.Claims;
using System.Text;
using System.Threading.RateLimiting;
using GameVault.Application;
using GameVault.Application.Common;
using GameVault.Application.Interfaces;
using GameVault.Infrastructure;
using GameVault.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddApplication();
builder.Services.AddInfrastructure(builder.Configuration);
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<ICurrentUserContext, HttpCurrentUserContext>();

// Allow large uploads for game zip / installer (up to 3GB)
builder.Services.Configure<Microsoft.AspNetCore.Http.Features.FormOptions>(o =>
{
    o.ValueLengthLimit = int.MaxValue;
    o.MultipartBodyLengthLimit = 3_221_225_472L; // 3GB
    o.MultipartHeadersLengthLimit = int.MaxValue;
    o.MemoryBufferThreshold = 104_857_600; // 100MB buffer before spooling to temp disk
});

builder.WebHost.ConfigureKestrel(options =>
{
    options.Limits.MaxRequestBodySize = 3_221_225_472L; // 3GB
});

builder.Services.AddControllers().AddJsonOptions(o =>
{
    o.JsonSerializerOptions.PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase;
    o.JsonSerializerOptions.Converters.Add(new UtcDateTimeJsonConverter());
});
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c => c.SwaggerDoc("v1", new() { Title = "Game Vault API", Version = "v1" }));

var jwtSecret = builder.Configuration["JWT:Secret"] ?? "your-super-secret-jwt-key-min-32-characters-long";
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o =>
    {
        o.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = builder.Configuration["JWT:Issuer"],
            ValidAudience = builder.Configuration["JWT:Audience"],
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSecret)),
            RoleClaimType = ClaimTypes.Role,
            ClockSkew = TimeSpan.FromSeconds(30)
        };
        o.Events = new JwtBearerEvents
        {
            OnTokenValidated = async context =>
            {
                var idClaim = context.Principal?.FindFirstValue(ClaimTypes.NameIdentifier);
                if (!Guid.TryParse(idClaim, out var userId))
                {
                    context.Fail("AUTH_INVALID");
                    return;
                }

                var cache = context.HttpContext.RequestServices.GetRequiredService<ICacheService>();
                var db = context.HttpContext.RequestServices.GetRequiredService<AppDbContext>();

                var state = await cache.GetOrCreateAsync($"auth:user:{userId}", async () =>
                {
                    return await db.Users.AsNoTracking()
                        .Where(u => u.Id == userId)
                        .Select(u => new AuthUserCacheState(u.IsActive, u.IsEmailVerified, u.TokenVersion))
                        .FirstOrDefaultAsync();
                }, TimeSpan.FromMinutes(5));

                if (state is null || !state.IsActive)
                {
                    context.HttpContext.Items["AuthFailureCode"] = "AUTH_INACTIVE";
                    context.Fail("AUTH_INACTIVE");
                    return;
                }

                if (!state.IsEmailVerified)
                {
                    context.HttpContext.Items["AuthFailureCode"] = "AUTH_EMAIL_NOT_VERIFIED";
                    context.Fail("AUTH_EMAIL_NOT_VERIFIED");
                    return;
                }

                var tvClaim = context.Principal?.FindFirstValue("tv");
                if (int.TryParse(tvClaim, out var tokenVersion) && tokenVersion != state.TokenVersion)
                {
                    context.HttpContext.Items["AuthFailureCode"] = "AUTH_TOKEN_REVOKED";
                    context.Fail("AUTH_TOKEN_REVOKED");
                    return;
                }

                var sidClaim = context.Principal?.FindFirstValue("sid");
                if (Guid.TryParse(sidClaim, out var sessionId))
                {
                    var sessionState = await cache.GetOrCreateAsync($"auth:session:{sessionId}", async () =>
                    {
                        return await db.UserSessions.AsNoTracking()
                            .Where(s => s.Id == sessionId)
                            .Select(s => new GameVault.Infrastructure.Services.AuthService.AuthSessionCacheState(s.IsRevoked, s.ExpiresAt))
                            .FirstOrDefaultAsync();
                    }, TimeSpan.FromMinutes(5));

                    if (sessionState is null || sessionState.IsRevoked || sessionState.ExpiresAt <= DateTime.UtcNow)
                    {
                        context.HttpContext.Items["AuthFailureCode"] = "AUTH_TOKEN_REVOKED";
                        context.Fail("AUTH_TOKEN_REVOKED");
                    }
                }
            },
            OnChallenge = async context =>
            {
                var failureCode = context.HttpContext.Items["AuthFailureCode"] as string;
                if (failureCode == "AUTH_INACTIVE")
                {
                    context.HandleResponse();
                    context.Response.StatusCode = StatusCodes.Status403Forbidden;
                    context.Response.ContentType = "application/json";
                    await context.Response.WriteAsJsonAsync(ApiResponse<object>.Fail("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa."));
                }
                else if (failureCode == "AUTH_EMAIL_NOT_VERIFIED")
                {
                    context.HandleResponse();
                    context.Response.StatusCode = StatusCodes.Status403Forbidden;
                    context.Response.ContentType = "application/json";
                    await context.Response.WriteAsJsonAsync(ApiResponse<object>.Fail("AUTH_EMAIL_NOT_VERIFIED", "Tài khoản chưa xác thực email."));
                }
                else if (failureCode == "AUTH_TOKEN_REVOKED")
                {
                    context.HandleResponse();
                    context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                    context.Response.ContentType = "application/json";
                    await context.Response.WriteAsJsonAsync(ApiResponse<object>.Fail("AUTH_TOKEN_REVOKED", "Phiên đăng nhập đã hết hạn hoặc đã đăng xuất."));
                }
            }
        };
    });
builder.Services.AddAuthorization();

builder.Services.AddCors(o => o.AddDefaultPolicy(p =>
{
    if (builder.Environment.IsDevelopment())
    {
        p.SetIsOriginAllowed(_ => true)
         .AllowAnyHeader()
         .AllowAnyMethod()
         .AllowCredentials();
    }
    else
    {
        p.WithOrigins((builder.Configuration["CORS:AllowedOrigins"] ?? "http://localhost:3000").Split(','))
         .AllowAnyHeader()
         .AllowAnyMethod();
    }
}));

builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownNetworks.Clear();
    options.KnownProxies.Clear();
});

builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.OnRejected = async (context, token) =>
    {
        context.HttpContext.Response.ContentType = "application/json";
        await context.HttpContext.Response.WriteAsJsonAsync(
            ApiResponse<object>.Fail("RATE_LIMIT_EXCEEDED", "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút."),
            cancellationToken: token);
    };

    static string GetClientOrUserPartition(HttpContext http)
        => http.User.Identity?.IsAuthenticated == true
            ? $"u:{http.User.FindFirstValue(ClaimTypes.NameIdentifier)}"
            : $"ip:{http.Connection.RemoteIpAddress?.ToString() ?? "anon"}";

    static string GetIpPartition(HttpContext http)
        => http.Connection.RemoteIpAddress?.ToString() ?? "anon";

    o.AddPolicy("ai", http => RateLimitPartition.GetFixedWindowLimiter(
        GetClientOrUserPartition(http),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));

    o.AddPolicy("auth", http => RateLimitPartition.GetFixedWindowLimiter(
        GetIpPartition(http),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 30, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));

    o.AddPolicy("auth-login", http => RateLimitPartition.GetFixedWindowLimiter(
        GetIpPartition(http),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));

    o.AddPolicy("email-otp", http => RateLimitPartition.GetFixedWindowLimiter(
        GetClientOrUserPartition(http),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 4, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));

    o.AddPolicy("orders-create", http => RateLimitPartition.GetFixedWindowLimiter(
        GetClientOrUserPartition(http),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));

    o.AddPolicy("installer-download", http => RateLimitPartition.GetFixedWindowLimiter(
        GetClientOrUserPartition(http),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
});

var app = builder.Build();
app.UseForwardedHeaders();

app.Use(async (context, next) =>
{
    var isNotification = context.Request.Path.StartsWithSegments("/api/v1/notifications");
    if (!isNotification)
    {
        Console.WriteLine($"\n\n==================== START REQUEST: {context.Request.Method} {context.Request.Path} [{DateTime.Now:HH:mm:ss}] ====================");
    }
    
    await next(context);
    
    if (!isNotification)
    {
        Console.WriteLine($"==================== END REQUEST: {context.Response.StatusCode} ({context.Request.Method} {context.Request.Path}) [{DateTime.Now:HH:mm:ss}] ====================\n\n");
    }
});

app.UseMiddleware<ExceptionMiddleware>();

var provider = new Microsoft.AspNetCore.StaticFiles.FileExtensionContentTypeProvider();
provider.Mappings[".wasm"] = "application/wasm";
provider.Mappings[".pck"] = "application/octet-stream";
provider.Mappings[".data"] = "application/octet-stream";
provider.Mappings[".pak"] = "application/octet-stream";
provider.Mappings[".mem"] = "application/octet-stream";
provider.Mappings[".bin"] = "application/octet-stream";
provider.Mappings[".unityweb"] = "application/octet-stream";
provider.Mappings[".br"] = "application/octet-stream";
provider.Mappings[".gz"] = "application/octet-stream";
provider.Mappings[".symbols.json"] = "application/json";
provider.Mappings[".mjs"] = "text/javascript";
provider.Mappings[".ogg"] = "audio/ogg";
provider.Mappings[".opus"] = "audio/opus";

app.Use(async (context, next) =>
{
    var pathVal = context.Request.Path.Value ?? string.Empty;
    if (!pathVal.StartsWith("/api/", StringComparison.OrdinalIgnoreCase) &&
        pathVal.Contains("/installer/", StringComparison.OrdinalIgnoreCase))
    {
        context.Response.StatusCode = StatusCodes.Status404NotFound;
        return;
    }
    await next();
});

app.UseStaticFiles(new StaticFileOptions
{
    ContentTypeProvider = provider,
    ServeUnknownFileTypes = true,
    DefaultContentType = "application/octet-stream",
    OnPrepareResponse = ctx =>
    {
        ctx.Context.Response.Headers["Access-Control-Allow-Origin"] = "*";
        ctx.Context.Response.Headers["Access-Control-Allow-Headers"] = "*";
        ctx.Context.Response.Headers["Access-Control-Allow-Methods"] = "*";
        ctx.Context.Response.Headers["Cross-Origin-Resource-Policy"] = "cross-origin";

        var reqPath = ctx.Context.Request.Path.Value ?? string.Empty;
        if (reqPath.Contains("/demo/", StringComparison.OrdinalIgnoreCase))
        {
            ctx.Context.Response.Headers["Cross-Origin-Opener-Policy"] = "same-origin";
            ctx.Context.Response.Headers["Cross-Origin-Embedder-Policy"] = "credentialless";
        }
    }
});

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseCors();
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();

using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    await GameVault.Infrastructure.DependencyInjection.SeedDatabaseAsync(db);
}
app.Run();

public class ExceptionMiddleware(RequestDelegate next, ILogger<ExceptionMiddleware> logger)
{
    public async Task InvokeAsync(HttpContext context)
    {
        try { await next(context); }
        catch (AppException ex)
        {
            context.Response.StatusCode = ex.StatusCode;
            context.Response.ContentType = "application/json";
            await context.Response.WriteAsJsonAsync(ApiResponse<object>.Fail(ex.Code, ex.Message));
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Unhandled exception");
            context.Response.StatusCode = 500;
            context.Response.ContentType = "application/json";
            await context.Response.WriteAsJsonAsync(ApiResponse<object>.Fail("INTERNAL_ERROR", "An unexpected error occurred"));
        }
    }
}

public record AuthUserCacheState(bool IsActive, bool IsEmailVerified, int TokenVersion);

public class HttpCurrentUserContext(IHttpContextAccessor accessor) : ICurrentUserContext
{
    public Guid? UserId
    {
        get
        {
            var val = accessor.HttpContext?.User.FindFirstValue(ClaimTypes.NameIdentifier);
            return Guid.TryParse(val, out var parsed) ? parsed : null;
        }
    }

    public string? Email => accessor.HttpContext?.User.FindFirstValue(ClaimTypes.Email);
    public string? IpAddress => accessor.HttpContext?.Connection.RemoteIpAddress?.ToString();
    public string ClientType => string.Equals(accessor.HttpContext?.Request.Headers["X-GameVault-Client"], "GameVault-Launcher", StringComparison.OrdinalIgnoreCase)
        ? "Launcher"
        : "Web";
}

/// <summary>
/// Ensures MySQL DATETIME(6) values (read with DateTimeKind.Unspecified) serialize with a trailing 'Z' UTC marker.
/// </summary>
public sealed class UtcDateTimeJsonConverter : System.Text.Json.Serialization.JsonConverter<DateTime>
{
    public override DateTime Read(ref System.Text.Json.Utf8JsonReader reader, Type typeToConvert, System.Text.Json.JsonSerializerOptions options)
    {
        var dt = reader.GetDateTime();
        return dt.Kind == DateTimeKind.Unspecified
            ? DateTime.SpecifyKind(dt, DateTimeKind.Utc)
            : dt.ToUniversalTime();
    }

    public override void Write(System.Text.Json.Utf8JsonWriter writer, DateTime value, System.Text.Json.JsonSerializerOptions options)
    {
        var utc = value.Kind == DateTimeKind.Unspecified
            ? DateTime.SpecifyKind(value, DateTimeKind.Utc)
            : value.ToUniversalTime();
        writer.WriteStringValue(utc.ToString("yyyy-MM-ddTHH:mm:ss.fffffffZ"));
    }
}
