param([string]$DestinationDirectory = [Environment]::GetFolderPath('Desktop'))

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$launcherPath = Join-Path $PSScriptRoot 'start-local.ps1'
$shortcutName = ([char]0x5931).ToString() + [char]0x63A7 + ' ERP.lnk'
$shortcutPath = Join-Path $DestinationDirectory $shortcutName
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$shortcut.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $launcherPath + '"'
$shortcut.WorkingDirectory = $projectRoot
$shortcut.Description = 'Start ERP and open browser'
$shortcut.IconLocation = Join-Path $env:SystemRoot 'System32\shell32.dll,13'
$shortcut.Save()
Write-Host "Created desktop shortcut: $shortcutPath"
