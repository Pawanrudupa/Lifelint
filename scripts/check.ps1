param(
    [switch]$Quick,
    [switch]$Full,
    [switch]$Lighthouse,
    [switch]$Help
)

if ($Help) {
    Write-Host "Usage: .\scripts\check.ps1 [-Quick] [-Full] [-Lighthouse] [-Help]"
    Write-Host "  -Quick       Skip pytest and web production build (unless -Lighthouse is set)."
    Write-Host "  -Full        Include slow pytest tests (default local run skips tests marked 'slow'; CI always runs them)."
    Write-Host "  -Lighthouse  Clear .lighthouseci, build if needed (NEXT_PUBLIC_USE_FIXTURES=1), and run npx lhci autorun."
    exit 0
}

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
    if ($Full) {
        $PytestLabel = "API: pytest -q (full, including slow; LLM_MODE=mock, MCP_TRANSPORT=inproc)"
        $PytestArgs = @("-m", "pytest", "-q")
    } else {
        $PytestLabel = "API: pytest -m 'not slow' -q (LLM_MODE=mock, MCP_TRANSPORT=inproc; pass -Full for slow tests)"
        $PytestArgs = @("-m", "pytest", "-m", "not slow", "-q")
    }
    Invoke-Step -Label $PytestLabel -WorkDir $ApiDir -Action {
        $prevLlm = $env:LLM_MODE
        $prevMcp = $env:MCP_TRANSPORT
        $env:LLM_MODE = "mock"
        $env:MCP_TRANSPORT = "inproc"
        try {
            & $Python @PytestArgs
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

function Invoke-WithFixtureMode {
    param(
        [scriptblock]$Action
    )
    $prevFixtures = $env:NEXT_PUBLIC_USE_FIXTURES
    $env:NEXT_PUBLIC_USE_FIXTURES = "1"
    $capturedCode = 0
    try {
        & $Action
        $capturedCode = $LASTEXITCODE
    } finally {
        if ($null -eq $prevFixtures) {
            Remove-Item Env:NEXT_PUBLIC_USE_FIXTURES -ErrorAction SilentlyContinue
        } else {
            $env:NEXT_PUBLIC_USE_FIXTURES = $prevFixtures
        }
    }
    if ($capturedCode -ne 0) {
        cmd /c "exit $capturedCode"
    }
}

$RunWebBuild = (-not $Quick) -or $Lighthouse
if ($Quick -and $Lighthouse) {
    Write-Host "==> Note: -Quick with -Lighthouse still runs the Web production build (NEXT_PUBLIC_USE_FIXTURES=1) required by Lighthouse."
}

if ($RunWebBuild) {
    Invoke-Step -Label "Web: npm run build (NEXT_PUBLIC_USE_FIXTURES=1)" -WorkDir $WebDir -Action {
        Invoke-WithFixtureMode { & npm run build }
    }
}

if ($Lighthouse) {
    Invoke-Step -Label "Web: npx lhci autorun (NEXT_PUBLIC_USE_FIXTURES=1)" -WorkDir $WebDir -Action {
        $lhciDir = Join-Path $WebDir ".lighthouseci"
        if (Test-Path $lhciDir) {
            Remove-Item -Recurse -Force $lhciDir
        }
        Invoke-WithFixtureMode { & npx lhci autorun }
    }
}

if ($Quick -and -not $Lighthouse) {
    Write-Host "All quick checks passed." -ForegroundColor Green
} else {
    Write-Host "All checks passed." -ForegroundColor Green
}
