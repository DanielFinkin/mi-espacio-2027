$appDir = "c:\Users\Daniel Díaz\Desktop\portafolio-dfink\Mi-Espacio-2027"
$auditFile = Join-Path $appDir "tests\audit-output.json"
$edgePath = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"

if (Test-Path $auditFile) {
    Remove-Item $auditFile -Force
}

$serverProcess = Start-Process -FilePath "node" -ArgumentList "server.js" -WorkingDirectory $appDir -PassThru -NoNewWindow
Start-Sleep -Seconds 2

$tempProfile = Join-Path $env:TEMP ("edge-audit-profile-" + [System.Guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $tempProfile -Force | Out-Null

try {
    $edgeProcess = Start-Process -FilePath $edgePath -ArgumentList @(
        "--headless=new",
        "--disable-gpu",
        "--user-data-dir=$tempProfile",
        "http://localhost:3000/tests/fase1-3-audit.html"
    ) -PassThru

    $timeout = 25
    $elapsed = 0
    while (-not (Test-Path $auditFile) -and ($elapsed -lt $timeout)) {
        Start-Sleep -Seconds 1
        $elapsed++
    }

    if (Test-Path $auditFile) {
        Write-Output "AUDIT_OUTPUT_RECEIVED:"
        Get-Content $auditFile -Raw
    } else {
        Write-Error "Timeout esperando resultados de la auditoría en navegador."
    }
} finally {
    if ($edgeProcess -and -not $edgeProcess.HasExited) {
        Stop-Process -Id $edgeProcess.Id -Force -ErrorAction SilentlyContinue
    }
    if ($serverProcess -and -not $serverProcess.HasExited) {
        Stop-Process -Id $serverProcess.Id -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 1
    Remove-Item -Path $tempProfile -Recurse -Force -ErrorAction SilentlyContinue
}
