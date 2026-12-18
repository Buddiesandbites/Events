$ErrorActionPreference = 'Stop'

# Read ADMIN_TOKEN without displaying it
$line = Get-Content '.dev.vars' |
    Where-Object { $_ -match '^\s*ADMIN_TOKEN\s*=' } |
    Select-Object -First 1

if (!$line) {
    throw 'ADMIN_TOKEN not found in .dev.vars'
}

$pw = ($line -replace '^\s*ADMIN_TOKEN\s*=\s*','').Trim().Trim([char]34).Trim([char]39)

if (!$pw) {
    throw 'ADMIN_TOKEN is empty'
}

$base = 'http://127.0.0.1:8787'

# Authenticate locally
$login = Invoke-RestMethod -Method Post `
    -Uri "$base/api/admin/login" `
    -ContentType 'application/json' `
    -Body (@{ password = $pw } | ConvertTo-Json)

if (!$login.token) {
    throw 'Login did not return a session token'
}

# Read POS sales only
$headers = @{ Authorization = "Bearer $($login.token)" }

$result = Invoke-RestMethod -Method Get `
    -Uri "$base/api/admin/pos-sales" `
    -Headers $headers

Write-Host 'POS SALES ENDPOINT: SUCCESS'
Write-Host 'Sales returned:' @($result.sales).Count
Write-Host 'Items returned:' @($result.items).Count
Write-Host 'Payments returned:' @($result.payments).Count

if (@($result.sales).Count -gt 0) {
    Write-Host ''
    Write-Host 'Latest POS sale:'
    $result.sales[0] |
        Select-Object invoice_no,customer_name,total,paid,due,payment_status |
        Format-List
}

# End the temporary admin session
Invoke-RestMethod -Method Post `
    -Uri "$base/api/admin/logout" `
    -Headers $headers | Out-Null

Write-Host 'Temporary admin session logged out.'