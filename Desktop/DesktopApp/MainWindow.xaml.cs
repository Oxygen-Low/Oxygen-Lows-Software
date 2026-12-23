using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Threading;
using System.Security.Principal;
using DesktopApp.Models;
using Microsoft.Web.WebView2.Core;

namespace DesktopApp;

public partial class MainWindow : Window
{
    private string? _workingDirectory = Path.GetTempPath();
    private static readonly HttpClient _localHttpClient = new HttpClient { Timeout = TimeSpan.FromSeconds(2.5) };
    private readonly UpdateManager _updateManager = new();
    private readonly LlamaManager _llamaManager = new();
    private DispatcherTimer? _updateCheckTimer;
    private bool _isCheckingUpdates = false;
    // A deep link can arrive before the WebView is initialized.
    private string? _pendingDeepLink;

    public MainWindow()
    {
        InitializeComponent();
        Loaded += MainWindow_Loaded;
        Closing += MainWindow_Closing;
        
        SingleInstance.OnMessageReceived += SingleInstance_OnMessageReceived;
        PreviewKeyDown += MainWindow_PreviewKeyDown;
        KeyDown += MainWindow_KeyDown;
    }

    private void MainWindow_PreviewKeyDown(object sender, System.Windows.Input.KeyEventArgs e)
    {
        if (e.Key == System.Windows.Input.Key.F11 || (e.Key == System.Windows.Input.Key.System && e.SystemKey == System.Windows.Input.Key.F11))
        {
            ToggleFullscreen();
            e.Handled = true;
        }
    }

    private void MainWindow_KeyDown(object sender, System.Windows.Input.KeyEventArgs e)
    {
        if (e.Key == System.Windows.Input.Key.F11 || (e.Key == System.Windows.Input.Key.System && e.SystemKey == System.Windows.Input.Key.F11))
        {
            ToggleFullscreen();
            e.Handled = true;
        }
    }

    private void SingleInstance_OnMessageReceived(string message)
    {
        try
        {
            if (!message.StartsWith("oxygenlows://")) return;

            if (webView?.CoreWebView2 == null)
            {
                _pendingDeepLink = message;
                return;
            }

            NavigateToAuthDeepLink(message);
        }
        catch (Exception ex)
        {
            Debug.WriteLine("SingleInstance Message Error: " + ex.Message);
        }
    }

    private void NavigateToAuthDeepLink(string message)
    {
        var uri = new Uri(message);
        // The /auth route consumes the single-use oauth_code. There is no
        // /auth/callback route in the SPA.
        webView.CoreWebView2.Navigate($"https://oxygenlow.com/auth{uri.Query}{uri.Fragment}");
    }

