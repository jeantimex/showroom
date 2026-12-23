# Optional Windows x64 SDK. Keep the binaries and license files local.
$ErrorActionPreference = 'Stop'
$version = '2.14.16'
$sha256 = '32041e51db0cab709a271b72a352281b690c2abbd669a827809401a5dd23956b'
$output = Join-Path $PSScriptRoot 'out'
$sdk = Join-Path $output 'streamline'
$archive = Join-Path $output "streamline-sdk-v$version.zip"
New-Item -ItemType Directory -Force -Path $output | Out-Null

if (!(Test-Path -LiteralPath $archive -PathType Leaf) -or
    (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $sha256) {
    $url = "https://github.com/NVIDIA-RTX/Streamline/releases/download/v$version/streamline-sdk-v$version.zip"
    curl.exe --fail --location --retry 2 --output $archive $url
    if ($LASTEXITCODE -ne 0) { throw 'Streamline SDK download failed' }
}
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $sha256) {
    throw 'Streamline SDK SHA-256 mismatch'
}
New-Item -ItemType Directory -Force -Path $sdk | Out-Null
tar.exe -xf $archive -C $sdk include bin/x64 license.txt 3rd-party-licenses.md
if ($LASTEXITCODE -ne 0) { throw 'Streamline SDK extraction failed' }
Write-Host "Streamline $version installed in $sdk. Run build.cmd to enable the probe."
