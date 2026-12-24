# Run from PowerShell 7 on Windows. No elevation or system Java installation is needed on the destination.
param([string]$JreZip, [switch]$Training, [string]$NodeZip)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$package = 'OpenJDK21U-jre_x64_windows_hotspot_21.0.13.1_2.zip'
$url = "https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/$package"
$checksum = "e15ee1e54a5a3b38027a09cedfa87bc3348d7dd3ce50866dd3d9671d7fffc6c1"
$build = Join-Path $PSScriptRoot 'build'
$stage = Join-Path $build ('portable-' + [guid]::NewGuid().ToString('N'))
$base = if ($Training) { 'BG-Training' } else { 'BG-Advisor' }
$appDir = Join-Path $stage $base
$null = New-Item -Path $appDir -ItemType Directory
if (!$JreZip) {
    $JreZip = Join-Path $build $package
    if (!(Test-Path -LiteralPath $JreZip)) { Invoke-WebRequest -Uri $url -OutFile $JreZip }
}
if ((Get-FileHash -LiteralPath $JreZip).Hash -ne $checksum) { throw 'Runtime checksum mismatch' }
if ($Training) {
    if (!$NodeZip) {
        $NodeZip = Join-Path $build 'node-v24.18.0-win-x64.zip'
        if (!(Test-Path -LiteralPath $NodeZip)) {
            Invoke-WebRequest -Uri 'https://nodejs.org/dist/v24.18.0/node-v24.18.0-win-x64.zip' -OutFile $NodeZip
        }
    }
    if ((Get-FileHash -LiteralPath $NodeZip).Hash -ne '0ae68406b42d7725661da979b1403ec9926da205c6770827f33aac9d8f26e821') {
        throw 'Node archive checksum mismatch'
    }
    $nodeArchive = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $NodeZip).Path)
    try {
        $null = New-Item -ItemType Directory -Path "$appDir\tools"
        foreach ($item in @('node.exe','LICENSE')) {
            $entry = $nodeArchive.GetEntry("node-v24.18.0-win-x64/$item")
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,"$appDir\tools\$item")
        }
    } finally {
        $nodeArchive.Dispose()
    }
    $files = & "$appDir\tools\node.exe" "$projectRoot\bg-engine\examples\portable-files.cjs" | ConvertFrom-Json
    if ($LASTEXITCODE -or !$files) { throw 'Missing planner modules' }
    foreach ($relative in $files) {
        if ($relative -notmatch '^[a-zA-Z0-9_/-]+\.c?js$' -or [IO.Path]::IsPathRooted($relative)) { throw 'Invalid planner file' }
        $target = Join-Path "$appDir\bg-engine" $relative
        $null = New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force
        Copy-Item -LiteralPath "$projectRoot\bg-engine\$relative" -Destination $target
    }
}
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
    $exeName = if ($Training) { '战棋自动招募模拟.exe' } else { '酒馆战棋助手.exe' }
    $define = if ($Training) { '/define:TRAINING' } else { '/define:READER' }
    & $csc /nologo /target:winexe /optimize+ /codepage:65001 /r:System.Windows.Forms.dll /win32icon:static\favicon.ico $define "/out:$appDir\$exeName" reader\Launcher.cs
    if ($LASTEXITCODE) { throw 'Launcher compile failed' }
    $check = & "$appDir\runtime\bin\java.exe" '-Dstdout.encoding=UTF-8' -cp "$appDir\lib\*" org.bgadvisor.reader.Advisor --demo
    if ($LASTEXITCODE -or ($check -join '') -notlike '*强固*我方第 1 位*') { throw 'Demo failed' }
    if ($Training) {
        $test = Start-Process -FilePath "$appDir\$exeName" -ArgumentList '--smoke' -WorkingDirectory $appDir -WindowStyle Hidden -Wait -PassThru
        if ($test.ExitCode) { throw 'Portable training validation failed' }
    }
    $zip = Join-Path $stage "$base-Windows-x64.zip"
    [IO.Compression.ZipFile]::CreateFromDirectory($appDir, $zip, [IO.Compression.CompressionLevel]::Optimal, $true)
    Get-FileHash -LiteralPath $zip | Format-List Path, Hash
} finally {
    Pop-Location
}
