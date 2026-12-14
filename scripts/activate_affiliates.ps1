param(
    [string]$RunPodId = "",
    [string]$VultrId = "",
    [string]$DigitalOceanId = "",
    [string]$VastId = "",
    [string]$TogetherId = "",
    [string]$OpenRouterId = "",
    [string]$FireworksId = "",
    [string]$GroqId = "",
    [string[]]$Disable = @(),
    [switch]$Push
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$affPath = Join-Path $root "config\affiliates.json"
$cfg = Get-Content $affPath -Raw | ConvertFrom-Json

function Set-PartnerId($sectionName, $key, $val) {
    $section = $cfg.$sectionName
    if (-not ($section.PSObject.Properties.Name -contains $key)) {
        throw "Unknown partner key '$key' in section '$sectionName'"
    }
    $entry = $section.$key
    $trimmed = $val.Trim()
    if ($trimmed.Length -gt 0) {
        $entry.affiliate_id = $trimmed
        $entry.is_affiliate = $true
        Write-Host "[ACTIVE]   $sectionName.$key -> $trimmed" -ForegroundColor Green
    } else {
        $status = if ($entry.is_affiliate) { "active ($($entry.affiliate_id))" } else { "inactive" }
        Write-Host "[KEEP]     $sectionName.$key -> unchanged ($status)" -ForegroundColor DarkGray
    }
}

# Strictly non-destructive updates: omitted/empty parameters NEVER deactivate existing active partners.
Set-PartnerId "providers" "runpod" $RunPodId
Set-PartnerId "providers" "vultr" $VultrId
Set-PartnerId "providers" "digitalocean" $DigitalOceanId
Set-PartnerId "providers" "vastai" $VastId

Set-PartnerId "api_providers" "together" $TogetherId
Set-PartnerId "api_providers" "openrouter" $OpenRouterId
Set-PartnerId "api_providers" "fireworks" $FireworksId
Set-PartnerId "api_providers" "groq" $GroqId

foreach ($rawDisable in $Disable) {
    $key = $rawDisable.Trim().ToLowerInvariant()
    if ($key.Length -eq 0) { continue }
    if ($cfg.providers.PSObject.Properties.Name -contains $key) {
        $cfg.providers.$key.is_affiliate = $false
        Write-Host "[DISABLED] providers.$key -> set is_affiliate=false (explicit -Disable)" -ForegroundColor Yellow
    } elseif ($cfg.api_providers.PSObject.Properties.Name -contains $key) {
        $cfg.api_providers.$key.is_affiliate = $false
        Write-Host "[DISABLED] api_providers.$key -> set is_affiliate=false (explicit -Disable)" -ForegroundColor Yellow
    } else {
        throw "Cannot disable unknown provider '$key'. Valid GPU providers: runpod, vultr, digitalocean, vastai. Valid API providers: together, openrouter, fireworks, groq."
    }
}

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
    git commit -m "chore(affiliates): update verified partner IDs"
    git push origin main
    Write-Host "[DEPLOYED] Pushed to origin/main -> Cloudflare Pages will auto-build!" -ForegroundColor Cyan
}
