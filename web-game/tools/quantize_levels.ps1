$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

# 高饱和易区分的标准卡通像素调色板
$STD_PALETTE = @(
    @{ Hex = '#1E2430'; R = 30;  G = 36;  B = 48  }, # 0 深黑描边
    @{ Hex = '#FFFFFF'; R = 255; G = 255; B = 255 }, # 1 纯白
    @{ Hex = '#FF4D5A'; R = 255; G = 77;  B = 90  }, # 2 亮红
    @{ Hex = '#FF902A'; R = 255; G = 144; B = 42  }, # 3 橙色
    @{ Hex = '#FFD836'; R = 255; G = 216; B = 54  }, # 4 明黄
    @{ Hex = '#52D43B'; R = 82;  G = 212; B = 59  }, # 5 翠绿
    @{ Hex = '#1E9C8E'; R = 30;  G = 156; B = 142 }, # 6 青绿
    @{ Hex = '#3AC2F5'; R = 58;  G = 194; B = 245 }, # 7 天蓝
    @{ Hex = '#3A74E8'; R = 58;  G = 116; B = 232 }, # 8 宝蓝
    @{ Hex = '#9B5DE5'; R = 155; G = 93;  B = 229 }, # 9 紫色
    @{ Hex = '#FF7EB6'; R = 255; G = 126; B = 182 }, # 10 粉红
    @{ Hex = '#A65B2A'; R = 166; G = 91;  B = 42  }, # 11 棕褐
    @{ Hex = '#FFD1A6'; R = 255; G = 209; B = 166 }, # 12 肤色/奶黄
    @{ Hex = '#9AA5B4'; R = 154; G = 165; B = 180 }  # 13 浅灰
)

function Get-GridSizeForLevel([int]$lv) {
    if ($lv -le 2) { return 16 }
    if ($lv -le 4) { return 20 }
    if ($lv -le 8) { return 24 }
    if ($lv -le 12) { return 28 }
    return 32
}

function Get-ColorDist([int]$r1, [int]$g1, [int]$b1, [int]$r2, [int]$g2, [int]$b2) {
    $dr = $r1 - $r2; $dg = $g1 - $g2; $db = $b1 - $b2
    return (2 * $dr * $dr) + (4 * $dg * $dg) + (3 * $db * $db)
}

function Nearest-StdColor([int]$r, [int]$g, [int]$b, [int[]]$allowed) {
    $best = $allowed[0]
    $bestD = [double]::MaxValue
    foreach ($idx in $allowed) {
        $c = $STD_PALETTE[$idx]
        $d = Get-ColorDist $r $g $b $c.R $c.G $c.B
        if ($d -lt $bestD) { $bestD = $d; $best = $idx }
    }
    return $best
}

