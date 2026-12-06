# رجوع سريع: يرجّع الموقع لنسخة سابقة (خلال ثواني)، واختيارياً يرجّع برنامج الواتساب على هذا الجهاز لآخر نسخة قبل التحديث.
# التشغيل: دبل كلك على "رجوع.cmd" في مجلد المشروع.
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$Root    = Split-Path -Parent $PSScriptRoot
$Site    = Join-Path $Root 'warehouse-site-vercel'
$Tools   = Join-Path $Root '.tools'
$Install = Join-Path $env:LOCALAPPDATA 'AlwadyWhatsApp'
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')

Push-Location $Site
try { $raw = (& cmd.exe /c 'vercel.cmd list alwadi-warehouse --prod --format json 2>&1') -join "`n" } finally { Pop-Location }
$deps = @()
try { $deps = @((($raw.Substring($raw.IndexOf('{'))) | ConvertFrom-Json).deployments | Where-Object { $_.state -eq 'READY' } | Select-Object -First 6) } catch {}
if ($deps.Count -lt 2) { Write-Host 'ما لقيت نسخ سابقة (أو مو مسجّل دخول في فيرسيل: vercel login).' -ForegroundColor Red; exit 1 }

Write-Host ''
Write-Host 'نسخ الموقع (الأحدث أول):' -ForegroundColor Cyan
for ($i = 0; $i -lt $deps.Count; $i++) {
  $t = [DateTimeOffset]::FromUnixTimeMilliseconds([int64]$deps[$i].createdAt).LocalDateTime.ToString('yyyy-MM-dd HH:mm')
  $tag = if ($i -eq 0) { '  <= الحالية' } else { '' }
  Write-Host ("  [{0}] {1}{2}" -f $i, $t, $tag)
}
$pick = Read-Host 'رقم النسخة اللي ترجع لها (Enter = 1، النسخة اللي قبل الحالية)'
if (-not $pick) { $pick = '1' }
$n = 0
if (-not [int]::TryParse($pick, [ref]$n) -or $n -lt 1 -or $n -ge $deps.Count) { Write-Host 'رقم غير صحيح. ما تغيّر شي.' -ForegroundColor Red; exit 1 }

Push-Location $Site
try { & cmd.exe /c ("vercel.cmd rollback " + $deps[$n].id + " --yes 2>&1") | ForEach-Object { Write-Host $_ } } finally { Pop-Location }
Write-Host 'الموقع رجع للنسخة المختارة.' -ForegroundColor Green
Write-Host 'ملاحظة: النشر الجاي (نشر.cmd) يرجّع آخر تعديلاتك — صلّح الخطأ قبله.' -ForegroundColor Yellow

$bakRoot = Join-Path $Tools 'program-backup'
$last = if (Test-Path $bakRoot) { Get-ChildItem $bakRoot -Directory | Sort-Object Name -Descending | Select-Object -First 1 } else { $null }
if ($last -and (Test-Path (Join-Path $Install 'index.js'))) {
  $ans = Read-Host "ترجّع كمان برنامج الواتساب على هذا الجهاز للنسخة اللي قبل تحديث $($last.Name)؟ (نعم / Enter = لا)"
  if ($ans.Trim() -eq 'نعم') {
    Get-ChildItem $last.FullName -File | ForEach-Object { Copy-Item $_.FullName (Join-Path $Install $_.Name) -Force }
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq (Join-Path $Install 'node.exe') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -Confirm:$false }
    Write-Host 'رجع برنامج الواتساب للنسخة السابقة (يشتغل لحاله خلال 15 ثانية).' -ForegroundColor Green
  }
}
