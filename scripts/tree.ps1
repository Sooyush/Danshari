# tree.ps1 — run from project root: .\tree.ps1
$exclude = @('node_modules','.git','.webpack','out','dist','build','coverage',
             '.nyc_output','.cache','.npm','logs','.idea')
$maxDepth = 6
$out = New-Object System.Collections.Generic.List[string]

function Walk($path, $prefix, $depth) {
  if ($depth -gt $maxDepth) { return }
  $items = @(Get-ChildItem -LiteralPath $path -Force |
    Where-Object { -not ($_.PSIsContainer -and $exclude -contains $_.Name) } |
    Sort-Object @{e={-not $_.PSIsContainer}}, Name)
  for ($i = 0; $i -lt $items.Count; $i++) {
    $it = $items[$i]
    $last = ($i -eq $items.Count - 1)
    if ($last) { $branch = '`-- '; $pad = '    ' } else { $branch = '|-- '; $pad = '|   ' }
    if ($it.PSIsContainer) { $name = $it.Name + '/' } else { $name = $it.Name }
    $out.Add($prefix + $branch + $name)
    if ($it.PSIsContainer) { Walk $it.FullName ($prefix + $pad) ($depth + 1) }
  }
}

$out.Add((Split-Path -Leaf (Get-Location)) + '/')
Walk (Get-Location).Path '' 1
$out | Set-Content -Encoding utf8 tree.txt
$out | Set-Clipboard
Write-Host ('Saved to tree.txt and copied to clipboard (' + $out.Count + ' lines).')