function Quantize-FromImage([string]$srcPath, [int]$id, [string]$name, [int]$N, [int[]]$allowed, [int]$minCount = 6) {
    $src = [System.Drawing.Bitmap]::FromFile($srcPath)
    $side = [Math]::Min($src.Width, $src.Height)
    $ox = [int](($src.Width - $side) / 2)
    $oy = [int](($src.Height - $side) / 2)

    $grid = New-Object 'int[]' ($N * $N)
    for ($gy = 0; $gy -lt $N; $gy++) {
        for ($gx = 0; $gx -lt $N; $gx++) {
            $x0 = $ox + [int][Math]::Floor($gx * $side / [double]$N)
            $x1 = [Math]::Min($src.Width - 1, $ox + [int][Math]::Floor(($gx + 1) * $side / [double]$N) - 1)
            $y0 = $oy + [int][Math]::Floor($gy * $side / [double]$N)
            $y1 = [Math]::Min($src.Height - 1, $oy + [int][Math]::Floor(($gy + 1) * $side / [double]$N) - 1)

            $votes = @{}
            $stepX = [Math]::Max(1, [int](($x1 - $x0 + 1) / 5))
            $stepY = [Math]::Max(1, [int](($y1 - $y0 + 1) / 5))
            for ($py = $y0; $py -le $y1; $py += $stepY) {
                for ($px = $x0; $px -le $x1; $px += $stepX) {
                    $col = $src.GetPixel($px, $py)
                    $ci = Nearest-StdColor $col.R $col.G $col.B $allowed
                    if ($votes.ContainsKey($ci)) { $votes[$ci]++ } else { $votes[$ci] = 1 }
                }
            }
            $bestCi = $allowed[0]; $bestV = -1
            foreach ($k in $votes.Keys) {
                if ($votes[$k] -gt $bestV) { $bestV = $votes[$k]; $bestCi = [int]$k }
            }
            $grid[$gy * $N + $gx] = $bestCi
        }
    }
    $src.Dispose()

    # 降噪：移除孤立单格杂点
    for ($pass = 0; $pass -lt 2; $pass++) {
        $next = $grid.Clone()
        for ($y = 0; $y -lt $N; $y++) {
            for ($x = 0; $x -lt $N; $x++) {
                $cur = $grid[$y * $N + $x]
                $same = 0; $nb = @{}
                foreach ($d in @(@(0,-1), @(0,1), @(-1,0), @(1,0))) {
                    $nx = $x + $d[0]; $ny = $y + $d[1]
                    if ($nx -ge 0 -and $nx -lt $N -and $ny -ge 0 -and $ny -lt $N) {
                        $nc = $grid[$ny * $N + $nx]
                        if ($nc -eq $cur) { $same++ }
                        if ($nb.ContainsKey($nc)) { $nb[$nc]++ } else { $nb[$nc] = 1 }
                    }
                }
                if ($same -eq 0) {
                    $topC = $cur; $topN = -1
                    foreach ($k in $nb.Keys) { if ($nb[$k] -gt $topN) { $topN = $nb[$k]; $topC = [int]$k } }
                    $next[$y * $N + $x] = $topC
                }
            }
        }
        $grid = $next
    }

    # 合并碎色
    while ($true) {
        $counts = @{}
        for ($i = 0; $i -lt ($N * $N); $i++) {
            $c = $grid[$i]
            if ($counts.ContainsKey($c)) { $counts[$c]++ } else { $counts[$c] = 1 }
        }
        $tiny = $counts.GetEnumerator() | Where-Object { $_.Value -lt $minCount } | Sort-Object Value | Select-Object -First 1
        if (-not $tiny -or $counts.Count -le 4) { break }
        $tc = [int]$tiny.Key
        $tRGB = $STD_PALETTE[$tc]
        $replace = -1; $bestD = [double]::MaxValue
        foreach ($k in $counts.Keys) {
            if ([int]$k -eq $tc) { continue }
            $kRGB = $STD_PALETTE[[int]$k]
            $d = Get-ColorDist $tRGB.R $tRGB.G $tRGB.B $kRGB.R $kRGB.G $kRGB.B
            if ($d -lt $bestD) { $bestD = $d; $replace = [int]$k }
        }
        for ($i = 0; $i -lt ($N * $N); $i++) {
            if ($grid[$i] -eq $tc) { $grid[$i] = $replace }
        }
    }

    return Format-LevelObj $id $name $N $grid
}

