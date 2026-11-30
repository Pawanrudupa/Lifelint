param(
    [switch]$Quick
)

$ErrorActionPreference = "Continue"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$ApiDir = Join-Path $RepoRoot "services\api"
$WebDir = Join-Path $RepoRoot "apps\web"

$WinVenvPython = Join-Path $ApiDir ".venv\Scripts\python.exe"
$UnixVenvPython = Join-Path $ApiDir ".venv/bin/python"
if (Test-Path $WinVenvPython) {
    $Python = $WinVenvPython
} elseif (Test-Path $UnixVenvPython) {
    $Python = $UnixVenvPython
} else {
    $Cmd = Get-Command python -ErrorAction SilentlyContinue
    if (-not $Cmd) {
        $Cmd = Get-Command python3 -ErrorAction SilentlyContinue
    }
    if (-not $Cmd) {
        Write-Error "FAILED: Could not find Python in services/api/.venv or on PATH."
        exit 1
    }
    $Python = $Cmd.Source
}

function Invoke-Step {
    param(
        [string]$Label,
        [string]$WorkDir,
        [scriptblock]$Action
    )
    Write-Host "==> $Label"
    Push-Location $WorkDir
    try {
        & $Action
        $code = $LASTEXITCODE
    } finally {
        Pop-Location
    }
    if ($code -ne 0) {
        Write-Host "FAILED: $Label (exit code $code)" -ForegroundColor Red
        exit $code
    }
}

Invoke-Step -Label "API: ruff check" -WorkDir $ApiDir -Action {
    & $Python -m ruff check .
}

Invoke-Step -Label "API: ruff format --check" -WorkDir $ApiDir -Action {
    & $Python -m ruff format --check .
}

Invoke-Step -Label "API: pyright" -WorkDir $ApiDir -Action {
    & $Python -m pyright
}

if (-not $Quick) {
    Invoke-Step -Label "API: pytest -q (LLM_MODE=mock, MCP_TRANSPORT=inproc)" -WorkDir $ApiDir -Action {
        $prevLlm = $env:LLM_MODE
        $prevMcp = $env:MCP_TRANSPORT
        $env:LLM_MODE = "mock"
        $env:MCP_TRANSPORT = "inproc"
        try {
            & $Python -m pytest -q
        } finally {
            if ($null -eq $prevLlm) { Remove-Item Env:LLM_MODE -ErrorAction SilentlyContinue } else { $env:LLM_MODE = $prevLlm }
            if ($null -eq $prevMcp) { Remove-Item Env:MCP_TRANSPORT -ErrorAction SilentlyContinue } else { $env:MCP_TRANSPORT = $prevMcp }
        }
    }
}

Invoke-Step -Label "Web: npm run lint" -WorkDir $WebDir -Action {
    & npm run lint
}

Invoke-Step -Label "Web: npm run format:check" -WorkDir $WebDir -Action {
    & npm run format:check
}

Invoke-Step -Label "Web: npm run typecheck" -WorkDir $WebDir -Action {
    & npm run typecheck
}

Invoke-Step -Label "Web: npm test" -WorkDir $WebDir -Action {
    & npm test
}

if (-not $Quick) {
    Invoke-Step -Label "Web: npm run build (NEXT_PUBLIC_USE_FIXTURES=1)" -WorkDir $WebDir -Action {
        $prevFixtures = $env:NEXT_PUBLIC_USE_FIXTURES
        $env:NEXT_PUBLIC_USE_FIXTURES = "1"
        try {
            & npm run build
        } finally {
            if ($null -eq $prevFixtures) { Remove-Item Env:NEXT_PUBLIC_USE_FIXTURES -ErrorAction SilentlyContinue } else { $env:NEXT_PUBLIC_USE_FIXTURES = $prevFixtures }
        }
    }
}

if ($Quick) {
    Write-Host "All quick checks passed." -ForegroundColor Green
} else {
    Write-Host "All checks passed." -ForegroundColor Green
}
