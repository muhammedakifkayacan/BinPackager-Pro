# BinPackager Pro — Windows 10/11 Adobe CEP Installer
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot  = Split-Path -Parent $ScriptDir
$ExtId     = "com.applepremierestudio.binpackager"
$TargetBase = Join-Path $env:APPDATA "Adobe\CEP\extensions"
$TargetDir  = Join-Path $TargetBase $ExtId

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  BinPackager Pro - Windows Kurulum / Installer (Adobe CEP)" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""

Write-Host "-> Adobe CEP PlayerDebugMode etkinlestiriliyor (CSXS 9..28)..." -ForegroundColor Yellow
foreach ($ver in 9..28) {
    $regPath = "HKCU:\Software\Adobe\CSXS.$ver"
    if (-not (Test-Path $regPath)) {
        New-Item -Path $regPath -Force | Out-Null
    }
    New-ItemProperty -Path $regPath -Name "PlayerDebugMode" -Value "1" -PropertyType String -Force | Out-Null
}

if (-not (Test-Path $TargetBase)) {
    New-Item -ItemType Directory -Path $TargetBase -Force | Out-Null
}

if (Test-Path $TargetDir) {
    Remove-Item -Path $TargetDir -Recurse -Force
}
New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null

Write-Host "-> Eklenti dosyalari kopyalaniyor..." -ForegroundColor Yellow
$ItemsToCopy = @("CSXS", "css", "js", "jsx", "lib", "index.html", ".debug")
foreach ($item in $ItemsToCopy) {
    $src = Join-Path $RepoRoot $item
    if (Test-Path $src) {
        Copy-Item -Path $src -Destination $TargetDir -Recurse -Force
    }
}

Write-Host ""
Write-Host "OK: Kurulum basariyla tamamlandi! / Installation complete!" -ForegroundColor Green
Write-Host "    Konum / Location: $TargetDir" -ForegroundColor Gray
Write-Host ""
Write-Host "    Premiere Pro'yu yeniden baslatip su menuden acabilirsiniz:" -ForegroundColor White
Write-Host "    Window > Extensions > BinPackager Pro" -ForegroundColor Cyan
