param([ValidateSet('Protect','Unprotect')][string]$Mode)
$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName System.Security
    $museInput = [Console]::In.ReadToEnd()
    if ($museInput.Length -gt 65536) { throw 'Input too large' }
    $museBytes = [Convert]::FromBase64String($museInput.Trim())
    $museEntropy = [Text.Encoding]::UTF8.GetBytes('dsh-muse-manager-credentials-v1')
    if ($Mode -eq 'Protect') {
        $museResult = [Security.Cryptography.ProtectedData]::Protect($museBytes, $museEntropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    } else {
        $museResult = [Security.Cryptography.ProtectedData]::Unprotect($museBytes, $museEntropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    }
    [Console]::Out.Write([Convert]::ToBase64String($museResult))
} catch {
    [Console]::Error.Write('Windows credential protection unavailable.')
    exit 1
}
