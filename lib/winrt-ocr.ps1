# Windows 内置 OCR (WinRT Windows.Media.Ocr.OcrEngine) 常驻子进程。
# 通信协议：stdin / stdout 每行一个 UTF-8 JSON 对象（内容全为 ASCII id + base64，响应含 Unicode 文本）。
# 请求： { "id": 1, "lang": "zh-Hans-CN", "images": [ { "id": "0", "b64": "..." } ] }
# 响应： { "id": 1, "ok": true, "results": { "0": "..." }, "errors": {} }
# 启动就绪： { "ready": true, "languages": ["zh-Hans-CN", ...], "defaultLang": "..." }
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataWriter, Windows.Storage.Streams, ContentType=WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null

$asTaskMethod = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name.StartsWith('IAsyncOperation')
})[0]

function Invoke-WinRtAsync($AsyncOp, [Type]$ResultType) {
  $m = $script:asTaskMethod.MakeGenericMethod($ResultType)
  $task = $m.Invoke($null, @($AsyncOp))
  $task.Wait()
  return $task.Result
}

$script:engines = @{}
$script:supported = @()
foreach ($l in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
  $script:supported += $l.LanguageTag
}

function Get-OcrEngine([string]$Lang) {
  $tag = if ($Lang) { $Lang.Trim() } else { 'auto' }
  if ($tag -eq 'auto' -or $tag -eq '') {
    if ($script:engines.ContainsKey('auto')) { return $script:engines['auto'] }
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if (-not $engine) {
      $fb = New-Object Windows.Globalization.Language('zh-Hans-CN')
      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($fb)
    }
    $script:engines['auto'] = $engine
    return $engine
  }
  if ($script:engines.ContainsKey($tag)) { return $script:engines[$tag] }
  $engine = $null
  try {
    $culture = New-Object Windows.Globalization.Language($tag)
    if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($culture)) {
      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($culture)
    }
  } catch {}
  if (-not $engine -and $tag -ne 'zh-Hans-CN') {
    try {
      $fallback = New-Object Windows.Globalization.Language('zh-Hans-CN')
      if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($fallback)) {
        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($fallback)
      }
    } catch {}
  }
  if (-not $engine) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  }
  $script:engines[$tag] = $engine
  return $engine
}

# 预热默认引擎，把初始化耗时放在启动阶段，第一次请求就能直接读图。
Get-OcrEngine 'auto' | Out-Null

$initMsg = @{ ready = $true; languages = $script:supported; maxDimension = [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension }
[Console]::Out.WriteLine(($initMsg | ConvertTo-Json -Compress -Depth 4))
[Console]::Out.Flush()

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  try {
    $req = $line | ConvertFrom-Json
    $engine = Get-OcrEngine ([string]$req.lang)
    $results = @{}
    $details = @{}
    $errors = @{}
    foreach ($img in $req.images) {
      $key = [string]$img.id
      try {
        $bytes = [Convert]::FromBase64String([string]$img.b64)
        $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
        $writer = New-Object Windows.Storage.Streams.DataWriter($stream)
        $writer.WriteBytes($bytes)
        Invoke-WinRtAsync ($writer.StoreAsync()) ([UInt32]) | Out-Null
        $stream.Seek(0) | Out-Null
        $decoder = Invoke-WinRtAsync ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap = Invoke-WinRtAsync ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $ocr = Invoke-WinRtAsync ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
        $lines = @()
        $lineObjs = @()
        foreach ($ln in $ocr.Lines) {
          $lines += $ln.Text
          $firstWord = $null
          foreach ($w in $ln.Words) { $firstWord = $w; break }
          if ($firstWord) {
            $r = $firstWord.BoundingRect
            $lineObjs += @{ t = $ln.Text; x = [double]$r.X; y = [double]$r.Y; h = [double]$r.Height }
          } else {
            $lineObjs += @{ t = $ln.Text; x = 0.0; y = 0.0; h = 0.0 }
          }
        }
        $results[$key] = (($lines -join "`n").Trim())
        $details[$key] = $lineObjs
        $bitmap.Dispose()
        $stream.Dispose()
      } catch {
        $results[$key] = ""
        $errors[$key] = $_.Exception.Message
      }
    }
    $resp = @{ id = $req.id; ok = $true; results = $results; errors = $errors }
    if ($req.detailed) { $resp.details = $details }
    [Console]::Out.WriteLine(($resp | ConvertTo-Json -Compress -Depth 5))
  } catch {
    $errMsg = $_.Exception.Message
    $resp = @{ id = 0; ok = $false; error = $errMsg }
    [Console]::Out.WriteLine(($resp | ConvertTo-Json -Compress -Depth 4))
  }
  [Console]::Out.Flush()
}