# 归一化绘制到 32x32 母版，再按目标网格 N 缩放采样（保证各尺寸均饱满锐利）
function New-Canvas() { return ,(New-Object 'int[]' 1024) }
function Set-Px($g, [int]$x, [int]$y, [int]$c) {
    if ($x -ge 0 -and $x -lt 32 -and $y -ge 0 -and $y -lt 32) { $g[$y * 32 + $x] = $c }
}
function Fill-Rect($g, [int]$x, [int]$y, [int]$w, [int]$h, [int]$c) {
    for ($yy = [Math]::Max(0, $y); $yy -lt [Math]::Min(32, $y + $h); $yy++) {
        for ($xx = [Math]::Max(0, $x); $xx -lt [Math]::Min(32, $x + $w); $xx++) {
            $g[$yy * 32 + $xx] = $c
        }
    }
}
function Fill-Circle($g, [double]$cx, [double]$cy, [double]$r, [int]$c) {
    $r2 = $r * $r
    for ($y = 0; $y -lt 32; $y++) {
        for ($x = 0; $x -lt 32; $x++) {
            $dx = $x - $cx; $dy = $y - $cy
            if (($dx * $dx + $dy * $dy) -le $r2) { $g[$y * 32 + $x] = $c }
        }
    }
}
function Fill-Ellipse($g, [double]$cx, [double]$cy, [double]$rx, [double]$ry, [int]$c) {
    for ($y = 0; $y -lt 32; $y++) {
        for ($x = 0; $x -lt 32; $x++) {
            $dx = ($x - $cx) / $rx; $dy = ($y - $cy) / $ry
            if (($dx * $dx + $dy * $dy) -le 1.0) { $g[$y * 32 + $x] = $c }
        }
    }
}
function Draw-Tri($g, [double]$x1, [double]$y1, [double]$x2, [double]$y2, [double]$x3, [double]$y3, [int]$c) {
    for ($y = 0; $y -lt 32; $y++) {
        for ($x = 0; $x -lt 32; $x++) {
            $d1 = ($x - $x2) * ($y1 - $y2) - ($x1 - $x2) * ($y - $y2)
            $d2 = ($x - $x3) * ($y2 - $y3) - ($x2 - $x3) * ($y - $y3)
            $d3 = ($x - $x1) * ($y3 - $y1) - ($x3 - $x1) * ($y - $y1)
            $neg = ($d1 -lt 0) -or ($d2 -lt 0) -or ($d3 -lt 0)
            $pos = ($d1 -gt 0) -or ($d2 -gt 0) -or ($d3 -gt 0)
            if (-not ($neg -and $pos)) { $g[$y * 32 + $x] = $c }
        }
    }
}
function Add-Outline($g, [int[]]$fgColors, [int]$outlineColor = 0) {
    $copy = $g.Clone()
    for ($y = 0; $y -lt 32; $y++) {
        for ($x = 0; $x -lt 32; $x++) {
            if ($fgColors -contains $g[$y * 32 + $x]) { continue }
            $touch = $false
            foreach ($d in @(@(0,-1), @(0,1), @(-1,0), @(1,0))) {
                $nx = $x + $d[0]; $ny = $y + $d[1]
                if ($nx -ge 0 -and $nx -lt 32 -and $ny -ge 0 -and $ny -lt 32) {
                    if ($fgColors -contains $g[$ny * 32 + $nx]) { $touch = $true; break }
                }
            }
            if ($touch) { $copy[$y * 32 + $x] = $outlineColor }
        }
    }
    return ,$copy
}

function Resample-Grid($src32, [int]$N, [bool]$mirror = $false, [int]$colorShift = 0) {
    $out = New-Object 'int[]' ($N * $N)
    for ($y = 0; $y -lt $N; $y++) {
        $sy = [Math]::Min(31, [int][Math]::Floor(($y + 0.5) * 32.0 / $N))
        for ($x = 0; $x -lt $N; $x++) {
            $sx = [Math]::Min(31, [int][Math]::Floor(($x + 0.5) * 32.0 / $N))
            if ($mirror) { $sx = 31 - $sx }
            $c = [int]$src32[$sy * 32 + $sx]
            if ($colorShift -gt 0 -and $c -ge 2 -and $c -le 11) {
                $c = 2 + (($c - 2 + $colorShift) % 10)
            }
            $out[$y * $N + $x] = $c
        }
    }
    return ,$out
}

function Format-LevelObj([int]$id, [string]$name, [int]$N, $grid) {
    $totalLen = $N * $N
    $used = New-Object System.Collections.Generic.List[int]
    $map = @{}
    for ($i = 0; $i -lt $totalLen; $i++) {
        $c = [int]$grid[$i]
        if (-not $map.ContainsKey($c)) {
            $map[$c] = $used.Count
            $used.Add($c)
        }
    }
    $paletteHex = $used | ForEach-Object { $STD_PALETTE[$_].Hex }
    $chars = "0123456789abcdefghijklmnopqrstuvwxyz"
    $rows = @()
    $counts = @{}
    for ($y = 0; $y -lt $N; $y++) {
        $sb = New-Object System.Text.StringBuilder
        for ($x = 0; $x -lt $N; $x++) {
            $li = $map[[int]$grid[$y * $N + $x]]
            [void]$sb.Append($chars[$li])
            if ($counts.ContainsKey($li)) { $counts[$li]++ } else { $counts[$li] = 1 }
        }
        $rows += $sb.ToString()
    }
    $total = ($counts.Values | Measure-Object -Sum).Sum
    if ($total -ne $totalLen) { throw "L$id 总格数异常: $total != $totalLen" }
    Write-Host ("L{0:D2} {1,-8} | {2}x{2} | 色数={3,2} | 总格={4}" -f $id, $name, $N, $used.Count, $total)
    return @{ id = $id; name = $name; gridSize = $N; palette = @($paletteHex); grid = @($rows) }
}

