$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms

try {
    $projectRoot = Split-Path -Parent $PSScriptRoot
    $nextCli = Join-Path $projectRoot 'node_modules\next\dist\bin\next'
    $buildId = Join-Path $projectRoot '.next\BUILD_ID'
    if (!(Test-Path -LiteralPath $nextCli)) {
        throw 'Dependencies are missing. Run npm.cmd install first.'
    }
    if (!(Test-Path -LiteralPath $buildId)) {
        throw 'Production build is missing. Run npm.cmd run build first.'
    }
    $nodePath = (Get-Command node.exe -ErrorAction Stop).Source
    $logDirectory = Join-Path $env:LOCALAPPDATA 'OutcontrolERP'
    New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
    $url = 'http://localhost:3000'
    $listeners = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
    $serverProcess = $null

    if ($listeners.Count -gt 0) {
        foreach ($listener in $listeners) {
            $owner = Get-CimInstance Win32_Process -Filter "ProcessId = $($listener.OwningProcess)"
            if (!$owner.CommandLine -or $owner.CommandLine.IndexOf($nextCli, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
                throw 'Port 3000 is used by another program. Close that program or ask the installer for help.'
            }
        }
    } else {
        $serverProcess = Start-Process -FilePath $nodePath `
            -ArgumentList @(('"' + $nextCli + '"'), 'start', '--hostname', '127.0.0.1', '--port', '3000') `
            -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru `
            -RedirectStandardOutput (Join-Path $logDirectory 'server.log') `
            -RedirectStandardError (Join-Path $logDirectory 'server-error.log')
    }

    $ready = $false
    $deadline = (Get-Date).AddSeconds(60)
    while ((Get-Date) -lt $deadline) {
        if ($serverProcess -and $serverProcess.HasExited) {
            throw "ERP stopped during startup. Check logs in $logDirectory"
        }
        try {
            $response = Invoke-WebRequest -Uri "$url/login" -UseBasicParsing -TimeoutSec 2
            if ($response.StatusCode -eq 200) {
                $ready = $true
                break
            }
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }
    if (!$ready) {
        throw "ERP did not become ready within 60 seconds. Check logs in $logDirectory"
    }
    Start-Process $url
} catch {
    [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'ERP startup failed', 'OK', 'Error') | Out-Null
    exit 1
}
