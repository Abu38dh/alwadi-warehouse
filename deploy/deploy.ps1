# نشر آمن لمنصة مستودع الوادي (الموقع + برنامج الواتساب)
#
# الخطوات:
#   1) اختبارات البرنامج والموقع — أي فشل = ما يُنشر شي
#   2) لو تغيّرت قاعدة البيانات (ملف migration جديد) = تأكيد منك أولاً
#   3) لو تغيّر كود البرنامج: يبني ملفي التثبيت ويرفعهم
#   4) ينشر الموقع، ثم يفحصه. الفحص فشل = يرجع للنسخة السابقة لحاله
#   5) لو برنامج الواتساب مثبّت على هذا الجهاز: يحدّثه ويتأكد إنه رجع متصل (وإلا يرجّع ملفاته القديمة)
#   6) يحفظ التعديلات في GitHub
#
# التشغيل: دبل كلك على "نشر.cmd" في مجلد المشروع.
# خيارات: -Message "وصف التعديل"  -Yes (بدون أسئلة)  -SkipGit
param(
  [string]$Message = '',
  [switch]$Yes,
  [switch]$SkipGit,
  [switch]$NoDialog
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$Root     = Split-Path -Parent $PSScriptRoot
$Site     = Join-Path $Root 'warehouse-site-vercel'
$Prog     = Join-Path $Root 'inovces'
$Tools    = Join-Path $Root '.tools'
$Node     = Join-Path $Tools 'node24\node.exe'
$State    = Join-Path $Tools 'deploy-state'
$ProdUrl  = 'https://alwadi-warehouse.vercel.app'
$Install  = Join-Path $env:LOCALAPPDATA 'AlwadyWhatsApp'
$Stamp    = Get-Date -Format 'yyyy-MM-dd_HH-mm-ss'

New-Item -ItemType Directory -Force $State, (Join-Path $Tools 'deploy-logs') | Out-Null
$Log = Join-Path $Tools "deploy-logs\$Stamp.log"
Start-Transcript -Path $Log -Append | Out-Null

$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')

function Say($t, $c = 'Gray') { Write-Host $t -ForegroundColor $c }
function Step($t) { Write-Host ''; Write-Host "=== $t ===" -ForegroundColor Cyan }

function Show-Result($ok, $text) {
  if ($NoDialog) { return }
  try {
    Add-Type -AssemblyName System.Windows.Forms
    $icon = if ($ok) { [System.Windows.Forms.MessageBoxIcon]::Information } else { [System.Windows.Forms.MessageBoxIcon]::Error }
    $opts = [System.Windows.Forms.MessageBoxOptions]::RtlReading -bor [System.Windows.Forms.MessageBoxOptions]::RightAlign
    [System.Windows.Forms.MessageBox]::Show($text, 'نشر منصة الوادي', [System.Windows.Forms.MessageBoxButtons]::OK, $icon, [System.Windows.Forms.MessageBoxDefaultButton]::Button1, $opts) | Out-Null
  } catch {}
}

function Fail($text) {
  Say ''
  Say "XX $text" 'Red'
  Say "السجل الكامل: $Log" 'DarkGray'
  Stop-Transcript | Out-Null
  Show-Result $false "$text`n`nالسجل: $Log"
  exit 1
}

function Run-Vercel([string[]]$VArgs) {
  Push-Location $Site
  try {
    $out = & cmd.exe /c ("vercel.cmd " + ($VArgs -join ' ') + ' 2>&1')
    return @{ code = $LASTEXITCODE; out = ($out -join "`n") }
  } finally { Pop-Location }
}

function Run-Tests($dir, $label) {
  $pkg = Get-Content (Join-Path $dir 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $files = ($pkg.scripts.test -replace '^node\s+--test\s+', '').Trim()
  Push-Location $dir
  try {
    $out = & cmd.exe /c ("`"$Node`" --test $files 2>&1")
    $code = $LASTEXITCODE
  } finally { Pop-Location }
  $summary = $out | Select-String '^\S+ (tests|pass|fail) \d+' | ForEach-Object { $_.Line.Trim() }
  Say ("$label : " + ($summary -join ' | '))
  if ($code -ne 0) {
    $out | Select-String 'not ok|AssertionError|Error' | Select-Object -First 15 | ForEach-Object { Say $_.Line 'Red' }
    Fail "اختبارات $label فشلت — ما انرفع شي. صلّح الخطأ وأعد التشغيل."
  }
}

# ملفات البرنامج المتتبعة في git (بدون الاختبارات) => بصمة واحدة: تغيّرت = لازم ملفات تثبيت جديدة
function Program-Hash {
  Push-Location $Root
  try { $files = git ls-files inovces | Where-Object { $_ -notmatch '/test-' } | Sort-Object } finally { Pop-Location }
  $sha = [Security.Cryptography.SHA256]::Create()
  $ms = New-Object IO.MemoryStream
  foreach ($f in $files) {
    $p = Join-Path $Root $f
    if (Test-Path $p) { $b = [IO.File]::ReadAllBytes($p); $n = [Text.Encoding]::UTF8.GetBytes($f); $ms.Write($n, 0, $n.Length); $ms.Write($b, 0, $b.Length) }
  }
  return ([BitConverter]::ToString($sha.ComputeHash($ms.ToArray())) -replace '-', '').ToLower()
}

# قفل: نسختين من النشر بنفس الوقت ممنوع
$Lock = Join-Path $State 'deploy.lock'
if ((Test-Path $Lock) -and ((Get-Date) - (Get-Item $Lock).LastWriteTime).TotalMinutes -lt 30) { Fail 'فيه نشر ثاني شغّال الحين (أو انقطع قبل أقل من 30 دقيقة). انتظر وحاول مرة ثانية.' }
Set-Content $Lock $Stamp
try {

# ---------------------------------------------------------------- 0) التجهيزات
Step 'التجهيزات'
if (-not (Test-Path $Node)) { Fail "Node 24 للاختبارات غير موجود: $Node" }
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Fail 'git غير مثبّت.' }
if (-not (Get-Command vercel.cmd -ErrorAction SilentlyContinue)) { Fail 'أداة فيرسيل غير مثبّتة (npm install -g vercel).' }
$who = Run-Vercel @('whoami')
if ($who.code -ne 0) { Fail 'مو مسجّل دخول في فيرسيل. شغّل: vercel login' }
Say "فيرسيل: $(($who.out -split "`n")[-1].Trim())"

# ---------------------------------------------------------------- 1) الاختبارات
Step 'الاختبارات'
Run-Tests $Prog 'البرنامج'
Run-Tests $Site 'الموقع'

# ---------------------------------------------------------------- 2) قاعدة البيانات
Step 'قاعدة البيانات'
$migFile = Join-Path $State 'migrations.txt'
$migNow = (Get-ChildItem (Join-Path $Site 'migrations') -Filter *.sql | Sort-Object Name | ForEach-Object Name)
$migOld = if (Test-Path $migFile) { Get-Content $migFile } else { $migNow }
$newMig = $migNow | Where-Object { $migOld -notcontains $_ }
if ($newMig) {
  Say "تغيير على قاعدة البيانات: $($newMig -join ', ')" 'Yellow'
  Say 'هذا يتطبّق على البيانات الحقيقية، والرجوع التلقائي يرجّع الكود بس (مو القاعدة).' 'Yellow'
  Say "حمّل نسخة من السجلات قبل: $ProdUrl/admin/data" 'Yellow'
  if (-not $Yes) {
    $ans = Read-Host 'تكمل؟ اكتب نعم'
    if ($ans.Trim() -ne 'نعم') { Fail 'انلغى النشر (ما انرفع شي).' }
  }
} else { Say 'ما فيه تغيير على قاعدة البيانات.' }

# ---------------------------------------------------------------- 3) ملفات التثبيت (لو تغيّر البرنامج)
Step 'ملفات التثبيت'
$hashFile = Join-Path $State 'program-hash.txt'
$progHash = Program-Hash
$progChanged = -not (Test-Path $hashFile) -or ((Get-Content $hashFile -Raw).Trim() -ne $progHash)
if ($progChanged) {
  Say 'كود البرنامج تغيّر: بناء ملفي التثبيت...'
  Push-Location $Prog
  try {
    & cmd.exe /c ("`"$Node`" build-exe.js 2>&1") | Select-Object -Last 2 | ForEach-Object { Say $_ }
    if ($LASTEXITCODE -ne 0) { Fail 'تعذر بناء ملف الطابعة.' }
    & cmd.exe /c ("`"$Node`" build-main.js 2>&1") | Select-Object -Last 2 | ForEach-Object { Say $_ }
    if ($LASTEXITCODE -ne 0) { Fail 'تعذر بناء ملف برنامج الواتساب.' }
  } finally { Pop-Location }

  # توكن التخزين من إعدادات فيرسيل (ملف مؤقت ينحذف على طول)
  $envTmp = Join-Path $State "env-$Stamp.tmp"
  $pull = Run-Vercel @('env', 'pull', "`"$envTmp`"", '--environment=production', '--yes')
  $tokLine = if (Test-Path $envTmp) { Get-Content $envTmp | Where-Object { $_ -match '^BLOB_READ_WRITE_TOKEN=' } } else { $null }
  Remove-Item $envTmp -Force -ErrorAction SilentlyContinue
  if (-not $tokLine) { Fail 'تعذر جلب توكن التخزين من فيرسيل.' }
  $env:BLOB_READ_WRITE_TOKEN = ($tokLine -replace '^BLOB_READ_WRITE_TOKEN=', '').Trim('"')
  try {
    Push-Location $Site
    try {
      $up = & cmd.exe /c ("`"$Node`" scripts\upload-installer.js ..\inovces\dist\printer-setup.exe 2>&1")
      if ($LASTEXITCODE -ne 0) { Fail "تعذر رفع ملف الطابعة: $($up -join ' ')" }
      $printerUrl = ($up | Where-Object { $_ -match '^https://' } | Select-Object -First 1).Trim()
      & cmd.exe /c ("`"$Node`" scripts\upload-main-installer.js 2>&1") | ForEach-Object { Say $_ }
      if ($LASTEXITCODE -ne 0) { Fail 'تعذر رفع ملف برنامج الواتساب.' }
    } finally { Pop-Location }
  } finally { Remove-Item Env:BLOB_READ_WRITE_TOKEN -ErrorAction SilentlyContinue }
  $urlTmp = Join-Path $State "url-$Stamp.tmp"
  Set-Content -Path $urlTmp -Value $printerUrl -NoNewline -Encoding ascii
  $upd = Run-Vercel @('env', 'update', 'PRINTER_INSTALLER_URL', '--environment=production', '--yes', '<', "`"$urlTmp`"")
  Remove-Item $urlTmp -Force -ErrorAction SilentlyContinue
  if ($upd.code -ne 0) { Fail "تعذر تحديث رابط ملف الطابعة في فيرسيل: $($upd.out)" }
  Say 'انرفع ملفا التثبيت الجديدين.' 'Green'
} else { Say 'كود البرنامج ما تغيّر: ملفات التثبيت نفسها.' }

# ---------------------------------------------------------------- 4) النشر + الفحص + الرجوع التلقائي
Step 'نشر الموقع'
$list = Run-Vercel @('list', 'alwadi-warehouse', '--prod', '--format', 'json')
$prevId = $null
try { $prevId = (($list.out.Substring($list.out.IndexOf('{'))) | ConvertFrom-Json).deployments | Where-Object { $_.state -eq 'READY' } | Select-Object -First 1 -ExpandProperty id } catch {}
Say "النسخة الحالية (للرجوع): $prevId"

$dep = Run-Vercel @('deploy', '--prod', '--yes')
if ($dep.code -ne 0) { Fail "النشر فشل في فيرسيل (الموقع باقي على النسخة السابقة):`n$(($dep.out -split "`n" | Select-Object -Last 8) -join "`n")" }
Say 'انرفع. فحص الموقع...'

function Check-Site {
  foreach ($p in '/healthz', '/login') {
    $ok = $false
    for ($i = 0; $i -lt 6 -and -not $ok; $i++) {
      try {
        $r = Invoke-WebRequest -Uri "$ProdUrl$p" -UseBasicParsing -TimeoutSec 30 -MaximumRedirection 0
        $ok = $r.StatusCode -eq 200
      } catch { Start-Sleep -Seconds 5 }
    }
    if (-not $ok) { return "$p ما رد بشكل صحيح" }
    Say "  $p : سليم" 'Green'
  }
  return $null
}
$problem = Check-Site
if ($problem) {
  Say "الفحص فشل ($problem) — رجوع للنسخة السابقة..." 'Red'
  if ($prevId) {
    $rb = Run-Vercel @('rollback', $prevId, '--yes')
    Say $rb.out
    Fail "الموقع الجديد ما اشتغل ($problem)، فرجّعته للنسخة السابقة. صلّح الخطأ وأعد النشر."
  }
  Fail "الموقع الجديد ما اشتغل ($problem) وما لقيت نسخة سابقة أرجع لها! ادخل لوحة فيرسيل وسوّ Rollback."
}
Set-Content $migFile $migNow

# ---------------------------------------------------------------- 5) برنامج الواتساب على هذا الجهاز
Step 'برنامج الواتساب على هذا الجهاز'
$localNote = ''
if ($progChanged -and (Test-Path (Join-Path $Install 'index.js'))) {
  $srcPkg = (Get-Content (Join-Path $Prog 'package.json') -Raw | ConvertFrom-Json).dependencies | ConvertTo-Json -Compress
  $instPkg = (Get-Content (Join-Path $Install 'package.json') -Raw | ConvertFrom-Json).dependencies | ConvertTo-Json -Compress
  if ($srcPkg -ne $instPkg) {
    $localNote = 'المكتبات تغيّرت: ثبّت برنامج الواتساب من جديد (أجهزة المحاسبين ← برنامج واتساب الوادي) — التثبيت ما يمسح الإعدادات ولا ربط واتساب.'
    Say $localNote 'Yellow'
  } else {
    $files = ([regex]::Match((Get-Content (Join-Path $Prog 'build-main.js') -Raw -Encoding UTF8), 'const FILES = \[([\s\S]*?)\];').Groups[1].Value | Select-String "'([^']+)'" -AllMatches).Matches | ForEach-Object { $_.Groups[1].Value }
    $bak = Join-Path $Tools "program-backup\$Stamp"
    New-Item -ItemType Directory -Force $bak | Out-Null
    foreach ($f in $files) {
      $src = Join-Path $Prog $f; $dst = Join-Path $Install $f
      if ((Test-Path $dst) -and (Test-Path $src)) { Copy-Item $dst (Join-Path $bak $f) -Force; Copy-Item $src $dst -Force }
    }
    $restart = { Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq (Join-Path $Install 'node.exe') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -Confirm:$false } }
    & $restart
    $st = $null
    for ($i = 0; $i -lt 12 -and $st -ne 'connected'; $i++) {
      Start-Sleep -Seconds 5
      try { $st = ((Invoke-WebRequest -Uri 'http://127.0.0.1:4100/api/status' -UseBasicParsing -TimeoutSec 5).Content | ConvertFrom-Json).status } catch {}
    }
    if ($st -eq 'connected') {
      Say 'انحدّث برنامج الواتساب ورجع متصل.' 'Green'
    } elseif ($st) {
      Say "انحدّث البرنامج وحالته: $st (مو خلل بالضرورة — شيك صفحة واتساب في الموقع)." 'Yellow'
      $localNote = "برنامج الواتساب انحدّث وحالته: $st"
    } else {
      Say 'البرنامج الجديد ما اشتغل — أرجّع ملفاته القديمة...' 'Red'
      foreach ($f in $files) { $b = Join-Path $bak $f; if (Test-Path $b) { Copy-Item $b (Join-Path $Install $f) -Force } }
      & $restart
      $localNote = 'برنامج الواتساب الجديد ما اشتغل على هذا الجهاز، فرجّعت النسخة السابقة منه (الموقع انرفع عادي).'
    }
  }
} elseif ($progChanged) {
  $localNote = 'برنامج الواتساب مو مثبّت على هذا الجهاز: حدّثه على جهاز الشركة بتشغيل ملف التثبيت من جديد.'
  Say $localNote 'Yellow'
} else { Say 'ما يحتاج تحديث.' }
Set-Content $hashFile $progHash

# ---------------------------------------------------------------- 6) GitHub
Step 'الحفظ في GitHub'
$gitNote = ''
if (-not $SkipGit) {
  Push-Location $Root
  # git يكتب تنبيهات عادية على stderr، و PowerShell 5 يعتبرها أخطاء: نشغّله عن طريق cmd
  $ErrorActionPreference = 'Continue'
  try {
    & cmd.exe /c 'git add -A 2>nul'
    $changes = & cmd.exe /c 'git status --porcelain 2>nul'
    if ($changes) {
      if (-not $Message -and -not $Yes) { $Message = Read-Host 'وصف قصير للتعديل (أو Enter)' }
      if (-not $Message) { $Message = "نشر $Stamp" }
      $msgFile = Join-Path $State "msg-$Stamp.txt"
      [IO.File]::WriteAllText($msgFile, $Message, (New-Object Text.UTF8Encoding $false))
      & cmd.exe /c ("git commit -q -F `"$msgFile`" 2>nul")
      Remove-Item $msgFile -Force
    }
    & cmd.exe /c 'git push origin main 2>&1' | ForEach-Object { Say $_ }
    if ($LASTEXITCODE -ne 0) { $gitNote = 'التعديلات محفوظة على الجهاز، بس ما انرفعت لـ GitHub (سجّل دخول GitHub مرة وحدة: افتح PowerShell داخل مجلد المشروع واكتب git push).'; Say $gitNote 'Yellow' }
    else { Say 'انحفظ في GitHub.' 'Green' }
  } finally { Pop-Location; $ErrorActionPreference = 'Stop' }
}

# ---------------------------------------------------------------- تم
Stop-Transcript | Out-Null
$msg = "تم النشر بنجاح والموقع شغّال.`n$ProdUrl"
if ($progChanged) { $msg += "`n`nملفات تثبيت البرنامج والطابعة انرفعت بالنسخة الجديدة." }
if ($localNote) { $msg += "`n`n$localNote" }
if ($gitNote) { $msg += "`n`n$gitNote" }
Say ''
Say $msg 'Green'
Show-Result $true $msg
exit 0

} finally { Remove-Item $Lock -Force -ErrorAction SilentlyContinue }