# 21 套独立清晰 32x32 卡通像素主题模板（索引 5..25）
function Build-Template32([int]$tid) {
    $g = New-Canvas
    switch ($tid) {
        5 { # 萌趣柴犬
            Fill-Rect $g 0 0 32 21 7; Fill-Circle $g 6 6 3 1; Fill-Circle $g 9 6 2.5 1; Fill-Circle $g 27 4 3.2 4
            Fill-Rect $g 0 21 32 11 5; Fill-Rect $g 4 25 2 2 1; Fill-Rect $g 26 27 2 2 1; Fill-Rect $g 15 28 2 2 4
            Fill-Ellipse $g 19 20 8.5 5.2 3; Fill-Circle $g 26 17 3.2 3
            Fill-Ellipse $g 13 24 2.5 2.0 12; Fill-Ellipse $g 22 24 2.5 2.0 12
            Draw-Tri $g 7 11 9 4 13 9 3; Draw-Tri $g 15 9 19 4 21 11 3
            Fill-Ellipse $g 14 13 6.8 5.6 3; Fill-Ellipse $g 14 15.2 5.2 3.3 12
            Fill-Rect $g 9 17 11 3 8; Fill-Rect $g 19 16 8 2.5 8
            $g = Add-Outline $g @(3,12,8) 0
            Set-Px $g 11 12 0; Set-Px $g 17 12 0; Set-Px $g 14 14 0; Set-Px $g 13 15 0; Set-Px $g 15 15 0
        }
        6 { # 招财小猫
            Fill-Rect $g 0 0 32 23 6; Fill-Rect $g 0 23 32 9 10
            Fill-Circle $g 5 6 2.5 10; Fill-Circle $g 26 8 2.5 10; Fill-Circle $g 24 19 2 10
            Fill-Ellipse $g 16 21 8 7 1; Fill-Circle $g 16 12 6.8 1
            Draw-Tri $g 9 10 10 4 14 7 3; Draw-Tri $g 18 7 22 4 23 10 3
            Fill-Ellipse $g 23 16 2.4 4.2 1; Fill-Circle $g 12 22 2.5 3
            Fill-Rect $g 10 17 12 2.5 2; Fill-Circle $g 16 19 1.8 4
            $g = Add-Outline $g @(1,3,2,4) 0
            Set-Px $g 13 11 0; Set-Px $g 19 11 0; Set-Px $g 15 13 10; Set-Px $g 16 13 10
        }
        7 { # 酷炫企鹅
            Fill-Rect $g 0 0 32 22 7; Fill-Rect $g 0 22 32 10 1; Fill-Rect $g 0 26 32 6 6
            Fill-Circle $g 5 5 1.8 1; Fill-Circle $g 26 6 1.8 1
            Fill-Ellipse $g 16 19 8 9 0; Fill-Ellipse $g 16 20 5.6 6.8 1
            Fill-Circle $g 16 10 6.2 0; Fill-Ellipse $g 16 11.2 4.6 4.0 1
            Fill-Rect $g 10 9 5 3 3; Fill-Rect $g 17 9 5 3 3; Fill-Rect $g 15 10 2 1 3
            Draw-Tri $g 14 13 18 13 16 15.5 4
            Fill-Ellipse $g 12 27 2.8 1.5 3; Fill-Ellipse $g 20 27 2.8 1.5 3
            Fill-Rect $g 13 16 6 2 2; Fill-Rect $g 15 16 2 3 2
        }
        8 { # 太空宇航员
            Fill-Rect $g 0 0 32 32 9
            Fill-Circle $g 5 5 2 4; Fill-Circle $g 26 7 2 4; Fill-Circle $g 7 24 2.5 7; Fill-Circle $g 26 23 3.2 3
            Fill-Rect $g 9 15 14 11 1; Fill-Rect $g 11 25 4 5 1; Fill-Rect $g 17 25 4 5 1
            Fill-Rect $g 6 16 3 7 1; Fill-Rect $g 23 16 3 7 1; Fill-Rect $g 12 18 8 4 2
            Fill-Circle $g 16 10 6.6 1; Fill-Ellipse $g 16 10.5 4.8 3.8 8; Fill-Rect $g 13 8 2 1 7
            Fill-Rect $g 11 28 4 2 13; Fill-Rect $g 17 28 4 2 13
            $g = Add-Outline $g @(1,2,8,13) 0
        }
        9 { # 皇冠小青蛙
            Fill-Rect $g 0 0 32 22 7; Fill-Rect $g 0 22 32 10 8; Fill-Ellipse $g 16 26 11 3.5 6
            Fill-Circle $g 5 25 2.5 10; Fill-Circle $g 27 25 2.5 10
            Fill-Ellipse $g 16 18 8.5 7.5 5; Fill-Circle $g 10 10 3.2 5; Fill-Circle $g 22 10 3.2 5
            Fill-Ellipse $g 16 20 5.5 4.5 12; Fill-Circle $g 10 10 1.6 1; Fill-Circle $g 22 10 1.6 1
            Fill-Rect $g 13 4 6 3 4; Set-Px $g 13 3 4; Set-Px $g 16 3 4; Set-Px $g 18 3 4
            Fill-Circle $g 10 16 1.5 10; Fill-Circle $g 22 16 1.5 10
            $g = Add-Outline $g @(5,12,4,10) 0
            Set-Px $g 10 10 0; Set-Px $g 22 10 0; Fill-Rect $g 13 15 6 1 0
        }
        10 { # 森林蘑菇屋
            Fill-Rect $g 0 0 32 21 7; Fill-Circle $g 25 5 3.2 4; Fill-Circle $g 7 6 2.8 1; Fill-Circle $g 10 6 2.2 1
            Fill-Rect $g 0 21 32 11 5; Fill-Rect $g 9 16 14 11 12; Fill-Rect $g 13 20 6 7 11; Fill-Rect $g 17 23 1 1 4
            Fill-Ellipse $g 16 14 11 6.5 2; Fill-Rect $g 5 15 22 3 2
            Fill-Circle $g 10 12 1.8 1; Fill-Circle $g 17 10 2.1 1; Fill-Circle $g 23 13 1.7 1
            Fill-Rect $g 10 18 2 3 7; Fill-Rect $g 20 18 2 3 7
            $g = Add-Outline $g @(2,12,11) 0
        }
        11 { # 彩虹热气球
            Fill-Rect $g 0 0 32 32 7; Fill-Circle $g 6 24 3.5 1; Fill-Circle $g 9 24 2.8 1; Fill-Circle $g 25 22 3.5 1
            Fill-Circle $g 16 11 9.5 2; Fill-Rect $g 7 7 18 3 3; Fill-Rect $g 7 10 18 3 4
            Fill-Rect $g 8 13 16 3 5; Fill-Rect $g 10 16 12 3 9; Fill-Rect $g 13 19 6 2 10
            Fill-Rect $g 13 23 6 5 11; Fill-Rect $g 13 23 6 1 4
            $g = Add-Outline $g @(2,3,4,5,9,10,11) 0
            Set-Px $g 13 21 0; Set-Px $g 13 22 0; Set-Px $g 18 21 0; Set-Px $g 18 22 0
        }
        12 { # 糖果大火箭
            Fill-Rect $g 0 0 32 32 8; Fill-Circle $g 5 6 2 4; Fill-Circle $g 26 8 2 4; Fill-Circle $g 25 25 2.2 10
            Draw-Tri $g 12 23 20 23 16 30 3; Draw-Tri $g 14 23 18 23 16 28 4
            Draw-Tri $g 7 23 12 15 12 23 10; Draw-Tri $g 25 23 20 15 20 23 10
            Fill-Rect $g 11 9 10 14 1; Draw-Tri $g 11 9 21 9 16 2 2; Fill-Circle $g 16 14 2.8 7; Fill-Rect $g 11 21 10 2 2
            $g = Add-Outline $g @(1,2,10,3,4) 0
        }
        13 { # 火山小恐龙
            Fill-Rect $g 0 0 32 22 12; Fill-Rect $g 0 22 32 10 3
            Draw-Tri $g 14 22 31 22 24 8 11; Fill-Circle $g 24 7 2.5 2; Fill-Circle $g 22 5 2 4
            Fill-Ellipse $g 12 20 6 5.5 5; Fill-Circle $g 12 12 5.2 5; Fill-Rect $g 9 23 3 4 5; Fill-Rect $g 14 23 3 4 5
            Fill-Rect $g 16 19 4 3 5; Fill-Ellipse $g 11 20 3.2 3.8 4; Fill-Rect $g 6 10 2 2 2; Fill-Rect $g 6 14 2 2 2
            $g = Add-Outline $g @(5,4,2) 0
            Set-Px $g 13 11 0; Set-Px $g 15 13 0
        }
        14 { # 美味拉面碗
            Fill-Rect $g 0 0 32 32 12; Fill-Rect $g 0 24 32 8 11
            Fill-Rect $g 18 3 12 2 3; Fill-Rect $g 19 6 11 2 3
            Fill-Ellipse $g 16 19 11 8 2; Fill-Rect $g 5 13 22 6 2; Fill-Ellipse $g 16 13 10.5 4.2 4
            Fill-Ellipse $g 11 12 3 2 1; Fill-Circle $g 11 12 1.2 3; Fill-Circle $g 21 12 2.4 10
            Fill-Rect $g 14 14 2 2 5; Fill-Rect $g 18 11 2 2 5; Fill-Rect $g 10 25 12 2 4
            $g = Add-Outline $g @(2,4,10,5,1) 0
        }
        15 { # 海洋蓝鲸鱼
            Fill-Rect $g 0 0 32 19 7; Fill-Rect $g 0 19 32 13 6
            Fill-Circle $g 13 6 2 1; Fill-Circle $g 17 5 2 1; Fill-Rect $g 14 7 2 4 1
            Fill-Ellipse $g 15 18 9.5 6.2 8; Draw-Tri $g 23 18 30 12 30 23 8
            Fill-Ellipse $g 13 21 6.8 2.8 1; Fill-Circle $g 9 17 1.2 10
            $g = Add-Outline $g @(8,1,10) 0
            Set-Px $g 10 16 0
        }
        16 { # 锦鲤荷花池
            Fill-Rect $g 0 0 32 32 6; Fill-Circle $g 7 8 5.2 5; Fill-Circle $g 25 24 5.2 5
            Fill-Circle $g 25 8 3.6 10; Fill-Circle $g 25 8 1.5 4
            Fill-Ellipse $g 15 16 7.5 4.2 3; Draw-Tri $g 22 16 27 12 27 20 2
            Fill-Circle $g 12 15 2 1; Fill-Circle $g 17 17 1.8 2
            Fill-Circle $g 7 25 3.2 1; Fill-Circle $g 7 25 1.3 4
            $g = Add-Outline $g @(3,2,1,10,4) 0
            Set-Px $g 10 15 0
        }
        17 { # 呆萌小狐狸
            Fill-Rect $g 0 0 32 22 6; Fill-Rect $g 0 22 32 10 5
            Draw-Tri $g 7 15 9 4 15 11 3; Draw-Tri $g 25 15 23 4 17 11 3
            Fill-Ellipse $g 16 16 9 7 3; Draw-Tri $g 9 17 23 17 16 24 1
            Fill-Ellipse $g 16 25 6 4 3; Fill-Circle $g 23 24 3 1
            $g = Add-Outline $g @(3,1) 0
            Set-Px $g 12 15 0; Set-Px $g 20 15 0; Fill-Rect $g 15 20 2 2 0
        }
        18 { # 甜美甜甜圈
            Fill-Rect $g 0 0 32 32 7
            Fill-Circle $g 16 16 11 12; Fill-Circle $g 16 15 10.2 10; Fill-Circle $g 16 16 4.2 7
            Fill-Rect $g 10 10 3 2 4; Fill-Rect $g 19 9 3 2 5; Fill-Rect $g 22 16 2 3 8; Fill-Rect $g 9 19 3 2 2; Fill-Rect $g 16 22 3 2 4
            $g = Add-Outline $g @(12,10,4,5,8,2) 0
        }
        19 { # 草莓冰淇淋
            Fill-Rect $g 0 0 32 32 12
            Draw-Tri $g 10 17 22 17 16 29 3
            Fill-Circle $g 16 12 6.8 10; Fill-Circle $g 12 15 4.2 1; Fill-Circle $g 20 15 4.2 5
            Fill-Circle $g 16 5 2.4 2; Fill-Rect $g 15 2 2 2 5
            $g = Add-Outline $g @(3,10,1,5,2) 0
        }
        20 { # 笑脸太阳花
            Fill-Rect $g 0 0 32 23 7; Fill-Rect $g 0 23 32 9 5
            Fill-Rect $g 15 18 2 10 5; Fill-Ellipse $g 11 22 3.5 1.8 5; Fill-Ellipse $g 21 22 3.5 1.8 5
            Fill-Circle $g 16 6 3.5 4; Fill-Circle $g 16 18 3.5 4; Fill-Circle $g 10 12 3.5 4; Fill-Circle $g 22 12 3.5 4
            Fill-Circle $g 11 8 3 4; Fill-Circle $g 21 8 3 4; Fill-Circle $g 11 16 3 4; Fill-Circle $g 21 16 3 4
            Fill-Circle $g 16 12 5.2 11
            $g = Add-Outline $g @(4,11,5) 0
            Set-Px $g 14 11 1; Set-Px $g 18 11 1; Fill-Rect $g 14 14 4 1 1
        }
        21 { # 迷你小章鱼
            Fill-Rect $g 0 0 32 32 7
            Fill-Circle $g 6 6 2 1; Fill-Circle $g 25 9 1.6 1; Fill-Circle $g 8 24 2.2 1
            Fill-Circle $g 16 12 7.5 10
            Fill-Rect $g 8 18 3 8 10; Fill-Rect $g 13 19 3 9 10; Fill-Rect $g 18 19 3 9 10; Fill-Rect $g 22 18 3 8 10
            Fill-Circle $g 13 13 1.5 1; Fill-Circle $g 19 13 1.5 1
            $g = Add-Outline $g @(10,1) 0
            Set-Px $g 13 13 0; Set-Px $g 19 13 0; Fill-Rect $g 15 15 2 1 2
        }
        22 { # 小蜜蜂花丛
            Fill-Rect $g 0 0 32 23 7; Fill-Rect $g 0 23 32 9 5
            Fill-Circle $g 6 26 2.5 2; Fill-Circle $g 25 26 2.5 10
            Fill-Ellipse $g 13 9 4.5 3.2 1; Fill-Ellipse $g 19 9 4.5 3.2 1
            Fill-Ellipse $g 16 16 8 5.5 4
            Fill-Rect $g 11 12 2.5 8 0; Fill-Rect $g 16 11 2.5 10 0; Fill-Rect $g 21 13 2 6 0
            $g = Add-Outline $g @(4,1) 0
            Set-Px $g 10 15 1; Set-Px $g 10 16 0
        }
        23 { # 可爱南瓜灯
            Fill-Rect $g 0 0 32 24 9; Fill-Rect $g 0 24 32 8 11
            Fill-Circle $g 5 6 2.2 4; Fill-Circle $g 26 7 2.2 4
            Fill-Rect $g 14 5 4 4 5
            Fill-Ellipse $g 16 17 10 8 3; Fill-Ellipse $g 16 17 5 8 3
            Draw-Tri $g 10 15 14 15 12 12 4; Draw-Tri $g 18 15 22 15 20 12 4
            Fill-Rect $g 11 19 10 3 4
            $g = Add-Outline $g @(3,5) 0
        }
        24 { # 圣诞小松树
            Fill-Rect $g 0 0 32 24 8; Fill-Rect $g 0 24 32 8 1
            Fill-Circle $g 6 6 1.5 1; Fill-Circle $g 25 8 1.5 1; Fill-Circle $g 8 16 1.5 1
            Fill-Rect $g 14 22 4 6 11
            Draw-Tri $g 16 5 8 13 24 13 5; Draw-Tri $g 16 9 6 18 26 18 5; Draw-Tri $g 16 14 5 23 27 23 5
            Fill-Circle $g 16 5 2 4; Fill-Circle $g 12 15 1.5 2; Fill-Circle $g 20 19 1.5 2; Fill-Circle $g 15 20 1.5 4
            $g = Add-Outline $g @(5,4,2,11) 0
        }
        25 { # 赛博小跑车
            Fill-Rect $g 0 0 32 19 9; Fill-Rect $g 0 19 32 13 13
            Fill-Circle $g 26 6 3 4; Fill-Rect $g 4 24 6 2 4; Fill-Rect $g 14 24 6 2 4; Fill-Rect $g 24 24 6 2 4
            Fill-Rect $g 4 15 24 7 2; Fill-Rect $g 9 10 14 6 2; Fill-Rect $g 11 11 10 4 7
            Fill-Circle $g 9 22 3.2 0; Fill-Circle $g 23 22 3.2 0
            Fill-Circle $g 9 22 1.4 4; Fill-Circle $g 23 22 1.4 4
            $g = Add-Outline $g @(2,7) 0
        }
    }
    return ,$g
}

