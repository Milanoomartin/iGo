# Makes the signing files for the iGo iPhone app on Windows (no Mac needed).
# Run it, do what it says, and run it again: it continues where you left off.
# Everything is kept in Documents\iGo-signing. Never upload that folder.
param([string]$Folder = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'iGo-signing'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security

$keyFile = Join-Path $Folder 'private-key.dat'
$csrFile = Join-Path $Folder 'iGo.certSigningRequest'
$p12File = Join-Path $Folder 'igo-cert.p12'
New-Item -ItemType Directory -Force $Folder | Out-Null

function Get-SigningKey {
  # the file is encrypted for this Windows account
  $xml = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($keyFile), $null, 'CurrentUser'))
  $csp = New-Object Security.Cryptography.RSACryptoServiceProvider
  $csp.PersistKeyInCsp = $false
  $csp.FromXmlString($xml)
  $rsa = New-Object Security.Cryptography.RSACng
  $rsa.ImportParameters($csp.ExportParameters($true))
  $csp.Dispose()
  return $rsa
}

# -- Step 1: private key + certificate request --
if (-not (Test-Path $keyFile)) {
  $csp = New-Object Security.Cryptography.RSACryptoServiceProvider 2048
  $csp.PersistKeyInCsp = $false
  $bytes = [Text.Encoding]::UTF8.GetBytes($csp.ToXmlString($true))
  [IO.File]::WriteAllBytes($keyFile, [Security.Cryptography.ProtectedData]::Protect($bytes, $null, 'CurrentUser'))
  $csp.Dispose()
}
if (-not (Test-Path $csrFile)) {
  $rsa = Get-SigningKey
  $request = New-Object Security.Cryptography.X509Certificates.CertificateRequest('CN=iGo', $rsa,
    [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $b64 = [Convert]::ToBase64String($request.CreateSigningRequest(), 'InsertLineBreaks')
  [IO.File]::WriteAllText($csrFile, "-----BEGIN CERTIFICATE REQUEST-----`r`n$b64`r`n-----END CERTIFICATE REQUEST-----`r`n")
}

# -- Step 2: Apple's certificate + the key = igo-cert.p12 --
if (-not (Test-Path $p12File)) {
  $cer = Get-ChildItem $Folder -File | Where-Object Extension -eq '.cer' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $cer) {
    Write-Host "`nSTEP 1 of 3: get your certificate from Apple" -ForegroundColor Cyan
    Write-Host "  1. Open https://developer.apple.com/account/resources/certificates/add"
    Write-Host "  2. Choose 'Apple Distribution', then upload this file:"
    Write-Host "     $csrFile"
    Write-Host "  3. Download the certificate (.cer) into this folder:"
    Write-Host "     $Folder"
    Write-Host "  4. Run this script again.`n"
    return
  }
  $cert = New-Object Security.Cryptography.X509Certificates.X509Certificate2 $cer.FullName
  $rsa = Get-SigningKey
  $public = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPublicKey($cert)
  if ($public.ToXmlString($false) -ne $rsa.ToXmlString($false)) {
    throw "$($cer.Name) wasn't made from this folder's iGo.certSigningRequest. Create the certificate again with that file."
  }
  Write-Host "`nSTEP 2 of 3: protect the certificate" -ForegroundColor Cyan
  Write-Host "  Make up a password. You'll enter the same one in GitHub as IGO_CERT_PASSWORD."
  $password = Read-Host '  Password' -AsSecureString
  if ($password.Length -lt 8) { throw 'Use at least 8 characters.' }
  $both = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::CopyWithPrivateKey($cert, $rsa)
  [IO.File]::WriteAllBytes($p12File, $both.Export('Pfx', $password))
  Write-Host "  Saved $p12File"
}

# -- Step 3: the profile, then copy both files into GitHub --
$profileFile = Get-ChildItem $Folder -File | Where-Object Extension -eq '.mobileprovision' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $profileFile) {
  Write-Host "`nSTEP 3 of 3: make the provisioning profile" -ForegroundColor Cyan
  Write-Host "  1. Add your iPhone's UDID: https://developer.apple.com/account/resources/devices/add"
  Write-Host "  2. Add an App ID, for example com.yourname.igo: https://developer.apple.com/account/resources/identifiers/list"
  Write-Host "  3. Make an 'Ad Hoc' profile with that App ID, your certificate and your iPhone:"
  Write-Host "     https://developer.apple.com/account/resources/profiles/add"
  Write-Host "  4. Download it (.mobileprovision) into $Folder"
  Write-Host "  5. Run this script again.`n"
  return
}
Write-Host "`nLAST STEP: add three secrets in GitHub" -ForegroundColor Cyan
Write-Host "  Your repository > Settings > Secrets and variables > Actions > New repository secret`n"
Set-Clipboard ([Convert]::ToBase64String([IO.File]::ReadAllBytes($p12File)))
Read-Host '  IGO_CERT_P12 is copied. Paste it as the value and save it, then press Enter here' | Out-Null
Write-Host '  IGO_CERT_PASSWORD: type the password you made up in step 2.'
Read-Host '  Press Enter when it is saved' | Out-Null
Set-Clipboard ([Convert]::ToBase64String([IO.File]::ReadAllBytes($profileFile.FullName)))
Read-Host "  IGO_PROFILE is copied (from $($profileFile.Name)). Paste it and save it, then press Enter here" | Out-Null
Set-Clipboard ' '
Write-Host "`nDone. In GitHub open Actions > iGo for iPhone > Run workflow.`n" -ForegroundColor Green
