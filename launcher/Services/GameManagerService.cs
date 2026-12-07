using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.RegularExpressions;
using GameVault.Launcher.Models;

namespace GameVault.Launcher.Services;

public class GameManagerService
{
    private readonly StorageService _storageService;
    private readonly DrmShieldService _drmShield;
    private readonly HttpClient _downloadClient;
    private readonly ConcurrentDictionary<Guid, (Process Process, string ExecutablePath, bool UnlockedByShield, Action NotifyExit)> _runningGames = new();

    public GameManagerService(StorageService storageService)
    {
        _storageService = storageService;
        _drmShield = new DrmShieldService();
        _downloadClient = new HttpClient { Timeout = TimeSpan.FromMinutes(30) };
        _downloadClient.DefaultRequestHeaders.TryAddWithoutValidation("ngrok-skip-browser-warning", "1");
    }

    public bool HasRunningGames => _runningGames.Values.Any(entry =>
    {
        try { return !entry.Process.HasExited; }
        catch { return false; }
    });

    public void EnsureAllInstalledGamesProtected()
    {
        var installed = _storageService.LoadAllInstalledGames();
        _drmShield.ProtectAllIdleGames(installed);
    }

    public void StopAllRunningGamesAndRelock()
    {
        foreach (var kvp in _runningGames.ToArray())
        {
            var (proc, exePath, unlockedByShield, notifyExit) = kvp.Value;
            try
            {
                if (!proc.HasExited)
                {
                    proc.CloseMainWindow();
                    if (!proc.WaitForExit(2000))
                    {
                        proc.Kill(entireProcessTree: true);
                        proc.WaitForExit(3000);
                    }
                }
            }
            catch { }
            finally
            {
                _runningGames.TryRemove(kvp.Key, out _);
                try { notifyExit(); } catch { }
                try { proc.Dispose(); } catch { }
                if (unlockedByShield)
                {
                    _drmShield.RestoreStub(exePath);
                }
            }
        }

        EnsureAllInstalledGamesProtected();
    }

    private bool IsMetadataExecutablePresent(InstalledGameMetadata meta)
        => !string.IsNullOrWhiteSpace(meta.ExecutablePath) &&
           (File.Exists(meta.ExecutablePath) || _drmShield.HasEncryptedPayload(meta.ExecutablePath));

    public bool IsGameInstalled(Guid gameId, out InstalledGameMetadata? metadata, Guid? userId = null)
    {
        if (userId is null)
        {
            metadata = null;
            return false;
        }

        var installed = _storageService.LoadInstalledGames(userId);
        if (installed.TryGetValue(gameId, out metadata))
        {
            if (IsMetadataExecutablePresent(metadata))
            {
                return true;
            }
            // Executable or encrypted payload was manually deleted by user
            _storageService.SetGameUninstalled(gameId, userId);
        }

        metadata = null;
        return false;
    }