$rawDir = "F:\Antigravity工作区\微信小程序\web-game\assets\raw_levels"
$levels = @()

# L01~L04：由 4 张全新 Nano Banana 原图按 16/16/20/20 量化生成
$levels += Quantize-FromImage "$rawDir\level_01.png" 1 '可爱小黄鸭' 16 @(0,1,2,4,5,6,7) 5
$levels += Quantize-FromImage "$rawDir\level_02.png" 2 '微笑小熊猫' 16 @(0,1,2,3,5,7,11) 5
$levels += Quantize-FromImage "$rawDir\level_04.png" 3 '草莓大蛋糕' 20 @(0,1,2,4,5,7,10,12) 7
$levels += Quantize-FromImage "$rawDir\level_06.png" 4 '阳光椰子树' 20 @(0,1,2,4,5,7,8,11) 7

$baseNames = @{
    5='萌趣柴犬'; 6='招财小猫'; 7='酷炫企鹅'; 8='太空宇航员'; 9='皇冠小青蛙';
    10='森林蘑菇屋'; 11='彩虹热气球'; 12='糖果大火箭'; 13='火山小恐龙'; 14='美味拉面碗';
    15='海洋蓝鲸鱼'; 16='锦鲤荷花池'; 17='呆萌小狐狸'; 18='甜美甜甜圈'; 19='草莓冰淇淋';
    20='笑脸太阳花'; 21='迷你小章鱼'; 22='小蜜蜂花丛'; 23='可爱南瓜灯'; 24='圣诞小松树'; 25='赛博小跑车';
}

