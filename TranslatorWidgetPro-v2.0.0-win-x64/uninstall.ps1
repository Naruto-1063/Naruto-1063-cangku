[CmdletBinding()]
param(
    [string]$InstallDir = '',
    [switch]$RemoveSettings,
    [switch]$Delayed
)

$ErrorActionPreference = 'Stop'
$appName = '翻译挂件 Pro'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path

if ([string]::IsNullOrWhiteSpace($InstallDir)) {
    $metaPath = Join-Path $scriptDir 'install.json'
    if (Test-Path -LiteralPath $metaPath) {
        try {
            $meta = Get-Content -LiteralPath $metaPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($meta -and -not [string]::IsNullOrWhiteSpace($meta.InstallDir)) {
                $InstallDir = $meta.InstallDir
            }
        } catch {}
    }
}
if ([string]::IsNullOrWhiteSpace($InstallDir)) {
    $InstallDir = Join-Path $env:LOCALAPPDATA 'TranslatorWidgetPro'
}

$targetDir = [System.IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
$scriptDirFull = [System.IO.Path]::GetFullPath($scriptDir).TrimEnd('\')
$rootDir = [System.IO.Path]::GetPathRoot($targetDir).TrimEnd('\')
$protectedDirs = @(
    $rootDir,
    [System.IO.Path]::GetFullPath($env:LOCALAPPDATA).TrimEnd('\'),
    [System.IO.Path]::GetFullPath($env:APPDATA).TrimEnd('\'),
    [System.IO.Path]::GetFullPath($env:ProgramFiles).TrimEnd('\'),
    [System.IO.Path]::GetFullPath($env:USERPROFILE).TrimEnd('\'),
    [System.IO.Path]::GetFullPath($env:windir).TrimEnd('\')
)

if (-not $Delayed -and $scriptDirFull -eq $targetDir) {
    $tempScript = Join-Path $env:TEMP ('TranslatorWidgetPro-uninstall-' + [Guid]::NewGuid().ToString('N') + '.ps1')
    Copy-Item -LiteralPath (Join-Path $scriptDir 'uninstall.ps1') -Destination $tempScript -Force
    $arguments = @(
        '-NoProfile', '-ExecutionPolicy', 'Bypass',
        '-File', ('"' + $tempScript + '"'),
        '-InstallDir', ('"' + $targetDir + '"'),
        '-Delayed'
    )
    if ($RemoveSettings) { $arguments += '-RemoveSettings' }
    Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -WindowStyle Hidden
    Write-Host '卸载程序已启动，正在清理安装目录…'
    exit 0
}

if ($Delayed) { Start-Sleep -Milliseconds 1000 }

if ($protectedDirs -contains $targetDir) {
    Write-Host "拒绝卸载：目标目录受保护或层级不安全 ($targetDir)。" -ForegroundColor Red
    exit 1
}

$targetExe = Join-Path $targetDir 'TranslatorWidgetPro.exe'
$marker = Join-Path $targetDir 'install.json'
if (-not (Test-Path -LiteralPath $marker) -and -not (Test-Path -LiteralPath $targetExe)) {
    Write-Host "没有找到 $appName 的安装记录：$targetDir" -ForegroundColor Yellow
    exit 1
}

Get-Process -Name 'TranslatorWidgetPro' -ErrorAction SilentlyContinue | ForEach-Object {
    try { Stop-Process -Id $_.Id -Force } catch {}
}
Start-Sleep -Milliseconds 300

foreach ($lnk in @(
    (Join-Path ([Environment]::GetFolderPath('Desktop')) "$appName.lnk"),
    (Join-Path ([Environment]::GetFolderPath('Programs')) "$appName.lnk"),
    (Join-Path ([Environment]::GetFolderPath('Startup')) "$appName.lnk")
)) {
    if (Test-Path -LiteralPath $lnk) {
        try {
            $shell = New-Object -ComObject WScript.Shell
            $sc = $shell.CreateShortcut($lnk)
            if ([string]::IsNullOrEmpty($sc.TargetPath) -or [System.IO.Path]::GetFullPath($sc.TargetPath) -eq $targetExe) {
                Remove-Item -LiteralPath $lnk -Force -ErrorAction SilentlyContinue
            }
        } catch {
            Remove-Item -LiteralPath $lnk -Force -ErrorAction SilentlyContinue
        }
    }
}

if (Test-Path -LiteralPath $targetDir) {
    Remove-Item -LiteralPath $targetDir -Recurse -Force
    Write-Host "已删除安装目录: $targetDir"
}

if ($RemoveSettings) {
    $settingsDir = Join-Path $env:APPDATA 'TranslatorWidgetPro'
    if (Test-Path -LiteralPath $settingsDir) {
        Remove-Item -LiteralPath $settingsDir -Recurse -Force
        Write-Host "已删除配置目录: $settingsDir"
    }
}
else {
    Write-Host "已保留配置目录: $env:APPDATA\TranslatorWidgetPro（如需一并清理请加 -RemoveSettings）"
}

Write-Host "$appName 已卸载。" -ForegroundColor Green
