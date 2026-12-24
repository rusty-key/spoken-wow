# Moves the voice packs' recordings out of Interface\AddOns, which the game goes over on every /reload,
# to Interface\SpokenAudio. Run it again after a pack updates. docs/spoken/RECORDINGS-FOLDER.md
#   -Game   the game's folder, the one with Interface in it (..._forever_, ..._classic_era_)
#   -Back   puts them back
param(
    [Parameter(Mandatory)][string]$Game,
    [switch]$Back
)
$ErrorActionPreference = 'Stop'
$addons = Join-Path $Game 'Interface\AddOns'
$moved = Join-Path $Game 'Interface\SpokenAudio'
if (-not (Test-Path -LiteralPath $addons)) { throw "No Interface\AddOns in $Game" }
if (Get-Process -Name 'Wow*' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike '*Voice*' }) { throw 'Close the game first' }
$from, $to = if ($Back) { $moved, $addons } else { $addons, $moved }
$count = 0
if (Test-Path -LiteralPath $from) {
    foreach ($pack in Get-ChildItem -LiteralPath $from -Directory -Filter 'Spoken*Audio*') {
        if (-not (Test-Path -LiteralPath (Join-Path $addons $pack.Name))) { continue }
        foreach ($sounds in 'Sounds', 'generated\sounds') {
            $source = Join-Path $pack.FullName $sounds
            if (-not (Test-Path -LiteralPath $source)) { continue }
            $target = Join-Path (Join-Path $to $pack.Name) $sounds
            # Going back, a pack updated since has its own, newer.
            if ($Back -and (Test-Path -LiteralPath $target)) { "$($pack.Name): AddOns has newer ones, left"; continue }
            if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
            New-Item -ItemType Directory -Path (Split-Path $target) -Force | Out-Null
            Move-Item -LiteralPath $source -Destination $target
            "$($pack.Name): moved"
            $count++
        }
    }
}
if (Test-Path -LiteralPath $moved) {
    Get-ChildItem -LiteralPath $moved -Directory | Where-Object { -not (Test-Path -LiteralPath (Join-Path $addons $_.Name)) } |
        ForEach-Object { "$($_.Name): its pack is gone, you can delete $($_.FullName)" }
}
if ($count -eq 0) { 'Nothing to move' }
elseif ($Back) { 'Now, in the game: /sp folder off' }
else { 'Now, in the game, the first time: /sp folder Interface\SpokenAudio' }