# L05~L25：21 套独立清晰主题（按 5 档网格渐进缩放）
for ($i = 5; $i -le 25; $i++) {
    $N = Get-GridSizeForLevel $i
    $tpl = Build-Template32 $i
    $g = Resample-Grid $tpl $N $false 0
    $levels += Format-LevelObj $i $baseNames[$i] $N $g
}

# L26~L50：镜像 + 主题色板轮换 + 新关卡名（全部 32x32 满规格高难创新关）
$variantPrefixes = @('幻彩', '星际', '极光', '糖霜', '秘境')
for ($i = 26; $i -le 50; $i++) {
    $srcTid = 5 + (($i - 26) % 21)
    $tpl = Build-Template32 $srcTid
    $shift = 1 + (($i - 26) % 7)
    $prefix = $variantPrefixes[($i - 26) % $variantPrefixes.Count]
    $name = "${prefix}$($baseNames[$srcTid].Substring($baseNames[$srcTid].Length - 2))"
    $g = Resample-Grid $tpl 32 ($i % 2 -eq 0) $shift
    $levels += Format-LevelObj $i $name 32 $g
}

$json = ConvertTo-Json -InputObject $levels -Depth 4 -Compress
$outFile = "F:\Antigravity工作区\微信小程序\web-game\js\levelsData.js"
$content = "// 自动生成：5 档动态网格渐进（16/20/24/28/32）完整 50 关像素画数据`r`nexport const LEVELS_DATA = $json;`r`n"
[System.IO.File]::WriteAllText($outFile, $content, [System.Text.Encoding]::UTF8)
Write-Host "已成功写入 $outFile (共 $($levels.Count) 关)"
