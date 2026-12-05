using System;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace SampleGame;

class Program
{
    private static byte[] DecodeBase64Url(string input)
    {
        var normalized = input.Replace('-', '+').Replace('_', '/');
        switch (normalized.Length % 4)
        {
            case 2: normalized += "=="; break;
            case 3: normalized += "="; break;
        }
        return Convert.FromBase64String(normalized);
    }

    private static bool ValidateLaunchTokenArg(string[]? args)
    {
        if (args == null || args.Length == 0) return false;
        var tokenArg = args.FirstOrDefault(a => a.StartsWith("--gv-launch-token=", StringComparison.OrdinalIgnoreCase));
        if (string.IsNullOrWhiteSpace(tokenArg)) return false;

        var rawToken = tokenArg.Substring("--gv-launch-token=".Length).Trim();
        var parts = rawToken.Split('.');
        if (parts.Length != 4) return false;
        if (!Guid.TryParse(parts[0], out _) || !Guid.TryParse(parts[1], out var tokenGameId)) return false;
        if (!long.TryParse(parts[2], out var expiryTicks)) return false;

        var gameIdArg = args.FirstOrDefault(a => a.StartsWith("--gv-game-id=", StringComparison.OrdinalIgnoreCase));
        if (!string.IsNullOrWhiteSpace(gameIdArg))
        {
            var rawGameId = gameIdArg.Substring("--gv-game-id=".Length).Trim();
            if (!Guid.TryParse(rawGameId, out var argGameId) || argGameId != tokenGameId)
                return false;
        }

        var nowTicks = DateTime.UtcNow.Ticks;
        if (nowTicks > expiryTicks || expiryTicks > DateTime.UtcNow.AddMinutes(10).Ticks)
            return false;

        try
        {
            var providedSig = DecodeBase64Url(parts[3]);
            var secret = Environment.GetEnvironmentVariable("GAMEVAULT_LAUNCH_SECRET")
                         ?? "GameVault_2026_Super_Secret_Key_At_Least_32_Characters";
            var payload = $"{parts[0]}.{parts[1]}.{parts[2]}";
            using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret));
            var expectedSig = hmac.ComputeHash(Encoding.UTF8.GetBytes(payload));
            return providedSig.Length == expectedSig.Length
                   && CryptographicOperations.FixedTimeEquals(providedSig, expectedSig);
        }
        catch
        {
            return false;
        }
    }

    static void Main(string[] args)
    {
        Console.OutputEncoding = System.Text.Encoding.UTF8;
        Console.Title = "GameVault - Protected Game Demo";

        bool hasValidAuth = ValidateLaunchTokenArg(args);

        if (!hasValidAuth)
        {
            Console.ForegroundColor = ConsoleColor.Red;
            Console.WriteLine(@"
========================================================================
                      [!] LỖI BẢO MẬT BẢN QUYỀN DRM [!]
========================================================================
  Trò chơi này bắt buộc phải được khởi chạy thông qua ứng dụng:
                       🎮 GAMEVAULT LAUNCHER
  
  Bạn không thể mở trực tiếp file .exe bên ngoài mà không có phiên xác thực!
========================================================================
");
            Console.ResetColor();
            Console.WriteLine("Nhấn phím bất kỳ để đóng...");
            Console.ReadKey();
            Environment.Exit(1);
            return;
        }

        Console.ForegroundColor = ConsoleColor.Cyan;
        Console.WriteLine(@"
   ______                        _    __            ____ 
  / ____/____ _ ____ ___   ___  | |  / /____ _ __  __/ / /_
 / / __ / __ `// __ `__ \ / _ \ | | / // __ `// / / / / __/
/ /_/ // /_/ // / / / / //  __/ | |/ // /_/ // /_/ / / /_  
\____/ \__,_//_/ /_/ /_/ \___/  |___/ \__,_/ \__,_/_/\__/  
                                                           
        ✓ XÁC THỰC BẢN QUYỀN THÀNH CÔNG TỪ LAUNCHER!
========================================================================");
        Console.ForegroundColor = ConsoleColor.Green;
        Console.WriteLine(" Trạng thái: ĐÃ KÍCH HOẠT (Phiên chơi hợp lệ)");
        Console.WriteLine($" Thời gian bắt đầu: {DateTime.Now:HH:mm:ss dd/MM/yyyy}");
        Console.ResetColor();
        Console.WriteLine("========================================================================");
        Console.WriteLine(" Game đang chạy ở chế độ nền. Thưởng thức đồ họa và gameplay mượt mà!");
        Console.WriteLine(" (Nhấn 'Q' hoặc phím bất kỳ để thoát khỏi game)");

        int count = 0;
        while (!Console.KeyAvailable)
        {
            Thread.Sleep(1000);
            count++;
            Console.Write($"\r [Đang chơi...] Thời gian trong game: {count} giây   ");
        }

        Console.WriteLine("\nCảm ơn bạn đã trải nghiệm qua GameVault!");
    }
}
