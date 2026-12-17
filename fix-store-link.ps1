
$p = "windows-admin\app\index.html"

$s = [IO.File]::ReadAllText($p)

$old = '<a href=''../''>View store</a>'
$new = '<a href=''https://buddiesandbites.github.io/Events/'' target=''_blank''>View store</a>'

if (-not $s.Contains($old)) {
    Write-Host "STOP: Original View store link not found." -ForegroundColor Red
    exit 1
}

Copy-Item $p "windows-admin\app\index.before-store-fix.html"

$s = $s.Replace($old, $new)

[IO.File]::WriteAllText($p, $s, [Text.UTF8Encoding]::new($false))

Write-Host "SUCCESS: Visit Store link fixed." -ForegroundColor Green