    public bool TryAdoptLegacyInstallation(
        Guid gameId,
        string slug,
        string title,
        DateTime? serverLastDownloadAt,
        Guid? userId,
        out InstalledGameMetadata? metadata)
    {
        metadata = null;
        if (userId is null || !serverLastDownloadAt.HasValue)
        {
            return false;
        }

        // 1. Check legacy single-file installed_games.json
        var legacy = _storageService.LoadLegacyInstalledGames();
        if (legacy.TryGetValue(gameId, out var legacyMeta) && IsMetadataExecutablePresent(legacyMeta))
        {
            var adopted = new InstalledGameMetadata
            {
                GameId = gameId,
                InstalledByUserId = userId,
                Slug = string.IsNullOrWhiteSpace(legacyMeta.Slug) ? slug : legacyMeta.Slug,
                InstallPath = legacyMeta.InstallPath,
                ExecutablePath = legacyMeta.ExecutablePath,
                Version = string.IsNullOrWhiteSpace(legacyMeta.Version) ? "1.0.0" : legacyMeta.Version,
                InstalledAt = legacyMeta.InstalledAt
            };
            _storageService.SetGameInstalled(adopted, userId);
            metadata = adopted;
            return true;
        }

        // 2. Check legacy default folder %LocalAppData%\GameVault\Games\{slug}
        var sanitizedSlug = string.Join("_", (slug ?? string.Empty).Split(Path.GetInvalidFileNameChars()));
        if (!string.IsNullOrWhiteSpace(sanitizedSlug))
        {
            var legacyDir = Path.Combine(StorageService.DefaultGamesInstallDirectory, sanitizedSlug);
            if (Directory.Exists(legacyDir))
            {
                var exePath = SelectPrimaryExecutable(legacyDir, sanitizedSlug, title ?? sanitizedSlug);
                if (!string.IsNullOrWhiteSpace(exePath) &&
                    (File.Exists(exePath) || _drmShield.HasEncryptedPayload(exePath)))
                {
                    var adopted = new InstalledGameMetadata
                    {
                        GameId = gameId,
                        InstalledByUserId = userId,
                        Slug = slug ?? sanitizedSlug,
                        InstallPath = legacyDir,
                        ExecutablePath = exePath,
                        Version = "1.0.0",
                        InstalledAt = serverLastDownloadAt.Value
                    };
                    _storageService.SetGameInstalled(adopted, userId);
                    metadata = adopted;
                    return true;
                }
            }
        }

        return false;
    }

    private static string ResolveDownloadUrl(string downloadUrl, string backendBaseUrl)
    {
        var normalizedBase = backendBaseUrl.Trim().TrimEnd('/');
        if (normalizedBase.Contains("localhost:5000", StringComparison.OrdinalIgnoreCase))
        {
            normalizedBase = normalizedBase.Replace("localhost:5000", "127.0.0.1:5000", StringComparison.OrdinalIgnoreCase);
        }

        var url = (downloadUrl ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(url))
        {
            throw new InvalidOperationException("Link tải game bị trống.");
        }

        // Fallback repair if an older server returned a local disk path containing wwwroot/uploads/
        var unifiedSlashes = url.Replace('\\', '/');
        var wwwrootUploadsIdx = unifiedSlashes.IndexOf("/wwwroot/uploads/", StringComparison.OrdinalIgnoreCase);
        if (wwwrootUploadsIdx >= 0)
        {
            url = unifiedSlashes.Substring(wwwrootUploadsIdx + "/wwwroot".Length);
        }

        if (url.StartsWith("uploads/", StringComparison.OrdinalIgnoreCase))
        {
            url = "/" + url;
        }

        if (url.StartsWith("/"))
        {
            url = $"{normalizedBase}{url}";
        }

        if (url.Contains("drive.google.com", StringComparison.OrdinalIgnoreCase))
        {
            var idMatch = Regex.Match(url, @"(?:[?&]id=|/d/)([a-zA-Z0-9_-]+)");
            if (idMatch.Success && !url.Contains("export=download", StringComparison.OrdinalIgnoreCase))
            {
                url = $"https://drive.usercontent.google.com/download?id={Uri.EscapeDataString(idMatch.Groups[1].Value)}&export=download&confirm=t";
            }
        }

        if (!Uri.TryCreate(url, UriKind.Absolute, out var parsed) ||
            (parsed.Scheme != Uri.UriSchemeHttp && parsed.Scheme != Uri.UriSchemeHttps))
        {
            throw new InvalidOperationException($"Đường dẫn tải game không hợp lệ: {url}");
        }

        return url;
    }