    private async void MainWindow_Loaded(object sender, RoutedEventArgs e)
    {
        var userDataFolder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OxygenLowsSoftware", "WebView2");
        var options = new CoreWebView2EnvironmentOptions();
        var environment = await CoreWebView2Environment.CreateAsync(null, userDataFolder, options);
        await webView.EnsureCoreWebView2Async(environment);
        
        webView.CoreWebView2.NavigationStarting += (_, args) =>
        {
            if (!NativeSecurity.IsTrustedOrigin(args.Uri))
            {
                args.Cancel = true;
                OpenExternalUrl(args.Uri);
            }
        };
        webView.CoreWebView2.NewWindowRequested += (_, args) =>
        {
            args.Handled = true;
            OpenExternalUrl(args.Uri);
        };
        webView.CoreWebView2.WebMessageReceived += CoreWebView2_WebMessageReceived;
        webView.CoreWebView2.ContainsFullScreenElementChanged += CoreWebView2_ContainsFullScreenElementChanged;
        webView.CoreWebView2.PermissionRequested += (sender, args) =>
        {
            if (args.PermissionKind == CoreWebView2PermissionKind.Microphone && NativeSecurity.IsTrustedOrigin(args.Uri))
            {
                args.State = CoreWebView2PermissionState.Allow;
            }
        };
        webView.PreviewKeyDown += MainWindow_PreviewKeyDown;
        webView.KeyDown += MainWindow_KeyDown;

        await webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(@"
            window.addEventListener('keydown', (e) => {
                if (e.key === 'F11') {
                    e.preventDefault();
                    window.chrome?.webview?.postMessage(JSON.stringify({ command: 'toggle_fullscreen' }));
                }
            });
        ");

        // Initialize Game Process Monitor
        GameProcessMonitor.Instance.SessionStarted += (session) =>
        {
            Dispatcher.Invoke(() =>
            {
                SendWebMessage(new
                {
                    @event = "game_session_started",
                    event_type = "game_session_started",
                    gameId = session.GameId,
                    title = session.Title,
                    platform = session.Platform,
                    startedAt = session.StartedAt.ToString("o"),
                    data = new
                    {
                        gameId = session.GameId,
                        title = session.Title,
                        platform = session.Platform,
                        startedAt = session.StartedAt.ToString("o")
                    }
                });
            });
        };

        GameProcessMonitor.Instance.PlaytimeTick += (session, deltaSeconds, totalSeconds) =>
        {
            Dispatcher.Invoke(() =>
            {
                SendWebMessage(new
                {
                    @event = "game_playtime_tick",
                    event_type = "game_playtime_tick",
                    gameId = session.GameId,
                    deltaSeconds = deltaSeconds,
                    totalSessionSeconds = totalSeconds,
                    data = new
                    {
                        gameId = session.GameId,
                        deltaSeconds = deltaSeconds,
                        totalSessionSeconds = totalSeconds
                    }
                });
            });
        };

        GameProcessMonitor.Instance.SessionEnded += (session, totalSeconds) =>
        {
            Dispatcher.Invoke(() =>
            {
                SendWebMessage(new
                {
                    @event = "game_session_ended",
                    event_type = "game_session_ended",
                    gameId = session.GameId,
                    totalSessionSeconds = totalSeconds,
                    endedAt = DateTime.UtcNow.ToString("o"),
                    data = new
                    {
                        gameId = session.GameId,
                        totalSessionSeconds = totalSeconds,
                        endedAt = DateTime.UtcNow.ToString("o")
                    }
                });
            });
        };
        _ = GameProcessMonitor.Instance.StartAsync();
        InitializeUpdateTimer();

        await Task.Delay(1000); 
        
        string initialMessage = _pendingDeepLink ?? SingleInstance.InitialMessage ?? "";
        if (!string.IsNullOrEmpty(initialMessage) && initialMessage.StartsWith("oxygenlows://"))
        {
            NavigateToAuthDeepLink(initialMessage);
        }
        else
        {
            webView.CoreWebView2.Navigate("https://oxygenlow.com/?desktop=1");
        }
    }

    private void CoreWebView2_ContainsFullScreenElementChanged(object? sender, object e)
    {
        if (webView.CoreWebView2.ContainsFullScreenElement)
        {
            SetFullscreen(true);
        }
        else
        {
            SetFullscreen(false);
        }
    }

    // Executable paths that originated from native discovery (game scan) or a native file picker,
    // and therefore were not supplied by WebView content.
    private readonly HashSet<string> _nativeApprovedExecutables = new(StringComparer.OrdinalIgnoreCase);
    private readonly object _nativeApprovedExecutablesLock = new();

    private void ApproveNativeExecutable(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return;
        try
        {
            string full = Path.GetFullPath(path);
            lock (_nativeApprovedExecutablesLock) _nativeApprovedExecutables.Add(full);
        }
        catch { }
    }

    private bool IsNativeApprovedExecutable(string? path)
    {
        if (string.IsNullOrWhiteSpace(path) || !Path.IsPathRooted(path)) return false;
        try
        {
            string full = Path.GetFullPath(path);
            lock (_nativeApprovedExecutablesLock) return _nativeApprovedExecutables.Contains(full);
        }
        catch { return false; }
    }

    // Second authorization boundary: the trusted-origin check alone does not authorize native
    // process execution, so the user must explicitly approve it in a native dialog that web
    // content can neither render nor answer.
    private bool ConfirmNativeExecution(string title, string detail)
    {
        const int maxLength = 1500;
        if (detail.Length > maxLength) detail = detail.Substring(0, maxLength) + "...";
        return Dispatcher.Invoke(() =>
            System.Windows.MessageBox.Show(
                this,
                detail,
                title,
                System.Windows.MessageBoxButton.YesNo,
                System.Windows.MessageBoxImage.Warning,
                System.Windows.MessageBoxResult.No) == System.Windows.MessageBoxResult.Yes);
    }

    private async void CoreWebView2_WebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            // CoreWebView2 raises this event for the top-level document only.
            if (!NativeSecurity.IsTrustedOrigin(e.Source) || !NativeSecurity.IsTrustedOrigin(webView.CoreWebView2.Source)) return;
            string raw = e.TryGetWebMessageAsString();
            using var doc = JsonDocument.Parse(raw);
            if (!doc.RootElement.TryGetProperty("command", out var cmdProp)) return;
            
            var cmd = cmdProp.GetString();
            string id = doc.RootElement.TryGetProperty("id", out var idProp) ? idProp.GetString() ?? "" : "";

            try
            {
                if (cmd == "show_call_notification")
                {
                    string callerName = doc.RootElement.TryGetProperty("callerName", out var cn) ? cn.GetString() ?? "Someone" : "Someone";
                    bool isVideo = doc.RootElement.TryGetProperty("isVideo", out var iv) && iv.GetBoolean();
                    
                    Dispatcher.Invoke(() =>
                    {
                        if (WindowState == WindowState.Minimized)
                        {
                            WindowState = WindowState.Normal;
                        }
                        Activate();
                        System.Media.SystemSounds.Exclamation.Play();
                    });
                    if (!string.IsNullOrEmpty(id)) SendWebMessage(new { id, success = true });
                }
                else if (cmd == "stop_call_ringtone")
                {
                    if (!string.IsNullOrEmpty(id)) SendWebMessage(new { id, success = true });
                }
                else if (cmd == "open_browser")
                {
                    string url = doc.RootElement.TryGetProperty("url", out var u) ? u.GetString() ?? "" : "";
                    OpenExternalUrl(url);
                    if (!string.IsNullOrEmpty(id)) SendWebMessage(new { id, success = true });
                }
                else if (cmd == "select_directory")
                {
                    string? selectedPath = null;
                    await System.Windows.Application.Current.Dispatcher.InvokeAsync(() =>
                    {
                        using var dialog = new System.Windows.Forms.FolderBrowserDialog();
                        if (dialog.ShowDialog() == System.Windows.Forms.DialogResult.OK)
                        {
                            selectedPath = dialog.SelectedPath;
                        }
                    });
                    
                    if (selectedPath != null)
                    {
                        _workingDirectory = selectedPath;
                        SendWebMessage(new { id, success = true, data = selectedPath });
                    }
                    else
                    {
                        SendWebMessage(new { id, success = false, error = "Canceled" });
                    }
                }
                else if (cmd == "read_file")
                {
                    string path = doc.RootElement.TryGetProperty("path", out var pProp) ? pProp.GetString() ?? "" : "";
                    string fullPath = GetValidatedPath(path);
                    
                    var fileInfo = new FileInfo(fullPath);
                    if (fileInfo.Exists && fileInfo.Length > 1024 * 1024)
                        throw new Exception("File too large (capped at 1MB)");
                        
                    string content = await File.ReadAllTextAsync(fullPath);
                    SendWebMessage(new { id, success = true, data = content });
                }
                else if (cmd == "write_file")
                {
                    string path = doc.RootElement.TryGetProperty("path", out var pProp) ? pProp.GetString() ?? "" : "";
                    string content = doc.RootElement.TryGetProperty("content", out var cProp) ? cProp.GetString() ?? "" : "";
                    string fullPath = GetValidatedPath(path);
                    
                    Directory.CreateDirectory(Path.GetDirectoryName(fullPath)!);
                    await File.WriteAllTextAsync(fullPath, content);
                    SendWebMessage(new { id, success = true });
                }
                else if (cmd == "list_directory")
                {
                    string path = doc.RootElement.TryGetProperty("path", out var pProp) ? pProp.GetString() ?? "" : "";
                    string fullPath = string.IsNullOrEmpty(path) ? (_workingDirectory ?? throw new Exception("Working directory not set")) : GetValidatedPath(path);
                    
                    var dirInfo = new DirectoryInfo(fullPath);
                    var entries = dirInfo.GetFileSystemInfos().Take(1000).Select(x => new 
                    { 
                        name = x.Name, 
                        isDirectory = x.Attributes.HasFlag(FileAttributes.Directory) 
                    });
                    
                    SendWebMessage(new { id, success = true, data = entries });
                }
                else if (cmd == "run_command")
                {
                    if (_workingDirectory == null) throw new Exception("Working directory not set");
                    string commandLine = doc.RootElement.TryGetProperty("commandLine", out var clProp) ? clProp.GetString() ?? "" : "";
                    if (string.IsNullOrWhiteSpace(commandLine)) throw new Exception("No command specified");

                    if (!ConfirmNativeExecution(
                            "Allow command execution?",
                            "A page requested to run the following command on this computer:\n\n" +
                            commandLine + "\n\nWorking directory: " + _workingDirectory +
                            "\n\nOnly allow this if you initiated it and recognise the command."))
                    {
                        SendWebMessage(new { id, success = false, error = "Command execution was denied by the user" });
                        return;
                    }
                    
                    var process = new Process
                    {
                        StartInfo = new ProcessStartInfo
                        {
                            FileName = "cmd.exe",
                            Arguments = $"/c {commandLine}",
                            WorkingDirectory = _workingDirectory,
                            RedirectStandardOutput = true,
                            RedirectStandardError = true,
                            UseShellExecute = false,
                            CreateNoWindow = true
                        }
                    };
                    
                    process.Start();
                    
                    var stdoutTask = process.StandardOutput.ReadToEndAsync();
                    var stderrTask = process.StandardError.ReadToEndAsync();
                    
                    try
                    {
                        await process.WaitForExitAsync(new CancellationTokenSource(30000).Token);
                    }
                    catch (TaskCanceledException)
                    {
                        process.Kill();
                        throw new Exception("Command timed out after 30 seconds");
                    }
                    
                    string stdout = await stdoutTask;
                    string stderr = await stderrTask;
                    
                    if (stdout.Length > 100 * 1024) stdout = stdout.Substring(0, 100 * 1024) + "... (truncated)";
                    if (stderr.Length > 100 * 1024) stderr = stderr.Substring(0, 100 * 1024) + "... (truncated)";
                    
                    SendWebMessage(new { id, success = true, data = new { stdout, stderr } });
                }
                else if (cmd == "search_files")
                {
                    string path = doc.RootElement.TryGetProperty("path", out var pProp) ? pProp.GetString() ?? "" : "";
                    string query = doc.RootElement.TryGetProperty("query", out var qProp) ? qProp.GetString() ?? "" : "";
                    string fullPath = string.IsNullOrEmpty(path) ? (_workingDirectory ?? throw new Exception("Working directory not set")) : GetValidatedPath(path);
                    
                    var results = await Task.Run(() =>
                    {
                        var res = new List<object>();
                        int count = 0;
                        
                        foreach (var file in Directory.EnumerateFiles(fullPath, "*.*", SearchOption.AllDirectories))
                        {
                            if (count >= 50) break;
                            
                            try
                            {
                                var lines = File.ReadLines(file);
                                int lineNum = 1;
                                foreach (var line in lines)
                                {
                                    if (line.Contains(query, StringComparison.OrdinalIgnoreCase))
                                    {
                                        res.Add(new { file = Path.GetRelativePath(_workingDirectory!, file), line = lineNum, content = line });
                                        count++;
                                        if (count >= 50) break;
                                    }
                                    lineNum++;
                                }
                            }
                            catch { /* Ignore unreadable files */ }
                        }
                        return res;
                    });
                    
                    SendWebMessage(new { id, success = true, data = results });
                }
                else if (cmd == "get_location")
                {
                    try
                    {
                        using var client = new System.Net.Http.HttpClient();
                        var json = await client.GetStringAsync("http://ip-api.com/json/");
                        var data = JsonSerializer.Deserialize<JsonElement>(json);
                        SendWebMessage(new { id, success = true, data = new { lat = data.GetProperty("lat").GetDouble(), lon = data.GetProperty("lon").GetDouble() } });
                    }
                    catch (Exception ex)
                    {
                        SendWebMessage(new { id, success = false, error = ex.Message });
                    }
                }
                else if (cmd == "get_hardware_info")
                {
                    try
                    {
                        var hw = await Task.Run(() =>
                        {
                            string os = System.Runtime.InteropServices.RuntimeInformation.OSDescription;
                            int cores = Environment.ProcessorCount;
                            
                            string cpuName = "";
                            try
                            {
                                using var key = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0");
                                cpuName = key?.GetValue("ProcessorNameString")?.ToString()?.Trim() ?? "";
                            }
                            catch {}
                            if (string.IsNullOrEmpty(cpuName))
                            {
                                cpuName = Environment.GetEnvironmentVariable("PROCESSOR_IDENTIFIER") ?? "Unknown CPU";
                            }

                            string cpuManufacturer = "Other";
                            if (cpuName.Contains("AMD", StringComparison.OrdinalIgnoreCase) || cpuName.Contains("Ryzen", StringComparison.OrdinalIgnoreCase))
                                cpuManufacturer = "AMD";
                            else if (cpuName.Contains("Intel", StringComparison.OrdinalIgnoreCase) || cpuName.Contains("Core", StringComparison.OrdinalIgnoreCase))
                                cpuManufacturer = "Intel";
                            else if (cpuName.Contains("Apple", StringComparison.OrdinalIgnoreCase))
                                cpuManufacturer = "Apple";
                            else if (cpuName.Contains("Snapdragon", StringComparison.OrdinalIgnoreCase) || cpuName.Contains("Qualcomm", StringComparison.OrdinalIgnoreCase))
                                cpuManufacturer = "Qualcomm";

                            string gpuName = "";
                            string gpuManufacturer = "Other";
                            string motherboard = "";
                            try
                            {
                                var psi = new ProcessStartInfo
                                {
                                    FileName = "powershell.exe",
                                    Arguments = "-NoProfile -Command \"Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name; (Get-CimInstance Win32_BaseBoard).Manufacturer + ' ' + (Get-CimInstance Win32_BaseBoard).Product\"",
                                    RedirectStandardOutput = true,
                                    UseShellExecute = false,
                                    CreateNoWindow = true
                                };
                                using var proc = Process.Start(psi);
                                if (proc != null)
                                {
                                    string output = proc.StandardOutput.ReadToEnd();
                                    proc.WaitForExit(3000);
                                    var lines = output.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                                    if (lines.Length > 0) gpuName = lines[0].Trim();
                                    if (lines.Length > 1) motherboard = lines[1].Trim();
                                }
                            }
                            catch {}

                            if (gpuName.Contains("NVIDIA", StringComparison.OrdinalIgnoreCase) || gpuName.Contains("GeForce", StringComparison.OrdinalIgnoreCase) || gpuName.Contains("RTX", StringComparison.OrdinalIgnoreCase) || gpuName.Contains("GTX", StringComparison.OrdinalIgnoreCase))
                                gpuManufacturer = "NVIDIA";
                            else if (gpuName.Contains("AMD", StringComparison.OrdinalIgnoreCase) || gpuName.Contains("Radeon", StringComparison.OrdinalIgnoreCase))
                                gpuManufacturer = "AMD";
                            else if (gpuName.Contains("Intel", StringComparison.OrdinalIgnoreCase) || gpuName.Contains("Arc", StringComparison.OrdinalIgnoreCase) || gpuName.Contains("Iris", StringComparison.OrdinalIgnoreCase) || gpuName.Contains("UHD", StringComparison.OrdinalIgnoreCase))
                                gpuManufacturer = "Intel";

                            long totalBytes = 0;
                            long freeBytes = 0;
                            try
                            {
                                var sysDrive = Path.GetPathRoot(Environment.SystemDirectory);
                                var drive = new DriveInfo(sysDrive ?? "C:\\");
                                totalBytes = drive.TotalSize;
                                freeBytes = drive.TotalFreeSpace;
                            }
                            catch {}

                            return new
                            {
                                os,
                                cpuName,
                                cpuManufacturer,
                                cpuCores = cores.ToString(),
                                gpuName,
                                gpuManufacturer,
                                motherboard,
                                storageTotalBytes = totalBytes,
                                storageFreeBytes = freeBytes,
                                isDesktopNative = true
                            };
                        });

                        SendWebMessage(new { id, success = true, data = hw });
                    }
                    catch (Exception ex)
                    {
                        SendWebMessage(new { id, success = false, error = ex.Message });
                    }
                }
                else if (cmd == "is_admin")
                {
                    bool isAdmin = new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator);
                    SendWebMessage(new { id, success = true, data = new { isAdmin } });
                }
                else if (cmd == "require_admin")
                {
                    bool isAdmin = new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator);
                    if (!isAdmin)
                    {
                        var exeName = Process.GetCurrentProcess().MainModule?.FileName;
                        if (exeName != null)
                        {
                            var startInfo = new ProcessStartInfo(exeName)
                            {
                                Verb = "runas",
                                UseShellExecute = true
                            };
                            try
                            {
                                Process.Start(startInfo);
                                System.Windows.Application.Current.Dispatcher.Invoke(() => System.Windows.Application.Current.Shutdown());
                            }
                            catch (Win32Exception)
                            {
                                SendWebMessage(new { id, success = false, error = "admin_denied" });
                            }
                        }
                    }
                    else
                    {
                        SendWebMessage(new { id, success = true, data = new { isAdmin = true } });
                    }
                }
                else if (cmd == "fetch_local_models")
                {
                    var models = new System.Collections.Concurrent.ConcurrentBag<Dictionary<string, string>>();
                    var seen = new System.Collections.Concurrent.ConcurrentDictionary<string, byte>(StringComparer.OrdinalIgnoreCase);

                    void AddModel(string provider, string modelId)
                    {
                        if (string.IsNullOrWhiteSpace(modelId)) return;
                        string trimmed = modelId.Trim();
                        string key = $"{provider}:{trimmed}";
                        if (seen.TryAdd(key, 0))
                        {
                            models.Add(new Dictionary<string, string>
                            {
                                ["provider"] = provider,
                                ["model_id"] = trimmed
                            });
                        }
                    }

                    var tasks = new List<Task>();

                    async Task ProbeEndpointAsync(string url, Action<JsonDocument> parser)
                    {
                        try
                        {
                            using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(1200));
                            var response = await _localHttpClient.GetAsync(url, cts.Token);
                            if (response.IsSuccessStatusCode)
                            {
                                var res = await response.Content.ReadAsStringAsync(cts.Token);
                                using var resDoc = JsonDocument.Parse(res);
                                parser(resDoc);
                            }
                        }
                        catch { }
                    }

