
$ErrorActionPreference = 'Stop'

try {
    $line = Get-Content '.dev.vars' |
        Where-Object { $_ -match '^\s*ADMIN_TOKEN\s*=' } |
        Select-Object -First 1

    if (!$line) {
        throw 'ADMIN_TOKEN not found in .dev.vars'
    }

    $pw = ($line -replace '^\s*ADMIN_TOKEN\s*=\s*', '').Trim().Trim([char]34).Trim([char]39)

    Write-Host 'Logging in...'
    $login = Invoke-RestMethod `
        -Method Post `
        -Uri 'http://127.0.0.1:8787/api/admin/login' `
        -ContentType 'application/json' `
        -Body (@{ password = $pw } | ConvertTo-Json)

    if (!$login.token) {
        throw 'Login did not return a session token'
    }

    Write-Host 'Login successful. Sending payment...'

    $headers = @{
        Authorization = "Bearer $($login.token)"
    }

    $body = @{
        sale_id = 'SAL-0C9586-8D664E27'
        request_id = 'POS-COLLECT-REGISTERED-001'
        amount = '129.00'
        method = 'UPI'
    } | ConvertTo-Json

    $result = Invoke-RestMethod `
        -Method Post `
        -Uri 'http://127.0.0.1:8787/api/admin/pos-payment' `
        -Headers $headers `
        -ContentType 'application/json' `
        -Body $body

    Write-Host 'Payment API response:'
    $result | ConvertTo-Json -Depth 5
}
catch {
    Write-Host 'ERROR:' $_.Exception.Message

    if ($_.ErrorDetails.Message) {
        Write-Host 'Server response:' $_.ErrorDetails.Message
    }
}
