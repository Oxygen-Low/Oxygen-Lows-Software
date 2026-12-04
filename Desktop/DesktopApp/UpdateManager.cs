using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Text.Json;
using System.Threading.Tasks;

namespace DesktopApp
{
    public class UpdateManager
    {
        private const string GitHubApiUrl = "https://api.github.com/repos/Oxygen-Low/Oxygen-Lows-Software/releases/latest";
        private static readonly string CurrentVersion = GetCurrentVersion();

        private const string InstallerAssetName = "OxygenLowsSoftware_Installer.exe";
        private const string SignatureAssetName = "OxygenLowsSoftware_Installer.exe.sig";
        private const string SignatureContext = "oxygen-lows-software-update-v1";
        private const int MaxSignatureAssetSize = 1024;

        /// <summary>
        /// Base64-encoded SubjectPublicKeyInfo of the ECDSA P-256 update-signing public key.
        /// The matching private key must be held independently of the GitHub release
        /// authority and CI release credentials. While this value is empty, updates are
        /// refused (fail closed) because no publisher identity can be established.
        /// </summary>
        // SHA-256 fingerprint: b1c7f1c91103fdf045bbfe1508390dfe6045f1f22ffd3855a0afc6095482056f
        internal static readonly string UpdateSigningPublicKey = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE1X8mTBLZZzjowHhscypleuAqi8YYtQ0q4eCueFdAQhZLAVxSKTygrqTFs0Nfbf1z8XpqSGP8U/X1tpIQPz9yqA==";

        private string? _verifiedUrl;
        private string? _verifiedDigest;
        private string? _verifiedSignatureUrl;
        private string? _verifiedVersion;
        private long _verifiedSize;
        public string Version => CurrentVersion;

