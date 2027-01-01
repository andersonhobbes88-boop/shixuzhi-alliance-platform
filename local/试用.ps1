#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    if (-not (Test-Path -LiteralPath '.next/BUILD_ID') -or -not (Test-Path -LiteralPath 'local/node_modules/@electric-sql/pglite')) {
        throw '尚未构建或安装隔离库依赖。请先阅读优化版说明中的构建步骤。'
    }
    if ($env:SX_TEST_PASSWORD) {
        throw '当前终端已有试用口令配置。请开一个新终端启动。'
    }
    $temp = Read-Host '为本次模拟账户设置临时口令（8 至 48 位，无空格，勿用真实密码）' -AsSecureString
    try {
        $env:SX_TEST_PASSWORD = [System.Net.NetworkCredential]::new('', $temp).Password
        if ($env:SX_TEST_PASSWORD -notmatch '^\S{8,48}$') { throw '口令长度或格式不符。' }
        Write-Host '本机模拟店主 owner，顾客 buyer，普通管理员 staff。三者共用本次口令。'
        Write-Host '在浏览器访问下方 Local 地址。按 Ctrl+C 停止，模拟订单和修改会随之清空。'
        node.exe local/demo.mjs
        if ($LASTEXITCODE -ne 0) { throw '本地试用退出，请查看终端提示。' }
    }
    finally {
        Remove-Item -LiteralPath 'Env:SX_TEST_PASSWORD' -ErrorAction SilentlyContinue
        $temp.Dispose()
    }
}
finally {
    Pop-Location
}
