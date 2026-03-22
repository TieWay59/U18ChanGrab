# main.js 诊断矩阵（ESLint + Biome + TS checkJs）

本文档用于对当前油猴脚本进行稳定、可复用的静态诊断。目标：

- 快速发现未使用代码、未定义变量、可疑写法。
- 区分“真实问题”与“工具噪声/环境差异”。
- 产出可对比的日志，便于你手动复核。

## 1. 诊断矩阵

| 工具                  | 关注点                           | 命令                                                                                                                                                                                            | 通过标准                            |
| --------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| ESLint (规则注入模式) | 未使用符号、未定义全局           | npx eslint@8.57.1 main.js --no-eslintrc --env browser --env es2021 --global unsafeWindow,GM_addStyle,GM_xmlhttpRequest,GM_getResourceText --rule "no-unused-vars:error" --rule "no-undef:error" | 退出码 0，且无 error                |
| Biome                 | 可疑写法、复杂度、风格一致性     | npx --yes @biomejs/biome check main.js                                                                                                                                                          | error 为 0（warning 可人工评估）    |
| TypeScript checkJs    | JS 类型约束、未使用参数/局部变量 | npx --yes -p typescript tsc --allowJs --checkJs --noEmit --module es2022 --target ES2021 --noUnusedLocals --noUnusedParameters main.js                                                          | 无 TS error（或仅保留已知可接受项） |

## 2. 推荐执行顺序

1. 先跑 ESLint：最适合发现“冗余定义/未定义全局”。
2. 再跑 Biome：抓可疑表达式和可读性问题。
3. 最后跑 TS checkJs：做更严格的类型与签名层检查。

## 3. 一键诊断脚本（PowerShell）

把下面内容保存为 `ref/run-diagnostics.ps1`，然后在仓库根目录执行：

```powershell
$ErrorActionPreference = "Continue"

$root = Get-Location
$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$outDir = Join-Path $root "ref/diagnostics/$ts"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

function Invoke-Check {
  param(
    [string]$Name,
    [string]$Command
  )

  $log = Join-Path $outDir "$Name.log"
  Write-Host "\n=== [$Name] ===" -ForegroundColor Cyan
  Write-Host $Command -ForegroundColor DarkGray

  cmd /c $Command 2>&1 | Tee-Object -FilePath $log
  $code = $LASTEXITCODE

  [PSCustomObject]@{
    Tool = $Name
    ExitCode = $code
    Log = $log
  }
}

$results = @()

$results += Invoke-Check -Name "eslint" -Command "npx eslint@8.57.1 main.js --no-eslintrc --env browser --env es2021 --global unsafeWindow,GM_addStyle,GM_xmlhttpRequest,GM_getResourceText --rule \"no-unused-vars:error\" --rule \"no-undef:error\""
$results += Invoke-Check -Name "biome" -Command "npx --yes @biomejs/biome check main.js"
$results += Invoke-Check -Name "ts-checkjs" -Command "npx --yes -p typescript tsc --allowJs --checkJs --noEmit --module es2022 --target ES2021 --noUnusedLocals --noUnusedParameters main.js"

$summaryPath = Join-Path $outDir "summary.md"
$lines = @(
  "# Diagnostics Summary ($ts)",
  "",
  "| Tool | ExitCode | Log |",
  "|---|---:|---|"
)

foreach ($r in $results) {
  $rel = $r.Log.Replace("$root\\", "")
  $lines += "| $($r.Tool) | $($r.ExitCode) | $rel |"
}

Set-Content -Path $summaryPath -Value $lines -Encoding UTF8
Write-Host "\nSummary: $summaryPath" -ForegroundColor Green

if (($results | Where-Object { $_.ExitCode -ne 0 }).Count -gt 0) {
  Write-Host "\n至少一个检查未通过，请查看对应 log。" -ForegroundColor Yellow
  exit 1
}

Write-Host "\n全部检查通过。" -ForegroundColor Green
exit 0
```

## 4. 手动执行（不写脚本）

```powershell
npx eslint@8.57.1 main.js --no-eslintrc --env browser --env es2021 --global unsafeWindow,GM_addStyle,GM_xmlhttpRequest,GM_getResourceText --rule "no-unused-vars:error" --rule "no-undef:error"
npx --yes @biomejs/biome check main.js
npx --yes -p typescript tsc --allowJs --checkJs --noEmit --module es2022 --target ES2021 --noUnusedLocals --noUnusedParameters main.js
```

## 5. 结果判读建议

- ESLint 报 no-undef（GM_*）：优先确认头部是否声明了 userscript
  全局（你当前已声明）。

- Biome 报 style/complexity：先按“行为不变”原则处理可读性项，再复跑。

- TS checkJs 报动态 import：确保命令带 `--module es2022`（或更高）。

- TS checkJs 报原型签名不匹配：多见于 polyfill/monkey
  patch，需按“是否真实运行风险”人工判断。

## 6. 长期复用建议

1. 每次大改后，至少跑一次三件套。
2. 把 `ref/diagnostics/` 保留最近几次输出，便于回归对比。
3. 优先修“ESLint 未定义/未使用”，再修 Biome/TS 的可读性与类型项。
