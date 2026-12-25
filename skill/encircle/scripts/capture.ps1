# Freezes the screen, lets the user circle part of it, and saves only that part as a PNG.
# Prints one line of JSON: status, and for "ok" also image, question, width and height.
# Makes no network requests and changes no settings.
param(
  [ValidateRange(1, 600)][int]$TimeoutSec = 100
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

function Write-Result($data) { [Console]::Out.WriteLine(($data | ConvertTo-Json -Compress)) }

try {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  Add-Type -Path (Join-Path $PSScriptRoot 'Overlay.cs') -ReferencedAssemblies System.Windows.Forms, System.Drawing

  # Pictures from earlier captures are not needed any more.
  $folder = Join-Path ([IO.Path]::GetTempPath()) 'encircle'
  [void](New-Item -ItemType Directory -Force -Path $folder)
  Get-ChildItem -LiteralPath $folder -Filter 'capture-*.png' |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddMinutes(-10) } |
    Remove-Item -Force -ErrorAction SilentlyContinue

  $overlay = [Encircle.Overlay]::Open($TimeoutSec)
  try {
    if ($overlay.Status -eq 'ok') {
      $file = Join-Path $folder ('capture-{0:yyyyMMdd-HHmmss-fff}.png' -f (Get-Date))
      $size = $overlay.Save($file)
      Write-Result ([ordered]@{ status = 'ok'; image = $file; question = $overlay.Question.Trim(); width = $size.Width; height = $size.Height })
    } else {
      Write-Result ([ordered]@{ status = $overlay.Status })
    }
  } finally { $overlay.Dispose() }
} catch {
  Write-Result ([ordered]@{ status = 'error'; message = $_.Exception.Message })
  exit 1
}
