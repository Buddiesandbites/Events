
$p = "public\api-client.js"

$s = [IO.File]::ReadAllText($p)

$old = "localStorage.getItem('bb_api_base') || w.BB_API_BASE || ''"

$new = "localStorage.getItem('bb_api_base') || w.BB_API_BASE || 'https://events-by-buddies-and-bites.travellingworldinstyle.workers.dev'"

if (-not $s.Contains($old)) {
    Write-Host "STOP: Original code not found. No changes made." -ForegroundColor Red
    exit 1
}

Copy-Item $p "public\api-client.before-permanent-api-fix.js" -ErrorAction Stop

$s = $s.Replace($old, $new)

[IO.File]::WriteAllText($p, $s, [Text.UTF8Encoding]::new($false))

Write-Host "SUCCESS: Permanent Cloudflare API URL configured." -ForegroundColor Green
