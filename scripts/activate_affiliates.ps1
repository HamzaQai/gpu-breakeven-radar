param(
    [string]$RunPodId = "",
    [string]$VultrId = "",
    [string]$DigitalOceanId = "",
    [string]$VastId = "",
    [switch]$Push
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$affPath = Join-Path $root "config\affiliates.json"
$cfg = Get-Content $affPath -Raw | ConvertFrom-Json

function Set-ProviderId($key, $val) {
    $trimmed = $val.Trim()
    if ($trimmed.Length -gt 0) {
        $cfg.providers.$key.affiliate_id = $trimmed
        $cfg.providers.$key.is_affiliate = $true
        Write-Host "[ACTIVE]   $key -> $trimmed" -ForegroundColor Green
    } else {
        $cfg.providers.$key.is_affiliate = $false
        Write-Host "[INACTIVE] $key -> direct non-affiliated link (set is_affiliate=false)" -ForegroundColor Yellow
    }
}

Set-ProviderId "runpod" $RunPodId
Set-ProviderId "vultr" $VultrId
Set-ProviderId "digitalocean" $DigitalOceanId
Set-ProviderId "vastai" $VastId

$jsonOut = ($cfg | ConvertTo-Json -Depth 10) + "`n"
[System.IO.File]::WriteAllText($affPath, $jsonOut, [System.Text.UTF8Encoding]::new($false))

Set-Location $root
python scripts/check_launch_ready.py
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

npm test
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if ($Push) {
    git add config/affiliates.json
    git commit -m "chore(affiliates): activate verified partner IDs"
    git push origin main
    Write-Host "[DEPLOYED] Pushed to origin/main -> Cloudflare Pages will auto-build!" -ForegroundColor Cyan
}