                    // 1. LM Studio (ports 1234 on 127.0.0.1 and localhost)
                    var lmStudioUrls = new[]
                    {
                        "http://127.0.0.1:1234/v1/models",
                        "http://localhost:1234/v1/models",
                        "http://127.0.0.1:1234/api/v0/models",
                        "http://localhost:1234/api/v0/models"
                    };
                    foreach (var url in lmStudioUrls)
                    {
                        tasks.Add(ProbeEndpointAsync(url, resDoc =>
                        {
                            if (resDoc.RootElement.TryGetProperty("data", out var dataProp) && dataProp.ValueKind == JsonValueKind.Array)
                            {
                                foreach (var item in dataProp.EnumerateArray())
                                {
                                    if (item.TryGetProperty("type", out var typeProp) && typeProp.GetString() == "embeddings")
                                        continue;
                                    string? modelId = null;
                                    if (item.TryGetProperty("id", out var itemIdProp)) modelId = itemIdProp.GetString();
                                    else if (item.TryGetProperty("name", out var nameProp)) modelId = nameProp.GetString();
                                    else if (item.TryGetProperty("model", out var mProp)) modelId = mProp.GetString();
                                    else if (item.TryGetProperty("key", out var kProp)) modelId = kProp.GetString();

                                    if (!string.IsNullOrEmpty(modelId))
                                    {
                                        AddModel("local-lmstudio", modelId);
                                    }
                                }
                            }
                            else if (resDoc.RootElement.TryGetProperty("models", out var modelsProp) && modelsProp.ValueKind == JsonValueKind.Array)
                            {
                                foreach (var item in modelsProp.EnumerateArray())
                                {
                                    string? modelId = null;
                                    if (item.TryGetProperty("id", out var itemIdProp)) modelId = itemIdProp.GetString();
                                    else if (item.TryGetProperty("name", out var nameProp)) modelId = nameProp.GetString();
                                    if (!string.IsNullOrEmpty(modelId))
                                    {
                                        AddModel("local-lmstudio", modelId);
                                    }
                                }
                            }
                            else if (resDoc.RootElement.ValueKind == JsonValueKind.Array)
                            {
                                foreach (var item in resDoc.RootElement.EnumerateArray())
                                {
                                    string? modelId = null;
                                    if (item.TryGetProperty("id", out var itemIdProp)) modelId = itemIdProp.GetString();
                                    else if (item.TryGetProperty("name", out var nameProp)) modelId = nameProp.GetString();
                                    if (!string.IsNullOrEmpty(modelId))
                                    {
                                        AddModel("local-lmstudio", modelId);
                                    }
                                }
                            }
                        }));
                    }