        /// <summary>
        /// Verifies a detached ECDSA P-256/SHA-256 signature (DER encoded, base64 text) over the
        /// canonical statement binding the release version to the SHA-256 digest of the installer.
        /// </summary>
        internal static bool VerifyUpdateSignature(string version, string sha256Hex, string signatureBase64, string publicKeyBase64)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(publicKeyBase64) || string.IsNullOrWhiteSpace(version) ||
                    string.IsNullOrWhiteSpace(signatureBase64)) return false;
                var signature = Convert.FromBase64String(signatureBase64.Trim());
                var message = System.Text.Encoding.UTF8.GetBytes(
                    $"{SignatureContext}\n{version}\n{sha256Hex.ToLowerInvariant()}\n");
                using var key = ECDsa.Create();
                key.ImportSubjectPublicKeyInfo(Convert.FromBase64String(publicKeyBase64), out _);
                if (key.KeySize != 256) return false;
                return key.VerifyData(message, signature, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
            }
            catch
            {
                return false;
            }
        }

        private static async Task<HttpResponseMessage> GetReleaseAssetAsync(HttpClient client, string url, CancellationToken token)
        {
            string currentUrl = url;
            for (int redirects = 0; redirects <= 5; redirects++)
            {
                if (!IsDownloadUrl(currentUrl)) throw new InvalidOperationException("Invalid update destination");
                var response = await client.GetAsync(currentUrl, HttpCompletionOption.ResponseHeadersRead, token);
                if ((int)response.StatusCode >= 300 && (int)response.StatusCode < 400)
                {
                    var location = response.Headers.Location;
                    response.Dispose();
                    if (location == null || redirects == 5) throw new InvalidOperationException("Invalid update redirect");
                    currentUrl = new Uri(new Uri(currentUrl), location).AbsoluteUri;
                    continue;
                }
                try { response.EnsureSuccessStatusCode(); }
                catch { response.Dispose(); throw; }
                return response;
            }
            throw new InvalidOperationException("No update response");
        }

        public static bool IsReleaseUrl(string value) =>
            Uri.TryCreate(value, UriKind.Absolute, out var uri) && uri.Scheme == "https" &&
            uri.Port == 443 && string.IsNullOrEmpty(uri.UserInfo) && uri.Host == "github.com" &&
            uri.AbsolutePath.StartsWith("/Oxygen-Low/Oxygen-Lows-Software/releases/download/", StringComparison.Ordinal);

        public static bool IsDownloadUrl(string value) => IsReleaseUrl(value) ||
            (Uri.TryCreate(value, UriKind.Absolute, out var uri) && uri.Scheme == "https" &&
             uri.Port == 443 && string.IsNullOrEmpty(uri.UserInfo) &&
             (uri.Host == "release-assets.githubusercontent.com" || uri.Host == "objects.githubusercontent.com"));

        private static string GetCurrentVersion()
        {
            try
            {
                var version = Assembly.GetExecutingAssembly().GetName().Version;
                if (version != null)
                {
                    return $"{version.Major}.{version.Minor}.{version.Build}";
                }
            }
            catch
            {
            }
            return "1.1.0";
        }

        public async Task<(bool HasUpdate, string? DownloadUrl, string? Version)> CheckForUpdatesAsync()
        {
            _verifiedUrl = null;
            _verifiedDigest = null;
            _verifiedSignatureUrl = null;
            _verifiedVersion = null;
            _verifiedSize = 0;
            // Without a pinned publisher key no update can be authenticated.
            if (string.IsNullOrWhiteSpace(UpdateSigningPublicKey)) return (false, null, null);
            try
            {
                using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
                client.DefaultRequestHeaders.UserAgent.Add(new ProductInfoHeaderValue("DesktopApp", CurrentVersion));
                
                var response = await GitHubReleaseCache.GetAsync(GitHubApiUrl, client);
                using var document = JsonDocument.Parse(response);
                
                var root = document.RootElement;
                if (!root.TryGetProperty("tag_name", out var tagElement)) return (false, null, null);
                
                var latestVersion = tagElement.GetString()?.TrimStart('v');
                if (latestVersion == null || !IsNewerVersion(latestVersion, CurrentVersion)) return (false, null, null);

                if (!root.TryGetProperty("assets", out var assetsElement)) return (false, null, null);
                
                string? installerUrl = null, installerDigest = null, signatureUrl = null;
                long installerSize = 0;
                foreach (var asset in assetsElement.EnumerateArray())
                {
                    if (!asset.TryGetProperty("name", out var nameElement) ||
                        !asset.TryGetProperty("browser_download_url", out var urlElement)) continue;
                    var name = nameElement.GetString();
                    var url = urlElement.GetString();
                    var size = asset.TryGetProperty("size", out var z) ? z.GetInt64() : 0;
                    if (url == null || !IsReleaseUrl(url)) continue;
                    if (name == InstallerAssetName && installerUrl == null)
                    {
                        var digest = asset.TryGetProperty("digest", out var d) ? d.GetString() : null;
                        if (size <= 0 || size > 512L * 1024 * 1024) continue;
                        if (digest != null && !System.Text.RegularExpressions.Regex.IsMatch(digest, "^sha256:[0-9a-fA-F]{64}$")) continue;
                        installerUrl = url;
                        installerDigest = digest != null ? digest.Substring(7) : null;
                        installerSize = size;
                    }
                    else if (name == SignatureAssetName && signatureUrl == null)
                    {
                        if (size <= 0 || size > MaxSignatureAssetSize) continue;
                        signatureUrl = url;
                    }
                }

                // A detached publisher signature is mandatory; unsigned releases are never offered.
                if (installerUrl != null && signatureUrl != null)
                {
                    _verifiedUrl = installerUrl;
                    _verifiedDigest = installerDigest;
                    _verifiedSignatureUrl = signatureUrl;
                    _verifiedVersion = latestVersion;
                    _verifiedSize = installerSize;
                    return (true, installerUrl, latestVersion);
                }

                return (false, null, null);
            }
            catch (Exception ex)
            {
                Debug.WriteLine($"Error checking for updates: {ex.Message}");
                return (false, null, null);
            }
        }

        private static bool IsNewerVersion(string latestVersion, string currentVersion)
        {
            return System.Version.TryParse(latestVersion, out var latest) &&
                   System.Version.TryParse(currentVersion, out var current) &&
                   latest > current;
        }

        public async Task DownloadAndRunInstallerAsync(string downloadUrl, Action<int>? progressCallback = null)
        {
            var release = await CheckForUpdatesAsync();
            if (!release.HasUpdate || downloadUrl != _verifiedUrl)
                throw new InvalidOperationException("Update is not a verified release asset");
            var expectedDigest = _verifiedDigest;
            var expectedSize = _verifiedSize;
            var signatureUrl = _verifiedSignatureUrl;
            var releaseVersion = _verifiedVersion;
            if (string.IsNullOrWhiteSpace(UpdateSigningPublicKey) || signatureUrl == null || releaseVersion == null)
                throw new InvalidOperationException("Update is not signed by a trusted publisher");
            var tempDirectory = Directory.CreateTempSubdirectory("OxygenUpdate-");
            var tempFile = Path.Combine(tempDirectory.FullName, "installer.exe");
            try
            {
                using var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false });
                using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(5));

                // Fetch the detached signature first so that unsigned releases are rejected before the installer is downloaded.
                string signatureText;
                using (var signatureResponse = await GetReleaseAssetAsync(client, signatureUrl, timeout.Token))
                {
                    using var signatureStream = await signatureResponse.Content.ReadAsStreamAsync(timeout.Token);
                    var signatureBuffer = new byte[MaxSignatureAssetSize + 1];
                    int signatureLength = 0, signatureRead;
                    while (signatureLength < signatureBuffer.Length &&
                           (signatureRead = await signatureStream.ReadAsync(signatureBuffer.AsMemory(signatureLength), timeout.Token)) != 0)
                        signatureLength += signatureRead;
                    if (signatureLength == 0 || signatureLength > MaxSignatureAssetSize)
                        throw new InvalidOperationException("Invalid update signature");
                    signatureText = System.Text.Encoding.UTF8.GetString(signatureBuffer, 0, signatureLength);
                }

                string installerSha256;
                {
                    using var response = await GetReleaseAssetAsync(client, downloadUrl, timeout.Token);
                    using var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
                    using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
                    using (var output = new FileStream(tempFile, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        var buffer = new byte[8192];
                        long totalRead = 0;
                        int read;
                        while ((read = await stream.ReadAsync(buffer, timeout.Token)) != 0)
                        {
                            totalRead += read;
                            if (totalRead > expectedSize) throw new InvalidOperationException("Update size mismatch");
                            hash.AppendData(buffer, 0, read);
                            await output.WriteAsync(buffer.AsMemory(0, read), timeout.Token);
                            progressCallback?.Invoke((int)(totalRead * 100 / expectedSize));
                        }
                        if (totalRead != expectedSize)
                            throw new InvalidOperationException("Update size mismatch");
                        var actualHash = hash.GetHashAndReset();
                        if (expectedDigest != null && !CryptographicOperations.FixedTimeEquals(actualHash, Convert.FromHexString(expectedDigest)))
                            throw new InvalidOperationException("Update integrity check failed");
                        installerSha256 = Convert.ToHexString(actualHash).ToLowerInvariant();
                    }
                }
                if (!VerifyUpdateSignature(releaseVersion, installerSha256, signatureText, UpdateSigningPublicKey))
                    throw new InvalidOperationException("Update publisher signature verification failed");
                Process.Start(new ProcessStartInfo { FileName = tempFile, Arguments = "--update", UseShellExecute = true });
                Environment.Exit(0);
            }
            catch
            {
                tempDirectory.Delete(recursive: true);
                throw;
            }
        }
    }
}
