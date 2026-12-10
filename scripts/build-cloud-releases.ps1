param(
  [Parameter(Mandatory = $true)]
  [string]$ServerUrl
)

$ErrorActionPreference = "Stop"
$cleanUrl = $ServerUrl.Trim().TrimEnd('/')
$root = Split-Path -Parent $PSScriptRoot

Write-Host "`n==> Bulut sunucu adresi gömülüyor: $cleanUrl" -ForegroundColor Cyan

# 1. Client production build with baked server URL (hides server box in APK)
$env:VITE_SERVER_URL = $cleanUrl
npm --prefix "$root\client" run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# 2. Configure Capacitor for live HTTPS cloud URL & build Android APK
$uri = [System.Uri]$cleanUrl
$capConfigPath = "$root\client\capacitor.config.json"
$capConfig = @{
  appId = "com.yahxi.watch"
  appName = "Yahxi Watch"
  webDir = "dist"
  server = @{
    url = $cleanUrl
    androidScheme = "https"
    cleartext = $true
    allowNavigation = @(
      $uri.Host,
      "*.youtube.com",
      "*.youtube-nocookie.com",
      "*.googlevideo.com",
      "*.ytimg.com"
    )
  }
} | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($capConfigPath, $capConfig, [System.Text.Encoding]::UTF8)

Push-Location "$root\client"
npx.cmd cap sync android
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }

$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-21.0.12.101-hotspot"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
Set-Location "$root\client\android"
.\gradlew.bat assembleDebug
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
Pop-Location

Copy-Item "$root\client\android\app\build\outputs\apk\debug\app-debug.apk" "$root\releases\Yahxi-Watch.apk" -Force

# 3. Configure Desktop Electron wrapper for cloud mode & build portable .exe
$cloudCfg = @{ serverUrl = $cleanUrl } | ConvertTo-Json
[System.IO.File]::WriteAllText("$root\desktop\cloud-config.json", $cloudCfg, [System.Text.Encoding]::UTF8)

Remove-Item "$root\desktop\bundle" -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path "$root\desktop\bundle\server", "$root\desktop\bundle\client" | Out-Null
Copy-Item "$root\server\src" "$root\desktop\bundle\server\src" -Recurse -Force
Copy-Item "$root\client\dist" "$root\desktop\bundle\client\dist" -Recurse -Force

$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
npm --prefix "$root\desktop" run dist
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Copy-Item "$root\desktop\dist\Yahxi-Watch-Desktop.exe" "$root\releases\Yahxi-Watch-Desktop-Bulut.exe" -Force
try {
  Copy-Item "$root\desktop\dist\Yahxi-Watch-Desktop.exe" "$root\releases\Yahxi-Watch-Desktop.exe" -Force -ErrorAction Stop
} catch {
  Write-Host "Not: Eski Yahxi-Watch-Desktop.exe açık olduğu için güncel sürüm Yahxi-Watch-Desktop-Bulut.exe olarak kaydedildi." -ForegroundColor Yellow
}

Write-Host "`n==> Tamamlandı! Hazır dosyalar:" -ForegroundColor Green
Get-ChildItem "$root\releases" | Select-Object Name, Length
