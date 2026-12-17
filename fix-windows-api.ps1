
$p = "windows-admin\app\api-client.js"

$s = [IO.File]::ReadAllText($p)

$old = "localStorage.getItem('bb_api_base') || w.BB_API_BASE || ''"

$new = "localStorage.getItem('bb_api_base') || w.BB_API_BASE || 'https://events-by-buddies-and-bites.travellingworldinstyle.workers.dev'"

if (-not $s.Contains($old)) {
    Write-Host "STOP: Original code not found. No changes made." -ForegroundColor Red
    exit 1
}

Copy-Item $p "windows-admin\app\api-client.before-api-fix.js"

$s = $s.Replace($old, $new)

[IO.File]::WriteAllText($p, $s, [Text.UTF8Encoding]::new($false))

Write-Host "SUCCESS: Windows Admin API URL configured." -ForegroundColor Green