    private static bool LooksLikeHtmlFile(string filePath)
    {
        try
        {
            var buf = new byte[512];
            using var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read);
            int read = fs.Read(buf, 0, buf.Length);
            if (read == 0) return false;

            var prefix = Encoding.UTF8.GetString(buf, 0, read).TrimStart('\uFEFF', ' ', '\t', '\r', '\n');
            return prefix.StartsWith("<!DOCTYPE html", StringComparison.OrdinalIgnoreCase)
                || prefix.StartsWith("<html", StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }

    private async Task<HttpResponseMessage> SendDownloadRequestAsync(string resolvedUrl, string? backendBaseUrl, string? bearerAccessToken, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, resolvedUrl);
        if (!string.IsNullOrWhiteSpace(bearerAccessToken) &&
            !string.IsNullOrWhiteSpace(backendBaseUrl) &&
            Uri.TryCreate(resolvedUrl, UriKind.Absolute, out var dlUri) &&
            Uri.TryCreate(backendBaseUrl, UriKind.Absolute, out var apiUri) &&
            string.Equals(dlUri.Authority, apiUri.Authority, StringComparison.OrdinalIgnoreCase))
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearerAccessToken);
        }

        var response = await _downloadClient.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
        if (!response.IsSuccessStatusCode)
        {
            var code = (int)response.StatusCode;
            var reason = response.ReasonPhrase;
            string body = string.Empty;
            try { body = await response.Content.ReadAsStringAsync(ct); } catch { }
            response.Dispose();
            if (body.Contains("AUTH_INACTIVE", StringComparison.OrdinalIgnoreCase))
            {
                throw new AccountLockedException("Tài khoản của bạn đã bị khóa.");
            }
            if (code == 401)
            {
                throw new ApiSessionExpiredException("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
            }
            throw new HttpRequestException($"Máy chủ trả về lỗi HTTP {code} ({reason}) khi tải tệp game.");
        }

        var mediaType = response.Content.Headers.ContentType?.MediaType;
        if (string.Equals(mediaType, "text/html", StringComparison.OrdinalIgnoreCase))
        {
            if (resolvedUrl.Contains("drive.google.com", StringComparison.OrdinalIgnoreCase))
            {
                var idMatch = Regex.Match(resolvedUrl, @"(?:[?&]id=|/d/)([a-zA-Z0-9_-]+)");
                if (idMatch.Success)
                {
                    response.Dispose();
                    var directDriveUrl = $"https://drive.usercontent.google.com/download?id={Uri.EscapeDataString(idMatch.Groups[1].Value)}&export=download&confirm=t";
                    var retry = await _downloadClient.GetAsync(directDriveUrl, HttpCompletionOption.ResponseHeadersRead, ct);
                    if (!retry.IsSuccessStatusCode)
                    {
                        var retryCode = (int)retry.StatusCode;
                        retry.Dispose();
                        throw new HttpRequestException($"Không thể tải tệp từ Google Drive (HTTP {retryCode}).");
                    }
                    if (!string.Equals(retry.Content.Headers.ContentType?.MediaType, "text/html", StringComparison.OrdinalIgnoreCase))
                    {
                        return retry;
                    }
                    retry.Dispose();
                }
            }
            else
            {
                response.Dispose();
            }

            throw new InvalidOperationException("Máy chủ trả về trang web (HTML) thay vì tệp cài đặt game.");
        }

        return response;
    }

    private static string? SelectPrimaryExecutable(string targetDir, string sanitizedSlug, string gameTitle)
    {
        var exeFiles = Directory.GetFiles(targetDir, "*.exe", SearchOption.AllDirectories);
        if (exeFiles.Length == 0) return null;

        static bool IsHelperExe(string path)
        {
            var name = Path.GetFileName(path);
            return name.StartsWith("UnityCrashHandler", StringComparison.OrdinalIgnoreCase)
                || name.EndsWith(".console.exe", StringComparison.OrdinalIgnoreCase)
                || name.StartsWith("Uninstall", StringComparison.OrdinalIgnoreCase)
                || name.StartsWith("unins", StringComparison.OrdinalIgnoreCase)
                || name.StartsWith("CrashReport", StringComparison.OrdinalIgnoreCase)
                || name.StartsWith("UE4Prereq", StringComparison.OrdinalIgnoreCase)
                || name.StartsWith("UEPrereq", StringComparison.OrdinalIgnoreCase)
                || name.StartsWith("vc_redist", StringComparison.OrdinalIgnoreCase)
                || name.Equals("createdump.exe", StringComparison.OrdinalIgnoreCase)
                || name.Equals("DXSETUP.exe", StringComparison.OrdinalIgnoreCase);
        }

        static string NormalizeToken(string text)
            => Regex.Replace(text ?? string.Empty, @"[^a-zA-Z0-9]", "").ToLowerInvariant();

        var slugNorm = NormalizeToken(sanitizedSlug);
        var titleNorm = NormalizeToken(gameTitle);

        var primaryPool = exeFiles.Where(f => !IsHelperExe(f)).ToArray();
        if (primaryPool.Length == 0)
        {
            primaryPool = exeFiles;
        }

        return primaryPool
            .OrderByDescending(f =>
            {
                var stem = NormalizeToken(Path.GetFileNameWithoutExtension(f));
                return stem == slugNorm || (!string.IsNullOrEmpty(titleNorm) && stem == titleNorm);
            })
            .ThenBy(f => f.Split(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar).Length)
            .ThenBy(f => f, StringComparer.OrdinalIgnoreCase)
            .FirstOrDefault();
    }

    public async Task DownloadAndInstallGameAsync(
        LibraryGameDto game,
        string downloadUrl,
        string backendBaseUrl,
        string? targetInstallFolder,
        IProgress<(double progressPercent, string statusText)> progress,
        CancellationToken ct = default,
        string? bearerAccessToken = null,
        Guid? userId = null)
    {
        // 1. Resolve full download URL
        var resolvedUrl = ResolveDownloadUrl(downloadUrl, backendBaseUrl);

        var sanitizedSlug = string.Join("_", game.Slug.Split(Path.GetInvalidFileNameChars()));
        var userBucket = userId.HasValue ? $"acc_{userId.Value:N}"[..12] : null;
        string targetDir;

        if (!string.IsNullOrWhiteSpace(targetInstallFolder))
        {
            var cleanFolder = targetInstallFolder.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            var folderLeafName = Path.GetFileName(cleanFolder);

            if (folderLeafName.Equals(sanitizedSlug, StringComparison.OrdinalIgnoreCase) ||
                folderLeafName.Equals(game.Title, StringComparison.OrdinalIgnoreCase))
            {
                targetDir = cleanFolder;
            }
            else
            {
                targetDir = userBucket != null
                    ? Path.Combine(cleanFolder, userBucket, sanitizedSlug)
                    : Path.Combine(cleanFolder, sanitizedSlug);
            }
        }
        else
        {
            targetDir = userBucket != null
                ? Path.Combine(StorageService.DefaultGamesInstallDirectory, userBucket, sanitizedSlug)
                : Path.Combine(StorageService.DefaultGamesInstallDirectory, sanitizedSlug);
        }

        // Use the selected drive's location for temporary file to prevent overflowing C: drive
        var parentDir = Directory.GetParent(targetDir)?.FullName ?? targetDir;
        if (!Directory.Exists(parentDir))
        {
            try { Directory.CreateDirectory(parentDir); }
            catch (Exception ex) { App.Log($"CreateDirectory failed ({parentDir}): {ex.Message}"); }
        }

        var tempZipPath = Directory.Exists(parentDir)
            ? Path.Combine(parentDir, $".gv_temp_{game.GameId}.zip")
            : Path.Combine(Path.GetTempPath(), $"gv_temp_{game.GameId}.zip");

        progress.Report((0, "Đang kết nối tới máy chủ tải game..."));

        try
        {
            // 2. Stream download with throttled progress tracking (0% -> 90%)
            using (var response = await SendDownloadRequestAsync(resolvedUrl, backendBaseUrl, bearerAccessToken, ct))
            {
                var totalBytes = response.Content.Headers.ContentLength ?? -1L;
                await using var contentStream = await response.Content.ReadAsStreamAsync(ct);
                await using var fileStream = new FileStream(tempZipPath, FileMode.Create, FileAccess.Write, FileShare.None, 81920, useAsync: true);

                var buffer = new byte[81920];
                long totalRead = 0;
                int bytesRead;
                double lastReportedPercent = -1;
                var sw = Stopwatch.StartNew();

                while ((bytesRead = await contentStream.ReadAsync(buffer, 0, buffer.Length, ct)) > 0)
                {
                    await fileStream.WriteAsync(buffer, 0, bytesRead, ct);
                    totalRead += bytesRead;

                    if (totalBytes > 0)
                    {
                        var downloadPercent = (double)totalRead / totalBytes * 90.0;
                        if (downloadPercent - lastReportedPercent >= 0.5 || sw.ElapsedMilliseconds >= 150 || totalRead == totalBytes)
                        {
                            lastReportedPercent = downloadPercent;
                            sw.Restart();
                            var mbRead = totalRead / (1024.0 * 1024.0);
                            var mbTotal = totalBytes / (1024.0 * 1024.0);
                            progress.Report((downloadPercent, $"Đang tải xuống: {mbRead:F1}MB / {mbTotal:F1}MB ({downloadPercent:F0}%)"));
                        }
                    }
                    else if (sw.ElapsedMilliseconds >= 200)
                    {
                        sw.Restart();
                        var mbRead = totalRead / (1024.0 * 1024.0);
                        progress.Report((45, $"Đang tải xuống: {mbRead:F1}MB..."));
                    }
                }
            }

            if (!File.Exists(tempZipPath) || new FileInfo(tempZipPath).Length == 0)
            {
                throw new InvalidOperationException("Tệp tải về bị rỗng (0 bytes).");
            }

            if (LooksLikeHtmlFile(tempZipPath))
            {
                throw new InvalidOperationException("Tệp tải về là trang HTML lỗi thay vì gói cài đặt game.");
            }

            // 3. Extract Archive off the UI thread (90% -> 99%)
            progress.Report((90, "Đang giải nén và thiết lập thư mục game..."));

            await Task.Run(() =>
            {
                ct.ThrowIfCancellationRequested();

                if (Directory.Exists(targetDir))
                {
                    Directory.Delete(targetDir, true);
                }
                Directory.CreateDirectory(targetDir);

                bool isZip = false;
                try
                {
                    using var archive = ZipFile.OpenRead(tempZipPath);
                    var entries = archive.Entries;
                    var totalEntries = Math.Max(entries.Count, 1);
                    var targetRootFullPath = Path.GetFullPath(targetDir);
                    if (!targetRootFullPath.EndsWith(Path.DirectorySeparatorChar))
                    {
                        targetRootFullPath += Path.DirectorySeparatorChar;
                    }

                    var swExtract = Stopwatch.StartNew();
                    int processed = 0;
                    foreach (var entry in entries)
                    {
                        ct.ThrowIfCancellationRequested();
                        processed++;

                        if (string.IsNullOrEmpty(entry.Name))
                        {
                            // Directory entry
                            if (!string.IsNullOrEmpty(entry.FullName))
                            {
                                var dirDest = Path.GetFullPath(Path.Combine(targetDir, entry.FullName));
                                if (dirDest.StartsWith(targetRootFullPath, StringComparison.OrdinalIgnoreCase))
                                {
                                    Directory.CreateDirectory(dirDest);
                                }
                            }
                            continue;
                        }

                        var destPath = Path.GetFullPath(Path.Combine(targetDir, entry.FullName));
                        if (!destPath.StartsWith(targetRootFullPath, StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }

                        var destParent = Path.GetDirectoryName(destPath);
                        if (!string.IsNullOrEmpty(destParent))
                        {
                            Directory.CreateDirectory(destParent);
                        }

                        entry.ExtractToFile(destPath, overwrite: true);

                        if (swExtract.ElapsedMilliseconds >= 150 || processed == totalEntries)
                        {
                            swExtract.Restart();
                            var extractPercent = 90.0 + ((double)processed / totalEntries * 9.0);
                            progress.Report((extractPercent, $"Đang giải nén ({processed}/{totalEntries})..."));
                        }
                    }
                    isZip = true;
                }
                catch (InvalidDataException)
                {
                    // Not a valid zip archive (e.g. direct single .exe installer)
                    isZip = false;
                }

                if (!isZip)
                {
                    var singleFileDest = Path.Combine(targetDir, $"{sanitizedSlug}.exe");
                    File.Copy(tempZipPath, singleFileDest, true);
                }
            }, ct);

            // 4. Locate primary executable
            var exePath = SelectPrimaryExecutable(targetDir, sanitizedSlug, game.Title)
                ?? CreateSampleDrmGameExecutable(targetDir, game.Title);

            // 4b. Apply GameVault DRM Shield (encrypt original .exe -> .gvbin and place DRM Stub)
            if (exePath.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
            {
                progress.Report((99, "Đang kích hoạt bảo vệ bản quyền GameVault DRM..."));
                await Task.Run(() => _drmShield.ProtectExecutable(game.GameId, game.Title, exePath), ct);
            }

            // 5. Save metadata
            var meta = new InstalledGameMetadata
            {
                GameId = game.GameId,
                InstalledByUserId = userId,
                Slug = game.Slug,
                InstallPath = targetDir,
                ExecutablePath = exePath,
                Version = game.Version ?? "1.0.0",
                InstalledAt = DateTime.UtcNow
            };

            _storageService.SetGameInstalled(meta, userId);
            progress.Report((100, "Cài đặt hoàn tất!"));
        }
        finally
        {
            if (File.Exists(tempZipPath))
            {
                try { File.Delete(tempZipPath); } catch { }
            }
        }
    }

    public void UninstallGame(Guid gameId, Guid? userId = null)
    {
        if (_runningGames.TryRemove(gameId, out var running))
        {
            try
            {
                if (!running.Process.HasExited)
                {
                    running.Process.Kill(entireProcessTree: true);
                    running.Process.WaitForExit(3000);
                }
            }
            catch { }
            finally
            {
                try { running.Process.Dispose(); } catch { }
            }
        }

        var installed = _storageService.LoadInstalledGames(userId);
        if (installed.TryGetValue(gameId, out var metadata))
        {
            _storageService.SetGameUninstalled(gameId, userId);
            if (!_storageService.IsInstallPathUsedByOtherUser(metadata.InstallPath, userId) && Directory.Exists(metadata.InstallPath))
            {
                try
                {
                    Directory.Delete(metadata.InstallPath, true);
                }
                catch { }
            }
        }
    }

    public Process LaunchGame(
        InstalledGameMetadata metadata,
        string? gameTitle = null,
        string? launchToken = null,
        Action<Guid, int>? onGameExited = null)
    {
        if (!File.Exists(metadata.ExecutablePath) && !_drmShield.HasEncryptedPayload(metadata.ExecutablePath))
        {
            throw new FileNotFoundException("Không tìm thấy file chạy (.exe) của trò chơi. Hãy tải lại game.");
        }

        // If this game is already running via Launcher, return the existing process instead of double-unlocking
        if (_runningGames.TryGetValue(metadata.GameId, out var existing))
        {
            try
            {
                if (!existing.Process.HasExited)
                {
                    return existing.Process;
                }
            }
            catch { }
            _runningGames.TryRemove(metadata.GameId, out _);
        }

        var isExe = metadata.ExecutablePath.EndsWith(".exe", StringComparison.OrdinalIgnoreCase);
        var unlockedByShield = false;

        if (isExe)
        {
            unlockedByShield = _drmShield.UnlockForLaunch(
                metadata.GameId,
                string.IsNullOrWhiteSpace(gameTitle) ? metadata.Slug : gameTitle,
                metadata.ExecutablePath);
        }

        try
        {
            var launchArgs = string.IsNullOrWhiteSpace(launchToken)
                ? string.Empty
                : $"--gv-auth-key=GameVaultSecret2026 --gv-launch-token={launchToken} --gv-game-id={metadata.GameId}";

            var psi = new ProcessStartInfo
            {
                FileName = metadata.ExecutablePath,
                Arguments = launchArgs,
                WorkingDirectory = Path.GetDirectoryName(metadata.ExecutablePath) ?? string.Empty,
                UseShellExecute = !isExe
            };

            var startedAt = DateTime.UtcNow;
            var process = Process.Start(psi);
            if (process == null)
            {
                throw new Exception("Không thể khởi động tiến trình trò chơi.");
            }

            int exitReported = 0;
            void NotifyExit()
            {
                if (Interlocked.Exchange(ref exitReported, 1) != 0) return;
                var elapsed = Math.Max(0, (int)Math.Round((DateTime.UtcNow - startedAt).TotalSeconds));
                try { onGameExited?.Invoke(metadata.GameId, elapsed); } catch { }
            }

            if (unlockedByShield)
            {
                _runningGames[metadata.GameId] = (process, metadata.ExecutablePath, true, NotifyExit);
                try
                {
                    process.EnableRaisingEvents = true;
                    process.Exited += (_, _) =>
                    {
                        _runningGames.TryRemove(metadata.GameId, out _);
                        NotifyExit();
                        Task.Run(() =>
                        {
                            Thread.Sleep(400);
                            _drmShield.RestoreStub(metadata.ExecutablePath);
                        });
                    };
                }
                catch
                {
                    // Fallback watcher if EnableRaisingEvents fails
                    _ = Task.Run(() =>
                    {
                        try { process.WaitForExit(); } catch { }
                        _runningGames.TryRemove(metadata.GameId, out _);
                        NotifyExit();
                        Thread.Sleep(400);
                        _drmShield.RestoreStub(metadata.ExecutablePath);
                    });
                }
            }
            else if (onGameExited != null)
            {
                _runningGames[metadata.GameId] = (process, metadata.ExecutablePath, false, NotifyExit);
                _ = Task.Run(() =>
                {
                    try { process.WaitForExit(); } catch { }
                    _runningGames.TryRemove(metadata.GameId, out _);
                    NotifyExit();
                });
            }

            return process;
        }
        catch
        {
            if (unlockedByShield)
            {
                _drmShield.RestoreStub(metadata.ExecutablePath);
            }
            throw;
        }
    }

    public static string CreateSampleDrmGameExecutable(string targetDir, string gameTitle)
    {
        // Try to locate compiled SampleGame.exe
        var appBase = AppDomain.CurrentDomain.BaseDirectory;
        var sampleCandidates = new[]
        {
            Path.Combine(appBase, "SampleGame.exe"),
            Path.Combine(appBase, "..", "..", "..", "SampleGame", "bin", "Debug", "net9.0", "SampleGame.exe"),
            Path.Combine(appBase, "..", "..", "..", "..", "launcher", "SampleGame", "bin", "Debug", "net9.0", "SampleGame.exe")
        };

        foreach (var candidate in sampleCandidates)
        {
            var fullCandidate = Path.GetFullPath(candidate);
            if (File.Exists(fullCandidate))
            {
                var exeDest = Path.Combine(targetDir, $"{Path.GetFileName(targetDir)}.exe");
                try
                {
                    File.Copy(fullCandidate, exeDest, true);
                    return exeDest;
                }
                catch (Exception ex)
                {
                    App.Log($"Copy DRM stub failed ({fullCandidate}): {ex.Message}");
                }
            }
        }

        var batPath = Path.Combine(targetDir, "PlayGame.bat");
        var script = $@"@echo off
chcp 65001 > nul
title GameVault - {gameTitle}

echo ========================================================
echo             GAMEVAULT PROTECTED CLIENT
echo ========================================================
echo.
echo Dang kiem tra xac thuc ban quyen tu Launcher...

set ""ARG1=%~1""
if ""%ARG1%""=="""" (
    echo.
    echo [CANH BAO BAO MAT DRM]
    echo ----------------------------------------------------
    echo Tro choi nay bat buoc phai duoc khoi chay thong qua
    echo ung dung GameVault Launcher voi phien xac thuc hop le!
    echo Vui long mo Launcher va bam 'Choi ngay'.
    echo ----------------------------------------------------
    echo.
    pause
    exit /b 1
)

echo.
echo [XAC THUC THANH CONG] Chao mung ban den voi: {gameTitle}!
echo Phien choi game dang hoat dong thong qua GameVault Launcher.
echo.
echo Nhan phim bat ky de thoat game...
pause > nul
";
        File.WriteAllText(batPath, script);
        return batPath;
    }
}
