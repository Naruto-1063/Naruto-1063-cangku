$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function Remove-EdgeBackground {
    param(
        [string]$SrcPath,
        [string]$DstPath,
        [ValidateSet('green', 'white')][string]$Mode,
        [int]$Threshold = 42,
        [int]$MaxSize = 512
    )
    if (-not (Test-Path $SrcPath)) {
        Write-Warning "源文件不存在: $SrcPath"
        return
    }
    $orig = [System.Drawing.Bitmap]::FromFile($SrcPath)
    $scale = [Math]::Min(1.0, [double]$MaxSize / [Math]::Max($orig.Width, $orig.Height))
    $w = [Math]::Max(1, [int][Math]::Round($orig.Width * $scale))
    $h = [Math]::Max(1, [int][Math]::Round($orig.Height * $scale))

    $bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($orig, 0, 0, $w, $h)
    $g.Dispose()
    $orig.Dispose()

    $rect = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
    $data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadWrite, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $bytes = New-Object byte[] ($data.Stride * $h)
    [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $bytes, 0, $bytes.Length)

    $stride = $data.Stride
    $visited = New-Object bool[] ($w * $h)
    $queue = New-Object 'System.Collections.Generic.Queue[int]'

    function Is-Bg([int]$px, [int]$py) {
        $idx = $py * $stride + $px * 4
        $b = [int]$bytes[$idx]
        $gr = [int]$bytes[$idx + 1]
        $r = [int]$bytes[$idx + 2]
        if ($Mode -eq 'green') {
            # 鲜艳绿幕判断：G 明显高于 R 与 B
            return ($gr -gt 135 -and ($gr - $r) -gt 48 -and ($gr - $b) -gt 48)
        } else {
            # 纯白/浅灰底判断
            $minC = [Math]::Min($r, [Math]::Min($gr, $b))
            $maxC = [Math]::Max($r, [Math]::Max($gr, $b))
            return ($minC -gt (255 - $Threshold) -and ($maxC - $minC) -lt 26)
        }
    }

    # 从四条外边界注入 BFS 种子
    for ($x = 0; $x -lt $w; $x++) {
        foreach ($y in @(0, ($h - 1))) {
            $pos = $y * $w + $x
            if (-not $visited[$pos] -and (Is-Bg $x $y)) {
                $visited[$pos] = $true
                $queue.Enqueue($pos)
            }
        }
    }
    for ($y = 0; $y -lt $h; $y++) {
        foreach ($x in @(0, ($w - 1))) {
            $pos = $y * $w + $x
            if (-not $visited[$pos] -and (Is-Bg $x $y)) {
                $visited[$pos] = $true
                $queue.Enqueue($pos)
            }
        }
    }

    while ($queue.Count -gt 0) {
        $pos = $queue.Dequeue()
        $x = $pos % $w
        $y = [int][Math]::Floor($pos / $w)
        $idx = $y * $stride + $x * 4
        $bytes[$idx + 3] = 0

        if ($x -gt 0) { $n = $pos - 1; if (-not $visited[$n] -and (Is-Bg ($x - 1) $y)) { $visited[$n] = $true; $queue.Enqueue($n) } }
        if ($x -lt $w - 1) { $n = $pos + 1; if (-not $visited[$n] -and (Is-Bg ($x + 1) $y)) { $visited[$n] = $true; $queue.Enqueue($n) } }
        if ($y -gt 0) { $n = $pos - $w; if (-not $visited[$n] -and (Is-Bg $x ($y - 1))) { $visited[$n] = $true; $queue.Enqueue($n) } }
        if ($y -lt $h - 1) { $n = $pos + $w; if (-not $visited[$n] -and (Is-Bg $x ($y + 1))) { $visited[$n] = $true; $queue.Enqueue($n) } }
    }

    # 边缘轻柔去绿边 / 抗锯齿（1px）
    if ($Mode -eq 'green') {
        for ($y = 0; $y -lt $h; $y++) {
            for ($x = 0; $x -lt $w; $x++) {
                $pos = $y * $w + $x
                if ($visited[$pos]) { continue }
                $idx = $y * $stride + $x * 4
                $b = [int]$bytes[$idx]; $gr = [int]$bytes[$idx + 1]; $r = [int]$bytes[$idx + 2]
                if ($gr -gt $r + 25 -and $gr -gt $b + 25) {
                    $bytes[$idx + 1] = [byte][Math]::Max($r, $b)
                }
            }
        }
    }

    [System.Runtime.InteropServices.Marshal]::Copy($bytes, 0, $data.Scan0, $bytes.Length)
    $bmp.UnlockBits($data)

    $outDir = Split-Path -Parent $DstPath
    if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Force -Path $outDir | Out-Null }
    $bmp.Save($DstPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Output "去底完成: $DstPath (${w}x${h})"
}
