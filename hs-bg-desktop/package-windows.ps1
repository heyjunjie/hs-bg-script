# PowerShell 7, Windows x64. 打包仅使用公开的桌面模块、宿主插件和已核验的运行时。
[CmdletBinding()]
param(
    [string]$JreZip,
    [string]$NodeZip,
    [switch]$Offline
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$build = Join-Path $PSScriptRoot 'build'
$dist = Join-Path $build 'distributions'
$null = New-Item -ItemType Directory -Path $dist -Force
$target = Join-Path $dist 'BG-Desktop-Windows-x64.zip'
$compiler = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"

function Get-VerifiedArchive([string]$Path, [string]$Name, [string]$Sha256) {
    if (!$Path) { $Path = Join-Path $root "reader\build\$Name" }
    if (!(Test-Path -LiteralPath $Path -PathType Leaf)) { throw "请提供已有的运行时压缩包 $Name" }
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Sha256) {
        throw "运行时压缩包摘要不匹配 $Path"
    }
    (Resolve-Path -LiteralPath $Path).Path
}

$JreZip = Get-VerifiedArchive $JreZip 'OpenJDK21U-jre_x64_windows_hotspot_21.0.13.1_2.zip' `
    'e15ee1e54a5a3b38027a09cedfa87bc3348d7dd3ce50866dd3d9671d7fffc6c1'
$NodeZip = Get-VerifiedArchive $NodeZip 'node-v24.18.0-win-x64.zip' `
    '0ae68406b42d7725661da979b1403ec9926da205c6770827f33aac9d8f26e821'

$gradleArgs = @('--console=plain', ':hs-bg-desktop:installDist', ':hs-bg-session:hostZip', "-PnodeZip=$NodeZip")
if ($Offline) { $gradleArgs += '--offline' }
Push-Location -LiteralPath $root
try {
    & .\gradlew.bat @gradleArgs
    if ($LASTEXITCODE) { throw 'Gradle 构建失败' }
} finally {
    Pop-Location
}

function Copy-DesktopLibraries([string]$Destination) {
    $lib = Join-Path $build 'install\bg-desktop\lib'
    $null = New-Item -ItemType Directory -Path $Destination
    $entryPoints = 0
    foreach ($file in Get-ChildItem -LiteralPath $lib -Force) {
        if ($file.Extension -ne '.jar' -or $file.Name -match '^(reader-|hs-simulation-|hs-builtin-strategy|hs-auth-|plugin\.jar$)') {
            throw "桌面依赖包含非发行文件 $($file.Name)"
        }
        $jar = [IO.Compression.ZipFile]::OpenRead($file.FullName)
        try {
            if ($jar.GetEntry('org/bgadvisor/desktop/DesktopHost.class')) { $entryPoints++ }
            if ($jar.Entries.FullName -match '(^org/bgadvisor/reader/|^club/xiaojiawei/hs/simulation/|\.(dll|exe|sys|so|dylib)$)') {
                throw "桌面依赖包含禁止打包的类或二进制文件 $($file.Name)"
            }
        } finally {
            $jar.Dispose()
        }
        Copy-Item -LiteralPath $file.FullName -Destination $Destination
    }
    if ($entryPoints -ne 1) { throw '桌面入口缺失或重复' }
}

function Copy-HostBundle([string]$Destination) {
    $bundle = Join-Path $root 'hs-bg-session\build\distributions\BG-Advisor-Host-Plugin.zip'
    $archive = [IO.Compression.ZipFile]::OpenRead($bundle)
    try {
        foreach ($entry in $archive.Entries) {
            if (!$entry.Name) { continue }
            if ($entry.FullName -notmatch '^(plugin/strategies/bg-advisor/plugin\.jar|BG-Advisor/(LICENSE|NOTICE\.md|README\.md|sdk/(README\.md|hs-bg-host\.jar)|planner/(node\.exe|LICENSE|[a-zA-Z0-9_/-]+\.c?js)))$') {
                throw "插件分发包包含未预期文件 $($entry.FullName)"
            }
            # 桌面程序自带 JVM 库和根目录说明，单独安装插件的文档与开发库留在插件包。
            if ($entry.FullName -notmatch '^(plugin/|BG-Advisor/planner/)') { continue }
            $path = Join-Path $Destination $entry.FullName
            $null = New-Item -ItemType Directory -Path (Split-Path -Parent $path) -Force
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $path)
        }
    } finally {
        $archive.Dispose()
    }
    foreach ($name in 'plugin/strategies/bg-advisor/plugin.jar','BG-Advisor/planner/node.exe',
             'BG-Advisor/planner/plan.cjs','BG-Advisor/planner/offline-recruit.cjs','BG-Advisor/planner/LICENSE',
             'BG-Advisor/planner/advisor-core/brain/beam-selection.js') {
        if (!(Test-Path -LiteralPath (Join-Path $Destination $name) -PathType Leaf)) {
            throw "插件分发包缺少 $name"
        }
    }
}

function Test-DesktopLauncher([string]$Exe) {
    $options = [Diagnostics.ProcessStartInfo]::new($Exe, '--self-check')
    $options.UseShellExecute = $false
    $options.CreateNoWindow = $true
    $options.RedirectStandardInput = $true
    $options.RedirectStandardOutput = $true
    $options.RedirectStandardError = $true
    $options.StandardOutputEncoding = $options.StandardErrorEncoding = [Text.Encoding]::UTF8
    $process = [Diagnostics.Process]::Start($options)
    try {
        $process.StandardInput.Close()
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        if (!$process.WaitForExit(120000)) {
            throw '桌面程序自检超时'
        }
        $text = $stdout.GetAwaiter().GetResult()
        $errors = $stderr.GetAwaiter().GetResult()
        if ($process.ExitCode -ne 0 -or $text -notmatch '(?m)^SELF_CHECK_OK(\s|$)') {
            throw "桌面程序自检失败，退出码 $($process.ExitCode) `n$text`n$errors"
        }
        Write-Host $text.Trim()
    } finally {
        $process.Dispose()
    }
}

$stageName = 'desktop-' + [Guid]::NewGuid().ToString('N')
$stage = Join-Path $build $stageName
$null = New-Item -ItemType Directory -Path $stage
$app = Join-Path $stage 'BG-Desktop'
$null = New-Item -ItemType Directory -Path $app
Copy-DesktopLibraries "$app\lib"
Copy-HostBundle $app
Copy-Item -LiteralPath "$PSScriptRoot\README.md","$root\LICENSE","$root\NOTICE.md","$root\THIRD-PARTY" -Destination $app -Recurse
[IO.Compression.ZipFile]::ExtractToDirectory($JreZip, "$stage\jre")
Copy-Item -LiteralPath "$stage\jre\jdk-21.0.13.1+2-jre" -Destination "$app\runtime" -Recurse
$exe = Join-Path $app '酒馆战棋助手.exe'
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /r:System.Windows.Forms.dll `
    "/win32icon:$root\static\favicon.ico" "/out:$exe" "$PSScriptRoot\Launcher.cs"
if ($LASTEXITCODE) { throw '启动器编译失败' }

# 先封装，防止自检时产生的缓存或记录进入 ZIP。只有自检成功才替换发行文件。
$candidate = Join-Path $stage 'candidate.zip'
[IO.Compression.ZipFile]::CreateFromDirectory($app, $candidate, [IO.Compression.CompressionLevel]::Optimal, $true)
Test-DesktopLauncher $exe
Copy-Item -LiteralPath $candidate -Destination $target -Force
Get-FileHash -LiteralPath $target -Algorithm SHA256 | Format-List Path,Hash
