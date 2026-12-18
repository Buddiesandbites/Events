
$ErrorActionPreference = 'Stop'

try {
    $line = Get-Content '.dev.vars' |
        Where-Object { $_ -match '^\s*ADMIN_TOKEN\s*=' } |
        Select-Object -First 1

    if (!$line) { throw 'ADMIN_TOKEN not found' }

    $pw = ($line -replace '^\s*ADMIN_TOKEN\s*=\s*', '').Trim().Trim([char]34).Trim([char]39)

    $login = Invoke-RestMethod -Method Post `
        -Uri 'http://127.0.0.1:8787/api/admin/login' `
        -ContentType 'application/json' `
        -Body (@{ password = $pw } | ConvertTo-Json)

    $headers = @{ Authorization = "Bearer $($login.token)" }

    # Test 1: Repeat the exact successful payment request.
    Write-Host "`nTEST 1 - Duplicate payment request"

    $duplicateBody = @{
        sale_id = 'SAL-0C9586-8D664E27'
        request_id = 'POS-COLLECT-REGISTERED-001'
        amount = '129.00'
        method = 'UPI'
    } | ConvertTo-Json

    $duplicate = Invoke-RestMethod -Method Post `
        -Uri 'http://127.0.0.1:8787/api/admin/pos-payment' `
        -Headers $headers `
        -ContentType 'application/json' `
        -Body $duplicateBody

    $duplicate | ConvertTo-Json -Depth 5

    # Test 2: Try to collect an extra 1 paisa on an already paid sale.
    Write-Host "`nTEST 2 - Overpayment rejection"

    $overpayBody = @{
        sale_id = 'SAL-0C9586-8D664E27'
        request_id = 'POS-OVERPAY-TEST-001'
        amount = '0.01'
        method = 'CASH'
    } | ConvertTo-Json

    try {
        $overpay = Invoke-RestMethod -Method Post `
            -Uri 'http://127.0.0.1:8787/api/admin/pos-payment' `
            -Headers $headers `
            -ContentType 'application/json' `
            -Body $overpayBody

        Write-Host 'UNEXPECTED RESPONSE:'
        $overpay | ConvertTo-Json -Depth 5
    }
    catch {
        Write-Host 'Overpayment response:'
        Write-Host $_.Exception.Message

        if ($_.ErrorDetails.Message) {
            Write-Host $_.ErrorDetails.Message
        }
    }
}
catch {
    Write-Host 'TEST SCRIPT ERROR:' $_.Exception.Message
}
