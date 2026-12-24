# Run from PowerShell 7 on Windows. No elevation or system Java installation is needed on the destination.
param([string]$JreZip)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$package = 'OpenJDK21U-jre_x64_windows_hotspot_21.0.13.1_2.zip'
$url = "https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/$package"
$checksum = "e15ee1e54a5a3b38027a09cedfa87bc3348d7dd3ce50866dd3d9671d7fffc6c1"
$build = Join-Path $PSScriptRoot 'build'
$stage = Join-Path $build ('portable-' + [guid]::NewGuid().ToString('N'))
$appDir = Join-Path $stage 'BG-Advisor'
$null = New-Item -Path $appDir -ItemType Directory
if (!$JreZip) {
    $JreZip = Join-Path $build $package
    if (!(Test-Path -LiteralPath $JreZip)) { Invoke-WebRequest -Uri $url -OutFile $JreZip }
}
if ((Get-FileHash -LiteralPath $JreZip).Hash -ne $checksum) { throw 'Runtime checksum mismatch' }
Push-Location -LiteralPath $projectRoot
try {
    & .\gradlew.bat :reader:installDist --console=plain
    if ($LASTEXITCODE) { throw 'Gradle distribution failed' }
    $dist = Join-Path $build 'install\bg-advisor'
    Copy-Item -LiteralPath "$dist\lib" -Destination $appDir -Recurse
    Copy-Item -LiteralPath 'LICENSE','NOTICE.md','README.md','THIRD-PARTY' -Destination $appDir -Recurse
    [IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path -LiteralPath $JreZip).Path, "$stage\jre")
    Copy-Item -LiteralPath "$stage\jre\jdk-21.0.13.1+2-jre" -Destination "$appDir\runtime" -Recurse
    $csc = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
    & $csc /nologo /target:winexe /optimize+ /codepage:65001 /r:System.Windows.Forms.dll /win32icon:static\favicon.ico "/out:$appDir\酒馆战棋助手.exe" reader\Launcher.cs
    if ($LASTEXITCODE) { throw 'Launcher compile failed' }
    $check = & "$appDir\runtime\bin\java.exe" '-Dstdout.encoding=UTF-8' -cp "$appDir\lib\*" org.bgadvisor.reader.Advisor --demo
    if ($LASTEXITCODE -or ($check -join '') -notlike '*强固*我方第 1 位*') { throw 'Demo failed' }
    $zip = Join-Path $stage 'BG-Advisor-Windows-x64.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($appDir, $zip, [IO.Compression.CompressionLevel]::Optimal, $true)
    Get-FileHash -LiteralPath $zip | Format-List Path, Hash
} finally {
    Pop-Location
}