                    // 2. Ollama (port 11434 on 127.0.0.1 and localhost)
                    var ollamaUrls = new[]
                    {
                        "http://127.0.0.1:11434/api/tags",
                        "http://localhost:11434/api/tags",
                        "http://127.0.0.1:11434/v1/models",
                        "http://localhost:11434/v1/models"
                    };
                    foreach (var url in ollamaUrls)
                    {
                        tasks.Add(ProbeEndpointAsync(url, resDoc =>
                        {
                            if (resDoc.RootElement.TryGetProperty("models", out var modelsProp) && modelsProp.ValueKind == JsonValueKind.Array)
                            {
                                foreach (var item in modelsProp.EnumerateArray())
                                {
                                    string? modelId = null;
                                    if (item.TryGetProperty("name", out var nameProp)) modelId = nameProp.GetString();
                                    else if (item.TryGetProperty("model", out var mProp)) modelId = mProp.GetString();
                                    if (!string.IsNullOrEmpty(modelId))
                                    {
                                        AddModel("local-ollama", modelId);
                                    }
                                }
                            }
                            else if (resDoc.RootElement.TryGetProperty("data", out var dataProp) && dataProp.ValueKind == JsonValueKind.Array)
                            {
                                foreach (var item in dataProp.EnumerateArray())
                                {
                                    string? modelId = null;
                                    if (item.TryGetProperty("id", out var itemIdProp)) modelId = itemIdProp.GetString();
                                    else if (item.TryGetProperty("name", out var nameProp)) modelId = nameProp.GetString();
                                    if (!string.IsNullOrEmpty(modelId))
                                    {
                                        AddModel("local-ollama", modelId);
                                    }
                                }
                            }
                        }));
                    }

                    // 3. Kobold / KoboldCPP (ports 5001 and 5000 on 127.0.0.1 and localhost)
                    var koboldUrls = new[]
                    {
                        "http://127.0.0.1:5001/api/v1/model",
                        "http://localhost:5001/api/v1/model",
                        "http://127.0.0.1:5000/api/v1/model",
                        "http://localhost:5000/api/v1/model",
                        "http://127.0.0.1:5001/v1/models",
                        "http://localhost:5001/v1/models"
                    };
                    foreach (var url in koboldUrls)
                    {
                        tasks.Add(ProbeEndpointAsync(url, resDoc =>
                        {
                            if (resDoc.RootElement.TryGetProperty("result", out var resProp))
                            {
                                string? modelId = resProp.GetString();
                                if (!string.IsNullOrEmpty(modelId))
                                {
                                    AddModel("local-kobold", modelId);
                                }
                            }
                            else if (resDoc.RootElement.TryGetProperty("data", out var dataProp) && dataProp.ValueKind == JsonValueKind.Array)
                            {
                                foreach (var item in dataProp.EnumerateArray())
                                {
                                    string? modelId = null;
                                    if (item.TryGetProperty("id", out var itemIdProp)) modelId = itemIdProp.GetString();
                                    if (!string.IsNullOrEmpty(modelId))
                                    {
                                        AddModel("local-kobold", modelId);
                                    }
                                }
                            }
                        }));
                    }

