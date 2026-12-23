using DesktopApp;

static void Check(bool value) { if (!value) throw new Exception("Security regression"); }
Check(NativeSecurity.IsTrustedOrigin("https://oxygenlow.com/path"));
Check(NativeSecurity.IsTrustedOrigin("https://www.oxygenlow.com:443/"));
foreach (var url in new[] { "https://oxygenlow.com.evil.example/", "https://oxygenlow.com@evil.example/", "http://oxygenlow.com/", "https://oxygenlow.com:444/", "file:///tmp/test", "data:text/html,test", "https://evil.example/" })
    Check(!NativeSecurity.IsTrustedOrigin(url));
Check(!NativeSecurity.IsWebUrl("file:///C:/Windows/system32/cmd.exe"));
Check(!NativeSecurity.IsWebUrl("powershell:payload"));
Check(UpdateManager.IsReleaseUrl("https://github.com/Oxygen-Low/Oxygen-Lows-Software/releases/download/v1/app.exe"));
foreach (var url in new[] { "http://github.com/Oxygen-Low/Oxygen-Lows-Software/releases/download/v1/app.exe", "https://github.com/attacker/repo/releases/download/v1/app.exe", "https://evil.example/app.exe", "https://github.com:444/Oxygen-Low/Oxygen-Lows-Software/releases/download/v1/app.exe" })
    Check(!UpdateManager.IsDownloadUrl(url));
Console.WriteLine("Native origin and release destination security checks passed.");
{
    using var signer = System.Security.Cryptography.ECDsa.Create(System.Security.Cryptography.ECCurve.NamedCurves.nistP256);
    var publicKey = Convert.ToBase64String(signer.ExportSubjectPublicKeyInfo());
    const string hashHex = "aa00aa00aa00aa00aa00aa00aa00aa00aa00aa00aa00aa00aa00aa00aa00aa00";
    var statement = System.Text.Encoding.UTF8.GetBytes($"oxygen-lows-software-update-v1\n2.0.0\n{hashHex}\n");
    var sig = Convert.ToBase64String(signer.SignData(statement, System.Security.Cryptography.HashAlgorithmName.SHA256, System.Security.Cryptography.DSASignatureFormat.Rfc3279DerSequence));
    using var other = System.Security.Cryptography.ECDsa.Create(System.Security.Cryptography.ECCurve.NamedCurves.nistP256);
    Check(UpdateManager.VerifyUpdateSignature("2.0.0", hashHex, sig, publicKey));
    Check(!UpdateManager.VerifyUpdateSignature("2.0.1", hashHex, sig, publicKey));
    Check(!UpdateManager.VerifyUpdateSignature("2.0.0", hashHex.Replace("aa", "bb"), sig, publicKey));
    Check(!UpdateManager.VerifyUpdateSignature("2.0.0", hashHex, sig, Convert.ToBase64String(other.ExportSubjectPublicKeyInfo())));
    Check(!UpdateManager.VerifyUpdateSignature("2.0.0", hashHex, "", publicKey));
    Check(!UpdateManager.VerifyUpdateSignature("2.0.0", hashHex, sig, ""));
}
Console.WriteLine("Update publisher signature checks passed.");
const string digest = "sha256:85ff8bb475b84b972f6c6452bde49615cd93d80df863b8a593e44c800835efe4";
const string officialUrl = "https://github.com/ggml-org/llama.cpp/releases/download/b13668/llama-b13668-bin-win-cpu-x64.zip";
var release = LlamaManager.ParseRelease($$"""
{
  "tag_name": "b13668",
  "assets": [
    { "name": "llama-b13668-bin-win-cuda-12.4-x64.zip", "browser_download_url": "{{officialUrl}}", "size": 123, "digest": "{{digest}}" },
    { "name": "cudart-llama-bin-win-cuda-12.4-x64.zip", "browser_download_url": "{{officialUrl}}", "size": 123, "digest": "{{digest}}" },
    { "name": "llama-b13668-bin-android-arm64.tar.gz", "browser_download_url": "{{officialUrl}}", "size": 123, "digest": "{{digest}}" },
    { "name": "llama-b13668-bin-win-cpu-x64.zip", "browser_download_url": "{{officialUrl}}", "size": 27763004, "digest": "{{digest}}" }
  ]
}
""");
Check(release.Tag == "b13668" && release.Version == "13668");
Check(release.Assets.Count == 1);
Check(release.Assets[0].Name == "llama-b13668-bin-win-cpu-x64.zip");
Check(release.Assets[0].Digest == digest);
Check(LlamaManager.ParseRelease("""{"tag_name":"v1.2.0","assets":[{"name":"nightly-tag.txt","browser_download_url":"https://github.com/ggml-org/llama.cpp/releases/download/v1.2.0/nightly-tag.txt","size":7,"digest":"sha256:751931f6bc040682f10b60f0878e94fb5b0d5d2f410098e70b830c18191aa755"}]}""").Assets.Count == 0);
Check(LlamaManager.ParseRelease($$"""{"tag_name":"b13668","assets":[{"name":"llama-b13668-bin-win-cpu-x64.zip","browser_download_url":"{{officialUrl}}","size":123}]}""").Assets.Count == 0);
Check(LlamaManager.ParseRelease($$"""{"tag_name":"b13668","assets":[{"name":"llama-b13668-bin-win-cpu-x64.zip","browser_download_url":"https://github.com/Oxygen-Low/Oxygen-Lows-Software/releases/download/v1/llama-b13668-bin-win-cpu-x64.zip","size":123,"digest":"{{digest}}"}]}""").Assets.Count == 0);
Check(LlamaManager.IsReleaseAssetUrl(officialUrl));
Check(LlamaManager.IsReleaseAssetUrl("https://release-assets.githubusercontent.com/github-production-release-asset/file"));
Check(!LlamaManager.IsReleaseAssetUrl("https://github.com/Oxygen-Low/Oxygen-Lows-Software/releases/download/v1/llama-win-x64.zip"));
Check(!LlamaManager.IsReleaseAssetUrl("https://evil.example/llama-b13668-bin-win-cpu-x64.zip"));
Check(!LlamaManager.IsReleaseAssetUrl("http://github.com/ggml-org/llama.cpp/releases/download/b13668/file.zip"));
Check(LlamaManager.ParseNightlyTag("b13668\n") == "b13668");
Check(LlamaManager.ParseNightlyTag("../../evil") == null);
Check(!LlamaManager.IsValidReleaseTag("../x"));
Check(LlamaManager.IsValidSha256Digest(digest));
Check(!LlamaManager.IsValidSha256Digest(""));
Check(LlamaManager.IsNewerVersion("13668", "13667"));
Console.WriteLine("llama.cpp upstream release policy checks passed.");
