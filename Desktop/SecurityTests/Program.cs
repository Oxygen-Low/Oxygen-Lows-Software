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
