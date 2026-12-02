$appDir = "c:\Users\Daniel Díaz\Desktop\portafolio-dfink\Mi-Espacio-2027"
Set-Location $appDir

$port = 3015
$env:PORT = "$port"
$targetHtml = "tests/fase1-3-audit.html"
$targetUrl = "http://127.0.0.1:$port/$targetHtml"
$auditFile = Join-Path $appDir "tests\audit-output.json"
$archiveFile = Join-Path $appDir "tests\audit-output-fase1-3.json"

Write-Host "=================================================="
Write-Host "AUDITORÍA TÉCNICA CONTROLADA - FASE 1.3"
Write-Host "Objetivo verificado: $targetUrl"
Write-Host "=================================================="

# Preservar evidencia previa si existiera
if (Test-Path $auditFile) {
    $backupName = "tests\audit-output-backup-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".json"
    Copy-Item $auditFile (Join-Path $appDir $backupName) -Force
    Write-Host "[EVIDENCIA] Copia de seguridad guardada en $backupName"
    Remove-Item $auditFile -Force
}

# Iniciar servidor Node.js local capturando PID exclusivo
$serverProcess = Start-Process -FilePath "node" -ArgumentList "server.js" -WorkingDirectory $appDir -PassThru -NoNewWindow
$serverPid = $serverProcess.Id
Write-Host "[SERVIDOR] Iniciado con PID exclusivo: $serverPid en puerto $port"

# Esperar que el servidor esté listo (máx 5s)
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
    Write-Error "[ERROR] El servidor no respondió en el puerto $port"
    if ($serverProcess -and -not $serverProcess.HasExited) {
        Stop-Process -Id $serverPid -Force -ErrorAction SilentlyContinue
    }
    exit 1
}

Write-Host "[SERVIDOR] Verificado y respondiendo HTTP 200 OK."

# Localizar binario de Edge
$edgePath = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
if (-not (Test-Path $edgePath)) {
    $edgePath = "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
}

# Crear perfil temporal aislado exclusivo para esta ejecución
$tempProfile = Join-Path $env:TEMP ("edge-fase1-3-profile-" + [System.Guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $tempProfile -Force | Out-Null
Write-Host "[EDGE] Perfil aislado creado en: $tempProfile"

$edgeProcess = $null
try {
    # Lanzar Edge Headless sin -Wait y sin redirecciones bloqueantes
    $edgeProcess = Start-Process -FilePath $edgePath -ArgumentList @(
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--user-data-dir=$tempProfile",
        $targetUrl
    ) -PassThru
    
    $edgePid = $edgeProcess.Id
    Write-Host "[EDGE] Proceso Headless lanzado con PID: $edgePid"
    Write-Host "[SONDEO] Esperando resultado en audit-output.json (Tiempo límite global: 25 segundos)..."

    $maxWait = 25
    $elapsed = 0
    while (-not (Test-Path $auditFile) -and ($elapsed -lt $maxWait)) {
        Start-Sleep -Seconds 1
        $elapsed++
        Write-Host "  ...esperando ejecución ($elapsed/$maxWait s)"
    }

    if (Test-Path $auditFile) {
        Write-Host "=================================================="
        Write-Host "AUDITORÍA CONCLUIDA EXITOSAMENTE EN $elapsed SEGUNDOS"
        Write-Host "=================================================="
        # Conservar copia fija de la evidencia de la Fase 1.3
        Copy-Item $auditFile $archiveFile -Force
        Get-Content $auditFile -Raw
    } else {
        Write-Error "[TIMEOUT] La auditoría no completó en el tiempo límite global de $maxWait segundos."
    }
}
finally {
    # Limpieza estricta: detener únicamente los PIDs propios
    if ($edgeProcess -and -not $edgeProcess.HasExited) {
        Write-Host "[LIMPIEZA] Deteniendo Edge PID $edgePid..."
        Stop-Process -Id $edgeProcess.Id -Force -ErrorAction SilentlyContinue
    }
    if ($serverProcess -and -not $serverProcess.HasExited) {
        Write-Host "[LIMPIEZA] Deteniendo Servidor PID $serverPid..."
        Stop-Process -Id $serverPid -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 1
    if (Test-Path $tempProfile) {
        Remove-Item -Path $tempProfile -Recurse -Force -ErrorAction SilentlyContinue
        Write-Host "[LIMPIEZA] Perfil temporal eliminado."
    }
}
