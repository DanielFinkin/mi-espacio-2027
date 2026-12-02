$appDir = "c:\Users\Daniel Díaz\Desktop\portafolio-dfink\Mi-Espacio-2027"
Set-Location $appDir

$port = 3020
$env:PORT = "$port"
$targetHtml = "tests/fase1-3-visual-audit.html"
$targetUrl = "http://127.0.0.1:$port/$targetHtml"
$auditFile = Join-Path $appDir "tests\audit-output.json"
$visualOutputFile = Join-Path $appDir "tests\audit-visual-fase1-3.json"

Write-Host "=================================================="
Write-Host "VERIFICACIÓN VISUAL Y DE INTERFAZ - FASE 1.3"
Write-Host "Objetivo: $targetUrl"
Write-Host "=================================================="

if (Test-Path $auditFile) {
    Remove-Item $auditFile -Force
}

$serverProcess = Start-Process -FilePath "node" -ArgumentList "server.js" -WorkingDirectory $appDir -PassThru -NoNewWindow
$serverPid = $serverProcess.Id
Write-Host "[SERVIDOR] Iniciado con PID: $serverPid en puerto $port"

# Esperar servidor
$serverReady = $false
for ($i = 0; $i -lt 5; $i++) {
    Start-Sleep -Seconds 1
    try {
        $res = Invoke-WebRequest -Uri "http://127.0.0.1:$port/$targetHtml" -UseBasicParsing -TimeoutSec 2
        if ($res.StatusCode -eq 200) {
            $serverReady = $true
            break
        }
    } catch {}
}

if (-not $serverReady) {
    Write-Error "[ERROR] El servidor no respondió en puerto $port"
    if ($serverProcess -and -not $serverProcess.HasExited) {
        Stop-Process -Id $serverPid -Force -ErrorAction SilentlyContinue
    }
    exit 1
}

$edgePath = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
if (-not (Test-Path $edgePath)) {
    $edgePath = "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
}

$tempProfile = Join-Path $env:TEMP ("edge-visual-profile-" + [System.Guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $tempProfile -Force | Out-Null
Write-Host "[EDGE] Perfil aislado en: $tempProfile"

$edgeProcess = $null
try {
    $edgeProcess = Start-Process -FilePath $edgePath -ArgumentList @(
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--user-data-dir=$tempProfile",
        $targetUrl
    ) -PassThru
    
    $edgePid = $edgeProcess.Id
    Write-Host "[EDGE] Lanzado PID $edgePid. Esperando resultados..."

    $maxWait = 25
    $elapsed = 0
    while (-not (Test-Path $auditFile) -and ($elapsed -lt $maxWait)) {
        Start-Sleep -Seconds 1
        $elapsed++
    }

    if (Test-Path $auditFile) {
        Write-Host "=================================================="
        Write-Host "VERIFICACIÓN VISUAL COMPLETADA EN $elapsed SEGUNDOS"
        Write-Host "=================================================="
        Copy-Item $auditFile $visualOutputFile -Force
        Get-Content $auditFile -Raw
    } else {
        Write-Error "[TIMEOUT] La verificación visual no concluyó a tiempo."
    }
}
finally {
    if ($edgeProcess -and -not $edgeProcess.HasExited) {
        Stop-Process -Id $edgeProcess.Id -Force -ErrorAction SilentlyContinue
    }
    if ($serverProcess -and -not $serverProcess.HasExited) {
        Stop-Process -Id $serverPid -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 1
    if (Test-Path $tempProfile) {
        Remove-Item -Path $tempProfile -Recurse -Force -ErrorAction SilentlyContinue
    }
}
