# Moves the voice packs' sound files out of Interface\AddOns, which the game goes over on every
# /reload, to Sound\Spoken, where Spoken 3.17.0 and later also looks for them. Run it again after a
# pack updates. The guide is docs/spoken/RECORDINGS-FOLDER.md.
#   -Game   the game's folder, the one with Interface in it (..._forever_, ..._classic_era_)
#   -Back   puts them back
# move-recordings.sh is the same for macOS and Linux: change both.
param(
    [Parameter(Mandatory)][string]$Game,
    [switch]$Back
)
$ErrorActionPreference = 'Stop'

function Stop-With($message) { Write-Host $message; exit 1 }
function Test-Folder($path) { Test-Path -LiteralPath $path -PathType Container }
function Test-Link($path) {
    $item = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
    [bool]($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))
}
function Get-Files($path) { Get-ChildItem -LiteralPath $path -Recurse -File -Force }
function Get-Audio($path) { Get-Files $path | Where-Object { $_.Extension -in '.ogg', '.mp3' } }
# Unlike Move-Item it never copies, so a file held open leaves the folder whole where it was.
function Move-Folder($from, $to) { [IO.Directory]::Move($from, $to) }
function New-Folder($path) { [IO.Directory]::CreateDirectory($path) | Out-Null }
function Remove-IfEmpty($path) {
    if ((Test-Folder $path) -and -not (Get-ChildItem -LiteralPath $path -Force | Select-Object -First 1)) {
        [IO.Directory]::Delete($path)
    }
}

# Moves into $to the files of $from that $to lacks, then deletes $from.
function Join-Folder($from, $to) {
    $files = @(Get-Files $from)
    Write-Host "  keeping files moved before that the pack in AddOns lacks: $($files.Count) to check"
    $done = 0
    foreach ($file in $files) {
        $target = Join-Path $to $file.FullName.Substring($from.Length + 1)
        if (-not (Test-Path -LiteralPath $target)) {
            New-Folder (Split-Path $target)
            [IO.File]::Move($file.FullName, $target)
        }
        $done++
        if ($done % 2000 -eq 0) { Write-Host "  $done/$($files.Count)" }
    }
    Remove-Item -LiteralPath $from -Recurse -Force
}

# Finishes a run that was stopped with the earlier files set aside.
function Complete-Move($path) {
    if (-not (Test-Folder "$path.old")) { return }
    if (Test-Folder $path) { Join-Folder "$path.old" $path } else { Move-Folder "$path.old" $path }
}

if (-not (Test-Folder $Game)) { Stop-With "No folder $Game" }
$Game = (Get-Item -LiteralPath $Game -Force).FullName.TrimEnd('\', '/')
$interface = Join-Path $Game 'Interface'
$addons = Join-Path $interface 'AddOns'
$sound = Join-Path $Game 'Sound'
$moved = Join-Path $sound 'Spoken'
if (-not (Test-Folder $addons)) { Stop-With "No Interface\AddOns in $Game" }
# Behind a link may be another game's AddOns, and that game would look in its own Sound folder.
foreach ($dir in $interface, $addons, $sound, $moved) {
    if (Test-Link $dir) { Stop-With "$dir is a link to another folder, so nothing was moved." }
}
$player = Join-Path (Join-Path $addons 'Spoken') 'SoundUtils.lua'
if (-not $Back -and -not ((Test-Path -LiteralPath $player) -and (Select-String -LiteralPath $player -SimpleMatch 'Sound\\Spoken' -Quiet))) {
    Stop-With 'The Spoken in this game cannot play from Sound\Spoken. Update it to 3.17.0 or newer first.'
}
if (Get-Process -Name 'Wow*' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike '*Voice*' }) {
    Stop-With 'Close the game first.'
}

$count = 0
$packs = @(Get-ChildItem -LiteralPath $addons -Directory -Force | Where-Object { $_.Name -match '^Spoken[A-Za-z]*Audio' })
foreach ($pack in $packs) {
    $name = $pack.Name
    $store = Join-Path $moved $name
    if ((Test-Link $pack.FullName) -or (Test-Link $store)) { Write-Host "${name}: a link, left"; continue }
    $listed = 0
    $toc = Join-Path $pack.FullName "$name.toc"
    if (Test-Path -LiteralPath $toc) {
        $line = Select-String -LiteralPath $toc -Pattern '^## X-Spoken-Files: *(\d+)' | Select-Object -First 1
        if ($line) { $listed = [int]$line.Matches[0].Groups[1].Value }
    }
    $present = @(Get-Audio $pack.FullName).Count
    foreach ($sounds in 'Sounds', (Join-Path 'generated' 'sounds')) {
        $inside = Join-Path $pack.FullName $sounds
        $outside = Join-Path $store $sounds
        if ((Test-Link $inside) -or (Test-Link $outside)) { Write-Host "${name}: a link, left"; continue }
        try {
            Complete-Move $outside
            if ($Back) {
                if (-not (Test-Folder $outside)) { continue }
                if (Test-Folder $inside) {
                    if (Get-Audio $inside | Select-Object -First 1) {
                        Write-Host "${name}: AddOns has its own files, which play first, so these were left: $outside"
                        continue
                    }
                    Remove-Item -LiteralPath $inside -Recurse -Force
                }
                New-Folder (Split-Path $inside)
                Move-Folder $outside $inside
            } else {
                if (-not (Test-Folder $inside) -or -not (Get-Audio $inside | Select-Object -First 1)) { continue }
                New-Folder (Split-Path $outside)
                if (Test-Folder $outside) { Move-Folder $outside "$outside.old" }
                try { Move-Folder $inside $outside } catch {
                    if (Test-Folder "$outside.old") { Move-Folder "$outside.old" $outside }
                    throw
                }
                # Fewer files than the pack lists: the rest were moved before, perhaps by hand.
                if ($listed -gt 0 -and $present -ge $listed) {
                    if (Test-Folder "$outside.old") { Remove-Item -LiteralPath "$outside.old" -Recurse -Force }
                } else { Complete-Move $outside }
            }
        } catch {
            Stop-With "$name could not be moved: $($_.Exception.Message) If access was denied, run PowerShell as administrator."
        }
        Write-Host "${name}: moved"
        $count++
    }
    Remove-IfEmpty (Join-Path $store 'generated')
    Remove-IfEmpty $store
}

if (Test-Folder $moved) {
    Get-ChildItem -LiteralPath $moved -Directory |
        Where-Object { $_.Name -match '^Spoken[A-Za-z]*Audio' -and -not (Test-Folder (Join-Path $addons $_.Name)) } |
        ForEach-Object { Write-Host "$($_.Name): its pack is gone, so you can delete $($_.FullName)" }
    Remove-IfEmpty $moved
}
if ($count -eq 0) { Write-Host 'Nothing to move.' } else { Write-Host 'Done. Start the game.' }
