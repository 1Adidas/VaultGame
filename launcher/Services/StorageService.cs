using System.IO;
using System.Text.Json;
using GameVault.Launcher.Models;

namespace GameVault.Launcher.Services;

public class StorageService
{
    private readonly string _appDataFolder;
    private readonly string _sessionFilePath;
    private readonly string _installedGamesFilePath;

    public static readonly string DefaultGamesInstallDirectory = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "GameVault",
        "Games"
    );

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        WriteIndented = true
    };

    public StorageService(string? customAppDataFolder = null)
    {
        _appDataFolder = string.IsNullOrWhiteSpace(customAppDataFolder)
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "GameVault")
            : customAppDataFolder;

        _sessionFilePath = Path.Combine(_appDataFolder, "session.json");
        _installedGamesFilePath = Path.Combine(_appDataFolder, "installed_games.json");

        if (!Directory.Exists(_appDataFolder))
        {
            Directory.CreateDirectory(_appDataFolder);
        }

        if (string.IsNullOrWhiteSpace(customAppDataFolder) && !Directory.Exists(DefaultGamesInstallDirectory))
        {
            Directory.CreateDirectory(DefaultGamesInstallDirectory);
        }
    }

    public AppSession LoadSession()
    {
        try
        {
            if (File.Exists(_sessionFilePath))
            {
                var json = File.ReadAllText(_sessionFilePath);
                var session = JsonSerializer.Deserialize<AppSession>(json, JsonOptions);
                if (session != null) return session;
            }
        }
        catch (Exception ex)
        {
            App.Log($"LoadSession failed: {ex.Message}");
        }

        return new AppSession();
    }

    public void SaveSession(AppSession session)
    {
        try
        {
            var json = JsonSerializer.Serialize(session, JsonOptions);
            File.WriteAllText(_sessionFilePath, json);
        }
        catch (Exception ex)
        {
            App.Log($"SaveSession failed: {ex.Message}");
        }
    }

    public void ClearSession()
    {
        try
        {
            var session = LoadSession();
            session.AccessToken = null;
            session.RefreshToken = null;
            session.User = null;
            SaveSession(session);
        }
        catch { }
    }

    private string GetInstalledGamesFilePath(Guid? userId)
        => userId.HasValue
            ? Path.Combine(_appDataFolder, $"installed_games_{userId.Value:N}.json")
            : _installedGamesFilePath;

    public Dictionary<Guid, InstalledGameMetadata> LoadInstalledGames(Guid? userId = null)
    {
        if (userId is null)
        {
            return new Dictionary<Guid, InstalledGameMetadata>();
        }

        try
        {
            var path = GetInstalledGamesFilePath(userId);
            if (File.Exists(path))
            {
                var json = File.ReadAllText(path);
                var dict = JsonSerializer.Deserialize<Dictionary<Guid, InstalledGameMetadata>>(json, JsonOptions);
                return dict ?? new Dictionary<Guid, InstalledGameMetadata>();
            }
        }
        catch (Exception ex)
        {
            App.Log($"LoadInstalledGames failed ({userId}): {ex.Message}");
        }

        return new Dictionary<Guid, InstalledGameMetadata>();
    }

    public Dictionary<Guid, InstalledGameMetadata> LoadLegacyInstalledGames()
    {
        try
        {
            if (File.Exists(_installedGamesFilePath))
            {
                var json = File.ReadAllText(_installedGamesFilePath);
                var dict = JsonSerializer.Deserialize<Dictionary<Guid, InstalledGameMetadata>>(json, JsonOptions);
                return dict ?? new Dictionary<Guid, InstalledGameMetadata>();
            }
        }
        catch (Exception ex)
        {
            App.Log($"LoadGlobalInstalledGames failed: {ex.Message}");
        }

        return new Dictionary<Guid, InstalledGameMetadata>();
    }

    public List<InstalledGameMetadata> LoadAllInstalledGames()
    {
        var all = new List<InstalledGameMetadata>();
        var seenPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        try
        {
            var files = Directory.GetFiles(_appDataFolder, "installed_games*.json");
            foreach (var file in files)
            {
                try
                {
                    var json = File.ReadAllText(file);
                    var dict = JsonSerializer.Deserialize<Dictionary<Guid, InstalledGameMetadata>>(json, JsonOptions);
                    if (dict == null) continue;
                    foreach (var meta in dict.Values)
                    {
                        var key = $"{meta.GameId:N}|{meta.ExecutablePath}";
                        if (seenPaths.Add(key))
                        {
                            all.Add(meta);
                        }
                    }
                }
                catch { }
            }
        }
        catch { }

        return all;
    }

    public bool IsInstallPathUsedByOtherUser(string installPath, Guid? excludingUserId)
    {
        if (string.IsNullOrWhiteSpace(installPath)) return false;
        var targetFull = Path.GetFullPath(installPath);
        var excludeFile = excludingUserId.HasValue ? Path.GetFileName(GetInstalledGamesFilePath(excludingUserId)) : null;

        try
        {
            foreach (var file in Directory.GetFiles(_appDataFolder, "installed_games_*.json"))
            {
                if (excludeFile != null && string.Equals(Path.GetFileName(file), excludeFile, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                try
                {
                    var json = File.ReadAllText(file);
                    var dict = JsonSerializer.Deserialize<Dictionary<Guid, InstalledGameMetadata>>(json, JsonOptions);
                    if (dict == null) continue;
                    if (dict.Values.Any(m => !string.IsNullOrWhiteSpace(m.InstallPath) &&
                                             string.Equals(Path.GetFullPath(m.InstallPath), targetFull, StringComparison.OrdinalIgnoreCase)))
                    {
                        return true;
                    }
                }
                catch { }
            }
        }
        catch { }

        return false;
    }

    public void SaveInstalledGames(Dictionary<Guid, InstalledGameMetadata> installedGames, Guid? userId = null)
    {
        if (userId is null) return;
        try
        {
            var json = JsonSerializer.Serialize(installedGames, JsonOptions);
            File.WriteAllText(GetInstalledGamesFilePath(userId), json);
        }
        catch (Exception ex)
        {
            App.Log($"SaveInstalledGames failed ({userId}): {ex.Message}");
        }
    }

    public void SetGameInstalled(InstalledGameMetadata metadata, Guid? userId = null)
    {
        var effectiveUserId = userId ?? metadata.InstalledByUserId;
        if (effectiveUserId is null) return;
        metadata.InstalledByUserId = effectiveUserId;
        var games = LoadInstalledGames(effectiveUserId);
        games[metadata.GameId] = metadata;
        SaveInstalledGames(games, effectiveUserId);
    }

    public void SetGameUninstalled(Guid gameId, Guid? userId = null)
    {
        if (userId is null) return;
        var games = LoadInstalledGames(userId);
        if (games.ContainsKey(gameId))
        {
            games.Remove(gameId);
            SaveInstalledGames(games, userId);
        }
    }
}
