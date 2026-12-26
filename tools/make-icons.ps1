# Generates PNG app icons. Run: powershell -ExecutionPolicy Bypass -File tools\make-icons.ps1
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root 'icons'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$targets = @(@{ Size = 180; Name = 'apple-touch-icon.png' }, @{ Size = 192; Name = 'icon-192.png' }, @{ Size = 512; Name = 'icon-512.png' })
foreach ($t in $targets) {
  $s = [int]$t.Size
  $bmp = New-Object System.Drawing.Bitmap -ArgumentList $s, $s
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $rect = New-Object System.Drawing.Rectangle -ArgumentList 0, 0, $s, $s
  $c1 = [System.Drawing.Color]::FromArgb(255, 124, 92, 255)
  $c2 = [System.Drawing.Color]::FromArgb(255, 255, 92, 170)
  $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush -ArgumentList $rect, $c1, $c2, 45.0
  $g.FillRectangle($brush, $rect)
  $glow = New-Object System.Drawing.SolidBrush -ArgumentList ([System.Drawing.Color]::FromArgb(70, 255, 181, 71))
  $g.FillEllipse($glow, [int]($s * 0.45), [int]($s * 0.45), [int]($s * 0.9), [int]($s * 0.9))
  $font = New-Object System.Drawing.Font -ArgumentList 'Segoe UI', ([float]($s * 0.52)), ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
  $sf = New-Object System.Drawing.StringFormat
  $sf.Alignment = [System.Drawing.StringAlignment]::Center
  $sf.LineAlignment = [System.Drawing.StringAlignment]::Center
  $rf = New-Object System.Drawing.RectangleF -ArgumentList ([float]0), ([float]($s * -0.03)), ([float]$s), ([float]$s)
  $g.DrawString([string][char]0x20AB, $font, [System.Drawing.Brushes]::White, $rf, $sf)
  $path = Join-Path $out $t.Name
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose(); $brush.Dispose(); $glow.Dispose(); $font.Dispose()
  Write-Output "wrote $path"
}
