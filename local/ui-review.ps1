param(
  [string]$BaseUrl = "http://localhost:3010"
)
$ErrorActionPreference = "Stop"
$routes = @(
  @{ Path = "/"; Markers = @("失序之地市场工具", "热门物品", "常用工具") },
  @{ Path = "/market"; Markers = @("市场价格", "搜索材料、装备或服务", "价格类型") },
  @{ Path = "/services"; Markers = @("服务市场", "开放需求", "我的服务") },
  @{ Path = "/procurement"; Markers = @("团队采购", "团队采购批次", "交付进度") },
  @{ Path = "/materials"; Markers = @("材料库", "搜索材料、装备、类别或来源", "材料截图识别") },
  @{ Path = "/materials/recognize"; Markers = @("材料识别", "只读识别工作台", "识别边界") },
  @{ Path = "/login"; Markers = @("登录与注册", "登录") },
  @{ Path = "/register"; Markers = @("注册会员", "用户注册协议") },
  @{ Path = "/tools"; Markers = @("制造与加工工作台", "选择装备") }
)
$failed = @()
foreach ($route in $routes) {
  $response = Invoke-WebRequest -Uri ($BaseUrl + $route.Path) -TimeoutSec 60
  $missing = @($route.Markers | Where-Object { -not $response.Content.Contains($_) })
  if ([int]$response.StatusCode -ne 200 -or $missing.Count -gt 0) {
    $failed += $route.Path
    Write-Output "FAIL $($route.Path) status=$([int]$response.StatusCode) missing=$($missing -join ',')"
  } else {
    Write-Output "PASS $($route.Path) status=200 length=$($response.Content.Length)"
  }
}
$protectedRoutes = @(
  @{ Path = "/partners"; Location = "/login?next=%2Fpartners" },
  @{ Path = "/console"; Location = "/admin/login?next=%2Fconsole" },
  @{ Path = "/orders"; Location = "/login?next=%2Forders" },
  @{ Path = "/profile"; Location = "/login?next=%2Fprofile" }
)
Add-Type -AssemblyName System.Net.Http
$noRedirectHandler = [System.Net.Http.HttpClientHandler]::new()
$noRedirectHandler.AllowAutoRedirect = $false
$noRedirectClient = [System.Net.Http.HttpClient]::new($noRedirectHandler)
foreach ($route in $protectedRoutes) {
  $httpResponse = $noRedirectClient.GetAsync($BaseUrl + $route.Path).GetAwaiter().GetResult()
  $status = [int]$httpResponse.StatusCode
  $location = [string]$httpResponse.Headers.Location
  if ($status -ne 307 -or $location -ne $route.Location) {
    $failed += $route.Path
    Write-Output "FAIL $($route.Path) status=$status location=$location expected=$($route.Location)"
  } else {
    Write-Output "PASS $($route.Path) guard=307 location=$location"
  }
}
$noRedirectClient.Dispose()
$noRedirectHandler.Dispose()
$apiRoutes = @(
  "/api/alliance/catalog/items",
  "/api/alliance/catalog/summary",
  "/api/kook/status",
  "/api/agreements?kind=register",
  "/api/agreements?kind=privacy"
)
foreach ($apiPath in $apiRoutes) {
  $response = Invoke-WebRequest -Uri ($BaseUrl + $apiPath) -TimeoutSec 60
  if ([int]$response.StatusCode -ne 200) {
    $failed += $apiPath
    Write-Output "FAIL $apiPath status=$([int]$response.StatusCode)"
  } else {
    Write-Output "PASS $apiPath status=200 length=$($response.Content.Length)"
  }
}
$cssPath = Join-Path $PSScriptRoot "..\src\app\globals.css"
$css = Get-Content -LiteralPath $cssPath -Raw
$legacyCyan = @("#6bd8d0", "#2e7b78", "#183638", "#28494b") | Where-Object { $css.Contains($_) }
if ($legacyCyan.Count -gt 0) {
  $failed += "globals.css:legacy-cyan"
  Write-Output "FAIL globals.css legacy colors=$($legacyCyan -join ',')"
} else {
  Write-Output "PASS globals.css no legacy cyan tokens"
}
if ($failed.Count -gt 0) { throw "UI review failed: $($failed -join ', ')" }
Write-Output "UI_REVIEW_PASS"

