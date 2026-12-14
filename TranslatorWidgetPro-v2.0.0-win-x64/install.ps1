[CmdletBinding()]
param(
    [string]$InstallDir = '',
    [switch]$Startup,
    [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'
$appName = '翻译挂件 Pro'

if ([string]::IsNullOrWhiteSpace($InstallDir)) {
    $InstallDir = Join-Path $env:LOCALAPPDATA 'TranslatorWidgetPro'
}

# 兼容 GitHub Release 解压包（同目录 EXE）与源码构建目录（dist\TranslatorWidgetPro.exe）
$candidateExeSameDir = Join-Path $PSScriptRoot 'TranslatorWidgetPro.exe'
$candidateExeDist = Join-Path $PSScriptRoot 'dist\TranslatorWidgetPro.exe'
if (Test-Path -LiteralPath $candidateExeSameDir) {
    $sourceExe = $candidateExeSameDir
}
elseif (Test-Path -LiteralPath $candidateExeDist) {
    $sourceExe = $candidateExeDist
}
else {
    throw "找不到 TranslatorWidgetPro.exe。请先运行 build.ps1 构建，或从 GitHub Releases 下载完整发行包。"
}

$targetDir = [System.IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
$rootDir = [System.IO.Path]::GetPathRoot($targetDir).TrimEnd('\')
$protectedDirs = @(
    $rootDir,
    [System.IO.Path]::GetFullPath($env:LOCALAPPDATA).TrimEnd('\'),
    [System.IO.Path]::GetFullPath($env:APPDATA).TrimEnd('\'),
    [System.IO.Path]::GetFullPath($env:ProgramFiles).TrimEnd('\'),
    [System.IO.Path]::GetFullPath($env:USERPROFILE).TrimEnd('\'),
    [System.IO.Path]::GetFullPath($env:windir).TrimEnd('\')
)
if ($protectedDirs -contains $targetDir) {
    throw "安全限制：禁止直接安装到系统或用户根目录 ($targetDir)，请指定独立的子文件夹。"
}

New-Item -ItemType Directory -Path $targetDir -Force | Out-Null

$targetExe = Join-Path $targetDir 'TranslatorWidgetPro.exe'
Get-Process -Name 'TranslatorWidgetPro' -ErrorAction SilentlyContinue | ForEach-Object {
    try { Stop-Process -Id $_.Id -Force } catch {}
}
Start-Sleep -Milliseconds 250

Copy-Item -LiteralPath $sourceExe -Destination $targetExe -Force
foreach ($extra in @('uninstall.ps1', 'uninstall.cmd', 'README.md', 'LICENSE')) {
    $srcFile = Join-Path $PSScriptRoot $extra
    if (Test-Path -LiteralPath $srcFile) {
        Copy-Item -LiteralPath $srcFile -Destination (Join-Path $targetDir $extra) -Force
    }
}

$installMeta = @{
    Product = 'TranslatorWidgetPro'
    Name = $appName
    Version = '2.0.0'
    InstallDir = $targetDir
    InstalledAt = (Get-Date).ToString('o')
} | ConvertTo-Json
[System.IO.File]::WriteAllText((Join-Path $targetDir 'install.json'), $installMeta, [System.Text.Encoding]::UTF8)

function New-Shortcut([string]$lnkPath, [string]$exePath, [string]$workDir, [string]$desc) {
    $shell = New-Object -ComObject WScript.Shell
    $sc = $shell.CreateShortcut($lnkPath)
    $sc.TargetPath = $exePath
    $sc.WorkingDirectory = $workDir
    $sc.IconLocation = "$exePath,0"
    $sc.Description = $desc
    $sc.Save()
}

$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) "$appName.lnk"
$programsLnk = Join-Path ([Environment]::GetFolderPath('Programs')) "$appName.lnk"
New-Shortcut $desktopLnk $targetExe $targetDir '轻量级桌面多渠道翻译与增强OCR挂件'
New-Shortcut $programsLnk $targetExe $targetDir '轻量级桌面多渠道翻译与增强OCR挂件'

if ($Startup) {
    $startupLnk = Join-Path ([Environment]::GetFolderPath('Startup')) "$appName.lnk"
    New-Shortcut $startupLnk $targetExe $targetDir '轻量级桌面多渠道翻译与增强OCR挂件'
}

try {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ShellIconRefresh {
    [DllImport("shell32.dll")]
    public static extern void SHChangeNotify(int wEventId, int uFlags, IntPtr dwItem1, IntPtr dwItem2);
}
"@ -ErrorAction SilentlyContinue
    [ShellIconRefresh]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)
} catch {}

Write-Host "已安装至: $targetDir" -ForegroundColor Green
Write-Host "已创建快捷方式: $desktopLnk"

if (-not $NoLaunch) {
    Start-Process -FilePath $targetExe -WorkingDirectory $targetDir
}
