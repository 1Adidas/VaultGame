using System.IO;
using System.IO.Compression;
using GameVault.Application.Interfaces;
using GameVault.Domain.Entities;
using GameVault.Domain.Enums;
using GameVault.Infrastructure.Persistence;
using GameVault.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace GameVault.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration config)
    {
        var conn = config.GetConnectionString("DefaultConnection") ?? throw new InvalidOperationException("Connection string not found");
        if (!conn.Contains("SslMode", StringComparison.OrdinalIgnoreCase) && !conn.Contains("SSL Mode", StringComparison.OrdinalIgnoreCase))
        {
            conn = conn.TrimEnd(';') + ";SslMode=None;";
        }

        services.AddDbContext<AppDbContext>(o =>
            o.UseMySql(conn, ServerVersion.AutoDetect(conn), mysqlOptions =>
                mysqlOptions.UseQuerySplittingBehavior(QuerySplittingBehavior.SplitQuery)));

        services.AddMemoryCache();
        services.AddSingleton<ICacheService, MemoryCacheService>();

        services.AddTransient<GroqClient>();
        services.AddScoped<IJwtTokenService, JwtTokenService>();
        services.AddScoped<IAuthService, AuthService>();
        services.AddScoped<IGameService, GameService>();
        services.AddScoped<IReviewService, ReviewService>();
        services.AddScoped<IWishlistService, WishlistService>();
        services.AddScoped<IOrderService, OrderService>();
        services.AddScoped<IPaymentService, PaymentService>();
        services.AddScoped<ILibraryService, LibraryService>();
        services.AddScoped<IAiService, AiService>();
        services.AddScoped<IAuditLogService, AuditLogService>();
        services.AddScoped<IAdminService, AdminService>();
        services.AddScoped<IGoogleDriveService, GoogleDriveService>();
        services.AddScoped<INotificationService, NotificationService>();
        services.AddSingleton<IEmailService, SmtpEmailService>();
        services.AddSingleton<SePaySimulatorService>();

        return services;
    }

    public static async Task SeedDatabaseAsync(AppDbContext db)
    {
        try
        {
            if (!await db.Database.CanConnectAsync()) return;

            var conn = db.Database.GetDbConnection();
            var alreadyOpen = conn.State == System.Data.ConnectionState.Open;
            if (!alreadyOpen) await conn.OpenAsync();

            // 1. Dynamic schema updates for columns
            await AddColumnIfNotExistsAsync(conn, "Games", "TitleEn", "VARCHAR(255) NULL");
            await AddColumnIfNotExistsAsync(conn, "Games", "DescriptionEn", "MEDIUMTEXT NULL");
            await AddColumnIfNotExistsAsync(conn, "Games", "ShortDescriptionEn", "VARCHAR(500) NULL");
            await AddColumnIfNotExistsAsync(conn, "Games", "TitleZh", "VARCHAR(255) NULL");
            await AddColumnIfNotExistsAsync(conn, "Games", "DescriptionZh", "MEDIUMTEXT NULL");
            await AddColumnIfNotExistsAsync(conn, "Games", "ShortDescriptionZh", "VARCHAR(500) NULL");
            await AddColumnIfNotExistsAsync(conn, "Reviews", "ParentId", "char(36) NULL");
            await AddColumnIfNotExistsAsync(conn, "GameImages", "Locale", "VARCHAR(10) NULL");
            await AddColumnIfNotExistsAsync(conn, "Users", "DateOfBirth", "DATE NULL");
            await AddColumnIfNotExistsAsync(conn, "Users", "IsLibraryPublic", "TINYINT(1) NOT NULL DEFAULT 0");
            await AddColumnIfNotExistsAsync(conn, "Users", "IsPurchaseHistoryPublic", "TINYINT(1) NOT NULL DEFAULT 0");
            await AddColumnIfNotExistsAsync(conn, "Orders", "CancelReason", "VARCHAR(500) NULL");
            await AddColumnIfNotExistsAsync(conn, "Orders", "AdminNote", "VARCHAR(1000) NULL");
            await AddColumnIfNotExistsAsync(conn, "Orders", "RefundMethod", "VARCHAR(100) NULL");
            await AddColumnIfNotExistsAsync(conn, "Orders", "RefundReference", "VARCHAR(150) NULL");
            await AddColumnIfNotExistsAsync(conn, "Orders", "RefundedAt", "DATETIME(6) NULL");
            await AddColumnIfNotExistsAsync(conn, "DemoPlayHistories", "PlayDurationSeconds", "INT NULL");
            await AddColumnIfNotExistsAsync(conn, "Users", "TokenVersion", "INT NOT NULL DEFAULT 1");
            await AddColumnIfNotExistsAsync(conn, "Games", "PurchaseCount", "INT NOT NULL DEFAULT 0");
            await AddColumnIfNotExistsAsync(conn, "Games", "FreeClaimCount", "INT NOT NULL DEFAULT 0");
            await AddColumnIfNotExistsAsync(conn, "Games", "IsDistributionRevoked", "TINYINT(1) NOT NULL DEFAULT 0");
            await AddColumnIfNotExistsAsync(conn, "Games", "RevokeReason", "VARCHAR(500) NULL");
            await AddColumnIfNotExistsAsync(conn, "UserGames", "Id", "CHAR(36) NULL");
            await AddColumnIfNotExistsAsync(conn, "UserGames", "IsHidden", "TINYINT(1) NOT NULL DEFAULT 0");

            try
            {
                using var fixUgIdCmd = conn.CreateCommand();
                fixUgIdCmd.CommandText = @"
                    UPDATE `UserGames` SET `Id` = UUID() WHERE `Id` IS NULL OR `Id` = '';
                    ALTER TABLE `UserGames` MODIFY COLUMN `Id` CHAR(36) NOT NULL;";
                await fixUgIdCmd.ExecuteNonQueryAsync();
            }
            catch (Exception ex) { Console.WriteLine($"Failed UserGames.Id backfill: {ex.Message}"); }

            try
            {
                using var idxCheck = conn.CreateCommand();
                idxCheck.CommandText = "SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'UserGames' AND INDEX_NAME = 'UQ_UserGames_Id';";
                if (Convert.ToInt32(await idxCheck.ExecuteScalarAsync()) == 0)
                {
                    using var addIdx = conn.CreateCommand();
                    addIdx.CommandText = "ALTER TABLE `UserGames` ADD UNIQUE INDEX `UQ_UserGames_Id` (`Id`);";
                    await addIdx.ExecuteNonQueryAsync();
                }
            }
            catch (Exception ex) { Console.WriteLine($"Failed adding UQ_UserGames_Id: {ex.Message}"); }

            // 2. Modify Reviews.Rating to TINYINT NULL
            using (var cmdRating = conn.CreateCommand())
            {
                cmdRating.CommandText = @"
                    SELECT IS_NULLABLE 
                    FROM INFORMATION_SCHEMA.COLUMNS 
                    WHERE TABLE_SCHEMA = DATABASE() 
                      AND TABLE_NAME = 'Reviews' 
                      AND COLUMN_NAME = 'Rating';";
                var isNullable = Convert.ToString(await cmdRating.ExecuteScalarAsync());
                if (!string.Equals(isNullable, "YES", StringComparison.OrdinalIgnoreCase))
                {
                    using var alterCmd = conn.CreateCommand();
                    alterCmd.CommandText = "ALTER TABLE `Reviews` MODIFY COLUMN `Rating` TINYINT NULL;";
                    await alterCmd.ExecuteNonQueryAsync();
                }
            }

            // 3. Add constraint CHK_Reviews_Rating if it doesn't exist
            using (var cmdConstraint = conn.CreateCommand())
            {
                cmdConstraint.CommandText = @"
                    SELECT COUNT(*) 
                    FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS 
                    WHERE CONSTRAINT_SCHEMA = DATABASE() 
                      AND TABLE_NAME = 'Reviews' 
                      AND CONSTRAINT_NAME = 'CHK_Reviews_Rating';";
                var constraintCount = Convert.ToInt32(await cmdConstraint.ExecuteScalarAsync());
                if (constraintCount == 0)
                {
                    using var alterCmd = conn.CreateCommand();
                    alterCmd.CommandText = "ALTER TABLE `Reviews` ADD CONSTRAINT `CHK_Reviews_Rating` CHECK (Rating IS NULL OR (Rating >= 1 AND Rating <= 5));";
                    await alterCmd.ExecuteNonQueryAsync();
                }
            }

            // 3.1. Recreate CHK_Orders_Status to allow new statuses
            try
            {
                using var dropCmd = conn.CreateCommand();
                dropCmd.CommandText = "ALTER TABLE `Orders` DROP CHECK `CHK_Orders_Status`;";
                await dropCmd.ExecuteNonQueryAsync();
            }
            catch {}

            try
            {
                using var alterCmd = conn.CreateCommand();
                alterCmd.CommandText = "ALTER TABLE `Orders` ADD CONSTRAINT `CHK_Orders_Status` CHECK (Status IN ('Pending', 'Paid', 'Failed', 'Cancelled', 'Expired', 'Refunded', 'CancellationPending', 'CancellationApproved'));";
                await alterCmd.ExecuteNonQueryAsync();
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Failed updating CHK_Orders_Status: {ex.Message}");
            }

            // 3.2. Recreate CHK_Notifications_Type to allow new notification types
            try
            {
                using var dropCmd = conn.CreateCommand();
                dropCmd.CommandText = "ALTER TABLE `Notifications` DROP CHECK `CHK_Notifications_Type`;";
                await dropCmd.ExecuteNonQueryAsync();
            }
            catch {}

            try
            {
                using var alterCmd = conn.CreateCommand();
                alterCmd.CommandText = "ALTER TABLE `Notifications` ADD CONSTRAINT `CHK_Notifications_Type` CHECK (Type IN ('OrderPaid', 'PaymentFailed', 'ReviewApproved', 'System', 'Promo', 'CancellationRequest', 'CancellationApproved', 'LatePayment', 'RefundCompleted'));";
                await alterCmd.ExecuteNonQueryAsync();
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Failed updating CHK_Notifications_Type: {ex.Message}");
            }

            // 3.3. Recreate CHK_Payments_Status to ensure Expired & Refunded are allowed
            try
            {
                using var dropCmd = conn.CreateCommand();
                dropCmd.CommandText = "ALTER TABLE `Payments` DROP CHECK `CHK_Payments_Status`;";
                await dropCmd.ExecuteNonQueryAsync();
            }
            catch {}

            try
            {
                using var alterCmd = conn.CreateCommand();
                alterCmd.CommandText = "ALTER TABLE `Payments` ADD CONSTRAINT `CHK_Payments_Status` CHECK (Status IN ('Pending', 'Success', 'Failed', 'Expired', 'Refunded'));";
                await alterCmd.ExecuteNonQueryAsync();
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Failed updating CHK_Payments_Status: {ex.Message}");
            }

            // 4. Drop unique constraint UQ_Reviews_UserId_GameId if it exists
            using (var cmdIndex = conn.CreateCommand())
            {
                cmdIndex.CommandText = @"
                    SELECT COUNT(*) 
                    FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS 
                    WHERE CONSTRAINT_SCHEMA = DATABASE() 
                      AND TABLE_NAME = 'Reviews' 
                      AND CONSTRAINT_NAME = 'UQ_Reviews_UserId_GameId';";
                var indexCount = Convert.ToInt32(await cmdIndex.ExecuteScalarAsync());
                if (indexCount > 0)
                {
                    using var dropCmd = conn.CreateCommand();
                    dropCmd.CommandText = "ALTER TABLE `Reviews` DROP INDEX `UQ_Reviews_UserId_GameId`;";
                    await dropCmd.ExecuteNonQueryAsync();
                }
            }

            // 5. Create non-unique index IX_Reviews_UserId_GameId if it doesn't exist
            using (var cmdIndex2 = conn.CreateCommand())
            {
                cmdIndex2.CommandText = @"
                    SELECT COUNT(*) 
                    FROM INFORMATION_SCHEMA.STATISTICS 
                    WHERE TABLE_SCHEMA = DATABASE() 
                      AND TABLE_NAME = 'Reviews' 
                      AND INDEX_NAME = 'IX_Reviews_UserId_GameId';";
                var indexCount2 = Convert.ToInt32(await cmdIndex2.ExecuteScalarAsync());
                if (indexCount2 == 0)
                {
                    using var createCmd = conn.CreateCommand();
                    createCmd.CommandText = "ALTER TABLE `Reviews` ADD INDEX `IX_Reviews_UserId_GameId` (`UserId`, `GameId`);";
                    await createCmd.ExecuteNonQueryAsync();
                }
            }

            // 6. Create GameCategories table if it doesn't exist
            using (var cmdTable = conn.CreateCommand())
            {
                cmdTable.CommandText = @"
                    SELECT COUNT(*) 
                    FROM INFORMATION_SCHEMA.TABLES 
                    WHERE TABLE_SCHEMA = DATABASE() 
                      AND TABLE_NAME = 'GameCategories';";
                var tableCount = Convert.ToInt32(await cmdTable.ExecuteScalarAsync());
                if (tableCount == 0)
                {
                    using var createCmd = conn.CreateCommand();
                    createCmd.CommandText = @"
                        CREATE TABLE `GameCategories` (
                          `GameId` CHAR(36) NOT NULL,
                          `CategoryId` CHAR(36) NOT NULL,
                          PRIMARY KEY (`GameId`, `CategoryId`),
                          KEY `IX_GameCategories_CategoryId` (`CategoryId`),
                          CONSTRAINT `FK_GameCategories_Games_GameId` FOREIGN KEY (`GameId`) REFERENCES `Games` (`Id`) ON DELETE CASCADE ON UPDATE CASCADE,
                          CONSTRAINT `FK_GameCategories_Categories_CategoryId` FOREIGN KEY (`CategoryId`) REFERENCES `Categories` (`Id`) ON DELETE CASCADE ON UPDATE CASCADE
                        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;";
                    await createCmd.ExecuteNonQueryAsync();
                }
            }

            // 7. Migrate existing categories data
            using (var cmdData = conn.CreateCommand())
            {
                cmdData.CommandText = "SELECT COUNT(*) FROM `GameCategories`;";
                var count = Convert.ToInt32(await cmdData.ExecuteScalarAsync());
                if (count == 0)
                {
                    using var migrateCmd = conn.CreateCommand();
                    migrateCmd.CommandText = "INSERT INTO `GameCategories` (`GameId`, `CategoryId`) SELECT `Id`, `CategoryId` FROM `Games` WHERE `CategoryId` IS NOT NULL;";
                    await migrateCmd.ExecuteNonQueryAsync();
                }
            }

            // 8. Drop constraint FK_Games_Categories_CategoryId if exists
            using (var cmdFK = conn.CreateCommand())
            {
                cmdFK.CommandText = @"
                    SELECT COUNT(*) 
                    FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE 
                    WHERE TABLE_SCHEMA = DATABASE() 
                      AND TABLE_NAME = 'Games' 
                      AND CONSTRAINT_NAME = 'FK_Games_Categories_CategoryId';";
                var fkExists = Convert.ToInt32(await cmdFK.ExecuteScalarAsync());
                if (fkExists > 0)
                {
                    using var dropCmd = conn.CreateCommand();
                    dropCmd.CommandText = "ALTER TABLE `Games` DROP FOREIGN KEY `FK_Games_Categories_CategoryId`;";
                    await dropCmd.ExecuteNonQueryAsync();
                }
            }

            // 9. Make CategoryId column nullable in Games table
            using (var cmdColumn = conn.CreateCommand())
            {
                cmdColumn.CommandText = @"
                    SELECT IS_NULLABLE 
                    FROM INFORMATION_SCHEMA.COLUMNS 
                    WHERE TABLE_SCHEMA = DATABASE() 
                      AND TABLE_NAME = 'Games' 
                      AND COLUMN_NAME = 'CategoryId';";
                var isNullable = Convert.ToString(await cmdColumn.ExecuteScalarAsync());
                if (string.Equals(isNullable, "NO", StringComparison.OrdinalIgnoreCase))
                {
                    using var alterCmd = conn.CreateCommand();
                    alterCmd.CommandText = "ALTER TABLE `Games` MODIFY COLUMN `CategoryId` CHAR(36) NULL;";
                    await alterCmd.ExecuteNonQueryAsync();
                }
            }

            // 10. Create DemoPlayHistories table if it doesn't exist
            using (var cmdTable = conn.CreateCommand())
            {
                cmdTable.CommandText = @"
                    SELECT COUNT(*) 
                    FROM INFORMATION_SCHEMA.TABLES 
                    WHERE TABLE_SCHEMA = DATABASE() 
                      AND TABLE_NAME = 'DemoPlayHistories';";
                var tableCount = Convert.ToInt32(await cmdTable.ExecuteScalarAsync());
                if (tableCount == 0)
                {
                    using var createCmd = conn.CreateCommand();
                    createCmd.CommandText = @"
                        CREATE TABLE `DemoPlayHistories` (
                          `Id` CHAR(36) NOT NULL,
                          `GameId` CHAR(36) NOT NULL,
                          `UserId` CHAR(36) NULL,
                          `PlayedAt` DATETIME(6) NOT NULL,
                          `PlayDurationSeconds` INT NULL,
                          PRIMARY KEY (`Id`),
                          KEY `IX_DemoPlayHistories_GameId` (`GameId`),
                          KEY `IX_DemoPlayHistories_UserId` (`UserId`),
                          CONSTRAINT `FK_DemoPlayHistories_Games_GameId` FOREIGN KEY (`GameId`) REFERENCES `Games` (`Id`) ON DELETE CASCADE ON UPDATE CASCADE,
                          CONSTRAINT `FK_DemoPlayHistories_Users_UserId` FOREIGN KEY (`UserId`) REFERENCES `Users` (`Id`) ON DELETE SET NULL ON UPDATE CASCADE
                        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;";
                    await createCmd.ExecuteNonQueryAsync();
                }
            }

            // 11. Create AuthVerificationTokens table
            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = @"
                    CREATE TABLE IF NOT EXISTS `AuthVerificationTokens` (
                      `Id` CHAR(36) NOT NULL,
                      `Email` VARCHAR(255) NOT NULL,
                      `Purpose` VARCHAR(50) NOT NULL,
                      `CodeHash` VARCHAR(255) NOT NULL,
                      `ExpiresAt` DATETIME(6) NOT NULL,
                      `FailedAttempts` INT NOT NULL DEFAULT 0,
                      `MaxAttempts` INT NOT NULL DEFAULT 5,
                      `IsUsed` TINYINT(1) NOT NULL DEFAULT 0,
                      `CreatedAt` DATETIME(6) NOT NULL,
                      PRIMARY KEY (`Id`),
                      KEY `IX_AuthVerificationTokens_Email_Purpose` (`Email`, `Purpose`)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;";
                await cmd.ExecuteNonQueryAsync();
            }

            // 12. Create LatePaymentTransactions table
            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = @"
                    CREATE TABLE IF NOT EXISTS `LatePaymentTransactions` (
                      `Id` CHAR(36) NOT NULL,
                      `OrderId` CHAR(36) NOT NULL,
                      `PaymentId` CHAR(36) NULL,
                      `TransactionId` VARCHAR(255) NOT NULL,
                      `Amount` DECIMAL(18,2) NOT NULL,
                      `OrderAmount` DECIMAL(18,2) NOT NULL,
                      `ProviderPaidAt` DATETIME(6) NOT NULL,
                      `ReceivedAt` DATETIME(6) NOT NULL,
                      `Status` VARCHAR(50) NOT NULL,
                      `Reason` VARCHAR(500) NOT NULL,
                      `RawPayload` LONGTEXT NULL,
                      `ReviewedByAdminId` CHAR(36) NULL,
                      `ReviewedAt` DATETIME(6) NULL,
                      `AdminNote` VARCHAR(1000) NULL,
                      PRIMARY KEY (`Id`),
                      KEY `IX_LatePaymentTransactions_TransactionId` (`TransactionId`),
                      KEY `IX_LatePaymentTransactions_OrderId_Status` (`OrderId`, `Status`),
                      CONSTRAINT `FK_LatePaymentTransactions_Orders_OrderId` FOREIGN KEY (`OrderId`) REFERENCES `Orders` (`Id`) ON DELETE CASCADE,
                      CONSTRAINT `FK_LatePaymentTransactions_Payments_PaymentId` FOREIGN KEY (`PaymentId`) REFERENCES `Payments` (`Id`) ON DELETE SET NULL
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;";
                await cmd.ExecuteNonQueryAsync();
            }

            // 13. Create OrderCancellationRequests table
            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = @"
                    CREATE TABLE IF NOT EXISTS `OrderCancellationRequests` (
                      `Id` CHAR(36) NOT NULL,
                      `OrderId` CHAR(36) NOT NULL,
                      `UserId` CHAR(36) NOT NULL,
                      `Reason` VARCHAR(1000) NOT NULL,
                      `Status` VARCHAR(50) NOT NULL,
                      `AdminNote` VARCHAR(1000) NULL,
                      `RefundMethod` VARCHAR(100) NULL,
                      `RefundReference` VARCHAR(150) NULL,
                      `ReviewedByAdminId` CHAR(36) NULL,
                      `ReviewedAt` DATETIME(6) NULL,
                      `RefundedByAdminId` CHAR(36) NULL,
                      `RefundedAt` DATETIME(6) NULL,
                      `CreatedAt` DATETIME(6) NOT NULL,
                      PRIMARY KEY (`Id`),
                      KEY `IX_OrderCancellationRequests_OrderId_Status` (`OrderId`, `Status`),
                      CONSTRAINT `FK_OrderCancellationRequests_Orders_OrderId` FOREIGN KEY (`OrderId`) REFERENCES `Orders` (`Id`) ON DELETE CASCADE,
                      CONSTRAINT `FK_OrderCancellationRequests_Users_UserId` FOREIGN KEY (`UserId`) REFERENCES `Users` (`Id`) ON DELETE CASCADE
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;";
                await cmd.ExecuteNonQueryAsync();
            }

            await AddColumnIfNotExistsAsync(conn, "OrderCancellationRequests", "RefundBankName", "VARCHAR(120) NULL");
            await AddColumnIfNotExistsAsync(conn, "OrderCancellationRequests", "RefundAccountNumber", "VARCHAR(60) NULL");
            await AddColumnIfNotExistsAsync(conn, "OrderCancellationRequests", "RefundAccountHolder", "VARCHAR(150) NULL");
            await AddColumnIfNotExistsAsync(conn, "OrderCancellationRequests", "EvidenceImageUrl", "VARCHAR(500) NULL");
            await AddColumnIfNotExistsAsync(conn, "OrderCancellationRequests", "RefundReceiptImageUrl", "VARCHAR(500) NULL");
            await AddColumnIfNotExistsAsync(conn, "OrderCancellationRequests", "Source", "VARCHAR(40) NOT NULL DEFAULT 'Customer'");
            await AddColumnIfNotExistsAsync(conn, "OrderCancellationRequests", "GameId", "CHAR(36) NULL");
            await AddColumnIfNotExistsAsync(conn, "OrderCancellationRequests", "RefundAmount", "DECIMAL(18,2) NULL");
            await AddColumnIfNotExistsAsync(conn, "Orders", "RefundReceiptImageUrl", "VARCHAR(500) NULL");
            using (var idxCmd = conn.CreateCommand())
            {
                idxCmd.CommandText = @"
                    SELECT COUNT(*) FROM information_schema.STATISTICS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'OrderCancellationRequests' AND INDEX_NAME = 'UX_OrderCancellationRequests_OrderId_GameId';";
                var exists = Convert.ToInt32(await idxCmd.ExecuteScalarAsync()) > 0;
                if (!exists)
                {
                    using var addIdx = conn.CreateCommand();
                    addIdx.CommandText = "CREATE UNIQUE INDEX `UX_OrderCancellationRequests_OrderId_GameId` ON `OrderCancellationRequests` (`OrderId`, `GameId`);";
                    try { await addIdx.ExecuteNonQueryAsync(); } catch { }
                }
            }

            // 14. Create DownloadHistories table
            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = @"
                    CREATE TABLE IF NOT EXISTS `DownloadHistories` (
                      `Id` CHAR(36) NOT NULL,
                      `RequestId` CHAR(36) NOT NULL,
                      `UserId` CHAR(36) NOT NULL,
                      `GameId` CHAR(36) NOT NULL,
                      `UserGameId` CHAR(36) NULL,
                      `DownloadedAt` DATETIME(6) NOT NULL,
                      `CompletedAt` DATETIME(6) NULL,
                      `DownloadStatus` VARCHAR(50) NOT NULL,
                      PRIMARY KEY (`Id`),
                      UNIQUE KEY `UQ_DownloadHistories_RequestId` (`RequestId`),
                      KEY `IX_DownloadHistories_GameId_DownloadedAt` (`GameId`, `DownloadedAt`),
                      KEY `IX_DownloadHistories_UserId_GameId` (`UserId`, `GameId`),
                      CONSTRAINT `FK_DownloadHistories_Users_UserId` FOREIGN KEY (`UserId`) REFERENCES `Users` (`Id`) ON DELETE CASCADE,
                      CONSTRAINT `FK_DownloadHistories_Games_GameId` FOREIGN KEY (`GameId`) REFERENCES `Games` (`Id`) ON DELETE CASCADE
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;";
                await cmd.ExecuteNonQueryAsync();
            }

            // 15. Create AdminAuditLogs table
            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = @"
                    CREATE TABLE IF NOT EXISTS `AdminAuditLogs` (
                      `Id` CHAR(36) NOT NULL,
                      `AdminUserId` CHAR(36) NULL,
                      `AdminEmail` VARCHAR(255) NOT NULL,
                      `Action` VARCHAR(100) NOT NULL,
                      `TargetEntityType` VARCHAR(100) NOT NULL,
                      `TargetEntityId` VARCHAR(255) NULL,
                      `Details` LONGTEXT NULL,
                      `IpAddress` VARCHAR(100) NULL,
                      `CreatedAt` DATETIME(6) NOT NULL,
                      PRIMARY KEY (`Id`),
                      KEY `IX_AdminAuditLogs_CreatedAt` (`CreatedAt`)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;";
                await cmd.ExecuteNonQueryAsync();
            }

            // 15b. Create UserSessions table for isolated multi-device sessions (Web vs Launcher)
            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = @"
                    CREATE TABLE IF NOT EXISTS `UserSessions` (
                      `Id` CHAR(36) NOT NULL,
                      `UserId` CHAR(36) NOT NULL,
                      `ClientType` VARCHAR(40) NOT NULL DEFAULT 'Web',
                      `RefreshTokenHash` VARCHAR(255) NOT NULL,
                      `ExpiresAt` DATETIME(6) NOT NULL,
                      `IsRevoked` TINYINT(1) NOT NULL DEFAULT 0,
                      `CreatedAt` DATETIME(6) NOT NULL,
                      `LastUsedAt` DATETIME(6) NOT NULL,
                      PRIMARY KEY (`Id`),
                      UNIQUE KEY `UQ_UserSessions_RefreshTokenHash` (`RefreshTokenHash`),
                      KEY `IX_UserSessions_UserId_IsRevoked` (`UserId`, `IsRevoked`),
                      CONSTRAINT `FK_UserSessions_Users_UserId` FOREIGN KEY (`UserId`) REFERENCES `Users` (`Id`) ON DELETE CASCADE
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;";
                await cmd.ExecuteNonQueryAsync();
            }

            // 16. Backfill OrderCancellationRequests for legacy orders
            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = @"
                    INSERT INTO `OrderCancellationRequests` (`Id`, `OrderId`, `UserId`, `Reason`, `Status`, `AdminNote`, `RefundMethod`, `RefundReference`, `ReviewedAt`, `RefundedAt`, `CreatedAt`)
                    SELECT UUID(), o.`Id`, o.`UserId`, COALESCE(NULLIF(o.`CancelReason`, ''), 'Legacy cancellation request'),
                           CASE
                             WHEN o.`Status` = 'CancellationPending' THEN 'Pending'
                             WHEN o.`Status` = 'CancellationApproved' THEN 'Approved'
                             ELSE 'Refunded'
                           END,
                           o.`AdminNote`, o.`RefundMethod`, o.`RefundReference`,
                           CASE WHEN o.`Status` IN ('CancellationApproved', 'Refunded') THEN COALESCE(o.`CompletedAt`, o.`CreatedAt`) ELSE NULL END,
                           o.`RefundedAt`, o.`CreatedAt`
                    FROM `Orders` o
                    WHERE o.`Status` IN ('CancellationPending', 'CancellationApproved', 'Refunded')
                      AND NOT EXISTS (SELECT 1 FROM `OrderCancellationRequests` r WHERE r.`OrderId` = o.`Id`);";
                await cmd.ExecuteNonQueryAsync();
            }

            // 17. Backfill PurchaseCount and FreeClaimCount once if still 0
            using (var cmdCheck = conn.CreateCommand())
            {
                cmdCheck.CommandText = "SELECT COUNT(*) FROM `Games` WHERE `PurchaseCount` > 0 OR `FreeClaimCount` > 0;";
                if (Convert.ToInt32(await cmdCheck.ExecuteScalarAsync()) == 0)
                {
                    using var cmdBackfill = conn.CreateCommand();
                    cmdBackfill.CommandText = @"
                        UPDATE `Games` g
                        SET
                          g.`PurchaseCount` = COALESCE((
                            SELECT COUNT(*)
                            FROM `OrderItems` oi
                            INNER JOIN `Orders` o ON o.`Id` = oi.`OrderId`
                            WHERE oi.`GameId` = g.`Id`
                              AND oi.`LineTotal` > 0
                              AND o.`Status` IN ('Paid', 'CancellationPending', 'CancellationApproved', 'Refunded')
                          ), 0),
                          g.`FreeClaimCount` = COALESCE((
                            SELECT COUNT(*)
                            FROM `OrderItems` oi
                            INNER JOIN `Orders` o ON o.`Id` = oi.`OrderId`
                            WHERE oi.`GameId` = g.`Id`
                              AND oi.`LineTotal` = 0
                              AND o.`Status` = 'Paid'
                          ), 0);";
                    await cmdBackfill.ExecuteNonQueryAsync();
                }
            }

            // 18. Migrate local installers out of wwwroot/uploads into PrivateStorage
            try
            {
                var uploadsRoot = GoogleDriveService.ResolveLocalUploadsRoot();
                var privateRoot = GoogleDriveService.ResolvePrivateStorageRoot();
                var gamesUploadsDir = Path.Combine(uploadsRoot, "games");
                if (Directory.Exists(gamesUploadsDir))
                {
                    foreach (var gameDir in Directory.GetDirectories(gamesUploadsDir))
                    {
                        var installerDir = Path.Combine(gameDir, "installer");
                        if (!Directory.Exists(installerDir)) continue;
                        var slug = Path.GetFileName(gameDir);
                        var targetDir = Path.Combine(privateRoot, "games", slug, "installer");
                        Directory.CreateDirectory(targetDir);

                        foreach (var srcFile in Directory.GetFiles(installerDir))
                        {
                            var destFile = Path.Combine(targetDir, Path.GetFileName(srcFile));
                            if (!System.IO.File.Exists(destFile))
                                System.IO.File.Move(srcFile, destFile);
                            else
                                System.IO.File.Delete(srcFile);
                        }

                        try
                        {
                            if (!Directory.EnumerateFileSystemEntries(installerDir).Any())
                                Directory.Delete(installerDir);
                        }
                        catch { }
                    }
                }

                using var updateUrls = conn.CreateCommand();
                updateUrls.CommandText = @"
                    UPDATE `GameFiles`
                    SET `DownloadUrl` = CONCAT('private://', SUBSTRING(`DownloadUrl`, 10))
                    WHERE `DownloadUrl` LIKE '/uploads/%';";
                await updateUrls.ExecuteNonQueryAsync();
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Failed migrating local installers to PrivateStorage: {ex.Message}");
            }

            if (!alreadyOpen) await conn.CloseAsync();
        }
        catch (Exception ex)
        {
            Console.WriteLine($"DB Migration failed: {ex.Message}");
        }

        var customerRole = await db.Roles.FirstOrDefaultAsync(r => r.Name == RoleNames.Customer);
        var adminRole = await db.Roles.FirstOrDefaultAsync(r => r.Name == RoleNames.Admin);

        if (customerRole == null)
        {
            customerRole = new Role { Name = RoleNames.Customer, Description = "Customer" };
            db.Roles.Add(customerRole);
        }
        if (adminRole == null)
        {
            adminRole = new Role { Name = RoleNames.Admin, Description = "Administrator" };
            db.Roles.Add(adminRole);
        }
        await db.SaveChangesAsync();

        var adminUser = await db.Users.Include(u => u.UserRoles).ThenInclude(ur => ur.Role).FirstOrDefaultAsync(u => u.Email == "admin@gamevault.com");
        if (adminUser == null)
        {
            adminUser = new User
            {
                Email = "admin@gamevault.com",
                FullName = "Admin",
                PasswordHash = BCrypt.Net.BCrypt.HashPassword("password"),
                IsEmailVerified = true
            };
            adminUser.UserRoles.Add(new UserRole { Role = adminRole });
            db.Users.Add(adminUser);
            await db.SaveChangesAsync();
        }
        else if (!adminUser.UserRoles.Any(ur => ur.Role.Name == RoleNames.Admin))
        {
            adminUser.UserRoles.Add(new UserRole { Role = adminRole });
            await db.SaveChangesAsync();
        }

        // Seed categories if not present
        if (!await db.Categories.AnyAsync())
        {
            var categories = new[]
            {
                new Category { Name = "ACTION",     Slug = "action",     SortOrder = 1, IsActive = true },
                new Category { Name = "RPG",        Slug = "rpg",        SortOrder = 2, IsActive = true },
                new Category { Name = "INDIE",      Slug = "indie",      SortOrder = 3, IsActive = true },
                new Category { Name = "KIDS",       Slug = "kids",       SortOrder = 4, IsActive = true },
                new Category { Name = "SIMULATION", Slug = "simulation", SortOrder = 5, IsActive = true },
            };
            db.Categories.AddRange(categories);
            await db.SaveChangesAsync();
        }

        // Seed tags if not present or missing
        var defaultTags = new List<Tag>
        {
            new() { Name = "Action",     Slug = "action"     },
            new() { Name = "RPG",        Slug = "rpg"        },
            new() { Name = "Indie",      Slug = "indie"      },
            new() { Name = "Kids",       Slug = "kids"       },
            new() { Name = "Simulation", Slug = "simulation" },
            new() { Name = "Top down",   Slug = "top-down"   },
            new() { Name = "Pixel 2D",   Slug = "pixel-2d"   },
            new() { Name = "Pixel",      Slug = "pixel"      },
            new() { Name = "2D",         Slug = "2d"         },
            new() { Name = "Multiplayer",Slug = "multiplayer"},
            new() { Name = "Single-player",Slug = "single-player"},
            new() { Name = "Co-op",      Slug = "co-op"      }
        };

        foreach (var tag in defaultTags)
        {
            if (!await db.Tags.AnyAsync(t => t.Slug == tag.Slug))
            {
                db.Tags.Add(tag);
            }
        }
        await db.SaveChangesAsync();

        // Self-heal/merge duplicate tags: Singleplayer -> single-player
        var duplicateTag = await db.Tags.FirstOrDefaultAsync(t => t.Slug == "singleplayer");
        var targetTag = await db.Tags.FirstOrDefaultAsync(t => t.Slug == "single-player");
        if (duplicateTag != null && targetTag != null)
        {
            var duplicateGameTags = await db.GameTags.Where(gt => gt.TagId == duplicateTag.Id).ToListAsync();
            foreach (var gt in duplicateGameTags)
            {
                var exists = await db.GameTags.AnyAsync(g => g.GameId == gt.GameId && g.TagId == targetTag.Id);
                if (!exists)
                {
                    db.GameTags.Add(new GameTag { GameId = gt.GameId, TagId = targetTag.Id });
                }
            }
            db.GameTags.RemoveRange(duplicateGameTags);
            db.Tags.Remove(duplicateTag);
            await db.SaveChangesAsync();
        }

        // 11. Self-healing for Unity/WebGL Demos: Auto-extract demo zip files if target entry HTML is missing
        try
        {
            var uploadsRoot = GoogleDriveService.ResolveLocalUploadsRoot();
            var wwwrootRoot = Directory.GetParent(uploadsRoot)?.FullName ?? Directory.GetCurrentDirectory();
            var demos = await db.UnityDemos.ToListAsync();
            foreach (var d in demos)
            {
                if (string.IsNullOrEmpty(d.BuildUrl) || !d.BuildUrl.StartsWith("/uploads/", StringComparison.OrdinalIgnoreCase))
                    continue;

                var targetEntryPath = Path.Combine(wwwrootRoot, d.BuildUrl.TrimStart('/').Replace('/', Path.DirectorySeparatorChar));
                if (System.IO.File.Exists(targetEntryPath))
                    continue;

                var candidateFolders = new List<string>();
                var urlParts = d.BuildUrl.Split('/', StringSplitOptions.RemoveEmptyEntries);
                if (urlParts.Length >= 3 &&
                    urlParts[0].Equals("uploads", StringComparison.OrdinalIgnoreCase) &&
                    urlParts[1].Equals("games", StringComparison.OrdinalIgnoreCase))
                {
                    candidateFolders.Add(urlParts[2]);
                }
                candidateFolders.Add(d.GameId.ToString());

                foreach (var folder in candidateFolders.Distinct(StringComparer.OrdinalIgnoreCase))
                {
                    var demoDir = Path.Combine(uploadsRoot, "games", folder, "demo");
                    if (!Directory.Exists(demoDir)) continue;

                    var zipFiles = Directory.GetFiles(demoDir, "*.zip");
                    if (zipFiles.Length > 0)
                    {
                        var extractDir = Path.Combine(demoDir, "extracted");
                        Console.WriteLine($"Auto-extracting demo zip for Game {d.GameId}: {zipFiles[0]}");
                        if (Directory.Exists(extractDir))
                        {
                            try { Directory.Delete(extractDir, true); } catch {}
                        }
                        Directory.CreateDirectory(extractDir);

                        ZipFile.ExtractToDirectory(zipFiles[0], extractDir, overwriteFiles: true);
                        Console.WriteLine($"Successfully extracted demo zip for Game {d.GameId}");
                        break;
                    }
                }
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"Failed to auto-extract missing Unity demos: {ex.Message}");
        }

        // 12. Self-healing for broken Survival On Earth Google Drive cover ID -> working Google Drive asset
        try
        {
            const string brokenDriveId = "15-LtsMOw1VsgKmnYf6LJYExiqG0-atqU";
            const string activeDriveId = "11WqvkpRPQzoenhcer-akXZT8Ec_76q71";
            var brokenImages = await db.GameImages
                .Where(i => i.GoogleDriveFileId == brokenDriveId
                    || i.Url.Contains(brokenDriveId)
                    || i.Url == "/uploads/games/survival-on-earth/image/SurvivalOnEarth.png")
                .ToListAsync();
            if (brokenImages.Any())
            {
                foreach (var img in brokenImages)
                {
                    img.GoogleDriveFileId = activeDriveId;
                    img.Url = $"https://drive.google.com/thumbnail?sz=w1000&id={activeDriveId}";
                }
                await db.SaveChangesAsync();
                Console.WriteLine("-> Restored Survival On Earth cover image URL on Google Drive.");
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"Failed self-healing Survival On Earth Google Drive cover: {ex.Message}");
        }

        // Clean up mock assets we previously seeded
        try
        {
            var mockVideos = await db.GameVideos.Where(v => v.Title.EndsWith("Official Trailer") && v.GoogleDriveFileId != null).ToListAsync();
            if (mockVideos.Any()) db.GameVideos.RemoveRange(mockVideos);

            var mockFiles = await db.GameFiles.Where(f => f.FileName.EndsWith("-installer.zip") && f.GoogleDriveFileId != null).ToListAsync();
            if (mockFiles.Any()) db.GameFiles.RemoveRange(mockFiles);

            var mockDemos = await db.UnityDemos.Where(d => d.SceneName == "SampleScene" && d.BuildUrl.Contains("extracted")).ToListAsync();
            if (mockDemos.Any()) db.UnityDemos.RemoveRange(mockDemos);

            await db.SaveChangesAsync();
            Console.WriteLine("-> Mock assets cleaned up successfully.");
        }
        catch (Exception ex)
        {
            Console.WriteLine($"Failed to cleanup mock assets: {ex.Message}");
        }

        // Auto-translate any games that have missing English or Chinese descriptions
        try
        {
            var gamesToTranslate = await db.Games
                .Where(g => string.IsNullOrEmpty(g.DescriptionZh) || string.IsNullOrEmpty(g.DescriptionEn) || (string.IsNullOrEmpty(g.ShortDescriptionZh) && !string.IsNullOrEmpty(g.ShortDescription)))
                .ToListAsync();

            if (gamesToTranslate.Any())
            {
                Console.WriteLine($"[Translation Seeding] Translating {gamesToTranslate.Count} games missing multilingual descriptions...");
                foreach (var g in gamesToTranslate)
                {
                    if (string.IsNullOrWhiteSpace(g.TitleEn)) g.TitleEn = g.Title;
                    if (string.IsNullOrWhiteSpace(g.TitleZh)) g.TitleZh = g.Title;

                    if (!string.IsNullOrWhiteSpace(g.Description))
                    {
                        if (string.IsNullOrWhiteSpace(g.DescriptionEn))
                            g.DescriptionEn = await AdminService.TranslateTextAsync(g.Description, "en", "vi");
                        if (string.IsNullOrWhiteSpace(g.DescriptionZh))
                            g.DescriptionZh = await AdminService.TranslateTextAsync(g.Description, "zh-CN", "vi");
                    }

                    if (!string.IsNullOrWhiteSpace(g.ShortDescription))
                    {
                        if (string.IsNullOrWhiteSpace(g.ShortDescriptionEn))
                            g.ShortDescriptionEn = await AdminService.TranslateTextAsync(g.ShortDescription, "en", "vi");
                        if (string.IsNullOrWhiteSpace(g.ShortDescriptionZh))
                            g.ShortDescriptionZh = await AdminService.TranslateTextAsync(g.ShortDescription, "zh-CN", "vi");
                    }
                    else if (!string.IsNullOrWhiteSpace(g.Description))
                    {
                        var shortText = g.Description.Length > 100 ? g.Description.Substring(0, 100) + "..." : g.Description;
                        if (string.IsNullOrWhiteSpace(g.ShortDescription)) g.ShortDescription = shortText;
                        if (string.IsNullOrWhiteSpace(g.ShortDescriptionEn))
                            g.ShortDescriptionEn = await AdminService.TranslateTextAsync(shortText, "en", "vi");
                        if (string.IsNullOrWhiteSpace(g.ShortDescriptionZh))
                            g.ShortDescriptionZh = await AdminService.TranslateTextAsync(shortText, "zh-CN", "vi");
                    }
                }
                await db.SaveChangesAsync();
                Console.WriteLine("-> All games successfully translated into English and Chinese!");
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"Failed to auto-translate games: {ex.Message}");
        }
    }

    private static async Task AddColumnIfNotExistsAsync(System.Data.Common.DbConnection conn, string tableName, string columnName, string columnDefinition)
    {
        try
        {
            using var cmd = conn.CreateCommand();
            cmd.CommandText = $@"
                SELECT COUNT(*) 
                FROM INFORMATION_SCHEMA.COLUMNS 
                WHERE TABLE_SCHEMA = DATABASE() 
                  AND TABLE_NAME = '{tableName}' 
                  AND COLUMN_NAME = '{columnName}';";
            
            var count = Convert.ToInt32(await cmd.ExecuteScalarAsync());
            if (count == 0)
            {
                using var alterCmd = conn.CreateCommand();
                alterCmd.CommandText = $"ALTER TABLE `{tableName}` ADD COLUMN `{columnName}` {columnDefinition};";
                await alterCmd.ExecuteNonQueryAsync();
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"Failed checking/adding column {columnName} to {tableName}: {ex.Message}");
        }
    }
}
