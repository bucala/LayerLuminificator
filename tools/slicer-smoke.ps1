param(
    [Parameter(Mandatory)][string]$Orca,
    [Parameter(Mandatory)][string]$Prusa,
    [Parameter(Mandatory)][string]$Fixtures
)

$ErrorActionPreference = 'Stop'
$Orca = (Resolve-Path -LiteralPath $Orca).Path
$Prusa = (Resolve-Path -LiteralPath $Prusa).Path
Push-Location -LiteralPath $Fixtures
try {
    $oldAppData = $env:APPDATA
    $oldLocalAppData = $env:LOCALAPPDATA
    try {
        $env:APPDATA = Join-Path (Get-Location).Path 'orca-data'
        $env:LOCALAPPDATA = $env:APPDATA
        $process = Start-Process -FilePath $Orca -ArgumentList @(
            '--export-3mf', 'orca-roundtrip.3mf', '--outputdir', '.', 'orca.3mf'
        ) -Wait -PassThru
        if ($process.ExitCode) { throw "OrcaSlicer exited with $($process.ExitCode)" }
    } finally {
        $env:APPDATA = $oldAppData
        $env:LOCALAPPDATA = $oldLocalAppData
    }

    $info = & $Prusa --datadir prusa-data --info --export-3mf --output prusa-roundtrip.3mf prusa.3mf
    if ($LASTEXITCODE -or "$info" -notmatch 'manifold = yes' -or "$info" -notmatch 'number_of_parts =\s+2') {
        throw "PrusaSlicer did not return two manifold parts: $info"
    }

    function Read-Part([string]$archive, [string]$entry) {
        $zip = [IO.Compression.ZipFile]::OpenRead((Join-Path (Get-Location).Path $archive))
        try {
            $part = $zip.GetEntry($entry)
            if (!$part) { throw "$archive is missing $entry" }
            $reader = [IO.StreamReader]::new($part.Open())
            try { $reader.ReadToEnd() } finally { $reader.Dispose() }
        } finally { $zip.Dispose() }
    }

    foreach ($vendor in 'orca', 'prusa') {
        $archive = "$vendor-roundtrip.3mf"
        $entry = if ($vendor -eq 'orca') { 'Metadata/model_settings.config' } else { 'Metadata/Slic3r_PE_model.config' }
        $element = if ($vendor -eq 'orca') { 'part' } else { 'volume' }
        [xml]$metadata = Read-Part $archive $entry
        $parts = $metadata.SelectNodes("/config/object/$element")
        if ($metadata.SelectNodes('/config/object').Count -ne 1 -or $parts.Count -ne 2) {
            throw "$vendor did not preserve one assembly with two parts"
        }
        $slots = @{}
        foreach ($part in $parts) {
            $slots[$part.SelectSingleNode('metadata[@key="name"]').value] =
                $part.SelectSingleNode('metadata[@key="extruder"]').value
        }
        if ($slots.cyan -ne '1' -or $slots.magenta -ne '2') {
            throw "$vendor did not preserve material slots"
        }
        "$vendor`: one assembly; cyan on slot 1, magenta on slot 2"
    }

    $settings = Read-Part 'orca-roundtrip.3mf' 'Metadata/project_settings.config' | ConvertFrom-Json
    if (($settings.filament_colour | Select-Object -First 2) -join ',' -ine '#00FFFF,#FF00FF') {
        throw 'OrcaSlicer did not preserve filament swatches'
    }
    'OrcaSlicer preserved both filament swatches'
} finally { Pop-Location }