                    await Task.WhenAll(tasks);
                    SendWebMessage(new { id, success = true, data = models.ToList() });
                }
                // ── AI Runner / llama.cpp dependency commands ───────────────
                else if (cmd == "llama_status")
                {
                    SendWebMessage(new { id, success = true, data = new
                    {
                        installed = _llamaManager.IsInstalled(),
                        installedVersion = _llamaManager.InstalledVersion,
                        ignoredVersion = _llamaManager.IgnoredVersion,
                        autoCheckUpdates = _llamaManager.AutoCheckUpdates,
                        binaryPath = _llamaManager.BinaryPath,
                        modelsPath = _llamaManager.ModelsPath,
                        running = _llamaManager.ListRunning()
                    } });
                }
                else if (cmd == "llama_check_update")
                {
                    try
                    {
                        var release = await _llamaManager.GetPreferredReleaseAsync();
                        bool hasUpdate = LlamaManager.IsNewerVersion(release.Version, _llamaManager.InstalledVersion);
                        bool ignored = !string.IsNullOrEmpty(_llamaManager.IgnoredVersion) &&
                                       string.Equals(release.Version, _llamaManager.IgnoredVersion, StringComparison.OrdinalIgnoreCase);
                        SendWebMessage(new { id, success = true, data = new
                        {
                            currentVersion = _llamaManager.InstalledVersion,
                            latestVersion = release.Version,
                            hasUpdate = hasUpdate && !ignored,
                            ignored = ignored,
                            releaseUrl = release.PageUrl
                        } });
                    }
                    catch (Exception ex)
                    {
                        Debug.WriteLine("llama_check_update: " + ex.Message);
                        SendWebMessage(new { id, success = false, error = "Unable to check for llama.cpp updates" });
                    }
                }
                else if (cmd == "llama_install" || cmd == "llama_update")
                {
                    string tag = doc.RootElement.TryGetProperty("tag", out var tg) ? tg.GetString() ?? "" : "";
                    try
                    {
                        await _llamaManager.InstallAsync(tag, p =>
                            SendWebMessage(new { id, success = true, progress = p }));
                        SendWebMessage(new { id, success = true, data = new
                        {
                            installedVersion = _llamaManager.InstalledVersion,
                            installed = _llamaManager.IsInstalled()
                        } });
                    }
                    catch (Exception ex)
                    {
                        Debug.WriteLine("llama_install: " + ex);
                        SendWebMessage(new { id, success = false, error = DescribeLlamaError(ex) });
                    }
                }
                else if (cmd == "llama_uninstall")
                {
                    try
                    {
                        _llamaManager.Uninstall();
                        SendWebMessage(new { id, success = true });
                    }
                    catch (Exception ex)
                    {
                        Debug.WriteLine("llama_uninstall: " + ex.Message);
                        SendWebMessage(new { id, success = false, error = "Unable to uninstall llama.cpp" });
                    }
                }
                else if (cmd == "llama_ignore_version")
                {
                    string version = doc.RootElement.TryGetProperty("version", out var vv) ? vv.GetString() ?? "" : "";
                    _llamaManager.SetIgnoredVersion(version);
                    SendWebMessage(new { id, success = true });
                }
                else if (cmd == "llama_set_auto_check")
                {
                    bool enabled = !doc.RootElement.TryGetProperty("enabled", out var ae) || ae.GetBoolean();
                    _llamaManager.SetAutoCheckUpdates(enabled);
                    SendWebMessage(new { id, success = true });
                }
                else if (cmd == "llama_list_models")
                {
                    SendWebMessage(new { id, success = true, data = _llamaManager.ListModels() });
                }
                else if (cmd == "llama_save_model")
                {
                    string fileName = doc.RootElement.TryGetProperty("fileName", out var fn) ? fn.GetString() ?? "" : "";
                    string modelId = doc.RootElement.TryGetProperty("id", out var mid) ? mid.GetString() ?? "" : "";
                    if (string.IsNullOrWhiteSpace(modelId)) modelId = fileName;
                    bool mmap = !doc.RootElement.TryGetProperty("mmap", out var mm) || mm.GetBoolean();
                    int contextSize = doc.RootElement.TryGetProperty("contextSize", out var cs) && cs.TryGetInt32(out var csv) ? csv : 4096;
                    int gpuLayers = doc.RootElement.TryGetProperty("gpuLayers", out var gl) && gl.TryGetInt32(out var glv) ? glv : -1;
                    int port = doc.RootElement.TryGetProperty("port", out var pt) && pt.TryGetInt32(out var ptv) ? ptv : 0;
                    string displayName = doc.RootElement.TryGetProperty("displayName", out var dn) ? dn.GetString() ?? "" : "";
                    string source = doc.RootElement.TryGetProperty("source", out var src) ? src.GetString() ?? "manual" : "manual";
                    string sourceId = doc.RootElement.TryGetProperty("sourceId", out var sid) ? sid.GetString() ?? "" : "";
                    bool useJinja = doc.RootElement.TryGetProperty("useJinja", out var jj) && jj.GetBoolean();
                    string mmproj = doc.RootElement.TryGetProperty("mmproj", out var mp) ? mp.GetString() ?? "" : "";
                    var shards = new List<string>();
                    if (doc.RootElement.TryGetProperty("shards", out var sh) && sh.ValueKind == JsonValueKind.Array)
                        foreach (var s in sh.EnumerateArray())
                            if (s.GetString() is string sv && !string.IsNullOrWhiteSpace(sv)) shards.Add(sv);
                    _llamaManager.SaveModelSettings(modelId, new LlamaManager.ModelSettings
                    {
                        Mmap = mmap, ContextSize = contextSize, GpuLayers = gpuLayers,
                        Port = port, DisplayName = displayName, Source = source, SourceId = sourceId,
                        UseJinja = useJinja, Mmproj = mmproj, Shards = shards
                    });
                    SendWebMessage(new { id, success = true });
                }
                else if (cmd == "llama_delete_model")
                {
                    string fileName = doc.RootElement.TryGetProperty("fileName", out var dfn) ? dfn.GetString() ?? "" : "";
                    try { _llamaManager.DeleteModel(fileName); SendWebMessage(new { id, success = true }); }
                    catch (Exception ex)
                    {
                        Debug.WriteLine("llama_delete_model: " + ex.Message);
                        SendWebMessage(new { id, success = false, error = "Unable to delete model file" });
                    }
                }
                else if (cmd == "llama_pick_model")
                {
                    var selectedPaths = new List<string>();
                    await Dispatcher.InvokeAsync(() =>
                    {
                        using var dialog = new System.Windows.Forms.OpenFileDialog
                        {
                            Filter = "GGUF model files (*.gguf)|*.gguf|All files (*.*)|*.*",
                            Title = "Select GGUF model file(s) (select all shards)",
                            Multiselect = true
                        };
                        if (dialog.ShowDialog() == System.Windows.Forms.DialogResult.OK)
                            selectedPaths.AddRange(dialog.FileNames);
                    });
                    if (selectedPaths.Count == 0)
                        SendWebMessage(new { id, success = false, error = "Canceled" });
                    else
                        SendWebMessage(new { id, success = true, data = new
                        {
                            paths = selectedPaths.ToArray(),
                            fileNames = selectedPaths.Select(Path.GetFileName).ToArray(),
                            // Backwards-compatible single-file fields.
                            path = selectedPaths[0],
                            fileName = Path.GetFileName(selectedPaths[0])
                        } });
                }
                else if (cmd == "llama_import_model" || cmd == "llama_import_models")
                {
                    var paths = new List<string>();
                    if (doc.RootElement.TryGetProperty("paths", out var pathsProp) && pathsProp.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var p in pathsProp.EnumerateArray())
                            if (p.GetString() is string pv && !string.IsNullOrWhiteSpace(pv)) paths.Add(pv);
                    }
                    else if (doc.RootElement.TryGetProperty("sourcePath", out var sp))
                    {
                        string single = sp.GetString() ?? "";
                        if (!string.IsNullOrWhiteSpace(single)) paths.Add(single);
                    }
                    try
                    {
                        if (paths.Count == 0) throw new InvalidOperationException("No files selected");
                        var ids = _llamaManager.ImportModels(paths);
                        SendWebMessage(new { id, success = true, data = new
                        {
                            ids = ids.ToArray(),
                            fileNames = paths.Select(Path.GetFileName).ToArray()
                        } });
                    }
                    catch (Exception ex)
                    {
                        Debug.WriteLine("llama_import_models: " + ex);
                        SendWebMessage(new { id, success = false, error = "Unable to import model files: " + ex.Message });
                    }
                }
                else if (cmd == "llama_start")
                {
                    string fileName = doc.RootElement.TryGetProperty("modelId", out var smi) ? smi.GetString() ?? "" : "";
                    if (string.IsNullOrWhiteSpace(fileName) &&
                        doc.RootElement.TryGetProperty("fileName", out var sfn))
                        fileName = sfn.GetString() ?? "";
                    int port = doc.RootElement.TryGetProperty("port", out var sp2) && sp2.TryGetInt32(out var spv) ? spv : 0;
                    bool mmap = !doc.RootElement.TryGetProperty("mmap", out var smm) || smm.GetBoolean();
                    int contextSize = doc.RootElement.TryGetProperty("contextSize", out var scs) && scs.TryGetInt32(out var scsv) ? scsv : 4096;
                    int gpuLayers = doc.RootElement.TryGetProperty("gpuLayers", out var sgl) && sgl.TryGetInt32(out var sglv) ? sglv : -1;
                    try
                    {
                        int actualPort = _llamaManager.Start(fileName, port, mmap, contextSize, gpuLayers);
                        SendWebMessage(new { id, success = true, data = new { instanceId = actualPort, port = actualPort } });
                    }
                    catch (Exception ex)
                    {
                        Debug.WriteLine("llama_start: " + ex);
                        SendWebMessage(new { id, success = false, error = DescribeLlamaError(ex, "start") });
                    }
                }
                else if (cmd == "llama_stop")
                {
                    int instanceId = doc.RootElement.TryGetProperty("instanceId", out var si) && si.TryGetInt32(out var siv) ? siv : 0;
                    try { _llamaManager.Stop(instanceId); SendWebMessage(new { id, success = true }); }
                    catch (Exception ex)
                    {
                        Debug.WriteLine("llama_stop: " + ex.Message);
                        SendWebMessage(new { id, success = false, error = "Unable to stop model" });
                    }
                }
                else if (cmd == "llama_stop_all")
                {
                    _llamaManager.StopAll();
                    SendWebMessage(new { id, success = true });
                }
                else if (cmd == "toggle_fullscreen")
                {
                    Dispatcher.Invoke(ToggleFullscreen);
                    SendWebMessage(new { id, success = true, data = new { isFullscreen = _isFullscreen } });
                }
                else if (cmd == "set_fullscreen")
                {
                    bool fs = doc.RootElement.TryGetProperty("fullscreen", out var fsProp) && fsProp.GetBoolean();
                    Dispatcher.Invoke(() => SetFullscreen(fs));
                    SendWebMessage(new { id, success = true, data = new { isFullscreen = _isFullscreen } });
                }
                else if (cmd == "is_fullscreen")
                {
                    SendWebMessage(new { id, success = true, data = new { isFullscreen = _isFullscreen } });
                }
                else if (cmd == "scan_installed_games")
                {
                    var games = await GameScannerService.ScanAllAsync();
                    GameProcessMonitor.Instance.RegisterGames(games);
                    foreach (var g in games) ApproveNativeExecutable(g.ExecutablePath);
                    SendWebMessage(new { id, success = true, data = new { games } });
                }
                else if (cmd == "launch_game")
                {
                    string gameId = doc.RootElement.TryGetProperty("gameId", out var gIdProp) ? gIdProp.GetString() ?? "" : "";
                    string platform = doc.RootElement.TryGetProperty("platform", out var pProp) ? pProp.GetString() ?? "" : "";
                    string? title = doc.RootElement.TryGetProperty("title", out var tProp) ? tProp.GetString() : null;
                    string? launchUri = doc.RootElement.TryGetProperty("launchUri", out var luProp) ? luProp.GetString() : null;
                    string? executablePath = doc.RootElement.TryGetProperty("executablePath", out var epProp) ? epProp.GetString() : null;
                    string? arguments = doc.RootElement.TryGetProperty("arguments", out var aProp) ? aProp.GetString() : null;
                    string? workingDirectory = doc.RootElement.TryGetProperty("workingDirectory", out var wdProp) ? wdProp.GetString() : null;
                    string? executableName = doc.RootElement.TryGetProperty("executableName", out var enProp) ? enProp.GetString() : null;

                    var req = new LaunchGameRequest
                    {
                        GameId = gameId,
                        Platform = platform,
                        Title = title,
                        LaunchUri = launchUri,
                        ExecutablePath = executablePath,
                        Arguments = arguments,
                        WorkingDirectory = workingDirectory,
                        ExecutableName = executableName
                    };

                    // Direct executable launches that were not discovered/selected natively, or that carry
                    // caller-supplied arguments, require explicit native user approval.
                    if (string.IsNullOrWhiteSpace(launchUri) && !string.IsNullOrWhiteSpace(executablePath) &&
                        (!IsNativeApprovedExecutable(executablePath) || !string.IsNullOrWhiteSpace(arguments)))
                    {
                        if (!ConfirmNativeExecution(
                                "Allow program launch?",
                                "A page requested to launch the following program:\n\n" + executablePath +
                                (string.IsNullOrWhiteSpace(arguments) ? "" : "\n\nArguments: " + arguments) +
                                "\n\nOnly allow this if you initiated it and recognise the program."))
                        {
                            SendWebMessage(new { id, success = false, data = new { success = false, message = "Launch was denied by the user", processId = (int?)null } });
                            return;
                        }
                    }

                    var result = await GameProcessMonitor.Instance.LaunchGameAsync(req);
                    SendWebMessage(new { id, success = result.Success, data = new { success = result.Success, message = result.Message, processId = result.ProcessId } });
                }
                else if (cmd == "pick_game_executable")
                {
                    PickGameResult? pickResult = null;
                    await System.Windows.Application.Current.Dispatcher.InvokeAsync(() =>
                    {
                        using var dialog = new System.Windows.Forms.OpenFileDialog
                        {
                            Title = "Select Game Executable",
                            Filter = "Executable Files (*.exe)|*.exe|All Files (*.*)|*.*",
                            Multiselect = false,
                            CheckFileExists = true
                        };

                        if (dialog.ShowDialog() == System.Windows.Forms.DialogResult.OK && !string.IsNullOrEmpty(dialog.FileName))
                        {
                            var exePath = dialog.FileName;
                            ApproveNativeExecutable(exePath);
                            string gameTitle = Path.GetFileNameWithoutExtension(exePath);
                            try
                            {
                                var fileVersion = FileVersionInfo.GetVersionInfo(exePath);
                                if (!string.IsNullOrWhiteSpace(fileVersion.FileDescription))
                                {
                                    gameTitle = fileVersion.FileDescription.Trim();
                                }
                                else if (!string.IsNullOrWhiteSpace(fileVersion.ProductName))
                                {
                                    gameTitle = fileVersion.ProductName.Trim();
                                }
                            }
                            catch { }

                            var iconDataUrl = GameIconExtractor.ExtractIconAsDataUrl(exePath);

                            pickResult = new PickGameResult
                            {
                                Title = gameTitle,
                                ExecutablePath = exePath,
                                IconDataUrl = iconDataUrl
                            };
                        }
                    });

                    SendWebMessage(new { id, success = true, data = pickResult });
                }
                else if (cmd == "get_game_icon")
                {
                    string exePath = doc.RootElement.TryGetProperty("executablePath", out var ep) ? ep.GetString() ?? "" : "";
                    string? gameId = doc.RootElement.TryGetProperty("gameId", out var gi) ? gi.GetString() : null;

                    var iconDataUrl = await GameIconExtractor.ExtractIconAsDataUrlAsync(exePath, gameId);
                    SendWebMessage(new { id, success = true, data = new { iconDataUrl } });
                }
                else if (cmd == "get_running_games")
                {
                    var sessions = GameProcessMonitor.Instance.GetRunningSessions();
                    var runningGames = sessions.Select(s => new
                    {
                        gameId = s.GameId,
                        title = s.Title,
                        platform = s.Platform,
                        elapsedSeconds = s.ElapsedSeconds,
                        totalSessionSeconds = s.TotalSessionSeconds,
                        startedAt = s.StartedAt.ToString("o")
                    }).ToList();

                    SendWebMessage(new { id, success = true, data = new { runningGames } });
                }
                else if (cmd == "get_drives")
                {
                    var drives = await Task.Run(() =>
                    {
                        var result = new List<object>();
                        foreach (var drive in DriveInfo.GetDrives())
                        {
                            try
                            {
                                if (drive.IsReady)
                                {
                                    result.Add(new
                                    {
                                        name = drive.Name,
                                        label = string.IsNullOrWhiteSpace(drive.VolumeLabel) ? drive.Name : drive.VolumeLabel,
                                        driveType = drive.DriveType.ToString(),
                                        totalBytes = drive.TotalSize,
                                        freeBytes = drive.TotalFreeSpace,
                                        usedBytes = drive.TotalSize - drive.TotalFreeSpace,
                                        rootPath = drive.RootDirectory.FullName
                                    });
                                }
                            }
                            catch { }
                        }
                        return result;
                    });
                    SendWebMessage(new { id, success = true, data = drives });
                }
                else if (cmd == "scan_disk_usage")
                {
                    string rootPath = doc.RootElement.TryGetProperty("rootPath", out var rpProp) ? rpProp.GetString() ?? "" : "";
                    if (string.IsNullOrEmpty(rootPath)) throw new Exception("rootPath is required");

                    // System folders to skip (non-system files only)
                    var systemFolders = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
                    {
                        "Windows", "Program Files", "Program Files (x86)", "ProgramData",
                        "$Recycle.Bin", "Recovery", "System Volume Information", "boot", "EFI"
                    };

                    var folderSizes = new System.Collections.Concurrent.ConcurrentDictionary<string, long>(StringComparer.OrdinalIgnoreCase);
                    var topFiles = new System.Collections.Concurrent.ConcurrentBag<object>();
                    long totalScanned = 0;

                    await Task.Run(() =>
                    {
                        // Build list of top-level non-system dirs to scan
                        var rootDir = new DirectoryInfo(rootPath);
                        var dirsToScan = new List<DirectoryInfo>();

                        try
                        {
                            foreach (var subDir in rootDir.EnumerateDirectories())
                            {
                                if (systemFolders.Contains(subDir.Name)) continue;
                                if (subDir.Attributes.HasFlag(FileAttributes.System)) continue;
                                dirsToScan.Add(subDir);
                            }
                            // Also include files directly at root
                            dirsToScan.Add(rootDir);
                        }
                        catch { }

                        void ScanDirectory(DirectoryInfo dir, bool isRoot)
                        {
                            long dirSize = 0;
                            try
                            {
                                foreach (var file in dir.EnumerateFiles("*", SearchOption.AllDirectories))
                                {
                                    try
                                    {
                                        if (file.Attributes.HasFlag(FileAttributes.System)) continue;
                                        long size = file.Length;
                                        dirSize += size;
                                        Interlocked.Add(ref totalScanned, 1);

                                        // Track top files (keep any file > 10MB for top files list)
                                        if (size > 10 * 1024 * 1024)
                                        {
                                            topFiles.Add(new
                                            {
                                                path = file.FullName,
                                                name = file.Name,
                                                directory = file.DirectoryName ?? "",
                                                sizeBytes = size,
                                                extension = file.Extension.ToLowerInvariant()
                                            });
                                        }
                                    }
                                    catch { }
                                }
                            }
                            catch { }

                            if (!isRoot && dirSize > 0)
                            {
                                folderSizes.TryAdd(dir.FullName, dirSize);
                            }
                        }

                        // Also enumerate files at root level for top files
                        try
                        {
                            foreach (var file in rootDir.EnumerateFiles())
                            {
                                try
                                {
                                    if (file.Attributes.HasFlag(FileAttributes.System)) continue;
                                    long size = file.Length;
                                    if (size > 10 * 1024 * 1024)
                                    {
                                        topFiles.Add(new
                                        {
                                            path = file.FullName,
                                            name = file.Name,
                                            directory = file.DirectoryName ?? "",
                                            sizeBytes = size,
                                            extension = file.Extension.ToLowerInvariant()
                                        });
                                    }
                                }
                                catch { }
                            }
                        }
                        catch { }

                        // Parallel scan of non-system directories
                        var parallelOptions = new ParallelOptions { MaxDegreeOfParallelism = Environment.ProcessorCount };
                        try
                        {
                            Parallel.ForEach(dirsToScan.Where(d => d.FullName != rootDir.FullName), parallelOptions, dir =>
                            {
                                ScanDirectory(dir, false);
                            });
                        }
                        catch { }
                    });

                    var sortedFolders = folderSizes
                        .OrderByDescending(kv => kv.Value)
                        .Take(200)
                        .Select(kv => new { path = kv.Key, name = Path.GetFileName(kv.Key), sizeBytes = kv.Value })
                        .ToList();

                    var sortedTopFiles = topFiles
                        .OrderByDescending(f => ((dynamic)f).sizeBytes)
                        .Take(100)
                        .ToList();

                    // Safe-to-delete system caches inside normally-skipped
                    // folders (shader caches, temp, update download, etc.).
                    // Only verified-regenerable locations are measured;
                    // driver/system files are never listed. Delete CONTENTS
                    // only — folders themselves must remain.
                    var safeEntries = new List<(string id, string path, string name, long sizeBytes, long fileCount)>();
                    try
                    {
                        var candidates = new List<(string id, string path, bool explorerCacheOnly)>();
                        var usersRoot = Path.Combine(rootPath, "Users");
                        if (Directory.Exists(usersRoot))
                        {
                            string[] userDirs = Array.Empty<string>();
                            try { userDirs = Directory.GetDirectories(usersRoot); } catch { }
                            foreach (var userDir in userDirs)
                            {
                                var local = Path.Combine(userDir, "AppData", "Local");
                                var localLow = Path.Combine(userDir, "AppData", "LocalLow");
                                // NVIDIA shader compilation caches (officially regenerable)
                                candidates.Add(("nvidia-dxcache", Path.Combine(local, "NVIDIA", "DXCache"), false));
                                candidates.Add(("nvidia-glcache", Path.Combine(local, "NVIDIA", "GLCache"), false));
                                candidates.Add(("nvidia-nv-cache", Path.Combine(local, "NVIDIA Corporation", "NV_Cache"), false));
                                candidates.Add(("nvidia-perdriver-dxcache", Path.Combine(localLow, "NVIDIA", "PerDriverVersion", "DXCache"), false));
                                candidates.Add(("nvidia-optix-cache", Path.Combine(local, "NVIDIA", "OptixCache"), false));
                                // AMD shader caches
                                candidates.Add(("amd-dxcache", Path.Combine(local, "AMD", "DxCache"), false));
                                candidates.Add(("amd-dxccache", Path.Combine(local, "AMD", "DxcCache"), false));
                                candidates.Add(("amd-vkcache", Path.Combine(local, "AMD", "VkCache"), false));
                                // Intel shader cache
                                candidates.Add(("intel-shader-cache", Path.Combine(localLow, "Intel", "ShaderCache"), false));
                                // Windows DirectX Shader Cache (vendor-neutral)
                                candidates.Add(("d3d-shader-cache", Path.Combine(local, "D3DSCache"), false));
                                // Per-user temp
                                candidates.Add(("user-temp", Path.Combine(local, "Temp"), false));
                                // Explorer thumbnail/icon caches (thumbcache_*.db / iconcache_*.db only)
                                candidates.Add(("thumbnail-cache", Path.Combine(local, "Microsoft", "Windows", "Explorer"), true));
                            }
                        }
                        candidates.Add(("windows-temp", Path.Combine(rootPath, "Windows", "Temp"), false));
                        candidates.Add(("windows-update-download", Path.Combine(rootPath, "Windows", "SoftwareDistribution", "Download"), false));
                        candidates.Add(("recycle-bin", Path.Combine(rootPath, "$Recycle.Bin"), false));
                        candidates.Add(("programdata-nvidia-nv-cache", Path.Combine(rootPath, "ProgramData", "NVIDIA Corporation", "NV_Cache"), false));
                        candidates.Add(("windows-old", Path.Combine(rootPath, "Windows.old"), false));
                        candidates.Add(("windows-bt", Path.Combine(rootPath, "$Windows.~BT"), false));
                        candidates.Add(("windows-ws", Path.Combine(rootPath, "$Windows.~WS"), false));
                        candidates.Add(("windows-winreagent", Path.Combine(rootPath, "$WinREAgent"), false));

                        foreach (var (cid, cpath, explorerOnly) in candidates)
                        {
                            try
                            {
                                if (!Directory.Exists(cpath)) continue;
                                long size = 0;
                                long count = 0;
                                if (explorerOnly)
                                {
                                    foreach (var file in new DirectoryInfo(cpath).EnumerateFiles())
                                    {
                                        try
                                        {
                                            var fn = file.Name;
                                            if (!fn.StartsWith("thumbcache_", StringComparison.OrdinalIgnoreCase)
                                                && !fn.StartsWith("iconcache_", StringComparison.OrdinalIgnoreCase))
                                                continue;
                                            size += file.Length;
                                            count++;
                                        }
                                        catch { }
                                    }
                                }
                                else
                                {
                                    foreach (var file in new DirectoryInfo(cpath).EnumerateFiles("*", SearchOption.AllDirectories))
                                    {
                                        try
                                        {
                                            size += file.Length;
                                            count++;
                                        }
                                        catch { }
                                    }
                                }
                                if (count > 0 && size > 0)
                                {
                                    safeEntries.Add((cid, cpath, Path.GetFileName(cpath) ?? cpath, size, count));
                                    Interlocked.Add(ref totalScanned, count);
                                }
                            }
                            catch { }
                        }
                    }
                    catch { }

                    var sortedSafeCleanup = safeEntries
                        .OrderByDescending(e => e.sizeBytes)
                        .Select(e => new { id = e.id, path = e.path, name = e.name, sizeBytes = e.sizeBytes, fileCount = e.fileCount })
                        .ToList();

                    SendWebMessage(new { id, success = true, data = new { folders = sortedFolders, topFiles = sortedTopFiles, totalScanned, safeCleanup = sortedSafeCleanup } });
                }
                else if (cmd == "open_in_explorer")
                {
                    string explorerPath = doc.RootElement.TryGetProperty("path", out var epProp) ? epProp.GetString() ?? "" : "";
                    if (!string.IsNullOrEmpty(explorerPath))
                    {
                        await Task.Run(() =>
                        {
                            try
                            {
                                // If it's a file, select it in explorer. If directory, open it.
                                bool isFile = File.Exists(explorerPath);
                                if (isFile)
                                {
                                    Process.Start(new ProcessStartInfo
                                    {
                                        FileName = "explorer.exe",
                                        Arguments = $"/select,\"{explorerPath}\"",
                                        UseShellExecute = true
                                    });
                                }
                                else
                                {
                                    Process.Start(new ProcessStartInfo
                                    {
                                        FileName = "explorer.exe",
                                        Arguments = $"\"{explorerPath}\"",
                                        UseShellExecute = true
                                    });
                                }
                            }
                            catch { }
                        });
                    }
                    SendWebMessage(new { id, success = true });
                }
            }
            catch (Exception ex)
            {
                if (!string.IsNullOrEmpty(id))
                {
                    SendWebMessage(new { id, success = false, error = ex.Message });
                }
                else
                {
                    Debug.WriteLine("Command Error: " + ex.Message);
                }
            }
        }
        catch (Exception ex)
        {
            Debug.WriteLine("WebMessage Error: " + ex.Message);
        }
    }

    private string GetValidatedPath(string path)
    {
        if (_workingDirectory == null) throw new Exception("Working directory not set");
        
        string fullPath = Path.GetFullPath(Path.Combine(_workingDirectory, path));
        string workingDirFull = Path.GetFullPath(_workingDirectory);
        if (!workingDirFull.EndsWith(Path.DirectorySeparatorChar.ToString()))
        {
            workingDirFull += Path.DirectorySeparatorChar;
        }
        
        if (!fullPath.StartsWith(workingDirFull, StringComparison.OrdinalIgnoreCase) && 
            !fullPath.Equals(Path.GetFullPath(_workingDirectory), StringComparison.OrdinalIgnoreCase))
        {
            throw new Exception("Path traversal detected");
        }
        return fullPath;
    }

    private static void OpenExternalUrl(string url)
    {
        if (!NativeSecurity.IsWebUrl(url)) return;
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)) return;
        if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) return;
        // It is recommended to further restrict allowed hosts using a whitelist of known-safe domains.
        try { Process.Start(new ProcessStartInfo { FileName = uri.AbsoluteUri, UseShellExecute = true }); }
        catch (Exception ex) { Debug.WriteLine("Could not open browser: " + ex.Message); }
    }

    private static string DescribeLlamaError(Exception ex, string operation = "install")
    {
        string message = ex.Message ?? "";
        if (message.IndexOf("403", StringComparison.Ordinal) >= 0 ||
            message.IndexOf("rate limit", StringComparison.OrdinalIgnoreCase) >= 0)
            return "GitHub API rate limit reached. Please try again later.";
        if (ex is System.ComponentModel.Win32Exception &&
            (message.IndexOf("entry point", StringComparison.OrdinalIgnoreCase) >= 0 ||
             message.IndexOf("procedure", StringComparison.OrdinalIgnoreCase) >= 0))
            return "The llama.cpp build is missing a required DLL entry point. Reinstall llama.cpp from Dependencies Manager.";
        if (message.IndexOf("exited immediately", StringComparison.OrdinalIgnoreCase) >= 0 ||
            message.IndexOf("startup check", StringComparison.OrdinalIgnoreCase) >= 0 ||
            message.IndexOf("incompatible", StringComparison.OrdinalIgnoreCase) >= 0)
        {
            message = System.Text.RegularExpressions.Regex.Replace(message, @"https?://\S+", "").Trim();
            return "Could not start llama.cpp. " + (message.Length > 240 ? message.Substring(0, 240) : message);
        }
        if (ex is System.Net.Http.HttpRequestException)
            return "Could not reach GitHub. Check your internet connection and try again.";
        if (ex is System.Text.Json.JsonException)
            return "Could not read release information from GitHub. Please try again.";
        if (ex is System.IO.IOException)
            return "Could not write llama.cpp files. Check free disk space and antivirus settings.";
        if (message.IndexOf("No compatible", StringComparison.OrdinalIgnoreCase) >= 0)
            return "No compatible llama.cpp build is available from the official releases.";
        if (message.IndexOf("integrity", StringComparison.OrdinalIgnoreCase) >= 0 ||
            message.IndexOf("size mismatch", StringComparison.OrdinalIgnoreCase) >= 0)
            return "The downloaded file failed verification. Please try again.";
        // Strip URLs and keep the message short; the full detail is logged above.
        message = System.Text.RegularExpressions.Regex.Replace(message, @"https?://\S+", "").Trim();
        string verb = operation == "start" ? "start" : "install";
        return $"Could not {verb} llama.cpp: " + (message.Length > 140 ? message.Substring(0, 140) : message);
    }

    private void SendWebMessage(object payload)
    {
        // WebView2's COM objects must be used on the UI thread. Async bridge
        // handlers can complete on a thread-pool thread (especially when the
        // awaited work uses ConfigureAwait(false)); marshal the reply back
        // before posting or it is silently dropped.
        if (!Dispatcher.CheckAccess())
        {
            Dispatcher.Invoke(() => SendWebMessage(payload));
            return;
        }
        try
        {
            if (webView.CoreWebView2 == null || !NativeSecurity.IsTrustedOrigin(webView.CoreWebView2.Source)) return;
            string json = JsonSerializer.Serialize(payload);
            webView.CoreWebView2.PostWebMessageAsJson(json);
        }
        catch (Exception ex) { Debug.WriteLine("SendWebMessage Error: " + ex.Message); }
    }

    private bool _isFullscreen = false;
    private WindowState _previousWindowState = WindowState.Normal;
    private WindowStyle _previousWindowStyle = WindowStyle.SingleBorderWindow;
    private ResizeMode _previousResizeMode = ResizeMode.CanResize;
    private DateTime _lastToggleTime = DateTime.MinValue;

    private void SetFullscreen(bool fullscreen)
    {
        if (!Dispatcher.CheckAccess())
        {
            Dispatcher.Invoke(() => SetFullscreen(fullscreen));
            return;
        }

        if (_isFullscreen == fullscreen) return;
        ToggleFullscreen();
    }

    private void ToggleFullscreen()
    {
        if (!Dispatcher.CheckAccess())
        {
            Dispatcher.Invoke(ToggleFullscreen);
            return;
        }

        if ((DateTime.UtcNow - _lastToggleTime).TotalMilliseconds < 250)
            return;
        _lastToggleTime = DateTime.UtcNow;

        if (!_isFullscreen)
        {
            _previousWindowState = WindowState;
            _previousWindowStyle = WindowStyle;
            _previousResizeMode = ResizeMode;

            WindowStyle = WindowStyle.None;
            ResizeMode = ResizeMode.NoResize;
            if (WindowState == WindowState.Maximized)
            {
                WindowState = WindowState.Normal;
            }
            WindowState = WindowState.Maximized;
            _isFullscreen = true;
        }
        else
        {
            WindowStyle = _previousWindowStyle;
            ResizeMode = _previousResizeMode;
            WindowState = _previousWindowState == WindowState.Minimized ? WindowState.Normal : _previousWindowState;
            _isFullscreen = false;
        }
    }

    private void InitializeUpdateTimer()
    {
        _updateCheckTimer = new DispatcherTimer
        {
            Interval = TimeSpan.FromSeconds(30)
        };
        _updateCheckTimer.Tick += async (_, _) => await CheckForUpdatesPeriodicAsync();
        _updateCheckTimer.Start();
    }

    private async Task CheckForUpdatesPeriodicAsync()
    {
        // Do not check for updates when the app is in the background (minimized or not visible)
        if (WindowState == WindowState.Minimized || !IsVisible)
        {
            return;
        }

        if (_isCheckingUpdates) return;
        _isCheckingUpdates = true;

        try
        {
            var (hasUpdate, downloadUrl, _) = await _updateManager.CheckForUpdatesAsync();
            if (hasUpdate && !string.IsNullOrWhiteSpace(downloadUrl))
            {
                _updateCheckTimer?.Stop();
                await _updateManager.DownloadAndRunInstallerAsync(downloadUrl);
            }
        }
        catch (Exception ex)
        {
            Debug.WriteLine($"Periodic update check failed: {ex.Message}");
        }
        finally
        {
            _isCheckingUpdates = false;
        }
    }

    private void MainWindow_Closing(object? sender, CancelEventArgs e)
    {
        _updateCheckTimer?.Stop();
        GameProcessMonitor.Instance.Stop();
        _llamaManager.StopAll();
    }
}
